#!/usr/bin/env node
/**
 * Phone overlays that leave you visible (cycle 11, Brief PO), end to end against the REAL production build.
 *
 *   npm run build && npm run e2e:overlays
 *
 * Own production server (scripts/lib/server.mjs; port $OVERLAYS_PORT or 2763; one temp data dir reused across
 * restarts, a fixed session secret, an ADMIN_TOKEN; weather on and forced clear in summer; gatherings with no age
 * rule, no lead time and a 15-minute hour; BUILD_RANGE=400). Headless Chromium, SwiftShader, `?gfx=test`, low
 * graphics, Pixel 7 emulation (touch only), checked at 390x844 and 844x390.
 *
 * Staging (protocol clients, holiday period on): the phone guest P owns a holiday tree; N posts a gathering at the
 * Town Square about 6-11 minutes ahead and P says "I'll come". The server then restarts with the period over.
 * Pages: P (Pixel 7, P's guest session, first visit in this browser) and E (Pixel 7, another guest; check 5).
 * N (a protocol client, a real player in the room) stands next to P whenever a prompt is measured, so P's screen
 * has a name tag beside the character.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. Each prompt due in turn (readings prompt, take-down note, keep-place note after a first piece, gathering start
 *     note), at 390x844 and 844x390: the character's projected centre and its box are not covered by the prompt
 *     (elementFromPoint at the centre is the world; the rects do not overlap), nor is N's name tag; no control
 *     (joystick, action, jump, camera buttons, bottom nav, top bar) is covered (elementFromPoint at its centre is
 *     that control; the rects do not overlap). Brief PL (cycle 12): the readings prompt, due (its play time met)
 *     while the first-visit hint is still up, is not on screen in any frame sampled every 100 ms while the hint
 *     shows, and shows once the hint is gone (one corner at a time)
 *  2. Portrait, first visit: a tap 3 m west of where P stands, on the default camera, reaches the ground (the
 *     world canvas at that point, not the arrival card) while the card is still up, and P walks (the card goes
 *     with the first walk, not with "Got it"); the card covers neither the character's box nor the points 1-5 m
 *     west of it. Brief PL (cycle 12): first, at 844x390 (landscape, the card top-left under the brand), the hint
 *     and card cover neither the character's projected centre (elementFromPoint is the world) and box nor the
 *     name tag beside it (N stands there), and no control (rects and elementFromPoint at each control's centre)
 *  3. Landscape with Settings open: no arrival card (nor hint) on screen
 *  4. A forced reconnect (the server restarts under P) with a prompt toast up (the readings prompt, which has the
 *     slot before the take-down note): the place-name banner and the prompt never overlap in any sampled frame
 *     (rects every 100 ms from before the restart until 4 s after the rejoin); once both prompts are answered
 *     (No thanks, then Keep them) the banner held back since the rejoin shows
 *  5. Edit character (E, Settings → Edit character), every tab at 390x844 and 844x390: the last heading brought into
 *     view at the bottom edge (scrollIntoView block 'end', as a focus does) and with the scroll at its end, its rect
 *     is above the Cancel / Save bar's and it is on top at its centre; a sticky bar leaves no strip of the scroll
 *     area below it; zero console errors on both pages (outside the restart)
 * Also logged (not a check): the map's "Now:" labels against place names while the gathering runs (the cycle 08
 * finding, re-shot).
 *
 * Env: OVERLAYS_PORT, OVERLAYS_SHOTS (screenshot dir; default none), OVERLAYS_SHOT_TAG (a word in each shot's
 * name, e.g. before / after), OVERLAYS_CLIENT_DIST or CLIENT_DIST (serve another client build),
 * OVERLAYS_VERBOSE=1, E2E_RESULT.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { C2S, CONFIG, PIECES, ROOM_NAME, S2C, groundHeight, isWalkable } from '@elsewhere/shared';
import { assert, cameraSettled, choosePiece, closeBuild, openBuild, placeHere, press, query, sleep, snap, waitSnap } from './lib/browser.mjs';
import { closePanel, hop } from './lib/phone.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { ROOT, createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.OVERLAYS_PORT ?? 2763);
const SHOTS = shotsDir(process.env.OVERLAYS_SHOTS, null, ROOT);
const TAG = process.env.OVERLAYS_SHOT_TAG ? `-${process.env.OVERLAYS_SHOT_TAG}` : '';
const VERBOSE = !!process.env.OVERLAYS_VERBOSE;
const DIST = process.env.OVERLAYS_CLIENT_DIST ?? process.env.CLIENT_DIST;
const ADMIN = randomBytes(18).toString('hex');
const SECRET = randomBytes(32).toString('hex');
const DATA = tempDir('elsewhere-overlays-');
const MIN = 60_000;
const STEP = 5 * MIN;
const SIZES = [
  [390, 844],
  [844, 390],
];
/** Open meadow west of the Town Square: where P places its first piece (the arrival suite's spots, and more). */
const STAND_P = { x: -13, z: 7.5 };
const CRATES = [
  { x: -14.5, z: 5.5 },
  { x: -13, z: 5 },
  { x: -14.5, z: 4.5 },
  { x: -12, z: 5.5 },
];
const log = (...x) => console.log('[overlays]', ...x);
for (const k of ['TRUST_PROXY', 'MODERATOR_PROFILES', 'BUILD_ID']) delete process.env[k];

const baseEnv = {
  ...(DIST ? { CLIENT_DIST: path.resolve(DIST) } : {}),
  ADMIN_TOKEN: ADMIN,
  SESSION_SECRET: SECRET,
  BUILD_RANGE: '400',
  BUILD_RATE_CAPACITY: '1000',
  BUILD_RATE_PER_SECOND: '1000',
  GATHERINGS_ENABLED: '1',
  GATHERING_MIN_PROFILE_AGE_MINUTES: '0',
  GATHERING_LEAD_MINUTES: '0',
  GATHERING_DURATION_MINUTES: '15',
  WEATHER_ENABLED: '1',
  WEATHER_FORCE: 'clear',
  WEATHER_FORCE_COVER: '0',
  SEASON_PHASE_FORCE: 'summer',
};
let server = null;
async function serve(extra) {
  if (server) await server.stop();
  server = createServer({ port: PORT, label: 'overlays', dataDir: DATA, verbose: VERBOSE, logPrefix: '[overlays] server: ', env: { ...baseEnv, ...extra } });
  await server.start();
}
const BASE = `http://localhost:${PORT}`;

const results = [];
const pageErrors = [];
const out = resultFile('overlays', () => pageErrors);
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
    log(`FAIL ${name} — ${String(err?.message ?? err)}`);
    for (const [l, p] of Object.entries(pages)) if (p && !p.isClosed()) await shot(p, `fail-${name.split('.')[0]}-${l}`);
  }
}
let outage = false;
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label}: pageerror ${e.message}`));
  // The server is away during the restart: the browser's own connection lines are expected then.
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (outage && /ERR_CONNECTION_REFUSED|WebSocket|Failed to load resource|net::ERR/.test(m.text())) return;
    pageErrors.push(`${label}: ${m.text()}`);
  });
}
async function shot(page, name) {
  if (!SHOTS) return;
  const vp = page.viewportSize();
  await page.screenshot({ path: path.join(SHOTS, `${name}${TAG}-${vp.width}x${vp.height}.jpg`), type: 'jpeg', quality: 82 }).catch(() => undefined);
}
async function http(p, { method = 'GET', token, body } = {}) {
  const r = await fetch(`${BASE}${p}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: await r.json().catch(() => null) };
}
async function protocol(token) {
  const room = await new Client(BASE.replace(/^http/, 'ws')).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token });
  const got = [];
  room.onMessage('*', (type, m) => got.push({ type, m }));
  const pl = { room, got, seq: 0, pos: null, left: false, leave: () => room.leave().catch(() => undefined) };
  room.onLeave(() => (pl.left = true));
  await sleep(400);
  return pl;
}
const ready = (s) => s?.local?.ready && s.navReady;

// ---------------------------------------------------------------------------------------------------------------
// N, the neighbour: a short A* over the shared collision (0.5 m grid), then straight steps at running pace.
// ---------------------------------------------------------------------------------------------------------------
function findPath(from, to) {
  const G = 0.5;
  const key = (i, j) => `${i},${j}`;
  const pt = (i, j) => ({ x: i * G, z: j * G });
  const ok = (i, j) => isWalkable(pt(i, j));
  const [si, sj, ti, tj] = [Math.round(from.x / G), Math.round(from.z / G), Math.round(to.x / G), Math.round(to.z / G)];
  const h = (i, j) => Math.hypot(i - ti, j - tj) * G;
  const open = [[h(si, sj), 0, si, sj]];
  const came = new Map([[key(si, sj), null]]);
  const cost = new Map([[key(si, sj), 0]]);
  for (let iter = 0; open.length && iter < 200_000; iter++) {
    let bi = 0;
    for (let n = 1; n < open.length; n++) if (open[n][0] < open[bi][0]) bi = n;
    const [, g, i, j] = open.splice(bi, 1)[0];
    if (h(i, j) <= 0.6) {
      const path = [];
      for (let k = key(i, j); k; k = came.get(k)) {
        const [x, z] = k.split(',').map(Number);
        path.unshift(pt(x, z));
      }
      return path;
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
let nTok = '';
let N = null;
/** N (re)joins if needed and walks to a walkable spot about 1.6 m beside P. */
async function neighbourNear(page) {
  if (!N || N.left) N = await protocol(nTok);
  const s = await snap(page);
  let goal = null;
  for (const [dx, dz] of [[1.6, 0], [0, 1.6], [-1.6, 0], [0, -1.6], [1.2, 1.2], [-1.2, 1.2], [1.2, -1.2], [-1.2, -1.2]]) {
    const g = { x: s.local.x + dx, z: s.local.z + dz };
    if (isWalkable(g)) {
      goal = g;
      break;
    }
  }
  if (!goal) return 'no walkable spot beside P';
  const me = N.room.state.players?.get?.(N.room.sessionId);
  N.pos = me ? { x: me.x, z: me.z } : (N.pos ?? { x: 0, z: 7 });
  if (Math.hypot(N.pos.x - goal.x, N.pos.z - goal.z) < 0.5) return 'already there';
  const pathPts = findPath(N.pos, goal) ?? [goal];
  for (const wp of [...pathPts, goal])
    for (let guard = 0; guard < 400; guard++) {
      const [dx, dz] = [wp.x - N.pos.x, wp.z - N.pos.z];
      const d = Math.hypot(dx, dz);
      if (d < 0.05) break;
      const k = Math.min(1, 0.36 / d);
      N.pos = { x: N.pos.x + dx * k, z: N.pos.z + dz * k };
      N.room.send(C2S.move, { x: N.pos.x, z: N.pos.z, rot: Math.atan2(dx, dz), anim: 'run', seq: ++N.seq });
      await sleep(1000 / 15);
    }
  N.room.send(C2S.move, { x: N.pos.x, z: N.pos.z, rot: 0, anim: 'idle', seq: ++N.seq });
  await sleep(900);
  return `N at (${N.pos.x.toFixed(1)}, ${N.pos.z.toFixed(1)})`;
}

// ---------------------------------------------------------------------------------------------------------------
// Geometry on the page
// ---------------------------------------------------------------------------------------------------------------
const PROMPTS = { perfReading: '[data-testid=perf-prompt]', takeDown: '[data-testid=take-down-note]', keepPlace: '[data-testid=keep-place-toast]', gathering: '[data-testid=gathering-toast]' };
/** The character's projected box (feet to the top of the head, ±0.4 m wide) and centre, from P's own position. */
async function characterBox(page) {
  const s = await snap(page);
  const y = groundHeight(s.local.x, s.local.z);
  const feet = await query(page, 'worldToScreen', s.local.x, s.local.z, y);
  const head = await query(page, 'worldToScreen', s.local.x, s.local.z, y + 1.8);
  if (!feet || !head) return null;
  const hpx = feet.y - head.y;
  const half = (0.4 / 1.8) * hpx;
  return { x: feet.x - half, r: feet.x + half, y: head.y, b: feet.y, cx: feet.x, cy: (feet.y + head.y) / 2, local: { x: s.local.x, z: s.local.z } };
}
/** Everything on screen that matters: prompts, card / hint, banner, controls, name tags; who is on top where. */
async function frame(page, ch) {
  return page.evaluate(
    ({ prompts, ch }) => {
      const box = (el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        if (r.width < 1 || r.height < 1 || cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) return null;
        return { x: Math.round(r.left), y: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) };
      };
      const all = (sel) => [...document.querySelectorAll(sel)].map((el) => ({ el, q: box(el) })).filter((o) => o.q);
      const overlayRoots = [...document.querySelectorAll('.toasts > *, [data-testid=controls-hint], .placecard, .prompt')];
      const coveredBy = (x, y) => {
        const top = document.elementFromPoint(x, y);
        if (!top) return 'nothing';
        if (top.tagName === 'CANVAS' || top.closest('[data-testid=world-overlay]')) return null;
        const o = overlayRoots.find((r) => r.contains(top));
        const t = (o ?? top).closest('[data-testid]');
        return `${top.tagName.toLowerCase()}${typeof top.className === 'string' && top.className ? `.${top.className.split(' ')[0]}` : ''}${t ? ` in [${t.getAttribute('data-testid')}]` : ''}`;
      };
      const controls = { joystick: '[data-testid=joystick]', action: '[data-testid=touch-action]', jump: '[data-testid=touch-jump]', camera: '[data-testid=camera-buttons] > *', nav: 'nav.nav > *', topbar: '[data-testid=hud-status] .pill, [data-testid=hud-status] .topbar__mark' };
      const out = { W: innerWidth, H: innerHeight, controls: {}, hits: [], prompts: {}, labels: [], card: null, hint: null, placecard: null, centre: null };
      for (const [k, s] of Object.entries(controls)) {
        out.controls[k] = [];
        for (const { el, q } of all(s)) {
          out.controls[k].push(q);
          if (k === 'topbar') continue; // the bar itself lets taps through to the world (rects only)
          const top = document.elementFromPoint((q.x + q.r) / 2, (q.y + q.b) / 2);
          if (!top || !(el === top || el.contains(top))) out.hits.push(`${k} centre is ${top?.tagName}.${String(top?.className).slice(0, 40)}`);
        }
      }
      for (const [k, s] of Object.entries(prompts)) out.prompts[k] = all(s).map((o) => o.q);
      out.labels = all('.ew-label[data-kind=player]').map((o) => ({ ...o.q, name: o.el.textContent, covered: coveredBy((o.q.x + o.q.r) / 2, (o.q.y + o.q.b) / 2) }));
      const c = document.querySelector('[data-testid=today-card]');
      const h = document.querySelector('[data-testid=controls-hint]');
      const pc = document.querySelector('.placecard');
      out.card = c ? box(c) : null;
      out.hint = h ? box(h) : null;
      out.placecard = pc ? box(pc) : null;
      if (ch) out.centre = coveredBy(ch.cx, ch.cy);
      return out;
    },
    { prompts: PROMPTS, ch },
  );
}
const overlaps = (p, q) => Math.min(p.r, q.r) - Math.max(p.x, q.x) > 0 && Math.min(p.b, q.b) - Math.max(p.y, q.y) > 0;
const R = (q) => (q ? `${q.x},${q.y}–${q.r},${q.b}` : 'none');
async function settle(page) {
  await sleep(1300);
  await cameraSettled(page).catch(() => undefined);
}

/** Check 1's measurement of one prompt at both sizes; returns problems (empty = clear). */
async function measurePrompt(page, id, done = new Set()) {
  const rows = [];
  const bad = [];
  try {
    for (const [w, h] of SIZES) {
      if (done.has(`${w}x${h}`)) continue;
      await page.setViewportSize({ width: w, height: h });
      await settle(page);
      const ch = await characterBox(page);
      const F = await frame(page, ch);
      const pr = F.prompts[id] ?? [];
      if (!pr.length) continue; // another prompt took the slot meanwhile: measured when it is back
      done.add(`${w}x${h}`);
      const p = pr[0];
      await shot(page, `prompt-${id}`);
      const near = F.labels.filter((l) => ch && Math.hypot((l.x + l.r) / 2 - ch.cx, (l.y + l.b) / 2 - ch.cy) < 220);
      if (!ch) bad.push(`${w}x${h}: no character on screen`);
      else {
        if (F.centre) bad.push(`${w}x${h}: the character's centre is under ${F.centre}`);
        if (overlaps(p, ch)) bad.push(`${w}x${h}: ${id} ${R(p)} over the character's box ${R({ x: Math.round(ch.x), y: Math.round(ch.y), r: Math.round(ch.r), b: Math.round(ch.b) })}`);
      }
      if (!near.length) bad.push(`${w}x${h}: no name tag beside the character (labels ${F.labels.length})`);
      for (const l of near) {
        if (l.covered) bad.push(`${w}x${h}: name tag "${l.name}" under ${l.covered}`);
        if (overlaps(p, l)) bad.push(`${w}x${h}: ${id} over name tag "${l.name}" ${R(l)}`);
      }
      for (const [k, list] of Object.entries(F.controls)) for (const q of list) if (overlaps(p, q)) bad.push(`${w}x${h}: ${id} over ${k} ${R(q)}`);
      bad.push(...F.hits.map((x) => `${w}x${h}: ${x}`));
      if (p.x < 0 || p.y < 0 || p.r > F.W || p.b > F.H) bad.push(`${w}x${h}: ${id} off screen ${R(p)}`);
      rows.push(`${w}x${h} ${id} ${R(p)}, character ${ch ? R({ x: Math.round(ch.x), y: Math.round(ch.y), r: Math.round(ch.r), b: Math.round(ch.b) }) : '?'}, tags ${near.map((l) => R(l)).join(' ') || 'none'}`);
    }
  } finally {
    await page.setViewportSize({ width: 390, height: 844 });
  }
  return { rows, bad, done };
}

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
let browser = null;
const cleanup = [];
let P = null;
let E = null;
let pTok = '';
const measured = {};
const promptBad = [];
let mapNote = 'not reached';

try {
  // ----------------------------------------------------------------------- staging (holiday period on)
  await serve({ FESTIVE_FORCE: 'on' });
  log(`server ${BASE}; data dir ${DATA}${DIST ? `; client ${path.resolve(DIST)}` : ''}`);
  const pg = (await http('/api/session/guest', { method: 'POST', body: { name: 'Pip' } })).body;
  const ng = (await http('/api/session/guest', { method: 'POST', body: { name: 'Nell' } })).body;
  pTok = pg.token;
  nTok = ng.token;
  const tab = await protocol(pTok);
  let tree = null;
  for (const [x, z] of [[-16.5, 5.5], [-15, 5.5], [-13.5, 11], [-12, 12], [-18, 10]]) {
    tab.room.send(C2S.buildPlace, { reqId: Math.round(100 + x * -10 + z), kind: 'holiday_tree', variant: 'warm', x, z, rot: 0, level: 0 });
    await sleep(900);
    tree = tab.got.filter((g) => g.type === S2C.buildResult).at(-1)?.m;
    if (tree?.ok) break;
  }
  const host = await protocol(nTok);
  const startsAt = Math.ceil((Date.now() + 6 * MIN) / STEP) * STEP;
  host.room.send(C2S.gathering, { action: 'post', title: 'Cocoa by the fountain', place: 'town_square', startsAt });
  await sleep(900);
  const gid = (host.got.filter((x) => x.type === S2C.gatherings).at(-1)?.m?.gatherings ?? []).find((g) => g.mine)?.id;
  tab.room.send(C2S.gathering, { action: 'rsvp', id: gid });
  await sleep(700);
  await tab.leave();
  await host.leave();
  log(`P's tree ${tree?.ok ? 'placed' : `refused ${tree?.reason}`}; gathering ${gid} starts ${new Date(startsAt).toISOString()} (${Math.round((startsAt - Date.now()) / 1000)} s)`);
  assert(tree?.ok && gid, 'staging failed (tree or gathering)');

  // ----------------------------------------------------------------------- the period is over; P arrives
  outage = true;
  await serve({ FESTIVE_FORCE: 'off' });
  outage = false;
  browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'overlays' });
  const ctx = async (label, token, hintSeen) => {
    const x = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, locale: 'en-GB', timezoneId: 'Europe/London' });
    await x.addInitScript(
      `try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(token)}); localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); ${hintSeen ? `localStorage.setItem('elsewhere.ui.v1', JSON.stringify({ state: { controlsHintSeen: true }, version: 1 })); localStorage.setItem('elsewhere.perfPrompt.v1', 'answered:1');` : ''} } catch {}`,
    );
    const page = await x.newPage();
    page.__touch = true;
    watch(page, label);
    cleanup.push(() => x.close());
    return page;
  };
  P = await ctx('P', pTok, false);
  pages.P = P;
  await P.goto(`${BASE}/?autojoin=1&gfx=test&perfPromptMs=30000&perfPromptCloseMs=600000`);
  let held = false;
  for (const t0 = Date.now(); !held && Date.now() - t0 < 120_000; ) {
    held = !!(await query(P, 'holdControlsHint').catch(() => false));
    if (!held) await sleep(200);
  }
  assert(held, 'the arrival hint was gone before it could be held');
  await waitSnap(P, ready, 'P ready', 120_000);
  await P.waitForSelector('[data-testid=today-card]', { timeout: 60_000 });
  await settle(P);

  // Finding: the arrival card over the character (both sizes, recorded).
  const cardRows = [];
  for (const [w, h] of SIZES) {
    await P.setViewportSize({ width: w, height: h });
    await settle(P);
    const ch = await characterBox(P);
    const F = await frame(P, ch);
    const over = F.hint && ch && overlaps(F.hint, ch);
    cardRows.push(`${w}x${h}: hint+card ${R(F.hint)}, character ${ch ? R({ x: Math.round(ch.x), y: Math.round(ch.y), r: Math.round(ch.r), b: Math.round(ch.b) }) : '?'}${over ? ' — OVER the character' : ''}${F.centre ? `, centre under ${F.centre}` : ''}`);
    await shot(P, 'arrival-card');
  }
  log(`arrival card: ${cardRows.join('; ')}`);

  await check('3. Landscape with Settings open: no arrival card', async () => {
    await P.setViewportSize({ width: 844, height: 390 });
    await settle(P);
    assert(await P.$('[data-testid=controls-hint]'), 'no arrival hint before Settings opened');
    try {
      await press(P, '[data-testid=nav-settings]');
      await P.waitForSelector('[data-testid=panel-settings]', { timeout: 20_000 });
      await sleep(900);
      const F = await frame(P, null);
      await shot(P, 'settings-open');
      assert(!F.card && !F.hint, `with Settings open: card ${R(F.card)}, hint ${R(F.hint)}`);
      await closePanel(P);
      await sleep(600);
      const back = await frame(P, null);
      return `Settings open: no card, no hint; closed again: hint ${R(back.hint)}`;
    } finally {
      await closePanel(P).catch(() => undefined);
      await P.setViewportSize({ width: 390, height: 844 });
    }
  });

  // Brief PL (cycle 12): the readings prompt comes due (30 s of play here) while the hint is still held up. From
  // then, every 100 ms: is the hint up, is the prompt on screen? Read in check 1 (the walk in check 2 ends the hint).
  let hintWait = null;
  try {
    const due = await waitSnap(P, (s) => s.perfReading?.due === true, 'the readings prompt due', 120_000);
    assert(await P.$('[data-testid=controls-hint]'), 'the hint went before the readings prompt came due');
    await P.evaluate(() => {
      window.__plFrames = [];
      window.__plT = setInterval(() => {
        const vis = (sel) => {
          const el = document.querySelector(sel);
          if (!el) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };
        window.__plFrames.push({ t: Date.now(), hint: vis('[data-testid=controls-hint]'), prompt: vis('[data-testid=perf-prompt]') });
      }, 100);
    });
    await sleep(1500);
    hintWait = { dueAtMs: due.perfReading.playedMs, startedAt: Date.now() };
  } catch (err) {
    hintWait = { error: String(err?.message ?? err).slice(0, 300) };
  }

  await check('2. Portrait: a tap 3 m west of the spawn reaches the ground before "Got it"; the card clears the character (and at 844x390, its centre and name tag)', async () => {
    // Brief PL (cycle 12): landscape first, while the card is up (the tap below ends it).
    const n = await neighbourNear(P);
    let land = '';
    try {
      await P.setViewportSize({ width: 844, height: 390 });
      await settle(P);
      assert(await P.$('[data-testid=today-card]'), '844x390: no arrival card');
      const ch = await characterBox(P);
      const F = await frame(P, ch);
      await shot(P, 'landscape-card');
      const bad = [];
      assert(ch && F.hint, `844x390: character ${!!ch}, hint ${R(F.hint)}`);
      const chR = { x: Math.round(ch.x), y: Math.round(ch.y), r: Math.round(ch.r), b: Math.round(ch.b) };
      if (F.centre) bad.push(`the character's centre is under ${F.centre}`);
      for (const [k, q] of [['hint', F.hint], ['card', F.card]]) if (q && overlaps(q, ch)) bad.push(`${k} ${R(q)} over the character ${R(chR)}`);
      const near = F.labels.filter((l) => Math.hypot((l.x + l.r) / 2 - ch.cx, (l.y + l.b) / 2 - ch.cy) < 220);
      if (!near.length) bad.push(`no name tag beside the character (labels ${F.labels.length}; ${n})`);
      for (const l of near) {
        if (l.covered) bad.push(`name tag "${l.name}" under ${l.covered}`);
        if (overlaps(F.hint, l)) bad.push(`hint over name tag "${l.name}" ${R(l)}`);
      }
      for (const [k, list] of Object.entries(F.controls)) for (const q of list) if (overlaps(F.hint, q)) bad.push(`hint over ${k} ${R(q)}`);
      bad.push(...F.hits);
      if (F.hint.x < 0 || F.hint.y < 0 || F.hint.r > F.W || F.hint.b > F.H) bad.push(`hint off screen ${R(F.hint)}`);
      // The same limit as the readings prompt (promptMaxWidth): ends 64 px left of the centre.
      if (F.hint.r > F.W / 2 - 64 + 1) bad.push(`hint ${R(F.hint)} reaches the centre column (right edge > ${F.W / 2 - 64})`);
      assert(!bad.length, `844x390: ${bad.join('; ')}`);
      land = `844x390: hint+card ${R(F.hint)} (card ${R(F.card)}), character ${R(chR)} centre on the world, tags ${near.map((l) => `"${l.name}" ${R(l)}`).join(' ')}; `;
    } finally {
      await P.setViewportSize({ width: 390, height: 844 });
    }
    await P.setViewportSize({ width: 390, height: 844 });
    await settle(P);
    assert(await P.$('[data-testid=today-card]'), 'no arrival card');
    const ch = await characterBox(P);
    const F = await frame(P, ch);
    const s0 = await snap(P);
    const west = [];
    for (const m of [1, 2, 3, 4, 5]) {
      const x = s0.local.x - m;
      const pt = await query(P, 'worldToScreen', x, s0.local.z);
      const under = await P.evaluate(([px, py]) => {
        const top = document.elementFromPoint(px, py);
        return top?.tagName === 'CANVAS' ? null : `${top?.tagName}.${String(top?.className).split(' ')[0]} ${top?.closest('[data-testid]')?.getAttribute('data-testid') ?? ''}`;
      }, [pt.x, pt.y]);
      west.push({ m, x: Math.round(pt.x), y: Math.round(pt.y), under });
    }
    await shot(P, 'way-west');
    const bad = west.filter((w) => w.under).map((w) => `${w.m} m west (${w.x},${w.y}) under ${w.under}`);
    if (F.hint && ch && overlaps(F.hint, ch)) bad.push(`card ${R(F.hint)} over the character ${R({ x: Math.round(ch.x), y: Math.round(ch.y), r: Math.round(ch.r), b: Math.round(ch.b) })}`);
    if (F.centre) bad.push(`character centre under ${F.centre}`);
    assert(!bad.length, bad.join('; '));
    const t = west[2];
    await P.touchscreen.tap(t.x, t.y);
    const s1 = await waitSnap(P, (s) => Math.hypot(s.local.x - s0.local.x, s.local.z - s0.local.z) >= 1.5, 'P walks west', 30_000);
    await P.waitForSelector('[data-testid=controls-hint]', { state: 'detached', timeout: 8_000 });
    const hd = (await snap(P)).controlsHint;
    assert(hd?.closedBy === 'walk', `the hint closed by ${hd?.closedBy}`);
    return `${land}390x844: hint+card ${R(F.hint)}; west points ${west.map((w) => `${w.m} m (${w.x},${w.y})`).join(' ')} all on the ground; tap at 3 m → P moved to (${s1.local.x.toFixed(1)}, ${s1.local.z.toFixed(1)}) from (${s0.local.x.toFixed(1)}, ${s0.local.z.toFixed(1)}); hint closed by the walk`;
  });
  await closePanel(P).catch(() => undefined);
  if (await P.$('[data-testid=hint-close]')) await press(P, '[data-testid=hint-close]').catch(() => undefined);

  // ----------------------------------------------------------------------- prompts: readings and take-down
  const partial = {};
  /** Measure a prompt at the sizes not done yet; true once both sizes are done. */
  async function measureNow(id) {
    const n = await neighbourNear(P);
    const prev = partial[id] ?? { rows: [], bad: [], done: new Set() };
    const r = await measurePrompt(P, id, prev.done);
    partial[id] = { rows: [...prev.rows, ...r.rows], bad: [...prev.bad, ...r.bad], done: r.done };
    log(`measured ${id} (${n}): ${r.rows.join(' | ') || 'not on screen'}${r.bad.length ? ` PROBLEMS ${r.bad.join('; ')}` : ''}`);
    if (r.done.size < SIZES.length) return false;
    measured[id] = partial[id];
    promptBad.push(...partial[id].bad.map((b) => `${id}: ${b}`));
    return true;
  }
  const visible = async () => {
    for (const [id, sel] of Object.entries(PROMPTS)) if (await P.$(sel)) return id;
    return null;
  };
  // The readings prompt (priority over the take-down note, and up for 10 minutes here) comes first: measured, then
  // kept up through the forced reconnect (check 4); answered, the take-down note gets its turn.
  const C4 = '4. A forced reconnect with a prompt toast up: the banner never draws over it; it shows once the slot is free';
  let sampled = null;
  try {
    await P.waitForSelector(PROMPTS.perfReading, { timeout: 120_000 });
    if (hintWait && !hintWait.error) {
      const frames = await P.evaluate(() => {
        clearInterval(window.__plT);
        return window.__plFrames;
      });
      const withHint = frames.filter((f) => f.hint);
      const lastHint = withHint.at(-1)?.t ?? null;
      const firstPrompt = frames.find((f) => f.prompt)?.t ?? Date.now();
      hintWait = { ...hintWait, n: frames.length, withHint: withHint.length, both: frames.filter((f) => f.hint && f.prompt).length, afterMs: lastHint === null ? null : firstPrompt - lastHint };
      log(`readings prompt with the hint up: ${JSON.stringify(hintWait)}`);
    }
    for (let i = 0; i < 4 && !(await measureNow('perfReading')); i++) await sleep(1000);
    assert(await P.$(PROMPTS.perfReading), 'the readings prompt went before the reconnect');
    await P.setViewportSize({ width: 390, height: 844 });
    await settle(P);
    await P.evaluate((prompts) => {
      window.__poFrames = [];
      const box = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        if (r.width < 1 || r.height < 1 || Number(cs.opacity) < 0.02) return null;
        return { x: r.left, y: r.top, r: r.right, b: r.bottom };
      };
      window.__poT = setInterval(() => {
        const pc = document.querySelector('.placecard');
        const name = pc?.querySelector('.placecard__name');
        const ps = Object.values(prompts).map((s) => box(document.querySelector(s))).filter(Boolean);
        window.__poFrames.push({ t: Date.now(), banner: box(name) ?? box(pc), prompts: ps });
      }, 100);
    }, PROMPTS);
    const sid0 = (await snap(P)).sessionId;
    outage = true;
    await server.stop();
    await waitSnap(P, (s) => s.connection !== 'connected', 'P lost the connection', 30_000);
    await serve({ FESTIVE_FORCE: 'off' });
    const back = await waitSnap(P, (s) => s.connection === 'connected' && s.sessionId && s.sessionId !== sid0 && s.local?.ready, 'P rejoined', 120_000);
    const backAt = Date.now();
    outage = false;
    // A shot in the banner's window (it used to fade in over the prompt about a second after the rejoin), then later.
    await sleep(1000);
    await shot(P, 'rejoin-1s');
    await sleep(Math.max(0, backAt + 4200 - Date.now()));
    await shot(P, 'after-rejoin');
    const frames = await P.evaluate(() => {
      clearInterval(window.__poT);
      return window.__poFrames;
    });
    const after = frames.filter((f) => f.t <= backAt + 4000);
    const bad = after.filter((f) => f.banner && f.prompts.some((q) => overlaps(q, f.banner)));
    sampled = {
      bad,
      n: after.length,
      withPrompt: after.filter((f) => f.prompts.length).length,
      withBanner: after.filter((f) => f.banner).length,
      stillUp: !!(await P.$(PROMPTS.perfReading)),
      sessions: `${sid0} → ${back.sessionId}`,
    };
    log(`reconnect sampled: ${JSON.stringify({ ...sampled, bad: bad.length, first: bad[0] ?? null })}`);
    await press(P, '[data-testid=perf-prompt-no]');
  } catch (err) {
    sampled = { error: String(err?.message ?? err).slice(0, 300) };
  }
  // The take-down note (its turn once the readings prompt is answered).
  let bannerAfter = null;
  try {
    await P.waitForSelector(PROMPTS.takeDown, { timeout: 120_000 });
    for (let i = 0; i < 4 && !(await measureNow('takeDown')); i++) await sleep(1000);
    await press(P, '[data-testid=take-down-note-keep]');
    // Nothing wants the slot now: the banner held back since the rejoin shows.
    const t0 = Date.now();
    while (!bannerAfter && Date.now() - t0 < 4000) {
      if (await P.$('.placecard')) bannerAfter = Date.now() - t0;
      else await sleep(100);
    }
    await shot(P, 'banner-after-answer');
  } catch (err) {
    promptBad.push(`takeDown: ${String(err?.message ?? err).slice(0, 200)}`);
  }
  await check(C4, async () => {
    assert(sampled && !sampled.error, `reconnect: ${sampled?.error}`);
    assert(!sampled.bad.length, `${sampled.bad.length} of ${sampled.n} frames have the banner over a prompt (first ${JSON.stringify(sampled.bad[0])})`);
    assert(sampled.withPrompt > 0 && sampled.stillUp, `the prompt did not stay up through the reconnect (${sampled.withPrompt} frames with it)`);
    assert(bannerAfter !== null, 'no place-name banner once the prompts were answered');
    return `sessions ${sampled.sessions}; ${sampled.n} frames sampled every 100 ms from before the restart to 4 s after the rejoin (${sampled.withPrompt} with the readings prompt, ${sampled.withBanner} with the banner), 0 overlaps; the banner showed ${bannerAfter} ms after the take-down note was answered`;
  });
  for (const id of ['perfReading', 'takeDown']) if (!measured[id] && !promptBad.some((b) => b.startsWith(`${id}:`))) promptBad.push(`${id}: never measured at both sizes`);

  // ----------------------------------------------------------------------- keep-place note after a first piece
  try {
    await hop(P, STAND_P, 1.0, 180_000);
    await openBuild(P);
    await choosePiece(P, 'crate', { category: PIECES.crate.category });
    let placed = null;
    for (const c of CRATES) {
      try {
        placed = await placeHere(P, c.x, c.z);
        break;
      } catch (err) {
        log(`crate at (${c.x}, ${c.z}): ${String(err?.message ?? err).slice(0, 100)}`);
      }
    }
    await closeBuild(P);
    assert(placed, 'no crate placed');
    await P.waitForSelector(PROMPTS.keepPlace, { timeout: 15_000 });
    assert(await measureNow('keepPlace'), 'the keep-place note went before both sizes were measured');
    await press(P, '[data-testid=keep-place-later]').catch(() => undefined);
  } catch (err) {
    promptBad.push(`keepPlace: ${String(err?.message ?? err).slice(0, 200)}`);
  }

  // ----------------------------------------------------------------------- the gathering starts
  try {
    if (!measured.gathering) {
      await P.waitForSelector(PROMPTS.gathering, { timeout: Math.max(60_000, startsAt - Date.now() + 90_000) });
      await sleep(600);
      assert(await measureNow('gathering'), 'the gathering note went before both sizes were measured');
    }
    // The map "Now:" label (cycle 08 finding), re-shot: Show me opens the map with the place marked.
    if (await P.$(PROMPTS.gathering)) await press(P, '[data-testid=gathering-toast-show]');
    else await press(P, '[data-testid=nav-map]');
    await P.waitForSelector('[data-testid=panel-map]', { timeout: 20_000 }).catch(() => undefined);
    await sleep(1200);
    const rows = [];
    for (const [w, h] of SIZES) {
      await P.setViewportSize({ width: w, height: h });
      await sleep(1200);
      const m = await P.evaluate(() => {
        const svg = document.querySelector('.map__svg') ?? document.querySelector('[data-testid=panel-map] svg');
        if (!svg) return { svg: false };
        const texts = [...svg.querySelectorAll('text')].map((t) => ({ text: t.textContent ?? '', r: t.getBoundingClientRect() })).filter((t) => t.r.width > 0);
        const now = texts.filter((t) => /^Now\b/.test(t.text));
        const hits = [];
        for (const n of now) for (const t of texts) if (t !== n && !/^Now\b/.test(t.text) && Math.min(n.r.right, t.r.right) - Math.max(n.r.left, t.r.left) > 0.5 && Math.min(n.r.bottom, t.r.bottom) - Math.max(n.r.top, t.r.top) > 0.5) hits.push(`"${n.text}" over "${t.text}"`);
        return { svg: true, now: now.map((n) => n.text), labels: texts.length, hits };
      });
      await shot(P, 'map-now-label');
      rows.push(`${w}x${h}: ${m.svg ? `${m.labels} labels, Now: ${JSON.stringify(m.now)}, overlaps ${m.hits.length ? m.hits.join(', ') : 'none'}` : 'no map svg'}`);
    }
    await P.setViewportSize({ width: 390, height: 844 });
    await closePanel(P);
    mapNote = rows.join('; ');
  } catch (err) {
    promptBad.push(`gathering: ${String(err?.message ?? err).slice(0, 200)}`);
  }
  log(`NOTE map "Now:" labels: ${mapNote}`);

  await check('1. Each prompt due in turn at 390x844 and 844x390: the character, its name tag and every control uncovered', async () => {
    for (const id of Object.keys(PROMPTS)) if (!measured[id] && !promptBad.some((b) => b.startsWith(`${id}:`))) promptBad.push(`${id}: never measured`);
    // Brief PL: one corner at a time — due while the hint was up, the prompt waited for it, then showed.
    if (!hintWait || hintWait.error) promptBad.push(`hint wait: ${hintWait?.error ?? 'not sampled'}`);
    else if (!(hintWait.withHint >= 10) || hintWait.both > 0 || hintWait.afterMs === null) promptBad.push(`hint wait: ${hintWait.both} of ${hintWait.withHint} frames with the hint up show the readings prompt (${JSON.stringify(hintWait)})`);
    assert(!promptBad.length, promptBad.join(' | '));
    const waited = `readings prompt due at ${Math.round(hintWait.dueAtMs / 1000)} s of play with the hint up: hidden in all ${hintWait.withHint} frames with the hint (of ${hintWait.n}), shown ${hintWait.afterMs} ms after the hint went`;
    return `${waited} || ${Object.entries(measured)
      .map(([id, r]) => r.rows.join(' / '))
      .join(' || ')}`;
  });

  // ----------------------------------------------------------------------- 5. Edit character (page E)
  await check('5. Edit character: the last heading is above the Cancel / Save bar (every tab, both sizes); zero console errors', async () => {
    const eg = (await http('/api/session/guest', { method: 'POST', body: { name: 'Edie' } })).body;
    E = await ctx('E', eg.token, true);
    pages.E = E;
    await E.goto(`${BASE}/?autojoin=1&gfx=test`);
    await waitSnap(E, ready, 'E ready', 120_000);
    const rows = [];
    const bad = [];
    for (const [w, h] of SIZES) {
      await E.setViewportSize({ width: w, height: h });
      await sleep(800);
      await closePanel(E);
      await press(E, '[data-testid=nav-settings]');
      await E.waitForSelector('[data-testid=edit-character]', { timeout: 20_000 });
      await press(E, '[data-testid=edit-character]');
      await E.waitForSelector('[data-testid=customize] .customize__actions', { timeout: 20_000 });
      await sleep(900);
      const tabs = await E.$$eval('[data-testid=customize] [role=tab]', (els) => els.map((e) => e.textContent));
      for (let i = 0; i < tabs.length; i++) {
        await E.locator('[data-testid=customize] [role=tab]').nth(i).tap();
        await sleep(350);
        const m = await E.evaluate(async () => {
          const legends = [...document.querySelectorAll('[data-testid=customize] .customize__options .slot__legend')];
          const last = legends.at(-1);
          const bar = document.querySelector('[data-testid=customize] .customize__actions');
          let scroller = null;
          for (let el = last?.parentElement; el && !scroller; el = el.parentElement) if (el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) scroller = el;
          // The worst case for a sticky bar: the heading brought into view at the bottom edge (as a focus or a
          // scroll-into-view does), and the scroll area at its very end.
          const read = () => {
            const lr = last.getBoundingClientRect();
            const br = bar.getBoundingClientRect();
            const span = last.querySelector('span') ?? last;
            const sr = span.getBoundingClientRect();
            const top = document.elementFromPoint(sr.left + sr.width / 2, sr.top + sr.height / 2);
            return { last: { y: Math.round(lr.top), b: Math.round(lr.bottom) }, bar: { y: Math.round(br.top), b: Math.round(br.bottom) }, onTop: !!top && last.contains(top) };
          };
          if (scroller) scroller.scrollTop = scroller.scrollHeight;
          await new Promise((r) => setTimeout(r, 300));
          const end = read();
          const sp = scroller?.getBoundingClientRect();
          if (scroller) scroller.scrollTop = 0;
          await new Promise((r) => setTimeout(r, 100));
          last.scrollIntoView({ block: 'end' });
          await new Promise((r) => setTimeout(r, 300));
          const intoView = read();
          return { heading: last.textContent, intoView, end, sticky: getComputedStyle(bar).position === 'sticky', below: sp ? Math.round(sp.bottom - end.bar.b) : null, H: innerHeight };
        });
        if (i === tabs.length - 1 || tabs[i] === 'Outfit') await shot(E, `edit-character-${tabs[i].toLowerCase()}`);
        const iv = m.intoView;
        const okInto = iv.last.b <= iv.bar.y && iv.onTop;
        // At the end of the scroll the heading is above the bar (it may have scrolled off the top of a short sheet);
        // a sticky bar leaves nothing of the options drawn below it.
        const okEnd = m.end.last.b <= m.end.bar.y && (!m.sticky || (m.below !== null && m.below <= 1));
        if (!okInto || !okEnd) bad.push(`${w}x${h} ${tabs[i]}: "${m.heading}" brought into view ${iv.last.y}-${iv.last.b} (on top ${iv.onTop}), bar ${iv.bar.y}-${iv.bar.b}; at the end ${m.end.last.y}-${m.end.last.b}, bar ${m.end.bar.y}-${m.end.bar.b}${m.sticky ? `, ${m.below} px of the scroll area under the bar` : ''}`);
        rows.push(`${w}x${h} ${tabs[i]} "${m.heading}" ${iv.last.b} ≤ bar ${iv.bar.y}${m.sticky ? ` (sticky, ${m.below} px below)` : ''}`);
      }
      await closePanel(E);
    }
    assert(!bad.length, bad.join('; '));
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return `${rows.join('; ')}; no console errors (P, E)`;
  });
} catch (err) {
  results.push({ name: 'script', ok: false });
  out.add('script', false, String(err?.stack ?? err));
  log(`FAIL script — ${String(err?.stack ?? err)}`);
} finally {
  await N?.leave();
  for (const f of cleanup.reverse()) await f().catch(() => undefined);
  await browser?.close().catch(() => undefined);
  await server?.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
log(`${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
