#!/usr/bin/env node
/**
 * Workshop finale: glaze colours (cycle 06, Brief GZ), end to end, real browsers against the REAL
 * production build.
 *
 *   npm run build && npm run e2e:glaze
 *
 * Own production server (scripts/lib/server.mjs; port $GLAZE_PORT or 2696, fresh temp DATA_DIR) with
 * lowered Workshop thresholds: WORKSHOP_STAGE_CONTRIBUTIONS=2,2,2 and WORKSHOP_STAGE_DISTINCT=2,2,2 (each
 * stage needs a piece of work by both players), WORKSHOP_DAILY_CONTRIBUTIONS=1000 and
 * WORKSHOP_MIN_PROFILE_AGE_MINUTES=0 (fresh guests count). Desktop A (1440x900, mouse) and phone B (Pixel 7,
 * touch only), both launched through scripts/lib/gfx.mjs `launchBrowser`. Before the checks, B's own 4 x 4 m
 * walls are staged through the real server path (a protocol client with B's token, on a first server run
 * with a long build range; then the real server restarts on the same data with default building settings).
 *
 * Checks (named; exit 0 only if all pass):
 *  1. A and B play all seven Workshop projects through (A at the anvil, B at the kiln; the four new
 *     swatches are greyed "Made at the Workshop — stage n of 3" before); when project 7 is finished both
 *     palettes show the four swatches unlocked (house roof: sea-green, honey; wall: painted sage, oxblood)
 *  2. B places a sea-green house roof on its walls through the real UI (roof tool, sea-green swatch, tap +
 *     Place); A's client has it in sea-green; after a server restart both clients still have the styles
 *     unlocked (from the first snapshot chunk) and the roof is still sea-green
 *  3. zero console / page errors on every page (the planned restarts' reconnect noise aside)
 *
 * Env: GLAZE_PORT, GLAZE_SHOTS (screenshot dir, default none; docs/screenshots/glaze for the review set: the
 * swatches locked and unlocked, then — after the checks — two more houses in the other new colours staged the
 * same way and a house in each colour by day and after dusk), GLAZE_DAY_MINUTES (world day length; default
 * the server's, 120 when GLAZE_SHOTS is set: the run ends by day and dusk follows), GLAZE_SHOTS_TOD (day, night or day,night), GLAZE_CLIENT_DIST (serve another
 * client build; the static server refuses paths containing `.claude/`, so a worktree build is served from a
 * copy outside it), GLAZE_VERBOSE=1, E2E_RESULT.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { CONFIG, PIECES, interiorAnchor } from '@elsewhere/shared';
import { assert, cameraSettled, choosePiece, closeBuild, hopToward, onCanvas, openBuild, press, query, sleep, snap, waitSnap } from './lib/browser.mjs';
import { closePanel, useThing } from './lib/phone.mjs';
import { ROOF_HOUSES, rectWalls } from './lib/roofPlans.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { builderClient } from './lib/seed.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { ROOT, createServer } from './lib/server.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.GLAZE_PORT ?? 2696);
const SHOTS = shotsDir(process.env.GLAZE_SHOTS, null, ROOT);
const VERBOSE = !!process.env.GLAZE_VERBOSE;
const DAY_MIN = process.env.GLAZE_DAY_MINUTES ?? (SHOTS ? '120' : undefined);
/** Review shots: 'day', 'night' or both (default). */
const SHOTS_TOD = ['day', 'night'].filter((t) => (process.env.GLAZE_SHOTS_TOD ?? 'day,night').split(',').includes(t));
const SECRET = randomBytes(32).toString('hex');
const log = (...x) => console.log('[glaze]', ...x);

const common = {
  SESSION_SECRET: SECRET,
  WORKSHOP_STAGE_CONTRIBUTIONS: '2,2,2',
  WORKSHOP_STAGE_DISTINCT: '2,2,2',
  WORKSHOP_DAILY_CONTRIBUTIONS: '1000',
  WORKSHOP_MIN_PROFILE_AGE_MINUTES: '0',
  ...(DAY_MIN ? { DAY_LENGTH_MINUTES: String(DAY_MIN) } : {}),
  ...(process.env.GLAZE_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.GLAZE_CLIENT_DIST) } : {}),
};
// The real runs use the server's own building defaults (the staging run overrides them).
for (const k of ['BUILD_RANGE', 'BUILD_RATE_CAPACITY', 'BUILD_RATE_PER_SECOND', 'BUILD_MAX_PER_PLAYER']) delete process.env[k];
const realServer = createServer({ port: PORT, env: common, label: 'glaze', verbose: VERBOSE, tmpPrefix: 'elsewhere-glaze-', logPrefix: '[glaze] server: ' });
const stagingServer = createServer({ port: PORT, env: { ...common, BUILD_RANGE: '400', BUILD_RATE_CAPACITY: '1000', BUILD_RATE_PER_SECOND: '1000' }, dataDir: realServer.dataDir, label: 'glaze', verbose: VERBOSE, logPrefix: '[glaze] server: ' });
let server = null;
async function runOn(handle) {
  if (server) await server.stop();
  server = handle;
  await handle.start();
}
const BASE = realServer.url;

/** B's house: the 4 x 4 m e2e:roofs "one-storey" site (open, buildable, near the spawn), a doorway in the south. */
const HOUSE = ROOF_HOUSES.find((h) => h.id === 'one-storey').box;
const CENTRE = { x: (HOUSE.x0 + HOUSE.x1) / 2, z: (HOUSE.z0 + HOUSE.z1) / 2 };
const doorSouth = (s, i) => (s === 's' && i === 0 ? 'doorway' : 'wall');
/** Review screenshots only: two more houses in the other new colours (e2e:roofs sites). */
const SHOT_HOUSES = [
  { box: ROOF_HOUSES.find((h) => h.id === 'porch').box, walls: 'painted_sage', roof: 'honey', label: 'sage-honey' },
  { box: ROOF_HOUSES.find((h) => h.id === 'mixed-owner').box, walls: 'oxblood', roof: 'seagreen', label: 'oxblood-seagreen' },
];
const NEW_SWATCHES = { house_roof: ['seagreen', 'honey'], wall: ['painted_sage', 'oxblood'] };
const STOREY = CONFIG.building.storeyHeight;

const results = [];
const pageErrors = [];
const out = resultFile('glaze', () => pageErrors);
let a = null;
let b = null;
let restarting = false;
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    out.add(name, true, detail ?? '');
    log(`PASS ${name}${detail ? ` — ${detail}` : ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  } catch (err) {
    results.push({ name, ok: false });
    out.add(name, false, String(err?.message ?? err));
    log(`FAIL ${name} — ${String(err?.message ?? err)}`);
    for (const [l, p] of [['A', a], ['B', b]]) if (p) await shot(p, `fail-${name.split('.')[0]}-${l}`);
  }
}
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label}: pageerror ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    // A planned server restart: the websocket drops and reconnect attempts fail until it is back.
    if (restarting && /WebSocket|ERR_CONNECTION_REFUSED|Failed to load resource|net::|reconnect/i.test(t)) return;
    pageErrors.push(`${label}: ${t}`);
  });
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 86 }).catch(() => undefined);
}
const gfxInit = (q) => `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: '${q}' }, version: 1 })); } catch {}`;
const LOW = gfxInit('low');
const ready = (s) => s?.local?.ready && s.navReady && s.build?.synced && s.connection === 'connected';

async function enterBuild(page) {
  if (!page.__touch) return openBuild(page);
  if (!(await page.$('[data-testid=build-dock]'))) await press(page, '[data-testid=nav-build]');
  await page.waitForSelector('[data-testid=build-dock]', { timeout: 20_000 });
  await waitSnap(page, (s) => s.build?.synced && s.build.mode !== 'off', 'build mode on', 30_000);
}
async function leaveBuild(page) {
  if (!(await page.$('[data-testid=build-dock]'))) return;
  if (!page.__touch) return closeBuild(page);
  if (await page.$('[data-testid=build-done]')) await press(page, '[data-testid=build-done]');
  await waitSnap(page, (s) => s.build?.mode === 'off', 'build mode off', 15_000);
}
/** The new swatches as the palette shows them: { id: locked? } for the house roof and the wall. */
async function swatches(page) {
  const outp = {};
  for (const [kind, ids] of Object.entries(NEW_SWATCHES)) {
    await choosePiece(page, kind, { category: PIECES[kind].category === 'roof' ? 'roof' : 'structure' });
    for (const id of ids) {
      const el = page.locator(`[data-testid=build-variant-${id}]`).first();
      assert(await el.isVisible(), `${kind}: no ${id} swatch`);
      outp[id] = (await el.getAttribute('data-locked')) === 'true';
    }
  }
  return outp;
}

/** One piece of work at a Workshop station (walks there first, then E / the round action button). */
async function workOnce(page, id, anchor) {
  await useThing(page, id, { panel: 'panel-project', approach: interiorAnchor('workshop', anchor).position });
  await closePanel(page);
}
const project = async (page) => (await snap(page))?.activities?.project ?? null;

const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'glaze' });
try {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  await runOn(stagingServer);
  log(`server ${BASE}; data dir ${realServer.dataDir}; WORKSHOP_STAGE_*=2,2,2, WORKSHOP_MIN_PROFILE_AGE_MINUTES=0${DAY_MIN ? `, DAY_LENGTH_MINUTES=${DAY_MIN}` : ''}${common.CLIENT_DIST ? `; client ${common.CLIENT_DIST}` : ''}`);
  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxB = await browser.newContext({ ...devices['Pixel 7'] });
  for (const ctx of [ctxA, ctxB]) await ctx.addInitScript(LOW);
  a = await ctxA.newPage();
  b = await ctxB.newPage();
  b.__touch = true;
  watch(a, 'A(desktop)');
  watch(b, 'B(phone)');
  for (const p of [a, b]) await p.goto(`${BASE}/?autojoin=1`);
  for (const [l, p] of [['A', a], ['B', b]]) await waitSnap(p, ready, `${l} joined`, 120_000);

  // Staging: B's own walls (a protocol client with B's token sends C2S.buildPlace like a player's client).
  const tokenB = await b.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
  const stager = await builderClient(BASE, { token: tokenB });
  const refused = [];
  for (const w of rectWalls(HOUSE, { kindAt: doorSouth })) {
    let r = await stager.place(w);
    if (!r.ok && r.natureId) {
      await stager.clear(r.natureId);
      r = await stager.place(w);
    }
    if (!r.ok) refused.push(`${w.kind}@${w.x},${w.z} ${r.reason}`);
  }
  // A forged request for a locked style is refused by the server, whatever the client shows.
  const forged = await stager.place({ kind: 'wall', variant: 'oxblood', x: HOUSE.x1 + 3, z: CENTRE.z, rot: 1 });
  await stager.leave();
  assert(!refused.length, `staging refused: ${refused.join('; ')}`);
  assert(!forged.ok && forged.reason === 'locked', `forged locked wall: ${JSON.stringify(forged)}`);
  restarting = true;
  await runOn(realServer);
  for (const p of [a, b]) await p.reload();
  for (const [l, p] of [['A', a], ['B', b]]) await waitSnap(p, ready, `${l} rejoined`, 120_000);
  restarting = false;
  log(`staged B's ${rectWalls(HOUSE).length} walls at (${CENTRE.x}, ${CENTRE.z}); a forged oxblood wall was refused (${forged.message})`);

  await check('1. A and B play all seven Workshop projects; once project 7 is finished both palettes show the four swatches unlocked', async () => {
    // Before: greyed, with the Workshop's words on a tap.
    for (const [l, p] of [['A', a], ['B', b]]) {
      await enterBuild(p);
      const sw = await swatches(p);
      assert(Object.values(sw).every((x) => x), `${l}: before the glazes the swatches are ${JSON.stringify(sw)}`);
      // (aria-disabled: Playwright would not press it; a player can, and is told why)
      const locked = p.locator('[data-testid=build-variant-oxblood]');
      if (p.__touch) await locked.tap({ force: true });
      else await locked.click({ force: true });
      const why = await p.locator('[data-testid=build-variant-locked]').textContent({ timeout: 5_000 });
      assert(/^Made at the Workshop — stage 1 of 3$/.test(why ?? ''), `${l}: locked note "${why}"`);
      assert((await snap(p)).build.kind === 'wall' && !(await p.locator('[data-testid=build-variant-oxblood]').getAttribute('aria-checked')).includes('true'), `${l}: a locked swatch was chosen`);
      await shot(p, `swatches-locked-${p.__touch ? 'phone' : 'desktop'}`);
      await leaveBuild(p);
    }
    // Every project, both hands on each stage (thresholds 2 pieces of work by 2 people).
    const t0 = Date.now();
    let works = { A: 0, B: 0 };
    const until = async () => (await project(a))?.completed?.includes('glazes');
    const loop = async (page, label, station, anchor) => {
      while (!(await until())) {
        if (Date.now() - t0 > 900_000) throw new Error(`${label}: the projects did not finish in 15 min (${JSON.stringify(await project(page))})`);
        await workOnce(page, station, anchor);
        works[label]++;
        await sleep(CONFIG.activities.projectCooldownMs + 250);
      }
    };
    await Promise.all([loop(a, 'A', 'station_workshop_anvil', 'anvil'), loop(b, 'B', 'station_workshop_kiln', 'kiln')]);
    const pa = await waitSnap(a, (s) => s.activities?.project?.completed?.length === 7 && s.build.unlocked?.includes('glazes'), 'A: seven done + unlocked', 30_000);
    await waitSnap(b, (s) => s.activities?.project?.completed?.length === 7 && s.build.unlocked?.includes('glazes'), 'B: seven done + unlocked', 30_000);
    assert(pa.activities.project.completed.at(-1) === 'glazes', `completed ${pa.activities.project.completed.join(',')}`);
    for (const [l, p] of [['A', a], ['B', b]]) {
      await enterBuild(p);
      const sw = await swatches(p);
      assert(Object.values(sw).every((x) => !x), `${l}: after the glazes the swatches are ${JSON.stringify(sw)}`);
      await press(p, '[data-testid=build-variant-oxblood]');
      await waitSnap(p, (s) => s.build.kind === 'wall', 'wall chosen', 5_000);
      assert((await p.locator('[data-testid=build-variant-oxblood]').getAttribute('aria-checked')) === 'true', `${l}: oxblood not chosen`);
      await shot(p, `swatches-unlocked-${p.__touch ? 'phone' : 'desktop'}`);
      await leaveBuild(p);
    }
    return `completed ${pa.activities.project.completed.join(', ')} in ${((Date.now() - t0) / 1000).toFixed(0)} s (A ${works.A}, B ${works.B} pieces of work); both palettes: sea-green, honey, painted sage, oxblood unlocked`;
  });

  let roofId = '';
  await check('2. B places a sea-green house roof through the UI and A has it in that colour; after a restart it is still unlocked', async () => {
    await hopToward(b, { x: CENTRE.x + 0.6, z: HOUSE.z1 + 2.4 }, 1.3, 240_000);
    await enterBuild(b);
    await choosePiece(b, 'house_roof', { category: 'roof', variant: 'seagreen' });
    await waitSnap(b, () => true, 'snap', 1000);
    const walls = (await snap(b)).build.pieces.filter((p) => p.kind !== 'house_roof' && p.x >= HOUSE.x0 && p.x <= HOUSE.x1 && p.z >= HOUSE.z0 && p.z <= HOUSE.z1);
    const base = Math.min(...walls.map((w) => w.y));
    const aims = [
      { label: 'over the middle, at the wall tops', x: CENTRE.x, z: CENTRE.z, y: base + STOREY },
      ...walls.flatMap((w) => [1, -1].map((s) => ({ label: `${w.kind}(${w.x},${w.z})`, x: w.x + s * (w.rot % 2 === 0 ? 0 : 0.14), z: w.z + s * (w.rot % 2 === 0 ? 0.14 : 0), y: base + 1.9 }))),
      { label: 'the floor in the middle', x: CENTRE.x, z: CENTRE.z, y: base + 0.1 },
    ];
    const tried = [];
    let aimed = null;
    for (const p of aims) {
      await cameraSettled(b);
      const sp = await query(b, 'worldToScreen', p.x, p.z, p.y);
      const vp = b.viewportSize();
      if (!sp || sp.x < 8 || sp.y < 8 || sp.x > vp.width - 8 || sp.y > vp.height - 8 || !(await onCanvas(b, sp.x, sp.y))) {
        tried.push(`${p.label}: off screen`);
        continue;
      }
      await b.touchscreen.tap(sp.x, sp.y);
      const s = await waitSnap(b, (q) => q.build.ghost?.ok && Math.abs(q.build.ghost.x - CENTRE.x) < 0.01 && Math.abs(q.build.ghost.z - CENTRE.z) < 0.01 && q.build.ghost.level === 1, 'roof ghost', 4_000).catch(() => null);
      if (s) {
        aimed = p;
        break;
      }
      const g = (await snap(b)).build.ghost;
      tried.push(`${p.label}: ${g ? `${g.ok ? 'green' : 'red'} (${g.x},${g.z}) L${g.level} ${g.message ?? ''}` : 'no ghost'}`);
    }
    assert(aimed, `no aim point gave the roof: ${tried.join(' | ')}`);
    const s0 = await snap(b);
    await press(b, '[data-testid=build-place]');
    const s1 = await waitSnap(b, (q) => q.build.stats.results.ok + q.build.stats.results.refused > s0.build.stats.results.ok + s0.build.stats.results.refused, 'server answer', 20_000);
    assert(s1.build.stats.results.ok === s0.build.stats.results.ok + 1, `not placed: ${JSON.stringify(s1.build.refusal)}`);
    const roof = s1.build.pieces.find((p) => p.kind === 'house_roof' && p.x === CENTRE.x && p.z === CENTRE.z);
    assert(roof && roof.variant === 'seagreen', `B's roof ${JSON.stringify(roof)}`);
    roofId = roof.id;
    await leaveBuild(b);
    const seen = await waitSnap(a, (q) => q.build.pieces.some((p) => p.id === roofId), 'A has the roof', 20_000);
    const onA = seen.build.pieces.find((p) => p.id === roofId);
    assert(onA.variant === 'seagreen' && onA.params === roof.params, `A has ${JSON.stringify(onA)}`);
    await shot(b, 'house-seagreen-phone');
    // Restart: the unlock is rebuilt from the project's saved completed[]; clients get it in the first snapshot chunk.
    restarting = true;
    await realServer.restart();
    for (const [l, p] of [['A', a], ['B', b]]) await waitSnap(p, (s) => ready(s) && s.players.length >= 2, `${l} rejoined after the restart`, 120_000);
    restarting = false;
    for (const [l, p] of [['A', a], ['B', b]]) {
      const s = await waitSnap(p, (q) => q.build.unlocked?.includes('glazes') && q.build.pieces.some((x) => x.id === roofId), `${l}: unlocked + the roof after the restart`, 30_000);
      assert(s.build.pieces.find((x) => x.id === roofId).variant === 'seagreen', `${l}: the roof is ${s.build.pieces.find((x) => x.id === roofId).variant}`);
      await enterBuild(p);
      const sw = await swatches(p);
      assert(Object.values(sw).every((x) => !x), `${l}: after the restart the swatches are ${JSON.stringify(sw)}`);
      await leaveBuild(p);
    }
    return `roof ${roof.params} at (${roof.x}, ${roof.z}) storey ${roof.level}, aimed at ${aimed.label}; A has it sea-green; after the restart both have 'glazes' unlocked and the roof still sea-green`;
  });

  if (SHOTS) {
    // Review set: two more houses (sage + honey, oxblood + sea-green) staged as before, each colour by day and after dusk.
    restarting = true;
    await runOn(stagingServer);
    for (const p of [a, b]) await p.reload();
    for (const p of [a, b]) await waitSnap(p, ready, 'rejoined (staging)', 120_000);
    restarting = false;
    const st = await builderClient(BASE, { token: tokenB });
    for (const h of SHOT_HOUSES) {
      for (const w of rectWalls(h.box, { kindAt: doorSouth, variant: h.walls })) {
        let r = await st.place(w);
        if (!r.ok && r.natureId) {
          await st.clear(r.natureId);
          r = await st.place(w);
        }
        if (!r.ok) log(`shots: ${h.label} ${w.kind}@${w.x},${w.z} refused ${r.reason}`);
      }
      const sx = h.box.x1 - h.box.x0;
      const sz = h.box.z1 - h.box.z0;
      for (const o of [0.45, 0.25, 0]) {
        const r = await st.place({ kind: 'house_roof', variant: h.roof, x: (h.box.x0 + h.box.x1) / 2, z: (h.box.z0 + h.box.z1) / 2, rot: 0, level: 1, params: { w: sx, d: sz, style: 'gable', pitch: 1, overhang: o } });
        if (r.ok) break;
        if (o === 0) log(`shots: ${h.label} roof refused ${r.reason} ${r.message ?? ''}`);
      }
    }
    await st.leave();
    const views = [
      { label: 'seagreen', at: { x: CENTRE.x + 1, z: HOUSE.z1 + 4.5 } },
      ...SHOT_HOUSES.map((h) => ({ label: h.label, at: { x: (h.box.x0 + h.box.x1) / 2 + 1, z: h.box.z1 + 4.5 } })),
    ];
    // The review shots in high graphics: two more viewers of their own (the checks above ran in low).
    const shooters = [];
    for (const opts of [{ viewport: { width: 1440, height: 900 } }, { ...devices['Pixel 7'] }]) {
      const ctx = await browser.newContext(opts);
      await ctx.addInitScript(gfxInit('high'));
      const page = await ctx.newPage();
      page.__touch = !!opts.hasTouch;
      watch(page, page.__touch ? 'shots(phone)' : 'shots(desktop)');
      await page.goto(`${BASE}/?autojoin=1`);
      await waitSnap(page, ready, 'shooter joined', 180_000);
      shooters.push(page);
    }
    const [sd, sp] = shooters;
    for (const tod of SHOTS_TOD) {
      if (tod === 'night') await waitSnap(sd, (s) => s.meadow?.clock?.lightsOn, 'dusk', Number(DAY_MIN ?? 48) * 60_000 + 60_000);
      for (const v of views) {
        await hopToward(sd, v.at, 1.2, 300_000);
        await cameraSettled(sd);
        await sleep(2500);
        await shot(sd, `house-${v.label}-${tod}-desktop`);
      }
      await hopToward(sp, views[2].at, 1.2, 400_000);
      await sleep(2500);
      await shot(sp, `house-${views[2].label}-${tod}-phone`);
    }
  }

  await check('3. zero console / page errors', async () => {
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return 'none';
  });
} catch (err) {
  results.push({ name: 'script', ok: false });
  out.add('script', false, String(err?.stack ?? err));
  log(`FAIL script — ${String(err?.stack ?? err)}`);
} finally {
  await browser.close().catch(() => undefined);
  if (server) await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
log(`${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
