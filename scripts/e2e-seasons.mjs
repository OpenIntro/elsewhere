#!/usr/bin/env node
/**
 * Brief TW (cycle 09) — the thaw: the land follows the seasons, end to end against the REAL production build.
 * The server decides the phase (server/src/weather: date, SEASON_PHASE_FORCE, admin `phase`); the client
 * recolours existing templates, hides / thins the wildflower meshes and tints the ground through the painter
 * (client/src/world/seasonLook.ts, Nature.tsx, snowCover.ts). Zero new programs, draw calls, instances or triangles.
 *
 *   npm run build && npm run e2e:seasons
 *
 * Own production server (scripts/lib/server.mjs; port $SEASONS_PORT or 2718, fresh temp DATA_DIR) with the
 * weather on (WEATHER_ENABLED=1, WEATHER_FORCE=clear, WEATHER_FORCE_COVER=0 so nothing falls or lies), the
 * winter lights off and SEASON_PHASE_FORCE / SEASON_FORCE unset at start (the suite opts out of the harness's
 * summer pin through E2E_WEATHER=on for its own server, R8), and an ADMIN_TOKEN: the admin override drives the phase.
 * Client A: desktop 1440x900. Client B: Pixel 7 (tier phone). Client C: Pixel 7 with the stored tier `safe`.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A, admin phase deep_winter: snapshot().seasonLook.phase deep_winter within 15 s, flower meshes hidden,
 *     oak template colours ≠ baked, pine template colours = baked
 *  2. admin → early_spring: A and B both switch within 15 s; info().programs and frame calls not above the
 *     summer values measured in the same run (medians of a few reads; the keepers walk)
 *  3. B (tier phone), spring: blossom on the fruit template, flowers at full count, no context loss
 *  4. C (forced safe tier): at autumn the template colours equal B's exactly (same arrays, by hash), and no
 *     extra instances anywhere (flower capacity and template set unchanged; triangles, calls, programs ≤ summer)
 *  5. a keyboard walk across the Cove Meadow at spring ends at the same server position (±0.05 m) as the
 *     same walk at summer; zero console / page errors on every page
 *
 * With SEASONS_SHOTS (e.g. docs/screenshots/seasons; taken after the checks, waiting for daylight if needed):
 * the Town Square and the Cove Meadow on desktop and Pixel 7 at deep winter without snow, deep
 * winter with cover 0.6, late winter, early spring, spring (blossom), summer and autumn.
 * Env: SEASONS_PORT, SEASONS_SHOTS (default none), SEASONS_VERBOSE=1, E2E_RESULT.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assert, hopToward, keyboardWalk, sleep, snap, waitSnap } from './lib/browser.mjs';
import { createServer } from './lib/server.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.SEASONS_PORT ?? 2718);
const SHOTS = shotsDir(process.env.SEASONS_SHOTS, null, ROOT);
const ADMIN_TOKEN = `seasons-admin-${Math.random().toString(36).slice(2, 14)}`;
const SWITCH_MS = 15_000;
// This suite's server is the one place the phase must NOT be pinned (R8): E2E_WEATHER=on makes the harness pass
// this env through as is (no WEATHER_ENABLED=0 / FESTIVE_FORCE=off / SEASON_PHASE_FORCE=summer defaults).
process.env.E2E_WEATHER = 'on';
const env = {
  WEATHER_ENABLED: '1',
  WEATHER_FORCE: 'clear',
  WEATHER_FORCE_COVER: '0',
  FESTIVE_FORCE: 'off',
  SEASON_FORCE: '',
  SEASON_PHASE_FORCE: '',
  ADMIN_TOKEN,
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

const MEDIUM = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'medium' }, version: 1 })); } catch {}`;
const SAFE = `try { localStorage.setItem('elsewhere.gfxTier.v1', JSON.stringify({ choice: 'safe', memory: {} })); } catch {}`;
const LOST = `(() => { window.__seasonsLost = 0; document.addEventListener('webglcontextlost', () => { window.__seasonsLost++; }, true); })();`;
const ready = (s) => s?.local?.ready && s.navReady && s.build?.synced && s.weather?.payload && s.seasonLook;

async function admin(body) {
  const r = await fetch(`${BASE}/api/admin/weather`, { method: 'POST', headers: { 'content-type': 'application/json', Authorization: `Bearer ${ADMIN_TOKEN}` }, body: JSON.stringify(body) });
  assert(r.ok, `admin weather ${JSON.stringify(body)}: HTTP ${r.status}`);
  return r.json().catch(() => null);
}
async function newPage(label, ctxOpts, inits = []) {
  const ctx = await (await browserP).newContext(ctxOpts);
  for (const s of [MEDIUM, LOST, ...inits]) await ctx.addInitScript(s);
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
  } catch (err) {
    const q = await snap(page).catch(() => null);
    const sl = q?.seasonLook ? { ...q.seasonLook, templates: undefined } : null;
    throw new Error(`${label}: ${phase} not applied within ${timeout / 1000} s: seasonLook ${JSON.stringify(sl)}; payload ${JSON.stringify(q?.weather?.payload ?? null)}`);
  }
}
/**
 * The renderer's numbers read a few times (production build: snapshot().frame calls / triangles of the last frame,
 * and the renderer's program count as snapshot().snow.programs reports it, = info().programs). Each read also
 * records which characters were drawn in that frame (keepers and other players walk in and out of view and are
 * the only moving draws), so two phases are compared on reads with the same characters drawn.
 */
async function frameStats(page, n = 12) {
  const reads = [];
  let names = [];
  for (let i = 0; i < n; i++) {
    const q = await snap(page);
    if ((q.snow.programNames ?? []).length >= names.length) names = q.snow.programNames ?? [];
    const keepers = Object.entries(q.activities?.keepers ?? {}).filter(([, k]) => k.drawn).map(([id]) => id);
    const remotes = (q.remotes ?? []).filter((r) => r.visible).map((r) => r.id);
    reads.push({ calls: q.frame.calls, triangles: q.frame.triangles, programs: q.snow.programs, sig: [...keepers, ...remotes].sort().join(',') });
    await sleep(250);
  }
  const med = (xs) => [...xs].sort((x, y) => x - y)[xs.length >> 1];
  return { names, programs: Math.max(...reads.map((r) => r.programs)), calls: med(reads.map((r) => r.calls)), triangles: med(reads.map((r) => r.triangles)), reads };
}
/**
 * frameStats until at least one read draws the same characters as one of `before`'s (the keepers walk in and out of
 * view; cycle 10 QA saw two keepers walk into C's view between the summer and autumn samples, so no set was common).
 * At most `rounds` rounds of reads; the reads of every round are kept.
 */
async function frameStatsLike(page, before, rounds = 6) {
  const want = new Set(before.reads.map((r) => r.sig));
  const st = await frameStats(page);
  for (let i = 1; i < rounds && !st.reads.some((r) => want.has(r.sig)); i++) {
    const more = await frameStats(page);
    st.reads.push(...more.reads);
    st.programs = Math.max(st.programs, more.programs);
    if (more.names.length > st.names.length) st.names = more.names;
  }
  return st;
}
/**
 * `after` not above `before` for calls and triangles, compared on reads with the same characters drawn (medians per
 * character set). Returns a summary line; throws when a common set shows an increase or there is no common set.
 */
function notAbove(before, after, label) {
  const bySig = (st) => {
    const m = new Map();
    for (const r of st.reads) (m.get(r.sig) ?? m.set(r.sig, []).get(r.sig)).push(r);
    return m;
  };
  const med = (xs) => [...xs].sort((x, y) => x - y)[xs.length >> 1];
  const b = bySig(before);
  const a = bySig(after);
  const common = [...b.keys()].filter((k) => a.has(k));
  assert(common.length > 0, `${label}: no frames with the same characters drawn (before ${[...b.keys()].join(' | ')}; after ${[...a.keys()].join(' | ')})`);
  const parts = [];
  for (const k of common) {
    const [cb, ca] = [med(b.get(k).map((r) => r.calls)), med(a.get(k).map((r) => r.calls))];
    const [tb, ta] = [med(b.get(k).map((r) => r.triangles)), med(a.get(k).map((r) => r.triangles))];
    assert(ca <= cb && ta <= tb, `${label} (characters drawn: ${k || 'none'}): calls ${cb} → ${ca}, triangles ${tb} → ${ta}`);
    parts.push(`calls ${cb} → ${ca}, triangles ${tb} → ${ta}`);
  }
  return `${label}: ${parts[0]}${common.length > 1 ? ` (+${common.length - 1} more character sets)` : ''}`;
}
const selfServer = (s) => s.players.find((p) => p.id === s.sessionId);
const templatesOf = (s) => Object.fromEntries(Object.entries(s.seasonLook.templates).map(([k, v]) => [k, v.now]));

/** The Cove Meadow walk (open grass through the wildflower drifts, collision-free). */
const LANE = { x: -42.3, z: 19.4 };
/** The way into the meadow (scripts/e2e-meadow2.mjs): between the gateposts, then where the trail reaches the meadow. */
const GATE = { x: -44.47, z: 20.81 };
/**
 * Points on the Meadow Trail's centreline (≥ 0.8 m from every lantern post in MEADOW_DECOR). From the gate the
 * suite walks the trail with the keys: a hop tap there can land behind a roof and walk in through the Post
 * Office's door instead (seen twice on a loaded machine).
 */
const TRAIL_MID = { x: -49, z: 20.5 };
const TRAIL_MID2 = { x: -53.5, z: 20.45 };
const TIP = { x: -56.75, z: 19.75 };
const TRAIL_END = { x: -58.2, z: 26 };
/** Lane → gateposts (hops, as e2e:meadow2), then along the trail to the meadow's north tip and the trail's end with the keys. */
async function toMeadow(page, timeout) {
  await hopToward(page, LANE, 1.2, timeout);
  await hopToward(page, GATE, 0.6, timeout);
  await keyboardWalk(page, [TRAIL_MID, TRAIL_MID2, TIP, TRAIL_END], { reach: 0.8, timeout });
}
const WALK_FROM = { x: -60.5, z: 31.7 }; // where e2e:meadow2 stands on the first drift (reached from the trail end)
const WALK_TO = { x: -60, z: 40 };
const WALK_STAGE = { x: -60.1, z: 38 };
async function meadowWalk(page, label) {
  await hopToward(page, WALK_FROM, 0.6, 240_000);
  await sleep(800);
  const c0 = counters[label].corrections;
  await keyboardWalk(page, [WALK_TO], { reach: 0.45, timeout: 150_000 });
  // The run-up spot for the last tap (a staging step, not a measurement: a tap lands within ~0.1-0.2 m on a
  // loaded machine, so 0.25 m; the ±0.05 m comparison below is on where the walk ends).
  await hopToward(page, WALK_STAGE, 0.25, 60_000);
  await sleep(600);
  await hopToward(page, WALK_TO, 0.1, 60_000);
  await sleep(1500);
  const s = await snap(page);
  const me = selfServer(s);
  assert(me, `no server position for ${label}`);
  return { server: { x: me.x, z: me.z }, local: { x: s.local.x, z: s.local.z }, corrections: counters[label].corrections - c0 };
}

/** Shots: every look in turn on the given pages (waits for daylight first). */
const LOOKS = [
  ['deep-winter', { phase: 'deep_winter', cover: 0 }],
  ['deep-winter-snow', { phase: 'deep_winter', cover: 0.6 }],
  ['late-winter', { phase: 'late_winter', cover: 0 }],
  ['early-spring', { phase: 'early_spring', cover: 0 }],
  ['spring', { phase: 'spring', cover: 0 }],
  ['summer', { phase: 'summer', cover: 0 }],
  ['autumn', { phase: 'autumn', cover: 0 }],
];
async function lookShots(where, list) {
  if (!SHOTS) return;
  await waitSnap(list[0][1], (q) => q.snow?.night < 0.05, 'daylight', 25 * 60_000).catch(() => log('shots: no daylight within 25 min'));
  for (const [name, body] of LOOKS) {
    await admin(body);
    for (const [, page, label] of list) {
      await waitPhase(page, body.phase, label, 30_000);
      await waitSnap(page, (q) => Math.abs(q.snow.cover.applied - body.cover) < 0.05 && !q.snow.cover.busy, `${label}: cover ${body.cover}`, 60_000).catch(() => undefined);
    }
    await sleep(1200);
    for (const [device, page] of list) await shot(page, `${where}-${name}-${device}`);
  }
  await admin({ phase: null, cover: null });
}

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
log(`server ${BASE}; shots ${SHOTS ?? 'none'}`);
await server.start();
log(`data dir ${server.dataDir}`);
const browserP = launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'seasons' });
const browser = await browserP;

try {
  const a = await newPage('A', { viewport: { width: 1440, height: 900 } });
  await a.goto(`${BASE}/?autojoin=1`);
  const sa = await waitSnap(a, ready, 'A joined with the weather', 120_000);
  const p0 = sa.weather.payload;
  assert(p0.phase && typeof p0.phaseProgress === 'number', `A's first weather has no phase: ${JSON.stringify(p0)}`);
  log(`date phase at start: ${p0.phase}:${p0.phaseProgress} (forced ${p0.forced})`);
  const b = await newPage('B', { ...devices['Pixel 7'] });
  await b.goto(`${BASE}/?autojoin=1`);
  await waitSnap(b, ready, 'B joined', 180_000);

  // The summer reference of this run (check 2): both pages at summer, stats read.
  await admin({ phase: 'summer' });
  await Promise.all([waitPhase(a, 'summer', 'A', 30_000), waitPhase(b, 'summer', 'B', 30_000)]);
  await sleep(1500);
  const summerSnapB = await snap(b);
  // Shots: the Town Square (where both pages arrive) before the checks; the Cove Meadow after them.
  if (SHOTS) await lookShots('town-square', [['desktop', a, 'A'], ['phone', b, 'B']]).catch((e) => log(`town square shots failed: ${e?.message ?? e}`));

  await check('1. A, admin deep_winter: applied within 15 s, flower meshes hidden, oak colours ≠ baked, pine = baked', async () => {
    const t0 = Date.now();
    await admin({ phase: 'deep_winter' });
    const s = await waitPhase(a, 'deep_winter', 'A');
    const ms = Date.now() - t0;
    const sl = s.seasonLook;
    assert(sl.flowerMeshes > 0 && sl.flowersVisible === 0 && sl.flowerShare === 0, `flowers: ${sl.flowersVisible}/${sl.flowerMeshes} visible, share ${sl.flowerShare}`);
    for (const k of ['oak0', 'oak1']) assert(sl.templates[k] && sl.templates[k].now !== sl.templates[k].baked, `${k} not recoloured: ${JSON.stringify(sl.templates[k])}`);
    for (const k of ['pine0', 'pine1']) assert(sl.templates[k] && sl.templates[k].now === sl.templates[k].baked, `${k} changed: ${JSON.stringify(sl.templates[k])}`);
    const g = await waitSnap(a, (q) => q.snow.cover.tintKey !== 'none' && !q.snow.cover.busy, 'A: ground tinted', Math.max(1000, t0 + SWITCH_MS - Date.now()));
    assert(sl.lastMs <= 6, `recolour took ${sl.lastMs} ms (budget 6)`);
    return `applied after ${(ms / 1000).toFixed(1)} s; flowers 0/${sl.flowerMeshes} meshes; ${sl.templatesRecoloured} templates recoloured in ${sl.lastMs} ms; ground tint ${g.snow.cover.tintKey} (pass ${g.snow.cover.lastMs} ms)`;
  });

  await check('2. admin early_spring: A and B switch within 15 s; programs and frame calls not above summer', async () => {
    // The summer reference, read just before the switch (same run, same view).
    await admin({ phase: 'summer' });
    await Promise.all([waitPhase(a, 'summer', 'A'), waitPhase(b, 'summer', 'B')]);
    await sleep(1500);
    const [summerA, summerB] = [await frameStats(a), await frameStats(b)];
    const t0 = Date.now();
    await admin({ phase: 'early_spring' });
    await Promise.all([waitPhase(a, 'early_spring', 'A'), waitPhase(b, 'early_spring', 'B')]);
    const ms = Date.now() - t0;
    await sleep(1500);
    const [ea, eb] = [await frameStatsLike(a, summerA), await frameStatsLike(b, summerB)];
    const added = (from, to) => to.names.filter((x, i) => to.names.indexOf(x) === i && to.names.filter((y) => y === x).length > from.names.filter((y) => y === x).length);
    assert(ea.programs <= summerA.programs && eb.programs <= summerB.programs, `programs: A ${summerA.programs} → ${ea.programs}, B ${summerB.programs} → ${eb.programs}; new programs A [${added(summerA, ea).join(', ')}], B [${added(summerB, eb).join(', ')}]`);
    const lineA = notAbove(summerA, ea, 'A');
    const lineB = notAbove(summerB, eb, 'B');
    const sb = await snap(b);
    assert(sb.seasonLook.flowersVisible === sb.seasonLook.flowerMeshes && sb.seasonLook.flowerInstances.drawn < sb.seasonLook.flowerInstances.total, `B flowers ${JSON.stringify(sb.seasonLook.flowerInstances)}`);
    return `both after ${(ms / 1000).toFixed(1)} s; programs A ${summerA.programs} → ${ea.programs}, B ${summerB.programs} → ${eb.programs}; ${lineA}; ${lineB}; B flowers ${sb.seasonLook.flowerInstances.drawn}/${sb.seasonLook.flowerInstances.total}`;
  });

  await check('3. B (tier phone), spring: blossom on the fruit template, flowers at full count, no context loss', async () => {
    await admin({ phase: 'spring' });
    const s = await waitPhase(b, 'spring', 'B');
    assert(s.snow.tier === 'phone', `B runs at tier ${s.snow.tier}`);
    const sl = s.seasonLook;
    for (const k of ['fruit0', 'fruit1']) assert(sl.templates[k].now !== sl.templates[k].baked, `${k}: no blossom`);
    // Cycle 10 SL: with WINTER_LOOK 'cool' the forced spring (progress 0.5) keeps the fresh green on oak and
    // birch; with 'warm' they are baked as in cycle 09. Pines never change.
    const fresh = sl.winterLook === 'cool';
    for (const k of ['oak0', 'birch0']) assert((sl.templates[k].now !== sl.templates[k].baked) === fresh, `${k} ${fresh ? 'not fresh' : 'changed'} in spring (winterLook ${sl.winterLook})`);
    assert(sl.templates.pine0.now === sl.templates.pine0.baked, 'pine0 changed in spring');
    assert(sl.flowersVisible === sl.flowerMeshes && sl.flowerInstances.drawn === sl.flowerInstances.total, `flowers ${JSON.stringify(sl.flowerInstances)}, ${sl.flowersVisible}/${sl.flowerMeshes} meshes`);
    assert(sl.flowerInstances.total === summerSnapB.seasonLook.flowerInstances.total, 'flower capacity changed');
    const lost = await b.evaluate(() => window.__seasonsLost ?? -1);
    assert(lost === 0, `${lost} webglcontextlost event(s)`);
    return `fruit blossom (fruit0 ${sl.templates.fruit0.baked} → ${sl.templates.fruit0.now}); flowers ${sl.flowerInstances.drawn}/${sl.flowerInstances.total}; 0 context losses`;
  });

  await check('4. C (safe tier): autumn colours exactly as on phone (same arrays); no extra instances anywhere', async () => {
    const c = await newPage('C', { ...devices['Pixel 7'] }, [SAFE]);
    await admin({ phase: 'summer' });
    await c.goto(`${BASE}/?autojoin=1`);
    await waitSnap(c, ready, 'C joined', 180_000);
    const s0 = await waitPhase(c, 'summer', 'C', 30_000);
    assert(s0.snow.tier === 'safe', `C runs at tier ${s0.snow.tier}`);
    await sleep(1000);
    const st0 = await frameStats(c);
    await admin({ phase: 'autumn' });
    const [sc, sb] = await Promise.all([waitPhase(c, 'autumn', 'C'), waitPhase(b, 'autumn', 'B')]);
    await sleep(1000);
    const st1 = await frameStatsLike(c, st0);
    const tc = templatesOf(sc);
    const tb = templatesOf(sb);
    const differ = Object.keys(tb).filter((k) => tc[k] !== tb[k]);
    assert(Object.keys(tc).length === Object.keys(tb).length && differ.length === 0, `templates differ safe vs phone: ${differ.join(', ')}`);
    const changed = Object.entries(sc.seasonLook.templates).filter(([, v]) => v.now !== v.baked).map(([k]) => k);
    assert(changed.includes('oak0') && changed.includes('birch0') && changed.includes('fruit0'), `autumn changed only ${changed.join(', ')}`);
    // No extra instances: the flower capacity and the template set are unchanged, and nothing draws more.
    assert(st1.programs <= st0.programs, `safe programs ${st0.programs} → ${st1.programs}`);
    // Cycle 10 QA: two keepers (the clerk and the shopkeeper) can walk into C's view between the two samples and
    // stay there; then summer is sampled again, with them drawn, and compared with autumn on those reads.
    let base = st0;
    if (!st1.reads.some((r) => st0.reads.some((q) => q.sig === r.sig))) {
      await admin({ phase: 'summer' });
      await waitPhase(c, 'summer', 'C');
      await sleep(1000);
      base = await frameStatsLike(c, st1);
      await admin({ phase: 'autumn' });
      await waitPhase(c, 'autumn', 'C');
    }
    const lineC = `${base === st0 ? '' : 'summer sampled again (keepers walked into view); '}${notAbove(base, st1, 'C summer → autumn')}`;
    assert(sc.seasonLook.flowerInstances.total === s0.seasonLook.flowerInstances.total, 'flower capacity changed');
    return `${Object.keys(tc).length} templates identical on safe and phone (${changed.length} recoloured); ${lineC}, programs ${st0.programs} → ${st1.programs}; flowers ${sc.seasonLook.flowerInstances.drawn}/${sc.seasonLook.flowerInstances.total}`;
  });
  if (pages.C) {
    await pages.C.context().close();
    delete pages.C;
  }

  await check('5. Cove Meadow keyboard walk at spring ends where the summer walk did (±0.05 m); zero console errors', async () => {
    await toMeadow(a, 480_000);
    await admin({ phase: 'summer' });
    await waitPhase(a, 'summer', 'A');
    const walk0 = await meadowWalk(a, 'A');
    await admin({ phase: 'spring' });
    await waitPhase(a, 'spring', 'A');
    const walk1 = await meadowWalk(a, 'A');
    const d = Math.hypot(walk1.server.x - walk0.server.x, walk1.server.z - walk0.server.z);
    assert(walk0.corrections === 0 && walk1.corrections === 0, `corrections: summer ${walk0.corrections}, spring ${walk1.corrections}`);
    assert(d <= 0.05, `server end ${JSON.stringify(walk1.server)} vs summer ${JSON.stringify(walk0.server)}: ${d.toFixed(3)} m`);
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return `summer end ${JSON.stringify(walk0.server)}, spring end ${JSON.stringify(walk1.server)} (${d.toFixed(3)} m); 0 corrections; 0 console errors`;
  });
  if (SHOTS) {
    // The Cove Meadow after the checks (A is there after check 5; B walks over).
    try {
      await hopToward(a, WALK_FROM, 1.0, 900_000);
      await toMeadow(b, 1_200_000);
      await hopToward(b, WALK_FROM, 1.0, 900_000);
      await lookShots('cove-meadow', [['desktop', a, 'A'], ['phone', b, 'B']]);
    } catch (err) {
      log(`shots failed: ${err?.message ?? err}`);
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
