#!/usr/bin/env node
/**
 * Brief TQ (cycle 11) — the town through the seasons, end to end against the REAL production build: the Town
 * Square's beds, the flower cart, the cottages' window boxes and the flowering shrubs follow the season phase
 * (client/src/world/bloomLook.ts, seasonLook.ts town templates, Architecture.tsx). Colours only: the same
 * geometry, no program, light or draw call added.
 *
 *   npm run build && npm run e2e:townseasons
 *
 * Own production server (scripts/lib/server.mjs; port $TOWNSEASONS_PORT or 2760, fresh temp DATA_DIR) with the
 * weather on (E2E_WEATHER=on for its own server: WEATHER_ENABLED=1, WEATHER_FORCE=clear, WEATHER_FORCE_COVER=0,
 * FESTIVE_FORCE=off, no season or phase force), DAY_LENGTH_MINUTES=$TOWNSEASONS_DAY_MINUTES (default 24: a fresh
 * world starts at 07:12, so noon comes 4.8 min after boot), an ADMIN_TOKEN (the admin override drives the phase,
 * always at progress 0.5), and the server's clock moved through a Node preload written to a temp dir: 7 March 2027
 * 12:00 UTC at start (early spring at progress ≈ 0.2 by the date), jumped later to 19 April (spring at ≈ 0.3) by a
 * whole number of in-game days, so the time of day does not move. The preload re-reads its offset from a file.
 * Client A: desktop 1440x900. Client B: Pixel 7 (tier phone). No walks for the checks.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A, deep_winter, noon: snapshot().seasonLook.town shows ranges registered, stage 'bare', the town's colour
 *     hashes differ from summer's; programs equal the summer run's
 *  2. late_winter → snowdrop; early_spring at progress ≈ 0.2 (the date) → crocus; spring at ≈ 0.3 (the date) → tulip
 *  3. summer: every town chunk's colour hash equals its baked hash; every chunk's positions hash unchanged in every
 *     phase visited
 *  4. B (Pixel 7, tier phone) at deep_winter: calls within the summer run's, programs equal, no context loss, the
 *     look written after the first frame (town.firstWriteCall > 0); B's per-step town recolour time reported
 *  5. zero console errors on both pages
 *
 * Screenshots (TOWNSEASONS_SHOTS=docs/screenshots/townseasons): a separate run (the checks are skipped) that
 * shoots, at noon on desktop and Pixel 7, the Town Square in deep winter (no snow, and cover 0.6), late winter,
 * early spring, spring, summer and autumn, then (walked with the shared hop helper) a cottage's window box close up
 * in deep winter and spring. TOWNSEASONS_CLIENT_DIST serves another client build (the owner's TOWN_BLOOMS =
 * 'summer' comparison: TOWNSEASONS_SHOT_PREFIX=summer-blooms TOWNSEASONS_LOOKS=deep-winter TOWNSEASONS_PLACES=square).
 * Env: TOWNSEASONS_PORT, TOWNSEASONS_SHOTS, TOWNSEASONS_DAY_MINUTES, TOWNSEASONS_CLIENT_DIST,
 * TOWNSEASONS_SHOT_PREFIX, TOWNSEASONS_LOOKS (comma list), TOWNSEASONS_PLACES (square,box), TOWNSEASONS_VERBOSE=1,
 * E2E_RESULT.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildingLocal, getBuilding } from '@elsewhere/shared';
import { assert, hopToward, sleep, snap, waitSnap } from './lib/browser.mjs';
import { createServer } from './lib/server.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { tempDir } from './lib/tempdir.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.TOWNSEASONS_PORT ?? 2760);
const SHOTS = shotsDir(process.env.TOWNSEASONS_SHOTS, null, ROOT);
const DAY_MIN = Number(process.env.TOWNSEASONS_DAY_MINUTES ?? 24);
const DAY_MS = DAY_MIN * 60_000;
const PREFIX = process.env.TOWNSEASONS_SHOT_PREFIX ? `${process.env.TOWNSEASONS_SHOT_PREFIX}-` : '';
const ADMIN_TOKEN = `townseasons-admin-${Math.random().toString(36).slice(2, 14)}`;
const SWITCH_MS = 60_000;

// The server's clock: 7 March 2027 12:00 UTC at start (early spring, progress 6.5 / 31 days ≈ 0.21), moving in
// real time; later jumped by whole in-game days to about 19 April (spring, progress ≈ 0.3).
const CLOCK_START = Date.UTC(2027, 2, 7, 12, 0, 0);
const SPRING_TARGET = Date.UTC(2027, 3, 19, 12, 0, 0);
const clockDir = tempDir('elsewhere-townseasons-clock-');
const PRELOAD = path.join(clockDir, 'clock.mjs');
const OFFSET_FILE = path.join(clockDir, 'offset');
let offset = CLOCK_START - Date.now();
writeFileSync(OFFSET_FILE, String(offset));
writeFileSync(
  PRELOAD,
  `import { readFileSync } from 'node:fs';
const file = ${JSON.stringify(OFFSET_FILE)};
let off = Number(readFileSync(file, 'utf8')) || 0;
setInterval(() => { try { const v = Number(readFileSync(file, 'utf8')); if (Number.isFinite(v)) off = v; } catch {} }, 200).unref();
const Real = Date;
const realNow = Real.now.bind(Real);
class ShiftedDate extends Real {
  constructor(...a) { if (a.length === 0) super(realNow() + off); else super(...a); }
  static now() { return realNow() + off; }
}
globalThis.Date = ShiftedDate;
`,
);
/** Move the server's clock forward to about `target` by a whole number of in-game days (the hour stays). */
function jumpClockTo(target) {
  const nowServer = Date.now() + offset;
  const days = Math.max(0, Math.round((target - nowServer) / DAY_MS));
  offset += days * DAY_MS;
  writeFileSync(OFFSET_FILE, String(offset));
  return new Date(Date.now() + offset).toISOString();
}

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
  ...(process.env.TOWNSEASONS_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.TOWNSEASONS_CLIENT_DIST) } : {}),
};
const server = createServer({ port: PORT, env, label: 'townseasons', verbose: !!process.env.TOWNSEASONS_VERBOSE, tmpPrefix: 'elsewhere-townseasons-' });
const BASE = server.url;

const log = (...x) => console.log('[townseasons]', ...x);
const pageErrors = [];
const out = resultFile('townseasons', () => pageErrors);
const results = [];
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  out.add(name, ok, detail);
  console.log(`[townseasons] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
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
const LOST = `(() => { window.__townLost = 0; document.addEventListener('webglcontextlost', () => { window.__townLost++; }, true); })();`;
const ready = (s) => s?.local?.ready && s.navReady && s.build?.synced && s.weather?.payload && s.seasonLook?.town;

let browser = null;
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
  return page;
}
/** The town's look of `stage` is applied on the page for `phase` (the step complete, nothing pending). */
async function waitStage(page, phase, stage, label, timeout = SWITCH_MS) {
  try {
    return await waitSnap(
      page,
      (q) => q.seasonLook?.phase === phase && q.seasonLook.town.stage === stage && q.seasonLook.town.pending === null && q.seasonLook.step.startsWith(`${phase}:`),
      `${label}: ${phase} → ${stage}`,
      timeout,
    );
  } catch {
    const q = await snap(page).catch(() => null);
    const t = q?.seasonLook?.town ? { ...q.seasonLook.town, chunks: undefined } : null;
    throw new Error(`${label}: ${phase} → ${stage} not applied within ${timeout / 1000} s: town ${JSON.stringify(t)}; payload ${JSON.stringify(q?.weather?.payload ?? null)}`);
  }
}
const hoursOf = async (page) => (await snap(page)).snow.hours;
async function waitHours(page, from, to, label) {
  const h = await hoursOf(page);
  if (h >= from && h < to) return h;
  log(`${label}: waiting for ${from}:00-${to}:00 (now ${h.toFixed(2)})`);
  const s = await waitSnap(page, (q) => q.snow.hours >= from && q.snow.hours < to, `${label}: ${from}:00-${to}:00`, (DAY_MIN + 1) * 60_000);
  return s.snow.hours;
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
/** Every town chunk's colour hash, joined (one string per look). */
const townColours = (town) => Object.keys(town.chunks).sort().map((k) => town.chunks[k].colour).join(',');

/** Positions hash of every town chunk, as first seen; every later visit must match (check 3). */
const positionsSeen = new Map();
const phasesVisited = [];
function notePositions(town, where) {
  phasesVisited.push(where);
  for (const [k, c] of Object.entries(town.chunks)) {
    assert(c.positions, `${where}: ${k} has no positions hash`);
    if (!positionsSeen.has(k)) positionsSeen.set(k, c.positions);
    else assert(positionsSeen.get(k) === c.positions, `${where}: ${k} positions ${c.positions} ≠ ${positionsSeen.get(k)}`);
  }
}

// ---------------------------------------------------------------------------
// Screenshots (TOWNSEASONS_SHOTS): every look at noon, desktop and Pixel 7
// ---------------------------------------------------------------------------

const LOOKS = [
  ['deep-winter', { phase: 'deep_winter', cover: 0, weather: 'clear' }, 'bare'],
  ['deep-winter-snow', { phase: 'deep_winter', cover: 0.6, weather: 'clear' }, 'bare'],
  ['late-winter', { phase: 'late_winter', cover: 0, weather: 'clear' }, 'snowdrop'],
  ['early-spring', { phase: 'early_spring', cover: 0, weather: 'clear' }, 'daffodil'],
  ['spring', { phase: 'spring', cover: 0, weather: 'clear' }, 'tulip'],
  ['summer', { phase: 'summer', cover: 0, weather: 'clear' }, 'summer'],
  ['autumn', { phase: 'autumn', cover: 0, weather: 'clear' }, 'aster'],
];
const ONLY = process.env.TOWNSEASONS_LOOKS ? new Set(process.env.TOWNSEASONS_LOOKS.split(',')) : null;
async function shot(page, name) {
  await page.screenshot({ path: path.join(SHOTS, `${PREFIX}${name}.jpg`), type: 'jpeg', quality: 84 }).catch((e) => log('screenshot failed', name, e.message));
}
async function applyLook(body, stage, list) {
  await admin(body);
  for (const [, page, label] of list) {
    // A build with TOWN_BLOOMS = 'summer' holds summer in every phase (its town registers nothing).
    const town = (await snap(page)).seasonLook.town;
    await waitStage(page, body.phase, town.mode === 'summer' ? 'summer' : stage, label);
    await waitSnap(page, (q) => Math.abs(q.snow.cover.applied - body.cover) < 0.05 && !q.snow.cover.busy, `${label}: cover ${body.cover}`, 60_000).catch(() => undefined);
  }
  await sleep(1500);
}
async function lookShots(where, list, looks) {
  for (const [name, body, stage] of looks) {
    await waitHours(list[0][1], 11, 12.6, `${where} ${name}`);
    await applyLook(body, stage, list);
    const h = await hoursOf(list[0][1]);
    if (h < 11 || h >= 13) {
      log(`${where} ${name}: noon passed (${h.toFixed(2)}), waiting for the next one`);
      await waitHours(list[0][1], 11, 12.6, `${where} ${name}`);
      await sleep(1000);
    }
    for (const [device, page] of list) await shot(page, `${where}-${name}-${device}`);
    log(`shot ${where}-${name} at ${(await hoursOf(list[0][1])).toFixed(2)} h`);
  }
  await admin({ phase: null, cover: null, weather: 'clear' });
}
/** In front of house 1's front window boxes (local x 1.85 on the front face), then zoomed in. */
async function toWindowBox(page) {
  const b = getBuilding('house_1');
  await hopToward(page, buildingLocal(b, 1.6, b.depth / 2 + 2.4), 1.0, 600_000);
  for (let i = 0; i < 3; i++) {
    if (page.__touch) await page.click('button[aria-label="Zoom in"]').catch(() => undefined);
    else await page.keyboard.press('Equal');
    await sleep(400);
  }
  await sleep(1500);
}

// ---------------------------------------------------------------------------

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
log(`server ${BASE}; day ${DAY_MIN} min; server clock ${new Date(CLOCK_START).toISOString()}; shots ${SHOTS ?? 'none'}`);
await server.start();
browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'townseasons' });

try {
  const a = await newPage('A', { viewport: { width: 1440, height: 900 } });
  await a.goto(`${BASE}/?autojoin=1`);
  const sa = await waitSnap(a, ready, 'A joined with the weather', 180_000);
  const p0 = sa.weather.payload;
  log(`date phase at start: ${p0.phase}:${p0.phaseProgress} (forced ${p0.forced}); town mode ${sa.seasonLook.town.mode}, ${sa.seasonLook.town.registered} chunks`);
  const b = await newPage('B', { ...devices['Pixel 7'] });
  await b.goto(`${BASE}/?autojoin=1`);
  await waitSnap(b, ready, 'B joined', 240_000);
  const both = [
    ['desktop', a, 'A'],
    ['phone', b, 'B'],
  ];

  if (SHOTS) {
    const places = (process.env.TOWNSEASONS_PLACES ?? 'square,box').split(',');
    for (const place of places) {
      try {
        if (place === 'square') await lookShots('town-square', both, LOOKS.filter(([n]) => !ONLY || ONLY.has(n)));
        if (place === 'box') {
          await Promise.all([toWindowBox(a), toWindowBox(b)]);
          await lookShots('window-box', both, LOOKS.filter(([n]) => ['deep-winter', 'spring'].includes(n) && (!ONLY || ONLY.has(n))));
        }
      } catch (err) {
        log(`${place} shots failed: ${err?.message ?? err}`);
      }
    }
  } else {
    // Check 2 first (the date's early spring is now), then the noon checks.
    let summer = null;
    await check('2. late_winter → snowdrop; early_spring at ≈ 0.2 (the date) → crocus; spring at ≈ 0.3 (the date) → tulip', async () => {
      const parts = [];
      const es = await waitStage(a, 'early_spring', 'crocus', 'A');
      const pe = es.weather.payload;
      // `forced` also counts WEATHER_FORCE=clear; a date phase is told by its progress (a forced phase is at 0.5).
      assert(pe.phase === 'early_spring' && pe.phaseProgress > 0.1 && pe.phaseProgress < 0.3, `payload ${JSON.stringify({ phase: pe.phase, progress: pe.phaseProgress, forced: pe.forced })}`);
      notePositions(es.seasonLook.town, 'early_spring (date)');
      parts.push(`early_spring:${pe.phaseProgress} → crocus`);
      await admin({ phase: 'late_winter' });
      const lw = await waitStage(a, 'late_winter', 'snowdrop', 'A');
      notePositions(lw.seasonLook.town, 'late_winter');
      parts.push('late_winter → snowdrop');
      await admin({ phase: null });
      const at = jumpClockTo(SPRING_TARGET);
      const sp = await waitStage(a, 'spring', 'tulip', 'A', 90_000);
      const ps = sp.weather.payload;
      assert(ps.phase === 'spring' && ps.phaseProgress > 0.2 && ps.phaseProgress < 0.4, `payload ${JSON.stringify({ phase: ps.phase, progress: ps.phaseProgress, forced: ps.forced })}`);
      notePositions(sp.seasonLook.town, 'spring (date)');
      parts.push(`server clock → ${at}: spring:${ps.phaseProgress} → tulip`);
      return parts.join('; ');
    });

    await check('1. A, deep_winter, noon: town ranges registered, stage bare, colours ≠ summer; programs equal the summer run', async () => {
      await waitHours(a, 10.6, 11.6, 'check 1');
      await admin({ phase: 'summer' });
      const [sA] = await Promise.all([waitStage(a, 'summer', 'summer', 'A'), waitStage(b, 'summer', 'summer', 'B')]);
      notePositions(sA.seasonLook.town, 'summer');
      await sleep(1000);
      summer = { town: sA.seasonLook.town, A: await frameStats(a), B: await frameStats(b) };
      await admin({ phase: 'deep_winter' });
      const [s] = await Promise.all([waitStage(a, 'deep_winter', 'bare', 'A'), waitStage(b, 'deep_winter', 'bare', 'B')]);
      await sleep(1000);
      const t = (await snap(a)).seasonLook.town;
      notePositions(t, 'deep_winter');
      const h = await hoursOf(a);
      assert(h >= 10.5 && h < 13.5, `not noon: ${h.toFixed(2)} h`);
      assert(t.mode === 'seasonal' && t.registered > 0 && t.ranges > 0, `town ${JSON.stringify({ ...t, chunks: undefined })}`);
      assert(t.stage === 'bare', `stage ${t.stage}`);
      assert(townColours(t) !== townColours(summer.town), 'deep-winter town colours equal summer’s');
      const changed = Object.entries(t.chunks).filter(([, c]) => c.colour !== c.baked).length;
      const st = await frameStats(a);
      assert(st.programs === summer.A.programs, `programs summer ${summer.A.programs} → deep winter ${st.programs}`);
      return `${h.toFixed(2)} h: ${t.registered} chunks, ${t.ranges} ranges (${t.vertices} vertices), ${changed} recoloured; programs ${summer.A.programs} → ${st.programs}; ${callsWithin(summer.A, st, 0, 'A')}; step ${t.lastMs} ms; payload ${s.weather.payload.phase}`;
    });

    await check('4. B (Pixel 7, phone) at deep_winter: calls within summer’s, programs equal, no context loss, look written after the first frame', async () => {
      const q = await snap(b);
      assert(q.snow.tier === 'phone', `B runs at tier ${q.snow.tier}`);
      const t = q.seasonLook.town;
      assert(t.stage === 'bare' && t.firstWriteCall > 0, `town ${JSON.stringify({ ...t, chunks: undefined })}`);
      const st = await frameStats(b);
      assert(summer, 'no summer reference (check 1 failed early)');
      assert(st.programs === summer.B.programs, `B programs summer ${summer.B.programs} → deep winter ${st.programs}`);
      const calls = callsWithin(summer.B, st, 0, 'B');
      const lost = await b.evaluate(() => window.__townLost ?? -1);
      const lostA = await a.evaluate(() => window.__townLost ?? -1);
      assert(lost === 0 && lostA === 0, `context losses B ${lost}, A ${lostA}`);
      return `B programs ${st.programs}, ${calls}; first town write in seasonLookFrame call ${t.firstWriteCall}; town step on phone ${t.lastMs} ms (${t.rangesWritten} ranges); 0 context losses`;
    });

    await check('3. summer: every town chunk’s colours equal baked; positions unchanged in every phase visited', async () => {
      await admin({ phase: 'autumn' });
      notePositions((await waitStage(a, 'autumn', 'aster', 'A')).seasonLook.town, 'autumn');
      await admin({ phase: 'summer' });
      const [s, sb] = await Promise.all([waitStage(a, 'summer', 'summer', 'A'), waitStage(b, 'summer', 'summer', 'B')]);
      for (const [label, q] of [
        ['A', s],
        ['B', sb],
      ]) {
        const off = Object.entries(q.seasonLook.town.chunks).filter(([, c]) => c.colour !== c.baked);
        assert(off.length === 0, `${label}: not baked at summer: ${off.map(([k]) => k).join(', ')}`);
      }
      notePositions(s.seasonLook.town, 'summer (again)');
      return `${Object.keys(s.seasonLook.town.chunks).length} chunks at their baked colours (A and B); positions unchanged over ${phasesVisited.join(', ')}`;
    });

    await check('5. zero console errors on both pages', async () => {
      await admin({ phase: null, weather: 'clear' });
      assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
      return '0 console errors';
    });
  }
} catch (err) {
  results.push({ name: 'script', ok: false });
  out.add('script', false, String(err?.stack ?? err));
  log(`FAIL script — ${String(err?.stack ?? err)}`);
} finally {
  await browser?.close().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
log(`${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
