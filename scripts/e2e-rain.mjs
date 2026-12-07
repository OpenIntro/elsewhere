#!/usr/bin/env node
/**
 * Brief RA (cycle 09) — spring showers: rain in the falling-snow layer (client/src/world/Snowfall.tsx,
 * `uRain`), the grey sky (env.ts), the wet ground (snowCover.ts) and the phone rule, end to end against the
 * REAL production build and the server's weather (server/src/weather: WEATHER_FORCE=rain, the admin override,
 * RAIN_PHONE_PARTICLES, WEATHER_PHONE_PARTICLES).
 *
 *   npm run build && npm run e2e:rain
 *
 * Own production server (scripts/lib/server.mjs; port $RAIN_PORT or 2719, fresh temp DATA_DIR) with
 * WEATHER_ENABLED=1 WEATHER_FORCE=rain:0.8 SEASON_FORCE=spring FESTIVE_FORCE=off DAY_LENGTH_MINUTES=240 and
 * an ADMIN_TOKEN (POST /api/admin/weather changes the weather during the run). The first start also sets
 * RAIN_PHONE_PARTICLES=1 (phones may draw rain streaks); two more starts check the phone switches: the
 * default (RAIN_PHONE_PARTICLES unset = off, the owner's answer) and WEATHER_PHONE_PARTICLES=0.
 * Client A: desktop 1440x900 (tier high). Client B: Pixel 7 emulation (tier phone).
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A (desktop): rain streaks drawn (mode rain, mounted, visible), count ≤ 2,400, one call of its own; the
 *     frame with − without the layer (Settings "Falling snow and rain" off / on, median of 5 pairs) = +1; one
 *     snowfall program (the same count as the snow run of check 4); the sky greyed and the ground wet
 *  2. Pixel 7: (RAIN_PHONE_PARTICLES=1) no Points before 8 s after the first frame, then ≤ 600 rain streaks;
 *     (second start, RAIN_PHONE_PARTICLES unset = off) no Points for 20 s (gate phone-rain-off) while the
 *     wet ground and the grey sky still apply and the HUD says rain; (third start, WEATHER_PHONE_PARTICLES=0)
 *     no Points; no context loss
 *  3. admin → clear: Points hidden on A and B within the ramp + 5 s (+ the page's clock lag), frame calls as
 *     the fade ends within +1; the payload's wetness falls (1 → 0.95) and the ground dries (A's applied wet
 *     step falls with it)
 *  4. admin → snow then → rain: no recompile (programs constant after the first precipitation; the snowfall
 *     program the same one); the snow look matches the pre-change shader: the live layer's source drawn with
 *     uRain 0 against the pre-rain source (embedded below), same points and uniforms, in this browser,
 *     max channel difference ≤ 2/255 and ≤ 0.1 % of pixels differing at all
 *  5. a 12 m keyboard walk in rain ends at the same server position (±0.05 m) as the same walk in clear
 *     weather (check 3), zero corrections; zero console / page errors on every page
 *
 * With RAIN_SHOTS (e.g. docs/screenshots/rain): rain by day on desktop and Pixel 7, the wet ground after the
 * rain, and snow (check 4) on desktop.
 * Env: RAIN_PORT, RAIN_SHOTS (default none), RAIN_CLIENT_DIST (serve another client build), RAIN_VERBOSE=1,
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
const PORT = Number(process.env.RAIN_PORT ?? 2719);
const SHOTS = shotsDir(process.env.RAIN_SHOTS, null, ROOT);
const ADMIN_TOKEN = `rain-admin-${Math.random().toString(36).slice(2, 14)}`;
const RAMP_MS = CONFIG.weather.rampMs;
const BASE_ENV = {
  WEATHER_ENABLED: '1',
  WEATHER_FORCE: 'rain:0.8',
  SEASON_FORCE: 'spring',
  FESTIVE_FORCE: 'off',
  // Pinned against the run's own WEATHER_FORCE_COVER / SEASON_PHASE_FORCE / YETI_* (E2E_WEATHER=on, E2E_YETI=on
  // plans): the ground's colour, programs and walk end points are compared.
  WEATHER_FORCE_COVER: '0',
  SEASON_PHASE_FORCE: '',
  YETI_ENABLED: '0',
  DAY_LENGTH_MINUTES: '240',
  ADMIN_TOKEN,
  ...(process.env.RAIN_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.RAIN_CLIENT_DIST) } : {}),
};
// The outer environment must not decide the phone switches (each start sets them itself).
for (const k of ['RAIN_ENABLED', 'RAIN_PHONE_PARTICLES', 'WEATHER_PHONE_PARTICLES']) delete process.env[k];
const newServer = (extra, n) => createServer({ port: PORT, env: { ...BASE_ENV, ...extra }, label: `rain${n}`, verbose: !!process.env.RAIN_VERBOSE, tmpPrefix: 'elsewhere-rain-' });
let server = newServer({ RAIN_PHONE_PARTICLES: '1' }, 1);
const BASE = server.url;

const log = (...x) => console.log('[rain]', ...x);
const pageErrors = [];
const out = resultFile('rain', () => pageErrors);
const results = [];
const pages = {};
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
const counters = {};
function watch(page, label) {
  counters[label] = { corrections: 0 };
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

const MEDIUM = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'medium' }, version: 1 })); } catch {}`;
const LOST = `(() => { window.__rainLost = 0; document.addEventListener('webglcontextlost', () => { window.__rainLost++; }, true); })();`;
const ready = (s) => s?.local?.ready && s.navReady && s.build?.synced && s.snow && s.weather?.payload;

async function admin(body) {
  const r = await fetch(`${BASE}/api/admin/weather`, { method: 'POST', headers: { 'content-type': 'application/json', Authorization: `Bearer ${ADMIN_TOKEN}` }, body: JSON.stringify(body) });
  assert(r.ok, `admin weather ${JSON.stringify(body)}: HTTP ${r.status}`);
  return r.json();
}
async function adminState() {
  const r = await fetch(`${BASE}/api/admin/weather`, { headers: { Authorization: `Bearer ${ADMIN_TOKEN}` } });
  assert(r.ok, `admin weather GET: HTTP ${r.status}`);
  return r.json();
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
async function closePage(label) {
  const p = pages[label];
  delete pages[label];
  if (p && !p.isClosed()) await p.context().close().catch(() => undefined);
}
/** waitSnap that names the weather and layer state on a timeout. */
async function waitRain(page, pred, label, timeout) {
  try {
    return await waitSnap(page, pred, label, timeout);
  } catch {
    const q = await snap(page).catch(() => null);
    const { programNames, ...sn } = q?.snow ?? {};
    throw new Error(`timed out waiting for ${label}: snow ${JSON.stringify(sn)}; weather ${JSON.stringify({ payload: q?.weather?.payload, rendered: q?.weather?.rendered })}`);
  }
}
/** Programs unchanged, or (an unrelated first-time object compiled meanwhile) the snowfall ones the same and no new one a snowfall program. */
const fallPrograms = (sn) => sn.programNames.filter((n) => /snowfall/.test(n)).length;
function sameSnowPrograms(before, after, label) {
  assert(fallPrograms(after) === fallPrograms(before), `${label}: snowfall programs ${fallPrograms(before)} → ${fallPrograms(after)}`);
  if (after.programs === before.programs) return `${label} ${after.programs} unchanged (snowfall ${fallPrograms(after)})`;
  const left = [...before.programNames];
  const added = [];
  for (const n of after.programNames) {
    const i = left.indexOf(n);
    if (i >= 0) left.splice(i, 1);
    else added.push(n);
  }
  assert(!added.some((n) => /snowfall/.test(n)), `${label}: a snowfall program compiled again: ${added.join(', ')}`);
  return `${label} ${before.programs} → ${after.programs} (snowfall ${fallPrograms(after)} unchanged; new, not snowfall: ${added.map((n) => n || '(unnamed)').join(', ') || '-'})`;
}
const med = (xs) => [...xs].sort((x, y) => x - y)[xs.length >> 1];
const selfServer = (s) => s.players.find((p) => p.id === s.sessionId);
const tierMemory = (page) =>
  page.evaluate(() => {
    try {
      return JSON.parse(localStorage.getItem('elsewhere.gfxTier.v1') ?? 'null')?.memory ?? null;
    } catch {
      return null;
    }
  });

/** The e2e:snow walk: 12 m of open grass east of the Town Square, the end approached the same way every time. */
const WALK_FROM = { x: 11, z: 5 };
const WALK_TO = { x: 23, z: 5 };
const WALK_STAGE = { x: 21, z: 5 };
async function grassWalk(page, label) {
  await hopToward(page, WALK_FROM, 0.6, 240_000);
  await sleep(800);
  const c0 = counters[label].corrections;
  await keyboardWalk(page, [WALK_TO], { reach: 0.45, timeout: 150_000 });
  await hopToward(page, WALK_STAGE, 0.1, 60_000);
  await sleep(600);
  const endAt = await query(page, 'worldToScreen', WALK_TO.x, WALK_TO.z);
  const end = endAt && (await query(page, 'roofFromScreen', endAt.x, endAt.y));
  assert(!end, `${label}: the end point is under the ${end?.kind} roof ${end?.id} on screen`);
  await hopToward(page, WALK_TO, 0.1, 60_000);
  await sleep(1500);
  const s = await snap(page);
  const me = selfServer(s);
  assert(me, `no server position for ${label}`);
  return { server: { x: me.x, z: me.z }, local: { x: s.local.x, z: s.local.z }, corrections: counters[label].corrections - c0 };
}

// ---------------------------------------------------------------------------
// Check 4's reference: the snowfall shader before Brief RA (client/src/world/Snowfall.tsx at e251223).
// ---------------------------------------------------------------------------
const PRE_RAIN_VERT = `
uniform float uTime; uniform float uWind; uniform vec3 uCenter; uniform vec3 uBox; uniform float uSway; uniform float uSize;
attribute float aRand;
varying float vA;
void main() {
  float sp = 0.55 + 0.5 * aRand;
  vec3 p = position * uBox;
  p.y -= uTime * sp;
  p.x += uTime * (0.2 + 0.45 * uWind) + uSway * 0.32 * sin(uTime * (0.6 + aRand) + aRand * 41.0);
  p.z += uSway * 0.32 * cos(uTime * (0.45 + 0.7 * aRand) + position.x * 29.0);
  vec3 lo = uCenter - 0.5 * uBox;
  vec3 q = mod(p - lo, uBox);
  float fy = q.y / uBox.y;
  vA = smoothstep(0.0, 0.08, fy) * (1.0 - smoothstep(0.85, 1.0, fy));
  gl_Position = projectionMatrix * viewMatrix * vec4(lo + q, 1.0);
  gl_PointSize = uSize * (0.65 + 0.7 * fract(aRand * 7.31));
}`;
const PRE_RAIN_FRAG = `
uniform vec3 uColor; uniform float uOpacity;
varying float vA;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = (1.0 - smoothstep(0.22, 0.5, d)) * vA * uOpacity;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
}`;
/** Pixel tolerance for the snow look: per channel, and the share of pixels allowed to differ at all. */
const PIXEL_TOL = 2;
const PIXEL_SHARE = 0.001;

/**
 * Draw a snowfall shader pair in a blank page of this browser (raw WebGL, the same declarations three.js
 * prepends, the layer's 2,400 points from its fixed sequence, normal alpha blending), at the given uTime
 * values with fixed uniforms; returns RGBA pixels per time. `rain` sets uRain when the program has it.
 */
async function drawSnowfall(page, vert, frag, times, rain = 0) {
  return page.evaluate(
    ([vert, frag, times, rain]) => {
      const W = 320;
      const H = 240;
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      const gl = c.getContext('webgl', { antialias: false, preserveDrawingBuffer: true, premultipliedAlpha: false, alpha: false });
      if (!gl) throw new Error('no webgl');
      const sh = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        return s;
      };
      const prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, `precision highp float;\nuniform mat4 projectionMatrix; uniform mat4 viewMatrix;\nattribute vec3 position;\n${vert}`));
      gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, `precision highp float;\n${frag}`));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
      gl.useProgram(prog);
      // The layer's fixed sequence (Snowfall.tsx rng(0x5eed)).
      let s0 = 0x5eed >>> 0;
      const r = () => {
        s0 = (Math.imul(s0 ^ (s0 >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0;
        s0 ^= s0 + Math.imul(s0 ^ (s0 >>> 7), 61 | s0);
        return ((s0 ^ (s0 >>> 14)) >>> 0) / 4294967296;
      };
      const N = 2400;
      const pos = new Float32Array(N * 3);
      const rnd = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        pos[i * 3] = r();
        pos[i * 3 + 1] = r();
        pos[i * 3 + 2] = r();
        rnd[i] = r();
      }
      const attr = (name, data, size) => {
        const loc = gl.getAttribLocation(prog, name);
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      };
      attr('position', pos, 3);
      attr('aRand', rnd, 1);
      // An orthographic view from the isometric direction onto the box around the origin.
      const eye = [24, 24, 24];
      const f = (() => {
        const l = Math.hypot(...eye);
        return eye.map((v) => -v / l);
      })();
      const up = [0, 1, 0];
      const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const norm = (a) => {
        const l = Math.hypot(...a);
        return a.map((v) => v / l);
      };
      const sx = norm(cross(f, up));
      const u = cross(sx, f);
      const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      const view = new Float32Array([sx[0], u[0], -f[0], 0, sx[1], u[1], -f[1], 0, sx[2], u[2], -f[2], 0, -dot(sx, eye), -dot(u, eye), dot(f, eye), 1]);
      const hw = 22;
      const hh = (hw * H) / W;
      const near = 0.1;
      const far = 120;
      const proj = new Float32Array([1 / hw, 0, 0, 0, 0, 1 / hh, 0, 0, 0, 0, -2 / (far - near), 0, 0, 0, -(far + near) / (far - near), 1]);
      const U = (n) => gl.getUniformLocation(prog, n);
      gl.uniformMatrix4fv(U('projectionMatrix'), false, proj);
      gl.uniformMatrix4fv(U('viewMatrix'), false, view);
      gl.uniform1f(U('uWind'), 0.5);
      gl.uniform3f(U('uCenter'), 0, 7, 0);
      gl.uniform3f(U('uBox'), 40, 18, 40);
      gl.uniform1f(U('uSway'), 1);
      gl.uniform1f(U('uSize'), 6);
      gl.uniform3f(U('uColor'), 0.95, 0.97, 1.0);
      gl.uniform1f(U('uOpacity'), 0.9);
      const uRain = U('uRain');
      if (uRain) gl.uniform1f(uRain, rain);
      gl.viewport(0, 0, W, H);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const outs = [];
      for (const t of times) {
        gl.uniform1f(U('uTime'), t);
        gl.clearColor(0.28, 0.36, 0.3, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.POINTS, 0, N);
        const px = new Uint8Array(W * H * 4);
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
        outs.push(Array.from(px));
      }
      return { W, H, outs, hasRain: !!uRain };
    },
    [vert, frag, times, rain],
  );
}
function pixelDiff(a, b) {
  let max = 0;
  let differing = 0;
  let lit = 0;
  for (let i = 0; i < a.length; i += 4) {
    let d = 0;
    for (let k = 0; k < 3; k++) d = Math.max(d, Math.abs(a[i + k] - b[i + k]));
    if (d > 0) differing++;
    if (d > max) max = d;
    if (a[i] > 120) lit++;
  }
  return { max, differing, share: differing / (a.length / 4), lit };
}

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
log(`server ${BASE}${BASE_ENV.CLIENT_DIST ? `; client ${BASE_ENV.CLIENT_DIST}` : ''}; shots ${SHOTS ?? 'none'}`);
await server.start();
log(`data dir ${server.dataDir}`);
const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'rain' });

let walkClear = null;
let rainPrograms = null;
const check2 = { parts: [], ok: true, fail: '' };
try {
  const a = await newPage('A', { viewport: { width: 1440, height: 900 } });
  await a.goto(`${BASE}/?autojoin=1`);
  const sa0 = await waitSnap(a, ready, 'A joined with the weather', 120_000);
  assert(sa0.snow.tier === 'high', `A runs at tier ${sa0.snow.tier}`);
  const p0 = sa0.weather.payload;
  assert(p0.kind === 'rain' && p0.intensity === 0.8 && p0.forced && p0.wetness === 1 && p0.rainParticlesOnPhones === true, `A's first weather ${JSON.stringify(p0)}`);

  await check('1. A (desktop): streaks visible, count ≤ 2,400, frame calls within +1 of clear, one snowfall program', async () => {
    const s = await waitRain(a, (q) => q.snow.mounted && q.snow.visible && q.snow.mode === 'rain' && q.snow.precip === 'rain' && q.snow.drawRange >= q.snow.count * 0.75, 'A: raining', 30_000);
    assert(s.snow.count > 0 && s.snow.count <= 2400, `count ${s.snow.count}`);
    assert(s.snow.drawRange === Math.floor(2400 * 0.8), `drawRange ${s.snow.drawRange} (2,400 × 0.8 = 1,920)`);
    rainPrograms = s.snow;
    assert(s.snow.drawCalls === 1, `the layer drew ${s.snow.drawCalls} calls in the last frame`);
    assert(s.snow.createdAfterMs > 0, `created in the first frame (${s.snow.createdAfterMs})`);
    assert(fallPrograms(s.snow) === 1, `snowfall programs ${fallPrograms(s.snow)}: ${s.snow.programNames.join(', ')}`);
    // The sky: overcast haze and the rain look (fog denser, the sun dimmer than the clear-weather 1 / full).
    assert(s.snow.sky.fog > 2, `fog density ${s.snow.sky.fog}`);
    // The ground: wet, applied in the terrain's colour pass.
    const g = await waitRain(a, (q) => q.snow.cover.wet >= 0.95 && !q.snow.cover.busy, 'A: wet ground', 30_000);
    const hud = await a.locator('[data-testid=hud-weather]').getAttribute('data-weather');
    assert(hud === 'rain', `HUD weather ${hud}`);
    // Settings → Display → "Falling snow and rain" off / on, back to back: the layer's share of the frame.
    await a.click('[data-testid=nav-settings]');
    const label = await a.getByText('Falling snow and rain', { exact: true }).count();
    assert(label >= 1, 'no "Falling snow and rain" toggle in Settings');
    await a.locator('[data-testid=snowfall-toggle]').scrollIntoViewIfNeeded();
    const pairs = [];
    for (let i = 0; i < 5; i++) {
      await sleep(700);
      const on = (await snap(a)).frame.calls;
      await a.click('[data-testid=snowfall-toggle]');
      await waitRain(a, (q) => !q.snow.mounted, 'A: falling rain off', 10_000);
      await sleep(700);
      const off = (await snap(a)).frame.calls;
      await a.click('[data-testid=snowfall-toggle]');
      await waitRain(a, (q) => q.snow.mounted && q.snow.visible, 'A: falling rain back on', 10_000);
      pairs.push(on - off);
    }
    await a.click('[data-testid=nav-settings]');
    assert(med(pairs) === 1, `frame calls with − without the layer: ${pairs.join(', ')}`);
    await shot(a, 'rain-day-desktop');
    return `mode ${s.snow.mode}, count ${s.snow.count}, drawRange ${s.snow.drawRange}, own calls ${s.snow.drawCalls}; with − without the layer ${pairs.join(', ')} (median ${med(pairs)}); programs ${rainPrograms.programs} (snowfall ${fallPrograms(rainPrograms)}); Settings toggle 'Falling snow and rain'; sky fog ${s.snow.sky.fog}, sun ${s.snow.sky.sun}; ground wet ${g.snow.cover.wet} (payload ${g.weather.payload.wetness}); HUD ${hud}`;
  });

  // Check 2, part 1 (this start: RAIN_PHONE_PARTICLES=1).
  try {
    const b = await newPage('B', { ...devices['Pixel 7'] });
    await b.goto(`${BASE}/?autojoin=1`);
    const t0 = Date.now();
    let early = null;
    let before = null;
    let created = null;
    while (Date.now() - t0 < 180_000) {
      const s = await snap(b).catch(() => null);
      const sn = s?.snow;
      if (sn) {
        if (sn.created && sn.createdAfterMs < 8000) early = sn;
        if (!sn.created) before = sn;
        else {
          created = sn;
          break;
        }
      }
      await sleep(200);
    }
    assert(!early, `B created the layer ${early?.createdAfterMs} ms after its first frame`);
    assert(created, `B never created the layer (gate ${before?.gateReason}, ${before?.sinceFirstFrameMs} ms after the first frame)`);
    assert(created.tier === 'phone', `B runs at tier ${created.tier}`);
    const s = await waitRain(b, (q) => q.snow.visible && q.snow.mode === 'rain' && q.snow.drawRange > 0, 'B: rain visible', 30_000);
    await sleep(3000);
    const s2 = await snap(b);
    assert(s.snow.count > 0 && s.snow.count <= 600 && s2.snow.drawRange <= 600, `count ${s.snow.count}, drawRange ${s2.snow.drawRange}`);
    const dProg = s2.snow.programs - (before?.programs ?? s2.snow.programs);
    assert(dProg <= 1, `programs ${before?.programs} → ${s2.snow.programs} around the creation`);
    const lost = await b.evaluate(() => window.__rainLost ?? -1);
    assert(lost === 0, `${lost} webglcontextlost event(s)`);
    const mem = await tierMemory(b);
    assert(!mem || (!mem.pending && !mem.faults), `tier trouble recorded: ${JSON.stringify(mem)}`);
    await shot(b, 'rain-day-phone');
    check2.parts.push(`RAIN_PHONE_PARTICLES=1: created ${created.createdAfterMs} ms after the first frame (gate before: ${before?.gateReason}), count ${s.snow.count}, drawRange ${s2.snow.drawRange}, programs ${before?.programs} → ${s2.snow.programs}, 0 context losses`);
  } catch (err) {
    check2.ok = false;
    check2.fail = `RAIN_PHONE_PARTICLES=1: ${err?.message ?? err}`;
  }

  await check('3. admin clear: Points hidden after the ramp, frame calls within +1; wetness falls and the ground dries', async () => {
    const b = pages.B;
    await waitRain(a, (q) => q.snow.visible && q.snow.mode === 'rain', 'A: raining', 30_000);
    const progA = (await snap(a)).snow;
    const t0 = Date.now();
    await admin({ weather: 'clear' });
    const skewOf = async (page) => {
      await waitRain(page, (x) => x.weather.payload?.kind === 'clear' && x.weather.rendered.mix > 0.05 && x.weather.rendered.mix < 0.95, 'the fade under way', 60_000);
      const r = await page.evaluate(() => ({ now: Date.now(), w: window.__ELSEWHERE__.snapshot().weather }));
      return Math.round(r.now - r.w.payload.since - r.w.rendered.mix * r.w.payload.rampMs);
    };
    const skewA = await skewOf(a);
    const skewB = b ? await skewOf(b) : 0;
    // The last frames with the layer against the first without it, read back to back as the fade ends.
    const seq = [];
    const limit = RAMP_MS + 5000;
    while (Date.now() - t0 < limit + Math.max(0, skewA) + 10_000) {
      const q = await snap(a);
      seq.push({ calls: q.frame.calls, drawn: q.snow.visible && q.snow.drawRange > 0 });
      if (seq.filter((x) => !x.drawn).length >= 4) break;
      await sleep(150);
    }
    const hiddenMs = Date.now() - t0;
    const firstOff = seq.findIndex((x) => !x.drawn);
    assert(firstOff > 0 && seq.slice(firstOff).every((x) => !x.drawn), `the layer did not go out cleanly: ${JSON.stringify(seq.slice(-8))}`);
    assert(hiddenMs <= limit + Math.max(0, skewA) + 1500, `A hidden after ${hiddenMs} ms (limit ${limit} + lag ${skewA})`);
    if (b) await waitRain(b, (q) => !q.snow.visible, 'B: hidden', Math.max(1000, t0 + limit + Math.max(0, skewB) - Date.now()));
    const raining = med(seq.slice(Math.max(0, firstOff - 4), firstOff).map((x) => x.calls));
    const clear = med(seq.slice(firstOff, firstOff + 4).map((x) => x.calls));
    assert(raining - clear <= 1, `frame calls raining ${raining} vs cleared ${clear}`);
    await sleep(1500);
    const progLine = sameSnowPrograms(progA, (await snap(a)).snow, 'A');
    // Wet ground dries: the server's wetness 1 → 0.95 after ≈ 134 s of drying (0.67 / h), the ground follows.
    const w0 = (await adminState()).wetness;
    const sDry = await waitRain(a, (q) => q.weather.payload.wetness !== undefined && q.weather.payload.wetness < 1 && q.snow.cover.wet < 1 && !q.snow.cover.busy, 'A: drying', 200_000);
    const w1 = (await adminState()).wetness;
    assert(w1 < w0 && w1 < 1, `server wetness ${w0} → ${w1}`);
    assert(sDry.snow.cover.wet <= sDry.weather.payload.wetness + 0.001, `ground wet ${sDry.snow.cover.wet} vs payload ${sDry.weather.payload.wetness}`);
    const dryMs = Date.now() - t0;
    await shot(a, 'wet-ground-desktop');
    // The reference walk for check 5: clear weather (the particles gone).
    walkClear = await grassWalk(a, 'A');
    log(`reference walk (clear): server ${JSON.stringify(walkClear.server)}, ${walkClear.corrections} corrections`);
    return `hidden on A after ${(hiddenMs / 1000).toFixed(1)} s (limit ${limit / 1000} s + clock lag A ${skewA} ms, B ${skewB} ms), B hidden too; frame calls as the fade ended: raining ${raining} vs cleared ${clear}; programs ${progLine}; wetness ${w0} → ${w1} (payload ${sDry.weather.payload.wetness}, ground ${sDry.snow.cover.wet}) after ${(dryMs / 1000).toFixed(0)} s`;
  });

  await check('4. admin snow then rain: no recompile; the snow look matches the pre-change shader within tolerance', async () => {
    const b = pages.B;
    const p0 = (await snap(a)).snow;
    const pb0 = b ? (await snap(b)).snow : null;
    await admin({ weather: 'snow:0.8' });
    const sSnow = await waitRain(a, (q) => q.snow.visible && q.snow.mode === 'snow' && q.snow.precip === 'snow' && q.snow.drawRange > 0, 'A: snowing', RAMP_MS + 30_000);
    await sleep(1000);
    const pSnow = (await snap(a)).snow;
    await shot(a, 'snow-after-rain-desktop');
    const line1 = sameSnowPrograms(p0, pSnow, 'A rain → snow');
    assert(rainPrograms && fallPrograms(pSnow) === fallPrograms(rainPrograms) && fallPrograms(pSnow) === 1, `snowfall programs: rain run ${rainPrograms && fallPrograms(rainPrograms)}, snow run ${fallPrograms(pSnow)}`);
    await admin({ weather: 'rain:0.8' });
    await waitRain(a, (q) => q.snow.visible && q.snow.mode === 'rain' && q.snow.precip === 'rain', 'A: raining again', RAMP_MS + 30_000);
    await sleep(1000);
    const pRain = (await snap(a)).snow;
    const line2 = sameSnowPrograms(pSnow, pRain, 'A snow → rain');
    let lineB = '';
    if (b) {
      await waitRain(b, (q) => q.snow.visible && q.snow.mode === 'rain', 'B: raining again', 30_000);
      lineB = sameSnowPrograms(pb0, (await snap(b)).snow, 'B');
    }
    // The snow look: the live layer's shader source (query snowfallShader) with uRain 0 against the pre-rain source.
    const live = await query(a, 'snowfallShader');
    assert(live?.vertexShader?.includes('uRain') && live.fragmentShader.includes('uRain'), 'the live snowfall shader has no uRain');
    const h = await browser.newContext({ viewport: { width: 400, height: 300 } });
    const hp = await h.newPage();
    await hp.setContent('<!doctype html><title>snowfall reference</title><body></body>');
    const times = [0, 3.7, 12.25, 40.5, 97.125];
    const ref = await drawSnowfall(hp, PRE_RAIN_VERT, PRE_RAIN_FRAG, times);
    const now = await drawSnowfall(hp, live.vertexShader, live.fragmentShader, times, 0);
    const rain = await drawSnowfall(hp, live.vertexShader, live.fragmentShader, times, 1);
    await h.close();
    assert(!ref.hasRain && now.hasRain, `uRain: reference ${ref.hasRain}, live ${now.hasRain}`);
    const diffs = times.map((_, i) => pixelDiff(ref.outs[i], now.outs[i]));
    const rainDiffs = times.map((_, i) => pixelDiff(ref.outs[i], rain.outs[i]));
    for (const [i, d] of diffs.entries()) {
      assert(d.lit > 200, `t=${times[i]}: only ${d.lit} lit pixels in the reference (nothing drawn?)`);
      assert(d.max <= PIXEL_TOL && d.share <= PIXEL_SHARE, `t=${times[i]}: snow differs from the pre-change shader: max ${d.max}/255, ${d.differing} pixels (${(d.share * 100).toFixed(3)} %)`);
    }
    assert(rainDiffs.every((d) => d.share > 0.01), `rain looks like snow: ${rainDiffs.map((d) => d.share.toFixed(3)).join(', ')}`);
    return `${line1}; ${line2}${lineB ? `; ${lineB}` : ''}; snowfall programs ${fallPrograms(pSnow)} in snow = ${fallPrograms(rainPrograms)} in rain; snow drawRange ${sSnow.snow.drawRange}; snow look vs the pre-change shader at uTime ${times.join(', ')}: max channel diff ${diffs.map((d) => d.max).join('/')} (tolerance ${PIXEL_TOL}), differing pixels ${diffs.map((d) => d.differing).join('/')} of ${ref.W * ref.H} (tolerance ${PIXEL_SHARE * 100} %), lit ${diffs.map((d) => d.lit).join('/')}; uRain 1 differs in ${rainDiffs.map((d) => (d.share * 100).toFixed(1)).join('/')} % of pixels`;
  });

  await check('5. a 12 m keyboard walk in rain ends where the clear walk did (±0.05 m), zero corrections; zero console errors', async () => {
    assert(walkClear, 'the clear-weather reference walk (check 3) did not run');
    await waitRain(a, (q) => q.snow.visible && q.snow.mode === 'rain' && q.snow.drawRange > 0, 'A: raining', RAMP_MS + 30_000);
    const walk = await grassWalk(a, 'A');
    const s = await snap(a);
    assert(s.snow.mode === 'rain' && s.snow.visible, `not raining during the walk: ${s.snow.mode}`);
    const d = Math.hypot(walk.server.x - walkClear.server.x, walk.server.z - walkClear.server.z);
    assert(walkClear.corrections === 0 && walk.corrections === 0, `corrections: clear ${walkClear.corrections}, rain ${walk.corrections}`);
    assert(d <= 0.05, `server end ${JSON.stringify(walk.server)} vs clear ${JSON.stringify(walkClear.server)}: ${d.toFixed(3)} m`);
    const pred = Math.hypot(walk.local.x - walk.server.x, walk.local.z - walk.server.z);
    assert(pred <= 0.05, `predicted ${JSON.stringify(walk.local)} vs server ${JSON.stringify(walk.server)}`);
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return `clear end ${JSON.stringify(walkClear.server)}, rain end ${JSON.stringify(walk.server)} (${d.toFixed(3)} m); 0 corrections; 0 console errors`;
  });

  // Check 2, parts 2 and 3: the phone switches, each on a fresh start of the server.
  await closePage('B');
  await closePage('A');
  const phoneOff = async (extra, n, gateWant, label) => {
    await server.stop();
    server = newServer(extra, n);
    await server.start();
    const b = await newPage(`B${n}`, { ...devices['Pixel 7'] });
    await b.goto(`${BASE}/?autojoin=1`);
    await waitSnap(b, ready, `B${n} joined`, 180_000);
    const t0 = Date.now();
    let s = null;
    while (Date.now() - t0 < 20_000 || !(s?.snow?.sinceFirstFrameMs > 20_000)) {
      s = await snap(b).catch(() => null);
      assert(!s?.snow?.created && !s?.snow?.mounted, `${label}: the phone created the layer: ${JSON.stringify({ ...s?.snow, programNames: undefined })}`);
      assert(Date.now() - t0 < 120_000, `${label}: no 20 s of frames`);
      await sleep(400);
    }
    assert(s.snow.tier === 'phone', `${label}: tier ${s.snow.tier}`);
    assert(s.snow.gateReason === gateWant, `${label}: gate ${s.snow.gateReason}, want ${gateWant}`);
    assert(s.weather.payload.kind === 'rain' && s.snow.rainfall > 0.5, `${label}: payload ${s.weather.payload.kind}, rainfall ${s.snow.rainfall}`);
    const g = await waitRain(b, (q) => q.snow.cover.wet >= 0.95 && !q.snow.cover.busy, `${label}: wet ground`, 30_000);
    assert(g.snow.sky.fog > 2, `${label}: fog density ${g.snow.sky.fog}`);
    const hud = await b.locator('[data-testid=hud-weather]');
    const hudText = (await hud.isVisible()) ? `${await hud.getAttribute('data-weather')} "${(await hud.innerText()).trim()}"` : 'hidden';
    assert(hudText.startsWith('rain'), `${label}: HUD weather ${hudText}`);
    const lost = await b.evaluate(() => window.__rainLost ?? -1);
    assert(lost === 0, `${label}: ${lost} webglcontextlost event(s)`);
    if (n === 2) await shot(b, 'rain-phone-no-streaks');
    await closePage(`B${n}`);
    return `${label}: no Points for ${Math.round(s.snow.sinceFirstFrameMs / 1000)} s (gate ${s.snow.gateReason}); payload rainParticlesOnPhones ${s.weather.payload.rainParticlesOnPhones}, particlesOnPhones ${s.weather.payload.particlesOnPhones}; ground wet ${g.snow.cover.wet}; sky fog ${g.snow.sky.fog}, sun ${g.snow.sky.sun}; HUD ${hudText}; programs ${g.snow.programs}`;
  };
  try {
    check2.parts.push(await phoneOff({}, 2, 'phone-rain-off', 'RAIN_PHONE_PARTICLES unset (off)'));
  } catch (err) {
    check2.ok = false;
    check2.fail += ` ${err?.message ?? err}`;
  }
  try {
    check2.parts.push(await phoneOff({ RAIN_PHONE_PARTICLES: '1', WEATHER_PHONE_PARTICLES: '0' }, 3, 'phone-particles-off', 'WEATHER_PHONE_PARTICLES=0'));
  } catch (err) {
    check2.ok = false;
    check2.fail += ` ${err?.message ?? err}`;
  }
  record('2. Pixel 7: nothing before 8 s, then ≤ 600; RAIN_PHONE_PARTICLES off: none (wet ground, sky, HUD stay); WEATHER_PHONE_PARTICLES=0: none', check2.ok && check2.parts.length === 3, check2.ok ? check2.parts.join(' | ') : `${check2.fail.trim()} | ${check2.parts.join(' | ')}`);
  if (pageErrors.length) record('console errors (all starts)', false, pageErrors.slice(0, 6).join(' | '));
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
