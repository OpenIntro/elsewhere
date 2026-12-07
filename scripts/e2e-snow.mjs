#!/usr/bin/env node
/**
 * Brief SN (cycle 08w) — snow on screen: falling snow (client/src/world/Snowfall.tsx) and the snow lying
 * on the ground (client/src/world/snowCover.ts), end to end against the REAL production build and the
 * server's weather (server/src/weather, Brief WS: env forces and the admin override).
 *
 *   npm run build && npm run e2e:snow
 *
 * Own production server (scripts/lib/server.mjs; port $SNOW_PORT or 2704, fresh temp DATA_DIR) with
 * WEATHER_FORCE=snow:1 WEATHER_FORCE_COVER=0.7 SEASON_FORCE=winter FESTIVE_FORCE=off DAY_LENGTH_MINUTES=4
 * and an ADMIN_TOKEN (POST /api/admin/weather changes the weather during the run). Client A: desktop
 * 1440x900 (tier high). Client B: Pixel 7 emulation (tier phone). Client C: Pixel 7 with the stored
 * graphics mode `safe`.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A (high): snapshot().snow mounted and visible, count ≤ 2,400, the layer draws in one call; in one
 *     page, Settings → Falling snow off / on changes the frame by exactly 1 call (median of 5 pairs); the
 *     whole frame's calls minus the same view's with the weather cleared by the admin override ≤ +1 (the
 *     last frames with the layer against the first without it, as the 90 s fade ends: the keepers walk)
 *  2. B (phone): no Points before 8 s after the world's first frame; after it count ≤ 600; programs
 *     delta of the creation ≤ 1; no webglcontextlost event, no tier trouble recorded
 *  3. C (phone, stored choice safe): no Points ever; the terrain cover is applied (snow.cover.applied ≥ 0.6)
 *  4. admin {weather:"clear"}: Points hidden on A and B within the ramp + 5 s (plus the page's own lag
 *     behind the server clock, measured in the page: its offset is sampled once at the welcome), programs
 *     unchanged (or, if an unrelated first-time object compiled meanwhile, the snow programs unchanged and
 *     none of the new ones a snow program); then {cover:0}: the cover eases to 0 within 60 s
 *  5. a keyboard walk of 12 m across snowy grass (then clicks 2 m short of the end point and on it) ends at the same server
 *     position (±0.05 m) as the same walk with cover 0 at the start of the run, with zero corrections;
 *     zero console / page errors on every page
 *
 * With SNOW_SHOTS (e.g. docs/screenshots/weather): snowing day and night × desktop and phone, the cover
 * only (clear sky) by day × desktop and phone, the safe tier by day.
 * Env: SNOW_PORT, SNOW_SHOTS (default none), SNOW_CLIENT_DIST (serve another client build), SNOW_VERBOSE=1,
 * E2E_RESULT.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '@elsewhere/shared';
import { assert, hopToward, keyboardWalk, query, sleep, snap, waitSnap } from './lib/browser.mjs';
import { createServer } from './lib/server.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.SNOW_PORT ?? 2704);
const SHOTS = shotsDir(process.env.SNOW_SHOTS, null, ROOT);
const ADMIN_TOKEN = `snow-admin-${Math.random().toString(36).slice(2, 14)}`;
const RAMP_MS = CONFIG.weather.rampMs;
// The harness turns the weather off for every suite unless the suite sets it (Brief WS): this one does.
const env = {
  WEATHER_ENABLED: '1',
  WEATHER_FORCE: 'snow:1',
  WEATHER_FORCE_COVER: '0.7',
  SEASON_FORCE: 'winter',
  FESTIVE_FORCE: 'off',
  // Pinned against the run's E2E_YETI=on / YETI_FORCE: winter with snow lying brings the yeti out, and this
  // suite compares programs, frame calls and walk end points.
  SEASON_PHASE_FORCE: '',
  YETI_ENABLED: '0',
  DAY_LENGTH_MINUTES: '4',
  ADMIN_TOKEN,
  ...(process.env.SNOW_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.SNOW_CLIENT_DIST) } : {}),
};
const server = createServer({ port: PORT, env, label: 'snow', verbose: !!process.env.SNOW_VERBOSE, tmpPrefix: 'elsewhere-snow-' });
const BASE = server.url;

const log = (...x) => console.log('[snow]', ...x);
const pageErrors = [];
const out = resultFile('snow', () => pageErrors);
const results = [];
const pages = {};
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  out.add(name, ok, detail);
  console.log(`[snow] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    record(name, true, `${detail ?? ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`.trim());
  } catch (err) {
    record(name, false, String(err?.message ?? err));
    for (const [label, page] of Object.entries(pages)) if (page && !page.isClosed()) await shot(page, `fail-${name.split('.')[0]}-${label}`);
  }
}
/** Corrections on the wire, context losses (counted in the page). */
const counters = { A: { corrections: 0 }, B: { corrections: 0 }, C: { corrections: 0 } };
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label} pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(`${label} console.error: ${m.text()}`);
  });
  page.on('websocket', (ws) => {
    ws.on('framereceived', (f) => {
      const p = f.payload;
      if (typeof p !== 'string' && p?.includes?.('correction')) counters[label].corrections++;
    });
  });
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 84 }).catch((e) => log('screenshot failed', name, e.message));
}

/** A daytime screenshot (shots only): waits for the day if the short world day has gone dark. */
async function dayShot(page, name) {
  if (!SHOTS) return;
  await waitSnap(page, (q) => q.snow.night < 0.05, `${name}: daylight`, 5 * 60_000).catch(() => undefined);
  await sleep(1500);
  await shot(page, name);
}

const MEDIUM = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'medium' }, version: 1 })); } catch {}`;
const SAFE = `try { localStorage.setItem('elsewhere.gfxTier.v1', JSON.stringify({ choice: 'safe', memory: {} })); } catch {}`;
/** Count webglcontextlost events on any canvas (capture phase reaches the document). */
const LOST = `(() => { window.__snowLost = 0; document.addEventListener('webglcontextlost', () => { window.__snowLost++; }, true); })();`;
const ready = (s) => s?.local?.ready && s.navReady && s.build?.synced && s.snow && s.weather?.payload;

async function admin(body) {
  const r = await fetch(`${BASE}/api/admin/weather`, { method: 'POST', headers: { 'content-type': 'application/json', Authorization: `Bearer ${ADMIN_TOKEN}` }, body: JSON.stringify(body) });
  assert(r.ok, `admin weather ${JSON.stringify(body)}: HTTP ${r.status}`);
  return r.json().catch(() => null);
}
async function newPage(label, ctxOpts, inits = []) {
  const ctx = await browser.newContext(ctxOpts);
  for (const s of [MEDIUM, LOST, ...inits]) await ctx.addInitScript(s);
  const page = await ctx.newPage();
  if (ctxOpts.hasTouch) page.__touch = true;
  watch(page, label);
  pages[label] = page;
  return page;
}
/** waitSnap that names the weather and snow state on a timeout. */
async function waitSnow(page, pred, label, timeout) {
  try {
    return await waitSnap(page, pred, label, timeout);
  } catch (err) {
    const q = await snap(page).catch(() => null);
    throw new Error(`timed out waiting for ${label}: snow ${JSON.stringify(q?.snow ?? null)}; weather ${JSON.stringify({ payload: q?.weather?.payload, rendered: q?.weather?.rendered, received: q?.weather?.received })}; frame ${JSON.stringify(q?.frame ?? null).slice(0, 160)}`);
  }
}
/**
 * "No recompile when the snow stops": the program count is unchanged, or, when something unrelated to the
 * weather compiled meanwhile (a first-time view of a night-only or newly seen object during the 90 s fade
 * on a 4-minute day), the programs that exist because of snow are exactly the same and none of the new ones
 * is a snow program. Returns a line for the detail.
 */
function sameSnowPrograms(before, after, label) {
  assert(after.snowPrograms === before.snowPrograms, `${label}: snow programs ${before.snowPrograms} → ${after.snowPrograms}`);
  if (after.programs === before.programs && after.programNames.length === before.programNames.length) return `${label} ${after.programs} unchanged (snow ${after.snowPrograms})`;
  const left = [...before.programNames];
  const added = [];
  for (const n of after.programNames) {
    const i = left.indexOf(n);
    if (i >= 0) left.splice(i, 1);
    else added.push(n);
  }
  assert(!added.some((n) => /snowfall/.test(n)), `${label}: a snow program compiled again: ${added.join(', ')}`);
  return `${label} ${before.programs} → ${after.programs} (names ${before.programNames.length} → ${after.programNames.length}; snow ${after.snowPrograms} unchanged; new, not snow: ${added.map((n) => n || '(unnamed)').join(', ') || '-'}${left.length ? `; gone: ${left.join(', ')}` : ''})`;
}
const selfServer = (s) => s.players.find((p) => p.id === s.sessionId);
/**
 * 12 m of open grass east of the Town Square (no path, no plaza, no terrace within 0.8 m). It ends 3 m short
 * of where it used to (26, 5): from the default view the Workshop's roof is drawn over x ≥ 25.5 there, and a
 * click on a closed roof walks to that building's door (Brief QL), so the end point could not be clicked.
 */
const WALK_FROM = { x: 11, z: 5 };
const WALK_TO = { x: 23, z: 5 };
const WALK_STAGE = { x: 21, z: 5 };
async function grassWalk(page, label) {
  await hopToward(page, WALK_FROM, 0.6, 240_000);
  await sleep(800);
  const c0 = counters[label].corrections;
  await keyboardWalk(page, [WALK_TO], { reach: 0.45, timeout: 150_000 });
  // The end point exactly, approached the same way every time: a click 2 m short of it on the walk's line,
  // then a click on it (click-to-move stops within a few centimetres; from the same side, at the same place).
  await hopToward(page, WALK_STAGE, 0.1, 60_000);
  await sleep(600);
  // The click on the end point must be a plain walk there, not a click on a roof (which walks to a door).
  const endAt = await query(page, 'worldToScreen', WALK_TO.x, WALK_TO.z);
  const end = endAt && (await query(page, 'roofFromScreen', endAt.x, endAt.y));
  assert(!end, `${label}: the end point (${WALK_TO.x}, ${WALK_TO.z}) is under the ${end?.kind} roof ${end?.id} on screen`);
  await hopToward(page, WALK_TO, 0.1, 60_000);
  await sleep(1500);
  const s = await snap(page);
  const me = selfServer(s);
  assert(me, 'no server position for A');
  return { server: { x: me.x, z: me.z }, local: { x: s.local.x, z: s.local.z }, corrections: counters[label].corrections - c0 };
}

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
log(`server ${BASE}${env.CLIENT_DIST ? `; client ${env.CLIENT_DIST}` : ''}; shots ${SHOTS ?? 'none'}`);
await server.start();
log(`data dir ${server.dataDir}`);
const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'snow' });

let walk0 = null;
try {
  const a = await newPage('A', { viewport: { width: 1440, height: 900 } });
  await a.goto(`${BASE}/?autojoin=1`);
  let sa = await waitSnap(a, ready, 'A joined with the weather', 120_000);
  assert(sa.snow.tier === 'high', `A runs at tier ${sa.snow.tier}`);
  const p0 = sa.weather.payload;
  assert(p0.kind === 'snow' && p0.intensity === 1 && Math.abs(p0.snowCover - 0.7) < 0.011 && p0.forced, `A's first weather ${JSON.stringify(p0)}`);

  // Check 5's reference walk: cover 0 (admin), at the start of the run.
  try {
    await admin({ cover: 0 });
    await waitSnap(a, (s) => s.weather.payload?.snowCover === 0 && s.snow.cover.applied === 0 && !s.snow.cover.busy, 'A: cover 0', 90_000);
    walk0 = await grassWalk(a, 'A');
    log(`reference walk (cover 0): server ${JSON.stringify(walk0.server)}, ${walk0.corrections} corrections`);
  } catch (err) {
    log(`reference walk failed: ${err?.message ?? err}`);
  }
  await admin({ reset: true });
  sa = await waitSnap(a, (s) => s.snow.cover.applied >= 0.6 && s.snow.drawRange > 0, 'A: cover back and snowing', 90_000);

  await check('1. A (high): snow layer mounted and visible, count ≤ 2,400, one call; frame calls − the same view cleared ≤ +1', async () => {
    const s = await waitSnap(a, (q) => q.snow.mounted && q.snow.visible && q.snow.drawRange >= q.snow.count * 0.95, 'A: snowing at full', 30_000);
    assert(s.snow.count > 0 && s.snow.count <= 2400, `count ${s.snow.count}`);
    assert(s.snow.drawCalls === 1, `the snow layer drew ${s.snow.drawCalls} calls in the last frame`);
    assert(s.snow.createdAfterMs > 0, `created in the first frame (${s.snow.createdAfterMs})`);
    await dayShot(a, 'snow-day-desktop');
    // In one page, back to back: Settings → Display → Falling snow off / on (the layer leaves / rejoins the
    // scene; weather, cover and everything else stay). Adjacent reads differ by the layer alone, except
    // when a keeper steps in or out of view between them: the median of the pairs is the layer's share.
    await a.click('[data-testid=nav-settings]');
    await a.locator('[data-testid=snowfall-toggle]').scrollIntoViewIfNeeded();
    const pairs = [];
    for (let i = 0; i < 5; i++) {
      await sleep(700);
      const on = (await snap(a)).frame.calls;
      await a.click('[data-testid=snowfall-toggle]');
      await waitSnap(a, (q) => !q.snow.mounted, 'A: falling snow off', 10_000);
      await sleep(700);
      const off = (await snap(a)).frame.calls;
      await a.click('[data-testid=snowfall-toggle]');
      await waitSnap(a, (q) => q.snow.mounted && q.snow.visible, 'A: falling snow back on', 10_000);
      pairs.push(on - off);
    }
    await a.click('[data-testid=nav-settings]');
    const sorted = [...pairs].sort((x, y) => x - y);
    const layerShare = sorted[sorted.length >> 1];
    assert(layerShare === 1, `frame calls with − without the layer (same page): ${pairs.join(', ')}`);
    // The brief's comparison: the same view with the weather cleared by the admin override. The keepers walk
    // in and out of view over the 90 s fade, so the frames compared are the last ones with the layer drawn
    // and the first ones without it (read back to back, ~150 ms apart), as the fade ends.
    const progSnow = (await snap(a)).snow;
    await admin({ weather: 'clear' });
    const seq = [];
    const tc = Date.now();
    while (Date.now() - tc < RAMP_MS + 15_000) {
      const q = await snap(a);
      seq.push({ calls: q.frame.calls, drawn: q.snow.visible && q.snow.drawRange > 0 });
      if (seq.filter((x) => !x.drawn).length >= 4) break;
      await sleep(150);
    }
    const firstOff = seq.findIndex((x) => !x.drawn);
    assert(firstOff > 0 && seq.slice(firstOff).every((x) => !x.drawn), `the layer did not go out cleanly: ${JSON.stringify(seq.slice(-8))}`);
    const med = (xs) => [...xs].sort((x, y) => x - y)[xs.length >> 1];
    const snowing = med(seq.slice(Math.max(0, firstOff - 4), firstOff).map((x) => x.calls));
    const clear = med(seq.slice(firstOff, firstOff + 4).map((x) => x.calls));
    await sleep(1500);
    const progClear = (await snap(a)).snow;
    await admin({ reset: true });
    const delta = snowing - clear;
    assert(delta <= 1, `frame calls snowing ${snowing} vs cleared ${clear}: +${delta} (${JSON.stringify(seq.slice(Math.max(0, firstOff - 4), firstOff + 4))})`);
    const progLine = sameSnowPrograms(progSnow, progClear, 'A');
    return `count ${s.snow.count}, drawRange ${s.snow.drawRange}, own calls ${s.snow.drawCalls}; same page with / without the layer: ${pairs.join(', ')} (median ${layerShare}); frame calls as the fade ended: snowing ${snowing} vs cleared ${clear} (Δ ${delta}); programs ${progLine}`;
  });

  await check('2. B (phone): no Points before 8 s after the first frame; then count ≤ 600, programs Δ ≤ 1; no context loss, no tier trouble', async () => {
    const b = await newPage('B', { ...devices['Pixel 7'] });
    await b.goto(`${BASE}/?autojoin=1`);
    // Poll from the start: the layer must not exist before 8 s after the first frame.
    const t0 = Date.now();
    let early = null;
    let before = null;
    let created = null;
    while (Date.now() - t0 < 180_000) {
      const s = await snap(b).catch(() => null);
      const sn = s?.snow;
      if (sn) {
        if (sn.created && sn.sinceFirstFrameMs !== null && sn.createdAfterMs < 8000) early = sn;
        if (!sn.created) before = sn;
        else {
          created = sn;
          break;
        }
      }
      await sleep(200);
    }
    assert(!early, `B created the snow layer ${early?.createdAfterMs} ms after its first frame`);
    assert(created, `B never created the snow layer (gate ${before?.gateReason}, ${before?.sinceFirstFrameMs} ms after the first frame)`);
    assert(created.tier === 'phone', `B runs at tier ${created.tier}`);
    assert(created.createdAfterMs >= 8000, `created ${created.createdAfterMs} ms after the first frame`);
    const s = await waitSnap(b, (q) => q.snow.visible && q.snow.drawRange > 0, 'B: snow visible', 30_000);
    await sleep(3000);
    const s2 = await snap(b);
    assert(s.snow.count > 0 && s.snow.count <= 600 && s2.snow.drawRange <= 600, `count ${s.snow.count}, drawRange ${s2.snow.drawRange}`);
    const dProg = s2.snow.programs - (before?.programs ?? s2.snow.programs);
    assert(dProg <= 1, `programs ${before?.programs} → ${s2.snow.programs} around the creation`);
    const lost = await b.evaluate(() => window.__snowLost ?? -1);
    assert(lost === 0, `${lost} webglcontextlost event(s)`);
    const mem = await b.evaluate(() => {
      try {
        return JSON.parse(localStorage.getItem('elsewhere.gfxTier.v1') ?? 'null')?.memory ?? null;
      } catch {
        return null;
      }
    });
    assert(!mem || (!mem.pending && !mem.faults), `tier trouble recorded: ${JSON.stringify(mem)}`);
    await dayShot(b, 'snow-day-phone');
    return `created ${created.createdAfterMs} ms after the first frame (last gate before: ${before?.gateReason}); count ${s.snow.count}, drawRange ${s2.snow.drawRange}; programs ${before?.programs} → ${s2.snow.programs}; 0 context losses; tier memory ${JSON.stringify(mem)}`;
  });

  await check('3. C (phone, stored choice safe): no Points ever; terrain cover applied ≥ 0.6', async () => {
    const c = await newPage('C', { ...devices['Pixel 7'] }, [SAFE]);
    await c.goto(`${BASE}/?autojoin=1`);
    const t0 = Date.now();
    let s = null;
    while (Date.now() - t0 < 20_000 || !(s?.snow?.cover?.applied >= 0.6)) {
      s = await snap(c).catch(() => null);
      assert(!s?.snow?.created && !s?.snow?.mounted, `safe created the snow layer: ${JSON.stringify(s?.snow)}`);
      assert(Date.now() - t0 < 120_000, `cover not applied: ${JSON.stringify(s?.snow?.cover)}`);
      await sleep(400);
    }
    assert(s.snow.tier === 'safe', `C runs at tier ${s.snow.tier}`);
    assert(s.snow.gateReason === 'safe-tier', `gate ${s.snow.gateReason}`);
    await dayShot(c, 'snow-safe-day-phone');
    await c.context().close();
    delete pages.C;
    return `${((Date.now() - t0) / 1000).toFixed(0)} s without Points (gate ${s.snow.gateReason}); cover applied ${s.snow.cover.applied} in ${s.snow.cover.steps} upload(s), last pass ${s.snow.cover.lastMs} ms`;
  });

  await check('4. admin clear: Points hidden on A and B within ramp + 5 s, programs unchanged; then cover 0 within 60 s', async () => {
    const b = pages.B;
    assert(b, 'no B from check 2');
    await waitSnap(a, (q) => q.snow.visible && q.snow.drawRange >= q.snow.count * 0.95, 'A: snowing at full again', RAMP_MS + 30_000);
    await waitSnap(b, (q) => q.snow.visible, 'B: snowing', 30_000);
    const progA = (await snap(a)).snow;
    const progB = (await snap(b)).snow;
    const t0 = Date.now();
    await admin({ weather: 'clear' });
    // The fade runs on each client's estimate of the server clock (offset sampled once, at the welcome).
    // A page that was busy when its welcome arrived runs behind by that delay: measure it (this process,
    // the server and the browsers share one machine clock) and allow it on top of ramp + 5 s.
    const skewOf = async (page) => {
      await waitSnow(page, (x) => x.weather.payload?.kind === 'clear' && x.weather.rendered.mix > 0.05 && x.weather.rendered.mix < 0.95, 'the fade under way', 60_000);
      // The page's own clock read in the same task as the fade (a busy page answers late: no outside clock).
      const r = await page.evaluate(() => ({ now: Date.now(), w: window.__ELSEWHERE__.snapshot().weather }));
      return Math.round(r.now - r.w.payload.since - r.w.rendered.mix * r.w.payload.rampMs);
    };
    const [skewA, skewB] = [await skewOf(a), await skewOf(b)];
    if (Math.max(skewA, skewB) > 2000) log(`client clocks behind the server: A ${skewA} ms, B ${skewB} ms (welcome-time offset)`);
    const limit = RAMP_MS + 5000;
    const waitHidden = (page, label, skew) => waitSnow(page, (q) => !q.snow.visible, `${label}: hidden`, Math.max(1000, t0 + limit + Math.max(0, skew) - Date.now()));
    await Promise.all([waitHidden(a, 'A', skewA), waitHidden(b, 'B', skewB)]);
    const hiddenMs = Date.now() - t0;
    await sleep(2000);
    const [sa2, sb2] = [await snap(a), await snap(b)];
    const progLine = `${sameSnowPrograms(progA, sa2.snow, 'A')}; ${sameSnowPrograms(progB, sb2.snow, 'B')}`;
    assert(sa2.snow.mounted && sb2.snow.mounted, 'the layer was taken out instead of hidden');
    await dayShot(a, 'cover-day-desktop');
    await dayShot(b, 'cover-day-phone');
    const t1 = Date.now();
    await admin({ cover: 0 });
    await Promise.all([
      waitSnap(a, (q) => q.snow.cover.applied === 0 && !q.snow.cover.busy, 'A: cover 0', 60_000),
      waitSnap(b, (q) => q.snow.cover.applied === 0 && !q.snow.cover.busy, 'B: cover 0', 60_000),
    ]);
    return `hidden on both after ${(hiddenMs / 1000).toFixed(1)} s (limit ${limit / 1000} s + client clock lag: A ${skewA} ms, B ${skewB} ms); programs ${progLine}; cover 0 after ${((Date.now() - t1) / 1000).toFixed(1)} s`;
  });

  await check('5. 12 m keyboard walk across snowy grass ends where the cover-0 walk did (±0.05 m), zero corrections; zero console errors', async () => {
    assert(walk0, 'the reference walk (cover 0) at the start of the run failed');
    await admin({ reset: true });
    await waitSnap(a, (q) => q.snow.cover.applied >= 0.6 && !q.snow.cover.busy, 'A: snowy cover', 90_000);
    const walk1 = await grassWalk(a, 'A');
    const d = Math.hypot(walk1.server.x - walk0.server.x, walk1.server.z - walk0.server.z);
    assert(walk0.corrections === 0 && walk1.corrections === 0, `corrections: cover 0 walk ${walk0.corrections}, snowy walk ${walk1.corrections}`);
    assert(d <= 0.05, `server end ${JSON.stringify(walk1.server)} vs cover-0 ${JSON.stringify(walk0.server)}: ${d.toFixed(3)} m`);
    const pred = Math.hypot(walk1.local.x - walk1.server.x, walk1.local.z - walk1.server.z);
    assert(pred <= 0.05, `predicted ${JSON.stringify(walk1.local)} vs server ${JSON.stringify(walk1.server)}`);
    if (SHOTS) {
      // Night shots (DAY_LENGTH_MINUTES=4): snowing after dark on both.
      await waitSnap(a, (q) => q.snow.visible && q.snow.drawRange >= q.snow.count * 0.95, 'A: snowing at full', RAMP_MS + 30_000);
      await waitSnap(a, (q) => q.snow.night > 0.9, 'A: night', 5 * 60_000);
      await sleep(2000);
      await shot(a, 'snow-night-desktop');
      if (pages.B) await shot(pages.B, 'snow-night-phone');
    }
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return `cover-0 end ${JSON.stringify(walk0.server)}, snowy end ${JSON.stringify(walk1.server)} (${d.toFixed(3)} m); 0 corrections; 0 console errors`;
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
