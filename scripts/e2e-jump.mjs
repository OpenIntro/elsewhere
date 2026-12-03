#!/usr/bin/env node
/**
 * Jumping (cycle 07, Brief JP), end to end: two real browsers against the REAL production build.
 *
 *   npm run build && npm run e2e:jump
 *
 * Spawns its own production server (scripts/lib/server.mjs; port $JUMP_PORT or 2700, fresh temp DATA_DIR
 * unless $JUMP_DATA_DIR; PLAYER_JUMP at its default, on). Client A: desktop 1440x900 (mouse + keyboard).
 * Client B: Pixel 7 emulation (touch). Low graphics.
 *
 * The yard (staged through the real server path with A's own session: a protocol client sending
 * C2S.buildPlace, every rule validated) on the open meadow west of the Town Square: a table and a built
 * bench for B, a wall for A; A's crate is placed in front of wherever A stands facing (1-1.3 m ahead),
 * checked first with the shared `planJump` on the same pieces.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A presses Space on open ground: the server shows a hop (A 1+ m along the facing, the jump anim),
 *     and B's view of A rises above the ground in an arc with the jump pose and comes back down
 *  2. A, facing a built crate ~1 m away, presses Space and lands on it: the server y is the crate top,
 *     B draws A on top; A walks off the edge and is back on the ground
 *  3. B (phone) double-taps toward a table: the first tap starts a walk, the second jumps, B lands on the
 *     table (server y = its top); a single tap afterwards still walks; a tap on a bench still sits
 *  4. A, facing a built wall 0.5 m away, presses Space: the server keeps A on its side of the wall
 *  5. Indoors (cycle 07 QA): in A's walled 4 x 4 m room with a menu board on its north wall and a table
 *     under it, B (phone) double-taps the table top: B lands on it and the menu does not open (the
 *     first tap's indoor use of the board waits out the double-tap window and the jump cancels it); on
 *     the table, one tap on the floor just in front of it walks B down to that spot (cycle 07 QA D4); a
 *     single tap on the table afterwards does what `indoorClick` says (the board's menu opens after the
 *     wait) and never takes B out of the room; A walks in and presses Space facing a crate there and
 *     lands on it
 *  6. Zero console errors on both pages
 *
 * With PLAYER_JUMP=0 / false in the environment the suite runs ONE check instead: both clients know the
 * switch (welcome.jump false), Space and a double-tap make nobody hop (the server position stays, no
 * jump anim; B's taps walk), zero console errors.
 *
 * Env: JUMP_PORT, JUMP_DATA_DIR, JUMP_SHOTS (screenshot dir, e.g. docs/screenshots/jump), JUMP_VERBOSE=1.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@colyseus/sdk';
import { CONFIG, PIECES, PieceIndex, ROOM_NAME, createCollisionWorld, footprintOf, groundHeight, pieceColliders, planJump } from '@elsewhere/shared';
import { assert, hopToward, onCanvas, query, sleep, snap, waitSnap } from './lib/browser.mjs';
import { touchDoubleTap } from './lib/phone.mjs';
import { createServer } from './lib/server.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';

const { devices, chromium } = createRequire(import.meta.url)('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.JUMP_PORT ?? 2700);
const SHOTS = shotsDir(process.env.JUMP_SHOTS, null, ROOT);
const VERBOSE = !!process.env.JUMP_VERBOSE;
const log = (...a) => console.log('[jump]', ...a);
const R = CONFIG.movement.playerRadius;

// --- the yard ----------------------------------------------------------------------------------
/** A's lane (open ground, then the crate), B's table and bench, A's wall: the open meadow west of the square. */
const A0 = { x: -14, z: -3.5 };
const A1 = { x: -14, z: -1.5 };
const TABLE = { kind: 'table', x: -19, z: -2, rot: 0, level: 0, variant: 'oak' };
const B_AT = { x: -19, z: -2 - 0.45 - 0.75 };
const BENCH = { kind: 'bench', x: -21.5, z: 1.5, rot: 0, level: 0, variant: 'oak' };
const WALL = { kind: 'wall', x: -17, z: 4.5, rot: 0, level: 0, variant: 'cream' };
const W0 = { x: -17, z: 1 };
const W1 = { x: -17, z: WALL.z - 0.12 - 0.5 - R };
/**
 * Check 5's room (cycle 07 QA): A's walled 4 x 4 m room (no roof) in the yard (built after check 4), x −20..−16, z −1..3,
 * its doorway at (−19, 3); a menu board on the north wall’s inner face at x −17 and a table under it,
 * close enough that a tap on the table's body is "the board" by `indoorClick` (within 1.5 m).
 */
const ROOM = { x0: -20, z0: -1, x1: -16, z1: 3 };
const ROOM_WALLS = [
  { kind: 'wall', x: ROOM.x0 + 1, z: ROOM.z0, rot: 0 },
  { kind: 'wall', x: ROOM.x0 + 3, z: ROOM.z0, rot: 0 },
  { kind: 'wall', x: ROOM.x0, z: ROOM.z0 + 1, rot: 1 },
  { kind: 'wall', x: ROOM.x0, z: ROOM.z0 + 3, rot: 1 },
  { kind: 'wall', x: ROOM.x1, z: ROOM.z0 + 1, rot: 1 },
  { kind: 'wall', x: ROOM.x1, z: ROOM.z0 + 3, rot: 1 },
  { kind: 'doorway', x: ROOM.x0 + 1, z: ROOM.z1, rot: 0 },
  { kind: 'wall_window', x: ROOM.x0 + 3, z: ROOM.z1, rot: 0 },
].map((p) => ({ ...p, level: 0, variant: 'cream' }));
const ROOM_BOARD = { kind: 'menu_board', x: ROOM.x0 + 3, z: ROOM.z0, rot: 0, level: 0, variant: 'green', text: JSON.stringify({ t: 'Yard kitchen', l: [['Fig cake', '2', 'p']] }) };
const ROOM_TABLE = { kind: 'table', x: ROOM.x0 + 3, z: ROOM.z0 + 1.5, rot: 0, level: 0, variant: 'oak' };
/** B's spot: south of the table, 0.75 m from its edge (as check 3's B_AT). */
const ROOM_B = { x: ROOM_TABLE.x, z: ROOM_TABLE.z + 0.45 + 0.75 };
const ROOM_DOOR_OUT = { x: ROOM.x0 + 1, z: ROOM.z1 + 1.4 };
const ROOM_DOOR_IN = { x: ROOM.x0 + 1, z: ROOM.z1 - 1.0 };
const inRoom = (q) => q.x > ROOM.x0 && q.x < ROOM.x1 && q.z > ROOM.z0 && q.z < ROOM.z1;
const variantOf = (kind, v) => (PIECES[kind].variants.some((q) => q.id === v) ? v : PIECES[kind].variants[0].id);
for (const p of [TABLE, BENCH, WALL, ...ROOM_WALLS, ROOM_BOARD, ROOM_TABLE]) p.variant = variantOf(p.kind, p.variant);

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
    place: (p) => ask('build_place', { kind: p.kind, variant: p.variant, x: p.x, z: p.z, rot: p.rot ?? 0, level: p.level ?? 0, ...(p.text ? { text: p.text } : {}) }),
    clear: (id) => ask('build_clear', { id }),
    remove: (id) => ask('build_remove', { id }),
    leave: () => room.leave().catch(() => undefined),
  };
}
async function placeAll(token, plan) {
  const st = await stager(BASE, token);
  const out = [];
  try {
    for (const p of plan) {
      let r = await st.place(p);
      if (!r.ok && r.natureId) {
        await st.clear(r.natureId);
        r = await st.place(p);
      }
      for (let i = 0; i < 10 && !r.ok && r.reason === 'rate_limited'; i++) {
        await sleep(800);
        r = await st.place(p);
      }
      if (!r.ok) throw new Error(`staging refused ${p.kind}@${p.x},${p.z}: ${r.reason} ${r.message ?? ''}`);
      out.push(r.pieceId);
    }
  } finally {
    await st.leave();
  }
  return out;
}

// --- server, browsers, checks ------------------------------------------------------------------
const OFF = ['0', 'false'].includes(String(process.env.PLAYER_JUMP ?? '').trim());
delete process.env.PLAYER_JUMP;
const server = createServer({
  port: PORT,
  label: 'jump',
  verbose: VERBOSE,
  tmpPrefix: 'elsewhere-jump-',
  logPrefix: '[jump] server: ',
  env: { BUILD_RANGE: '400', BUILD_RATE_CAPACITY: '1000', BUILD_RATE_PER_SECOND: '1000', ...(OFF ? { PLAYER_JUMP: '0' } : {}) },
  ...(process.env.JUMP_DATA_DIR ? { dataDir: process.env.JUMP_DATA_DIR } : {}),
});
const BASE = server.url;
const pageErrors = [];
const out = resultFile('jump', () => pageErrors);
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
    console.log(`[jump] PASS ${name}${detail ? ` — ${detail}` : ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  } catch (err) {
    results.push({ name, ok: false });
    out.add(name, false, String(err?.message ?? err));
    console.log(`[jump] FAIL ${name} — ${String(err?.message ?? err)}`);
    const tag = name.split('.')[0];
    for (const [label, page] of [['A', a], ['B', b]]) if (page) await shot(page, `fail-${tag}-${label}`);
  }
}

/** A player as a page's jump section sees them (server-synced pose and anim, and how that page draws them). */
const seen = (s, id) => s.jump?.players?.find((p) => p.id === id);
const serverOf = async (page, id) => seen(await snap(page), id);
/** Wait until a page's own synced pose (the server's) satisfies `pred`. */
const waitServer = (page, id, pred, label, timeout = 15_000) => waitSnap(page, (s) => !!seen(s, id) && pred(seen(s, id)), label, timeout).then((s) => seen(s, id));

/** Sample how `page` draws player `id` (height, anim) every ~16 ms for `ms`, while `during` runs. */
async function sampleRemote(page, id, ms, during) {
  const sampling = page.evaluate(
    async ([id, ms]) => {
      const out = [];
      const t0 = performance.now();
      while (performance.now() - t0 < ms) {
        const r = window.__ELSEWHERE__.query('remoteRender', id);
        if (r) out.push({ t: Math.round(performance.now() - t0), y: r.y, anim: r.anim });
        await new Promise((res) => setTimeout(res, 16));
      }
      return out;
    },
    [id, ms],
  );
  await sleep(150);
  await during();
  return sampling;
}

/** A's crate: on the grid 1-1.3 m ahead of A along A's facing, where the shared rule lands A on it. */
function crateFor(local) {
  const dx = Math.sin(local.rot);
  const dz = Math.cos(local.rot);
  for (const d of [1.1, 1.2, 1.0, 1.3, 0.95, 1.4]) {
    const c = { x: Math.round((local.x + dx * d) * 2) / 2, z: Math.round((local.z + dz * d) * 2) / 2 };
    const fp = footprintOf({ kind: 'crate', x: c.x, z: c.z, rot: 0 });
    const gap = Math.hypot(Math.max(fp.minX - local.x, 0, local.x - fp.maxX), Math.max(fp.minZ - local.z, 0, local.z - fp.maxZ));
    if (gap < R + 0.1) continue;
    const piece = { id: 'probe', kind: 'crate', x: c.x, z: c.z, rot: 0, level: 0, y: groundHeight(c.x, c.z), ownerId: 'a' };
    const index = new PieceIndex();
    index.add(piece);
    const world = createCollisionWorld();
    world.dynamic.set('probe', pieceColliders(piece));
    const plan = planJump({ index, from: { x: local.x, z: local.z }, level: 0, yaw: local.rot, world });
    if (plan.kind === 'top') return { ...c, d: Math.hypot(c.x - local.x, c.z - local.z) };
  }
  return null;
}

/** Tap (touch) a built seat where it is picked: tries points around its anchor until the pick is it. */
async function tapPiece(page, id, x, z, y) {
  const sp = await query(page, 'worldToScreen', x, z, y);
  assert(sp, 'the piece is not on screen');
  for (const [dx, dy] of [[0, 0], [0, -12], [12, 0], [-12, 0], [0, 12], [0, -24], [24, 0], [-24, 0]]) {
    const px = sp.x + dx;
    const py = sp.y + dy;
    const pick = await query(page, 'pick', px, py, 'touch');
    if (pick?.id === id && (await onCanvas(page, px, py))) {
      await page.touchscreen.tap(px, py);
      return { x: Math.round(px), y: Math.round(py) };
    }
  }
  throw new Error(`no tap picks ${id} (anchor ${JSON.stringify(sp)})`);
}

let browser = null;
let tokenA = null;
let sidA = null;
let sidB = null;
let tableId = null;
let benchId = null;
let tableTop = null;

try {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  log(`data dir ${server.dataDir}; server ${BASE}`);
  await server.start();
  browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'jump' });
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
    await waitSnap(p, (s) => s.local?.ready && s.build?.synced && s.navReady && s.jump, 'joined', 120_000);
  }
  sidA = (await snap(a)).sessionId;
  sidB = (await snap(b)).sessionId;
  tokenA = await a.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
  assert(tokenA, 'no session token in A');

  if (OFF) {
    await check('PLAYER_JUMP=0: jumping is switched off — Space and a double-tap make nobody hop (server position kept, no jump anim; taps walk); zero console errors', async () => {
      for (const page of [a, b]) assert((await snap(page)).jump.enabled === false, 'a client thinks jumping is on');
      await hopToward(a, A1, 0.8);
      const before = await serverOf(a, sidA);
      await a.keyboard.press('Space');
      await sleep(1200);
      const after = await serverOf(a, sidA);
      assert(Math.hypot(after.x - before.x, after.z - before.z) < 0.05 && after.anim !== 'jump', `A moved on Space: ${JSON.stringify({ before, after })}`);
      const sb = await snap(b);
      const vp = b.viewportSize();
      // a real double-tap (event times 120 ms apart), so "nobody hops" is not two plain walks
      await b.evaluate(() => {
        const log = (window.__offTaps = []);
        for (const type of ['pointerdown', 'pointerup', 'touchstart', 'touchend']) document.addEventListener(type, (e) => log.push(`${type}@${Math.round(e.timeStamp)}/${Math.round(performance.now())}:${e.target?.tagName}`), { capture: true });
      });
      const sent = await touchDoubleTap(b, vp.width / 2 + 60, vp.height / 2 - 40, { dx: 2, dy: 0, hold: 60, gap: 120 });
      await sleep(1500);
      const taps = (await snap(b)).taps;
      const seen = await b.evaluate(() => window.__offTaps);
      if (process.env.E2E_DIAG) console.log(`[diag] off double-tap sent ${JSON.stringify(sent)}; page saw ${JSON.stringify(seen)}; taps ${JSON.stringify(taps)}`);
      assert(!taps.some((t) => t.route === 'jump'), `a double-tap jumped: ${JSON.stringify(taps)}`);
      // both taps reached the world-tap handler (as walks), or "nobody hops" proves nothing
      assert(taps.filter((t) => t.route === 'walk').length >= 2, `the double-tap was not handled as two walks: taps ${JSON.stringify(taps)}; page saw ${JSON.stringify(seen)}`);
      const meB = await serverOf(a, sidB);
      assert(meB.anim !== 'jump', 'B jumped');
      assert(pageErrors.length === 0, `console errors: ${pageErrors.slice(0, 5).join(' | ')}`);
      return `both clients enabled=false; A stayed at (${after.x.toFixed(2)}, ${after.z.toFixed(2)}); B's taps ${JSON.stringify(taps.map((t) => t.route))} (from ${sb.local.x.toFixed(1)}, ${sb.local.z.toFixed(1)}); 0 console errors`;
    });
  } else {
    // The yard: B's table and bench, A's wall.
    [tableId, benchId] = await placeAll(tokenA, [TABLE, BENCH, WALL]);
    await waitSnap(b, (s) => s.build.pieces?.some((p) => p.id === benchId), 'B sees the yard', 20_000);
    const tableRec = (await snap(b)).build.pieces.find((p) => p.id === tableId);
    tableTop = tableRec.y + PIECES.table.h;

    await check("1. A presses Space on open ground: the server shows a hop; B draws A's arc (up from the ground and back) with the jump pose", async () => {
      await hopToward(a, A0, 0.6);
      await hopToward(a, A1, 0.5);
      await sleep(600);
      const s0 = await snap(a);
      const before = await serverOf(a, sidA);
      const ground = groundHeight(before.x, before.z);
      const samples = await sampleRemote(b, sidA, 2200, () => a.keyboard.press('Space'));
      const after = await waitServer(a, sidA, (p) => Math.hypot(p.x - before.x, p.z - before.z) > 1, 'A hopped (server)');
      const hop = Math.hypot(after.x - before.x, after.z - before.z);
      const along = ((after.x - before.x) * Math.sin(s0.local.rot) + (after.z - before.z) * Math.cos(s0.local.rot)) / hop;
      assert(hop <= CONFIG.jump.distance + 0.01 && along > 0.9, `hop ${hop.toFixed(2)} m, along the facing ${along.toFixed(2)}`);
      const top = Math.max(...samples.map((q) => q.y));
      const jumping = samples.filter((q) => q.anim === 'jump').length;
      const last = samples.at(-1);
      assert(samples.length > 5, `B drew A ${samples.length} times`);
      assert(top > ground + 0.15, `B never drew A above the ground: highest ${top.toFixed(2)} (ground ${ground.toFixed(2)})`);
      assert(jumping > 0, 'B never drew the jump pose');
      assert(Math.abs(last.y - groundHeight(after.x, after.z)) < 0.06, `B's A ended at ${last.y.toFixed(2)} (ground ${groundHeight(after.x, after.z).toFixed(2)})`);
      const sawAnim = await waitServer(b, sidA, () => true, 'B has A').then((p) => p.anim);
      return `server hop ${hop.toFixed(2)} m along the facing (${along.toFixed(2)}); B drew A up to ${(top - ground).toFixed(2)} m above the ground in ${samples.length} samples (${jumping} with the jump pose), back down to ${(last.y - groundHeight(after.x, after.z)).toFixed(3)}; synced anim now ${sawAnim}`;
    });

    await check('2. A, facing a built crate ~1 m away, presses Space and lands on it (server y = its top; B draws A on top); A walks off the edge back onto the ground', async () => {
      await sleep(800);
      const s = await snap(a);
      const c = crateFor(s.local);
      assert(c, `no crate spot ahead of A at ${JSON.stringify(s.local)}`);
      const [crateId] = await placeAll(tokenA, [{ kind: 'crate', x: c.x, z: c.z, rot: 0, level: 0, variant: PIECES.crate.variants[0].id }]);
      await waitSnap(a, (q) => q.build.pieces?.some((p) => p.id === crateId), 'A sees the crate', 20_000);
      await waitSnap(b, (q) => q.build.pieces?.some((p) => p.id === crateId), 'B sees the crate', 20_000);
      const crate = (await snap(a)).build.pieces.find((p) => p.id === crateId);
      const top = crate.y + PIECES.crate.h;
      await a.keyboard.press('Space');
      await sleep(160);
      await shot(a, 'jump-midarc-desktop');
      const up = await waitServer(a, sidA, (p) => Math.abs(p.y - top) < 0.02, 'A on the crate (server y)');
      const fp = footprintOf(crate);
      assert(up.x >= fp.minX && up.x <= fp.maxX && up.z >= fp.minZ && up.z <= fp.maxZ, `A at (${up.x}, ${up.z}) is not over the crate`);
      const drawn = await waitSnap(b, (q) => {
        const r = seen(q, sidA);
        return r && r.renderY !== null && Math.abs(r.renderY - top) < 0.1;
      }, 'B draws A on the crate', 15_000).then((q) => seen(q, sidA));
      await waitSnap(a, (q) => q.jump.perch === crateId && !q.jump.jumping, 'A perched (client)', 10_000);
      await sleep(400);
      await shot(a, 'jump-perched-desktop');
      // Walk off: hold a key until A is down beside the crate.
      let down = null;
      for (const key of ['KeyS', 'KeyA', 'KeyD', 'KeyW']) {
        await a.keyboard.down(key);
        await sleep(700);
        await a.keyboard.up(key);
        await sleep(500);
        const p = await serverOf(a, sidA);
        if (!(p.x >= fp.minX && p.x <= fp.maxX && p.z >= fp.minZ && p.z <= fp.maxZ)) {
          down = p;
          break;
        }
      }
      assert(down, 'A never walked off the crate');
      assert(Math.abs(down.y - groundHeight(down.x, down.z)) < 0.05, `A off the crate at y ${down.y} (ground ${groundHeight(down.x, down.z).toFixed(2)})`);
      assert(await query(a, 'isWalkable', down.x, down.z), `A down on an unwalkable spot (${down.x}, ${down.z})`);
      await waitSnap(a, (q) => !q.jump.perch, 'A not perched (client)', 10_000);
      return `crate ${crateId} at (${c.x}, ${c.z}), ${c.d.toFixed(2)} m ahead; server y ${up.y.toFixed(2)} = top ${top.toFixed(2)}; B drew A at ${drawn.renderY.toFixed(2)}; walked off to (${down.x.toFixed(2)}, ${down.z.toFixed(2)}) y ${down.y.toFixed(2)}`;
    });

    await check('3. B (phone) double-taps toward a table: the first tap starts a walk, the second jumps, B lands on it; a single tap afterwards still walks; a tap on a bench still sits', async () => {
      // A double-tap on the table top, sent as one touch sequence with a person's event times (60 ms
      // presses, 120 ms apart: scripts/lib/phone.mjs touchDoubleTap), so the page sees a double-tap however
      // slowly the machine delivers it (two Playwright taps could arrive > 300 ms apart and walk twice).
      // A miss still walks back and tries again, up to three times.
      let up = null;
      let lastTwo = [];
      const tries = [];
      for (let attempt = 0; attempt < 3 && !up; attempt++) {
        if (attempt === 0) await hopToward(b, { x: B_AT.x, z: B_AT.z - 1.5 }, 0.8, 180_000);
        await hopToward(b, B_AT, 0.4, 120_000);
        await sleep(800);
        const sp = await query(b, 'worldToScreen', TABLE.x, TABLE.z, tableTop);
        assert(sp && (await onCanvas(b, sp.x, sp.y)), `the table top is not on screen: ${JSON.stringify(sp)}`);
        assert(!(await query(b, 'pick', sp.x, sp.y, 'touch')), 'the table top picks something');
        const from = (await snap(b)).local;
        await touchDoubleTap(b, sp.x, sp.y, { dx: 3, dy: 2, hold: 60, gap: 120 });
        await sleep(150);
        if (attempt === 0) await shot(b, 'jump-midarc-phone');
        up = await waitServer(b, sidB, (p) => Math.abs(p.y - tableTop) < 0.02, 'B on the table (server y)', 8_000).catch(() => null);
        const q = await snap(b);
        lastTwo = q.taps.slice(-2);
        tries.push({ from: { x: +from.x.toFixed(2), z: +from.z.toFixed(2) }, taps: lastTwo.map((t) => `${t.route}:${t.ok}@${t.at}`), jump: { jumping: q.jump.jumping, perch: q.jump.perch } });
        if (!up) await sleep(1000);
      }
      assert(up, `B never landed on the table: ${JSON.stringify(tries)}`);
      assert(lastTwo.length === 2 && lastTwo[0].route === 'walk' && lastTwo[0].ok && lastTwo[1].route === 'jump' && lastTwo[1].ok, `taps: ${JSON.stringify(lastTwo)}`);
      const fp = footprintOf(TABLE);
      assert(up.x >= fp.minX && up.x <= fp.maxX && up.z >= fp.minZ && up.z <= fp.maxZ, `B at (${up.x}, ${up.z}) is not over the table`);
      await waitSnap(b, (q) => q.jump.perch === tableId && !q.jump.jumping, 'B perched (client)', 10_000);
      await sleep(400);
      await shot(b, 'jump-perched-phone');
      // A single tap afterwards walks (off the table, onto the ground beyond it).
      await sleep(500);
      const dest = { x: TABLE.x + 2.5, z: TABLE.z - 1.5 };
      const dp = await query(b, 'worldToScreen', dest.x, dest.z);
      assert(dp && (await onCanvas(b, dp.x, dp.y)), 'the walk target is not on screen');
      await b.touchscreen.tap(dp.x, dp.y);
      await sleep(200);
      const walkTap = (await snap(b)).taps.at(-1);
      assert(walkTap.route === 'walk' && walkTap.ok, `the single tap did not walk: ${JSON.stringify(walkTap)}`);
      const walked = await waitServer(b, sidB, (p) => Math.hypot(p.x - dest.x, p.z - dest.z) < 1.0 && Math.abs(p.y - groundHeight(p.x, p.z)) < 0.05, 'B walked to the tapped spot', 30_000);
      // A tap on the bench still sits.
      await hopToward(b, { x: BENCH.x, z: BENCH.z - 1.6 }, 1.2, 120_000);
      await sleep(600);
      const bench = (await snap(b)).build.pieces.find((p) => p.id === benchId);
      const tapAt = await tapPiece(b, `bp:${benchId}`, BENCH.x, BENCH.z, bench.y + 0.6);
      const seated = await waitSnap(b, (q) => (q.players.find((p) => p.id === sidB)?.seat ?? '').startsWith(`bp:${benchId}`), 'B sits on the bench', 30_000);
      const seat = seated.players.find((p) => p.id === sidB).seat;
      // Stand up again (Space equivalent on a phone: the Stand button), for the next check's quiet.
      await b.locator('[data-testid=touch-action]').tap().catch(() => undefined);
      return `${tries.length} double-tap(s) ${JSON.stringify(tries.map((t) => t.taps))}; B on the table at (${up.x.toFixed(2)}, ${up.z.toFixed(2)}) y ${up.y.toFixed(2)} (top ${tableTop.toFixed(2)}); taps ${JSON.stringify(lastTwo.map((t) => t.route))}; single tap walked to (${walked.x.toFixed(2)}, ${walked.z.toFixed(2)}); bench tap at ${JSON.stringify(tapAt)} sat on ${seat}`;
    });

    await check('4. A, facing a built wall 0.5 m away, presses Space: the server keeps A on its side of the wall', async () => {
      await hopToward(a, W0, 0.8, 150_000);
      let before = null;
      let face = 0;
      for (let i = 0; i < 5; i++) {
        await hopToward(a, i % 2 ? W0 : W1, i % 2 ? 0.8 : 0.2, 60_000);
        if (i % 2) continue;
        await sleep(800);
        before = await serverOf(a, sidA);
        face = WALL.z - 0.12 - before.z - R; // the gap between A's body and the wall's face
        if (face > 0.25 && face < 0.75 && Math.abs(before.x - WALL.x) < 0.5) break;
      }
      assert(face > 0.2 && face < 0.8, `A's body is ${face.toFixed(2)} m from the wall`);
      await a.keyboard.press('Space');
      await sleep(1200);
      const after = await serverOf(a, sidA);
      assert(after.z < WALL.z - 0.12 - R + 0.01, `A crossed toward the wall: z ${after.z.toFixed(3)} (wall face ${WALL.z - 0.12})`);
      assert(Math.abs(after.x - WALL.x) < 1.2, `A slid past the wall end: x ${after.x}`);
      const local = (await snap(a)).local;
      assert(local.z < WALL.z, `A's client is past the wall: ${JSON.stringify(local)}`);
      return `A at z ${before.z.toFixed(2)} (wall face ${(WALL.z - 0.12).toFixed(2)}; body ${face.toFixed(2)} m from it), after Space z ${after.z.toFixed(2)}: still on A's side`;
    });

    await check('5. Indoors: B (phone) double-taps a table under a wall menu board and lands on it (the menu does not open); a single tap there afterwards stays in the room; A presses Space facing a crate in the room and lands on it', async () => {
      // A out of the way of the room's south wall (check 4 left A by the yard wall, on its line).
      await hopToward(a, { x: -12.5, z: -3 }, 0.6, 150_000);
      await sleep(500);
      const ids = await placeAll(tokenA, [...ROOM_WALLS, ROOM_BOARD, ROOM_TABLE]).catch(async (e) => {
        const q = await snap(a);
        throw new Error(`${e.message}; players ${JSON.stringify(q.players.map((p) => [p.id === sidA ? 'A' : p.id === sidB ? 'B' : p.id, +p.x.toFixed(2), +p.z.toFixed(2)]))}`);
      });
      const boardId = ids[ROOM_WALLS.length];
      const roomTableId = ids[ROOM_WALLS.length + 1];
      await waitSnap(b, (q) => q.build.pieces?.some((p) => p.id === roomTableId), 'B sees the room', 20_000);
      const rt = (await snap(b)).build.pieces.find((p) => p.id === roomTableId);
      const rtTop = rt.y + PIECES.table.h;
      const menuPanel = async () => ((await snap(b)).ui?.panel ?? null) === 'menu' || !!(await b.$('[data-testid=panel-menu]'));
      // B in through the doorway, south of the table.
      await hopToward(b, ROOM_DOOR_OUT, 0.8, 180_000);
      await hopToward(b, ROOM_DOOR_IN, 0.6, 120_000);
      let up = null;
      let lastTwo = [];
      const tries = [];
      for (let attempt = 0; attempt < 3 && !up; attempt++) {
        await hopToward(b, ROOM_B, 0.4, 120_000).catch((e) => {
          throw new Error(`${e.message}; jump ${JSON.stringify(tries)}`);
        });
        if (await menuPanel()) await b.locator('[data-testid=sheet-close]').first().tap().catch(() => undefined);
        await sleep(900);
        assert(inRoom((await snap(b)).local), `B is not in the room: ${JSON.stringify((await snap(b)).local)}`);
        // A point on the table top where neither tap picks anything (the board's pick spot is low, in
        // front of its wall, near the table): prefer one that indoorClick resolves to the board, so the
        // deferred indoor use is what the jump must cancel.
        let sp = null;
        let resolves = null;
        const looked = [];
        for (const [fx, fz] of [[0, 0.3], [0.3, 0.3], [-0.3, 0.3], [0, 0.1], [0.5, 0.3], [-0.5, 0.3], [0.3, 0], [-0.3, 0], [0, 0]]) {
          const q = await query(b, 'worldToScreen', rt.x + fx, rt.z + fz, rtTop);
          if (!q || !(await onCanvas(b, q.x, q.y)) || !(await onCanvas(b, q.x + 3, q.y + 2))) continue;
          if ((await query(b, 'pick', q.x, q.y, 'touch')) || (await query(b, 'pick', q.x + 3, q.y + 2, 'touch'))) {
            looked.push(`(${fx},${fz}) picks`);
            continue;
          }
          const res = await query(b, 'indoorClick', q.x, q.y);
          looked.push(`(${fx},${fz}) ${res?.kind ?? 'null'}`);
          if (!sp || (res?.kind === 'interact' && resolves?.kind !== 'interact')) {
            sp = q;
            resolves = res;
          }
          if (resolves?.kind === 'interact') break;
        }
        assert(sp, `no point on the table top is free of picks: ${looked.join('; ')}`);
        const from = (await snap(b)).local;
        // The two taps' pointer event times as the page saw them (the double-tap rule reads these).
        await b.evaluate(() => {
          const log = (window.__qaTaps = []);
          for (const type of ['pointerdown', 'pointerup']) document.addEventListener(type, (e) => log.push({ type, t: Math.round(e.timeStamp), seen: Math.round(performance.now()) }), { capture: true });
        });
        await touchDoubleTap(b, sp.x, sp.y, { dx: 3, dy: 2, hold: 60, gap: 120 });
        const events = await b.evaluate(() => window.__qaTaps.splice(0));
        const ups = events.filter((e) => e.type === 'pointerup');
        const downs = events.filter((e) => e.type === 'pointerdown');
        const gap = ups[0] && downs[1] ? downs[1].t - ups[0].t : null;
        up = await waitServer(b, sidB, (p) => Math.abs(p.y - rtTop) < 0.02, 'B on the room table (server y)', 8_000).catch(() => null);
        await sleep(900); // past the double-tap window: a use the jump failed to cancel would have opened by now
        const q = await snap(b);
        lastTwo = q.taps.slice(-2);
        const opened = await menuPanel();
        tries.push({ from: { x: +from.x.toFixed(2), z: +from.z.toFixed(2) }, gapMs: gap, events: events.map((e) => `${e.type[7]}${e.t}/${e.seen}`).join(' '), indoorClick: resolves, looked: looked.join('; '), taps: lastTwo.map((t) => `${t.route}:${t.ok}`), up: !!up, menuOpened: opened });
        if (up) assert(!opened, `B jumped onto the table but the menu opened too: ${JSON.stringify(tries)}`);
        if (!up) {
          if (opened) await b.locator('[data-testid=sheet-close]').first().tap().catch(() => undefined);
          await sleep(1000);
        }
      }
      assert(up, `B never landed on the room's table: ${JSON.stringify(tries)}`);
      assert(lastTwo.length === 2 && lastTwo[1].route === 'jump' && lastTwo[1].ok, `taps: ${JSON.stringify(lastTwo)}`);
      const fp = footprintOf(ROOM_TABLE);
      assert(up.x >= fp.minX && up.x <= fp.maxX && up.z >= fp.minZ && up.z <= fp.maxZ, `B at (${up.x}, ${up.z}) is not over the table`);
      await waitSnap(b, (q) => q.jump.perch === roomTableId && !q.jump.jumping, 'B perched on the room table (client)', 10_000);
      await shot(b, 'jump-indoor-table-phone');
      // Down again (a tap on the floor by the doorway), then ONE tap on the table's body: whatever it
      // resolves to, it must not take B outside; when it resolves to the board, the menu opens after the wait.
      // Off the table by a tap on the room's floor (as check 3 walks off outdoors).
      const offTries = [];
      for (let i = 0; i < 3 && (await snap(b)).jump.perch; i++) {
        await sleep(700);
        const fp0 = await query(b, 'worldToScreen', ROOM_B.x - 0.6 * i, ROOM_B.z + 0.2 * i);
        const how = { pick: await query(b, 'pick', fp0.x, fp0.y, 'touch'), indoorClick: await query(b, 'indoorClick', fp0.x, fp0.y), storey: await query(b, 'storeyFromScreen', fp0.x, fp0.y) };
        await b.touchscreen.tap(fp0.x, fp0.y);
        await sleep(400);
        const q = await snap(b);
        offTries.push({ ...how, tap: q.taps.at(-1), path: q.motion?.path?.goal ?? null });
        await waitSnap(b, (x) => !x.jump.perch, 'B off the table', 6_000).catch(() => null);
        offTries.at(-1).off = !(await snap(b)).jump.perch;
      }
      // Cycle 07 QA D4: the first tap, on the floor just in front of the table (ROOM_B), walks B down to that spot.
      const firstOff = offTries[0];
      const firstGoalOk = !!firstOff && (!firstOff.path || Math.hypot(firstOff.path.x - ROOM_B.x, firstOff.path.z - ROOM_B.z) < 0.6);
      const d4 = firstOff?.off && firstOff.indoorClick?.kind !== 'stay' && firstGoalOk ? null : firstOff;
      let stuckOnTop = null;
      if ((await snap(b)).jump.perch) {
        stuckOnTop = offTries;
        // Down another way (a hop: Space works on the phone page's keyboard too), to finish the check.
        await b.keyboard.press('Space');
        await waitSnap(b, (q) => !q.jump.perch && !q.jump.jumping, 'B off the table (hop)', 15_000);
      }
      await hopToward(b, ROOM_B, 0.5, 120_000);
      await sleep(900);
      const body = await query(b, 'worldToScreen', rt.x + 0.4, rt.z + 0.45, rt.y + 0.4);
      assert(body && (await onCanvas(b, body.x, body.y)), 'the table body is not on screen');
      const bodyPick = await query(b, 'pick', body.x, body.y, 'touch');
      const single = bodyPick ? { pick: bodyPick } : await query(b, 'indoorClick', body.x, body.y);
      await b.touchscreen.tap(body.x, body.y);
      await sleep(200);
      const early = await menuPanel();
      await sleep(1800);
      const late = await menuPanel();
      const afterSingle = (await snap(b)).local;
      assert(inRoom(afterSingle), `a single tap on the table took B out of the room: ${JSON.stringify(afterSingle)} (resolved ${JSON.stringify(single)})`);
      if (single?.kind === 'interact' && single.id === `bp:${boardId}`) assert(late, `the tap resolved to the board but no menu opened (${JSON.stringify(single)})`);
      if (late) await b.locator('[data-testid=sheet-close]').first().tap().catch(() => undefined);
      // A (desktop): in through the doorway; Space facing a crate placed ahead of A in the room.
      await hopToward(a, ROOM_DOOR_OUT, 0.8, 180_000);
      await hopToward(a, ROOM_DOOR_IN, 0.6, 120_000);
      await hopToward(a, { x: ROOM.x0 + 1.1, z: ROOM.z0 + 2.4 }, 0.4, 120_000);
      await sleep(800);
      const sa = await snap(a);
      assert(inRoom(sa.local), `A is not in the room: ${JSON.stringify(sa.local)}`);
      const c = crateFor(sa.local);
      assert(c && inRoom({ x: c.x, z: c.z }), `no crate spot ahead of A in the room: ${JSON.stringify({ local: sa.local, c })}`);
      const [crateId] = await placeAll(tokenA, [{ kind: 'crate', x: c.x, z: c.z, rot: 0, level: 0, variant: PIECES.crate.variants[0].id }]);
      await waitSnap(a, (q) => q.build.pieces?.some((p) => p.id === crateId), 'A sees the room crate', 20_000);
      const crate = (await snap(a)).build.pieces.find((p) => p.id === crateId);
      const top = crate.y + PIECES.crate.h;
      await a.keyboard.press('Space');
      const onCrate = await waitServer(a, sidA, (p) => Math.abs(p.y - top) < 0.02, 'A on the room crate (server y)');
      const cfp = footprintOf(crate);
      assert(onCrate.x >= cfp.minX && onCrate.x <= cfp.maxX && onCrate.z >= cfp.minZ && onCrate.z <= cfp.maxZ, `A at (${onCrate.x}, ${onCrate.z}) is not over the crate`);
      await waitSnap(b, (q) => {
        const r = seen(q, sidA);
        return r && r.renderY !== null && Math.abs(r.renderY - top) < 0.1;
      }, 'B draws A on the room crate', 15_000);
      await shot(a, 'jump-indoor-crate-desktop');
      assert(!stuckOnTop, `indoors, a tap on the room's floor does not walk B off the table: ${JSON.stringify(stuckOnTop)}`);
      assert(!d4, `indoors, on the table, a tap on the floor just in front of it (${ROOM_B.x}, ${ROOM_B.z}) did not walk B down to it: ${JSON.stringify(d4)}`);
      return `${tries.length} double-tap(s) ${JSON.stringify(tries)}; B on the table y ${up.y.toFixed(2)} (top ${rtTop.toFixed(2)}), no menu; off the table by ${offTries.length} floor tap(s) ${JSON.stringify(offTries.map((t) => [t.indoorClick?.kind ?? null, t.tap?.route, t.tap?.ok, t.path]))}; single tap on the table body resolved ${JSON.stringify(single)}: menu open after 200 ms ${early}, after 2 s ${late}, B still in the room at (${afterSingle.x.toFixed(2)}, ${afterSingle.z.toFixed(2)}); A on crate ${crateId} at (${c.x}, ${c.z}) y ${onCrate.y.toFixed(2)}`;
    });

    await check('6. Zero console errors on both pages', async () => {
      assert(pageErrors.length === 0, `console errors: ${pageErrors.slice(0, 5).join(' | ')}`);
      return '0 console errors';
    });
  }
} catch (err) {
  console.error('[jump] fatal', err);
  if (pageErrors.length) console.error('[jump] page errors:', pageErrors.slice(0, 5).join(' | '));
  results.push({ name: 'fatal', ok: false });
  out.add('fatal', false, String(err?.message ?? err));
} finally {
  await browser?.close().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
console.log(`[jump] ${results.length - failed.length}/${results.length} passed${failed.length ? `; failed: ${failed.map((f) => f.name.split('.')[0]).join(', ')}` : ''}`);
process.exit(failed.length ? 1 : 0);
