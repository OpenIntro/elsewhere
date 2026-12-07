#!/usr/bin/env node
/**
 * Brief SF (cycle 09) — snowball fights between players who both switched Snow play on, end to end against
 * the REAL production build. The server decides every throw (server/src/snowplay); the pages only draw it.
 *
 *   npm run build && npm run e2e:snowplay
 *
 * Own production server (scripts/lib/server.mjs; port $SNOWPLAY_PORT or 2720, fresh temp DATA_DIR) with
 * WEATHER_ENABLED=1 WEATHER_FORCE_COVER=0.6 SEASON_FORCE=winter and an ADMIN_TOKEN (POST /api/admin/weather
 * takes the snow away during the run); also WEATHER_FORCE=clear and FESTIVE_FORCE=off so no falling snow or
 * festive pieces change the frame between runs. Client A: desktop 1440x900. Client B: Pixel 7 emulation
 * (touch). C and D: protocol clients (guest sessions over the real socket, walking with server-validated
 * C2S.move). A's own session token also drives a short-lived protocol client for the block and whispers.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A opts in by Settings → Snow play, B by the top-bar pill; A throws at B from B's player card and with F;
 *     B throws with the touch button; both pages get every throw (`snapshot().snowplay.events`, equal ids)
 *     and draw its arc and puff (`snapshot().snowballs.landed`)
 *  2. B switches Snow play off; once the server acknowledged it (B's answer, A's roster), A's next throw (the
 *     card's own client path, which does not look at the roster) and a forged raw C2S.snowball from A's socket
 *     are refused by the server with the neutral text; no event reaches B; then B switches back on
 *  3. A blocks C (C opted in): within a second A's roster drops C and C's drops A (R21: per viewer); C's throw
 *     at A and A's at C refused with the same neutral text as a target who is not playing; C's 7th throw at D
 *     within a minute refused `rate_limited` (the first 6 land; they reach B and D, never A); A's throw at B
 *     reaches D, never C; D's throw from 13 m (between the server's positions of C and D) refused `too_far`;
 *     D's throw from inside the Café refused `indoors`; no refused throw is announced to anyone
 *  4. Admin cover 0: throws from A (client path and forged), B, C and D all refused `no_snow`; the pill is
 *     gone on A and B and B's button is gone
 *  5. Pixel 7 (a fresh page in B's browser): no snowball mesh from the join until the first throw; the button
 *     passes the gap rules at all nine viewports (elementFromPoint at its centre is the button; ≥ 8 px from
 *     the joystick, action and jump buttons, camera buttons, toasts, chat preview and nav; gone in build mode
 *     at every size and under a peek sheet); after the first throws ≤ +1 draw call while flying
 *     (`maxDrawsPerFrame` ≤ 1), `programs` unchanged; zero console errors on every page
 *  6. Fast throwing for 20 s (A presses F every 120 ms, B taps the button every 150 ms): every answer ok — no
 *     `rate_limited`, no mute or rate toast; the client's pace mirror held throws back as "not yet" instead
 *  7. The invitation note (fresh browsers E and G): shown when the ball lands within 8 m (not when the throw
 *     arrives), "Not now" closes it, and it never shows again in that browser (same page, Snow play on/off,
 *     reload); G blocked C: C's ball landing next to G never reaches G (no event, no note), D's does; G is a
 *     phone: its note's two buttons are measured at the nine rule-8 viewports (on screen, uncovered, ≥ 8 px
 *     from the camera buttons and every other control), then a tap on Not now closes it
 *
 * Pace: every page throw goes through the client's own pace mirror (`createSnowballPacer`; `clientThrow`
 * waits until it allows one), so the suite never trips a server pace limit it does not mean to.
 *
 * Env: SNOWPLAY_PORT, SNOWPLAY_SHOTS (screenshot dir; default none), SNOWPLAY_CLIENT_DIST (serve another
 * client build; the static server refuses paths containing `.claude`), SNOWPLAY_VERBOSE=1, E2E_RESULT.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@colyseus/sdk';
import { C2S, CONFIG, FOUNTAIN, PieceIndex, ROOM_NAME, S2C, SNOWBALL_REFUSAL_TEXT, interiorAnchor, interiorAt, isWalkable, snowOutdoors, snowballLineClear } from '@elsewhere/shared';
import { assert, hopToward, onCanvas, query, sleep, snap, waitSnap } from './lib/browser.mjs';
import { createServer } from './lib/server.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.SNOWPLAY_PORT ?? 2720);
const SHOTS = shotsDir(process.env.SNOWPLAY_SHOTS, null, ROOT);
const ADMIN_TOKEN = `snowplay-admin-${Math.random().toString(36).slice(2, 14)}`;
const env = {
  WEATHER_ENABLED: '1',
  WEATHER_FORCE: 'clear',
  WEATHER_FORCE_COVER: '0.6',
  SEASON_FORCE: 'winter',
  FESTIVE_FORCE: 'off',
  // Pinned against the run's E2E_YETI=on / YETI_FORCE: winter with snow lying brings the yeti out.
  YETI_ENABLED: '0',
  ADMIN_TOKEN,
  ...(process.env.SNOWPLAY_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.SNOWPLAY_CLIENT_DIST) } : {}),
};
const server = createServer({ port: PORT, env, label: 'snowplay', verbose: !!process.env.SNOWPLAY_VERBOSE, tmpPrefix: 'elsewhere-snowplay-' });
const BASE = server.url;

const log = (...x) => console.log('[snowplay]', ...x);
const pageErrors = [];
const out = resultFile('snowplay', () => pageErrors);
const results = [];
const pages = {};
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  out.add(name, ok, detail);
  console.log(`[snowplay] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    record(name, true, `${detail ?? ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`.trim());
  } catch (err) {
    record(name, false, String(err?.message ?? err));
    for (const [label, page] of Object.entries(pages)) if (page && !page.isClosed()) await shot(page, `fail-${name.split('.')[0]}-${label}`);
  }
}
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label} pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(`${label} console.error: ${m.text()}`);
  });
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch((e) => log('screenshot failed', name, e.message));
}
async function admin(body) {
  const r = await fetch(`${BASE}/api/admin/weather`, { method: 'POST', headers: { 'content-type': 'application/json', Authorization: `Bearer ${ADMIN_TOKEN}` }, body: JSON.stringify(body) });
  assert(r.ok, `admin weather ${JSON.stringify(body)}: HTTP ${r.status}`);
  return r.json().catch(() => null);
}
async function rest(p, body) {
  const r = await fetch(BASE + p, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const json = await r.json().catch(() => null);
  assert(r.ok, `${p}: HTTP ${r.status} ${JSON.stringify(json)}`);
  return json;
}

const LOW_GFX = `try { if (!localStorage.getItem('elsewhere.settings.v1')) localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
const joined = (s) => s?.local?.ready && s.navReady && s.build?.synced && s.weather?.payload && s.snowplay && s.snowballs;
const NEUTRAL = SNOWBALL_REFUSAL_TEXT.unavailable;
const SELECTOR = {
  pill: '[data-testid=hud-snowplay]',
  button: '[data-testid=touch-snowball]',
  jump: '[data-testid=touch-jump]',
};

// --- protocol clients (C, D and A's own token) ----------------------------------------------------------------
const proto = [];
class Proto {
  constructor(name) {
    this.name = name;
    this.inbox = new Map();
    this.seq = 0;
  }
  async connect(token) {
    if (!token) {
      const session = await rest('/api/session/guest', { name: this.name });
      token = session.token;
    }
    this.token = token;
    this.room = await new Client(BASE.replace(/^http/, 'ws')).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token, name: this.name });
    for (const type of Object.values(S2C)) this.room.onMessage(type, (p) => this.push(type, p));
    this.room.onMessage('*', () => undefined);
    const welcome = await this.next(S2C.welcome, () => true, 10_000);
    assert(welcome, `${this.name}: no welcome`);
    this.sid = welcome.sessionId;
    await this.until(() => this.me(), 'own player state');
    proto.push(this);
    return this;
  }
  push(type, p) {
    if (!this.inbox.has(type)) this.inbox.set(type, []);
    this.inbox.get(type).push(p);
    if (type === S2C.correction && this.pos) this.pos = { x: p.x, z: p.z };
  }
  got(type, pred = () => true) {
    return (this.inbox.get(type) ?? []).filter(pred);
  }
  async next(type, pred = () => true, timeout = 5000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const hit = this.got(type, pred)[0];
      if (hit) return hit;
      await sleep(25);
    }
    return null;
  }
  async until(fn, label, timeout = 8000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const v = fn();
      if (v) return v;
      await sleep(25);
    }
    throw new Error(`${this.name}: timed out waiting for ${label}`);
  }
  me() {
    return this.room.state.players?.get(this.sid);
  }
  send(type, payload) {
    this.room.send(type, payload);
  }
  /** Throw at a session id; resolves to the server's answer. */
  async throwAt(sid) {
    const n = this.got(S2C.snowballResult).length;
    this.send(C2S.snowball, { target: { kind: 'player', sessionId: sid } });
    await this.until(() => this.got(S2C.snowballResult).length > n, `${this.name}: the answer to a throw`);
    return this.got(S2C.snowballResult)[n];
  }
  /** Walk (server-validated moves, ≈ 5.7 m/s) until within `range` of `target`. */
  async walkTo(target, range = 0.3) {
    const me = this.me();
    this.pos = { x: me.x, z: me.z };
    const route = findPath(this.pos, target, range);
    assert(route, `${this.name}: no path to ${JSON.stringify(target)}`);
    for (const wp of route) {
      for (let guard = 0; guard < 400; guard++) {
        const dx = wp.x - this.pos.x;
        const dz = wp.z - this.pos.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.05) break;
        const k = Math.min(1, 0.38 / d);
        this.pos = { x: this.pos.x + dx * k, z: this.pos.z + dz * k };
        this.send(C2S.move, { x: this.pos.x, z: this.pos.z, rot: Math.atan2(dx, dz), anim: 'run', seq: ++this.seq });
        await sleep(1000 / 15);
      }
    }
    this.send(C2S.move, { x: this.pos.x, z: this.pos.z, rot: 0, anim: 'idle', seq: ++this.seq });
    await sleep(400);
    const now = this.me();
    return { x: now.x, z: now.z, d: Math.hypot(now.x - target.x, now.z - target.z) };
  }
  async leave() {
    await this.room?.leave(true).catch(() => undefined);
  }
}
/** A* on a 0.5 m grid over the shared collision world (the server's own walkability rules). */
function findPath(from, to, range) {
  const G = 0.5;
  const key = (i, j) => `${i},${j}`;
  const pt = (i, j) => ({ x: i * G, z: j * G });
  const radius = CONFIG.movement.playerRadius + 0.12;
  const memo = new Map();
  const ok = (i, j) => {
    const k = key(i, j);
    if (!memo.has(k)) memo.set(k, isWalkable(pt(i, j), radius));
    return memo.get(k);
  };
  const si = Math.round(from.x / G);
  const sj = Math.round(from.z / G);
  const h = (i, j) => Math.hypot(i * G - to.x, j * G - to.z);
  const open = [[h(si, sj), 0, si, sj]];
  const came = new Map([[key(si, sj), null]]);
  const cost = new Map([[key(si, sj), 0]]);
  for (let iter = 0; open.length && iter < 400_000; iter++) {
    let bi = 0;
    for (let n = 1; n < open.length; n++) if (open[n][0] < open[bi][0]) bi = n;
    const [, g, i, j] = open.splice(bi, 1)[0];
    if (h(i, j) <= Math.max(range, 0.36)) {
      const outPath = [];
      for (let k = key(i, j); k; k = came.get(k)) {
        const [a, b] = k.split(',').map(Number);
        outPath.unshift(pt(a, b));
      }
      if (range < 0.36) outPath.push({ ...to });
      return outPath;
    }
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const ni = i + di;
      const nj = j + dj;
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

// --- page helpers -----------------------------------------------------------------------------------------------
const sp = async (page) => (await snap(page)).snowplay;
/** The last snowball answer after `n0` (the page's result counter before the throw). */
async function answerAfter(page, n0, label) {
  const s = await waitSnap(page, (q) => q.snowplay.results.some((r) => r.n > n0 && r.action === 'snowball'), `${label}: the server's answer`, 10_000).catch(async (e) => {
    const q = await snap(page).catch(() => null);
    const sp = q?.snowplay;
    throw new Error(`${e.message.split('; last local')[0]}; snowplay ${JSON.stringify(sp && { on: sp.on, possible: sp.possible, targets: sp.targets, notYet: sp.notYet, pace: sp.pace, results: sp.results.slice(-3) })}; ui ${JSON.stringify(q?.ui && { panel: q.ui.panel, playerMenu: q.ui.playerMenu, chatOpen: q.ui.chatOpen })}`);
  });
  return s.snowplay.results.find((r) => r.n > n0 && r.action === 'snowball');
}
/**
 * A key press that must send a throw at `target` (F picks the best target): first the page's own pace mirror
 * must allow it (a press it holds back sends nothing and shows "not yet", the designed behaviour, QA rework
 * item 1), then the press, which must send exactly one throw (the mirror's sent count) and get its answer.
 * Returns the answer, and how long the mirror held the throw before the press.
 */
async function keyThrow(page, label, key, target) {
  const t0 = Date.now();
  let held = 0;
  for (;;) {
    const w = await query(page, 'snowballWait', target);
    if (!(w > 0)) break;
    held = Date.now() - t0 + w;
    assert(Date.now() - t0 < 75_000, `${label}: the client's pacer held the throw back for 75 s`);
    await sleep(Math.min(w + 20, 500));
  }
  const p0 = (await sp(page)).pace;
  const r = await pageThrow(page, label, () => page.keyboard.press(key));
  const p1 = (await sp(page)).pace;
  assert(p1.sent - p0.sent === 1 && p1.heldBack === p0.heldBack, `${label}: the press sent ${p1.sent - p0.sent}, held back ${p1.heldBack - p0.heldBack}`);
  return { r, held: Math.max(0, held) };
}
/** Throw from a page by `fn` (a click, a key, a tap or a debug query) and return the server's answer. */
async function pageThrow(page, label, fn) {
  const n0 = (await sp(page)).resultN;
  await fn();
  return answerAfter(page, n0, label);
}
/**
 * The snowball bucket refills one throw per 3 s (the client's own mirror a little slower): pace every thrower
 * so only the checks' own limits trip.
 */
const lastThrow = new Map();
async function pace(who, ms = 3600) {
  const wait = (lastThrow.get(who) ?? 0) + ms - Date.now();
  if (wait > 0) await sleep(wait);
  lastThrow.set(who, Date.now());
}
/**
 * A throw through the page's own client path (`snowActions.throwAt`, what the card and the button call),
 * once the client's pace mirror allows it (it never sends early: QA rework item 1); the server's answer.
 */
async function clientThrow(page, label, target) {
  const t0 = Date.now();
  while ((await query(page, 'snowballWait', target)) > 0) {
    assert(Date.now() - t0 < 75_000, `${label}: the client's pacer held the throw back for 75 s`);
    await sleep(200);
  }
  return pageThrow(page, label, async () => assert(await query(page, 'snowballThrow', target), `${label}: the client did not send`));
}
const visible = async (page, sel) => (await page.locator(sel).count()) > 0 && (await page.locator(sel).first().isVisible().catch(() => false));
async function waitGone(page, sel, label, timeout = 15_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (!(await visible(page, sel))) return;
    await sleep(150);
  }
  throw new Error(`${label}: still showing after ${timeout} ms`);
}
async function closeSheets(page) {
  for (let i = 0; i < 3; i++) {
    const btn = page.locator('[data-testid=sheet-close]').first();
    if (!(await btn.isVisible().catch(() => false))) return;
    if (page.__touch) await btn.tap();
    else await btn.click();
    await sleep(400);
  }
}
/** A desktop click on a remote player (as a player would), opening their card. */
async function clickPlayer(page, sid) {
  const s = await snap(page);
  const p = s.players.find((q) => q.id === sid);
  assert(p, `no player ${sid} on the page`);
  const at = await query(page, 'worldToScreen', p.x, p.z);
  for (const dy of [30, 40, 20, 50, 12, 60, 70]) {
    const pk = await query(page, 'pick', at.x, at.y - dy, 'mouse');
    if (pk?.kind === 'player' && pk.id === sid && (await onCanvas(page, at.x, at.y - dy))) {
      await page.mouse.click(at.x, at.y - dy);
      return;
    }
  }
  throw new Error(`no click point on ${sid} (screen ${JSON.stringify(at)})`);
}
/** The snowball button's rect, what is at its centre, and every control it must keep clear of. */
async function layout(page) {
  return page.evaluate((SEL) => {
    const rect = (el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width < 1 || r.height < 1 || cs.display === 'none' || cs.visibility === 'hidden') return null;
      return { x: Math.round(r.left * 10) / 10, y: Math.round(r.top * 10) / 10, r: Math.round(r.right * 10) / 10, b: Math.round(r.bottom * 10) / 10 };
    };
    const btn = document.querySelector(SEL);
    const br = btn ? rect(btn) : null;
    let centreHit = null;
    if (br) {
      const el = document.elementFromPoint((br.x + br.r) / 2, (br.y + br.b) / 2);
      centreHit = el?.closest(SEL) ? 'touch-snowball' : el ? `${el.tagName.toLowerCase()}.${el.className?.baseVal ?? el.className}` : null;
    }
    const groups = {
      joystick: '[data-testid=joystick]',
      action: '[data-testid=touch-action]',
      jump: '[data-testid=touch-jump]',
      camera: '[data-testid=camera-buttons] > *',
      toasts: '.toast, [data-testid=toast], [data-testid=letter-toast], [data-testid=gfx-notice]',
      chatPeek: '[data-testid=chat-peek]',
      nav: 'nav.nav',
      buildStrip: '[data-testid=build-dock] > *',
      sheets: '.sheet',
    };
    const found = {};
    for (const [k, sel] of Object.entries(groups)) found[k] = [...document.querySelectorAll(sel)].map(rect).filter(Boolean);
    return { W: innerWidth, H: innerHeight, slot: btn?.getAttribute('data-slot') ?? null, button: br, centreHit, found };
  }, SELECTOR.button);
}
const sep = (p, q) => Math.max(q.x - p.r, p.x - q.r, q.y - p.b, p.y - q.b);
async function waitPeek(page) {
  const t0 = Date.now();
  while (Date.now() - t0 < 10_000) {
    const ok = await page.evaluate(() => {
      const el = document.querySelector('[data-testid=chat-peek]');
      return !!el && Number(getComputedStyle(el).opacity) > 0.5;
    });
    if (ok) return;
    await sleep(80);
  }
  throw new Error('no chat preview showed');
}

// --- spots for C and D (checked against the shared rules the server uses; nothing is built on a fresh server) ---
const EMPTY = new PieceIndex();
const C_SPOT = { x: 13, z: 3 };
const D_NEAR = { x: 18, z: 3 };
const D_FAR = { x: 26, z: 3 };
const CAFE_IN = interiorAnchor('cafe', 'table_2').position;
for (const [n, p] of [['C', C_SPOT], ['D near', D_NEAR], ['D far', D_FAR]]) assert(isWalkable(p, CONFIG.movement.playerRadius + 0.12) && snowOutdoors(EMPTY, p), `spot ${n} ${JSON.stringify(p)} is not open ground`);
assert(snowballLineClear(EMPTY, C_SPOT, D_NEAR) && snowballLineClear(EMPTY, C_SPOT, D_FAR), 'the line from C to D is not clear');
assert(Math.hypot(D_FAR.x - C_SPOT.x, D_FAR.z - C_SPOT.z) === 13, 'C and D far are not 13 m apart');

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
log(`server ${BASE}${env.CLIENT_DIST ? `; client ${env.CLIENT_DIST}` : ''}; shots ${SHOTS ?? 'none'}`);
await server.start();
log(`data dir ${server.dataDir}`);
const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'snowplay' });

let a = null;
let b = null;
let ctxB = null;
let sidA = null;
let sidB = null;
let tokenA = null;
let C = null;
let D = null;
let notPlayingText = null;
try {
  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  ctxB = await browser.newContext({ ...devices['Pixel 7'] });
  await ctxA.addInitScript(LOW_GFX);
  await ctxB.addInitScript(LOW_GFX);
  a = await ctxA.newPage();
  b = await ctxB.newPage();
  b.__touch = true;
  watch(a, 'A(desktop)');
  watch(b, 'B(phone)');
  pages.A = a;
  pages.B = b;
  await a.goto(`${BASE}/?autojoin=1`);
  const sa0 = await waitSnap(a, joined, 'A joined', 120_000);
  await b.goto(`${BASE}/?autojoin=1`);
  const sb0 = await waitSnap(b, joined, 'B joined', 120_000);
  sidA = sa0.sessionId;
  sidB = sb0.sessionId;
  tokenA = await a.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
  assert(tokenA, 'no session token in A');
  assert(sa0.weather.payload.snowCover >= 0.59 && sa0.weather.payload.season === 'winter', `A's weather ${JSON.stringify(sa0.weather.payload)}`);

  await check('1. A opts in by Settings, B by the top-bar pill; A throws at B by the card and by F, B with the touch button; both pages get and draw every throw (equal ids, arcs and puffs)', async () => {
    const notes = [];
    // Nobody plays until they switch it on; no snowball mesh before any throw.
    let qa = await sp(a);
    let qb = await sp(b);
    assert(!qa.on && !qb.on && qa.roster.length === 0 && qb.roster.length === 0, `before opting in: A ${JSON.stringify(qa)} B ${JSON.stringify(qb)}`);
    assert(!(await snap(a)).snowballs.created && !(await snap(b)).snowballs.created, 'a snowball mesh exists before any throw');
    assert(!(await visible(b, SELECTOR.button)), 'B shows the snowball button before opting in');
    // A: Settings → Controls & camera → Snow play.
    await a.click('[data-testid=nav-settings]');
    await waitSnap(a, (s) => s.ui?.panel === 'settings', 'A: Settings open', 10_000);
    await a.locator('[data-testid=snowplay-toggle]').scrollIntoViewIfNeeded();
    await a.click('[data-testid=snowplay-toggle]');
    await waitSnap(a, (s) => s.snowplay.on && s.snowplay.roster.includes(sidA), 'A: on and in the server roster', 10_000);
    await closeSheets(a);
    await waitSnap(a, (s) => !s.ui?.panel, 'A: Settings closed', 10_000);
    // B: the top-bar pill.
    assert(await visible(b, SELECTOR.pill), 'B: no Snow play pill in the top bar');
    assert((await b.locator(SELECTOR.pill).getAttribute('aria-pressed')) === 'false', 'B: the pill starts pressed');
    await b.locator(SELECTOR.pill).tap();
    await waitSnap(b, (s) => s.snowplay.on && s.snowplay.roster.includes(sidB) && s.snowplay.roster.includes(sidA), 'B: on, both in the roster', 10_000);
    await waitSnap(a, (s) => s.snowplay.roster.includes(sidB), 'A sees B in the roster', 10_000);
    assert((await b.locator(SELECTOR.pill).getAttribute('aria-pressed')) === 'true', 'B: the pill is not pressed after the tap');
    const stored = await b.evaluate(() => JSON.parse(localStorage.getItem('elsewhere.settings.v1') ?? '{}')?.state?.snowPlay);
    assert(stored === true, `B: the setting was not stored (${stored})`);
    notes.push('A on by Settings, B on by the pill; the roster on both pages holds both');
    // Both spawned on the ring around the fountain (≤ 10.4 m apart); B closes in if needed.
    const pa = (await snap(a)).local;
    const pb = (await snap(b)).local;
    if (Math.hypot(pa.x - pb.x, pa.z - pb.z) > 8) await hopToward(b, { x: pa.x, z: pa.z }, 4, 180_000);
    await sleep(1200);
    await waitSnap(a, (s) => s.snowplay.targets.some((t) => t.id === sidB), 'A: B is a target', 15_000);
    await waitSnap(b, (s) => s.snowplay.targets.some((t) => t.id === sidA), 'B: A is a target', 15_000);
    const landedA0 = (await snap(a)).snowballs.landed;
    const landedB0 = (await snap(b)).snowballs.landed;
    const ids = [];
    // A: the player card.
    await pace('A');
    await clickPlayer(a, sidB);
    await a.locator('[data-testid=pc-snowball]').waitFor({ timeout: 8000 });
    const r1 = await pageThrow(a, 'A card', () => a.click('[data-testid=pc-snowball]'));
    const tCard = Date.now();
    assert(r1.ok, `A's card throw refused: ${JSON.stringify(r1)}`);
    await closeSheets(a);
    await waitSnap(a, (s) => !s.ui?.panel && !s.ui?.playerMenu, 'A: card closed', 10_000);
    const e1 = await waitSnap(a, (s) => s.snowplay.events.some((e) => e.from === sidA && e.to === sidB), 'A: the card throw announced', 5000);
    ids.push(e1.snowplay.events.filter((e) => e.from === sidA && e.to === sidB).at(-1).id);
    // A: the F key, once A's pace mirror allows a throw at B (`pace` counts from before the card was opened,
    // so the card's own throw can be under 1.75 s old here: a press then is held back as "not yet" and sends
    // nothing, by design).
    await pace('A');
    const gap = Date.now() - tCard;
    const { r: r2, held } = await keyThrow(a, 'A F', 'f', { kind: 'player', sessionId: sidB });
    notes.push(`F ${gap} ms after the card's answer (the pace mirror held it ${held} ms more)`);
    assert(r2.ok, `A's F throw refused: ${JSON.stringify(r2)}`);
    const e2 = await waitSnap(a, (s) => s.snowplay.events.filter((e) => e.from === sidA && e.to === sidB).length >= 2, 'A: the F throw announced', 5000);
    ids.push(e2.snowplay.events.filter((e) => e.from === sidA && e.to === sidB).at(-1).id);
    // B: the touch button.
    await b.locator(SELECTOR.button).waitFor({ timeout: 10_000 });
    await pace('B');
    const r3 = await pageThrow(b, 'B button', () => b.locator(SELECTOR.button).tap());
    assert(r3.ok, `B's button throw refused: ${JSON.stringify(r3)}`);
    const e3 = await waitSnap(b, (s) => s.snowplay.events.some((e) => e.from === sidB && e.to === sidA), 'B: the button throw announced', 5000);
    ids.push(e3.snowplay.events.find((e) => e.from === sidB && e.to === sidA).id);
    // Both pages: every id, the same throw; each drawn to its puff.
    const both = async (page, label) =>
      waitSnap(page, (s) => ids.every((id) => s.snowplay.events.some((e) => e.id === id)) && s.snowballs.landed >= (label === 'A' ? landedA0 : landedB0) + 3, `${label}: all three throws announced and landed`, 10_000);
    const [fa, fb] = [await both(a, 'A'), await both(b, 'B')];
    for (const id of ids) {
      const ea = fa.snowplay.events.find((e) => e.id === id);
      const eb = fb.snowplay.events.find((e) => e.id === id);
      assert(JSON.stringify(ea) === JSON.stringify(eb), `event ${id} differs: A ${JSON.stringify(ea)} B ${JSON.stringify(eb)}`);
      assert(ea.landsAt > ea.at, `event ${id}: no flight time`);
    }
    assert(fa.snowballs.created && fb.snowballs.created, 'a page never made its snowball mesh');
    await shot(a, 'snowplay-desktop');
    await shot(b, 'snowplay-phone');
    return `${notes.join('; ')}; throws card → ${ids[0]}, F → ${ids[1]}, button → ${ids[2]}: equal events on both pages (flight ${ids.map((id) => fa.snowplay.events.find((e) => e.id === id)).map((e) => e.landsAt - e.at).join('/')} ms); landed A ${landedA0}→${fa.snowballs.landed}, B ${landedB0}→${fb.snowballs.landed}`;
  });

  await check('2. B switches off: A\'s next throw and a forged C2S.snowball from A\'s socket are refused by the server; no event reaches B; B back on', async () => {
    const evB0 = (await sp(b)).events.map((e) => e.id);
    const landedB0 = (await snap(b)).snowballs.landed;
    // B's tap; the server acknowledges B's switch (B's own snowPlay answer, on: false) and A's roster drops B;
    // only then A's next throw (the card's client path, aimed at B: no roster check on that path).
    const nb0 = (await sp(b)).resultN;
    await b.locator(SELECTOR.pill).tap();
    const ack = await waitSnap(b, (q) => q.snowplay.results.some((r) => r.n > nb0 && r.action === 'snowPlay' && r.ok && r.on === false), 'B: the server acknowledged Snow play off', 10_000);
    await waitSnap(a, (s) => !s.snowplay.roster.includes(sidB), 'A: B left the roster', 10_000);
    await pace('A');
    const r1 = await clientThrow(a, 'A next throw', { kind: 'player', sessionId: sidB });
    assert(!r1.ok && r1.reason === 'unavailable' && r1.text === NEUTRAL, `A's next throw: ${JSON.stringify(r1)}`);
    assert(!ack.snowplay.on, 'B still on');
    // The forged message: raw, from A's own socket, after the roster said B stopped.
    await pace('A');
    const r2 = await pageThrow(a, 'A forged', () => query(a, 'snowballForge', { target: { kind: 'player', sessionId: sidB } }));
    assert(!r2.ok && r2.reason === 'unavailable' && r2.text === NEUTRAL, `A's forged throw: ${JSON.stringify(r2)}`);
    notPlayingText = r2.text;
    // A's card no longer offers it.
    await clickPlayer(a, sidB);
    await a.locator('[data-testid=pc-whisper]').waitFor({ timeout: 8000 });
    await sleep(700);
    assert((await a.locator('[data-testid=pc-snowball]').count()) === 0, 'A\'s card still offers a snowball at B');
    await closeSheets(a);
    await sleep(2500);
    const qb = await sp(b);
    const fresh = qb.events.filter((e) => !evB0.includes(e.id));
    assert(fresh.length === 0, `events reached B: ${JSON.stringify(fresh)}`);
    assert((await snap(b)).snowballs.landed === landedB0, 'B drew a snowball');
    assert(!(await visible(b, SELECTOR.button)), 'B still shows the snowball button');
    // Back on (for checks 4 and 5).
    await b.locator(SELECTOR.pill).tap();
    await waitSnap(a, (s) => s.snowplay.roster.includes(sidB), 'A: B back in the roster', 10_000);
    return `A's next throw → ${r1.reason} "${r1.text}"; forged → ${r2.reason} "${r2.text}"; card has no snowball; B got 0 events; B back on`;
  });

  await check('3. A blocks C (opted in): C→A and A→C refused with the neutral text; C\'s 7th throw at D in a minute rate_limited; D from 13 m too_far; D inside the Café indoors', async () => {
    C = await new Proto('Cora').connect();
    D = await new Proto('Dov').connect();
    C.send(C2S.snowPlay, { on: true });
    D.send(C2S.snowPlay, { on: true });
    await waitSnap(a, (s) => s.snowplay.roster.includes(C.sid) && s.snowplay.roster.includes(D.sid), 'A sees C and D in the roster', 10_000);
    // A blocks C (A's own session token: the same profile, the real moderation path).
    const st = await new Proto('A-block').connect(tokenA);
    st.send(C2S.block, { target: C.sid });
    assert(await st.next(S2C.moderation, (m) => m.action === 'blocked', 5000), 'no block ack');
    await st.leave();
    // R21: the roster is per viewer — within a second A's no longer lists C, and C's no longer lists A.
    await waitSnap(a, (s) => !s.snowplay.roster.includes(C.sid) && s.snowplay.roster.includes(D.sid), "A's roster drops C (A blocked C)", 5000);
    await C.until(() => { const r = C.got(S2C.snowPlayers).at(-1); return r && !r.sessionIds.includes(sidA) && r.sessionIds.includes(sidB); }, "C's roster drops A (blocked by A)", 5000);
    const aTargetsC = (await sp(a)).targets.some((t) => t.id === C.sid);
    await Promise.all([C.walkTo(C_SPOT), D.walkTo(D_NEAR)]);
    const evA0 = (await sp(a)).events.length;
    // C at A; A at C.
    await pace('C');
    const rc = await C.throwAt(sidA);
    assert(!rc.ok && rc.reason === 'unavailable' && rc.text === NEUTRAL && rc.text === notPlayingText, `C at A: ${JSON.stringify(rc)}`);
    await pace('A');
    assert(!aTargetsC, 'A is offered C as a target');
    const ra = await clientThrow(a, 'A at C', { kind: 'player', sessionId: C.sid });
    assert(!ra.ok && ra.reason === 'unavailable' && ra.text === NEUTRAL, `A at C: ${JSON.stringify(ra)}`);
    // Seven throws from C at D, one every 3.2 s (the bucket and the interval allow each): six land, the 7th is limited.
    const seven = [];
    const t7 = Date.now();
    for (let i = 0; i < 7; i++) {
      await pace('C');
      seven.push(await C.throwAt(D.sid));
    }
    const span = Date.now() - t7;
    assert(span < 60_000, `seven throws took ${span} ms`);
    assert(seven.slice(0, 6).every((r) => r.ok), `the first six: ${JSON.stringify(seven.slice(0, 6))}`);
    assert(!seven[6].ok && seven[6].reason === 'rate_limited', `the 7th: ${JSON.stringify(seven[6])}`);
    // D from 13 m: measured between the SERVER's positions of C and D (the synced state), not the planned spots.
    await D.walkTo(D_FAR);
    const cNow = { x: C.me().x, z: C.me().z };
    const dNow = { x: D.me().x, z: D.me().z };
    const dist = Math.hypot(dNow.x - cNow.x, dNow.z - cNow.z);
    assert(dist > CONFIG.snowplay.range && Math.abs(dist - 13) < 0.3, `C and D are ${dist.toFixed(2)} m apart on the server (C ${JSON.stringify(cNow)}, D ${JSON.stringify(dNow)})`);
    await pace('D');
    const rf = await D.throwAt(C.sid);
    assert(!rf.ok && rf.reason === 'too_far', `D from ${dist.toFixed(2)} m: ${JSON.stringify(rf)}`);
    // D from inside the Café.
    const inside = await D.walkTo(CAFE_IN, 0.6);
    assert(interiorAt(inside)?.id === 'cafe', `D is not inside the Café: ${JSON.stringify(inside)}`);
    await pace('D');
    const ri = await D.throwAt(C.sid);
    assert(!ri.ok && ri.reason === 'indoors', `D inside the Café: ${JSON.stringify(ri)}`);
    // A throws at B (A is in a block with C): B and D see it, C does not.
    await pace('A');
    const rab = await clientThrow(a, 'A at B', { kind: 'player', sessionId: sidB });
    assert(rab.ok, `A at B: ${JSON.stringify(rab)}`);
    // Announced: C's six accepted throws at D to everyone but A (A blocked C); A's throw at B to everyone but C.
    await sleep(2500);
    const evA = (await sp(a)).events.slice(evA0);
    assert(evA.every((e) => e.from !== C.sid) && evA.filter((e) => e.from === sidA).length === 1, `A saw ${JSON.stringify(evA)}`);
    const evB = (await sp(b)).events.filter((e) => e.from === C.sid && e.to === D.sid);
    assert(evB.length === 6, `B saw ${evB.length} of C's throws at D`);
    assert(!C.got(S2C.snowball).some((e) => e.from === sidA), "C received A's throw");
    assert(D.got(S2C.snowball).some((e) => e.from === sidA && e.to === sidB), "D did not receive A's throw at B");
    for (const P of [C, D]) {
      const got = P.got(S2C.snowball).filter((e) => e.from === C.sid);
      assert(got.length === 6 && got.every((e) => e.to === D.sid), `${P.name} saw ${JSON.stringify(got)}`);
      assert(got.every((e) => !('name' in e) && !('fromName' in e)), 'an event carries a name');
    }
    return `C→A ${rc.reason} "${rc.text}" (= the not-playing text); A→C ${ra.reason}; C→D ×7 in ${(span / 1000).toFixed(1)} s: ${seven.map((r) => (r.ok ? 'ok' : r.reason)).join(', ')}; D→C from ${dist.toFixed(2)} m between the server positions (C ${cNow.x.toFixed(2)},${cNow.z.toFixed(2)}, D ${dNow.x.toFixed(2)},${dNow.z.toFixed(2)}): ${rf.reason}; D in the Café (${inside.x.toFixed(1)}, ${inside.z.toFixed(1)}): ${ri.reason}; rosters per viewer (A lists C: no, C lists A: no; A offers C as a target: ${aTargetsC}); C's 6 throws reached B and D, not A; A's throw at B reached D, not C`;
  });

  await check('4. Admin cover 0: every throw refused no_snow; the pill (A, B) and the button (B) are gone', async () => {
    assert(await visible(a, SELECTOR.pill), 'A: no pill before');
    await b.locator(SELECTOR.button).waitFor({ timeout: 15_000 });
    assert(await visible(b, SELECTOR.pill), 'B: no pill before');
    await admin({ cover: 0 });
    await waitSnap(a, (s) => s.weather.payload.snowCover === 0, 'A: cover 0', 15_000);
    await waitSnap(b, (s) => s.weather.payload.snowCover === 0, 'B: cover 0', 15_000);
    await waitGone(a, SELECTOR.pill, 'A: the pill');
    await waitGone(b, SELECTOR.pill, 'B: the pill');
    await waitGone(b, SELECTOR.button, 'B: the button');
    const answers = [];
    await pace('A');
    answers.push(['A (client path)', await clientThrow(a, 'A', { kind: 'player', sessionId: sidB })]);
    await pace('A');
    answers.push(['A (forged)', await pageThrow(a, 'A forged', () => query(a, 'snowballForge', { target: { kind: 'player', sessionId: sidB } }))]);
    await pace('B');
    answers.push(['B', await clientThrow(b, 'B', { kind: 'player', sessionId: sidA })]);
    await pace('C');
    answers.push(['C', await C.throwAt(D.sid)]);
    await pace('D');
    answers.push(['D', await D.throwAt(C.sid)]);
    for (const [who, r] of answers) assert(!r.ok && r.reason === 'no_snow' && r.text === SNOWBALL_REFUSAL_TEXT.no_snow, `${who}: ${JSON.stringify(r)}`);
    assert(!(await visible(a, SELECTOR.pill)) && !(await visible(b, SELECTOR.pill)) && !(await visible(b, SELECTOR.button)), 'a pill or the button came back');
    await admin({ reset: true });
    await waitSnap(a, (s) => s.weather.payload.snowCover >= 0.59, 'A: the cover back', 15_000);
    return `${answers.map(([w, r]) => `${w} ${r.reason}`).join(', ')}; pills and button gone; cover restored`;
  });

  await check('5. Pixel 7: no mesh before the first throw; the button passes the gap rules at all nine viewports, gone in build mode and under a peek sheet; ≤ +1 draw while flying, programs unchanged; zero console errors', async () => {
    // A fresh page in B's browser (Snow play stays on: the setting is stored).
    await b.close();
    b = await ctxB.newPage();
    b.__touch = true;
    watch(b, 'B2(phone)');
    pages.B = b;
    await b.goto(`${BASE}/?autojoin=1`);
    await waitSnap(b, joined, 'B2 joined', 120_000);
    sidB = (await snap(b)).sessionId;
    const neverMesh = async (label) => assert(!(await snap(b)).snowballs.created, `B2 made the snowball mesh before any throw (${label})`);
    await waitSnap(b, (s) => s.snowplay.on && s.snowplay.roster.includes(sidB), 'B2: on again after the join', 10_000);
    await neverMesh('join');
    // Near the fountain (its action button shows: within its 4.6 m), A close by. The hop goes to open ground on
    // a ring 3.9 m from the fountain's centre on B's side (the basin itself, 3 m across, is not walkable: aimed
    // at its centre, a phone tap lands on the fountain and opens its card).
    const by = (await snap(b)).local;
    /** Open ground `r` m from the fountain's centre, nearest the bearing of `from` (+ `turn` rad). */
    const ringSpot = (from, r, turn = 0) => {
      const a0 = Math.atan2(from.z - FOUNTAIN.position.z, from.x - FOUNTAIN.position.x) + turn;
      for (let k = 0; k < 32; k++) {
        const ang = a0 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.2;
        const p = { x: FOUNTAIN.position.x + Math.cos(ang) * r, z: FOUNTAIN.position.z + Math.sin(ang) * r };
        if (isWalkable(p, CONFIG.movement.playerRadius + 0.3)) return p;
      }
      throw new Error(`no open ground ${r} m from the fountain`);
    };
    await hopToward(b, ringSpot(by, 3.9), 0.6, 180_000);
    const atF = (await snap(b)).local;
    assert(Math.hypot(atF.x - FOUNTAIN.position.x, atF.z - FOUNTAIN.position.z) < 4.4, `B2 is ${Math.hypot(atF.x - FOUNTAIN.position.x, atF.z - FOUNTAIN.position.z).toFixed(2)} m from the fountain`);
    assert(!(await snap(b)).ui?.panel, `B2: a panel is open after the walk (${(await snap(b)).ui?.panel})`);
    await sleep(900);
    const pb = (await snap(b)).local;
    const pa = (await snap(a)).local;
    // A: open ground ~3 m round the ring from B (never the basin).
    if (Math.hypot(pa.x - pb.x, pa.z - pb.z) > 8) await hopToward(a, ringSpot(pb, 4.5, 0.7), 1.2, 180_000);
    await b.locator(SELECTOR.button).waitFor({ timeout: 15_000 });
    await b.locator('[data-testid=touch-action]').waitFor({ timeout: 15_000 });
    await neverMesh('walk');
    const sizes = [[412, 839], [863, 360], [390, 844], [844, 390], [360, 800], [393, 851], [412, 915], [800, 360], [915, 412]];
    const rows = [];
    const problems = [];
    const st = await new Proto('A-whisper').connect(tokenA);
    try {
      for (const [w, h] of sizes) {
        const label = `${w}x${h}`;
        await b.setViewportSize({ width: w, height: h });
        await sleep(700);
        await b.locator('[data-testid=chat-peek]').waitFor({ state: 'detached', timeout: 10_000 }).catch(() => undefined);
        const L0 = await layout(b);
        assert(L0.button, `${label}: no snowball button`);
        assert(L0.centreHit === 'touch-snowball', `${label}: elementFromPoint at its centre is ${L0.centreHit}`);
        // A whisper from A's token: a toast and a chat preview on B's screen.
        st.send(C2S.whisper, { to: sidB, text: `Snow? (${label})` });
        await waitPeek(b);
        await b.locator('[data-testid=toast]').first().waitFor({ timeout: 8000 }).catch(() => undefined);
        await sleep(300);
        const L = await layout(b);
        assert(L.button, `${label}: no snowball button with a toast showing`);
        assert(L.centreHit === 'touch-snowball', `${label}: with the chat preview showing, elementFromPoint at its centre is ${L.centreHit}`);
        assert(L.found.action.length === 1 && L.found.jump.length === 1 && L.found.joystick.length === 1 && L.found.nav.length === 1 && L.found.camera.length >= 2, `${label}: missing controls ${JSON.stringify({ a: L.found.action.length, j: L.found.jump.length, joy: L.found.joystick.length, n: L.found.nav.length, c: L.found.camera.length })}`);
        assert(L.found.chatPeek.length === 1 && L.found.toasts.length >= 1, `${label}: no chat preview / toast to check against`);
        const jr = L.found.jump[0];
        // The slot: 56 px, 12 px left of the jump button, level with it.
        assert(Math.abs(L.button.r - L.button.x - 56) < 0.6 && Math.abs(jr.x - L.button.r - 12) < 0.6 && Math.abs(jr.y - L.button.y) < 0.6, `${label}: slot ${JSON.stringify({ button: L.button, jump: jr })}`);
        const gaps = [];
        for (const k of ['joystick', 'action', 'jump', 'camera', 'toasts', 'chatPeek', 'nav']) {
          for (const r of L.found[k]) {
            const d = Math.round(sep(L.button, r) * 10) / 10;
            gaps.push(`${k} ${d}`);
            if (d < 8) problems.push(`${label}: ${k} ${JSON.stringify(r)} is ${d} px from the button ${JSON.stringify(L.button)}`);
          }
        }
        rows.push(`${label} [${L.slot}] ${L.button.x},${L.button.y}–${L.button.r},${L.button.b}: ${gaps.join(', ')}`);
        if (w === 412 && h === 839) await shot(b, 'snowplay-button-portrait');
        if (w === 863 && h === 360) await shot(b, 'snowplay-button-landscape');
        {
          // Build mode hides the button at every size (portrait and landscape).
          await b.locator('[data-testid=nav-build]').tap();
          await waitSnap(b, (s) => s.build?.mode !== 'off', 'build mode on', 15_000);
          await b.locator('[data-testid=build-dock]').waitFor({ timeout: 15_000 });
          await sleep(500);
          const LB = await layout(b);
          assert(!LB.button, `${label}: the button shows in build mode`);
          await b.locator('[data-testid=build-done]').tap();
          await waitSnap(b, (s) => s.build?.mode === 'off', 'build mode off', 15_000);
          await b.locator(SELECTOR.button).waitFor({ timeout: 10_000 });
        }
        await neverMesh(label);
      }
      // A peek sheet (Settings → Edit character opens the character sheet peeking over the world).
      await b.setViewportSize({ width: 412, height: 839 });
      await sleep(700);
      await b.locator('[data-testid=nav-settings]').tap();
      await waitSnap(b, (s) => s.ui?.panel === 'settings', 'B2: Settings open', 10_000);
      assert(!(await layout(b)).button, 'the button shows over Settings');
      await b.locator('[data-testid=edit-character]').scrollIntoViewIfNeeded();
      await b.locator('[data-testid=edit-character]').tap();
      await b.locator('.sheet--peek').first().waitFor({ timeout: 30_000 });
      await sleep(500);
      assert(!(await layout(b)).button, 'the button shows over a peek sheet');
      rows.push('build mode (all nine sizes) and a peek sheet: button gone');
      await closeSheets(b);
      await waitSnap(b, (s) => !s.ui?.panel, 'B2: sheets closed', 10_000);
      await b.locator(SELECTOR.button).waitFor({ timeout: 10_000 });
    } finally {
      await st.leave();
    }
    log(`snowball button gaps (px):\n  ${rows.join('\n  ')}`);
    assert(!problems.length, `closer than 8 px: ${problems.join('; ')}`);
    // The first throws: B's tap, then A's at B. The mesh appears only now; one extra draw while flying.
    await neverMesh('before the first throw');
    await sleep(1500);
    const before = (await snap(b)).snowballs;
    assert(before.maxDrawsPerFrame === 0 && before.drawCalls === 0, `draws before any throw: ${JSON.stringify(before)}`);
    await pace('B');
    const r1 = await pageThrow(b, 'B2 button', () => b.locator(SELECTOR.button).tap());
    assert(r1.ok, `B2's first throw: ${JSON.stringify(r1)}`);
    const flying = await waitSnap(b, (s) => s.snowballs.created && s.snowballs.visible, 'B2: a snowball in flight', 5000);
    await pace('A');
    const r2 = await clientThrow(a, 'A at B2', { kind: 'player', sessionId: sidB });
    assert(r2.ok, `A's throw at B2: ${JSON.stringify(r2)}`);
    await waitSnap(b, (s) => s.snowballs.landed >= 2, 'B2: both landed', 8000);
    await sleep(2500);
    const after = (await snap(b)).snowballs;
    assert(after.maxDrawsPerFrame <= 1, `the snowball layer drew ${after.maxDrawsPerFrame} calls in one frame`);
    assert(!after.visible && after.drawCalls === 0, `still drawing after the dusting: ${JSON.stringify(after)}`);
    assert(after.programs === before.programs, `programs ${before.programs} → ${after.programs}`);
    assert(pageErrors.length === 0, `console errors: ${pageErrors.slice(0, 6).join(' | ')}`);
    return `${rows.length} layouts: ${rows.join('; ')}; mesh created at the first throw (${flying.snowballs.createdAtMs} ms after load), max draws per frame ${after.maxDrawsPerFrame}, programs ${before.programs} → ${after.programs}; 0 console errors`;
  });
  await check('6. Fast throwing for 20 s (A presses F every 120 ms, B taps the button every 150 ms): no rate_limited answer, no mute; the controls show "not yet" instead of sending', async () => {
    await closeSheets(a);
    await b.locator(SELECTOR.button).waitFor({ timeout: 15_000 });
    const [qa0, qb0] = [await sp(a), await sp(b)];
    const texts = new Set();
    let waitSeen = 0;
    let taps = 0;
    let presses = 0;
    const t0 = Date.now();
    const holdA = (async () => {
      while (Date.now() - t0 < 20_000) {
        await a.keyboard.press('f');
        presses++;
        await sleep(120);
      }
    })();
    const tapB = (async () => {
      while (Date.now() - t0 < 20_000) {
        const bb = await b.locator(SELECTOR.button).boundingBox().catch(() => null);
        if (bb) {
          await b.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height / 2);
          taps++;
          if ((await b.locator(SELECTOR.button).getAttribute('data-state').catch(() => null)) === 'wait') waitSeen++;
        }
        await sleep(150);
      }
    })();
    const watchToasts = (async () => {
      while (Date.now() - t0 < 22_000) {
        for (const pg of [a, b]) for (const t of await pg.locator('[data-testid=toast]').allInnerTexts().catch(() => [])) texts.add(t.replace(/\s+/g, ' ').trim());
        await sleep(250);
      }
    })();
    await Promise.all([holdA, tapB, watchToasts]);
    await sleep(2500);
    const [qa, qb] = [await sp(a), await sp(b)];
    const ra = qa.results.filter((r) => r.n > qa0.resultN);
    const rb = qb.results.filter((r) => r.n > qb0.resultN);
    assert(qa.resultN - qa0.resultN === ra.length && qb.resultN - qb0.resultN === rb.length, 'more answers than the debug buffer keeps');
    const tally = (rs) => rs.reduce((m, r) => ((m[r.ok ? 'ok' : r.reason] = (m[r.ok ? 'ok' : r.reason] ?? 0) + 1), m), {});
    assert(ra.length >= 2 && rb.length >= 2, `too few throws went out: A ${JSON.stringify(tally(ra))}, B ${JSON.stringify(tally(rb))}`);
    assert(ra.every((r) => r.ok) && rb.every((r) => r.ok), `refusals: A ${JSON.stringify(tally(ra))}, B ${JSON.stringify(tally(rb))}`);
    const bad = [...texts].filter((t) => /paused|muted/i.test(t) || t.includes(SNOWBALL_REFUSAL_TEXT.rate_limited));
    assert(!bad.length, `toasts: ${bad.join(' | ')}`);
    const heldA = qa.pace.heldBack - qa0.pace.heldBack;
    const heldB = qb.pace.heldBack - qb0.pace.heldBack;
    assert(heldA > 0 && heldB > 0 && waitSeen > 0, `no "not yet": held back A ${heldA}, B ${heldB}; button seen waiting ${waitSeen}×`);
    return `A: ${presses} F presses → ${ra.length} sent, all ok (${heldA} held back as "not yet"); B: ${taps} taps → ${rb.length} sent, all ok (${heldB} held back; the button showed its "not yet" look ${waitSeen}×); 0 rate_limited, no mute or rate toast (toasts seen: ${[...texts].join(' | ') || 'none'})`;
  });

  await check('7. The invitation note: raised when the ball lands within 8 m (not before), "Not now" closes it, and it never shows again in this browser (same page, Snow play on/off, reload); a blocked thrower\'s ball never reaches the blocker; on a phone its buttons are on screen and ≥ 8 px from the camera buttons and every other control at the nine viewports', async () => {
    const TOAST = '[data-testid=snow-invite-toast]';
    /** D ~3 m from the page player at `v` (the landing spot), C ~6 m (both open, reachable ground). */
    const near = async (v) => {
      const spots = (d) => {
        const outS = [];
        for (let ang = 0; ang < 2 * Math.PI; ang += 0.3) {
          const p = { x: v.x + Math.cos(ang) * d, z: v.z + Math.sin(ang) * d };
          if (isWalkable(p, CONFIG.movement.playerRadius + 0.3) && snowOutdoors(EMPTY, p)) outS.push(p);
        }
        return outS;
      };
      const go = async (P, d) => {
        for (const p of spots(d)) {
          try {
            const r = await P.walkTo(p, 0.3);
            if (Math.hypot(r.x - v.x, r.z - v.z) < d + 1.2) return r;
          } catch {}
        }
        throw new Error(`${P.name}: no reachable spot ${d} m from ${JSON.stringify(v)}`);
      };
      const dAt = await go(D, 3);
      const cAt = await go(C, 6);
      assert(Math.hypot(dAt.x - cAt.x, dAt.z - cAt.z) <= 11 && snowballLineClear(EMPTY, cAt, dAt), 'C cannot reach D from there');
      return dAt;
    };
    /**
     * C → D; on `page`: the event (null: none arrived within `ms`) and the wall-clock time (Date.now; the server
     * runs on this machine, so the same clock as the event's `at` / `landsAt`) at which the note was added to the
     * DOM, taken by a MutationObserver at React's commit (null: no note). Polling alone can see both at once when
     * the page is busy.
     */
    const throwWatched = async (page, ms) => {
      const n0 = (await sp(page)).events.length;
      const watching = page.evaluate(
        ([n0, ms, sel]) =>
          new Promise((resolve) => {
            let tT = document.querySelector(sel) ? Date.now() : null;
            const obs = new MutationObserver(() => {
              if (tT === null && document.querySelector(sel)) tT = Date.now();
            });
            obs.observe(document.body, { childList: true, subtree: true });
            setTimeout(() => {
              obs.disconnect();
              const s = window.__ELSEWHERE__.snapshot().snowplay;
              const ev = s.events.length > n0 ? s.events.at(-1) : null;
              resolve({ tE: ev ? ev.at : null, ev, tT, toastBeforeEvent: tT !== null && !ev });
            }, ms);
          }),
        [n0, ms, TOAST],
      );
      await pace('C');
      const r = await C.throwAt(D.sid);
      assert(r.ok, `C at D: ${JSON.stringify(r)}`);
      return watching;
    };
    const fresh = async (label, opts = { viewport: { width: 1280, height: 800 } }) => {
      const ctx = await browser.newContext(opts);
      await ctx.addInitScript(LOW_GFX);
      const pg = await ctx.newPage();
      watch(pg, label);
      pages[label] = pg;
      await pg.goto(`${BASE}/?autojoin=1`);
      await waitSnap(pg, joined, `${label} joined`, 120_000);
      return pg;
    };
    const notes = [];
    const e = await fresh('E');
    assert(!(await sp(e)).on && (await e.locator(TOAST).count()) === 0, 'E: on, or a note before any throw');
    await near((await snap(e)).local);
    // The first ball landing ~3 m from E: the note shows at the landing, not when the throw is announced.
    const w1 = await throwWatched(e, 8000);
    assert(w1.tT !== null && w1.tE !== null && !w1.toastBeforeEvent, `no note: ${JSON.stringify(w1)}`);
    const flight = w1.ev.landsAt - w1.ev.at;
    const after = Math.round(w1.tT - w1.ev.at);
    assert(after >= flight - 150, `the note showed ${after} ms after the throw, before the ${flight} ms flight landed`);
    const text = (await e.locator(TOAST).innerText()).replace(/\s+/g, ' ').trim();
    assert(text.includes('Someone’s playing in the snow — join in?') && /Snow play on/.test(text) && /Not now/.test(text), `text "${text}"`);
    notes.push(`shown ${after} ms after the throw (flight ${flight} ms; at the landing, by the DOM)`);
    // "Not now": gone; Snow play stays off; the flag is stored.
    await e.click('[data-testid=snow-invite-later]');
    await waitGone(e, TOAST, 'E: the note after Not now', 3000);
    const flag = await e.evaluate(() => JSON.parse(localStorage.getItem('elsewhere.ui.v1') ?? '{}')?.state?.snowInviteShown);
    assert(flag === true && !(await sp(e)).on, `after Not now: flag ${flag}, on ${(await sp(e)).on}`);
    // The same page: another ball lands nearby → nothing.
    const w2 = await throwWatched(e, 3500);
    assert(w2.tE !== null && w2.tT === null, `same page, second ball: ${JSON.stringify(w2)}`);
    // Snow play on and off again (the pill), another ball → nothing.
    await e.click(SELECTOR.pill);
    await waitSnap(e, (q) => q.snowplay.on, 'E on', 8000);
    await e.click(SELECTOR.pill);
    await waitSnap(e, (q) => !q.snowplay.on && !q.snowplay.roster.includes(q.sessionId), 'E off', 8000);
    const w3 = await throwWatched(e, 3500);
    assert(w3.tE !== null && w3.tT === null, `after on/off: ${JSON.stringify(w3)}`);
    // A reload (the same browser) → nothing.
    await e.reload();
    await waitSnap(e, joined, 'E rejoined', 120_000);
    await near((await snap(e)).local);
    const w4 = await throwWatched(e, 3500);
    assert(w4.tE !== null && w4.tT === null, `after a reload: ${JSON.stringify(w4)}`);
    notes.push('Not now → gone, flag stored; no note again on the same page, after on/off, after a reload');
    await e.context().close();
    delete pages.E;
    // A fresh phone G (Pixel 7 touch, 360×800) that blocked C: C's ball landing ~3 m away never reaches G (no
    // event, no note); D's does, and raises G's first note, measured at the nine rule-8 viewports.
    const g = await fresh('G', { ...devices['Pixel 7'], viewport: { width: 360, height: 800 } });
    const tokenG = await g.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
    const gb = await new Proto('G-block').connect(tokenG);
    gb.send(C2S.block, { target: C.sid });
    assert(await gb.next(S2C.moderation, (m) => m.action === 'blocked', 5000), 'G: no block ack');
    await gb.leave();
    await near((await snap(g)).local);
    const w5 = await throwWatched(g, 3500);
    assert(w5.tE === null && w5.tT === null, `G received C's throw: ${JSON.stringify(w5)}`);
    // D (in no block) throws back at C, 6 m from G: G does get that one (and its first note).
    const nG = (await sp(g)).events.length;
    await pace('D');
    const rd = await D.throwAt(C.sid);
    assert(rd.ok, `D at C: ${JSON.stringify(rd)}`);
    await waitSnap(g, (q) => q.snowplay.events.length > nG, "G gets D's throw", 5000);
    notes.push(`G (blocked C): C's throw ~3 m away never arrived, no note; D's throw at C arrived`);
    // The note on a phone (QA's repro: the readings prompt answered "No thanks" first, if it is up).
    const t0 = Date.now();
    while (!(await g.locator(TOAST).count())) {
      const no = g.locator('[data-testid=perf-prompt-no]');
      if (await no.count()) await no.first().tap().catch(() => undefined);
      assert(Date.now() - t0 < 15_000, "G: no note after D's ball landed 6 m away");
      await sleep(250);
    }
    const sizes = [[360, 800], [390, 844], [393, 851], [412, 839], [412, 915], [800, 360], [844, 390], [863, 360], [915, 412]];
    const rows = [];
    const problems = [];
    for (const [w, h] of sizes) {
      const label = `${w}x${h}`;
      await g.setViewportSize({ width: w, height: h });
      await sleep(600);
      const L = await g.evaluate((TOAST) => {
        const rect = (el) => {
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          if (r.width < 1 || r.height < 1 || cs.display === 'none' || cs.visibility === 'hidden') return null;
          return { x: Math.round(r.left * 10) / 10, y: Math.round(r.top * 10) / 10, r: Math.round(r.right * 10) / 10, b: Math.round(r.bottom * 10) / 10 };
        };
        const toast = document.querySelector(TOAST);
        if (!toast) return null;
        const own = {};
        for (const k of ['on', 'later']) {
          const el = toast.querySelector(`[data-testid=snow-invite-${k}]`);
          const r = el && rect(el);
          const hit = r && document.elementFromPoint((r.x + r.r) / 2, (r.y + r.b) / 2);
          own[k] = r && { ...r, hit: !!hit && el.contains(hit) };
        }
        // Every other control on screen: buttons, links, fields, the joystick, the chat preview, the nav bar.
        const others = [];
        const sel = 'button, a[href], input, select, textarea, [role=button], [data-testid=joystick], [data-testid=chat-peek], nav.nav';
        for (const el of document.querySelectorAll(sel)) {
          if (toast.contains(el) || el.contains(toast)) continue;
          if (el.closest('[aria-hidden=true], [inert]')) continue;
          const r = rect(el);
          if (!r || r.r <= 0 || r.b <= 0 || r.x >= innerWidth || r.y >= innerHeight) continue;
          const id = el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? `${el.tagName.toLowerCase()}.${el.className?.baseVal ?? el.className}`;
          others.push({ id, camera: !!el.closest('[data-testid=camera-buttons]'), ...r });
        }
        return { W: innerWidth, H: innerHeight, toast: rect(toast), own, others };
      }, TOAST);
      assert(L, `${label}: the note went away`);
      const sepR = (p, q) => Math.max(q.x - p.r, p.x - q.r, q.y - p.b, p.y - q.b);
      let camMin = Infinity;
      let otherMin = Infinity;
      let nearest = '';
      for (const k of ['on', 'later']) {
        const b = L.own[k];
        if (!b) {
          problems.push(`${label}: no ${k} button`);
          continue;
        }
        if (b.x < 0 || b.y < 0 || b.r > L.W || b.b > L.H) problems.push(`${label}: ${k} ${JSON.stringify(b)} is not fully on screen`);
        if (!b.hit) problems.push(`${label}: ${k}'s centre is covered`);
        for (const o of L.others) {
          const d = Math.round(sepR(b, o) * 10) / 10;
          if (o.camera) camMin = Math.min(camMin, d);
          else if (d < otherMin) {
            otherMin = d;
            nearest = o.id;
          }
          if (d < 8) problems.push(`${label}: ${k} ${JSON.stringify(b)} is ${d} px from ${o.id} ${JSON.stringify(o)}`);
        }
      }
      rows.push(`${label} on ${L.own.on?.x},${L.own.on?.y}–${L.own.on?.r},${L.own.on?.b} / not now ${L.own.later?.x},${L.own.later?.y}–${L.own.later?.r},${L.own.later?.b}: camera ≥ ${camMin} px, others ≥ ${otherMin} px (${nearest})`);
    }
    console.log(`[snowplay]   the note's buttons:\n[snowplay]     ${rows.join('\n[snowplay]     ')}`);
    assert(!problems.length, problems.join('; '));
    // Tapped (a fresh touch on the button): "Not now" closes it.
    await g.setViewportSize({ width: 360, height: 800 });
    await sleep(500);
    await g.locator('[data-testid=snow-invite-later]').tap();
    await waitGone(g, TOAST, 'G: the note after a tap on Not now', 3000);
    notes.push(`the note on a phone at the nine sizes: both buttons on screen, uncovered, ≥ 8 px from the camera buttons and every other control (${rows.join('; ')}); a tap on Not now closes it`);
    await g.context().close();
    delete pages.G;
    assert(pageErrors.length === 0, `console errors: ${pageErrors.slice(0, 6).join(' | ')}`);
    return notes.join('; ');
  });
} catch (err) {
  results.push({ name: 'script', ok: false });
  out.add('script', false, String(err?.stack ?? err));
  log(`FAIL script — ${String(err?.stack ?? err)}`);
} finally {
  for (const P of proto) await P.leave();
  await browser.close().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
log(`${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
