#!/usr/bin/env node
/**
 * Cycle 08w (Brief WS) — weather and seasons: the server decides, every client hears. Real browsers against
 * the REAL production build (server/src/weather, client/src/net/weather.ts). Nothing is drawn by WS: the
 * checks read `snapshot().weather` (the last S2C.weather each client holds).
 *
 *   npm run build && npm run e2e:weather
 *
 * Spawns its own production server (scripts/lib/server.mjs; port $WEATHER_PORT or 2703, fresh temp DATA_DIR
 * unless $WEATHER_DATA_DIR) with WEATHER_SEED=e2e, WEATHER_SLOT_MINUTES=1, the weather model on and every
 * force cleared (so the harness's December pin and an E2E_WEATHER=on environment do not reach it), and an
 * ADMIN_TOKEN. Client A: desktop 1440x900. Client B: Pixel 7 emulation (touch). Client C: desktop, late.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A and B joined: their payloads are equal, and equal the payload computed in this process from the
 *     shared functions (seasonAt, festiveAt, weatherAt, snowCoverAt) for the server's time (±1 slot; the
 *     cover within one quantum: the server samples it within its 10 s evaluation window); after a few
 *     time-sync answers each page's server clock is within 250 ms of the true one (one machine clock: 0)
 *  2. Admin POST {weather:"snow:0.8", cover:0.6, festive:true} → both clients hold it within 15 s, forced;
 *     A's HUD weather label reads "Heavy snow"
 *  3. A late joiner C gets the forced payload with its first weather message (no wait for a change)
 *  4. Admin {reset:true}, server restart (same DATA_DIR) → A and B reconnect and receive the model's payload,
 *     equal to this process's model computation for that time (a fresh server: no fade, since = slot start)
 *  5. Restart with WEATHER_ENABLED=0: kind clear, snow cover 0 on A and B, A's HUD reads "Clear"; zero console / page errors
 *     throughout (connection errors during the two planned outages excepted, as e2e-player does)
 *  6. Two more pages (desktop D, Pixel 7 E) load through a TCP proxy ($WEATHER_PROXY_PORT, default port + 10);
 *     the proxy is cut (both "reconnecting", seats kept), the admin sets {weather:"overcast:0.5", cover:0.3},
 *     the proxy comes back: both reconnect into the SAME session (autoReconnects +1, rejoins unchanged) and hold
 *     the server's current payload within 5 s (the client's time-sync `resync` on 'resumed'); no console errors
 *
 * Env: WEATHER_PORT, WEATHER_PROXY_PORT, WEATHER_DATA_DIR, WEATHER_CLIENT_DIST (serve another client build), WEATHER_VERBOSE=1,
 * E2E_RESULT.
 */
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { CONFIG, festiveAt, seasonAt, snowCoverAt, weatherAt, wetnessAt } from '@elsewhere/shared';
import { assert, sleep, snap, waitSnap } from './lib/browser.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { resultFile } from './lib/report.mjs';
import { createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');

const PORT = Number(process.env.WEATHER_PORT ?? 2703);
/** Check 6: a TCP proxy in front of the server, cut to drop the proxied pages' sockets. */
const PROXY_PORT = Number(process.env.WEATHER_PROXY_PORT ?? PORT + 10);
const ADMIN_TOKEN = `weather-admin-${Math.random().toString(36).slice(2, 14)}`;
const SEED = 'e2e';
const SLOT_MS = 60_000;
const W = CONFIG.weather;
const DATA_DIR = process.env.WEATHER_DATA_DIR ? path.resolve(process.env.WEATHER_DATA_DIR) : tempDir('elsewhere-weather-');
const baseEnv = {
  ADMIN_TOKEN,
  WEATHER_SEED: SEED,
  WEATHER_SLOT_MINUTES: '1',
  WEATHER_ENABLED: '1',
  // Set (to empty = unset) so neither the harness's December pin nor an outer E2E_WEATHER=on run reaches this server.
  FESTIVE_FORCE: '',
  WEATHER_FORCE: '',
  WEATHER_FORCE_COVER: '',
  SEASON_FORCE: '',
  // (Cycle 09 QA: the phase force too, added by Brief TW: an outer SEASON_PHASE_FORCE=deep_winter run forced
  // every payload here and failed checks 1 and 4.)
  SEASON_PHASE_FORCE: '',
  WEATHER_PHONE_PARTICLES: '',
  ...(process.env.WEATHER_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.WEATHER_CLIENT_DIST) } : {}),
};
const serverWith = (extra = {}) => createServer({ port: PORT, env: { ...baseEnv, ...extra }, dataDir: DATA_DIR, label: 'weather', verbose: !!process.env.WEATHER_VERBOSE });
let server = serverWith();
const BASE = server.url;

const log = (...x) => console.log('[weather]', ...x);
const pageErrors = [];
const out = resultFile('weather', () => pageErrors);
const results = [];
let outage = false;
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  out.add(name, ok, detail);
  console.log(`[weather] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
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
    if (m.type() !== 'error') return;
    const text = m.text();
    if (outage && /WebSocket|ERR_CONNECTION_REFUSED|Failed to load resource|Failed to fetch|net::|matchmake|\[net\]/i.test(text)) return;
    pageErrors.push(`${label} console.error: ${text}`);
  });
}

async function admin(body) {
  const res = await fetch(`${BASE}/api/admin/weather`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${ADMIN_TOKEN}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => null);
  assert(res.ok, `admin ${JSON.stringify(body)}: ${res.status} ${JSON.stringify(json)}`);
  return json;
}

// ---------------------------------------------------------------------------
// The model, computed here from the shared functions (the server's rules: intensity to 0.01, cover on the quantum grid).
// ---------------------------------------------------------------------------
// Brief RA: the server's model has showers inside rain fronts (spring to autumn; winter is unchanged).
const PARAMS = { seed: SEED, slotMs: SLOT_MS, slotsPerFront: W.slotsPerFront, rain: W.rainEnabled, showers: true };
function modelAt(t) {
  const w = weatherAt(t, PARAMS);
  const q = W.cover.quantum;
  const intensity = w.kind === 'clear' ? 0 : Math.round(w.intensity * 100) / 100;
  return {
    season: seasonAt(t),
    festive: festiveAt(t),
    kind: w.kind,
    intensity,
    snowCover: Number((Math.round(snowCoverAt(t, PARAMS) / q) * q).toFixed(4)),
    nextChangeAt: w.slotEnd,
    slotStart: w.slotStart,
    rampMs: W.rampMs,
    forced: false,
    particlesOnPhones: true,
  };
}
/**
 * Compare a client's payload with the model of the slot it names (that slot must be within one of now's);
 * returns a list of differences (empty = equal). `fresh`: a first evaluation (from = current, since = slot start).
 */
function diffModel(p, { fresh = false } = {}) {
  const diffs = [];
  const now = Date.now();
  const slot = Math.floor((p.nextChangeAt - 1) / SLOT_MS);
  if (Math.abs(slot - Math.floor(now / SLOT_MS)) > 1) diffs.push(`slot ${slot} is not within one of now's ${Math.floor(now / SLOT_MS)}`);
  const m = modelAt(p.nextChangeAt - 1);
  for (const k of ['season', 'festive', 'kind', 'intensity', 'nextChangeAt', 'rampMs', 'forced', 'particlesOnPhones']) if (p[k] !== m[k]) diffs.push(`${k} ${JSON.stringify(p[k])} ≠ ${JSON.stringify(m[k])}`);
  // The server samples the cover somewhere in its evaluation window of that slot: within one quantum of the slot's model.
  const covers = [modelAt(m.slotStart).snowCover, m.snowCover];
  if (!covers.some((c) => Math.abs(c - p.snowCover) <= W.cover.quantum + 1e-9)) diffs.push(`snowCover ${p.snowCover} ≠ ${covers.join('/')}`);
  if (p.kind === 'rain' && !W.rainEnabled) diffs.push('rain sent while rain is off');
  // Brief RA: wet ground. It moves within a slot (monotonic: rising while it rains, falling after), so the
  // server's sample lies between the model a little before now and now, within one quantum.
  if (!p.forced) {
    const wq = W.wet.quantum;
    const wet = [wetnessAt(now - 120_000, PARAMS), wetnessAt(now, PARAMS)];
    const lo = Math.min(...wet) - wq - 1e-9;
    const hi = Math.max(...wet) + wq + 1e-9;
    if (!((p.wetness ?? 0) >= lo && (p.wetness ?? 0) <= hi)) diffs.push(`wetness ${p.wetness} not within ${wet.map((w) => w.toFixed(3)).join('…')} ± ${wq}`);
  }
  if (fresh) {
    if (p.since !== m.slotStart) diffs.push(`since ${p.since} ≠ slot start ${m.slotStart}`);
    if (p.from.kind !== p.kind || p.from.intensity !== p.intensity) diffs.push(`from ${JSON.stringify(p.from)} ≠ current`);
  }
  return diffs;
}
const brief = (p) => (p ? `${p.season}/${p.festive ? 'festive' : 'not festive'}/${p.kind}:${p.intensity}/cover ${p.snowCover}${p.forced ? '/forced' : ''}` : 'none');
const weatherOf = async (page) => (await snap(page))?.weather ?? null;

/** Poll until both pages hold the same payload satisfying `pred` (a broadcast may be in flight between two reads). */
async function bothHold(pages, pred, label, timeout = 15_000) {
  const t0 = Date.now();
  let last = [];
  while (Date.now() - t0 < timeout) {
    last = await Promise.all(pages.map((p) => weatherOf(p).then((w) => w?.payload ?? null)));
    if (last.every((p) => p && pred(p)) && last.every((p) => JSON.stringify(p) === JSON.stringify(last[0]))) return last[0];
    await sleep(250);
  }
  throw new Error(`${label}: not within ${timeout / 1000} s; held ${last.map(brief).join(' | ')}${last.length > 1 ? `; equal ${JSON.stringify(last[0]) === JSON.stringify(last[1])}` : ''}`);
}

/** The desktop HUD's weather words (Hud.tsx `hud-weather`, from the weather store); waits up to 5 s for `want`. */
async function hudWeather(page, want) {
  let got = '';
  for (let i = 0; i < 20; i++) {
    got = ((await page.textContent('[data-testid=hud-weather]').catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
    if (got === want) return got;
    await sleep(250);
  }
  throw new Error(`HUD weather reads "${got}", expected "${want}"`);
}

/** A TCP proxy localhost:from → localhost:to. cut(): destroy every socket and refuse new ones; restore(). */
function tcpProxy(from, to) {
  const socks = new Set();
  let cut = false;
  const srv = net.createServer((c) => {
    if (cut) return void c.destroy();
    const u = net.connect(to, '127.0.0.1');
    socks.add(c);
    socks.add(u);
    c.pipe(u);
    u.pipe(c);
    const end = () => {
      c.destroy();
      u.destroy();
      socks.delete(c);
      socks.delete(u);
    };
    c.on('error', end).on('close', end);
    u.on('error', end).on('close', end);
  });
  return new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(from, '127.0.0.1', () =>
      resolve({
        cut() {
          cut = true;
          for (const s of socks) s.destroy();
          socks.clear();
        },
        restore() {
          cut = false;
        },
        close: () =>
          new Promise((r) => {
            for (const s of socks) s.destroy();
            srv.close(() => r());
          }),
      }),
    );
  });
}

const ready = (s) => s?.connection === 'connected' && s.local?.ready && s.weather?.payload;
let a;
let b;
let c;
let browser;
try {
  log(`server ${BASE}; data dir ${DATA_DIR}${baseEnv.CLIENT_DIST ? `; client ${baseEnv.CLIENT_DIST}` : ''}`);
  await server.start();
  browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, suite: 'weather' });
  const LOW_GFX = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxB = await browser.newContext({ ...devices['Pixel 7'] });
  const ctxC = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  for (const ctx of [ctxA, ctxB, ctxC]) await ctx.addInitScript(LOW_GFX);
  a = await ctxA.newPage();
  b = await ctxB.newPage();
  watch(a, 'A(desktop)');
  watch(b, 'B(phone)');
  await a.goto(`${BASE}/?autojoin=1`);
  await b.goto(`${BASE}/?autojoin=1`);
  await waitSnap(a, ready, 'A ready');
  await waitSnap(b, ready, 'B ready');

  await check('1. A and B hold equal payloads, equal to the model computed here from the shared functions', async () => {
    const p = await bothHold([a, b], () => true, 'A and B equal');
    const diffs = diffModel(p);
    assert(diffs.length === 0, `model differs: ${diffs.join('; ')} (payload ${JSON.stringify(p)})`);
    const st = await admin();
    assert(st.payload.forced === false, 'the server reports an override');
    // Server-time sync: this process, the server and the browsers share one machine clock, so the true offset
    // is 0; within 25 s of the join each page's clock must be within 250 ms of it (a late welcome is corrected by
    // the time-sync answers: a snap beyond 2 s, a slew at 0.2 ms per ms below), however late its welcome was read.
    const clocks = [];
    for (const [label, page] of [['A', a], ['B', b]]) {
      const s = await waitSnap(page, (x) => x?.clockSync?.samples >= 3 && x.clockSync.bestRtt !== null && Math.abs(x.clockSync.applied) <= 250, `${label}'s server clock within 250 ms`, 25_000).catch(async (e) => {
        throw new Error(`${e.message}: ${JSON.stringify((await snap(page))?.clockSync)}`);
      });
      const c = s.clockSync;
      clocks.push(`${label} clock off by ${Math.round(c.applied)} ms (the welcome alone: ${c.welcomeLagMs} ms behind; best round trip ${c.bestRtt} ms; ${c.snaps} snap(s))`);
    }
    return `${brief(p)}; next change ${new Date(p.nextChangeAt).toISOString()}; ${clocks.join('; ')}`;
  });

  await check('2. admin {weather:"snow:0.8", cover:0.6, festive:true} reaches both clients within 15 s, forced', async () => {
    const t0 = Date.now();
    await admin({ weather: 'snow:0.8', cover: 0.6, festive: true });
    const p = await bothHold([a, b], (x) => x.kind === 'snow' && x.intensity === 0.8 && x.snowCover === 0.6 && x.festive === true && x.forced === true, 'forced snow on A and B', 15_000);
    const hud = await hudWeather(a, 'Heavy snow');
    return `${brief(p)} after ${((Date.now() - t0) / 1000).toFixed(1)} s; fading from ${p.from.kind}:${p.from.intensity}; A's HUD reads "${hud}"`;
  });

  await check('3. a late joiner C gets the forced payload with its first weather message', async () => {
    // Slot boundaries re-send (the next change time moves): join well clear of one so "first" is unambiguous.
    const into = Date.now() % SLOT_MS;
    if (into < 12_000) await sleep(12_000 - into);
    else if (into > 40_000) await sleep(SLOT_MS - into + 12_000);
    c = await ctxC.newPage();
    watch(c, 'C(desktop)');
    const t0 = Date.now();
    await c.goto(`${BASE}/?autojoin=1`);
    const s = await waitSnap(c, (x) => x?.connection === 'connected' && x.weather?.received >= 1, 'C has a weather message', 60_000);
    const joinedToFirst = Date.now() - t0;
    const w = s.weather;
    assert(w.received === 1, `C already has ${w.received} weather messages (a slot boundary passed); cannot tell the first`);
    const p = w.payload;
    assert(p.kind === 'snow' && p.intensity === 0.8 && p.snowCover === 0.6 && p.festive === true && p.forced === true, `C's first payload: ${JSON.stringify(p)}`);
    const pa = (await weatherOf(a)).payload;
    assert(JSON.stringify(pa) === JSON.stringify(p) || pa.nextChangeAt !== p.nextChangeAt, `C ${JSON.stringify(p)} ≠ A ${JSON.stringify(pa)}`);
    await c.close();
    c = null;
    return `${brief(p)} as C's first weather message (${(joinedToFirst / 1000).toFixed(1)} s after page load)`;
  });

  await check('4. reset + server restart: A and B reconnect and receive the model payload, equal to this process\'s computation', async () => {
    const r = await admin({ reset: true });
    assert(r.payload.forced === false, `reset left an override: ${JSON.stringify(r.admin)}`);
    const before = modelAt(Date.now());
    const sid = [(await snap(a)).sessionId, (await snap(b)).sessionId];
    outage = true;
    await server.restart();
    await waitSnap(a, (s) => s?.connection === 'connected' && s.sessionId !== sid[0] && s.weather?.payload, 'A rejoined with weather', 60_000);
    await waitSnap(b, (s) => s?.connection === 'connected' && s.sessionId !== sid[1] && s.weather?.payload, 'B rejoined with weather', 60_000);
    await sleep(1500);
    outage = false;
    const p = await bothHold([a, b], () => true, 'A and B equal after the restart');
    // While A still holds its first message from the new server, it must be the fresh server's exact first payload.
    const first = (await weatherOf(a)).received === 1;
    const diffs = diffModel(p, { fresh: first });
    assert(diffs.length === 0, `model differs after the restart: ${diffs.join('; ')} (payload ${JSON.stringify(p)})`);
    assert(p.forced === false, 'the admin override survived the restart');
    const sameSlot = p.nextChangeAt === before.nextChangeAt;
    if (sameSlot) assert(p.kind === before.kind && p.intensity === before.intensity, `pre-restart model ${before.kind}:${before.intensity} ≠ ${p.kind}:${p.intensity}`);
    return `${brief(p)}; ${first ? 'checked as the new server\'s first payload (no fade, since = slot start)' : 'a later payload (slot boundary)'}; ${sameSlot ? 'same slot as the pre-restart computation' : 'a slot boundary passed during the restart'}`;
  });

  await check('5. restart with WEATHER_ENABLED=0: clear, snow cover 0 on both; zero console errors throughout', async () => {
    const sid = [(await snap(a)).sessionId, (await snap(b)).sessionId];
    outage = true;
    await server.stop();
    server = serverWith({ WEATHER_ENABLED: '0' });
    await server.start();
    await waitSnap(a, (s) => s?.connection === 'connected' && s.sessionId !== sid[0] && s.weather?.payload, 'A rejoined', 60_000);
    await waitSnap(b, (s) => s?.connection === 'connected' && s.sessionId !== sid[1] && s.weather?.payload, 'B rejoined', 60_000);
    await sleep(1500);
    outage = false;
    const p = await bothHold([a, b], (x) => x.kind === 'clear' && x.intensity === 0 && x.snowCover === 0, 'clear on A and B');
    assert(p.season === seasonAt(Date.now()) && p.festive === festiveAt(Date.now()), `season / period changed: ${brief(p)}`);
    const rendered = (await weatherOf(a)).rendered;
    assert(rendered.known && rendered.snowfall === 0 && rendered.snowCover === 0, `A renders ${JSON.stringify(rendered)}`);
    assert(pageErrors.length === 0, `console / page errors: ${pageErrors.slice(0, 5).join(' | ')}`);
    const hud = await hudWeather(a, 'Clear');
    return `${brief(p)}; A's HUD reads "${hud}"; 0 console errors`;
  });

  await check('6. a change made while the socket is down reaches a desktop and a Pixel 7 page within 5 s of their automatic reconnect (same session)', async () => {
    const proxy = await tcpProxy(PROXY_PORT, PORT);
    const pages = [];
    try {
      const ctxD = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const ctxE = await browser.newContext({ ...devices['Pixel 7'] });
      for (const ctx of [ctxD, ctxE]) await ctx.addInitScript(LOW_GFX);
      for (const [label, ctx] of [['D(desktop, proxied)', ctxD], ['E(phone, proxied)', ctxE]]) {
        const page = await ctx.newPage();
        watch(page, label);
        await page.goto(`http://localhost:${PROXY_PORT}/?autojoin=1`);
        pages.push({ label: label[0], page });
      }
      const before = [];
      for (const { label, page } of pages) before.push((await waitSnap(page, ready, `${label} ready`, 90_000)).net ?? {});
      const sids = await Promise.all(pages.map(async ({ page }) => (await snap(page)).sessionId));
      const old = (await weatherOf(pages[0].page)).payload;
      // Drop every proxied socket and refuse new ones: both pages show "reconnecting"; the server keeps their seats.
      outage = true;
      proxy.cut();
      for (const { label, page } of pages) await waitSnap(page, (s) => s?.connection === 'reconnecting', `${label} reconnecting`, 15_000);
      // Changed while they are away: the room's broadcast does not reach them.
      const set = await admin({ weather: 'overcast:0.5', cover: 0.3 });
      assert(set.payload.kind === 'overcast' && set.payload.snowCover === 0.3, `admin: ${JSON.stringify(set.payload)}`);
      await sleep(2500);
      proxy.restore();
      // Both pages at once: each must hold the server's current payload within 5 s of its own reconnect.
      const lines = await Promise.all(
        pages.map(async ({ label, page }, i) => {
          const back = await waitSnap(page, (s) => s?.connection === 'connected', `${label} reconnected`, 30_000);
          const tBack = Date.now();
          assert(back.sessionId === sids[i], `${label} joined a new session (${sids[i]} → ${back.sessionId}): not the same-session path`);
          let held = null;
          let now = null;
          while (Date.now() - tBack <= 5_000) {
            [held, now] = [(await weatherOf(page))?.payload ?? null, (await admin()).payload];
            if (JSON.stringify(held) === JSON.stringify(now)) break;
            await sleep(200);
          }
          assert(JSON.stringify(held) === JSON.stringify(now), `${label} 5 s after reconnecting holds ${brief(held)}, server ${brief(now)}`);
          const s = await snap(page);
          assert((s.net?.autoReconnects ?? 0) === (before[i].autoReconnects ?? 0) + 1 && (s.net?.rejoins ?? 0) === (before[i].rejoins ?? 0), `${label} net stats ${JSON.stringify(s.net)} (before ${JSON.stringify(before[i])})`);
          return `${label}: ${brief(held)} ${((Date.now() - tBack) / 1000).toFixed(1)} s after reconnecting (autoReconnects ${s.net?.autoReconnects}, rejoins ${s.net?.rejoins})`;
        }),
      );
      await sleep(1000);
      outage = false;
      assert(pageErrors.length === 0, `console / page errors: ${pageErrors.slice(0, 5).join(' | ')}`);
      return `before the drop ${brief(old)}; ${lines.join('; ')}`;
    } finally {
      outage = false;
      for (const { page } of pages) await page.close().catch(() => undefined);
      await proxy.close();
    }
  });
} catch (err) {
  record('script', false, String(err?.stack ?? err));
} finally {
  await browser?.close().catch(() => undefined);
  await server.stop();
}

const failed = results.filter((r) => !r.ok);
console.log(`[weather] ${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
