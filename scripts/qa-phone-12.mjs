#!/usr/bin/env node
/**
 * Cycle 12 QA phone checks in emulation (docs/ideas/cycle-12-decisions.md section 7 item 5, plus the orchestrator's
 * items). Headless Chromium, SwiftShader, `?gfx=test`, Pixel 7 emulation (touch only) at 390x844 and 844x390.
 *
 *   npm run build && node scripts/qa-phone-12.mjs [--only pl,gb,al,wb]
 *
 *  pl  Brief PL: a first visit at 844x390 and at 390x844: the first-visit hint and "On the island today" card stand
 *      in the top-left corner, end left of the centre column (view width / 2 − 64), are clear of the character's
 *      projected box (elementFromPoint at its centre hits the world) and cover no touch control, camera button or
 *      nav button; with the readings prompt forced due at 1.5 s in landscape, it waits while the hint shows and
 *      shows after "Got it" (one corner at a time). Screenshots.
 *  gb  Brief GB: the bed map in the seed box sheet and in a plot sheet at 390x844 and 844x390: six cells in the
 *      order 3 · 2 · 1 over 6 · 5 · 4, every cell and the sheet's action button uncovered (elementFromPoint at their
 *      centres) and on screen, the button above the fold (inside the sheet, unscrolled); the plot sheet's map
 *      outlines the open plot. Screenshots.
 *  al  Brief AL: the Gazette's four tabs and the Almanac's day row at 390x844 and 844x390: tabs and cells on screen
 *      and uncovered, text ≥ 9 px, the "starts on" line on a young world. Screenshots.
 *  wb  Brief WB: deep winter at tier `phone` and at a forced `safe` (390x844): `?winterBeds=frost` and the default
 *      page each with one WebGL context and no context loss, the town at its bare stage; the frost page's town
 *      colours differ from the default's; `?winterBeds=mulch` and a junk value (`?winterBeds=snow`) equal the
 *      default. Screenshots.
 *
 * Own production server (port QA_PHONE_PORT, default 2775; fresh temp data dir per group). Screenshots to
 * QA_PHONE_SHOTS (default e2e-results/shots/qa-phone-12). Prints `CHECK <name> PASS|FAIL|NOTE <detail>`; exit 1 if
 * any FAILs.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { getInteractable, groundHeight } from '@elsewhere/shared';
import { cameraSettled, press, query, snap, waitSnap } from './lib/browser.mjs';
import { closePanel, useThing } from './lib/phone.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { ROOT, createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.QA_PHONE_PORT ?? 2775);
const SHOTS = process.env.QA_PHONE_SHOTS ?? path.join(ROOT, 'e2e-results/shots/qa-phone-12');
mkdirSync(SHOTS, { recursive: true });
const only = (() => {
  const i = process.argv.indexOf('--only');
  return i >= 0 ? new Set(process.argv[i + 1].split(',')) : null;
})();
const want = (g) => !only || only.has(g);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const k of ['TRUST_PROXY', 'ADMIN_TOKEN', 'SEASON_PHASE_FORCE', 'SEASON_FORCE', 'WEATHER_FORCE', 'WEATHER_FORCE_COVER', 'BUILD_RANGE', 'CLIENT_DIST', 'GARDEN_ENABLED', 'E2E_WEATHER']) delete process.env[k];
const load = () => readFileSync('/proc/loadavg', 'utf8').split(' ')[0];
const results = [];
function check(name, ok, detail) {
  const tag = ok === 'note' ? 'NOTE' : ok ? 'PASS' : 'FAIL';
  results.push({ name, ok: ok !== false, tag });
  console.log(`CHECK ${name} ${tag} ${detail}`);
}
const log = (...x) => console.log('[qa-phone-12]', ...x);
let server = null;
let bootAt = 0;
async function serve(env) {
  if (server) await server.stop();
  server = createServer({ port: PORT, label: 'qa-phone-12', dataDir: tempDir('elsewhere-qa-phone12-'), env: { SESSION_SECRET: randomBytes(32).toString('hex'), ADMIN_TOKEN: randomBytes(16).toString('hex'), WEATHER_ENABLED: '1', WEATHER_FORCE: 'clear', WEATHER_FORCE_COVER: '0', FESTIVE_FORCE: 'off', DAY_LENGTH_MINUTES: '24', ...env } });
  await server.start();
  bootAt = Date.now();
}
/** A fresh world starts at 07:12; with a 24-minute day, noon comes 4.8 min after boot. */
async function untilNoon() {
  const wait = bootAt + 258_000 - Date.now();
  if (wait > 0) await sleep(wait);
}
const BASE = `http://localhost:${PORT}`;
const LOW = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
const SEEN = `try { localStorage.setItem('elsewhere.ui.v1', JSON.stringify({ state: { controlsHintSeen: true }, version: 1 })); localStorage.setItem('elsewhere.perfPrompt.v1', 'answered:1'); } catch {}`;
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
const PHONE = (w, h) => ({ ...devices['Pixel 7'], viewport: { width: w, height: h } });
async function shot(page, name) {
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 82 }).catch(() => undefined);
  return `${name}.jpg`;
}
function watchErrors(page, label, errors) {
  page.on('pageerror', (e) => errors.push(`${label}: pageerror ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${label}: ${m.text().slice(0, 160)}`));
}
async function phonePage(browser, w, h, { scripts = [LOW], url = '/?autojoin=1&gfx=test', label, errors }) {
  const ctx = await browser.newContext(PHONE(w, h));
  for (const s of scripts) await ctx.addInitScript(s);
  const page = await ctx.newPage();
  page.__touch = true;
  watchErrors(page, label, errors);
  await page.goto(`${BASE}${url}`);
  return { ctx, page };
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
/** Boxes of the overlays, what the character's centre hits, and every control whose centre something else covers. */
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
    const brand = box(document.querySelector('[data-testid=topbar]'));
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
    const cams = [...document.querySelectorAll('[data-testid=camera-buttons] > *')].map(box).filter(Boolean);
    return { W: innerWidth, H: innerHeight, hint, card, prompt, brand, cams, centre, hits };
  }, ch);
}
const overlaps = (p, q) => !!p && !!q && Math.min(p.r, q.r) - Math.max(p.x, q.x) > 0 && Math.min(p.b, q.b) - Math.max(p.y, q.y) > 0;
const R = (q) => (q ? `${q.x},${q.y}–${q.r},${q.b}` : 'none');

// ---------------------------------------------------------------------------------------------------------------
async function plChecks(browser) {
  await serve({ SEASON_PHASE_FORCE: 'summer' });
  const errors = [];
  for (const [w, h] of [[844, 390], [390, 844]]) {
    const { ctx, page } = await phonePage(browser, w, h, { url: '/?autojoin=1&gfx=test&perfPromptMs=600000', label: `${w}x${h}`, errors });
    let held = false;
    for (const t0 = Date.now(); !held && Date.now() - t0 < 120_000; ) {
      held = !!(await query(page, 'holdControlsHint').catch(() => false));
      if (!held) await sleep(200);
    }
    await waitSnap(page, ready, `${w}x${h} ready`, 120_000);
    await page.waitForSelector('[data-testid=today-card]', { timeout: 20_000 }).catch(() => undefined);
    await sleep(2500);
    await cameraSettled(page).catch(() => undefined);
    const ch = await characterBox(page);
    const st = await overlayState(page, ch);
    const name = await shot(page, `pl-first-visit-${w}x${h}`);
    const chBox = ch && { x: Math.round(ch.x), y: Math.round(ch.y), r: Math.round(ch.r), b: Math.round(ch.b) };
    const limit = w / 2 - 64;
    const leftCorner = !!st.hint && st.hint.x < w / 4 && (!st.card || (st.card.x < w / 4 && st.card.y >= st.hint.y));
    const endsLeft = w > h ? (st.hint?.r ?? 0) <= limit + 2 && (!st.card || st.card.r <= limit + 2) : true;
    const camsClear = st.cams.every((c) => !overlaps(c, st.hint) && !overlaps(c, st.card));
    check(`PL-1 ${w}x${h} first visit: hint and card top-left${w > h ? `, ending left of ${limit} px` : ''}, clear of the character and every control`, leftCorner && endsLeft && camsClear && st.centre === 'world' && !overlaps(st.hint, chBox) && !overlaps(st.card, chBox) && !st.hits.length, `hint ${R(st.hint)}, card ${R(st.card)}, top bar ${R(st.brand)}; character ${R(chBox)} centre hits ${st.centre}; camera buttons ${st.cams.map(R).join(' ')} clear ${camsClear}; controls covered: ${st.hits.join('; ') || 'none'}; ${name}`);
    await ctx.close();
  }
  // Landscape with the readings prompt due at 1.5 s: it waits for the hint, then shows.
  {
    const { ctx, page } = await phonePage(browser, 844, 390, { url: '/?autojoin=1&gfx=test&perfPromptMs=1500&perfPromptCloseMs=600000', label: 'landscape-prompt', errors });
    let held = false;
    for (const t0 = Date.now(); !held && Date.now() - t0 < 120_000; ) {
      held = !!(await query(page, 'holdControlsHint').catch(() => false));
      if (!held) await sleep(200);
    }
    await waitSnap(page, ready, 'landscape ready', 120_000);
    const due = await waitSnap(page, (q) => q.perfReading?.due === true, 'readings prompt due', 60_000).catch(() => null);
    let samples = 0;
    let together = 0;
    for (let i = 0; i < 20; i++) {
      const st = await overlayState(page, null);
      if (st.hint) samples++;
      if (st.hint && st.prompt) together++;
      await sleep(250);
    }
    const before = await shot(page, 'pl-landscape-prompt-waits-844x390');
    let afterMs = null;
    let st2 = null;
    if (await page.$('[data-testid=hint-close]')) {
      await page.locator('[data-testid=hint-close]').tap();
      const t0 = Date.now();
      while (Date.now() - t0 < 10_000) {
        st2 = await overlayState(page, await characterBox(page));
        if (st2.prompt) {
          afterMs = Date.now() - t0;
          break;
        }
        await sleep(200);
      }
    }
    const after = await shot(page, 'pl-landscape-prompt-after-got-it-844x390');
    check('PL-2 844x390 with the readings prompt due at 1.5 s: never with the hint; shows after "Got it", clear of the character and the controls', !!due && samples >= 10 && together === 0 && afterMs !== null && st2.centre === 'world' && !st2.hits.length, `due ${!!due}; hint in ${samples}/20 samples, prompt with it ${together}; after "Got it" the prompt in ${afterMs ?? 'never'} ms at ${R(st2?.prompt)}; character centre hits ${st2?.centre}; controls covered: ${st2?.hits.join('; ') || 'none'}; ${before}, ${after}`);
    await ctx.close();
  }
  check('PL-3 zero console errors', errors.length === 0, errors.slice(0, 4).join(' | ') || 'none');
}

// ---------------------------------------------------------------------------------------------------------------
const sheetTitle = (page) => page.evaluate(() => document.querySelector('[data-testid=panel-garden-box] .sheet__title, [data-testid=panel-garden-plot] .sheet__title')?.textContent ?? '').catch(() => '');
async function openStation(page, id) {
  const name = getInteractable(id).name;
  for (let i = 0; i < 3; i++) {
    if ((await sheetTitle(page)) === name) return;
    if (await page.$('[data-testid=sheet-close]')) await closePanel(page);
    await useThing(page, id, { panel: id === 'station_garden_box' ? 'panel-garden-box' : 'panel-garden-plot', near: 1.0, timeout: 90_000 });
  }
  if ((await sheetTitle(page)) !== name) throw new Error(`${id}: its sheet did not open`);
}
/** The map's cells and the sheet's main action: boxes, what is at their centres, the button inside the sheet. */
async function mapLayout(page, button) {
  return page.evaluate((button) => {
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left), y: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) };
    };
    const onScreen = (q) => q.x >= 0 && q.y >= 0 && q.r <= innerWidth && q.b <= innerHeight;
    const hit = (el) => {
      const q = box(el);
      const t = document.elementFromPoint((q.x + q.r) / 2, (q.y + q.b) / 2);
      return !!t && (t === el || el.contains(t));
    };
    const sheet = document.querySelector('[data-testid=panel-garden-box], [data-testid=panel-garden-plot]');
    const cells = [...document.querySelectorAll('[data-testid=garden-map-cell]')].map((e) => ({ id: e.getAttribute('data-plot'), row: e.getAttribute('data-row'), open: e.classList.contains('is-open'), box: box(e), shown: onScreen(box(e)), hit: hit(e) }));
    const btn = document.querySelector(`[data-testid=${button}]`);
    const scroller = sheet?.querySelector('.sheet__body') ?? sheet;
    return {
      W: innerWidth,
      H: innerHeight,
      cells,
      btn: btn ? { box: box(btn), shown: onScreen(box(btn)), hit: hit(btn), inSheet: !!sheet && box(btn).b <= box(sheet).b && box(btn).y >= box(sheet).y } : null,
      scrolled: scroller ? scroller.scrollTop : null,
      sheet: sheet ? box(sheet) : null,
    };
  }, button);
}
async function gbChecks(browser) {
  await serve({ GARDEN_ENABLED: '1', GARDEN_DAY_MS: '60000', GARDEN_MIN_PROFILE_AGE_MINUTES: '0', SEASON_PHASE_FORCE: 'late_winter', DAY_LENGTH_MINUTES: '100000' });
  const errors = [];
  // One page walks to the seed box in portrait; the phone is then turned (the viewport resized with the sheet open),
  // so both orientations are read on the same sheets (a landscape walk by touch hops is slow and not what is tested).
  const { ctx, page } = await phonePage(browser, 390, 844, { scripts: [LOW, SEEN], label: 'gb', errors });
  const cellsLine = (l) => l.cells.map((c) => `${c.id.slice(-1)}${c.shown ? '' : ' OFF'}${c.hit ? '' : ' COVERED'}`).join(' ');
  try {
    await waitSnap(page, ready, 'gb ready', 120_000);
    await openStation(page, 'station_garden_box');
    for (const [w, h] of [[390, 844], [844, 390]]) {
      await page.setViewportSize({ width: w, height: h });
      await sleep(1500);
      const box = await mapLayout(page, 'garden-take');
      const order = box.cells.map((c) => c.id.slice(-1)).join('');
      const n1 = await shot(page, `gb-seedbox-${w}x${h}`);
      check(`GB-1 ${w}x${h} seed box sheet: six cells 3 · 2 · 1 over 6 · 5 · 4, each on screen and uncovered; "Take a packet" uncovered and above the fold`, order === '321654' && box.cells.every((c) => c.shown && c.hit) && !!box.btn?.shown && box.btn.hit && box.btn.inSheet && !box.scrolled, `order ${order}; cells ${cellsLine(box)}; button ${R(box.btn?.box)} shown ${box.btn?.shown} hit ${box.btn?.hit} in sheet ${box.btn?.inSheet}; sheet ${R(box.sheet)} scrolled ${box.scrolled}; ${n1}`);
    }
    // Plot 2's sheet by its cell (in landscape), then both orientations.
    await press(page, '[data-testid=garden-map-cell][data-plot=garden_plot_2]');
    await page.waitForFunction(() => document.querySelector('[data-testid=panel-garden-plot] .sheet__title')?.textContent === 'Garden plot 2', null, { timeout: 90_000 }).catch(() => undefined);
    for (const [w, h] of [[844, 390], [390, 844]]) {
      await page.setViewportSize({ width: w, height: h });
      await sleep(1500);
      const plot = await mapLayout(page, 'garden-plant');
      const anyBtn = plot.btn ?? (await mapLayout(page, 'garden-water')).btn;
      const n2 = await shot(page, `gb-plot-${w}x${h}`);
      check(`GB-2 ${w}x${h} a plot sheet (plot 2, by its cell): the map with the open plot outlined, every cell uncovered; its action button uncovered and above the fold`, plot.cells.length === 6 && plot.cells.find((c) => c.open)?.id === 'garden_plot_2' && plot.cells.every((c) => c.shown && c.hit) && (!anyBtn || (anyBtn.shown && anyBtn.hit && anyBtn.inSheet)), `title "${await sheetTitle(page)}"; open ${plot.cells.filter((c) => c.open).map((c) => c.id).join(',')}; cells ${cellsLine(plot)}; button ${anyBtn ? `${R(anyBtn.box)} hit ${anyBtn.hit}` : 'none (no packet: nothing to plant)'}; ${n2}`);
    }
  } catch (e) {
    check('GB-x the map checks ran', false, e.message.slice(0, 300));
  } finally {
    await ctx.close();
  }
  check('GB-3 zero console errors', errors.length === 0, errors.slice(0, 4).join(' | ') || 'none');
}

// ---------------------------------------------------------------------------------------------------------------
async function alChecks(browser) {
  await serve({ WEATHER_FORCE: '', WEATHER_FORCE_COVER: '', WEATHER_SEED: 'qa12-phone', SEASON_PHASE_FORCE: 'deep_winter' });
  const errors = [];
  for (const [w, h] of [[390, 844], [844, 390]]) {
    const { ctx, page } = await phonePage(browser, w, h, { scripts: [LOW, SEEN], label: `al-${w}x${h}`, errors });
    await waitSnap(page, ready, `${w}x${h} ready`, 120_000);
    await page.locator('[data-testid=nav-gazette]').first().tap();
    await page.waitForSelector('[data-testid=panel-gazette]', { timeout: 15_000 });
    await page.locator('[data-testid=panel-gazette] [role=radio]', { hasText: 'Almanac' }).tap();
    await page.waitForSelector('[data-testid=almanac-day], [data-testid=almanac-off]', { timeout: 20_000 });
    await sleep(800);
    const st = await page.evaluate(() => {
      const box = (el) => {
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.left), y: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) };
      };
      const ok = (el) => {
        const q = box(el);
        const t = document.elementFromPoint((q.x + q.r) / 2, (q.y + q.b) / 2);
        return q.x >= 0 && q.r <= innerWidth && q.y >= 0 && q.b <= innerHeight && !!t && (t === el || el.contains(t));
      };
      const tabs = [...document.querySelectorAll('[data-testid=panel-gazette] [role=radio]')].map((e) => ({ t: e.textContent.trim(), ok: ok(e) }));
      // A day cell below the sheet's fold is scrolled into view first (the sheet scrolls; e2e:almanac check 4 does the same).
      const days = [...document.querySelectorAll('[data-testid=almanac-day]')].map((e) => (e.scrollIntoView({ block: 'nearest' }), e)).map((e) => ({ date: e.getAttribute('data-date'), ok: ok(e), w: Math.round(e.getBoundingClientRect().width), font: Math.min(...[...e.querySelectorAll('*')].map((c) => parseFloat(getComputedStyle(c).fontSize)).filter((v) => v > 0)) }));
      return { tabs, days, since: document.querySelector('[data-testid=almanac-since]')?.textContent ?? null, text: document.querySelector('[data-testid=almanac]')?.innerText.replace(/\s+/g, ' ').slice(0, 200) };
    });
    const name = await shot(page, `al-almanac-${w}x${h}`);
    check(`AL-1 ${w}x${h} the Gazette's four tabs and the Almanac's day row on screen, uncovered, text ≥ 9 px; the "starts on" line on a young world`, st.tabs.length === 4 && st.tabs.every((t) => t.ok) && st.days.length >= 1 && st.days.every((d) => d.ok && d.font >= 9 && d.w >= 28) && /starts on/.test(st.since ?? ''), `tabs ${st.tabs.map((t) => `${t.t}${t.ok ? '' : ' (covered/off)'}`).join(' / ')}; days ${st.days.map((d) => `${d.date} ${d.w}px font ${d.font}${d.ok ? '' : ' COVERED'}`).join(', ')}; since "${st.since}"; ${name}`);
    await ctx.close();
  }
  check('AL-2 zero console errors', errors.length === 0, errors.slice(0, 4).join(' | ') || 'none');
}

// ---------------------------------------------------------------------------------------------------------------
async function wbChecks(browser) {
  await serve({ SEASON_PHASE_FORCE: 'deep_winter' });
  const errors = [];
  const rows = {};
  for (const tier of ['phone', 'safe']) {
    for (const [look, q] of [['default', ''], ['frost', '&winterBeds=frost'], ['mulch', '&winterBeds=mulch'], ['junk', '&winterBeds=snow']]) {
      const { ctx, page } = await phonePage(browser, 390, 844, { scripts: [LOW, SEEN, GL_WATCH, tierScript(tier)], url: `/?autojoin=1&gfx=test${q}`, label: `wb-${tier}-${look}`, errors });
      const s = await waitSnap(page, (x) => ready(x) && x.seasonLook?.town?.stage === 'bare' && !x.seasonLook.town.pending, `${tier} ${look} town bare`, 120_000).catch(() => null);
      if (look === 'default' || look === 'frost') await untilNoon();
      await sleep(3000);
      const x = await snap(page);
      const gl = await page.evaluate(() => window.__qaGl);
      const name = look === 'default' || look === 'frost' ? await shot(page, `wb-${look}-town-deep-winter-${tier}-390x844`) : '';
      const colours = x?.seasonLook?.town?.chunks ? Object.values(x.seasonLook.town.chunks).map((c) => c.colour).join() : null;
      rows[`${tier}-${look}`] = { colours, programs: x?.buildRender?.programs, calls: x?.buildRender?.frame?.calls };
      check(`WB-1 ${tier} ${look}: one WebGL context, no loss, town bare, tier ${tier}`, !!s && gl.contexts === 1 && gl.lost === 0 && x.gfx?.tier === tier, `contexts ${gl.contexts}, lost ${gl.lost}, tier ${x?.gfx?.tier}, stage ${x?.seasonLook?.town?.stage}, programs ${x?.buildRender?.programs}, calls ${x?.buildRender?.frame?.calls} (here: ${x?.local?.x?.toFixed(1)}, ${x?.local?.z?.toFixed(1)}) ${name}`);
      await ctx.close();
    }
    const r = (k) => rows[`${tier}-${k}`];
    check(`WB-2 ${tier}: the frost town's colours differ from the default; ?winterBeds=mulch and a junk value equal the default (the default stays mulch)`, !!r('default').colours && r('frost').colours !== r('default').colours && r('mulch').colours === r('default').colours && r('junk').colours === r('default').colours, `frost ${r('frost').colours === r('default').colours ? 'same' : 'differs'}; mulch ${r('mulch').colours === r('default').colours ? 'same' : 'differs'}; junk ${r('junk').colours === r('default').colours ? 'same' : 'differs'}; programs default/frost ${r('default').programs}/${r('frost').programs} (each page spawns at its own spot: perf --winter-beds compares from one view)`);
  }
  check('WB-3 zero console errors', errors.length === 0, errors.slice(0, 4).join(' | ') || 'none');
}

const t0 = Date.now();
const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, suite: 'qa-phone-12' });
try {
  log(`port ${PORT}; shots ${SHOTS}; load ${load()}; build ${readFileSync(path.join(ROOT, 'client/dist/build-id.txt'), 'utf8').trim()}`);
  if (want('pl')) await plChecks(browser);
  if (want('gb')) await gbChecks(browser);
  if (want('al')) await alChecks(browser);
  if (want('wb')) await wbChecks(browser);
} catch (err) {
  check('script', false, String(err?.stack ?? err).slice(0, 600));
} finally {
  await browser.close().catch(() => undefined);
  if (server) await server.stop();
}
const fails = results.filter((r) => r.tag === 'FAIL');
log(`${results.length} checks, ${fails.length} FAIL in ${((Date.now() - t0) / 1000).toFixed(0)} s; load ${load()}`);
process.exit(fails.length ? 1 : 0);
