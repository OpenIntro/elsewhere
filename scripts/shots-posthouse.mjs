#!/usr/bin/env node
/**
 * Post House (House 3) screenshots for review (dev client required — uses the
 * dev-only URL overrides ?cam= ?time= ?inside= ?quality=).
 *
 *   node scripts/shots-posthouse.mjs [baseUrl] [outDir] [filter]
 *     baseUrl default http://localhost:5173, outDir default docs/screenshots/posthouse
 *
 * Exterior by day and night; interior (cutaway forced open with ?inside=house_3)
 * by day and night on desktop 1440×900 and phone portrait 390×844; the cutaway
 * at two camera rotations. JPEG output. Prints renderer stats per shot; exits 1
 * on console/page errors.
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  ({ chromium } = await import('playwright'));
}

const base = process.argv[2] ?? 'http://localhost:5173';
const outDir = process.argv[3] ?? 'docs/screenshots/posthouse';
const filter = process.argv[4] ?? '';
mkdirSync(outDir, { recursive: true });

// House 3 footprint centre (shared BUILDINGS) and its front (the door faces east-south-east).
const C = { x: -48, z: 15 };
const FRONT = { x: -44.6, z: 15.8 };
const DAY = 0.53;
const NIGHT = 0.93;
const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const shots = [
  { name: 'exterior-day', q: `cam=${FRONT.x},${FRONT.z},34&time=${DAY}&quality=high`, vp: DESK },
  { name: 'exterior-night', q: `cam=${FRONT.x},${FRONT.z},34&time=${NIGHT}&quality=high`, vp: DESK },
  { name: 'exterior-day-close', q: `cam=${FRONT.x},${FRONT.z},70,2.1&time=${DAY}&quality=high`, vp: DESK },
  { name: 'interior-day-desktop', q: `cam=${C.x},${C.z},88&inside=house_3&time=${DAY}&quality=high`, vp: DESK },
  { name: 'interior-night-desktop', q: `cam=${C.x},${C.z},88&inside=house_3&time=${NIGHT}&quality=high`, vp: DESK },
  { name: 'interior-day-phone', q: `cam=${C.x},${C.z},64&inside=house_3&time=${DAY}&quality=medium`, vp: PHONE },
  { name: 'interior-night-phone', q: `cam=${C.x},${C.z},64&inside=house_3&time=${NIGHT}&quality=medium`, vp: PHONE },
  { name: 'cutaway-rotation-a', q: `cam=${C.x},${C.z},88,${Math.PI / 4 + Math.PI / 2}&inside=house_3&time=${DAY}&quality=high`, vp: DESK },
  { name: 'cutaway-rotation-b', q: `cam=${C.x},${C.z},88,${Math.PI / 4 + Math.PI}&inside=house_3&time=${DAY}&quality=high`, vp: DESK },
];
const list = shots.filter((s) => !filter || filter.split(',').some((f) => s.name.includes(f)));

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];
try {
  for (const s of list) {
    const ctx = await browser.newContext({ viewport: s.vp, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`${s.name}: pageerror ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error' || (m.type() === 'warning' && m.text().includes('[world]'))) errors.push(`${s.name}: ${m.text()}`);
    });
    await page.goto(`${base}/?${s.q}`);
    await page.waitForFunction(() => !!window.__ELSEWHERE_WORLD__, null, { timeout: 120_000 });
    await page.addStyleTag({ content: '#root > :not(:first-child), body > div:not(#root) { display: none !important; }' });
    await page.waitForTimeout(6000);
    const info = await page.evaluate(() => window.__ELSEWHERE_WORLD__.info());
    await page.screenshot({ path: `${outDir}/${s.name}.jpg`, type: 'jpeg', quality: 82 });
    console.log(`[shot] ${s.name}: calls=${info.calls} tris=${info.triangles} q=${info.quality}`);
    await ctx.close();
  }
} finally {
  await browser.close();
}
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
