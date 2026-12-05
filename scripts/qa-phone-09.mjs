#!/usr/bin/env node
/**
 * Cycle 09 QA phone checks in emulation (docs/ideas/cycle-09-decisions.md section 7 items 4 and 5).
 *
 *   npm run build && node scripts/qa-phone-09.mjs
 *
 * Own production server (port QA_PHONE_PORT, default 2742; one temp data dir reused across restarts, a fixed
 * session secret; ADMIN_TOKEN; weather on and forced clear; gatherings with no age rule, no lead time and a
 * 10-minute hour). Headless Chromium, SwiftShader, `?gfx=test`.
 *
 *  A. Everything wanting the screen at once on a phone guest P (Pixel 7 touch, checked at 390x844 and
 *     844x390 at each step): the today card on arrival; the readings prompt (due after 20 s) and the
 *     take-down note (P owns a holiday tree, the period is over; due 20 s after the join); the update pill
 *     (the server restarts under P with another BUILD_ID); a gathering P said "I'll come" to starts (the
 *     start note). At each step: at most one prompt toast (gathering note, keep-place note, readings prompt,
 *     take-down note) shows; the pill stays on one line inside the top bar; no prompt, pill, card or hint
 *     overlaps the joystick, the action button, the jump button, a camera button or the bottom nav, and
 *     elementFromPoint at each control's centre is that control.
 *  B. Spring rain on tier `phone` and a forced `safe` (server restarted with WEATHER_FORCE=rain:0.8 and
 *     SEASON_PHASE_FORCE=early_spring): the spring look applied, wet ground applied; phone: falling rain
 *     (≤ 600 particles, layer created ≥ 8 s after the first frame); safe: no layer at all; one WebGL context
 *     and one canvas, no context loss. Screenshots of both.
 *
 * Screenshots to QA_PHONE_SHOTS (default e2e-results/shots/qa-phone-09). Prints `CHECK <name> PASS|FAIL
 * <detail>`; exit 1 if any fails.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { C2S, CONFIG, ROOM_NAME, S2C } from '@elsewhere/shared';
import { SWIFTSHADER_ARGS } from './lib/gfx.mjs';
import { ROOT, createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.QA_PHONE_PORT ?? 2742);
const SHOTS = process.env.QA_PHONE_SHOTS ?? path.join(ROOT, 'e2e-results/shots/qa-phone-09');
mkdirSync(SHOTS, { recursive: true });
const ADMIN = `qa-admin-${randomBytes(10).toString('hex')}`;
const SECRET = randomBytes(32).toString('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const k of ['TRUST_PROXY', 'ADMIN_TOKEN', 'MODERATOR_PROFILES', 'BUILD_ID']) delete process.env[k];
const DATA = tempDir('elsewhere-qa-phone09-');
const baseEnv = {
  ADMIN_TOKEN: ADMIN,
  SESSION_SECRET: SECRET,
  GATHERING_MIN_PROFILE_AGE_MINUTES: '0',
  GATHERING_LEAD_MINUTES: '0',
  GATHERING_DURATION_MINUTES: '10',
  BUILD_RANGE: '400',
  WEATHER_ENABLED: '1',
  WEATHER_FORCE: 'clear',
  WEATHER_FORCE_COVER: '0',
  SEASON_PHASE_FORCE: 'summer',
};
let server = null;
async function serve(extra) {
  if (server) await server.stop();
  server = createServer({ port: PORT, label: 'qa-phone-09', dataDir: DATA, env: { ...baseEnv, ...extra } });
  await server.start();
}
const BASE = `http://localhost:${PORT}`;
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
  // The server is away during the restarts: the browser's own connection lines are expected then.
  page.on('console', (m) => m.type() === 'error' && !outage && !/ERR_CONNECTION_REFUSED|WebSocket|Failed to load resource|net::ERR/.test(m.text()) && pageErrors.push(`${label}: ${m.text()}`));
}
let outage = false;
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
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => undefined);

/** Every prompt / pill / card / control box, and what elementFromPoint finds at each control's centre. */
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
    const others = { card: '[data-testid=today-card]', hint: '[data-testid=controls-hint]', pill: '[data-testid=update-pill]' };
    const out = { W: innerWidth, H: innerHeight, controls: {}, prompts: {}, others: {}, hits: [], pillLines: null, pillHit: null };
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
    const pill = document.querySelector('[data-testid=update-pill]');
    if (pill && box(pill)) {
      const r = pill.getBoundingClientRect();
      const label = pill.querySelector('.pill__label') ?? pill;
      const lh = parseFloat(getComputedStyle(label).lineHeight) || 18;
      const btn = pill.querySelector('button');
      const bq = btn?.getBoundingClientRect();
      const top = bq ? document.elementFromPoint(bq.left + bq.width / 2, bq.top + bq.height / 2) : null;
      out.pillHit = !!(btn && top && (btn === top || btn.contains(top)));
      out.pillLines = Math.round(label.getBoundingClientRect().height / lh);
      // The top bar's other items: the pill overlaps none of them.
      const bar = pill.closest('header, .topbar, [data-testid=topbar]') ?? pill.parentElement;
      out.pillOver = [];
      for (const sib of bar ? [...bar.querySelectorAll(':scope > *')] : []) {
        if (sib === pill || sib.contains(pill)) continue;
        const q = box(sib);
        const p = box(pill);
        if (q && p && Math.min(p.r, q.r) - Math.max(p.x, q.x) > 0 && Math.min(p.b, q.b) - Math.max(p.y, q.y) > 0) out.pillOver.push(String(sib.className || sib.tagName).slice(0, 40));
      }
      // The wordmark / place name text (drawn past its shrunk box) under the pill.
      for (const el of document.querySelectorAll('.topbar__mark, .topbar__place')) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const q = range.getBoundingClientRect();
        if (q.width >= 1 && Math.min(r.right, q.right) - Math.max(r.left, q.left) > 0 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 0) out.pillOver.push(`${el.className} text`);
      }
      out.pillHeight = Math.round(r.height);
    }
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
  if (L.pillHit === false) bad.push('the pill button is not what its centre hits');
  if (L.pillOver?.length) bad.push(`the pill overlaps ${L.pillOver.join(', ')}`);
  const present = Object.entries(L.controls).filter(([, v]) => v.length).map(([k]) => k);
  return { shown, bad, present };
}

let browser;
let host;
try {
  // ---------------------------------------------------------------- staging (holiday period on)
  await serve({ FESTIVE_FORCE: 'on' });
  browser = await chromium.launch({ args: SWIFTSHADER_ARGS });
  const P = (await http('/api/session/guest', { method: 'POST', body: { name: 'Pip' } })).body;
  const H = (await http('/api/session/guest', { method: 'POST', body: { name: 'Hostess' } })).body;
  const tab = await protocol(P.token);
  let tree = null;
  for (const [x, z] of [[-16.5, 5.5], [-15, 5.5], [-13.5, 7], [-12, 8.5], [-18, 10]]) {
    tab.room.send(C2S.buildPlace, { reqId: 1 + x * -10 + z, kind: 'holiday_tree', variant: 'warm', x, z, rot: 0, level: 0 });
    await sleep(900);
    tree = tab.got.filter((g) => g.type === S2C.buildResult).at(-1)?.m;
    if (tree?.ok) break;
  }
  host = await protocol(H.token);
  const step = 5 * 60_000;
  const startsAt = Math.ceil((Date.now() + 4 * 60_000) / step) * step;
  host.room.send(C2S.gathering, { action: 'post', title: 'Cocoa by the fountain', place: 'town_square', startsAt });
  await sleep(800);
  const gid = (host.got.filter((x) => x.type === S2C.gatherings).at(-1)?.m?.gatherings ?? []).find((g) => g.mine)?.id;
  tab.room.send(C2S.gathering, { action: 'rsvp', id: gid });
  await sleep(600);
  await tab.leave();
  await host.leave();
  host = null;
  console.log(`[qa-phone-09] P's tree ${tree?.ok ? 'placed' : `refused ${tree?.reason}`}; gathering ${gid} starts ${new Date(startsAt).toISOString()} (${Math.round((startsAt - Date.now()) / 1000)} s)`);

  // ---------------------------------------------------------------- A. the period is over; P arrives
  outage = true;
  await serve({ FESTIVE_FORCE: 'off' });
  outage = false;
  const ctx = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 844 } });
  await ctx.addInitScript(`try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(P.token)}); localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`);
  const p = await ctx.newPage();
  watch(p, 'P');
  await p.goto(`${BASE}/?autojoin=1&gfx=test&perfPromptMs=20000&perfPromptCloseMs=600000`);
  await waitSnap(p, ready, 'P ready');
  const joinedAt = Date.now();
  await p.waitForSelector('[data-testid=today-card]', { timeout: 30_000 }).catch(() => undefined);
  await sleep(1500);
  const record = async (label) => {
    for (const [W, H2] of [[390, 844], [844, 390]]) {
      await p.setViewportSize({ width: W, height: H2 });
      await sleep(1200);
      const L = await layout(p);
      const j = judge(L);
      await shot(p, `${label}-${W}x${H2}`);
      check(
        `A ${label} @${W}x${H2}`,
        j.shown.length <= 1 && j.bad.length === 0 && (L.pillLines === null || L.pillLines <= 1),
        `prompts shown [${j.shown.join(',')}], pill ${L.others.pill.length ? `yes (${L.pillHeight} px, ~${L.pillLines} line)` : 'no'}, card ${L.others.card.length ? 'yes' : 'no'}, hint ${L.others.hint.length ? 'yes' : 'no'}, controls [${j.present.join(',')}]${j.bad.length ? `; PROBLEMS: ${j.bad.join('; ')}` : ''}`,
      );
    }
    await p.setViewportSize({ width: 390, height: 844 });
  };
  await record('1-arrival');
  // Both the readings prompt and the take-down note fall due about 20 s after the join.
  await p.waitForFunction(() => document.querySelector('[data-testid=perf-prompt]') || document.querySelector('[data-testid=take-down-note]'), null, { timeout: 120_000 });
  await sleep(Math.max(0, joinedAt + 26_000 - Date.now()));
  const wanting1 = await p.evaluate(() => window.__ELSEWHERE__.snapshot().ui?.promptSlot ?? null).catch(() => null);
  await record('2-reading-and-takedown-due');
  // Dismiss whichever is up ("Not now" / "Keep them"); the other should get its turn.
  const firstUp = (await p.$('[data-testid=perf-prompt]')) ? 'reading' : 'takeDown';
  if (firstUp === 'reading') await p.locator('[data-testid=perf-prompt-no]').tap().catch(() => undefined);
  else await p.locator('[data-testid=take-down-note-keep]').tap().catch(() => undefined);
  await sleep(2500);
  const secondUp = (await p.$('[data-testid=take-down-note]')) ? 'takeDown' : (await p.$('[data-testid=perf-prompt]')) ? 'reading' : 'none';
  check('A the second prompt gets its turn after the first is answered', secondUp !== 'none' && secondUp !== firstUp, `first ${firstUp}, then ${secondUp}; slot ${JSON.stringify(wanting1)}`);
  await record('3-second-prompt');

  // The update pill: the server restarts under P with another build id.
  outage = true;
  const sid0 = (await p.evaluate(() => window.__ELSEWHERE__.snapshot().sessionId));
  await serve({ FESTIVE_FORCE: 'off', BUILD_ID: 'qa-other' });
  await waitSnap(p, (s) => s.connection === 'connected' && s.sessionId !== sid0, 'P rejoined', 120_000);
  outage = false;
  await p.waitForSelector('[data-testid=update-pill]', { timeout: 60_000 });
  await sleep(1000);
  await record('4-update-pill');

  // The gathering start note.
  await p.waitForSelector('[data-testid=gathering-toast]', { timeout: Math.max(30_000, startsAt - Date.now() + 90_000) });
  await sleep(700);
  await record('5-gathering-note-pill-and-prompt-waiting');
  check('A zero console / page errors (P, outside the restarts)', pageErrors.length === 0, pageErrors.slice(0, 5).join(' | ') || 'none');
  await ctx.close();

  // ---------------------------------------------------------------- B. spring rain, tiers phone and safe
  outage = true;
  await serve({ WEATHER_FORCE: 'rain:0.8', SEASON_PHASE_FORCE: 'early_spring', FESTIVE_FORCE: 'off' });
  outage = false;
  for (const tier of ['phone', 'safe']) {
    const g = (await http('/api/session/guest', { method: 'POST', body: { name: tier === 'phone' ? 'Tiery' : 'Safey' } })).body;
    const c = await browser.newContext({ ...devices['Pixel 7'] });
    await c.addInitScript(`try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(g.token)}); localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); localStorage.setItem('elsewhere.perfPrompt.v1', 'answered:1'); ${tier === 'safe' ? `localStorage.setItem('elsewhere.gfxTier.v1', JSON.stringify({ choice: 'safe' }));` : ''} } catch {}`);
    await c.addInitScript(() => {
      window.__qaLost = 0;
      document.addEventListener('webglcontextlost', () => window.__qaLost++, true);
    });
    const q = await c.newPage();
    watch(q, `tier-${tier}`);
    await q.goto(`${BASE}/?autojoin=1&gfx=test`);
    await waitSnap(q, ready, `${tier} ready`);
    await q.evaluate(() => {
      window.__qaCtx = [];
      window.__qaCanv = 0;
      window.__qaEarly = null;
      window.__qaT = setInterval(() => {
        const s = window.__ELSEWHERE__.snapshot();
        window.__qaCtx.push(JSON.stringify(s.contexts));
        window.__qaCanv = Math.max(window.__qaCanv, document.querySelectorAll('canvas').length);
        if (s.snow?.created && s.snow.createdAfterMs < 8000) window.__qaEarly = s.snow.createdAfterMs;
      }, 100);
    });
    const s = await waitSnap(q, (x) => x.seasonLook?.phase === 'early_spring' && x.snow?.cover?.wetStep > 0 && !x.snow.cover.busy && x.snow.sinceFirstFrameMs > 12_000, `${tier}: spring look and wet ground`, 180_000);
    const s2 = tier === 'phone' ? await waitSnap(q, (x) => x.snow.mode === 'rain' && x.snow.visible && x.snow.drawRange > 0, 'phone: rain falling', 60_000) : s;
    await sleep(1500);
    await shot(q, `6-spring-rain-tier-${tier}`);
    const r = await q.evaluate(() => {
      clearInterval(window.__qaT);
      return { ctx: [...new Set(window.__qaCtx)], canv: window.__qaCanv, lost: window.__qaLost, early: window.__qaEarly, gfx: window.__ELSEWHERE__.snapshot().gfx };
    });
    const sn = s2.snow;
    const layerOk = tier === 'phone' ? sn.created && sn.createdAfterMs >= 8000 && sn.count > 0 && sn.count <= 600 && r.early === null : !sn.created && sn.drawRange === 0;
    check(
      `B spring rain, tier ${tier}`,
      layerOk && r.ctx.length === 1 && r.ctx[0] === '["world"]' && r.canv === 1 && r.lost === 0,
      `phase ${s.seasonLook.phase}, wet step ${s.snow.cover.wetStep}, rainfall ${s.weather.rendered.rainfall?.toFixed?.(2)}; layer created ${sn.created}${sn.created ? ` after ${sn.createdAfterMs} ms, count ${sn.count}, mode ${sn.mode}` : ` (gate ${sn.gateReason})`}; contexts ${r.ctx.join(' ')}; canvases ${r.canv}; context losses ${r.lost}; tier ${JSON.stringify(r.gfx?.tier ?? sn.tier)}`,
    );
    await c.close();
  }
  check('zero console / page errors (all pages, outside the restarts)', pageErrors.length === 0, pageErrors.slice(0, 6).join(' | ') || 'none');
} catch (err) {
  console.error('[qa-phone-09] aborted:', err);
  results.push({ name: 'aborted', ok: false });
} finally {
  await host?.leave();
  await browser?.close().catch(() => undefined);
  await server?.stop();
}
const bad = results.filter((r) => !r.ok);
console.log(`\n[qa-phone-09] ${results.length - bad.length}/${results.length} checks passed; shots in ${SHOTS}`);
process.exit(bad.length ? 1 : 0);
