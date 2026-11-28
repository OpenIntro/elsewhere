#!/usr/bin/env node
/**
 * Drag to build: wall runs and floor rectangles — two real browsers against a production server.
 *
 *   npm run build && npm run e2e:drag
 *
 * Own production server (port $DRAG_PORT or 2677, fresh temp DATA_DIR unless $DRAG_DATA_DIR, default
 * server settings: the build bucket is 8 burst / 2 per second). Desktop A (mouse), phone B (Pixel 7,
 * touch). "The server holds" is read from a fresh protocol client's join snapshot (the server's pieces).
 *
 * Checks (named):
 *  1. A (Line) drags a 4 m wall run and (Area) a 2 x 2 floor rectangle: the server holds exactly those
 *     six pieces; B sees them
 *  2. B (touch, Line) drags a fence run of 5 on a slope and taps Place: all five on the ground storey,
 *     the same on both clients (the camera did not pan)
 *  3. A drags a 16-cell area with 3 blocked cells (two floors of another style in the way, one cell too
 *     steep once the floor's level is set): 13 placed, the 3 stay red with their reasons
 *  4. Single mode: a desktop drag still pans the camera (nothing planned or sent) and a click still
 *     places exactly one piece
 *  5. Undo removes the single piece, then A's last drag (13 floors, one step) on both clients; zero
 *     console / page errors
 *
 * Env: DRAG_PORT, DRAG_DATA_DIR, DRAG_SHOTS (screenshot dir), DRAG_VERBOSE=1.
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { CONFIG, PIECES, PIECE_KINDS, ROOM_NAME, groundHeight } from '@elsewhere/shared';
import { assert, cameraSettled, choosePiece, hopToward, onCanvas, openBuild, closeBuild, placeHere, press, query, rotateTo, sleep, snap, waitSnap, zoomOut } from './lib/browser.mjs';
import { touchDrag } from './lib/phone.mjs';
import { resultFile } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { ROOT, createServer } from './lib/server.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.DRAG_PORT ?? 2677);
const BASE = `http://localhost:${PORT}`;
const DATA_DIR = process.env.DRAG_DATA_DIR ?? mkdtempSync(path.join(tmpdir(), 'elsewhere-drag-'));
const SHOTS = process.env.DRAG_SHOTS ? path.resolve(ROOT, process.env.DRAG_SHOTS) : null;
const log = (...a) => console.log('[drag]', ...a);

/**
 * Sites (scanned with the shared predicate, placing in drag order): a little house corner on open land,
 * a 0.8 m slope for the fence run, and an 8 x 8 m patch where, once its first floor has set the level,
 * the far corner cell is too steep.
 */
const HOUSE = { x: 18, z: -28 };
const HOUSE_STAND = { x: 19, z: -21 };
const FENCE = { x: 14, z: 4 };
const FENCE_STAND = { x: 18, z: 8 };
const AREA = { x: 25, z: -33 };
const AREA_STAND = { x: 28, z: -26 };
const BLOCKERS = [
  { x: 27, z: -31 },
  { x: 29, z: -29 },
];
const STEEP_CELL = { x: 31, z: -33 };
const SINGLE = { kind: 'wall', x: 17, z: -25, rot: 1 };

const results = [];
const pageErrors = [];
const resultOut = resultFile('drag', () => pageErrors);
let a = null;
let b = null;
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    resultOut.add(name, true, detail ?? '');
    console.log(`[drag] PASS ${name}${detail ? ` — ${detail}` : ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  } catch (err) {
    results.push({ name, ok: false });
    resultOut.add(name, false, String(err?.message ?? err));
    console.log(`[drag] FAIL ${name} — ${String(err?.message ?? err)}`);
    for (const [l, p] of [['A', a], ['B', b]]) if (p) await shot(p, `fail-${name.split('.')[0]}-${l}`);
  }
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 80 }).catch(() => undefined);
}
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label}: pageerror ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(`${label}: ${m.text()}`);
  });
}
const LOW = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;

/** The server's pieces: a fresh protocol client's join snapshot (wire rows decoded). */
async function serverPieces() {
  const room = await new Client(BASE).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, name: 'Observer' });
  const rows = [];
  let done = false;
  room.onMessage('build_snapshot', (s) => {
    if (s.reset) rows.length = 0;
    for (const w of s.pieces) {
      const kind = PIECE_KINDS[w[1]];
      rows.push({ id: w[0], kind, variant: PIECES[kind].variants[w[2]]?.id, x: w[3] / 2, z: w[4] / 2, rot: w[5], level: w[6], y: w[7] / 100, owner: s.owners[w[8]]?.[0] });
    }
    if (s.done) done = true;
  });
  room.onMessage('*', () => undefined);
  const t0 = Date.now();
  while (!done && Date.now() - t0 < 20_000) await sleep(100);
  await room.leave().catch(() => undefined);
  assert(done, 'observer got no build snapshot');
  return rows;
}

const drag = async (page) => (await snap(page))?.buildDrag ?? null;
const key = (p) => `${p.kind}@${p.x},${p.z}`;

/** Screen point of a world point (ground height) on the canvas, or a clear error. */
async function screenAt(page, x, z, y) {
  const p = await query(page, 'worldToScreen', x, z, y ?? groundHeight(x, z));
  const vp = page.viewportSize();
  assert(p && p.x > 8 && p.y > 8 && p.x < vp.width - 8 && p.y < vp.height - 8, `(${x}, ${z}) off screen: ${JSON.stringify(p)}`);
  assert(await onCanvas(page, p.x, p.y), `UI covers (${x}, ${z}) at ${Math.round(p.x)},${Math.round(p.y)}`);
  return p;
}

/** Desktop press-drag-release between two world points (mouse, left button). */
async function mouseDrag(page, from, to) {
  await cameraSettled(page);
  const p = await screenAt(page, from.x, from.z);
  const q = await screenAt(page, to.x, to.z);
  await page.mouse.move(p.x, p.y, { steps: 2 });
  await page.mouse.down();
  for (let k = 1; k <= 10; k++) {
    await page.mouse.move(p.x + ((q.x - p.x) * k) / 10, p.y + ((q.y - p.y) * k) / 10);
    await sleep(25);
  }
  const mid = await drag(page);
  if (mid) mid.statusText = ((await page.textContent('[data-testid=build-status]')) ?? '').trim();
  await page.mouse.up();
  return mid;
}

/** Wait for the drag on A / B to finish going in. */
async function dragDone(page, label, timeout = 40_000) {
  const s = await waitSnap(page, (q) => q.buildDrag?.queue.phase !== 'running' && q.buildDrag?.view?.phase === 'done', `${label}: drag done`, timeout);
  return s.buildDrag;
}

async function setMode(page, m) {
  await press(page, `[data-testid=build-drag-${m}]`);
  await waitSnap(page, (s) => s.buildDrag?.mode === m, `drag mode ${m}`, 10_000);
}

const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'drag' });
const server = createServer({ port: PORT, dataDir: DATA_DIR, label: 'drag', verbose: !!process.env.DRAG_VERBOSE });
let profileA = '';
let areaIds = [];
let singleId = '';
try {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  log(`data dir ${DATA_DIR}; server ${BASE}`);
  await server.start();
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctxA.addInitScript(LOW);
  a = await ctxA.newPage();
  watch(a, 'A(desktop)');
  const ctxB = await browser.newContext({ ...devices['Pixel 7'] });
  await ctxB.addInitScript(LOW);
  b = await ctxB.newPage();
  b.__touch = true;
  watch(b, 'B(phone)');
  for (const p of [a, b]) {
    await p.goto(`${BASE}/?autojoin=1`);
    await waitSnap(p, (s) => s.local?.ready && s.navReady && s.build?.synced, 'joined', 120_000);
  }

  await check('1. A (Line) drags a 4 m wall run and (Area) a 2 x 2 floor rectangle; the server holds exactly those; B sees them', async () => {
    await hopToward(a, HOUSE_STAND, 1.0, 240_000);
    await openBuild(a);
    await zoomOut(a, 1);
    await choosePiece(a, 'wall', { category: 'structure' });
    await rotateTo(a, 0);
    await setMode(a, 'line');
    const before = await serverPieces();
    const s0 = await snap(a);
    const okBefore = s0.build.stats.results.ok;
    const mineBefore = s0.build.mine;
    const mid = await mouseDrag(a, HOUSE, { x: HOUSE.x + 2, z: HOUSE.z });
    assert(mid?.view?.phase === 'planning' && mid.view.cells.length === 2 && mid.view.cells.every((c) => c.ok), `wall plan while dragging: ${JSON.stringify(mid?.view)}`);
    assert(mid.ghosts.cells === 2 && mid.ghosts.visible, `drag ghosts ${JSON.stringify(mid.ghosts)}`);
    const status = mid.statusText;
    assert(/^2 walls · release to build$/.test(status), `status while dragging "${status}"`);
    const d1 = await dragDone(a, 'walls');
    assert(d1.queue.done === 2 && d1.queue.refused === 0, `walls: ${d1.queue.text}`);
    await setMode(a, 'area');
    await choosePiece(a, 'floor', { category: 'structure' });
    await setMode(a, 'area');
    await mouseDrag(a, { x: HOUSE.x, z: HOUSE.z + 2 }, { x: HOUSE.x + 2, z: HOUSE.z + 4 });
    const d2 = await dragDone(a, 'floors');
    assert(d2.queue.done === 4 && d2.queue.refused === 0, `floors: ${d2.queue.text}`);
    const want = [
      { kind: 'wall', x: 18, z: -28 },
      { kind: 'wall', x: 20, z: -28 },
      { kind: 'floor', x: 18, z: -26 },
      { kind: 'floor', x: 20, z: -26 },
      { kind: 'floor', x: 18, z: -24 },
      { kind: 'floor', x: 20, z: -24 },
    ].map(key);
    const after = await serverPieces();
    const ids0 = new Set(before.map((p) => p.id));
    const added = after.filter((p) => !ids0.has(p.id));
    assert(JSON.stringify(added.map(key).sort()) === JSON.stringify([...want].sort()), `server added ${JSON.stringify(added.map(key))}`);
    profileA = added[0]?.owner ?? '';
    assert(added.every((p) => p.owner === profileA && p.level === 0), 'owner / level');
    const sA = await snap(a);
    assert(sA.build.stats.results.ok === okBefore + 6 && sA.build.mine === mineBefore + 6, `A got ${sA.build.stats.results.ok - okBefore} ok results, ${sA.build.mine - mineBefore} new pieces of its own`);
    await waitSnap(b, (s) => added.every((p) => s.build.pieces.some((q) => q.id === p.id && q.x === p.x && q.z === p.z && q.y === p.y)), 'B sees the six', 20_000);
    await shot(a, 'drag-1-house');
    return `status while dragging "${status}"; server added ${added.length} (${[...new Set(added.map((p) => p.y))].join('/')} m); A ${d1.queue.text} + ${d2.queue.text}; B sees all`;
  });

  await check('2. B (touch, Line) drags a fence run of 5 on a slope: all five on one level on both clients', async () => {
    await hopToward(b, FENCE_STAND, 1.0, 240_000);
    if (!(await b.$('[data-testid=build-dock]'))) await press(b, '[data-testid=nav-build]');
    await waitSnap(b, (s) => s.build?.synced && s.build.mode !== 'off', 'B build mode', 30_000);
    await choosePiece(b, 'fence', { category: PIECES.fence.category });
    await rotateTo(b, 0);
    await setMode(b, 'line');
    await zoomOut(b, 2);
    await cameraSettled(b);
    const end = { x: FENCE.x + 8, z: FENCE.z };
    const p = await screenAt(b, FENCE.x, FENCE.z);
    const q = await screenAt(b, end.x, end.z);
    const cam0 = (await snap(b)).camera;
    await touchDrag(b, p.x, p.y, q.x - p.x, q.y - p.y, 10);
    const pend = await waitSnap(b, (s) => s.buildDrag?.view?.phase === 'pending', 'B: plan waits for Place', 10_000);
    const cam1 = pend.camera;
    assert(Math.hypot(cam1.focus.x - cam0.focus.x, cam1.focus.z - cam0.focus.z) < 0.05 && cam1.free === cam0.free, `camera moved: ${JSON.stringify(cam0.focus)} → ${JSON.stringify(cam1.focus)}`);
    const plan = pend.buildDrag.view;
    assert(plan.cells.length === 5 && plan.cells.every((c) => c.ok && c.level === 0), `B plan ${JSON.stringify(plan.cells)}`);
    const status = (await b.textContent('[data-testid=build-status]')) ?? '';
    assert(/5 fences/.test(status), `B status "${status}"`);
    await shot(b, 'drag-2-fence-plan');
    await press(b, '[data-testid=build-place]');
    const d = await dragDone(b, 'B fences');
    assert(d.queue.done === 5, `B: ${d.queue.text}`);
    const sb = await snap(b);
    const fences = sb.build.pieces.filter((x) => x.kind === 'fence' && x.z === FENCE.z && x.x >= FENCE.x && x.x <= end.x);
    assert(fences.length === 5 && fences.every((f) => f.level === 0), `B fences ${JSON.stringify(fences)}`);
    await waitSnap(a, (s) => fences.every((f) => s.build.pieces.some((x) => x.id === f.id && x.level === f.level && x.y === f.y)), 'A sees the same five', 20_000);
    const ys = fences.map((f) => f.y);
    if (!(await b.$('[data-testid=build-done]'))) throw new Error('no Done');
    await press(b, '[data-testid=build-done]');
    return `5 fences, level 0 on both, y ${Math.min(...ys)}–${Math.max(...ys)} m (follows the slope); camera still; "${status.trim()}"`;
  });

  await check('3. A drags a 16-cell area with 3 blocked cells: 13 placed, the 3 show their reasons', async () => {
    await setMode(a, 'single');
    await closeBuild(a);
    await hopToward(a, AREA_STAND, 0.8, 240_000);
    await openBuild(a);
    // Two floors of another style in the way (Single mode, one click each).
    const other = PIECES.floor.variants[1].id;
    await choosePiece(a, 'floor', { category: 'structure', variant: other });
    for (const c of BLOCKERS) await placeHere(a, c.x, c.z, undefined, { level: 0 });
    await choosePiece(a, 'floor', { category: 'structure', variant: PIECES.floor.variants[0].id });
    await setMode(a, 'area');
    const before = new Set((await serverPieces()).map((p) => p.id));
    const mid = await mouseDrag(a, AREA, { x: AREA.x + 6, z: AREA.z + 6 });
    assert(mid?.view?.cells.length === 16, `plan of ${mid?.view?.cells.length}`);
    const red = mid.view.cells.filter((c) => !c.ok).map((c) => `${c.x},${c.z}`);
    assert(JSON.stringify(red.sort()) === JSON.stringify(BLOCKERS.map((c) => `${c.x},${c.z}`).sort()), `red while planning: ${red}`);
    const d = await dragDone(a, 'area', 60_000);
    assert(d.queue.done === 13 && d.queue.refused === 3, `area: ${d.queue.text}`);
    const refused = d.view.cells.filter((c) => c.state === 'refused');
    const why = Object.fromEntries(refused.map((c) => [`${c.x},${c.z}`, c.message]));
    for (const c of BLOCKERS) assert(why[`${c.x},${c.z}`] === 'Overlaps another piece', `reason at ${c.x},${c.z}: ${why[`${c.x},${c.z}`]}`);
    assert(/^Too steep here/.test(why[`${STEEP_CELL.x},${STEEP_CELL.z}`] ?? ''), `steep cell: ${JSON.stringify(why)}`);
    const status = (await a.textContent('[data-testid=build-status]')) ?? '';
    assert(status.includes('13 placed, 3 refused'), `status "${status}"`);
    assert(d.ghosts.cells === 3, `ghosts left ${JSON.stringify(d.ghosts)}`);
    // Hovering a red cell says why.
    const sp = await screenAt(a, STEEP_CELL.x, STEEP_CELL.z);
    await a.mouse.move(sp.x, sp.y, { steps: 3 });
    await waitSnap(a, (s) => /^Too steep/.test(s.buildDrag?.hover ?? ''), 'hover reason', 10_000);
    const hoverText = (await a.textContent('[data-testid=build-status]')) ?? '';
    assert(/Too steep here/.test(hoverText), `hover status "${hoverText}"`);
    await shot(a, 'drag-3-area-refused');
    const after = await serverPieces();
    const added = after.filter((p) => !before.has(p.id));
    assert(added.length === 13 && added.every((p) => p.kind === 'floor' && p.owner === profileA), `server added ${added.length}`);
    assert(new Set(added.map((p) => p.y)).size === 1, `levels ${[...new Set(added.map((p) => p.y))]}`);
    areaIds = added.map((p) => p.id);
    await waitSnap(b, (s) => areaIds.every((id) => s.build.pieces.some((q) => q.id === id)), 'B sees the 13', 20_000);
    return `server +13 floors at one level (${added[0].y} m); refused: ${Object.entries(why).map(([k, v]) => `${k} "${v}"`).join('; ')}; hover "${hoverText.trim()}"`;
  });

  await check('4. Single mode: a desktop drag still pans the camera and a click still places one piece', async () => {
    await setMode(a, 'single');
    await closeBuild(a);
    await hopToward(a, HOUSE_STAND, 1.0, 240_000);
    await openBuild(a);
    await choosePiece(a, 'wall', { category: 'structure' });
    await setMode(a, 'single');
    await cameraSettled(a);
    const s0 = await snap(a);
    const okBefore = s0.build.stats.results.ok;
    const vp = a.viewportSize();
    const x0 = vp.width * 0.62;
    const y0 = vp.height * 0.3;
    assert(await onCanvas(a, x0, y0), 'drag start not on the canvas');
    await a.mouse.move(x0, y0);
    await a.mouse.down();
    for (let k = 1; k <= 10; k++) {
      await a.mouse.move(x0 - k * 12, y0 + k * 6);
      await sleep(25);
    }
    await a.mouse.up();
    await sleep(600);
    const s1 = await snap(a);
    const moved = Math.hypot(s1.camera.focus.x - s0.camera.focus.x, s1.camera.focus.z - s0.camera.focus.z);
    assert(s1.camera.free && moved > 1, `camera did not pan: free ${s1.camera.free}, moved ${moved.toFixed(2)} m`);
    assert(s1.buildDrag.view === null && s1.build.stats.results.ok === okBefore && s1.build.pending === 0, 'the drag planned or sent something');
    await rotateTo(a, SINGLE.rot);
    const piece = await placeHere(a, SINGLE.x, SINGLE.z, undefined, { level: 0 });
    assert(piece.kind === 'wall' && piece.x === SINGLE.x && piece.z === SINGLE.z && piece.rot % 2 === 1, `placed ${JSON.stringify(piece)}`);
    singleId = piece.id;
    const s2 = await snap(a);
    assert(s2.build.stats.results.ok === okBefore + 1, `${s2.build.stats.results.ok - okBefore} placements`);
    await waitSnap(b, (s) => s.build.pieces.some((q) => q.id === singleId), 'B sees the wall', 20_000);
    return `drag panned the free camera ${moved.toFixed(1)} m, nothing sent; one click → wall ${piece.id} at (${piece.x}, ${piece.z})`;
  });

  await check('5. Undo removes A’s last drag on both clients; zero console errors', async () => {
    assert(areaIds.length === 13 && singleId, 'nothing to undo');
    const keep = (await serverPieces()).filter((p) => !areaIds.includes(p.id) && p.id !== singleId).map((p) => p.id);
    // First Undo: the single wall placed after the drag.
    await press(a, '[data-testid=build-undo]');
    for (const p of [a, b]) await waitSnap(p, (s) => !s.build.pieces.some((q) => q.id === singleId), 'single wall gone', 20_000);
    const mid = await snap(a);
    assert(areaIds.every((id) => mid.build.pieces.some((q) => q.id === id)), 'the first Undo took drag pieces too');
    // Second Undo: the whole 13-floor drag, in one step.
    await press(a, '[data-testid=build-undo]');
    const d = await waitSnap(a, (s) => s.buildDrag?.queue.op === 'remove' && s.buildDrag.queue.phase === 'done', 'undo done', 60_000);
    assert(d.buildDrag.queue.done === 13, `undo: ${d.buildDrag.queue.text}`);
    for (const p of [a, b]) await waitSnap(p, (s) => areaIds.every((id) => !s.build.pieces.some((q) => q.id === id)), 'drag gone', 20_000);
    const server = await serverPieces();
    assert(areaIds.every((id) => !server.some((p) => p.id === id)), 'server still holds drag pieces');
    assert(keep.every((id) => server.some((p) => p.id === id)), 'Undo removed other pieces');
    const status = (await a.textContent('[data-testid=build-status]')) ?? '';
    await sleep(500);
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return `Undo 1: the wall; Undo 2: "${status.trim()}" (13 removes, top-down); ${keep.length} other pieces kept; no console errors`;
  });
} catch (err) {
  results.push({ name: 'script', ok: false });
  resultOut.add('script', false, String(err?.stack ?? err));
  console.log(`[drag] FAIL script — ${String(err?.stack ?? err)}`);
} finally {
  await browser.close().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
console.log(`[drag] ${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
