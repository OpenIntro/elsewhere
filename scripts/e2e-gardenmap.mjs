#!/usr/bin/env node
/**
 * The garden at a glance (cycle 12, Brief GB): the bed map in the garden sheets, in real browsers against the
 * REAL production build.
 *
 *   npm run build && npm run e2e:gardenmap
 *
 * Own production server (scripts/lib/server.mjs; port $GARDENMAP_PORT or 2771, fresh temp DATA_DIR) with
 * GARDEN_DAY_MS at the test minimum (20,000: a garden day is 20 s), GARDEN_MIN_PROFILE_AGE_MINUTES=0,
 * SEASON_PHASE_FORCE=late_winter (as e2e:gardenlook) and an ADMIN_TOKEN. A staging boot with a 2-minute world day
 * brings the clock to about noon; the real server then keeps it there. Two protocol players (real guests with
 * their own packets; nothing is seeded) make the garden mixed: a sprout in plot 5 (planted and watered, one garden
 * day later) and a seed in plot 3; each planter waters its own plant once a garden day while the checks run, and P1
 * also waters A's plant in plot 1 once A has planted it (a plant left three garden days dry withers). A: desktop (1440x900, mouse). B: Pixel 7 (touch).
 *
 * The map's cell order (client/src/activities/bedMap.ts): the beds as they lie on screen at camera turn 0 — the
 * front row (by the seed box) on top, 3 · 2 · 1, the back row 6 · 5 · 4 below.
 *
 * Checks (named; exit 0 only if all pass):
 *  1. A walks to plot 1 with its cell, takes a packet at the seed box, taps plot 1's cell again (in reach) and
 *     plants; B opens the seed box: B's map shows plot 1's stage (A's kind) and no "yours"; A's map shows "yours"
 *  2. B taps plot 1's cell and waters it from the plot sheet: B's cell shows "watered today", A's (the same
 *     garden day) does not
 *  3. B, at the seed box, taps plot 6's cell (out of reach): B walks, plot 6's sheet opens, B's position on the
 *     server (as another player sees it) is within the station's reach; from there (the back row) the open
 *     sheet's map shows plot 3's stage (the plant a back-row walker's own figure hides in the world)
 *  4. 390x844 and 844x390, both sheets: every map cell and the sheet's action button are uncovered
 *     (elementFromPoint at their centres) and clear of the joystick, action, camera and jump buttons and the
 *     bottom nav, and the button is above the fold (inside the sheet, unscrolled);
 *     zero console errors; no garden frame or garden panel text carries a profile id or a player's name
 *
 * Env: GARDENMAP_PORT, GARDENMAP_SHOTS (screenshot dir, default docs/screenshots/gardenmap; 0 = none),
 * GARDENMAP_VERBOSE=1, E2E_RESULT.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { C2S, CONFIG, ROOM_NAME, S2C, getInteractable, isWalkable } from '@elsewhere/shared';
import { assert, cameraSettled, keyboardRoute, press, sleep, snap, waitSnap } from './lib/browser.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { closePanel, useThing } from './lib/phone.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { ROOT, createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.GARDENMAP_PORT ?? 2771);
const SHOTS = shotsDir(process.env.GARDENMAP_SHOTS, 'docs/screenshots/gardenmap', ROOT);
const VERBOSE = !!process.env.GARDENMAP_VERBOSE;
const ADMIN = randomBytes(18).toString('hex');
const DATA_DIR = tempDir('elsewhere-gardenmap-');
const SECRET = randomBytes(32).toString('hex');
/** The test minimum of GARDEN_DAY_MS (server/src/env.ts GARDEN_DAY_MS_MIN, cycle 11 R4). */
const DAY = 20_000;
const serverOpts = { port: PORT, dataDir: DATA_DIR, label: 'gardenmap', verbose: VERBOSE, logPrefix: '[gardenmap] server: ' };
const gardenEnv = {
  SESSION_SECRET: SECRET,
  ADMIN_TOKEN: ADMIN,
  GARDEN_ENABLED: '1',
  GARDEN_DAY_MS: String(DAY),
  GARDEN_MIN_PROFILE_AGE_MINUTES: '0',
  SEASON_PHASE_FORCE: 'late_winter',
};
/** The players' names (none may appear in a garden frame or a garden panel). */
const NAMES = { A: 'Tamsin', B: 'Oswin', P1: 'Perrin', P2: 'Wrenna' };
const log = (...x) => console.log('[gardenmap]', ...x);

const results = [];
const pageErrors = [];
const out = resultFile('gardenmap', () => pageErrors);
const pages = {};
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    out.add(name, true, detail ?? '');
    log(`PASS ${name}${detail ? ` — ${detail}` : ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  } catch (err) {
    results.push({ name, ok: false });
    out.add(name, false, String(err?.message ?? err));
    log(`FAIL ${name} — ${String(err?.stack ?? err)} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    for (const [l, p] of Object.entries(pages)) {
      if (!p || p.isClosed()) continue;
      await shot(p, `fail-${name.split('.')[0]}-${l}`);
      const s = await snap(p).catch(() => null);
      log(`  ${l}: garden ${JSON.stringify(s?.garden?.plots)}; ui ${JSON.stringify(s?.ui && { ...s.ui, rawChat: undefined })}; at ${JSON.stringify(s?.local && { x: s.local.x, z: s.local.z })}`);
    }
  }
}

// --- privacy: no profile id in a garden frame, no id or name in a garden panel --------------------------------
const pids = new Set();
const frames = { garden: 0, leaks: [], raw: [] };
const panelTexts = [];
/** A Colyseus ROOM_DATA frame (13) whose type ("garden" / "garden_result") follows its length byte. */
function scanFrame(label, payload, decoded = false) {
  const text = typeof payload === 'string' ? payload : Buffer.from(payload).toString('latin1');
  if (!decoded && !(text.charCodeAt(0) === 13 && text.indexOf('garden') === 2)) return;
  frames.garden++;
  frames.raw.push([label, text]);
}
function leaks() {
  const found = [];
  const needles = [...pids, ...Object.values(NAMES)].filter(Boolean);
  for (const [label, text] of frames.raw) for (const n of needles) if (text.includes(n)) found.push(`frame ${label}: ${n}`);
  for (const [label, text] of panelTexts) for (const n of needles) if (text.includes(n)) found.push(`panel ${label}: ${n}`);
  return found;
}
/** Keep the text of whatever garden sheet the page shows (checked for ids and names in check 4). */
async function keepPanelText(page, label) {
  const t = await page.evaluate(() => [...document.querySelectorAll('[data-testid=panel-garden-box], [data-testid=panel-garden-plot]')].map((e) => e.textContent ?? '').join(' | ')).catch(() => '');
  if (t) panelTexts.push([label, t]);
}
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label}: pageerror ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(`${label}: ${m.text()}`);
  });
  page.on('websocket', (ws) => ws.on('framereceived', (f) => scanFrame(label, f.payload)));
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 82 }).catch(() => undefined);
}
const NO_PERF_PROMPT = `try { localStorage.setItem('elsewhere.perfPrompt.v1', 'answered:0'); } catch {}`;
const ready = (s) => s?.local?.ready && s.navReady && s.garden?.synced;

async function guest(name) {
  const r = await fetch(`${server.url}/api/session/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
  assert(r.ok, `guest session ${r.status}`);
  return (await r.json()).token;
}
async function admin(method, p) {
  const r = await fetch(`${server.url}${p}`, { method, headers: { authorization: `Bearer ${ADMIN}` } });
  const text = await r.text();
  assert(r.ok, `admin ${method} ${p}: ${r.status} ${text.slice(0, 200)}`);
  return JSON.parse(text);
}

// --- garden days (the server's clock: same machine) ---------------------------------------------------------
const dayOf = (t = Date.now()) => Math.floor(t / DAY);
const left = () => DAY - (Date.now() % DAY);
async function nextDay() {
  await sleep(left() + 1500);
}
/** At least `ms` of this garden day left, else wait for the next one. */
async function within(ms, what) {
  const l = left();
  if (l < ms) {
    log(`timing: ${what}: ${l} ms of the garden day left, waiting for the next day`);
    await sleep(l + 300);
  }
}

// --- protocol players (the other gardeners; as e2e:gardenlook's) ----------------------------------------------
function findPath(from, to, range) {
  const G = 0.5;
  const key = (i, j) => `${i},${j}`;
  const pt = (i, j) => ({ x: i * G, z: j * G });
  const radius = CONFIG.movement.playerRadius + 0.12;
  const walk = new Map();
  const ok = (i, j) => {
    const k = key(i, j);
    if (!walk.has(k)) walk.set(k, isWalkable(pt(i, j), radius));
    return walk.get(k);
  };
  const [si, sj] = [Math.round(from.x / G), Math.round(from.z / G)];
  const h = (i, j) => Math.hypot(i * G - to.x, j * G - to.z);
  const open = [[h(si, sj), 0, si, sj]];
  const came = new Map([[key(si, sj), null]]);
  const cost = new Map([[key(si, sj), 0]]);
  for (let iter = 0; open.length && iter < 400_000; iter++) {
    let bi = 0;
    for (let n = 1; n < open.length; n++) if (open[n][0] < open[bi][0]) bi = n;
    const [, g, i, j] = open.splice(bi, 1)[0];
    if (h(i, j) <= range) {
      const route = [];
      for (let k = key(i, j); k; k = came.get(k)) {
        const [x, z] = k.split(',').map(Number);
        route.unshift(pt(x, z));
      }
      return route;
    }
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const [ni, nj] = [i + di, j + dj];
      if (!ok(ni, nj) || (di && dj && (!ok(i + di, j) || !ok(i, j + dj)))) continue;
      const ng = g + Math.hypot(di, dj) * G;
      const k = key(ni, nj);
      if (ng < (cost.get(k) ?? Infinity)) {
        cost.set(k, ng);
        came.set(k, key(i, j));
        open.push([ng + h(ni, nj), ng, ni, nj]);
      }
    }
  }
  return null;
}
async function protocolPlayer(token, label) {
  const room = await new Client(server.url.replace(/^http/, 'ws')).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token });
  const got = [];
  const pl = { room, got, pos: null, seq: 0, req: 0, label };
  room.onMessage('*', (type, m) => {
    got.push({ type, m });
    if (type === S2C.correction && pl.pos && m) pl.pos = { x: m.x, z: m.z };
    if (String(type).startsWith('garden')) scanFrame(label, JSON.stringify(m), true);
  });
  for (let i = 0; i < 100 && !room.state.players?.get(room.sessionId); i++) await sleep(100);
  assert(room.state.players?.get(room.sessionId), `${label}: own player state`);
  return pl;
}
async function protocolWalk(pl, target, range) {
  const me = pl.room.state.players.get(pl.room.sessionId);
  pl.pos = { x: me.x, z: me.z };
  const route = findPath(pl.pos, target, range);
  assert(route, `${pl.label}: no path to ${JSON.stringify(target)}`);
  for (const wp of route)
    for (let guard = 0; guard < 400; guard++) {
      const [dx, dz] = [wp.x - pl.pos.x, wp.z - pl.pos.z];
      const d = Math.hypot(dx, dz);
      if (d < 0.05) break;
      const k = Math.min(1, 0.38 / d);
      pl.pos = { x: pl.pos.x + dx * k, z: pl.pos.z + dz * k };
      pl.room.send(C2S.move, { x: pl.pos.x, z: pl.pos.z, rot: Math.atan2(dx, dz), anim: 'run', seq: ++pl.seq });
      await sleep(1000 / 15);
    }
  pl.room.send(C2S.move, { x: pl.pos.x, z: pl.pos.z, rot: 0, anim: 'idle', seq: ++pl.seq });
  await sleep(300);
}
async function ask(pl, type, payload) {
  const reqId = ++pl.req;
  const k = pl.got.length;
  pl.room.send(type, { reqId, ...payload });
  for (let i = 0; i < 200; i++) {
    const r = pl.got.slice(k).find((g) => g.type === S2C.gardenResult && g.m?.reqId === reqId);
    if (r) return r.m;
    await sleep(50);
  }
  throw new Error(`${pl.label}: no answer to ${type} ${JSON.stringify(payload)}`);
}
async function plantAt(pl, plotId, { water = true } = {}) {
  await protocolWalk(pl, getInteractable('station_garden_box').position, 1.0);
  const t = await ask(pl, C2S.gardenTake, {});
  assert(t.ok, `${pl.label} take: ${JSON.stringify(t)}`);
  await protocolWalk(pl, getInteractable(plotId).position, 0.7);
  const p = await ask(pl, C2S.gardenPlant, { plotId });
  assert(p.ok, `${pl.label} plants ${plotId}: ${JSON.stringify(p)}`);
  if (water) {
    const w = await ask(pl, C2S.gardenWater, { plotId });
    assert(w.ok, `${pl.label} waters ${plotId}: ${JSON.stringify(w)}`);
  }
}

/**
 * The planters water their own plants once each garden day while the checks run (a plant left three garden days
 * without water withers: 60 s at the test day), so the garden stays mixed: plot 5 a sprout then a bud, plot 3 a
 * seed then a sprout. Each walks over from its spot west of the beds, waters and walks back.
 */
const keeper = { on: false, done: null, log: [], plan: [] };
function startKeeper(plan) {
  keeper.on = true;
  keeper.plan = plan;
  keeper.done = (async () => {
    let last = dayOf();
    while (keeper.on) {
      const d = dayOf();
      if (d !== last && Date.now() % DAY > 1500 && left() > 8000) {
        last = d;
        for (const [pl, id, home] of [...keeper.plan]) {
          if (!keeper.on) break;
          try {
            await protocolWalk(pl, getInteractable(id).position, 0.7);
            const w = await ask(pl, C2S.gardenWater, { plotId: id });
            keeper.log.push(`${pl.label} ${id.slice(-1)} ${w.ok ? 'ok' : w.error}`);
            await protocolWalk(pl, home, 0.3);
          } catch (err) {
            keeper.log.push(`${pl.label} ${id.slice(-1)} ${String(err?.message ?? err).slice(0, 80)}`);
          }
        }
      }
      await sleep(400);
    }
  })();
}

// --- the map on a page ----------------------------------------------------------------------------------------
const PANEL = (id) => (id === 'station_garden_box' ? 'panel-garden-box' : 'panel-garden-plot');
const plotOf = (s, id) => s?.garden?.plots?.find((p) => p.id === id);
/** The cells of the map in the open garden sheet (the order on screen, and what each says). */
async function mapCells(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-testid=garden-map] [data-testid=garden-map-cell]')].map((e) => ({
      id: e.getAttribute('data-plot'),
      row: e.getAttribute('data-row'),
      stage: e.getAttribute('data-stage'),
      kind: e.getAttribute('data-kind'),
      mine: e.getAttribute('data-mine') === '1',
      watered: e.getAttribute('data-watered') === '1',
      open: e.classList.contains('is-open'),
      text: (e.textContent ?? '').trim(),
    })),
  );
}
const cellOf = async (page, id) => (await mapCells(page)).find((c) => c.id === id);
/** Wait until the open sheet's map shows `pred` for plot `id`. */
async function waitCell(page, id, pred, label, timeout = 10_000) {
  const t0 = Date.now();
  let c = null;
  while (Date.now() - t0 < timeout) {
    c = await cellOf(page, id);
    if (c && pred(c)) return c;
    await sleep(150);
  }
  throw new Error(`timed out waiting for ${label}; cell ${JSON.stringify(c)}`);
}
/** The open garden sheet's title (station name) or ''. */
async function sheetTitle(page) {
  return page.evaluate(() => document.querySelector('[data-testid=panel-garden-box] .sheet__title, [data-testid=panel-garden-plot] .sheet__title')?.textContent ?? '').catch(() => '');
}
/** Open a garden station's sheet the way a player does in the world (lib/phone useThing: walk up, tap it). */
async function openStation(page, id) {
  const name = getInteractable(id).name;
  for (let i = 0; i < 3; i++) {
    if ((await sheetTitle(page)) === name) return;
    if (await page.$('[data-testid=sheet-close]')) await closePanel(page);
    // Cycle 12 QA: a hop tap on the way can land on the other player (A and B both stand at plot 1 after check 2)
    // and open their player card; useThing never closes a sheet, so it then aimed for 90 s under the card and
    // threw ("not on screen … within player-card"). Logged; the card is closed above on the next try.
    try {
      await useThing(page, id, { panel: PANEL(id), near: 1.0, timeout: 90_000 });
    } catch (err) {
      const panel = (await snap(page))?.ui?.panel;
      if (i === 2 || !panel || panel === 'activity') throw err; // 'activity': a garden sheet (not a stray one)
      log(`openStation ${id}: a sheet the suite did not open (${panel}) was in the way; closing it and trying again (${String(err.message).slice(0, 160)})`);
      continue;
    }
    if ((await sheetTitle(page)) === name) return;
  }
  assert(false, `${id}: its sheet did not open (got "${await sheetTitle(page)}")`);
}
/** Tap / click a cell of the open sheet's map, then wait for that plot's own sheet (a walk first if out of reach). */
async function tapCell(page, id, { settle = true } = {}) {
  const name = getInteractable(id).name;
  const sel = `[data-testid=garden-map-cell][data-plot=${id}]`;
  const t0 = Date.now();
  await press(page, sel);
  await page.waitForFunction((n) => document.querySelector('[data-testid=panel-garden-plot] .sheet__title')?.textContent === n, name, { timeout: 90_000 });
  const opened = Date.now() - t0;
  if (!settle) return { opened, at: (await snap(page)).local };
  // The walk (if any) is over when the position holds still.
  let prev = (await snap(page)).local;
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    const now = (await snap(page)).local;
    if (Math.hypot(now.x - prev.x, now.z - prev.z) < 0.005) break;
    prev = now;
  }
  return { opened, at: (await snap(page)).local };
}
/** Press a garden action button and wait for the server's answer (snapshot().garden.last). */
async function act(page, btn) {
  const before = (await snap(page)).garden.last?.reqId ?? 0;
  await press(page, `[data-testid=${btn}]`);
  const s = await waitSnap(page, (q) => (q.garden.last?.reqId ?? 0) > before, `${btn} answered`, 30_000);
  return s.garden.last;
}
/** Check 4: the map's cells and the sheet's action button are uncovered and the button above the fold. */
async function layoutOf(page) {
  return page.evaluate(() => {
    const sheet = document.querySelector('[data-testid=panel-garden-box], [data-testid=panel-garden-plot]');
    if (!sheet) return { error: 'no garden sheet' };
    const body = sheet.querySelector('.sheet__body') ?? sheet;
    const sr = sheet.getBoundingClientRect();
    const br = body.getBoundingClientRect();
    const H = window.innerHeight;
    const W = window.innerWidth;
    const hit = (el) => {
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const at = document.elementFromPoint(x, y);
      const on = !!at && (at === el || el.contains(at));
      const what = at ? `${at.tagName.toLowerCase()}${at.closest('[data-testid]') ? `<${at.closest('[data-testid]').getAttribute('data-testid')}>` : ''}` : 'nothing';
      return { on, what, rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] };
    };
    const cells = [...sheet.querySelectorAll('[data-testid=garden-map-cell]')].map((e) => ({ id: e.getAttribute('data-plot'), ...hit(e) }));
    const button = sheet.querySelector('.garden__actions .btn, [data-testid=garden-plant], [data-testid=garden-water], [data-testid=garden-take]');
    const b = button ? hit(button) : null;
    const r = button?.getBoundingClientRect();
    // Every button of the sheet (the map's cells, the action) clear of the on-screen controls that are not under
    // the sheet (as e2e:seedhouse's check 5: joystick, action, camera, jump buttons and the bottom nav).
    const over = [];
    for (const btn of sheet.querySelectorAll('button')) {
      const q = btn.getBoundingClientRect();
      if (q.width < 1) continue;
      for (const c of ['[data-testid=joystick]', '[data-testid=touch-action]', '[data-testid=camera-buttons]', 'nav.nav', '.ew-touch-jump']) {
        for (const x of document.querySelectorAll(c)) {
          const r = x.getBoundingClientRect();
          if (r.width < 1 || r.height < 1) continue;
          const shown = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if (!shown || !(shown === x || x.contains(shown))) continue;
          if (q.left < r.right && r.left < q.right && q.top < r.bottom && r.top < q.bottom) over.push(`${btn.getAttribute('data-plot') ?? btn.getAttribute('data-testid') ?? btn.textContent} over ${c}`);
        }
      }
    }
    const visBottom = Math.min(H, sr.bottom, br.bottom);
    const fold = r ? r.bottom <= visBottom + 0.5 && r.top >= Math.max(0, sr.top) : false;
    return { W, H, sheet: [Math.round(sr.left), Math.round(sr.top), Math.round(sr.width), Math.round(sr.height)], scrollTop: body.scrollTop, peek: sheet.className.includes('sheet--peek'), cells, over, button: b && { ...b, testid: button.getAttribute('data-testid'), fold } };
  });
}

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
// Staging boot: a 2-minute world day from 07:12 reaches about noon in ~22 s; the real server keeps that time.
let server = createServer({ ...serverOpts, env: { ...gardenEnv, DAY_LENGTH_MINUTES: '2' } });
await server.start();
await sleep(22_000);
await server.stop();
server = createServer({ ...serverOpts, env: { ...gardenEnv, DAY_LENGTH_MINUTES: '100000' } });
await server.start();
log(`server ${server.url}; data dir ${server.dataDir}; garden day ${DAY / 1000} s`);
const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'gardenmap' });
const planters = [];
let a;
let b;
/** Just north of the seed box, on the path in (e2e:seedhouse's BOX_FRONT). */
const BOX_FRONT = { x: -40.6, z: 28.9 };
/** On the path in, 4.4 m from the box, clear of the beds (e2e:seedhouse's PATH_IN). */
const PATH_IN = { x: -38, z: 27 };
/** West of the beds (e2e:seedhouse's ASIDE): the protocol players wait there. */
const ASIDE = [{ x: -44.2, z: 33.2 }, { x: -44.6, z: 34.6 }];
const PIXEL7 = devices['Pixel 7'].viewport;
let kindA = null;
try {
  const tokA = await guest(NAMES.A);
  const tokB = await guest(NAMES.B);
  const ptok = [await guest(NAMES.P1), await guest(NAMES.P2)];
  const ctx = async (opts, token, label) => {
    const x = await browser.newContext({ ...opts, locale: 'en-GB' });
    await x.addInitScript(NO_PERF_PROMPT);
    await x.addInitScript(`try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(token)}); } catch {}`);
    const pg = await x.newPage();
    watch(pg, label);
    return pg;
  };
  a = await ctx({ viewport: { width: 1440, height: 900 } }, tokA, 'A(desktop)');
  b = await ctx({ ...devices['Pixel 7'] }, tokB, 'B(phone)');
  b.__touch = true;
  Object.assign(pages, { A: a, B: b });
  for (const pg of [a, b]) await pg.goto(`${server.url}/?autojoin=1`);
  const [sa, sb] = [await waitSnap(a, ready, 'A joined', 150_000), await waitSnap(b, ready, 'B joined', 150_000)];
  pids.add(sa.world?.self?.profileId).add(sb.world?.self?.profileId);
  for (const [s, l] of [[sa, 'A'], [sb, 'B']]) assert(s.garden.plots.length === 6 && s.garden.plots.every((q) => !q.stage), `${l}: six empty plots, nothing seeded`);
  for (let i = 0; i < ptok.length; i++) planters.push(await protocolPlayer(ptok[i], `P${i + 1}`));
  const players = (await admin('GET', '/api/admin/players')).players;
  for (const pl of planters) {
    const id = players.find((q) => q.sessionId === pl.room.sessionId)?.profileId;
    assert(id, `${pl.label} profile id`);
    pids.add(id);
  }
  const [P1, P2] = planters;
  // The pages come over with the keys while P1 plants and waters plot 5 (a sprout on the next garden day).
  const t0 = Date.now();
  // (Planted only after the walks: an unwatered plant withers after three garden days, 60 s here.)
  await Promise.all([keyboardRoute(a, [BOX_FRONT], { timeout: 150_000 }), keyboardRoute(b, [PATH_IN], { timeout: 150_000 })]);
  await plantAt(P1, 'garden_plot_5');
  await protocolWalk(P1, ASIDE[0], 0.3);
  await nextDay();
  await plantAt(P2, 'garden_plot_3', { water: false });
  await protocolWalk(P2, ASIDE[1], 0.3);
  startKeeper([[P1, 'garden_plot_5', ASIDE[0]], [P2, 'garden_plot_3', ASIDE[1]]]);
  const mixed = (s) => !!plotOf(s, 'garden_plot_5')?.stage && plotOf(s, 'garden_plot_5')?.stage !== 'seed' && !!plotOf(s, 'garden_plot_3')?.stage;
  try {
    await Promise.all([waitSnap(a, mixed, 'A sees the sprout and the seed', 15_000), waitSnap(b, mixed, 'B sees the sprout and the seed', 15_000)]);
  } catch (err) {
    throw new Error(`${err.message}; A's garden ${JSON.stringify((await snap(a))?.garden?.plots)}`);
  }
  log(`set-up ${((Date.now() - t0) / 1000).toFixed(1)} s: ${JSON.stringify((await snap(a)).garden.plots.filter((q) => q.stage).map((q) => `${q.id}:${q.stage}:${q.kind}`))}`);

  await check('1. A plants plot 1 (from its map); B opens the seed box: B’s map shows plot 1’s stage and no “yours”, A’s shows “yours”', async () => {
    await openStation(a, 'station_garden_box');
    const order = (await mapCells(a)).map((c) => c.id.replace('garden_plot_', '')).join('');
    assert(order === '321654', `cell order ${order} (want 3 2 1 / 6 5 4)`);
    // A held packet lasts the garden day it was taken and the next (20-40 s at the test day). So A first walks to
    // plot 1 with its cell (a tap out of reach), then opens the seed box again from there (both within reach of
    // that spot) and takes the packet at the start of a garden day; the second tap on plot 1's cell is then in
    // reach and opens its sheet at once. (Under load 14+ a take, walk and plant once took 51 s.)
    const walk1 = await tapCell(a, 'garden_plot_1');
    await openStation(a, 'station_garden_box');
    await within(DAY - 4000, 'check 1: take, plot 1, plant');
    const tTake = Date.now();
    const rt = await act(a, 'garden-take');
    assert(rt.ok, `A's take ${JSON.stringify(rt)}`);
    kindA = (await waitSnap(a, (s) => !!s.garden.packet, 'A holds a packet', 10_000)).garden.packet;
    // (The sheet opens only once the server has A within reach: plant straight away, the packet's time is short.)
    const tap = await tapCell(a, 'garden_plot_1', { settle: false });
    const near = Math.hypot(tap.at.x - getInteractable('garden_plot_1').position.x, tap.at.z - getInteractable('garden_plot_1').position.z);
    const rp = await act(a, 'garden-plant');
    const takeToPlant = Date.now() - tTake;
    assert(rp.ok, `A plants plot 1 ${JSON.stringify(rp)} (${takeToPlant} ms after the take)`);
    const ca = await waitCell(a, 'garden_plot_1', (c) => c.stage === 'seed', 'A’s map shows the seed');
    assert(ca.mine && ca.kind === kindA && /yours/.test(ca.text), `A's cell ${JSON.stringify(ca)}`);
    // P1 waters A's plant once a day from now on (unwatered it would wither within 60 s of test days).
    keeper.plan.push([P1, 'garden_plot_1', ASIDE[0]]);
    assert(ca.open, `plot 1's own cell is outlined in its sheet: ${JSON.stringify(ca)}`);
    await keepPanelText(a, 'A plot 1');
    await openStation(b, 'station_garden_box');
    const cb = await waitCell(b, 'garden_plot_1', (c) => !['empty', 'resting'].includes(c.stage), 'B’s map shows A’s plant');
    assert(!cb.mine && !/yours/.test(cb.text) && cb.kind === kindA, `B's cell ${JSON.stringify(cb)}`);
    const all = await mapCells(b);
    const say = (id) => all.find((c) => c.id === id);
    const planted = (c) => c && !['empty', 'resting'].includes(c.stage);
    assert(planted(say('garden_plot_5')) && planted(say('garden_plot_3')) && say('garden_plot_2').stage === 'empty', `a mixed garden on B's map ${JSON.stringify(all)}`);
    assert(!all.some((c) => c.mine || /yours/.test(c.text)), `nothing is B's: ${JSON.stringify(all)}`);
    await keepPanelText(b, 'B seed box');
    await cameraSettled(b, 6_000);
    await shot(b, 'gardenmap-phone-box');
    return `order 3 2 1 / 6 5 4; A's packet ${kindA}, plot 1's sheet ${walk1.opened} ms after the cell tap from the box (a walk), ${tap.opened} ms after the tap in reach (${near.toFixed(2)} m), planted ${takeToPlant} ms after the take; A: "${ca.text}"; B: "${cb.text}"; B's map: ${all.map((c) => `${c.id.slice(-1)} ${c.stage}`).join(', ')}`;
  });

  await check('2. B waters plot 1 from its sheet (opened from B’s map): B’s cell shows “watered today”, A’s does not', async () => {
    const tap = await tapCell(b, 'garden_plot_1');
    await within(10_000, 'check 2: water and read both maps');
    const d = dayOf();
    const rw = await act(b, 'garden-water');
    assert(rw.ok, `B waters ${JSON.stringify(rw)}`);
    const cb = await waitCell(b, 'garden_plot_1', (c) => c.watered, 'B’s cell watered today');
    assert(/watered today/.test(cb.text) && !cb.mine, `B's cell ${JSON.stringify(cb)}`);
    // A's copy changes too (the plot was pushed to everyone); A's flag must not.
    await sleep(1200);
    const ca = await cellOf(a, 'garden_plot_1');
    assert(dayOf() === d, 'the reads crossed a garden day');
    assert(ca && !ca.watered && !/watered today/.test(ca.text) && ca.mine, `A's cell ${JSON.stringify(ca)}`);
    await keepPanelText(b, 'B plot 1');
    await keepPanelText(a, 'A plot 1 after');
    return `plot 1's sheet ${tap.opened} ms after B's cell tap (B ${Math.hypot(tap.at.x - getInteractable('garden_plot_1').position.x, tap.at.z - getInteractable('garden_plot_1').position.z).toFixed(2)} m from it); B: "${cb.text}"; A: "${ca.text}"`;
  });

  await check('3. B at the seed box taps plot 6’s cell (out of reach): walks, plot 6’s sheet opens, the server has B within reach; its map shows plot 3 (back-row case)', async () => {
    await openStation(b, 'station_garden_box');
    const it = getInteractable('garden_plot_6');
    const from = (await snap(b)).local;
    const before = Math.hypot(from.x - it.position.x, from.z - it.position.z);
    const reach = it.radius + CONFIG.interaction.serverSlack;
    assert(before > reach, `B already within reach of plot 6 (${before.toFixed(2)} m)`);
    const { opened, at } = await tapCell(b, 'garden_plot_6');
    const sid = (await snap(b)).sessionId;
    const seen = P1.room.state.players.get(sid);
    assert(seen, `P1 does not see B (${sid})`);
    const onServer = Math.hypot(seen.x - it.position.x, seen.z - it.position.z);
    assert(onServer <= reach + 1e-6, `B on the server ${onServer.toFixed(2)} m from plot 6 > ${reach}`);
    const c6 = await cellOf(b, 'garden_plot_6');
    assert(c6?.open, `plot 6's cell outlined: ${JSON.stringify(c6)}`);
    const c3 = await cellOf(b, 'garden_plot_3');
    const v3 = plotOf(await snap(b), 'garden_plot_3');
    assert(c3 && v3?.stage && c3.stage === v3.stage && c3.row === 'front' && c3.text.includes(['', 'just planted', 'sprouting', 'in bud', 'in flower'][['', 'seed', 'sprout', 'bud', 'flower'].indexOf(v3.stage)] || '?'), `plot 3 from the back row: cell ${JSON.stringify(c3)}, garden ${JSON.stringify(v3)}`);
    await keepPanelText(b, 'B plot 6');
    await cameraSettled(b, 6_000);
    await shot(b, 'gardenmap-phone-back-row');
    // The desktop seed box sheet with the mixed garden (A's own plant, B's watering not A's).
    await openStation(a, 'station_garden_box');
    await cameraSettled(a, 6_000);
    await shot(a, 'gardenmap-desktop-box');
    await keepPanelText(a, 'A seed box');
    return `B ${before.toFixed(2)} m from plot 6 at the box; sheet ${opened} ms after the tap; B stopped at (${at.x.toFixed(2)}, ${at.z.toFixed(2)}), on the server ${onServer.toFixed(2)} m from the station (reach ${reach}); plot 3 from there: "${c3.text}"`;
  });

  await check('4. 390x844 and 844x390, both sheets: map and action button uncovered, the button above the fold; zero console errors; no id or name in garden frames or panels', async () => {
    const rows = [];
    for (const [w, h] of [[390, 844], [844, 390]]) {
      await b.setViewportSize({ width: w, height: h });
      await sleep(900);
      for (const id of w < h ? ['garden_plot_6', 'station_garden_box'] : ['station_garden_box', 'garden_plot_6']) {
        if ((await sheetTitle(b)) !== getInteractable(id).name) {
          if (id === 'station_garden_box') await openStation(b, id);
          else await tapCell(b, id);
        }
        await cameraSettled(b, 6_000);
        await sleep(500);
        const L = await layoutOf(b);
        assert(!L.error, L.error);
        const bad = L.cells.filter((c) => !c.on);
        assert(L.cells.length === 6 && !bad.length, `${w}x${h} ${id}: cells covered ${JSON.stringify(bad)}`);
        assert(L.button?.on, `${w}x${h} ${id}: button covered ${JSON.stringify(L.button)}`);
        assert(!L.over.length, `${w}x${h} ${id}: ${L.over.join(', ')}`);
        assert(L.button.fold && L.scrollTop === 0, `${w}x${h} ${id}: button below the fold ${JSON.stringify({ button: L.button.rect, sheet: L.sheet, scrollTop: L.scrollTop })}`);
        rows.push(`${w}x${h} ${id === 'station_garden_box' ? 'box' : 'plot 6'}: sheet ${L.sheet.join(',')}${L.peek ? ' (peek)' : ''}, map ${L.cells[0].rect[1]}-${Math.max(...L.cells.map((c) => c.rect[1] + c.rect[3]))}, button ${L.button.testid} y ${L.button.rect[1]}-${L.button.rect[1] + L.button.rect[3]}`);
        await keepPanelText(b, `B ${w}x${h} ${id}`);
        if (w > h && id === 'garden_plot_6') await shot(b, 'gardenmap-phone-landscape-back-row');
      }
    }
    await b.setViewportSize(PIXEL7);
    const found = leaks();
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    assert(found.length === 0, `ids or names: ${found.slice(0, 5).join(', ')}`);
    return `${rows.join('; ')}; planters' daily watering: ${keeper.log.join(', ')}; ${frames.garden} garden frames and ${panelTexts.length} panel texts scanned for ${pids.size} profile ids and ${Object.keys(NAMES).length} names: none; no console errors`;
  });
} catch (err) {
  results.push({ name: 'script', ok: false });
  out.add('script', false, String(err?.stack ?? err));
  log(`FAIL script — ${String(err?.stack ?? err)}`);
} finally {
  keeper.on = false;
  await keeper.done?.catch(() => undefined);
  for (const pl of planters) await pl.room.leave().catch(() => undefined);
  await browser.close().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
log(`${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
