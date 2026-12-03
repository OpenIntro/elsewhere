#!/usr/bin/env node
/**
 * Brief RS — resync after an automatic reconnect: a page whose socket blips and that Colyseus reconnects into
 * the SAME session gets the pushes it missed (letters waiting, home-helper invitations, its menu's order
 * counts and the order note, the weather) right away. Real browsers against the REAL production build
 * (client/src/net/connection.ts sends C2S.timeSync {resync: true} on 'resumed'; server/src/services.ts →
 * weather.onResync → letters.sendWaiting, homes.helpers.sendState, building.resendMenuState).
 *
 *   npm run build && npm run e2e:resync
 *
 * Spawns its own production server (scripts/lib/server.mjs; port $RESYNC_PORT or 2714, fresh temp DATA_DIR
 * unless $RESYNC_DATA_DIR) with BUILD_RANGE=400 and an open build rate (the staging client does not walk),
 * the weather model on and every force cleared, and an ADMIN_TOKEN. Staging through the REAL server path with
 * the players' own session tokens (scripts/lib/seed.mjs, as e2e:helpers and e2e:menu stage): A's 4 x 4 shop
 * with a menu board on its north wall; B's roofed hut, made B's home.
 * Client A: desktop 1440x900, loaded through a TCP proxy ($RESYNC_PROXY_PORT, default 2724) that the checks
 * cut. Client B: Pixel 7 emulation (touch), direct. Client C: desktop, direct (the second customer). Low graphics.
 *
 * Every check: the proxy is cut (A "reconnecting", its seat kept), something for A happens, the proxy comes
 * back, A resumes the SAME session (net.stats.autoReconnects +1, rejoins unchanged), then:
 *  1. B invites A to help build B's home (B's Home panel, by touch) while A is away → A's
 *     snapshot().helpers.invites lists B within 3 s of resuming
 *  2. a letter for A is posted by a protocol client holding B's token (the player-card route, as other suites
 *     stage) while A is away → A's snapshot().letters.waiting is 1 within 3 s
 *  3. B and C, inside A's shop with the menu open, each order once while A is away → within 3 s A's tally
 *     reads ×2 and A got exactly one order note ("One order from your menu"; still one 3 s later)
 *  4. the admin changes the weather while A is away → A holds the server's current payload within 5 s (as
 *     e2e:weather check 6); zero console / page errors on every page (A's connection errors during the
 *     planned outages excepted, as e2e:weather does)
 *
 * Check 3 deviates from the brief's "B orders twice": one profile may order once per 20 s
 * (CONFIG.building.menu.orderCooldownMs) and the server keeps a dropped seat 20 s
 * (CONFIG.network.reconnectGraceSeconds), so two orders by one profile cannot fall inside one same-session
 * drop; two customers (B and C) order once each instead. Same server path, same counts.
 *
 * Env: RESYNC_PORT, RESYNC_PROXY_PORT, RESYNC_DATA_DIR, RESYNC_CLIENT_DIST (serve another client build; CLIENT_DIST
 * also passes through), RESYNC_VERBOSE=1, E2E_RESULT.
 */
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { CONFIG, PIECES, ROOM_NAME, addInteractableResolver, natureBlocking, pieceMenuInteractable } from '@elsewhere/shared';
import { assert, sleep, snap, waitSnap } from './lib/browser.mjs';
import { closePanel, hop, useThing } from './lib/phone.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { resultFile } from './lib/report.mjs';
import { builderClient } from './lib/seed.mjs';
import { createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';
import { HUT as SHOP, interiorScene } from './e2e-built-interiors.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');

const PORT = Number(process.env.RESYNC_PORT ?? 2714);
const PROXY_PORT = Number(process.env.RESYNC_PROXY_PORT ?? 2724);
const ADMIN_TOKEN = `resync-admin-${Math.random().toString(36).slice(2, 14)}`;
const DATA_DIR = process.env.RESYNC_DATA_DIR ? path.resolve(process.env.RESYNC_DATA_DIR) : tempDir('elsewhere-resync-');
const env = {
  ADMIN_TOKEN,
  BUILD_RANGE: '400',
  BUILD_RATE_CAPACITY: '1000',
  BUILD_RATE_PER_SECOND: '1000',
  WEATHER_SEED: 'resync',
  WEATHER_ENABLED: '1',
  // Set (to empty = unset) so neither the harness's December pin nor an outer E2E_WEATHER=on run reaches this server.
  FESTIVE_FORCE: '',
  WEATHER_FORCE: '',
  WEATHER_FORCE_COVER: '',
  SEASON_FORCE: '',
  ...(process.env.RESYNC_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.RESYNC_CLIENT_DIST) } : {}),
};
const server = createServer({ port: PORT, env, dataDir: DATA_DIR, label: 'resync', verbose: !!process.env.RESYNC_VERBOSE });
const BASE = server.url;
const PROXIED = `http://localhost:${PROXY_PORT}`;

const log = (...x) => console.log('[resync]', ...x);
const pageErrors = [];
const out = resultFile('resync', () => pageErrors);
const results = [];
let outage = false;
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  out.add(name, ok, detail);
  console.log(`[resync] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    record(name, true, `${detail ?? ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`.trim());
  } catch (err) {
    record(name, false, String(err?.message ?? err));
  } finally {
    // A failed check may leave the proxy cut: put it back (and let A settle) so the next check starts clean.
    if (proxy) proxy.restore();
    outage = false;
  }
}
function watch(page, label, { proxied = false } = {}) {
  page.on('pageerror', (e) => pageErrors.push(`${label} pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (proxied && outage && /WebSocket|ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE|Failed to load resource|Failed to fetch|net::|matchmake|\[net\]/i.test(text)) return;
    pageErrors.push(`${label} console.error: ${text}`);
  });
}

/** A TCP proxy localhost:from → localhost:to. cut(): destroy every socket and refuse new ones; restore(). (A copy of e2e-weather.mjs's.) */
function tcpProxy(from, to) {
  const socks = new Set();
  let cut = false;
  const srv = net.createServer((c) => {
    if (cut) return void c.destroy();
    const u = net.connect(to, '127.0.0.1');
    socks.add(c);
    socks.add(u);
    c.pipe(u);
    u.pipe(c);
    const end = () => {
      c.destroy();
      u.destroy();
      socks.delete(c);
      socks.delete(u);
    };
    c.on('error', end).on('close', end);
    u.on('error', end).on('close', end);
  });
  return new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(from, '127.0.0.1', () =>
      resolve({
        cut() {
          cut = true;
          for (const s of socks) s.destroy();
          socks.clear();
        },
        restore() {
          cut = false;
        },
        close: () =>
          new Promise((r) => {
            for (const s of socks) s.destroy();
            srv.close(() => r());
          }),
      }),
    );
  });
}

async function admin(body) {
  const res = await fetch(`${BASE}/api/admin/weather`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${ADMIN_TOKEN}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => null);
  assert(res.ok, `admin ${JSON.stringify(body)}: ${res.status} ${JSON.stringify(json)}`);
  return json;
}
const guest = async (name) => (await (await fetch(`${BASE}/api/session/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) })).json()).token;

// ---------------------------------------------------------------------------
// Staging: A's shop (e2e:menu's hut and board), B's home (e2e:helpers's hut, roofed, made B's home).
// ---------------------------------------------------------------------------
const scene = interiorScene();
const MENU_TEXT_JSON = JSON.stringify({ t: 'Ash’s Kitchen', l: [['Fig cake', '2', 'p'], ['Mint tea', '1', 'c']] });
const BOARD = { kind: 'menu_board', x: -17, z: -1, rot: 0, level: 0, variant: PIECES.menu_board.variants[0].id, text: MENU_TEXT_JSON };
const DOORSTEP = { x: -18.8, z: 5.4 };
const INSIDE_B = { x: -18.6, z: 1.7 };
const INSIDE_C = { x: -17.4, z: 1.9 };
const inShop = (q) => q.x > SHOP.x0 && q.x < SHOP.x1 && q.z > SHOP.z0 && q.z < SHOP.z1;
const V = (k) => PIECES[k].variants[0].id;
const HOME = [
  { kind: 'wall', x: -24, z: 17, rot: 0 },
  { kind: 'wall', x: -22, z: 17, rot: 0 },
  { kind: 'wall', x: -25, z: 18, rot: 1 },
  { kind: 'wall', x: -25, z: 20, rot: 1 },
  { kind: 'wall', x: -21, z: 18, rot: 1 },
  { kind: 'wall', x: -21, z: 20, rot: 1 },
  { kind: 'doorway', x: -24, z: 21, rot: 0 },
  { kind: 'wall_window', x: -22, z: 21, rot: 0 },
  { kind: 'house_roof', x: -23, z: 19, rot: 0, level: 1, params: { w: 4, d: 4, style: 'gable', pitch: 1 } },
].map((p) => ({ level: 0, ...p, variant: V(p.kind) }));
const HOME_RECT = { minX: -25.6, maxX: -20.4, minZ: 16.4, maxZ: 21.6 };

async function placeAll(st, list) {
  const ids = [];
  for (const p of list) {
    let r = await st.place(p);
    for (let i = 0; i < 10 && !r.ok && r.reason === 'rate_limited'; i++) {
      await sleep(800);
      r = await st.place(p);
    }
    assert(r.ok, `staging ${p.kind}@${p.x},${p.z}: ${r.reason} ${r.message ?? ''}`);
    ids.push(r.pieceId);
  }
  return ids;
}
async function stage(tokA, tokB) {
  const sa = await builderClient(BASE, { token: tokA });
  let board;
  try {
    const ids = await placeAll(sa, [...scene.hutWalls.north, ...scene.hutWalls.west, ...scene.hutWalls.east, ...scene.hutWalls.south, BOARD]);
    board = ids.at(-1);
  } finally {
    await sa.leave();
  }
  const sb = await builderClient(BASE, { token: tokB });
  try {
    const cleared = new Set();
    for (let n = natureBlocking(HOME_RECT, cleared); n; n = natureBlocking(HOME_RECT, cleared)) {
      const r = await sb.clear(n.id);
      assert(r.ok || r.reason === 'already_cleared', `staging clear ${n.id}: ${r.reason}`);
      cleared.add(n.id);
    }
    const ids = await placeAll(sb, HOME);
    const homeRes = new Promise((res) => sb.room.onMessage('home_result', res));
    sb.room.send('home_set', { pieceId: ids[6] });
    const hr = await Promise.race([homeRes, sleep(10_000).then(() => null)]);
    assert(hr?.ok, `staging home_set: ${JSON.stringify(hr)}`);
  } finally {
    await sb.leave();
  }
  return board;
}

// ---------------------------------------------------------------------------
// The drop: cut A's proxied socket, do `during`, bring it back, wait for the same-session resume.
// ---------------------------------------------------------------------------
let proxy = null;
let a;
let b;
let c;
const ready = (s) => s?.connection === 'connected' && s.local?.ready && s.navReady && s.build?.synced && s.helpers?.synced && s.letters?.synced && s.menu && s.weather?.payload;
async function drop(during) {
  const before = await snap(a);
  assert(before.connection === 'connected', `A is ${before.connection} before the drop`);
  outage = true;
  proxy.cut();
  await waitSnap(a, (s) => s?.connection === 'reconnecting', 'A reconnecting', 15_000);
  const tCut = Date.now();
  const what = await during();
  const away = await snap(a);
  assert(away.connection === 'reconnecting', `A is ${away.connection} after the change (the drop ended too early)`);
  proxy.restore();
  const back = await waitSnap(a, (s) => s?.connection === 'connected', 'A reconnected', 30_000);
  const tBack = Date.now();
  assert(back.sessionId === before.sessionId, `A joined a new session (${before.sessionId} → ${back.sessionId}): not the same-session path`);
  const nb = before.net ?? {};
  const na = back.net ?? {};
  assert((na.autoReconnects ?? 0) === (nb.autoReconnects ?? 0) + 1 && (na.rejoins ?? 0) === (nb.rejoins ?? 0), `A net stats ${JSON.stringify(na)} (before ${JSON.stringify(nb)})`);
  return { what, away, tBack, stats: `down ${((tBack - tCut) / 1000).toFixed(1)} s, autoReconnects ${nb.autoReconnects ?? 0}→${na.autoReconnects}, rejoins ${na.rejoins ?? 0}` };
}
/** Poll A until `pred` holds, up to `ms` after `t0`; returns the snapshot and the delay. */
async function within(t0, ms, pred, label) {
  let s = null;
  while (Date.now() - t0 <= ms) {
    s = await snap(a);
    if (pred(s)) return { s, after: ((Date.now() - t0) / 1000).toFixed(1) };
    await sleep(100);
  }
  throw new Error(`${label}: not within ${ms / 1000} s of resuming`);
}

/** The menu board as the scripts' interactable lookup sees it (so useThing finds "bp:<id>"). */
const known = new Map();
addInteractableResolver((id) => known.get(id));
/** Order line `i` from the open menu panel; resolves with the server's answer. */
async function orderLine(page, i) {
  const before = (await snap(page)).menu.result?.at ?? 0;
  const btn = page.locator('[data-testid=menu-line] [data-testid=menu-order]').nth(i);
  await btn.waitFor({ timeout: 10_000 });
  if (page.__touch) await btn.tap();
  else await btn.click();
  const s = await waitSnap(page, (x) => x.menu?.result && x.menu.result.at > before, 'an answer to the order', 10_000);
  return s.menu.result;
}

let browser;
try {
  log(`server ${BASE}; proxy ${PROXIED}; data dir ${DATA_DIR}${env.CLIENT_DIST ? `; client ${env.CLIENT_DIST}` : ''}`);
  await server.start();
  const tokA = await guest('Ash');
  const tokB = await guest('Bea');
  const boardId = await stage(tokA, tokB);
  log(`staged: A's shop menu ${boardId}; B's home`);
  proxy = await tcpProxy(PROXY_PORT, PORT);

  browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, suite: 'resync' });
  const LOW_GFX = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
  const token = (t) => `try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(t)}); } catch {}`;
  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxB = await browser.newContext({ ...devices['Pixel 7'] });
  const ctxC = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  for (const ctx of [ctxA, ctxB, ctxC]) await ctx.addInitScript(LOW_GFX);
  await ctxA.addInitScript(token(tokA));
  await ctxB.addInitScript(token(tokB));
  a = await ctxA.newPage();
  b = await ctxB.newPage();
  c = await ctxC.newPage();
  b.__touch = true;
  watch(a, 'A(desktop, proxied)', { proxied: true });
  watch(b, 'B(phone)');
  watch(c, 'C(desktop)');
  await a.goto(`${PROXIED}/?autojoin=1`);
  await b.goto(`${BASE}/?autojoin=1`);
  await c.goto(`${BASE}/?autojoin=1`);
  const sa0 = await waitSnap(a, (s) => ready(s) && s.homes?.synced, 'A ready', 120_000);
  const sb0 = await waitSnap(b, (s) => ready(s) && s.homes?.mine, 'B ready with a home', 120_000);
  await waitSnap(c, ready, 'C ready', 120_000);
  const sidA = sa0.sessionId;
  const pidA = sa0.helpers.me;
  const pidB = sb0.helpers.me;
  assert(sidA && pidA && pidB, `ids: A ${sidA}/${pidA}, B ${pidB}`);
  const piece = sa0.build.pieces.find((p) => p.id === boardId);
  assert(piece?.text === MENU_TEXT_JSON && piece.ownerId === pidA, `A's menu ${JSON.stringify(piece)}`);
  const it = pieceMenuInteractable(piece);
  assert(it, 'the board is not a readable menu');
  known.set(it.id, it);

  await check('1. B invites A to help build B’s home while A’s socket is down: after the same-session resume A lists the invitation within 3 s', async () => {
    assert(!(await snap(a)).helpers.invites.length, 'A already has an invitation');
    // B's Home panel (touch): A (standing at the spawn next to B) is offered.
    if (!(await b.$('[data-testid=panel-home]'))) await b.locator('[data-testid=nav-home]').tap();
    const btn = `[data-testid=helper-invite-btn][data-session="${sidA}"]`;
    await b.waitForSelector(btn, { timeout: 30_000 });
    const r = await drop(async () => {
      await b.locator(btn).tap();
      await waitSnap(b, (s) => s.helpers.helpers.some((h) => h.profileId === pidA && h.status === 'invited'), 'B lists A as invited (the server took it)', 10_000);
      return 'invited';
    });
    assert(!r.away.helpers.invites.length, `A got the invitation while away: ${JSON.stringify(r.away.helpers.invites)}`);
    const { s, after } = await within(r.tBack, 3000, (x) => x.helpers.invites.some((i) => i.ownerId === pidB), 'A lists B’s invitation');
    await closePanel(b).catch(() => undefined);
    return `A's invites ${JSON.stringify(s.helpers.invites.map((i) => i.ownerName))} ${after} s after resuming (none while away); ${r.stats}`;
  });

  await check('2. a letter for A is posted while A’s socket is down: after the resume snapshot().letters.waiting is 1 within 3 s', async () => {
    const w0 = (await snap(a)).letters.waiting;
    assert(w0 === 0, `A already has ${w0} letter(s) waiting`);
    const r = await drop(async () => {
      // A protocol client holding B's own session token posts through the player-card route (A is within reach: both at the spawn).
      const room = await new Client(BASE).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token: tokB });
      try {
        const res = new Promise((resolve) => room.onMessage('letter_result', (m) => m?.action === 'send' && resolve(m)));
        room.onMessage('*', () => undefined);
        room.send('letter_send', { to: pidA, text: 'Hello from Bea, sent while your socket was down.', via: 'card' });
        const got = await Promise.race([res, sleep(8000).then(() => null)]);
        assert(got?.ok, `letter_send: ${JSON.stringify(got)}`);
      } finally {
        await room.leave().catch(() => undefined);
      }
      return 'posted';
    });
    assert(r.away.letters.waiting === 0, `A saw the letter while away (${r.away.letters.waiting})`);
    const { s, after } = await within(r.tBack, 3000, (x) => x.letters.waiting === 1, 'A’s letters waiting = 1');
    return `A: ${s.letters.waiting} letter waiting ${after} s after resuming (0 while away); ${r.stats}`;
  });

  await check('3. B and C order from A’s menu while A’s socket is down: after the resume A’s tally reads ×2 within 3 s and A got exactly one order note', async () => {
    // B (touch) and C (mouse) walk into A's shop and open the menu (before the drop).
    const walkIn = async (page, inside) => {
      if (!inShop((await snap(page)).local)) {
        await hop(page, DOORSTEP, 1.0, 180_000);
        await hop(page, inside, 1.0, 180_000);
      }
      assert(inShop((await snap(page)).local), 'did not get inside the shop');
      await useThing(page, it.id, { panel: 'panel-menu', approach: inside, near: 1.0, timeout: 90_000 });
    };
    await walkIn(b, INSIDE_B);
    await walkIn(c, INSIDE_C);
    const a0 = await snap(a);
    // (Earlier resumes already brought A today's tally of its menu: zero orders.)
    assert(!a0.menu.notes.length && !a0.menu.tallies[boardId]?.total, `A before: notes ${JSON.stringify(a0.menu.notes)}, tally ${JSON.stringify(a0.menu.tallies[boardId])}`);
    const r = await drop(async () => {
      const [rb, rc] = await Promise.all([orderLine(b, 0), orderLine(c, 0)]);
      assert(rb.ok && rc.ok, `orders: B ${JSON.stringify(rb)}, C ${JSON.stringify(rc)}`);
      return `B "${rb.text}", C "${rc.text}"`;
    });
    assert(!r.away.menu.notes.length && !r.away.menu.tallies[boardId]?.total, `A heard of the orders while away: ${JSON.stringify(r.away.menu)}`);
    const { s, after } = await within(r.tBack, 3000, (x) => x.menu.tallies[boardId]?.counts?.[0] === 2 && x.menu.notes.length >= 1, 'A’s tally ×2 and the note');
    // Exactly one note, and still one a few seconds on (no second copy from any later resend).
    await sleep(3000);
    const s2 = await snap(a);
    assert(JSON.stringify(s2.menu.notes) === JSON.stringify(['One order from your menu']), `A's notes ${JSON.stringify(s2.menu.notes)}`);
    assert(s2.menu.tallies[boardId].total === 2, `A's tally ${JSON.stringify(s2.menu.tallies[boardId])}`);
    await closePanel(b).catch(() => undefined);
    await closePanel(c).catch(() => undefined);
    return `${r.what}; A's tally ×${s.menu.tallies[boardId].counts[0]} (total ${s.menu.tallies[boardId].total}) ${after} s after resuming; notes ${JSON.stringify(s2.menu.notes)}; ${r.stats}`;
  });

  await check('4. the weather changed while A’s socket is down is still resent on resume (within 5 s); zero console errors', async () => {
    const old = (await snap(a)).weather.payload;
    const r = await drop(async () => {
      const set = await admin({ weather: 'overcast:0.5', cover: 0.3 });
      assert(set.payload.kind === 'overcast' && set.payload.snowCover === 0.3, `admin: ${JSON.stringify(set.payload)}`);
      await sleep(1500);
      return set.payload;
    });
    let held = null;
    let now = null;
    while (Date.now() - r.tBack <= 5000) {
      [held, now] = [(await snap(a))?.weather?.payload ?? null, (await admin()).payload];
      if (JSON.stringify(held) === JSON.stringify(now)) break;
      await sleep(200);
    }
    assert(JSON.stringify(held) === JSON.stringify(now), `A 5 s after resuming holds ${held?.kind}:${held?.intensity}/${held?.snowCover}, server ${now?.kind}:${now?.intensity}/${now?.snowCover}`);
    await sleep(1000);
    outage = false;
    assert(pageErrors.length === 0, `console / page errors: ${pageErrors.slice(0, 5).join(' | ')}`);
    return `before ${old.kind}:${old.intensity}/cover ${old.snowCover}; A holds ${held.kind}:${held.intensity}/cover ${held.snowCover} ${((Date.now() - r.tBack) / 1000).toFixed(1)} s after resuming; ${r.stats}; 0 console errors`;
  });
} catch (err) {
  record('script', false, String(err?.stack ?? err));
} finally {
  await browser?.close().catch(() => undefined);
  await proxy?.close().catch(() => undefined);
  await server.stop();
}

const failed = results.filter((r) => !r.ok);
console.log(`[resync] ${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
