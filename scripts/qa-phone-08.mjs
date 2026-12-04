#!/usr/bin/env node
/**
 * Cycle 08 QA phone checks in emulation (docs/ideas/cycle-08-decisions.md section 7 items 4 and 5).
 *
 *   npm run build && node scripts/qa-phone-08.mjs
 *
 * Own production server (port QA_PHONE_PORT, default 2732; fresh temp data dir; ADMIN_TOKEN; gatherings
 * with no age rule, no lead time and a 10-minute hour). Headless Chromium, SwiftShader, `?gfx=test`.
 *
 *  A. Prompts all wanting the screen: a new phone guest P (Pixel 7 touch at 390x844, then 844x390) arrives
 *     (the today card), its readings prompt is due after 20 s (`perfPromptMs`), and a gathering P said
 *     "I'll come" to starts (the start note). At each step: at most one of the prompt toasts (gathering
 *     note, keep-place note, readings prompt) shows; no prompt, card or hint overlaps the joystick, the
 *     action button, the jump button, a camera button or the bottom nav; elementFromPoint at each
 *     control's centre is that control.
 *  B. One WebGL context on phones (QL): Pixel 7 at tier `phone` (auto) and at a forced `safe` tier open
 *     every bottom-nav panel, the own player card and Edit character; `snapshot().contexts` is ['world']
 *     throughout (sampled every 100 ms) and the page holds one canvas.
 *  C. Screenshots for review (QA_PHONE_SHOTS, default e2e-results/shots/qa-phone): the prompt states,
 *     the Moderation section and the readings preview on a phone.
 *
 * Prints `CHECK <name> PASS|FAIL <detail>`; exit 1 if any fails.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { C2S, CONFIG, ROOM_NAME, S2C } from '@elsewhere/shared';
import { SWIFTSHADER_ARGS } from './lib/gfx.mjs';
import { ROOT, createServer } from './lib/server.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.QA_PHONE_PORT ?? 2732);
const SHOTS = process.env.QA_PHONE_SHOTS ?? path.join(ROOT, 'e2e-results/shots/qa-phone');
mkdirSync(SHOTS, { recursive: true });
const ADMIN = `qa-admin-${randomBytes(10).toString('hex')}`;
const SECRET = randomBytes(32).toString('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const k of ['TRUST_PROXY', 'ADMIN_TOKEN', 'MODERATOR_PROFILES']) delete process.env[k];
const env = { ADMIN_TOKEN: ADMIN, SESSION_SECRET: SECRET, GATHERING_MIN_PROFILE_AGE_MINUTES: '0', GATHERING_LEAD_MINUTES: '0', GATHERING_DURATION_MINUTES: '10', BUILD_RANGE: '400' };
let server = createServer({ port: PORT, label: 'qa-phone', env });
const BASE = server.url;
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log(`CHECK ${name} ${ok ? 'PASS' : 'FAIL'} ${detail}`);
}
async function http(p, { method = 'GET', token, body } = {}) {
  const r = await fetch(`${BASE}${p}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: await r.json().catch(() => null) };
}
async function protocol(token) {
  const room = await new Client(BASE.replace(/^http/, 'ws')).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token });
  const got = [];
  room.onMessage('*', (type, m) => got.push({ type, m }));
  await sleep(400);
  return { room, got, leave: () => room.leave().catch(() => undefined) };
}
const pageErrors = [];
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && pageErrors.push(`${label}: ${m.text()}`));
}
const ready = (s) => s?.local?.ready && s.navReady;
async function waitSnap(page, pred, label, timeout = 120_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const s = await page.evaluate(() => window.__ELSEWHERE__?.snapshot()).catch(() => null);
    if (s && pred(s)) return s;
    await sleep(250);
  }
  throw new Error(`timeout: ${label}`);
}
async function tap(page, sel) {
  const el = await page.waitForSelector(sel, { timeout: 30_000 });
  await el.scrollIntoViewIfNeeded().catch(() => undefined);
  const b = await el.boundingBox();
  await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
}
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => undefined);

/** Every prompt / card / control box, and what elementFromPoint finds at each control's centre. */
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
    const prompts = { gathering: '[data-testid=gathering-toast]', keepPlace: '[data-testid=keep-place-toast]', reading: '[data-testid=perf-prompt]' };
    const others = { card: '[data-testid=today-card]', hint: '[data-testid=controls-hint]' };
    const out = { W: innerWidth, H: innerHeight, controls: {}, prompts: {}, others: {}, hits: [] };
    for (const [k, s] of Object.entries(controls)) {
      out.controls[k] = [];
      for (const { el, q } of all(s)) {
        out.controls[k].push(q);
        const top = document.elementFromPoint((q.x + q.r) / 2, (q.y + q.b) / 2);
        if (!top || !(el === top || el.contains(top))) out.hits.push(`${k} centre is ${top?.tagName}.${String(top?.className).slice(0, 40)}`);
      }
    }
    for (const [k, s] of Object.entries(prompts)) out.prompts[k] = all(s).map((o) => o.q);
    for (const [k, s] of Object.entries(others)) out.others[k] = all(s).map((o) => o.q);
    return out;
  });
}
const overlaps = (p, q) => Math.min(p.r, q.r) - Math.max(p.x, q.x) > 0 && Math.min(p.b, q.b) - Math.max(p.y, q.y) > 0;
function judge(L) {
  const shown = Object.entries(L.prompts).filter(([, v]) => v.length).map(([k]) => k);
  const bad = [];
  for (const [kind, boxes] of [...Object.entries(L.prompts), ...Object.entries(L.others)]) {
    for (const q of boxes) {
      if (q.x < 0 || q.y < 0 || q.r > L.W || q.b > L.H) bad.push(`${kind} off screen ${JSON.stringify(q)}`);
      for (const [c, cs] of Object.entries(L.controls)) for (const cq of cs) if (overlaps(q, cq)) bad.push(`${kind} over ${c}`);
    }
  }
  bad.push(...L.hits);
  const present = Object.entries(L.controls).filter(([, v]) => v.length).map(([k]) => k);
  return { shown, bad, present };
}

let browser;
let host;
let tab;
try {
  await server.start();
  browser = await chromium.launch({ args: SWIFTSHADER_ARGS });

  // ---------------------------------------------------------------- A. prompts
  const P = (await http('/api/session/guest', { method: 'POST', body: { name: 'Pip' } })).body;
  const H = (await http('/api/session/guest', { method: 'POST', body: { name: 'Hostess' } })).body;
  host = await protocol(H.token);
  const step = 5 * 60_000;
  const startsAt = Math.ceil((Date.now() + 75_000) / step) * step;
  host.room.send(C2S.gathering, { action: 'post', title: 'Cocoa by the fountain', place: 'town_square', startsAt });
  await sleep(800);
  const gl = host.got.filter((x) => x.type === S2C.gatherings).at(-1)?.m?.gatherings ?? [];
  const gid = gl.find((g) => g.mine)?.id;
  tab = await protocol(P.token); // P's own second tab says "I'll come"
  tab.room.send(C2S.gathering, { action: 'rsvp', id: gid });
  await sleep(600);
  await tab.leave();
  console.log(`[qa-phone] gathering ${gid} starts ${new Date(startsAt).toISOString()} (${Math.round((startsAt - Date.now()) / 1000)} s)`);

  const ctx = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 844 } });
  await ctx.addInitScript(`try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(P.token)}); localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`);
  const p = await ctx.newPage();
  watch(p, 'P');
  await p.goto(`${BASE}/?autojoin=1&gfx=test&perfPromptMs=20000&perfPromptCloseMs=600000`);
  await waitSnap(p, ready, 'P ready');
  await p.waitForSelector('[data-testid=today-card]', { timeout: 30_000 }).catch(() => undefined);
  await sleep(1500);
  const states = [];
  const record = async (label) => {
    for (const [W, H2] of [[390, 844], [844, 390]]) {
      await p.setViewportSize({ width: W, height: H2 });
      await sleep(1200);
      const L = await layout(p);
      const j = judge(L);
      states.push({ label: `${label} @${W}x${H2}`, ...j, card: L.others.card.length > 0 });
      await shot(p, `${label}-${W}x${H2}`);
      check(`A ${label} @${W}x${H2}`, j.shown.length <= 1 && j.bad.length === 0, `prompts shown [${j.shown.join(',')}], card ${L.others.card.length ? 'yes' : 'no'}, hint ${L.others.hint.length ? 'yes' : 'no'}, controls [${j.present.join(',')}]${j.bad.length ? `; PROBLEMS: ${j.bad.join('; ')}` : ''}`);
    }
    await p.setViewportSize({ width: 390, height: 844 });
  };
  await record('1-arrival');
  await p.waitForSelector('[data-testid=perf-prompt]', { timeout: 120_000 });
  await sleep(700);
  await record('2-reading-prompt');
  await p.waitForSelector('[data-testid=gathering-toast]', { timeout: Math.max(30_000, startsAt - Date.now() + 60_000) });
  await sleep(700);
  await record('3-gathering-note-and-reading-wanting');
  // "Show me" on the note: it goes, the map opens; close the map: the readings prompt may have its turn again.
  await tap(p, '[data-testid=gathering-toast-show]');
  await sleep(1200);
  for (let i = 0; i < 3 && (await p.$('[data-testid=sheet-close]')); i++) await tap(p, '[data-testid=sheet-close] >> nth=0').catch(() => undefined);
  await sleep(1500);
  await record('4-after-note');
  check('A zero console / page errors (P)', pageErrors.length === 0, pageErrors.slice(0, 5).join(' | ') || 'none');

  // Readings preview on the phone (Settings → Send this reading).
  await tap(p, '[data-testid=nav-settings]');
  await p.waitForSelector('[data-testid=perf-send-open]', { state: 'attached', timeout: 30_000 });
  await p.$eval('[data-testid=perf-send-open]', (el) => el.scrollIntoView({ block: 'center' }));
  await sleep(400);
  await tap(p, '[data-testid=perf-send-open]');
  await p.waitForSelector('[data-testid=perf-preview]', { timeout: 30_000 });
  await sleep(800);
  await shot(p, '5-readings-preview-390x844');
  await ctx.close();

  // ---------------------------------------------------------------- C. Moderation section on a phone
  const user = `qa${randomBytes(3).toString('hex')}`;
  const reg = await http('/api/auth/register', { method: 'POST', body: { username: user, password: `pw-${randomBytes(6).toString('hex')}`, displayName: 'Mona' } });
  host.room.send(C2S.report, { target: '', profileId: P.profile.profileId, reason: 'spam', details: 'QA probe report for the screenshot' });
  await sleep(500);
  await host.leave();
  await server.stop();
  server = createServer({ port: PORT, label: 'qa-phone', env: { ...env, MODERATOR_PROFILES: reg.body.profile.profileId }, dataDir: server.dataDir });
  await server.start();
  const mctx = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 844 } });
  await mctx.addInitScript(`try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(reg.body.token)}); localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); localStorage.setItem('elsewhere.perfPrompt.v1', 'answered:1'); } catch {}`);
  const m = await mctx.newPage();
  watch(m, 'M');
  await m.goto(`${BASE}/?autojoin=1&gfx=test`);
  await waitSnap(m, ready, 'M ready');
  await sleep(1500);
  await tap(m, '[data-testid=nav-settings]');
  await m.waitForSelector('[data-testid=mod-open]', { state: 'attached', timeout: 30_000 });
  await m.$eval('[data-testid=mod-open]', (el) => el.scrollIntoView({ block: 'center' }));
  await sleep(300);
  await tap(m, '[data-testid=mod-open]');
  await m.waitForSelector('[data-testid=mod-section][data-open=yes]', { timeout: 30_000 });
  await sleep(1500);
  await m.$eval('[data-testid=mod-section]', (el) => el.scrollIntoView({ block: 'start' }));
  await sleep(500);
  await shot(m, '6-moderation-390x844');
  await m.setViewportSize({ width: 844, height: 390 });
  await sleep(1200);
  await m.$eval('[data-testid=mod-section]', (el) => el.scrollIntoView({ block: 'start' }));
  await sleep(500);
  await shot(m, '6-moderation-844x390');
  await mctx.close();

  // ---------------------------------------------------------------- B. one context on phones
  for (const tier of ['phone', 'safe']) {
    const g = (await http('/api/session/guest', { method: 'POST', body: { name: tier === 'phone' ? 'Tiery' : 'Safey' } })).body;
    const c = await browser.newContext({ ...devices['Pixel 7'] });
    await c.addInitScript(`try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(g.token)}); localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); localStorage.setItem('elsewhere.perfPrompt.v1', 'answered:1'); ${tier === 'safe' ? `localStorage.setItem('elsewhere.gfxTier.v1', JSON.stringify({ choice: 'safe' }));` : ''} } catch {}`);
    const q = await c.newPage();
    watch(q, `tier-${tier}`);
    await q.goto(`${BASE}/?autojoin=1&gfx=test`);
    const s0 = await waitSnap(q, ready, `${tier} ready`);
    await q.evaluate(() => {
      window.__qaCtx = [];
      window.__qaCanv = 0;
      window.__qaT = setInterval(() => {
        window.__qaCtx.push(JSON.stringify(window.__ELSEWHERE__.snapshot().contexts));
        window.__qaCanv = Math.max(window.__qaCanv, document.querySelectorAll('canvas').length);
      }, 100);
    });
    const opened = [];
    for (const id of ['map', 'inventory', 'chat', 'home', 'gazette', 'settings']) {
      await tap(q, `[data-testid=nav-${id}]`).catch(() => undefined);
      await sleep(1500);
      opened.push(id);
      for (let i = 0; i < 3 && (await q.$('[data-testid=sheet-close]')); i++) await tap(q, '[data-testid=sheet-close] >> nth=0').catch(() => undefined);
      if (await q.$('[data-testid=chat-close]')) await tap(q, '[data-testid=chat-close]').catch(() => undefined);
      await sleep(500);
    }
    // Own card from a chat line, then Edit character.
    await tap(q, '[data-testid=nav-chat]');
    await tap(q, '[data-testid=chat-tab-town]').catch(() => undefined);
    await q.fill('[data-testid=chat-input]', 'Hello from QA');
    await q.keyboard.press('Enter');
    await q.waitForSelector('[data-testid=chat-log] .line--mine .line__name', { timeout: 30_000 });
    await q.locator('[data-testid=chat-log] .line--mine .line__name').last().tap();
    await q.waitForSelector('[data-testid=player-card]', { timeout: 30_000 });
    opened.push('own card');
    await sleep(1500);
    await shot(q, `7-card-tier-${tier}`);
    for (let i = 0; i < 3 && (await q.$('[data-testid=sheet-close]')); i++) await tap(q, '[data-testid=sheet-close] >> nth=0').catch(() => undefined);
    if (await q.$('[data-testid=chat-close]')) await tap(q, '[data-testid=chat-close]').catch(() => undefined);
    await tap(q, '[data-testid=nav-settings]');
    await tap(q, '[data-testid=edit-character]');
    await q.waitForSelector('[data-testid=panel-customize]', { timeout: 30_000 });
    opened.push('edit character');
    await sleep(2000);
    const r = await q.evaluate(() => {
      clearInterval(window.__qaT);
      return { ctx: [...new Set(window.__qaCtx)], canv: window.__qaCanv, tier: window.__ELSEWHERE__.snapshot().gfx?.tier ?? window.__ELSEWHERE__.snapshot().gfxTier };
    });
    const tierNow = JSON.stringify(r.tier ?? s0.gfx?.tier ?? '?');
    check(`B one context, tier ${tier}`, r.ctx.length === 1 && r.ctx[0] === '["world"]' && r.canv === 1, `opened ${opened.join(', ')}; contexts seen ${r.ctx.join(' ')}; most canvases at once ${r.canv}; tier ${tierNow}`);
    await c.close();
  }
  check('zero console / page errors (all pages)', pageErrors.length === 0, pageErrors.slice(0, 6).join(' | ') || 'none');
} catch (err) {
  console.error('[qa-phone] aborted:', err);
  results.push({ name: 'aborted', ok: false });
} finally {
  await host?.leave();
  await browser?.close().catch(() => undefined);
  await server.stop();
}
const bad = results.filter((r) => !r.ok);
console.log(`\n[qa-phone] ${results.length - bad.length}/${results.length} checks passed; shots in ${SHOTS}`);
process.exit(bad.length ? 1 : 0);
