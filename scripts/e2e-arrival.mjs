#!/usr/bin/env node
/**
 * A warmer arrival on phones (cycle 08, Brief AR), end to end against the REAL production build.
 *
 *   npm run build && npm run e2e:arrival
 *
 * Spawns its own production server (scripts/lib/server.mjs; port $ARRIVAL_PORT or 2712, a fresh temp
 * DATA_DIR, an ADMIN_TOKEN, BUILD_RANGE=400, GATHERING_MIN_PROFILE_AGE_MINUTES=0, GATHERING_LEAD_MINUTES=1,
 * GATHERING_DURATION_MINUTES=2). Low graphics. Pages, in the order they arrive:
 *   Q  Pixel 7, a new guest, the first and only visitor of a fresh server;
 *   D  desktop 1440x900, a registered account (REST register, its token), New York time;
 *   G  Pixel 7, a new guest, Tokyo time;
 *   P  Pixel 7, a new guest (checks 1, 2 and 4).
 * The card's aggregates are cached for 60 s on the server, so P arrives more than 60 s after the last
 * card any other page fetched: its numbers are then the server's real values at request time.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. Pixel 7 new guest (P): the four hint lines exactly; the card's visitors and online numbers equal the
 *     server's (the admin players route for "here now"; for "visitors in the last day" the count of the
 *     profiles this test made on this fresh server, every one seen today). Brief PL (cycle 12): then a second,
 *     fresh Pixel 7 page O goes through the real onboarding as a guest (no `?autojoin`), its first
 *     `POST /api/session/guest` answered 429 with `Retry-After: 2` by a Playwright route (once): after
 *     "enter-world" the entering step reads the busy line within 3 s, then O enters the world and the line is
 *     gone; no console error on O other than the routed 429
 *  2. Hint and card at 390x844 and 844x390 with a whisper toast and chat preview showing: inside the
 *     screen, overlapping none of the joystick, the action button (showing, or its fixed slot), the jump
 *     button, the camera buttons, the toasts, the chat preview and the bottom nav; elementFromPoint at the
 *     centre of each of those is still that control and at the card's centre is the card; gone after the
 *     first walk (tap-to-move). The hint closes by itself after 16 s, less than an emulated phone on a
 *     busy machine needs for checks 1-2, so the suite holds it open (debug query `holdControlsHint`, which
 *     only cancels that timer) as soon as the hint's timers exist; the walk then ends it as for a player
 *  3. Fresh server (Q): "Quiet today. You might be the first."; D (desktop) shows the card under the
 *     desktop hint; after D posts a gathering through What's on, G's card has the next-gathering line in
 *     Tokyo time, exactly
 *  4. The guest P places a first piece → the keep-place note is asked for and shows once after Done (a
 *     second piece adds none); "Make an account" opens Settings with the Create account button in view and focused; the registered page D
 *     places a piece and never sees it
 *  5. /api/today without a session or with a bad one → 401; the JSON keys are exactly the five; a burst is
 *     rate-limited (429); zero console errors on every page
 *
 * Env: ARRIVAL_PORT, ARRIVAL_SHOTS (screenshot dir; default none), ARRIVAL_CLIENT_DIST or CLIENT_DIST
 * (serve another client build; the static server refuses paths containing `.claude`), ARRIVAL_VERBOSE=1,
 * E2E_RESULT.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { CONFIG, PIECES, ROOM_NAME, TODAY_KEYS } from '@elsewhere/shared';
import { assert, choosePiece, closeBuild, openBuild, placeHere, press, query, sleep, snap, waitSnap } from './lib/browser.mjs';
import { hop } from './lib/phone.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { ROOT, createServer } from './lib/server.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.ARRIVAL_PORT ?? 2712);
const SHOTS = shotsDir(process.env.ARRIVAL_SHOTS, null, ROOT);
const VERBOSE = !!process.env.ARRIVAL_VERBOSE;
const ADMIN = randomBytes(18).toString('hex');
const DIST = process.env.ARRIVAL_CLIENT_DIST ?? process.env.CLIENT_DIST;
const clientEnv = DIST ? { CLIENT_DIST: path.resolve(DIST) } : {};
const log = (...x) => console.log('[arrival]', ...x);
const MIN = 60_000;
const STEP = 5 * MIN;
const QUIET = 'Quiet today. You might be the first.';
const HINT_LINES = ['Tap the ground to walk', 'Tap a thing or a person to use it', 'Double-tap or tap ⤒ to jump', 'Pinch to zoom'];
/** Open meadow west of the Town Square (the festive-build suite's spots): where P and D build. */
const STAND_P = { x: -13, z: 7.5 };
const CRATE_1 = { x: -14.5, z: 5.5 };
const CRATE_2 = { x: -14.5, z: 4.5 };
const STAND_D = { x: -16.5, z: 5.5 };
const WALL_D = { x: -17, z: 2 };

delete process.env.MODERATOR_PROFILES;
const server = createServer({
  port: PORT,
  label: 'arrival',
  verbose: VERBOSE,
  tmpPrefix: 'elsewhere-arrival-',
  logPrefix: '[arrival] server: ',
  env: {
    ...clientEnv,
    ADMIN_TOKEN: ADMIN,
    BUILD_RANGE: '400',
    BUILD_RATE_CAPACITY: '1000',
    BUILD_RATE_PER_SECOND: '1000',
    GATHERING_MIN_PROFILE_AGE_MINUTES: '0',
    GATHERING_LEAD_MINUTES: '1',
    GATHERING_DURATION_MINUTES: '2',
    GATHERINGS_ENABLED: '1',
  },
});
const BASE = server.url;

const results = [];
const pageErrors = [];
const out = resultFile('arrival', () => pageErrors);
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
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label}: pageerror ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(`${label}: ${m.text()}`);
  });
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => undefined);
}
const LOW = `try { if (!localStorage.getItem('elsewhere.settings.v1')) localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
const ready = (s) => s?.local?.ready && s.navReady && s.build?.synced && s.gatherings?.synced;

async function http(p, { method = 'GET', token, body } = {}) {
  const r = await fetch(`${BASE}${p}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}
const adminPlayers = async () => {
  const r = await http('/api/admin/players', { token: ADMIN });
  assert(r.status === 200, `admin players ${r.status}`);
  return r.body.players;
};
/** The profile behind a page's own saved session (REST, its own token). */
async function profileOf(page) {
  const token = await page.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
  assert(token, 'no saved session token');
  const r = await http('/api/profile', { token });
  assert(r.status === 200, `profile ${r.status}`);
  return { token, id: r.body.profile.profileId, kind: r.body.profile.kind };
}

/** The page's card once its request answered: lines (DOM) and the response (debug section). */
async function cardOf(page, timeout = 20_000) {
  try {
    await page.waitForSelector('[data-testid=today-card]', { timeout });
  } catch (err) {
    const s = await snap(page).catch(() => null);
    throw new Error(`no card: hint ${JSON.stringify(s?.controlsHint)} today ${JSON.stringify(s?.today)} local ${JSON.stringify(s?.local)} (${String(err?.message ?? err).split('\n')[0]})`);
  }
  const t = (await snap(page)).today;
  assert(t?.status === 'ok', `today status ${JSON.stringify(t)}`);
  const lines = await page.$$eval('[data-testid=today-card] li', (els) => els.map((e) => ({ key: e.getAttribute('data-line'), text: e.textContent })));
  return { data: t.data, lines, seenAt: Date.now() };
}
/**
 * Open the game on a page and hold its first-visit hint past its 16 s (checks 1-3 read it, check 2 then
 * ends it by walking): held as soon as the hint's timers exist, since a busy emulated page can reach 16 s
 * before the card renders. The hold only cancels that timer.
 */
async function arrive(page) {
  await page.goto(`${BASE}/?autojoin=1`);
  let held = false;
  for (const t0 = Date.now(); !held && Date.now() - t0 < 120_000; ) {
    held = !!(await query(page, 'holdControlsHint').catch(() => false));
    if (!held) await sleep(200);
  }
  assert(held, 'the hint was gone before it could be held');
}

let lastCardAt = 0;
const noteCard = (c) => {
  lastCardAt = Math.max(lastCardAt, c.seenAt);
  return c;
};

/** A protocol session on an existing token (the page's own profile): whispers. */
async function protocolClient(token) {
  const room = await new Client(BASE.replace(/^http/, 'ws')).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token });
  room.onMessage('*', () => undefined);
  return { whisper: (to, text) => room.send('whisper', { to, text }), leave: () => room.leave().catch(() => undefined) };
}

async function openWhatsOn(page) {
  for (let i = 0; i < 3 && !(await page.$('[data-testid=panel-gazette]')); i++) {
    await press(page, '[data-testid=nav-gazette]');
    await page.waitForSelector('[data-testid=panel-gazette]', { state: 'attached', timeout: 30_000 }).catch(() => undefined);
  }
  await page.waitForSelector('[data-testid=panel-gazette]', { state: 'attached', timeout: 5_000 });
  await press(page, '[data-testid=panel-gazette] [role=radio]:has-text("What")');
  await page.waitForSelector('[data-testid=whatson]', { state: 'attached', timeout: 30_000 });
}
async function closeSheets(page) {
  for (let i = 0; i < 3 && (await page.$('[data-testid=sheet-close]')); i++) {
    await press(page, '[data-testid=sheet-close] >> nth=0').catch(() => undefined);
    await sleep(250);
  }
}
/** "Today, 20:00" etc. as the page's formatWhen writes it for `timeZone` (en-GB). */
function formatWhen(ms, nowMs, timeZone) {
  const day = (t) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
  const time = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
  if (day(ms) === day(nowMs)) return `Today, ${time}`;
  if (day(ms) === day(nowMs + 24 * 60 * MIN)) return `Tomorrow, ${time}`;
  return `${new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(ms))}, ${time}`;
}

/** The hint, the card and every control's rect; who is on top at each centre. */
async function geometry(page) {
  return page.evaluate(() => {
    const rect = (el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width < 1 || r.height < 1 || cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) return null;
      return { x: r.left, y: r.top, r: r.right, b: r.bottom };
    };
    const hintEl = document.querySelector('[data-testid=controls-hint]');
    const cardEl = document.querySelector('[data-testid=today-card]');
    const groups = {
      joystick: '[data-testid=joystick]',
      action: '[data-testid=touch-action]',
      jump: '[data-testid=touch-jump]',
      camera: '[data-testid=camera-buttons] > *',
      toasts: '.toasts > .toast',
      chatPeek: '[data-testid=chat-peek]',
      nav: 'nav.nav',
    };
    const found = {};
    const centreHits = [];
    for (const [k, sel] of Object.entries(groups)) {
      found[k] = [];
      for (const el of document.querySelectorAll(sel)) {
        const q = rect(el);
        if (!q) continue;
        found[k].push(q);
        const top = document.elementFromPoint((q.x + q.r) / 2, (q.y + q.b) / 2);
        if (top && hintEl?.contains(top)) centreHits.push(`${k} centre is under the hint`);
      }
    }
    const hint = hintEl ? rect(hintEl) : null;
    const card = cardEl ? rect(cardEl) : null;
    let cardTop = null;
    if (card) {
      const top = document.elementFromPoint((card.x + card.r) / 2, (card.y + card.b) / 2);
      cardTop = top && cardEl.contains(top) ? 'card' : `${top?.tagName}.${top?.className}`;
    }
    return { W: innerWidth, H: innerHeight, hint, card, cardTop, found, centreHits };
  });
}
const overlaps = (p, q) => Math.min(p.r, q.r) - Math.max(p.x, q.x) > 0 && Math.min(p.b, q.b) - Math.max(p.y, q.y) > 0;
/** The action button's fixed slot, from the jump button's (TouchControls.tsx): below it (portrait) or right of it (landscape). */
function actionSlot(jump, landscape) {
  return landscape ? { x: jump.r + 12, r: jump.r + 12 + 96, y: jump.y - 20, b: jump.b + 20 } : { x: jump.x - 20, r: jump.r + 20, y: jump.b + 12, b: jump.b + 12 + 96 };
}

const BUSY_TEXT = 'Lots of people are arriving from your network — you’ll be in shortly.';
const ENTERING_TEXT = 'Stepping into the Town Square…';
/**
 * Brief PL (cycle 12): a fresh Pixel 7 page goes through the real onboarding as a guest (the steps of
 * e2e-blank.mjs, copied), its first guest-session request answered 429 with `Retry-After: 2` by a route (once).
 * Returns a summary; throws on a failure.
 */
async function busyArrival() {
  const T = 30_000;
  const x = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, locale: 'en-GB', timezoneId: 'Europe/London' });
  await x.addInitScript(LOW);
  const o = await x.newPage();
  o.__touch = true;
  pages.O = o;
  // Its own console watch: the routed 429 (once) is the one expected error line.
  let routed429 = 0;
  o.on('pageerror', (e) => pageErrors.push(`O(phone): pageerror ${e.message}`));
  o.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (routed429 === 1 && /status of 429/.test(m.text())) {
      routed429 = 2;
      return;
    }
    pageErrors.push(`O(phone): ${m.text()}`);
  });
  try {
    await o.route('**/api/session/guest', async (route) => {
      if (routed429 === 0 && route.request().method() === 'POST') {
        routed429 = 1;
        await route.fulfill({ status: 429, headers: { 'content-type': 'application/json', 'retry-after': '2' }, body: JSON.stringify({ error: { code: 'rate_limited', message: 'too many new guests from this address; try again in 2 s' } }) });
        return;
      }
      await route.continue();
    });
    const tap = (sel) => o.locator(sel).first().tap();
    // Intro → "Enter as a guest" → the avatar maker (the title sequence advances by itself).
    await o.goto(BASE);
    await o.waitForSelector('[data-testid=intro]', { timeout: T });
    await o.waitForSelector('[data-testid=enter-guest]', { timeout: T });
    await tap('[data-testid=enter-guest]');
    await o.waitForSelector('[data-testid=customize]', { timeout: T });
    // Avatar maker → name → enter.
    await tap('[data-testid=customize-save]');
    await o.waitForSelector('[data-testid=name-step]', { timeout: T });
    await o.fill('[data-testid=name-input]', 'Ola');
    await tap('[data-testid=enter-world]');
    const t0 = Date.now();
    // The entering step's line, every 50 ms, until the page is in the world.
    const seen = [];
    let busyAt = null;
    let shotTaken = false;
    let inAt = null;
    while (Date.now() - t0 < 120_000) {
      const text = await o.evaluate(() => document.querySelector('[data-testid=entering-text]')?.textContent ?? null);
      if (text !== (seen.at(-1)?.text ?? undefined)) seen.push({ ms: Date.now() - t0, text });
      if (text === BUSY_TEXT && busyAt === null) busyAt = Date.now() - t0;
      if (text === BUSY_TEXT && !shotTaken) {
        shotTaken = true;
        await shot(o, 'arrival-busy-entering');
      }
      const s = await snap(o).catch(() => null);
      if (s?.connection === 'connected' && s.local?.ready) {
        inAt = Date.now() - t0;
        break;
      }
      await sleep(50);
    }
    log(`O's entering line: ${JSON.stringify(seen)}`);
    assert(routed429 >= 1, 'the guest-session request was never routed');
    assert(busyAt !== null && busyAt <= 3000, `the busy line ${busyAt === null ? 'never showed' : `showed after ${busyAt} ms`} (lines ${JSON.stringify(seen)})`);
    assert(inAt !== null, `O never entered the world (lines ${JSON.stringify(seen)})`);
    await o.waitForSelector('[data-testid=hud]', { timeout: T });
    await sleep(500);
    const after = await o.evaluate(() => ({ entering: !!document.querySelector('[data-testid=entering]'), text: document.body.innerText }));
    assert(!after.entering && !after.text.includes(BUSY_TEXT), `the busy line stayed after entering (entering step ${after.entering})`);
    assert(seen.every((l) => l.text === null || l.text === BUSY_TEXT || l.text === ENTERING_TEXT), `an unexpected entering line ${JSON.stringify(seen)}`);
    known.add((await profileOf(o)).id);
    const busyFor = seen.find((l) => l.ms > busyAt && l.text !== BUSY_TEXT)?.ms;
    return `O (onboarding, guest-session 429 routed once, Retry-After 2): busy line ${busyAt} ms after "enter-world", shown until ${busyFor ?? inAt} ms, in the world at ${inAt} ms, line gone (lines ${seen.map((l) => `${l.ms} ms ${l.text === BUSY_TEXT ? 'busy' : l.text === ENTERING_TEXT ? 'stepping' : 'none'}`).join(', ')})`;
  } finally {
    delete pages.O;
    await x.close().catch(() => undefined);
  }
}

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
let browser = null;
const known = new Set(); // every profile this test made (all seen today)
const cleanup = [];
let q;
let d;
let g;
let p;
let qTok = '';
let dAcct = null;
let registeredNoNote = null;
let whisperer = null;

try {
  await server.start();
  log(`server ${BASE}; data dir ${server.dataDir}${clientEnv.CLIENT_DIST ? `; client ${clientEnv.CLIENT_DIST}` : ''}`);
  browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'arrival' });
  const ctx = async (opts, label, tz, token) => {
    const x = await browser.newContext({ ...opts, locale: 'en-GB', timezoneId: tz });
    await x.addInitScript(LOW);
    if (token) await x.addInitScript(`try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(token)}); } catch {}`);
    const page = await x.newPage();
    watch(page, label);
    cleanup.push(() => x.close());
    return page;
  };

  // --- 3. A fresh server: the first visitor's quiet day; the desktop card; a gathering in Tokyo time.
  await check('3. Fresh server: "Quiet today. You might be the first."; the desktop card; after a gathering is posted by another page, the next-gathering line in local time', async () => {
    q = await ctx({ ...devices['Pixel 7'] }, 'Q(phone)', 'Europe/Berlin');
    q.__touch = true;
    pages.Q = q;
    await arrive(q);
    const qc = noteCard(await cardOf(q, 120_000));
    await waitSnap(q, ready, 'Q joined', 120_000);
    const qp = await profileOf(q);
    qTok = qp.token;
    known.add(qp.id);
    await shot(q, 'arrival-phone-quiet');
    assert(qc.data.visitors24h === 1 && qc.data.onlineNow === 1 && qc.data.nextGathering === null, `Q's response ${JSON.stringify(qc.data)}`);
    assert(qc.lines[0]?.text === QUIET, `Q's first line ${JSON.stringify(qc.lines)}`);
    assert(!qc.lines.some((l) => /\d+ visitors?/.test(l.text)), `a number of visitors on a quiet day ${JSON.stringify(qc.lines)}`);

    // D: a registered account (REST), desktop, New York time.
    const reg = await http('/api/auth/register', { method: 'POST', body: { username: `ash${randomBytes(3).toString('hex')}`, password: `pw-${randomBytes(8).toString('hex')}`, displayName: 'Ash' } });
    assert(reg.status === 200 && reg.body?.profile?.kind === 'registered', `register D: ${reg.status}`);
    dAcct = { token: reg.body.token, id: reg.body.profile.profileId };
    known.add(dAcct.id);
    d = await ctx({ viewport: { width: 1440, height: 900 } }, 'D(desktop)', 'America/New_York', dAcct.token);
    pages.D = d;
    await arrive(d);
    noteCard(await cardOf(d, 120_000));
    const dHint = await d.evaluate(() => {
      const h = document.querySelector('[data-testid=controls-hint]');
      const c = document.querySelector('[data-testid=today-card]');
      return { kbd: h?.querySelectorAll('kbd').length ?? 0, inside: !!(h && c && h.contains(c)) };
    });
    assert(dHint.kbd > 0 && dHint.inside, `desktop hint/card ${JSON.stringify(dHint)}`);
    await shot(d, 'arrival-desktop-card');
    // D was held open (arrive); its ✕ ends it as a player's would, before D uses the screen.
    await press(d, '[data-testid=hint-close]');
    await waitSnap(d, ready, 'D joined', 120_000);

    // D posts a gathering through What's on.
    await openWhatsOn(d);
    await press(d, '[data-testid=gathering-new]');
    await d.waitForSelector('[data-testid=gathering-form]', { timeout: 30_000 });
    const at = Math.ceil((Date.now() + 10 * MIN) / STEP) * STEP;
    const li = await d.evaluate((t) => {
      const x = new Date(t);
      const z = (n) => String(n).padStart(2, '0');
      return { date: `${x.getFullYear()}-${z(x.getMonth() + 1)}-${z(x.getDate())}`, time: `${z(x.getHours())}:${z(x.getMinutes())}` };
    }, at);
    await d.fill('[data-testid=gathering-title-input]', 'Tea by the water');
    await d.selectOption('[data-testid=gathering-place]', 'cafe');
    await d.fill('[data-testid=gathering-date]', li.date);
    await d.fill('[data-testid=gathering-time-input]', li.time);
    await press(d, '[data-testid=gathering-post]');
    await waitSnap(d, (s) => s.gatherings.list.some((x) => x.mine && x.title === 'Tea by the water' && x.startsAt === at), 'D sees its gathering', 30_000);
    await closeSheets(d);

    // G: a new guest in Tokyo.
    g = await ctx({ ...devices['Pixel 7'] }, 'G(phone)', 'Asia/Tokyo');
    g.__touch = true;
    pages.G = g;
    await arrive(g);
    const gc = noteCard(await cardOf(g, 120_000));
    known.add((await profileOf(g)).id);
    const want = `Next gathering: Tea by the water, the Café, ${formatWhen(at, Date.now(), 'Asia/Tokyo')} your time`;
    const line = gc.lines.find((l) => l.key === 'gathering')?.text;
    assert(line === want, `G's gathering line "${line}", want "${want}"`);
    assert(JSON.stringify(gc.data.nextGathering) === JSON.stringify({ title: 'Tea by the water', place: 'cafe', startsAt: at }), `G's nextGathering ${JSON.stringify(gc.data.nextGathering)}`);
    assert(!gc.lines.some((l) => l.text === QUIET), 'quiet with a gathering planned');
    await shot(g, 'arrival-phone-gathering');
    return `Q: "${qc.lines[0].text}" (visitors 1, here 1); D desktop card under the kbd hint; G (Tokyo): "${line}"`;
  });
  // G is done: fewer pages for the busy machine (G stays a visitor of the day).
  if (g && !g.isClosed()) await g.context().close();
  delete pages.G;

  // --- 4 (registered part, while the card cache runs out): D places a piece and never sees the note.
  try {
    await hop(d, STAND_D, 1.0, 180_000);
    await openBuild(d);
    await choosePiece(d, 'wall', { category: PIECES.wall.category });
    const wall = await placeHere(d, WALL_D.x, WALL_D.z);
    await sleep(2500);
    const s = await snap(d);
    await closeBuild(d);
    await sleep(1500);
    // After Done too (a guest's note shows then).
    const visible = await d.locator('[data-testid=keep-place-toast]').count();
    registeredNoNote = { ok: visible === 0 && s.keepPlace?.pending === false && s.keepPlace?.shown === false, detail: `D placed ${wall.kind} ${wall.id}; note on screen ${visible}; keepPlace ${JSON.stringify(s.keepPlace)}` };
  } catch (err) {
    registeredNoNote = { ok: false, detail: `D's placement: ${String(err?.message ?? err)}` };
  }

  // --- 1 and 2: P arrives after the 60 s cache of the last card fetched by anyone else.
  const waitMs = lastCardAt + 62_000 - Date.now();
  if (waitMs > 0) {
    log(`waiting ${(waitMs / 1000).toFixed(0)} s for the card cache to run out`);
    await sleep(waitMs);
  }
  p = await ctx({ ...devices['Pixel 7'] }, 'P(phone)', 'Europe/London');
  p.__touch = true;
  pages.P = p;
  await check('1. Pixel 7 new guest: the four hint lines exactly; the card’s visitors and online numbers equal the server’s', async () => {
    await arrive(p);
    const pc = await cardOf(p, 120_000);
    await p.waitForSelector('[data-testid=touch-jump]', { timeout: 10_000 });
    const lines = await p.$$eval('[data-testid=hint-line]', (els) => els.map((e) => e.textContent));
    const online = (await adminPlayers()).length;
    // Check 2's toast and chat preview: a whisper from D's own session, sent now (the hint lives 16 s).
    const sid = (await snap(p)).sessionId;
    whisperer = await protocolClient(dAcct.token);
    cleanup.push(whisperer.leave);
    whisperer.whisper(sid, 'Hello from the square');
    const pp = await profileOf(p);
    known.add(pp.id);
    assert(JSON.stringify(lines) === JSON.stringify(HINT_LINES), `hint lines ${JSON.stringify(lines)}`);
    const people = pc.lines.find((l) => l.key === 'people')?.text ?? '';
    const m = /^(\d+) visitors? in the last day · (\d+) here now$/.exec(people);
    assert(m, `people line "${people}" (${JSON.stringify(pc.lines)})`);
    const [visitors, here] = [Number(m[1]), Number(m[2])];
    assert(visitors === known.size && pc.data.visitors24h === known.size, `visitors on the card ${visitors} (response ${pc.data.visitors24h}), profiles made today ${known.size}`);
    assert(here === online && pc.data.onlineNow === online, `here now on the card ${here} (response ${pc.data.onlineNow}), admin players ${online}`);

    await shot(p, 'arrival-phone-card');

    // Brief PL (cycle 12): an honest wait on the screen a brand-new visitor sees (onboarding's entering step).
    const made = known.size;
    const busy = await busyArrival();
    return `hint ${JSON.stringify(lines)}; "${people}" = ${made} profiles made today, ${online} online (admin); card ${JSON.stringify(pc.lines.map((l) => l.text))}; ${busy}`;
  });

  await check('2. Card and hint clear of every control at 390x844 and 844x390 (with a toast and a chat preview showing); gone after the first walk', async () => {
    assert(await p.$('[data-testid=today-card]'), 'no card on P');
    assert(whisperer, 'no whisper sent');
    const sid = (await snap(p)).sessionId;
    const rows = [];
    try {
      for (const [w, h] of [
        [390, 844],
        [844, 390],
      ]) {
        await p.setViewportSize({ width: w, height: h });
        // A fresh whisper for each size: a toast (and a chat preview) on screen while it is measured.
        let G = null;
        for (let i = 0; i < 3 && !(G?.found.toasts.length > 0); i++) {
          whisperer.whisper(sid, `Hello again (${w}x${h}, ${i + 1})`);
          await p.waitForSelector('.toasts > .toast', { timeout: 8_000 }).catch(() => undefined);
          await sleep(400);
          G = await geometry(p);
        }
        assert(G.hint && G.card, `${w}x${h}: hint ${!!G.hint} card ${!!G.card}`);
        assert(G.hint.x >= 0 && G.hint.y >= 0 && G.hint.r <= G.W && G.hint.b <= G.H, `${w}x${h}: hint off screen ${JSON.stringify(G.hint)}`);
        assert(G.cardTop === 'card', `${w}x${h}: at the card's centre is ${G.cardTop}`);
        assert(G.found.jump.length === 1 && G.found.joystick.length === 1 && G.found.nav.length === 1 && G.found.camera.length >= 2 && G.found.toasts.length >= 1, `${w}x${h}: controls ${JSON.stringify(Object.fromEntries(Object.entries(G.found).map(([k, v]) => [k, v.length])))}`);
        const landscape = w > h;
        const action = G.found.action.length ? G.found.action : [actionSlot(G.found.jump[0], landscape)];
        const bad = [];
        for (const [k, list] of [...Object.entries(G.found), ['action slot', action]]) for (const r of list) if (overlaps(G.hint, r)) bad.push(`${k} ${JSON.stringify(r)}`);
        assert(!bad.length && !G.centreHits.length, `${w}x${h}: hint ${JSON.stringify(G.hint)} overlaps ${bad.join(', ')} ${G.centreHits.join(', ')}`);
        await shot(p, `arrival-phone-${landscape ? 'landscape' : 'portrait'}`);
        rows.push(`${w}x${h} hint ${Math.round(G.hint.x)},${Math.round(G.hint.y)}–${Math.round(G.hint.r)},${Math.round(G.hint.b)} (${G.found.toasts.length} toast, peek ${G.found.chatPeek.length})`);
      }
    } finally {
      await whisperer.leave();
      await p.setViewportSize(devices['Pixel 7'].viewport);
    }
    await sleep(400);
    assert(await p.$('[data-testid=controls-hint]'), 'the hint went before the walk');
    const s0 = await snap(p);
    const target = { x: s0.local.x - 3, z: s0.local.z + 2 };
    await hop(p, target, 1.2, 60_000);
    await p.waitForSelector('[data-testid=controls-hint]', { state: 'detached', timeout: 3_000 });
    assert(!(await p.$('[data-testid=today-card]')), 'the card stayed after the walk');
    const seen = await p.evaluate(() => JSON.parse(localStorage.getItem('elsewhere.ui.v1') ?? '{}')?.state?.controlsHintSeen);
    assert(seen === true, `controlsHintSeen ${seen}`);
    return `${rows.join('; ')}; gone after walking ${Math.hypot(target.x - s0.local.x, target.z - s0.local.z).toFixed(1)} m (hint seen stored)`;
  });

  await check('4. The guest places a first piece → the keep-place note once; Make an account opens Settings at Create account; a registered page never sees it', async () => {
    assert(registeredNoNote?.ok, `registered page D: ${registeredNoNote?.detail}`);
    const s0 = await snap(p);
    assert(s0.keepPlace?.pending === false && s0.keepPlace?.shown === false, `before building ${JSON.stringify(s0.keepPlace)}`);
    await hop(p, STAND_P, 1.0, 180_000);
    await openBuild(p);
    await choosePiece(p, 'crate', { category: PIECES.crate.category });
    const c1 = await placeHere(p, CRATE_1.x, CRATE_1.z);
    // Asked for at once, shown after Done (it stays off the world while building).
    const s1 = await waitSnap(p, (s) => s.keepPlace?.pending === true, 'note asked for', 8_000);
    assert(s1.keepPlace.trigger === 'piece' && (await p.locator('[data-testid=keep-place-toast]').count()) === 0, `while building ${JSON.stringify(s1.keepPlace)}`);
    let second = 'no second piece';
    try {
      const c2 = await placeHere(p, CRATE_2.x, CRATE_2.z);
      await sleep(1200);
      const k = (await snap(p)).keepPlace;
      assert(k.pending === true && k.trigger === 'piece', `after a second piece ${JSON.stringify(k)}`);
      second = `second piece ${c2.id}: still the one asked note`;
    } catch (err) {
      if (String(err?.message).includes('after a second piece')) throw err;
      second = `second piece not placed (${String(err?.message ?? err).slice(0, 80)})`;
    }
    await closeBuild(p);
    await p.waitForSelector('[data-testid=keep-place-toast]', { timeout: 8_000 });
    const text = await p.textContent('[data-testid=keep-place-toast] .toast__text');
    assert(text === 'Keep your place: make an account (your character and builds come with you)', `note text "${text}"`);
    const n1 = await p.locator('[data-testid=keep-place-toast]').count();
    assert(n1 === 1, `${n1} notes`);
    const sDone = await snap(p);
    assert(sDone.keepPlace.shown === true, `after Done ${JSON.stringify(sDone.keepPlace)}`);
    await shot(p, 'arrival-phone-keepplace');
    // Clear of the controls on the phone too.
    const clear = await p.evaluate(() => {
      const el = document.querySelector('[data-testid=keep-place-toast]');
      const r = el.getBoundingClientRect();
      const bad = [];
      for (const sel of ['[data-testid=joystick]', '[data-testid=touch-action]', '[data-testid=touch-jump]', '[data-testid=camera-buttons] > *', 'nav.nav'])
        for (const x of document.querySelectorAll(sel)) {
          const q = x.getBoundingClientRect();
          if (q.width > 0 && r.left < q.right && q.left < r.right && r.top < q.bottom && q.top < r.bottom) bad.push(sel);
        }
      for (const b of el.querySelectorAll('button')) {
        const q = b.getBoundingClientRect();
        const top = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
        if (!top || !(top === b || b.contains(top))) bad.push(`button ${b.textContent} covered`);
      }
      return bad;
    });
    assert(!clear.length, `the note overlaps ${clear.join(', ')}`);
    await press(p, '[data-testid=keep-place-make]');
    await waitSnap(p, (s) => s.ui?.panel === 'settings', 'Settings open', 10_000);
    const ca = p.locator('[data-testid=create-account]');
    await ca.waitFor({ timeout: 10_000 });
    let pos = null;
    for (let i = 0; i < 20; i++) {
      pos = await p.evaluate(() => {
        const el = document.querySelector('[data-testid=create-account]');
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, H: innerHeight, focused: document.activeElement === el };
      });
      if (pos.focused && pos.top >= 0 && pos.bottom <= pos.H) break;
      await sleep(150);
    }
    assert(pos.focused && pos.top >= 0 && pos.bottom <= pos.H, `Create account not in view / focused ${JSON.stringify(pos)}`);
    await shot(p, 'arrival-phone-settings-create');
    assert((await p.locator('[data-testid=keep-place-toast]').count()) === 0, 'the note is still showing');
    const s2 = await snap(p);
    assert(s2.keepPlace.pending === false && s2.keepPlace.shown === true, `after Make an account ${JSON.stringify(s2.keepPlace)}`);
    await closeSheets(p);
    return `note "${text}" after ${c1.kind} ${c1.id}; ${second}; Create account in view and focused; ${registeredNoNote.detail}`;
  });

  await check('5. /api/today: 401 without a session; exactly the five keys; rate-limited; zero console errors', async () => {
    const none = await http('/api/today');
    const bad = await http('/api/today', { token: 'not-a-session-token-0123456789abcdef' });
    assert(none.status === 401 && bad.status === 401, `no session ${none.status}, bad session ${bad.status}`);
    const ok = await http('/api/today', { token: qTok });
    assert(ok.status === 200, `with a session ${ok.status}`);
    const keys = Object.keys(ok.body).sort();
    assert(JSON.stringify(keys) === JSON.stringify([...TODAY_KEYS].sort()), `keys ${JSON.stringify(keys)}`);
    assert(Number.isInteger(ok.body.visitors24h) && Number.isInteger(ok.body.onlineNow), `numbers ${JSON.stringify(ok.body)}`);
    const text = JSON.stringify(ok.body);
    for (const id of known) assert(!text.includes(id), 'a profile id in the response');
    assert(!text.includes('Ash'), 'a player name in the response');
    // The `rest` per-IP limit: a burst is refused, and the route answers again after the refill.
    const burst = await Promise.all(Array.from({ length: 45 }, () => http('/api/today', { token: qTok })));
    const limited = burst.filter((r) => r.status === 429).length;
    assert(limited > 0, `no 429 in a burst of 45 (${burst.map((r) => r.status).join(',')})`);
    await sleep(7000);
    assert((await http('/api/today', { token: qTok })).status === 200, 'still limited after the refill');
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return `401 / 401; keys ${keys.join(',')}; ${limited}/45 limited in a burst; ${JSON.stringify(ok.body)}; no console errors`;
  });
} catch (err) {
  results.push({ name: 'script', ok: false });
  out.add('script', false, String(err?.stack ?? err));
  log(`FAIL script — ${String(err?.stack ?? err)}`);
} finally {
  for (const f of cleanup.reverse()) await f().catch(() => undefined);
  await browser?.close().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
log(`${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
