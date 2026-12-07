#!/usr/bin/env node
/**
 * Winter lights on the Town Square (cycle 08w, Brief WL + amendment A1: the big holiday tree in the
 * fountain), end to end, real browsers against the REAL production build.
 *
 *   npm run build && npm run e2e:winterlights
 *
 * Own production server (scripts/lib/server.mjs; port $WINTERLIGHTS_PORT or 2705, fresh temp DATA_DIR)
 * with FESTIVE_FORCE=on WEATHER_ENABLED=0 DAY_LENGTH_MINUTES=4 and ADMIN_TOKEN set (the weather admin
 * override toggles the period). A fresh world starts at 07:12 and dusk (19:00) comes about 2 min in.
 * Desktop A (1440x900, mouse, tier high), phone B (Pixel 7, touch, tier phone). Every client launches
 * through scripts/lib/gfx.mjs `launchBrowser`.
 *
 * Checks (named; exit 0 only if all pass):
 *  1. desktop: the decorations are mounted, bulbs ≤ 320, programs unchanged by the mount (admin off →
 *     programs P0, admin back on → mounted, programs = P0); by day level < 0.2, at night level > 0.8
 *  2. phone: not mounted in the first 2 s after the world's first frame; then mounted, bulbs ≤ 160,
 *     2 draw calls of its own, tier phone
 *  3. admin {festive:false}: unmounted on both within 15 s; the decorations' own calls (counted per mesh)
 *     were within the budget (A ≤ 3, B ≤ 2) and are 0 after; the frame's calls are back at the festive-off
 *     value (the rest of the frame with the lights, within what it moved by itself while sampling); a tap
 *     on the plaza under a strand walks to the tapped spot (the festive-off reference for check 4)
 *  4. with the lights on again (A1: the tree stands in the fountain): a tap / touch on the fountain still
 *     opens its interaction (its pick anchor, now inside the tree, still picks the fountain; the inspect
 *     panel opens; the touch reaches the server) on A and B; the same plaza tap under a strand walks to the
 *     same server position (±0.3 m) as with festive off, with no correction
 *  5. zero console / page errors; no WebGL context loss on the phone page
 *
 * Before Brief WS is merged (no FESTIVE_FORCE / admin route yet): WINTERLIGHTS_DEV_FESTIVE=1 with
 * WINTERLIGHTS_CLIENT_DIST pointing at a dev-flagged client build (`NODE_ENV=development vite build --mode
 * development`, VITE_SERVER_PORT = this port) adds the dev-only `?festive=1` to every page: the checks
 * that need the admin override report what they could not run and do not pass.
 *
 * Env: WINTERLIGHTS_PORT, WINTERLIGHTS_SHOTS (screenshot dir, default none; docs/screenshots/winterlights
 * for the review set), WINTERLIGHTS_CLIENT_DIST (serve another client build; the static server refuses
 * paths containing `.claude/`), WINTERLIGHTS_DEV_FESTIVE=1, WINTERLIGHTS_VERBOSE=1, E2E_RESULT.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { FOUNTAIN, INTERACTABLES, groundHeight, isWalkable } from '@elsewhere/shared';
import { assert, cameraSettled, hopToward, onCanvas, query, sleep, snap, tapOrClick, waitSnap } from './lib/browser.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { ROOT, createServer } from './lib/server.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.WINTERLIGHTS_PORT ?? 2705);
const SHOTS = shotsDir(process.env.WINTERLIGHTS_SHOTS, null, ROOT);
const DEV_FESTIVE = process.env.WINTERLIGHTS_DEV_FESTIVE === '1';
const ADMIN_TOKEN = `winterlights-${randomBytes(12).toString("hex")}`;
const env = {
  FESTIVE_FORCE: 'on',
  WEATHER_ENABLED: '0',
  // WEATHER_ENABLED=0 never beats an explicit force: the run's own WEATHER_FORCE / WEATHER_FORCE_COVER
  // (E2E_WEATHER=on plans) and YETI_* must not reach this server (frame calls and programs are compared).
  WEATHER_FORCE: '',
  WEATHER_FORCE_COVER: '',
  YETI_ENABLED: '0',
  DAY_LENGTH_MINUTES: '4',
  ADMIN_TOKEN,
  ...(process.env.WINTERLIGHTS_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.WINTERLIGHTS_CLIENT_DIST) } : {}),
};
const server = createServer({ port: PORT, env, label: 'winterlights', verbose: !!process.env.WINTERLIGHTS_VERBOSE, tmpPrefix: 'elsewhere-winterlights-' });
const BASE = server.url;
const log = (...x) => console.log('[winterlights]', ...x);

const results = [];
const pageErrors = [];
const out = resultFile('winterlights', () => pageErrors);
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
/** A check that needs the weather admin override (Brief WS) cannot run in the dev-festive preview mode. */
const needsAdmin = (what) => {
  if (DEV_FESTIVE) throw new Error(`NOT RUN (dev-festive preview, no FESTIVE_FORCE / admin override before Brief WS merges): ${what}`);
};
function watch(page, label, counters) {
  page.on('pageerror', (e) => pageErrors.push(`${label}: pageerror ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(`${label}: ${m.text()}`);
  });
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
/** Count WebGL context losses on any canvas of the page (capture phase: the event does not bubble). */
const CONTEXT_WATCH = `window.__wlLost = 0; window.addEventListener('webglcontextlost', () => { window.__wlLost++; }, true);`;

async function admin(body) {
  needsAdmin(`POST /api/admin/weather ${JSON.stringify(body)}`);
  const r = await fetch(`${BASE}/api/admin/weather`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${ADMIN_TOKEN}` }, body: JSON.stringify(body) });
  assert(r.ok, `admin weather ${JSON.stringify(body)}: HTTP ${r.status} (is Brief WS merged?)`);
  return r.json();
}
const wl = async (page) => (await snap(page))?.winterLights ?? null;
/**
 * Whole-frame draw calls over n samples (the renderer's own count, snapshot().buildRender.frame): the
 * median, the median of (frame − the decorations' own calls, counted per mesh by onAfterRender) and the
 * spread (max − min) of that rest, i.e. how much the rest of the frame moved on its own (people and
 * keepers walking in and out of view) while sampling.
 */
async function frameCalls(page, n = 15) {
  const all = [];
  const rest = [];
  const own = [];
  for (let i = 0; i < n; i++) {
    const s = await snap(page);
    if (s?.buildRender?.frame) {
      all.push(s.buildRender.frame.calls);
      own.push(s.winterLights?.renderedCalls ?? 0);
      rest.push(s.buildRender.frame.calls - (s.winterLights?.renderedCalls ?? 0));
    }
    await sleep(160);
  }
  const med = (xs) => [...xs].sort((p, q) => p - q)[xs.length >> 1];
  return { calls: med(all), rest: med(rest), own: Math.max(...own), spread: Math.max(...rest) - Math.min(...rest) };
}
const programs = async (page) => (await snap(page))?.buildRender?.programs ?? null;

/** A plaza spot under a post-to-post strand (walkable, clear of every interactable), and a start spot 3 m nearer the centre. */
function plazaUnderStrand() {
  const sq = FOUNTAIN.position;
  const posts = INTERACTABLES.filter((i) => i.kind === 'streetlight' && i.id.startsWith('light_square_'))
    .map((i) => ({ p: i.position, a: Math.atan2(i.position.z - sq.z, i.position.x - sq.x) }))
    .sort((u, v) => u.a - v.a);
  const clear = (q) => isWalkable(q, 0.6) && INTERACTABLES.every((i) => Math.hypot(i.position.x - q.x, i.position.z - q.z) > 1.8 || i.id === 'fountain') && Math.hypot(q.x - sq.x, q.z - sq.z) > FOUNTAIN.basinRadius + 1.5;
  for (let i = 0; i < posts.length; i++) {
    const p = posts[i].p;
    const q = posts[(i + 1) % posts.length].p;
    for (const t of [0.3, 0.7, 0.4, 0.6, 0.25, 0.75]) {
      const target = { x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t };
      const d = Math.hypot(target.x - sq.x, target.z - sq.z);
      const start = { x: target.x + ((sq.x - target.x) / d) * 3, z: target.z + ((sq.z - target.z) / d) * 3 };
      if (clear(target) && clear(start)) return { target, start };
    }
  }
  throw new Error('no clear plaza spot under a strand');
}
const PLAZA = plazaUnderStrand();

/** From the start spot, tap the plaza spot under the strand; returns where the walk ended (server-confirmed, no correction). */
async function plazaTap(page, counters) {
  await hopToward(page, PLAZA.start, 0.4, 150_000);
  await waitSnap(page, (q) => !q.motion?.path && q.local.speed < 0.05, 'standing at the start', 20_000);
  await cameraSettled(page);
  const pt = await query(page, 'worldToScreen', PLAZA.target.x, PLAZA.target.z);
  assert(pt && (await onCanvas(page, pt.x, pt.y)), `plaza spot not on the canvas: ${JSON.stringify(pt)}`);
  const pk = await query(page, 'pick', pt.x, pt.y, page.__touch ? 'touch' : 'mouse');
  assert(!pk, `the tap would pick ${JSON.stringify(pk)} instead of walking`);
  const c0 = counters.corrections;
  await tapOrClick(page, pt.x, pt.y);
  await sleep(400);
  const s = await waitSnap(page, (q) => !q.motion?.path && q.local.speed < 0.05 && Math.hypot(q.local.x - PLAZA.start.x, q.local.z - PLAZA.start.z) > 1, 'walk under the strand finished', 30_000);
  await sleep(600);
  const end = (await snap(page)).local;
  return { x: end.x, z: end.z, corrections: counters.corrections - c0, pick: pk, screen: pt, at: s.local };
}

/** Tap / touch the fountain where its pick anchor is drawn (inside the tree while it stands); wait for its panel. */
async function useFountain(page) {
  const it = INTERACTABLES.find((i) => i.id === 'fountain');
  await closePanels(page);
  // Within a few metres of the basin (everyone spawns on a ring round it): the camera has it in view.
  const me = (await snap(page)).local;
  if (Math.hypot(me.x - it.position.x, me.z - it.position.z) > FOUNTAIN.basinRadius + 5) await hopToward(page, { x: it.position.x, z: it.position.z + FOUNTAIN.basinRadius + 1.6 }, 1.5, 150_000);
  await closePanels(page);
  await cameraSettled(page);
  const before = await fetch(`${BASE}/api/world`).then((r) => r.json()).catch(() => ({}));
  const y = groundHeight(it.position.x, it.position.z) + 0.7;
  for (let k = 0; k < 6; k++) {
    const p = await query(page, 'worldToScreen', it.position.x, it.position.z, y);
    if (p && (await onCanvas(page, p.x, p.y))) {
      const pk = await query(page, 'pick', p.x, p.y, page.__touch ? 'touch' : 'mouse');
      assert(pk?.kind === 'interactable' && pk.id === 'fountain', `a tap on the fountain picks ${JSON.stringify(pk)}`);
      await tapOrClick(page, p.x, p.y);
      const opened = await page.waitForSelector('[data-testid=panel-inspect], [data-testid=panel-discovery]', { timeout: 25_000 }).then(() => true, () => false);
      if (opened) {
        const s = await snap(page);
        const after = await fetch(`${BASE}/api/world`).then((r) => r.json()).catch(() => ({}));
        return { panel: s.ui?.panel ?? '?', target: s.target?.id ?? null, contributors: [before.fountainContributors, after.fountainContributors] };
      }
    }
    await sleep(800);
  }
  throw new Error('the fountain interaction did not open');
}
async function closePanels(page) {
  for (let i = 0; i < 3 && (await page.$('[data-testid=sheet-close]')); i++) {
    if (page.__touch) await page.locator('[data-testid=sheet-close]').first().tap().catch(() => undefined);
    else await page.locator('[data-testid=sheet-close]').first().click().catch(() => undefined);
    await sleep(300);
  }
}

const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'winterlights' });
const cA = { corrections: 0 };
const cB = { corrections: 0 };
const ready = (s) => s?.local?.ready && s.navReady && s.winterLights && s.buildRender;
const url = () => `${BASE}/?autojoin=1${DEV_FESTIVE ? '&festive=1' : ''}`;
try {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  await server.start();
  log(`server ${BASE}; data dir ${server.dataDir}; FESTIVE_FORCE=on WEATHER_ENABLED=0 DAY_LENGTH_MINUTES=4${env.CLIENT_DIST ? `; client ${env.CLIENT_DIST}` : ''}${DEV_FESTIVE ? '; DEV-FESTIVE preview (?festive=1)' : ''}`);
  log(`plaza spot under a strand (${PLAZA.target.x.toFixed(2)}, ${PLAZA.target.z.toFixed(2)}), start (${PLAZA.start.x.toFixed(2)}, ${PLAZA.start.z.toFixed(2)})`);
  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxB = await browser.newContext({ ...devices['Pixel 7'] });
  for (const ctx of [ctxA, ctxB]) await ctx.addInitScript(CONTEXT_WATCH);
  a = await ctxA.newPage();
  b = await ctxB.newPage();
  b.__touch = true;
  watch(a, 'A(desktop)', cA);
  watch(b, 'B(phone)', cB);
  await a.goto(url());
  await waitSnap(a, ready, 'A joined', 120_000);

  await check('1. desktop: decorations mounted, bulbs ≤ 320, programs unchanged by the mount; by day level < 0.2, at night > 0.8', async () => {
    const s = await waitSnap(a, (q) => q.winterLights?.mounted, 'A: winter lights mounted', 30_000);
    const w = s.winterLights;
    assert(w.tier === 'high', `A tier ${w.tier}`);
    assert(w.bulbs > 0 && w.bulbs <= 320, `A bulbs ${w.bulbs}`);
    assert(w.halos <= 40 && w.drawCalls <= 3 && w.triangles <= 10_000, `A ${JSON.stringify(w)}`);
    assert(w.treeUp && w.tree && w.tree.height >= 5.5, `the tree is not up: ${JSON.stringify(w)}`);
    const clock = s.meadow?.clock;
    assert(clock && !clock.lightsOn, `expected day at the start, clock ${JSON.stringify(clock)}`);
    const day = await waitSnap(a, (q) => q.winterLights.level < 0.2, 'A: day level < 0.2', 10_000);
    await shot(a, 'square-day-desktop');
    let prog = 'not run';
    if (!DEV_FESTIVE) {
      await admin({ festive: false });
      await waitSnap(a, (q) => !q.winterLights.mounted, 'A unmounted (admin off)', 15_000);
      await sleep(2500);
      const p0 = await programs(a);
      await admin({ festive: null });
      await waitSnap(a, (q) => q.winterLights.mounted, 'A mounted again (admin cleared: FESTIVE_FORCE=on)', 15_000);
      await sleep(2500);
      const p1 = await programs(a);
      assert(p0 && p1 === p0, `programs ${p0} before the mount, ${p1} after`);
      prog = `${p0} → ${p1}`;
    }
    const night = await waitSnap(a, (q) => q.meadow?.clock?.lightsOn && q.winterLights.level > 0.8, 'A: night, level > 0.8', 5 * 60_000);
    await sleep(1500);
    await shot(a, 'square-night-desktop');
    if (DEV_FESTIVE) throw new Error(`mounted, ${w.bulbs} bulbs, day level ${day.winterLights.level}, night level ${night.winterLights.level}; programs unchanged by the mount: NOT RUN (needs the admin override, Brief WS)`);
    return `tier high: ${w.bulbs} bulbs, ${w.halos} halos, ${w.drawCalls} calls, ${w.triangles} triangles of its own; programs ${prog}; day ${day.meadow.clock.hours.toFixed(1)} h level ${day.winterLights.level}; night ${night.meadow.clock.hours.toFixed(1)} h level ${night.winterLights.level}`;
  });

  await check('2. phone: not mounted in the first 2 s after the first frame; then mounted, bulbs ≤ 160, 2 calls of its own', async () => {
    await b.goto(url());
    await waitSnap(b, ready, 'B joined', 120_000);
    const s = await waitSnap(b, (q) => q.winterLights?.mounted, 'B: winter lights mounted', 30_000);
    const w = s.winterLights;
    assert(w.tier === 'phone' && s.gfx?.tier === 'phone', `B tier ${w.tier} / ${s.gfx?.tier}`);
    assert(w.firstFrameAt > 0 && w.mountedAt - w.firstFrameAt >= 2000, `B mounted ${Math.round(w.mountedAt - w.firstFrameAt)} ms after the first frame`);
    assert(w.bulbs > 0 && w.bulbs <= 160, `B bulbs ${w.bulbs}`);
    assert(w.halos === 0 && w.drawCalls <= 2 && w.triangles <= 6_000, `B ${JSON.stringify(w)}`);
    await sleep(1500);
    const phoneShot = (await snap(b)).meadow?.clock?.lightsOn ? 'square-night-phone' : 'square-day-phone';
    await shot(b, phoneShot);
    if (SHOTS) {
      // The other half of the day on the phone too (screenshots only).
      const other = phoneShot === 'square-night-phone' ? 'square-day-phone' : 'square-night-phone';
      const wantNight = other === 'square-night-phone';
      await waitSnap(b, (q) => (wantNight ? q.meadow?.clock?.lightsOn && q.winterLights.level > 0.9 : q.meadow?.clock?.hours > 9 && q.meadow.clock.hours < 16), `B: ${other}`, 5 * 60_000);
      await sleep(1500);
      await shot(b, other);
    }
    return `mounted ${Math.round(w.mountedAt - w.firstFrameAt)} ms after the first frame; ${w.bulbs} bulbs, ${w.drawCalls} calls, ${w.triangles} triangles of its own, 0 halos`;
  });

  let offWalk = null;
  await check('3. admin {festive:false}: unmounted on both within 15 s; own calls within budget then 0, frame calls back at the festive-off value; the festive-off plaza walk', async () => {
    needsAdmin('festive off through the admin override');
    const onA = await frameCalls(a);
    const onB = await frameCalls(b);
    const t0 = Date.now();
    await admin({ festive: false });
    await waitSnap(a, (q) => !q.winterLights.mounted && !q.winterLights.treeUp, 'A unmounted', 15_000);
    await waitSnap(b, (q) => !q.winterLights.mounted, 'B unmounted', Math.max(1000, 15_000 - (Date.now() - t0)));
    const ms = Date.now() - t0;
    await sleep(1500);
    const offA = await frameCalls(a);
    const offB = await frameCalls(b);
    // Bracket the festive-off sample with a second festive-on one: the rest of the frame drifts by itself over
    // these seconds (keepers and people walking in and out of view and of the shadow box), so festive off must
    // lie within the two festive-on rests, give or take what moved within a window.
    await admin({ festive: null });
    await waitSnap(a, (q) => q.winterLights.mounted, 'A mounted again (bracket)', 15_000);
    await waitSnap(b, (q) => q.winterLights.mounted, 'B mounted again (bracket)', 15_000);
    await sleep(1500);
    const on2A = await frameCalls(a);
    const on2B = await frameCalls(b);
    await admin({ festive: false });
    await waitSnap(a, (q) => !q.winterLights.mounted, 'A unmounted again', 15_000);
    await waitSnap(b, (q) => !q.winterLights.mounted, 'B unmounted again', 15_000);
    // The decorations' own calls are within the budget (A ≤ 3, B ≤ 2) and gone after; the rest of the frame is
    // back at its festive-off value (+1: the fountain's water flows, hidden while the tree stands, come back).
    assert(onA.own <= 3 && on2A.own <= 3 && onB.own <= 2 && on2B.own <= 2, `own calls with the lights: A ${onA.own}/${on2A.own}, B ${onB.own}/${on2B.own}`);
    assert(offA.own === 0 && offB.own === 0, `own calls after unmount: A ${offA.own}, B ${offB.own}`);
    const bracket = {};
    for (const [l, on, off, on2] of [['A', onA, offA, on2A], ['B', onB, offB, on2B]]) {
      const tol = Math.max(on.spread, off.spread, on2.spread) + 1;
      const lo = Math.min(on.rest, on2.rest) - tol;
      const hi = Math.max(on.rest, on2.rest) + tol;
      bracket[l] = `${on.calls}/${on2.calls} (own ${on.own}) → ${off.calls}, rest ${on.rest}/${on2.rest} ±${tol}`;
      assert(off.calls >= lo && off.calls <= hi, `${l}: festive off ${off.calls} outside the festive-on rests ${on.rest} / ${on2.rest} ± ${tol} (frame ${on.calls} / ${on2.calls}, own ${on.own} / ${on2.own})`);
    }
    await shot(a, 'square-festive-off-desktop');
    offWalk = await plazaTap(a, cA);
    assert(offWalk.corrections === 0, `${offWalk.corrections} corrections on the festive-off walk`);
    assert(Math.hypot(offWalk.x - PLAZA.target.x, offWalk.z - PLAZA.target.z) < 0.5, `walk ended at (${offWalk.x.toFixed(2)}, ${offWalk.z.toFixed(2)}), tapped (${PLAZA.target.x.toFixed(2)}, ${PLAZA.target.z.toFixed(2)})`);
    return `unmounted on both in ${(ms / 1000).toFixed(1)} s; frame calls on/on → off: A ${bracket.A}; B ${bracket.B}; festive-off plaza walk ended (${offWalk.x.toFixed(2)}, ${offWalk.z.toFixed(2)})`;
  });

  await check('4. lights on, tree up: a tap / touch on the fountain opens its interaction on A and B; a plaza tap under a strand walks to the same spot (±0.3 m) as with festive off', async () => {
    if (!DEV_FESTIVE) {
      await admin({ festive: null });
      await waitSnap(a, (q) => q.winterLights.mounted, 'A mounted again', 15_000);
      await waitSnap(b, (q) => q.winterLights.mounted, 'B mounted again', 15_000);
    }
    // DAY_LENGTH_MINUTES=4: the night may have ended during the checks before; the lights must be on here.
    const sa = await waitSnap(a, (q) => q.winterLights.mounted && q.winterLights.level > 0.8, 'A: night again, lights on', 5 * 60_000);
    assert(sa.winterLights.treeUp, 'the tree is not up');
    const fa = await useFountain(a);
    await shot(a, 'fountain-tree-interaction-desktop');
    await closePanels(a);
    const fb = await useFountain(b);
    await shot(b, 'fountain-tree-interaction-phone');
    await closePanels(b);
    const onWalk = await plazaTap(a, cA);
    assert(onWalk.corrections === 0, `${onWalk.corrections} corrections on the walk under the lights`);
    assert(Math.hypot(onWalk.x - PLAZA.target.x, onWalk.z - PLAZA.target.z) < 0.5, `walk ended at (${onWalk.x.toFixed(2)}, ${onWalk.z.toFixed(2)}), tapped (${PLAZA.target.x.toFixed(2)}, ${PLAZA.target.z.toFixed(2)})`);
    const lit = (await snap(a)).winterLights;
    // (DAY_LENGTH_MINUTES=4: the night can end during the walk; the decorations are what must be up.)
    assert(lit.mounted && lit.treeUp, `decorations not up during the walk: ${JSON.stringify(lit)}`);
    const parts = [`fountain on A: panel ${fa.panel}, target ${fa.target}, contributors ${fa.contributors.join(' → ')}`, `on B: panel ${fb.panel}, contributors ${fb.contributors.join(' → ')}`, `plaza walk under the lights (level ${lit.level}) ended (${onWalk.x.toFixed(2)}, ${onWalk.z.toFixed(2)}), 0 corrections`];
    if (offWalk) {
      const d = Math.hypot(onWalk.x - offWalk.x, onWalk.z - offWalk.z);
      assert(d <= 0.3, `festive on ended ${d.toFixed(2)} m from the festive-off walk`);
      parts.push(`${d.toFixed(2)} m from the festive-off walk`);
    }
    if (!offWalk) throw new Error(`${parts.join('; ')}; the festive-off comparison: NOT RUN (needs check 3, Brief WS)`);
    return parts.join('; ');
  });

  await check('5. zero console / page errors; no WebGL context loss on the phone page', async () => {
    const lost = await b.evaluate(() => window.__wlLost ?? -1);
    const lostA = await a.evaluate(() => window.__wlLost ?? -1);
    assert(lost === 0 && lostA === 0, `context losses: B ${lost}, A ${lostA}`);
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return 'none; no context loss on A or B';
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
