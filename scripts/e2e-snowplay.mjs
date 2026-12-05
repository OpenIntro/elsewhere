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
 *  2. B switches Snow play off: A's next throw (the card's own client path, sent before A's roster caught up
 *     would hide the button) and a forged raw C2S.snowball from A's socket are refused by the server with the
 *     neutral text; no event reaches B; then B switches back on
 *  3. A blocks C (C opted in): C's throw at A and A's at C refused with the same neutral text as a target who
 *     is not playing; C's 7th throw at D within a minute refused `rate_limited` (the first 6 land); D's throw
 *     from 13 m refused `too_far`; D's throw from inside the Café refused `indoors`; no refused throw is
 *     announced to anyone
 *  4. Admin cover 0: throws from A (client path and forged), B, C and D all refused `no_snow`; the pill is
 *     gone on A and B and B's button is gone
 *  5. Pixel 7 (a fresh page in B's browser): no snowball mesh from the join until the first throw; the button
 *     passes the gap rules at all nine viewports (elementFromPoint at its centre is the button; ≥ 8 px from
 *     the joystick, action and jump buttons, camera buttons, toasts, chat preview and nav; gone in build mode
 *     and under a peek sheet); after the first throws ≤ +1 draw call while flying (`maxDrawsPerFrame` ≤ 1),
 *     `programs` unchanged; zero console errors on every page
 *
 * Env: SNOWPLAY_PORT, SNOWPLAY_SHOTS (screenshot dir; default none), SNOWPLAY_CLIENT_DIST (serve another
 * client build; the static server refuses paths containing `.claude`), SNOWPLAY_VERBOSE=1, E2E_RESULT.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@colyseus/sdk';
import { C2S, CONFIG, PieceIndex, ROOM_NAME, S2C, SNOWBALL_REFUSAL_TEXT, interiorAnchor, interiorAt, isWalkable, snowOutdoors, snowballLineClear } from '@elsewhere/shared';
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
  const s = await waitSnap(page, (q) => q.snowplay.results.some((r) => r.n > n0 && r.action === 'snowball'), `${label}: the server's answer`, 10_000);
  return s.snowplay.results.find((r) => r.n > n0 && r.action === 'snowball');
}
/** Throw from a page by `fn` (a click, a key, a tap or a debug query) and return the server's answer. */
async function pageThrow(page, label, fn) {
  const n0 = (await sp(page)).resultN;
  await fn();
  return answerAfter(page, n0, label);
}
/** The snowball bucket refills one throw per 3 s: pace every thrower so only the checks' own limits trip. */
const lastThrow = new Map();
async function pace(who, ms = 3200) {
  const wait = (lastThrow.get(who) ?? 0) + ms - Date.now();
  if (wait > 0) await sleep(wait);
  lastThrow.set(who, Date.now());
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
    assert(r1.ok, `A's card throw refused: ${JSON.stringify(r1)}`);
    await closeSheets(a);
    await waitSnap(a, (s) => !s.ui?.panel && !s.ui?.playerMenu, 'A: card closed', 10_000);
    const e1 = await waitSnap(a, (s) => s.snowplay.events.some((e) => e.from === sidA && e.to === sidB), 'A: the card throw announced', 5000);
    ids.push(e1.snowplay.events.filter((e) => e.from === sidA && e.to === sidB).at(-1).id);
    // A: the F key.
    await pace('A');
    const r2 = await pageThrow(a, 'A F', () => a.keyboard.press('f'));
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
    const n0 = (await sp(a)).resultN;
    // B's tap, then at once A's throw (the card's client path, aimed at B) before A's roster update could hide it.
    await pace('A');
    await b.locator(SELECTOR.pill).tap();
    await query(a, 'snowballThrow', { kind: 'player', sessionId: sidB });
    const r1 = await answerAfter(a, n0, 'A next throw');
    assert(!r1.ok && r1.reason === 'unavailable' && r1.text === NEUTRAL, `A's next throw: ${JSON.stringify(r1)}`);
    await waitSnap(b, (s) => !s.snowplay.on, 'B off', 5000);
    await waitSnap(a, (s) => !s.snowplay.roster.includes(sidB), 'A: B left the roster', 10_000);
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
    await Promise.all([C.walkTo(C_SPOT), D.walkTo(D_NEAR)]);
    const evA0 = (await sp(a)).events.length;
    // C at A; A at C.
    await pace('C');
    const rc = await C.throwAt(sidA);
    assert(!rc.ok && rc.reason === 'unavailable' && rc.text === NEUTRAL && rc.text === notPlayingText, `C at A: ${JSON.stringify(rc)}`);
    await pace('A');
    const ra = await pageThrow(a, 'A at C', () => query(a, 'snowballThrow', { kind: 'player', sessionId: C.sid }));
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
    // D from 13 m.
    const far = await D.walkTo(D_FAR);
    const dist = Math.hypot(far.x - C_SPOT.x, far.z - C_SPOT.z);
    const cNow = C.me();
    await pace('D');
    const rf = await D.throwAt(C.sid);
    assert(!rf.ok && rf.reason === 'too_far', `D from ${dist.toFixed(2)} m: ${JSON.stringify(rf)}`);
    // D from inside the Café.
    const inside = await D.walkTo(CAFE_IN, 0.6);
    assert(interiorAt(inside)?.id === 'cafe', `D is not inside the Café: ${JSON.stringify(inside)}`);
    await pace('D');
    const ri = await D.throwAt(C.sid);
    assert(!ri.ok && ri.reason === 'indoors', `D inside the Café: ${JSON.stringify(ri)}`);
    // Announced: only C's six accepted throws at D.
    await sleep(2500);
    const evA = (await sp(a)).events.slice(evA0);
    const bad = evA.filter((e) => !(e.from === C.sid && e.to === D.sid));
    assert(!bad.length && evA.length === 6, `A saw ${evA.length} throws: ${JSON.stringify(evA)}`);
    for (const P of [C, D]) {
      const got = P.got(S2C.snowball);
      assert(got.length === 6 && got.every((e) => e.from === C.sid && e.to === D.sid), `${P.name} saw ${JSON.stringify(got)}`);
      assert(got.every((e) => !('name' in e) && !('fromName' in e)), 'an event carries a name');
    }
    return `C→A ${rc.reason} "${rc.text}" (= the not-playing text); A→C ${ra.reason}; C→D ×7 in ${(span / 1000).toFixed(1)} s: ${seven.map((r) => (r.ok ? 'ok' : r.reason)).join(', ')}; D→C from ${dist.toFixed(2)} m (C at ${cNow.x.toFixed(2)},${cNow.z.toFixed(2)}): ${rf.reason}; D in the Café (${inside.x.toFixed(1)}, ${inside.z.toFixed(1)}): ${ri.reason}; only the 6 accepted throws announced`;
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
    answers.push(['A (client path)', await pageThrow(a, 'A', () => query(a, 'snowballThrow', { kind: 'player', sessionId: sidB }))]);
    await pace('A');
    answers.push(['A (forged)', await pageThrow(a, 'A forged', () => query(a, 'snowballForge', { target: { kind: 'player', sessionId: sidB } }))]);
    await pace('B');
    answers.push(['B', await pageThrow(b, 'B', () => query(b, 'snowballThrow', { kind: 'player', sessionId: sidA }))]);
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
    // Near the fountain (its action button shows), A close by.
    await hopToward(b, { x: 0, z: 2 }, 3.8, 180_000);
    await sleep(900);
    const pb = (await snap(b)).local;
    const pa = (await snap(a)).local;
    if (Math.hypot(pa.x - pb.x, pa.z - pb.z) > 8) await hopToward(a, { x: pb.x + 3, z: pb.z - 2 }, 1.5, 180_000);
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
        if (w > h) {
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
      rows.push('build mode (landscape) and a peek sheet: button gone');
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
    const r2 = await pageThrow(a, 'A at B2', () => query(a, 'snowballThrow', { kind: 'player', sessionId: sidB }));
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
