#!/usr/bin/env node
/**
 * Cycle 11 QA phone checks in emulation (docs/ideas/cycle-11-decisions.md section 7 item 5, plus the orchestrator's
 * items 5, 7 and 10). Headless Chromium, SwiftShader, `?gfx=test`, Pixel 7 emulation (touch only) at 390x844 and
 * 844x390, and a desktop page (1440x900) for comparison shots.
 *
 *   npm run build && node scripts/qa-phone-11.mjs [--only po,town,box]
 *
 *  po    PO's known limits: (a) landscape (844x390), first visit: the first-visit hint and its "On the island today"
 *        card against the character's projected box (elementFromPoint at its centre); (b) portrait (390x844), first
 *        visit with the readings prompt due at once (`perfPromptMs`): cycle 12 (Brief PL) — the prompt waits while
 *        the hint and card show and shows after "Got it"; every control's centre still hits the control. Screenshots.
 *  town  The Town Square at noon in deep winter (SEASON_PHASE_FORCE=deep_winter) on Pixel 7 at tier `phone` and at a
 *        forced `safe`, and on desktop: the town's bloom stage, programs and calls, one WebGL context per page, no
 *        context loss; close-ups of the square's beds. Screenshots. Cycle 12 (Brief WB): every page again with
 *        `?winterBeds=frost` (programs and calls equal to today's look, the town's colours not; `frost-*` shots and
 *        `frost-side-by-side-*` composites, today's look left).
 *  box   A window box under a window (deep winter) next to the window piece's own built-in flower box, desktop and
 *        Pixel 7; the build ghost's refusal text for a window box on a plain wall. Screenshots.
 *
 * Own production server (port QA_PHONE_PORT, default 2768; fresh temp data dir per group). Screenshots to
 * QA_PHONE_SHOTS (default e2e-results/shots/qa-phone-11). Prints `CHECK <name> PASS|FAIL|NOTE <detail>`; exit 1 if
 * any FAILs.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { PIECES, groundHeight, refusalText } from '@elsewhere/shared';
import { aimGhost, cameraSettled, choosePiece, hopToward, openBuild, query, snap, waitSnap, zoomOut } from './lib/browser.mjs';
import { hop } from './lib/phone.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { builderClient } from './lib/seed.mjs';
import { ROOT, createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.QA_PHONE_PORT ?? 2768);
const SHOTS = process.env.QA_PHONE_SHOTS ?? path.join(ROOT, 'e2e-results/shots/qa-phone-11');
mkdirSync(SHOTS, { recursive: true });
const only = (() => {
  const i = process.argv.indexOf('--only');
  return i >= 0 ? new Set(process.argv[i + 1].split(',')) : null;
})();
const want = (g) => !only || only.has(g);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const k of ['TRUST_PROXY', 'ADMIN_TOKEN', 'SEASON_PHASE_FORCE', 'WEATHER_FORCE', 'BUILD_RANGE', 'CLIENT_DIST']) delete process.env[k];
const load = () => readFileSync('/proc/loadavg', 'utf8').split(' ')[0];
const results = [];
function check(name, ok, detail) {
  const tag = ok === 'note' ? 'NOTE' : ok ? 'PASS' : 'FAIL';
  results.push({ name, ok: ok !== false, tag });
  console.log(`CHECK ${name} ${tag} ${detail}`);
}
const log = (...x) => console.log('[qa-phone-11]', ...x);
let server = null;
async function serve(env) {
  if (server) await server.stop();
  server = createServer({ port: PORT, label: 'qa-phone-11', dataDir: tempDir('elsewhere-qa-phone11-'), env: { SESSION_SECRET: randomBytes(32).toString('hex'), ADMIN_TOKEN: randomBytes(16).toString('hex'), WEATHER_ENABLED: '1', WEATHER_FORCE: 'clear', WEATHER_FORCE_COVER: '0', FESTIVE_FORCE: 'off', DAY_LENGTH_MINUTES: '24', ...env } });
  await server.start();
  bootAt = Date.now();
}
/** A fresh world starts at 07:12; with a 24-minute day, noon comes 4.8 min after boot (an in-game hour a minute); the shots start at about 11:30. */
let bootAt = 0;
async function untilNoon() {
  const wait = bootAt + 258_000 - Date.now();
  if (wait > 0) await sleep(wait);
}
const BASE = `http://localhost:${PORT}`;
const LOW = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
/** Counts WebGL contexts made on the page and context losses. */
const GL_WATCH = `(() => {
  window.__qaGl = { contexts: 0, lost: 0 };
  const orig = HTMLCanvasElement.prototype.getContext;
  const seen = new WeakSet();
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    const c = orig.call(this, type, ...rest);
    if (c && /webgl/.test(String(type)) && !seen.has(this)) {
      seen.add(this);
      window.__qaGl.contexts++;
      this.addEventListener('webglcontextlost', () => window.__qaGl.lost++);
    }
    return c;
  };
})();`;
const tierScript = (t) => `try { localStorage.setItem('elsewhere.gfxTier.v1', JSON.stringify({ choice: ${JSON.stringify(t)} })); } catch {}`;
const ready = (s) => s?.local?.ready && s.navReady;
async function shot(page, name) {
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 82 }).catch(() => undefined);
  return `${name}.jpg`;
}
function watchErrors(page, label, errors) {
  page.on('pageerror', (e) => errors.push(`${label}: pageerror ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${label}: ${m.text().slice(0, 160)}`));
}
async function characterBox(page) {
  const s = await snap(page);
  const y = groundHeight(s.local.x, s.local.z);
  const feet = await query(page, 'worldToScreen', s.local.x, s.local.z, y);
  const head = await query(page, 'worldToScreen', s.local.x, s.local.z, y + 1.8);
  if (!feet || !head) return null;
  const hpx = feet.y - head.y;
  const half = (0.4 / 1.8) * hpx;
  return { x: feet.x - half, r: feet.x + half, y: head.y, b: feet.y, cx: feet.x, cy: (feet.y + head.y) / 2 };
}
async function overlayState(page, ch) {
  return page.evaluate((ch) => {
    const box = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width < 1 || r.height < 1 || cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) return null;
      return { x: Math.round(r.left), y: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) };
    };
    const hint = box(document.querySelector('[data-testid=controls-hint]'));
    const card = box(document.querySelector('[data-testid=today-card]'));
    const prompt = box(document.querySelector('[data-testid=perf-prompt]'));
    const top = ch ? document.elementFromPoint(ch.cx, ch.cy) : null;
    const centre = top ? (top.tagName === 'CANVAS' ? 'world' : `${top.tagName.toLowerCase()}${top.closest('[data-testid]') ? ` in [${top.closest('[data-testid]').getAttribute('data-testid')}]` : ''}`) : 'nothing';
    const hits = [];
    for (const sel of ['[data-testid=joystick]', '[data-testid=touch-action]', '[data-testid=touch-jump]', '[data-testid=camera-buttons] > *', 'nav.nav > *']) {
      for (const el of document.querySelectorAll(sel)) {
        const q = box(el);
        if (!q) continue;
        const t = document.elementFromPoint((q.x + q.r) / 2, (q.y + q.b) / 2);
        if (!t || !(el === t || el.contains(t))) hits.push(`${sel} covered by ${t?.tagName}.${String(t?.className).slice(0, 30)}`);
      }
    }
    return { W: innerWidth, H: innerHeight, hint, card, prompt, centre, hits };
  }, ch);
}
const overlaps = (p, q) => !!p && !!q && Math.min(p.r, q.r) - Math.max(p.x, q.x) > 0 && Math.min(p.b, q.b) - Math.max(p.y, q.y) > 0;
const R = (q) => (q ? `${q.x},${q.y}–${q.r},${q.b}` : 'none');

// ---------------------------------------------------------------------------------------------------------------
async function poChecks(browser) {
  await serve({ SEASON_PHASE_FORCE: 'summer' });
  const errors = [];
  // (a) landscape first visit
  {
    const ctx = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 844, height: 390 } });
    await ctx.addInitScript(LOW);
    const page = await ctx.newPage();
    watchErrors(page, 'landscape', errors);
    await page.goto(`${BASE}/?autojoin=1&gfx=test&perfPromptMs=600000`);
    await waitSnap(page, ready, 'landscape ready', 120_000);
    await page.waitForSelector('[data-testid=controls-hint]', { timeout: 20_000 }).catch(() => undefined);
    await sleep(2500);
    await cameraSettled(page).catch(() => undefined);
    const ch = await characterBox(page);
    const st = await overlayState(page, ch);
    const name = await shot(page, 'po-landscape-first-visit-844x390');
    const chBox = ch && { x: Math.round(ch.x), y: Math.round(ch.y), r: Math.round(ch.r), b: Math.round(ch.b) };
    const covered = st.centre !== 'world' || overlaps(st.hint, chBox) || overlaps(st.card, chBox);
    // Cycle 12 (Brief PL): the hint and card stand top-left in landscape too, so this is now a check (was a note).
    check('PO-a landscape 844x390, first visit: the hint / card clear of the character', !covered && !st.hits.length, `character box ${R(chBox)}, centre hits ${st.centre}; hint ${R(st.hint)}, card ${R(st.card)}; overlaps hint ${overlaps(st.hint, chBox)}, card ${overlaps(st.card, chBox)}; controls covered: ${st.hits.join('; ') || 'none'}; ${name}`);
    await ctx.close();
  }
  // (b) portrait first visit with the readings prompt due at once. Cycle 12 (Brief PL, one corner at a time): the
  // prompt waits while the hint and card show, and shows once "Got it" closes them. The hint is held (its 16 s
  // timer cancelled) so the wait is measured, not the timer.
  {
    const ctx = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 844 } });
    await ctx.addInitScript(LOW);
    const page = await ctx.newPage();
    watchErrors(page, 'portrait', errors);
    await page.goto(`${BASE}/?autojoin=1&gfx=test&perfPromptMs=1500&perfPromptCloseMs=600000`);
    let held = false;
    for (const t0 = Date.now(); !held && Date.now() - t0 < 120_000; ) {
      held = !!(await query(page, 'holdControlsHint').catch(() => false));
      if (!held) await sleep(200);
    }
    await waitSnap(page, ready, 'portrait ready', 120_000);
    const due = await waitSnap(page, (q) => q.perfReading?.due === true, 'readings prompt due', 60_000).catch(() => null);
    // While the hint shows: every 250 ms for 5 s, the prompt must not be on screen.
    let samples = 0;
    let together = 0;
    let st = null;
    for (let i = 0; i < 20; i++) {
      st = await overlayState(page, null);
      if (st.hint) samples++;
      if (st.hint && st.prompt) together++;
      await sleep(250);
    }
    const before = await shot(page, 'po-portrait-prompt-waits-390x844');
    let afterMs = null;
    let st2 = null;
    if (await page.$('[data-testid=hint-close]')) {
      await page.locator('[data-testid=hint-close]').tap();
      const t0 = Date.now();
      while (Date.now() - t0 < 10_000) {
        const ch = await characterBox(page);
        st2 = await overlayState(page, ch);
        if (st2.prompt) {
          afterMs = Date.now() - t0;
          break;
        }
        await sleep(200);
      }
    }
    const after = await shot(page, 'po-portrait-prompt-after-got-it-390x844');
    check(
      'PO-b portrait 390x844, first visit + readings prompt due at 1.5 s: waits until "Got it", then shows',
      !!due && samples >= 10 && together === 0 && afterMs !== null && !st2.hint && !st2.hits.length,
      `due ${!!due} (${due?.perfReading?.playedMs ?? '?'} ms played); hint up in ${samples}/20 samples, prompt with it in ${together}; after "Got it" the prompt showed in ${afterMs ?? 'never'} ms at ${R(st2?.prompt)}, hint ${R(st2?.hint)}; character centre hits ${st2?.centre}; controls covered: ${st2?.hits.join('; ') || 'none'}; ${before}, ${after}`,
    );
    await ctx.close();
  }
  check('PO-c zero console errors', errors.length === 0, errors.slice(0, 4).join(' | ') || 'none');
}

// ---------------------------------------------------------------------------------------------------------------
/** Cycle 12 (Brief WB): two shots of this run side by side (today's look left, frost right), for the owner. */
async function sideBySide(browser, name, left, right) {
  const img = (f) => `data:image/jpeg;base64,${readFileSync(path.join(SHOTS, f)).toString('base64')}`;
  const ctx = await browser.newContext({ viewport: { width: 400, height: 300 } });
  const page = await ctx.newPage();
  try {
    await page.setContent(`<body style="margin:0;background:#222;font:14px sans-serif;color:#eee;display:flex;gap:8px;padding:8px;width:max-content">${[['today (mulch)', left], ['?winterBeds=frost', right]].map(([t, f]) => `<figure style="margin:0"><img src="${img(f)}" style="display:block"><figcaption style="padding:4px 0">${t}</figcaption></figure>`).join('')}</body>`);
    await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
    const box = await page.evaluate(() => ({ w: document.body.scrollWidth, h: document.body.scrollHeight }));
    await page.setViewportSize({ width: box.w, height: box.h });
    await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 82, fullPage: true });
    log(`side by side: ${name}.jpg`);
  } catch (e) {
    log(`side by side ${name}: ${e.message}`);
  } finally {
    await ctx.close();
  }
}

// ---------------------------------------------------------------------------------------------------------------
/** WB: the least time a town page runs after it is ready before it is measured (the first page waits for noon anyway). */
const SETTLE_MS = 60_000;
async function townChecks(browser) {
  await serve({ SEASON_PHASE_FORCE: 'deep_winter' });
  const errors = [];
  const rows = [];
  const runs = [
    ['phone', { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } }, 'phone'],
    ['safe', { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } }, 'safe'],
    ['phone-landscape', { ...devices['Pixel 7'], viewport: { width: 844, height: 390 } }, 'phone'],
    ['desktop', { viewport: { width: 1440, height: 900 } }, null],
  ];
  for (const [label, opts, tier] of runs) {
    // Cycle 12 (Brief WB): each page twice at once on the same server, today's look (M) and `?winterBeds=frost` (F).
    // A frame's programs and calls depend on the view (guests spawn at different spots), on the other guest in view
    // and on what the page has done (a walk compiles its own programs), so both are measured from the same spot with
    // the other guest on the same other spot, after the same walks: M at M's spawn with F at F's spawn, then the two
    // swap spots (by a third spot) and F is measured at M's spawn with M at F's spawn. Programs and calls equal, the
    // town's colours not; the shots side by side.
    const seen = {};
    const pages = [];
    for (const look of ['mulch', 'frost']) {
      const frost = look === 'frost';
      const tag = frost ? `${label}-frost` : label;
      const ctx = await browser.newContext(opts);
      await ctx.addInitScript(GL_WATCH);
      await ctx.addInitScript(`try { localStorage.setItem('elsewhere.ui.v1', JSON.stringify({ state: { controlsHintSeen: true }, version: 1 })); localStorage.setItem('elsewhere.perfPrompt.v1', 'answered:1'); } catch {}`);
      if (tier) await ctx.addInitScript(tierScript(tier));
      const page = await ctx.newPage();
      if (tier) page.__touch = true;
      watchErrors(page, tag, errors);
      await page.goto(`${BASE}/?autojoin=1&gfx=test${frost ? '&winterBeds=frost' : ''}`);
      pages.push({ look, frost, tag, ctx, page });
    }
    for (const p of pages) p.s = await waitSnap(p.page, (q) => ready(q) && q.seasonLook?.town?.stage === 'bare' && !q.seasonLook.town.pending, `${p.tag} ready, town bare`, 120_000);
    for (const p of pages) await waitSnap(p.page, (q) => q.players?.length === pages.length, `${p.tag} sees both guests`, 60_000).catch(() => undefined);
    const [M, F] = pages;
    const here = { x: M.s.local.x, z: M.s.local.z };
    const there = { x: F.s.local.x, z: F.s.local.z };
    const d = Math.hypot(there.x - here.x, there.z - here.z) || 1;
    const aside = { x: (here.x + there.x) / 2 - ((there.z - here.z) / d) * 3, z: (here.z + there.z) / 2 + ((there.x - here.x) / d) * 3 };
    const walk = (p, to, near = 0.1) => (tier ? hop(p.page, to, near, 90_000) : hopToward(p.page, to, near, 90_000)).catch((e) => log(`${p.tag}: ${e.message}`));
    const measure = async (p) => {
      await cameraSettled(p.page);
      await sleep(2500);
      const q = await snap(p.page);
      const gl = await p.page.evaluate(() => window.__qaGl);
      const name = await shot(p.page, `${p.frost ? 'frost-' : ''}town-square-deep-winter-${label}`);
      rows.push(`${p.tag}: at (${q.local.x.toFixed(2)}, ${q.local.z.toFixed(2)}), ${q.snow?.hours != null ? `${q.snow.hours.toFixed(2)} h, ` : ''}tier ${q.gfx?.tier ?? '?'}, stage ${q.seasonLook.town.stage}, programs ${q.buildRender?.programs}, calls ${q.buildRender?.frame?.calls}, contexts ${gl.contexts}, lost ${gl.lost}, players ${q.players?.length ?? '?'}, ${name}`);
      check(`TOWN-${p.tag} deep winter: one WebGL context, no loss, bare stage`, gl.contexts === 1 && gl.lost === 0 && p.s.seasonLook.town.stage === 'bare' && (!tier || q.gfx?.tier === tier), rows.at(-1));
      seen[p.look] = { programs: q.buildRender?.programs, calls: q.buildRender?.frame?.calls, colours: Object.values(q.seasonLook.town.chunks).map((c) => c.colour).join(), shot: name, q };
    };
    // The same walks before each measurement: out to the third spot and back.
    await walk(M, aside, 1.2);
    await walk(M, here);
    await walk(F, aside, 1.2);
    await walk(F, there);
    const readyAt = Date.now();
    await untilNoon();
    if (Date.now() < readyAt + SETTLE_MS) await sleep(readyAt + SETTLE_MS - Date.now());
    await measure(M);
    await walk(F, aside, 1.2);
    await walk(M, there);
    await walk(F, here);
    await measure(F);
    for (const p of pages) {
      // A close-up of the bed north-west of the spawn: walk a few metres towards it (one after the other).
      if (label === 'phone' || label === 'desktop') {
        const q = seen[p.look].q;
        const beds = Object.keys(q.seasonLook.town.chunks).length;
        if (label === 'phone') await hop(p.page, { x: here.x - 3, z: here.z - 5 }, 1.5, 60_000).catch(() => undefined);
        else await hopToward(p.page, { x: here.x - 3, z: here.z - 5 }, 1.5, 60_000).catch(() => undefined);
        await sleep(1500);
        seen[p.look].closeup = await shot(p.page, `${p.frost ? 'frost-' : ''}town-bed-closeup-deep-winter-${label}`);
        log(`${p.tag}: ${beds} town chunks; close-up taken`);
      }
    }
    for (const p of pages) await p.ctx.close();
    const { mulch: m, frost: f } = seen;
    check(
      `TOWN-${label} ?winterBeds=frost: programs and calls equal to today's look, the town's colours not`,
      m.programs === f.programs && m.calls === f.calls && m.programs != null && m.calls != null && m.colours !== f.colours,
      `programs ${m.programs} / ${f.programs}, calls ${m.calls} / ${f.calls}, town colours ${m.colours === f.colours ? 'the same' : 'differ'}`,
    );
    await sideBySide(browser, `frost-side-by-side-town-square-deep-winter-${label}`, m.shot, f.shot);
    if (m.closeup && f.closeup) await sideBySide(browser, `frost-side-by-side-town-bed-closeup-deep-winter-${label}`, m.closeup, f.closeup);
  }
  check('TOWN-errors zero console errors', errors.length === 0, errors.slice(0, 4).join(' | ') || 'none');
}

// ---------------------------------------------------------------------------------------------------------------
async function boxChecks(browser) {
  await serve({ SEASON_PHASE_FORCE: 'deep_winter', BUILD_RANGE: '400' });
  const errors = [];
  const h = await builderClient(BASE, { name: 'Stager' });
  const WINDOW = { kind: 'wall_window', x: -17, z: 3, rot: 0, variant: 'sage' };
  const PLAIN = { kind: 'wall', x: -21, z: 3, rot: 0, variant: 'cream' };
  const staged = [];
  for (const p of [PLAIN, WINDOW, { kind: 'window_box', x: WINDOW.x, z: WINDOW.z, rot: 0, variant: 'green' }]) staged.push(await h.place(p));
  await h.leave();
  log(`staged ${staged.map((r) => (r.ok ? 'ok' : r.reason)).join(',')}`);
  for (const [label, opts] of [['desktop', { viewport: { width: 1440, height: 900 } }], ['phone', { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } }]]) {
    const ctx = await browser.newContext(opts);
    await ctx.addInitScript(LOW);
    await ctx.addInitScript(`try { localStorage.setItem('elsewhere.ui.v1', JSON.stringify({ state: { controlsHintSeen: true }, version: 1 })); localStorage.setItem('elsewhere.perfPrompt.v1', 'answered:1'); } catch {}`);
    const page = await ctx.newPage();
    if (label === 'phone') page.__touch = true;
    watchErrors(page, label, errors);
    await page.goto(`${BASE}/?autojoin=1&gfx=test`);
    await waitSnap(page, (q) => ready(q) && q.build?.synced && q.bloomPieces?.stage === 'bare', `${label} ready`, 120_000);
    if (label === 'phone') await hop(page, { x: -17, z: 6.5 }, 1.2, 180_000).catch((e) => log(e.message));
    else await hopToward(page, { x: -17.5, z: 6.5 }, 1.0).catch((e) => log(e.message));
    await untilNoon();
    await sleep(2000);
    const q = await snap(page);
    const box = q.bloomPieces.templates.filter((t) => t.kind === 'window_box' || t.kind === 'wall_window').map((t) => `${t.kind}:${t.variant} stage ${t.stage} ${t.now === t.baked ? '= baked' : '≠ baked'}`);
    const name = await shot(page, `window-box-under-window-deep-winter-${label}`);
    check(`BOX-${label} a window box under a window in deep winter, beside the window's own flower box`, 'note', `${box.join(', ') || 'no window box template'}; the window piece's built-in box rests too (SG-2: wall_window carries the bloom tags); ${name}`);
    if (label === 'desktop') {
      await openBuild(page);
      await choosePiece(page, 'window_box', { category: 'garden', variant: 'green' });
      const wall = q.build.pieces.find((p) => p.kind === 'wall');
      const g = await aimGhost(page, PLAIN.x, PLAIN.z, (wall?.y ?? 1) + 1.3, { level: 0, aim: { x: PLAIN.x, z: PLAIN.z + 0.16 } }).catch(() => null);
      await sleep(600);
      const status = await page.textContent('[data-testid=build-status]').catch(() => '');
      const n2 = await shot(page, 'window-box-ghost-plain-wall-desktop');
      // SG-2 (QA F2): the refusal names what the window box needs (a window), never "try a plain wall" on a plain wall;
      // the ghost, the status strip and the server's verdict say the same thing.
      const want = `${PIECES.window_box.name} needs a wall with a window`;
      const strip = (status ?? '').replace(/\s+/g, ' ').trim();
      const h2 = await builderClient(BASE, { name: 'Forger' });
      const forged = await h2.place({ kind: 'window_box', variant: 'green', x: PLAIN.x, z: PLAIN.z, rot: 0 }).finally(() => h2.leave());
      const pass = g?.build?.ghost?.ok === false && g.build.ghost.message === want && strip.includes(want) && !/plain wall/.test(strip) && forged.reason === 'mount_blocked' && forged.message === want;
      check('BOX-refusal the window box ghost on a plain wall: its refusal text', pass, `ghost ok ${g?.build?.ghost?.ok}, message "${g?.build?.ghost?.message}" (want "${want}"; the generic refusalText('mount_blocked') = "${refusalText('mount_blocked')}"); status strip "${strip}"; server ${forged.reason} "${forged.message}"; ${n2}`);
    }
    await ctx.close();
  }
  check('BOX-errors zero console errors', errors.length === 0, errors.slice(0, 4).join(' | ') || 'none');
}

const t0 = Date.now();
const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, suite: 'qa-phone-11' });
try {
  log(`port ${PORT}; shots ${SHOTS}; load ${load()}; ${Object.keys(PIECES).length} kinds`);
  if (want('po')) await poChecks(browser);
  if (want('town')) await townChecks(browser);
  if (want('box')) await boxChecks(browser);
} catch (err) {
  check('script', false, String(err?.stack ?? err).slice(0, 600));
} finally {
  await browser.close().catch(() => undefined);
  if (server) await server.stop();
}
const fails = results.filter((r) => r.tag === 'FAIL');
log(`${results.length} checks, ${fails.length} FAIL in ${((Date.now() - t0) / 1000).toFixed(0)} s; load ${load()}`);
process.exit(fails.length ? 1 : 0);
