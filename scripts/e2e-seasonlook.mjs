#!/usr/bin/env node
/**
 * Brief SL (cycle 10) — seasons you can read, end to end against the REAL production build: a cool winter, snowdrops
 * you can see, a green spring and rain you can see by day (client/src/world/seasonLook.ts, env.ts, Lighting.tsx,
 * Snowfall.tsx, Nature.tsx). Uniform values and CPU recolouring only: no program, light or draw call is added.
 *
 *   npm run build && npm run e2e:seasonlook
 *
 * Own production server (scripts/lib/server.mjs; port $SEASONLOOK_PORT or 2722, fresh temp DATA_DIR) with the
 * weather on (E2E_WEATHER=on for its own server: WEATHER_ENABLED=1, WEATHER_FORCE=clear, WEATHER_FORCE_COVER=0,
 * FESTIVE_FORCE=off, no season or phase force), DAY_LENGTH_MINUTES=8 (a fresh world starts at 07:12, so noon comes
 * 1.6 min after boot and every 8 min), an ADMIN_TOKEN (the admin override drives the phase and the weather), and the
 * server's clock moved to 13 April 2027 12:00 UTC through a Node preload written to a temp dir (spring at progress
 * ≈ 0.19 by the date: the admin override always forces progress 0.5, so "spring at 0.2" is the date's own phase).
 * Client A: desktop 1440x900. Client B: Pixel 7 (tier phone). No walks: everything is read where both arrive.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A, deep_winter, no snow, noon: the ground at a fixed open-grass point has b ≥ r on screen; the season light is
 *     applied (snapshot().seasonLook.light, winterLook 'cool'); pine templates = baked, oak recoloured
 *  2. late_winter: the flower meshes drawn at the late-winter share (½), petalScale > 1 and the flower templates'
 *     positions moved; admin → summer: every template's positions hash and colour hash equal the baked ones
 *  3. spring at progress ≈ 0.2 (the date, admin phase cleared): an oak canopy sample greener (g − r larger) than at
 *     summer in the same run
 *  4. rain:0.8 (admin, started at dawn so the 90 s ramp ends before noon) at noon on A and B: sun ≤ 40 % of its clear
 *     value, light.shadow.intensity ≤ 0.5, programs unchanged after the first precipitation, calls within +1 of clear
 *  5. B at deep_winter and in rain: no context loss, ≤ 600 particles; zero console errors on both pages
 *
 * Screenshots (SEASONLOOK_SHOTS=docs/screenshots/seasonlook): a separate run (the checks are skipped) that shoots
 * every look at noon (rain also at dusk) on desktop and Pixel 7, at the Town Square, then (best effort, walked with
 * the shared hop helper) at a woods edge and in the Cove Meadow. SEASONLOOK_DAY_MINUTES (default 8) lengthens the
 * day so a whole set fits in one noon (e.g. 24). SEASONLOOK_CLIENT_DIST serves another client build (the owner's
 * WINTER_LOOK = 'warm' comparison: SEASONLOOK_SHOT_PREFIX=warm SEASONLOOK_LOOKS=deep-winter).
 * Env: SEASONLOOK_PORT, SEASONLOOK_SHOTS, SEASONLOOK_DAY_MINUTES, SEASONLOOK_CLIENT_DIST, SEASONLOOK_SHOT_PREFIX,
 * SEASONLOOK_LOOKS (comma list), SEASONLOOK_PLACES (comma list: square,woods,meadow), SEASONLOOK_VERBOSE=1, E2E_RESULT.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { assert, hopToward, keyboardWalk, query, sleep, snap, waitSnap } from './lib/browser.mjs';
import { createServer } from './lib/server.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { tempDir } from './lib/tempdir.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.SEASONLOOK_PORT ?? 2722);
const SHOTS = shotsDir(process.env.SEASONLOOK_SHOTS, null, ROOT);
const DAY_MIN = Number(process.env.SEASONLOOK_DAY_MINUTES ?? 8);
const PREFIX = process.env.SEASONLOOK_SHOT_PREFIX ? `${process.env.SEASONLOOK_SHOT_PREFIX}-` : '';
const ADMIN_TOKEN = `seasonlook-admin-${Math.random().toString(36).slice(2, 14)}`;
const SWITCH_MS = 30_000;

// The server's clock: 13 April 2027 12:00 UTC at start (spring, progress 12.5 / 61 days ≈ 0.2), moving in real time.
const CLOCK_TARGET = Date.UTC(2027, 3, 13, 12, 0, 0);
const clockDir = tempDir('elsewhere-seasonlook-clock-');
const PRELOAD = path.join(clockDir, 'clock.mjs');
writeFileSync(
  PRELOAD,
  `const off = Number(process.env.SEASONLOOK_CLOCK_OFFSET_MS) || 0;
const Real = Date;
const realNow = Real.now.bind(Real);
class ShiftedDate extends Real {
  constructor(...a) { if (a.length === 0) super(realNow() + off); else super(...a); }
  static now() { return realNow() + off; }
}
globalThis.Date = ShiftedDate;
`,
);

// This suite's server is not pinned to summer (E2E_WEATHER=on: the harness passes the env through as is).
process.env.E2E_WEATHER = 'on';
const env = {
  WEATHER_ENABLED: '1',
  WEATHER_FORCE: 'clear',
  WEATHER_FORCE_COVER: '0',
  FESTIVE_FORCE: 'off',
  SEASON_FORCE: '',
  SEASON_PHASE_FORCE: '',
  RAIN_ENABLED: '',
  WEATHER_PHONE_PARTICLES: '',
  DAY_LENGTH_MINUTES: String(DAY_MIN),
  ADMIN_TOKEN,
  NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import ${pathToFileURL(PRELOAD).href}`.trim(),
  SEASONLOOK_CLOCK_OFFSET_MS: String(CLOCK_TARGET - Date.now()),
  ...(process.env.SEASONLOOK_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.SEASONLOOK_CLIENT_DIST) } : {}),
};
const server = createServer({ port: PORT, env, label: 'seasonlook', verbose: !!process.env.SEASONLOOK_VERBOSE, tmpPrefix: 'elsewhere-seasonlook-' });
const BASE = server.url;

const log = (...x) => console.log('[seasonlook]', ...x);
const pageErrors = [];
const out = resultFile('seasonlook', () => pageErrors);
const results = [];
const pages = {};
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  out.add(name, ok, detail);
  console.log(`[seasonlook] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    record(name, true, `${detail ?? ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`.trim());
  } catch (err) {
    record(name, false, String(err?.message ?? err));
  }
}
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label} pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(`${label} console.error: ${m.text()}`);
  });
}

const MEDIUM = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'medium' }, version: 1 })); } catch {}`;
const LOST = `(() => { window.__lookLost = 0; document.addEventListener('webglcontextlost', () => { window.__lookLost++; }, true); })();`;
const ready = (s) => s?.local?.ready && s.navReady && s.build?.synced && s.weather?.payload && s.seasonLook;

async function admin(body) {
  const r = await fetch(`${BASE}/api/admin/weather`, { method: 'POST', headers: { 'content-type': 'application/json', Authorization: `Bearer ${ADMIN_TOKEN}` }, body: JSON.stringify(body) });
  assert(r.ok, `admin weather ${JSON.stringify(body)}: HTTP ${r.status}`);
  return r.json().catch(() => null);
}
async function newPage(label, ctxOpts) {
  const ctx = await browser.newContext(ctxOpts);
  for (const s of [MEDIUM, LOST]) await ctx.addInitScript(s);
  const page = await ctx.newPage();
  if (ctxOpts.hasTouch) page.__touch = true;
  watch(page, label);
  pages[label] = page;
  return page;
}
/** The look of `phase` is applied on the page (step changed, ground painter idle). */
async function waitPhase(page, phase, label, timeout = SWITCH_MS) {
  try {
    return await waitSnap(page, (q) => q.seasonLook?.phase === phase && q.seasonLook.step.startsWith(`${phase}:`) && !q.snow?.cover?.busy, `${label}: ${phase} applied`, timeout);
  } catch {
    const q = await snap(page).catch(() => null);
    const sl = q?.seasonLook ? { ...q.seasonLook, templates: undefined } : null;
    throw new Error(`${label}: ${phase} not applied within ${timeout / 1000} s: seasonLook ${JSON.stringify(sl)}; payload ${JSON.stringify(q?.weather?.payload ?? null)}`);
  }
}
/** The world clock's hour on a page (env.hours, as the snowfall section reports it). */
const hoursOf = async (page) => (await snap(page)).snow.hours;
/** Wait until the world clock on `page` reads between `from` and `to` (in-world hours). */
async function waitHours(page, from, to, label) {
  const h = await hoursOf(page);
  if (h >= from && h < to) return h;
  log(`${label}: waiting for ${from}:00-${to}:00 (now ${h.toFixed(2)})`);
  const s = await waitSnap(page, (q) => q.snow.hours >= from && q.snow.hours < to, `${label}: ${from}:00-${to}:00`, (DAY_MIN + 1) * 60_000);
  return s.snow.hours;
}

// A tiny PNG decoder (8-bit RGB / RGBA, not interlaced: what Chromium writes) for colour sampling.
function decodePng(buf) {
  let pos = 8;
  let w = 0;
  let h = 0;
  let ct = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      ct = data[9];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  const bpp = ct === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * bpp;
  const px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[y * stride + x - bpp] : 0;
      const b = y ? px[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y ? px[(y - 1) * stride + x - bpp] : 0;
      let v = row[x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[y * stride + x] = v & 255;
    }
  }
  return { w, h, bpp, px };
}
/** The mean colour (sRGB 0..255) of a 9×9 CSS-px box around a screen point. */
async function sampleAt(page, x, y) {
  const buf = await page.screenshot({ clip: { x: Math.round(x) - 4, y: Math.round(y) - 4, width: 9, height: 9 }, type: 'png' });
  const img = decodePng(buf);
  const sum = [0, 0, 0];
  const n = img.w * img.h;
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) sum[k] += img.px[i * img.bpp + k];
  return sum.map((v) => Math.round(v / n));
}
/**
 * Fixed open-grass points north-west of the Town Square (outside the paved circle, off every path and decor),
 * in view of A's spawn on desktop: the first on screen (clear of the HUD) is sampled.
 */
const GRASS = [
  { x: -15, z: 0.5 },
  { x: -15.5, z: -2 },
  { x: -16, z: 3 },
];
async function grassPoint(page) {
  const vp = page.viewportSize();
  for (const p of GRASS) {
    const sc = await query(page, 'worldToScreen', p.x, p.z);
    if (sc && sc.x > 40 && sc.x < vp.width - 140 && sc.y > 120 && sc.y < vp.height - 140) return { ...p, sx: sc.x, sy: sc.y };
  }
  throw new Error(`no fixed grass point on screen: ${JSON.stringify(await Promise.all(GRASS.map((p) => query(page, 'worldToScreen', p.x, p.z))))}`);
}

/** Calls of a few frames, keyed by the moving characters drawn (keepers / remotes), and the program count. */
async function frameStats(page, n = 10) {
  const reads = [];
  for (let i = 0; i < n; i++) {
    const q = await snap(page);
    const keepers = Object.entries(q.activities?.keepers ?? {}).filter(([, k]) => k.drawn).map(([id]) => id);
    const remotes = (q.remotes ?? []).filter((r) => r.visible).map((r) => r.id);
    reads.push({ calls: q.frame.calls, programs: q.snow.programs, sig: [...keepers, ...remotes].sort().join(',') });
    await sleep(250);
  }
  return { programs: Math.max(...reads.map((r) => r.programs)), reads };
}
/** `after` calls ≤ `before` + `plus`, compared on reads with the same characters drawn (medians per set). */
function callsWithin(before, after, plus, label) {
  const med = (xs) => [...xs].sort((x, y) => x - y)[xs.length >> 1];
  const bySig = (st) => {
    const m = new Map();
    for (const r of st.reads) (m.get(r.sig) ?? m.set(r.sig, []).get(r.sig)).push(r.calls);
    return m;
  };
  const b = bySig(before);
  const a = bySig(after);
  const common = [...b.keys()].filter((k) => a.has(k));
  if (common.length === 0) {
    // No read with the same characters drawn (the keepers walk in and out of view): the fewest calls of each run.
    const [cb, ca] = [Math.min(...before.reads.map((r) => r.calls)), Math.min(...after.reads.map((r) => r.calls))];
    assert(ca <= cb + plus, `${label} (fewest calls; characters before ${[...b.keys()].join(' | ')}, after ${[...a.keys()].join(' | ')}): calls ${cb} → ${ca} (more than +${plus})`);
    return `${label} calls ${cb} → ${ca} (fewest of each run: no common character set)`;
  }
  const parts = common.map((k) => {
    const [cb, ca] = [med(b.get(k)), med(a.get(k))];
    assert(ca <= cb + plus, `${label} (characters drawn: ${k || 'none'}): calls ${cb} → ${ca} (more than +${plus})`);
    return `${cb} → ${ca}`;
  });
  return `${label} calls ${parts[0]}`;
}

// ---------------------------------------------------------------------------
// Screenshots (SEASONLOOK_SHOTS): every look at noon (rain also at dusk), desktop and Pixel 7
// ---------------------------------------------------------------------------

const LOOKS = [
  ['deep-winter', { phase: 'deep_winter', cover: 0, weather: 'clear' }],
  ['deep-winter-snow', { phase: 'deep_winter', cover: 0.6, weather: 'clear' }],
  ['late-winter', { phase: 'late_winter', cover: 0, weather: 'clear' }],
  ['early-spring', { phase: 'early_spring', cover: 0, weather: 'clear' }],
  ['spring-p0.2', { phase: null, cover: 0, weather: 'clear' }],
  // The admin's forced spring (progress 0.5), the step cycle 09 pinned to summer's look.
  ['spring', { phase: 'spring', cover: 0, weather: 'clear' }],
  ['summer', { phase: 'summer', cover: 0, weather: 'clear' }],
  ['rain-noon', { phase: null, cover: 0, weather: 'rain:0.8' }],
];
const ONLY = process.env.SEASONLOOK_LOOKS ? new Set(process.env.SEASONLOOK_LOOKS.split(',')) : null;
async function shot(page, name) {
  await page.screenshot({ path: path.join(SHOTS, `${PREFIX}${name}.jpg`), type: 'jpeg', quality: 84 }).catch((e) => log('screenshot failed', name, e.message));
}
async function applyLook(body, list) {
  await admin(body);
  for (const [, page, label] of list) {
    const phase = body.phase ?? 'spring';
    await waitPhase(page, phase, label, 60_000);
    await waitSnap(page, (q) => Math.abs(q.snow.cover.applied - body.cover) < 0.05 && !q.snow.cover.busy, `${label}: cover ${body.cover}`, 60_000).catch(() => undefined);
    if (body.weather.startsWith('rain')) await waitSnap(page, (q) => q.weather.rendered.rainfall > 0.75 && q.snow.mode === 'rain', `${label}: rain falling`, 150_000).catch(() => log(`${label}: rain not at full strength`));
    else await waitSnap(page, (q) => (q.weather.rendered.rainfall ?? 0) < 0.01 && (q.weather.rendered.snowfall ?? 0) < 0.01, `${label}: dry`, 150_000).catch(() => undefined);
  }
  await sleep(1500);
}
async function lookShots(where, list) {
  const looks = LOOKS.filter(([n]) => !ONLY || ONLY.has(n));
  for (const [name, body] of looks) {
    if (body.weather.startsWith('rain')) {
      // Rain ramps over 90 s: start it before noon is checked, then shoot in the noon window.
      await admin({ ...body });
    }
    await waitHours(list[0][1], 11, 12.6, `${where} ${name}`);
    await applyLook(body, list);
    const h = await hoursOf(list[0][1]);
    if (h < 11 || h >= 13) {
      log(`${where} ${name}: noon passed (${h.toFixed(2)}), waiting for the next one`);
      await waitHours(list[0][1], 11, 12.6, `${where} ${name}`);
      await sleep(1000);
    }
    for (const [device, page] of list) await shot(page, `${where}-${name}-${device}`);
    log(`shot ${where}-${name} at ${(await hoursOf(list[0][1])).toFixed(2)} h`);
  }
  if (!ONLY || ONLY.has('rain-dusk')) {
    await admin({ phase: null, cover: 0, weather: 'rain:0.8' });
    await waitHours(list[0][1], 19.4, 20.4, `${where} rain-dusk`);
    await applyLook({ phase: null, cover: 0, weather: 'rain:0.8' }, list);
    for (const [device, page] of list) await shot(page, `${where}-rain-dusk-${device}`);
    log(`shot ${where}-rain-dusk at ${(await hoursOf(list[0][1])).toFixed(2)} h`);
  }
  await admin({ phase: null, cover: null, weather: 'clear' });
}
/** A woods edge (the woods' south-east rim, oaks and birches with pines behind) and the Cove Meadow's drifts. */
const WOODS_EDGE = { x: -21.5, z: -21 };
const LANE = { x: -42.3, z: 19.4 };
const GATE = { x: -44.47, z: 20.81 };
const MEADOW_TRAIL = [
  { x: -49, z: 20.5 },
  { x: -53.5, z: 20.45 },
  { x: -56.75, z: 19.75 },
  { x: -58.2, z: 26 },
];
const MEADOW_DRIFT = { x: -60.5, z: 31.7 };
async function walkTo(place, page) {
  if (place === 'woods') await hopToward(page, WOODS_EDGE, 1.5, 600_000);
  if (place === 'meadow') {
    await hopToward(page, LANE, 1.2, 600_000);
    await hopToward(page, GATE, 0.6, 600_000);
    await keyboardWalk(page, MEADOW_TRAIL, { reach: 0.8, timeout: 600_000 });
    await hopToward(page, MEADOW_DRIFT, 1.0, 600_000);
  }
}

// ---------------------------------------------------------------------------

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
log(`server ${BASE}; day ${DAY_MIN} min; server clock ${new Date(CLOCK_TARGET).toISOString()}; shots ${SHOTS ?? 'none'}`);
await server.start();
const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'seasonlook' });

try {
  const a = await newPage('A', { viewport: { width: 1440, height: 900 } });
  await a.goto(`${BASE}/?autojoin=1`);
  const sa = await waitSnap(a, ready, 'A joined with the weather', 180_000);
  const p0 = sa.weather.payload;
  log(`date phase at start: ${p0.phase}:${p0.phaseProgress} (forced ${p0.forced})`);
  const b = await newPage('B', { ...devices['Pixel 7'] });
  await b.goto(`${BASE}/?autojoin=1`);
  await waitSnap(b, ready, 'B joined', 240_000);

  if (SHOTS) {
    const both = [['desktop', a, 'A'], ['phone', b, 'B']];
    const places = (process.env.SEASONLOOK_PLACES ?? 'square,woods,meadow').split(',');
    for (const place of places) {
      try {
        if (place !== 'square') await Promise.all([walkTo(place, a), walkTo(place, b)]);
        await lookShots(place === 'square' ? 'town-square' : place === 'woods' ? 'woods-edge' : 'cove-meadow', both);
      } catch (err) {
        log(`${place} shots failed: ${err?.message ?? err}`);
      }
    }
  } else {
    // The summer reference (checks 2 and 3).
    await admin({ phase: 'summer' });
    const [summerA] = await Promise.all([waitPhase(a, 'summer', 'A'), waitPhase(b, 'summer', 'B')]);

    await check('2. late_winter: flowers at the late-winter share, petalScale > 1; admin → summer: positions and colours = baked', async () => {
      await admin({ phase: 'late_winter' });
      const s = await waitPhase(a, 'late_winter', 'A');
      const sl = s.seasonLook;
      assert(sl.flowerShare === 0.5, `flower share ${sl.flowerShare} (expected 0.5)`);
      assert(sl.flowersVisible === sl.flowerMeshes && sl.flowerMeshes > 0, `flower meshes ${sl.flowersVisible}/${sl.flowerMeshes}`);
      const { drawn, total } = sl.flowerInstances;
      assert(drawn >= total * 0.5 && drawn <= total * 0.5 + sl.flowerMeshes, `flower instances ${drawn}/${total}`);
      assert(sl.petalScale > 1, `petalScale ${sl.petalScale}`);
      const flowers = Object.entries(sl.templates).filter(([k]) => k.startsWith('flowers'));
      assert(flowers.length > 0 && flowers.every(([, v]) => v.posNow && v.posNow !== v.posBaked), `flower positions: ${JSON.stringify(flowers)}`);
      await admin({ phase: 'summer' });
      const t = (await waitPhase(a, 'summer', 'A')).seasonLook;
      const off = Object.entries(t.templates).filter(([, v]) => v.now !== v.baked || (v.posBaked && v.posNow !== v.posBaked));
      assert(off.length === 0, `not baked at summer: ${off.map(([k]) => k).join(', ')}`);
      assert(t.petalScale === 1 && t.flowerInstances.drawn === t.flowerInstances.total, `summer petalScale ${t.petalScale}, flowers ${JSON.stringify(t.flowerInstances)}`);
      return `late winter: ${drawn}/${total} flower instances, petalScale ${sl.petalScale}, ${flowers.length} flower templates resized; summer: ${Object.keys(t.templates).length} templates at their baked colours and positions`;
    });

    await check('3. spring at progress ≈ 0.2 (the date): an oak canopy greener (g − r larger) than at summer', async () => {
      const summerOak = summerA.seasonLook.templates.oak0.canopy;
      await admin({ phase: null });
      const s = await waitPhase(a, 'spring', 'A');
      const p = s.weather.payload;
      assert(p.phase === 'spring' && p.phaseProgress > 0.1 && p.phaseProgress < 0.3, `payload ${JSON.stringify({ phase: p.phase, progress: p.phaseProgress })}`);
      const oak = s.seasonLook.templates.oak0.canopy;
      const gr = (c) => c[1] - c[0];
      assert(gr(oak) > gr(summerOak), `oak0 canopy spring ${JSON.stringify(oak)} (g − r ${gr(oak).toFixed(4)}) vs summer ${JSON.stringify(summerOak)} (${gr(summerOak).toFixed(4)})`);
      const birch = s.seasonLook.templates.birch0;
      assert(birch.now !== birch.baked, 'birch0 not fresh in spring');
      return `spring:${p.phaseProgress} oak0 canopy ${JSON.stringify(oak)} g − r ${gr(oak).toFixed(4)} > summer ${gr(summerOak).toFixed(4)}`;
    });

    let clearNoon = null;
    await check('1. A, deep_winter, no snow, noon: grass b ≥ r on screen; season light applied (cool); pines = baked', async () => {
      await waitHours(a, 11, 12.6, 'check 1');
      await admin({ phase: 'deep_winter' });
      await Promise.all([waitPhase(a, 'deep_winter', 'A'), waitPhase(b, 'deep_winter', 'B')]);
      await waitSnap(a, (q) => q.snow.cover.tintKey !== 'none' && !q.snow.cover.busy, 'A: ground tinted', 30_000);
      await sleep(1500);
      const s = await snap(a);
      const h = s.snow.hours;
      assert(h >= 11 && h < 13, `not noon: ${h.toFixed(2)} h`);
      assert(s.snow.snowfall === 0 && s.snow.cover.applied === 0, `snow: falling ${s.snow.snowfall}, cover ${s.snow.cover.applied}`);
      const sl = s.seasonLook;
      assert(sl.winterLook === 'cool', `winterLook ${sl.winterLook}`);
      assert(sl.light.applied && sl.light.sun < 1 && sl.light.skyTint.b > sl.light.skyTint.r, `light ${JSON.stringify(sl.light)}`);
      assert(sl.sky.sun < sl.sky.sunBase, `sun ${sl.sky.sun} vs palette ${sl.sky.sunBase}`);
      for (const k of ['pine0', 'pine1']) assert(sl.templates[k] && sl.templates[k].now === sl.templates[k].baked, `${k} changed`);
      for (const k of ['oak0', 'oak1']) assert(sl.templates[k].now !== sl.templates[k].baked, `${k} not recoloured`);
      const g = await grassPoint(a);
      const [r, gg, bb] = await sampleAt(a, g.sx, g.sy);
      assert(bb >= r, `grass at (${g.x}, ${g.z}) on screen (${Math.round(g.sx)}, ${Math.round(g.sy)}): rgb ${r},${gg},${bb} (b < r)`);
      // The clear noon reference for check 4 (summer, the same view): rain comes the next noon.
      await admin({ phase: 'summer' });
      await Promise.all([waitPhase(a, 'summer', 'A'), waitPhase(b, 'summer', 'B')]);
      await sleep(1000);
      clearNoon = { A: await frameStats(a), B: await frameStats(b) };
      return `${h.toFixed(2)} h; grass at (${g.x}, ${g.z}) rgb ${r},${gg},${bb}; light sun × ${sl.light.sun}, sky tint ${JSON.stringify(sl.light.skyTint)}; ground ${s.snow.cover.tintKey}`;
    });

    await check('4. rain:0.8 at noon (A, B): sun ≤ 40 % of clear, shadow ≤ 0.5, programs unchanged after the first precipitation, calls ≤ clear + 1', async () => {
      await admin({ phase: 'summer', weather: 'clear', cover: 0 });
      await Promise.all([waitPhase(a, 'summer', 'A'), waitPhase(b, 'summer', 'B')]);
      // Dawn: clear reference, then start the rain so its 90 s ramp ends before noon.
      await waitHours(a, 5.5, 6.8, 'check 4 dawn');
      const [clearA, clearB] = clearNoon ? [clearNoon.A, clearNoon.B] : [await frameStats(a), await frameStats(b)];
      await admin({ weather: 'rain:0.8' });
      await waitHours(a, 11, 12.6, 'check 4 noon');
      const reads = {};
      for (const [label, page, clear] of [['A', a, clearA], ['B', b, clearB]]) {
        const s = await waitSnap(page, (q) => q.weather.rendered.rainfall > 0.79 && q.snow.mode === 'rain' && q.snow.drawRange > 0, `${label}: rain falling`, 60_000);
        const first = await frameStats(page, 4);
        await sleep(3000);
        const st = await frameStats(page);
        const sky = (await snap(page)).seasonLook.sky;
        const ratio = sky.sun / sky.sunBase;
        assert(ratio <= 0.4, `${label}: sun ${sky.sun.toFixed(3)} of clear ${sky.sunBase.toFixed(3)} = ${(ratio * 100).toFixed(1)} %`);
        assert(sky.shadow <= 0.5, `${label}: shadow intensity ${sky.shadow}`);
        assert(st.programs === first.programs, `${label}: programs ${first.programs} → ${st.programs} after the first precipitation`);
        assert(st.programs <= clear.programs + 1, `${label}: programs clear ${clear.programs} → rain ${st.programs}`);
        reads[label] = `${label} ${s.snow.hours.toFixed(2)} h: sun ${(ratio * 100).toFixed(1)} % of clear, shadow ${sky.shadow.toFixed(2)}, programs ${clear.programs} → ${st.programs}, ${callsWithin(clear, st, 1, label)}`;
      }
      return `${reads.A}; ${reads.B}`;
    });

    await check('5. B (Pixel 7) at deep_winter and in rain: no context loss, ≤ 600 particles; zero console errors', async () => {
      await admin({ phase: 'deep_winter' });
      const s = await waitPhase(b, 'deep_winter', 'B');
      assert(s.snow.tier === 'phone', `B runs at tier ${s.snow.tier}`);
      await sleep(2000);
      const q = await snap(b);
      assert(q.snow.mode === 'rain' && q.snow.drawRange > 0, `B: mode ${q.snow.mode}, drawRange ${q.snow.drawRange}`);
      assert(q.snow.count <= 600 && q.snow.drawRange <= 600, `B particles: cap ${q.snow.count}, drawn ${q.snow.drawRange}`);
      const lost = await b.evaluate(() => window.__lookLost ?? -1);
      const lostA = await a.evaluate(() => window.__lookLost ?? -1);
      assert(lost === 0 && lostA === 0, `context losses B ${lost}, A ${lostA}`);
      await admin({ phase: null, weather: 'clear' });
      assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
      return `B deep winter in rain: ${q.snow.drawRange}/${q.snow.count} particles, programs ${q.snow.programs}, 0 context losses; 0 console errors`;
    });
  }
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
