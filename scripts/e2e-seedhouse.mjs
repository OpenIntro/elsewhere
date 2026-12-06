#!/usr/bin/env node
/**
 * The Seed House garden (cycle 10, Brief SD): real browsers against the REAL production build.
 *
 *   npm run build && npm run e2e:seedhouse
 *
 * Own production server (scripts/lib/server.mjs; port $SEEDHOUSE_PORT or 2723, fresh temp DATA_DIR) with
 * GARDEN_DAY_MS=$SEEDHOUSE_DAY_MS (default DAY_MS_DEFAULT below; see "Garden days"), GARDEN_MIN_PROFILE_AGE_MINUTES=1, SEASON_PHASE_FORCE=spring
 * (packets: tulips or daffodils) and an ADMIN_TOKEN. A staging boot on the same data dir with a 1-minute world day
 * brings the world clock to about noon; the real server then runs with a very long world day, so it stays there
 * for the screenshots. A: desktop (1440x900, mouse). B: Pixel 7 (touch only). Both are guests made at the start
 * (so they count as waterers once older than a minute). C: a desktop guest made just before its check. A protocol
 * client (its own guest session) sends what a page cannot. Garden days follow the server's clock
 * (floor(now / DAY)); the suite does each same-day pair inside one day.
 *
 * Garden days (cycle 11, Brief ST, R4). The server's minimum is 20 s (GARDEN_DAY_MS_MIN). The suite runs at the
 * shortest day that kept it green under load: DAY_MS_DEFAULT (measurements in the comment there). Nothing waits a
 * fixed number of seconds for a day any more: every `within()` margin is the sum of this run's own measured times
 * of the steps that must share a day (the slowest seen so far of each kind: a walk up to a station and its panel,
 * a button's answer, a step off the beds, a server restart, a protocol join), times 1.5, plus 1 s; `nextDay()`
 * waits for the day turn and then for each page to see it (its "watered today" marks cleared), measured too.
 * Every margin and every measured time is logged ("[seedhouse] timing …"), and the summary at the end.
 *
 * One page at the beds at a time (cycle 10 QA, check 2, forced deep winter: B's tap on plot 1 picked A, who stood
 * on that bed, and opened A's player card; check 3 then failed on the state check 2 left). The plots are about a
 * metre apart and a character standing on one covers it (and its neighbours) on another page's screen, while
 * useThing's pick check before a tap cannot see a character walking in after it. So before a page walks up to
 * any garden station, every other page that is at the beds steps off them first (`ASIDE`, west of the beds),
 * and check 2's day is done in turn (B, then A) instead of both at once.
 *
 * Checks (named; exit 0 only if all pass):
 *  1. A walks to the seed box, takes a packet, and a second take the same garden day is refused with the panel's
 *     text; A plants it in plot 1 and B sees the seed within 5 s (B takes one too and plants plot 2)
 *  2. B waters plot 1 and B's second water the same day is refused; over the next garden days A and B water plot 1
 *     → it flowers on both pages; plot 2 (B's), watered only by A, stays a bud
 *  3. A fresh guest C (younger than the age rule) waters plot 2: the water is taken (ok, "watered today" for C) but
 *     C is not a waterer — the day ends and it is still a bud; World Memory has one garden_bloom (no actors) and an
 *     admin Gazette compile has its line with a count and no name
 *  4. A protocol client: garden_water from ~45 m away → too_far, a forged plotId → bad_request, an array payload →
 *     bad_request, 20 in a burst → rate_limited (and exactly one automatic chat mute); no garden frame to anyone
 *     (protocol client or page) carries a profile id. A takes a packet; the server restarts on the same data dir:
 *     plots, stages and A's held packet are back on A's page
 *  5. Pixel 7 at 390x844 (graphics tier phone) and 844x390 (tier safe): no garden mesh before the first
 *     S2C.garden; at plot 6 the panel's buttons are the topmost element at their centres and clear of the phone
 *     controls; the same view without and then with the garden: programs unchanged, at most +4 draw calls,
 *     <= 2,000 garden triangles; zero console errors on all pages
 *
 * Env: SEEDHOUSE_PORT, SEEDHOUSE_SHOTS (screenshot dir, default docs/screenshots/seedhouse; 0 = none),
 * SEEDHOUSE_VERBOSE=1, E2E_RESULT.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { C2S, CONFIG, ROOM_NAME, S2C, getInteractable, isWalkable } from '@elsewhere/shared';
import { assert, keyboardRoute, press, query, sleep, snap, waitSnap } from './lib/browser.mjs';
import { SWIFTSHADER_ARGS, gfxMode, launchBrowser } from './lib/gfx.mjs';
import { closePanel, hop, useThing } from './lib/phone.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { ROOT, createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.SEEDHOUSE_PORT ?? 2723);
const SHOTS = shotsDir(process.env.SEEDHOUSE_SHOTS, 'docs/screenshots/seedhouse', ROOT);
const VERBOSE = !!process.env.SEEDHOUSE_VERBOSE;
const ADMIN = randomBytes(18).toString('hex');
const DATA_DIR = tempDir('elsewhere-seedhouse-');
const SECRET = randomBytes(32).toString('hex');
/** Cycle 11 (Brief ST): the garden day this suite runs at (GARDEN_DAY_MS; the server's minimum is 20,000).
 *  Measured while building it (4 CPUs shared with three other builders, load average 8-24 throughout): at 20 s the
 *  slowest steps that must share a day were two button answers (0.4-2.5 s each; margin 4-8 s) and, in check 4,
 *  an answer, a restart (0.7-2.1 s) and a protocol join (≤ 0.15 s) (margin ≈ 7 s); a walk up from the next bed
 *  took 0.7-20 s and a step off the beds 2.3-9.8 s, which is why they happen before a margin is taken, never
 *  inside one. Check 2's plants need three watered days, each round of it spans one to two garden days, and plot
 *  1's flower (5 days) and plot 2 (withers after 4 days unwatered) both kept with room at 20 s. The final figures
 *  (runs in a row, wall time, load) are in README Testing. A longer day only makes the suite slower. */
const DAY_MS_DEFAULT_TEST = 20_000;
/** Cycle 11 QA: run standalone with its screenshots going into docs/ the suite renders `full` (lib/gfx.mjs), and there
 *  check 1 (A plants plot 1, then B walks to the box and to plot 2) took 104-115 s, past plot 1's wither window (an
 *  unwatered seed is gone after 4 garden days, 80 s at 20 s), so check 2 found plot 1 empty (3/5, twice, load 3-5).
 *  The full profile keeps cycle 10's 60 s day; the test profile (e2e:all, SEEDHOUSE_SHOTS=0 or a dir outside docs/)
 *  keeps ST's 20 s. */
const DAY_MS_DEFAULT = gfxMode(process.env.E2E_GFX, SHOTS) === 'full' ? 60_000 : DAY_MS_DEFAULT_TEST;
const DAY = Number(process.env.SEEDHOUSE_DAY_MS ?? DAY_MS_DEFAULT);
if (!(Number.isInteger(DAY) && DAY >= 20_000)) throw new Error(`SEEDHOUSE_DAY_MS=${process.env.SEEDHOUSE_DAY_MS}: the server ignores a garden day under 20,000 ms`);
const SPRING = ['tulip', 'daffodil'];
const serverOpts = {
  port: PORT,
  dataDir: DATA_DIR,
  label: 'seedhouse',
  verbose: VERBOSE,
  logPrefix: '[seedhouse] server: ',
};
const gardenEnv = {
  SESSION_SECRET: SECRET,
  ADMIN_TOKEN: ADMIN,
  GARDEN_ENABLED: '1',
  GARDEN_DAY_MS: String(DAY),
  GARDEN_MIN_PROFILE_AGE_MINUTES: '1',
  SEASON_PHASE_FORCE: 'spring',
};
const log = (...x) => console.log('[seedhouse]', ...x);

const results = [];
const pageErrors = [];
const out = resultFile('seedhouse', () => pageErrors);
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
    log(`FAIL ${name} — ${String(err?.stack ?? err)}`);
    for (const [l, p] of Object.entries(pages)) {
      if (!p || p.isClosed()) continue;
      await shot(p, `fail-${name.split('.')[0]}-${l}`);
      const s = await snap(p).catch(() => null);
      log(`  ${l}: garden ${JSON.stringify(s?.garden)}; ui ${JSON.stringify(s?.ui)}; at ${JSON.stringify(s?.local && { x: s.local.x, z: s.local.z })}`);
    }
  }
}
/** Profile ids seen so far: no garden frame may carry any of them. */
const pids = new Set();
const frameStats = { garden: 0, leaks: [] };
/** Only the garden's own messages: a Colyseus ROOM_DATA frame (13) whose type ("garden" / "garden_result",
 *  a short string right after its length byte) is the garden's; the protocol client passes decoded JSON. */
function scanFrame(label, payload, decoded = false) {
  const text = typeof payload === 'string' ? payload : Buffer.from(payload).toString('latin1');
  if (!decoded && !(text.charCodeAt(0) === 13 && text.indexOf('garden') === 2)) return;
  frameStats.garden++;
  for (const id of pids) if (id && text.includes(id)) frameStats.leaks.push(`${label}: ${id}`);
}
/** While the server restarts (check 4) and until the pages are back, connection errors are the outage itself
 *  (as e2e:resync treats its outage); they are counted, not failures. */
let outage = false;
let outageErrors = 0;
const OUTAGE = /WebSocket|ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE|Failed to load resource|Failed to fetch|net::|matchmake|\[net\]/i;
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label}: pageerror ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (outage && OUTAGE.test(m.text())) {
      outageErrors++;
      return;
    }
    pageErrors.push(`${label}: ${m.text()}`);
  });
  page.on('websocket', (ws) => ws.on('framereceived', (f) => scanFrame(label, f.payload)));
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page
    .screenshot({
      path: path.join(SHOTS, `${name}.jpg`),
      type: 'jpeg',
      quality: 82,
    })
    .catch(() => undefined);
}
const LOW = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
/** The phones' one-time "send one reading" prompt (after five minutes of play) answered already: it would sit over
 *  the taps of a long phone check (e2e:arrival and e2e:readings do the same). */
const NO_PERF_PROMPT = `try { localStorage.setItem('elsewhere.perfPrompt.v1', 'answered:0'); } catch {}`;
const ready = (s) => s?.local?.ready && s.navReady && s.garden?.synced;

async function guest(name) {
  const r = await fetch(`${server.url}/api/session/guest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  assert(r.ok, `guest session ${r.status}`);
  return (await r.json()).token;
}
async function admin(method, p, body) {
  const r = await fetch(`${server.url}${p}`, {
    method,
    headers: {
      authorization: `Bearer ${ADMIN}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  assert(r.ok, `admin ${method} ${p}: ${r.status} ${text.slice(0, 200)}`);
  return JSON.parse(text);
}

// --- measured times (cycle 11, Brief ST) --------------------------------------------------------------------
/** Durations seen in this run, by kind (ms). The margins below are built from them, never from fixed seconds. */
const timing = { approach: [], open: [], act: [], aside: [], restart: [], boot: [], join: [], dayTurn: [] };
/** Before a kind has been seen in this run: a first guess (generous; replaced by this run's own measurements).
 *  `approach` (a walk up from afar, e.g. from the spawn) is logged only: no margin covers it. */
const FIRST_GUESS = { approach: 0, open: 12_000, act: 3_000, aside: 8_000, restart: 15_000, boot: 15_000, join: 3_000, dayTurn: 3_000 };
const slowest = (kind) => (timing[kind].length ? Math.max(...timing[kind]) : FIRST_GUESS[kind]);
async function timed(kind, fn) {
  const t0 = Date.now();
  const r = await fn();
  timing[kind].push(Date.now() - t0);
  return r;
}
/** The margin for steps that must share one garden day: their slowest measured times × 1.5, plus 1 s. */
const need = (...kinds) => Math.round(kinds.reduce((t, k) => t + slowest(k), 0) * 1.5 + 1000);

// --- garden days (the server's clock: same machine) ---------------------------------------------------------
const dayOf = (t = Date.now()) => Math.floor(t / DAY);
const left = () => DAY - (Date.now() % DAY);
/** At least `ms` of this garden day left, else wait for the start of the next one. `what` names the steps. */
async function within(ms, what) {
  const l = left();
  // A margin longer than a day can never be met: then start as early in a day as can be (3 s after the turn), and
  // the check's own same-day assertion says whether it fitted.
  const target = Math.min(ms, DAY - 3000);
  if (ms > target) log(`timing: ${what} needs ${ms} ms, about a whole ${DAY} ms garden day: starting at the turn of a day`);
  const wait = l < target ? l + 300 : 0;
  log(`timing: ${what}: margin ${ms} ms, ${l} ms of the day left${wait ? `, waited ${wait} ms for the next day` : ''}`);
  if (wait) await sleep(wait);
}
/** Wait for the next garden day and for these pages to have seen it (their "watered today" marks cleared). */
const nextDay = (...pgs) => dayAfter(dayOf(), ...pgs);
/** Wait until garden day `d` is over and these pages have seen the turn. */
async function dayAfter(d, ...pgs) {
  const wait = (d + 1) * DAY - Date.now();
  if (wait <= 0) {
    // Already a later day (the steps took longer than the rest of day d): the turn's push has had its time if this
    // day is older than the slowest turn seen; else wait out the rest of that.
    const into = Date.now() % DAY;
    if (into < slowest('dayTurn') + 1500) await sleep(slowest('dayTurn') + 1500 - into);
    return;
  }
  await sleep(wait + 200);
  const t0 = Date.now();
  const marked = (s) => (s?.garden?.plots ?? []).some((q) => q.wateredByMe);
  // The server looks for the day turn once a second and pushes at most once a second (server/src/garden).
  for (const pg of pgs) await waitSnap(pg, (s) => s.garden?.synced && !marked(s), 'the page saw the day turn', 10 * slowest('dayTurn')).catch(() => undefined);
  timing.dayTurn.push(Date.now() - t0);
  await sleep(300);
}

// --- the garden through the UI ------------------------------------------------------------------------------
const PANEL = (id) => (id === 'station_garden_box' ? 'panel-garden-box' : 'panel-garden-plot');
const plotOf = (s, id) => s?.garden?.plots?.find((p) => p.id === id);
/** Pages whose character is at the beds (walked up to a garden station and not stepped off since). */
const atBeds = new Set();
/** Each page's own spot off the beds (an index into ASIDE). */
const asideOf = new Map();
/** Walk to a garden station (the shared click / tap-and-walk helper) and open its own panel. Every other page at
 *  the beds steps off them first: no tap on a station while another character stands on or walks onto it. */
async function open(page, id) {
  const panel = PANEL(id);
  const name = getInteractable(id).name;
  const sel = `[data-testid=${panel}]`;
  for (const other of [...atBeds]) if (other !== page && !other.isClosed()) await stepAside(other);
  if (await page.$(sel)) {
    const txt = (await page.textContent(sel).catch(() => '')) ?? '';
    if (txt.includes(name)) return;
    await closePanel(page);
  }
  atBeds.add(page);
  // From near the beds (a step off them, the next bed) it is an `open`; from afar (the spawn) an `approach`.
  const at = getInteractable(id).position;
  const me = (await snap(page)).local;
  await timed(Math.hypot(me.x - at.x, me.z - at.z) <= 6 ? 'open' : 'approach', () => openPanel(page, id, panel, name, sel));
}
async function openPanel(page, id, panel, name, sel) {
  // The beds sit side by side: a tap meant for one can land on its neighbour (its panel then names the other
  // plot). Close it and tap again, as a player would.
  let txt = '';
  for (let i = 0; i < 3; i++) {
    await useThing(page, id, { panel, near: 1.0, timeout: 90_000 });
    txt = (await page.textContent(sel).catch(() => '')) ?? '';
    if (txt.includes(name)) return;
    await closePanel(page);
  }
  assert(false, `${panel} opened for another station three times: "${txt.slice(0, 60)}"`);
}
/** Press one of the panel's buttons and wait for the server's answer to it (snapshot().garden.last). */
async function act(page, btn) {
  return timed('act', async () => {
    const before = (await snap(page)).garden.last?.reqId ?? 0;
    await press(page, `[data-testid=${btn}]`);
    const s = await waitSnap(page, (q) => (q.garden.last?.reqId ?? 0) > before, `${btn} answered`, 30_000);
    return s.garden.last;
  });
}
async function water(page, id) {
  await open(page, id);
  return act(page, 'garden-water');
}
/** Spots just off the beds (west of them, away from the way in from the town): a player standing on a bed is
 *  what a tap on that bed picks first, so the others step off before someone new walks up. */
const ASIDE = [
  { x: -44.2, z: 33.2 },
  { x: -44.6, z: 34.6 },
  { x: -43.4, z: 35.4 },
  { x: -45.2, z: 32.2 },
].filter((q) => isWalkable(q, 0.5));
/** Just north of the seed box, on the path in. */
const BOX_FRONT = { x: -40.6, z: 28.9 };
/** On the path in north-east of BOX_FRONT, 4.4 m from the box (clear of the beds and the box). */
const PATH_IN = { x: -38, z: 27 };
/** In front of the seed box, 0.8 m from it (the box is the nearest station: plot 1 is 1.9 m away). */
const BOX_NEAR = { x: -40.65, z: 29.7 };
/** Beside plot 6, on the side away from plots 3 and 5 (0.8 m from its centre; plot 6 is the nearest station). */
const PLOT6_FRONT = { x: -42.15, z: 34.13 };
async function stepAside(page) {
  if (!asideOf.has(page)) asideOf.set(page, asideOf.size);
  await closePanel(page);
  await timed('aside', () => hop(page, ASIDE[asideOf.get(page) % ASIDE.length], 0.7, 90_000));
  atBeds.delete(page);
}
const stages = (s) => Object.fromEntries((s?.garden?.plots ?? []).filter((p) => p.stage).map((p) => [p.id, `${p.stage}:${p.kind}`]));

// --- a protocol player (check 3's fresh guest; check 4's misbehaving client) ---------------------------------
/** A* on a 0.5 m grid over the shared collision world (the server's own rules), as server-integration walks. */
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
      const out = [];
      for (let k = key(i, j); k; k = came.get(k)) {
        const [x, z] = k.split(',').map(Number);
        out.unshift(pt(x, z));
      }
      return out;
    }
    for (const [di, dj] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ]) {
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
/** Join with a guest token; every garden message is kept (and scanned for profile ids). */
async function protocolPlayer(token, label) {
  const room = await new Client(server.url.replace(/^http/, 'ws')).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token });
  const got = [];
  const pl = { room, got, pos: null, seq: 0 };
  room.onMessage('*', (type, m) => {
    got.push({ type, m });
    if (type === S2C.correction && pl.pos && m) pl.pos = { x: m.x, z: m.z };
    if (String(type).startsWith('garden')) scanFrame(label, JSON.stringify(m), true);
  });
  for (let i = 0; i < 100 && !room.state.players?.get(room.sessionId); i++) await sleep(100);
  assert(room.state.players?.get(room.sessionId), `${label}: own player state`);
  return pl;
}
/** Walk with server-validated moves (≈5.7 m/s, under the run speed) until within `range` of the target. */
async function protocolWalk(pl, target, range) {
  const me = pl.room.state.players.get(pl.room.sessionId);
  pl.pos = { x: me.x, z: me.z };
  const route = findPath(pl.pos, target, range);
  assert(route, `no path to ${JSON.stringify(target)}`);
  for (const wp of route)
    for (let guard = 0; guard < 400; guard++) {
      const [dx, dz] = [wp.x - pl.pos.x, wp.z - pl.pos.z];
      const d = Math.hypot(dx, dz);
      if (d < 0.05) break;
      const k = Math.min(1, 0.38 / d);
      pl.pos = { x: pl.pos.x + dx * k, z: pl.pos.z + dz * k };
      pl.room.send(C2S.move, {
        x: pl.pos.x,
        z: pl.pos.z,
        rot: Math.atan2(dx, dz),
        anim: 'run',
        seq: ++pl.seq,
      });
      await sleep(1000 / 15);
    }
  pl.room.send(C2S.move, {
    x: pl.pos.x,
    z: pl.pos.z,
    rot: 0,
    anim: 'idle',
    seq: ++pl.seq,
  });
  await sleep(300);
  const now = pl.room.state.players.get(pl.room.sessionId);
  return Math.hypot(now.x - target.x, now.z - target.z);
}
/** Send one garden request and wait for its own answer. */
async function protocolAsk(pl, type, payload) {
  const k = pl.got.length;
  pl.room.send(type, payload);
  for (let i = 0; i < 200; i++) {
    const r = pl.got.slice(k).find((g) => g.type === S2C.gardenResult && g.m?.reqId === payload.reqId);
    if (r) return r.m;
    await sleep(50);
  }
  throw new Error(`no answer to ${type} ${JSON.stringify(payload)}`);
}

// --- phone checks -------------------------------------------------------------------------------------------
const CONTROLS = ['[data-testid=joystick]', '[data-testid=touch-action]', '[data-testid=camera-buttons]', 'nav.nav', '.ew-touch-jump'];
async function buttonsClear(page, sel) {
  return page.evaluate(
    ([sel, controls]) => {
      const el = document.querySelector(sel);
      if (!el) return { ok: false, why: `${sel} missing` };
      const bad = [];
      const buttons = [...el.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().width > 0);
      for (const b of buttons) {
        const q = b.getBoundingClientRect();
        const top = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
        if (!top || !(top === b || b.contains(top)))
          bad.push(`"${b.textContent || b.getAttribute('aria-label')}" covered by ${top?.className || top?.tagName}`);
        if (q.left < 0 || q.top < 0 || q.right > innerWidth || q.bottom > innerHeight) bad.push(`"${b.textContent}" off screen`);
        for (const c of controls)
          for (const x of document.querySelectorAll(c)) {
            const r = x.getBoundingClientRect();
            if (r.width < 1 || r.height < 1) continue;
            const shown = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            if (!shown || !(shown === x || x.contains(shown))) continue; // a control the sheet covers is not on top
            if (q.left < r.right && r.left < q.right && q.top < r.bottom && r.top < q.bottom) bad.push(`"${b.textContent}" over ${c}`);
          }
      }
      return {
        ok: bad.length === 0 && buttons.length > 0,
        why: bad.join(', ') || `${buttons.length} button(s) clear in ${innerWidth}x${innerHeight}`,
      };
    },
    [sel, CONTROLS],
  );
}
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
async function frameCalls(page, n = 7) {
  const calls = [];
  let programs = 0;
  for (let i = 0; i < n; i++) {
    await sleep(350);
    const s = await snap(page);
    calls.push(s.buildRender.frame.calls);
    programs = Math.max(programs, s.buildRender.programs);
  }
  return { calls: median(calls), programs, all: calls };
}

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const suiteStart = Date.now();
// Staging boot: a 1-minute world day from 07:12 reaches about noon (11:36) in 11 s (cycle 10: a 2-minute day for
// 22 s, the same time of day); the real server keeps that time of day (the epoch is rebased when the day length
// changes) and then barely moves.
let server = createServer({
  ...serverOpts,
  env: { ...gardenEnv, DAY_LENGTH_MINUTES: '1' },
});
await timed('boot', () => server.start());
await sleep(11_000);
// The switch to the real server is a stop and a start on the same data dir, as check 4's restart: its first sample.
await timed('restart', async () => {
  await server.stop();
  server = createServer({
    ...serverOpts,
    env: { ...gardenEnv, DAY_LENGTH_MINUTES: '100000' },
  });
  await server.start();
});
log(`server ${server.url}; data dir ${server.dataDir}; garden day ${DAY} ms`);
const browser = await launchBrowser(chromium, {
  args: SWIFTSHADER_ARGS,
  shots: SHOTS,
  suite: 'seedhouse',
});
let a;
let b;
let p;
const tok = {};
const born = {};
const pid = {};
let kindA = '';
try {
  born.A = Date.now();
  tok.A = await guest('Ash');
  born.B = Date.now();
  tok.B = await guest('Birch');
  const ctx = async (opts, token, label, init = [LOW, NO_PERF_PROMPT]) => {
    const x = await browser.newContext({ ...opts, locale: 'en-GB' });
    for (const s of init) await x.addInitScript(s);
    await x.addInitScript(`try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(token)}); } catch {}`);
    const pg = await x.newPage();
    watch(pg, label);
    return pg;
  };
  a = await ctx({ viewport: { width: 1440, height: 900 } }, tok.A, 'A(desktop)');
  b = await ctx({ ...devices['Pixel 7'] }, tok.B, 'B(phone)');
  b.__touch = true;
  Object.assign(pages, { A: a, B: b });
  for (const pg of [a, b]) await pg.goto(`${server.url}/?autojoin=1`);
  const [sa, sb] = [await waitSnap(a, ready, 'A joined', 150_000), await waitSnap(b, ready, 'B joined', 150_000)];
  pid.A = sa.world?.self?.profileId;
  pid.B = sb.world?.self?.profileId;
  assert(pid.A && pid.B && pid.A !== pid.B, `profile ids ${pid.A} ${pid.B}`);
  pids.add(pid.A).add(pid.B);
  for (const [s, l] of [
    [sa, 'A'],
    [sb, 'B'],
  ]) {
    assert(
      s.garden.enabled && s.garden.plots.length === 6 && s.garden.plots.every((q) => !q.stage),
      `${l}: six empty plots, nothing seeded: ${JSON.stringify(s.garden.plots)}`,
    );
    assert(!s.garden.packet && s.garden.canTake, `${l}: no packet, may take one`);
  }
  // Both come over from the spawn at once with the keys (no tap, so neither can pick the other on the way): A to
  // the path in front of the seed box, B to the path in a few metres short of it (clear of the beds). Then each
  // walks up to the seed box in turn (a click / tap on it walks the rest of the way and opens its panel). Cycle 11:
  // the two tap-walks from the spawn, one after the other, took 67-112 s each at load 12-20; together by keys 24 s.
  await timed('approach', () => Promise.all([keyboardRoute(a, [BOX_FRONT], { timeout: 150_000 }), keyboardRoute(b, [PATH_IN], { timeout: 150_000 })]));
  await open(a, 'station_garden_box');
  await open(b, 'station_garden_box');
  await closePanel(a);
  await closePanel(b);
  await sleep(800);
  await shot(a, 'seedhouse-desktop-empty');
  await shot(b, 'seedhouse-phone-empty');

  await check(
    '1. A takes a packet at the seed box; a second take the same garden day is refused with the panel’s text; A plants plot 1 and B sees the seed within 5 s',
    async () => {
      await open(a, 'station_garden_box');
      await within(need('act', 'act'), 'check 1: A takes twice');
      const d = dayOf();
      const r1 = await act(a, 'garden-take');
      assert(r1.ok && r1.action === 'take', `take ${JSON.stringify(r1)}`);
      const s1 = await waitSnap(a, (s) => !!s.garden.packet, 'A holds a packet', 10_000);
      kindA = s1.garden.packet;
      assert(SPRING.includes(kindA), `a spring packet (forced phase), got ${kindA}`);
      const packetText = (await a.textContent('[data-testid=garden-packet]')).trim();
      const r2 = await act(a, 'garden-take');
      assert(dayOf() === d, 'the second take crossed a garden day');
      assert(!r2.ok && r2.error === 'already_taken', `second take ${JSON.stringify(r2)}`);
      const refusal = (await a.textContent('[data-testid=garden-result][data-error=already_taken]')).trim();
      assert(/today’s packet/.test(refusal), `refusal text "${refusal}"`);
      await shot(a, 'seedhouse-desktop-panel-box');
      // A plants straight away (a held packet lasts the day it was taken and the next: 2 x DAY at most), then B.
      await open(a, 'garden_plot_1');
      const rp = await act(a, 'garden-plant');
      assert(rp.ok, `A plants ${JSON.stringify(rp)}`);
      const t0 = Date.now();
      await waitSnap(b, (s) => plotOf(s, 'garden_plot_1')?.stage === 'seed', 'B sees the seed', 5_000);
      const seen = Date.now() - t0;
      await shot(a, 'seedhouse-desktop-panel-plot');
      await open(b, 'station_garden_box');
      const rb = await act(b, 'garden-take');
      assert(rb.ok, `B's take ${JSON.stringify(rb)}`);
      await shot(b, 'seedhouse-phone-panel-box');
      const sa1 = await snap(a);
      assert(
        plotOf(sa1, 'garden_plot_1')?.mine === true && !sa1.garden.packet,
        `A: mine, packet used: ${JSON.stringify(plotOf(sa1, 'garden_plot_1'))} ${sa1.garden.packet}`,
      );
      const sb1 = await snap(b);
      assert(!plotOf(sb1, 'garden_plot_1')?.mine && plotOf(sb1, 'garden_plot_1')?.kind === kindA, `B's copy ${JSON.stringify(plotOf(sb1, 'garden_plot_1'))}`);
      await open(b, 'garden_plot_2');
      const rb2 = await act(b, 'garden-plant');
      assert(rb2.ok, `B plants plot 2 ${JSON.stringify(rb2)}`);
      return `packet ${kindA} ("${packetText}"); second take: already_taken "${refusal}"; B saw the seed ${seen} ms after A's answer; B planted plot 2`;
    },
  );

  await check(
    '2. B waters plot 1 and a second water the same day is refused; A and B water over the next garden days → it flowers on both pages; plot 2, watered only by A, stays a bud',
    async () => {
      const log2 = [];
      let refused = null;
      let aCounted = false;
      const aWatered1 = [];
      /** A's waterings of plot 2: the garden day each answer came back in (the server's day is at most that). */
      const aPlot2Days = [];
      // Until plot 1 flowers on both pages AND plot 2 has had at least three ended days of A's water (as many as
      // plot 1 needed: seed → sprout → bud → flower), so plot 2 staying a bud shows that one waterer is not enough.
      for (let day = 0; day < 9; day++) {
        const [s0a, s0b] = [await snap(a), await snap(b)];
        const flowering = plotOf(s0a, 'garden_plot_1')?.stage === 'flower' && plotOf(s0b, 'garden_plot_1')?.stage === 'flower';
        if (flowering && aPlot2Days.filter((x) => x < dayOf()).length >= 3) break;
        let d = null;
        // B first, then A (one page at the beds at a time: see the header). B walks up to plot 1 first; its water
        // and its refused second water must share a day. A's waterings may fall on a later day: a watering that
        // slips into the next day only delays the growth by a day (the loop goes on until it flowers).
        if (!flowering) {
          await open(b, 'garden_plot_1');
          await within(need('act', 'act'), `check 2 round ${day + 1}: B's water and its refusal`);
          d = dayOf();
          const rb = await act(b, 'garden-water');
          assert(rb.ok, `B waters plot 1: ${JSON.stringify(rb)}`);
          if (!refused) {
            const again = await act(b, 'garden-water');
            assert(dayOf() === d, 'B’s second water crossed a garden day');
            assert(!again.ok && again.error === 'already_watered', `B's second water ${JSON.stringify(again)}`);
            refused = (await b.textContent('[data-testid=garden-result][data-error=already_watered]')).trim();
          }
        }
        // A: plot 2 every round (only A waters it; it must keep up to stay alive and reach a bud), plot 1 in every
        // round until A has watered it once while older than the age rule (GARDEN_MIN_PROFILE_AGE_MINUTES=1, plus
        // 5 s for the clocks), so A counts as plot 1's second waterer. Plot 1 has B's water every round.
        const ra2 = await water(a, 'garden_plot_2');
        assert(ra2.ok, `A waters plot 2: ${JSON.stringify(ra2)}`);
        aPlot2Days.push(dayOf());
        if (!aCounted && !flowering) {
          const old = Date.now() - born.A > 65_000;
          const ra1 = await water(a, 'garden_plot_1');
          assert(ra1.ok, `A waters plot 1: ${JSON.stringify(ra1)}`);
          aWatered1.push(day + 1);
          if (old) aCounted = true;
        }
        if (d !== null && dayOf() !== d) log2.push(`(round ${day + 1}: a watering slipped into the next garden day)`);
        if (day === 0) {
          const [qa, qb] = [await snap(a), await snap(b)];
          if (dayOf() === d)
            assert(
              plotOf(qb, 'garden_plot_1')?.wateredByMe === true &&
                plotOf(qa, 'garden_plot_1')?.wateredByMe === true &&
                !plotOf(qb, 'garden_plot_2')?.wateredByMe,
              'wateredByMe only in each waterer’s own copy',
            );
        }
        await closePanel(a);
        await closePanel(b);
        // The next round needs a new garden day for every waterer (each waters a plant once a day): wait until the
        // day of this round's last watering is over, unless it already is.
        await dayAfter(dayOf(), a, b);
        const [sa, sb] = [await waitSnap(a, (s) => !!s.garden.synced, 'A', 5_000), await snap(b)];
        log2.push(`round ${day + 1}: ${JSON.stringify(stages(sa))}`);
        if (day === 0) {
          await sleep(600);
          await shot(a, 'seedhouse-desktop-sprouts');
          await shot(b, 'seedhouse-phone-sprouts');
        }
        assert(JSON.stringify(stages(sa)) === JSON.stringify(stages(sb)), `A and B differ: ${JSON.stringify(stages(sa))} / ${JSON.stringify(stages(sb))}`);
      }
      const [fa, fb] = [
        await waitSnap(a, (s) => plotOf(s, 'garden_plot_1')?.stage === 'flower', 'plot 1 in flower on A', 10_000),
        await waitSnap(b, (s) => plotOf(s, 'garden_plot_1')?.stage === 'flower', 'plot 1 in flower on B', 10_000),
      ];
      assert(
        plotOf(fa, 'garden_plot_2')?.stage === 'bud' && plotOf(fb, 'garden_plot_2')?.stage === 'bud',
        `plot 2 (only A waters it) is a bud: ${JSON.stringify(stages(fa))}`,
      );
      await sleep(600);
      await shot(a, 'seedhouse-desktop-flower');
      await shot(b, 'seedhouse-phone-flower');
      return `second water: already_watered "${refused}"; A watered plot 1 in round(s) ${aWatered1.join(', ')}, plot 2 on ${aPlot2Days.length} garden days; ${log2.join('; ')}`;
    },
  );

  await check(
    '3. A fresh guest C waters plot 2: the water is taken but C is not a waterer (still a bud); one garden_bloom without actors; the Gazette line has a count and no name',
    async () => {
      // Plot 2 watered today (by A, as every day), so it cannot wither while C is on the way. C is a protocol player
      // (a guest session, its own server-validated walk): a browser joining under load can take longer than the
      // one-minute age rule, and a short garden day leaves no slack for that.
      await open(a, 'garden_plot_2');
      await within(need('act'), 'check 3: A waters plot 2');
      const ra = await act(a, 'garden-water');
      assert(ra.ok || ra.error === 'already_watered', `A waters plot 2: ${JSON.stringify(ra)}`);
      await closePanel(a);
      born.C = Date.now();
      tok.C = await guest('Cedar');
      const C = await timed('join', () => protocolPlayer(tok.C, 'C(protocol)'));
      const joinedAt = (Date.now() - born.C) / 1000;
      const players = (await admin('GET', '/api/admin/players')).players;
      pid.C = players.find((q) => q.sessionId === C.room.sessionId)?.profileId;
      assert(pid.C, 'C profile id');
      pids.add(pid.C);
      const plot2 = getInteractable('garden_plot_2');
      const dist = await protocolWalk(C, plot2.position, (plot2.radius ?? CONFIG.interaction.radius) - 0.3);
      const arrivedAt = (Date.now() - born.C) / 1000;
      const r = await protocolAsk(C, C2S.gardenWater, {
        reqId: 1,
        plotId: 'garden_plot_2',
      });
      const age = (Date.now() - born.C) / 1000;
      assert(
        age < 60,
        `C was ${age.toFixed(0)} s old when it watered (joined at ${joinedAt.toFixed(0)} s, at the plot at ${arrivedAt.toFixed(0)} s; the age rule is one minute): too slow to prove the rule`,
      );
      assert(r.ok && r.action === 'water', `C waters (${dist.toFixed(2)} m from plot 2) ${JSON.stringify(r)}`);
      const d = dayOf();
      await sleep(500);
      const mine = [...C.got].reverse().find((g) => g.type === S2C.garden)?.m;
      assert(
        mine?.plots?.find((q) => q.id === 'garden_plot_2')?.wateredByMe === true,
        `C's copy: watered today ${JSON.stringify(mine?.plots?.find((q) => q.id === 'garden_plot_2'))}`,
      );
      await dayAfter(d, a, b);
      for (const [pg, l] of [
        [a, 'A'],
        [b, 'B'],
      ]) {
        const s = await snap(pg);
        assert(plotOf(s, 'garden_plot_2')?.stage === 'bud', `${l}: plot 2 still a bud after the day C watered it: ${JSON.stringify(stages(s))}`);
        assert(plotOf(s, 'garden_plot_1')?.stage === 'flower', `${l}: plot 1 still in flower`);
      }
      const last = [...C.got].reverse().find((g) => g.type === S2C.garden)?.m;
      assert(last?.plots?.find((q) => q.id === 'garden_plot_2')?.stage === 'bud', `C's copy after the day: ${JSON.stringify(last?.plots)}`);
      await C.room.leave().catch(() => undefined);
      const mem = await (await fetch(`${server.url}/api/memory?kind=garden_bloom&limit=10`)).json();
      const events = mem.events ?? [];
      assert(events.length === 1, `garden_bloom events: ${JSON.stringify(events)}`);
      const e = events[0];
      assert(e.actors.length === 0 && e.data?.kind === kindA && e.data?.waterers === 2 && e.data?.season === 'spring', `event ${JSON.stringify(e)}`);
      const { issue } = await admin('POST', '/api/admin/gazette/compile', {
        periodStart: suiteStart,
        periodEnd: Date.now(),
      });
      assert(issue, 'no issue compiled');
      const art = issue.articles.find((x) => x.templateId === 'garden_bloom');
      assert(art && /watered by 2 residents/.test(art.body), `article ${JSON.stringify(art)} in ${issue.articles.map((x) => x.templateId).join(',')}`);
      const text = JSON.stringify(art);
      for (const n of ['Ash', 'Birch', 'Cedar', pid.A, pid.B, pid.C]) assert(!text.includes(n), `the bloom article names ${n}`);
      return `C (a protocol guest: joined at ${joinedAt.toFixed(0)} s, at the plot at ${arrivedAt.toFixed(0)} s) watered at ${age.toFixed(0)} s old → ok, wateredByMe in its own copy; plot 2 still a bud on A, B and C; garden_bloom {kind ${e.data.kind}, waterers 2, spring, no actors}; Gazette "${art.headline}": "${art.body}"`;
    },
  );

  await check(
    '4. Protocol client: too_far, bad_request (forged plot), bad_request (array), rate_limited + one auto-mute; no garden frame carries a profile id; restart on the same data dir keeps plots, stages and A’s held packet',
    async () => {
      const token = await guest('Pebble');
      const room = await timed('join', () =>
        new Client(server.url.replace(/^http/, 'ws')).joinOrCreate(ROOM_NAME, {
          protocolVersion: CONFIG.protocolVersion,
          token,
        }),
      );
      const got = [];
      room.onMessage('*', (type, m) => {
        got.push({ type, m });
        if (String(type).startsWith('garden')) scanFrame('P', JSON.stringify(m), true);
      });
      await sleep(1500);
      const players = (await admin('GET', '/api/admin/players')).players;
      pid.P = players.find((q) => q.sessionId === room.sessionId)?.profileId;
      assert(pid.P, 'P profile id');
      pids.add(pid.P);
      const results4 = async (n, fn) => {
        const k = got.filter((g) => g.type === 'garden_result').length;
        fn();
        for (let i = 0; i < 100 && got.filter((g) => g.type === 'garden_result').length < k + n; i++) await sleep(50);
        return got
          .filter((g) => g.type === 'garden_result')
          .slice(k)
          .map((g) => g.m);
      };
      const [far] = await results4(1, () => room.send('garden_water', { reqId: 1, plotId: 'garden_plot_1' }));
      const [forged] = await results4(1, () => room.send('garden_water', { reqId: 2, plotId: 'garden_plot_99' }));
      const [arr] = await results4(1, () => room.send('garden_water', [{ reqId: 3, plotId: 'garden_plot_1' }]));
      assert(far?.error === 'too_far' && forged?.error === 'bad_request' && arr?.error === 'bad_request', `refusals ${JSON.stringify([far, forged, arr])}`);
      const burst = await results4(20, () => {
        for (let i = 0; i < 20; i++) room.send('garden_water', { reqId: 10 + i, plotId: 'garden_plot_1' });
      });
      const limited = burst.filter((r) => r.error === 'rate_limited').length;
      assert(burst.length === 20 && limited >= 10 && burst.every((r) => !r.ok), `burst ${JSON.stringify(burst.map((r) => r.error))}`);
      await sleep(1000);
      const sanctions = (await admin('GET', '/api/admin/sanctions?active=1')).sanctions.filter((x) => x.profileId === pid.P);
      assert(sanctions.length === 1 && sanctions[0].kind === 'chat_mute', `P's sanctions ${JSON.stringify(sanctions)}`);
      const pFrames = got.filter((g) => String(g.type).startsWith('garden'));
      assert(pFrames.length > 20, `P got ${pFrames.length} garden frames`);
      assert(frameStats.leaks.length === 0, `profile ids in garden frames: ${frameStats.leaks.slice(0, 5).join(', ')}`);
      await room.leave().catch(() => undefined);
      // A takes a packet (held), then the server restarts on the same data dir — all inside one garden day, so
      // nothing grows, withers or goes to seed in between; A's own session (a protocol join with A's token, right
      // after the restart) and A's page then read the garden back.
      await open(a, 'station_garden_box');
      await within(need('act', 'restart', 'join', 'dayTurn'), "check 4: A's take, the restart and A's protocol join");
      const d = dayOf();
      const rt = await act(a, 'garden-take');
      assert(rt.ok, `A's take before the restart ${JSON.stringify(rt)}`);
      const before = await waitSnap(a, (s) => !!s.garden.packet, 'A holds a packet', 10_000);
      const held = before.garden.packet;
      const plotsBefore = JSON.stringify(stages(before));
      await closePanel(a);
      const t0 = Date.now();
      outage = true;
      await timed('restart', () => server.restart());
      const restartMs = Date.now() - t0;
      const roomA = await new Client(server.url.replace(/^http/, 'ws')).joinOrCreate(ROOM_NAME, {
        protocolVersion: CONFIG.protocolVersion,
        token: tok.A,
      });
      const first = await new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('no S2C.garden after the restart')), 20_000);
        roomA.onMessage('*', (type, m) => {
          if (type === 'garden') {
            clearTimeout(t);
            res(m);
          }
        });
      });
      await roomA.leave().catch(() => undefined);
      assert(dayOf() === d, 'the restart crossed a garden day');
      const plotsAfter = JSON.stringify(Object.fromEntries(first.plots.filter((q) => q.stage).map((q) => [q.id, `${q.stage}:${q.kind}`])));
      assert(
        plotsAfter === plotsBefore && first.packet === held,
        `after the restart: ${plotsAfter} packet ${first.packet}; before ${plotsBefore} packet ${held}`,
      );
      scanFrame('A(protocol)', JSON.stringify(first), true);
      // The pages come back by themselves (or after a reload, as a player would).
      for (const [pg, l] of [
        [a, 'A'],
        [b, 'B'],
      ]) {
        const ok = await waitSnap(pg, (s) => s.garden?.synced && s.local?.ready, `${l} back after the restart`, 60_000).catch(() => null);
        if (!ok) {
          await pg.reload();
          await waitSnap(pg, ready, `${l} back after a reload`, 120_000);
        }
      }
      const sa = await waitSnap(a, (s) => s.garden.packet === held, 'A’s page shows the held packet', 30_000);
      await sleep(2000);
      outage = false;
      assert(frameStats.leaks.length === 0, `profile ids in garden frames: ${frameStats.leaks.slice(0, 5).join(', ')}`);
      await stepAside(a);
      return `too_far / bad_request / bad_request; burst: ${limited} rate_limited of 20, one chat_mute; ${frameStats.garden} garden frames scanned on pages and P, no profile id; restart ${restartMs} ms the same garden day: ${plotsAfter} and A's ${held} packet back (A's page: ${JSON.stringify(stages(sa))}, packet ${sa.garden.packet}); ${outageErrors} connection errors during the outage`;
    },
  );

  await check(
    '5. Pixel 7 at 390x844 (tier phone) and 844x390 (tier safe): no garden mesh before the first S2C.garden; the panel’s buttons on top and clear of the controls; programs unchanged and ≤ +4 calls with the garden in view; zero console errors',
    async () => {
      const rows = [];
      for (const [w, h, tier] of [
        [390, 844, 'phone'],
        [844, 390, 'safe'],
      ]) {
        const label = `${w}x${h}`;
        const t = await guest(`Dew${w}`);
        const x = await browser.newContext({
          ...devices['Pixel 7'],
          // Upright for the walk (the tap-to-walk helper cannot always find a free spot to tap in a 390 px tall
          // view), then turned to w×h at the plot: everything below is measured at w×h.
          viewport: { width: 390, height: 844 },
          locale: 'en-GB',
        });
        await x.addInitScript(`try { localStorage.setItem('elsewhere.gfxTier.v1', JSON.stringify({ choice: ${JSON.stringify(tier)} })); } catch {}`);
        await x.addInitScript('window.__ELSEWHERE_GARDEN_HIDDEN__ = true;');
        await x.addInitScript(NO_PERF_PROMPT);
        await x.addInitScript(`try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(t)}); } catch {}`);
        const pg = await x.newPage();
        pg.__touch = true;
        watch(pg, `D(${label})`);
        pages[`D${label}`] = pg;
        const tJoin = Date.now();
        await pg.goto(`${server.url}/?autojoin=1`);
        const s0 = await waitSnap(pg, ready, `${label} joined`, 150_000);
        pids.add(s0.world?.self?.profileId);
        const gm0 = (await snap(pg)).gardenMeshes;
        const syncedAt = s0.garden.syncedAt;
        assert(
          typeof syncedAt === 'number' && typeof gm0.mountedAt === 'number' && gm0.mountedAt >= syncedAt,
          `${label}: meshes mounted at ${gm0.mountedAt}, first S2C.garden at ${syncedAt}`,
        );
        // By the seed box (the way the others came), then to plot 6.
        // To the front of the seed box with the keys first (the houses north of the garden can hide it from a
        // phone's camera, and the tap-to-walk helper then cannot find a spot to tap), then the box and plot 6 by tap.
        const tWalk = Date.now();
        // Cycle 11: up to the box and on to plot 6 with the keys, each panel then from where the page stands (the
        // action button): the last metre by tap-to-walk took 15-160 s at load 13-20 (taps meant for the box or a
        // plot landing on a neighbour among the close-set stations, then closed and tapped again).
        await keyboardRoute(pg, [BOX_FRONT, BOX_NEAR], { timeout: 150_000 });
        await open(pg, 'station_garden_box');
        await closePanel(pg);
        await keyboardRoute(pg, [PLOT6_FRONT], { timeout: 150_000 });
        await open(pg, 'garden_plot_6');
        log(`timing: ${label}: joined in ${((tWalk - tJoin) / 1000).toFixed(1)} s, at plot 6's panel ${((Date.now() - tWalk) / 1000).toFixed(1)} s later`);
        if (w !== 390 || h !== 844) {
          await pg.setViewportSize({ width: w, height: h });
          await sleep(1500);
          const sz = await pg.evaluate(() => [innerWidth, innerHeight]);
          assert(sz[0] === w && sz[1] === h && (await pg.$('[data-testid=panel-garden-plot]')), `${label}: turned to ${sz}, the panel still open`);
        }
        await sleep(800);
        const clear = await buttonsClear(pg, '[data-testid=panel-garden-plot]');
        // (plot 6: nobody stands there, so a tap cannot land on another player)
        assert(clear.ok, `${label}: ${clear.why}`);
        await shot(pg, `seedhouse-phone-${label}-panel`);
        await closePanel(pg);
        await sleep(1500);
        const off = await frameCalls(pg);
        await query(pg, 'gardenHide', false);
        await sleep(1500);
        const on = await frameCalls(pg);
        const gm = (await snap(pg)).gardenMeshes;
        assert(gm.drawn > 0 && gm.drawn <= 4 && gm.triangles <= 2000 && gm.sameMaterial && !gm.castShadow, `${label}: garden meshes ${JSON.stringify(gm)}`);
        assert(on.programs === off.programs, `${label}: programs ${off.programs} → ${on.programs}`);
        assert(on.calls - off.calls <= 4, `${label}: calls ${off.calls} → ${on.calls} (${JSON.stringify(off.all)} / ${JSON.stringify(on.all)})`);
        await shot(pg, `seedhouse-phone-${label}-garden`);
        rows.push(
          `${label} tier ${tier}${w === 390 ? '' : ' (walked upright, turned at the plot)'}: programs ${off.programs} → ${on.programs}, calls ${off.calls} → ${on.calls}, garden ${gm.drawn} meshes / ${gm.triangles} triangles; ${clear.why}`,
        );
        atBeds.delete(pg);
        await x.close();
        delete pages[`D${label}`];
      }
      assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
      assert(frameStats.leaks.length === 0, `profile ids in garden frames: ${frameStats.leaks.slice(0, 5).join(', ')}`);
      return `${rows.join('; ')}; no console errors; ${frameStats.garden} garden frames, no profile id`;
    },
  );
} catch (err) {
  results.push({ name: 'script', ok: false });
  out.add('script', false, String(err?.stack ?? err));
  log(`FAIL script — ${String(err?.stack ?? err)}`);
} finally {
  await browser.close().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
log(
  `timing summary (garden day ${DAY} ms; slowest / all, ms): ${Object.entries(timing)
    .map(([k, v]) => `${k} ${v.length ? `${Math.max(...v)} / [${v.join(', ')}]` : '-'}`)
    .join('; ')}; suite ${((Date.now() - suiteStart) / 1000).toFixed(0)} s`,
);
const failed = results.filter((r) => !r.ok);
log(`${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
