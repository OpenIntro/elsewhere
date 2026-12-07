#!/usr/bin/env node
/**
 * Screenshots: houses propped level on sloping ground and a cleared grove
 * (dev client + a scratch dev server; uses the dev-only URL overrides ?cam= ?time= ?quality=).
 *
 *   PORT=2697 BUILD_RANGE=400 BUILD_RATE_CAPACITY=1000 BUILD_RATE_PER_SECOND=1000 BUILD_CLEAR_DAILY=200 \
 *     DATA_DIR=<dir> npm run dev -w server   (and the Vite client with VITE_SERVER_PORT=2697)
 *   node scripts/terrain-screenshots.mjs [devUrl] [serverUrl] [outDir]
 *
 * Stages through the real server path (scripts/lib/seed.mjs): a 4x4 house with a gable roof on a 0.87 m
 * slope (floors, walls, a doorway, a window, roof) and a grove of trees cleared (the densest cluster of
 * clearable trees); the hut e2e:terrain built is shot too when the data dir has it. Day, desktop
 * 1440x900 and phone 390x844. Exits 1 on console / page errors.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { PIECES, clearableNature } from '@elsewhere/shared';
import { builderClient } from './lib/seed.mjs';
import { sleep, waitSnap } from './lib/browser.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const dev = process.argv[2] ?? 'http://localhost:5173';
const srv = process.argv[3] ?? 'http://localhost:2567';
const outDir = process.argv[4] ?? 'docs/screenshots/build';
mkdirSync(outDir, { recursive: true });
const errors = [];
const HOUSE = { x: -52, z: 4 };
const HUT = { x: -12, z: -12 };

// --- the grove: the clearable tree with the most clearable trees within 7 m, and those ---
const trees = [...clearableNature().values()].filter((n) => n.kind === 'tree');
const grove = trees
  .map((t) => ({ t, near: trees.filter((u) => Math.hypot(u.position.x - t.position.x, u.position.z - t.position.z) < 7) }))
  .sort((a, b) => b.near.length - a.near.length)[0];
const G = { x: grove.near.reduce((s, n) => s + n.position.x, 0) / grove.near.length, z: grove.near.reduce((s, n) => s + n.position.z, 0) / grove.near.length };

// --- stage ---
{
  const ivy = await builderClient(srv, { name: 'Ivy' });
  const refused = [];
  const put = async (p) => {
    let r = await ivy.place({ variant: PIECES[p.kind].variants[0].id, level: 0, rot: 0, ...p });
    if (!r.ok && r.natureId) {
      await ivy.clear(r.natureId);
      r = await ivy.place({ variant: PIECES[p.kind].variants[0].id, level: 0, rot: 0, ...p });
    }
    if (!r.ok) refused.push(`${p.kind}@${p.x},${p.z} ${r.reason}`);
  };
  const { x, z } = HOUSE;
  for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) await put({ kind: 'floor', x: x + dx, z: z + dz, variant: 'planks' });
  for (const dx of [-1, 1]) {
    await put({ kind: 'wall', x: x + dx, z: z - 2, variant: 'cream' });
    await put({ kind: dx < 0 ? 'doorway' : 'wall_window', x: x + dx, z: z + 2, variant: 'cream' });
  }
  for (const dz of [-1, 1]) {
    await put({ kind: 'wall', x: x - 2, z: z + dz, rot: 1, variant: 'cream' });
    await put({ kind: 'wall_window', x: x + 2, z: z + dz, rot: 1, variant: 'cream' });
  }
  await put({ kind: 'house_roof', x, z, rot: 1, level: 1, params: { w: 4, d: 4, style: 'gable', pitch: 1 } });
  for (const n of grove.near) {
    const r = await ivy.clear(n.id);
    if (!r.ok && r.reason !== 'already_cleared') refused.push(`clear ${n.id} ${r.reason}`);
  }
  await ivy.leave();
  console.log(`[stage] grove of ${grove.near.length} at (${G.x.toFixed(1)}, ${G.z.toFixed(1)}); refused: ${refused.length ? refused.join('; ') : 'none'}`);
}

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
async function shoot(view, name, cam, need = null) {
  const ctx = await browser.newContext(view === 'phone' ? { ...devices['iPhone 13'], viewport: { width: 390, height: 844 } } : { viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: pageerror ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${name}: ${m.text()}`));
  await page.goto(`${dev}/?autojoin=1&time=0.45&quality=${view === 'phone' ? 'medium' : 'high'}&cam=${cam.join(',')}`);
  const joined = await waitSnap(page, (s) => s.local?.ready && s.build?.synced && s.build.count > 0, 'joined', 120_000);
  // The e2e:terrain hut is only there when the data dir has it: without it the view is empty ground.
  if (need && !joined.build.pieces.some((p) => Math.abs(p.x - need.x) <= 1.5 && Math.abs(p.z - need.z) <= 1.5)) {
    console.log(`[skip] ${name}: no pieces at (${need.x}, ${need.z}) in this data dir (run e2e:terrain with TERRAIN_DATA_DIR first)`);
    await ctx.close();
    return;
  }
  await page.addStyleTag({ content: '.hud > * { visibility: hidden !important; }' });
  await sleep(5000);
  await page.screenshot({ path: `${outDir}/${name}.jpg`, type: 'jpeg', quality: 82 });
  console.log(`[shot] ${name}`);
  await ctx.close();
}
try {
  for (const view of ['desktop', 'phone']) {
    const z = view === 'desktop' ? 1 : 0.62;
    await shoot(view, `slope-house-propped-${view}`, [HOUSE.x - 1.2, HOUSE.z - 0.8, 86 * z, Math.PI / 4]);
    await shoot(view, `slope-hut-propped-${view}`, [HUT.x - 0.8, HUT.z - 0.6, 110 * z, Math.PI / 4], HUT);
    await shoot(view, `cleared-grove-${view}`, [G.x - 1, G.z - 1, 52 * z, Math.PI / 4]);
  }
} finally {
  await browser.close();
}
if (errors.length) {
  console.log('[errors]');
  for (const e of errors) console.log('  ', e);
  process.exit(1);
}
console.log('[errors] none');
