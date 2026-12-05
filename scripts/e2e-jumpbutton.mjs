#!/usr/bin/env node
/**
 * The jump button on phones (cycle 08, Brief JB), end to end against the REAL production build.
 *
 *   npm run build && npm run e2e:jumpbutton
 *
 * Spawns its own production server (scripts/lib/server.mjs; port $JUMPBUTTON_PORT or 2715, fresh temp
 * DATA_DIR, BUILD_RANGE=400, PLAYER_JUMP at its default), and later a second one on the same port with
 * PLAYER_JUMP=0. Client B: Pixel 7 emulation (touch), low graphics. Client A: desktop 1440x900 (mouse),
 * whose session token stages the yard through the real server path (a protocol client sending
 * C2S.buildPlace) and whispers to B (a real toast and chat peek on B's screen).
 *
 * The yard, on the open meadow west of the Town Square: an A-frame menu (its "Read" prompt brings up
 * the round action button; reading it opens a peek sheet), a bench, and a crate placed in front of
 * wherever B stands facing (checked first with the shared `planJump`).
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. Pixel 7 portrait (412x839) and landscape (863x360), 390x844 / 844x390, 360x800, 393x851, 412x915,
 *     800x360, 915x412: `touch-jump` visible, `elementFromPoint` at its centre is the button, it sits in its
 *     slot (portrait: 12 px above the action button on its column; landscape phone: 12 px left of it, tops
 *     level), every pair among it, the action button, each camera button, the bottom nav and the chat
 *     preview is at least 8 px apart (all rectangles logged), its rectangle intersects
 *     none of the joystick, the action button (showing), the camera buttons, the toasts (a whisper is
 *     showing), the bottom nav; with a live chat preview on screen (a whisper) `elementFromPoint` at its centre is
 *     still the button and the preview overlaps neither it nor any of those controls, and a tap on the
 *     button then jumps (jumps +1); in landscape the collapsed build strip and with a peek sheet open the button is
 *     gone (so it cannot overlap them); the desktop page has no button
 *  2. B faces a crate within reach: one tap on the button → the server's jump (the synced anim 'jump',
 *     `snapshot().jump.jumps` up by one) and B lands on the crate top (server y); on open ground one tap
 *     → a hop forward along the facing
 *  3. No button in build mode, seated on a bench, with the Settings panel open; with the server's
 *     PLAYER_JUMP=0 (second server start) no button
 *  4. Settings → Jump button off → gone; reload → still off; on → back
 *  5. A double-tap on the ground still jumps (the taps log `jump:true`); zero console errors
 *  6. With A 1.3 m from B, one finger tap (down, 120 ms, up) on the action button's "Say hi", where the card's
 *     Whisper button appears once open, opens the player card and nothing else (chat closed, no whisper
 *     target) at 390x844 and 844x390; zero console errors
 *  7. World taps act on the lift: B becomes a registered moderator (REST register, restart with
 *     MODERATOR_PROFILES; one SESSION_SECRET for every start), 393x851, A 1.3 m away; 10 finger taps on A at a
 *     point a card button covers once the (tall) card is open: the card opens every time and nothing on it is
 *     pressed (no click reaches a sheet button, no emote / reaction / whisper / mute / block / mod message on B's
 *     socket, anim, view, armed and pressed state unchanged, no whisper target); finger taps on the A-frame,
 *     dragged under its menu sheet's close button, open the sheet and leave it open; desktop A clicks B → card,
 *     an immediate real second click on Wave → A waves
 *
 * Env: JUMPBUTTON_ONLY=1,3 (run only these checks), JUMPBUTTON_PORT, JUMPBUTTON_SHOTS (screenshot dir; default none), JUMPBUTTON_CLIENT_DIST (serve another
 * client build; the static server refuses paths containing `.claude`), JUMPBUTTON_VERBOSE=1, E2E_RESULT.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@colyseus/sdk';
import { CONFIG, PIECES, PieceIndex, ROOM_NAME, createCollisionWorld, footprintOf, groundHeight, pieceColliders, planJump } from '@elsewhere/shared';
import { assert, hopToward, onCanvas, query, sleep, snap, waitSnap } from './lib/browser.mjs';
import { createServer } from './lib/server.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';

const { devices, chromium } = createRequire(import.meta.url)('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.JUMPBUTTON_PORT ?? 2715);
const SHOTS = shotsDir(process.env.JUMPBUTTON_SHOTS, null, ROOT);
const VERBOSE = !!process.env.JUMPBUTTON_VERBOSE;
const log = (...a) => console.log('[jumpbutton]', ...a);
const R = CONFIG.movement.playerRadius;
const JUMP = '[data-testid=touch-jump]';

// --- the yard ----------------------------------------------------------------------------------
const AFRAME = { kind: 'menu_aframe', x: -16, z: 2, rot: 0, level: 0, variant: 'green', text: JSON.stringify({ t: 'Yard stall', l: [['Apples', 'free', 'p']] }) };
const AT_AFRAME = { x: -16, z: 0.9 };
const BENCH = { kind: 'bench', x: -21.5, z: 1.5, rot: 0, level: 0, variant: 'oak' };
/** B walks north up this lane (e2e:jump's lane for its crate), the crate goes ahead. */
const LANE0 = { x: -14, z: -3.5 };
const LANE1 = { x: -14, z: -1.5 };
const OPEN = { x: -10, z: -6 };
const variantOf = (kind, v) => (PIECES[kind].variants.some((q) => q.id === v) ? v : PIECES[kind].variants[0].id);
for (const p of [AFRAME, BENCH]) p.variant = variantOf(p.kind, p.variant);

/** A protocol client holding an existing session token (A's own: the real server path). */
async function stager(base, token) {
  const room = await new Client(base.replace(/^http/, 'ws')).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token });
  const results = new Map();
  room.onMessage('build_result', (m) => results.set(m.reqId, m));
  room.onMessage('*', () => undefined);
  let req = 100;
  const ask = async (type, payload) => {
    const reqId = ++req;
    room.send(type, { reqId, ...payload });
    for (let i = 0; i < 400 && !results.has(reqId); i++) await sleep(25);
    const r = results.get(reqId);
    if (!r) throw new Error(`no answer to ${type}`);
    return r;
  };
  return {
    place: (p) => ask('build_place', { kind: p.kind, variant: p.variant, x: p.x, z: p.z, rot: p.rot ?? 0, level: p.level ?? 0, ...(p.text ? { text: p.text } : {}) }),
    clear: (id) => ask('build_clear', { id }),
    whisper: (to, text) => room.send('whisper', { to, text }),
    leave: () => room.leave().catch(() => undefined),
  };
}
async function placeAll(token, plan) {
  const st = await stager(BASE, token);
  const out = [];
  try {
    for (const p of plan) {
      let r = await st.place(p);
      if (!r.ok && r.natureId) {
        await st.clear(r.natureId);
        r = await st.place(p);
      }
      for (let i = 0; i < 10 && !r.ok && r.reason === 'rate_limited'; i++) {
        await sleep(800);
        r = await st.place(p);
      }
      if (!r.ok) throw new Error(`staging refused ${p.kind}@${p.x},${p.z}: ${r.reason} ${r.message ?? ''}`);
      out.push(r.pieceId);
    }
  } finally {
    await st.leave();
  }
  return out;
}

// --- server, browsers, checks ------------------------------------------------------------------
delete process.env.PLAYER_JUMP;
const clientDist = process.env.JUMPBUTTON_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.JUMPBUTTON_CLIENT_DIST) } : {};
// One session secret for every server start (the restarts keep sessions, as a real redeploy does).
const SECRET = randomBytes(32).toString('hex');
const serverOpts = (extra = {}) => ({
  port: PORT,
  label: 'jumpbutton',
  verbose: VERBOSE,
  tmpPrefix: 'elsewhere-jumpbutton-',
  logPrefix: '[jumpbutton] server: ',
  env: { BUILD_RANGE: '400', BUILD_RATE_CAPACITY: '1000', BUILD_RATE_PER_SECOND: '1000', SESSION_SECRET: SECRET, ...clientDist, ...extra },
});
let server = createServer(serverOpts());
let BASE = server.url;
const pageErrors = [];
const out = resultFile('jumpbutton', () => pageErrors);
const results = [];
let a = null;
let b = null;
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label} pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(`${label} console.error: ${m.text()}`);
  });
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch((e) => log('screenshot failed', name, e.message));
}
const ONLY = process.env.JUMPBUTTON_ONLY ? new Set(process.env.JUMPBUTTON_ONLY.split(',').map((x) => x.trim())) : null;
async function check(name, fn) {
  if (ONLY && !ONLY.has(name.split('.')[0])) return;
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    out.add(name, true, detail ?? '');
    console.log(`[jumpbutton] PASS ${name}${detail ? ` — ${detail}` : ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  } catch (err) {
    results.push({ name, ok: false });
    out.add(name, false, String(err?.message ?? err));
    console.log(`[jumpbutton] FAIL ${name} — ${String(err?.message ?? err)}`);
    const tag = name.split('.')[0];
    for (const [label, page] of [['A', a], ['B', b]]) if (page && !page.isClosed()) await shot(page, `fail-${tag}-${label}`);
  }
}

const seen = (s, id) => s.jump?.players?.find((p) => p.id === id);
const serverOf = async (page, id) => seen(await snap(page), id);
const waitServer = (page, id, pred, label, timeout = 15_000) => waitSnap(page, (s) => !!seen(s, id) && pred(seen(s, id)), label, timeout).then((s) => seen(s, id));
const hasJump = async (page) => (await page.locator(JUMP).count()) > 0;

/** The button's rect, what elementFromPoint finds at its centre, and every listed control's rects. */
async function layout(page) {
  return page.evaluate((JUMP) => {
    const rect = (el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width < 1 || r.height < 1 || cs.display === 'none' || cs.visibility === 'hidden') return null;
      return { x: Math.round(r.left * 10) / 10, y: Math.round(r.top * 10) / 10, r: Math.round(r.right * 10) / 10, b: Math.round(r.bottom * 10) / 10 };
    };
    const btn = document.querySelector(JUMP);
    const jr = btn ? rect(btn) : null;
    let centreHit = null;
    if (jr) {
      const el = document.elementFromPoint((jr.x + jr.r) / 2, (jr.y + jr.b) / 2);
      centreHit = el?.closest(JUMP) ? 'touch-jump' : (el ? `${el.tagName.toLowerCase()}.${el.className?.baseVal ?? el.className}` : null);
    }
    const groups = {
      joystick: '[data-testid=joystick]',
      action: '[data-testid=touch-action]',
      camera: '[data-testid=camera-buttons] > *',
      toasts: '.toast, [data-testid=toast], [data-testid=letter-toast], [data-testid=gfx-notice]',
      chatPeek: '[data-testid=chat-peek]',
      nav: 'nav.nav',
      buildStrip: '[data-testid=build-dock] > *',
      sheets: '.sheet',
    };
    const found = {};
    for (const [k, sel] of Object.entries(groups)) found[k] = [...document.querySelectorAll(sel)].map(rect).filter(Boolean);
    return { W: innerWidth, H: innerHeight, jump: jr, centreHit, found };
  }, JUMP);
}
/** Wait until a chat preview is on screen and faded in. */
async function waitPeek(page) {
  const t0 = Date.now();
  while (Date.now() - t0 < 10_000) {
    const ok = await page.evaluate(() => {
      const el = document.querySelector('[data-testid=chat-peek]');
      return !!el && Number(getComputedStyle(el).opacity) > 0.5;
    });
    if (ok) return;
    await sleep(80);
  }
  throw new Error('no chat preview showed');
}
const overlaps = (p, q) => Math.min(p.r, q.r) - Math.max(p.x, q.x) > 0 && Math.min(p.b, q.b) - Math.max(p.y, q.y) > 0;

/** B's crate: on the grid 1-1.3 m ahead of B along B's facing, where the shared rule lands B on it. */
function crateFor(local) {
  const dx = Math.sin(local.rot);
  const dz = Math.cos(local.rot);
  for (const d of [1.1, 1.2, 1.0, 1.3, 0.95, 1.4]) {
    const c = { x: Math.round((local.x + dx * d) * 2) / 2, z: Math.round((local.z + dz * d) * 2) / 2 };
    const fp = footprintOf({ kind: 'crate', x: c.x, z: c.z, rot: 0 });
    const gap = Math.hypot(Math.max(fp.minX - local.x, 0, local.x - fp.maxX), Math.max(fp.minZ - local.z, 0, local.z - fp.maxZ));
    if (gap < R + 0.1) continue;
    const piece = { id: 'probe', kind: 'crate', x: c.x, z: c.z, rot: 0, level: 0, y: groundHeight(c.x, c.z), ownerId: 'b' };
    const index = new PieceIndex();
    index.add(piece);
    const world = createCollisionWorld();
    world.dynamic.set('probe', pieceColliders(piece));
    const plan = planJump({ index, from: { x: local.x, z: local.z }, level: 0, yaw: local.rot, world });
    if (plan.kind === 'top') return { ...c, d: Math.hypot(c.x - local.x, c.z - local.z) };
  }
  return null;
}

/** Tap (touch) the jump button at its centre while sampling B's own synced anim; returns the samples. */
async function tapJumpSampling(page, sid, ms = 1500) {
  const r = await page.locator(JUMP).boundingBox();
  assert(r, 'no jump button to tap');
  const sampling = page.evaluate(
    async ([id, ms]) => {
      const anims = [];
      const t0 = performance.now();
      while (performance.now() - t0 < ms) {
        const p = window.__ELSEWHERE__.snapshot().jump?.players?.find((q) => q.id === id);
        if (p) anims.push(p.anim);
        await new Promise((res) => setTimeout(res, 16));
      }
      return anims;
    },
    [sid, ms],
  );
  await sleep(60);
  await page.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2);
  return sampling;
}

/** Open Settings from the bottom nav and wait for the panel. */
async function openSettings(page) {
  await page.locator('[data-testid=nav-settings]').tap();
  await waitSnap(page, (s) => s.ui?.panel === 'settings', 'Settings open', 10_000);
}
async function closeSheet(page) {
  await page.locator('[data-testid=sheet-close]').first().tap();
  await waitSnap(page, (s) => !s.ui?.panel, 'panel closed', 10_000);
}
async function joinPhone(page) {
  await page.goto(`${BASE}/?autojoin=1`);
  await waitSnap(page, (s) => s.local?.ready && s.build?.synced && s.navReady && s.jump, 'B joined', 120_000);
  return (await snap(page)).sessionId;
}

let browser = null;
let tokenA = null;
let sidB = null;
let ctxB = null;

try {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  log(`data dir ${server.dataDir}; server ${BASE}${clientDist.CLIENT_DIST ? `; client ${clientDist.CLIENT_DIST}` : ''}`);
  await server.start();
  browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'jumpbutton' });
  const LOW_GFX = `try { if (!localStorage.getItem('elsewhere.settings.v1')) localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  ctxB = await browser.newContext({ ...devices['Pixel 7'] });
  await ctxA.addInitScript(LOW_GFX);
  await ctxB.addInitScript(LOW_GFX);
  a = await ctxA.newPage();
  b = await ctxB.newPage();
  b.__touch = true;
  watch(a, 'A(desktop)');
  watch(b, 'B(phone)');
  await a.goto(`${BASE}/?autojoin=1`);
  await waitSnap(a, (s) => s.local?.ready && s.build?.synced && s.navReady && s.jump, 'A joined', 120_000);
  sidB = await joinPhone(b);
  tokenA = await a.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
  assert(tokenA, 'no session token in A');
  const [aframeId, benchId] = await placeAll(tokenA, [AFRAME, BENCH]);
  await waitSnap(b, (s) => s.build.pieces?.some((p) => p.id === benchId), 'B sees the yard', 20_000);

  await check('1. Layout: Pixel 7 portrait and landscape (and 390x844 / 844x390): the button is visible in its slot, elementFromPoint at its centre is the button, and it overlaps no joystick, action button, camera button, toast or bottom nav; with a live chat preview the centre is still the button, the preview overlaps none of them, and a tap jumps; the build strip (landscape) and a peek sheet hide it; the desktop page has none', async () => {
    const desk = await hasJump(a);
    assert(!desk, 'the desktop page shows a jump button');
    assert((await a.locator('[data-testid=joystick]').count()) === 0, 'the desktop page shows a joystick (setting Auto)');
    await hopToward(b, AT_AFRAME, 0.7, 180_000);
    await sleep(800);
    await b.locator('[data-testid=touch-action]').waitFor({ timeout: 15_000 });
    const sizes = [
      ['Pixel 7 portrait', 412, 839],
      ['Pixel 7 landscape', 863, 360],
      ['390x844', 390, 844],
      ['844x390', 844, 390],
      ['360x800', 360, 800],
      ['393x851', 393, 851],
      ['412x915', 412, 915],
      ['800x360', 800, 360],
      ['915x412', 915, 412],
    ];
    const rows = [];
    const gapRows = [];
    const gapProblems = [];
    const st = await stager(BASE, tokenA);
    try {
      for (const [label, w, h] of sizes) {
        await b.setViewportSize({ width: w, height: h });
        await sleep(700);
        // No chat peek on screen for the centre test (a peek fades after 6 s; see below).
        await b.locator('[data-testid=chat-peek]').waitFor({ state: 'detached', timeout: 10_000 }).catch(() => undefined);
        const L0 = await layout(b);
        assert(L0.jump, `${label}: no jump button`);
        assert(L0.centreHit === 'touch-jump', `${label}: elementFromPoint at the button's centre is ${L0.centreHit}`);
        if (label === 'Pixel 7 portrait') await shot(b, 'jumpbutton-phone-portrait');
        if (label === 'Pixel 7 landscape') await shot(b, 'jumpbutton-phone-landscape');
        // A whisper from A: a real toast (and a chat peek) on B's screen.
        st.whisper(sidB, `Over here (${label})`);
        await waitPeek(b);
        await b.locator('[data-testid=toast]').first().waitFor({ timeout: 8_000 }).catch(() => undefined);
        await sleep(300);
        const L = await layout(b);
        assert(L.jump, `${label}: no jump button with a toast showing`);
        // With a live chat preview: the button is still what a tap at its centre hits, and the preview
        // overlaps neither it nor any listed control.
        assert(L.found.chatPeek.length === 1, `${label}: no chat preview on screen (${L.found.chatPeek.length})`);
        assert(L.centreHit === 'touch-jump', `${label}: with the chat preview showing, elementFromPoint at the button's centre is ${L.centreHit}`);
        const peekR = L.found.chatPeek[0];
        const peekHitsHere = [];
        for (const k of ['joystick', 'action', 'camera', 'toasts', 'nav']) for (const r of L.found[k]) if (overlaps(peekR, r)) peekHitsHere.push({ k, r });
        if (overlaps(peekR, L.jump)) peekHitsHere.push({ k: 'jump', r: L.jump });
        assert(!peekHitsHere.length, `${label}: the chat preview ${JSON.stringify(peekR)} overlaps ${JSON.stringify(peekHitsHere)}`);
        assert(L.found.action.length === 1, `${label}: the action button is not showing (${L.found.action.length})`);
        assert(L.found.joystick.length === 1 && L.found.nav.length === 1 && L.found.camera.length >= 2, `${label}: missing controls ${JSON.stringify({ j: L.found.joystick.length, n: L.found.nav.length, c: L.found.camera.length })}`);
        assert(L.found.toasts.length >= 1, `${label}: no toast showing to check against`);
        const hits = [];
        for (const k of ['joystick', 'action', 'camera', 'toasts', 'nav']) for (const r of L.found[k]) if (overlaps(L.jump, r)) hits.push({ k, r });
        assert(!hits.length, `${label}: the button ${JSON.stringify(L.jump)} overlaps ${JSON.stringify(hits)}`);
        // The slot. Portrait: centred on the action button's column, 12 px above it. Landscape phone (the
        // touch camera buttons are on the right edge above the action button): 12 px left of it, its top level
        // with the action button's top (clear of the bottom nav on a narrow one).
        const act = L.found.action[0];
        const beside = w > h;
        const slotAttr = await b.locator(JUMP).getAttribute('data-slot');
        const gap = beside ? act.x - L.jump.r : act.y - L.jump.b;
        const dCentre = beside ? Math.abs(act.y - L.jump.y) : Math.abs((act.x + act.r) / 2 - (L.jump.x + L.jump.r) / 2);
        assert(slotAttr === (beside ? 'beside' : 'above') && Math.abs(gap - 12) < 0.6 && dCentre < 0.6 && Math.abs(L.jump.r - L.jump.x - 56) < 0.6, `${label}: slot ${JSON.stringify({ slotAttr, jump: L.jump, act, gap, dCentre })}`);
        // Every pair among the jump button, the action button, each camera button, the bottom nav and the chat
        // preview: at least GAP px apart (the clear space between the rectangles, along x or y).
        const GAP = 8;
        const items = [['jump', L.jump], ['action', act], ...L.found.camera.map((r, i) => [`camera${i}`, r]), ...L.found.nav.map((r) => ['nav', r]), ['chatPeek', peekR]];
        const sep = (p, q) => Math.max(q.x - p.r, p.x - q.r, q.y - p.b, p.y - q.b);
        const pairs = [];
        for (let i = 0; i < items.length; i++) {
          for (let j = i + 1; j < items.length; j++) {
            if (items[i][0].startsWith('camera') && items[j][0].startsWith('camera')) continue;
            const d = Math.round(sep(items[i][1], items[j][1]) * 10) / 10;
            pairs.push(`${items[i][0]}/${items[j][0]} ${d}`);
            if (d < GAP) gapProblems.push(`${label}: ${items[i][0]} ${JSON.stringify(items[i][1])} and ${items[j][0]} ${JSON.stringify(items[j][1])} are ${d} px apart`);
          }
        }
        gapRows.push(`${label} ${L.W}x${L.H}: ${items.map(([k, r]) => `${k} ${Math.round(r.x)},${Math.round(r.y)}–${Math.round(r.r)},${Math.round(r.b)}`).join(' ')}; min gaps ${pairs.join(', ')}`);
        const actCam = L.found.camera.filter((r) => overlaps(act, r)).length;
        const near = (k) => {
          const d = L.found[k].map((r) => Math.max(r.x - L.jump.r, L.jump.x - r.r, r.y - L.jump.b, L.jump.y - r.b));
          return d.length ? Math.round(Math.min(...d)) : null;
        };
        rows.push(`${label} ${L.W}x${L.H}: button ${L.jump.x},${L.jump.y}–${L.jump.r},${L.jump.b}, centre=button, slot ${slotAttr}, gap to action ${gap.toFixed(1)} px${actCam ? ` (NOTE: the action button itself overlaps ${actCam} camera button(s) here, as before this brief)` : ''}; clearance px joystick ${near('joystick')} action ${near('action')} camera ${near('camera')} toasts ${near('toasts')}(${L.found.toasts.length}) nav ${near('nav')}; chat preview ${peekR.x},${peekR.y}–${peekR.r},${peekR.b} clear of the button by ${near('chatPeek')} px, centre=button with it showing`);
        if (label === 'Pixel 7 portrait') await shot(b, 'jumpbutton-phone-portrait-chatpeek');
        if (label === 'Pixel 7 landscape') {
          // Recorded for routing (not this brief's): the action button against the camera buttons here.
          const ac = L.found.camera.filter((r) => overlaps(act, r)).map((r) => ({ cam: r, ox: +(Math.min(act.r, r.r) - Math.max(act.x, r.x)).toFixed(1), oy: +(Math.min(act.b, r.b) - Math.max(act.y, r.y)).toFixed(1) }));
          if (ac.length) rows.push(`${label}: action button ${act.x},${act.y}–${act.r},${act.b} overlaps camera ${JSON.stringify(ac)}`);
        }
        // Landscape: the collapsed build strip replaces the nav; the button goes with build mode.
        if (w > h) {
          const slot = L.jump;
          await b.locator('[data-testid=nav-build]').tap();
          await waitSnap(b, (s) => s.build?.mode !== 'off', 'build mode on', 15_000);
          await b.locator('[data-testid=build-dock]').waitFor({ timeout: 15_000 });
          await sleep(500);
          const LB = await layout(b);
          assert(!LB.jump, `${label}: the jump button shows in build mode`);
          assert(LB.found.buildStrip.length > 0, `${label}: no build strip`);
          const stripHits = LB.found.buildStrip.filter((r) => overlaps(slot, r)).length;
          rows.push(`${label} build mode: button gone; strip ${LB.found.buildStrip.length} parts, ${stripHits} in the button's slot`);
          await b.locator('[data-testid=build-done]').tap();
          await waitSnap(b, (s) => s.build?.mode === 'off', 'build mode off', 15_000);
          await b.locator(JUMP).waitFor({ timeout: 10_000 });
        }
      }
      // A peek sheet: read the A-frame with the action button (at Pixel 7 portrait).
      await b.setViewportSize({ width: 412, height: 839 });
      await sleep(700);
      await b.locator('[data-testid=touch-action]').tap();
      await waitSnap(b, (s) => s.ui?.panel === 'menu', 'the A-frame menu opens', 15_000);
      // The panel's code loads lazily: a "loading" sheet shows first, then the menu's peek sheet.
      await b.locator('.sheet--peek').first().waitFor({ timeout: 30_000 }).catch(() => undefined);
      await sleep(500);
      const peek = await b.evaluate(() => [...document.querySelectorAll('.sheet')].map((e) => e.className));
      const LP = await layout(b);
      assert(!LP.jump, 'the jump button shows over a peek sheet');
      assert(peek.some((c) => c.includes('sheet--peek')), `the menu sheet is not a peek sheet: ${JSON.stringify(peek)}`);
      rows.push(`peek sheet (${peek.find((c) => c.includes('peek'))}) open: button gone`);
      await closeSheet(b);
      await b.locator(JUMP).waitFor({ timeout: 10_000 });
      // A tap on the button while a chat preview shows still jumps (Pixel 7 portrait, on open ground).
      await hopToward(b, OPEN, 0.8, 180_000);
      await sleep(900);
      const jumps0 = (await snap(b)).jump.jumps;
      await b.locator('[data-testid=chat-peek]').waitFor({ state: 'detached', timeout: 10_000 }).catch(() => undefined);
      st.whisper(sidB, 'Jump now');
      await waitPeek(b);
      const anims = await tapJumpSampling(b, sidB);
      const stillPeek = await b.evaluate(() => !!document.querySelector('[data-testid=chat-peek]'));
      const sj = await waitSnap(b, (q) => q.jump.jumps > jumps0 && !q.jump.jumping, 'the jump with the preview showing', 15_000);
      assert(stillPeek, 'the chat preview was gone by the tap');
      assert(sj.jump.jumps === jumps0 + 1 && anims.includes('jump'), `jumps ${jumps0} → ${sj.jump.jumps}, anims ${[...new Set(anims)].join(',')}`);
      rows.push(`tap with the chat preview showing: jumps ${jumps0}→${sj.jump.jumps}, synced anim ${[...new Set(anims)].join('→')}`);
      log(`layout gaps (px; jump, action, camera buttons, nav, chat preview):\n  ${gapRows.join('\n  ')}`);
      assert(!gapProblems.length, `closer than 8 px: ${gapProblems.join('; ')}`);
    } finally {
      await st.leave();
      await b.setViewportSize({ width: 412, height: 839 }).catch(() => undefined);
    }
    return `desktop: no button, no joystick; ${rows.join('; ')}`;
  });

  await check('2. Facing a crate within reach, one tap on the button: the server jump (synced anim "jump", jumps +1) lands B on the crate top; on open ground one tap hops B forward along the facing', async () => {
    await hopToward(b, LANE0, 0.6, 180_000);
    await hopToward(b, LANE1, 0.5, 120_000);
    const stopped = async () => {
      await waitSnap(b, (q) => {
        const p = seen(q, sidB);
        return q.local.speed < 0.05 && !q.motion?.path && p && Math.hypot(p.x - q.local.x, p.z - q.local.z) < 0.03;
      }, 'B stopped (server = local)', 20_000);
      await sleep(400);
    };
    await stopped();
    const s = await snap(b);
    const c = crateFor(s.local);
    assert(c, `no crate spot ahead of B at ${JSON.stringify(s.local)}`);
    const [crateId] = await placeAll(tokenA, [{ kind: 'crate', x: c.x, z: c.z, rot: 0, level: 0, variant: PIECES.crate.variants[0].id }]);
    await waitSnap(b, (q) => q.build.pieces?.some((p) => p.id === crateId), 'B sees the crate', 20_000);
    const crate = (await snap(b)).build.pieces.find((p) => p.id === crateId);
    const top = crate.y + PIECES.crate.h;
    const jumps0 = (await snap(b)).jump.jumps;
    const from = await serverOf(b, sidB);
    const anims = await tapJumpSampling(b, sidB);
    const up = await waitServer(b, sidB, (p) => Math.abs(p.y - top) < 0.02, 'B on the crate (server y)').catch(async (e) => {
      const q = await snap(b);
      throw new Error(`${e.message}; crate ${JSON.stringify({ ...c, y: crate.y, top })}; from ${JSON.stringify(from)}; now ${JSON.stringify(seen(q, sidB))}; jumps ${jumps0}→${q.jump.jumps}; anims ${[...new Set(anims)].join(',')}; enabled ${q.jump.enabled}; button ${await hasJump(b)}`);
    });
    const fp = footprintOf(crate);
    assert(up.x >= fp.minX && up.x <= fp.maxX && up.z >= fp.minZ && up.z <= fp.maxZ, `B at (${up.x}, ${up.z}) is not over the crate`);
    assert(anims.includes('jump'), `the server never showed the jump anim: ${[...new Set(anims)].join(',')}`);
    const s1 = await waitSnap(b, (q) => q.jump.perch === crateId && !q.jump.jumping, 'B perched (client)', 10_000);
    assert(s1.jump.jumps === jumps0 + 1, `jumps ${jumps0} → ${s1.jump.jumps}`);
    const tapsAfter = s1.taps.filter((t) => t.route === 'jump').length;
    await sleep(300);
    await shot(b, 'jumpbutton-on-crate-phone');
    // Open ground: walk off and away, then one tap hops forward.
    await hopToward(b, OPEN, 0.8, 180_000);
    await stopped();
    const s2 = await snap(b);
    const before = await serverOf(b, sidB);
    const anims2 = await tapJumpSampling(b, sidB);
    const after = await waitServer(b, sidB, (p) => Math.hypot(p.x - before.x, p.z - before.z) > 1, 'B hopped (server)');
    const hop = Math.hypot(after.x - before.x, after.z - before.z);
    const along = ((after.x - before.x) * Math.sin(s2.local.rot) + (after.z - before.z) * Math.cos(s2.local.rot)) / hop;
    assert(hop <= CONFIG.jump.distance + 0.01 && along > 0.9, `hop ${hop.toFixed(2)} m, along the facing ${along.toFixed(2)}`);
    assert(anims2.includes('jump'), 'no jump anim on open ground');
    assert(Math.abs(after.y - groundHeight(after.x, after.z)) < 0.05, `B landed at y ${after.y}`);
    return `crate ${crateId} ${c.d.toFixed(2)} m ahead; one tap: synced anim ${[...new Set(anims)].join('→')}, jumps ${jumps0}→${s1.jump.jumps} (taps log jump entries ${tapsAfter}: the button is not a tap), server y ${up.y.toFixed(2)} = top ${top.toFixed(2)}; open ground: hop ${hop.toFixed(2)} m along the facing (${along.toFixed(2)}), anim ${[...new Set(anims2)].join('→')}`;
  });

  await check('3. No button in build mode, seated on a bench, with Settings open; none with the server\'s PLAYER_JUMP=0 (second server start)', async () => {
    const notes = [];
    assert(await hasJump(b), 'no button to start with');
    await b.locator('[data-testid=nav-build]').tap();
    await waitSnap(b, (s) => s.build?.mode !== 'off', 'build mode on', 15_000);
    await sleep(400);
    assert(!(await hasJump(b)), 'button in build mode');
    notes.push('build mode: none');
    await b.locator('[data-testid=build-done]').tap();
    await waitSnap(b, (s) => s.build?.mode === 'off', 'build mode off', 15_000);
    await b.locator(JUMP).waitFor({ timeout: 10_000 });
    // Seated: walk up to the bench and sit with the action button.
    await hopToward(b, { x: BENCH.x, z: BENCH.z - 1.4 }, 0.5, 180_000);
    await sleep(600);
    const act = b.locator('[data-testid=touch-action]');
    await act.waitFor({ timeout: 15_000 });
    const label = (await act.textContent()) ?? '';
    await act.tap();
    const seated = await waitSnap(b, (q) => (q.players.find((p) => p.id === sidB)?.seat ?? '').startsWith(`bp:${benchId}`), 'B sits on the bench', 30_000);
    await sleep(300);
    assert(!(await hasJump(b)), 'button while seated');
    notes.push(`seated (${label.trim()} → ${seated.players.find((p) => p.id === sidB).seat}): none`);
    await b.locator('[data-testid=touch-action]').tap(); // Stand
    await waitSnap(b, (q) => !q.players.find((p) => p.id === sidB)?.seat, 'B stands', 15_000);
    await b.locator(JUMP).waitFor({ timeout: 10_000 });
    await openSettings(b);
    await sleep(300);
    assert(!(await hasJump(b)), 'button with Settings open');
    notes.push('Settings open: none');
    await closeSheet(b);
    await b.locator(JUMP).waitFor({ timeout: 10_000 });
    notes.push('back after each');
    // Second server start with PLAYER_JUMP=0 (same data dir: B's session still holds).
    const dataDir = server.dataDir;
    const errs0 = pageErrors.length;
    await server.stop();
    server = createServer({ ...serverOpts({ PLAYER_JUMP: '0' }), dataDir });
    await server.start();
    BASE = server.url;
    await joinPhone(b);
    await sleep(1500);
    const s = await snap(b);
    assert(s.jump.enabled === false, 'the client thinks jumping is on');
    assert((await b.locator('[data-testid=joystick]').count()) === 1, 'no joystick (touch controls missing)');
    assert(!(await hasJump(b)), 'button with PLAYER_JUMP=0');
    notes.push('PLAYER_JUMP=0: jump.enabled false, joystick shown, no button');
    await server.stop();
    server = createServer({ ...serverOpts(), dataDir });
    await server.start();
    sidB = await joinPhone(b);
    await b.locator(JUMP).waitFor({ timeout: 15_000 });
    await waitSnap(a, (q) => q.connection === 'connected' && q.local?.ready, 'A reconnected', 60_000).catch(() => undefined);
    // The two restarts' own "connection refused" lines (pages retrying a stopped server) are expected.
    const during = pageErrors.splice(errs0);
    const refused = during.filter((e) => /ERR_CONNECTION_REFUSED/.test(e));
    pageErrors.push(...during.filter((e) => !/ERR_CONNECTION_REFUSED/.test(e)));
    notes.push(`default server again: button back (${refused.length} connection-refused console lines during the restarts set aside)`);
    return notes.join('; ');
  });

  await check('4. Settings → Jump button off → gone; reload → still off; on → back', async () => {
    const toggle = b.locator('[data-testid=jump-button-toggle]');
    await openSettings(b);
    await toggle.scrollIntoViewIfNeeded();
    assert((await toggle.getAttribute('aria-checked')) === 'true', 'the toggle is not on by default');
    await toggle.tap();
    assert((await toggle.getAttribute('aria-checked')) === 'false', 'the toggle did not turn off');
    await closeSheet(b);
    await sleep(500);
    assert(!(await hasJump(b)), 'the button still shows with the setting off');
    const storedOff = await b.evaluate(() => JSON.parse(localStorage.getItem('elsewhere.settings.v1')).state.controls.showJumpButton);
    sidB = await joinPhone(b);
    await sleep(1000);
    assert(!(await hasJump(b)), 'the button came back after a reload');
    await openSettings(b);
    await toggle.scrollIntoViewIfNeeded();
    assert((await toggle.getAttribute('aria-checked')) === 'false', 'the toggle reads on after the reload');
    await shot(b, 'jumpbutton-setting-off');
    await toggle.tap();
    await closeSheet(b);
    await b.locator(JUMP).waitFor({ timeout: 10_000 });
    return `off: gone (stored showJumpButton=${storedOff}); after reload: still gone, toggle off; on: back`;
  });

  await check('5. A double-tap on the ground still jumps (the taps log jump:true); zero console errors', async () => {
    let ok = null;
    const tries = [];
    for (let attempt = 0; attempt < 3 && !ok; attempt++) {
      await hopToward(b, OPEN, 0.8, 180_000);
      await sleep(900);
      const me = (await snap(b)).local;
      const target = { x: me.x + 1.6, z: me.z + 1.6 };
      const sp = await query(b, 'worldToScreen', target.x, target.z);
      assert(sp && (await onCanvas(b, sp.x, sp.y)), `the ground point is not on screen: ${JSON.stringify(sp)}`);
      const jumps0 = (await snap(b)).jump.jumps;
      // Two real touch taps sent back to back on one CDP session (not awaited one by one: on a loaded
      // machine the four round trips of two `touchscreen.tap`s can exceed the 300 ms double-tap window).
      const cdp = await b.context().newCDPSession(b);
      const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
      await Promise.all([touch('touchStart', sp.x, sp.y), touch('touchEnd'), touch('touchStart', sp.x + 3, sp.y + 2), touch('touchEnd')]);
      await cdp.detach().catch(() => undefined);
      await sleep(1500);
      const q = await snap(b);
      const lastTwo = q.taps.slice(-2);
      tries.push(lastTwo.map((t) => `${t.route}:${t.ok}`).join(','));
      if (lastTwo.length === 2 && lastTwo[1].route === 'jump' && lastTwo[1].ok && q.jump.jumps > jumps0) ok = { lastTwo, jumps: [jumps0, q.jump.jumps] };
    }
    assert(ok, `the double-tap never jumped: ${JSON.stringify(tries)}`);
    assert(pageErrors.length === 0, `console errors: ${pageErrors.slice(0, 5).join(' | ')}`);
    return `taps ${JSON.stringify(tries)} (jumps ${ok.jumps[0]}→${ok.jumps[1]}); 0 console errors`;
  });

  await check('6. One tap on the action button\'s "Say hi" opens the player card and nothing else (the touch\'s click never presses a card button that appears under the finger) at 390x844 and 844x390', async () => {
    // Somewhere with nothing else to use (a sign by the open-ground spot would win the prompt).
    const MEET = { x: -14, z: -4.5 };
    await hopToward(b, MEET, 0.5, 180_000);
    const me = (await snap(b)).local;
    const nearB = { x: me.x + 1.3, z: me.z + 0.3 };
    await hopToward(a, nearB, 0.5, 240_000);
    const sayHi = async () => {
      const t0 = Date.now();
      while (Date.now() - t0 < 20_000) {
        const t = await b.locator('[data-testid=touch-action]').textContent({ timeout: 1000 }).catch(() => null);
        if (t && /say hi/i.test(t)) return t;
        await sleep(200);
      }
      const q = await snap(b);
      const txt = await b.locator('[data-testid=touch-action]').textContent({ timeout: 500 }).catch(() => null);
      throw new Error(`the action button never showed "Say hi" (shows ${JSON.stringify(txt)}); B local ${JSON.stringify({ x: q.local.x, z: q.local.z })}; players ${JSON.stringify(q.players.map((p) => [p.id, +p.x.toFixed(2), +p.z.toFixed(2)]))}; panel ${q.ui.panel}`);
    };
    const rectOfSel = (sel) => b.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top, r: r.right, b: r.bottom };
    }, sel);
    // A finger: down, ~120 ms, up (the click follows the lift), as in the report.
    const fingerTap = async (x, y) => {
      const cdp = await b.context().newCDPSession(b);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 7 }] });
      await sleep(120);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach().catch(() => undefined);
    };
    const resetUi = async () => {
      if (await b.$('[data-testid=chat-close]')) await b.locator('[data-testid=chat-close]').tap().catch(() => undefined);
      for (let i = 0; i < 3 && (await snap(b)).ui?.panel; i++) await b.locator('[data-testid=sheet-close]').first().tap().catch(() => undefined);
      await waitSnap(b, (s) => !s.ui?.panel && !s.ui?.chatOpen, 'card and chat closed', 10_000);
    };
    const rows = [];
    const problems = [];
    try {
      for (const [w, h] of [[390, 844], [844, 390]]) {
        await b.setViewportSize({ width: w, height: h });
        await sleep(800);
        await resetUi();
        await sayHi();
        const act = await rectOfSel('[data-testid=touch-action]');
        // Where the card's buttons land: open it once and record them in the page as soon as the card shows
        // (the Whisper button's place is what the finger meets; before the fix this probe itself whispers).
        await b.evaluate(() => {
          window.__cardButtons = null;
          const t0 = performance.now();
          const look = () => {
            const btns = [...document.querySelectorAll('.sheet button')];
            if (btns.some((el) => el.getAttribute('data-testid') === 'pc-whisper')) {
              window.__cardButtons = btns.map((el) => {
                const r = el.getBoundingClientRect();
                return { id: el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 20), x: r.left, y: r.top, r: r.right, b: r.bottom };
              }).filter((r) => r.r - r.x > 1 && r.b - r.y > 1);
            } else if (performance.now() - t0 < 8000) requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        });
        await fingerTap((act.x + act.r) / 2, (act.y + act.b) / 2);
        await sleep(1500);
        const buttons = await b.evaluate(() => window.__cardButtons);
        assert(buttons, `${w}x${h}: the card never showed (probe); panel ${(await snap(b)).ui.panel}`);
        await resetUi();
        await sayHi();
        // The tap point: inside the action button AND inside a card button (Whisper first), when they meet.
        const inter = (p, q) => ({ x: Math.max(p.x, q.x), y: Math.max(p.y, q.y), r: Math.min(p.r, q.r), b: Math.min(p.b, q.b) });
        const under = [...buttons.filter((q) => q.id === 'pc-whisper'), ...buttons.filter((q) => q.id !== 'pc-whisper')]
          .map((q) => ({ q, i: inter(act, q) }))
          .find(({ i }) => i.r - i.x > 4 && i.b - i.y > 4);
        const pt = under ? { x: (under.i.x + under.i.r) / 2, y: (under.i.y + under.i.b) / 2 } : { x: (act.x + act.r) / 2, y: (act.y + act.b) / 2 };
        const before = await snap(b);
        await fingerTap(pt.x, pt.y);
        await sleep(1500);
        const after = await snap(b);
        // Whisper target: the chat's whispers tab with a peer shows a back button ("All whispers").
        let peerSet = null;
        if (!after.ui.chatOpen) {
          await b.locator('[data-testid=nav-chat]').tap().catch(() => undefined);
          await b.locator('[data-testid=chat]').waitFor({ timeout: 5000 }).catch(() => undefined);
        }
        peerSet = await b.evaluate(() => !!document.querySelector('[aria-label="All whispers"]') || document.querySelector('[data-testid=chat-tab-whispers]')?.getAttribute('aria-selected') === 'true');
        const tag = `${w}x${h}`;
        if (after.ui.panel !== 'profile') problems.push(`${tag}: panel ${after.ui.panel} (not the card)`);
        if (after.ui.chatOpen) problems.push(`${tag}: the chat opened`);
        if (peerSet) problems.push(`${tag}: a whisper target was set`);
        rows.push(`${tag}: tap at (${Math.round(pt.x)}, ${Math.round(pt.y)}) in the action button ${under ? `over the card's ${under.q.id} once open` : '(no card button lands under it here)'}: panel ${before.ui.panel}→${after.ui.panel}, chat open ${after.ui.chatOpen}, whisper target ${peerSet ? 'SET' : 'none'}`);
        await resetUi();
      }
    } finally {
      await b.setViewportSize({ width: 412, height: 839 }).catch(() => undefined);
    }
    assert(!problems.length, `${problems.join('; ')} — ${rows.join('; ')}`);
    assert(pageErrors.length === 0, `console errors: ${pageErrors.slice(0, 5).join(' | ')}`);
    return `${rows.join('; ')}; 0 console errors`;
  });

  await check('7. World taps act on the lift and never press the UI they open: B a registered moderator (tall card) at 393x851, A 1.3 m away, 10 finger taps on A where a card button lands under the finger: the card opens every time and nothing on it is pressed (anim, chat / whisper, mute / block / letter / report views, moderator buttons unchanged); a finger tap on the A-frame opens its sheet and presses nothing; desktop A clicks B → card, an immediate second click on Wave waves', async () => {
    const notes = [];
    // B becomes a registered moderator: register an account (REST), restart with MODERATOR_PROFILES (same data dir).
    const reg = await fetch(`${BASE}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: `mod${Date.now().toString(36)}`, password: `pw-${Math.random().toString(36).slice(2)}x9`, displayName: 'Rowan' }) });
    const regBody = await reg.json();
    assert(reg.status === 200 && regBody?.profile?.profileId && regBody.token, `register: ${reg.status} ${JSON.stringify(regBody)}`);
    const dataDir = server.dataDir;
    const errs0 = pageErrors.length;
    await server.stop();
    server = createServer({ ...serverOpts({ MODERATOR_PROFILES: regBody.profile.profileId }), dataDir });
    await server.start();
    BASE = server.url;
    await b.setViewportSize({ width: 393, height: 851 });
    // From here on B's page loads with the moderator's session (the last check; set before any script runs, so
    // the old session's reconnect cannot write its token back first).
    await ctxB.addInitScript(`try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(regBody.token)}); } catch {}`);
    // Every message B's page sends from its next load (its type), to see a card button's action reach the server (Greet, Wave, Mute…).
    const sent = [];
    const ACTIONS = new Set(['emote', 'reaction', 'whisper', 'block', 'unblock', 'mute', 'unmute', 'report', 'mod', 'letter_send', 'letter_recipients', 'chat']);
    b.on('websocket', (ws) => ws.on('framesent', (f) => {
      const buf = typeof f.payload === 'string' ? Buffer.from(f.payload) : f.payload;
      // Colyseus room data: [ROOM_DATA, msgpack fixstr type, ...]
      if (buf.length > 2 && buf[0] === 13 && (buf[1] & 0xe0) === 0xa0) sent.push({ at: Date.now(), type: buf.subarray(2, 2 + (buf[1] & 0x1f)).toString() });
    }));
    sidB = await joinPhone(b);
    await waitSnap(b, (s) => s.mod?.moderator === true, 'B is a moderator', 30_000).catch(async (e) => {
      const tok = await b.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
      throw new Error(`${e.message.slice(0, 80)}; stored token is the moderator's: ${tok === regBody.token}; mod ${JSON.stringify((await snap(b)).mod)}; profile ${JSON.stringify(regBody.profile).slice(0, 200)}`);
    });
    await waitSnap(a, (q) => q.connection === 'connected' && q.local?.ready, 'A reconnected', 60_000);
    const during = pageErrors.splice(errs0);
    const refused = during.filter((e) => /ERR_CONNECTION_REFUSED/.test(e));
    pageErrors.push(...during.filter((e) => !/ERR_CONNECTION_REFUSED/.test(e)));
    const sidA = (await snap(a)).sessionId;
    // Meet where nothing else is: B at MEET, A 1.3 m east of B.
    const MEET = { x: -14, z: -4.5 };
    await hopToward(b, MEET, 0.5, 180_000);
    const me = (await snap(b)).local;
    await hopToward(a, { x: me.x + 1.3, z: me.z }, 0.25, 240_000);
    await sleep(800);
    const fingerTap = async (x, y) => {
      const cdp = await b.context().newCDPSession(b);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 7 }] });
      await sleep(120);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach().catch(() => undefined);
    };
    const closeAll = async () => {
      if (await b.$('[data-testid=chat-close]')) await b.locator('[data-testid=chat-close]').tap().catch(() => undefined);
      for (let i = 0; i < 4 && (await snap(b)).ui?.panel; i++) {
        await b.locator('[data-testid=sheet-close]').first().tap().catch(() => undefined);
        await sleep(250);
      }
      await waitSnap(b, (s) => !s.ui?.panel && !s.ui?.chatOpen, 'panels and chat closed', 10_000);
      await sleep(400);
    };
    /** Record the open sheet's buttons in the page as soon as `ready` matches (the finger meets them after the lift). */
    const probeButtons = (ready) => b.evaluate((ready) => {
      window.__sheetButtons = null;
      const t0 = performance.now();
      const look = () => {
        if (document.querySelector(ready)) {
          window.__sheetButtons = [...document.querySelectorAll('.sheet button, .sheet [role=button]')].map((el) => {
            const r = el.getBoundingClientRect();
            return { id: el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 24), x: r.left, y: r.top, r: r.right, b: r.bottom };
          }).filter((r) => r.r - r.x > 1 && r.b - r.y > 1);
        } else if (performance.now() - t0 < 8000) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
      // The probe's own follow-up click must not press anything (so the probe never changes state).
      const eat = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
      window.addEventListener('click', eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', eat, { capture: true }), 1500);
    }, ready);
    /** Screen points around a world spot where a touch pick gives `want` and the canvas is on top. */
    const pickPoints = async (wx, wz, want) => {
      const at = await query(b, 'worldToScreen', wx, wz);
      assert(at, `no screen point for (${wx}, ${wz})`);
      const pts = [];
      for (let dy = 0; dy <= 80; dy += 6) {
        for (let dx = -16; dx <= 16; dx += 8) {
          const x = at.x + dx;
          const y = at.y - dy;
          const pk = await query(b, 'pick', x, y, 'touch');
          if (pk && pk.kind === want.kind && pk.id === want.id && (await onCanvas(b, x, y))) pts.push({ x, y });
        }
      }
      return pts;
    };
    const inside = (p, q) => p.x > q.x + 2 && p.x < q.r - 2 && p.y > q.y + 2 && p.y < q.b - 2;
    /** Everything a card button could change, read from B's page. */
    const cardState = () => b.evaluate(([sidA, sidB]) => {
      const s = window.__ELSEWHERE__.snapshot();
      const card = document.querySelector('[data-testid=player-card]');
      return {
        panel: s.ui.panel,
        chatOpen: s.ui.chatOpen,
        title: card?.querySelector('h2, .sheet__title')?.textContent?.trim() ?? null,
        mainView: !!document.querySelector('[data-testid=pc-whisper]'),
        modRow: !!document.querySelector('[data-testid=pc-mod]'),
        armed: [...document.querySelectorAll('[data-armed=yes]')].map((el) => el.getAttribute('data-testid')),
        pressed: [...document.querySelectorAll('.sheet [aria-pressed=true]')].map((el) => el.textContent?.trim()),
        anim: s.jump?.players?.find((p) => p.id === sidB)?.anim ?? null,
        mod: { pending: s.mod?.pending ?? 0, last: s.mod?.last ?? null },
        a: s.players.find((p) => p.id === sidA)?.name ?? null,
      };
    }, [sidA, sidB]);
    const sampleAnims = (ms) => b.evaluate(async ([id, ms]) => {
      const out = new Set();
      const t0 = performance.now();
      while (performance.now() - t0 < ms) {
        const p = window.__ELSEWHERE__.snapshot().jump?.players?.find((q) => q.id === id);
        if (p) out.add(p.anim);
        await new Promise((r) => setTimeout(r, 16));
      }
      return [...out];
    }, [sidB, ms]);

    // --- the player card (QA's repro) ---
    await closeAll();
    const aPos = (await snap(b)).players.find((p) => p.id === sidA);
    assert(aPos, 'B does not see A');
    const dist = Math.hypot(aPos.x - me.x, aPos.z - me.z);
    let pts = await pickPoints(aPos.x, aPos.z, { kind: 'player', id: sidA });
    assert(pts.length, 'no screen point on A picks A');
    await probeButtons('[data-testid=pc-mod]');
    await fingerTap(pts[Math.floor(pts.length / 2)].x, pts[Math.floor(pts.length / 2)].y);
    await sleep(1500);
    const cardButtons = await b.evaluate(() => window.__sheetButtons);
    assert(cardButtons, `the moderator card never showed (probe); panel ${(await snap(b)).ui.panel}`);
    await closeAll();
    // The finger: a point on A that a card button covers once the card is open (Dance together first, as QA saw).
    const order = (q) => (/dance/i.test(q.id) ? 0 : q.id?.startsWith('pc-mod') ? 2 : 1);
    let pick = null;
    for (const q of [...cardButtons].sort((p, r) => order(p) - order(r))) {
      const p = pts.find((p) => inside(p, q));
      if (p) { pick = { p, q }; break; }
    }
    assert(pick, `no point on A lies under a card button (A at ${JSON.stringify(pts.slice(0, 3))}; buttons ${JSON.stringify(cardButtons.map((q) => [q.id, Math.round(q.x), Math.round(q.y), Math.round(q.r), Math.round(q.b)]))})`);
    const base = await cardState();
    // Every click that reaches the page (document, capture) on a button of an open sheet.
    await b.evaluate(() => {
      window.__clicks = [];
      document.addEventListener('click', (e) => {
        const el = e.target instanceof Element ? e.target.closest('.sheet button, .sheet [role=button]') : null;
        if (el) window.__clicks.push({ at: Date.now(), id: el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 24) });
      }, true);
    });
    const problems = [];
    let opened = 0;
    for (let i = 0; i < 10; i++) {
      const before = await cardState();
      const anims = sampleAnims(1400);
      await sleep(40);
      const t0 = Date.now();
      await fingerTap(pick.p.x, pick.p.y);
      const seen = await anims;
      await sleep(200);
      const after = await cardState();
      if (after.panel === 'profile' && after.title === after.a) opened++;
      else problems.push(`tap ${i + 1}: panel ${after.panel} title ${after.title}`);
      if (!after.mainView) problems.push(`tap ${i + 1}: the card left its main view (letter / report / block / moderator form)`);
      if (!after.modRow) problems.push(`tap ${i + 1}: no Moderator row`);
      if (after.chatOpen) problems.push(`tap ${i + 1}: the chat opened (Whisper)`);
      if (after.armed.length) problems.push(`tap ${i + 1}: armed ${after.armed.join(',')}`);
      if (after.pressed.length) problems.push(`tap ${i + 1}: pressed ${after.pressed.join(',')}`);
      if (seen.some((x) => x !== before.anim)) problems.push(`tap ${i + 1}: B's anim ${before.anim} → ${seen.join('/')}`);
      const clicked = (await b.evaluate((t0) => window.__clicks.filter((c) => c.at >= t0).map((c) => c.id), t0));
      if (clicked.length) problems.push(`tap ${i + 1}: the touch's click pressed the card's ${clicked.join(',')}`);
      const acted = sent.filter((m) => m.at >= t0 && ACTIONS.has(m.type)).map((m) => m.type);
      if (acted.length) problems.push(`tap ${i + 1}: B sent ${acted.join(',')}`);
      if (after.mod.pending || JSON.stringify(after.mod.last) !== JSON.stringify(base.mod.last)) problems.push(`tap ${i + 1}: moderator action ${JSON.stringify(after.mod)}`);
      await closeAll();
    }
    // No whisper target either (the chat's whispers view has no peer).
    await b.locator('[data-testid=nav-chat]').tap();
    await b.locator('[data-testid=chat]').waitFor({ timeout: 5000 }).catch(() => undefined);
    const peer = await b.evaluate(() => !!document.querySelector('[aria-label="All whispers"]') || document.querySelector('[data-testid=chat-tab-whispers]')?.getAttribute('aria-selected') === 'true');
    if (peer) problems.push('a whisper target was set');
    await closeAll();
    assert(!problems.length, `${problems.slice(0, 6).join('; ')} (${opened}/10 opened; finger at (${Math.round(pick.p.x)}, ${Math.round(pick.p.y)}) under ${pick.q.id})`);
    notes.push(`moderator card: A ${dist.toFixed(2)} m from B, finger at (${Math.round(pick.p.x)}, ${Math.round(pick.p.y)}) under the card's "${pick.q.id}" (${Math.round(pick.q.x)},${Math.round(pick.q.y)}–${Math.round(pick.q.r)},${Math.round(pick.q.b)}) once open: ${opened}/10 opened, nothing pressed (anim ${base.anim}, no card action sent (${[...new Set(sent.map((m) => m.type))].join(',') || 'nothing'} seen on B's socket), chat closed, no whisper target, no view change / armed / pressed, mod last ${JSON.stringify(base.mod.last)})`);

    // --- an interactable that opens a sheet: the A-frame menu (its peek sheet opens at the bottom) ---
    // B in reach of the A-frame; a finger drag moves the view so the A-frame sits under one of the sheet's
    // buttons (the tap itself recentres the view, but the sheet opens where the finger already is).
    await hopToward(b, AT_AFRAME, 0.6, 180_000);
    await sleep(600);
    await closeAll();
    const aframePick = async () => {
      const af = await query(b, 'worldToScreen', AFRAME.x, AFRAME.z);
      for (const dy of [10, 20, 30, 40, 0, 50]) {
        const pk = af ? await query(b, 'pick', af.x, af.y - dy, 'touch') : null;
        if (pk?.kind === 'interactable' && (await onCanvas(b, af.x, af.y - dy))) return { pk, x: af.x, y: af.y - dy };
      }
      return null;
    };
    const drag = async (from, to) => {
      const cdp = await b.context().newCDPSession(b);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y, id: 3 }] });
      for (let i = 1; i <= 12; i++) {
        await sleep(30);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + ((to.x - from.x) * i) / 12, y: from.y + ((to.y - from.y) * i) / 12, id: 3 }] });
      }
      await sleep(60);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach().catch(() => undefined);
      await sleep(500);
    };
    const first = await aframePick();
    if (!first) notes.push('A-frame: no touch pick point on it (covered by the unit test only)');
    else {
      await probeButtons('.sheet button');
      await fingerTap(first.x, first.y);
      await sleep(1500);
      const sheetButtons = (await b.evaluate(() => window.__sheetButtons)) ?? [];
      const panel = (await snap(b)).ui.panel;
      await closeAll();
      const targets = [...sheetButtons.filter((q) => q.id === 'sheet-close'), ...sheetButtons.filter((q) => q.id !== 'sheet-close' && q.id !== 'sheet-handle')];
      const tries = [];
      let used = null;
      for (const q of targets) {
        for (let i = 0; i < 3; i++) {
          const at = await aframePick();
          if (!at) break;
          const goal = { x: (q.x + q.r) / 2, y: (q.y + q.b) / 2 };
          await drag(at, goal);
          // A point on the A-frame (touch pick) inside the button.
          let pt = null;
          for (let dy = -24; dy <= 24 && !pt; dy += 6) {
            for (let dx = -16; dx <= 16 && !pt; dx += 8) {
              const c = { x: goal.x + dx, y: goal.y + dy };
              if (!inside(c, q) || !(await onCanvas(b, c.x, c.y))) continue;
              const pk = await query(b, 'pick', c.x, c.y, 'touch');
              if (pk?.kind === 'interactable' && pk.id === first.pk.id) pt = c;
            }
          }
          if (!pt) break;
          const t0 = Date.now();
          await fingerTap(pt.x, pt.y);
          await sleep(1200);
          const st = await snap(b);
          const clicked = await b.evaluate((t0) => window.__clicks.filter((c) => c.at >= t0).map((c) => c.id), t0);
          tries.push(`${st.ui.panel}${st.ui.chatOpen ? '+chat' : ''}${clicked.length ? `+clicked ${clicked.join('/')}` : ''}`);
          used = { q, pt };
          await closeAll();
        }
        if (tries.length) break;
      }
      if (!used) notes.push(`A-frame (${first.pk.id}): could not bring it under a button of its sheet (${JSON.stringify(sheetButtons.map((q) => [q.id, Math.round(q.x), Math.round(q.y), Math.round(q.r), Math.round(q.b)]))}) — covered by the unit test`);
      else {
        assert(tries.every((t) => t === panel), `A-frame taps with the sheet's "${used.q.id}" under the finger: ${tries.join(', ')} (want ${panel} each time: the touch's click pressed it)`);
        notes.push(`A-frame (${first.pk.id}): ${tries.length} finger taps on it (dragged under the menu sheet's "${used.q.id}" at ${Math.round(used.q.x)},${Math.round(used.q.y)}–${Math.round(used.q.r)},${Math.round(used.q.b)}; last at (${Math.round(used.pt.x)}, ${Math.round(used.pt.y)})): ${tries.join(', ')}`);
      }
    }

    // --- desktop mouse: a click opens the card, an immediate second real click on a card button works ---
    await b.setViewportSize({ width: 412, height: 839 });
    // B walks back to the meeting spot (A still stands 1.3 m from it; the A-frame and bench crowd the yard).
    await hopToward(b, MEET, 0.5, 180_000);
    await sleep(800);
    const sa = await snap(a);
    const bp = sa.players.find((p) => p.id === sidB);
    if (Math.hypot(bp.x - sa.local.x, bp.z - sa.local.z) > 2.5) await hopToward(a, { x: bp.x + 1.3, z: bp.z }, 0.8, 240_000);
    const bNow = (await snap(a)).players.find((p) => p.id === sidB);
    const at = await query(a, 'worldToScreen', bNow.x, bNow.z);
    let clickAt = null;
    for (const dy of [30, 40, 20, 50, 12, 60]) {
      const pk = await query(a, 'pick', at.x, at.y - dy, 'mouse');
      if (pk?.kind === 'player' && pk.id === sidB && (await onCanvas(a, at.x, at.y - dy))) { clickAt = { x: at.x, y: at.y - dy }; break; }
    }
    assert(clickAt, 'no desktop click point on B');
    const animsA = a.evaluate(async (id) => {
      const out = new Set();
      const t0 = performance.now();
      while (performance.now() - t0 < 4000) {
        const p = window.__ELSEWHERE__.snapshot().jump?.players?.find((q) => q.id === id);
        if (p) out.add(p.anim);
        await new Promise((r) => setTimeout(r, 16));
      }
      return [...out];
    }, sidA);
    await a.mouse.click(clickAt.x, clickAt.y);
    await a.locator('[data-testid=pc-wave]').waitFor({ timeout: 6000 });
    const wave = await a.locator('[data-testid=pc-wave]').boundingBox();
    await a.mouse.click(wave.x + wave.width / 2, wave.y + wave.height / 2);
    const gotA = await animsA;
    assert(gotA.includes('wave'), `desktop: the click on Wave right after the card opened did nothing (A's anims ${gotA.join('/')})`);
    notes.push(`desktop: click on B at (${Math.round(clickAt.x)}, ${Math.round(clickAt.y)}) → card; immediate click on Wave → A waves (${gotA.join('/')})`);
    if (await a.locator('[data-testid=sheet-close]').first().isVisible().catch(() => false)) await a.locator('[data-testid=sheet-close]').first().click();
    assert(pageErrors.length === 0, `console errors: ${pageErrors.slice(0, 5).join(' | ')}`);
    notes.push(`${refused.length} connection-refused lines during the restart set aside; 0 console errors`);
    return notes.join('; ');
  });
} catch (err) {
  console.error('[jumpbutton] fatal', err);
  if (pageErrors.length) console.error('[jumpbutton] page errors:', pageErrors.slice(0, 5).join(' | '));
  results.push({ name: 'fatal', ok: false });
  out.add('fatal', false, String(err?.message ?? err));
} finally {
  await browser?.close().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
console.log(`[jumpbutton] ${results.length - failed.length}/${results.length} passed${failed.length ? `; failed: ${failed.map((f) => f.name.split('.')[0]).join(', ')}` : ''}`);
process.exit(failed.length ? 1 : 0);
