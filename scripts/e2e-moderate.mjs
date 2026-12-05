#!/usr/bin/env node
/**
 * Moderate from inside the game (cycle 08, Brief MO) — real browsers against the REAL production build.
 *
 *   npm run build && npm run e2e:moderate
 *
 * Own production server (scripts/lib/server.mjs; port $MODERATE_PORT or 2709, fresh temp DATA_DIR). Staged
 * through the real server path first, on a staging server with no moderators (and BUILD_RANGE opened for the
 * protocol client): A registers an account through the REST API, B and C take guest sessions, B places a
 * sign. Then the server restarts with MODERATOR_PROFILES=<A's id>,<C's id> (C is a guest: not active until it registers) and a
 * random ADMIN_TOKEN, same data dir and session secret. Desktop A (1440x900, mouse: the moderator), phone B
 * (Pixel 7, touch), desktop C; later A again on a Pixel 7 page (logged in again). Low graphics. Every client
 * launches through scripts/lib/gfx.mjs `launchBrowser`. Every HTTP response body and WebSocket frame the
 * pages get is recorded for the token grep.
 *
 * Checks (named; exit 0 only if all pass):
 *  1. A (desktop, registered, listed) sees the Moderator row on B's card; C (listed but a guest) and B
 *     (Pixel 7) do not; B's forged `mod` actions (protocol client with B's own token) are refused and change nothing
 *  2. A mutes B for 1 h → B's chat is refused with the mute text; A lifts it from Settings → Moderation → B chats again
 *  3. B's sign; A, with the remove tool, "Remove (moderator)" → gone for both; B got the owner notice; the audit (admin GET) has the entry
 *  4. B reports C with chat evidence; A (on a Pixel 7 page, logged in again) opens Settings → Moderation, sees the
 *     report and its evidence, closes it → the admin reports route shows status 'closed' with the note
 *  5. A kicks B → B sees the kicked screen and can rejoin; A bans B 24 h with a reason → B is disconnected and the
 *     rejoin is refused; the bundle / response / frame grep for the token is clean; zero console errors
 *
 * Env: MODERATE_PORT, MODERATE_SHOTS (screenshot dir, default none), MODERATE_CLIENT_DIST (or CLIENT_DIST: serve
 * another client build), MODERATE_VERBOSE=1, E2E_RESULT.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { CONFIG, PIECES, ROOM_NAME, natureBlocking } from '@elsewhere/shared';
import { assert, buildState, closeBuild, hopToward, onCanvas, openBuild, press, query, screenOf, sleep, snap, tapOrClick, waitSnap } from './lib/browser.mjs';
import { closePanel } from './lib/phone.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { builderClient } from './lib/seed.mjs';
import { ROOT, createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.MODERATE_PORT ?? 2709);
const SHOTS = shotsDir(process.env.MODERATE_SHOTS, null, ROOT);
const VERBOSE = !!process.env.MODERATE_VERBOSE;
const DATA_DIR = tempDir('elsewhere-moderate-');
const SECRET = randomBytes(32).toString('hex');
const ADMIN_TOKEN = `adm_${randomBytes(24).toString('hex')}`;
const DIST = path.resolve(process.env.MODERATE_CLIENT_DIST ?? process.env.CLIENT_DIST ?? path.join(ROOT, 'client/dist'));
const clientEnv = { CLIENT_DIST: DIST };
for (const k of ['BUILD_RANGE', 'BUILD_RATE_CAPACITY', 'BUILD_RATE_PER_SECOND', 'MODERATOR_PROFILES', 'ADMIN_TOKEN']) delete process.env[k];
const serverOpts = { port: PORT, dataDir: DATA_DIR, label: 'moderate', verbose: VERBOSE, logPrefix: '[moderate] server: ' };
const staging = createServer({ ...serverOpts, env: { ...clientEnv, SESSION_SECRET: SECRET, BUILD_RANGE: '400', BUILD_RATE_CAPACITY: '1000', BUILD_RATE_PER_SECOND: '1000' } });
let server = null;
const BASE = staging.url;
const log = (...x) => console.log('[moderate]', ...x);

/** B's sign: just west of the Town Square (the festive-build site), where A walks to remove it. */
const SIGN = { kind: 'sign', x: -14.5, z: 5.5, rot: 0, level: 0, variant: PIECES.sign.variants[0].id, text: 'Birch woz ere' };
const STAND_A = { x: -16.5, z: 5.5 };

const results = [];
const pageErrors = [];
const bodies = [];
const frames = [];
const out = resultFile('moderate', () => pageErrors);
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
    for (const [l, p] of Object.entries(pages)) if (p && !p.isClosed()) await shot(p, `fail-${name.split('.')[0]}-${l}`);
  }
}
/** Console errors we expect and allow: none, except the banned client's refused rejoin (the server's refusal, by design). */
let banRejoinAllowed = null;
const allowedErrors = [];
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label}: pageerror ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (banRejoinAllowed === label && /suspended|forbidden/i.test(t)) return void allowedErrors.push(t);
    pageErrors.push(`${label}: ${t}`);
  });
  page.on('response', async (r) => {
    try {
      const ct = r.headers()['content-type'] ?? '';
      if (/json|text|javascript|html|css|svg/.test(ct)) bodies.push({ url: r.url(), text: await r.text() });
    } catch {
      /* closed */
    }
  });
  page.on('websocket', (ws) => {
    ws.on('framereceived', (f) => frames.push(typeof f.payload === 'string' ? f.payload : Buffer.from(f.payload).toString('latin1')));
    ws.on('framesent', (f) => frames.push(typeof f.payload === 'string' ? f.payload : Buffer.from(f.payload).toString('latin1')));
  });
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 82 }).catch(() => undefined);
}
const LOW = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
const ready = (s) => s?.connection === 'connected' && s?.local?.ready && s.navReady && s.build?.synced;
const selfId = (s) => s.sessionId ?? s.local?.id;
const tokenScript = (tok) => `try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(tok)}); } catch {}`;

async function rest(p, { method = 'GET', body, token } = {}) {
  const res = await fetch(`${BASE}${p}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  bodies.push({ url: p, text });
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }
  return { status: res.status, body: json };
}
const admin = (p) => rest(p, { token: ADMIN_TOKEN });

/** A protocol client holding `token` (forged messages; records every message it gets). */
async function protocolClient(token) {
  const room = await new Client(BASE.replace(/^http/, 'ws')).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token });
  const got = [];
  room.onMessage('*', (type, m) => got.push({ type, m }));
  await sleep(500);
  return { room, got, leave: () => room.leave().catch(() => undefined) };
}

/** Tap (touch) / click another player's character until their player card opens (walking near first). */
async function openPlayerCard(page, sessionId) {
  const kind = page.__touch ? 'touch' : 'mouse';
  for (let i = 0; i < 30; i++) {
    const s = await snap(page);
    const p = s.players.find((q) => q.id === sessionId);
    assert(p, `no player ${sessionId} in the room state`);
    if (Math.hypot(p.x - s.local.x, p.z - s.local.z) > 6) await hopToward(page, { x: p.x + 1.5, z: p.z + 1.5 }, 3, 120_000);
    const at = await query(page, 'worldToScreen', p.x, p.z);
    if (at) {
      for (const dy of [30, 40, 20, 50, 12, 60]) {
        const pk = await query(page, 'pick', at.x, at.y - dy, kind);
        if (pk?.kind === 'player' && pk.id === sessionId && (await onCanvas(page, at.x, at.y - dy))) {
          await tapOrClick(page, at.x, at.y - dy);
          if (await page.waitForSelector('[data-testid=player-card]', { timeout: 6000 }).then(() => true, () => false)) {
            // Characters can stand on top of each other: make sure this is THEIR card before acting on it.
            const title = (await page.textContent('[data-testid=player-card] h2, [data-testid=player-card] .sheet__title').catch(() => '')) ?? '';
            if (title.trim() === p.name) return;
            await closePanel(page);
          }
          break;
        }
      }
    }
    await sleep(500);
  }
  throw new Error(`could not open the player card of ${sessionId}`);
}
/** A two-tap button: the first tap arms it, the second acts. */
async function twoTap(page, sel) {
  await press(page, sel);
  await page.waitForSelector(`${sel}[data-armed=yes]`, { timeout: 5000 });
  await press(page, sel);
}
async function toastText(page, re, ms = 10_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const t = await page.evaluate((src) => [...document.querySelectorAll('[data-testid=toast]')].map((x) => x.textContent ?? '').find((x) => new RegExp(src).test(x)) ?? '', re.source);
    if (t) return t;
    await sleep(200);
  }
  return '';
}
/** The element at the centre of `sel` is `sel` itself (or inside it): nothing covers it. */
async function hittable(page, sel) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !!top && (top === el || el.contains(top));
  }, sel);
}
async function openSettings(page) {
  if (!(await page.$('[data-testid=panel-settings]'))) await press(page, '[data-testid=nav-settings]');
  await page.waitForSelector('[data-testid=panel-settings]', { timeout: 15_000 });
}
async function openModeration(page) {
  await openSettings(page);
  await page.locator('[data-testid=mod-section]').scrollIntoViewIfNeeded();
  if (await page.$('[data-testid=mod-open]')) await press(page, '[data-testid=mod-open]');
  await waitSnap(page, (s) => s.mod?.reports !== null && s.mod?.reports !== undefined, 'moderation lists', 15_000);
}
async function sendChat(page, text) {
  if (!(await page.$('[data-testid=chat-input]'))) await press(page, '[data-testid=nav-chat]');
  await press(page, '[data-testid=chat-tab-town]');
  await page.fill('[data-testid=chat-input]', text);
  await page.press('[data-testid=chat-input]', 'Enter');
}
async function closeChat(page) {
  if (await page.$('[data-testid=chat-close]')) await press(page, '[data-testid=chat-close]').catch(() => undefined);
}
const chatLogHas = (page, text) => page.evaluate((t) => [...document.querySelectorAll('[data-testid=chat-log]')].some((e) => (e.textContent ?? '').includes(t)), text);

/** Stage A's account, B's and C's guest sessions and B's sign through the real server path (no moderators yet). */
async function stage() {
  await staging.start();
  log(`staging server ${BASE}; data dir ${DATA_DIR}; client ${DIST}`);
  const user = `ash${randomBytes(3).toString('hex')}`;
  const password = `pw-${randomBytes(8).toString('hex')}`;
  const reg = await rest('/api/auth/register', { method: 'POST', body: { username: user, password, displayName: 'Ash' } });
  assert(reg.status === 200 && reg.body?.profile?.kind === 'registered', `register A: ${reg.status} ${JSON.stringify(reg.body)}`);
  const guest = async (name) => {
    const r = await rest('/api/session/guest', { method: 'POST', body: { name } });
    assert(r.status === 200, `guest ${name}: ${r.status}`);
    return { token: r.body.token, id: r.body.profile.profileId };
  };
  const B = await guest('Birch');
  const C = await guest('Cedar');
  const st = await builderClient(BASE, { token: B.token });
  const rect = { minX: SIGN.x - 1, maxX: SIGN.x + 1, minZ: SIGN.z - 1, maxZ: SIGN.z + 1 };
  const cleared = new Set();
  for (let n = natureBlocking(rect, cleared); n; n = natureBlocking(rect, cleared)) {
    const r = await st.clear(n.id);
    assert(r.ok || r.reason === 'already_cleared', `staging clear ${n.id}: ${r.reason}`);
    cleared.add(n.id);
  }
  const r = await st.place(SIGN);
  assert(r.ok, `staging sign: ${r.reason} ${r.message ?? ''}`);
  await st.leave();
  await staging.stop();
  return { A: { token: reg.body.token, id: reg.body.profile.profileId, user, password }, B: { ...B, signId: r.pieceId }, C };
}

const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'moderate' });
let S = null;
let a = null;
let b = null;
let c = null;
let sidA = '';
let sidB = '';
let sidC = '';
let nameB = '';
let nameC = '';
const reportNote = `e2e note ${randomBytes(2).toString('hex')}`;
try {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  S = await stage();
  server = createServer({ ...serverOpts, env: { ...clientEnv, SESSION_SECRET: SECRET, MODERATOR_PROFILES: `${S.A.id},${S.C.id}`, ADMIN_TOKEN } });
  await server.start();
  const boot = server.logs().filter((l) => l.includes('[mod]'));
  log(`server ${BASE}; boot: ${boot.join(' / ')}`);
  assert(boot.some((l) => l.includes(`${S.C.id} not active until that profile registers`)), `no guest warning for C: ${boot.join(' | ')}`);
  assert(boot.some((l) => l.includes('[mod] 1 valid moderator (2 listed)')), `boot count: ${boot.join(' | ')}`);

  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxB = await browser.newContext({ ...devices['Pixel 7'] });
  const ctxC = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  for (const ctx of [ctxA, ctxB, ctxC]) await ctx.addInitScript(LOW);
  await ctxA.addInitScript(tokenScript(S.A.token));
  await ctxB.addInitScript(tokenScript(S.B.token));
  await ctxC.addInitScript(tokenScript(S.C.token));
  a = pages.A = await ctxA.newPage();
  b = pages.B = await ctxB.newPage();
  c = pages.C = await ctxC.newPage();
  b.__touch = true;
  watch(a, 'A(desktop)');
  watch(b, 'B(phone)');
  watch(c, 'C(desktop)');
  for (const p of [a, b, c]) await p.goto(`${BASE}/?autojoin=1`);
  const sa0 = await waitSnap(a, (s) => ready(s) && s.mod?.moderator === true, 'A joined as a moderator', 120_000);
  const sb0 = await waitSnap(b, ready, 'B joined', 120_000);
  const sc0 = await waitSnap(c, ready, 'C joined', 120_000);
  sidA = selfId(sa0);
  sidB = selfId(sb0);
  sidC = selfId(sc0);
  // Guests take the name their page joins with: read them from the room.
  nameB = sb0.players.find((p) => p.id === sidB)?.name ?? '';
  nameC = sc0.players.find((p) => p.id === sidC)?.name ?? '';
  assert(nameB && nameC, `names B "${nameB}" C "${nameC}"`);
  for (const p of [a, b, c]) await waitSnap(p, (s) => [sidA, sidB, sidC].every((id) => s.players.some((q) => q.id === id)), 'everyone sees everyone', 30_000);

  await check('1. A sees the Moderator row on B’s card; C (listed guest) and B do not; B’s forged mod actions are refused and change nothing', async () => {
    await sleep(1500);
    for (const [p, l] of [[b, 'B'], [c, 'C']]) assert((await snap(p)).mod?.moderator === false, `${l} thinks it is a moderator`);
    await openPlayerCard(a, sidB);
    await a.waitForSelector('[data-testid=player-card] [data-testid=pc-mod]', { timeout: 10_000 });
    const buttons = await a.$$eval('[data-testid=pc-mod] button', (els) => els.map((e) => e.getAttribute('data-testid')));
    await shot(a, 'moderate-1-A-card');
    await closePanel(a);
    await openPlayerCard(c, sidB);
    await sleep(500);
    assert(!(await c.$('[data-testid=pc-mod]')), 'C sees a Moderator row');
    await closePanel(c);
    await openPlayerCard(b, sidA);
    await sleep(500);
    assert(!(await b.$('[data-testid=pc-mod]')), 'B sees a Moderator row');
    await shot(b, 'moderate-1-B-card');
    await closePanel(b);
    // Forged: B's own token in a protocol client, every action, aimed at A's sign-less world and at C.
    const before = { sanctions: (await admin('/api/admin/sanctions')).body.sanctions.length, reports: (await admin('/api/admin/reports')).body.reports, sign: (await snap(a)).build.pieces.some((q) => q.id === S.B.signId) };
    const forged = await protocolClient(S.B.token);
    const acts = [
      { action: 'sanction', profileId: S.C.id, kind: 'ban', minutes: null, reason: 'forged ban' },
      { action: 'sanction', profileId: S.A.id, kind: 'chat_mute', minutes: 60, reason: '' },
      { action: 'kick', profileId: S.C.id },
      { action: 'removePiece', pieceId: S.B.signId },
      { action: 'removePieces', profileId: S.B.id },
      { action: 'listReports' },
      { action: 'removeNote', noteId: 'n_x' },
      { action: 'resolveReport', reportId: 'rep_x', note: 'forged' },
      { action: 'lift', sanctionId: 'san_x' },
    ];
    const answers = [];
    for (let i = 0; i < acts.length; i++) {
      if (i === 6) await sleep(16_000); // the per-profile bucket (6) refills: every answer is the moderator refusal
      forged.room.send('mod', acts[i]);
      const t0 = Date.now();
      while (Date.now() - t0 < 5000 && forged.got.filter((g) => g.type === 'mod_result').length <= i) await sleep(50);
      answers.push(forged.got.filter((g) => g.type === 'mod_result')[i]?.m);
    }
    assert(answers.every((r) => r && r.ok === false && r.reason === 'not_moderator'), `answers ${JSON.stringify(answers)}`);
    assert(!forged.got.some((g) => g.type === 'mod_reports' || g.type === 'mod_status'), 'the forged client got moderator data');
    await forged.leave();
    await sleep(500);
    const after = { sanctions: (await admin('/api/admin/sanctions')).body.sanctions.length, reports: (await admin('/api/admin/reports')).body.reports, sign: (await snap(a)).build.pieces.some((q) => q.id === S.B.signId) };
    assert(JSON.stringify(after) === JSON.stringify(before), `changed: ${JSON.stringify(before)} → ${JSON.stringify(after)}`);
    for (const p of [a, b, c]) assert((await snap(p)).connection === 'connected', 'someone was disconnected');
    const audit = (await admin('/api/admin/moderators')).body.audit;
    // A non-moderator's refusals never reach the audit ring; they are log lines, at most one per profile per 10 s.
    const inRing = audit.filter((e) => e.moderatorId === S.B.id);
    assert(inRing.length === 0, `B's refusals in the audit ring: ${inRing.length}`);
    const lines = server.logs().filter((l) => l.includes(`[mod] ${S.B.id} `) && l.includes('not_moderator'));
    assert(lines.length >= 1 && lines.length < acts.length, `B's refusal log lines: ${lines.length}`);
    return `A's row: ${buttons.join(', ')}; C and B: no row; ${answers.length} forged actions → not_moderator, nothing changed, 0 in the audit ring, ${lines.length} log lines`;
  });

  await check('2. A mutes B for 1 h → B’s chat is refused with the mute text; A lifts it from Settings → Moderation → B chats again', async () => {
    await openPlayerCard(a, sidB);
    await a.waitForSelector('[data-testid=pc-mod-mute60]', { timeout: 10_000 });
    await twoTap(a, '[data-testid=pc-mod-mute60]');
    const t1 = await toastText(a, /can’t chat for 1 hour/);
    assert(t1.includes(`${nameB} can’t chat for 1 hour`), `A's toast "${t1}"`);
    await closePanel(a);
    const muted = `muted line ${randomBytes(2).toString('hex')}`;
    await sendChat(b, muted);
    const refusal = await toastText(b, /chat is paused/i);
    assert(/Your chat is paused for 60 more minute/.test(refusal), `B's refusal "${refusal}"`);
    await shot(b, 'moderate-2-B-muted');
    await closeChat(b);
    await sleep(1000);
    assert(!(await chatLogHas(a, muted)), 'A saw the muted line');
    await openModeration(a);
    const row = `[data-testid=mod-sanction][data-kind=chat_mute][data-profile="${S.B.id}"]`;
    await a.waitForSelector(row, { timeout: 10_000 });
    await shot(a, 'moderate-2-A-sanctions');
    await twoTap(a, `${row} [data-testid=mod-sanction-lift]`);
    const t2 = await toastText(a, /Lifted/);
    assert(t2.includes(`Lifted ${nameB}’s chat mute`), `A's toast "${t2}"`);
    await a.waitForSelector(row, { state: 'detached', timeout: 10_000 });
    await closePanel(a);
    assert((await snap(a)).mod.reports === null, 'A kept the lists after Settings closed');
    const again = `free again ${randomBytes(2).toString('hex')}`;
    await sendChat(b, again);
    await b.waitForSelector(`[data-testid=chat-log] >> text=${again}`, { timeout: 10_000 });
    await closeChat(b);
    const t0 = Date.now();
    while (Date.now() - t0 < 10_000 && !(await chatLogHas(a, again))) {
      if (!(await a.$('[data-testid=chat-tab-town]'))) await press(a, '[data-testid=nav-chat]');
      await press(a, '[data-testid=chat-tab-town]');
      await sleep(300);
    }
    assert(await chatLogHas(a, again), 'A did not see B chat after the lift');
    await closeChat(a);
    const active = (await admin('/api/admin/sanctions?active=1')).body.sanctions.filter((x) => x.profileId === S.B.id);
    assert(active.length === 0, `B still sanctioned: ${JSON.stringify(active)}`);
    return `A: "${t1.trim()}" / "${t2.trim()}"; B: "${refusal.trim()}"; B's next line reached A`;
  });

  await check('3. B’s sign; A with the remove tool: "Remove (moderator)" → gone for both; B got the owner notice; the audit has the entry', async () => {
    await hopToward(a, STAND_A, 1.0, 180_000);
    await openBuild(a);
    if ((await buildState(a)).mode !== 'remove') await press(a, '[data-testid=build-tool-remove]');
    await waitSnap(a, (s) => s.build.mode === 'remove', 'remove tool', 10_000);
    const sign = (await buildState(a)).pieces.find((q) => q.id === S.B.signId);
    assert(sign, 'no sign on A');
    let selected = false;
    for (const up of [0.9, 0.7, 1.1, 0.5, 1.3]) {
      const pt = await screenOf(a, sign.x, sign.z, sign.y + up);
      await tapOrClick(a, pt.x, pt.y);
      if (await waitSnap(a, (s) => s.build.selected === sign.id, 'sign selected', 3000).then(() => true, () => false)) {
        selected = true;
        break;
      }
    }
    assert(selected, 'could not select the sign');
    await a.waitForSelector('[data-testid=build-selected][data-owner=other] [data-testid=build-mod-remove]', { timeout: 10_000 });
    assert(!(await a.$('[data-testid=build-selected] [data-testid=build-remove]')), 'A got the owner Remove');
    await shot(a, 'moderate-3-A-card');
    await twoTap(a, '[data-testid=build-mod-remove]');
    for (const [p, l] of [[a, 'A'], [b, 'B']]) await waitSnap(p, (s) => !s.build.pieces.some((q) => q.id === sign.id), `sign gone on ${l}`, 15_000);
    const note = await toastText(b, /moderator removed/);
    assert(note.includes('A moderator removed one of your pieces.'), `B's notice "${note}"`);
    await shot(b, 'moderate-3-B-notice');
    await closeBuild(a);
    const audit = (await admin('/api/admin/moderators')).body;
    const entry = audit.audit.find((e) => e.action === 'removePiece' && e.ok);
    assert(entry && entry.moderatorId === S.A.id && entry.target === sign.id, `audit ${JSON.stringify(audit.audit.slice(0, 3))}`);
    assert(JSON.stringify(audit.moderators) === JSON.stringify([{ profileId: S.A.id, name: 'Ash', kind: 'registered', valid: true }, { profileId: S.C.id, name: nameC, kind: 'guest', valid: false }]), `moderators ${JSON.stringify(audit.moderators)}`);
    return `sign ${sign.id} gone on A and B; B: "${note.trim()}"; audit ${JSON.stringify(entry)}`;
  });

  await check('4. B reports C with chat evidence; A (Pixel 7, logged in again) sees it with the evidence in Settings → Moderation and closes it → status closed with the note', async () => {
    const evidence = `cedar says ${randomBytes(3).toString('hex')}`;
    await sendChat(c, evidence);
    await c.waitForSelector(`[data-testid=chat-log] >> text=${evidence}`, { timeout: 10_000 });
    await closeChat(c);
    await openPlayerCard(b, sidC);
    await press(b, '[data-testid=pc-report]');
    await b.waitForSelector('[data-testid=report-form]', { timeout: 10_000 });
    await b.locator('[data-testid=report-form] .radio').first().tap();
    await press(b, '[data-testid=report-submit]');
    await b.waitForSelector('[data-testid=report-sent]', { timeout: 10_000 });
    await closePanel(b);
    // A again, on a phone: a new login (REST), then the Moderation section.
    await a.close();
    const login = await rest('/api/auth/login', { method: 'POST', body: { username: S.A.user, password: S.A.password } });
    assert(login.status === 200 && login.body?.token, `login ${login.status}`);
    const ctxA2 = await browser.newContext({ ...devices['Pixel 7'] });
    await ctxA2.addInitScript(LOW);
    await ctxA2.addInitScript(tokenScript(login.body.token));
    a = pages.A = await ctxA2.newPage();
    a.__touch = true;
    watch(a, 'A(phone)');
    await a.goto(`${BASE}/?autojoin=1`);
    const sa = await waitSnap(a, (s) => ready(s) && s.mod?.moderator === true, 'A (phone) joined as a moderator', 120_000);
    sidA = selfId(sa);
    await openModeration(a);
    const rep = await a.waitForSelector('[data-testid=mod-report]', { timeout: 10_000 });
    const id = await rep.getAttribute('data-id');
    const text = (await rep.textContent()) ?? '';
    assert(text.includes(nameC) && text.includes(`by ${nameB}`) && text.includes(evidence), `report row "${text.slice(0, 300)}"`);
    const sel = `[data-testid=mod-report][data-id="${id}"]`;
    await a.locator(`${sel} [data-testid=mod-report-close]`).scrollIntoViewIfNeeded();
    assert(await hittable(a, `${sel} [data-testid=mod-report-close]`), 'Close is covered on the phone');
    await shot(a, 'moderate-4-A-phone-reports');
    await a.locator(`${sel} [data-testid=mod-report-note]`).fill(reportNote);
    await twoTap(a, `${sel} [data-testid=mod-report-close]`);
    const t = await toastText(a, /Report closed/);
    assert(t, `no "Report closed" toast; mod ${JSON.stringify((await snap(a)).mod)}`);
    await a.waitForSelector(sel, { state: 'detached', timeout: 10_000 });
    await press(a, '[data-testid=mod-hide]');
    await waitSnap(a, (s) => s.mod.reports === null, 'lists dropped on hide', 5000);
    await closePanel(a);
    const stored = (await admin('/api/admin/reports')).body.reports.find((r) => r.id === id);
    assert(stored?.status === 'closed' && stored.details.includes(`[closed by moderator Ash `) && stored.details.endsWith(`: ${reportNote}]`), `stored ${JSON.stringify(stored)}`);
    assert(stored.evidence.some((l) => l.includes(evidence)), 'the stored evidence lacks the chat line');
    return `report ${id} (evidence "${evidence}") closed from the phone; details "${stored.details}"`;
  });

  await check('5. A kicks B → kicked screen, rejoin works; A bans B 24 h with a reason → disconnected, rejoin refused; token grep clean; zero console errors', async () => {
    if ((await snap(a)).ui?.panel) await closePanel(a);
    await openPlayerCard(a, sidB);
    await a.waitForSelector('[data-testid=pc-mod-kick]', { timeout: 10_000 });
    assert(await hittable(a, '[data-testid=pc-mod-kick]'), 'Kick is covered on the phone');
    await twoTap(a, '[data-testid=pc-mod-kick]');
    await b.waitForSelector('[data-testid=removed]', { timeout: 15_000 });
    await shot(b, 'moderate-5-B-kicked');
    await closePanel(a);
    await b.reload();
    const sb = await waitSnap(b, ready, 'B rejoined', 120_000);
    sidB = selfId(sb);
    nameB = sb.players.find((p) => p.id === sidB)?.name ?? nameB;
    await waitSnap(a, (s) => s.players.some((q) => q.id === sidB), 'A sees B again', 20_000);
    // Ban 24 h with a reason.
    await openPlayerCard(a, sidB);
    await press(a, '[data-testid=pc-mod-ban]');
    await a.waitForSelector('[data-testid=pc-mod-reason-form][data-kind=ban]', { timeout: 10_000 });
    assert(await a.locator('[data-testid=pc-mod-submit]').isDisabled(), 'Ban enabled without a reason');
    await press(a, '[data-testid=pc-mod-dur-1440]');
    await a.locator('[data-testid=pc-mod-reason]').fill('e2e: repeated harassment');
    await shot(a, 'moderate-5-A-ban-form');
    banRejoinAllowed = 'B(phone)';
    await twoTap(a, '[data-testid=pc-mod-submit]');
    const t = await toastText(a, /banned for 24 hours/);
    assert(t.includes(`${nameB} is banned for 24 hours`), `A's toast "${t}"`);
    await b.waitForSelector('[data-testid=removed]', { timeout: 15_000 });
    const removedText = (await b.textContent('[data-testid=removed]')) ?? '';
    await b.reload();
    await sleep(12_000);
    const sbx = await snap(b).catch(() => null);
    assert(!sbx || sbx.connection !== 'connected', `B rejoined while banned (${sbx?.connection})`);
    let refused = '';
    try {
      const pc = await protocolClient(S.B.token);
      await pc.leave();
    } catch (err) {
      refused = String(err?.message ?? err);
    }
    assert(/suspended/.test(refused), `protocol rejoin with B's token: "${refused}"`);
    const ban = (await admin('/api/admin/sanctions?active=1')).body.sanctions.find((x) => x.profileId === S.B.id && x.kind === 'ban');
    assert(ban && ban.createdBy === `mod:${S.A.id}` && ban.reason === 'e2e: repeated harassment' && ban.expiresAt - ban.createdAt === 1440 * 60_000, `ban ${JSON.stringify(ban)}`);
    // The token: in no client bundle file, no response a page got, no WebSocket frame.
    const files = [];
    const walk = (d) => {
      for (const f of readdirSync(d)) {
        const p = path.join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else files.push(p);
      }
    };
    walk(DIST);
    const inFiles = files.filter((f) => readFileSync(f).includes(ADMIN_TOKEN));
    const pageBodies = bodies.filter((x) => !x.url.startsWith('/api/admin'));
    const inBodies = pageBodies.filter((x) => x.text.includes(ADMIN_TOKEN));
    const inFrames = frames.filter((f) => f.includes(ADMIN_TOKEN));
    assert(!inFiles.length && !inBodies.length && !inFrames.length, `token found: files ${inFiles.length}, bodies ${inBodies.map((x) => x.url).join(',')}, frames ${inFrames.length}`);
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    const audit = (await admin('/api/admin/moderators')).body.audit;
    const actions = audit.filter((e) => e.moderatorId === S.A.id).map((e) => `${e.action}:${e.ok ? 'ok' : e.reason}`);
    return `B kicked ("${removedText.slice(0, 60)}…") and back; banned 24 h → rejoin refused ("${refused.slice(0, 60)}"); grep: ${files.length} bundle files, ${pageBodies.length} page responses, ${frames.length} frames — clean; A's audit: ${actions.join(' ')}; no console errors (${allowedErrors.length} allowed on the banned page's refused rejoin${allowedErrors.length ? `: "${allowedErrors[0].slice(0, 100)}"` : ''})`;
  });
} catch (err) {
  results.push({ name: 'script', ok: false });
  out.add('script', false, String(err?.stack ?? err));
  log(`FAIL script — ${String(err?.stack ?? err)}`);
} finally {
  await browser.close().catch(() => undefined);
  await staging.stop().catch(() => undefined);
  await server?.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
log(`${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
