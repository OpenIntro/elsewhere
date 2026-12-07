#!/usr/bin/env node
/**
 * Cove Meadow (cycle 05, Brief MD): the new land, end to end — real browsers against the REAL
 * production build.
 *
 *   npm run build && npm run e2e:meadow
 *
 * Own production server (scripts/lib/server.mjs; port $MEADOW_PORT or 2691, fresh temp DATA_DIR unless
 * $MEADOW_DATA_DIR, default server settings). Desktop A (1440x900, mouse), phone B (Pixel 7, touch only).
 * Low graphics. Every client launches through scripts/lib/gfx.mjs `launchBrowser`.
 *
 * Checks (named; exit 0 only if all pass):
 *  1. A walks by click-to-move from the Residential lane onto the meadow; the server position is
 *     inside the patch (off the old island, on the new land)
 *  2. B, on the meadow, sees green (buildable) overlay cells there and builds a 2x2 hut with a roof
 *     by touch (floor, three walls, a doorway, the roof tool); A sees every piece
 *  3. after a server restart the hut is there (A and B reload), a late joiner C sees it, and C's map
 *     shows the new coast and the "Cove Meadow" label
 *  4. zero console / page errors on every page
 *
 * Env: MEADOW_PORT, MEADOW_DATA_DIR, MEADOW_SHOTS (screenshot dir, default none), MEADOW_CLIENT_DIST
 * (serve another client build), MEADOW_VERBOSE=1, E2E_RESULT.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { PIECES, inlandDistance, isOnLand } from '@elsewhere/shared';
import { assert, aimGhost, choosePiece, closeBuild, hopToward, openBuild, placeHere, press, rotateTo, snap, waitSnap } from './lib/browser.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { ROOT, createServer } from './lib/server.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.MEADOW_PORT ?? 2691);
const SHOTS = shotsDir(process.env.MEADOW_SHOTS, null, ROOT);
const env = process.env.MEADOW_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.MEADOW_CLIENT_DIST) } : {};
const server = createServer({ port: PORT, env, label: 'meadow', verbose: !!process.env.MEADOW_VERBOSE, tmpPrefix: 'elsewhere-meadow-', ...(process.env.MEADOW_DATA_DIR ? { dataDir: process.env.MEADOW_DATA_DIR } : {}) });
const BASE = server.url;
const log = (...x) => console.log('[meadow]', ...x);

/** Where the Meadow Trail leaves the Residential loop (shared/src/world/paths.ts), and a spot on the new land. */
const LANE = { x: -42.3, z: 18.6 };
const ON_MEADOW = { x: -60.5, z: 27 };
/** A 2x2 hut on the meadow's plateau (validated in shared: every piece ok, ground 1.22–1.29 m). */
const HUT = { x: -60, z: 40 };
const B_STAND = { x: -60, z: 43.6 };
const isNewLand = (p) => inlandDistance(p.x, p.z) < 0 && isOnLand(p.x, p.z);

const results = [];
const pageErrors = [];
const out = resultFile('meadow', () => pageErrors);
let restarting = false;
let a = null;
let b = null;
let c = null;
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
    log(`FAIL ${name} — ${String(err?.message ?? err)}`);
    for (const [l, p] of [['A', a], ['B', b], ['C', c]]) if (p) await shot(p, `fail-${name.split('.')[0]}-${l}`);
  }
}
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
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 82 }).catch(() => undefined);
}
const LOW = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
const ready = (s) => s?.local?.ready && s.navReady && s.build?.synced;
const selfId = (s) => s.sessionId ?? s.local?.id;
const posOf = (s, id) => s.players.find((p) => p.id === id);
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

const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'meadow' });
let hut = [];
let idA = '';
try {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  await server.start();
  log(`server ${BASE}; data dir ${server.dataDir}${env.CLIENT_DIST ? `; client ${env.CLIENT_DIST}` : ''}`);
  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxB = await browser.newContext({ ...devices['Pixel 7'] });
  for (const ctx of [ctxA, ctxB]) await ctx.addInitScript(LOW);
  a = await ctxA.newPage();
  b = await ctxB.newPage();
  b.__touch = true;
  watch(a, 'A(desktop)');
  watch(b, 'B(phone)');
  for (const p of [a, b]) await p.goto(`${BASE}/?autojoin=1`);
  const sa0 = await waitSnap(a, ready, 'A joined', 120_000);
  await waitSnap(b, ready, 'B joined', 120_000);
  idA = selfId(sa0);

  await check('1. A walks by click-to-move from the Residential lane onto the meadow; the server position is inside the patch', async () => {
    await hopToward(a, LANE, 1.5, 240_000);
    const at = (await snap(a)).local;
    await hopToward(a, ON_MEADOW, 1.2, 180_000);
    const sb = await waitSnap(b, (s) => posOf(s, idA) && isNewLand(posOf(s, idA)), "B's room state has A on the new land", 20_000);
    const p = posOf(sb, idA);
    await shot(a, 'meadow-1-A-on-meadow');
    return `from the lane (${at.x.toFixed(1)}, ${at.z.toFixed(1)}) to server (${p.x.toFixed(2)}, ${p.z.toFixed(2)}): ${(-inlandDistance(p.x, p.z)).toFixed(1)} m past the old coast`;
  });

  await check('2. B on the meadow sees green overlay cells and builds a 2x2 hut with a roof by touch; A sees it', async () => {
    await hopToward(b, B_STAND, 1.2, 300_000);
    await enterBuild(b);
    const ov = await waitSnap(b, (s) => s.buildOverlay?.on && s.buildOverlay.cells > 0 && s.buildOverlay.counts.buildable > 300, 'overlay with buildable cells', 20_000);
    const me = (await snap(b)).local;
    assert(isNewLand(me), `B is not on the meadow: ${JSON.stringify(me)}`);
    await shot(b, 'meadow-2-B-overlay');
    await choosePiece(b, 'floor', { category: 'structure' });
    const placed = [];
    const floor = await placeHere(b, HUT.x, HUT.z, undefined, { level: 0 });
    placed.push(floor);
    const level = floor.y;
    for (const w of [
      { kind: 'wall', x: HUT.x, z: HUT.z - 1, rot: 0 },
      { kind: 'wall', x: HUT.x - 1, z: HUT.z, rot: 1 },
      { kind: 'wall', x: HUT.x + 1, z: HUT.z, rot: 1 },
      { kind: 'doorway', x: HUT.x, z: HUT.z + 1, rot: 0 },
    ]) {
      await choosePiece(b, w.kind, { category: 'structure' });
      await rotateTo(b, w.rot);
      // Point at the floor's boards just inside its edge, where the piece goes.
      const aim = { x: w.x + Math.sign(HUT.x - w.x) * 0.3, z: w.z + Math.sign(HUT.z - w.z) * 0.3 };
      placed.push(await placeHere(b, w.x, w.z, level + PIECES.floor.h, { level: 0, aim }));
    }
    // The roof tool: one tap over the hut, then Place.
    await choosePiece(b, 'house_roof', { category: 'roof' });
    const g = await aimGhost(b, HUT.x, HUT.z, level + 2.6, { level: 1 });
    assert(g.build.ghost.ok, `roof ghost refused: ${g.build.ghost.message}`);
    const ok0 = g.build.stats.results.ok;
    await press(b, '[data-testid=build-place]');
    const s1 = await waitSnap(b, (q) => q.build.stats.results.ok > ok0, 'roof placed', 20_000);
    const roof = s1.build.pieces.find((p) => p.kind === 'house_roof' && p.x === HUT.x && p.z === HUT.z);
    assert(roof, 'no roof');
    placed.push(roof);
    hut = placed;
    assert(new Set(placed.filter((p) => p.kind !== 'house_roof').map((p) => p.y)).size === 1, `levels ${placed.map((p) => p.y).join(', ')}`);
    await waitSnap(a, (s) => placed.every((p) => s.build.pieces.some((q) => q.id === p.id)), 'A sees the hut', 30_000);
    await leaveBuild(b);
    await shot(b, 'meadow-2-B-hut');
    await shot(a, 'meadow-2-A-sees-hut');
    return `overlay ${ov.buildOverlay.counts.buildable} buildable cells around B at (${me.x.toFixed(1)}, ${me.z.toFixed(1)}); ${placed.length} pieces (${placed.map((p) => p.kind).join(', ')}) at level y ${level}; roof ${roof.params}; A sees all`;
  });

  await check('3. restart: the hut is there, a late joiner sees it, and the map shows the new coast and the label', async () => {
    assert(hut.length === 6, 'no hut');
    const before = hut.map((p) => `${p.id}|${p.kind}|${p.x}|${p.z}|${p.level}|${p.y}`).sort();
    restarting = true;
    await server.restart();
    for (const p of [a, b]) await p.reload();
    for (const p of [a, b]) await waitSnap(p, (s) => ready(s) && s.connection === 'connected', 'rejoined', 120_000);
    restarting = false;
    const has = (s) => hut.every((p) => s.build.pieces.some((q) => `${q.id}|${q.kind}|${q.x}|${q.z}|${q.level}|${q.y}` === `${p.id}|${p.kind}|${p.x}|${p.z}|${p.level}|${p.y}`));
    for (const p of [a, b]) await waitSnap(p, has, 'the hut is back', 30_000);
    const ctxC = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctxC.addInitScript(LOW);
    c = await ctxC.newPage();
    watch(c, 'C(late)');
    await c.goto(`${BASE}/?autojoin=1`);
    await waitSnap(c, (s) => ready(s) && has(s), 'C joined and sees the hut', 120_000);
    await c.click('[data-testid=nav-map]');
    await c.waitForSelector('[data-testid=panel-map]', { timeout: 20_000 });
    const map = await c.evaluate(() => {
      const land = document.querySelector('[data-testid=panel-map] .map__land')?.getAttribute('points') ?? '';
      const labels = [...document.querySelectorAll('[data-testid=panel-map] .map__label')].map((t) => t.textContent);
      return { land, labels };
    });
    const pts = map.land.trim().split(/\s+/).map((q) => q.split(',').map(Number));
    const newCoast = pts.filter(([x, z]) => inlandDistance(x, z) < -10);
    assert(newCoast.length >= 5, `the map's coast has ${newCoast.length} points out past the old coast`);
    assert(map.labels.includes('Cove Meadow'), `labels: ${map.labels.join(', ')}`);
    await shot(c, 'meadow-3-C-map');
    return `${before.length} pieces identical after the restart on A and B; late joiner C sees them; map coast ${pts.length} points, ${newCoast.length} more than 10 m past the old coast; label "Cove Meadow"`;
  });

  await check('4. zero console / page errors', async () => {
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return 'none';
  });
} catch (err) {
  results.push({ name: 'script', ok: false });
  out.add('script', false, String(err?.stack ?? err));
  log(`FAIL script — ${String(err?.stack ?? err)}`);
} finally {
  await browser.close().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
log(`${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
