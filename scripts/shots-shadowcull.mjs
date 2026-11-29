#!/usr/bin/env node
/**
 * Before / after screenshots for "shadow casters culled to the view" (BuildLayer + client/src/build/shadowCull.ts).
 * Test tooling only.
 *
 *   node scripts/shots-shadowcull.mjs        (needs shared built: `npm run build -w shared`)
 *
 * Same scene as `npm run perf:baseline`: a tsx server from the sources (PORT $SHOTS_SERVER_PORT, default 2672,
 * fresh temp DATA_DIR, the perf script's generous build env overrides) and the dev client (Vite,
 * $SHOTS_VITE_PORT, default 2673), the 2,000-piece mix of scripts/perf-baseline.mjs seeded in plan order.
 * One desktop page (1440x900, medium, clear weather) per shot, the camera following the player at the
 * widest zoom (where the shadow box is largest and the most groups are culled), two rotations, at
 * `?time=0.3` (07:12, low sun) and `?time=0.5`, plus one screen-edge case (default zoom, 07:12, the up-light
 * edges cropped at full size). Each view is shot three times in the same page a few frames apart: culling
 * off (`?shadowcull=0`, dev only, flipped in place with history.replaceState: every group casts, as before),
 * on, and off again (the two "off" shots separate the scene's own motion from the culling).
 * Writes docs/screenshots/perf/shadowcull-*.jpg (before | after | differing pixels: a shadow missing at a
 * screen edge would show red there) and shadowcull-shots.json (per shot: the build layer's shadow-pass calls
 * and the differing-pixel counts).
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PIECES, PieceIndex, WORLD_BOUNDS, clearableNature, validatePlacement } from '@elsewhere/shared';
import { builderClient } from './lib/seed.mjs';
import { beforeTempDirRemoval, tempDir } from './lib/tempdir.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_PORT = Number(process.env.SHOTS_SERVER_PORT ?? 2672);
const VITE_PORT = Number(process.env.SHOTS_VITE_PORT ?? 2673);
const OUT_DIR = path.resolve(ROOT, process.env.SHOTS_OUT_DIR ?? 'docs/screenshots/perf');
const N = 2000;
const SEEDERS = 8;
const ZOOM = 24; // ZOOM_MIN: the widest view
const settings = (zoom) => `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'medium', controls: { cameraZoom: ${zoom} } }, version: 1 })); } catch {}`;
const DATA_DIR = tempDir('elsewhere-shots-');
const log = (...a) => console.log('[shots]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const children = [];
function start(cmd, argv, opts) {
  const child = spawn(cmd, argv, { ...opts, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => undefined);
  child.stderr.on('data', (d) => process.env.SHOTS_VERBOSE && process.stderr.write(d));
  children.push(child);
}
function killAll() {
  for (const c of children) {
    try {
      process.kill(-c.pid, 'SIGKILL');
    } catch {
      /* gone */
    }
  }
}
process.on('exit', killAll);
beforeTempDirRemoval(killAll); // stop the server before its data dir goes
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, () => process.exit(130));
async function waitHttp(url, timeout = 90_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      /* not yet */
    }
    await sleep(250);
  }
  throw new Error(`timeout waiting for ${url}`);
}

/** The 2,000-piece mix, exactly as scripts/perf-baseline.mjs plans it. */
const CLEARED = new Set(clearableNature().keys());
function planPieces() {
  const ix = new PieceIndex();
  const out = [];
  let n = 0;
  const tryPut = (seeder, kind, x, z, rot = 0, level = 0, params, text) => {
    const variant = PIECES[kind].variants[(x + z + level) % PIECES[kind].variants.length | 0]?.id ?? PIECES[kind].variants[0].id;
    const v = validatePlacement({ kind, variant, x, z, rot, level, ...(params ? { params } : {}) }, { index: ix, builderId: `s${seeder}`, builderPos: null, players: [], cleared: CLEARED });
    if (!v.ok) return false;
    ix.add({ id: `l${n++}`, kind, x, z, rot, level, y: v.y, ownerId: `s${seeder}`, ...(v.params ? { params: v.params } : {}) });
    out.push({ seeder, kind, variant, x, z, rot, level, ...(params ? { params } : {}), ...(text ? { text } : {}) });
    return true;
  };
  let plot = 0;
  for (let cz = Math.ceil(WORLD_BOUNDS.minZ / 7) * 7; cz < WORLD_BOUNDS.maxZ && out.length < N; cz += 7) {
    for (let cx = Math.ceil(WORLD_BOUNDS.minX / 8) * 8; cx < WORLD_BOUNDS.maxX && out.length < N; cx += 8) {
      const s = plot++ % SEEDERS;
      const hut = [
        ['floor', cx - 1, cz, 0, 0],
        ['floor', cx + 1, cz, 0, 0],
        ['wall', cx - 1, cz - 1, 0, 0],
        ['wall_window', cx + 1, cz - 1, 0, 0],
        ['wall', cx - 2, cz, 1, 0],
        ['wall', cx + 2, cz, 1, 0],
        ['doorway', cx - 1, cz + 1, 0, 0],
        ['wall_window', cx + 1, cz + 1, 0, 0],
      ];
      if (!hut.every(([k, x, z, r]) => validatePlacement({ kind: k, variant: PIECES[k].variants[0].id, x, z, rot: r, level: 0 }, { index: ix, builderId: `s${s}`, builderPos: null, players: [] }).ok)) continue;
      for (const [k, x, z, r, l] of hut) if (out.length < N) tryPut(s, k, x, z, r, l);
      const storeys = plot % 2 === 0 ? 2 : 1;
      if (storeys === 2) for (const [k, x, z, r] of hut) if (out.length < N && k !== 'floor') tryPut(s, k === 'doorway' ? 'wall_window' : k, x, z, r, 1);
      if (out.length < N) tryPut(s, 'house_roof', cx, cz, 1, storeys, { w: 2, d: 4, style: plot % 3 === 0 ? 'hip' : 'gable', pitch: plot % 2 });
      if (out.length < N) tryPut(s, 'table', cx - 0.5, cz);
      if (out.length < N) tryPut(s, 'table_lamp', cx - 0.5, cz);
      if (out.length < N) tryPut(s, 'chair', cx + 1, cz, 3);
      if (out.length < N) tryPut(s, 'picture', cx - 1, cz - 1, 0);
      if (out.length < N) tryPut(s, 'name_board', cx - 1, cz + 1, 0, 0, undefined, 'Hut');
      if (out.length < N) tryPut(s, 'lamp', cx + 2.5, cz + 2);
      if (out.length < N) tryPut(s, 'crate', cx - 2.5, cz + 2);
      if (out.length < N) tryPut(s, 'fence', cx, cz + 3, 0);
      if (out.length < N) tryPut(s, 'planter', cx + 3, cz - 2);
    }
  }
  let k = 0;
  for (let cz = Math.ceil(WORLD_BOUNDS.minZ / 2) * 2; cz < WORLD_BOUNDS.maxZ && out.length < N; cz += 2) {
    for (let cx = Math.ceil(WORLD_BOUNDS.minX / 2) * 2; cx < WORLD_BOUNDS.maxX && out.length < N; cx += 2) {
      const s = k++ % SEEDERS;
      if (!tryPut(s, 'floor', cx, cz)) continue;
      const FILL = ['rug', 'crate', 'sofa', 'bookshelf', 'plant_tall', 'dining_table', 'barrel', 'armchair', 'bed', 'kitchen_counter', 'stove', 'fireplace'];
      if (out.length < N) tryPut(s, FILL[k % FILL.length], cx, cz);
    }
  }
  for (let cz = Math.ceil(WORLD_BOUNDS.minZ / 2) * 2 + 1; cz < WORLD_BOUNDS.maxZ && out.length < N; cz += 2) {
    for (let cx = Math.ceil(WORLD_BOUNDS.minX / 2) * 2 + 1; cx < WORLD_BOUNDS.maxX && out.length < N; cx += 2) {
      const s = k++ % SEEDERS;
      tryPut(s, k % 2 ? 'pillar' : 'lamp', cx, cz);
    }
  }
  return out;
}

async function seed(base) {
  const plan = planPieces();
  const clients = [];
  for (let i = 0; i < SEEDERS; i++) clients.push(await builderClient(base, { name: `Seeder ${i + 1}` }));
  let refused = 0;
  try {
    const ids = [...CLEARED];
    await Promise.all(clients.map(async (c, i) => {
      for (const id of ids.filter((_, j) => j % SEEDERS === i)) await c.clear(id);
    }));
    for (const o of plan) if (!(await clients[o.seeder].place(o)).ok) refused++;
  } finally {
    for (const c of clients) await c.leave();
  }
  return plan.length - refused;
}

const frames = (page, n) => page.evaluate((n) => new Promise((r) => {
  let k = 0;
  const f = () => (++k >= n ? r() : requestAnimationFrame(f));
  requestAnimationFrame(f);
}), n);

/**
 * One page: the same scene shot with the culling off (`shadowcull=0`, flipped in place), on, and off again.
 * The two "off" shots bracket the "on" one in time: pixels that differ between them are the scene's own
 * motion (drifting cloud shadows, keepers, water), not the culling.
 */
async function shots(browser, { time, rot, zoom = ZOOM, expect }) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(settings(zoom));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  try {
    await page.goto(`http://localhost:${VITE_PORT}/?autojoin=1&time=${time}&quality=medium&weather=clear&doors=0&fountain=0&portal=0&runes=0&shadowcull=0`);
    await page.waitForFunction((n) => {
      const s = window.__ELSEWHERE__?.snapshot();
      return s?.connection === 'connected' && s.local?.ready && s.build?.synced && s.build.count >= n && s.buildRender?.instances > 0;
    }, expect, { timeout: 240_000, polling: 250 });
    for (let i = 0; i < rot; i++) {
      await page.keyboard.press('r');
      await sleep(900);
    }
    await frames(page, 6);
    await sleep(2500);
    const take = async (on) => {
      await page.evaluate((on) => {
        const u = new URL(window.location.href);
        if (on) u.searchParams.delete('shadowcull');
        else u.searchParams.set('shadowcull', '0');
        history.replaceState(history.state, '', u);
      }, on);
      await frames(page, 3);
      const br = await page.evaluate(() => window.__ELSEWHERE__.snapshot().buildRender);
      return { png: await page.screenshot({ type: 'png' }), passes: br.passes, cull: br.shadowCull };
    };
    const before = await take(false);
    const after = await take(true);
    const again = await take(false);
    return { before, after, again, errors };
  } finally {
    await ctx.close();
  }
}

/**
 * Before | after | differing pixels, as one JPEG composed in a page. Red: the after shot differs from the
 * before shot where the two before shots (taken before and after it) agree: the culling, or motion that
 * came back to where it was (fountain water, swaying tree edges, idle animation, the HUD clock), so red is
 * to be looked at, not counted as a defect; amber: the scene moved between the before shots (ignored). `edges` adds full-size crops
 * of the right and bottom screen strips (the up-light edges at 07:12, rotation 0), before above after.
 * Returns the share of red pixels, of amber pixels and the red pixel count.
 */
async function compose(browser, before, after, again, label, file, { edges = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 2160, height: edges ? 1520 : 520 } });
  const page = await ctx.newPage();
  const b64 = (buf) => `data:image/png;base64,${buf.toString('base64')}`;
  await page.setContent(`<html><body style="margin:0;background:#222;color:#eee;font:16px sans-serif">
    <div style="display:flex;gap:8px;padding:8px"><div><div>before (every group casts)</div><img id=a width=704 height=440></div>
    <div><div>after (culled to the view)</div><img id=b width=704 height=440></div>
    <div><div>${label}: red = differs only with culling; amber = scene motion</div><canvas id=c width=704 height=440></canvas></div></div>
    <div id=e style="display:${edges ? 'flex' : 'none'};gap:8px;padding:8px"><div><div>right edge, before / after (full size)</div><canvas id=r width=600 height=900></canvas></div>
    <div><div>bottom edge, before / after (full size)</div><canvas id=d width=1440 height=440></canvas></div></div></body></html>`);
  const res = await page.evaluate(async ([a, b, c]) => {
    const load = (src) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = src; });
    const [ia, ib, ic] = await Promise.all([load(a), load(b), load(c)]);
    document.getElementById('a').src = a;
    document.getElementById('b').src = b;
    const W = ia.width, H = ia.height;
    const cv = (img) => { const k = document.createElement('canvas'); k.width = W; k.height = H; const g = k.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, W, H); };
    const da = cv(ia), db = cv(ib), dc = cv(ic);
    const out = new ImageData(W, H);
    const d = (x, y, i) => Math.abs(x.data[i] - y.data[i]) + Math.abs(x.data[i + 1] - y.data[i + 1]) + Math.abs(x.data[i + 2] - y.data[i + 2]);
    let red = 0, amber = 0;
    for (let i = 0; i < da.data.length; i += 4) {
      const g = (da.data[i] + da.data[i + 1] + da.data[i + 2]) / 9;
      const moved = d(da, dc, i) > 24;
      const culled = !moved && d(da, db, i) > 24;
      if (culled) red++;
      else if (moved) amber++;
      out.data.set(culled ? [255, 30, 30, 255] : moved ? [200, 150, 40, 255] : [g, g, g, 255], i);
    }
    const full = document.createElement('canvas'); full.width = W; full.height = H; full.getContext('2d').putImageData(out, 0, 0);
    document.getElementById('c').getContext('2d').drawImage(full, 0, 0, 704, 440);
    const r = document.getElementById('r').getContext('2d');
    r.drawImage(ia, W - 300, 0, 300, H, 0, 0, 300, 900);
    r.drawImage(ib, W - 300, 0, 300, H, 300, 0, 300, 900);
    const e = document.getElementById('d').getContext('2d');
    e.drawImage(ia, 0, H - 220, W, 220, 0, 0, 1440, 220);
    e.drawImage(ib, 0, H - 220, W, 220, 0, 220, 1440, 220);
    return { red: red / (W * H), amber: amber / (W * H), redPixels: red };
  }, [b64(before), b64(after), b64(again)]);
  await page.waitForTimeout(200);
  writeFileSync(file, await page.screenshot({ type: 'jpeg', quality: 82, fullPage: true }));
  await ctx.close();
  return res;
}

let browser = null;
let code = 1;
try {
  start('npx', ['tsx', '--conditions=source', path.join(ROOT, 'server', 'src', 'index.ts')], {
    cwd: path.join(ROOT, 'server'),
    env: { ...process.env, PORT: String(SERVER_PORT), DATA_DIR, BUILD_RANGE: '400', BUILD_RATE_CAPACITY: '100000', BUILD_RATE_PER_SECOND: '100000', BUILD_MAX_PER_PLAYER: '100000', BUILD_CLEAR_DAILY: '100000', BUILD_MAX_PER_WORLD: String(N + 1000) },
  });
  await waitHttp(`http://localhost:${SERVER_PORT}/api/health`);
  start('npx', ['vite', '--port', String(VITE_PORT), '--strictPort'], { cwd: path.join(ROOT, 'client'), env: { ...process.env, VITE_SERVER_PORT: String(SERVER_PORT) } });
  await waitHttp(`http://localhost:${VITE_PORT}/`);
  const placed = await seed(`http://localhost:${SERVER_PORT}`);
  log(`seeded ${placed} pieces`);
  const req = createRequire(import.meta.url);
  const { chromium } = req('playwright');
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  mkdirSync(OUT_DIR, { recursive: true });
  const rows = [];
  const cases = [
    ...[0.3, 0.5].flatMap((time) => [0, 1].map((rot) => ({ time, rot, zoom: ZOOM, name: `shadowcull-t${time}-r${rot}` }))),
    // Screen-edge case: the default zoom (the shadow box is tightest around the screen) at 07:12, the
    // up-light edges (right, bottom) cropped at full size.
    { time: 0.3, rot: 0, zoom: 70, name: 'shadowcull-edge-t0.3-z70', edges: true },
  ];
  for (const c of cases) {
    const { before, after, again, errors } = await shots(browser, { ...c, expect: placed });
    const file = path.join(OUT_DIR, `${c.name}.jpg`);
    const d = await compose(browser, before.png, after.png, again.png, `time ${c.time}, rotation ${c.rot}, zoom ${c.zoom}`, file, { edges: !!c.edges });
    const row = { ...c, shadowBefore: before.passes.shadow, shadowAfter: after.passes.shadow, shadowAgain: again.passes.shadow, culled: after.cull?.culled, cullOn: [before.cull?.on, after.cull?.on, again.cull?.on], redPixels: d.redPixels, redShare: Math.round(d.red * 1e6) / 1e6, motionShare: Math.round(d.amber * 1e5) / 1e5, errors };
    rows.push(row);
    log(JSON.stringify(row), '->', path.relative(ROOT, file));
  }
  writeFileSync(path.join(OUT_DIR, 'shadowcull-shots.json'), `${JSON.stringify(rows, null, 2)}\n`);
  code = rows.every((r) => r.errors.length === 0) ? 0 : 1;
} catch (err) {
  console.error('[shots] error:', err);
} finally {
  await browser?.close().catch(() => undefined);
  killAll();
}
process.exit(code);
