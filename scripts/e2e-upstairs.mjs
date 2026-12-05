#!/usr/bin/env node
/**
 * Living upstairs (cycle 07, Brief LU), end to end: two real browsers against the REAL production build.
 *
 *   npm run build && npm run e2e:upstairs
 *
 * Spawns its own production server (scripts/lib/server.mjs; port $UPSTAIRS_PORT or 2698, fresh temp
 * DATA_DIR unless $UPSTAIRS_DATA_DIR; BUILD_UPSTAIRS at its default, on). Client A: desktop 1440x900
 * (mouse + keyboard). Client B: Pixel 7 emulation (touch). Low graphics.
 *
 * The house (staged through the real server path with A's own session: a protocol client sending
 * C2S.buildPlace, every rule validated): three storeys, 6 x 8 m, wall lines x -21..-15, z 0..8 (the
 * stairs suite's site), a doorway in the +Z wall, walls on storeys 0 and 1, a ground floor; storey 1
 * with a stairwell over flight 1 (0 → 1, the middle column, climbing towards -Z); storey 2 (an open
 * roof floor) over the -Z end, open over flight 2 (1 → 2, standing on storey 1 in the west column,
 * climbing towards -Z), so most of storey 1 lies open to the sky (a terrace you can tap from the
 * ground); a chair on storey 1 against the east wall.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A walks up both flights with the keyboard: server level 2; B sees A at storey 2's height
 *  2. A taps a ground spot from storey 2 and arrives via both flights (server level 0, within 0.6 m)
 *  3. B (touch) taps a storey-1 spot from the ground and arrives (server level 1, within 0.6 m)
 *  4. A sits on the storey-1 chair; B sees A seated at that height (within 0.1 m); A stands up on
 *     storey 1 (server level 1)
 *  5. zero console errors (both pages)
 *
 * With BUILD_UPSTAIRS=0 / false in the environment the suite runs ONE check instead: the staged house's
 * flights are refused ("Stairs are switched off"), the storey-1 chair is staged (its seat does not
 * resolve: unit-tested), everyone stays on the ground, zero console errors.
 *
 * Env: UPSTAIRS_PORT, UPSTAIRS_DATA_DIR, UPSTAIRS_SHOTS (screenshot dir, e.g. docs/screenshots/stairs),
 * UPSTAIRS_VERBOSE=1.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@colyseus/sdk';
import { CONFIG, PIECES, ROOM_NAME, footprintOf, groundRange } from '@elsewhere/shared';
import { assert, cameraSettled, hopToward, keyboardWalk, onCanvas, query, sleep, snap, waitSnap, zoomOut } from './lib/browser.mjs';
import { createServer } from './lib/server.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.UPSTAIRS_PORT ?? 2698);
const SHOTS = shotsDir(process.env.UPSTAIRS_SHOTS, null, ROOT);
const VERBOSE = !!process.env.UPSTAIRS_VERBOSE;
const log = (...a) => console.log('[upstairs]', ...a);
void CONFIG;

// --- the house -------------------------------------------------------------------------------
/** The stairs suite's open, buildable meadow west of the Town Square (the ground rises across it: propped). */
const O = { x: -21, z: 0 };
const at = (dx, dz) => ({ x: O.x + dx, z: O.z + dz });
const BOX = { x0: O.x, x1: O.x + 6, z0: O.z, z1: O.z + 8 };
const COLS = [1, 3, 5].map((d) => O.x + d);
const ROWS = [1, 3, 5, 7].map((d) => O.z + d);
const DOOR = at(1, 8);
/** Flight 1 (0 → 1): the middle (x -18) column, climbing towards -Z from z 5 to its top end at z 2. */
const FLIGHT1 = { kind: 'stairs', ...at(3, 3.5), rot: 2, level: 0, variant: 'oak' };
const ENTRY1 = at(3, 5.75);
const BOTTOM1 = at(3, 4.8);
const LANDING1 = at(3, 1.3);
/**
 * Flight 2 (1 → 2): standing on storey 1 in the west (x -20) column, climbing towards -Z, its top end at
 * z 2. Storey 1 has no west wall beside it (z 2..6), so its rails stand at the floor's edge.
 */
const FLIGHT2 = { kind: 'stairs', ...at(1, 3.5), rot: 2, level: 1, variant: 'oak' };
const ENTRY2 = at(1, 5.75);
const BOTTOM2 = at(1, 4.8);
const LANDING2 = at(1, 1.3);
/** Storey 2's spot A walks on to, and storey 1's way round from flight 1's landing to flight 2's entry. */
const UP2 = at(3, 1.2);
const ROUND1 = [at(4.6, 1.3), at(4.6, 6.5), at(1, 6.5)];
/** The chair on storey 1 (open to the sky) in the +Z corner against the east wall, facing west; where A stands to sit on it. */
const CHAIR = { kind: 'chair', ...at(5.5, 7.5), rot: 3, level: 1, variant: 'oak' };
const BY_CHAIR = at(4.6, 6.6); // 1.27 m from the chair (its reach is 1.6 m)
/** Where people wait outside (the doorway side), the ground spot A taps, the storey-1 spot B taps. */
const OUTSIDE_B = at(5, 11.5);
const TAP_GROUND = [8.8, 9.2, 9.6, 8.6, 10].flatMap((dz) => [3, 2, 4, 1.5].map((dx) => at(dx, dz)));
const TAP_STOREY1 = at(3.2, 6.9);

function housePlan() {
  const out = [];
  for (const level of [0, 1]) {
    for (const x of COLS) {
      out.push({ kind: 'wall', x, z: BOX.z0, rot: 0, level, variant: 'cream' });
      out.push({ kind: level === 0 && x === DOOR.x ? 'doorway' : 'wall_window', x, z: BOX.z1, rot: 0, level, variant: 'cream' });
    }
    for (const z of ROWS) {
      // Storey 1 leaves its west wall out beside flight 2.
      if (!(level === 1 && (z === ROWS[1] || z === ROWS[2]))) out.push({ kind: 'wall', x: BOX.x0, z, rot: 1, level, variant: 'cream' });
      out.push({ kind: 'wall', x: BOX.x1, z, rot: 1, level, variant: 'cream' });
    }
    if (level === 0) for (const x of COLS) for (const z of ROWS) out.push({ kind: 'floor', x, z, rot: 0, level: 0, variant: 'planks' });
  }
  // The ground storey from the highest ground down, so the whole house takes one level (the slope rule).
  const high = (p) => groundRange(footprintOf(p)).max;
  const ground = out.filter((p) => p.level === 0).sort((p, q) => high(q) - high(p));
  out.splice(0, out.length, ...ground, ...out.filter((p) => p.level > 0));
  // Storey 1: everything but flight 1's stairwell (x -18, z 2..6).
  for (const x of COLS) for (const z of ROWS) if (!(x === FLIGHT1.x && (z === ROWS[1] || z === ROWS[2]))) out.push({ kind: 'floor', x, z, rot: 0, level: 1, variant: 'planks' });
  // Storey 2 (an open roof floor): the -Z row and the east column's second tile; flight 2's stairwell stays open.
  for (const x of COLS) out.push({ kind: 'floor', x, z: ROWS[0], rot: 0, level: 2, variant: 'planks' });
  out.push({ kind: 'floor', x: COLS[2], z: ROWS[1], rot: 0, level: 2, variant: 'planks' });
  return out;
}

/** A protocol client holding an existing session token (A's own: the real server path). */
async function stager(base, token) {
  const room = await new Client(base.replace(/^http/, 'ws')).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token });
  const results = new Map();
  room.onMessage('build_result', (m) => results.set(m.reqId, m));
  room.onMessage('*', () => undefined);
  let req = 100;
  const ask = async (type, payload) => {
    const reqId = ++req;
    room.send(type, { reqId, ...payload });
    for (let i = 0; i < 400 && !results.has(reqId); i++) await sleep(25);
    const r = results.get(reqId);
    if (!r) throw new Error(`no answer to ${type}`);
    return r;
  };
  return {
    place: (p) => ask('build_place', { kind: p.kind, variant: p.variant, x: p.x, z: p.z, rot: p.rot ?? 0, level: p.level ?? 0, ...(p.params ? { params: p.params } : {}) }),
    clear: (id) => ask('build_clear', { id }),
    remove: (id) => ask('build_remove', { id }),
    leave: () => room.leave().catch(() => undefined),
  };
}
async function stage(st, plan) {
  const refused = [];
  const placed = [];
  for (const p of plan) {
    let r = await st.place(p);
    if (!r.ok && r.natureId) {
      await st.clear(r.natureId);
      r = await st.place(p);
    }
    if (!r.ok) refused.push({ p, text: `${p.kind}@${p.x},${p.z}L${p.level} ${r.reason} ${r.message ?? ''}`, message: r.message });
    else placed.push({ ...p, id: r.pieceId });
  }
  return { refused, placed };
}

// --- server, browsers, checks ------------------------------------------------------------------
const OFF = ['0', 'false'].includes(String(process.env.BUILD_UPSTAIRS ?? '').trim());
for (const k of ['BUILD_UPSTAIRS']) delete process.env[k];
const server = createServer({
  port: PORT,
  label: 'upstairs',
  verbose: VERBOSE,
  tmpPrefix: 'elsewhere-upstairs-',
  logPrefix: '[upstairs] server: ',
  // A long build range so the staging client reaches the site.
  env: { BUILD_RANGE: '400', BUILD_RATE_CAPACITY: '1000', BUILD_RATE_PER_SECOND: '1000', ...(OFF ? { BUILD_UPSTAIRS: '0' } : {}) },
  ...(process.env.UPSTAIRS_DATA_DIR ? { dataDir: process.env.UPSTAIRS_DATA_DIR } : {}),
});
const BASE = server.url;
const pageErrors = [];
const out = resultFile('upstairs', () => pageErrors);
const results = [];
let a = null;
let b = null;
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label} pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(`${label} console.error: ${m.text()}`);
  });
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 82 }).catch((e) => log('screenshot failed', name, e.message));
}
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    out.add(name, true, detail ?? '');
    console.log(`[upstairs] PASS ${name}${detail ? ` — ${detail}` : ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  } catch (err) {
    results.push({ name, ok: false });
    out.add(name, false, String(err?.message ?? err));
    console.log(`[upstairs] FAIL ${name} — ${String(err?.message ?? err)}`);
    const tag = name.split('.')[0];
    for (const [label, page] of [['A', a], ['B', b]]) if (page) await shot(page, `fail-${tag}-${label}`);
  }
}

const me = (s) => s.stairs.players.find((p) => p.id === s.sessionId);
/** Wait for a page's own synced level (the server's) to be `level`. */
const serverLevel = (page, level, label, timeout = 20_000) => waitSnap(page, (s) => s.stairs && me(s)?.level === level, label, timeout);
/** Storey tops (the walk surface of each level's floor), read from the staged pieces. */
const tops = {};

/**
 * Up a flight with the keyboard: tap-to-move to its entry and onto its bottom step on the storey you
 * are on (as ST's suite), then the keys straight along its centre line, over the top and on.
 */
async function climbByKeys(page, entry, bottom, level, upstairs) {
  await tapWalk(page, entry, level, 0.5);
  await tapWalk(page, bottom, level, 0.25);
  await keyboardWalk(page, upstairs, { reach: 0.6, timeout: 60_000 });
}

/** Is (x, z) `c` over piece `q`'s footprint? */
const inFootprint = (q, c) => {
  const r = footprintOf(q);
  return c.x >= r.minX && c.x <= r.maxX && c.z >= r.minZ && c.z <= r.maxZ;
};

/**
 * A tap (touch) or click on the canvas at a world point on `level` (its floor's top; on level 0 a
 * ground-floor tile's top there, else the ground's height), aimed beside anything pickable, then waits
 * for the walk it starts to end within `near` of the point. `p` may be a list of candidate points: the first one on the canvas, with nothing
 * pickable under it and the client's own storey picking (`storeyFromScreen`) giving that point on
 * `level`, is tapped. Returns { tap, at, path, end } (the planned path as it started, the last snapshot).
 */
async function tapWalk(page, cand, level, near = 0.6, timeout = 90_000) {
  const kind = page.__touch ? 'touch' : 'mouse';
  const y = level ? tops[level] : undefined;
  let p = null;
  let sp = null;
  const tried = [];
  // The camera eases after the player, and the cutaway follows a step behind: aim once both have settled
  // (a few tries, as a player looks again before tapping).
  for (let attempt = 0; attempt < 6 && !p; attempt++) {
  if (attempt) await sleep(500);
  await cameraSettled(page);
  const s0 = await snap(page);
  tried.push(`[try ${attempt + 1}: at (${s0.local.x.toFixed(2)}, ${s0.local.z.toFixed(2)}) level ${s0.stairs.level}, cutaway ${s0.builtCutaway?.active ? `storey ${s0.builtCutaway.storey}` : 'off'}]`);
  for (const c of Array.isArray(cand) ? cand : [cand]) {
    // On the ground storey, a floor tile's top where there is one (the client picks it: cycle 07 QA D1), else the ground.
    const g0 = level ? null : (s0.build?.pieces ?? []).find((q) => q.kind === 'floor' && q.level === 0 && inFootprint(q, c));
    const cy = g0 ? g0.y + PIECES.floor.h : y;
    const q = await query(page, 'worldToScreen', c.x, c.z, ...(cy === undefined ? [] : [cy]));
    if (!q || !(await onCanvas(page, q.x, q.y))) {
      tried.push(`(${c.x}, ${c.z}) off the canvas`);
      continue;
    }
    const pick = await query(page, 'pick', q.x, q.y, kind);
    const st = await query(page, 'storeyFromScreen', q.x, q.y);
    if (pick || !st || st.level !== level || Math.hypot(st.x - c.x, st.z - c.z) > 0.3) {
      tried.push(`(${c.x}, ${c.z}) pick ${JSON.stringify(pick)} storey ${JSON.stringify(st)}`);
      continue;
    }
    // Inside a room a tap the room keeps (its far wall or furniture: cycle 07 indoor clicks) walks nowhere.
    const indoor = await query(page, 'indoorClick', q.x, q.y);
    if (indoor && indoor.kind !== 'walk') {
      tried.push(`(${c.x}, ${c.z}) indoor ${JSON.stringify(indoor)}`);
      continue;
    }
    p = c;
    sp = q;
    break;
  }
  }
  assert(p, `no tap point for level ${level}: ${tried.join('; ')}`);
  if (page.__touch) await page.touchscreen.tap(sp.x, sp.y);
  else await page.mouse.click(sp.x, sp.y);
  const started = await waitSnap(page, (q) => !!q.motion?.path || Math.hypot(q.local.x - p.x, q.local.z - p.z) < near, 'the tap starts a walk', 10_000);
  const path0 = started.motion?.path ?? null;
  const t0 = Date.now();
  for (;;) {
    const s = await snap(page);
    if (!s.motion?.path && s.local.speed < 0.05 && Math.hypot(s.local.x - p.x, s.local.z - p.z) < near && (s.stairs.level ?? 0) === level) return { tap: { x: Math.round(sp.x), y: Math.round(sp.y) }, at: p, path: path0, end: s, tried };
    if (Date.now() - t0 > timeout) throw new Error(`tap walk to (${p.x}, ${p.z}) L${level} did not arrive: at (${s.local.x.toFixed(2)}, ${s.local.z.toFixed(2)}) level ${s.stairs.level}, path ${JSON.stringify(s.motion?.path)?.slice(0, 240)}; started ${JSON.stringify(path0)?.slice(0, 240)}; passed over ${tried.join('; ').slice(0, 900)}`);
    await sleep(150);
  }
}

/** Poll `viewer`'s drawing of `sid` until it is on `level` at `y` (within `tol`). */
async function drawnAt(viewer, sid, level, y, tol, label, timeout = 25_000) {
  const s = await waitSnap(viewer, (q) => {
    const r = q.stairs.players.find((p) => p.id === sid);
    return r && r.level === level && r.renderY !== null && Math.abs(r.renderY - y) < tol;
  }, label, timeout);
  return s.stairs.players.find((p) => p.id === sid);
}

let browser = null;
let tokenA = null;
let chairId = null;
let chairY = null;

try {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  log(`data dir ${server.dataDir}; server ${BASE}`);
  await server.start();
  browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'upstairs' });
  const LOW_GFX = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxB = await browser.newContext({ ...devices['Pixel 7'] });
  await ctxA.addInitScript(LOW_GFX);
  await ctxB.addInitScript(LOW_GFX);
  a = await ctxA.newPage();
  b = await ctxB.newPage();
  b.__touch = true;
  watch(a, 'A(desktop)');
  watch(b, 'B(phone)');
  for (const p of [a, b]) {
    await p.goto(`${BASE}/?autojoin=1`);
    await waitSnap(p, (s) => s.local?.ready && s.build?.synced && s.navReady && s.stairs, 'joined', 120_000);
  }
  tokenA = await a.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
  assert(tokenA, 'no session token in A');

  if (OFF) {
    await check('BUILD_UPSTAIRS=0: the flights are refused ("Stairs are switched off"), the storey-1 chair is staged, everyone stays on the ground; zero console errors', async () => {
      const st = await stager(BASE, tokenA);
      let staged;
      let f1;
      try {
        staged = await stage(st, [...housePlan(), CHAIR]);
        f1 = await st.place(FLIGHT1);
      } finally {
        await st.leave();
      }
      assert(staged.refused.length === 0, `staging refused: ${staged.refused.map((r) => r.text).join('; ')}`);
      assert(!f1.ok && f1.message === 'Stairs are switched off', `flight 1: ${JSON.stringify(f1)}`);
      const chair = staged.placed.find((p) => p.kind === 'chair');
      for (const page of [a, b]) {
        await waitSnap(page, (s) => s.build.pieces?.some((p) => p.id === chair.id), 'the chair arrives', 20_000);
        const s = await snap(page);
        assert(s.stairs.enabled === false && me(s)?.level === 0, `client: ${JSON.stringify({ enabled: s.stairs.enabled, level: me(s)?.level })}`);
      }
      assert(pageErrors.length === 0, `console errors: ${pageErrors.slice(0, 5).join(' | ')}`);
      return `flights refused: ${f1.message}; the storey-1 chair staged; both clients level 0; 0 console errors`;
    });
  } else {
    await check('1. A three-storey house (flights 0 → 1 and 1 → 2, staged): A walks up both flights with the keyboard; server level 2; B sees A at storey 2 height', async () => {
      const st = await stager(BASE, tokenA);
      let staged;
      try {
        staged = await stage(st, [...housePlan(), FLIGHT1, FLIGHT2, CHAIR]);
      } finally {
        await st.leave();
      }
      assert(staged.refused.length === 0, `staging refused: ${staged.refused.map((r) => r.text).join('; ')}`);
      const n = staged.placed.length;
      await waitSnap(a, (s) => s.build.count >= n && s.stairs.flights === 2, `A has the ${n} staged pieces and both flights`, 30_000);
      await waitSnap(b, (s) => s.build.count >= n && s.stairs.flights === 2, `B has the ${n} staged pieces and both flights`, 30_000);
      const pieces = (await snap(a)).build.pieces;
      for (const level of [1, 2]) tops[level] = Math.max(...pieces.filter((p) => p.kind === 'floor' && p.level === level).map((p) => p.y));
      const chair = pieces.find((p) => p.kind === 'chair');
      chairId = chair.id;
      chairY = chair.y + PIECES.chair.seats[0].h;
      // B waits outside, on the line from storey 2 towards its camera.
      const yawB = (await snap(b)).view.yaw;
      await hopToward(b, { x: UP2.x + Math.sin(yawB) * 10, z: UP2.z + Math.cos(yawB) * 10 }, 1.5, 180_000);
      // A in through the doorway, up flight 1 by the keys, round flight 2 on storey 1, and up flight 2 by the keys.
      await hopToward(a, { x: DOOR.x, z: DOOR.z + 1.4 }, 0.8);
      await climbByKeys(a, ENTRY1, BOTTOM1, 0, [LANDING1]);
      await serverLevel(a, 1, 'A on storey 1 (server)');
      await keyboardWalk(a, ROUND1, { reach: 0.5, timeout: 90_000 });
      await climbByKeys(a, ENTRY2, BOTTOM2, 1, [LANDING2, UP2]);
      const sa = await serverLevel(a, 2, 'A on storey 2 (server)');
      const mine = me(sa);
      assert(Math.abs(mine.y - tops[2]) < 0.02, `server y ${mine.y} vs storey 2 ${tops[2]}`);
      assert(sa.stairs.level === 2, `A predicts level ${sa.stairs.level}`);
      const remote = await drawnAt(b, sa.sessionId, 2, tops[2], 0.1, 'B draws A on storey 2');
      // A sees the floor it stands on: no cutaway of a room below hides storey 2.
      const upper = sa.build.pieces.filter((p) => p.level === 2).map((p) => p.id);
      const cut = (await snap(a)).builtCutaway;
      const gone = upper.filter((id) => cut.hiddenIds.includes(id) || cut.cutIds.includes(id));
      assert(gone.length === 0, `A's cutaway hides storey 2 pieces: ${gone.join(',')} (storey ${cut.storey})`);
      await sleep(600);
      await shot(a, 'storey2-flight-desktop');
      await shot(b, 'storey2-flight-phone');
      return `A's cutaway keeps all ${upper.length} storey-2 pieces; ${n} pieces staged as A (flights 0→1 and 1→2, rise to ${tops[1].toFixed(2)} and ${tops[2].toFixed(2)}); A up both by the keys: server level 2, y ${mine.y.toFixed(2)}; B draws A at ${remote.renderY.toFixed(2)}`;
    });

    await check('2. A taps a ground spot from storey 2 and arrives via both flights (server level 0, at the spot within 0.6 m)', async () => {
      const s0 = await snap(a);
      assert(me(s0)?.level === 2, 'A is not on storey 2');
      // Zoomed out a little, as a player would to see the ground below the roof floor.
      await zoomOut(a, 2);
      await sleep(500);
      const flightIds = (s0.build.pieces ?? []).filter((p) => p.kind === 'stairs').map((p) => p.id);
      const levels = new Set();
      const watcher = (async () => {
        const t0 = Date.now();
        while (Date.now() - t0 < 90_000) {
          const s = await snap(a).catch(() => null);
          if (s) levels.add(s.stairs.level);
          if (s && s.stairs.level === 0 && !s.motion?.path) return;
          await sleep(100);
        }
      })();
      const { tap, at: spot, path: p0, end } = await tapWalk(a, TAP_GROUND, 0, 0.6, 120_000);
      await watcher;
      const sa = await serverLevel(a, 0, 'A on the ground (server)');
      const mine = me(sa);
      const d = Math.hypot(mine.x - spot.x, mine.z - spot.z);
      assert(d < 0.6, `A ended ${d.toFixed(2)} m from the spot`);
      assert(levels.has(1), `the walk never passed storey 1 (levels seen ${[...levels].join(',')})`);
      void end;
      return `tap at ${JSON.stringify(tap)} on (${spot.x}, ${spot.z}); route of ${p0?.points?.length ?? '?'} points over ${flightIds.length} flights; levels seen ${[...levels].sort().join('→')}; server level 0, ${d.toFixed(2)} m from the spot`;
    });

    await check('3. B (touch) taps a storey-1 spot from the ground and arrives (server level 1, within 0.6 m)', async () => {
      await hopToward(b, OUTSIDE_B, 1.2, 180_000);
      const sb0 = await snap(b);
      assert(me(sb0)?.level === 0, 'B is not on the ground');
      const { tap } = await tapWalk(b, TAP_STOREY1, 1, 0.6, 150_000);
      const sb = await serverLevel(b, 1, 'B on storey 1 (server)');
      const mine = me(sb);
      const d = Math.hypot(mine.x - TAP_STOREY1.x, mine.z - TAP_STOREY1.z);
      assert(d < 0.6, `B ended ${d.toFixed(2)} m from the spot`);
      assert(Math.abs(mine.y - tops[1]) < 0.02, `B's server y ${mine.y} vs storey 1 ${tops[1]}`);
      return `tap at ${JSON.stringify(tap)}; server level 1, y ${mine.y.toFixed(2)}, ${d.toFixed(2)} m from the spot`;
    });

    await check('4. A sits on a storey-1 chair; B sees A seated at that height (within 0.1 m); A stands up on storey 1 (server level 1)', async () => {
      assert(chairId, 'no chair');
      // B goes back out to watch; A up flight 1 by the keys, to the chair, and E.
      await hopToward(b, OUTSIDE_B, 1.2, 180_000);
      await serverLevel(b, 0, 'B back on the ground');
      await hopToward(a, { x: DOOR.x, z: DOOR.z + 1.4 }, 0.8);
      await climbByKeys(a, ENTRY1, BOTTOM1, 0, [LANDING1]);
      await serverLevel(a, 1, 'A on storey 1 (server)');
      // Along x −16 (1 m clear of flight 1's top end at x −19..−17): the old route along x −16.4 let the
      // keyboard steering drift back onto the flight's top end, which (by the stairs rule) walks A down it
      // (cycle 07 QA: 3 of 19 runs found A on the ground here; traced below).
      // (QA trace: A's own position and level while walking on storey 1, logged if A's level changes.)
      const trace = [];
      let tracing = true;
      const tracer = (async () => {
        while (tracing) {
          const q = await snap(a).catch(() => null);
          const m = q && me(q);
          if (m) trace.push(`(${m.x.toFixed(2)},${m.z.toFixed(2)})L${m.level}`);
          await sleep(200);
        }
      })();
      await keyboardWalk(a, [at(5, 1.3), at(5, 5.6)], { reach: 0.5, timeout: 60_000 }).finally(() => (tracing = false));
      await tracer;
      if (trace.some((t) => !t.endsWith('L1'))) log(`check 4: A's level changed during the storey-1 keyboard walk: ${trace.join(' ')}`);
      {
        const q = await snap(a);
        log(`check 4: after the keyboard walk on storey 1: client (${q.local.x.toFixed(2)}, ${q.local.z.toFixed(2)}) level ${q.stairs.level} y ${q.stairs.y?.toFixed?.(2)}; server ${JSON.stringify(q.stairs.players.find((p) => p.id === q.sessionId))}`);
      }
      // The last steps by a tap on storey 1 (tap-to-move stops right at the spot).
      // (Beside the chair, not behind it from the camera: the chair's pick stands where it is drawn on
      // storey 1, so a floor spot it hides on screen is the chair, not the floor.)
      const walked = await tapWalk(a, [BY_CHAIR, at(4.2, 7.0), at(5.0, 6.2), at(3.9, 7.3)], 1, 0.3, 60_000);
      const id = `bp:${chairId}`;
      // The spots nearer the chair are under its pick on A's screen (a tap there is the chair), so the tap
      // can land on the last one, 1.61 m from it, and stop 1.58-1.60 m away: at the edge of its 1.6 m
      // reach, where the prompt flickers and E can go to nothing (cycle 07 QA: 2 of 5 runs). A player then
      // steps closer: a few keyboard steps to BY_CHAIR (1.27 m from it) when the tap left A over 1.35 m off.
      const off = Math.hypot(walked.end.local.x - CHAIR.x, walked.end.local.z - CHAIR.z);
      if (off > 1.35) await keyboardWalk(a, [BY_CHAIR], { reach: 0.25, timeout: 30_000 });
      log(`check 4: stepped closer by keys: ${off > 1.35} (${off.toFixed(2)} m from the chair after the tap)`);
      log(`check 4: tap spot (${walked.at.x}, ${walked.at.z}); A stopped at (${walked.end.local.x.toFixed(2)}, ${walked.end.local.z.toFixed(2)}), ${Math.hypot(walked.end.local.x - CHAIR.x, walked.end.local.z - CHAIR.z).toFixed(2)} m from the chair (its reach ${Math.max(1.6, Math.max(PIECES.chair.w, PIECES.chair.d) / 2 + 1.1).toFixed(2)} m); target ${JSON.stringify(walked.end.target ?? null)}; passed over ${walked.tried.join('; ').slice(0, 600)}`);
      const seated = (s) => s.players.find((p) => p.id === s.sessionId)?.seat?.startsWith(id);
      let sa = null;
      for (let i = 0; i < 3 && !sa; i++) {
        await waitSnap(a, (s) => s.target?.id === id, 'the chair is A’s target (prompt)', 10_000);
        await a.keyboard.press('KeyE');
        sa = await waitSnap(a, seated, 'A seated (server)', 6_000).catch(() => null);
        if (!sa) log(`E on the chair did not seat A (try ${i + 1}); notices: ${await a.evaluate(() => document.body.innerText.slice(0, 300)).catch(() => '')}`);
      }
      assert(sa, 'A was not seated after three presses of E');
      assert(me(sa).level === 1, `A seated on level ${me(sa).level}`);
      const remote = await drawnAt(b, sa.sessionId, 1, chairY, 0.1, 'B draws A seated on the chair');
      const seen = (await snap(b)).players.find((p) => p.id === sa.sessionId);
      assert(seen?.seat?.startsWith(id), `B does not see A's seat: ${JSON.stringify(seen)}`);
      await sleep(800);
      await shot(b, 'seated-upstairs-phone');
      await shot(a, 'seated-upstairs-desktop');
      // Stand up (E again): on storey 1, off the chair.
      await sleep(600);
      await a.keyboard.press('KeyE');
      const up = await waitSnap(a, (s) => !s.players.find((p) => p.id === s.sessionId)?.seat, 'A stood up (server)', 10_000);
      await sleep(400);
      const after = me(await snap(a));
      assert(after.level === 1, `A stood up on level ${after.level}`);
      assert(Math.abs(after.y - tops[1]) < 0.02, `A's server y ${after.y} vs storey 1 ${tops[1]}`);
      void up;
      return `seated on ${id} (server level 1); B draws A at ${remote.renderY.toFixed(2)} (seat ${chairY.toFixed(2)}); stood up at (${after.x.toFixed(2)}, ${after.z.toFixed(2)}), server level 1, y ${after.y.toFixed(2)}`;
    });

    if (SHOTS) {
      // Screenshots only (not checks): A back up flight 2 onto the roof floor, seen by B from outside
      // with the view turned to the house's open west side (flight 2 and its landing), and by A.
      try {
        await keyboardWalk(a, [at(4.6, 6.5), at(1, 6.5)], { reach: 0.5, timeout: 60_000 });
        await climbByKeys(a, ENTRY2, BOTTOM2, 1, [LANDING2, UP2]);
        await serverLevel(a, 2, 'A on storey 2 again');
        const ca = (await snap(a)).builtCutaway;
        log(`A's cutaway on storey 2: ${JSON.stringify({ active: ca?.active, storey: ca?.storey, hidden: ca?.hiddenIds?.length, cut: ca?.cutIds?.length })}`);
        await zoomOut(b, 2);
        for (const [i, dir] of ['right', 'right', 'left', 'left', 'left'].entries()) {
          await b.locator(`[data-testid=cam-rotate-${dir}]`).click();
          await sleep(1500);
          await shot(b, `storey2-flight-phone-${i}`);
        }
        await zoomOut(a, 1);
        for (const [i, key] of ['KeyR', 'KeyR', 'KeyQ'].entries()) {
          await a.keyboard.press(key);
          await sleep(1500);
          await shot(a, `storey2-flight-desktop-${i}`);
        }
      } catch (e) {
        log('screenshots failed', e.message);
      }
    }

    await check('5. zero console errors (both pages)', async () => {
      assert(pageErrors.length === 0, `console errors: ${pageErrors.slice(0, 5).join(' | ')}`);
      return '0 console errors';
    });
  }
} catch (err) {
  console.error('[upstairs] fatal', err);
  results.push({ name: 'fatal', ok: false });
  out.add('fatal', false, String(err?.message ?? err));
} finally {
  await browser?.close().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
console.log(`[upstairs] ${results.length - failed.length}/${results.length} passed${failed.length ? `; failed: ${failed.map((f) => f.name.split('.')[0]).join(', ')}` : ''}`);
process.exit(failed.length ? 1 : 0);
