#!/usr/bin/env node
/**
 * Cycle 08 (Brief PR) — phone readings: one opt-in performance reading, sent only on Send, kept on the
 * game's own server with nothing that identifies the player. Real browsers against the REAL production
 * build (client/src/ui/{perfReport.ts,PerfPrompt.tsx}, server/src/http/perfReadings.ts).
 *
 *   npm run build && npm run e2e:readings
 *
 * Spawns its own production server (scripts/lib/server.mjs; port $READINGS_PORT or 2710, fresh temp DATA_DIR)
 * with an ADMIN_TOKEN. Page A: desktop 1440x900. Page B: Pixel 7 emulation (touch). Both load
 * `?autojoin=1&gfx=test&perfPromptMs=20000&perfPromptCloseMs=600000` (the prompt's 5 minutes shortened to 20 s,
 * its 30 s auto-close lengthened so the layout check is not raced; the desktop gets the same parameters so
 * "never on desktop" is tested, not assumed).
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. Desktop: Settings → Send this reading → the preview lists every field with its value and the consent text
 *     verbatim, the chip-name box unticked; Send → "Thank you — reading sent."; the admin GET shows one reading,
 *     equal to the preview's values, without `gpu`
 *  2. Pixel 7: the prompt shows once (after 20 s of play and 300 frames); `offered:1:<ms>` is written when shown
 *  2b. At 800×360, 844×390, 863×360, 915×412, 360×800 and 393×851 the prompt's box contains no screen centre,
 *     meets neither the own character's screen box nor any control (joystick, jump / action buttons, camera
 *     buttons, bottom nav, chat peek, HUD chips; elementFromPoint at its buttons), its text is not clipped; a
 *     touch tap at the screen centre walks the character and leaves the prompt up (screenshot at each size)
 *  2c. Show me → `answered:<ms>` → the preview → tick the box → Send → the admin GET shows `gpu`; reload and play
 *     30 s more → no prompt. The desktop never prompted.
 *  3. A fourth reading from the desktop profile today → refused with the daily message (in the preview's status
 *     line); a forged oversized body → 413, a malformed body → 400, no session → 401; nothing stored for any of them
 *  4. Admin GET without the token → 401, with it → the summary; the stored JSON has no profile id, session, IP or
 *     user agent; DELETE wipes; second server start without ADMIN_TOKEN and with PERF_READINGS_ENABLED=0 → admin
 *     404, reading route 404, Settings shows no "Send this reading"
 *  5. Every request both pages made went to the game's own origin; zero console errors (planned restart excepted)
 *  6. (cycle 09, Brief LO) The second offer in a browser: a fresh Pixel 7 page with
 *     `?gfx=test&perfPromptMs=20000&perfPromptCloseMs=5000` (server restarted with readings on): the prompt
 *     shows (`offered:1`), is left unanswered and closes by itself; reload and play → offered once more
 *     (`offered:2`), left again; reload and play 60 s → never a third time; zero console errors
 *
 * Env: READINGS_PORT, READINGS_DATA_DIR, READINGS_CLIENT_DIST (or CLIENT_DIST: serve another client build),
 * READINGS_SHOTS (dir for screenshots), READINGS_VERBOSE=1, E2E_RESULT.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { PERF_READING_KEYS } from '@elsewhere/shared';
import { assert, query, sleep, snap, waitSnap } from './lib/browser.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { resultFile } from './lib/report.mjs';
import { createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');

const PORT = Number(process.env.READINGS_PORT ?? 2710);
const ADMIN_TOKEN = `readings-admin-${Math.random().toString(36).slice(2, 14)}`;
const DATA_DIR = process.env.READINGS_DATA_DIR ? path.resolve(process.env.READINGS_DATA_DIR) : tempDir('elsewhere-readings-');
const DIST = process.env.READINGS_CLIENT_DIST ?? process.env.CLIENT_DIST;
const SHOTS = process.env.READINGS_SHOTS ? path.resolve(process.env.READINGS_SHOTS) : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const baseEnv = { ADMIN_TOKEN, PERF_READINGS_ENABLED: '', ...(DIST ? { CLIENT_DIST: path.resolve(DIST) } : {}) };
const serverWith = (extra = {}) => createServer({ port: PORT, env: { ...baseEnv, ...extra }, dataDir: DATA_DIR, label: 'readings', verbose: !!process.env.READINGS_VERBOSE });
let server = serverWith();
const BASE = server.url;
const ORIGIN = new URL(BASE).origin;

const PREVIEW_TITLE = 'Send one performance reading?';
const PREVIEW_BODY =
  'This helps make Elsewhere run better on devices like yours. It sends the numbers below once, with nothing that says who you are. It is kept on the game’s own server for up to 90 days and read only by the people who run Elsewhere. Nothing is sent to anyone else.';
const PROMPT_TEXT = 'Help make Elsewhere smoother on phones like yours? Send one reading.';
const SENT_TEXT = 'Thank you — reading sent.';

const log = (...x) => console.log('[readings]', ...x);
const pageErrors = [];
const out = resultFile('readings', () => pageErrors);
const results = [];
let outage = false;
/** While a check makes a request it expects to be refused: Chrome logs the 4xx as a console error; only that is excused. */
let refusing = false;
const REFUSAL = /Failed to load resource: the server responded with a status of (400|401|404|413|429)\b/;
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  out.add(name, ok, detail);
  console.log(`[readings] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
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
    if (refusing && REFUSAL.test(text)) return;
    if (outage && /WebSocket|ERR_CONNECTION_REFUSED|Failed to load resource|Failed to fetch|net::|matchmake|\[net\]/i.test(text)) return;
    pageErrors.push(`${label} console.error: ${text}`);
  });
}
/** Every request a context makes (check 5). */
const requests = [];
function recordRequests(ctx, label) {
  ctx.on('request', (r) => requests.push({ label, url: r.url() }));
}

async function http(pathname, { method = 'GET', token, body, raw } = {}) {
  const res = await fetch(`${BASE}${pathname}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(raw !== undefined ? { body: raw } : body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, text: await res.text() };
}
async function adminGet() {
  const r = await http('/api/admin/perf?since=0&limit=2000', { token: ADMIN_TOKEN });
  assert(r.status === 200, `admin GET ${r.status} ${r.text.slice(0, 200)}`);
  return { ...JSON.parse(r.text), raw: r.text };
}
/** A request from inside the page (its own origin, its own session token). */
const inPage = (page, { body, raw, auth = true }) =>
  page.evaluate(
    async ([body, raw, auth]) => {
      const token = localStorage.getItem('elsewhere.session.v1');
      const res = await fetch('/api/perf-reading', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth && token ? { Authorization: `Bearer ${token}` } : {}) }, body: raw ?? JSON.stringify(body) });
      return { status: res.status, text: await res.text() };
    },
    [body ?? null, raw ?? null, auth],
  );
const identity = (page) =>
  page.evaluate(async () => {
    const token = localStorage.getItem('elsewhere.session.v1');
    const p = await (await fetch('/api/profile', { headers: { Authorization: `Bearer ${token}` } })).json();
    return { token, profileId: p.profile.profileId, name: p.profile.displayName ?? p.profile.name ?? '', ua: navigator.userAgent };
  });

const tap = (page, sel) => (page.__touch ? page.locator(sel).first().tap() : page.locator(sel).first().click());
async function openSettings(page) {
  const s = await snap(page);
  if (s?.ui?.panel !== 'settings') await tap(page, '[data-testid=nav-settings]');
  await page.waitForSelector('[data-testid=panel-settings]', { timeout: 15_000 });
  await page.locator('#set-display').scrollIntoViewIfNeeded();
}
/** The preview's rows: { key: data-value }. */
const previewFields = (page) => page.$$eval('[data-testid=perf-preview] [data-field]', (els) => Object.fromEntries(els.map((e) => [e.getAttribute('data-field'), e.getAttribute('data-value')])));
const text = async (page, sel) => ((await page.textContent(sel).catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
async function waitText(page, sel, want, timeout = 15_000) {
  const t0 = Date.now();
  let got = '';
  while (Date.now() - t0 < timeout) {
    got = await text(page, sel);
    if (got === want || (want instanceof RegExp && want.test(got))) return got;
    await sleep(200);
  }
  throw new Error(`${sel} reads "${got}", expected "${want}"`);
}
/** The preview lists every payload key (gpu only when ticked) with the value the reading holds. */
async function checkPreview(page, { gpu }) {
  await page.waitForSelector('[data-testid=perf-preview-fields]', { timeout: 15_000 });
  assert((await text(page, '[data-testid=perf-preview-title]')) === PREVIEW_TITLE, `title "${await text(page, '[data-testid=perf-preview-title]')}"`);
  assert((await text(page, '[data-testid=perf-preview-body]')) === PREVIEW_BODY, `body "${await text(page, '[data-testid=perf-preview-body]')}"`);
  const fields = await previewFields(page);
  const want = PERF_READING_KEYS.filter((k) => k !== 'gpu' || gpu);
  const missing = want.filter((k) => !(k in fields) || fields[k] === '' || fields[k] === 'undefined');
  assert(missing.length === 0, `preview misses ${missing.join(', ')}: ${JSON.stringify(fields)}`);
  assert(gpu || !('gpu' in fields), 'the chip name is listed while the box is unticked');
  return fields;
}
/** Stored values equal the preview's (numbers and booleans compared as text, as the preview carries them). */
function sameAsPreview(stored, fields) {
  const diffs = Object.entries(fields).filter(([k, v]) => String(stored[k]) !== v);
  assert(diffs.length === 0, `stored ≠ preview: ${diffs.map(([k, v]) => `${k} ${stored[k]} vs ${v}`).join('; ')}`);
}
const shot = async (page, name) => {
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => undefined);
};

/** The own character's screen box (feet projected, height from the drawn model), padded a little. */
async function characterBox(page) {
  const s = await snap(page);
  const feet = await query(page, 'worldToScreen', s.local.x, s.local.z);
  const tall = await query(page, 'localScreenHeight');
  assert(feet && tall && tall.px > 0, `no character on screen: ${JSON.stringify({ feet, tall })}`);
  const pad = 6;
  const w = tall.px * 0.8;
  return { x: feet.x - w / 2 - pad, y: feet.y - tall.px - pad, w: w + 2 * pad, h: tall.px + 2 * pad };
}

/**
 * Is the prompt clear of the screen centre, the own character (`char`) and every control (touch buttons, camera
 * buttons, joystick zone, bottom nav, chat peek, HUD chips), and does elementFromPoint at its buttons hit them?
 */
async function promptClear(page, char) {
  return page.evaluate((char) => {
    const box = (el) => {
      const b = el.getBoundingClientRect();
      return b.width && b.height ? { x: b.left, y: b.top, w: b.width, h: b.height } : null;
    };
    const r = (sel) => {
      const el = document.querySelector(sel);
      return el ? box(el) : null;
    };
    const meets = (p, o) => p.x < o.x + o.w && o.x < p.x + p.w && p.y < o.y + o.h && o.y < p.y + p.h;
    const p = r('[data-testid=perf-prompt]');
    if (!p) return { ok: false, why: 'no prompt' };
    const overlaps = [];
    const controls = [
      '[data-testid=joystick]',
      '[data-testid=touch-jump]',
      '[data-testid=touch-action]',
      '[data-testid=camera-buttons]',
      'nav.nav',
      '[data-testid=chat-peek]',
      '[data-testid=controls-hint]',
      '[data-testid=hud-status]',
      '.topbar > *',
    ];
    let measured = 0;
    for (const sel of controls) {
      for (const el of document.querySelectorAll(sel)) {
        const o = box(el);
        if (!o) continue;
        measured++;
        if (meets(p, o)) overlaps.push(sel);
      }
    }
    const cx = innerWidth / 2;
    const cy = innerHeight / 2;
    const centre = p.x <= cx && cx <= p.x + p.w && p.y <= cy && cy <= p.y + p.h;
    if (centre) overlaps.push('screen centre');
    if (char && meets(p, char)) overlaps.push('own character');
    const hits = [];
    for (const sel of ['[data-testid=perf-prompt-show]', '[data-testid=perf-prompt-no]']) {
      const b = r(sel);
      const el = b && document.elementFromPoint(b.x + b.w / 2, b.y + b.h / 2);
      hits.push({ sel, ok: !!el && !!el.closest(sel) });
    }
    // The controls are still reachable (not covered by the prompt).
    for (const sel of ['[data-testid=joystick]', 'nav.nav']) {
      const b = r(sel);
      if (!b) continue;
      const el = document.elementFromPoint(b.x + b.w / 2, b.y + b.h / 2);
      hits.push({ sel, ok: !!el && !el.closest('[data-testid=perf-prompt]') });
    }
    const inside = p.x >= 0 && p.y >= 0 && p.x + p.w <= innerWidth + 0.5 && p.y + p.h <= innerHeight + 0.5;
    return { ok: overlaps.length === 0 && hits.every((h) => h.ok) && inside, overlaps, hits, rect: p, inside, measured };
  }, char);
}

/** What a touch tap at (x, y) would do, by the page's own queries: what it picks, a closed roof, the ground. */
async function tapTarget(page, x, y) {
  const onCanvas = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName === 'CANVAS', [x, y]);
  const pick = await query(page, 'pick', x, y, 'touch');
  const roof = !!(await query(page, 'roofFromScreen', x, y));
  const ground = await query(page, 'groundFromScreen', x, y);
  const walkable = !!ground && !!(await query(page, 'isWalkable', ground.x, ground.z));
  return { onCanvas, pick, roof, ground, walkable };
}

/** Wait until the camera has stopped: the character idle and its feet still on screen (< 1 px) over three samples. */
async function cameraSettled(page, timeout = 8000) {
  const t0 = Date.now();
  let last = null;
  let still = 0;
  while (Date.now() - t0 < timeout) {
    const s = await snap(page);
    const p = await query(page, 'worldToScreen', s.local.x, s.local.z);
    const idle = !(s.local.speed > 0.01) && !/walk|run/i.test(s.local.anim ?? '');
    still = p && last && idle && Math.hypot(p.x - last.x, p.y - last.y) < 1 ? still + 1 : 0;
    if (still >= 2) return true;
    last = p;
    await sleep(200);
  }
  return false;
}

/** One touch tap on the world while the prompt shows: it is taken as a walk, the prompt stays, nothing opens. */
async function worldTap(page, x, y, { mustMove }) {
  const s0 = await snap(page);
  const taps0 = (s0.taps ?? []).length ? s0.taps[s0.taps.length - 1].at : -1;
  const before = await tapTarget(page, x, y);
  await page.touchscreen.tap(Math.round(x), Math.round(y));
  const t0 = Date.now();
  let s = s0;
  let walked = null;
  let moved = 0;
  while (Date.now() - t0 < 8000) {
    await sleep(150);
    s = await snap(page);
    walked ??= (s.taps ?? []).find((t) => t.at > taps0 && t.route === 'walk' && t.ok) ?? null;
    moved = Math.hypot(s.local.x - s0.local.x, s.local.z - s0.local.z);
    if (walked && (moved >= 0.5 || !mustMove)) break;
  }
  const at = `(${Math.round(x)}, ${Math.round(y)}) [before the tap: ${JSON.stringify(before)}]`;
  assert(walked, `the tap at ${at} was not taken as a walk: taps ${JSON.stringify(s.taps)}`);
  assert(moved >= 0.5 || !mustMove, `the tap at ${at} did not move the character: moved ${moved.toFixed(2)} m, anim ${s.local.anim}`);
  assert(s.ui?.panel == null, `the tap at ${at} opened ${s.ui?.panel}`);
  assert((await page.$('[data-testid=perf-prompt]')) !== null && s.perfReading.prompt === 'shown', `the prompt went away on a world tap: ${JSON.stringify(s.perfReading)}`);
  return moved;
}

/**
 * The camera keeps the character at the screen centre, so a tap exactly there is a walk order to where it
 * already stands: it must be taken (the walk route logs it as done), not swallowed by the prompt. A second tap
 * near the centre then has to move the character at least 0.5 m. Its point is chosen once the camera has
 * settled, by the page's own queries: on the canvas, picking nothing (no bench or other usable thing, no
 * player) at it and 12 px around it, under no closed roof, on walkable ground 1.5 m or more from the
 * character. (A fixed point beside the centre could land on a square bench: a tap there uses the bench, which
 * the walk log does not record.)
 */
async function centreTapWalks(page) {
  const vp = page.viewportSize();
  const cx = vp.width / 2;
  const cy = vp.height / 2;
  await cameraSettled(page);
  await worldTap(page, cx, cy, { mustMove: false });
  await cameraSettled(page);
  const s = await snap(page);
  const rejected = [];
  for (const r of [110, 80, 140, 60]) {
    for (let k = 0; k < 12; k++) {
      const a = (k * Math.PI) / 6;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r * 0.6;
      if (x < 8 || y < 8 || x > vp.width - 8 || y > vp.height - 8) continue;
      const t = await tapTarget(page, x, y);
      const far = t.ground ? Math.hypot(t.ground.x - s.local.x, t.ground.z - s.local.z) : 0;
      let why = !t.onCanvas ? 'not canvas' : t.pick ? `picks ${t.pick.kind} ${t.pick.id}` : t.roof ? 'roof' : !t.walkable ? 'not walkable' : far < 1.5 ? 'too near' : '';
      if (!why) {
        for (const [ox, oy] of [[12, 0], [-12, 0], [0, 12], [0, -12]]) {
          const n = await tapTarget(page, x + ox, y + oy);
          if (!n.onCanvas || n.pick || n.roof) {
            why = `beside ${n.pick ? `${n.pick.kind} ${n.pick.id}` : n.roof ? 'a roof' : 'the HUD'}`;
            break;
          }
        }
      }
      if (why) {
        rejected.push(why);
        continue;
      }
      const moved = await worldTap(page, x, y, { mustMove: true });
      return { moved, at: { x, y }, rejected };
    }
  }
  throw new Error(`no free walkable ground near the centre to tap: ${rejected.join('; ')}`);
}

const ready = (s) => s?.connection === 'connected' && s.local?.ready && (s.frame?.window ?? s.frame?.n ?? 0) > 0;
// The prompt closes by itself after 30 s unanswered; the layout check takes longer than that under load,
// so this run gives it 10 minutes (the auto-close itself is unit-tested in client/test/perfReport.test.ts).
const QUERY = '?autojoin=1&perfPromptMs=20000&perfPromptCloseMs=600000';
/** The six phone sizes QA named: four landscape, two portrait. */
const PHONE_SIZES = [
  [800, 360],
  [844, 390],
  [863, 360],
  [915, 412],
  [360, 800],
  [393, 851],
];
let browser;
let a;
let b;
let ctxA;
let ctxB;
const ids = {};
try {
  log(`server ${BASE}; data dir ${DATA_DIR}${DIST ? `; client ${DIST}` : ''}`);
  await server.start();
  browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, suite: 'readings' });
  const LOW_GFX = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
  ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  ctxB = await browser.newContext({ ...devices['Pixel 7'] });
  for (const ctx of [ctxA, ctxB]) await ctx.addInitScript(LOW_GFX);
  recordRequests(ctxA, 'A');
  recordRequests(ctxB, 'B');
  a = await ctxA.newPage();
  b = await ctxB.newPage();
  a.__touch = false;
  b.__touch = true;
  watch(a, 'A(desktop)');
  watch(b, 'B(phone)');
  await a.goto(`${BASE}/${QUERY}`);
  await b.goto(`${BASE}/${QUERY}`);
  await waitSnap(a, ready, 'A ready');
  await waitSnap(b, ready, 'B ready');
  ids.a = await identity(a);
  ids.b = await identity(b);

  await check('1. desktop: Settings → Send this reading → preview with every field and the consent text; Send unticked → one reading without gpu', async () => {
    const before = await adminGet();
    assert(before.readings.length === 0, `already ${before.readings.length} readings stored`);
    await openSettings(a);
    assert((await adminGet()).readings.length === 0, 'something was stored by opening Settings');
    await tap(a, '[data-testid=perf-send-open]');
    const fields = await checkPreview(a, { gpu: false });
    const box = await a.$('[data-testid=perf-include-gpu]');
    const label = box ? await text(a, '[data-testid=perf-include-gpu-label]') : '(no chip name given: box hidden)';
    if (box) {
      assert(!(await box.isChecked()), 'the chip-name box starts ticked');
      assert(/^Include my graphics chip name \(.+\)$/.test(label), `box label "${label}"`);
    }
    await shot(a, 'desktop-preview');
    assert((await adminGet()).readings.length === 0, 'something was stored before Send');
    await tap(a, '[data-testid=perf-preview-send]');
    await waitText(a, '[data-testid=perf-send-status]', SENT_TEXT);
    const after = await adminGet();
    assert(after.readings.length === 1, `${after.readings.length} readings stored`);
    const r = after.readings[0];
    assert(!('gpu' in r), `gpu stored without the tick: ${r.gpu}`);
    sameAsPreview(r, fields);
    assert(r.device === 'desktop' && typeof r.hour === 'number' && r.hour % 3_600_000 === 0 && typeof r.version === 'string', `stored ${JSON.stringify(r)}`);
    return `${Object.keys(fields).length} fields listed (${r.fps} fps, ${r.p95Ms} ms slow, ${r.calls} calls, tier ${r.tier}/${r.tierReason}, ${r.browser} ${r.browserMajor}, WebGL${r.webgl}); box: ${label}; stored hour ${new Date(r.hour).toISOString()}, version ${r.version}`;
  });

  let waited = 0;
  let shownState = null;
  await check('2. Pixel 7: the prompt shows once (offer 1 written when shown), one prompt, the agreed text', async () => {
    const t0 = Date.now();
    await b.waitForSelector('[data-testid=perf-prompt]', { timeout: 180_000 });
    waited = (Date.now() - t0) / 1000;
    const s = (await snap(b)).perfReading;
    shownState = s;
    assert(s.prompt === 'shown' && s.playedMs >= 20_000, `snapshot ${JSON.stringify(s)}`);
    assert((await text(b, '[data-testid=perf-prompt] .toast__text')) === PROMPT_TEXT, `prompt text "${await text(b, '[data-testid=perf-prompt] .toast__text')}"`);
    const key = await b.evaluate(() => localStorage.getItem('elsewhere.perfPrompt.v1'));
    assert(key && /^offered:1:\d+$/.test(key), `the offer was not written when shown: ${key}`);
    assert((await b.$$('[data-testid=perf-prompt]')).length === 1, 'more than one prompt');
    return `prompt after ${waited.toFixed(0)} s (played ${Math.round(s.playedMs / 1000)} s); key ${key.replace(/:\d+$/, ':<ms>')}`;
  });

  await check('2b. Pixel 7 at 800×360, 844×390, 863×360, 915×412, 360×800, 393×851: the prompt covers neither the screen centre nor the own character nor any control, its text is whole; a world tap at the centre walks', async () => {
    assert(shownState, 'no prompt (check 2)');
    const layouts = [];
    for (const [w, h] of PHONE_SIZES) {
      await b.setViewportSize({ width: w, height: h });
      await sleep(1200);
      const char = await characterBox(b);
      const c = await promptClear(b, char);
      await shot(b, `phone-prompt-${w}x${h}`);
      assert(c.ok, `${w}×${h}: ${JSON.stringify({ ...c, char })}`);
      assert(c.measured >= 5, `${w}×${h}: only ${c.measured} controls found to measure`);
      // The text is not clipped: its box holds all of it.
      const clip = await b.$eval('[data-testid=perf-prompt] .toast__text', (el) => ({ sw: el.scrollWidth, cw: el.clientWidth, sh: el.scrollHeight, ch: el.clientHeight }));
      assert(clip.sw <= clip.cw + 1 && clip.sh <= clip.ch + 1, `${w}×${h}: text clipped ${JSON.stringify(clip)}`);
      const walk = await centreTapWalks(b);
      const skipped = walk.rejected.filter((r) => /picks|beside|roof/.test(r));
      layouts.push(`${w}×${h} prompt ${Math.round(c.rect.x)},${Math.round(c.rect.y)} ${Math.round(c.rect.w)}×${Math.round(c.rect.h)} vs character ${Math.round(char.x)},${Math.round(char.y)} ${Math.round(char.w)}×${Math.round(char.h)}, centre tap taken; tap at (${Math.round(walk.at.x)}, ${Math.round(walk.at.y)}) walked ${walk.moved.toFixed(1)} m${skipped.length ? ` (skipped: ${skipped.join(', ')})` : ''}`);
    }
    const key = await b.evaluate(() => localStorage.getItem('elsewhere.perfPrompt.v1'));
    assert(/^offered:1:\d+$/.test(key ?? ''), `world taps changed the key: ${key}`);
    return layouts.join('; ');
  });

  await check('2c. Pixel 7: Show me → tick → Send stores gpu (answered); after a reload and 30 s, no prompt; desktop never prompted', async () => {
    assert(shownState, 'no prompt (check 2)');
    const s = shownState;
    await b.setViewportSize(devices['Pixel 7'].viewport);
    await sleep(800);
    const stored0 = (await adminGet()).readings.length;
    assert(stored0 === 1, `the prompt stored something: ${stored0}`);
    await tap(b, '[data-testid=perf-prompt-show]');
    const fields0 = await checkPreview(b, { gpu: false });
    const box = await b.$('[data-testid=perf-include-gpu]');
    assert(box, 'no chip-name box on the phone (the browser gave no renderer string)');
    assert(!(await box.isChecked()), 'the box starts ticked');
    await tap(b, '[data-testid=perf-include-gpu]');
    const fields = await checkPreview(b, { gpu: true });
    assert(fields.gpu && fields.gpu.length <= 120, `gpu row ${fields.gpu}`);
    for (const k of Object.keys(fields0)) assert(fields0[k] === fields[k], `${k} changed when ticking`);
    await shot(b, 'phone-preview-ticked');
    assert((await b.$('[data-testid=perf-prompt]')) === null, 'the prompt is still up after Show me');
    const answered = await b.evaluate(() => localStorage.getItem('elsewhere.perfPrompt.v1'));
    assert(/^answered:\d+$/.test(answered ?? ''), `Show me did not record an answer: ${answered}`);
    await tap(b, '[data-testid=perf-preview-send]');
    await waitText(b, '[data-testid=perf-send-status]', SENT_TEXT);
    const list = await adminGet();
    assert(list.readings.length === 2, `${list.readings.length} readings`);
    const r = list.readings[0];
    assert(r.device === 'phone' && r.gpu === fields.gpu, `stored ${JSON.stringify(r)}`);
    sameAsPreview(r, fields);
    // Reload and play 30 s more: never again in this browser.
    await b.reload();
    await waitSnap(b, ready, 'B ready after reload');
    const t1 = Date.now();
    while (Date.now() - t1 < 30_000) {
      assert((await b.$('[data-testid=perf-prompt]')) === null, 'the prompt showed again after the reload');
      await sleep(1000);
    }
    const s2 = (await snap(b)).perfReading;
    assert(s2.prompt === 'none' && !s2.due, `after reload ${JSON.stringify(s2)}`);
    // The desktop has played well past 20 s with the same parameter: never prompted, key never written.
    const sa = (await snap(a)).perfReading;
    const akey = await a.evaluate(() => localStorage.getItem('elsewhere.perfPrompt.v1'));
    assert(sa.prompt === 'none' && akey === null && (await a.$('[data-testid=perf-prompt]')) === null, `desktop prompt state ${JSON.stringify(sa)}, key ${akey}`);
    return `prompt after ${waited.toFixed(0)} s (played ${Math.round(s.playedMs / 1000)} s); stored gpu "${r.gpu}"; ${r.fps} fps on ${r.tier}/${r.tierReason}; no prompt in 30 s after reload (played ${Math.round(s2.playedMs / 1000)} s); desktop played ${Math.round(sa.playedMs / 1000)} s, never prompted`;
  });

  await check('3. a fourth reading from one profile today is refused with the daily message; 413 / 400 / 401; nothing stored for any', async () => {
    // A's profile has sent one; two more through the UI, then the fourth.
    for (let i = 0; i < 2; i++) {
      await tap(a, '[data-testid=perf-send-open]');
      await checkPreview(a, { gpu: false });
      await tap(a, '[data-testid=perf-preview-send]');
      await waitText(a, '[data-testid=perf-send-status]', SENT_TEXT);
    }
    const n3 = (await adminGet()).readings.length;
    assert(n3 === 4, `${n3} stored after A's third`);
    await tap(a, '[data-testid=perf-send-open]');
    await checkPreview(a, { gpu: false });
    refusing = true;
    await tap(a, '[data-testid=perf-preview-send]');
    const msg = await waitText(a, '[data-testid=perf-send-status]', /three readings today/);
    const valid = (await adminGet()).readings[0];
    const reading = Object.fromEntries(Object.entries(valid).filter(([k]) => k !== 'hour' && k !== 'version'));
    // B's profile has one left: use it for the refusals (a cap must not hide them).
    const big = await inPage(b, { body: { ...reading, gpu: 'x'.repeat(4000) } });
    const huge = await inPage(b, { raw: JSON.stringify({ ...reading, pad: 'y'.repeat(40_000) }) });
    const malformed = await inPage(b, { raw: '{"v":1,"fps":' });
    const wrong = await inPage(b, { body: { ...reading, fps: 'fast' } });
    const anon = await inPage(b, { body: reading, auth: false });
    const anonNode = await http('/api/perf-reading', { method: 'POST', body: reading });
    assert(big.status === 413 && huge.status === 413, `oversized → ${big.status} / ${huge.status}`);
    assert(malformed.status === 400 && wrong.status === 400, `malformed → ${malformed.status}, wrong type → ${wrong.status}`);
    assert(anon.status === 401 && anonNode.status === 401, `no session → ${anon.status} / ${anonNode.status}`);
    await sleep(500);
    refusing = false;
    const n = (await adminGet()).readings.length;
    assert(n === 4, `${n} stored (expected 4)`);
    await a.keyboard.press('Escape').catch(() => undefined);
    return `A's fourth: "${msg}"; 4 KB body → ${big.status}, 40 KB → ${huge.status}, malformed → ${malformed.status}, wrong type → ${wrong.status}, no session → ${anon.status}; still ${n} stored`;
  });

  let checkFive = null;
  await check('4. admin: no token → 401, token → summary; stored JSON holds no profile id, session, IP or UA; DELETE wipes; without ADMIN_TOKEN → 404; PERF_READINGS_ENABLED=0 → route 404, no button', async () => {
    const none = await http('/api/admin/perf');
    const wrong = await http('/api/admin/perf', { token: 'not-the-admin-token-000000' });
    assert(none.status === 401 && wrong.status === 401, `no token → ${none.status}, wrong → ${wrong.status}`);
    const list = await adminGet();
    const sum = list.summary;
    assert(sum.count === 4 && sum.groups.length >= 2, `summary ${JSON.stringify(sum)}`);
    const secrets = [ids.a.profileId, ids.b.profileId, ids.a.token, ids.b.token, ids.a.ua, ids.b.ua, '127.0.0.1', '::1', '::ffff:'];
    const leaked = secrets.filter((s) => s && list.raw.includes(s));
    assert(leaked.length === 0, `stored JSON contains ${leaked.map((s) => s.slice(0, 24)).join(', ')}`);
    const allowed = new Set([...PERF_READING_KEYS, 'hour', 'version']);
    const extra = list.readings.flatMap((r) => Object.keys(r).filter((k) => !allowed.has(k)));
    assert(extra.length === 0, `stored keys outside the payload: ${extra.join(', ')}`);
    const del = await http('/api/admin/perf', { method: 'DELETE', token: ADMIN_TOKEN });
    assert(del.status === 200 && JSON.parse(del.text).removed === 4, `DELETE → ${del.status} ${del.text}`);
    assert((await adminGet()).readings.length === 0, 'DELETE left readings');
    const groups = sum.groups.map((g) => `${g.device}/${g.tier}/${g.browser}: ${g.count}, median ${g.medianFps} fps, p95 ${g.medianP95Ms} ms, ${g.medianCalls} calls`).join('; ');

    // Check 5's evidence is taken here, before the planned restart.
    checkFive = { requests: [...requests], errors: [...pageErrors] };

    // Second server start: no ADMIN_TOKEN, readings switched off.
    outage = true;
    refusing = true; // the page asks GET /api/perf-reading and is answered 404 (readings off)
    await server.stop();
    server = serverWith({ ADMIN_TOKEN: '', PERF_READINGS_ENABLED: '0' });
    await server.start();
    const adm = await http('/api/admin/perf', { token: ADMIN_TOKEN });
    const post = await http('/api/perf-reading', { method: 'POST', token: ids.a.token, body: { v: 1 } });
    await a.reload();
    await waitSnap(a, ready, 'A ready after the restart');
    outage = false;
    await openSettings(a);
    await a.waitForSelector('[data-testid=perf-line]');
    await sleep(1500);
    const button = await a.$('[data-testid=perf-send-open]');
    refusing = false;
    assert(adm.status === 404 && post.status === 404, `without ADMIN_TOKEN admin → ${adm.status}; readings off → ${post.status}`);
    assert(button === null, 'Settings still shows Send this reading with readings off');
    return `summary ${groups}; ${secrets.length} identifying strings absent; DELETE removed 4; second start: admin → ${adm.status}, reading → ${post.status}, no button`;
  });

  await check('5. every request both pages made went to the game\'s own origin; zero console errors', async () => {
    const ev = checkFive ?? { requests, errors: pageErrors };
    const all = [...ev.requests, ...requests.slice(ev.requests.length)];
    const foreign = all.filter((r) => !r.url.startsWith(`${ORIGIN}/`) && !r.url.startsWith('data:') && !r.url.startsWith('blob:'));
    const wsOk = (u) => u.startsWith(ORIGIN.replace(/^http/, 'ws'));
    const bad = foreign.filter((r) => !wsOk(r.url));
    assert(bad.length === 0, `requests elsewhere: ${bad.slice(0, 5).map((r) => `${r.label} ${r.url}`).join(' | ')}`);
    assert(pageErrors.length === 0, `console / page errors: ${pageErrors.slice(0, 5).join(' | ')}`);
    const perfPosts = all.filter((r) => r.url.includes('/api/perf-reading')).length;
    return `${all.length} requests (A ${all.filter((r) => r.label === 'A').length}, B ${all.filter((r) => r.label === 'B').length}), all to ${ORIGIN}; ${perfPosts} to /api/perf-reading; 0 console errors`;
  });

  // Brief LO (cycle 09): the second offer, seen in a browser across visits.
  await check('6. Pixel 7, ?gfx=test&perfPromptMs=20000&perfPromptCloseMs=5000: the prompt shows, is left unanswered and closes by itself; reload and play → offered once more, left again; reload and play 60 s → never a third time', async () => {
    // Readings back on (check 4 left the server with them off); A and B are done, so they go first.
    await ctxA.close().catch(() => undefined);
    await ctxB.close().catch(() => undefined);
    outage = true;
    await server.stop();
    server = serverWith();
    await server.start();
    outage = false;
    const ctx = await browser.newContext({ ...devices['Pixel 7'] });
    await ctx.addInitScript(`try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`);
    const c = await ctx.newPage();
    c.__touch = true;
    const errs0 = pageErrors.length;
    watch(c, 'C(phone)');
    const url = `${BASE}/?autojoin=1&gfx=test&perfPromptMs=20000&perfPromptCloseMs=5000`;
    const key = () => c.evaluate(() => localStorage.getItem('elsewhere.perfPrompt.v1'));
    const visits = [];
    /** One visit that offers: the prompt shows (offer n written), nobody answers, it closes by itself. */
    const offered = async (n) => {
      await waitSnap(c, ready, `C ready (visit ${visits.length + 1})`);
      const t0 = Date.now();
      await c.waitForSelector('[data-testid=perf-prompt]', { timeout: 180_000 });
      const shownAfter = (Date.now() - t0) / 1000;
      const k = await key();
      assert(new RegExp(`^offered:${n}:\\d+$`).test(k ?? ''), `visit ${visits.length + 1}: key ${k} (want offered:${n})`);
      const s1 = (await snap(c)).perfReading;
      assert(s1.prompt === 'shown', `visit ${visits.length + 1}: ${JSON.stringify(s1)}`);
      // Left unanswered: it closes by itself after ~5 s.
      const t1 = Date.now();
      await c.waitForSelector('[data-testid=perf-prompt]', { state: 'detached', timeout: 30_000 });
      const closedAfter = (Date.now() - t1) / 1000;
      const s2 = (await snap(c)).perfReading;
      assert(s2.prompt === 'expired', `visit ${visits.length + 1}: after closing ${JSON.stringify(s2)}`);
      assert((await key()) === k, `visit ${visits.length + 1}: closing by itself changed the key: ${await key()}`);
      visits.push(`visit ${visits.length + 1}: shown after ${shownAfter.toFixed(0)} s (played ${Math.round(s1.playedMs / 1000)} s), key offered:${n}, closed by itself after ${closedAfter.toFixed(1)} s (${s2.prompt})`);
    };
    await c.goto(url);
    await offered(1);
    await c.reload();
    await offered(2);
    await c.reload();
    await waitSnap(c, ready, 'C ready (visit 3)');
    const t2 = Date.now();
    let playing = 0;
    while (Date.now() - t2 < 60_000) {
      assert((await c.$('[data-testid=perf-prompt]')) === null, `a third offer after ${((Date.now() - t2) / 1000).toFixed(0)} s`);
      const s = await snap(c);
      if (s?.ui?.phase === 'playing' && s.connection === 'connected') playing++;
      await sleep(1000);
    }
    const s3 = (await snap(c)).perfReading;
    const k3 = await key();
    assert(s3.prompt === 'none' && !s3.due, `visit 3: ${JSON.stringify(s3)}`);
    assert(/^offered:2:\d+$/.test(k3 ?? ''), `visit 3: key ${k3}`);
    assert(playing >= 50, `visit 3: playing (connected) in only ${playing} of ~60 one-second looks`);
    await ctx.close().catch(() => undefined);
    const errs = pageErrors.slice(errs0);
    assert(errs.length === 0, `console errors: ${errs.slice(0, 5).join(' | ')}`);
    visits.push(`visit 3: 60 s of play (playing and connected at ${playing} one-second looks), no prompt (state ${s3.prompt}, key offered:2)`);
    return `${visits.join('; ')}; 0 console errors`;
  });
} catch (err) {
  record('script', false, String(err?.stack ?? err));
} finally {
  await browser?.close().catch(() => undefined);
  await server.stop();
}

const failed = results.filter((r) => !r.ok);
console.log(`[readings] ${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
