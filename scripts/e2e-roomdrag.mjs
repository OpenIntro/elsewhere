#!/usr/bin/env node
/**
 * Room drag and "Floor this room" (cycle 05 Brief RD) — two real browsers against a production server.
 *
 *   npm run build && npm run e2e:roomdrag
 *
 * Own production server (port $ROOMDRAG_PORT or 2693, fresh temp DATA_DIR unless $ROOMDRAG_DATA_DIR,
 * default server settings: the build bucket is 8 burst / 2 per second). Desktop A (mouse), phone B
 * (Pixel 7, touch). "The server holds" is read from a fresh protocol client's join snapshot.
 *
 * Checks (named):
 *  1. A (Room mode, flat ground) drags one 4 x 4 room: the server holds 7 walls + 1 doorway (A's, one
 *     undo step); B sees them
 *  2. B (touch, Room mode) drags a 4 x 4 room on a 0.56 m slope and taps Place: all pieces on one level,
 *     the floors placed; A walks in up the door steps and stands on the boards (server position inside)
 *  3. A, in an older floorless propped hut (built wall by wall, cycle 04 style), taps Floor this room:
 *     the floors appear on both clients at the hut's level, A stands on the boards; zero console errors
 *
 * Env: ROOMDRAG_PORT, ROOMDRAG_DATA_DIR, ROOMDRAG_SHOTS (screenshot dir), ROOMDRAG_VERBOSE=1,
 *      CLIENT_DIST (serve another client build).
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
const PORT = Number(process.env.ROOMDRAG_PORT ?? 2693);
const BASE = `http://localhost:${PORT}`;
const DATA_DIR = process.env.ROOMDRAG_DATA_DIR ?? mkdtempSync(path.join(tmpdir(), 'elsewhere-roomdrag-'));
const SHOTS = process.env.ROOMDRAG_SHOTS ? path.resolve(ROOT, process.env.ROOMDRAG_SHOTS) : null;
const log = (...a) => console.log('[roomdrag]', ...a);

/**
 * Sites (scanned with the shared predicate and the room planner, client/test/roomDrag.test.ts uses the
 * same kind): a 4 x 4 room on near-flat open land (no wall propped: no floors), a 4 x 4 room on a
 * 0.56 m slope (propped: floors come), and a 4 x 4 hut on a 0.3 m slope, more than 4.5 m (HOUSE_LINK)
 * from A's other room so its level is its own.
 */
const FLAT = { x: 23, z: -28 };
const FLAT_STAND = { x: 25, z: -21.5 };
const SLOPE = { x: 24, z: -34 };
const SLOPE_STAND = { x: 31, z: -30 };
const HUT = { x: 16, z: -43 };
const HUT_STAND = { x: 18, z: -37 };

const results = [];
const pageErrors = [];
const resultOut = resultFile('roomdrag', () => pageErrors);
let a = null;
let b = null;
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    resultOut.add(name, true, detail ?? '');
    console.log(`[roomdrag] PASS ${name}${detail ? ` — ${detail}` : ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  } catch (err) {
    results.push({ name, ok: false });
    resultOut.add(name, false, String(err?.message ?? err));
    console.log(`[roomdrag] FAIL ${name} — ${String(err?.message ?? err)}`);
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
const count = (list) => Object.entries(list.reduce((m, p) => ((m[p.kind] = (m[p.kind] ?? 0) + 1), m), {})).map(([k, n]) => `${n} ${k}`).sort().join(', ');

/** Screen point of a world point (ground height) on the canvas, or a clear error. */
async function screenAt(page, x, z, y) {
  const p = await query(page, 'worldToScreen', x, z, y ?? groundHeight(x, z));
  const vp = page.viewportSize();
  assert(p && p.x > 8 && p.y > 8 && p.x < vp.width - 8 && p.y < vp.height - 8, `(${x}, ${z}) off screen: ${JSON.stringify(p)}`);
  assert(await onCanvas(page, p.x, p.y), `UI covers (${x}, ${z}) at ${Math.round(p.x)},${Math.round(p.y)}`);
  return p;
}

/** Desktop press-drag-release between two world points (mouse, left button); the plan as it was just before release. */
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

async function dragDone(page, label, timeout = 40_000) {
  const s = await waitSnap(page, (q) => q.buildDrag?.queue.phase !== 'running' && q.buildDrag?.view?.phase === 'done', `${label}: drag done`, timeout);
  return s.buildDrag;
}

async function setMode(page, m) {
  await press(page, `[data-testid=build-drag-${m}]`);
  await waitSnap(page, (s) => s.buildDrag?.mode === m, `drag mode ${m}`, 10_000);
}

/** Walk in through a doorway: to a point outside it, then inside the room (click / tap to move). */
async function walkIn(page, door, room) {
  const n = door.rot % 2 === 0 ? { x: 0, z: door.z <= room.z ? -1 : 1 } : { x: door.x <= room.x ? -1 : 1, z: 0 };
  await hopToward(page, { x: door.x + n.x * 2.4, z: door.z + n.z * 2.4 }, 0.9, 240_000);
  await hopToward(page, { x: room.x, z: room.z }, 0.5, 120_000);
}

const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'roomdrag' });
const server = createServer({ port: PORT, dataDir: DATA_DIR, label: 'roomdrag', verbose: !!process.env.ROOMDRAG_VERBOSE });
let profileA = '';
let profileB = '';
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

  await check('1. A (Room mode, flat ground) drags one room: the server holds 7 walls + 1 doorway; B sees them', async () => {
    await hopToward(a, FLAT_STAND, 1.0, 240_000);
    await openBuild(a);
    await zoomOut(a, 1);
    await choosePiece(a, 'wall', { category: 'structure' });
    await rotateTo(a, 0);
    await setMode(a, 'room');
    assert(await a.$('[data-testid=build-room-floors]:not(:checked)'), 'no (unchecked) Floors checkbox in Room mode');
    const before = await serverPieces();
    const s0 = await snap(a);
    const okBefore = s0.build.stats.results.ok;
    const end = { x: FLAT.x + 4, z: FLAT.z + 4 };
    const mid = await mouseDrag(a, FLAT, end);
    assert(mid?.view?.phase === 'planning' && mid.view.cells.length === 8 && mid.view.cells.every((c) => c.ok && c.level === 0), `room plan while dragging: ${JSON.stringify(mid?.view)}`);
    assert(mid.ghosts.cells === 8 && mid.ghosts.visible, `drag ghosts ${JSON.stringify(mid.ghosts)}`);
    const status = mid.statusText;
    assert(/^7 walls, 1 doorway · release to build$/.test(status), `status while dragging "${status}"`);
    const d = await dragDone(a, 'room');
    assert(d.queue.done === 8 && d.queue.refused === 0, `room: ${d.queue.text}`);
    const after = await serverPieces();
    const ids0 = new Set(before.map((p) => p.id));
    const added = after.filter((p) => !ids0.has(p.id));
    assert(count(added) === '1 doorway, 7 wall', `server added ${count(added)}: ${JSON.stringify(added)}`);
    profileA = added[0].owner;
    assert(added.every((p) => p.owner === profileA && p.level === 0), 'owner / level');
    const inRoom = (p) => p.x >= FLAT.x && p.x <= FLAT.x + 4 && p.z >= FLAT.z && p.z <= FLAT.z + 4 && (p.x === FLAT.x || p.x === FLAT.x + 4 || p.z === FLAT.z || p.z === FLAT.z + 4);
    assert(added.every(inRoom), `pieces off the outline: ${JSON.stringify(added)}`);
    assert(new Set(added.map((p) => `${p.x},${p.z}`)).size === 8, 'two pieces at one spot');
    const sA = await snap(a);
    assert(sA.build.stats.results.ok === okBefore + 8, `A got ${sA.build.stats.results.ok - okBefore} ok results`);
    // One undo step: the whole room is one drag group.
    const group = sA.buildDrag.groups.find((g) => g.length === 8);
    assert(group && added.every((p) => group.includes(p.id)), `drag groups ${JSON.stringify(sA.buildDrag.groups)}`);
    await waitSnap(b, (s) => added.every((p) => s.build.pieces.some((q) => q.id === p.id && q.x === p.x && q.z === p.z && q.y === p.y)), 'B sees the room', 20_000);
    await shot(a, 'roomdrag-1-room');
    await setMode(a, 'single');
    await closeBuild(a);
    const door = added.find((p) => p.kind === 'doorway');
    return `one drag: "${status}"; server +${count(added)} (y ${[...new Set(added.map((p) => p.y))].join('/')} m, doorway at ${door.x},${door.z}); one undo group of 8; B sees all`;
  });

  let slopeRoom = [];
  await check('2. B (touch) drags a room on a slope: one level, floors placed; A walks in up the steps onto the boards', async () => {
    await hopToward(b, SLOPE_STAND, 1.0, 300_000);
    if (!(await b.$('[data-testid=build-dock]'))) await press(b, '[data-testid=nav-build]');
    await waitSnap(b, (s) => s.build?.synced && s.build.mode !== 'off', 'B build mode', 30_000);
    await choosePiece(b, 'wall', { category: 'structure' });
    await rotateTo(b, 0);
    await setMode(b, 'room');
    await zoomOut(b, 2);
    await cameraSettled(b);
    const before = new Set((await serverPieces()).map((p) => p.id));
    const p = await screenAt(b, SLOPE.x, SLOPE.z);
    const q = await screenAt(b, SLOPE.x + 4, SLOPE.z + 4);
    await touchDrag(b, p.x, p.y, q.x - p.x, q.y - p.y, 10);
    const pend = await waitSnap(b, (s) => s.buildDrag?.view?.phase === 'pending', 'B: room waits for Place', 10_000);
    const plan = pend.buildDrag.view;
    const kinds = plan.cells.map((c) => c.kind ?? plan.kind);
    assert(plan.cells.length === 12 && plan.cells.every((c) => c.ok && c.level === 0), `B plan ${JSON.stringify(plan.cells)}`);
    assert(kinds.filter((k) => k === 'floor').length === 4 && kinds.filter((k) => k === 'doorway').length === 1, `B plan kinds ${kinds}`);
    assert(kinds.lastIndexOf('wall') < kinds.indexOf('floor') && kinds.indexOf('doorway') < kinds.indexOf('floor'), `walls before floors: ${kinds}`);
    assert(new Set(plan.cells.map((c) => c.y)).size === 1, `plan levels ${[...new Set(plan.cells.map((c) => c.y))]}`);
    const status = ((await b.textContent('[data-testid=build-status]')) ?? '').trim();
    assert(/^7 walls, 1 doorway, 4 floor tiles · tap Place to build$/.test(status), `B status "${status}"`);
    // Rotate moves the doorway to the next side (touch: no hover), and back after three more.
    const doorOf = (v) => v.cells.find((c) => (c.kind ?? v.kind) === 'doorway');
    const d0 = doorOf(plan);
    await press(b, '[data-testid=build-rotate]');
    const r1 = await waitSnap(b, (s) => s.buildDrag?.view?.phase === 'pending' && doorOf(s.buildDrag.view) && (doorOf(s.buildDrag.view).x !== d0.x || doorOf(s.buildDrag.view).z !== d0.z), 'B: Rotate moved the doorway', 10_000);
    const d1 = doorOf(r1.buildDrag.view);
    for (let i = 0; i < 3; i++) {
      const rot0 = (await snap(b)).build.rot;
      await press(b, '[data-testid=build-rotate]');
      await waitSnap(b, (s) => s.build.rot !== rot0, 'rotated', 10_000);
    }
    const back = await waitSnap(b, (s) => s.buildDrag?.view?.phase === 'pending' && doorOf(s.buildDrag.view)?.x === d0.x && doorOf(s.buildDrag.view)?.z === d0.z, 'B: doorway back on its side', 10_000);
    assert(back.buildDrag.view.cells.length === 12, 'plan lost cells on Rotate');
    await shot(b, 'roomdrag-2-plan');
    await press(b, '[data-testid=build-place]');
    const d = await dragDone(b, 'B room', 60_000);
    assert(d.queue.done === 12 && d.queue.refused === 0, `B: ${d.queue.text}`);
    const added = (await serverPieces()).filter((x) => !before.has(x.id));
    assert(count(added) === '1 doorway, 4 floor, 7 wall', `server added ${count(added)}`);
    profileB = added[0].owner;
    assert(added.every((x) => x.owner === profileB && x.level === 0), 'owner / level');
    const ys = new Set(added.map((x) => x.y));
    assert(ys.size === 1, `levels ${[...ys]}`);
    const level = added[0].y;
    const ground = added.map((x) => groundHeight(x.x, x.z));
    slopeRoom = added;
    await waitSnap(a, (s) => added.every((x) => s.build.pieces.some((y) => y.id === x.id && y.y === x.y)), 'A sees B’s room', 20_000);
    await press(b, '[data-testid=build-done]');
    // A walks in up the door steps and stands on the boards.
    const door = added.find((x) => x.kind === 'doorway');
    const centre = { x: SLOPE.x + 2.6, z: SLOPE.z + 2.4 };
    await walkIn(a, door, { x: SLOPE.x + 2, z: SLOPE.z + 2 });
    await hopToward(a, centre, 0.5, 60_000).catch(() => undefined);
    const sa = await waitSnap(a, (s) => Math.abs(s.build.standY - (level + PIECES.floor.h)) < 0.06, 'A stands on the boards', 15_000);
    const me = sa.local;
    assert(me.x > SLOPE.x && me.x < SLOPE.x + 4 && me.z > SLOPE.z && me.z < SLOPE.z + 4, `A is not inside: ${JSON.stringify(me)}`);
    // B's room state (the server's positions): someone — A, B stands outside — inside the room.
    const insideSlope = (pl) => pl.x > SLOPE.x && pl.x < SLOPE.x + 4 && pl.z > SLOPE.z && pl.z < SLOPE.z + 4;
    const sb = await waitSnap(b, (s) => s.players.some(insideSlope) && !insideSlope(s.local), 'B: A inside the room (server position)', 20_000);
    const pa = sb.players.find(insideSlope);
    await shot(a, 'roomdrag-2-inside');
    await shot(b, 'roomdrag-2-B-sees');
    return `"${status}"; Rotate moved the doorway ${d0.x},${d0.z} → ${d1.x},${d1.z} and back; server +${count(added)} at one level ${level} m (ground ${Math.min(...ground).toFixed(2)}–${Math.max(...ground).toFixed(2)}); A in at (${me.x.toFixed(2)}, ${me.z.toFixed(2)}) standing ${sa.build.standY} (boards ${(level + PIECES.floor.h).toFixed(2)}); B has A at (${pa.x.toFixed(2)}, ${pa.z.toFixed(2)})`;
  });

  await check('3. A in an older floorless propped hut taps Floor this room: floors on both clients, A on the boards; zero console errors', async () => {
    // The hut, cycle 04 style: three Line runs (uphill sides first), then a wall and the doorway one by one.
    await hopToward(a, HUT_STAND, 1.0, 300_000);
    await openBuild(a);
    await choosePiece(a, 'wall', { category: 'structure' });
    await rotateTo(a, 0);
    await setMode(a, 'line');
    const before = new Set((await serverPieces()).map((p) => p.id));
    const runs = [
      [{ x: HUT.x, z: HUT.z + 1 }, { x: HUT.x, z: HUT.z + 3 }],
      [{ x: HUT.x + 1, z: HUT.z + 4 }, { x: HUT.x + 3, z: HUT.z + 4 }],
      [{ x: HUT.x + 4, z: HUT.z + 1 }, { x: HUT.x + 4, z: HUT.z + 3 }],
    ];
    for (const [from, to] of runs) {
      await mouseDrag(a, from, to);
      const d = await dragDone(a, 'hut run');
      assert(d.queue.done === 2, `hut run: ${d.queue.text}`);
    }
    await setMode(a, 'single');
    await placeHere(a, HUT.x + 3, HUT.z, undefined, { level: 0 });
    await choosePiece(a, 'doorway', { category: 'structure' });
    await placeHere(a, HUT.x + 1, HUT.z, undefined, { level: 0 });
    const hut = (await serverPieces()).filter((p) => !before.has(p.id));
    assert(count(hut) === '1 doorway, 7 wall', `hut ${count(hut)}`);
    const level = hut[0].y;
    assert(hut.every((p) => p.y === level && p.owner === profileA), `hut levels ${[...new Set(hut.map((p) => p.y))]}`);
    const prop = Math.max(...hut.map((p) => level - groundHeight(p.x, p.z)));
    assert(prop > 0.2, `hut not propped (${prop.toFixed(2)} m)`);
    // Nothing offered outside the hut.
    const out = await snap(a);
    assert(!out.buildDrag.roomFloor && !(await a.$('[data-testid=build-floor-room]')), `offered outside: ${JSON.stringify(out.buildDrag.roomFloor)}`);
    await closeBuild(a);
    // In through the doorway (north, up its steps), into the floorless room.
    const door = hut.find((p) => p.kind === 'doorway');
    await walkIn(a, door, { x: HUT.x + 2.6, z: HUT.z + 2.4 });
    await openBuild(a);
    const offer = await waitSnap(a, (s) => s.buildDrag?.roomFloor?.missing === 4, 'Floor this room offered (4 tiles)', 15_000);
    await a.waitForSelector('[data-testid=build-floor-room]', { timeout: 10_000 });
    const standBefore = offer.build.standY;
    await shot(a, 'roomdrag-3-offer');
    const ok0 = offer.build.stats.results.ok;
    await press(a, '[data-testid=build-floor-room]');
    const d = await dragDone(a, 'floor this room', 40_000);
    assert(d.queue.done === 4 && d.queue.refused === 0, `floors: ${d.queue.text}`);
    const floors = (await serverPieces()).filter((p) => !before.has(p.id) && p.kind === 'floor');
    assert(floors.length === 4 && floors.every((f) => f.owner === profileA && f.level === 0 && f.y === level), `server floors ${JSON.stringify(floors)}`);
    assert(JSON.stringify(floors.map((f) => `${f.x},${f.z}`).sort()) === JSON.stringify([`${HUT.x + 1},${HUT.z + 1}`, `${HUT.x + 3},${HUT.z + 1}`, `${HUT.x + 1},${HUT.z + 3}`, `${HUT.x + 3},${HUT.z + 3}`].sort()), `tiles ${floors.map((f) => `${f.x},${f.z}`)}`);
    const sA = await snap(a);
    assert(sA.build.stats.results.ok === ok0 + 4, `A got ${sA.build.stats.results.ok - ok0} ok results`);
    await waitSnap(b, (s) => floors.every((f) => s.build.pieces.some((q) => q.id === f.id && q.y === f.y)), 'B sees the floors', 20_000);
    const sa = await waitSnap(a, (s) => Math.abs(s.build.standY - (level + PIECES.floor.h)) < 0.06, 'A stands on the boards', 15_000);
    const me = sa.local;
    assert(me.x > HUT.x && me.x < HUT.x + 4 && me.z > HUT.z && me.z < HUT.z + 4, `A is not inside: ${JSON.stringify(me)}`);
    const gone = await waitSnap(a, (s) => s.buildDrag.roomFloor === null, 'offer gone once the floor is full', 10_000);
    assert(!(await a.$('[data-testid=build-floor-room]')), 'still offered');
    await waitSnap(b, (s) => s.players.some((pl) => pl.x > HUT.x && pl.x < HUT.x + 4 && pl.z > HUT.z && pl.z < HUT.z + 4), 'B: A inside the hut (server position)', 20_000);
    await shot(a, 'roomdrag-3-floored');
    await shot(b, 'roomdrag-3-B-sees');
    await sleep(500);
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return `hut ${count(hut)} at ${level} m (propped up to ${prop.toFixed(2)} m), offer ${JSON.stringify(offer.buildDrag.roomFloor)}; one tap → server +4 floors at ${level} m; A standing ${standBefore} → ${sa.build.standY} (boards ${(level + PIECES.floor.h).toFixed(2)}); offer then ${JSON.stringify(gone.buildDrag.roomFloor)}; B sees them; slope room ${slopeRoom.length} pieces; no console errors`;
  });
} catch (err) {
  results.push({ name: 'script', ok: false });
  resultOut.add('script', false, String(err?.stack ?? err));
  console.log(`[roomdrag] FAIL script — ${String(err?.stack ?? err)}`);
} finally {
  await browser.close().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
console.log(`[roomdrag] ${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
