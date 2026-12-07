#!/usr/bin/env node
/**
 * "Show where I can build" screenshots for review (dev client required: uses the dev-only world hook
 * `__ELSEWHERE_WORLD__.set({ time })` to switch day / night without reloading).
 *
 *   node scripts/shots-overlay.mjs [baseUrl] [outDir] [filter]
 *     baseUrl default http://localhost:5173, outDir default docs/screenshots/build
 *     (files overlay-*.jpg; launched through scripts/lib/gfx.mjs launchBrowser, full quality under docs/)
 *
 * A real player joins (?autojoin=1), walks there, enters build mode and waits for the overlay:
 *  - desktop 1440x900: a path edge, a bush patch and a slope, each by day and by night;
 *  - phone portrait 390x844 and phone landscape 844x390 (touch): a path edge, landscape by day and night.
 * Checks on the way (exit 1 on failure or any console / page error):
 *  - snapshot().buildOverlay.calls === 1 in build mode and 0 outside it;
 *  - with the toggle remembered off (storage), build mode draws no overlay.
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { assert, closeBuild, hopToward, openBuild, press, route, sleep, snap, waitSnap } from './lib/browser.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { ROOT } from './lib/server.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const base = process.argv[2] ?? 'http://localhost:5173';
const outDir = path.resolve(ROOT, process.argv[3] ?? 'docs/screenshots/build');
const filter = process.argv[4] ?? '';
mkdirSync(outDir, { recursive: true });
const log = (...a) => console.log('[shots-overlay]', ...a);

/** Spots (scanned with computeOverlay; see client/test/buildableOverlay.test.ts): */
const PATH_EDGE = { x: 11, z: 2 }; // the square's east edge and the lane leaving it
const PATH_EDGE_NEAR = { x: -7, z: 11 }; // a few steps from the spawn (phones)
const BUSHES = { x: 38, z: -7 }; // open land with a bush patch, east of the Workshop
// Open hillside south of the town: ~125 cells too steep for a foundation, buildable and protected land around,
// few trees (scanned with computeOverlay). Reached from the spawn along a shared-collision route.
const SLOPE = { x: 0, z: -61 };
const DAY = 0.53;
const NIGHT = 0.93;
const DESK = { width: 1440, height: 900 };
const PORTRAIT = { width: 390, height: 844 };
const LAND = { width: 844, height: 390 };
const want = (name) => !filter || filter.split(',').some((f) => name.includes(f));

const errors = [];
function watch(page, label) {
  page.on('pageerror', (e) => errors.push(`${label}: pageerror ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`${label}: ${m.text()}`);
  });
}
async function setTime(page, t) {
  await page.evaluate((v) => window.__ELSEWHERE_WORLD__?.set({ time: v }), t);
  await sleep(1500);
}
async function enterBuild(page) {
  if (!page.__touch) return openBuild(page);
  if (!(await page.$('[data-testid=build-dock]'))) await press(page, '[data-testid=nav-build]');
  await page.waitForSelector('[data-testid=build-dock]', { timeout: 20_000 });
  await waitSnap(page, (s) => s.build?.synced && s.build.mode !== 'off', 'build mode on', 30_000);
}
async function leaveBuild(page) {
  if (!page.__touch) return closeBuild(page);
  await press(page, '[data-testid=build-done]');
  await waitSnap(page, (s) => s.build?.mode === 'off', 'build mode off', 15_000);
}
/** In build mode: the overlay drawn, exactly one call. */
async function overlayShown(page, label) {
  const s = await waitSnap(page, (q) => q.buildOverlay?.cells > 0 && q.buildOverlay.calls === 1, `${label}: overlay drawn`, 30_000);
  assert(s.buildOverlay.callsOk, `${label}: ${JSON.stringify(s.buildOverlay)}`);
  return s.buildOverlay;
}
async function shot(page, name) {
  if (!want(name)) return;
  await sleep(1200);
  await page.screenshot({ path: path.join(outDir, `${name}.jpg`), type: 'jpeg', quality: 82 });
  const o = (await snap(page)).buildOverlay;
  const info = await page.evaluate(() => window.__ELSEWHERE_WORLD__?.info());
  log(`${name}: cells ${o.cells} (${JSON.stringify(o.counts)}), overlay calls ${o.calls}, frame calls ${info?.calls}, rebuild ${o.rebuildMs} ms`);
}
async function join(ctx, label, touch = false) {
  const page = await ctx.newPage();
  page.__touch = touch;
  watch(page, label);
  await page.goto(`${base}/?autojoin=1&time=${DAY}`);
  await waitSnap(page, (s) => s.connection === 'connected' && s.local.ready && s.build?.synced, `${label}: joined`, 120_000);
  await sleep(1500);
  return page;
}

const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: outDir, suite: 'shots-overlay' });
try {
  // Desktop: path edge, bush patch, slope.
  {
    const ctx = await browser.newContext({ viewport: DESK, deviceScaleFactor: 1 });
    const page = await join(ctx, 'desktop');
    await hopToward(page, PATH_EDGE, 1.2);
    // Outside build mode: no overlay call.
    await sleep(800);
    const off = (await snap(page)).buildOverlay;
    assert(off.calls === 0 && off.callsOk, `outside build mode: ${JSON.stringify(off)}`);
    await enterBuild(page);
    await overlayShown(page, 'desktop path edge');
    await shot(page, 'overlay-desktop-path-day');
    await setTime(page, NIGHT);
    await shot(page, 'overlay-desktop-path-night');
    await setTime(page, DAY);
    await leaveBuild(page);
    await sleep(800);
    const after = (await snap(page)).buildOverlay;
    assert(after.calls === 0, `after leaving build mode: ${JSON.stringify(after)}`);
    log(`calls: build mode 1, outside ${off.calls} / ${after.calls}`);
    if (want('overlay-desktop-bushes')) {
      await hopToward(page, BUSHES, 1.5, 300_000);
      await enterBuild(page);
      await overlayShown(page, 'desktop bushes');
      await shot(page, 'overlay-desktop-bushes-day');
      await setTime(page, NIGHT);
      await shot(page, 'overlay-desktop-bushes-night');
      await setTime(page, DAY);
      await leaveBuild(page);
    }
    await ctx.close();
  }
  // Desktop: the slope (a fresh player from the spawn), day and night.
  if (want('overlay-desktop-slope')) {
    const ctx = await browser.newContext({ viewport: DESK, deviceScaleFactor: 1 });
    const page = await join(ctx, 'desktop-slope');
    const at = (await snap(page)).local;
    for (const w of route({ x: at.x, z: at.z }, SLOPE).slice(1)) await hopToward(page, w, 1.5, 300_000);
    await enterBuild(page);
    await overlayShown(page, 'desktop slope');
    await shot(page, 'overlay-desktop-slope-day');
    await setTime(page, NIGHT);
    await shot(page, 'overlay-desktop-slope-night');
    await ctx.close();
  }
  // Phones (touch): portrait, landscape (day and night).
  for (const [label, vp, times] of [
    ['portrait', PORTRAIT, [['day', DAY]]],
    ['landscape', LAND, [['day', DAY], ['night', NIGHT]]],
  ]) {
    if (!want(`overlay-phone-${label}`)) continue;
    const ctx = await browser.newContext({ ...devices['Pixel 7'], viewport: vp, screen: vp });
    const page = await join(ctx, label, true);
    await hopToward(page, PATH_EDGE_NEAR, 1.2);
    await enterBuild(page);
    await overlayShown(page, label);
    for (const [t, v] of times) {
      await setTime(page, v);
      await shot(page, `overlay-phone-${label}-path-${t}`);
    }
    await ctx.close();
  }
  // The toggle remembered off: build mode, no overlay.
  {
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 700 } });
    await ctx.addInitScript(() => {
      try {
        localStorage.setItem('elsewhere.buildOverlay.v1', 'off');
      } catch {}
    });
    const page = await join(ctx, 'toggle-off');
    await enterBuild(page);
    await sleep(1500);
    const o = (await snap(page)).buildOverlay;
    assert(o.on === false && o.calls === 0 && o.callsOk, `toggle off: ${JSON.stringify(o)}`);
    log(`toggle remembered off: on ${o.on}, calls ${o.calls}`);
    await ctx.close();
  }
} catch (err) {
  errors.push(String(err?.stack ?? err));
} finally {
  await browser.close();
}
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
log('done');
