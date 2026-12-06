#!/usr/bin/env node
/**
 * Cycle 09 (Brief TW) — the thaw: the land follows the seasons. End to end against the REAL production build
 * and the server's season phase (server/src/weather: SEASON_PHASE_FORCE and the admin `phase` field).
 *
 *   npm run build && npm run e2e:seasons
 *
 * Own production server (scripts/lib/server.mjs; port $SEASONS_PORT or 2718, fresh temp DATA_DIR) with
 * WEATHER_ENABLED=1 SEASON_PHASE_FORCE=deep_winter and an ADMIN_TOKEN (POST /api/admin/weather {phase}
 * changes the phase during the run); also WEATHER_FORCE=clear WEATHER_FORCE_COVER=0 (no falling snow and no
 * snow cover, so the land itself is what changes and the falling-snow layer adds no call or program) and
 * DAY_LENGTH_MINUTES=240 (daylight for the whole run). Client A: desktop 1440x900 (tier high). Client B:
 * Pixel 7 emulation (tier phone). Client C: Pixel 7 with the stored graphics choice `safe`.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A (desktop) at deep_winter: every wildflower instance hidden (ground cover, flower bushes and the
 *     meadow's drifts), no extra instance shown; snapshot().seasonLook.phase equals the server's (GET admin)
 *     and A's payload; applied after the world's first frame
 *  2. admin → early_spring: A and B switch within 15 s; renderer programs unchanged on both; frame calls
 *     unchanged (median of the per-switch differences over three deep_winter ⇄ early_spring switches on A,
 *     the same view)
 *  3. B (Pixel 7, tier phone) at spring: extra instances placed ≤ 1,500 and drawn ≤ 1,500, blossom shown;
 *     programs unchanged and frame calls unchanged (paired switches spring ⇄ deep_winter); no
 *     webglcontextlost, no tier trouble recorded; applied after the first frame
 *  4. C (safe tier): colours change (canopy and tuft colours uploaded, the terrain's grass tint 0.85 at
 *     spring → 0.2 at deep_winter), no extra instances placed or drawn
 *  5. a keyboard walk across the Cove Meadow at spring ends at the same server position (±0.05 m) as the
 *     same walk at summer, zero corrections; zero console / page errors on every page
 *
 * With SEASONS_SHOTS (e.g. docs/screenshots/seasons): every phase from one spot by the densest snowdrop
 * clumps, between the Town Hall and the Cafe with oaks and birches behind (a no-snow deep_winter day,
 * late_winter, spring, autumn; desktop page D), and deep_winter and spring on the Pixel 7 (B; it may stop a
 * few metres short of the spot, still among the same trees).
 * Env: SEASONS_PORT, SEASONS_SHOTS (default none), SEASONS_CLIENT_DIST (serve another client build),
 * SEASONS_VERBOSE=1, E2E_RESULT.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assert, hopToward, keyboardWalk, press, query, sleep, snap, waitSnap, zoomOut } from './lib/browser.mjs';
import { createServer } from './lib/server.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.SEASONS_PORT ?? 2718);
const SHOTS = shotsDir(process.env.SEASONS_SHOTS, null, ROOT);
const ADMIN_TOKEN = `seasons-admin-${Math.random().toString(36).slice(2, 14)}`;
const env = {
  WEATHER_ENABLED: '1',
  SEASON_PHASE_FORCE: 'deep_winter',
  WEATHER_FORCE: 'clear',
  WEATHER_FORCE_COVER: '0',
  FESTIVE_FORCE: 'off',
  // Pinned against the run's own SEASON_FORCE / YETI_* (E2E_WEATHER=on, E2E_YETI=on plans): programs and
  // frame calls are compared across phase switches and a walk is compared, so no yeti may appear mid-run.
  SEASON_FORCE: '',
  YETI_ENABLED: '0',
  DAY_LENGTH_MINUTES: '240',
  ADMIN_TOKEN,
  ...(process.env.SEASONS_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.SEASONS_CLIENT_DIST) } : {}),
};
const server = createServer({ port: PORT, env, label: 'seasons', verbose: !!process.env.SEASONS_VERBOSE, tmpPrefix: 'elsewhere-seasons-' });
const BASE = server.url;

const log = (...x) => console.log('[seasons]', ...x);
const pageErrors = [];
const out = resultFile('seasons', () => pageErrors);
const results = [];
const pages = {};
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  out.add(name, ok, detail);
  console.log(`[seasons] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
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
const counters = { A: { corrections: 0 }, B: { corrections: 0 }, C: { corrections: 0 }, D: { corrections: 0 } };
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

const MEDIUM = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'medium' }, version: 1 })); } catch {}`;
const SAFE = `try { localStorage.setItem('elsewhere.gfxTier.v1', JSON.stringify({ choice: 'safe', memory: {} })); } catch {}`;
const LOST = `(() => { window.__seasonLost = 0; document.addEventListener('webglcontextlost', () => { window.__seasonLost++; }, true); })();`;
const ready = (s) => s?.local?.ready && s.navReady && s.weather?.payload && s.seasonLook && s.snow;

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
/** waitSnap that names the season state on a timeout. */
async function waitSeason(page, pred, label, timeout) {
  try {
    return await waitSnap(page, pred, label, timeout);
  } catch {
    const q = await snap(page).catch(() => null);
    throw new Error(`timed out waiting for ${label}: seasonLook ${JSON.stringify(q?.seasonLook ?? null).slice(0, 600)}; payload phase ${q?.weather?.payload?.phase}:${q?.weather?.payload?.phaseProgress}; cover ${JSON.stringify(q?.snow?.cover ?? null)}`);
  }
}
/** The phase applied everywhere on a page: Nature's look and the terrain's tint pass done. */
const settled = (phase) => (q) => q.seasonLook.phase === phase && q.weather.payload?.phase === phase && !q.snow.cover.busy && Math.abs(q.snow.cover.tint - q.seasonLook.grassTint) < 0.026;
async function setPhase(phase, ...ps) {
  await admin({ phase });
  return Promise.all(ps.map(([page, label]) => waitSeason(page, settled(phase), `${label}: ${phase} applied`, 30_000)));
}
const med = (xs) => [...xs].sort((x, y) => x - y)[xs.length >> 1];
/** Median of 5 reads of the last frame's draw calls (keepers walking in and out of view move single reads). */
async function calls(page) {
  const xs = [];
  for (let i = 0; i < 5; i++) {
    xs.push((await snap(page)).frame.calls);
    await sleep(200);
  }
  return med(xs);
}
/**
 * Paired phase switches on one page, same view: frame-call medians in `from` and `to`, three times over;
 * the median of the differences is the phase's own share of draw calls. Programs read at each step.
 */
async function pairedSwitches(page, label, from, to, others = []) {
  const diffs = [];
  const programs = new Set();
  let triFrom = 0;
  let triTo = 0;
  for (let i = 0; i < 3; i++) {
    await setPhase(from, [page, label], ...others);
    await sleep(800);
    const a = await calls(page);
    const sa = await snap(page);
    programs.add(sa.snow.programs);
    triFrom = sa.frame.triangles;
    await setPhase(to, [page, label], ...others);
    await sleep(800);
    const b = await calls(page);
    const sb = await snap(page);
    programs.add(sb.snow.programs);
    triTo = sb.frame.triangles;
    diffs.push(b - a);
  }
  return { diffs, median: med(diffs), programs: [...programs], triFrom, triTo };
}

const selfServer = (s) => s.players.find((p) => p.id === s.sessionId);
/** Across the Cove Meadow's open plateau (no collider within 0.5 m; the drifts are render-only). */
const ON_MEADOW = { x: -60.5, z: 27 };
const LANE = { x: -42.3, z: 18.6 };
const WALK_FROM = { x: -61.5, z: 31 };
const WALK_TO = { x: -61.5, z: 43 };
const WALK_STAGE = { x: -61.5, z: 41 };
/** Screenshots: by the densest snowdrop clumps, between the Town Hall and the Cafe (snapshot().seasonLook.hot). */
const SHOT_SPOT = { x: 15, z: -24 };
async function meadowWalk(page, label) {
  await hopToward(page, WALK_FROM, 0.6, 240_000);
  await sleep(800);
  const c0 = counters[label].corrections;
  await keyboardWalk(page, [WALK_TO], { reach: 0.45, timeout: 150_000 });
  await hopToward(page, WALK_STAGE, 0.1, 60_000);
  await sleep(600);
  const endAt = await query(page, 'worldToScreen', WALK_TO.x, WALK_TO.z);
  const end = endAt && (await query(page, 'roofFromScreen', endAt.x, endAt.y).catch(() => null));
  assert(!end, `${label}: the end point is under the ${end?.kind} roof ${end?.id} on screen`);
  await hopToward(page, WALK_TO, 0.1, 60_000);
  await sleep(1500);
  const s = await snap(page);
  const me = selfServer(s);
  assert(me, `no server position for ${label}`);
  return { server: { x: me.x, z: me.z }, local: { x: s.local.x, z: s.local.z }, corrections: counters[label].corrections - c0 };
}

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
log(`server ${BASE}${env.CLIENT_DIST ? `; client ${env.CLIENT_DIST}` : ''}; shots ${SHOTS ?? 'none'}`);
await server.start();
log(`data dir ${server.dataDir}`);
const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'seasons' });

try {
  const a = await newPage('A', { viewport: { width: 1440, height: 900 } });
  await a.goto(`${BASE}/?autojoin=1`);
  const b = await newPage('B', { ...devices['Pixel 7'] });
  await b.goto(`${BASE}/?autojoin=1`);
  await waitSnap(a, ready, 'A joined with the weather', 120_000);
  await waitSnap(b, ready, 'B joined with the weather', 180_000);

  await check('1. A (desktop) at deep_winter: wildflowers hidden, no extras; seasonLook.phase equals the server phase; applied after the first frame', async () => {
    const s = await waitSeason(a, settled('deep_winter'), 'A: deep_winter applied', 60_000);
    const server = (await adminState()).payload;
    assert(server.phase === 'deep_winter' && server.kind === 'clear' && server.snowCover === 0, `server payload ${JSON.stringify(server)}`);
    const L = s.seasonLook;
    assert(L.phase === server.phase && s.weather.payload.phase === server.phase, `A seasonLook.phase ${L.phase}, payload ${s.weather.payload.phase}, server ${server.phase}`);
    assert(L.tier === 'high', `A tier ${L.tier}`);
    assert(L.wild.total > 50 && L.wild.shown === 0, `wildflowers ${L.wild.shown}/${L.wild.total} shown`);
    assert(L.drifts.total >= 32 && L.drifts.shown === 0 && L.drifts.seasonOff, `drift flowers ${JSON.stringify(L.drifts)}`);
    assert(L.extrasShown === 0 && L.extrasDrawn === 0, `extras shown ${L.extrasShown}, drawn ${L.extrasDrawn}`);
    assert(L.appliedAtFrame >= 1, `applied at frame ${L.appliedAtFrame}`);
    assert(Math.abs(s.snow.cover.tint - 0.2) < 0.026, `terrain tint ${s.snow.cover.tint}`);
    return `phase ${L.phase} (server ${server.phase}:${server.phaseProgress}); wildflowers 0/${L.wild.total}, drifts 0/${L.drifts.total}; extras placed ${L.extrasPlaced} (${JSON.stringify(L.placed)}), shown 0; grass tint ${s.snow.cover.tint}; applied at frame ${L.appliedAtFrame} in ${L.lastApplyMs} ms; extras placed in ${L.buildMs} ms at build`;
  });

  await check('2. admin → early_spring: A and B switch within 15 s; programs and frame calls unchanged', async () => {
    const [pa0, pb0] = [(await snap(a)).snow.programs, (await snap(b)).snow.programs];
    const ca0 = await calls(a);
    const t0 = Date.now();
    await admin({ phase: 'early_spring' });
    await Promise.all([
      waitSeason(a, (q) => q.seasonLook.phase === 'early_spring', 'A: early_spring', 15_000),
      waitSeason(b, (q) => q.seasonLook.phase === 'early_spring', 'B: early_spring', 15_000),
    ]);
    const switchedMs = Date.now() - t0;
    const [sa, sb] = [await snap(a), await snap(b)];
    assert(sa.seasonLook.extrasShown > 0 && sb.seasonLook.extrasShown > 0, `extras shown A ${sa.seasonLook.extrasShown}, B ${sb.seasonLook.extrasShown}`);
    assert(sa.seasonLook.shown.crocus > 0 && sa.seasonLook.shown.daffodil > 0, `A shown ${JSON.stringify(sa.seasonLook.shown)}`);
    assert(sa.snow.programs === pa0 && sb.snow.programs === pb0, `programs A ${pa0} → ${sa.snow.programs}, B ${pb0} → ${sb.snow.programs}`);
    assert(sb.seasonLook.extrasDrawn <= 1500 && sa.seasonLook.extrasDrawn <= 3000, `extras drawn A ${sa.seasonLook.extrasDrawn}, B ${sb.seasonLook.extrasDrawn}`);
    const ca1 = await calls(a);
    const pairs = await pairedSwitches(a, 'A', 'deep_winter', 'early_spring', [[b, 'B']]);
    const sb2 = await snap(b);
    assert(pairs.programs.length === 1 && pairs.programs[0] === pa0, `A programs over the switches: ${pairs.programs.join(', ')} (start ${pa0})`);
    assert(sb2.snow.programs === pb0, `B programs ${pb0} → ${sb2.snow.programs}`);
    assert(pairs.median === 0, `A frame calls early_spring − deep_winter per switch: ${pairs.diffs.join(', ')}`);
    return `switched on both in ${(switchedMs / 1000).toFixed(1)} s; programs A ${pa0}, B ${pb0} unchanged; A calls ${ca0} → ${ca1}, per switch Δ ${pairs.diffs.join(', ')} (median ${pairs.median}); A triangles ${pairs.triFrom} → ${pairs.triTo}; extras drawn at early_spring A ${sa.seasonLook.extrasDrawn} (shown ${JSON.stringify(sa.seasonLook.shown)}), B (phone) ${sb.seasonLook.extrasDrawn} (shown ${JSON.stringify(sb.seasonLook.shown)}), B triangles ${sb.frame.triangles}`;
  });

  await check('3. B (Pixel 7, phone) at spring: extras ≤ 1,500, blossom shown; programs and calls unchanged; no context loss', async () => {
    const p0 = (await snap(b)).snow.programs;
    const pairs = await pairedSwitches(b, 'B', 'deep_winter', 'spring', [[a, 'A']]);
    const s = await waitSeason(b, settled('spring'), 'B: spring', 30_000);
    const L = s.seasonLook;
    assert(L.tier === 'phone', `B tier ${L.tier}`);
    assert(L.budget && Object.values(L.budget).reduce((n, x) => n + x, 0) <= 1500, `budget ${JSON.stringify(L.budget)}`);
    assert(L.extrasPlaced > 0 && L.extrasPlaced <= 1500, `placed ${L.extrasPlaced}`);
    assert(L.extrasDrawn <= 1500 && L.extrasShown <= 1500 && L.shown.blossom > 0, `drawn ${L.extrasDrawn}, shown ${JSON.stringify(L.shown)}`);
    assert(L.wild.shown === L.wild.total, `spring 0.5: wildflowers ${L.wild.shown}/${L.wild.total}`);
    assert(L.appliedAtFrame >= 1, `applied at frame ${L.appliedAtFrame}`);
    assert(pairs.programs.length === 1 && pairs.programs[0] === p0, `programs over the switches: ${pairs.programs.join(', ')} (start ${p0})`);
    assert(pairs.median === 0, `B frame calls spring − deep_winter per switch: ${pairs.diffs.join(', ')}`);
    const lost = await b.evaluate(() => window.__seasonLost ?? -1);
    assert(lost === 0, `${lost} webglcontextlost event(s)`);
    const mem = await b.evaluate(() => {
      try {
        return JSON.parse(localStorage.getItem('elsewhere.gfxTier.v1') ?? 'null')?.memory ?? null;
      } catch {
        return null;
      }
    });
    assert(!mem || (!mem.pending && !mem.faults), `tier trouble recorded: ${JSON.stringify(mem)}`);
    return `tier phone; extras placed at build in ${L.buildMs} ms; extras placed ${L.extrasPlaced} (${JSON.stringify(L.placed)}), shown ${L.extrasShown} (${JSON.stringify(L.shown)}), drawn ${L.extrasDrawn}; programs ${p0} unchanged; calls spring − deep_winter per switch ${pairs.diffs.join(', ')} (median ${pairs.median}); triangles ${pairs.triFrom} → ${pairs.triTo}; 0 context losses; tier memory ${JSON.stringify(mem)}`;
  });

  await check('4. C (safe tier): colours change, no extra instances', async () => {
    const c = await newPage('C', { ...devices['Pixel 7'] }, [SAFE]);
    await c.goto(`${BASE}/?autojoin=1`);
    const s1 = await waitSeason(c, (q) => ready(q) && settled('spring')(q), 'C: spring applied', 180_000);
    const L1 = s1.seasonLook;
    assert(L1.tier === 'safe', `C tier ${L1.tier}`);
    assert(L1.extrasPlaced === 0 && L1.extrasDrawn === 0 && L1.extrasShown === 0, `extras placed ${L1.extrasPlaced}, drawn ${L1.extrasDrawn}`);
    assert(Math.abs(s1.snow.cover.tint - 0.85) < 0.026, `terrain tint at spring ${s1.snow.cover.tint}`);
    const up1 = L1.colourUploads;
    await setPhase('deep_winter', [c, 'C']);
    const s2 = await snap(c);
    const L2 = s2.seasonLook;
    assert(L2.colourUploads > up1, `colour uploads ${up1} → ${L2.colourUploads}`);
    assert(Math.abs(s2.snow.cover.tint - 0.2) < 0.026, `terrain tint at deep_winter ${s2.snow.cover.tint}`);
    assert(JSON.stringify(L2.canopy) !== JSON.stringify(L1.canopy), `canopy ${JSON.stringify(L1.canopy)} → ${JSON.stringify(L2.canopy)}`);
    assert(L2.wild.shown === 0 && L2.extrasPlaced === 0 && L2.extrasDrawn === 0, `deep_winter: wild ${L2.wild.shown}, extras ${L2.extrasPlaced}/${L2.extrasDrawn}`);
    await c.context().close();
    delete pages.C;
    return `tier safe; extras 0 placed / 0 drawn; terrain tint ${s1.snow.cover.tint} → ${s2.snow.cover.tint}; canopy × ${JSON.stringify(L1.canopy)} → ${JSON.stringify(L2.canopy)}; colour uploads ${up1} → ${L2.colourUploads} (${L2.meshes} meshes)`;
  });

  await check('5. keyboard walk across the Cove Meadow: spring ends where summer did (±0.05 m), 0 corrections; zero console errors', async () => {
    await setPhase('summer', [a, 'A']);
    await hopToward(a, LANE, 1.5, 240_000);
    await hopToward(a, ON_MEADOW, 1.2, 180_000);
    const w0 = await meadowWalk(a, 'A');
    await setPhase('spring', [a, 'A']);
    const w1 = await meadowWalk(a, 'A');
    const d = Math.hypot(w1.server.x - w0.server.x, w1.server.z - w0.server.z);
    assert(w0.corrections === 0 && w1.corrections === 0, `corrections: summer ${w0.corrections}, spring ${w1.corrections}`);
    assert(d <= 0.05, `server end ${JSON.stringify(w1.server)} vs summer ${JSON.stringify(w0.server)}: ${d.toFixed(3)} m`);
    const pred = Math.hypot(w1.local.x - w1.server.x, w1.local.z - w1.server.z);
    assert(pred <= 0.05, `predicted ${JSON.stringify(w1.local)} vs server ${JSON.stringify(w1.server)}`);
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return `summer end ${JSON.stringify(w0.server)}, spring end ${JSON.stringify(w1.server)} (${d.toFixed(3)} m); 0 corrections; 0 console errors`;
  });

  if (SHOTS) {
    // The land through the year (WEATHER_FORCE=clear, cover 0), all from one spot so each phase reads against
    // its neighbours: the island's densest snowdrop clumps (snapshot().seasonLook.hot) between the Town Hall
    // and the Cafe, with the oaks and birches that blossom and turn gold behind them. The view turned one step
    // left and one zoom step out, so the clumps are in front and the canopies behind. First B (the Pixel 7, at
    // the spawn since check 3), then, with B gone (no second player in the frame), a fresh desktop page D.
    const toSpot = async (pg, label) => {
      await hopToward(pg, SHOT_SPOT, 3, 600_000).catch((e) => log(`${label}: shot spot not reached: ${String(e.message).slice(0, 160)}`));
      await zoomOut(pg, 1);
      const yaw0 = (await snap(pg)).view.yaw;
      await press(pg, '[data-testid=cam-rotate-left]');
      await waitSnap(pg, (q) => Math.abs(q.view.yaw - yaw0) > 1, `${label}: view turned`, 15_000).catch(() => undefined);
      await sleep(1500);
    };
    await toSpot(b, 'B');
    for (const phase of ['deep_winter', 'spring']) {
      await setPhase(phase, [b, 'B']);
      await sleep(1500);
      await shot(b, `${phase.replace('_', '-')}-phone`);
    }
    await b.context().close();
    delete pages.B;
    const d = await newPage('D', { viewport: { width: 1440, height: 900 } });
    await d.goto(`${BASE}/?autojoin=1`);
    await waitSnap(d, ready, 'D joined', 180_000);
    log(`hotspots ${JSON.stringify((await snap(d)).seasonLook.hot)}`);
    await toSpot(d, 'D');
    for (const phase of ['deep_winter', 'late_winter', 'spring', 'autumn']) {
      await setPhase(phase, [d, 'D']);
      await sleep(1500);
      await shot(d, `${phase.replace('_', '-')}-desktop`);
    }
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
