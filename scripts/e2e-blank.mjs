#!/usr/bin/env node
/**
 * Never a blank page on a phone (owner report: after "Enter as a guest" the avatar maker starts to
 * load, then the screen goes blank and nothing works). Real production build, real UI, phone emulation
 * at the Pixel 10 Pro XL class viewport (412x915 CSS px, DPR 3.5, touch).
 *
 *   npm run build && npm run e2e:blank
 *
 * Own production server (scripts/lib/server.mjs; PORT $BLANK_PORT or 2702, fresh DATA_DIR).
 * Failures are injected in the page: HTMLCanvasElement.getContext returns null for WebGL contexts
 * (only inside the avatar preview, or everywhere), WEBGL_lose_context.loseContext() forces a context
 * loss, localStorage throws. Every page runs a blank sampler: #root without children, or with no
 * visible text and no canvas, counts as blank; the longest blank stretch after first paint must stay
 * under BLANK_MAX_MS and the page must not end blank.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. preview WebGL context cannot be created: the avatar maker shows the flat preview with the reason,
 *     "Try 3D again" keeps it usable, the guest finishes onboarding (name step too) and enters the world
 *  2. "Try 3D again" brings the 3D preview back once WebGL can be created
 *  3. preview context lost: the restore is attempted and the 3D preview comes back; onboarding finishes
 *  4. world context lost while playing: restored, still in the world (HUD, canvas, no error screen)
 *  5. world WebGL cannot be created: the error screen shows the message; its "Try again" brings the world back
 *  6. localStorage throws: the guest still finishes onboarding and enters the world
 *  7. graphics tier (client/src/game/gfxTier.ts): a phone starts the world at tier `phone`: pixel
 *     ratio ≤ 2, canvas ≤ 2.5 MP, no MSAA, shadow map ≤ 512, no vignette
 *  8. world context lost and not restored (restoreContext stubbed out, like a GPU reset the browser
 *     does not undo): the error screen lists the graphics diagnostics; "Try again" brings the world
 *     back at tier `safe` (pixel ratio 1, no shadows, no MSAA), remembered in localStorage
 *  9. WebGL cannot be created at tier `safe` (remembered step-down + every context refused): the error
 *     screen tells the player in plain words to reload / close other tabs, with the diagnostics
 *     (8 also: after the step-down the small "simpler graphics" notice shows; 9: it never shows with the error screen)
 * 10. a remembered step-down (seeded): the notice shows once and opens Settings → Display; while the first-visit
 *     hint shows it sits 8 px under it, on screen, over no touch control or camera button; once the hint is
 *     closed it sits near the top (bottom < 40% of the height; read on the next page load), again over no control;
 *     picking Auto while Auto is already selected clears the memory, remounts the world at tier
 *     `phone` (drawing), updates the hint, and the notice does not come back
 * 11. no uncaught page errors on any page
 *
 * Env: BLANK_ONLY=1,3 (run only these checks), BLANK_PORT, BLANK_CLIENT_DIST (serve another client build), BLANK_SHOTS (screenshot dir, default
 * docs/screenshots/blank; 0 = none), BLANK_VERBOSE=1, E2E_RESULT (result file).
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { assert, query, sleep, snap, waitSnap } from './lib/browser.mjs';
import { ROOT, createServer } from './lib/server.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');

const PORT = Number(process.env.BLANK_PORT ?? 2702);
const SHOTS = shotsDir(process.env.BLANK_SHOTS, 'docs/screenshots/blank', ROOT);
const BLANK_MAX_MS = 1500;
const PHONE = { ...devices['Pixel 7'], viewport: { width: 412, height: 915 }, screen: { width: 412, height: 915 }, deviceScaleFactor: 3.5, isMobile: true, hasTouch: true };
const T = 60_000;

const log = (...a) => console.log('[blank]', ...a);
const pageErrors = [];
const rec = resultFile('blank', () => pageErrors);
const results = [];
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  rec.add(name, ok, detail);
  console.log(`[blank] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}
const ONLY = (process.env.BLANK_ONLY ?? '').split(',').map((x) => x.trim()).filter(Boolean);
async function check(name, fn) {
  if (ONLY.length && !ONLY.includes(name.split('.')[0])) return;
  const t0 = Date.now();
  try {
    const detail = await fn();
    record(name, true, `${detail ?? ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`.trim());
  } catch (err) {
    record(name, false, String(err?.message ?? err));
  }
}

/** In every page: the WebGL failure switch and the blank sampler. */
const INIT = `(() => {
  const orig = HTMLCanvasElement.prototype.getContext;
  window.__failMode = window.__failMode ?? null; // 'preview' | 'all' | null
  HTMLCanvasElement.prototype.getContext = function (type, ...a) {
    if (/webgl/i.test(String(type))) {
      const m = window.__failMode;
      if (m === 'all' || (m === 'preview' && this.closest && this.closest('[data-testid=character-preview]'))) {
        window.__glRefused = (window.__glRefused ?? 0) + 1;
        return null;
      }
    }
    return orig.call(this, type, ...a);
  };
  const b = { filled: false, blankSince: 0, maxBlankMs: 0, blankNow: false, samples: 0 };
  window.__blank = b;
  setInterval(() => {
    const r = document.getElementById('root');
    if (!r) return;
    const hasText = (r.innerText || '').trim().length > 0;
    const hasCanvas = !!r.querySelector('canvas');
    const blank = r.childElementCount === 0 || (!hasText && !hasCanvas);
    b.samples++;
    if (!blank) { b.filled = true; b.blankSince = 0; b.blankNow = false; return; }
    if (!b.filled) return;
    const now = performance.now();
    if (!b.blankSince) b.blankSince = now;
    b.blankNow = true;
    b.maxBlankMs = Math.max(b.maxBlankMs, now - b.blankSince);
  }, 100);
})();`;
const STORAGE_THROWS = `(() => { try { Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('The operation is insecure.', 'SecurityError'); } }); } catch {} })();`;

const env = process.env.BLANK_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.BLANK_CLIENT_DIST) } : {};
const server = createServer({ port: PORT, env, label: 'blank', verbose: !!process.env.BLANK_VERBOSE, tmpPrefix: 'elsewhere-blank-' });
const BASE = server.url;

async function phonePage(browser, label, { failMode = null, storageThrows = false } = {}) {
  const ctx = await browser.newContext(PHONE);
  await ctx.addInitScript(`window.__failMode = ${JSON.stringify(failMode)};`);
  await ctx.addInitScript(INIT);
  if (storageThrows) await ctx.addInitScript(STORAGE_THROWS);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(`${label} pageerror: ${e.message}`));
  return page;
}
const blankState = (page) => page.evaluate(() => ({ ...window.__blank }));
async function assertNeverBlank(page, where) {
  const b = await blankState(page);
  assert(b.filled, `${where}: the page never painted anything`);
  assert(!b.blankNow, `${where}: the page is blank now (blank for ${Math.round(b.maxBlankMs)} ms)`);
  assert(b.maxBlankMs < BLANK_MAX_MS, `${where}: the page was blank for ${Math.round(b.maxBlankMs)} ms`);
  return b;
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 80 }).catch((e) => log('screenshot failed', name, e.message));
}
async function waitFor(page, fn, arg, label, timeout = 20_000) {
  try {
    await page.waitForFunction(fn, arg, { timeout, polling: 100 });
  } catch {
    const b = await blankState(page).catch(() => null);
    const text = await page.evaluate(() => (document.getElementById('root')?.innerText ?? '').slice(0, 160).replace(/\s+/g, ' ')).catch(() => '?');
    throw new Error(`timed out waiting for ${label} (root text "${text}"; blank ${JSON.stringify(b)})`);
  }
}
const present = (page, sel, label, timeout) => waitFor(page, (s) => !!document.querySelector(s), sel, label ?? sel, timeout);
const tap = (page, sel) => page.locator(sel).first().tap();

/** Intro → "Enter as a guest" → the avatar maker. */
async function toAvatarMaker(page) {
  await page.goto(BASE);
  await present(page, '[data-testid=intro]', 'intro', T);
  // The title sequence advances by itself. (A tap to skip would reveal the choices under the finger and the
  // tap's click could land on one of them.)
  await present(page, '[data-testid=enter-guest]', 'guest button', T);
  await tap(page, '[data-testid=enter-guest]');
  await present(page, '[data-testid=customize]', 'avatar maker', T);
}
/** Avatar maker → name → the world (HUD + connected + a world canvas). */
async function finishOnboarding(page, name) {
  await tap(page, '[data-testid=customize-save]');
  await present(page, '[data-testid=name-step]', 'name step', T);
  await page.fill('[data-testid=name-input]', name);
  await tap(page, '[data-testid=enter-world]');
  await present(page, '[data-testid=hud]', 'HUD', 120_000);
  await waitSnap(page, (s) => s.connection === 'connected' && s.local?.ready, `${name} in the world`, 120_000);
  await present(page, 'canvas', 'world canvas', T);
}
const previewCanvas = (page) => page.evaluate(() => !!document.querySelector('[data-testid=character-preview] canvas'));
/** Lose (and optionally later restore) the WebGL context of the first canvas matching `sel`. */
const loseContext = (page, sel) =>
  page.evaluate((sel) => {
    const c = document.querySelector(sel);
    if (!c) return 'no canvas';
    const gl = c.getContext('webgl2') ?? c.getContext('webgl');
    const ext = gl?.getExtension('WEBGL_lose_context');
    if (!ext) return 'no WEBGL_lose_context';
    window.__lostSeen = false;
    window.__restoredSeen = false;
    c.addEventListener('webglcontextlost', () => (window.__lostSeen = true), { once: true });
    c.addEventListener('webglcontextrestored', () => (window.__restoredSeen = true), { once: true });
    ext.loseContext();
    return 'lost';
  }, sel);

// --- run ----------------------------------------------------------------------
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
log(`server ${BASE}; data dir ${server.dataDir}${env.CLIENT_DIST ? `; client ${env.CLIENT_DIST}` : ''}`);
await server.start();
const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, suite: 'blank' });
try {
  await check('1. preview WebGL cannot be created: flat preview with the reason, Try 3D again stays usable, the guest finishes onboarding and enters the world', async () => {
    const page = await phonePage(browser, 'check1', { failMode: 'preview' });
    await toAvatarMaker(page);
    await present(page, '[data-testid=flat-preview]', 'flat avatar preview', 20_000);
    const reason = await page.textContent('[data-testid=flat-preview-reason]');
    assert(/WebGL/i.test(reason ?? ''), `reason "${reason}" does not mention WebGL`);
    await shot(page, 'phone-avatar-fallback');
    await tap(page, '[data-testid=preview-retry]');
    await sleep(800);
    await present(page, '[data-testid=flat-preview]', 'flat preview after a failing retry', 10_000);
    await tap(page, '[data-testid=randomize]');
    await assertNeverBlank(page, 'avatar maker');
    await finishOnboarding(page, 'Flatfriend');
    const b = await assertNeverBlank(page, 'in the world');
    const refused = await page.evaluate(() => window.__glRefused ?? 0);
    await page.context().close();
    return `${refused} preview contexts refused; flat preview shown, onboarding finished; longest blank ${Math.round(b.maxBlankMs)} ms`;
  });

  await check('2. "Try 3D again" brings the 3D preview back once WebGL can be created', async () => {
    const page = await phonePage(browser, 'check2', { failMode: 'preview' });
    await toAvatarMaker(page);
    await present(page, '[data-testid=flat-preview]', 'flat avatar preview', 20_000);
    await page.evaluate(() => (window.__failMode = null));
    await tap(page, '[data-testid=preview-retry]');
    await present(page, '[data-testid=character-preview] canvas', '3D preview canvas', 20_000);
    assert(!(await page.$('[data-testid=flat-preview]')), 'flat preview still shown');
    await assertNeverBlank(page, 'avatar maker');
    await page.context().close();
    return 'the 3D preview canvas is back';
  });

  await check('3. preview context lost: restore attempted, the 3D preview comes back, onboarding finishes', async () => {
    const page = await phonePage(browser, 'check3');
    await toAvatarMaker(page);
    await present(page, '[data-testid=character-preview] canvas', '3D preview canvas', 20_000);
    await sleep(1000);
    const r = await loseContext(page, '[data-testid=character-preview] canvas');
    assert(r === 'lost', r);
    await waitFor(page, () => window.__lostSeen === true, null, 'webglcontextlost', 10_000);
    await waitFor(page, () => window.__restoredSeen === true, null, 'webglcontextrestored (restore attempted)', 20_000);
    await sleep(500);
    assert(await previewCanvas(page), 'no 3D preview canvas after the restore');
    assert(!(await page.$('[data-testid=flat-preview]')), 'fell back although the context came back');
    await assertNeverBlank(page, 'avatar maker after the loss');
    await finishOnboarding(page, 'Lostfound');
    const b = await assertNeverBlank(page, 'in the world');
    await page.context().close();
    return `restored; onboarding finished; longest blank ${Math.round(b.maxBlankMs)} ms`;
  });

  await check('4. world context lost while playing: restored, still in the world', async () => {
    const page = await phonePage(browser, 'check4');
    await page.goto(`${BASE}/?autojoin=1`);
    await waitSnap(page, (s) => s.connection === 'connected' && s.local?.ready, 'joined', 120_000);
    await present(page, '[data-testid=hud]', 'HUD', T);
    await sleep(1500);
    const r = await loseContext(page, 'canvas');
    assert(r === 'lost', r);
    await waitFor(page, () => window.__lostSeen === true, null, 'webglcontextlost', 10_000);
    await waitFor(page, () => window.__restoredSeen === true, null, 'webglcontextrestored', 20_000);
    await sleep(1500);
    assert(!(await page.$('[data-testid=world-error]')), 'world error screen shown although the context came back');
    assert(await page.$('[data-testid=hud]'), 'HUD gone');
    const s = await snap(page);
    assert(s?.connection === 'connected', `connection ${s?.connection}`);
    await assertNeverBlank(page, 'world after the loss');
    await page.context().close();
    return 'restored; HUD and connection intact';
  });

  await check('5. world WebGL cannot be created: the error screen shows the message; its Try again brings the world back', async () => {
    const page = await phonePage(browser, 'check5', { failMode: 'all' });
    await page.goto(`${BASE}/?autojoin=1`);
    await present(page, '[data-testid=world-error]', 'world error screen', 120_000);
    const msg = await page.textContent('[data-testid=world-error] [data-testid=error-message]');
    assert(/WebGL/i.test(msg ?? ''), `message "${msg}" does not mention WebGL`);
    await shot(page, 'phone-error-screen');
    await assertNeverBlank(page, 'error screen');
    await page.evaluate(() => (window.__failMode = null));
    await tap(page, '[data-testid=world-error] [data-testid=error-retry]');
    await waitFor(page, () => !document.querySelector('[data-testid=world-error]') && !!document.querySelector('canvas'), null, 'world canvas after Try again', 20_000);
    await present(page, '[data-testid=hud]', 'HUD', T);
    await assertNeverBlank(page, 'world after Try again');
    await page.context().close();
    return `message "${msg}"; Try again brought the world canvas back`;
  });

  await check('6. localStorage throws: the guest still finishes onboarding and enters the world', async () => {
    const page = await phonePage(browser, 'check6', { storageThrows: true });
    await toAvatarMaker(page);
    await finishOnboarding(page, 'Nostorage');
    await assertNeverBlank(page, 'in the world');
    await page.context().close();
    return 'entered';
  });

  await check('7. phone: the world starts at graphics tier phone with a capped pixel ratio (no MSAA, small shadow map)', async () => {
    const page = await phonePage(browser, 'check7');
    await page.goto(`${BASE}/?autojoin=1`);
    await waitSnap(page, (s) => s.connection === 'connected' && s.local?.ready && s.gfx?.tier, 'joined with a world canvas', 120_000);
    await present(page, '[data-testid=hud]', 'HUD', T);
    const g = (await snap(page)).gfx;
    assert(g.tier === 'phone', `tier ${g.tier}, expected phone`);
    assert(g.deviceRatio === 3.5, `device ratio ${g.deviceRatio}`);
    assert(g.pixelRatio > 0 && g.pixelRatio <= 2, `pixel ratio ${g.pixelRatio} not capped at 2`);
    const px = g.canvas.width * g.canvas.height;
    assert(px <= 2_500_000, `canvas ${g.canvas.width}x${g.canvas.height} = ${px} px over the 2.5 MP budget`);
    assert(g.antialias === false, 'MSAA on at tier phone');
    assert(!g.shadows || g.shadowMapSize <= 512, `shadow map ${g.shadowMapSize}`);
    assert(g.post === false, 'vignette on at tier phone');
    await page.context().close();
    return `tier ${g.tier}; dpr ${g.deviceRatio} → ${g.pixelRatio}; canvas ${g.canvas.width}x${g.canvas.height}; shadows ${g.shadows ? g.shadowMapSize : 'off'}; MSAA off`;
  });

  await check('8. world context lost and NOT restored: error screen with graphics diagnostics; its Try again brings the world back at tier safe', async () => {
    const page = await phonePage(browser, 'check8');
    await page.goto(`${BASE}/?autojoin=1`);
    await waitSnap(page, (s) => s.connection === 'connected' && s.local?.ready && s.gfx?.tier === 'phone', 'joined at tier phone', 120_000);
    await present(page, '[data-testid=hud]', 'HUD', T);
    await sleep(1500);
    // A real GPU reset the browser does not undo: the page's restoreContext() request goes nowhere.
    const r = await page.evaluate(() => {
      const c = document.querySelector('canvas');
      const gl = c?.getContext('webgl2') ?? c?.getContext('webgl');
      const ext = gl?.getExtension('WEBGL_lose_context');
      if (!ext) return 'no WEBGL_lose_context';
      ext.restoreContext = () => undefined;
      ext.loseContext();
      return 'lost';
    });
    assert(r === 'lost', r);
    await present(page, '[data-testid=world-error]', 'world error screen after the restore timeout', 30_000);
    const msg = await page.textContent('[data-testid=world-error] [data-testid=error-message]');
    assert(/lost/i.test(msg ?? ''), `message "${msg}"`);
    await present(page, '[data-testid=world-error] [data-testid=error-diagnostics]', 'diagnostics lines', 5_000);
    const diag = await page.textContent('[data-testid=world-error] [data-testid=error-diagnostics]');
    for (const want of ['tier phone', 'dpr 3.5 →', 'canvas ', 'WebGL', 'max texture', 'lost status']) assert(diag.includes(want), `diagnostics lack "${want}": ${diag}`);
    await shot(page, 'phone-context-lost-diagnostics');
    await tap(page, '[data-testid=world-error] [data-testid=error-retry]');
    await waitFor(page, () => !document.querySelector('[data-testid=world-error]') && !!document.querySelector('canvas'), null, 'world canvas after Try again', 20_000);
    await waitSnap(page, (s) => s.gfx?.tier === 'safe', 'world at tier safe', 30_000);
    await sleep(2000);
    const s = await snap(page);
    assert(s.gfx.profile === 'test' || s.gfx.pixelRatio === 1, `pixel ratio ${s.gfx.pixelRatio} at tier safe`);
    assert(!s.gfx.shadows && !s.gfx.antialias, 'shadows or MSAA on at tier safe');
    assert(s.connection === 'connected', `connection ${s.connection}`);
    assert(!(await page.$('[data-testid=world-error]')), 'error screen back');
    await present(page, '[data-testid=gfx-notice]', 'stepped-down graphics notice', 10_000);
    // The world draws: draw calls reach the new (live) context.
    const draws = await page.evaluate(async () => {
      const c = document.querySelector('canvas');
      const gl = c?.getContext('webgl2') ?? c?.getContext('webgl');
      if (!gl || gl.isContextLost()) return -1;
      let n = 0;
      for (const fn of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
        const o = gl[fn]?.bind(gl);
        if (o) gl[fn] = (...a) => (n++, o(...a));
      }
      await new Promise((r) => setTimeout(r, 2000));
      return n;
    });
    assert(draws > 0, `no draw calls on the new context at tier safe (${draws})`);
    const stored = await page.evaluate(() => localStorage.getItem('elsewhere.gfxTier.v1'));
    assert(/"cap":"safe"/.test(stored ?? ''), `step-down not remembered: ${stored}`);
    await assertNeverBlank(page, 'world after Try again');
    await page.context().close();
    return `diagnostics "${diag.replace(/\s+/g, ' ').slice(0, 160)}…"; Try again → tier safe, dpr ${s.gfx.pixelRatio}, ${draws} draw calls in 2 s; remembered`;
  });

  await check('9. WebGL cannot be created even at tier safe: plain advice to reload / close other tabs, diagnostics shown', async () => {
    const page = await phonePage(browser, 'check9', { failMode: 'all' });
    await page.context().addInitScript(() => {
      try {
        localStorage.setItem('elsewhere.gfxTier.v1', JSON.stringify({ choice: 'auto', memory: { cap: 'safe', pending: null, good: null, faults: 1, last: null, exhausted: false } }));
      } catch {}
    });
    await page.goto(`${BASE}/?autojoin=1`);
    await present(page, '[data-testid=world-error]', 'world error screen', 120_000);
    const advice = await page.textContent('[data-testid=world-error] [data-testid=error-advice]');
    assert(/reload the page/i.test(advice ?? '') && /close other (browser )?tabs/i.test(advice ?? ''), `advice "${advice}"`);
    const diag = await page.textContent('[data-testid=world-error] [data-testid=error-diagnostics]');
    assert(/tier safe/.test(diag ?? '') && /no WebGL context/.test(diag ?? ''), `diagnostics "${diag}"`);
    assert(!(await page.$('[data-testid=gfx-notice]')), 'the stepped-down notice shows with the error screen');
    await shot(page, 'phone-error-screen-safe');
    await assertNeverBlank(page, 'error screen');
    await page.context().close();
    return `advice "${advice}"`;
  });

  await check('10. stepped down: a small notice once per page opens Settings → Display; picking Auto (already selected) clears the memory and remounts at the detected tier', async () => {
    const page = await phonePage(browser, 'check10');
    await page.context().addInitScript(() => {
      try {
        if (sessionStorage.getItem('seeded')) return;
        sessionStorage.setItem('seeded', '1');
        const at = Date.now();
        localStorage.setItem('elsewhere.gfxTier.v1', JSON.stringify({ choice: 'auto', memory: { cap: 'safe', capUntil: at + 7 * 864e5, backoffMs: 7 * 864e5, healthyAtCap: 0, retry: null, pending: null, good: null, faults: 1, last: { tier: 'phone', kind: 'context-lost', at }, exhausted: false } }));
      } catch {}
    });
    // When the notice and the hint come and go, by the page's own clock (for failure messages; see (b) below).
    await page.context().addInitScript(() => {
      const seen = (window.__tjSeen = []);
      const state = { notice: false, hint: false };
      const t0 = Date.now();
      const look = () => {
        for (const [k, sel] of [['notice', '[data-testid=gfx-notice]'], ['hint', '[data-testid=controls-hint]']]) {
          const on = !!document.querySelector(sel);
          if (on !== state[k]) {
            state[k] = on;
            seen.push(`${k}${on ? '+' : '-'} ${((Date.now() - t0) / 1000).toFixed(1)}s`);
            if (k === 'notice' && on) window.__tjNoticeAt = Date.now();
          }
        }
      };
      new MutationObserver(look).observe(document, { childList: true, subtree: true });
    });
    await page.goto(`${BASE}/?autojoin=1`);
    // Brief TJ, measured-window run t-bl5 (blank + roofs at --jobs 2 with an e2e:drag partner, load median 8.3):
    // "timed out waiting for first-visit controls hint": the check reached that wait about 20 s after the page
    // load (it failed at 50.4 s with the wait's 30 s), the page with the HUD up and no sheet. The hint's own 16 s
    // timer starts when the HUD mounts (Hud.tsx), so a slow join can outlast it before the check looks (the run
    // did not record how it closed; the wait's failure now prints snapshot().controlsHint). So the hint is held
    // as soon as its timers exist, as e2e:arrival does (the hold only cancels that timer; a first walk or its
    // close button still end it).
    let held = false;
    for (const t0 = Date.now(); !held && Date.now() - t0 < 120_000; ) {
      held = !!(await query(page, 'holdControlsHint').catch(() => false));
      if (!held) await sleep(200);
    }
    assert(held, `the first-visit hint was gone before it could be held: ${JSON.stringify((await snap(page).catch(() => null))?.controlsHint ?? null)}`);
    await waitSnap(page, (s) => s.connection === 'connected' && s.local?.ready && s.gfx?.tier === 'safe', 'joined at tier safe (remembered)', 120_000);
    await present(page, '[data-testid=hud]', 'HUD', T);
    await present(page, '[data-testid=gfx-notice]', 'stepped-down notice', 10_000);
    const noticeSeen = Date.now();
    const steps = [];
    const mark = (what) => steps.push(`${what} ${((Date.now() - noticeSeen) / 1000).toFixed(1)}s`);
    const text = await page.textContent('[data-testid=gfx-notice]');
    assert(/simpler graphics after a problem/i.test(text ?? ''), `notice "${text}"`);
    // Brief TJ (cycle 12), diagnosis (measured on port 2777, Pixel 10 Pro XL class 412x915): the notice shows
    // in the toast stack, which on a portrait phone sits under the first-visit controls hint (Brief PO, cycle 11;
    // ui.css `.hud:has(> .hint--touch) .toasts`). It first stands at y = 70 (top bar), moves to y = 174 when the
    // hint shows (1.6 s after the HUD), then to y = 267 (2-line "On the island today" card, check 10 alone) or
    // y = 305 (full suite: checks 1-9 leave 9 visitors and a Gazette issue, a 3-line wrapped card, hint 226 px)
    // about 0.3 s later, and back to y = 70 when the hint goes (16 s). The old single read (bottom < 40% of the
    // height) passed when it came early (quiet machine) and failed at y = 305 (bottom 371 > 366) when it came
    // after the card had loaded (cycle 11 run B, --jobs 2, load 8-12). Re-specified by the cycle 12 TJ ruling
    // (Q1), both states measured in every run, each after layout is stable (two equal reads 300 ms apart, at
    // most 5 s): (a) while the hint shows: directly under the hint (top = hint bottom + 8 px, ±2), fully on
    // screen, and no touch control or camera button under it (elementFromPoint at each one's centre); (b) once
    // the hint is gone (its own close button, as a player would): near the top, bottom < 40% of the height.
    //
    // Each state is measured on its own page load. Measured-window run v-bl2 (blank + roofs at --jobs 2 with an
    // e2e:drag partner, load median 7.9) failed "without the hint: notice null, hint null": (a) passed, then the
    // notice was gone when (b) was read. The notice closes by itself 20 s after it shows (Hud.tsx GFX_NOTICE_MS,
    // a timer that starts with the HUD and has no hold), and (a) with its card wait, two stable-layout reads,
    // the point test and the hint's close took most of that under load. The notice shows again on every page
    // load while the step-down is remembered and the closed hint does not come back, so the second load reads
    // (b) right after the notice shows, then takes the shot and taps Settings. The page's own record of when the
    // notice and the hint came and went (a MutationObserver from the first script) is in every failure here.
    const seen = async () => JSON.stringify(await page.evaluate(() => window.__tjSeen ?? null).catch(() => null));
    /** How long ago the notice showed on this page load, by the page's own clock. */
    const age = async () => `${((Date.now() - ((await page.evaluate(() => window.__tjNoticeAt ?? null).catch(() => null)) ?? NaN)) / 1000).toFixed(1)}s`;
    const vp = page.viewportSize();
    const stableRects = async (label) => {
      const read = () =>
        page.evaluate(() => {
          const r = (sel) => {
            const b = document.querySelector(sel)?.getBoundingClientRect();
            return b ? { x: Math.round(b.x * 10) / 10, y: Math.round(b.y * 10) / 10, w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10 } : null;
          };
          return { notice: r('[data-testid=gfx-notice]'), hint: r('[data-testid=controls-hint]') };
        });
      const t0 = Date.now();
      let prev = await read();
      while (Date.now() - t0 < 5000) {
        await sleep(300);
        const cur = await read();
        if (JSON.stringify(cur) === JSON.stringify(prev)) return { ...cur, ms: Date.now() - t0 };
        prev = cur;
      }
      throw new Error(`${label}: layout not stable within 5 s (last ${JSON.stringify(prev)}; seen ${await seen()})`);
    };
    /** Each touch control and camera button: its rect and whether elementFromPoint at its centre finds the notice. */
    const controlsUnder = () =>
      page.evaluate(() => {
        const notice = document.querySelector('[data-testid=gfx-notice]');
        const out = [];
        for (const sel of ['[data-testid=joystick]', '[data-testid=touch-action]', '[data-testid=touch-jump]', '[data-testid=camera-buttons] button']) {
          for (const el of document.querySelectorAll(sel)) {
            const r = el.getBoundingClientRect();
            if (r.width < 2 || r.height < 2) continue;
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            const onNotice = (h) => !!(notice && h && (h === notice || notice.contains(h)));
            // Where the two boxes meet (if they do): every point of the shared box on a 1 px grid, and how many
            // of them hit the control and how many the notice (rounded corners leave some to the world).
            const n = notice?.getBoundingClientRect();
            let shared = null;
            if (n && n.left < r.right && r.left < n.right && n.top < r.bottom && r.top < n.bottom) {
              const box = { x0: Math.max(n.left, r.left), x1: Math.min(n.right, r.right), y0: Math.max(n.top, r.top), y1: Math.min(n.bottom, r.bottom) };
              shared = { x: Math.round(box.x0), y: Math.round(box.y0), w: Math.round(box.x1 - box.x0), h: Math.round(box.y1 - box.y0), control: 0, notice: 0, other: 0 };
              for (let x = Math.ceil(box.x0); x < box.x1; x++)
                for (let y = Math.ceil(box.y0); y < box.y1; y++) {
                  const h = document.elementFromPoint(x + 0.5, y + 0.5);
                  if (onNotice(h)) shared.notice++;
                  else if (h && (h === el || el.contains(h))) shared.control++;
                  else shared.other++;
                }
            }
            out.push({ name: el.getAttribute('data-testid') ?? `cam-${el.getAttribute('aria-label') ?? '?'}`, rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }, underNotice: onNotice(hit), ...(shared ? { shared } : {}) });
          }
        }
        return out;
      });
    const met = (list) => list.map((c) => `${c.name} ${c.shared.w}x${c.shared.h} px, ${c.shared.control} points the control, ${c.shared.notice} the notice`).join('; ');
    // (a) While the hint shows (first page load). Held past its 16 s timer (debug hook, as e2e:arrival does) so
    // the timer cannot close it between the reads; the card under it has answered (or failed) first, so its
    // final height counts.
    await present(page, '[data-testid=controls-hint]', 'first-visit controls hint', 30_000).catch(async (e) => {
      throw new Error(`${e.message}; hint ${JSON.stringify((await snap(page).catch(() => null))?.controlsHint ?? null)}, panel ${(await snap(page).catch(() => null))?.ui?.panel ?? null}; seen ${await seen()}`);
    });
    mark('hint');
    await waitSnap(page, (s) => s.today?.status === 'ok' || s.today?.status === 'error', 'the "On the island today" card answered', 30_000);
    mark('card');
    const a = await stableRects('with the hint');
    mark('(a) read');
    const aAge = await age();
    assert(a.notice && a.hint, `with the hint: notice ${JSON.stringify(a.notice)}, hint ${JSON.stringify(a.hint)}; after the notice showed: ${steps.join(', ')}; seen ${await seen()}`);
    const gap = a.notice.y - (a.hint.y + a.hint.h);
    assert(Math.abs(gap - 8) <= 2, `with the hint: the notice's top is ${gap.toFixed(1)} px under the hint's bottom, not 8 (±2): notice ${JSON.stringify(a.notice)}, hint ${JSON.stringify(a.hint)}`);
    assert(a.notice.x >= 0 && a.notice.y >= 0 && a.notice.x + a.notice.w <= vp.width && a.notice.y + a.notice.h <= vp.height, `with the hint: the notice is not fully on screen: ${JSON.stringify(a.notice)}`);
    const ctl = await controlsUnder();
    assert(ctl.some((c) => c.name === 'joystick') && ctl.filter((c) => c.name.startsWith('cam-')).length >= 4, `with the hint: controls missing: ${JSON.stringify(ctl.map((c) => c.name))}`);
    const covered = ctl.filter((c) => c.underNotice);
    assert(!covered.length, `with the hint: the notice ${JSON.stringify(a.notice)} is over ${JSON.stringify(covered)}`);
    // Stricter than the centre read: where a control's box meets the notice's box (the zoom-out button's bottom
    // 5 px with a 3-line card: 42 x 5 px, measured), no point of it may hit the notice.
    const touching = ctl.filter((c) => c.shared);
    assert(!touching.some((c) => c.shared.notice > 0), `with the hint: the notice ${JSON.stringify(a.notice)} draws over part of ${JSON.stringify(touching)}`);
    const todayLines = (await snap(page)).today?.lines?.length ?? 0;
    if (process.env.BLANK_VERBOSE) log(`check 10 with the hint: notice ${JSON.stringify(a.notice)}, hint ${JSON.stringify(a.hint)}, controls ${JSON.stringify(ctl)}`);
    const stepsA = steps.join(', ');
    // The hint's own close button, as a player would; it does not come back on the next page load.
    await tap(page, '[data-testid=hint-close]');
    await page.waitForSelector('[data-testid=controls-hint]', { state: 'detached', timeout: 10_000 });
    // (b) The hint gone (second page load): the notice near the top, out of the way, as before.
    // Measured-window run x-bl4 (load median 8.0): the Settings tap below timed out ("<html> intercepts pointer
    // events", then the button detached) about 42 s into the check: this load used to wait for the rejoin
    // (connected, own player ready) before looking for the notice, but the notice shows, and its 20 s start,
    // when the HUD mounts, which under load comes well before the player is ready. So this load reads the
    // notice as soon as it shows, and the rejoin is checked after the Settings tap.
    await page.reload();
    await present(page, '[data-testid=gfx-notice]', 'stepped-down notice on the next page load', 120_000);
    const noticeAgain = Date.now();
    assert(!(await page.$('[data-testid=controls-hint]')), 'the controls hint came back on the next page load');
    const b = await stableRects('without the hint');
    const bReadS = ((Date.now() - noticeAgain) / 1000).toFixed(1);
    assert(b.notice && !b.hint, `without the hint: notice ${JSON.stringify(b.notice)}, hint ${JSON.stringify(b.hint)}; read ${bReadS}s after the notice showed; seen ${await seen()}`);
    assert(b.notice.y + b.notice.h < vp.height * 0.4, `notice not near the top, out of the way: ${JSON.stringify(b.notice)}`);
    // The same point test as in (a) (cycle 12 TJ ruling): no control's centre, and no point where a control's
    // box meets the notice's, hits the notice. Measured: the rotate-left button's box meets it (42 x 20 px),
    // every point there on the button (it draws over the notice's corner; older than Brief TJ, backlog).
    const ctlB = await controlsUnder();
    assert(ctlB.some((c) => c.name === 'joystick') && ctlB.filter((c) => c.name.startsWith('cam-')).length >= 4, `without the hint: controls missing: ${JSON.stringify(ctlB.map((c) => c.name))}`);
    const touchingB = ctlB.filter((c) => c.shared || c.underNotice);
    assert(!ctlB.some((c) => c.underNotice || c.shared?.notice > 0), `without the hint: the notice ${JSON.stringify(b.notice)} is over ${JSON.stringify(touchingB)}`);
    const placed = `with the hint (card ${todayLines} lines) at y ${a.notice.y} (hint bottom ${a.hint.y + a.hint.h}, gap ${gap.toFixed(1)}), ${ctl.length} controls clear${touching.length ? ` (boxes meet: ${met(touching)})` : ''}, after the notice was found: ${stepsA} (read ${aAge} after it showed); without it (next page load) at y ${b.notice.y}, read ${bReadS}s after the notice was found${touchingB.length ? ` (boxes meet: ${met(touchingB.filter((c) => c.shared))})` : ''}`;
    await shot(page, 'phone-gfx-notice');
    // Its Settings button, still within the notice's 20 s (once per page: the remembered step-down shows it on
    // every load).
    assert(await page.$('[data-testid=gfx-notice]'), `the notice closed before its Settings button could be tapped (${await age()} after it showed; seen ${await seen()})`);
    const tapAge = await age();
    await tap(page, '[data-testid=gfx-notice-settings]').catch(async (e) => {
      throw new Error(`Settings tap ${tapAge} after the notice showed (by the page's clock): ${e.message.split('\n')[0]}; seen ${await seen()}`);
    });
    await waitSnap(page, (s) => s.connection === 'connected' && s.local?.ready && s.gfx?.tier === 'safe', 'rejoined at tier safe (remembered)', 120_000);
    await present(page, '#set-display', 'Settings → Display', 10_000);
    assert(!(await page.$('[data-testid=gfx-notice]')), 'notice still shown after opening Settings');
    const hint0 = await page.textContent('[data-testid=gfx-mode-hint]');
    assert(/after a graphics problem/i.test(hint0 ?? ''), `hint "${hint0}"`);
    const auto = page.locator('[role=radiogroup][aria-label="Graphics mode"] [role=radio]', { hasText: 'Auto' });
    assert((await auto.getAttribute('aria-checked')) === 'true', 'Auto not already selected');
    await auto.tap();
    await waitSnap(page, (s) => s.gfx?.tier === 'phone', 'world remounted at tier phone after Auto', 30_000);
    await waitFor(page, () => /Auto picked Phone/.test(document.querySelector('[data-testid=gfx-mode-hint]')?.textContent ?? ''), null, 'hint updated', 10_000);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('elsewhere.gfxTier.v1') ?? 'null'));
    assert(stored?.memory?.cap === null && stored?.memory?.pending === null, `memory not cleared: ${JSON.stringify(stored)}`);
    const draws = await page.evaluate(async () => {
      const c = document.querySelector('canvas');
      const gl = c?.getContext('webgl2') ?? c?.getContext('webgl');
      if (!gl || gl.isContextLost()) return -1;
      let n = 0;
      const o = gl.drawElements.bind(gl);
      gl.drawElements = (...a) => (n++, o(...a));
      await new Promise((r) => setTimeout(r, 1500));
      return n;
    });
    assert(draws > 0, `the remounted world does not draw (${draws})`);
    // Once per page: closing Settings does not bring the notice back.
    await page.keyboard.press('Escape').catch(() => undefined);
    await sleep(800);
    assert(!(await page.$('[data-testid=gfx-notice]')), 'notice back after the pick');
    await page.context().close();
    return `notice "${text.trim()}"; ${placed}; Settings tapped ${tapAge} after the notice showed; Auto on Auto → tier phone, memory cleared, hint "Auto picked Phone…", ${draws} draws`;
  });

  await check('11. no uncaught page errors', async () => {
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return 'none';
  });
} catch (err) {
  record('script', false, String(err?.stack ?? err));
} finally {
  await browser.close().catch(() => undefined);
  await server.stop();
}

const failed = results.filter((r) => !r.ok);
console.log(`[blank] ${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
