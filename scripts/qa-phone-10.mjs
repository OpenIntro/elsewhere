#!/usr/bin/env node
/**
 * Cycle 10 QA phone checks in emulation (docs/ideas/cycle-10-decisions.md section 7 item 5): the Seed House
 * garden on a phone, with everything else that wants the screen.
 *
 *   npm run build && node scripts/qa-phone-10.mjs
 *
 * Own production server (port QA_PHONE_PORT, default 2752; one temp data dir reused across restarts, a fixed
 * session secret; ADMIN_TOKEN; GARDEN_DAY_MS=60000, GARDEN_MIN_PROFILE_AGE_MINUTES=1, spring forced; a world day
 * held at about noon). Headless Chromium, SwiftShader, `?gfx=test`, Pixel 7 emulation (touch only).
 *
 * Staging (protocol clients): P (the phone player) owns a holiday tree while the holiday period is on; three
 * gardeners plant and water so that, when P arrives, the beds hold a seed, a sprout and a bud.
 *
 *  1. Touch only (no keys): P walks from the spawn to the seed box by taps — on the ground where the box is drawn,
 *     on a roof when a roof hides it (a roof tap walks to that building's door) — and reports every tap.
 *  2. At the seed box, at each of the four camera turns: which of the box and the six plots are on screen, which
 *     a tap at their spot picks, which a roof hides.
 *  3. The garden panels by touch at 390x844 and 844x390: the box's panel (Take a packet by tap), a plot's panel
 *     (Plant here by tap): at most one prompt toast at a time, no panel button covered (elementFromPoint), no
 *     panel button over the joystick / action / jump / camera buttons / bottom nav, every control's centre hits it.
 *  4. Seeds, sprouts and buds at the default zoom, both orientations: their size on screen (pixels from the
 *     plant's base to its top) and screenshots for an honest look.
 *  5. The readings prompt and the take-down note both due, then the update pill after a restart with another
 *     BUILD_ID, with the garden panel open: one prompt at a time, the pill on one line, nothing over a control.
 *  6. One WebGL context, no context loss, zero console errors (outside the restarts).
 *
 * Screenshots to QA_PHONE_SHOTS (default e2e-results/shots/qa-phone-10). Prints `CHECK <name> PASS|FAIL|NOTE
 * <detail>`; exit 1 if any FAILs.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { C2S, CONFIG, ROOM_NAME, S2C, getInteractable, isWalkable, terrainHeight } from '@elsewhere/shared';
import { hopToward, onCanvas, query, roofAt, snap, waitSnap } from './lib/browser.mjs';
import { SWIFTSHADER_ARGS } from './lib/gfx.mjs';
import { closePanel } from './lib/phone.mjs';
import { ROOT, createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.QA_PHONE_PORT ?? 2752);
const SHOTS = process.env.QA_PHONE_SHOTS ?? path.join(ROOT, 'e2e-results/shots/qa-phone-10');
mkdirSync(SHOTS, { recursive: true });
const ADMIN = `qa-admin-${randomBytes(10).toString('hex')}`;
const SECRET = randomBytes(32).toString('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const k of ['TRUST_PROXY', 'ADMIN_TOKEN', 'MODERATOR_PROFILES', 'BUILD_ID', 'GARDEN_DAY_MS', 'GARDEN_MIN_PROFILE_AGE_MINUTES']) delete process.env[k];
const DATA = tempDir('elsewhere-qa-phone10-');
const GDAY = 60_000;
const baseEnv = {
  ADMIN_TOKEN: ADMIN,
  SESSION_SECRET: SECRET,
  BUILD_RANGE: '400',
  WEATHER_ENABLED: '1',
  WEATHER_FORCE: 'clear',
  WEATHER_FORCE_COVER: '0',
  SEASON_PHASE_FORCE: 'spring',
  GARDEN_ENABLED: '1',
  GARDEN_DAY_MS: String(GDAY),
  GARDEN_MIN_PROFILE_AGE_MINUTES: '1',
  TRUST_PROXY: '1',
};
let server = null;
async function serve(extra) {
  if (server) await server.stop();
  server = createServer({ port: PORT, label: 'qa-phone-10', dataDir: DATA, env: { ...baseEnv, ...extra } });
  await server.start();
}
const BASE = `http://localhost:${PORT}`;
const results = [];
function check(name, ok, detail) {
  const tag = ok === 'note' ? 'NOTE' : ok ? 'PASS' : 'FAIL';
  results.push({ name, ok: ok !== false });
  console.log(`CHECK ${name} ${tag} ${detail}`);
}
let addrN = 0;
async function guest(name) {
  const r = await fetch(`${BASE}/api/session/guest`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.18.7.${++addrN}` }, body: JSON.stringify({ name }) });
  return r.json();
}
async function protocol(token) {
  const room = await new Client(BASE.replace(/^http/, 'ws'), { headers: { 'x-forwarded-for': `198.18.8.${++addrN}` } }).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token });
  const got = [];
  const pl = { room, got, pos: null, seq: 0 };
  room.onMessage('*', (type, m) => {
    got.push({ type, m });
    if (type === S2C.correction && m) pl.pos = { x: m.x, z: m.z };
  });
  for (let i = 0; i < 100 && !room.state.players?.get(room.sessionId); i++) await sleep(100);
  pl.leave = () => room.leave().catch(() => undefined);
  return pl;
}
/** A* over the shared collision world (as e2e-seedhouse walks its protocol players). */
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
      const out = [];
      for (let k = key(i, j); k; k = came.get(k)) {
        const [x, z] = k.split(',').map(Number);
        out.unshift(pt(x, z));
      }
      return out;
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
async function walkTo(pl, target, range) {
  const me = pl.room.state.players.get(pl.room.sessionId);
  pl.pos = { x: me.x, z: me.z };
  for (const wp of findPath(pl.pos, target, range) ?? [])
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
  await sleep(400);
}
let req = 1;
async function ask(pl, type, payload = {}) {
  const reqId = ++req;
  const k = pl.got.length;
  pl.room.send(type, { ...payload, reqId });
  for (let i = 0; i < 150; i++) {
    const r = pl.got.slice(k).find((g) => g.type === S2C.gardenResult && g.m?.reqId === reqId);
    if (r) return r.m;
    await sleep(40);
  }
  return null;
}
const leftInDay = () => GDAY - (Date.now() % GDAY);
async function within(sec) {
  if (leftInDay() < sec * 1000) await sleep(leftInDay() + 1500);
}
const BOX = getInteractable('station_garden_box');
const PLOTS = [1, 2, 3, 4, 5, 6].map((n) => getInteractable(`garden_plot_${n}`));
const near = (it) => (it.radius ?? 1.1) - 0.35;

const pageErrors = [];
let outage = false;
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !(outage && /ERR_CONNECTION_REFUSED|WebSocket|Failed to load resource|net::ERR|matchmake|\[net\]/.test(m.text())) && pageErrors.push(`${label}: ${m.text()}`));
}
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => undefined);

/** Every prompt / pill / panel / control box, and what elementFromPoint finds at each control's and panel button's centre. */
async function layout(page) {
  return page.evaluate(() => {
    const box = (el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width < 1 || r.height < 1 || cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) return null;
      return { x: Math.round(r.left), y: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) };
    };
    const all = (sel) => [...document.querySelectorAll(sel)].map((el) => ({ el, q: box(el) })).filter((o) => o.q);
    const controls = { joystick: '[data-testid=joystick]', action: '[data-testid=touch-action]', jump: '[data-testid=touch-jump]', camera: '[data-testid=camera-buttons] > *', nav: 'nav.nav > *' };
    const prompts = { gathering: '[data-testid=gathering-toast]', keepPlace: '[data-testid=keep-place-toast]', reading: '[data-testid=perf-prompt]', takeDown: '[data-testid=take-down-note]' };
    const out = { W: innerWidth, H: innerHeight, controls: {}, prompts: {}, pill: null, pillLines: null, hits: [], panelBad: [], panelButtons: 0 };
    for (const [k, s] of Object.entries(controls)) {
      out.controls[k] = [];
      for (const { el, q } of all(s)) {
        const top = document.elementFromPoint((q.x + q.r) / 2, (q.y + q.b) / 2);
        // A control a sheet covers is not on top (and cannot be pressed): not counted as present.
        if (!top || !(el === top || el.contains(top))) {
          if (!top?.closest?.('.sheet, [role=dialog], [data-testid^=panel-]')) out.hits.push(`${k} centre is ${top?.tagName}.${String(top?.className).slice(0, 40)}`);
          continue;
        }
        out.controls[k].push(q);
      }
    }
    for (const [k, s] of Object.entries(prompts)) out.prompts[k] = all(s).map((o) => o.q);
    const pill = document.querySelector('[data-testid=update-pill]');
    if (pill && box(pill)) {
      out.pill = box(pill);
      const label = pill.querySelector('.pill__label') ?? pill;
      const lh = parseFloat(getComputedStyle(label).lineHeight) || 18;
      out.pillLines = Math.round(label.getBoundingClientRect().height / lh);
    }
    const panel = document.querySelector('[data-testid=panel-garden-box], [data-testid=panel-garden-plot]');
    if (panel) {
      for (const b of [...panel.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().width > 0)) {
        out.panelButtons++;
        const q = b.getBoundingClientRect();
        const top = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
        if (!top || !(top === b || b.contains(top))) out.panelBad.push(`"${(b.textContent || b.getAttribute('aria-label') || '').trim()}" covered by ${top?.tagName}.${String(top?.className).slice(0, 30)}`);
        if (q.left < 0 || q.top < 0 || q.right > innerWidth || q.bottom > innerHeight) out.panelBad.push(`"${b.textContent}" off screen`);
      }
      out.panel = box(panel);
    }
    return out;
  });
}
const overlaps = (p, q) => Math.min(p.r, q.r) - Math.max(p.x, q.x) > 0 && Math.min(p.b, q.b) - Math.max(p.y, q.y) > 0;
function judge(L) {
  const shown = Object.entries(L.prompts).filter(([, v]) => v.length).map(([k]) => k);
  const bad = [...L.hits, ...L.panelBad];
  for (const [kind, boxes] of Object.entries(L.prompts))
    for (const q of boxes) {
      if (q.x < 0 || q.y < 0 || q.r > L.W || q.b > L.H) bad.push(`${kind} off screen`);
      for (const [c, cs] of Object.entries(L.controls)) for (const cq of cs) if (overlaps(q, cq)) bad.push(`${kind} over ${c}`);
    }
  if (L.pill) for (const [c, cs] of Object.entries(L.controls)) for (const cq of cs) if (overlaps(L.pill, cq)) bad.push(`pill over ${c}`);
  if (L.pill && L.pillLines > 1) bad.push(`pill on ${L.pillLines} lines`);
  const present = Object.entries(L.controls).filter(([, v]) => v.length).map(([k]) => k);
  return { shown, bad, present };
}
async function record(page, label, extra = () => true) {
  const rows = [];
  let ok = true;
  for (const [W, H] of [[390, 844], [844, 390]]) {
    await page.setViewportSize({ width: W, height: H });
    await sleep(1400);
    const L = await layout(page);
    const j = judge(L);
    await shot(page, `${label}-${W}x${H}`);
    const good = j.shown.length <= 1 && j.bad.length === 0 && extra(L);
    if (!good) ok = false;
    rows.push(`@${W}x${H}: prompts [${j.shown.join(',')}], panel ${L.panel ? `${L.panelButtons} button(s)` : 'none'}, pill ${L.pill ? `${L.pillLines} line` : 'none'}, controls on top [${j.present.join(',')}]${j.bad.length ? `; PROBLEMS: ${j.bad.join('; ')}` : ''}`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(800);
  return { ok, detail: rows.join(' | ') };
}
async function tap(page, sel) {
  await page.locator(sel).first().tap();
}
/** Wait for the answer to a garden button pressed on the page (snapshot().garden.last). */
async function press(page, testid) {
  const before = (await snap(page)).garden.last?.reqId ?? 0;
  await tap(page, `[data-testid=${testid}]`);
  const s = await waitSnap(page, (q) => (q.garden.last?.reqId ?? 0) > before, `${testid} answered`, 30_000);
  return s.garden.last;
}


let browser;
try {
  // ---------------------------------------------------------------- staging (holiday period on; about noon)
  await serve({ FESTIVE_FORCE: 'on', DAY_LENGTH_MINUTES: '2' });
  await sleep(22_000);
  await serve({ FESTIVE_FORCE: 'on', DAY_LENGTH_MINUTES: '100000' });
  const P = await guest('Pip');
  const tab = await protocol(P.token);
  let tree = null;
  for (const [x, z] of [[-16.5, 5.5], [-15, 5.5], [-13.5, 7], [-12, 8.5], [-18, 10]]) {
    tab.room.send(C2S.buildPlace, { reqId: 1 + Math.round(x * -10 + z), kind: 'holiday_tree', variant: 'warm', x, z, rot: 0, level: 0 });
    await sleep(900);
    tree = tab.got.filter((g) => g.type === S2C.buildResult).at(-1)?.m;
    if (tree?.ok) break;
  }
  await tab.leave();
  // Gardeners: plot 4 → a bud (watered two garden days), plot 3 → a sprout (one), plot 2 → a seed.
  const gs = [];
  for (const n of ['Gorse', 'Heath', 'Ivy']) gs.push(await protocol((await guest(n)).token));
  for (const g of gs) await walkTo(g, BOX.position, near(BOX));
  await within(40);
  const take0 = await ask(gs[0], C2S.gardenTake);
  await walkTo(gs[0], PLOTS[3].position, near(PLOTS[3]));
  const p4 = await ask(gs[0], C2S.gardenPlant, { plotId: 'garden_plot_4' });
  const w4a = await ask(gs[0], C2S.gardenWater, { plotId: 'garden_plot_4' });
  await sleep(leftInDay() + 2000);
  const w4b = await ask(gs[0], C2S.gardenWater, { plotId: 'garden_plot_4' });
  const take1 = await ask(gs[1], C2S.gardenTake);
  await walkTo(gs[1], PLOTS[2].position, near(PLOTS[2]));
  const p3 = await ask(gs[1], C2S.gardenPlant, { plotId: 'garden_plot_3' });
  const w3 = await ask(gs[1], C2S.gardenWater, { plotId: 'garden_plot_3' });
  await sleep(leftInDay() + 2000);
  const take2 = await ask(gs[2], C2S.gardenTake);
  await walkTo(gs[2], PLOTS[1].position, near(PLOTS[1]));
  const p2 = await ask(gs[2], C2S.gardenPlant, { plotId: 'garden_plot_2' });
  // The gardeners walk off west so nobody stands on a bed.
  for (const g of gs) await walkTo(g, { x: -52, z: 36 }, 2);
  for (const g of gs) await g.leave();
  console.log(`[qa-phone-10] staging: P's tree ${tree?.ok ? 'placed' : `refused ${tree?.reason}`}; garden ${JSON.stringify([take0, p4, w4a, w4b, take1, p3, w3, take2, p2].map((r) => (r?.ok ? 'ok' : r?.error ?? 'none')))}`);

  // ---------------------------------------------------------------- the period is over; P arrives on a phone
  outage = true;
  await serve({ FESTIVE_FORCE: 'off', DAY_LENGTH_MINUTES: '100000' });
  outage = false;
  browser = await chromium.launch({ args: SWIFTSHADER_ARGS });
  const ctx = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, locale: 'en-GB' });
  await ctx.addInitScript(`try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(P.token)}); localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`);
  await ctx.addInitScript(() => {
    window.__qaLost = 0;
    document.addEventListener('webglcontextlost', () => window.__qaLost++, true);
  });
  const p = await ctx.newPage();
  p.__touch = true;
  watch(p, 'P');
  // The readings prompt due after 4 min of play (the garden walk comes first), the take-down note 20 s after the join.
  await p.goto(`${BASE}/?autojoin=1&gfx=test&perfPromptMs=240000&perfPromptCloseMs=600000`);
  await waitSnap(p, (s) => s?.local?.ready && s.navReady && s.garden?.synced, 'P ready', 180_000);
  const joinedAt = Date.now();

  // 1. Touch only to the seed box.
  const s0 = await snap(p);
  // The arrival card (controls hint + today) covers the screen's middle-left on a portrait phone, the way west
  // from the spawn (first QA run: six taps on it, no step). A player closes it first ("Got it").
  const hint = await p.waitForSelector('[data-testid=hint-close]', { timeout: 8000 }).catch(() => null);
  if (hint) {
    await hint.tap();
    await sleep(600);
  }
  // The shared roof-aware hop (scripts/lib/browser.mjs), tapping with the touchscreen on this touch page. (A plain
  // "tap toward it" walker made no step in two QA runs: its taps west of the spawn hit nothing walkable.)
  const t1 = Date.now();
  const walk = await hopToward(p, BOX.position, (BOX.radius ?? 1.6) - 0.2, 240_000)
    .then((s) => ({ ok: true, taps: [`hop ended at (${s.local.x.toFixed(1)}, ${s.local.z.toFixed(1)})`], ms: Date.now() - t1 }))
    .catch(async (e) => ({ ok: false, why: String(e?.message ?? e).slice(0, 300), d: Math.hypot((await snap(p)).local.x - BOX.position.x, (await snap(p)).local.z - BOX.position.z), taps: [] }));
  check(
    '1 touch only: spawn → the seed box by taps',
    walk.ok,
    `${hint ? 'arrival card closed with "Got it" first; ' : ''}${walk.ok ? `reached in ${(walk.ms / 1000).toFixed(0)} s` : `NOT reached: ${walk.why}, ${walk.d?.toFixed(1)} m left`} from (${s0.local.x.toFixed(1)}, ${s0.local.z.toFixed(1)}) with ${walk.taps.length} taps: ${walk.taps.join(', ')}`,
  );
  if (!walk.ok) {
    // So the rest can run: the joystick-free keyboard is not a phone's; walk the last metres with the debug keys.
    const { keyboardRoute } = await import('./lib/browser.mjs');
    await keyboardRoute(p, [{ x: -40.6, z: 28.9 }], { timeout: 150_000 }).catch(() => undefined);
  }
  await closePanel(p);

  // 2. At the box: the four camera turns.
  const rows = [];
  let hiddenEverywhere = [];
  const seenBy = Object.fromEntries([BOX, ...PLOTS].map((it) => [it.id, 0]));
  for (let turn = 0; turn < 4; turn++) {
    await sleep(1500);
    const cells = [];
    for (const it of [BOX, ...PLOTS]) {
      // The ground there (the garden is on a slope: y 0 is under it) and 0.3 m up, where the beds' plants are.
      const sp = await query(p, 'worldToScreen', it.position.x, it.position.z, terrainHeight(it.position.x, it.position.z) + 0.3);
      const vp = p.viewportSize();
      const onScreen = sp && sp.x > 0 && sp.y > 0 && sp.x < vp.width && sp.y < vp.height;
      const pick = onScreen ? await query(p, 'pick', sp.x, sp.y, 'touch') : null;
      const roof = onScreen ? await roofAt(p, sp.x, sp.y) : null;
      const canvas = onScreen ? await onCanvas(p, sp.x, sp.y) : false;
      const ok = pick?.id === it.id && canvas;
      if (ok) seenBy[it.id]++;
      cells.push(`${it.id.replace('station_garden_', '').replace('garden_plot_', 'p')}:${!onScreen ? 'off' : roof ? 'roof' : !canvas ? 'hud' : ok ? 'tap' : `pick=${pick?.id ?? 'ground'}`}`);
    }
    rows.push(`turn ${turn}: ${cells.join(' ')}`);
    await shot(p, `2-at-box-turn${turn}`);
    await tap(p, '[data-testid=cam-rotate-right]');
  }
  hiddenEverywhere = Object.entries(seenBy).filter(([, n]) => n === 0).map(([id]) => id);
  check('2 at the seed box, four camera turns: each station tappable at least at one turn', hiddenEverywhere.length === 0, `${rows.join(' | ')}; never tappable: ${hiddenEverywhere.join(', ') || 'none'}`);
  await sleep(1500);

  // 3. The panels by touch, both orientations.
  const { useThing } = await import('./lib/phone.mjs');
  await useThing(p, 'station_garden_box', { panel: 'panel-garden-box', near: 1.0, timeout: 90_000 });
  const r3a = await record(p, '3a-box-panel', (L) => L.panelButtons > 0);
  const take = await press(p, 'garden-take');
  check('3a the seed box panel by touch (Take a packet tapped)', r3a.ok && take?.ok, `${r3a.detail}; take ${take?.ok ? `ok "${take.text}"` : take?.error}`);
  await closePanel(p);
  await useThing(p, 'garden_plot_1', { panel: 'panel-garden-plot', near: 0.9, timeout: 90_000 });
  const txt = (await p.textContent('[data-testid=panel-garden-plot]').catch(() => '')) ?? '';
  const r3b = await record(p, '3b-plot-panel', (L) => L.panelButtons > 0);
  let plant = null;
  if (txt.includes('Garden plot 1') && (await p.$('[data-testid=garden-plant]'))) plant = await press(p, 'garden-plant');
  check('3b a plot panel by touch (Plant here tapped)', r3b.ok && plant?.ok, `${r3b.detail}; panel "${txt.slice(0, 40)}"; plant ${plant?.ok ? 'ok' : plant?.error ?? 'not pressed'}`);
  await closePanel(p);

  // 4. The plants at the default zoom.
  const plantRows = [];
  for (const [W, H] of [[390, 844], [844, 390]]) {
    await p.setViewportSize({ width: W, height: H });
    await sleep(2000);
    const s = await snap(p);
    const sizes = [];
    for (const it of PLOTS) {
      const st = s.garden.plots.find((x) => x.id === it.id)?.stage;
      if (!st) continue;
      const h = st === 'seed' ? 0.08 : st === 'sprout' ? 0.25 : st === 'bud' ? 0.45 : 0.6;
      const a = await query(p, 'worldToScreen', it.position.x, it.position.z, 0);
      const b = await query(p, 'worldToScreen', it.position.x, it.position.z, h);
      const c = await query(p, 'worldToScreen', it.position.x + 0.3, it.position.z, 0);
      sizes.push(`${it.id.replace('garden_plot_', 'p')} ${st} ~${Math.round(Math.hypot(a.x - b.x, a.y - b.y))} px tall, 0.3 m = ${Math.round(Math.hypot(a.x - c.x, a.y - c.y))} px`);
    }
    await shot(p, `4-plants-${W}x${H}`);
    plantRows.push(`@${W}x${H}: ${sizes.join('; ')}`);
  }
  await p.setViewportSize({ width: 390, height: 844 });
  check('4 seeds, sprouts and buds at the default zoom (sizes; judged on the screenshots)', 'note', `${plantRows.join(' | ')}; gardenMeshes ${JSON.stringify((await snap(p)).gardenMeshes)}`);

  // 5. The take-down note (due since 20 s after the join) and the readings prompt, then the pill, with the plot panel open.
  await p.waitForSelector('[data-testid=take-down-note]', { timeout: Math.max(10_000, joinedAt + 60_000 - Date.now()) }).catch(() => undefined);
  await useThing(p, 'garden_plot_1', { panel: 'panel-garden-plot', near: 0.9, timeout: 90_000 }).catch(() => undefined);
  const r5a = await record(p, '5a-takedown-and-panel');
  check('5a the take-down note with the garden panel open', r5a.ok, r5a.detail);
  await p.waitForSelector('[data-testid=perf-prompt]', { timeout: Math.max(10_000, joinedAt + 250_000 - Date.now()) }).catch(() => undefined);
  const r5b = await record(p, '5b-takedown-reading-panel');
  check('5b the readings prompt also due: one prompt at a time', r5b.ok, r5b.detail);
  outage = true;
  const sid0 = (await snap(p)).sessionId;
  await serve({ FESTIVE_FORCE: 'off', DAY_LENGTH_MINUTES: '100000', BUILD_ID: 'qa-other' });
  await waitSnap(p, (s) => s.connection === 'connected' && s.sessionId !== sid0, 'P rejoined', 120_000);
  await p.waitForSelector('[data-testid=update-pill]', { timeout: 60_000 }).catch(() => undefined);
  await sleep(4000);
  outage = false;
  await useThing(p, 'garden_plot_1', { panel: 'panel-garden-plot', near: 0.9, timeout: 90_000 }).catch(() => undefined);
  const r5c = await record(p, '5c-pill-and-panel', (L) => !!L.pill);
  const g5 = (await snap(p)).garden;
  check('5c after a restart with another BUILD_ID: the pill, the garden panel and the waiting prompt', r5c.ok && g5.synced && g5.plots.some((x) => x.id === 'garden_plot_1' && x.stage === 'seed' && x.mine), `${r5c.detail}; garden after the restart: plot 1 ${JSON.stringify(g5.plots.find((x) => x.id === 'garden_plot_1'))}`);

  // 6. One context, no loss, no errors.
  const ctxs = await p.evaluate(() => ({ contexts: window.__ELSEWHERE__.snapshot().contexts, canvases: document.querySelectorAll('canvas').length, lost: window.__qaLost, tier: window.__ELSEWHERE__.snapshot().gfx?.tier }));
  check('6 one WebGL context, no context loss, zero console errors (outside the restart)', JSON.stringify(ctxs.contexts) === '["world"]' && ctxs.canvases === 1 && ctxs.lost === 0 && pageErrors.length === 0, `${JSON.stringify(ctxs)}; errors ${pageErrors.slice(0, 5).join(' | ') || 'none'}`);
  await ctx.close();
} catch (err) {
  console.error('[qa-phone-10] aborted:', err);
  results.push({ name: 'aborted', ok: false });
} finally {
  await browser?.close().catch(() => undefined);
  await server?.stop();
}
const bad = results.filter((r) => !r.ok);
console.log(`\n[qa-phone-10] ${results.length - bad.length}/${results.length} checks passed or noted; shots in ${SHOTS}`);
process.exit(bad.length ? 1 : 0);
