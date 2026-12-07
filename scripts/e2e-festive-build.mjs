#!/usr/bin/env node
/**
 * Brief BL (cycle 08w) — lights to build, holiday pieces and snowmen, end to end: real browsers against
 * the REAL production build (shared validatePlacement's seasonal gate, server/src/building `place` /
 * `meltSnowmen`, the weather service's gate and admin override, client/src/build/BuiltBulbs.tsx).
 *
 *   npm run build && npm run e2e:festive-build
 *
 * Own production server (scripts/lib/server.mjs; port $FESTIVE_BUILD_PORT or 2706, fresh temp DATA_DIR)
 * with FESTIVE_FORCE=on WEATHER_FORCE=clear WEATHER_FORCE_COVER=0 DAY_LENGTH_MINUTES=4, ADMIN_TOKEN set
 * (the memory-only weather override, POST /api/admin/weather) and BUILD_RANGE=400 (as the other build
 * suites). Desktop A (1440x900, mouse) and Pixel 7 B (touch only), both through `launchBrowser`; low
 * graphics. A protocol observer (scripts/lib/seed.mjs builderClient) records every S2C.buildRemoved.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A builds a wall and places string lights (festive colours) and a wall lantern through the real build
 *     UI; B (Pixel 7) sees both; at night `builtBulbs.count ≥ 10` on both
 *  2. Admin {festive:false}: the wreath and holiday tree vanish from A's palette; a forged build_place of a
 *     wreath is refused `holiday_only`; the string lights stay placeable (palette + a forged place on A's wall)
 *  3. Cover 0: B's palette shows the snowman disabled with its hint; a forged place is refused `needs_snow`.
 *     Admin {cover:0.6} → B places a snowman by tap; A sees it
 *  4. Admin {cover:0} → the snowman is removed on both within 45 s with `by: 'melt'`; A's string lights and
 *     wall are untouched
 *  5. Phone budget: B's draw calls from the bulb layer ≤ 1, `builtBulbs.count ≤ 512` (tier phone); zero
 *     console errors on both
 *
 * Env: FESTIVE_BUILD_PORT, FESTIVE_BUILD_SHOTS (screenshot dir, default none; docs/screenshots/festive-build
 * for the review set, taken after the checks: a cottage with string lights, a lantern and a wreath at night
 * × desktop and phone and by day (desktop), a holiday tree indoors at night, the three snowman looks in
 * snow by day, and — during check 3 — the phone palette with the disabled snowman),
 * FESTIVE_BUILD_CLIENT_DIST (serve another client build; the static server refuses paths containing
 * `.claude/`, so a worktree build is served from a copy outside it), FESTIVE_BUILD_VERBOSE=1, E2E_RESULT.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { PIECES } from '@elsewhere/shared';
import { assert, cameraSettled, choosePiece, closeBuild, hopToward, openBuild, placeHere, rotateTo, sleep, snap, waitSnap, zoomOut } from './lib/browser.mjs';
import { hop } from './lib/phone.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { builderClient } from './lib/seed.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { ROOT, createServer } from './lib/server.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.FESTIVE_BUILD_PORT ?? 2706);
const SHOTS = shotsDir(process.env.FESTIVE_BUILD_SHOTS, null, ROOT);
const VERBOSE = !!process.env.FESTIVE_BUILD_VERBOSE;
const ADMIN_TOKEN = `festive-admin-${Math.random().toString(36).slice(2, 14)}`;
const env = {
  // The harness keeps weather off and the period off for other suites unless asked (Brief WS): this one asks.
  WEATHER_ENABLED: '1',
  FESTIVE_FORCE: 'on',
  WEATHER_FORCE: 'clear',
  WEATHER_FORCE_COVER: '0',
  // The snowman's tile shows only in winter, and the run's own SEASON_FORCE / YETI_* (E2E_WEATHER=on,
  // E2E_YETI=on plans) must not reach this server: it pins the season and keeps the yeti away itself.
  SEASON_FORCE: 'winter',
  SEASON_PHASE_FORCE: '',
  YETI_ENABLED: '0',
  WEATHER_SEED: 'e2e-festive-build',
  DAY_LENGTH_MINUTES: '4',
  ADMIN_TOKEN,
  BUILD_RANGE: '400',
  ...(process.env.FESTIVE_BUILD_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.FESTIVE_BUILD_CLIENT_DIST) } : {}),
};
const server = createServer({ port: PORT, env, label: 'festive-build', verbose: VERBOSE, tmpPrefix: 'elsewhere-festive-build-' });
const BASE = server.url;
const log = (...x) => console.log('[festive-build]', ...x);

const pageErrors = [];
const out = resultFile('festive-build', () => pageErrors);
const results = [];
let a = null;
let b = null;
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  out.add(name, ok, detail);
  log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    record(name, true, `${detail ?? ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`.trim());
  } catch (err) {
    record(name, false, String(err?.message ?? err));
    for (const [label, page] of [['A', a], ['B', b]]) if (page) await shot(page, `fail-${name.split('.')[0]}-${label}`);
  }
}
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label} pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(`${label} console.error: ${m.text()}`);
  });
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 84 }).catch((e) => log('screenshot failed', name, e.message));
}
const ready = (s) => s?.local?.ready && s.build?.synced && s.navReady && s.weather?.payload;
const tap = (page, sel) => (page.__touch ? page.locator(sel).tap() : page.click(sel));

/** The memory-only weather override (Brief WS): POST /api/admin/weather. */
async function adminWeather(body) {
  const res = await fetch(`${BASE}/api/admin/weather`, { method: 'POST', headers: { authorization: `Bearer ${ADMIN_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert(res.ok, `admin weather ${JSON.stringify(body)}: HTTP ${res.status}`);
  return res.json();
}
const payloadOf = async (page) => (await snap(page))?.weather?.payload ?? null;
async function waitPayload(page, pred, label, timeout = 20_000) {
  return waitSnap(page, (s) => s.weather?.payload && pred(s.weather.payload), label, timeout);
}
/** Palette tiles of one tab (data-testid suffixes), with their disabled flag and hint. */
async function tiles(page, category) {
  await tap(page, `[data-testid=build-tab-${category}]`);
  await sleep(150);
  return page.$$eval('[data-testid^=build-piece-]:not([data-testid^=build-piece-hint])', (els) =>
    els.map((e) => ({ kind: e.getAttribute('data-testid').replace('build-piece-', ''), disabled: e.getAttribute('data-disabled') === 'yes', hint: e.querySelector('[data-testid^=build-piece-hint]')?.textContent ?? '' })),
  );
}

/** A's wall (the south wall line of the cottage site, its outside face towards the camera). */
const WALL = { kind: 'wall', x: -17, z: 2, rot: 0, variant: 'cream' };
const FACE_AIM = { x: WALL.x, z: WALL.z + 0.14 };
/** Where A stands to build, B's snowman, where B stands. */
const STAND_A = { x: -16.5, z: 5.5 };
const SNOWMAN = { x: -14.5, z: 5.5 };
const STAND_B = { x: -13, z: 7.5 };

let tokenA = '';
let wallId = '';
let lightsId = '';
let lanternId = '';
let snowmanId = '';
const removed = [];
let observer = null;

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
log(`server ${BASE}${env.CLIENT_DIST ? `; client ${env.CLIENT_DIST}` : ''}; shots ${SHOTS ?? 'none'}`);
await server.start();
log(`data dir ${server.dataDir}`);
const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'festive-build' });
const LOW_GFX = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const ctxB = await browser.newContext({ ...devices['Pixel 7'] });
for (const ctx of [ctxA, ctxB]) await ctx.addInitScript(LOW_GFX);
a = await ctxA.newPage();
b = await ctxB.newPage();
b.__touch = true;
watch(a, 'A(desktop)');
watch(b, 'B(phone)');

try {
  await a.goto(`${BASE}/?autojoin=1`);
  await b.goto(`${BASE}/?autojoin=1`);
  const sa0 = await waitSnap(a, ready, 'A ready (with a weather message)');
  await waitSnap(b, ready, 'B ready (with a weather message)');
  log(`A ${sa0.sessionId}`);
  tokenA = await a.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
  assert(tokenA, 'no session token for A');
  // The observer: every S2C.buildRemoved as the server sends it (its `by`).
  observer = await builderClient(BASE, { name: 'Observer' });
  observer.room.onMessage('build_removed', (m) => removed.push({ ...m, at: Date.now() }));

  await check('1. A builds a wall, string lights (festive) and a wall lantern through the build UI; B sees both; at night builtBulbs.count ≥ 10 on both', async () => {
    const p0 = await payloadOf(a);
    assert(p0.festive === true && p0.snowCover === 0 && p0.kind === 'clear', `start payload ${JSON.stringify(p0)}`);
    await hopToward(a, STAND_A, 1.0);
    await zoomOut(a, 1);
    await openBuild(a);
    // While festive: every new kind is in the palette (the snowman disabled: no snow).
    const decor = await tiles(a, 'decor');
    await shot(a, 'palette-decor-desktop');
    const garden = await tiles(a, 'garden');
    await shot(a, 'palette-garden-desktop');
    for (const k of ['string_lights', 'wall_lantern', 'wreath']) assert(decor.some((t) => t.kind === k), `A's Walls & decor lacks ${k}`);
    assert(garden.some((t) => t.kind === 'holiday_tree'), "A's Garden lacks the holiday tree");
    assert(garden.find((t) => t.kind === 'snowman')?.disabled === true, `snowman tile ${JSON.stringify(garden.find((t) => t.kind === 'snowman'))}`);
    await choosePiece(a, 'wall', { category: 'structure', variant: WALL.variant });
    await rotateTo(a, WALL.rot, { key: true });
    const wall = await placeHere(a, WALL.x, WALL.z);
    assert(wall.kind === 'wall' && wall.rot % 2 === 0, `wall ${JSON.stringify(wall)}`);
    wallId = wall.id;
    await choosePiece(a, 'string_lights', { category: 'decor', variant: 'festive' });
    const lights = await placeHere(a, WALL.x, WALL.z, wall.y + 2.45, { level: 0, aim: FACE_AIM });
    assert(lights.kind === 'string_lights' && lights.variant === 'festive' && lights.rot === 0, `lights ${JSON.stringify(lights)}`);
    lightsId = lights.id;
    await choosePiece(a, 'wall_lantern', { category: 'decor' });
    const lantern = await placeHere(a, WALL.x, WALL.z, wall.y + 2.22, { level: 0, aim: FACE_AIM });
    assert(lantern.kind === 'wall_lantern' && lantern.rot === 0, `lantern ${JSON.stringify(lantern)}`);
    lanternId = lantern.id;
    await closeBuild(a);
    await waitSnap(b, (s) => [lightsId, lanternId, wallId].every((id) => s.build.pieces.some((p) => p.id === id)), 'B has the wall, lights and lantern', 20_000);
    // By day the bulbs are already laid out (small coloured glass); then wait for the evening.
    await waitSnap(a, (s) => s.builtBulbs?.count >= 10, 'A bulb layer', 20_000);
    const night = (s) => s.builtBulbs?.level > 0.6 && s.builtBulbs.count >= 10;
    const na = await waitSnap(a, night, 'night on A (lit bulbs)', 300_000);
    const nb = await waitSnap(b, night, 'night on B (lit bulbs)', 60_000);
    await shot(a, 'check1-lights-night-desktop');
    return `wall ${wallId}, lights ${lightsId}, lantern ${lanternId}; night: A ${na.builtBulbs.count} bulbs (level ${na.builtBulbs.level}), B ${nb.builtBulbs.count} (level ${nb.builtBulbs.level}, tier ${nb.builtBulbs.tier})`;
  });

  await check('2. Admin {festive:false}: wreath and holiday tree leave A’s palette; a forged wreath is refused holiday_only; string lights stay placeable', async () => {
    await adminWeather({ festive: false });
    await waitPayload(a, (p) => p.festive === false && p.forced === true, 'A hears festive:false', 15_000);
    await openBuild(a);
    let decor = [];
    let garden = [];
    const t0 = Date.now();
    for (;;) {
      decor = await tiles(a, 'decor');
      garden = await tiles(a, 'garden');
      if (!decor.some((t) => t.kind === 'wreath') && !garden.some((t) => t.kind === 'holiday_tree')) break;
      assert(Date.now() - t0 < 15_000, `still listed: ${JSON.stringify({ decor: decor.map((t) => t.kind), garden: garden.map((t) => t.kind) })}`);
      await sleep(300);
    }
    assert(decor.some((t) => t.kind === 'string_lights') && decor.some((t) => t.kind === 'wall_lantern'), `lights gone from the palette: ${decor.map((t) => t.kind)}`);
    await closeBuild(a);
    const g = await builderClient(BASE, { name: 'Forger' });
    let forged;
    try {
      forged = await g.place({ kind: 'wreath', variant: 'red', x: WALL.x, z: WALL.z, rot: 2 });
      const tree = await g.place({ kind: 'holiday_tree', variant: 'warm', x: SNOWMAN.x, z: SNOWMAN.z });
      assert(!tree.ok && tree.reason === 'holiday_only', `forged tree ${JSON.stringify(tree)}`);
    } finally {
      await g.leave();
    }
    assert(!forged.ok && forged.reason === 'holiday_only' && forged.message === 'Holiday pieces come out from 1 December to 6 January.', `forged wreath ${JSON.stringify(forged)}`);
    // String lights on the other face of A's wall, with A's own token: still placeable.
    const h = await builderClient(BASE, { token: tokenA });
    let more;
    try {
      more = await h.place({ kind: 'string_lights', variant: 'warm', x: WALL.x, z: WALL.z, rot: 2 });
    } finally {
      await h.leave();
    }
    assert(more.ok, `string lights refused: ${JSON.stringify(more)}`);
    return `palette: decor ${decor.map((t) => t.kind).filter((k) => PIECES[k]?.category === 'decor').length} tiles without the wreath, garden without the tree; forged wreath "${forged.message}"; string lights placed (${more.pieceId})`;
  });

  await check('3. Cover 0: B’s palette shows the snowman disabled with its hint; a forged snowman is refused needs_snow; with cover 0.6 B places one by tap and A sees it', async () => {
    await adminWeather({ festive: true, cover: 0 });
    await waitPayload(b, (p) => p.festive === true && p.snowCover === 0, 'B hears cover 0', 15_000);
    await hop(b, STAND_B, 1.0, 180_000);
    await openBuild(b);
    const garden = await tiles(b, 'garden');
    const sm = garden.find((t) => t.kind === 'snowman');
    assert(sm && sm.disabled && sm.hint === 'Needs snow on the ground', `B's snowman tile ${JSON.stringify(sm)}`);
    await b.locator('[data-testid=build-piece-snowman]').scrollIntoViewIfNeeded().catch(() => undefined);
    await shot(b, 'palette-snowman-disabled-phone');
    const g = await builderClient(BASE, { name: 'Forger2' });
    let forged;
    try {
      forged = await g.place({ kind: 'snowman', variant: 'tophat', x: SNOWMAN.x, z: SNOWMAN.z });
    } finally {
      await g.leave();
    }
    assert(!forged.ok && forged.reason === 'needs_snow' && forged.message === 'A snowman needs snow on the ground.', `forged snowman ${JSON.stringify(forged)}`);
    await adminWeather({ cover: 0.6 });
    await waitPayload(b, (p) => p.snowCover >= 0.25, 'B hears cover 0.6', 15_000);
    const t0 = Date.now();
    while ((await tiles(b, 'garden')).find((t) => t.kind === 'snowman')?.disabled) {
      assert(Date.now() - t0 < 10_000, 'snowman still disabled with snow');
      await sleep(250);
    }
    await choosePiece(b, 'snowman', { category: 'garden', variant: 'woolly' });
    const placed = await placeHere(b, SNOWMAN.x, SNOWMAN.z);
    assert(placed.kind === 'snowman' && placed.variant === 'woolly', `placed ${JSON.stringify(placed)}`);
    snowmanId = placed.id;
    await closeBuild(b);
    await waitSnap(a, (s) => s.build.pieces.some((p) => p.id === snowmanId && p.kind === 'snowman'), 'A sees the snowman', 20_000);
    return `tile "${sm.hint}"; forged "${forged.message}"; B's snowman ${snowmanId} at (${placed.x}, ${placed.z})`;
  });

  await check('4. Admin {cover:0}: the snowman melts on both within 45 s (buildRemoved by "melt"); A’s wall and string lights untouched', async () => {
    assert(snowmanId, 'no snowman from check 3');
    const t0 = Date.now();
    await adminWeather({ cover: 0 });
    const gone = (s) => !s.build.pieces.some((p) => p.id === snowmanId);
    await waitSnap(a, gone, 'A: snowman gone', 45_000);
    await waitSnap(b, gone, 'B: snowman gone', Math.max(1000, 45_000 - (Date.now() - t0)));
    const secs = (Date.now() - t0) / 1000;
    const melt = removed.find((m) => m.ids.includes(snowmanId));
    assert(melt && melt.by === 'melt', `buildRemoved for the snowman: ${JSON.stringify(melt)}`);
    for (const page of [a, b]) {
      const s = await snap(page);
      for (const id of [wallId, lightsId, lanternId]) assert(s.build.pieces.some((p) => p.id === id), `${id} missing after the melt`);
    }
    assert(!removed.some((m) => m.ids.some((id) => [wallId, lightsId, lanternId].includes(id))), `other pieces removed: ${JSON.stringify(removed)}`);
    return `melted after ${secs.toFixed(1)} s (by "${melt.by}", ${melt.ids.length} id(s)); wall, lights, lantern kept`;
  });

  await check('5. Phone budget: B’s bulb layer ≤ 1 draw call, builtBulbs.count ≤ 512 (tier phone); zero console errors on both', async () => {
    const s = await snap(b);
    const bb = s.builtBulbs;
    assert(bb, 'no builtBulbs section on B');
    assert(bb.tier === 'phone', `B's tier ${bb.tier}`);
    assert(bb.cap === 512 && bb.count <= 512 && bb.count >= 10, `B bulbs ${JSON.stringify(bb)}`);
    assert(bb.drawCalls <= 1, `B bulb draw calls ${bb.drawCalls}`);
    const sa = await snap(a);
    assert(sa.builtBulbs.cap === 2048 && sa.builtBulbs.drawCalls <= 1, `A bulbs ${JSON.stringify(sa.builtBulbs)}`);
    assert(pageErrors.length === 0, `console errors: ${pageErrors.slice(0, 5).join(' | ')}`);
    return `B ${bb.count}/${bb.cap} bulbs, ${bb.drawCalls} call, programs ${s.buildRender?.programs ?? '?'}; A ${sa.builtBulbs.count}/${sa.builtBulbs.cap}; 0 console errors`;
  });

  if (SHOTS) {
    try {
      await reviewShots();
    } catch (err) {
      log('review shots failed:', err?.message ?? err);
    }
  }
} catch (err) {
  record('script', false, String(err?.stack ?? err));
} finally {
  await observer?.leave().catch(() => undefined);
  await browser.close().catch(() => undefined);
  await server.stop();
}

/** Review screenshots (FESTIVE_BUILD_SHOTS): staged through the server path with A's token. */
async function reviewShots() {
  await adminWeather({ festive: true, cover: 0.6, weather: 'clear' });
  const h = await builderClient(BASE, { token: tokenA });
  const placeAll = async (list) => {
    for (const p of list) {
      let r = await h.place(p);
      for (let i = 0; i < 10 && !r.ok && r.reason === 'rate_limited'; i++) {
        await sleep(800);
        r = await h.place(p);
      }
      if (!r.ok) log(`shots: ${p.kind}@${p.x},${p.z}: ${r.reason}`);
    }
  };
  try {
    // A 4 x 2 m cottage around A's wall: floors, walls, a doorway, a roof, a wreath on its east wall, a tree inside.
    await placeAll([
      { kind: 'floor', x: -19, z: 1, variant: 'planks' },
      { kind: 'floor', x: -17, z: 1, variant: 'planks' },
      { kind: 'wall', x: -19, z: 0, rot: 0, variant: 'cream' },
      { kind: 'wall', x: -17, z: 0, rot: 0, variant: 'cream' },
      { kind: 'wall', x: -20, z: 1, rot: 1, variant: 'cream' },
      { kind: 'wall', x: -16, z: 1, rot: 1, variant: 'cream' },
      { kind: 'doorway', x: -19, z: 2, rot: 0, variant: 'cream' },
      { kind: 'string_lights', x: -19, z: 2, rot: 0, variant: 'warm' },
      { kind: 'wreath', x: -16, z: 1, rot: 1, variant: 'red' },
      { kind: 'holiday_tree', x: -17.5, z: 1, variant: 'festive' },
      { kind: 'holiday_tree', x: -14.5, z: 5.5, variant: 'warm' },
      { kind: 'roof_peak', x: -19, z: 1, rot: 1, level: 1, variant: 'terracotta' },
      { kind: 'roof_peak', x: -17, z: 1, rot: 1, level: 1, variant: 'terracotta' },
    ]);
  } finally {
    await h.leave();
  }
  // Three snowmen, one per look (three guests: three each at most), in the snow.
  for (const [i, look] of ['tophat', 'woolly', 'bucket'].entries()) {
    const g = await builderClient(BASE, { name: `Snow${i}` });
    try {
      const r = await g.place({ kind: 'snowman', variant: look, x: -16.5 + i * 1.5, z: 6.5 });
      if (!r.ok) log(`shots: snowman ${look}: ${r.reason}`);
    } finally {
      await g.leave();
    }
  }
  await hopToward(a, { x: -15, z: 8 }, 1.2).catch(() => undefined);
  await hop(b, { x: -15, z: 8.5 }, 1.2, 120_000).catch(() => undefined);
  const day = (s) => s.builtBulbs && s.builtBulbs.level < 0.05;
  const night = (s) => s.builtBulbs && s.builtBulbs.level > 0.7;
  await waitSnap(a, day, 'day', 300_000);
  await cameraSettled(a).catch(() => undefined);
  await shot(a, 'cottage-tree-snowmen-day-desktop');
  const closeUp = async (name) => {
    await hopToward(a, { x: -14.2, z: 8.2 }, 0.8).catch(() => undefined);
    for (let i = 0; i < 3; i++) await a.keyboard.press('Equal');
    await sleep(1200);
    await cameraSettled(a).catch(() => undefined);
    await shot(a, name);
    for (let i = 0; i < 3; i++) await a.keyboard.press('Minus');
  };
  await closeUp('tree-snowmen-in-snow-closeup-day-desktop');
  await shot(b, 'snowmen-three-looks-day-phone');
  await waitSnap(a, night, 'night', 300_000);
  await cameraSettled(a).catch(() => undefined);
  await shot(a, 'cottage-tree-lights-night-desktop');
  await closeUp('tree-snowmen-closeup-night-desktop');
  await shot(b, 'cottage-lights-night-phone');
  // Indoors: A walks in through the doorway (the built-interior cutaway opens the room).
  await hopToward(a, { x: -19, z: 3.2 }, 0.8).catch(() => undefined);
  await hopToward(a, { x: -18.6, z: 1.2 }, 0.6).catch(() => undefined);
  await sleep(1500);
  await shot(a, 'holiday-tree-indoors-night-desktop');
}

const failed = results.filter((r) => !r.ok);
log(`${results.length - failed.length}/${results.length} checks passed${pageErrors.length ? `; ${pageErrors.length} console error(s)` : ''}`);
process.exit(failed.length ? 1 : 0);
