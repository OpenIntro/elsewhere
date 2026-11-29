#!/usr/bin/env node
/**
 * Cove Meadow stage 2 (cycle 06, Brief M2): the entrance — gateposts, five lanterns, wildflower drifts —
 * end to end, real browsers against the REAL production build.
 *
 *   npm run build && npm run e2e:meadow2
 *
 * Own production server (scripts/lib/server.mjs; port $MEADOW2_PORT or 2694, fresh temp DATA_DIR,
 * DAY_LENGTH_MINUTES=6: a fresh world starts at 07:12 and dusk (19:00) comes ~3 min in, so the lanterns
 * are seen dark by day and lit after dusk by server time). Desktop A (1440x900, mouse), phone B (Pixel 7,
 * touch only). Low graphics (MEADOW2_GRAPHICS). Every client launches through scripts/lib/gfx.mjs `launchBrowser`.
 *
 * Checks (named; exit 0 only if all pass):
 *  1. both clients report the 2 gateposts, 5 lanterns and the same wildflower count in snapshot().meadow;
 *     by day (server clock) the lanterns are dark
 *  2. A walks the trail by click-to-move from between the gateposts to the meadow's north tip with no
 *     server correction; B builds a crate on a flower drift by touch and the flowers under it are hidden
 *     on both clients (the rest of the drift stays)
 *  3. after dusk (server clock) the lanterns glow on both clients
 *  4. zero console / page errors on every page
 *
 * Env: MEADOW2_PORT, MEADOW2_DAY_MINUTES (world day length, default 6), MEADOW2_GRAPHICS (low | medium | high, default low; the review screenshots use high
 * with E2E_GFX=full), MEADOW2_SHOTS (screenshot dir, default none — docs/screenshots/meadow for the review
 * set), MEADOW2_CLIENT_DIST (serve another client build; the static server refuses paths containing
 * `.claude/`, so a worktree build is served from a copy outside it), MEADOW2_VERBOSE=1, E2E_RESULT.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { inlandDistance, isOnLand } from '@elsewhere/shared';
import { assert, choosePiece, closeBuild, hopToward, openBuild, placeHere, press, snap, waitSnap } from './lib/browser.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { ROOT, createServer } from './lib/server.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.MEADOW2_PORT ?? 2694);
const SHOTS = shotsDir(process.env.MEADOW2_SHOTS, null, ROOT);
/** World day length (min): 6 by default (dusk ~3 min in); the review screenshots use a longer one (daylight shots). */
const DAY_MIN = Math.max(3, Number(process.env.MEADOW2_DAY_MINUTES ?? 6));
const env = { DAY_LENGTH_MINUTES: String(DAY_MIN), ...(process.env.MEADOW2_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.MEADOW2_CLIENT_DIST) } : {}) };
const server = createServer({ port: PORT, env, label: 'meadow2', verbose: !!process.env.MEADOW2_VERBOSE, tmpPrefix: 'elsewhere-meadow2-' });
const BASE = server.url;
const log = (...x) => console.log('[meadow2]', ...x);

/** On the Residential loop just short of the trail; between the gateposts; the meadow's north tip (shared/test/meadowDecor.test.ts). */
const LANE = { x: -42.3, z: 19.4 };
const GATE = { x: -44.47, z: 20.81 };
const TIP = { x: -56.75, z: 19.75 };
/** Where the trail reaches the meadow (by the signpost), and where B stands to build on the first drift. */
const TRAIL_END = { x: -58.2, z: 26 };
const isNewLand = (p) => inlandDistance(p.x, p.z) < 0 && isOnLand(p.x, p.z);

const results = [];
const pageErrors = [];
const out = resultFile('meadow2', () => pageErrors);
let a = null;
let b = null;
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
function watch(page, label, counters) {
  page.on('pageerror', (e) => pageErrors.push(`${label}: pageerror ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(`${label}: ${m.text()}`);
  });
  // Server corrections: count the room's correction messages on the wire (read-only, as e2e-doors does).
  page.on('websocket', (ws) => {
    ws.on('framereceived', (f) => {
      const p = f.payload;
      if (typeof p !== 'string' && p?.includes?.('correction')) counters.corrections++;
    });
  });
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 86 }).catch(() => undefined);
}
const GRAPHICS = ['low', 'medium', 'high'].includes(process.env.MEADOW2_GRAPHICS) ? process.env.MEADOW2_GRAPHICS : 'low';
const LOW = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: '${GRAPHICS}' }, version: 1 })); } catch {}`;
const ready = (s) => s?.local?.ready && s.navReady && s.build?.synced && s.meadow;
const selfId = (s) => s.sessionId ?? s.local?.id;
const lit = (s) => s.meadow.clock.lightsOn && s.meadow.lanternGlow > 0.9;
async function enterBuild(page) {
  if (!page.__touch) return openBuild(page);
  if (!(await page.$('[data-testid=build-dock]'))) await press(page, '[data-testid=nav-build]');
  await page.waitForSelector('[data-testid=build-dock]', { timeout: 20_000 });
  await waitSnap(page, (s) => s.build?.synced && s.build.mode !== 'off', 'build mode on', 30_000);
}
async function leaveBuild(page) {
  if (!page.__touch) return closeBuild(page);
  if (await page.$('[data-testid=build-done]')) await press(page, '[data-testid=build-done]');
  await waitSnap(page, (s) => s.build?.mode === 'off', 'build mode off', 15_000);
}

const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'meadow2' });
const cA = { corrections: 0 };
const cB = { corrections: 0 };
try {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  await server.start();
  log(`server ${BASE}; data dir ${server.dataDir}; DAY_LENGTH_MINUTES=${DAY_MIN}${env.CLIENT_DIST ? `; client ${env.CLIENT_DIST}` : ''}`);
  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxB = await browser.newContext({ ...devices['Pixel 7'] });
  for (const ctx of [ctxA, ctxB]) await ctx.addInitScript(LOW);
  a = await ctxA.newPage();
  b = await ctxB.newPage();
  b.__touch = true;
  watch(a, 'A(desktop)', cA);
  watch(b, 'B(phone)', cB);
  for (const p of [a, b]) await p.goto(`${BASE}/?autojoin=1`);
  await waitSnap(a, ready, 'A joined', 120_000);
  await waitSnap(b, ready, 'B joined', 120_000);

  await check('1. both clients report the gateposts, 5 lanterns and the wildflower count; by day the lanterns are dark', async () => {
    const [sa, sb] = [await snap(a), await snap(b)];
    for (const [l, s] of [['A', sa], ['B', sb]]) {
      const m = s.meadow;
      assert(m.gateposts === 2 && m.lanterns === 5, `${l}: ${m.gateposts} gateposts, ${m.lanterns} lanterns`);
      assert(m.flowers >= 8 * 4 && m.drifts.length === 8 && m.drifts.every((d) => d.flowers.length >= 3), `${l}: ${m.flowers} flowers in ${m.drifts.map((d) => d.flowers.length).join('/')}`);
      assert(!m.clock.lightsOn && m.lanternGlow < 0.05, `${l}: by day at ${m.clock.hours.toFixed(1)} h the lanterns are at ${m.lanternGlow}`);
    }
    assert(sa.meadow.flowers === sb.meadow.flowers, `flower counts differ: A ${sa.meadow.flowers}, B ${sb.meadow.flowers}`);
    return `A and B: 2 gateposts, 5 lanterns, ${sa.meadow.flowers} drift flowers in 8 drifts; ${sa.meadow.clock.phase} ${sa.meadow.clock.hours.toFixed(1)} h, lanterns dark (glow ${sa.meadow.lanternGlow})`;
  });

  let idB = '';
  await check('2. A walks the trail by click-to-move from the gateposts to the north tip with no correction; B builds a crate on a flower drift and the flowers under it are hidden on both clients', async () => {
    // A: to the lane, then between the gateposts; from there, correction-free to the north tip.
    await hopToward(a, LANE, 1.2, 240_000);
    await shot(a, 'entrance-lane-day-desktop');
    await hopToward(a, GATE, 0.6, 120_000);
    const c0 = cA.corrections;
    const t0 = Date.now();
    const at = await hopToward(a, TIP, 1.0, 240_000);
    const corrections = cA.corrections - c0;
    assert(corrections === 0, `${corrections} server corrections on the walk`);
    await shot(a, 'meadow-tip-day-desktop');
    // B: to the trail's end (the entrance seen from the meadow), then onto the first drift.
    await hopToward(b, TRAIL_END, 1.2, 300_000);
    await shot(b, 'entrance-meadow-day-phone');
    const drift = (await snap(b)).meadow.drifts[0];
    const f = drift.flowers.reduce((best, q) => (Math.hypot(q.x - drift.x, q.z - drift.z) < Math.hypot(best.x - drift.x, best.z - drift.z) ? q : best));
    const cx = Math.round(f.x * 2) / 2;
    const cz = Math.round(f.z * 2) / 2;
    await hopToward(b, { x: cx, z: cz + 2.2 }, 1.0, 180_000);
    const me = (await snap(b)).local;
    assert(isNewLand(me), `B is not on the meadow: ${JSON.stringify(me)}`);
    await shot(b, 'field-day-phone');
    await enterBuild(b);
    await choosePiece(b, 'crate', { category: 'garden' });
    const crate = await placeHere(b, cx, cz);
    await leaveBuild(b);
    // Flowers under the crate's footprint (0.8 m, + 0.12 m): hidden on both; the rest of the drift is not.
    const under = (q) => Math.abs(q.x - crate.x) < 0.52 && Math.abs(q.z - crate.z) < 0.52;
    const sameOn = async (page, label) => {
      const s = await waitSnap(page, (q) => q.build.pieces.some((p) => p.id === crate.id) && q.meadow.drifts[0].flowers.filter(under).every((x) => x.hidden), `${label} hides the flowers under the crate`, 30_000);
      const fl = s.meadow.drifts[0].flowers;
      const hidden = fl.filter((x) => x.hidden);
      assert(hidden.length >= 1 && hidden.every(under), `${label}: hidden ${JSON.stringify(hidden)}`);
      return { hidden: hidden.length, shown: fl.length - hidden.length, total: s.meadow.flowersHidden };
    };
    const ha = await sameOn(a, 'A');
    const hb = await sameOn(b, 'B');
    assert(ha.hidden === hb.hidden && ha.total === hb.total, `A ${JSON.stringify(ha)} vs B ${JSON.stringify(hb)}`);
    await shot(b, 'field-crate-phone');
    idB = selfId(await snap(b));
    return `A: gate → north tip (${at.local.x.toFixed(1)}, ${at.local.z.toFixed(1)}) in ${((Date.now() - t0) / 1000).toFixed(0)} s, 0 corrections; B: crate at (${crate.x}, ${crate.z}) on drift 1, ${ha.hidden} flower(s) under it hidden on A and B, ${ha.shown} still shown`;
  });

  await check('3. after dusk (server clock) the lanterns glow on both clients', async () => {
    const sa = await waitSnap(a, lit, 'A: dusk and the lanterns lit', DAY_MIN * 60_000 + 60_000);
    const sb = await waitSnap(b, lit, 'B: the lanterns lit', 30_000);
    await shot(a, 'meadow-tip-night-desktop');
    await shot(b, 'field-night-phone');
    if (SHOTS) {
      await hopToward(b, TRAIL_END, 1.2, 240_000);
      await shot(b, 'entrance-meadow-night-phone');
      await hopToward(a, LANE, 1.2, 240_000);
      await shot(a, 'entrance-lane-night-desktop');
    }
    void idB;
    return `A ${sa.meadow.clock.phase} ${sa.meadow.clock.hours.toFixed(1)} h glow ${sa.meadow.lanternGlow}; B ${sb.meadow.clock.phase} glow ${sb.meadow.lanternGlow}`;
  });

  await check('4. zero console / page errors', async () => {
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return 'none';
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
