#!/usr/bin/env node
/**
 * A garden you can read (cycle 11, Brief GT): real browsers against the REAL production build.
 *
 *   npm run build && npm run e2e:gardenlook
 *
 * Own production server (scripts/lib/server.mjs; port $GARDENLOOK_PORT or 2762, fresh temp DATA_DIR) with
 * GARDEN_DAY_MS at the test minimum (20,000: a garden day is 20 s), GARDEN_MIN_PROFILE_AGE_MINUTES=1,
 * SEASON_PHASE_FORCE=late_winter (packets: snowdrops or crocuses, the two smallest kinds) and an ADMIN_TOKEN. A
 * staging boot with a 2-minute world day brings the clock to about noon; the real server then keeps it there.
 * Four protocol players (real guests, each with its own packet; nothing is seeded) grow, over three garden days,
 * a flower in plot 6, a bud in plot 5, a sprout in plot 4 and a seed in plot 3 (plots 1 and 2 stay free for the
 * taps). A: desktop (1440x900, mouse). B: Pixel 7 (touch, graphics tier phone, the garden hidden until check 1
 * shows it). Sizes come from snapshot().gardenMeshes bounds through the page's own worldToScreen (no pixel reading).
 *
 * Checks (named; exit 0 only if all pass):
 *  1. Pixel 7 at the default zoom (tier phone, plants ×1.25): the tallest plant of the seed / sprout / bud plot
 *     projects ≥ 8 / ≥ 14 / ≥ 18 px; the same view without and then with the garden: programs unchanged, calls
 *     at most +4
 *  2. A taps plot 1 on desktop and B taps plot 2 on Pixel 7: each walk ends outside the plot's drawn bed, within
 *     the station's reach, and the plot's own panel opens
 *  3. Pixel 7, the four camera turns: how many drawn beds (and, for comparison, the cycle 10 bed spots = the
 *     stations) have their centre under House 4's roof on screen (roofFromScreen) — reported, not asserted (R7)
 *  4. Desktop: every plant stage at most 1.6× its cycle 10 size (the winter sprouts' floor: at most 1.9×, named in
 *     the detail; the seed is a new shape, reported), screenshots
 *  5. Zero console errors on both pages; no garden frame (pages or protocol players) carries a profile id
 *  6. (reported) Pixel 7 taps a back-row plot (6) from the front: where the walk ends against every drawn bed, and
 *     whether the walker's figure covers the front plant (plot 3) on screen
 *
 * Env: GARDENLOOK_PORT, GARDENLOOK_SHOTS (screenshot dir, default docs/screenshots/gardenlook; 0 = none),
 * GARDENLOOK_EXTRA_SHOTS=1 (also the four camera turns and the back-row tap), GARDENLOOK_VERBOSE=1, E2E_RESULT.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { C2S, CONFIG, ROOM_NAME, S2C, getInteractable, groundHeight, isWalkable } from '@elsewhere/shared';
import { assert, cameraSettled, keyboardRoute, onCanvas, query, roofAt, sleep, snap, tapOrClick, waitSnap } from './lib/browser.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { closePanel, pickSpot } from './lib/phone.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { ROOT, createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.GARDENLOOK_PORT ?? 2762);
const SHOTS = shotsDir(process.env.GARDENLOOK_SHOTS, 'docs/screenshots/gardenlook', ROOT);
const VERBOSE = !!process.env.GARDENLOOK_VERBOSE;
/** The per-turn and back-row shots (evidence for checks 3 and 6) only when asked: the brief commits the stage and at-bed shots. */
const EXTRA_SHOTS = !!process.env.GARDENLOOK_EXTRA_SHOTS;
const ADMIN = randomBytes(18).toString('hex');
const DATA_DIR = tempDir('elsewhere-gardenlook-');
const SECRET = randomBytes(32).toString('hex');
/** The test minimum of GARDEN_DAY_MS (server/src/env.ts GARDEN_DAY_MS_MIN, cycle 11 R4). */
const DAY = 20_000;
const WINTER = ['snowdrop', 'crocus'];
const serverOpts = { port: PORT, dataDir: DATA_DIR, label: 'gardenlook', verbose: VERBOSE, logPrefix: '[gardenlook] server: ' };
const gardenEnv = {
  SESSION_SECRET: SECRET,
  ADMIN_TOKEN: ADMIN,
  GARDEN_ENABLED: '1',
  GARDEN_DAY_MS: String(DAY),
  GARDEN_MIN_PROFILE_AGE_MINUTES: '1',
  SEASON_PHASE_FORCE: 'late_winter',
};
const log = (...x) => console.log('[gardenlook]', ...x);

const results = [];
const pageErrors = [];
const out = resultFile('gardenlook', () => pageErrors);
const pages = {};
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
    log(`FAIL ${name} — ${String(err?.stack ?? err)}`);
    for (const [l, p] of Object.entries(pages)) {
      if (!p || p.isClosed()) continue;
      await shot(p, `fail-${name.split('.')[0]}-${l}`);
      const s = await snap(p).catch(() => null);
      log(`  ${l}: garden ${JSON.stringify(s?.garden?.plots)}; ui ${JSON.stringify(s?.ui)}; at ${JSON.stringify(s?.local && { x: s.local.x, z: s.local.z })}`);
    }
  }
}
/** Profile ids seen so far: no garden frame may carry any of them. */
const pids = new Set();
const frames = { garden: 0, leaks: [], raw: [] };
/** A Colyseus ROOM_DATA frame (13) whose type ("garden" / "garden_result") follows its length byte. */
function scanFrame(label, payload, decoded = false) {
  const text = typeof payload === 'string' ? payload : Buffer.from(payload).toString('latin1');
  if (!decoded && !(text.charCodeAt(0) === 13 && text.indexOf('garden') === 2)) return;
  frames.garden++;
  frames.raw.push([label, text]);
  for (const id of pids) if (id && text.includes(id)) frames.leaks.push(`${label}: ${id}`);
}
/** Ids learnt after some frames arrived: scan those again. */
function rescan() {
  frames.leaks = [];
  for (const [label, text] of frames.raw) for (const id of pids) if (id && text.includes(id)) frames.leaks.push(`${label}: ${id}`);
}
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label}: pageerror ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(`${label}: ${m.text()}`);
  });
  page.on('websocket', (ws) => ws.on('framereceived', (f) => scanFrame(label, f.payload)));
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 82 }).catch(() => undefined);
}
const NO_PERF_PROMPT = `try { localStorage.setItem('elsewhere.perfPrompt.v1', 'answered:0'); } catch {}`;
const ready = (s) => s?.local?.ready && s.navReady && s.garden?.synced;

async function guest(name) {
  const r = await fetch(`${server.url}/api/session/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
  assert(r.ok, `guest session ${r.status}`);
  return (await r.json()).token;
}
async function admin(method, p) {
  const r = await fetch(`${server.url}${p}`, { method, headers: { authorization: `Bearer ${ADMIN}` } });
  const text = await r.text();
  assert(r.ok, `admin ${method} ${p}: ${r.status} ${text.slice(0, 200)}`);
  return JSON.parse(text);
}

// --- garden days (the server's clock: same machine) ---------------------------------------------------------
const dayOf = (t = Date.now()) => Math.floor(t / DAY);
const left = () => DAY - (Date.now() % DAY);
/** Start of a fresh garden day (≥ 1.5 s into it). */
async function nextDay() {
  await sleep(left() + 1500);
}

// --- protocol players (the planters; as e2e:seedhouse's) ----------------------------------------------------
function findPath(from, to, range) {
  const G = 0.5;
  const key = (i, j) => `${i},${j}`;
  const pt = (i, j) => ({ x: i * G, z: j * G });
  const radius = CONFIG.movement.playerRadius + 0.12;
  const walk = new Map();
  const ok = (i, j) => {
    const k = key(i, j);
    if (!walk.has(k)) walk.set(k, isWalkable(pt(i, j), radius));
    return walk.get(k);
  };
  const [si, sj] = [Math.round(from.x / G), Math.round(from.z / G)];
  const h = (i, j) => Math.hypot(i * G - to.x, j * G - to.z);
  const open = [[h(si, sj), 0, si, sj]];
  const came = new Map([[key(si, sj), null]]);
  const cost = new Map([[key(si, sj), 0]]);
  for (let iter = 0; open.length && iter < 400_000; iter++) {
    let bi = 0;
    for (let n = 1; n < open.length; n++) if (open[n][0] < open[bi][0]) bi = n;
    const [, g, i, j] = open.splice(bi, 1)[0];
    if (h(i, j) <= range) {
      const route = [];
      for (let k = key(i, j); k; k = came.get(k)) {
        const [x, z] = k.split(',').map(Number);
        route.unshift(pt(x, z));
      }
      return route;
    }
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const [ni, nj] = [i + di, j + dj];
      if (!ok(ni, nj) || (di && dj && (!ok(i + di, j) || !ok(i, j + dj)))) continue;
      const ng = g + Math.hypot(di, dj) * G;
      const k = key(ni, nj);
      if (ng < (cost.get(k) ?? Infinity)) {
        cost.set(k, ng);
        came.set(k, key(i, j));
        open.push([ng + h(ni, nj), ng, ni, nj]);
      }
    }
  }
  return null;
}
async function protocolPlayer(token, label) {
  const room = await new Client(server.url.replace(/^http/, 'ws')).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token });
  const got = [];
  const pl = { room, got, pos: null, seq: 0, req: 0, label };
  room.onMessage('*', (type, m) => {
    got.push({ type, m });
    if (type === S2C.correction && pl.pos && m) pl.pos = { x: m.x, z: m.z };
    if (String(type).startsWith('garden')) scanFrame(label, JSON.stringify(m), true);
  });
  for (let i = 0; i < 100 && !room.state.players?.get(room.sessionId); i++) await sleep(100);
  assert(room.state.players?.get(room.sessionId), `${label}: own player state`);
  return pl;
}
async function protocolWalk(pl, target, range) {
  const me = pl.room.state.players.get(pl.room.sessionId);
  pl.pos = { x: me.x, z: me.z };
  const route = findPath(pl.pos, target, range);
  assert(route, `${pl.label}: no path to ${JSON.stringify(target)}`);
  for (const wp of route)
    for (let guard = 0; guard < 400; guard++) {
      const [dx, dz] = [wp.x - pl.pos.x, wp.z - pl.pos.z];
      const d = Math.hypot(dx, dz);
      if (d < 0.05) break;
      const k = Math.min(1, 0.38 / d);
      pl.pos = { x: pl.pos.x + dx * k, z: pl.pos.z + dz * k };
      pl.room.send(C2S.move, { x: pl.pos.x, z: pl.pos.z, rot: Math.atan2(dx, dz), anim: 'run', seq: ++pl.seq });
      await sleep(1000 / 15);
    }
  pl.room.send(C2S.move, { x: pl.pos.x, z: pl.pos.z, rot: 0, anim: 'idle', seq: ++pl.seq });
  await sleep(300);
}
async function ask(pl, type, payload) {
  const reqId = ++pl.req;
  const k = pl.got.length;
  pl.room.send(type, { reqId, ...payload });
  for (let i = 0; i < 200; i++) {
    const r = pl.got.slice(k).find((g) => g.type === S2C.gardenResult && g.m?.reqId === reqId);
    if (r) return r.m;
    await sleep(50);
  }
  throw new Error(`${pl.label}: no answer to ${type} ${JSON.stringify(payload)}`);
}
/** Walk up to the box, take today's packet, walk to the plot and plant it (and water it). */
async function plantAt(pl, plotId, { water = true } = {}) {
  const box = getInteractable('station_garden_box');
  const plot = getInteractable(plotId);
  await protocolWalk(pl, box.position, 1.0);
  const t = await ask(pl, C2S.gardenTake, {});
  assert(t.ok, `${pl.label} take: ${JSON.stringify(t)}`);
  await protocolWalk(pl, plot.position, 0.7);
  const p = await ask(pl, C2S.gardenPlant, { plotId });
  assert(p.ok, `${pl.label} plants ${plotId}: ${JSON.stringify(p)}`);
  if (water) {
    const w = await ask(pl, C2S.gardenWater, { plotId });
    assert(w.ok, `${pl.label} waters ${plotId}: ${JSON.stringify(w)}`);
  }
}
async function waterAt(pl, plotId) {
  await protocolWalk(pl, getInteractable(plotId).position, 0.7);
  const w = await ask(pl, C2S.gardenWater, { plotId });
  assert(w.ok, `${pl.label} waters ${plotId}: ${JSON.stringify(w)}`);
}

// --- what the page draws --------------------------------------------------------------------------------------
const plotOf = (s, id) => s?.garden?.plots?.find((p) => p.id === id);
const boundsOf = (s, id) => s?.gardenMeshes?.plots?.find((p) => p.id === id);
/** Projected height (px) of a plot's plants: its bounds' vertical extent above the soil, through worldToScreen. */
async function plotPx(page, b) {
  const cx = (b.min[0] + b.max[0]) / 2;
  const cz = (b.min[2] + b.max[2]) / 2;
  const lo = await query(page, 'worldToScreen', cx, cz, b.min[1]);
  const hi = await query(page, 'worldToScreen', cx, cz, b.max[1]);
  assert(lo && hi, `no screen point for (${cx.toFixed(2)}, ${cz.toFixed(2)})`);
  return { px: Math.hypot(lo.x - hi.x, lo.y - hi.y), metres: b.max[1] - b.min[1], perMetre: Math.hypot(lo.x - hi.x, lo.y - hi.y) / (b.max[1] - b.min[1]) };
}
/** Cycle 10 (a1cde42) heights above the soil of a plot's tallest plant (k = 2, ×1.08), from its templates. */
const KIND = { snowdrop: 0.8, crocus: 0.75, daffodil: 1.05, tulip: 1.0, sunflower: 1.9, aster: 1.0 };
const CYCLE10 = {
  seed: () => 0.0338,
  sprout: (k) => 0.3 * 1.45 * KIND[k] * 1.08 * 0.45,
  bud: (k) => 0.3576 * 1.45 * KIND[k] * 1.08,
  flower: (k) => 0.3538 * 1.45 * KIND[k] * 1.08,
};
/** A drawn bed's footprint test: how far (m) a point is outside the bed square (≤ 0 = on it). */
function outsideBed(bed, p) {
  const dx = p.x - bed.center.x;
  const dz = p.z - bed.center.z;
  const c = Math.cos(bed.yaw);
  const s = Math.sin(bed.yaw);
  const u = dx * c - dz * s;
  const v = dx * s + dz * c;
  const ou = Math.abs(u) - bed.half;
  const ov = Math.abs(v) - bed.half;
  return ou > 0 || ov > 0 ? Math.hypot(Math.max(ou, 0), Math.max(ov, 0)) : Math.max(ou, ov);
}
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
async function frameCalls(page, n = 7) {
  const calls = [];
  let programs = 0;
  for (let i = 0; i < n; i++) {
    await sleep(350);
    const s = await snap(page);
    calls.push(s.buildRender.frame.calls);
    programs = Math.max(programs, s.buildRender.programs);
  }
  return { calls: median(calls), programs, all: calls };
}
/** Tap / click a plot (its pick point) from where the walker stands; wait for its panel and for the walk to end. */
async function tapPlot(page, id) {
  const it = getInteractable(id);
  const y = groundHeight(it.position.x, it.position.z) + 0.7;
  await cameraSettled(page);
  let p = await query(page, 'worldToScreen', it.position.x, it.position.z, y);
  const kind = page.__touch ? 'touch' : 'mouse';
  if (!p || !(await onCanvas(page, p.x, p.y)) || (await query(page, 'pick', p.x, p.y, kind))?.id !== id) p = await pickSpot(page, id, it.position, y);
  assert(p, `${id}: no screen point picks it`);
  await tapOrClick(page, p.x, p.y);
  await page.waitForSelector('[data-testid=panel-garden-plot]', { timeout: 30_000 });
  const txt = (await page.textContent('[data-testid=panel-garden-plot]').catch(() => '')) ?? '';
  assert(txt.includes(it.name), `the panel opened for another station: "${txt.slice(0, 60)}"`);
  // The walk is over when the position holds still.
  let prev = (await snap(page)).local;
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    const now = (await snap(page)).local;
    if (Math.hypot(now.x - prev.x, now.z - prev.z) < 0.005) break;
    prev = now;
  }
  return { tap: p, at: (await snap(page)).local };
}

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
// Staging boot: a 2-minute world day from 07:12 reaches about noon in ~22 s; the real server keeps that time.
let server = createServer({ ...serverOpts, env: { ...gardenEnv, DAY_LENGTH_MINUTES: '2' } });
await server.start();
await sleep(22_000);
await server.stop();
server = createServer({ ...serverOpts, env: { ...gardenEnv, DAY_LENGTH_MINUTES: '100000' } });
await server.start();
log(`server ${server.url}; data dir ${server.dataDir}; garden day ${DAY / 1000} s`);
const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'gardenlook' });
const planters = [];
let a;
let b;
const BOX_FRONT = { x: -40.6, z: 28.9 };
const B_SPOT = { x: -39.5, z: 29.2 };
const STAGE_PLOT = { flower: 'garden_plot_6', bud: 'garden_plot_5', sprout: 'garden_plot_4', seed: 'garden_plot_3' };
try {
  // The planters first (their profiles must be a minute old to count as waterers when plot 6 is a bud).
  const born = Date.now();
  const ptok = [];
  for (const n of ['Rowan', 'Hazel', 'Alder', 'Willow']) ptok.push(await guest(n));
  const tokA = await guest('Ash');
  const tokB = await guest('Birch');
  const ctx = async (opts, token, label, init) => {
    const x = await browser.newContext({ ...opts, locale: 'en-GB' });
    for (const s of [NO_PERF_PROMPT, ...init]) await x.addInitScript(s);
    await x.addInitScript(`try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(token)}); } catch {}`);
    const pg = await x.newPage();
    watch(pg, label);
    return pg;
  };
  a = await ctx({ viewport: { width: 1440, height: 900 } }, tokA, 'A(desktop)', []);
  b = await ctx({ ...devices['Pixel 7'] }, tokB, 'B(phone)', [
    `try { localStorage.setItem('elsewhere.gfxTier.v1', JSON.stringify({ choice: 'phone' })); } catch {}`,
    'window.__ELSEWHERE_GARDEN_HIDDEN__ = true;',
  ]);
  b.__touch = true;
  Object.assign(pages, { A: a, B: b });
  for (const pg of [a, b]) await pg.goto(`${server.url}/?autojoin=1`);
  const [sa, sb] = [await waitSnap(a, ready, 'A joined', 150_000), await waitSnap(b, ready, 'B joined', 150_000)];
  pids.add(sa.world?.self?.profileId).add(sb.world?.self?.profileId);
  for (const [s, l] of [[sa, 'A'], [sb, 'B']]) assert(s.garden.plots.length === 6 && s.garden.plots.every((q) => !q.stage), `${l}: six empty plots, nothing seeded`);
  for (let i = 0; i < ptok.length; i++) planters.push(await protocolPlayer(ptok[i], `P${i + 1}`));
  const players = (await admin('GET', '/api/admin/players')).players;
  for (const pl of planters) {
    const id = players.find((q) => q.sessionId === pl.room.sessionId)?.profileId;
    assert(id, `${pl.label} profile id`);
    pids.add(id);
  }
  // The pages walk to the garden's front with the keys (both stay there while it grows).
  await Promise.all([keyboardRoute(a, [BOX_FRONT], { timeout: 150_000 }), keyboardRoute(b, [B_SPOT], { timeout: 150_000 })]);
  // The planters stand by the garden first, so each garden day's few requests fit well inside its 20 s.
  await Promise.all(planters.map((pl, i) => protocolWalk(pl, { x: -39.2 + 0.3 * i, z: 31.9 + 0.4 * i }, 0.6)));
  // Plot 6 is a bud on the third day, when P1 and P2 (both older than a minute then) water it.
  const wait = born + 61_000 - 2 * DAY - Date.now();
  if (wait > 0) await sleep(wait);
  const [P1, P2, P3, P4] = planters;
  await nextDay();
  const d0 = dayOf();
  await plantAt(P1, 'garden_plot_6');
  await nextDay();
  await waterAt(P1, 'garden_plot_6');
  await plantAt(P2, 'garden_plot_5');
  await nextDay();
  await waterAt(P1, 'garden_plot_6');
  await waterAt(P2, 'garden_plot_6');
  await waterAt(P2, 'garden_plot_5');
  await plantAt(P3, 'garden_plot_4');
  await nextDay();
  await plantAt(P4, 'garden_plot_3', { water: false });
  // Out of the way (west of the beds, as e2e:seedhouse's ASIDE): nobody stands on or in front of a bed.
  const ASIDE = [{ x: -44.2, z: 33.2 }, { x: -44.6, z: 34.6 }, { x: -43.4, z: 35.4 }, { x: -45.2, z: 32.2 }];
  await Promise.all(planters.map((pl, i) => protocolWalk(pl, ASIDE[i], 0.3)));
  const want = { garden_plot_6: 'flower', garden_plot_5: 'bud', garden_plot_4: 'sprout', garden_plot_3: 'seed' };
  const ok = (s) => Object.entries(want).every(([id, st]) => plotOf(s, id)?.stage === st);
  await Promise.all([waitSnap(a, ok, 'A sees flower / bud / sprout / seed', 15_000), waitSnap(b, ok, 'B sees flower / bud / sprout / seed', 15_000)]);
  log(`grown over ${dayOf() - d0} garden days: ${JSON.stringify((await snap(a)).garden.plots.filter((q) => q.stage).map((q) => `${q.id}:${q.stage}:${q.kind}`))}`);
  // Three whole days without water before anything withers: the size checks and the stage shots come first.

  await check('1. Pixel 7, default zoom (tier phone): seed ≥ 8 px, sprout ≥ 14 px, bud ≥ 18 px; programs unchanged and ≤ +4 calls with the garden in view', async () => {
    await cameraSettled(b);
    const off = await frameCalls(b);
    await query(b, 'gardenHide', false);
    await sleep(1500);
    const on = await frameCalls(b);
    const s = await snap(b);
    const gm = s.gardenMeshes;
    assert(gm.plantScale === 1.25, `tier phone plant scale ${gm.plantScale}`);
    assert(gm.drawn > 0 && gm.drawn <= 4 && gm.triangles <= 2000 && gm.sameMaterial && !gm.castShadow, `garden meshes ${JSON.stringify({ ...gm, plots: undefined, beds: undefined })}`);
    assert(on.programs === off.programs, `programs ${off.programs} → ${on.programs}`);
    assert(on.calls - off.calls <= 4, `calls ${off.calls} → ${on.calls} (${JSON.stringify(off.all)} / ${JSON.stringify(on.all)})`);
    const need = { seed: 8, sprout: 14, bud: 18 };
    const rows = [];
    for (const [stage, min] of Object.entries(need)) {
      const id = STAGE_PLOT[stage];
      const bnd = boundsOf(s, id);
      assert(bnd, `no bounds for ${id}: ${JSON.stringify(gm.plots)}`);
      const h = await plotPx(b, bnd);
      rows.push(`${stage} (${plotOf(s, id).kind}) ${h.px.toFixed(1)} px (${h.metres.toFixed(3)} m)`);
      assert(h.px >= min, `${stage} ${h.px.toFixed(1)} px < ${min}`);
    }
    // The stage shot from beside the beds (from B's spot House 5's roof and the trees hide most of them).
    await keyboardRoute(b, [{ x: -43.2, z: 31.6 }], { timeout: 90_000 });
    await cameraSettled(b, 6_000);
    await sleep(500);
    await shot(b, 'gardenlook-phone-stages');
    await keyboardRoute(b, [B_SPOT], { timeout: 90_000 });
    const vp = b.viewportSize();
    return `${rows.join(', ')}; ${vp.width}x${vp.height} plant scale ${gm.plantScale}; programs ${off.programs} → ${on.programs}, calls ${off.calls} → ${on.calls}; garden ${gm.drawn} meshes / ${gm.triangles} triangles`;
  });

  await check('4. Desktop: each stage at most 1.6× its cycle 10 size (winter sprouts ≤ 1.9×; the seed a new shape), screenshots', async () => {
    await cameraSettled(a);
    const s = await snap(a);
    assert(s.gardenMeshes.plantScale === 1, `desktop plant scale ${s.gardenMeshes.plantScale}`);
    const rows = [];
    for (const stage of ['seed', 'sprout', 'bud', 'flower']) {
      const id = STAGE_PLOT[stage];
      const kind = plotOf(s, id).kind;
      const h = await plotPx(a, boundsOf(s, id));
      const before = CYCLE10[stage](kind) * h.perMetre;
      const r = h.px / before;
      rows.push(`${stage} (${kind}) ${h.px.toFixed(1)} px vs ${before.toFixed(1)} px = ${r.toFixed(2)}×`);
      if (stage === 'seed') continue;
      const cap = stage === 'sprout' && WINTER.includes(kind) ? 1.9 : 1.6;
      assert(r <= cap + 0.01, `${stage} ${kind}: ${r.toFixed(2)}× > ${cap}`);
    }
    await shot(a, 'gardenlook-desktop-stages');
    return rows.join(', ');
  });

  await check('6. Pixel 7: a back-row plot (6) tapped from the front — where the walk ends and whether the front plant (plot 3) stays in sight (reported)', async () => {
    await closePanel(b);
    await keyboardRoute(b, [B_SPOT], { timeout: 150_000 });
    await cameraSettled(b, 6_000);
    const beds = (await snap(b)).gardenMeshes.beds;
    const { at } = await tapPlot(b, 'garden_plot_6');
    await closePanel(b);
    await cameraSettled(b, 6_000);
    const s = await snap(b);
    const it = getInteractable('garden_plot_6');
    const onBeds = beds.map((q) => ({ id: q.id, d: outsideBed(q, at) })).sort((x, y) => x.d - y.d);
    const reach = Math.hypot(at.x - it.position.x, at.z - it.position.z);
    // The front plant's top against the walker's figure on screen (feet to head, ±0.4 m wide), and who is nearer the camera.
    const bed3 = beds.find((q) => q.id === 'garden_plot_3');
    const soil3 = groundHeight(bed3.center.x, bed3.center.z) + 0.12;
    // If the seed has gone (it withers after three dry days), a nominal 0.26 m plant at the bed's centre.
    const front = boundsOf(s, 'garden_plot_3') ?? { min: [bed3.center.x, soil3, bed3.center.z], max: [bed3.center.x, soil3 + 0.26, bed3.center.z] };
    const fc = { x: (front.min[0] + front.max[0]) / 2, z: (front.min[2] + front.max[2]) / 2 };
    const top = await query(b, 'worldToScreen', fc.x, fc.z, front.max[1]);
    const foot = await query(b, 'worldToScreen', fc.x, fc.z, front.min[1]);
    const gy = groundHeight(at.x, at.z);
    const feet = await query(b, 'worldToScreen', at.x, at.z, gy);
    const head = await query(b, 'worldToScreen', at.x, at.z, gy + 1.8);
    const pxPerM = Math.hypot(feet.x - head.x, feet.y - head.y) / 1.8 / Math.cos((37 * Math.PI) / 180);
    const halfW = 0.4 * pxPerM;
    const covered = (p) => p.y >= Math.min(feet.y, head.y) - halfW && p.y <= Math.max(feet.y, head.y) + halfW && Math.abs(p.x - feet.x) <= halfW;
    const yaw = s.camera.yaw;
    const nearer = (at.x - fc.x) * Math.sin(yaw) + (at.z - fc.z) * Math.cos(yaw); // > 0: the walker is nearer the camera
    if (EXTRA_SHOTS) await shot(b, 'gardenlook-phone-back-row');
    await keyboardRoute(b, [B_SPOT], { timeout: 150_000 });
    return `walker at (${at.x.toFixed(2)}, ${at.z.toFixed(2)}), ${reach.toFixed(2)} m from plot 6's station; vs beds: ${onBeds
      .slice(0, 3)
      .map((q) => `${q.id} ${q.d.toFixed(2)} m${q.d <= 0 ? ' (ON it)' : ''}`)
      .join(', ')}; plot 3 (${plotOf(s, 'garden_plot_3')?.stage}) top ${covered(top) ? 'COVERED' : 'clear'}, foot ${covered(foot) ? 'covered' : 'clear'} by the walker's figure (walker ${nearer > 0 ? 'nearer' : 'farther from'} the camera, ${Math.abs(nearer).toFixed(2)} m), camera turn ${s.camera.rotation}`;
  });

  await check('2. A taps plot 1 (desktop), B taps plot 2 (Pixel 7): each walk ends outside its drawn bed, within reach, its panel opens', async () => {
    const beds = (await snap(a)).gardenMeshes.beds;
    const rows = [];
    for (const [pg, id, l] of [[a, 'garden_plot_1', 'A'], [b, 'garden_plot_2', 'B']]) {
      const { at } = await tapPlot(pg, id);
      const it = getInteractable(id);
      const bed = beds.find((q) => q.id === id);
      const off = outsideBed(bed, at);
      const others = beds.filter((q) => q.id !== id).map((q) => outsideBed(q, at));
      const reach = Math.hypot(at.x - it.position.x, at.z - it.position.z);
      rows.push(`${l} at (${at.x.toFixed(2)}, ${at.z.toFixed(2)}): ${off.toFixed(2)} m outside ${id}'s bed, ${Math.min(...others).toFixed(2)} m from the nearest other bed, ${reach.toFixed(2)} m from the station`);
      assert(off > 0, `${l} ended on ${id}'s drawn bed (${off.toFixed(2)} m)`);
      assert(reach <= it.radius + 1e-6, `${l} out of reach: ${reach.toFixed(2)} m > ${it.radius}`);
      await shot(pg, `gardenlook-${l === 'A' ? 'desktop' : 'phone'}-at-bed`);
    }
    await closePanel(a);
    await closePanel(b);
    return rows.join('; ');
  });

  await check('3. Pixel 7, four camera turns: beds under House 4’s roof on screen (reported, R7)', async () => {
    const s0 = await snap(b);
    const beds = s0.gardenMeshes.beds;
    const turns = [];
    for (let turn = 0; turn < 4; turn++) {
      await cameraSettled(b, 6_000);
      const count = async (pts) => {
        let roof = 0;
        let off = 0;
        const other = [];
        for (const p of pts) {
          const q = await query(b, 'worldToScreen', p.x, p.z, groundHeight(p.x, p.z) + 0.12);
          const vp = b.viewportSize();
          if (!q || q.x < 0 || q.y < 0 || q.x > vp.width || q.y > vp.height) {
            off++;
            continue;
          }
          const r = await roofAt(b, q.x, q.y);
          if (r?.id === 'house_4') roof++;
          else if (r) other.push(r.id);
        }
        return { roof, off, other };
      };
      const drawn = await count(beds.map((q) => q.center));
      const stations = await count(beds.map((q) => getInteractable(q.id).position));
      turns.push(`turn ${turn}: ${drawn.roof}/6 drawn beds under House 4's roof${drawn.off ? ` (${drawn.off} off screen)` : ''}${drawn.other.length ? ` (other roofs: ${drawn.other.join(', ')})` : ''}, cycle 10 spots ${stations.roof}/6`);
      if (EXTRA_SHOTS) await shot(b, `gardenlook-phone-turn${turn}`);
      await b.locator('[data-testid=cam-rotate-right]').tap();
      await sleep(900);
    }
    return turns.join('; ');
  });

  await check('5. zero console errors; no garden frame carries a profile id', async () => {
    rescan();
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    assert(frames.leaks.length === 0, `profile ids in garden frames: ${frames.leaks.slice(0, 5).join(', ')}`);
    return `${frames.garden} garden frames scanned (pages and protocol players), ${pids.size} profile ids, none present; no console errors`;
  });
} catch (err) {
  results.push({ name: 'script', ok: false });
  out.add('script', false, String(err?.stack ?? err));
  log(`FAIL script — ${String(err?.stack ?? err)}`);
} finally {
  for (const pl of planters) await pl.room.leave().catch(() => undefined);
  await browser.close().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
log(`${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
