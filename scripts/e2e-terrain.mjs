#!/usr/bin/env node
/**
 * Terrain: removing a tree and building on a slope — two real browsers against a production server.
 *
 *   npm run build && npm run e2e:terrain
 *
 * Own production server (port $TERRAIN_PORT or 2676, fresh temp DATA_DIR unless $TERRAIN_DATA_DIR,
 * default server settings). Desktop A (mouse + keyboard), phone B (Pixel 7, touch).
 *
 * Checks (named):
 *  1. both join; the tree by the hut site stands on both; the slope is bare
 *  2. B clears that tree by touch (clear tool → tap the tree → "Clear tree"); both see it gone (not drawn,
 *     collider off); A walks onto where its trunk stood (server position); B builds a crate there by touch
 *  3. A builds a 2x2 hut on the slope through the UI (floor, three walls, a doorway): the ghost shows it
 *     propped (green, above the ground, foundation shown); every piece on one level on a stone foundation;
 *     B sees the same pieces and draws the foundation
 *  4. A roofs it with the roof tool (one click) and walks in through the doorway: A stands on the floor's
 *     boards (not in the ground); B sees A inside at that height… (server positions) and the roof
 *  5. refusals: a kept tree in The Woods says why and offers no Clear; a too-steep spot says how high its
 *     foundation would be; nothing is sent
 *  6. after a server restart both reload: the hut, its level and the cleared tree are still so
 *  7. zero console / page errors in both clients
 *
 * Env: TERRAIN_PORT, TERRAIN_DATA_DIR, TERRAIN_SHOTS (screenshot dir), TERRAIN_VERBOSE=1,
 *      CLIENT_DIST (serve another client build).
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PIECES, TREES, clearableNature, footprintOf, groundRange, natureItem, terrainHeight } from '@elsewhere/shared';
import { assert, buildState, choosePiece, closeBuild, hopToward, onCanvas, openBuild, placeHere, press, query, rotateTo, sleep, snap, waitSnap } from './lib/browser.mjs';
import { resultFile } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { ROOT, createServer } from './lib/server.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.TERRAIN_PORT ?? 2676);
const BASE = `http://localhost:${PORT}`;
const DATA_DIR = process.env.TERRAIN_DATA_DIR ?? mkdtempSync(path.join(tmpdir(), 'elsewhere-terrain-'));
const SHOTS = process.env.TERRAIN_SHOTS ? path.resolve(ROOT, process.env.TERRAIN_SHOTS) : null;
const log = (...a) => console.log('[terrain]', ...a);

/** Sites (found by scanning the island; see shared/test/terrain.test.ts): a 2x2 hut on 0.57 m of slope, the tree 3 m north of it. */
const HUT = { x: -12, z: -12 };
const TREE = 'tree_80';
/** A floor here would need a 1.6 m foundation (the whole spot in view of the default camera). */
const STEEP = { x: -8, z: -50 };

const results = [];
const resultOut = resultFile('terrain', () => pageErrors);
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    resultOut.add(name, true, detail ?? '');
    console.log(`[terrain] PASS ${name}${detail ? ` — ${detail}` : ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  } catch (err) {
    results.push({ name, ok: false });
    resultOut.add(name, false, String(err?.message ?? err));
    console.log(`[terrain] FAIL ${name} — ${String(err?.message ?? err)}`);
    const tag = name.split('.')[0];
    for (const [l, p] of [['A', a], ['B', b]]) if (p) await shot(p, `fail-${tag}-${l}`);
    for (const p of [a, b]) if (p && (await p.locator('[data-testid=build-done]').isVisible().catch(() => false))) await press(p, '[data-testid=build-done]').catch(() => undefined);
  }
}

const server = createServer({ port: PORT, dataDir: DATA_DIR, label: 'terrain', verbose: !!process.env.TERRAIN_VERBOSE });
const pageErrors = [];
let restarting = false;
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label}: pageerror ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (restarting && /WebSocket|ERR_CONNECTION_REFUSED|Failed to load resource|Failed to fetch|net::|matchmake|reconnect|\[net\]/i.test(m.text())) return;
    pageErrors.push(`${label}: ${m.text()}`);
  });
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 80 }).catch(() => undefined);
}
const posOf = (s, id) => s.players.find((p) => p.id === id);
const LOW = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
/** Build mode on/off: a tap on the phone, a click on the desktop. */
async function enterBuild(page) {
  if (!page.__touch) return openBuild(page);
  if (!(await page.$('[data-testid=build-dock]'))) await press(page, '[data-testid=nav-build]');
  await page.waitForSelector('[data-testid=build-dock]', { timeout: 20_000 });
  await waitSnap(page, (s) => s.build?.synced && s.build.mode !== 'off', 'build mode on', 30_000);
}
async function leaveBuild(page) {
  if (!page.__touch) return closeBuild(page);
  if (await page.$('[data-testid=build-done]')) await press(page, '[data-testid=build-done]');
  await waitSnap(page, (s) => s.build?.mode === 'off', 'build mode off', 15_000);
}
/** Tap / click a tree (trunk, then crown) with the clear tool until its card shows. */
async function pickTree(page, id) {
  const n = natureItem(id);
  const g = terrainHeight(n.position.x, n.position.z);
  const vp = page.viewportSize();
  for (const h of [1.2, 2.2, 3.0, 0.6]) {
    const sp = await query(page, 'worldToScreen', n.position.x, n.position.z, g + h);
    if (!sp || sp.x < 10 || sp.y < 10 || sp.x > vp.width - 10 || sp.y > vp.height - 10 || !(await onCanvas(page, sp.x, sp.y))) continue;
    if (page.__touch) await page.touchscreen.tap(sp.x, sp.y);
    else await page.mouse.click(sp.x, sp.y);
    if (await waitSnap(page, (s) => s.build.selectedNature === id, `card for ${id}`, 4_000).catch(() => null)) return;
  }
  throw new Error(`could not pick ${id} with the clear tool`);
}

const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'terrain' });
let a = null;
let b = null;
let hut = [];
let idA = '';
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

  await check('1. both join; the tree by the hut site stands on both; the slope is bare', async () => {
    for (const p of [a, b]) {
      await p.goto(`${BASE}/?autojoin=1`);
      await waitSnap(p, (s) => s.local?.ready && s.navReady && s.build?.synced, 'joined', 120_000);
    }
    const sa = await waitSnap(a, (s) => s.players.length >= 2, 'A sees B', 30_000);
    idA = sa.local.id ?? sa.players.find((p) => p.self)?.id ?? (await a.evaluate(() => window.__ELSEWHERE__.snapshot().sessionId));
    assert(clearableNature().has(TREE), `${TREE} is not clearable`);
    for (const p of [a, b]) assert(await query(p, 'natureVisible', TREE), `${TREE} not drawn`);
    const g = groundRange(footprintOf({ kind: 'floor', x: HUT.x, z: HUT.z, rot: 0 }));
    return `${TREE} drawn on both; the hut site rises ${(g.max - g.min).toFixed(2)} m under one floor tile`;
  });

  await check(`2. B clears ${TREE} by touch; both see it gone; A walks onto its spot; B builds a crate there`, async () => {
    const n = natureItem(TREE);
    await hopToward(b, { x: n.position.x + 1.5, z: n.position.z + 2.2 }, 1.2, 240_000);
    await enterBuild(b);
    await press(b, '[data-testid=build-tool-clear]');
    await waitSnap(b, (s) => s.build.mode === 'clear', 'clear tool', 10_000);
    await pickTree(b, TREE);
    const card = (await b.textContent('[data-testid=build-nature]')) ?? '';
    assert(/Tree/.test(card) && /daily clears/.test(card), `card: "${card}"`);
    const btn = (await b.textContent('[data-testid=build-clear]')) ?? '';
    assert(btn.trim() === 'Clear tree', `button "${btn}"`);
    await shot(b, 'terrain-2-clear-tree-card');
    await press(b, '[data-testid=build-clear]');
    await waitSnap(b, (s) => s.build.cleared.includes(TREE), 'B: cleared', 20_000);
    for (const p of [a, b]) await waitSnap(p, (s) => s.build.cleared.includes(TREE) && s.build.disabledColliders.includes(`col_${TREE}`), 'tree gone + collider off', 20_000);
    for (const p of [a, b]) assert(!(await query(p, 'natureVisible', TREE)), 'the tree is still drawn');
    // A walks onto where the trunk stood (impossible before: the trunk collides).
    await hopToward(a, { x: n.position.x + 1.4, z: n.position.z + 1.4 }, 1.0, 240_000);
    // (The trunk's own radius was 0.3–0.4 m: standing within 0.5 m of its centre is standing where it stood.)
    await hopToward(a, n.position, 0.45, 120_000);
    const sb = await waitSnap(b, (s) => posOf(s, idA) && Math.hypot(posOf(s, idA).x - n.position.x, posOf(s, idA).z - n.position.z) < 0.5, "B's room state has A on the trunk's spot", 20_000);
    const qa = posOf(sb, idA);
    // A steps aside; B builds a crate on the spot by touch.
    await hopToward(a, { x: n.position.x + 2.5, z: n.position.z + 2 }, 1.0, 60_000);
    await choosePiece(b, 'crate', { category: PIECES.crate.category });
    const cx = Math.round(n.position.x * 2) / 2;
    const cz = Math.round(n.position.z * 2) / 2;
    const crate = await placeHere(b, cx, cz, undefined, { level: 0 });
    await waitSnap(a, (s) => s.build.pieces.some((p) => p.id === crate.id), 'A sees the crate', 20_000);
    await leaveBuild(b);
    // B steps well clear of the hut site (nobody may build on a player).
    await hopToward(b, { x: HUT.x + 5, z: HUT.z + 5 }, 1.5, 120_000);
    return `"${btn.trim()}" → gone on both (not drawn, col_${TREE} off); A at server (${qa.x.toFixed(2)}, ${qa.z.toFixed(2)}) on the trunk's spot; crate ${crate.id} at (${crate.x}, ${crate.z})`;
  });

  await check('3. A builds a 2x2 hut on the slope through the UI: the ghost shows it propped; one level on a stone foundation; B sees it', async () => {
    await hopToward(a, { x: HUT.x + 0.4, z: HUT.z + 3.2 }, 1.2, 240_000);
    await enterBuild(a);
    await choosePiece(a, 'floor', { category: 'structure' });
    const gr = groundRange(footprintOf({ kind: 'floor', x: HUT.x, z: HUT.z, rot: 0 }));
    const placed = [];
    const floor = await placeHere(a, HUT.x, HUT.z, gr.max + 0.1, { level: 0 });
    placed.push(floor);
    const level = floor.y;
    assert(level >= gr.max - 1e-6 && level - gr.min > 0.3, `floor at ${level}, ground ${gr.min.toFixed(2)}–${gr.max.toFixed(2)}`);
    for (const w of [
      { kind: 'wall', x: HUT.x, z: HUT.z - 1, rot: 0 },
      { kind: 'wall', x: HUT.x - 1, z: HUT.z, rot: 1 },
      { kind: 'wall', x: HUT.x + 1, z: HUT.z, rot: 1 },
      { kind: 'doorway', x: HUT.x, z: HUT.z + 1, rot: 0 },
    ]) {
      await choosePiece(a, w.kind, { category: 'structure' });
      await rotateTo(a, w.rot);
      // Aim: show the ghost first and check it is the propped, green one.
      // Point at the floor's top just inside its edge, where the piece goes (what a player does on a propped floor).
      const inX = w.x + Math.sign(HUT.x - w.x) * 0.3;
      const inZ = w.z + Math.sign(HUT.z - w.z) * 0.3;
      const s = await (async () => {
        const sp = await query(a, 'worldToScreen', inX, inZ, level + PIECES.floor.h);
        await a.mouse.move(sp.x, sp.y, { steps: 2 });
        return waitSnap(a, (q) => q.build.ghost && q.build.ghost.x === w.x && q.build.ghost.z === w.z && q.build.ghost.level === 0, `ghost ${w.kind}`, 15_000);
      })();
      assert(s.build.ghost.ok && Math.abs(s.build.ghost.y - level) < 0.005, `ghost ${w.kind}: ${JSON.stringify(s.build.ghost)} (house level ${level})`);
      if (w.kind === 'doorway') await shot(a, 'terrain-3-ghost-propped');
      const p = await placeHere(a, w.x, w.z, level + PIECES.floor.h, { level: 0, aim: { x: inX, z: inZ } });
      placed.push(p);
    }
    hut = placed;
    const ys = new Set(placed.map((p) => p.y));
    assert(ys.size === 1, `levels ${[...ys].join(', ')}`);
    const fa = (await buildState(a)).foundations;
    assert(fa.plinths >= 5, `A draws ${fa.plinths} plinths`);
    const sb = await waitSnap(b, (s) => placed.every((p) => s.build.pieces.some((q) => q.id === p.id && q.y === p.y)) && s.build.foundations.plinths >= 5, 'B sees the hut and its foundation', 30_000);
    await leaveBuild(a);
    await shot(a, 'terrain-3-hut-propped');
    return `5 pieces at level ${level} (ground ${gr.min.toFixed(2)}–${gr.max.toFixed(2)}: foundation up to ${(level - gr.min).toFixed(2)} m); plinths A ${fa.plinths}, B ${sb.build.foundations.plinths}; door steps A ${fa.steps}`;
  });

  await check('4. A roofs it with the roof tool (one click) and walks in through the doorway onto the floor; B sees A inside at floor height', async () => {
    assert(hut.length === 5, 'no hut');
    const level = hut[0].y;
    await enterBuild(a);
    await choosePiece(a, 'house_roof', { category: 'roof' });
    const sp = await query(a, 'worldToScreen', HUT.x, HUT.z, level + 2.6);
    await a.mouse.move(sp.x, sp.y, { steps: 3 });
    const g = await waitSnap(a, (q) => q.build.ghost?.ok && q.build.ghost.x === HUT.x && q.build.ghost.z === HUT.z && q.build.ghost.level === 1, 'roof ghost', 15_000);
    const ok0 = g.build.stats.results.ok;
    await a.mouse.click(sp.x, sp.y);
    const s1 = await waitSnap(a, (q) => q.build.stats.results.ok > ok0, 'roof placed', 20_000);
    const roof = s1.build.pieces.find((p) => p.kind === 'house_roof' && p.x === HUT.x && p.z === HUT.z);
    assert(roof && Math.abs(roof.y - (level + 2.6)) < 0.02, `roof ${JSON.stringify(roof)}`);
    await leaveBuild(a);
    // In through the doorway (south) by click-to-move.
    await hopToward(a, { x: HUT.x, z: HUT.z + 2.2 }, 0.8, 120_000);
    await hopToward(a, { x: HUT.x, z: HUT.z }, 0.45, 120_000);
    const sa = await waitSnap(a, (s) => Math.abs(s.build.standY - (level + PIECES.floor.h)) < 0.06, 'A stands on the boards', 15_000);
    const me = sa.local;
    assert(me.x > HUT.x - 1 && me.x < HUT.x + 1 && me.z > HUT.z - 1 && me.z < HUT.z + 1, `A is not inside: ${JSON.stringify(me)}`);
    await waitSnap(b, (s) => s.build.pieces.some((p) => p.id === roof.id) && posOf(s, idA) && Math.abs(posOf(s, idA).x - HUT.x) < 1 && Math.abs(posOf(s, idA).z - HUT.z) < 1, 'B: roof + A inside', 20_000);
    await shot(b, 'terrain-4-B-sees-hut');
    return `roof ${roof.params} at y ${roof.y}; A inside at (${me.x.toFixed(2)}, ${me.z.toFixed(2)}) standing at ${sa.build.standY} (floor top ${(level + PIECES.floor.h).toFixed(2)})`;
  });

  await check('5. refusals: a kept tree says why (no Clear); a too-steep spot says how high its foundation would be; nothing is sent', async () => {
    const out = [];
    // A kept tree of The Woods (the nearest to the hut): its card says why, and offers no Clear.
    const kept = [...TREES].filter((t) => !clearableNature().has(t.id)).sort((p, q) => Math.hypot(p.position.x - HUT.x, p.position.z - HUT.z) - Math.hypot(q.position.x - HUT.x, q.position.z - HUT.z));
    let picked = null;
    for (const t of kept.slice(0, 4)) {
      try {
        await leaveBuild(a).catch(() => undefined);
        await hopToward(a, { x: t.position.x + 2, z: t.position.z + 2.5 }, 1.5, 240_000);
        await enterBuild(a);
        await press(a, '[data-testid=build-tool-clear]');
        await waitSnap(a, (q) => q.build.mode === 'clear', 'clear tool', 10_000);
        await pickTree(a, t.id);
        picked = t.id;
        break;
      } catch {
        /* that one was out of reach / view: the next */
      }
    }
    assert(picked, 'no kept tree could be picked');
    const why = (await a.textContent('[data-testid=build-nature-refusal]')) ?? '';
    assert(why === 'This tree in The Woods can’t be cleared', `card says "${why}"`);
    assert(!(await a.$('[data-testid=build-clear]')), 'a Clear button for a kept tree');
    await shot(a, 'terrain-5-kept-tree');
    out.push(`${picked}: "${why}"`);
    await leaveBuild(a);
    // Too steep.
    await hopToward(a, { x: STEEP.x + 1.5, z: STEEP.z + 3.5 }, 1.5, 300_000);
    await enterBuild(a);
    await choosePiece(a, 'floor', { category: 'structure' });
    const before = (await buildState(a)).stats.results;
    let s = null;
    let sp = null;
    for (const [dx, dz] of [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]]) {
      sp = await query(a, 'worldToScreen', STEEP.x + dx, STEEP.z + dz);
      await a.mouse.move(sp.x, sp.y, { steps: 3 });
      s = await waitSnap(a, (q) => q.build.ghost && q.build.ghost.x === STEEP.x && q.build.ghost.z === STEEP.z && !q.build.ghost.ok, 'steep ghost', 5_000).catch(() => null);
      if (s) break;
    }
    assert(s, `no ghost on (${STEEP.x}, ${STEEP.z}): ${JSON.stringify((await buildState(a)).ghost)}`);
    assert(/^Too steep here — its foundation would be \d+\.\d m high \(1\.5 m at most\)$/.test(s.build.ghost.message), `message "${s.build.ghost.message}"`);
    const status = (await a.textContent('[data-testid=build-status]')) ?? '';
    assert(status.includes(s.build.ghost.message), `status "${status}"`);
    await shot(a, 'terrain-5-too-steep');
    await a.mouse.click(sp.x, sp.y);
    await sleep(1200);
    const after = (await buildState(a)).stats.results;
    assert(after.ok === before.ok && after.refused === before.refused, 'something was sent');
    out.push(`"${s.build.ghost.message}"`);
    await leaveBuild(a);
    return out.join('; ');
  });

  await check('6. after a server restart both reload: the hut on its level and the cleared tree are still so', async () => {
    const before = (await buildState(a)).pieces.map((p) => `${p.id}|${p.kind}|${p.x}|${p.z}|${p.level}|${p.y}`).sort();
    restarting = true;
    await server.restart();
    for (const p of [a, b]) await p.reload();
    for (const p of [a, b]) await waitSnap(p, (s) => s.local?.ready && s.build?.synced && s.connection === 'connected', 'rejoined', 120_000);
    restarting = false;
    for (const p of [a, b]) {
      const st = await waitSnap(p, (s) => s.build.count === before.length, 'pieces back', 30_000);
      const now = st.build.pieces.map((q) => `${q.id}|${q.kind}|${q.x}|${q.z}|${q.level}|${q.y}`).sort();
      assert(JSON.stringify(now) === JSON.stringify(before), 'pieces differ after the restart');
      assert(st.build.cleared.includes(TREE) && st.build.disabledColliders.includes(`col_${TREE}`), 'the tree is back');
      assert(!(await query(p, 'natureVisible', TREE)), 'the tree is drawn again');
    }
    const fb = await waitSnap(b, (s) => s.build.foundations.plinths >= 5, 'B draws the foundation', 15_000);
    return `${before.length} pieces identical on both; ${TREE} still gone; B draws ${fb.build.foundations.plinths} plinths`;
  });

  await check('7. zero console / page errors in both clients', async () => {
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return 'none';
  });
} catch (err) {
  results.push({ name: 'script', ok: false });
  resultOut.add('script', false, String(err?.stack ?? err));
  console.log(`[terrain] FAIL script — ${String(err?.stack ?? err)}`);
} finally {
  await browser.close().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
console.log(`[terrain] ${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
