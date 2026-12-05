#!/usr/bin/env node
/**
 * Brief VR — "A new version is ready": reload after a deploy, end to end against the REAL production build.
 *
 *   npm run build && npm run e2e:update
 *
 * Spawns its own production server (scripts/lib/server.mjs; port $UPDATE_PORT or 2716, fresh temp DATA_DIR,
 * one SESSION_SECRET for every start so the restarts keep sessions as a real redeploy does). A "deploy" is a
 * restart with BUILD_ID set (the server then announces a build id other than the page's entry chunk); a
 * restart without BUILD_ID is the page's own build again. Client A: desktop 1440x900. Client B: Pixel 7
 * emulation (touch). Low graphics.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A and B join (no pill on the first load; snapshot().update.pageBuildId equals /api/health's buildId and
 *     came from main.tsx's import.meta.url); the server restarts with BUILD_ID=other-build: both reconnect
 *     (net.stats.joins +1) and show the pill within 10 s of the server answering; /api/health reports
 *     other-build. On A: an unsent chat message turns Reload into "Unsent message · Reload anyway" (no reload),
 *     ✕ "Keep playing" backs out, ✕ then hides the pill for this build.
 *  2. B opens Settings; the server restarts with BUILD_ID=other-build-2: B reconnects (the panel stays open),
 *     knows the new id, and the pill waits (absent for 4 s); it appears when the panel closes. Then build mode
 *     (a fresh join always starts outside it, so it is opened with the pill showing): the pill goes, stays
 *     away for 4 s, and comes back when build mode closes. A, which hid other-build, shows it for other-build-2.
 *  3. B taps Reload → a real page reload (a window marker is gone, a fresh join); the server restarts without
 *     BUILD_ID: A and B reconnect, page id == /api/health buildId on both, no pill; B reloads once more: no pill.
 *  4. Protocol bump, simulated at the wire: B's page routes POST /matchmake/** through page.route and rewrites
 *     the join body's protocolVersion to CONFIG.protocolVersion + 1; the server restarts (unchanged) and refuses
 *     B's rejoin with protocol_mismatch: B shows the reload screen (one Reload button) and makes no further join
 *     attempt for 20 s (net.stats.joins unchanged, no matchmake request recorded, still the same document: no
 *     automatic reload); A (not routed) reconnects normally with no screen and no pill. B's Reload (still
 *     routed) → the first join of the fresh page is refused too → the screen again, zero joins; unrouted → joins.
 *  5. No pill on a first load or on a reconnect to the same build (from checks 1, 3 and 4). Then every top-bar
 *     pill at once: the server restarts with BUILD_ID=other-build-3 in winter with snow lying (Snow play's pill;
 *     B switches Snow play on) and B reloads with the readings prompt's wait shortened. Desktop A (full pill) and
 *     B at 360x800, 390x844, 393x851, 412x839, 412x915, 800x360, 844x390, 863x360 and 915x412, each with a live
 *     whisper toast: the update buttons, the clock, the count and Snow play are on ONE row, inside the screen,
 *     no pair overlapping and >= 8 px apart, >= 8 px from the wordmark when it shows; nothing in the bar overlaps
 *     or reaches into the camera buttons, the toast area, a toast or the readings prompt (controls keep 8 px);
 *     on phones the update buttons are squares the other pills' height with their words as accessible names;
 *     the update pill is a label shield covering both buttons and no name label shows over it. Zero console
 *     errors (connection-refused lines while the server is down, and B's refused matchmake responses in check
 *     4, set aside and counted). UPDATE_SHOTS=<dir> saves a screenshot per viewport.
 *
 * Env: UPDATE_PORT, UPDATE_CLIENT_DIST (serve another client build; the static server refuses paths containing
 * `.claude`; CLIENT_DIST also passes through), UPDATE_VERBOSE=1, E2E_RESULT.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { CONFIG, ROOM_NAME } from '@elsewhere/shared';
import { assert, sleep, snap, waitSnap } from './lib/browser.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { resultFile } from './lib/report.mjs';
import { createServer } from './lib/server.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');

const PORT = Number(process.env.UPDATE_PORT ?? 2716);
const VERBOSE = !!process.env.UPDATE_VERBOSE;
const log = (...x) => console.log('[update]', ...x);
delete process.env.BUILD_ID;
const clientDist = process.env.UPDATE_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.UPDATE_CLIENT_DIST) } : {};
const SECRET = randomBytes(32).toString('hex');
const serverOpts = (extra = {}) => ({
  port: PORT,
  label: 'update',
  verbose: VERBOSE,
  tmpPrefix: 'elsewhere-update-',
  logPrefix: '[update] server: ',
  env: { SESSION_SECRET: SECRET, ...clientDist, ...extra },
});
let server = createServer(serverOpts());
const BASE = server.url;

const PILL = '[data-testid=update-pill]';
const RELOAD = '[data-testid=update-reload]';
const DISMISS = '[data-testid=update-dismiss]';
const STALE = '[data-testid=update-stale]';
const SNOW = '[data-testid=hud-snowplay]';
/** Winter with snow lying and nothing falling (Snow play's pill shows; as e2e:snowplay sets it). */
const SNOW_ENV = { WEATHER_ENABLED: '1', SEASON_FORCE: 'winter', WEATHER_FORCE: 'clear', WEATHER_FORCE_COVER: '0.6', FESTIVE_FORCE: 'off' };
/** Screenshots of the top bar per viewport (check 5): UPDATE_SHOTS=<dir> (e.g. docs/screenshots/update). */
const SHOTS = process.env.UPDATE_SHOTS ? path.resolve(process.env.UPDATE_SHOTS) : null;

const pageErrors = [];
const setAside = { refused: 0, matchmake4xx: 0 };
let outage = false;
let bumpWindow = false;
const out = resultFile('update', () => pageErrors);
const results = [];
function record(name, ok, detail = '') {
  results.push({ name, ok });
  out.add(name, ok, detail);
  console.log(`[update] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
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
    if (outage && /ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE|WebSocket|Failed to fetch|net::/i.test(text)) return void setAside.refused++;
    if (bumpWindow && label.startsWith('B') && /Failed to load resource: the server responded with a status of 4\d\d/.test(text)) return void setAside.matchmake4xx++;
    pageErrors.push(`${label} console.error: ${text}`);
  });
}

const health = async () => (await fetch(`${BASE}/api/health`)).json();
const pillCount = (page) => page.locator(PILL).count();
async function waitPill(page, want, timeout, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (((await pillCount(page).catch(() => 0)) > 0) === want) return Date.now() - t0;
    await sleep(100);
  }
  throw new Error(`${label}: the pill ${want ? 'did not show' : 'is still showing'} within ${timeout} ms`);
}
/** The pill stays absent for `ms` (checked every 100 ms). */
async function noPillFor(page, ms, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    assert((await pillCount(page)) === 0, `${label}: the pill showed`);
    await sleep(100);
  }
}
const joinsOf = async (page) => (await snap(page))?.net?.joins ?? 0;
const connected = (s) => s.connection === 'connected' && s.local?.ready;

/** Restart the server on the same data dir and secret with `extra` env (a deploy). Outage errors set aside. */
async function redeploy(extra) {
  const dataDir = server.dataDir;
  outage = true;
  await server.stop();
  server = createServer({ ...serverOpts(extra), dataDir });
  await server.start();
  return Date.now();
}
/** After a redeploy: the page is connected again on a fresh join (joins > before). */
async function rejoined(page, before, label, timeout = 60_000) {
  return waitSnap(page, (s) => connected(s) && s.net.joins > before, `${label} rejoined`, timeout);
}

/** Separation between two rectangles (>= 0 when apart; the larger of the horizontal and vertical gaps). */
const sep = (p, q) => Math.max(q.x - p.r, p.x - q.r, q.y - p.b, p.y - q.b);

/** The top bar and everything it must stay clear of, measured in the page. */
async function barLayout(page) {
  return page.evaluate(() => {
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width < 1 || r.height < 1 || cs.display === 'none' || cs.visibility === 'hidden') return null;
      return { x: Math.round(r.left * 10) / 10, y: Math.round(r.top * 10) / 10, r: Math.round(r.right * 10) / 10, b: Math.round(r.bottom * 10) / 10 };
    };
    const centreIs = (el, r) => {
      const hit = document.elementFromPoint((r.x + r.r) / 2, (r.y + r.b) / 2);
      return !!hit && (hit === el || el.contains(hit));
    };
    const ids = [
      ['update-reload', '[data-testid=update-reload]', true],
      ['update-dismiss', '[data-testid=update-dismiss]', true],
      ['clock', '[data-testid=hud-clock]', false],
      ['count', '[data-testid=hud-online]', false],
      ['snow', '[data-testid=hud-snowplay]', true],
    ];
    const items = [];
    const missing = [];
    for (const [id, sel, control] of ids) {
      const el = document.querySelector(sel);
      const r = rect(el);
      if (!r) missing.push(id);
      else items.push({ id, control, ...r, centre: centreIs(el, r), name: el.getAttribute('aria-label') ?? el.textContent.trim() });
    }
    // Anything else showing in the status group (a connection pill) is part of the row too.
    for (const el of document.querySelectorAll('.topbar__status > :not([data-testid=update-pill])')) {
      const r = rect(el);
      const t = el.getAttribute('data-testid');
      if (r && !['hud-clock', 'hud-online', 'hud-snowplay'].includes(t)) items.push({ id: t ?? el.className, control: true, ...r, centre: true, name: '' });
    }
    const brandEl = document.querySelector('.topbar__brand');
    const brand = rect(brandEl);
    const mark = rect(document.querySelector('.topbar__mark'));
    const group = (sel) => [...document.querySelectorAll(sel)].map(rect).filter(Boolean);
    const camera = group('[data-testid=camera-buttons] > *');
    const toasts = group('.toasts > *, [data-testid=toast], [data-testid=letter-toast], [data-testid=gfx-notice], [data-testid=snow-invite-toast], [data-testid=gathering-toast]');
    const prompt = rect(document.querySelector('[data-testid=perf-prompt]'));
    const others = {
      joystick: group('[data-testid=joystick]'),
      jump: group('[data-testid=touch-jump]'),
      action: group('[data-testid=touch-action]'),
      chatPeek: group('[data-testid=chat-peek]'),
      nav: group('nav.nav button'),
    };
    const toastsBox = document.querySelector('[data-testid=toasts]');
    const toastTop = toastsBox ? Math.round(toastsBox.getBoundingClientRect().top * 10) / 10 : null;
    const pillEl = document.querySelector('[data-testid=update-pill]');
    const pill = rect(pillEl);
    const shield = !!pillEl && pillEl.hasAttribute('data-label-shield');
    // Name labels drawn over the update pill (the shield hides them).
    const labelsOver = pill
      ? [...document.querySelectorAll('[data-testid=world-overlay] .ew-actor')]
          .map((root) => {
            const label = root.querySelector('.ew-label');
            if (!label) return null;
            const r = label.getBoundingClientRect();
            const shown = !label.classList.contains('ew-off') && Number(getComputedStyle(root).opacity) > 0.02 && Number(getComputedStyle(label).opacity) > 0.02;
            const over = r.left < pill.r && r.right > pill.x && r.top < pill.b && r.bottom > pill.y;
            return shown && over ? root.dataset.actor : null;
          })
          .filter(Boolean)
      : [];
    let minPair = Infinity;
    for (let i = 0; i < items.length; i++)
      for (let j = i + 1; j < items.length; j++) minPair = Math.min(minPair, Math.max(items[j].x - items[i].r, items[i].x - items[j].r, items[j].y - items[i].b, items[i].y - items[j].b));
    return {
      W: innerWidth,
      H: innerHeight,
      scrollW: document.documentElement.scrollWidth,
      items,
      missing,
      brand,
      mark,
      camera,
      cameraTop: camera.length ? Math.min(...camera.map((c) => c.y)) : null,
      toasts,
      prompt,
      others,
      toastTop,
      pill,
      shield,
      labelsOver,
      minPair,
    };
  });
}

/** Every rule the top bar must keep; returns the broken ones (empty = all kept). */
function barProblems(L, tag, { compact }) {
  const out = [];
  const say = (m) => out.push(`${tag}: ${m}`);
  if (L.missing.length) say(`not showing: ${L.missing.join(', ')}`);
  if (L.scrollW > L.W) say(`page scrolls sideways (${L.scrollW} > ${L.W})`);
  const tops = L.items.map((i) => i.y);
  if (Math.max(...tops) - Math.min(...tops) > 2) say(`not one row: tops ${L.items.map((i) => `${i.id}@${i.y}`).join(' ')}`);
  for (const i of L.items) {
    if (i.x < 0 || i.y < 0 || i.r > L.W || i.b > L.H) say(`${i.id} off screen ${JSON.stringify(i)}`);
    if (i.control && !i.centre) say(`elementFromPoint at ${i.id}'s centre is something else`);
  }
  for (let a = 0; a < L.items.length; a++)
    for (let c = a + 1; c < L.items.length; c++) {
      const d = sep(L.items[a], L.items[c]);
      if (d < 7.95) say(`${L.items[a].id} and ${L.items[c].id} only ${d.toFixed(1)} px apart`);
    }
  if (L.brand) for (const i of L.items) if (sep(L.brand, i) < 7.95) say(`${i.id} ${sep(L.brand, i).toFixed(1)} px from the wordmark ${JSON.stringify(L.brand)}`);
  const clearOf = (list, what, min) => {
    for (const q of list) for (const i of L.items) {
      const d = sep(i, q);
      if (d < (i.control ? min : 0.05)) say(`${i.id} ${d.toFixed(1)} px from ${what} ${JSON.stringify(q)}`);
    }
  };
  clearOf(L.camera, 'a camera button', 8);
  clearOf(L.toasts, 'a toast', 8);
  if (L.prompt) clearOf([L.prompt], 'the readings prompt', 8);
  for (const [k, list] of Object.entries(L.others)) clearOf(list, k, 8);
  if (L.toastTop !== null) for (const i of L.items) if (i.b > L.toastTop - (i.control ? 8 : 0)) say(`${i.id} reaches into the toast area (bottom ${i.b}, toasts from ${L.toastTop})`);
  const reload = L.items.find((i) => i.id === 'update-reload');
  const x = L.items.find((i) => i.id === 'update-dismiss');
  if (reload && !/^Elsewhere was updated: reload$/.test(reload.name)) say(`Reload's accessible name "${reload.name}"`);
  if (x && !/^Hide until the next update$/.test(x.name)) say(`✕'s accessible name "${x.name}"`);
  const pillH = Math.min(...L.items.filter((i) => i.id === 'clock' || i.id === 'count').map((i) => i.b - i.y));
  for (const btn of [reload, x]) {
    if (!btn) continue;
    const bw = btn.r - btn.x;
    const bh = btn.b - btn.y;
    if (bh < pillH - 0.5) say(`${btn.id} is ${bh} px tall, under the other pills' ${pillH}`);
    if (compact && (bw < bh - 0.5 || bw > bh + 0.5)) say(`${btn.id} is not the compact square (${bw}x${bh})`);
  }
  if (!L.shield) say('the update pill has no data-label-shield');
  if (L.pill && reload && x && (reload.x < L.pill.x || x.r > L.pill.r || reload.y < L.pill.y || reload.b > L.pill.b)) say('the shield rectangle does not cover both pill buttons');
  if (L.labelsOver.length) say(`name labels showing over the update pill: ${L.labelsOver.join(', ')}`);
  return out;
}

let browser = null;
let a = null;
let b = null;
const noPillEvidence = [];

try {
  log(`data dir ${server.dataDir}; server ${BASE}${clientDist.CLIENT_DIST ? `; client ${clientDist.CLIENT_DIST}` : ''}`);
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  await server.start();
  browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, suite: 'update' });
  const LOW_GFX = `try { if (!localStorage.getItem('elsewhere.settings.v1')) localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxB = await browser.newContext({ ...devices['Pixel 7'] });
  await ctxA.addInitScript(LOW_GFX);
  await ctxB.addInitScript(LOW_GFX);
  a = await ctxA.newPage();
  b = await ctxB.newPage();
  watch(a, 'A(desktop)');
  watch(b, 'B(phone)');
  const matchmakeB = [];
  b.on('request', (r) => {
    if (r.url().includes('/matchmake/')) matchmakeB.push({ at: Date.now(), url: r.url() });
  });

  await check('1. A (desktop) and B (Pixel 7) join; restart with BUILD_ID=other-build: both reconnect and show the pill within 10 s; /api/health reports other-build', async () => {
    const notes = [];
    const h0 = await health();
    assert(/^index-[\w-]+\.js$/.test(h0.buildId ?? ''), `/api/health buildId ${JSON.stringify(h0.buildId)} is not an entry chunk name`);
    await a.goto(`${BASE}/?autojoin=1`);
    await b.goto(`${BASE}/?autojoin=1`);
    const sa = await waitSnap(a, connected, 'A joined', 120_000);
    const sb = await waitSnap(b, connected, 'B joined', 120_000);
    for (const [label, s] of [['A', sa], ['B', sb]]) {
      assert(s.update?.pageBuildId === h0.buildId, `${label}: page build id ${s.update?.pageBuildId} != server ${h0.buildId}`);
      assert(s.update.fromModule === true, `${label}: the page id did not come from main.tsx's import.meta.url`);
    }
    await noPillFor(a, 3000, 'A first load');
    await noPillFor(b, 1000, 'B first load');
    noPillEvidence.push('first load: no pill on A or B for 3 s');
    notes.push(`page id ${h0.buildId} (from import.meta.url) == health on A and B; no pill on first load`);
    const [ja, jb] = [await joinsOf(a), await joinsOf(b)];
    const healthyAt = await redeploy({ BUILD_ID: 'other-build' });
    const h1 = await health();
    assert(h1.buildId === 'other-build', `/api/health buildId ${h1.buildId}`);
    const [ta, tb] = await Promise.all([waitPill(a, true, 10_000, 'A'), waitPill(b, true, 10_000, 'B')]);
    const msA = Date.now() - healthyAt;
    await rejoined(a, ja, 'A', 5_000);
    await rejoined(b, jb, 'B', 5_000);
    outage = false;
    notes.push(`health other-build; both rejoined (joins +1); pill on A and B within ${Math.max(ta, tb)} ms of the server answering (${msA} ms to both)`);
    const label = (await a.locator(RELOAD).textContent()) ?? '';
    assert(/Elsewhere was updated · Reload/.test(label), `A's label "${label}"`);

    // Unsent chat text is never lost silently: Reload asks first.
    await a.evaluate(() => (window.__vrMarker = 1));
    await a.keyboard.press('Enter');
    await a.waitForSelector('[data-testid=chat-input]', { timeout: 10_000 });
    await waitPill(a, false, 3000, 'A typing');
    await a.locator('[data-testid=chat-input]').pressSequentially('unsent hello', { delay: 20 });
    await a.keyboard.press('Escape');
    await waitSnap(a, (s) => s.ui?.chatOpen === false, 'A chat closed', 5000);
    await waitPill(a, true, 3000, 'A chat closed');
    await sleep(700);
    const sd = await snap(a);
    assert(sd.update.unsentChars === 'unsent hello'.length, `A's unsent text not tracked: ${JSON.stringify(sd.update)}`);
    await a.click(RELOAD);
    await sleep(1500);
    const asked = (await a.locator(RELOAD).textContent()) ?? '';
    assert(/Unsent message · Reload anyway/.test(asked), `A's label after Reload with a draft: "${asked}"`);
    assert((await a.evaluate(() => window.__vrMarker)) === 1, 'A reloaded with an unsent message');
    await a.click(DISMISS);
    const back = (await a.locator(RELOAD).textContent()) ?? '';
    assert(/Elsewhere was updated · Reload/.test(back), `A's label after Keep playing: "${back}"`);
    notes.push('A with an unsent chat message: Reload → "Unsent message · Reload anyway", no reload; ✕ keeps playing');
    await a.click(DISMISS);
    await noPillFor(a, 1500, 'A after ✕');
    const s = await snap(a);
    assert(s.update.dismissedId === 'other-build', `A dismissedId ${s.update.dismissedId}`);
    notes.push('✕ hides it on A for other-build');
    return notes.join('; ');
  });

  await check('2. With a panel open on B the pill waits (it appears when the panel closes); build mode hides it the same way', async () => {
    const notes = [];
    // (a) The new build arrives while B is busy: the Settings panel stays open across the fresh join.
    await b.locator('[data-testid=nav-settings]').tap();
    await waitSnap(b, (s) => s.ui?.panel === 'settings', 'B Settings open', 10_000);
    await waitPill(b, false, 3000, 'B Settings open');
    const [ja, jb] = [await joinsOf(a), await joinsOf(b)];
    await redeploy({ BUILD_ID: 'other-build-2' });
    await rejoined(b, jb, 'B', 30_000);
    await waitSnap(b, (s) => s.update?.serverBuildId === 'other-build-2', 'B knows other-build-2', 10_000);
    outage = false;
    assert((await snap(b)).ui?.panel === 'settings', 'B\'s Settings panel closed by the rejoin');
    await noPillFor(b, 4000, 'B with Settings open');
    notes.push('B rejoined with Settings open, knows other-build-2, no pill for 4 s');
    await rejoined(a, ja, 'A', 30_000);
    await waitPill(a, true, 10_000, 'A (other-build-2 after hiding other-build)');
    notes.push('A shows the pill again for other-build-2 (it had hidden other-build)');
    await b.locator('[data-testid=sheet-close]').first().tap();
    await waitSnap(b, (s) => !s.ui?.panel, 'B panel closed', 10_000);
    const t1 = await waitPill(b, true, 5000, 'B after the panel closed');
    notes.push(`panel closed → pill after ${t1} ms`);
    // (b) Build mode (the build panel): a fresh join always starts outside build mode, so it is opened with the
    // pill showing: the pill goes, stays away while building, and comes back when build mode closes.
    await sleep(700);
    await b.locator('[data-testid=nav-build]').tap();
    await b.waitForSelector('[data-testid=build-dock]', { timeout: 20_000 });
    await waitSnap(b, (s) => s.build?.mode !== 'off', 'B build mode on', 15_000);
    await waitPill(b, false, 3000, 'B build mode');
    await noPillFor(b, 4000, 'B while building');
    await b.locator('[data-testid=build-done]').tap();
    await waitSnap(b, (s) => s.build?.mode === 'off', 'B build mode off', 15_000);
    const t2 = await waitPill(b, true, 5000, 'B after build mode closed');
    notes.push(`build mode: no pill for 4 s while building; back ${t2} ms after build mode closed`);
    return notes.join('; ');
  });

  await check('3. Reload → a real reload; the server is the page build again (restart without BUILD_ID): page id equals the server id and no pill', async () => {
    const notes = [];
    await b.evaluate(() => (window.__vrMarker = 1));
    await sleep(700);
    await Promise.all([b.waitForEvent('load', { timeout: 30_000 }), b.locator(RELOAD).tap()]);
    const sb0 = await waitSnap(b, connected, 'B joined after Reload', 120_000);
    assert((await b.evaluate(() => window.__vrMarker)) === undefined, 'the window marker survived: no reload');
    assert(sb0.net.joins === 1, `B joins after reload ${sb0.net.joins}`);
    notes.push('B tapped Reload: new document, fresh join');
    // The server still runs other-build-2, so the fresh page offers it too (the comparison runs on every welcome).
    await waitPill(b, true, 10_000, 'B fresh page, server other-build-2');
    const [ja, jb] = [await joinsOf(a), await joinsOf(b)];
    await redeploy({});
    const h = await health();
    assert(/^index-[\w-]+\.js$/.test(h.buildId ?? ''), `health ${h.buildId}`);
    const sa = await rejoined(a, ja, 'A', 30_000);
    const sb = await rejoined(b, jb, 'B', 30_000);
    outage = false;
    await waitPill(a, false, 5000, 'A same build');
    await waitPill(b, false, 5000, 'B same build');
    await noPillFor(a, 2000, 'A same build');
    for (const [label, s] of [['A', sa], ['B', sb]]) assert(s.update.pageBuildId === h.buildId, `${label}: page ${s.update.pageBuildId} != server ${h.buildId}`);
    noPillEvidence.push('reconnect to the same build (check 3): no pill on A or B');
    notes.push(`restart without BUILD_ID: both rejoined, page id == server id ${h.buildId}, no pill`);
    await b.reload();
    await waitSnap(b, connected, 'B joined after page reload', 120_000);
    await noPillFor(b, 3000, 'B reloaded on the same build');
    notes.push('B reloaded again: no pill');
    return notes.join('; ');
  });

  await check('4. Protocol bump at the wire: protocol_mismatch → the reload screen, no further join attempt for 20 s', async () => {
    const notes = [];
    let rewritten = 0;
    const handler = async (route) => {
      const req = route.request();
      if (req.method() !== 'POST') return route.continue();
      let body = null;
      try {
        body = JSON.parse(req.postData() ?? 'null');
      } catch {
        /* not JSON */
      }
      if (body && typeof body === 'object' && 'protocolVersion' in body) {
        body.protocolVersion = CONFIG.protocolVersion + 1;
        rewritten++;
        return route.continue({ postData: JSON.stringify(body) });
      }
      return route.continue();
    };
    await b.route('**/matchmake/**', handler);
    await b.evaluate(() => (window.__vrMarker = 1));
    const [ja, jb] = [await joinsOf(a), await joinsOf(b)];
    bumpWindow = true;
    await redeploy({});
    await b.waitForSelector(STALE, { timeout: 60_000 });
    const staleAt = Date.now();
    const s0 = await snap(b);
    assert(s0.update.protocolStale === true, 'protocolStale not set');
    assert(rewritten >= 1, 'no join body was rewritten');
    const title = await b.locator(`${STALE} h2`).textContent();
    const lede = await b.locator(`${STALE} .error-screen__lede`).textContent();
    assert(/Elsewhere was updated/.test(title ?? '') && /Please reload to keep playing/.test(lede ?? ''), `screen text "${title}" "${lede}"`);
    const buttons = await b.locator(`${STALE} button`).count();
    assert(buttons === 1, `${buttons} buttons on the screen`);
    const joins0 = s0.net.joins;
    const mm0 = matchmakeB.length;
    notes.push(`${rewritten} join body rewritten to protocolVersion ${CONFIG.protocolVersion + 1}; reload screen shown (one button); joins ${joins0}`);
    await rejoined(a, ja, 'A', 30_000);
    outage = false;
    while (Date.now() - staleAt < 20_000) {
      await sleep(1000);
      assert((await b.locator(STALE).count()) === 1, 'the reload screen went away');
    }
    const s1 = await snap(b);
    assert(s1.net.joins === joins0, `B joins ${joins0} → ${s1.net.joins}`);
    assert(matchmakeB.length === mm0, `B made ${matchmakeB.length - mm0} matchmake request(s) after the refusal`);
    assert((await b.evaluate(() => window.__vrMarker)) === 1, 'B reloaded by itself');
    assert(jb === joins0, `B joins changed before the screen (${jb} → ${joins0})`);
    notes.push('20 s: joins unchanged, 0 matchmake requests, same document');
    assert((await a.locator(STALE).count()) === 0 && (await pillCount(a)) === 0, 'A shows the screen or a pill');
    assert((await snap(a)).update.protocolStale === false, 'A stale');
    noPillEvidence.push('reconnect to the same build (check 4, A): no pill, no screen');
    notes.push('A (not routed) rejoined: no screen, no pill');
    // The screen's Reload (still routed): the fresh page's first join is refused too → the screen, zero joins.
    await Promise.all([b.waitForEvent('load', { timeout: 30_000 }), b.locator(`${STALE} button`).tap()]);
    await b.waitForSelector(STALE, { timeout: 60_000 });
    const s2 = await snap(b);
    assert(s2.net.joins === 0 && s2.update.protocolStale, `fresh page: joins ${s2.net.joins} stale ${s2.update.protocolStale}`);
    const mm1 = matchmakeB.length;
    await sleep(5000);
    assert(matchmakeB.length === mm1 && (await snap(b)).net.joins === 0, 'the fresh page tried again');
    notes.push('Reload (still routed): first join refused → screen again, 0 joins, no retry in 5 s');
    bumpWindow = false;
    await b.unroute('**/matchmake/**', handler);
    await b.reload();
    await waitSnap(b, connected, 'B joined unrouted', 120_000);
    assert((await b.locator(STALE).count()) === 0, 'screen after unrouted reload');
    notes.push(`unrouted reload joins normally; ${setAside.matchmake4xx} refused-matchmake console line(s) set aside`);
    return notes.join('; ');
  });

  await check('5. No pill on a first load or a reconnect to the same build; with every top-bar pill showing (update, clock, count, Snow play) the top bar is one row at the nine phone sizes: no pair overlapping, >= 8 px between them, clear of the wordmark, camera buttons, toast area, toasts and the readings prompt; the label shield covers the update pill; zero console errors', async () => {
    const notes = [...noPillEvidence];
    assert(noPillEvidence.length >= 3, `no-pill evidence incomplete: ${noPillEvidence.join(' | ')}`);
    // Winter with snow lying (Snow play's pill shows), the update pill (a differing build id), and on B the
    // readings prompt (its 5-minute wait shortened, as e2e:readings does) — every top-bar pill at once.
    const ja = await joinsOf(a);
    await redeploy({ BUILD_ID: 'other-build-3', ...SNOW_ENV });
    await rejoined(a, ja, 'A', 30_000);
    await b.goto(`${BASE}/?autojoin=1&perfPromptMs=1500&perfPromptCloseMs=600000`);
    await waitSnap(b, connected, 'B joined (snow)', 120_000);
    outage = false;
    await waitPill(b, true, 10_000, 'B other-build-3');
    await waitPill(a, true, 10_000, 'A other-build-3');
    await b.locator(SNOW).waitFor({ timeout: 15_000 });
    await sleep(700);
    if ((await b.locator(SNOW).getAttribute('aria-pressed')) !== 'true') await b.locator(SNOW).tap();
    await sleep(800);
    assert((await b.locator(SNOW).getAttribute('aria-pressed')) === 'true', 'Snow play did not switch on');
    // The prompt needs 300 rendered frames as well as the shortened play time.
    await b.locator('[data-testid=perf-prompt]').waitFor({ timeout: 90_000 });
    notes.push('Snow play on; the readings prompt showing');
    // Desktop A: the full pill, one row with the wordmark.
    const LA = await barLayout(a);
    const probA = barProblems(LA, 'A 1440x900', { compact: false });
    const sizes = [
      [360, 800],
      [390, 844],
      [393, 851],
      [412, 839],
      [412, 915],
      [800, 360],
      [844, 390],
      [863, 360],
      [915, 412],
    ];
    const rows = [];
    const problems = [...probA];
    const tokenA = await a.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
    const sidB = (await snap(b)).sessionId;
    const whisperer = await new Client(BASE.replace(/^http/, 'ws')).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token: tokenA });
    whisperer.onMessage('*', () => undefined);
    const withToast = [];
    const withPrompt = [];
    // Pass 1: the readings prompt up (a chat preview would make it wait, so no whispers yet). Pass 2: a live
    // whisper toast and chat preview at every size.
    for (const [pass, w, h] of ['prompt', 'toast'].flatMap((q) => sizes.map(([x, y]) => [q, x, y]))) {
      const tag = `${w}x${h}`;
      await b.setViewportSize({ width: w, height: h });
      if (pass === 'toast') {
        whisperer.send('whisper', { to: sidB, text: `Over here (${tag})` });
        await b.locator('[data-testid=toast]').first().waitFor({ timeout: 3000 }).catch(() => undefined);
      }
      await sleep(900);
      const L = await barLayout(b);
      if (pass === 'toast' && L.toasts.length) withToast.push(tag);
      if (pass === 'prompt' && L.prompt) withPrompt.push(tag);
      problems.push(...barProblems(L, `${tag} (${pass})`, { compact: true }));
      if (pass === 'prompt') rows.push(`${tag}: row ${L.items.map((i) => `${i.id} ${i.x}-${i.r}`).join(', ')} (y ${Math.min(...L.items.map((i) => i.y))}-${Math.max(...L.items.map((i) => i.b))}); nearest pair ${L.minPair.toFixed(1)} px; wordmark ${L.brand ? 'shown' : 'hidden'}; camera from ${L.cameraTop ?? '-'}; toast area from ${L.toastTop}; prompt ${L.prompt ? `${L.prompt.y}-${L.prompt.b}` : '-'}`);
      if (SHOTS) await b.screenshot({ path: path.join(SHOTS, `topbar-${tag}${pass === 'toast' ? '-toast' : ''}.jpg`), type: 'jpeg', quality: 70 });
    }
    await whisperer.leave().catch(() => undefined);
    for (const r of rows) log(r);
    assert(problems.length === 0, problems.slice(0, 8).join(' | '));
    assert(withToast.length === sizes.length, `a live toast was measured only at ${withToast.join(', ')}`);
    assert(withPrompt.length === sizes.length, `the readings prompt was measured only at ${withPrompt.join(', ')}`);
    if (SHOTS) await a.screenshot({ path: path.join(SHOTS, 'topbar-desktop-1440x900.jpg'), type: 'jpeg', quality: 70 });
    // The phone's "Unsent message · Reload anyway" at the narrowest size: the words show on the same one row (the
    // clock and count step aside until the answer), no reload; "Keep playing" puts everything back.
    await b.setViewportSize({ width: 360, height: 800 });
    await sleep(700);
    await b.evaluate(() => (window.__vrMarker = 2));
    await b.locator('[data-testid=nav-chat]').tap();
    await b.waitForSelector('[data-testid=chat-input]', { timeout: 10_000 });
    await b.locator('[data-testid=chat-input]').fill('unsent from the phone');
    await b.locator('[data-testid=chat-close]').tap();
    await waitSnap(b, (q) => q.ui?.chatOpen === false && q.update?.unsentChars > 0, 'B chat closed with a draft', 5000);
    await waitPill(b, true, 5000, 'B with a draft');
    await sleep(800);
    await b.locator(RELOAD).tap();
    await sleep(1000);
    assert((await b.evaluate(() => window.__vrMarker)) === 2, 'B reloaded with an unsent message');
    const C = await barLayout(b);
    const words = (await b.locator(RELOAD).textContent())?.trim();
    const cp = barProblems({ ...C, missing: C.missing.filter((m) => m !== 'clock' && m !== 'count') }, '360x800 (asking)', { compact: false }).filter((m) => !/accessible name|compact square|under the other pills/.test(m));
    assert(/^Unsent message · Reload anyway$/.test(words ?? ''), `B's words while asking: "${words}"`);
    assert(C.missing.includes('clock') && C.missing.includes('count'), `clock/count still showing while asking (${C.missing.join(',')})`);
    assert(cp.length === 0, cp.slice(0, 4).join(' | '));
    if (SHOTS) await b.screenshot({ path: path.join(SHOTS, 'topbar-360x800-asking.jpg'), type: 'jpeg', quality: 70 });
    await sleep(300);
    await b.locator(DISMISS).tap();
    await sleep(500);
    const D = await barLayout(b);
    assert(D.missing.length === 0 && barProblems(D, '360x800 (after Keep playing)', { compact: true }).length === 0, `after Keep playing: ${barProblems(D, '360x800', { compact: true }).join(' | ')} missing ${D.missing.join(',')}`);
    notes.push(`360x800 asking "Unsent message · Reload anyway": one row ${C.items.map((i) => `${i.id} ${i.x}-${i.r}`).join(', ')}, no reload; Keep playing → the compact row again`);
    await b.setViewportSize(devices['Pixel 7'].viewport);
    notes.push(`A 1440x900 full pill, one row; B at 9 sizes one row, every gap >= 8 px (smallest ${Math.min(...rows.map((r) => Number(/nearest pair ([\d.]+)/.exec(r)[1]))).toFixed(1)} px), clear of the wordmark, camera buttons, toast area and prompts; toasts live at ${withToast.length}/9, readings prompt at ${withPrompt.length}/9; shield covers the pill, no name label visible under it`);
    assert(pageErrors.length === 0, `console errors: ${pageErrors.slice(0, 5).join(' | ')}`);
    notes.push(`zero console errors (${setAside.refused} connection-refused lines during restarts and ${setAside.matchmake4xx} refused-matchmake lines in check 4 set aside)`);
    return notes.join('; ');
  });
} catch (err) {
  console.error('[update] fatal', err);
  results.push({ name: 'fatal', ok: false });
  out.add('fatal', false, String(err?.message ?? err));
} finally {
  await browser?.close().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
console.log(`[update] ${results.length - failed.length}/${results.length} passed${failed.length ? `; failed: ${failed.map((f) => f.name.split('.')[0]).join(', ')}` : ''}`);
process.exit(failed.length ? 1 : 0);
