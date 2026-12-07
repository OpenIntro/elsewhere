#!/usr/bin/env node
/**
 * Brief BL (cycle 08w): measured cost of the new pieces per graphics tier — the brief's staged scene
 * (20 string lights, 4 wreaths, 4 holiday trees, 3 wall lanterns, 3 snowmen) on a plot of ten plain walls,
 * WITHOUT the new pieces (walls only) and WITH them, on tiers high (desktop 1440x900) and phone / safe
 * (Pixel 7, stored tier choice). Measures, never computes: the renderer's frame calls and triangles
 * (`snapshot().buildRender.frame`, median of 6 samples), compiled programs (`buildRender.programs`,
 * gl.info.programs), and the bulb layer (`snapshot().builtBulbs`).
 *
 *   npm run build && node scripts/perf-festive-build.mjs
 *
 * Own production server (port $PERF_FESTIVE_PORT or 2707, fresh temp data dir) with FESTIVE_FORCE=on
 * SEASON_FORCE=winter WEATHER_FORCE=clear WEATHER_FORCE_COVER=0.6 (snow lies: the snowmen are allowed)
 * and BUILD_RANGE=400; pieces placed through the real server path (scripts/lib/seed.mjs). Each measurement
 * tier is ONE page (the same player, the same nature, the same compiled programs): measured with the walls
 * only, then the new pieces are placed while it watches and it is measured again; they are then removed
 * (admin) for the next tier. The player stands at the same spot south of the plot. Writes e2e-results/perf-festive-build.json ($PERF_FESTIVE_OUT for another file).
 * Env: PERF_FESTIVE_PORT, PERF_FESTIVE_SKIP / PERF_FESTIVE_TIERS / PERF_FESTIVE_SWAP (diagnostics), PERF_FESTIVE_OUT, PERF_FESTIVE_CLIENT_DIST (serve another client build).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { PIECES } from '@elsewhere/shared';
import { cameraSettled, hopToward, sleep, snap, waitSnap } from './lib/browser.mjs';
import { builderClient } from './lib/seed.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { ROOT, createServer } from './lib/server.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.PERF_FESTIVE_PORT ?? 2707);
const OUT = path.resolve(ROOT, process.env.PERF_FESTIVE_OUT ?? 'e2e-results/perf-festive-build.json'); // the cycle-08w reading: docs/perf/festive-build-tiers.json
const log = (...x) => console.log('[perf-festive]', ...x);
const ADMIN_TOKEN = `perf-festive-${Math.random().toString(36).slice(2, 12)}`;
const env = {
  ADMIN_TOKEN,
  FESTIVE_FORCE: 'on',
  SEASON_FORCE: 'winter',
  WEATHER_ENABLED: '1',
  WEATHER_FORCE: 'clear',
  WEATHER_FORCE_COVER: '0.6',
  BUILD_RANGE: '400',
  ...(process.env.PERF_FESTIVE_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.PERF_FESTIVE_CLIENT_DIST) } : {}),
};
const server = createServer({ port: PORT, env, label: 'perf-festive', tmpPrefix: 'elsewhere-perf-festive-' });

/** The plot (open meadow by the Residential lane, x −19..−11, z 15..23). */
const WALLS = [...[16, 19, 22].flatMap((z) => [-18, -16, -14].map((x) => ({ x, z }))), { x: -12, z: 16 }].map((p) => ({ kind: 'wall', variant: 'cream', rot: 0, ...p }));
const FACES = WALLS.flatMap((w) => [0, 2].map((rot) => ({ x: w.x, z: w.z, rot })));
const NEW = [
  ...FACES.map((f, i) => ({ kind: 'string_lights', variant: ['festive', 'warm', 'amber', 'icy'][i % 4], ...f })), // 20
  ...FACES.slice(0, 4).map((f) => ({ kind: 'wreath', variant: 'red', ...f })),
  ...FACES.slice(4, 7).map((f) => ({ kind: 'wall_lantern', variant: 'iron', ...f })),
  ...[-18, -16, -14, -12].map((x, i) => ({ kind: 'holiday_tree', variant: ['festive', 'warm', 'gold', 'festive'][i], x, z: 17.5, rot: 0 })),
  ...[-18, -16, -14].map((x, i) => ({ kind: 'snowman', variant: ['tophat', 'woolly', 'bucket'][i], x, z: 20.5, rot: 0 })),
];
/** Diagnostics: PERF_FESTIVE_SKIP=wall_lantern,… leaves those kinds out of the WITH scene. */
const SKIP = new Set((process.env.PERF_FESTIVE_SKIP ?? '').split(',').filter(Boolean));
const STAND = { x: -15, z: 25.5 };
/** Diagnostics: PERF_FESTIVE_TIERS=high,… measures only those tiers. */
const ONLY = (process.env.PERF_FESTIVE_TIERS ?? '').split(',').filter(Boolean);
const TIERS_ALL = [
  { tier: 'high', device: { viewport: { width: 1440, height: 900 } } },
  { tier: 'phone', device: devices['Pixel 7'] },
  { tier: 'safe', device: devices['Pixel 7'] },
];
const TIERS = ONLY.length ? TIERS_ALL.filter((t) => ONLY.includes(t.tier)) : TIERS_ALL;

let plotToken;
async function placeAll(list) {
  // One builder for the whole plot (the lights hang on that builder's own walls).
  const h = await builderClient(server.url, { name: 'Plot', ...(plotToken ? { token: plotToken } : {}) });
  plotToken = h.token;
  const refused = [];
  try {
    for (const p of list) {
      let r = await h.place(p);
      for (let i = 0; i < 20 && !r.ok && r.reason === 'rate_limited'; i++) {
        await sleep(600);
        r = await h.place(p);
      }
      for (let i = 0; i < 3 && !r.ok && r.reason === 'nature' && r.natureId; i++) {
        await h.clear(r.natureId); // a bush or small rock on the plot: clear it as a player would
        await sleep(600);
        r = await h.place(p);
      }
      if (!r.ok) refused.push(`${p.kind}@${p.x},${p.z} r${p.rot}: ${r.reason}`);
    }
  } finally {
    await h.leave();
  }
  return refused;
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

/** One page per tier: the same player, the same nature, the same compiled programs before and after. */
async function openPage(browser, t) {
  const ctx = await browser.newContext(t.device);
  await ctx.addInitScript(`try { localStorage.setItem('elsewhere.gfxTier.v1', JSON.stringify({ choice: ${JSON.stringify(t.tier)} })); } catch {}`);
  const page = await ctx.newPage();
  page.__errors = [];
  page.on('console', (m) => m.type() === 'error' && page.__errors.push(m.text()));
  page.on('pageerror', (e) => page.__errors.push(e.message));
  await page.goto(`${server.url}/?autojoin=1`);
  await waitSnap(page, (s) => s?.local?.ready && s.navReady && s.build?.synced && s.build.count >= WALLS.length && s.weather?.payload, `${t.tier} ready`, 180_000);
  await hopToward(page, STAND, 1.0).catch((e) => log('hop:', e.message.slice(0, 80)));
  return { ctx, page };
}

async function measure(page, t, label) {
  await cameraSettled(page).catch(() => undefined);
  await sleep(4000);
  const samples = [];
  for (let i = 0; i < 6; i++) {
    await sleep(400);
    samples.push(await snap(page));
  }
  const last = samples.at(-1);
  return {
    label,
    tier: last.builtBulbs?.tier ?? t.tier,
    pieces: last.build.count,
    at: { x: Math.round(last.local.x * 10) / 10, z: Math.round(last.local.z * 10) / 10 },
    calls: median(samples.map((s) => s.buildRender.frame.calls)),
    callsRange: [Math.min(...samples.map((s) => s.buildRender.frame.calls)), Math.max(...samples.map((s) => s.buildRender.frame.calls))],
    triangles: median(samples.map((s) => s.buildRender.frame.triangles)),
    buildDrawCalls: last.buildRender.drawCalls,
    buildTriangles: Math.round(last.buildRender.triangles),
    /** The build layer's own draws in the last frame, by pass (main, shadow). */
    passes: last.buildRender.passes ?? null,
    programs: last.buildRender.programs,
    bulbs: last.builtBulbs ?? null,
    winterLights: last.winterLights ? { mounted: last.winterLights.mounted, drawCalls: last.winterLights.drawCalls, triangles: last.winterLights.triangles } : null,
    shadows: last.gfx?.shadows ?? null,
    errors: [...page.__errors],
  };
}

async function adminRemove(ids) {
  for (const id of ids) {
    let r = await fetch(`${server.url}/api/admin/build/pieces/${id}`, { method: 'DELETE', headers: { authorization: `Bearer ${ADMIN_TOKEN}` } });
    for (let i = 0; i < 30 && r.status === 429; i++) {
      await sleep(2000); // the HTTP rate limit
      r = await fetch(`${server.url}/api/admin/build/pieces/${id}`, { method: 'DELETE', headers: { authorization: `Bearer ${ADMIN_TOKEN}` } });
    }
    if (!r.ok && r.status !== 404) log(`admin remove ${id}: HTTP ${r.status} ${(await r.text()).slice(0, 120)}`);
  }
}

mkdirSync(path.dirname(OUT), { recursive: true });
await server.start();
const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, suite: 'perf-festive' });
const result = { at: new Date().toISOString(), scene: { walls: WALLS.length, new: NEW.length }, without: {}, with: {}, delta: {} };
try {
  let refused = await placeAll(WALLS);
  if (refused.length) throw new Error(`walls refused: ${refused.join('; ')}`);
  // Diagnostics: PERF_FESTIVE_SWAP=holiday_tree:plant_tall places another kind in a kind's spots (variant 0).
  const swap = Object.fromEntries((process.env.PERF_FESTIVE_SWAP ?? '').split(',').filter(Boolean).map((x) => x.split(':')));
  const extra = NEW.filter((p) => !SKIP.has(p.kind)).map((p) => (swap[p.kind] ? { ...p, kind: swap[p.kind], variant: PIECES[swap[p.kind]].variants[0].id } : p));
  for (const t of TIERS) {
    const { ctx, page } = await openPage(browser, t);
    try {
      const a = (result.without[t.tier] = await measure(page, t, `${t.tier} without`));
      log('without', t.tier, JSON.stringify(a));
      refused = await placeAll(extra);
      if (refused.length) throw new Error(`new pieces refused: ${refused.join('; ')}`);
      await waitSnap(page, (s) => s.build.count >= WALLS.length + extra.length, 'the new pieces arrive', 30_000);
      const b = (result.with[t.tier] = await measure(page, t, `${t.tier} with`));
      log('with', t.tier, JSON.stringify(b));
      result.delta[t.tier] = { calls: b.calls - a.calls, triangles: b.triangles - a.triangles, programs: b.programs - a.programs, buildDrawCalls: b.buildDrawCalls - a.buildDrawCalls, buildTriangles: b.buildTriangles - a.buildTriangles, bulbs: b.bulbs?.count ?? 0, bulbCalls: b.bulbs?.drawCalls ?? 0 };
      log('delta', t.tier, JSON.stringify(result.delta[t.tier]));
      // Back to the walls only for the next tier.
      const now = (await snap(page)).build.pieces;
      await adminRemove(now.filter((p) => p.kind !== 'wall').map((p) => p.id));
      await waitSnap(page, (s) => s.build.count === WALLS.length, 'back to the walls', 120_000).catch(async (e) => {
        log('left after removal:', JSON.stringify((await snap(page)).build.pieces.filter((p) => p.kind !== 'wall').map((p) => p.kind)));
        throw e;
      });
    } finally {
      await ctx.close();
    }
  }
} finally {
  await browser.close().catch(() => undefined);
  await server.stop();
}
writeFileSync(OUT, `${JSON.stringify(result, null, 2)}\n`);
log(`wrote ${path.relative(ROOT, OUT)}`);
process.exit(0);
