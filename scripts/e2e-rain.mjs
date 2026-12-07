#!/usr/bin/env node
/**
 * Brief RA (cycle 09) — spring showers: rain falling in the snowfall layer (client/src/world/Snowfall.tsx, one
 * Points, one ShaderMaterial, `uRain`), the wet ground (SW-0's painter, `snapshot().snow.cover.wetStep`), the
 * server's rain switches (server/src/weather, WEATHER_PHONE_PARTICLES) and the phone reading's `precip` field,
 * end to end against the REAL production build.
 *
 *   npm run build && npm run e2e:rain
 *
 * Own production server (scripts/lib/server.mjs; port $RAIN_PORT or 2719, fresh temp DATA_DIR, a fixed
 * SESSION_SECRET so the pages keep their sessions over the restarts) with WEATHER_ENABLED=1
 * WEATHER_FORCE=rain:0.8 SEASON_FORCE=spring FESTIVE_FORCE=off DAY_LENGTH_MINUTES=4 and an ADMIN_TOKEN
 * (POST /api/admin/weather changes the weather during the run). Client A: desktop 1440x900 (tier high).
 * Client B: Pixel 7 emulation (tier phone). Client C (check 3): a fresh Pixel 7 page.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A: snapshot().snow.mode 'rain', 0 < count ≤ 2,400; the frame's calls in rain are within +1 of a clear
 *     frame in the same run (the last frames with the layer against the first without it as the admin `clear`
 *     fade ends, as e2e:snow does; plus Settings → "Falling snow and rain" off / on = exactly 1 call); admin
 *     `snow:0.8` then back to `rain:0.8`: the programs (gl.info.programs, = info().programs) are unchanged
 *     after the first precipitation (no snowfall program compiles again)
 *  2. B (phone): no layer before 8 s after the first frame, then ≤ 600 particles in rain; the ground's applied
 *     wet step > 0 (snapshot().snow.cover.wetStep)
 *  3. server restarted with WEATHER_PHONE_PARTICLES=0: B (reconnected) draws no particles, a fresh phone page C
 *     never creates the layer, while both still get the rain sky (rendered rainfall) and wet ground (wetStep
 *     > 0); A (desktop) still rains. Then restarted with the default again.
 *  4. admin `clear`: particles hidden on A and B after the ramp (+ 5 s + the page's clock lag), the payload's
 *     wetness 0, and the applied wet step back to 0 within 120 s
 *  5. a 12 m keyboard walk in rain, as in clear weather (admin `clear`, at the start of the run): zero corrections,
 *     the client's prediction within 0.05 m of the server, and the same walkable cells along the line (cycle 09 QA:
 *     the walk's end point is no longer compared: click-to-move stops within 0.12 m of its last waypoint, per frame); a reading built on the phone page (Settings → Send this reading: the preview
 *     is `buildReading(false)`) has precip 'rain'; zero console / page errors on every page
 *
 * With RAIN_SHOTS (e.g. docs/screenshots/rain): rain by day and at dusk × desktop and Pixel 7 near the Town
 * Square. Env: RAIN_PORT, RAIN_SHOTS (default none), RAIN_CLIENT_DIST (serve another client build),
 * RAIN_VERBOSE=1, E2E_RESULT.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '@elsewhere/shared';
import { HOP_PROGRESS, assert, hopToward, keyboardWalk, sleep, snap, waitSnap } from './lib/browser.mjs';
import { createServer } from './lib/server.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { tempDir } from './lib/tempdir.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.RAIN_PORT ?? 2719);
const SHOTS = shotsDir(process.env.RAIN_SHOTS, null, ROOT);
const ADMIN_TOKEN = `rain-admin-${Math.random().toString(36).slice(2, 14)}`;
const RAMP_MS = CONFIG.weather.rampMs;
const DATA_DIR = tempDir('elsewhere-rain-');
// The harness turns the weather off for every suite unless the suite sets it (Brief WS): this one does.
const baseEnv = {
  WEATHER_ENABLED: '1',
  WEATHER_FORCE: 'rain:0.8',
  WEATHER_FORCE_COVER: '',
  SEASON_FORCE: 'spring',
  FESTIVE_FORCE: 'off',
  RAIN_ENABLED: '',
  WEATHER_PHONE_PARTICLES: '',
  DAY_LENGTH_MINUTES: '4',
  ADMIN_TOKEN,
  SESSION_SECRET: randomBytes(32).toString('hex'),
  ...(process.env.RAIN_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.RAIN_CLIENT_DIST) } : {}),
};
const serverWith = (extra = {}) => createServer({ port: PORT, env: { ...baseEnv, ...extra }, dataDir: DATA_DIR, label: 'rain', verbose: !!process.env.RAIN_VERBOSE });
let server = serverWith();
const BASE = server.url;

const log = (...x) => console.log('[rain]', ...x);
const pageErrors = [];
const out = resultFile('rain', () => pageErrors);
const results = [];
const pages = {};
/** While the server is restarted on purpose, connection noise in the consoles is expected. */
let outage = false;
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  out.add(name, ok, detail);
  console.log(`[rain] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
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
const counters = { A: { corrections: 0 }, B: { corrections: 0 }, C: { corrections: 0 } };
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label} pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (outage && /WebSocket|ERR_CONNECTION_REFUSED|Failed to load resource|Failed to fetch|net::|matchmake|\[net\]/i.test(text)) return;
    pageErrors.push(`${label} console.error: ${text}`);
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

const MEDIUM = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'medium' }, version: 1 })); } catch {}`;
const LOST = `(() => { window.__rainLost = 0; document.addEventListener('webglcontextlost', () => { window.__rainLost++; }, true); })();`;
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
  // A loaded shared machine can take long over one action (a click's follow-up work): wait longer than 30 s.
  page.setDefaultTimeout(90_000);
  if (ctxOpts.hasTouch) page.__touch = true;
  watch(page, label);
  pages[label] = page;
  return page;
}
async function waitRain(page, pred, label, timeout) {
  try {
    return await waitSnap(page, pred, label, timeout);
  } catch (err) {
    const q = await snap(page).catch(() => null);
    throw new Error(`timed out waiting for ${label}: navReady ${q?.navReady}, local ${JSON.stringify(q?.local ?? null)}, snow ${JSON.stringify(q?.snow ?? null).slice(0, 600)}; weather ${JSON.stringify({ payload: q?.weather?.payload, rendered: q?.weather?.rendered })}`);
  }
}
/**
 * Brief TJ (cycle 12): a check that forces server state (an admin weather, a restart with other env) puts it
 * back when it fails, so the next checks start from the suite's own weather. The body calls `restored()` once
 * it has put the state back itself; otherwise `undo` (default: admin reset) runs, and the failure is rethrown.
 */
let restoredFlag = false;
const restored = () => {
  restoredFlag = true;
};
async function restoring(body, undo = () => admin({ reset: true })) {
  restoredFlag = false;
  try {
    return await body();
  } finally {
    if (!restoredFlag) {
      log('restoring the server weather after a failed check');
      await undo().catch((e) => log(`could not restore: ${e?.message ?? e}`));
    }
  }
}
/**
 * Check 1's frame-calls comparison across the admin `clear` fade (Brief TJ, cycle 12). The rain layer is one
 * Points object: the renderer counts its draw in `calls` and nothing in `triangles`. Every other change of
 * the frame between two samples (a keeper or a quad coming into view, a shadow caster) changes the triangles
 * too. So the raining and the clear frame compared are the latest raining sample and the earliest clear one
 * (of the last 4 / first 4, as before) with the SAME triangle count: their difference in calls is what the
 * rain adds. No such pair: no comparison is made and the check fails.
 * Diagnosis (measured on port 2777): with nothing changed but the layer, 107 → 106 at 436,588 triangles; 3 s
 * before the layer went out a 1-call, 2-triangle object came into the frame (106 → 107 calls, 436,586 →
 * 436,588 triangles) and stayed after it. The old comparison (median calls of 4 raining vs 4 clear samples,
 * whatever else changed) counted such an object as rain whenever it came or went between the two windows:
 * cycle 11 run B read 105 vs 103 there (load 8-12, samples further apart under load).
 */
function callsAcrossFade(seq, firstOff) {
  const med = (xs) => [...xs].sort((x, y) => x - y)[xs.length >> 1];
  const rainingSamples = seq.slice(Math.max(0, firstOff - 4), firstOff);
  const clearSamples = seq.slice(firstOff, firstOff + 4);
  let pair = null;
  for (let i = rainingSamples.length - 1; i >= 0 && !pair; i--) {
    const c = clearSamples.find((x) => x.tris === rainingSamples[i].tris);
    if (c) pair = { r: rainingSamples[i], c, tris: c.tris, dtMs: c.t - rainingSamples[i].t };
  }
  return {
    pair,
    raining: pair?.r.calls ?? null,
    clear: pair?.c.calls ?? null,
    medRaining: rainingSamples.length ? med(rainingSamples.map((x) => x.calls)) : null,
    medClear: clearSamples.length ? med(clearSamples.map((x) => x.calls)) : null,
    rainingSamples: rainingSamples.map((x) => `${x.calls}/${x.tris}`),
    clearSamples: clearSamples.map((x) => `${x.calls}/${x.tris}`),
  };
}
/** The snowfall programs are the same after as before (an unrelated first-time object may compile meanwhile). */
function sameSnowPrograms(before, after, label) {
  assert(after.snowPrograms === before.snowPrograms, `${label}: snowfall programs ${before.snowPrograms} → ${after.snowPrograms}`);
  if (after.programs === before.programs && after.programNames.length === before.programNames.length) return `${label} ${after.programs} unchanged (snowfall ${after.snowPrograms})`;
  const left = [...before.programNames];
  const added = [];
  for (const n of after.programNames) {
    const i = left.indexOf(n);
    if (i >= 0) left.splice(i, 1);
    else added.push(n);
  }
  assert(!added.some((n) => /snowfall/.test(n)), `${label}: the snowfall program compiled again: ${added.join(', ')}`);
  return `${label} ${before.programs} → ${after.programs} (snowfall ${after.snowPrograms} unchanged; new, not snowfall: ${added.map((n) => n || '(unnamed)').join(', ') || '-'})`;
}
/** A screenshot at a world hour (shots only): waits for it on the short world day. */
async function shotAt(page, name, pred, label) {
  if (!SHOTS) return;
  await waitSnap(page, pred, `${name}: ${label}`, 5 * 60_000).catch(() => undefined);
  await sleep(1500);
  await shot(page, name);
}
const isDay = (q) => q.snow.night < 0.05 && q.snow.hours > 9 && q.snow.hours < 15;
const isDusk = (q) => q.snow.hours > 17.9 && q.snow.hours < 19.2;
const selfServer = (s) => s.players.find((p) => p.id === s.sessionId);
/**
 * 12 m of open ground east of the Town Square (no path within 5 m). Not e2e:snow's line (z = 5): seen from
 * there, the workshop's roof covers the screen point of (26, 5), so a tap on it walks to the workshop door
 * (Brief QL) and the end point cannot be reached by clicks; nothing covers (26, 0).
 */
const WALK_FROM = { x: 14, z: 0 };
const WALK_TO = { x: 26, z: 0 };
const WALK_STAGE = { x: 24, z: 0 };
/**
 * Brief TJ (cycle 12): the hops that end each walk (to WALK_STAGE, then WALK_TO) ask for 0.1 m. Measured-window
 * runs r-ra5 and w-ra5 (rain + activities at --jobs 2 with an e2e:drag partner, load median 8.8) lost the clear
 * reference walk, so check 5 failed, with "hop gave up at (25.90, 0.02), 0.10 m from target (26.00, 0.00) ...
 * (last tap ground (25.937, -0.006))": the last click's goal was 0.063 m from the target and the walk stopped
 * 0.044 m short of it. Click-to-move arrives when the player is within 0.12 m of its last waypoint, judged per
 * frame (LocalPlayer.tsx), so a frame's step decides where in those 0.12 m it stops, and frames are long under
 * load; the passing runs ended 0.04-0.10 m from (26, 0) (the six logged today). From under HOP_PROGRESS m no tap
 * can make the helper's progress (Brief TS), so it gives up instead of tapping again. The hop still asks for
 * 0.1 m; when it gives up, the walk counts as ended only if click-to-move has arrived on a click whose goal is
 * within 0.1 m of the target (path done, the player within the product's 0.12 m of that goal); anything else
 * fails as before. Check 5 compares no end point (see there), and each walk logs how it ended.
 */
async function hopArrive(page, target, ends) {
  await page.evaluate(() => {
    clearInterval(window.__tjGoalT);
    window.__tjGoal = null;
    window.__tjGoalT = setInterval(() => {
      const g = window.__ELSEWHERE__.snapshot().motion?.path?.goal;
      if (g) window.__tjGoal = { x: g.x, z: g.z };
    }, 50);
  });
  try {
    const s = await hopToward(page, target, 0.1, 60_000);
    ends.push(`(${target.x}, ${target.z}) ${Math.hypot(s.local.x - target.x, s.local.z - target.z).toFixed(3)} m`);
    return s;
  } catch (err) {
    const goal = await page.evaluate(() => window.__tjGoal);
    const s = await snap(page);
    const dT = Math.hypot(s.local.x - target.x, s.local.z - target.z);
    const gT = goal ? Math.hypot(goal.x - target.x, goal.z - target.z) : Infinity;
    const dG = goal ? Math.hypot(s.local.x - goal.x, s.local.z - goal.z) : Infinity;
    if (!/hop gave up/.test(err?.message ?? '') || s.motion?.path || !(dT < HOP_PROGRESS && gT <= 0.1 && dG <= 0.12)) throw err;
    ends.push(`(${target.x}, ${target.z}) ${dT.toFixed(3)} m, arrived on a goal ${gT.toFixed(3)} m from it (${dG.toFixed(3)} m short)`);
    return s;
  } finally {
    await page.evaluate(() => clearInterval(window.__tjGoalT)).catch(() => undefined);
  }
}
async function grassWalk(page, label) {
  // No panel open (a panel takes the keys): its nav button closes it.
  const panel = (await snap(page))?.ui?.panel;
  if (panel) {
    await page.click(`[data-testid=nav-${panel}]`).catch(() => undefined);
    await waitSnap(page, (q) => !q.ui?.panel, `${label}: panel closed`, 30_000);
  }
  await hopToward(page, WALK_FROM, 0.6, 240_000);
  await sleep(800);
  const c0 = counters[label].corrections;
  await keyboardWalk(page, [WALK_TO], { reach: 0.45, timeout: 150_000 });
  const ends = [];
  await hopArrive(page, WALK_STAGE, ends);
  await sleep(600);
  // Cycle 09 QA: record the goal click-to-move was given by the last click (the ground point under the clicked
  // pixel). Where that pixel lands moves by a few cm with the camera's exact pose, so two walks get goals a few cm
  // apart whatever the weather; check 5 compares where each walk ended relative to its own goal.
  await page.evaluate(() => {
    window.__qaGoal = null;
    window.__qaGoalT = setInterval(() => {
      const g = window.__ELSEWHERE__.snapshot().motion?.path?.goal;
      if (g) window.__qaGoal = { x: g.x, z: g.z };
    }, 50);
  });
  await hopArrive(page, WALK_TO, ends);
  await sleep(1500);
  const goal = await page.evaluate(() => {
    clearInterval(window.__qaGoalT);
    return window.__qaGoal;
  });
  const s = await snap(page);
  const me = selfServer(s);
  assert(me, `no server position for ${label}`);
  // Where this client lets a player walk along the line (0.25 m grid, 1 m either side): exact, frame-independent.
  const walkable = await page.evaluate(({ from, to }) => {
    let bits = '';
    for (let x = from.x - 1; x <= to.x + 1 + 1e-9; x += 0.25) for (let z = from.z - 1; z <= from.z + 1 + 1e-9; z += 0.25) bits += window.__ELSEWHERE__.query('isWalkable', x, z) ? '1' : '0';
    return bits;
  }, { from: WALK_FROM, to: WALK_TO });
  return { server: { x: me.x, z: me.z }, local: { x: s.local.x, z: s.local.z }, goal, walkable, corrections: counters[label].corrections - c0, ends };
}
/** The page's lag behind the server clock during a fade (as e2e:snow measures it). */
async function skewOf(page, kind) {
  await waitRain(page, (x) => x.weather.payload?.kind === kind && x.weather.rendered.mix > 0.05, 'the fade under way', 60_000);
  const r = await page.evaluate(() => ({ now: Date.now(), w: window.__ELSEWHERE__.snapshot().weather }));
  // A slow page may only be read once the fade is over: no lag can be measured then (count none).
  if (r.w.rendered.mix >= 0.999) return 0;
  return Math.round(r.now - r.w.payload.since - r.w.rendered.mix * r.w.payload.rampMs);
}
/** Restart the server with other env (as e2e:weather does): every open page rejoins (a new session) with the weather. */
async function restartWith(extra) {
  const open = Object.entries(pages).filter(([, page]) => page && !page.isClosed());
  const sids = Object.fromEntries(await Promise.all(open.map(async ([label, page]) => [label, (await snap(page))?.sessionId])));
  outage = true;
  await server.stop();
  server = serverWith(extra);
  await server.start();
  for (const [label, page] of open) await waitSnap(page, (s) => s?.connection === 'connected' && s.sessionId !== sids[label] && s.weather?.payload, `${label}: rejoined after the restart`, 300_000);
  await sleep(1500);
  outage = false;
}

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
log(`server ${BASE}${baseEnv.CLIENT_DIST ? `; client ${baseEnv.CLIENT_DIST}` : ''}; shots ${SHOTS ?? 'none'}`);
await server.start();
log(`data dir ${server.dataDir}`);
const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'rain' });

let walkClear = null;
try {
  const a = await newPage('A', { viewport: { width: 1440, height: 900 } });
  await a.goto(`${BASE}/?autojoin=1`);
  const sa = await waitRain(a, ready, 'A joined with the weather', 300_000);
  assert(sa.snow.tier === 'high', `A runs at tier ${sa.snow.tier}`);
  const p0 = sa.weather.payload;
  assert(p0.kind === 'rain' && p0.intensity === 0.8 && p0.wetness === 0.8 && p0.season === 'spring' && p0.forced, `A's first weather ${JSON.stringify(p0)}`);

  // Check 5's reference walk: clear weather (admin), at the start of the run, as e2e:snow does for its cover-0 walk.
  try {
    await admin({ weather: 'clear' });
    await waitRain(a, (q) => q.weather.payload?.kind === 'clear' && q.snow.mode === 'none' && q.snow.cover.wetStep === 0 && !q.snow.cover.busy, 'A: clear and dry', RAMP_MS + 120_000);
    walkClear = await grassWalk(a, 'A');
    log(`reference walk (clear): server ${JSON.stringify(walkClear.server)}, goal ${JSON.stringify(walkClear.goal)}, ${walkClear.corrections} corrections; hops ended ${walkClear.ends.join(', ')}`);
  } catch (err) {
    log(`reference walk failed: ${err?.message ?? err}`);
  }
  await admin({ reset: true });

  await check('1. A (high): mode rain, 0 < count ≤ 2,400; frame calls within +1 of a clear frame; admin snow:0.8 → rain:0.8 compiles nothing', () => restoring(async () => {
    // Fully raining: the fade in is over (after the reference walk's clear and the reset it is still under way).
    const s = await waitRain(a, (q) => q.snow.mode === 'rain' && q.snow.visible && q.snow.rain === 1 && q.snow.drawRange >= q.snow.count * 0.75, 'A: raining', RAMP_MS + 60_000);
    assert(s.snow.count > 0 && s.snow.count <= 2400, `count ${s.snow.count}`);
    assert(s.snow.drawRange <= 2400 && s.snow.rain === 1, `drawRange ${s.snow.drawRange}, uRain ${s.snow.rain}`);
    assert(s.snow.drawCalls === 1, `the layer drew ${s.snow.drawCalls} calls in the last frame`);
    assert(s.snow.createdAfterMs > 0, `created in the first frame (${s.snow.createdAfterMs})`);
    const progRain = s.snow;
    await shotAt(a, 'rain-day-desktop', isDay, 'day');
    // Same page, back to back: Settings → Display → "Falling snow and rain" off / on.
    await a.click('[data-testid=nav-settings]');
    await a.locator('[data-testid=snowfall-toggle]').scrollIntoViewIfNeeded();
    const label = await a.locator('[data-testid=snowfall-toggle]').evaluate((el) => (el.closest('label') ?? el.parentElement?.parentElement ?? el).textContent ?? '');
    assert(/Falling snow and rain/.test(label), `toggle label "${label}"`);
    // The layer's own share of the frame: exactly 1 call on, 0 off (counted by the renderer's hook on the
    // Points). The whole frame's calls are listed too, for the record (they also move with the walking keepers).
    const pairs = [];
    for (let i = 0; i < 3; i++) {
      const on = await waitSnap(a, (q) => q.snow.mounted && q.snow.mode === 'rain' && q.snow.drawCalls === 1, 'A: the layer draws one call', 30_000);
      await a.click('[data-testid=snowfall-toggle]');
      const off = await waitSnap(a, (q) => !q.snow.mounted && q.snow.mode === 'none' && q.snow.drawCalls === 0, 'A: falling rain off, no call', 30_000);
      await a.click('[data-testid=snowfall-toggle]');
      await waitSnap(a, (q) => q.snow.mounted && q.snow.visible && q.snow.mode === 'rain', 'A: falling rain back on', 30_000);
      pairs.push(`${on.frame.calls}/${off.frame.calls}`);
    }
    await a.click('[data-testid=nav-settings]');
    // Against a clear frame: admin clear, the last frames with the layer vs the first without, as the fade ends.
    await admin({ weather: 'clear' });
    const seq = [];
    const tc = Date.now();
    while (Date.now() - tc < RAMP_MS + 15_000) {
      const q = await snap(a);
      seq.push({ t: Date.now() - tc, calls: q.frame.calls, tris: q.frame.triangles, drawn: q.snow.visible && q.snow.drawRange > 0, own: q.snow.drawCalls });
      if (seq.filter((x) => !x.drawn).length >= 4) break;
      await sleep(150);
    }
    const firstOff = seq.findIndex((x) => !x.drawn);
    assert(firstOff > 0 && seq.slice(firstOff).every((x) => !x.drawn), `the layer did not go out cleanly: ${JSON.stringify(seq.slice(-8))}`);
    const fade = callsAcrossFade(seq, firstOff);
    if (process.env.RAIN_VERBOSE || !fade.pair || fade.raining - fade.clear > 1) log(`check 1 clear fade, samples around the layer going out: ${JSON.stringify(seq.slice(Math.max(0, firstOff - 6), firstOff + 6))}`);
    assert(fade.pair, `no raining and clear frames with the same triangles to compare (raining ${JSON.stringify(fade.rainingSamples)}, clear ${JSON.stringify(fade.clearSamples)})`);
    const { raining, clear } = fade;
    assert(raining - clear <= 1, `frame calls raining ${raining} vs clear ${clear} (frames of ${fade.pair.tris} triangles, ${fade.pair.dtMs} ms apart; medians ${fade.medRaining} vs ${fade.medClear})`);
    // Snow, then rain again: uniforms only.
    await admin({ weather: 'snow:0.8' });
    const sn = await waitRain(a, (q) => q.snow.mode === 'snow' && q.snow.visible && q.snow.rain === 0, 'A: snowing', RAMP_MS + 30_000);
    await admin({ weather: 'rain:0.8' });
    const rn = await waitRain(a, (q) => q.snow.mode === 'rain' && q.snow.visible && q.snow.rain === 1, 'A: raining again', RAMP_MS + 30_000);
    await sleep(1500);
    const after = (await snap(a)).snow;
    const progLine = `${sameSnowPrograms(progRain, sn.snow, 'rain→snow')}; ${sameSnowPrograms(progRain, after, 'snow→rain')}`;
    const own = after.programNames.filter((n) => /snowfall/.test(n)).length;
    assert(own === 1, `programs named snowfall: ${own}`);
    await admin({ reset: true });
    restored();
    return `count ${s.snow.count}, drawRange ${s.snow.drawRange}, own calls ${s.snow.drawCalls}, uRain ${s.snow.rain}; layer 1 call on / 0 off ×3 (frame calls on/off ${pairs.join(', ')}); frame calls raining ${raining} vs clear ${clear} (Δ ${raining - clear}; same ${fade.pair.tris} triangles, ${fade.pair.dtMs} ms apart; medians ${fade.medRaining} vs ${fade.medClear}); programs ${progLine} (rain drawRange ${rn.snow.drawRange})`;
  }));

  await check('2. B (phone): no layer before 8 s after the first frame; then ≤ 600 particles in rain; applied wet step > 0', async () => {
    const b = await newPage('B', { ...devices['Pixel 7'] });
    await b.goto(`${BASE}/?autojoin=1`);
    // Brief TJ (cycle 12): the clock starts at B's first rain payload (by state), not at the page load, and the
    // gate's reasons are kept over time. Diagnosis (cycle 11 run B log, --jobs 2, load 8-12): B's gate read
    // `no-snow` for 176 s because no rain ever reached it. Check 1 had failed before its `admin({ reset })`,
    // so the admin `clear` it set stayed in force (checks 1, 3 and 4 now restore the weather in a `finally`).
    // The 8 s rule itself is unchanged: no layer before 8 s after B's first frame (createdAfterMs).
    const t0 = Date.now();
    let early = null;
    let before = null;
    let created = null;
    let rainAt = null;
    let createdAt = null;
    const gates = [];
    for (;;) {
      const s = await snap(b).catch(() => null);
      const sn = s?.snow;
      if (rainAt === null && s?.weather?.payload?.kind === 'rain') rainAt = Date.now();
      if (sn) {
        if (gates.at(-1)?.gate !== (sn.created ? 'created' : sn.gateReason)) gates.push({ gate: sn.created ? 'created' : sn.gateReason, ms: Date.now() - t0, sinceFirstFrameMs: sn.sinceFirstFrameMs ?? null, payload: s.weather?.payload?.kind ?? null });
        if (sn.created && sn.createdAfterMs < 8000) early = sn;
        if (!sn.created) before = sn;
        else {
          created = sn;
          createdAt = Date.now();
          break;
        }
      }
      if (rainAt === null && Date.now() - t0 > 300_000) break;
      if (rainAt !== null && Date.now() - rainAt > 180_000) break;
      await sleep(200);
    }
    const gateLine = gates.map((g) => `${g.gate}@${(g.ms / 1000).toFixed(1)}s(${g.payload})`).join(' → ');
    assert(rainAt !== null, `B never got a rain payload in 300 s (gates ${gateLine}; payload ${JSON.stringify((await snap(b).catch(() => null))?.weather?.payload ?? null)})`);
    assert(!early, `B created the layer ${early?.createdAfterMs} ms after its first frame`);
    assert(created, `B never created the layer in 180 s after its first rain payload (gate ${before?.gateReason}, ${before?.sinceFirstFrameMs} ms after the first frame; gates ${gateLine})`);
    assert(created.tier === 'phone', `B runs at tier ${created.tier}`);
    assert(created.createdAfterMs >= 8000, `created ${created.createdAfterMs} ms after the first frame`);
    const s = await waitRain(b, (q) => q.snow.visible && q.snow.drawRange > 0 && q.snow.mode === 'rain', 'B: rain visible', 30_000);
    await sleep(3000);
    const s2 = await snap(b);
    assert(s.snow.count > 0 && s.snow.count <= 600 && s2.snow.drawRange <= 600, `count ${s.snow.count}, drawRange ${s2.snow.drawRange}`);
    const w = await waitRain(b, (q) => q.snow.cover.wetStep > 0 && !q.snow.cover.busy, 'B: wet ground applied', 90_000);
    const lost = await b.evaluate(() => window.__rainLost ?? -1);
    assert(lost === 0, `${lost} webglcontextlost event(s)`);
    await shotAt(b, 'rain-day-phone', isDay, 'day');
    return `created ${created.createdAfterMs} ms after the first frame, ${((createdAt - rainAt) / 1000).toFixed(1)} s after B's first rain payload (gates ${gateLine}); count ${s.snow.count}, drawRange ${s2.snow.drawRange}, mode ${s2.snow.mode}; wet step ${w.snow.cover.wetStep} (eased wetness ${w.weather.rendered.wetness}); programs ${before?.programs} → ${s2.snow.programs}; 0 context losses`;
  });

  await check('3. WEATHER_PHONE_PARTICLES=0: phones draw no particles but keep the rain sky and wet ground; desktop still rains', () => restoring(async () => {
    const b = pages.B;
    assert(b, 'no B from check 2');
    await restartWith({ WEATHER_PHONE_PARTICLES: '0' });
    const sb = await waitRain(b, (q) => q.weather.payload?.particlesOnPhones === false && !q.snow.visible && q.snow.drawRange === 0 && q.snow.mode === 'none', 'B: no particles', 30_000);
    assert(sb.weather.rendered.rainfall > 0.5, `B's rain sky: rendered rainfall ${sb.weather.rendered.rainfall}`);
    assert(sb.snow.cover.wetStep > 0, `B's wet step ${sb.snow.cover.wetStep}`);
    const c = await newPage('C', { ...devices['Pixel 7'] });
    await c.goto(`${BASE}/?autojoin=1`);
    await waitRain(c, ready, 'C joined', 300_000);
    const t0 = Date.now();
    let sc = null;
    while (Date.now() - t0 < 14_000 || !(sc?.snow?.sinceFirstFrameMs > 10_000) || !(sc?.snow?.cover?.wetStep > 0)) {
      sc = await snap(c);
      assert(!sc.snow.created && !sc.snow.mounted && sc.snow.drawRange === 0, `C created the layer: ${JSON.stringify(sc.snow).slice(0, 300)}`);
      assert(Date.now() - t0 < 120_000, `C: wet ground not applied: ${JSON.stringify(sc.snow.cover)}`);
      await sleep(400);
    }
    assert(sc.snow.gateReason === 'phone-particles-off', `C's gate ${sc.snow.gateReason}`);
    assert(sc.weather.rendered.rainfall > 0.5, `C's rain sky: rendered rainfall ${sc.weather.rendered.rainfall}`);
    const sa = await waitRain(pages.A, (q) => q.snow.mode === 'rain' && q.snow.visible && q.snow.drawRange > 0, 'A: still raining', 30_000);
    await c.context().close();
    delete pages.C;
    await restartWith({});
    restored();
    await waitRain(b, (q) => q.weather.payload?.particlesOnPhones === true && q.snow.visible && q.snow.mode === 'rain', 'B: rain back after the default restart', 60_000);
    return `B: hidden, rainfall ${sb.weather.rendered.rainfall.toFixed(2)}, wet step ${sb.snow.cover.wetStep}; C: ${Math.round(sc.snow.sinceFirstFrameMs / 1000)} s without the layer (gate ${sc.snow.gateReason}), rainfall ${sc.weather.rendered.rainfall.toFixed(2)}, wet step ${sc.snow.cover.wetStep}; A drawRange ${sa.snow.drawRange}; default restored, B rains again`;
  }, async () => {
    // Failed with the server still on WEATHER_PHONE_PARTICLES=0 (or the admin weather of a later step): back to the defaults.
    if (Object.values(pages).some((p) => p && !p.isClosed())) await restartWith({});
    else await admin({ reset: true });
  }));

  await check('4. admin clear: particles hidden after the ramp, payload wetness 0, applied wet step 0 within 120 s', () => restoring(async () => {
    const b = pages.B;
    assert(b, 'no B');
    await waitRain(a, (q) => q.snow.visible && q.snow.mode === 'rain', 'A: raining', RAMP_MS + 30_000);
    const t0 = Date.now();
    await admin({ weather: 'clear' });
    const [skewA, skewB] = [await skewOf(a, 'clear'), await skewOf(b, 'clear')];
    const limit = RAMP_MS + 5000;
    const waitHidden = (page, label, skew) => waitRain(page, (q) => !q.snow.visible && q.snow.mode === 'none', `${label}: hidden`, Math.max(1000, t0 + limit + Math.max(0, skew) - Date.now()));
    await Promise.all([waitHidden(a, 'A', skewA), waitHidden(b, 'B', skewB)]);
    const hiddenMs = Date.now() - t0;
    const [qa, qb] = [await snap(a), await snap(b)];
    assert(qa.weather.payload.wetness === 0 && qb.weather.payload.wetness === 0, `payload wetness A ${qa.weather.payload.wetness}, B ${qb.weather.payload.wetness}`);
    await Promise.all([
      waitRain(a, (q) => q.snow.cover.wetStep === 0 && !q.snow.cover.busy, 'A: wet step 0', Math.max(1000, t0 + 120_000 - Date.now())),
      waitRain(b, (q) => q.snow.cover.wetStep === 0 && !q.snow.cover.busy, 'B: wet step 0', Math.max(1000, t0 + 120_000 - Date.now())),
    ]);
    const dryMs = Date.now() - t0;
    restored(); // the admin `clear` stays on purpose: check 5 starts from it (its reference is a clear walk) and resets it
    return `hidden on both after ${(hiddenMs / 1000).toFixed(1)} s (limit ${limit / 1000} s + clock lag A ${skewA} ms, B ${skewB} ms); wetness 0 in both payloads; wet step 0 on both after ${(dryMs / 1000).toFixed(1)} s`;
  }));

  await check('5. 12 m walk in rain: 0 corrections, prediction = server (±0.05 m), the same walkable cells as in clear weather; phone reading precip rain; zero console errors', async () => {
    assert(walkClear, 'the clear reference walk (start of the run) failed');
    await admin({ reset: true });
    const b = pages.B;
    await waitRain(a, (q) => q.snow.mode === 'rain' && q.snow.visible && q.snow.cover.wetStep > 0, 'A: raining, wet', RAMP_MS + 60_000);
    const walkRain = await grassWalk(a, 'A');
    const d = Math.hypot(walkRain.server.x - walkClear.server.x, walkRain.server.z - walkClear.server.z);
    assert(walkClear.corrections === 0 && walkRain.corrections === 0, `corrections: clear walk ${walkClear.corrections}, rain walk ${walkRain.corrections}`);
    // Cycle 09 QA: each walk's end relative to its own last click goal (the goals differ by the clicked pixel's
    // ground point, a few cm, in any weather); the offsets must agree.
    // Cycle 09 QA: the walk's end point is not compared any more. It ends with a click-to-move, which stops
    // when the player is within 0.12 m of the last waypoint, judged per frame (LocalPlayer.tsx), on a goal that
    // moves by a few cm with the clicked pixel: two clear walks differ by up to ~6 cm whatever the weather (5 runs
    // logged in README "Cycle 09 tree"). What rain could change is checked exactly instead: no server correction,
    // the client's prediction equal to the server's position, and the same walkable cells along the line.
    const pr = Math.hypot(walkRain.local.x - walkRain.server.x, walkRain.local.z - walkRain.server.z);
    assert(pr <= 0.05, `rain walk: predicted ${JSON.stringify(walkRain.local)} vs server ${JSON.stringify(walkRain.server)}: ${pr.toFixed(3)} m`);
    assert(walkRain.walkable === walkClear.walkable && walkRain.walkable.includes('1'), `walkable cells along the line differ in rain (${[...walkRain.walkable].filter((c, i) => c !== walkClear.walkable[i]).length} of ${walkRain.walkable.length})`);
    const dGoal = walkClear.goal && walkRain.goal ? Math.hypot(walkRain.goal.x - walkClear.goal.x, walkRain.goal.z - walkClear.goal.z).toFixed(3) : '?';
    // The phone's reading: Settings → Send this reading builds it (buildReading(false)) into the preview.
    await waitRain(b, (q) => q.snow.mode === 'rain' && q.snow.visible, 'B: raining', RAMP_MS + 30_000);
    const tap = (sel) => b.locator(sel).first().tap();
    if ((await snap(b))?.ui?.panel !== 'settings') await tap('[data-testid=nav-settings]');
    await b.waitForSelector('[data-testid=perf-send-open]', { timeout: 30_000 });
    await tap('[data-testid=perf-send-open]');
    await b.waitForSelector('[data-testid=perf-preview-fields] [data-field=precip]', { timeout: 30_000 });
    const precip = await b.$eval('[data-testid=perf-preview-fields] [data-field=precip]', (el) => ({ value: el.getAttribute('data-value'), text: el.textContent }));
    assert(precip.value === 'rain' && /Snow or rain falling\s*Rain/.test(precip.text ?? ''), `precip ${JSON.stringify(precip)}`);
    await tap('[data-testid=perf-preview-cancel]').catch(() => undefined);
    await tap('[data-testid=nav-settings]').catch(() => undefined);
    if (SHOTS) {
      await waitSnap(a, (q) => q.snow.mode === 'rain' && q.snow.drawRange >= q.snow.count * 0.75, 'A: raining at full', RAMP_MS + 30_000).catch(() => undefined);
      await shotAt(a, 'rain-dusk-desktop', isDusk, 'dusk');
      await shot(b, 'rain-dusk-phone');
    }
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return `ends ${d.toFixed(3)} m apart (goals ${dGoal} m apart; not asserted; hops ended: clear ${walkClear.ends.join(', ')}; rain ${walkRain.ends.join(', ')}); rain prediction vs server ${pr.toFixed(3)} m; ${walkRain.walkable.length} walkable-grid cells identical; 0 corrections; phone reading precip ${precip.value} ("${precip.text}"); 0 console errors`;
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
