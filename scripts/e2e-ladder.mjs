#!/usr/bin/env node
/**
 * The Loft ladder (cycle 07, Brief LD), end to end: two real browsers against the REAL production build.
 *
 *   npm run build && npm run e2e:ladder
 *
 * Spawns its own production server (scripts/lib/server.mjs; port $LADDER_PORT or 2699, fresh temp
 * DATA_DIR unless $LADDER_DATA_DIR; BUILD_UPSTAIRS at its default, on). Client A: desktop 1440x900
 * (mouse + keyboard). Client B: Pixel 7 emulation (touch). Low graphics.
 *
 * The room (staged through the real server path with A's own session: a protocol client sending
 * C2S.buildPlace, every rule validated): the one-drag 4 x 4 m room — wall lines x -21..-17, z 0..4,
 * a doorway in the +Z wall, a ground floor, and an upper floor (level 1) with its (-18, 1) tile left
 * out, under a house roof. The ladder goes against the -Z wall in that gap, climbing towards +Z.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A places the Loft ladder through the real build UI (Build tab); B sees it
 *  2. B (touch) taps the ladder and climbs: server level 1; A's snapshot draws B at the upper floor's
 *     height (within 0.1 m), and B's drawn height never dips below the lower floor during the climb
 *  3. B climbs down by tapping the ladder: server level 0, at the ladder's foot
 *  4. B climbs up again; A removes the ladder: B is helped down (server level 0, a walkable spot, the
 *     notice); A's removal succeeded; zero console errors (both pages)
 *
 * With BUILD_UPSTAIRS=0 / false in the environment the suite runs ONE check instead: the ladder placed in
 * the staged room is refused with "Ladders are switched off", the clients know the switch, everyone stays
 * on the ground, zero console errors.
 *
 * Env: LADDER_PORT, LADDER_DATA_DIR, LADDER_SHOTS (screenshot dir, e.g. docs/screenshots/ladder),
 * LADDER_VERBOSE=1.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@colyseus/sdk';
import { CONFIG, PIECES, ROOM_NAME, footprintOf, groundRange } from '@elsewhere/shared';
import { assert, buildState, choosePiece, hopToward, onCanvas, openBuild, closeBuild, placeHere, query, rotateTo, sleep, snap, waitSnap } from './lib/browser.mjs';
import { createServer } from './lib/server.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.LADDER_PORT ?? 2699);
const SHOTS = shotsDir(process.env.LADDER_SHOTS, null, ROOT);
const VERBOSE = !!process.env.LADDER_VERBOSE;
const log = (...a) => console.log('[ladder]', ...a);
void CONFIG;

// --- the room ---------------------------------------------------------------------------------
/** The stairs suite's open, buildable meadow west of the Town Square (the ground rises across it: propped). */
const O = { x: -21, z: 0 };
const at = (dx, dz) => ({ x: O.x + dx, z: O.z + dz });
const BOX = { x0: O.x, x1: O.x + 4, z0: O.z, z1: O.z + 4 };
const COLS = [1, 3].map((d) => O.x + d);
const ROWS = [1, 3].map((d) => O.z + d);
const DOOR = at(1, 4);
const GAP = at(3, 1);
/** The ladder: against the -Z wall in the gap, climbing towards +Z (rot 0). */
const LADDER = { kind: 'ladder', ...at(3, 0.5), rot: 0, level: 0, variant: 'oak' };
/** Its spots (shared ladderSpots): the bottom 0.8 m in front of it, the top 0.6 m onto the landing (z 2). */
const BOTTOM = at(3, 1.3);
const TOP = at(3, 2.6);
const INSIDE = at(1.2, 2.6);
const OUTSIDE = at(1, 6.5);

function roomPlan() {
  const out = [];
  for (const x of COLS) {
    out.push({ kind: 'wall', x, z: BOX.z0, rot: 0, level: 0, variant: 'cream' });
    out.push({ kind: x === DOOR.x ? 'doorway' : 'wall_window', x, z: BOX.z1, rot: 0, level: 0, variant: 'cream' });
  }
  for (const z of ROWS) {
    out.push({ kind: 'wall', x: BOX.x0, z, rot: 1, level: 0, variant: 'cream' });
    out.push({ kind: z === ROWS[1] ? 'wall_window' : 'wall', x: BOX.x1, z, rot: 1, level: 0, variant: 'cream' });
  }
  for (const x of COLS) for (const z of ROWS) out.push({ kind: 'floor', x, z, rot: 0, level: 0, variant: 'planks' });
  // The ground storey from the highest ground down, so the whole room takes one level (the slope rule).
  const high = (p) => groundRange(footprintOf(p)).max;
  out.sort((p, q) => high(q) - high(p));
  // The upper floor with the gap left out, and a roof over the attic.
  for (const x of COLS) for (const z of ROWS) if (!(x === GAP.x && z === GAP.z)) out.push({ kind: 'floor', x, z, rot: 0, level: 1, variant: 'planks' });
  out.push({ kind: 'house_roof', ...at(2, 2), rot: 0, level: 1, variant: 'clay', params: { w: 4, d: 4, style: 'gable', pitch: 1 } });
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
  for (const p of plan) {
    let r = await st.place(p);
    if (!r.ok && r.natureId) {
      await st.clear(r.natureId);
      r = await st.place(p);
    }
    if (!r.ok) refused.push(`${p.kind}@${p.x},${p.z}L${p.level} ${r.reason} ${r.message ?? ''}`);
  }
  return refused;
}

// --- server, browsers, checks ------------------------------------------------------------------
// BUILD_UPSTAIRS=0 / false (e.g. a whole `e2e:all` run with upstairs switched off): one check instead of four.
const OFF = ['0', 'false'].includes(String(process.env.BUILD_UPSTAIRS ?? '').trim());
for (const k of ['BUILD_UPSTAIRS']) delete process.env[k];
const server = createServer({
  port: PORT,
  label: 'ladder',
  verbose: VERBOSE,
  tmpPrefix: 'elsewhere-ladder-',
  logPrefix: '[ladder] server: ',
  // A short day, so the night screenshots do not wait long; a long build range so the staging client reaches the site.
  env: { BUILD_RANGE: '400', BUILD_RATE_CAPACITY: '1000', BUILD_RATE_PER_SECOND: '1000', DAY_LENGTH_MINUTES: '3', ...(OFF ? { BUILD_UPSTAIRS: '0' } : {}) },
  ...(process.env.LADDER_DATA_DIR ? { dataDir: process.env.LADDER_DATA_DIR } : {}),
});
const BASE = server.url;
const pageErrors = [];
const out = resultFile('ladder', () => pageErrors);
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
    console.log(`[ladder] PASS ${name}${detail ? ` — ${detail}` : ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  } catch (err) {
    results.push({ name, ok: false });
    out.add(name, false, String(err?.message ?? err));
    console.log(`[ladder] FAIL ${name} — ${String(err?.message ?? err)}`);
    const tag = name.split('.')[0];
    for (const [label, page] of [['A', a], ['B', b]]) if (page) await shot(page, `fail-${tag}-${label}`);
    for (const page of [a, b]) if (page && (await page.locator('[data-testid=build-done]').isVisible().catch(() => false))) await page.locator('[data-testid=build-done]').click().catch(() => undefined);
  }
}

const me = (s) => s.stairs.players.find((p) => p.id === s.sessionId);
/** Wait for a page's own synced level (the server's) to be `level`. */
const serverLevel = (page, level, label, timeout = 20_000) => waitSnap(page, (s) => s.stairs && me(s)?.level === level, label, timeout);

/**
 * Tap (touch) the ladder where it is picked from the level B is on: its spot there, 0.7 m above the
 * floor (the pick anchor). Tries a few points around the anchor until the pick under the finger is the
 * ladder, as a player would aim at it.
 */
async function tapLadder(page, ladderId, y) {
  const id = `bp:${ladderId}`;
  const s = await snap(page);
  const spot = (s.stairs.level ?? 0) === 0 ? BOTTOM : TOP;
  const sp = await query(page, 'worldToScreen', spot.x, spot.z, y + 0.7);
  assert(sp, 'the ladder is not on screen');
  for (const [dx, dy] of [[0, 0], [0, -12], [12, 0], [-12, 0], [0, 12], [0, -24]]) {
    const x = sp.x + dx;
    const yy = sp.y + dy;
    const pick = await query(page, 'pick', x, yy, 'touch');
    if (pick?.id === id && (await onCanvas(page, x, yy))) {
      await page.touchscreen.tap(x, yy);
      return { x: Math.round(x), y: Math.round(yy) };
    }
  }
  throw new Error(`no tap on screen picks the ladder (anchor ${JSON.stringify(sp)}; pick there ${JSON.stringify(await query(page, 'pick', sp.x, sp.y, 'touch'))})`);
}

/** Wait until the clock is in a phase (day: lamps off; night: lamps on), then shoot. */
async function shotIn(page, name, night, timeout = 200_000) {
  if (!SHOTS) return;
  await waitSnap(page, (s) => !!s.meadow?.clock && s.meadow.clock.lightsOn === night && (night || (s.meadow.clock.hours >= 8 && s.meadow.clock.hours <= 16)), night ? 'night' : 'day', timeout).catch(() => log(`no ${night ? 'night' : 'day'} for ${name} within ${timeout / 1000}s; shooting anyway`));
  await sleep(1200);
  await shot(page, name);
}

/**
 * B climbs by a tap while A watches: polls A's snapshot of B (the stairs debug section: B's synced
 * level and drawn height) until B is drawn on `level` at `wantY`. Returns the drawn heights seen.
 */
async function climbWatched(ladderId, level, wantY, tapY) {
  const sidB = (await snap(b)).sessionId;
  const seen = [];
  const watcher = (async () => {
    const t0 = Date.now();
    for (;;) {
      const s = await snap(a).catch(() => null);
      const r = s?.stairs?.players.find((p) => p.id === sidB);
      if (r && r.renderY !== null) seen.push(r.renderY);
      if (r && r.level === level && r.renderY !== null && Math.abs(r.renderY - wantY) < 0.1) return r;
      if (Date.now() - t0 > 25_000) throw new Error(`A never drew B on level ${level} at ${wantY.toFixed(2)}; last ${JSON.stringify(r)}`);
      await sleep(25);
    }
  })();
  await sleep(100);
  const tap = await tapLadder(b, ladderId, tapY);
  const sb = await serverLevel(b, level, `B on level ${level} (server)`);
  const remote = await watcher;
  return { seen, tap, sb, remote };
}

let ladderId = null;
let browser = null;
let tokenA = null;
let upperTop = null;
let lowerTop = null;

try {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  log(`data dir ${server.dataDir}; server ${BASE}`);
  await server.start();
  browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'ladder' });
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
    await check('BUILD_UPSTAIRS=0: ladders are switched off — a ladder in the staged room is refused with "Ladders are switched off" and nobody leaves the ground; zero console errors', async () => {
      const st = await stager(BASE, tokenA);
      let refused;
      let r;
      try {
        refused = await stage(st, roomPlan());
        r = await st.place(LADDER);
      } finally {
        await st.leave();
      }
      assert(refused.length === 0, `staging refused: ${refused.join('; ')}`);
      assert(!r.ok && r.message === 'Ladders are switched off', `ladder: ${JSON.stringify(r)}`);
      for (const page of [a, b]) {
        const s = await snap(page);
        assert(s.stairs.enabled === false && me(s)?.level === 0, `client: ${JSON.stringify({ enabled: s.stairs.enabled, level: me(s)?.level })}`);
      }
      assert(pageErrors.length === 0, `console errors: ${pageErrors.slice(0, 5).join(' | ')}`);
      return `refused: ${r.message}; both clients enabled=false, level 0; 0 console errors`;
    });
  } else {
    await check('1. A places the Loft ladder through the real build UI (Build tab); B sees it', async () => {
      const st = await stager(BASE, tokenA);
      let refused;
      try {
        refused = await stage(st, roomPlan());
      } finally {
        await st.leave();
      }
      assert(refused.length === 0, `staging refused: ${refused.join('; ')}`);
      const staged = roomPlan().length;
      await waitSnap(a, (s) => s.build.count >= staged, `A has the ${staged} staged pieces`, 30_000);
      const pieces = (await buildState(a)).pieces;
      upperTop = Math.max(...pieces.filter((p) => p.kind === 'floor' && p.level === 1).map((p) => p.y));
      lowerTop = Math.max(...pieces.filter((p) => p.kind === 'floor' && p.level === 0).map((p) => p.y)) + PIECES.floor.h;
      // A walks in through the doorway and places the ladder from inside (the cutaway opens the room up).
      await hopToward(a, { x: DOOR.x, z: DOOR.z + 1.4 }, 0.8);
      await hopToward(a, INSIDE, 0.6, 120_000);
      await openBuild(a);
      await choosePiece(a, 'ladder', { category: PIECES.ladder.category, variant: 'oak' });
      await rotateTo(a, LADDER.rot);
      const placed = await placeHere(a, LADDER.x, LADDER.z, undefined, { level: 0 });
      assert(placed.kind === 'ladder' && placed.x === LADDER.x && placed.z === LADDER.z && placed.rot === LADDER.rot && placed.level === 0, `placed ${JSON.stringify(placed)}`);
      ladderId = placed.id;
      await closeBuild(a);
      await waitSnap(b, (s) => s.build.pieces?.some((p) => p.id === ladderId), 'B sees the ladder', 20_000);
      await shotIn(a, 'ladder-day-desktop', false, 120_000);
      return `${staged} pieces staged as A; ladder ${ladderId} at (${placed.x}, ${placed.z}) rot ${placed.rot}, y ${placed.y} (lower floor top ${lowerTop.toFixed(2)}, upper ${upperTop.toFixed(2)}); B sees it`;
    });

    await check("2. B (touch) taps the ladder and climbs: server level 1; A draws B at the upper floor's height, never below the lower floor during the climb", async () => {
      assert(ladderId, 'no ladder');
      // A steps outside the doorway (looking in through it), B walks in to the ladder's foot.
      await hopToward(a, OUTSIDE, 0.8, 120_000);
      await hopToward(b, { x: DOOR.x, z: DOOR.z + 1.4 }, 0.8, 180_000);
      await hopToward(b, BOTTOM, 0.6, 120_000);
      await shot(b, 'ladder-day-phone');
      const { seen, tap, sb, remote } = await climbWatched(ladderId, 1, upperTop, lowerTop);
      const mine = me(sb);
      assert(Math.abs(mine.y - upperTop) < 0.02, `server y ${mine.y} vs the upper floor ${upperTop}`);
      assert(Math.hypot(mine.x - TOP.x, mine.z - TOP.z) < 0.05, `B at (${mine.x}, ${mine.z}), top spot (${TOP.x}, ${TOP.z})`);
      const low = Math.min(...seen);
      assert(low >= lowerTop - 0.05, `A drew B at ${low.toFixed(2)} during the climb, below the lower floor ${lowerTop.toFixed(2)}`);
      const mid = seen.filter((y) => y > lowerTop + 0.3 && y < upperTop - 0.3).length;
      await waitSnap(b, (s) => s.builtCutaway?.active && s.builtCutaway.storey === 1, "B's cutaway at storey 1", 15_000).catch(() => undefined);
      await sleep(800);
      await shot(b, 'upstairs-cutaway-phone');
      return `tap at ${JSON.stringify(tap)}; server level 1, y ${mine.y.toFixed(2)}; A draws B at ${remote.renderY.toFixed(2)} (upper ${upperTop.toFixed(2)}); lowest drawn ${low.toFixed(2)} (lower floor ${lowerTop.toFixed(2)}); ${seen.length} samples, ${mid} mid-climb`;
    });

    await check('3. B climbs down by tapping the ladder: server level 0, at its foot', async () => {
      await sleep(800); // the climb's own rate (one per climb)
      const { sb, remote, seen } = await climbWatched(ladderId, 0, lowerTop, upperTop);
      const mine = me(sb);
      assert(Math.hypot(mine.x - BOTTOM.x, mine.z - BOTTOM.z) < 0.05, `B at (${mine.x}, ${mine.z}), the foot (${BOTTOM.x}, ${BOTTOM.z})`);
      assert(Math.min(...seen) >= lowerTop - 0.05, `drawn below the lower floor: ${Math.min(...seen).toFixed(2)}`);
      await waitSnap(b, (s) => s.stairs.level === 0, 'B predicts level 0', 10_000);
      return `server level 0 at (${mine.x.toFixed(2)}, ${mine.z.toFixed(2)}); A draws B at ${remote.renderY.toFixed(2)}`;
    });

    await check("4. B climbs up again; A removes the ladder: B is helped down (level 0, a walkable spot, the notice); A's removal succeeded; zero console errors", async () => {
      await sleep(800);
      await climbWatched(ladderId, 1, upperTop, lowerTop);
      const st = await stager(BASE, tokenA);
      let r;
      try {
        r = await st.remove(ladderId);
      } finally {
        await st.leave();
      }
      assert(r.ok, `removal refused: ${r.reason} ${r.message ?? ''}`);
      await waitSnap(a, (s) => !s.build.pieces.some((p) => p.id === ladderId), 'A sees the ladder gone', 15_000);
      const sb = await serverLevel(b, 0, 'B helped down (server)');
      const where = me(sb);
      assert(await query(b, 'isWalkable', where.x, where.z), `B put on an unwalkable spot (${where.x}, ${where.z})`);
      await waitSnap(b, (s) => s.stairs.level === 0, 'B predicts level 0', 10_000);
      const notice = await b.waitForFunction(() => document.body.innerText.includes('You were helped down'), null, { timeout: 10_000 }).then(() => true).catch(() => false);
      assert(notice, 'no notice on B');
      assert(pageErrors.length === 0, `console errors: ${pageErrors.slice(0, 5).join(' | ')}`);
      return `B helped down to (${where.x.toFixed(2)}, ${where.z.toFixed(2)}) (the foot ${BOTTOM.x}, ${BOTTOM.z}), level 0, walkable; notice shown; 0 console errors`;
    });

    if (SHOTS) {
      // Screenshots only (not checks): the ladder back in its room, by night, from both clients.
      const st = await stager(BASE, tokenA);
      await st.place(LADDER);
      await st.leave();
      await sleep(1500);
      await shotIn(a, 'ladder-night-desktop', true);
      await shot(b, 'ladder-night-phone');
    }
  }
} catch (err) {
  console.error('[ladder] fatal', err);
  results.push({ name: 'fatal', ok: false });
  out.add('fatal', false, String(err?.message ?? err));
} finally {
  await browser?.close().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
console.log(`[ladder] ${results.length - failed.length}/${results.length} passed${failed.length ? `; failed: ${failed.map((f) => f.name.split('.')[0]).join(', ')}` : ''}`);
process.exit(failed.length ? 1 : 0);
