#!/usr/bin/env node
/**
 * Stairs you can build and climb (cycle 06, Brief ST), end to end: two real browsers against the
 * REAL production build.
 *
 *   npm run build && npm run e2e:stairs
 *
 * Spawns its own production server (scripts/lib/server.mjs; port $STAIRS_PORT or 2697, fresh temp
 * DATA_DIR unless $STAIRS_DATA_DIR; BUILD_UPSTAIRS at its default, on). Client A: desktop 1440x900
 * (mouse + keyboard). Client B: Pixel 7 emulation (touch). Low graphics.
 *
 * The house (staged through the real server path with A's own session: a protocol client sending
 * C2S.buildPlace, every rule validated): 6 x 8 m (a 2 x 3 m flight with its clear metre in front and
 * a metre of landing needs 5 m of run, more than a 4 x 4 m room holds), wall lines x -21..-15,
 * z 0..8, a doorway in the south wall, a ground floor, an upper floor with a stairwell over the
 * middle column, walls on both storeys and a house roof.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A places the Stairs through the real build UI (Build tab); B sees the flight
 *  2. A walks up with the keyboard: server level 1 and server y = the floor top; B sees A at that height
 *     (remote y within 0.1 m) with a name tag; A walks down by tapping a ground spot, through the stairs
 *  3. B (phone, joystick) walks up: A's cutaway (outside) is unaffected; B's cutaway hides the roof and
 *     keeps the upper floor
 *  4. with B upstairs A removes the stairs: B is moved to the ground (server level 0, a walkable spot),
 *     gets the notice and can walk away; A's removal succeeded
 *  5. restart with A upstairs: A resumes on level 1 at the same spot; zero console errors (both pages)
 *
 * With BUILD_UPSTAIRS=0 / false in the environment the suite runs ONE check instead: stairs placed in the
 * staged house are refused with "Stairs are switched off", the clients know the switch, everyone stays on
 * the ground, zero console errors.
 *
 * Env: STAIRS_PORT, STAIRS_DATA_DIR, STAIRS_SHOTS (screenshot dir, e.g. docs/screenshots/stairs),
 * STAIRS_VERBOSE=1.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@colyseus/sdk';
import { CONFIG, PIECES, ROOM_NAME, footprintOf, groundRange } from '@elsewhere/shared';
import { assert, buildState, choosePiece, hopToward, keyboardWalk, onCanvas, openBuild, closeBuild, placeHere, query, rotateTo, sleep, snap, waitSnap, zoomOut } from './lib/browser.mjs';
import { createServer } from './lib/server.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.STAIRS_PORT ?? 2697);
const SHOTS = shotsDir(process.env.STAIRS_SHOTS, null, ROOT);
const VERBOSE = !!process.env.STAIRS_VERBOSE;
const H = CONFIG.building.storeyHeight;
const log = (...a) => console.log('[stairs]', ...a);

// --- the house -------------------------------------------------------------------------------
/**
 * Origin of the house: open buildable land west of the Town Square with nothing in the way (found with
 * buildableAt / staticObstacleAt / natureBlocking over 6 x 8 m plus the doorway's outside). The ground
 * rises ~0.9 m across it, so the house stands propped on a stone foundation.
 */
const O = { x: -21, z: 0 };
const at = (dx, dz) => ({ x: O.x + dx, z: O.z + dz });
const BOX = { x0: O.x, x1: O.x + 6, z0: O.z, z1: O.z + 8 };
const COLS = [1, 3, 5].map((d) => O.x + d);
const ROWS = [1, 3, 5, 7].map((d) => O.z + d);
const MID = O.x + 3;
const DOOR = at(1, 8);
/** The flight: climbing north (rot 2) up the middle column, from O.z + 5 to its top end at O.z + 2. */
const FLIGHT = { kind: 'stairs', ...at(3, 3.5), rot: 2, level: 0, variant: 'oak' };
const ENTRY = at(3, 5.75);
const BOTTOM = at(3, 4.8);
/** Points up the flight's centre line (keyboard and joystick walks keep to it). */
const MID_FLIGHT = [at(3, 4), at(3, 3), at(3, 2.2)]; // joystick walk (short pushes) only
const LANDING = at(3, 1.3);
const UPSTAIRS_B = at(5, 1.4);
const UPSTAIRS_A = at(1, 1.4);
const OUTSIDE = at(1, 10.6);
const INSIDE = at(1.4, 6.3);

function housePlan() {
  const out = [];
  for (const level of [0, 1]) {
    for (const x of COLS) {
      out.push({ kind: 'wall', x, z: BOX.z0, rot: 0, level, variant: 'cream' });
      out.push({ kind: level === 0 && x === DOOR.x ? 'doorway' : x === MID ? 'wall_window' : 'wall', x, z: BOX.z1, rot: 0, level, variant: 'cream' });
    }
    for (const z of ROWS) {
      out.push({ kind: z === ROWS[1] ? 'wall_window' : 'wall', x: BOX.x0, z, rot: 1, level, variant: 'cream' });
      out.push({ kind: 'wall', x: BOX.x1, z, rot: 1, level, variant: 'cream' });
    }
    if (level === 0) for (const x of COLS) for (const z of ROWS) out.push({ kind: 'floor', x, z, rot: 0, level: 0, variant: 'planks' });
  }
  // The upper floor, with a stairwell over the flight (middle column, the two middle rows).
  for (const x of COLS) for (const z of ROWS) if (!(x === MID && (z === ROWS[1] || z === ROWS[2]))) out.push({ kind: 'floor', x, z, rot: 0, level: 1, variant: 'planks' });
  // The ground storey from the highest ground down, so the whole house takes one level (the slope rule).
  const high = (p) => groundRange(footprintOf(p)).max;
  const ground = out.filter((p) => p.level === 0).sort((p, q) => high(q) - high(p));
  out.splice(0, out.length, ...ground, ...out.filter((p) => p.level > 0));
  out.push({ kind: 'house_roof', ...at(3, 4), rot: 0, level: 2, variant: 'clay', params: { w: 6, d: 8, style: 'gable', pitch: 1 } });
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

// --- server, browsers, checks ------------------------------------------------------------------
// BUILD_UPSTAIRS=0 / false (e.g. a whole `e2e:all` run with stairs switched off): this suite then runs one
// check instead of five — placing stairs is refused with "Stairs are switched off" — rather than failing.
const OFF = ['0', 'false'].includes(String(process.env.BUILD_UPSTAIRS ?? '').trim());
for (const k of ['BUILD_UPSTAIRS']) delete process.env[k];
const server = createServer({
  port: PORT,
  label: 'stairs',
  verbose: VERBOSE,
  tmpPrefix: 'elsewhere-stairs-',
  logPrefix: '[stairs] server: ',
  // A short day, so the night screenshot does not wait long; a long build range so the staging client reaches the site.
  env: { BUILD_RANGE: '400', BUILD_RATE_CAPACITY: '1000', BUILD_RATE_PER_SECOND: '1000', DAY_LENGTH_MINUTES: '3', ...(OFF ? { BUILD_UPSTAIRS: '0' } : {}) },
  ...(process.env.STAIRS_DATA_DIR ? { dataDir: process.env.STAIRS_DATA_DIR } : {}),
});
const BASE = server.url;
const pageErrors = [];
let restarting = false;
const out = resultFile('stairs', () => pageErrors);
const results = [];
let a = null;
let b = null;
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label} pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    // The planned restart drops the websocket once; the browser logs that as a failed connection.
    if (restarting && /WebSocket|ERR_CONNECTION_REFUSED|Failed to load resource|net::/.test(m.text())) return;
    pageErrors.push(`${label} console.error: ${m.text()}`);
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
    console.log(`[stairs] PASS ${name}${detail ? ` — ${detail}` : ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  } catch (err) {
    results.push({ name, ok: false });
    out.add(name, false, String(err?.message ?? err));
    console.log(`[stairs] FAIL ${name} — ${String(err?.message ?? err)}`);
    const tag = name.split('.')[0];
    for (const [label, page] of [['A', a], ['B', b]]) if (page) await shot(page, `fail-${tag}-${label}`);
    for (const page of [a, b]) if (page && (await page.locator('[data-testid=build-done]').isVisible().catch(() => false))) await page.locator('[data-testid=build-done]').click().catch(() => undefined);
  }
}

const stairsOf = async (page) => (await snap(page)).stairs;
const me = (s) => s.stairs.players.find((p) => p.id === s.sessionId);
/** Wait for a page's own synced level (the server's) to be `level`. */
const serverLevel = (page, level, label, timeout = 20_000) => waitSnap(page, (s) => s.stairs && me(s)?.level === level, label, timeout);

/** Joystick walk (touch): push the knob towards each waypoint on screen until within `reach`. */
async function joystickWalk(page, waypoints, { reach = 0.35, timeout = 60_000 } = {}) {
  const c = await page.context().newCDPSession(page);
  const r = await page.locator('[data-testid=joystick]').boundingBox();
  assert(r, 'joystick not visible');
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  const touch = (type, pts) => c.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p) => ({ ...p, id: 7, radiusX: 4, radiusY: 4, force: 1 })) });
  const t0 = Date.now();
  await touch('touchStart', [{ x: cx, y: cy }]);
  let last = null;
  let stall = 0;
  try {
    for (const wp of waypoints) {
      for (;;) {
        const s = await snap(page);
        const d = Math.hypot(wp.x - s.local.x, wp.z - s.local.z);
        if (d < reach) break;
        // No progress for a while (a frame storm swallowed the touch): lift the finger and grab the stick again.
        if (last && Math.hypot(s.local.x - last.x, s.local.z - last.z) < 0.02) stall++;
        else stall = 0;
        last = { x: s.local.x, z: s.local.z };
        if (stall >= 6) {
          stall = 0;
          await touch('touchEnd', []);
          await sleep(200);
          await touch('touchStart', [{ x: cx, y: cy }]);
        }
        if (Date.now() - t0 > timeout) throw new Error(`joystick walk timed out before (${wp.x}, ${wp.z}); at (${s.local.x.toFixed(2)}, ${s.local.z.toFixed(2)}) level ${s.stairs?.level}`);
        // The knob is camera-relative (up = away from the camera, right = screen right), as WASD.
        const dx = wp.x - s.local.x;
        const dz = wp.z - s.local.z;
        const yaw = s.view.yaw;
        const sx = dx * Math.cos(yaw) - dz * Math.sin(yaw);
        const sy = dx * Math.sin(yaw) + dz * Math.cos(yaw);
        const n = Math.hypot(sx, sy) || 1;
        // Ease off near the waypoint (a part push walks slower).
        const push = d < 0.8 ? 30 : 48;
        await touch('touchMove', [{ x: cx + (sx / n) * push, y: cy + (sy / n) * push }]);
        // Short pushes, then let go and look again: at a few fps under load a long push overshoots.
        await sleep(d < 1 ? 150 : 260);
        await touch('touchMove', [{ x: cx, y: cy }]);
        await sleep(60);
      }
    }
  } finally {
    await touch('touchEnd', []);
  }
}

/**
 * Up the flight with the keyboard: tap-to-move to the entry and onto the bottom step, then keys straight
 * along the flight's centre line (one key pair at the default camera, so no zigzag between the rails)
 * over the top and on upstairs.
 */
async function climbByKeys(page, upstairs) {
  await hopToward(page, ENTRY, 0.5, 120_000);
  // Onto the bottom step by tap-to-move (the path finder lines you up between the rails) ...
  await hopToward(page, BOTTOM, 0.25, 60_000);
  // ... then the keys, straight up the centre line and over the top (no via points on the flight: at a
  // frame or two a second one key press walks a metre or more, and a via point overshot is walked back to).
  await keyboardWalk(page, upstairs, { reach: 0.6, timeout: 60_000 });
}

/** A tap (click) on the canvas at a world point, aimed where nothing pickable is. */
async function tapAt(page, p, y) {
  const sp = await query(page, 'worldToScreen', p.x, p.z, y);
  assert(sp && (await onCanvas(page, sp.x, sp.y)), `(${p.x}, ${p.z}) is not on the canvas`);
  if (page.__touch) await page.touchscreen.tap(sp.x, sp.y);
  else await page.mouse.click(sp.x, sp.y);
  return sp;
}

/** Wait until the clock is in a phase (day: lamps off; night: lamps on), then shoot. */
async function shotIn(page, name, night, timeout = 200_000) {
  if (!SHOTS) return;
  await waitSnap(page, (s) => !!s.meadow?.clock && s.meadow.clock.lightsOn === night && (night || (s.meadow.clock.hours >= 8 && s.meadow.clock.hours <= 16)), night ? 'night' : 'day', timeout).catch(() => log(`no ${night ? 'night' : 'day'} for ${name} within ${timeout / 1000}s; shooting anyway`));
  await sleep(1200);
  await shot(page, name);
}

let flightId = null;
let browser = null;
let tokenA = null;
let floorTop = null;

try {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  log(`data dir ${server.dataDir}; server ${BASE}`);
  await server.start();
  browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'stairs' });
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
    await check('BUILD_UPSTAIRS=0: stairs are switched off — a flight in a staged house is refused with "Stairs are switched off" and nobody leaves the ground; zero console errors', async () => {
      const st = await stager(BASE, tokenA);
      const refused = [];
      let r;
      try {
        for (const p of housePlan()) {
          let q = await st.place(p);
          if (!q.ok && q.natureId) {
            await st.clear(q.natureId);
            q = await st.place(p);
          }
          if (!q.ok) refused.push(`${p.kind}@${p.x},${p.z}L${p.level} ${q.reason}`);
        }
        r = await st.place(FLIGHT);
      } finally {
        await st.leave();
      }
      assert(refused.length === 0, `staging refused: ${refused.join('; ')}`);
      assert(!r.ok && r.message === 'Stairs are switched off', `stairs: ${JSON.stringify(r)}`);
      const sa = await snap(a);
      assert(sa.stairs.enabled === false && sa.stairs.flights === 0 && me(sa)?.level === 0, `A: ${JSON.stringify({ enabled: sa.stairs.enabled, flights: sa.stairs.flights, level: me(sa)?.level })}`);
      assert(pageErrors.length === 0, `console errors: ${pageErrors.slice(0, 5).join(' | ')}`);
      return `refused: ${r.message}; client enabled=${sa.stairs.enabled}, level 0; 0 console errors`;
    });
  } else {
  await check('1. A places the Stairs through the real build UI (Build tab); B sees the flight', async () => {
    // Stage the house with A's own session (the real server path: every rule validated).
    const st = await stager(BASE, tokenA);
    const refused = [];
    try {
      for (const p of housePlan()) {
        let r = await st.place(p);
        if (!r.ok && r.natureId) {
          await st.clear(r.natureId);
          r = await st.place(p);
        }
        if (!r.ok) refused.push(`${p.kind}@${p.x},${p.z}L${p.level} ${r.reason} ${r.message ?? ''}`);
      }
    } finally {
      await st.leave();
    }
    assert(refused.length === 0, `staging refused: ${refused.join('; ')}`);
    const staged = housePlan().length;
    await waitSnap(a, (s) => s.build.count >= staged, `A has the ${staged} staged pieces`, 30_000);
    floorTop = Math.max(...(await buildState(a)).pieces.filter((p) => p.kind === 'floor' && p.level === 1).map((p) => p.y));
    // A walks in through the doorway and places the flight from inside (the cutaway opens the room up).
    await hopToward(a, { x: DOOR.x, z: DOOR.z + 1.4 }, 0.8);
    await hopToward(a, INSIDE, 0.6, 120_000);
    await openBuild(a);
    await choosePiece(a, 'stairs', { category: PIECES.stairs.category, variant: 'oak' });
    await rotateTo(a, FLIGHT.rot);
    const placed = await placeHere(a, FLIGHT.x, FLIGHT.z, undefined, { level: 0 });
    assert(placed.kind === 'stairs' && placed.x === FLIGHT.x && placed.z === FLIGHT.z && placed.rot === FLIGHT.rot && placed.level === 0, `placed ${JSON.stringify(placed)}`);
    flightId = placed.id;
    await closeBuild(a);
    await waitSnap(a, (s) => s.stairs.flights === 1, 'A knows one flight', 10_000);
    const sb = await waitSnap(b, (s) => s.build.pieces?.some((p) => p.id === flightId) && s.stairs.flights === 1, 'B sees the flight', 20_000);
    await shotIn(a, 'flight-day-desktop', false, 120_000);
    return `${staged} pieces staged as A; stairs ${flightId} at (${placed.x}, ${placed.z}) rot ${placed.rot}, y ${placed.y}; B sees ${sb.stairs.flights} flight; upper floor top ${floorTop}`;
  });

  await check('2. A walks up with the keyboard: server level 1, y = the floor top; B sees A there with a name tag; A walks down by tapping a ground spot', async () => {
    assert(flightId, 'no flight');
    // B waits outside the house, near enough for name tags, on the line from the landing towards its
    // camera (so the landing is in the middle of the phone's narrow screen).
    const yawB = (await snap(b)).view.yaw;
    await hopToward(b, { x: LANDING.x + Math.sin(yawB) * 8, z: LANDING.z + Math.cos(yawB) * 8 }, 1.2, 180_000);
    await climbByKeys(a, [LANDING]);
    const sa = await serverLevel(a, 1, 'A on level 1 (server)');
    const mine = me(sa);
    assert(Math.abs(mine.y - floorTop) < 0.02, `server y ${mine.y} vs floor top ${floorTop}`);
    assert(sa.stairs.level === 1, `A predicts level ${sa.stairs.level}`);
    // B (outside, on the phone) sees A at that height, with a name tag.
    const sb = await waitSnap(b, (s) => {
      const r = s.stairs.players.find((p) => p.id === sa.sessionId);
      return r && r.level === 1 && r.renderY !== null && Math.abs(r.renderY - floorTop) < 0.1;
    }, 'B draws A upstairs', 20_000);
    const remote = sb.stairs.players.find((p) => p.id === sa.sessionId);
    const name = (await snap(a)).players.find((p) => p.id === sa.sessionId)?.name;
    const tag = await b
      .waitForFunction((n) => [...document.querySelectorAll('.ew-label')].some((el) => !el.classList.contains('ew-off') && el.textContent?.includes(n) && Number(getComputedStyle(el.parentElement).opacity) > 0.05), name, { timeout: 15_000 })
      .then(() => true)
      .catch(() => false);
    if (!tag) {
      const labels = await b.evaluate(() => [...document.querySelectorAll('.ew-label')].map((el) => `${el.textContent}|${el.className}|${el.parentElement.style.opacity}|${el.parentElement.style.transform}`));
      const sb2 = await snap(b);
      throw new Error(`no visible name tag for ${name} on B; labels ${JSON.stringify(labels)}; B at (${sb2.local.x.toFixed(1)}, ${sb2.local.z.toFixed(1)}) halfWidth ${sb2.view.halfWidth?.toFixed(1)}`);
    }
    await shot(a, 'upstairs-cutaway-desktop');
    // Down by tapping a ground spot outside the doorway: the route goes down the flight.
    await tapAt(a, OUTSIDE);
    const picked = (await waitSnap(a, (q) => !!q.motion?.path, 'the tap starts a walk', 10_000)).motion.path;
    // The route itself goes down the flight (its points run along it), as well as the walk we watch.
    const onFlight = (p) => Math.abs(p.x - FLIGHT.x) < 1 && p.z > FLIGHT.z - 1.5 && p.z < FLIGHT.z + 1.5;
    let sawFlight = (picked.points ?? []).some(onFlight);
    const t0 = Date.now();
    for (;;) {
      const s = await snap(a);
      if (onFlight(s.local)) sawFlight = true;
      if (!s.motion?.path && s.local.speed < 0.05 && Math.hypot(s.local.x - OUTSIDE.x, s.local.z - OUTSIDE.z) < 0.6) break;
      if (Date.now() - t0 > 60_000) throw new Error(`tap walk did not arrive: at (${s.local.x.toFixed(2)}, ${s.local.z.toFixed(2)}) level ${s.stairs.level}, path ${JSON.stringify(s.motion?.path)?.slice(0, 200)}`);
      await sleep(150);
    }
    const down = await serverLevel(a, 0, 'A back on level 0 (server)');
    assert(sawFlight, 'the walk down did not pass over the flight');
    return `A up: server level 1, y ${mine.y.toFixed(2)} (floor ${floorTop}); B draws A at ${remote.renderY.toFixed(2)} with a tag; tapped down to (${down.local.x.toFixed(2)}, ${down.local.z.toFixed(2)}) on level 0 via the flight`;
  });

  await check("3. B (phone, joystick) walks up: A's cutaway is unaffected outside; B's cutaway hides the roof and keeps the upper floor", async () => {
    await hopToward(b, { x: DOOR.x, z: DOOR.z + 1.4 }, 0.8);
    await hopToward(b, ENTRY, 0.5, 120_000);
    await joystickWalk(b, [ENTRY, BOTTOM, ...MID_FLIGHT, LANDING, UPSTAIRS_B], { timeout: 120_000 });
    const sb = await serverLevel(b, 1, 'B on level 1 (server)');
    const pieces = sb.build.pieces;
    const roof = pieces.find((p) => p.kind === 'house_roof');
    const upper = pieces.filter((p) => p.kind === 'floor' && p.level === 1).map((p) => p.id);
    const cb = await waitSnap(b, (s) => s.builtCutaway?.active && s.builtCutaway.storey === 1 && s.builtCutaway.hiddenIds.includes(roof.id), "B's cutaway at storey 1", 20_000);
    const kept = upper.filter((id) => !cb.builtCutaway.hiddenIds.includes(id) && !cb.builtCutaway.cutIds.includes(id));
    assert(kept.length === upper.length, `upper floor tiles hidden for B: ${upper.filter((id) => !kept.includes(id)).join(',')}`);
    const ca = (await snap(a)).builtCutaway;
    assert(!ca.active && ca.cutIds.length === 0 && ca.hiddenIds.length === 0, `A's cutaway outside: ${JSON.stringify({ active: ca.active, cut: ca.cutIds.length, hidden: ca.hiddenIds.length })}`);
    await shot(b, 'upstairs-cutaway-phone');
    return `B up by joystick (server level 1); B's cutaway storey 1 hides the roof, keeps all ${upper.length} upper tiles; A outside: no cutaway`;
  });

  await check("4. with B upstairs A removes the stairs: B is moved to the ground with the notice and can walk away; A's removal succeeded", async () => {
    const st = await stager(BASE, tokenA);
    let r;
    try {
      r = await st.remove(flightId);
    } finally {
      await st.leave();
    }
    assert(r.ok, `removal refused: ${r.reason} ${r.message ?? ''}`);
    await waitSnap(a, (s) => !s.build.pieces.some((p) => p.id === flightId), 'A sees the flight gone', 15_000);
    const sb = await serverLevel(b, 0, 'B moved to the ground (server)');
    const at = me(sb);
    assert(await query(b, 'isWalkable', at.x, at.z), `B put on an unwalkable spot (${at.x}, ${at.z})`);
    await waitSnap(b, (s) => s.stairs.level === 0, 'B predicts level 0', 10_000);
    const notice = await b.waitForFunction(() => document.body.innerText.includes('You were helped down'), null, { timeout: 10_000 }).then(() => true).catch(() => false);
    assert(notice, 'no notice on B');
    const away = { x: O.x + 4.5, z: O.z + 11.5 };
    const sAway = await hopToward(b, away, 1.2, 120_000);
    return `B helped down to (${at.x.toFixed(2)}, ${at.z.toFixed(2)}), level 0, walkable; notice shown; walked out to (${sAway.local.x.toFixed(1)}, ${sAway.local.z.toFixed(1)})`;
  });

  await check('5. restart with A upstairs: A resumes on level 1 at the same spot; zero console errors', async () => {
    const st = await stager(BASE, tokenA);
    let r;
    try {
      r = await st.place(FLIGHT);
    } finally {
      await st.leave();
    }
    assert(r.ok, `re-placing the stairs refused: ${r.reason} ${r.message ?? ''}`);
    await waitSnap(a, (s) => s.stairs.flights === 1, 'A knows the flight again', 15_000);
    await hopToward(a, { x: DOOR.x, z: DOOR.z + 1.4 }, 0.8);
    await climbByKeys(a, [LANDING, UPSTAIRS_A]);
    const before = me(await serverLevel(a, 1, 'A upstairs before the restart'));
    await sleep(3500); // the position flush (every 2 s)
    restarting = true;
    await server.restart();
    const sa = await waitSnap(a, (s) => s.connection === 'connected' && s.local?.ready && s.build?.synced && s.stairs && me(s), 'A back after the restart', 120_000);
    await waitSnap(b, (s) => s.connection === 'connected' && s.local?.ready, 'B back after the restart', 120_000);
    await sleep(1500);
    restarting = false;
    const after = me(await snap(a));
    assert(after.level === 1, `A resumed on level ${after.level}`);
    assert(Math.hypot(after.x - before.x, after.z - before.z) < 0.5, `A resumed at (${after.x.toFixed(2)}, ${after.z.toFixed(2)}), was (${before.x.toFixed(2)}, ${before.z.toFixed(2)})`);
    assert((await snap(a)).stairs.level === 1, 'A predicts level 1 after the restart');
    assert(pageErrors.length === 0, `console errors: ${pageErrors.slice(0, 5).join(' | ')}`);
    await shot(b, 'remote-upstairs-outside-roofed');
    void sa;
    return `A resumed on level 1 at (${after.x.toFixed(2)}, ${after.z.toFixed(2)}) (saved (${before.x.toFixed(2)}, ${before.z.toFixed(2)})); 0 console errors`;
  });

  if (SHOTS) {
    // Screenshots only (not checks): a remote player upstairs seen from outside (the roof taken off so the
    // upper storey shows), and the flight in its house by day and by night.
    const st = await stager(BASE, tokenA);
    const roof = (await buildState(a)).pieces.find((p) => p.kind === 'house_roof');
    if (roof) await st.remove(roof.id);
    await st.leave();
    await zoomOut(b, 2).catch(() => undefined);
    await sleep(2500);
    await shot(b, 'remote-upstairs-outside');
    await keyboardWalk(a, [LANDING], { reach: 0.4, timeout: 60_000 }).catch(() => undefined);
    await keyboardWalk(a, [BOTTOM, ENTRY, INSIDE], { reach: 0.4, timeout: 60_000 }).catch(() => undefined);
    await shotIn(a, 'flight-night-desktop', true);
    await shotIn(a, 'flight-day-desktop', false);
  }
  }
} catch (err) {
  console.error('[stairs] fatal', err);
  results.push({ name: 'fatal', ok: false });
  out.add('fatal', false, String(err?.message ?? err));
} finally {
  await browser?.close().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
console.log(`[stairs] ${results.length - failed.length}/${results.length} passed${failed.length ? `; failed: ${failed.map((f) => f.name.split('.')[0]).join(', ')}` : ''}`);
process.exit(failed.length ? 1 : 0);
