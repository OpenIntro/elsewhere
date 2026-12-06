#!/usr/bin/env node
/**
 * Brief QL (cycle 08): four leftovers, end to end against the REAL production build.
 *
 *   npm run build && npm run e2e:leftovers
 *
 * Own production server (scripts/lib/server.mjs; port $LEFTOVERS_PORT or 2708, fresh temp DATA_DIR,
 * BUILD_RANGE=400 so the staging client can place without walking). Client A: desktop 1440x900 (mouse +
 * keyboard). Client B: Pixel 7 emulation (touch; graphics tier `phone`). The intro check uses fresh
 * pages of each kind without a session. Low graphics (headless WebGL is software-rendered).
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. Intro, desktop and Pixel 7: a tap / click at the spot where "Log in" will appear, made during the
 *     title (the skip tap) and again exactly as the choices appear by themselves (the 2.6 s timer): the
 *     choices show and no credentials form opens; a deliberate tap there afterwards still opens "Log in"
 *  2. Desktop: a click on the Café roof from the square → A stops outside the Café door (server position
 *     within 1.2 m of the door's outside point, never inside), the door prompt shows; a click on open
 *     ground just past the roof's far eave walks there
 *  3. Pixel 7: a tap on a built roofed hut's roof (staged with B's own token) → B stops outside its
 *     doorway; a tap through the doorway into the hut still walks in
 *  4. Pixel 7 (tier phone): B opens its own card, A's card and Edit character, tries three looks and
 *     cancels: `snapshot().contexts` is ['world'] throughout, the renderer's program count is unchanged,
 *     the cards show the flat portrait (no reason line, no "Try 3D again"), B's character in the world wore
 *     each look and is back to the saved look after Cancel. Desktop (A): the 3D preview canvases still
 *     mount on a card and in Edit character
 *  5. House 4: A stands in the back-garden pocket (walked in with the keys) and taps the gravel path: the
 *     route is exact and A gets there (before Brief QL the route resolved to a spot inside the pocket);
 *     zero console / page errors on every page
 *  6. Phone landscape (863x360, 844x390; QL follow-up): joystick, action button, jump button, every camera
 *     button, the build strip, the in-world Edit character's ↺ ↻ and the bottom nav overlap nothing and each
 *     is what elementFromPoint hits at its centre; the jump button keeps its slot 12 px left of the action
 *     button; the portrait layout does not move
 *
 * Screenshots (LEFTOVERS_SHOTS, default docs/screenshots/leftovers; 0 = none): Edit character on Pixel 7
 * (the in-world preview), the player card on Pixel 7 (flat portrait), the roof-tap stop outside the Café.
 * Env: LEFTOVERS_PORT, LEFTOVERS_DATA_DIR, LEFTOVERS_CLIENT_DIST (serve another client build),
 * LEFTOVERS_SHOTS, LEFTOVERS_VERBOSE=1, E2E_RESULT.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { BUILDINGS, CLOTHING_COLORS, CONFIG, INTERACTABLES, INTERIORS, interiorAt, rotateOffset, terrainHeight } from '@elsewhere/shared';
import { assert, cameraSettled, hopToward, keyboardRoute, keyboardWalk, onCanvas, press, query, sleep, snap, tapOrClick, waitSnap, zoomOut } from './lib/browser.mjs';
import { closePanel, hop } from './lib/phone.mjs';
import { createServer } from './lib/server.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { builderClient } from './lib/seed.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.LEFTOVERS_PORT ?? 2708);
const SHOTS = shotsDir(process.env.LEFTOVERS_SHOTS, 'docs/screenshots/leftovers', ROOT);
const env = {
  BUILD_RANGE: '400',
  // Cycle 08 QA: a slow world day. On the default 48-minute day a fresh world starts at 07:12 and the morning
  // light keeps changing while check 4 reads the character's torso colour (a 10-11 RGB "noise" between two reads
  // 0.7 s apart, so the bar for a worn look rose to ~26 and similar drafts read as unchanged).
  DAY_LENGTH_MINUTES: '480',
  ...(process.env.LEFTOVERS_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.LEFTOVERS_CLIENT_DIST) } : {}),
};
const server = createServer({
  port: PORT,
  env,
  label: 'leftovers',
  verbose: !!process.env.LEFTOVERS_VERBOSE,
  tmpPrefix: 'elsewhere-leftovers-',
  ...(process.env.LEFTOVERS_DATA_DIR ? { dataDir: process.env.LEFTOVERS_DATA_DIR } : {}),
});
const BASE = server.url;
const T = 120_000;

const log = (...x) => console.log('[leftovers]', ...x);
const pageErrors = [];
const out = resultFile('leftovers', () => pageErrors);
const results = [];
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  out.add(name, ok, detail);
  console.log(`[leftovers] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}
const ONLY = process.env.LEFTOVERS_ONLY ? new Set(process.env.LEFTOVERS_ONLY.split(',')) : null;
let stage = '';
const step = (x) => {
  stage = x;
  if (process.env.LEFTOVERS_VERBOSE) log(x);
};
async function check(name, fn) {
  stage = '';
  if (ONLY && !ONLY.has(name.split('.')[0])) return;
  const t0 = Date.now();
  try {
    const detail = await fn();
    record(name, true, `${detail ?? ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`.trim());
  } catch (err) {
    const at = err instanceof TypeError ? ` ${(err.stack ?? '').split('\n').find((l) => l.includes('e2e-leftovers')) ?? ''}` : '';
    if (process.env.LEFTOVERS_FAIL_SHOTS)
      for (const [n, pg] of [
        ['a', a],
        ['b', b],
      ])
        if (pg) await pg.screenshot({ path: path.join(process.env.LEFTOVERS_FAIL_SHOTS, `fail-${name.split('.')[0]}-${n}.png`) }).catch(() => undefined);
    record(name, false, `${stage ? `[${stage}] ` : ''}${String(err?.message ?? err)}${at}`);
  }
}
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label} pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && pageErrors.push(`${label} console.error: ${m.text()}`));
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page
    .screenshot({
      path: path.join(SHOTS, `${name}.jpg`),
      type: 'jpeg',
      quality: 82,
    })
    .catch((e) => log('screenshot failed', name, e.message));
}

const ready = (s) => s?.local?.ready && s.build?.synced && s.navReady;
const serverPos = (s) => s.players.find((p) => p.id === s.sessionId);
const stopped = (s) => !s.motion?.path && s.local.speed < 0.05;
/** Stopped, and the server's position has caught up with the local one (a loaded machine lags). */
const settled = async (page) => {
  await sleep(400);
  await waitSnap(page, (s) => stopped(s) && serverPos(s) && dist(serverPos(s), s.local) < 0.15, 'stopped (server caught up)', 20_000).catch(() => undefined);
};
const fmt = (p) => (p ? `(${p.x.toFixed(2)}, ${p.z.toFixed(2)})` : '(-)');
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// ---------------------------------------------------------------------------
// A tiny PNG decoder (8-bit RGB / RGBA, not interlaced: what Chromium writes) for colour sampling.
// ---------------------------------------------------------------------------
function decodePng(buf) {
  let pos = 8;
  let w = 0;
  let h = 0;
  let ct = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      ct = data[9];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  const bpp = ct === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * bpp;
  const px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[y * stride + x - bpp] : 0;
      const b = y ? px[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y ? px[(y - 1) * stride + x - bpp] : 0;
      let v = row[x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[y * stride + x] = v & 255;
    }
  }
  return { w, h, bpp, px };
}
/** The local character on screen: a PNG of the box from its feet to above its head (CSS px). */
async function charShot(page) {
  await cameraSettled(page, 8_000);
  const s = await snap(page);
  const y0 = s.motion?.y ?? terrainHeight(s.local.x, s.local.z);
  const feet = await query(page, 'worldToScreen', s.local.x, s.local.z, y0);
  const head = await query(page, 'worldToScreen', s.local.x, s.local.z, y0 + 1.7);
  assert(feet && head, 'no screen point for the character');
  const h = Math.max(12, Math.round(feet.y - head.y));
  const w = Math.max(10, Math.round(h * 0.6));
  return decodePng(await page.screenshot({ clip: { x: Math.round(feet.x - w / 2), y: Math.round(head.y), width: w, height: h }, scale: 'css', type: 'png' }));
}
/** Mean colour of a shot's torso band (the shirt: below the big head, above the legs; the middle half of the width). */
function bandColour(img) {
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = Math.floor(img.h * 0.5); y < Math.floor(img.h * 0.85); y++)
    for (let x = Math.floor(img.w * 0.25); x < Math.floor(img.w * 0.75); x++, n++) for (let k = 0; k < 3; k++) sum[k] += img.px[(y * img.w + x) * img.bpp + k];
  return sum.map((v) => v / Math.max(1, n));
}
/** The character's torso colour: the band mean of `n` shots ~0.3 s apart, averaged (the idle sway at a few fps). */
async function torso(page, n = 3) {
  const acc = [0, 0, 0];
  for (let k = 0; k < n; k++) {
    if (k) await sleep(300);
    bandColour(await charShot(page)).forEach((v, i) => (acc[i] += v / n));
  }
  return acc;
}
/** How far apart two torso colours are (RGB distance). */
const changed = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
const mean3 = (cs) => [0, 1, 2].map((k) => cs.reduce((t, c) => t + c[k], 0) / cs.length);
/**
 * Cycle 11 (Brief ST; cycle 10 QA: check 4 failed in 2 of 3 runs at load 3-4 on small torso deltas with a noise
 * of 6-8). Diagnosis from per-shot captures in an instrumented copy of this check (the band's colour, the
 * character's position, the camera's focus and zoom, the frame rate and the look's `shown` count logged for every
 * shot, plus the crop and a wider crop saved; the machine was at load 12-14, not 3-4, and that run was green):
 * with the camera, the character and the look all unchanged, single shots of one state differ by up to 13 RGB —
 * the idle animation turns the head and swings the arms across the band (seen in the crops), so one 3-shot mean
 * against another (the old noise: ONE such pair) is a single draw of a spread that varies widely, and a read
 * taken while the look or the camera was still changing (a frame mid-update at a few frames a second) is not
 * told apart from a settled one. No product defect seen: in every captured shot the character wore the look the
 * sheet showed (three drafts at Δ 90-142 from the one before, against a bar of 17).
 * So the noise is measured from repeated reads of ONE state: six single shots, every split of them into two
 * 3-shot means (10 splits), the largest distance — the most two reads of an unchanged look can differ by here.
 */
async function torsoNoise(page) {
  const shots = [];
  for (let k = 0; k < 6; k++) {
    if (k) await sleep(300);
    shots.push(bandColour(await charShot(page)));
  }
  // Each split once: the triple holding shot 0 (with shots j and l) against the other three.
  let noise = 0;
  for (let j = 1; j < 6; j++)
    for (let l = j + 1; l < 6; l++) {
      const one = [0, j, l];
      const other = [1, 2, 3, 4, 5].filter((x) => x !== j && x !== l);
      noise = Math.max(noise, changed(mean3(one.map((x) => shots[x])), mean3(other.map((x) => shots[x]))));
    }
  return { colour: mean3(shots), noise, shots };
}
/** A settled read of one state: 3-shot means one after another until two in a row agree within `tol` (a read of a
 *  frame mid-update is not repeated by the next one); the later of the two, and how many reads it took. */
async function steadyTorso(page, tol, tries = 5) {
  let prev = await torso(page);
  for (let n = 2; n <= tries; n++) {
    const c = await torso(page);
    if (changed(c, prev) <= tol) return { c, reads: n };
    prev = c;
  }
  return { c: prev, reads: tries, unsettled: true };
}
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

// ---------------------------------------------------------------------------
// Scene
// ---------------------------------------------------------------------------
/** Check 6: the fountain (the action button shows beside it). */
const FOUNTAIN = INTERACTABLES.find((i) => i.id === 'fountain').position;
/** Check 6: the touch controls' rects by group, each with whether elementFromPoint at its centre is inside it. */
async function controlRects(page) {
  return page.evaluate(() => {
    const groups = {
      joystick: '[data-testid=joystick]',
      action: '[data-testid=touch-action]',
      jump: '[data-testid=touch-jump]',
      camera: '[data-testid=camera-buttons] > button',
      nav: 'nav.nav',
      buildStrip: '[data-testid=build-dock] > *',
      turn: '[data-testid=customize-turn-left], [data-testid=customize-turn-right]',
    };
    const out = {};
    for (const [k, sel] of Object.entries(groups)) {
      out[k] = [...document.querySelectorAll(sel)]
        .map((el) => {
          const b = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          if (b.width < 1 || b.height < 1 || cs.display === 'none' || cs.visibility === 'hidden') return null;
          const hitEl = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2);
          const r = { x: Math.round(b.left * 10) / 10, y: Math.round(b.top * 10) / 10, r: Math.round(b.right * 10) / 10, b: Math.round(b.bottom * 10) / 10 };
          const name = el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? String(el.className);
          const hitWhat = hitEl ? `${hitEl.tagName.toLowerCase()}[${hitEl.getAttribute('data-testid') ?? hitEl.getAttribute('aria-label') ?? ''}]` : null;
          return { r, hit: !!hitEl && el.contains(hitEl), hitWhat, name };
        })
        .filter(Boolean);
    }
    return out;
  });
}
const box = (r) => `${r.x},${r.y}–${r.r},${r.b}`;
/** Check 6: no two controls of different groups overlap, and each is what a tap at its centre hits. */
function assertApart(label, L, keys) {
  const all = keys.flatMap((k) => (L[k] ?? []).map((c) => ({ ...c, k })));
  const bad = [];
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++) {
      const p = all[i];
      const q = all[j];
      if (p.k === q.k) continue;
      const ox = Math.min(p.r.r, q.r.r) - Math.max(p.r.x, q.r.x);
      const oy = Math.min(p.r.b, q.r.b) - Math.max(p.r.y, q.r.y);
      if (ox > 0 && oy > 0) bad.push(`${p.k} ${p.name} ${box(p.r)} × ${q.k} ${q.name} ${box(q.r)} (${ox.toFixed(0)} x ${oy.toFixed(0)} px)`);
    }
  assert(!bad.length, `${label}: overlaps ${bad.join('; ')}`);
  const missed = all.filter((c) => !c.hit).map((c) => `${c.k} ${c.name} ${box(c.r)} → ${c.hitWhat}`);
  assert(!missed.length, `${label}: elementFromPoint at the centre is not the control: ${missed.join('; ')}`);
}
const CAFE = BUILDINGS.find((b) => b.id === 'cafe');
const CAFE_DOOR = INTERIORS.find((i) => i.buildingId === 'cafe').doors[0];
/** The Café's roof as the renderer draws it (client/src/player/picking.ts TOWN_ROOFS.cafe): ridge along local X. */
const CAFE_ROOF = { rise: 2.4, overhang: 0.55 };
function cafeRoofPoint(lx, lz) {
  const hd = CAFE.depth / 2 + CAFE_ROOF.overhang;
  const o = rotateOffset({ x: lx, z: lz }, CAFE.yaw);
  return {
    x: CAFE.position.x + o.x,
    z: CAFE.position.z + o.z,
    y: terrainHeight(CAFE.position.x, CAFE.position.z) + CAFE.height + CAFE_ROOF.rise * (1 - Math.abs(lz) / hd) - 0.05,
  };
}
/** The built hut (B's): 4 x 4 m, doorway on the south side at x -19, one gable house roof. */
const HUT = { x0: -20, z0: -1, x1: -16, z1: 3 };
const HUT_PIECES = [
  { kind: 'wall', x: -19, z: -1, rot: 0 },
  { kind: 'wall', x: -17, z: -1, rot: 0 },
  { kind: 'doorway', x: -19, z: 3, rot: 0 },
  { kind: 'wall_window', x: -17, z: 3, rot: 0 },
  { kind: 'wall', x: -20, z: 0, rot: 1 },
  { kind: 'wall', x: -20, z: 2, rot: 1 },
  { kind: 'wall', x: -16, z: 0, rot: 1 },
  { kind: 'wall', x: -16, z: 2, rot: 1 },
].map((w) => ({ ...w, level: 0, variant: 'cream' }));
const HUT_ROOF = {
  kind: 'house_roof',
  x: -18,
  z: 1,
  rot: 0,
  level: 1,
  variant: 'clay',
  params: { w: 4, d: 4, style: 'gable', pitch: 1 },
};
const HUT_DOOR_OUT = { x: -19, z: 3 + 0.8 };
const inHut = (p, m = 0) => p.x > HUT.x0 + m && p.x < HUT.x1 - m && p.z > HUT.z0 + m && p.z < HUT.z1 - m;
/** House 4's back-garden pocket (client/test/house4Pocket.test.ts) and the garden it opens onto. */
const POCKET = { x: -44.22, z: 29.2 };
const POCKET_IN = { x: -44.25, z: 29.45 };
const GRAVEL = { x: -38.9, z: 26 };

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
log(`data dir ${server.dataDir}; server ${BASE}`);
await server.start();
const browser = await launchBrowser(chromium, {
  args: SWIFTSHADER_ARGS,
  shots: SHOTS,
  suite: 'leftovers',
});
const LOW_GFX = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
const DESKTOP = { viewport: { width: 1440, height: 900 } };
const PIXEL = { ...devices['Pixel 7'] };
let a;
let b;

/** Check 1 on one device: the skip tap, then the timer path, then a deliberate tap. */
async function introOn(label, ctxOpts, touch) {
  const ctx = await browser.newContext(ctxOpts);
  await ctx.addInitScript(LOW_GFX);
  // Every pointer press, page-side (when it happened, on what).
  await ctx.addInitScript(() => {
    window.__qlDowns = [];
    window.__qlEv = [];
    window.addEventListener(
      'pointerdown',
      (e) =>
        window.__qlDowns.push({
          t: performance.now(),
          on: e.target?.closest?.('[data-testid]')?.getAttribute('data-testid') ?? '',
        }),
      true,
    );
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'keydown'])
      window.addEventListener(
        type,
        (e) => window.__qlEv.push(`${type}@${performance.now().toFixed(0)} d${e.detail ?? ''} ${e.target?.closest?.('[data-testid]')?.getAttribute('data-testid') ?? e.target?.tagName}`),
        true,
      );
  });
  // When the choices first appear (a MutationObserver from before the page's own scripts run), told to the
  // suite at once so the timer-path tap can follow within a few ms.
  let onShown = null;
  let onIntro = null;
  await ctx.exposeBinding('__qlOnChoices', (_src, what, t) => (what === 'intro' ? onIntro : onShown)?.(t));
  await ctx.addInitScript(() => {
    window.__qlShownAt = null;
    window.__qlIntroAt = null;
    const mo = new MutationObserver(() => {
      if (window.__qlIntroAt === null && document.querySelector('[data-testid=intro]')) {
        window.__qlIntroAt = performance.now();
        window.__qlOnChoices?.('intro', window.__qlIntroAt);
      }
      if (window.__qlShownAt !== null || !document.querySelector('[data-testid=auth-choice]')) return;
      window.__qlShownAt = performance.now();
      mo.disconnect();
      window.__qlOnChoices?.('choices', window.__qlShownAt);
    });
    mo.observe(document, { subtree: true, childList: true });
  });
  const page = await ctx.newPage();
  watch(page, `${label} intro`);
  const tap = (p) => (touch ? page.touchscreen.tap(p.x, p.y) : page.mouse.click(p.x, p.y));
  const step = () => page.getAttribute('[data-testid=onboarding]', 'data-step');
  const noForm = async () => !(await page.$('[data-testid=login-form]')) && !(await page.$('[data-testid=register-form]'));
  try {
    // Where "Log in" appears (once settled).
    await page.goto(BASE);
    await page.waitForSelector('[data-testid=choose-login]', { timeout: T });
    await sleep(1200);
    const box = await page.locator('[data-testid=choose-login]').boundingBox();
    assert(box, 'no Log in button');
    const spot = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

    // a) The skip tap, during the title.
    // (A loaded machine can be slow enough that the 2.6 s title is over before the tap: try again.)
    let during = false;
    for (let attempt = 0; attempt < 8 && !during; attempt++) {
      const intro = new Promise((resolve) => {
        onIntro = resolve;
        setTimeout(() => resolve(null), 60_000);
      });
      await page.reload({ waitUntil: 'commit' });
      const introAt = await intro;
      onIntro = null;
      if (introAt === null) continue;
      // A moment into the title (the wordmark animating), well before the 2.6 s timer.
      await sleep(400);
      if (await page.evaluate(() => window.__qlShownAt !== null)) continue;
      await tap(spot);
      const firstDown = await page.evaluate(() => window.__qlDowns[0] ?? null);
      during = !!firstDown && firstDown.on !== 'choose-login' && firstDown.on !== 'auth-choice' && firstDown.on !== 'enter-guest' && firstDown.on !== 'choose-register';
      if (!during) log(`${label}: the skip tap came after the title (${firstDown?.on ?? 'no press'}); retrying`);
    }
    assert(during, 'could not tap during the title');
    await sleep(1500);
    assert(await page.$('[data-testid=auth-choice]'), 'the skip tap did not show the choices');
    assert(await noForm(), `the skip tap opened a credentials form (step ${await step()})`);
    const skipStep = await step();

    // b) The timer path: the tap lands exactly as the choices appear by themselves.
    let delta = null;
    for (let attempt = 0; attempt < 10 && delta === null; attempt++) {
      // The mouse already over the spot (hovering does not skip), so the press is one input event.
      if (!touch) await page.mouse.move(spot.x, spot.y);
      const shown = new Promise((resolve) => {
        onShown = resolve;
        setTimeout(() => resolve(null), 60_000);
      });
      await page.reload({ waitUntil: 'commit' });
      const shownAt = await shown;
      onShown = null;
      if (shownAt === null) {
        log(`${label}: the choices never appeared; retrying`);
        continue;
      }
      if (touch) await page.touchscreen.tap(spot.x, spot.y);
      else {
        await page.mouse.down();
        await page.mouse.up();
      }
      const down = await page.evaluate((t0) => window.__qlDowns.find((d) => d.t >= t0 - 1) ?? null, shownAt);
      if (down && down.t - shownAt < 350) delta = { ms: down.t - shownAt, on: down.on };
      else log(`${label}: timer-path tap came ${down ? (down.t - shownAt).toFixed(0) : '?'} ms after the choices; retrying`);
    }
    assert(delta, 'could not tap within 350 ms of the choices appearing');
    await sleep(1500);
    assert(
      await page.$('[data-testid=auth-choice]'),
      `choices gone after the timer-path tap (step ${await step()}, ${delta.ms.toFixed(0)} ms, on ${delta.on}; events ${await page.evaluate(() => window.__qlEv.join(', '))})`,
    );
    assert(await noForm(), `the timer-path tap opened a credentials form (step ${await step()})`);

    // c) A deliberate tap on Log in, well after the choices appeared, still works.
    await tap(spot);
    await page.waitForSelector('[data-testid=login-form]', { timeout: 30_000 });
    return `${label}: skip tap → step ${skipStep}, no form; timer-path ${touch ? 'tap' : 'click'} ${delta.ms.toFixed(0)} ms after the choices appeared (on ${delta.on || 'the page'}) → no form; a tap at +1.5 s opens Log in`;
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

try {
  await check('1. Intro (desktop + Pixel 7): the skip tap and a tap as the choices appear never press "Log in"', async () => {
    const d = await introOn('desktop', DESKTOP, false);
    const p = await introOn('Pixel 7', PIXEL, true);
    return `${d}; ${p}`;
  });

  const ctxA = await browser.newContext(DESKTOP);
  const ctxB = await browser.newContext(PIXEL);
  for (const ctx of [ctxA, ctxB]) await ctx.addInitScript(LOW_GFX);
  a = await ctxA.newPage();
  b = await ctxB.newPage();
  b.__touch = true;
  watch(a, 'A(desktop)');
  watch(b, 'B(phone)');
  await a.goto(`${BASE}/?autojoin=1`);
  await b.goto(`${BASE}/?autojoin=1`);
  const sa0 = await waitSnap(a, ready, 'A ready', 240_000);
  const sb0 = await waitSnap(b, ready, 'B ready', 240_000);
  log(`A ${sa0.sessionId} at ${fmt(sa0.local)}; B ${sb0.sessionId} at ${fmt(sb0.local)}`);

  await check('2. Desktop: a click on the Café roof stops A outside its door with the door prompt; past the far eave walks there', async () => {
    await hopToward(a, { x: 17, z: -5.5 }, 1.5);
    // A point on the front slope of the Café roof, near the ridge (zoomed out a notch if none is on screen yet).
    let sp = null;
    let tried = [];
    for (let pass = 0; pass < 3 && !sp; pass++) {
      if (pass) await zoomOut(a, 1);
      await cameraSettled(a, 15_000);
      tried = [];
      for (const [lx, lz] of [
        [0, 1.2],
        [1.5, 1.6],
        [-1.5, 1.6],
        [0, 0.4],
        [2.5, 2],
        [0, -1.2],
        [1.5, -1.6],
      ]) {
        const rp = cafeRoofPoint(lx, lz);
        const p = await query(a, 'worldToScreen', rp.x, rp.z, rp.y);
        const on = p && (await onCanvas(a, p.x, p.y));
        const r = p && (await query(a, 'roofFromScreen', p.x, p.y));
        const pk = p && (await query(a, 'pick', p.x, p.y, 'mouse'));
        tried.push(`${lx},${lz}→${p ? `${p.x.toFixed(0)},${p.y.toFixed(0)}` : '-'} on${on ? 1 : 0} roof ${r ? r.id : '-'} pick ${pk ? pk.id : '-'}`);
        if (!on) continue;
        if (r?.kind === 'town' && r.id === 'cafe' && !pk) {
          sp = p;
          break;
        }
      }
    }
    assert(sp, `no screen point on the Café roof that resolves to the Café (A at ${fmt((await snap(a)).local)}): ${tried.join('; ')}`);
    const ground = await query(a, 'groundFromScreen', sp.x, sp.y);
    await a.mouse.click(sp.x, sp.y);
    const track = [];
    const t0 = Date.now();
    await sleep(400);
    let s;
    for (;;) {
      s = await snap(a);
      track.push({ ...serverPos(s) });
      if (stopped(s) && Date.now() - t0 > 1500) break;
      assert(Date.now() - t0 < 90_000, 'walk did not end');
      await sleep(200);
    }
    await settled(a);
    s = await snap(a);
    const at = serverPos(s);
    const d = dist(at, CAFE_DOOR.outside);
    assert(d <= 1.2, `stopped ${d.toFixed(2)} m from the Café door's outside point ${fmt(CAFE_DOOR.outside)} (at ${fmt(at)})`);
    const inside = track.filter((p) => interiorAt(p, -0.05)?.id === 'cafe');
    assert(!inside.length, `went inside the Café (${inside.length} samples, e.g. ${fmt(inside[0])})`);
    const targetId = s.target?.id;
    assert(s.target?.id === CAFE.doorId, `target ${JSON.stringify(s.target)}, expected ${CAFE.doorId}`);
    await a.waitForSelector('[data-testid=interact-prompt]', {
      timeout: 20_000,
    });
    const prompt = (await a.textContent('[data-testid=interact-prompt]'))?.replace(/\s+/g, ' ').trim();
    const door = {
      x: CAFE_DOOR.position.x - at.x,
      z: CAFE_DOOR.position.z - at.z,
    };
    const facing = (door.x * Math.sin(s.local.rot) + door.z * Math.cos(s.local.rot)) / Math.hypot(door.x, door.z);
    await shot(a, 'roof-tap-cafe-desktop');

    // Open ground just past the far eave (along the view, beyond where the roof hides the ground).
    let far = null;
    let fsp = null;
    // The view turned round (the far eave is then the Café's front, a short walk from its door; behind the
    // Café the way round is long) and zoomed out so the ground beyond the roof is on screen.
    await press(a, '[data-testid=cam-rotate-right]');
    await sleep(300);
    await press(a, '[data-testid=cam-rotate-right]');
    await zoomOut(a, 3);
    await cameraSettled(a, 15_000);
    const yaw = (await snap(a)).view.yaw;
    const away = { x: -Math.sin(yaw), z: -Math.cos(yaw) };
    for (let k = 7; k <= 16 && !far; k += 0.5) {
      for (const side of [0, 1.5, -1.5, 3, -3, 4.5, -4.5]) {
        const g = {
          x: CAFE.position.x + away.x * k - away.z * side,
          z: CAFE.position.z + away.z * k + away.x * side,
        };
        if (!(await query(a, 'isWalkable', g.x, g.z))) continue;
        const p = await query(a, 'worldToScreen', g.x, g.z);
        if (!p || p.x < 40 || p.y < 40 || p.x > 1400 || p.y > 860 || !(await onCanvas(a, p.x, p.y))) continue;
        if (await query(a, 'roofFromScreen', p.x, p.y)) continue;
        if (await query(a, 'pick', p.x, p.y, 'mouse')) continue;
        const gg = await query(a, 'storeyFromScreen', p.x, p.y);
        if (!gg || dist(gg, g) > 0.3) continue;
        // Just past the eave: a little nearer along the view is still the roof.
        const q = await query(a, 'worldToScreen', g.x - away.x * 1.5, g.z - away.z * 1.5);
        if (!q || !(await query(a, 'roofFromScreen', q.x, q.y))) continue;
        far = g;
        fsp = p;
        break;
      }
    }
    assert(far, 'no visible walkable ground just past the far eave');
    // Aim again once the camera is still, and check the route the click made heads there. The way round the
    // Café is long: on a loaded machine (a few fps) LocalPlayer's stuck check can end the walk early, and a
    // player would click again — up to 6 clicks, each counted.
    let routed = null;
    let clicks = 0;
    let at2 = null;
    const track2 = [];
    for (let attempt = 0; attempt < 10 && clicks < 6; attempt++) {
      await cameraSettled(a, 15_000);
      fsp = await query(a, 'worldToScreen', far.x, far.z);
      const gg = fsp && (await query(a, 'storeyFromScreen', fsp.x, fsp.y));
      if (!gg || dist(gg, far) > 0.3 || !(await onCanvas(a, fsp.x, fsp.y)) || (await query(a, 'roofFromScreen', fsp.x, fsp.y)) || (await query(a, 'pick', fsp.x, fsp.y, 'mouse'))) {
        await sleep(500);
        continue;
      }
      await a.mouse.click(fsp.x, fsp.y);
      clicks++;
      const r = await waitSnap(a, (q) => q.motion?.path, 'a route past the eave', 20_000).catch(() => null);
      if (!r || dist(r.motion.path.goal, far) > 0.5) {
        // A short walk can be over before the first look (a loaded machine): where did it end?
        await settled(a);
        at2 = serverPos(await snap(a));
        if (routed && dist(at2, far) <= 1.0) break;
        log(`far-eave click routed to ${r ? fmt(r.motion.path.goal) : 'nothing'} (A at ${fmt(at2)}); again`);
        continue;
      }
      routed = r.motion.path;
      const t1 = Date.now();
      await sleep(400);
      for (;;) {
        s = await snap(a);
        track2.push({ ...serverPos(s) });
        if (stopped(s) && Date.now() - t1 > 1500) break;
        assert(Date.now() - t1 < 180_000, 'second walk did not end');
        await sleep(200);
      }
      await settled(a);
      at2 = serverPos(await snap(a));
      if (dist(at2, far) <= 1.0) break;
      log(`far-eave walk ended ${dist(at2, far).toFixed(2)} m short at ${fmt(at2)}; clicking again`);
    }
    assert(routed, 'a click past the far eave did not route there');
    assert(at2 && dist(at2, far) <= 1.0, `past the eave: stopped ${at2 ? dist(at2, far).toFixed(2) : '?'} m from ${fmt(far)} (at ${fmt(at2)}) after ${clicks} clicks`);
    assert(!track2.some((p) => interiorAt(p, -0.05)?.id === 'cafe'), 'walked through the Café');
    return `roof click (ground under it ${ground ? fmt(ground) : '-'}) → stopped at ${fmt(at)}, ${d.toFixed(2)} m from the door's outside point, never inside (${track.length} samples); target ${targetId}, prompt "${prompt}", facing the door ${facing.toFixed(2)}; far-eave ground ${fmt(far)} (route exact ${routed.exact}) → stopped ${dist(at2, far).toFixed(2)} m from it (${clicks} click${clicks > 1 ? 's' : ''})`;
  });

  await check('3. Pixel 7: a tap on a built hut’s roof stops B outside its doorway; a tap through the doorway walks in', async () => {
    const tokenB = await b.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
    assert(tokenB, 'no session token for B');
    const h = await builderClient(BASE, { token: tokenB });
    try {
      for (const p of [...HUT_PIECES, HUT_ROOF]) {
        let r = await h.place(p);
        for (let i = 0; i < 10 && !r.ok && r.reason === 'rate_limited'; i++) {
          await sleep(800);
          r = await h.place(p);
        }
        assert(r.ok, `${p.kind}@${p.x},${p.z}: ${r.reason} ${r.message ?? ''}`);
      }
    } finally {
      await h.leave();
    }
    const sb = await waitSnap(b, (s) => s.build.pieces.some((p) => p.kind === 'house_roof' && p.x === HUT_ROOF.x && p.z === HUT_ROOF.z), 'B has the hut', 30_000);
    const roof = sb.build.pieces.find((p) => p.kind === 'house_roof' && p.x === HUT_ROOF.x && p.z === HUT_ROOF.z);
    await hop(b, { x: -17.5, z: 7 }, 1.2);
    let sp = null;
    const tried = [];
    for (let pass = 0; pass < 2 && !sp; pass++) {
      await cameraSettled(b, 15_000);
      const pts = pass
        ? []
        : [
            [-18, 1],
            [-18, 1.6],
            [-17.4, 0.6],
            [-18.6, 1.4],
          ].map(([x, z]) => [x, z, 0.9]);
      if (pass) for (let x = -19.6; x <= -16.4; x += 0.8) for (let z = -0.6; z <= 2.6; z += 0.8) for (const dy of [0.5, 1.0]) pts.push([x, z, dy]);
      for (const [x, z, dy] of pts) {
        const p = await query(b, 'worldToScreen', x, z, roof.y + dy);
        const on = p && (await onCanvas(b, p.x, p.y));
        const r = on && (await query(b, 'roofFromScreen', p.x, p.y));
        const pk = on && (await query(b, 'pick', p.x, p.y, 'touch'));
        if (tried.length < 6)
          tried.push(`${x.toFixed(1)},${z.toFixed(1)}+${dy}→${p ? `${p.x.toFixed(0)},${p.y.toFixed(0)}` : '-'} on${on ? 1 : 0} roof ${r ? `${r.kind}:${r.id}` : '-'} pick ${pk?.id ?? '-'}`);
        if (r?.kind === 'built' && r.id === roof.id && !pk) {
          sp = p;
          break;
        }
      }
    }
    assert(sp, `no screen point on the hut roof that resolves to it (B at ${fmt((await snap(b)).local)}; roof ${roof.id} y ${roof.y}): ${tried.join('; ')}`);
    await b.touchscreen.tap(sp.x, sp.y);
    const t0 = Date.now();
    const track = [];
    await sleep(400);
    let s;
    for (;;) {
      s = await snap(b);
      track.push({ ...serverPos(s) });
      if (stopped(s) && Date.now() - t0 > 1500) break;
      assert(Date.now() - t0 < 90_000, 'walk did not end');
      await sleep(200);
    }
    await settled(b);
    const at = serverPos(await snap(b));
    assert(dist(at, HUT_DOOR_OUT) <= 1.0, `stopped ${dist(at, HUT_DOOR_OUT).toFixed(2)} m from the doorway's outside point ${fmt(HUT_DOOR_OUT)} (at ${fmt(at)})`);
    assert(!inHut(at), `stopped inside the hut at ${fmt(at)}`);
    assert(!track.some((p) => inHut(p, 0.15)), 'walked into the hut');

    // Through the doorway: the floor just inside it, seen through the opening.
    await cameraSettled(b);
    let ip = null;
    let goal = null;
    for (const [x, z] of [
      [-19, 2.2],
      [-19.2, 2.4],
      [-18.8, 2.4],
      [-19, 1.8],
      [-19.3, 2.0],
      [-18.7, 1.9],
      [-19, 2.6],
    ]) {
      const p = await query(b, 'worldToScreen', x, z, roof.y - CONFIG.building.storeyHeight + 0.05);
      if (!p || !(await onCanvas(b, p.x, p.y))) continue;
      if (await query(b, 'roofFromScreen', p.x, p.y)) continue;
      if (await query(b, 'pick', p.x, p.y, 'touch')) continue;
      const st = await query(b, 'storeyFromScreen', p.x, p.y);
      if (st && inHut(st, 0.3)) {
        ip = p;
        goal = st;
        break;
      }
    }
    assert(ip, 'no screen point through the doorway that lands inside the hut');
    await b.touchscreen.tap(ip.x, ip.y);
    await sleep(600);
    await waitSnap(b, stopped, 'walk in ended', 60_000);
    await settled(b);
    const at2 = serverPos(await snap(b));
    assert(inHut(at2, 0.2), `a tap through the doorway left B at ${fmt(at2)}, not inside`);
    return `roof tap → stopped at ${fmt(at)}, ${dist(at, HUT_DOOR_OUT).toFixed(2)} m from the doorway's outside point, never inside; doorway tap (floor ${fmt(goal)}) → inside at ${fmt(at2)}`;
  });

  await check('4. Pixel 7 tier phone: cards and Edit character never open a second context; the in-world look; desktop keeps its 3D previews', async () => {
    await closePanel(b);
    // B walks out of the hut (its roof would hide B's character from the camera).
    await hop(b, { x: -17.5, z: 6.5 }, 1.2);
    const s0 = await snap(b);
    assert(s0.gfx?.tier === 'phone', `B's tier ${s0.gfx?.tier}, expected phone`);
    // Sample snapshot().contexts every 100 ms for the whole check.
    await b.evaluate(() => {
      window.__qlCtx = [];
      window.__qlCtxTimer = setInterval(() => window.__qlCtx.push(JSON.stringify(window.__ELSEWHERE__.snapshot().contexts)), 100);
    });
    // The world renderer's gl.info.programs (__ELSEWHERE_WORLD__.info() is a dev-build hook; buildRender reads the same renderer).
    const programs = async () => (await snap(b)).buildRender.programs;
    // Turn the view (quarter turns) so the camera sees B's front: from behind, B's hair hides the shirt.
    const off = (q) => Math.abs(Math.atan2(Math.sin(q.local.rot - q.view.yaw), Math.cos(q.local.rot - q.view.yaw)));
    const turnRight = async () => {
      const y = (await snap(b)).view.yaw;
      await press(b, '[data-testid=cam-rotate-right]');
      await waitSnap(b, (q) => Math.abs(q.view.yaw - y) > 0.5, 'the view turned', 30_000);
      await cameraSettled(b, 15_000);
    };
    await cameraSettled(b, 15_000);
    const offs = [off(await snap(b))];
    for (let k = 1; k < 4; k++) {
      await turnRight();
      offs.push(off(await snap(b)));
    }
    const best = offs.indexOf(Math.min(...offs));
    for (let k = 0; k < (best + 1) % 4; k++) await turnRight(); // (three turns made: state 3)
    await sleep(1500);
    const p0 = await programs();
    const look0 = (await torsoNoise(b)).colour;

    // A and B each say something in the town channel (their names in the chat open their cards).
    const say = async (page, text) => {
      if (!(await page.$('[data-testid=chat]'))) await press(page, '[data-testid=nav-chat]');
      await press(page, '[data-testid=chat-tab-town]');
      await page.fill('[data-testid=chat-input]', text);
      await page.keyboard.press('Enter');
    };
    step('chat');
    await say(a, 'Hello from the square');
    await say(b, 'Hello from the hut');
    const cardFlat = async (who) => {
      await b.waitForSelector('[data-testid=player-card] [data-testid=flat-preview]', { timeout: 30_000 });
      assert(!(await b.$('[data-testid=player-card] canvas')), `${who}: a canvas in the card`);
      assert(!(await b.$('[data-testid=player-card] [data-testid=flat-preview-reason]')), `${who}: a reason line on the flat portrait`);
      assert(!(await b.$('[data-testid=player-card] .flat-preview button')), `${who}: a "Try 3D again" button`);
    };
    step('own card');
    // Own card: "You" on B's own line.
    await b.waitForSelector('[data-testid=chat-log] .line--mine .line__name', { timeout: 30_000 });
    await b.locator('[data-testid=chat-log] .line--mine .line__name').last().tap();
    await cardFlat('own card');
    await closePanel(b);
    step("A's card");
    // A's card: A's name in B's chat.
    if (!(await b.$('[data-testid=chat]'))) await press(b, '[data-testid=nav-chat]');
    await press(b, '[data-testid=chat-tab-town]');
    await b.waitForSelector('[data-testid=chat-log] .line:not(.line--mine) .line__name', { timeout: 30_000 });
    await b.locator('[data-testid=chat-log] .line:not(.line--mine) .line__name').last().tap();
    await cardFlat("A's card");
    await shot(b, 'player-card-pixel7');
    await closePanel(b);
    if (await b.$('[data-testid=chat-close]')) await press(b, '[data-testid=chat-close]');

    step('Edit character');
    // Edit character: no canvas, a peek sheet, your own character wears the draft.
    await cameraSettled(b);
    await press(b, '[data-testid=nav-settings]');
    await b.waitForSelector('[data-testid=edit-character]', {
      timeout: 30_000,
    });
    step('Edit character: open');
    await press(b, '[data-testid=edit-character]');
    await b.waitForSelector('[data-testid=panel-customize] [data-testid=customize-in-world]', { timeout: 30_000 });
    assert(!(await b.$('[data-testid=panel-customize] canvas')), 'a canvas in Edit character');
    const view = await b.getAttribute('[data-testid=panel-customize]', 'data-view');
    assert(view === 'peek', `the Customize sheet opened ${view}, expected peek`);
    await cameraSettled(b);
    await sleep(1200);
    await b
      .locator('[data-testid=panel-customize] [role=tab]', {
        hasText: 'Outfit',
      })
      .tap();
    step('Edit character: swatches');
    if (process.env.LEFTOVERS_VERBOSE)
      log(
        await b.evaluate(() =>
          [
            '.sheet--customize',
            '.sheet--customize .sheet__body',
            '[data-testid=customize]',
            '[data-testid=customize-in-world]',
            '.customize__panel',
            '.customize .tabs',
            '.customize__options',
            '.customize .swatch',
          ]
            .map((q) => {
              const e = document.querySelector(q);
              if (!e) return `${q}: none`;
              const r = e.getBoundingClientRect();
              const cs = getComputedStyle(e);
              return `${q}: ${r.x.toFixed(0)},${r.y.toFixed(0)} ${r.width.toFixed(0)}x${r.height.toFixed(0)} op${cs.opacity} vis ${cs.visibility} disp ${cs.display} ovf ${cs.overflowY} scrollTop ${e.scrollTop}/${e.scrollHeight}`;
            })
            .join('\n'),
        ),
      );
    const swatches = b.locator('[data-testid=panel-customize] fieldset:has(legend:has-text("Top colour")) .swatch');
    const n = await swatches.count();
    assert(n >= 4, `only ${n} top colours`);
    const looks = [];
    // Three colours, each far from the one worn before it, each compared with the look before it.
    const s0Look = JSON.parse((await waitSnap(b, (q) => q.previewLook?.active, 'the draft look on B', 30_000)).previewLook.look);
    // Cycle 11 (Brief ST): the drafts change the TOP colour, so the band read must be mostly top. A guest's look is
    // random, and on a phone the character is ~70 px tall seen from above: overalls cover the chest with the trousers'
    // colour, and a T-shirt fills only a thin strip under the head (the band is mostly trousers, skin and hair), so
    // drafts read small (cycle 11: with the guest's own top 1 of 5 runs failed, on overalls; with a T-shirt drafted
    // first 5 of 10; the fail shots show the drafted colour worn). A dress is the top colour from the shoulders to the
    // knees (client/src/characters/build.ts), so any other top first becomes a dress, itself a draft in the sheet
    // (dress alone: 3 of 5 failed, see the colour order below; with it: 5 of 5 green). Not a product defect: every
    // look is drawn as designed.
    let asDress = '';
    if (s0Look.shirtStyle !== 'dress') {
      const before = (await snap(b)).previewLook.shown;
      await b.locator('[data-testid=panel-customize] fieldset:has(legend span:text-is("Top")) .chip', { hasText: 'Dress' }).tap();
      await waitSnap(b, (q) => q.previewLook?.active && q.previewLook.shown > before && JSON.parse(q.previewLook.look).shirtStyle === 'dress', 'the dress shown', 30_000);
      await sleep(900);
      asDress = ` (saved top ${s0Look.shirtStyle}: drafted as a dress first)`;
    }
    const shown0 = (await snap(b)).previewLook.shown;
    // Sampling noise, measured on this state (see torsoNoise): the look before the colour drafts, six shots.
    const { colour: peek0, noise } = await torsoNoise(b);
    const tol = Math.max(4, noise);
    let prev = peek0;
    const used = new Set([s0Look.shirtColor]);
    while (looks.length < 3) {
      // The unused colour farthest from the one worn just before (the saved colour, then the last draft): each draft is
      // compared with the look before it, and on a phone the band reads only a fraction of a colour change (cycle 11:
      // cream → mustard, 151 apart in sRGB, read Δ 24-35 against bars of 24-45), so neighbours alternate light / dark.
      const lastId = [...used].at(-1);
      const far = (c) => {
        const a = hexRgb(c.hex);
        const b2 = hexRgb(CLOTHING_COLORS.find((x) => x.id === lastId)?.hex ?? '#808080');
        return Math.hypot(a[0] - b2[0], a[1] - b2[1], a[2] - b2[2]);
      };
      const pickC = CLOTHING_COLORS.filter((c) => !used.has(c.id)).sort((x, y) => far(y) - far(x))[0];
      used.add(pickC.id);
      const i = CLOTHING_COLORS.indexOf(pickC);
      const label = await swatches.nth(i).getAttribute('aria-label');
      await swatches.nth(i).tap();
      const ps = await waitSnap(b, (q) => q.previewLook?.active && q.previewLook.shown >= shown0 + looks.length + 1, `look ${looks.length + 1} shown`, 30_000);
      await sleep(900);
      // A settled read (two reads in a row within the measured noise): a frame mid-update is not taken for the look.
      const read = await steadyTorso(b, tol);
      const c = read.c;
      looks.push({ label, c, diff: changed(c, prev), shirt: JSON.parse(ps.previewLook.look).shirtColor, reads: read.reads, ...(read.unsettled ? { unsettled: true } : {}) });
      prev = c;
    }
    assert(looks.length === 3, `tried ${looks.length} looks`);
    const worn = looks.filter((l) => l.diff > Math.max(8, 2.5 * noise) && l.shirt === CLOTHING_COLORS.find((c) => c.label === l.label)?.id);
    assert(
      worn.length === 3,
      `the character did not change with every look (noise ${noise.toFixed(3)}; saved top ${s0Look.shirtStyle} ${s0Look.shirtColor}, hair ${s0Look.hairStyle}${asDress ? ', drafted as a dress first' : ''}; ` +
        `torso before the drafts ${peek0.map((v) => v.toFixed(0)).join('/')}): ${JSON.stringify(looks.map(({ c, ...l }) => ({ ...l, rgb: c.map((v) => Math.round(v)).join('/') })))}`,
    );
    await shot(b, 'edit-character-pixel7-in-world');
    const saved = (await snap(b)).players.find((p) => p.id === s0.sessionId);
    step('turn the view');
    // ↺ ↻ in the sheet turn the view (the HUD's camera buttons hide while a sheet is open); and back.
    const yaw0 = (await snap(b)).view.yaw;
    await press(b, '[data-testid=customize-turn-right]');
    await waitSnap(b, (q) => Math.abs(q.view.yaw - yaw0) > 0.5, 'the view turned', 30_000);
    await cameraSettled(b, 15_000);
    const yaw1 = (await snap(b)).view.yaw;
    await press(b, '[data-testid=customize-turn-left]');
    await waitSnap(b, (q) => Math.abs(q.view.yaw - yaw0) < 0.05, 'the view turned back', 30_000);
    await cameraSettled(b, 15_000);
    step('Cancel');
    await b.locator('[data-testid=panel-customize] .customize__actions .btn--quiet').tap();
    await waitSnap(b, (s) => !s.ui?.panel && !s.previewLook?.active, 'Edit character closed, override cleared', 30_000);
    await cameraSettled(b);
    await sleep(1500);
    const back = (await steadyTorso(b, tol)).c;
    const p1 = await programs();
    await b.evaluate(() => clearInterval(window.__qlCtxTimer));
    const samples = await b.evaluate(() => window.__qlCtx);
    const bad = samples.filter((x) => x !== '["world"]');
    assert(samples.length > 20, `only ${samples.length} context samples`);
    assert(!bad.length, `contexts other than ['world'] seen: ${[...new Set(bad)].join(' ')}`);
    assert(p1 === p0, `programs ${p0} → ${p1}`);
    // Back to the saved look: near the colour before Edit character (sampling noise: the idle sway), far from the last draft.
    assert(
      // Of the saved look and the three drafts, the character after Cancel looks most like the saved one.
      looks.every((l) => changed(back, look0) < changed(back, l.c)),
      `after Cancel the torso colour is Δ${changed(back, look0).toFixed(1)} from before Edit character, Δ${changed(back, prev).toFixed(1)} from the last draft (drafts: ${looks.map((l) => changed(back, l.c).toFixed(1)).join(', ')})`,
    );
    assert(saved, 'B not in the room state');

    step('desktop previews');
    // Desktop: the 3D previews still mount (B's card, Edit character).
    if (!(await a.$('[data-testid=chat]'))) await press(a, '[data-testid=nav-chat]');
    await press(a, '[data-testid=chat-tab-town]');
    await a.waitForSelector('[data-testid=chat-log] .line:not(.line--mine) .line__name', { timeout: 30_000 });
    await a.locator('[data-testid=chat-log] .line:not(.line--mine) .line__name').last().click();
    await a.waitForSelector('[data-testid=player-card] canvas', {
      timeout: 45_000,
    });
    const ctxCard = (await snap(a)).contexts;
    await closePanel(a);
    if (await a.$('[data-testid=chat-close]')) await press(a, '[data-testid=chat-close]');
    await press(a, '[data-testid=nav-settings]');
    await a.waitForSelector('[data-testid=edit-character]', {
      timeout: 30_000,
    });
    await press(a, '[data-testid=edit-character]');
    await a.waitForSelector('[data-testid=panel-customize] canvas', {
      timeout: 45_000,
    });
    assert(!(await a.$('[data-testid=customize-in-world]')), 'desktop shows the in-world preview');
    await a.locator('[data-testid=panel-customize] .customize__actions .btn--quiet').click();
    await waitSnap(a, (s) => !s.ui?.panel, 'A Edit character closed', 30_000);
    assert(ctxCard.includes('preview') && ctxCard.includes('world'), `A's contexts with a card open: ${JSON.stringify(ctxCard)}`);
    return `B: ${samples.length} samples of contexts, all ['world']; programs ${p0} → ${p1}; flat portrait on both cards (no reason, no retry); Edit character opened at ${view}, ↻ turned the view ${(((yaw1 - yaw0) * 180) / Math.PI).toFixed(0)}° and ↺ back, looks${asDress} (torso colour shift, RGB) ${looks.map((l) => `${l.shirt} Δ${l.diff.toFixed(0)} (${l.reads} reads)`).join(', ')} (noise Δ${noise.toFixed(1)}, the largest of 10 splits of 6 shots; bar ${Math.max(8, 2.5 * noise).toFixed(1)}); after Cancel Δ${changed(back, look0).toFixed(1)} from the saved look, Δ${changed(back, prev).toFixed(0)} from the last draft. A: 3D canvases on the card (contexts ${JSON.stringify(ctxCard)}) and in Edit character`;
  });

  await check('5. House 4: from the back-garden pocket a tap on the gravel path routes out exactly and gets there; zero console errors', async () => {
    // B (Pixel 7), already in the west of the village (a cross-town walk on a loaded machine is the slow part).
    const P = b;
    await closePanel(P);
    if (await P.$('[data-testid=chat-close]')) await press(P, '[data-testid=chat-close]');
    // To the Residential loop by taps, then the view turned (from the default view House 5's roof covers House
    // 4's path, and a tap there walks to House 5's door), then taps to the path.
    await hop(P, { x: -34, z: 18 }, 1.5, 300_000);
    await press(P, '[data-testid=cam-rotate-right]');
    await sleep(400);
    await cameraSettled(P, 15_000);
    await hop(P, GRAVEL, 1.2, 300_000);
    // Into the pocket by keyboard along an A* route (it runs over the shared collision, where the pocket is open).
    await keyboardRoute(P, [POCKET_IN], { timeout: 150_000 });
    await keyboardRoute(P, [POCKET_IN], {
      reach: 0.2,
      timeout: 150_000,
    });
    await sleep(600);
    let s = await snap(P);
    const inPocket = serverPos(s);
    // The pocket's two grid cells: x -44.5..-44, z 29..30.
    assert(inPocket.x > -44.5 && inPocket.x < -44 && inPocket.z > 29 && inPocket.z < 30, `B did not get into the pocket: at ${fmt(inPocket)}`);
    await cameraSettled(P);
    let p = null;
    let goal = null;
    const tried = [];
    // From the default view House 5's roof hides the path (a tap there is House 5's roof: its door); turn the view until it shows.
    for (let turn = 0; turn < 4 && !p; turn++) {
      if (turn) {
        await press(P, '[data-testid=cam-rotate-right]');
        await sleep(400);
        await cameraSettled(P);
      }
      for (const g of [GRAVEL, { x: -38.5, z: 25.6 }, { x: -39.3, z: 26.4 }, { x: -37.2, z: 24.4 }, { x: -40.4, z: 28.4 }]) {
        const q = await query(P, 'worldToScreen', g.x, g.z);
        const on = q && (await onCanvas(P, q.x, q.y));
        const pk = q && (await query(P, 'pick', q.x, q.y, 'touch'));
        const rf = q && (await query(P, 'roofFromScreen', q.x, q.y));
        const st = q && (await query(P, 'storeyFromScreen', q.x, q.y));
        tried.push(`${fmt(g)}→${q ? `${q.x.toFixed(0)},${q.y.toFixed(0)}` : '-'} on${on ? 1 : 0} pick ${pk?.id ?? '-'} roof ${rf?.id ?? '-'} storey ${st ? fmt(st) : '-'}`);
        if (on && !pk && !rf && (!st || dist(st, g) < 0.3)) {
          p = q;
          goal = g;
          break;
        }
      }
    }
    assert(p, `the gravel path is not tappable on screen: ${tried.join('; ')}`);
    await tapOrClick(P, p.x, p.y);
    const path0 = (await waitSnap(P, (q) => q.motion?.path, 'a route', 20_000)).motion.path;
    assert(path0.exact, `route not exact: goal ${fmt(path0.goal)}`);
    assert(dist(path0.goal, POCKET) > 3, `route ends by the pocket at ${fmt(path0.goal)}`);
    await sleep(500);
    await waitSnap(P, stopped, 'walk ended', 60_000);
    await settled(P);
    s = await snap(P);
    const at = serverPos(s);
    assert(dist(at, goal) < 0.6, `ended ${dist(at, goal).toFixed(2)} m from the path point ${fmt(goal)} (at ${fmt(at)})`);
    assert(!pageErrors.length, `console / page errors: ${pageErrors.slice(0, 5).join(' | ')}`);
    return `in the pocket at ${fmt(inPocket)}; route exact to ${fmt(path0.goal)} via ${path0.points.length} points; ended at ${fmt(at)} (${dist(at, goal).toFixed(2)} m from ${fmt(goal)}); 0 console errors`;
  });

  await check('6. Phone landscape (863x360, 844x390): joystick, action, jump, every camera button, the build strip, the sheet’s ↺ ↻ and the bottom nav overlap nothing, and each is what a tap at its centre hits; portrait unmoved', async () => {
    // Follow-up to QL (cycle 08): the action button overlapped the zoom-out camera button at 863x360.
    await closePanel(b);
    // Beside the fountain: the action button shows ("Touch the water").
    await hop(b, { x: FOUNTAIN.x + 4, z: FOUNTAIN.z + 0.5 }, 0.9);
    await b.locator('[data-testid=touch-action]').waitFor({ timeout: 30_000 });
    const rows = [];
    const portrait0 = await controlRects(b);
    for (const [w, h] of [
      [863, 360],
      [844, 390],
    ]) {
      const label = `${w}x${h}`;
      await b.setViewportSize({ width: w, height: h });
      await sleep(900);
      await b.locator('[data-testid=touch-action]').waitFor({ timeout: 30_000 });
      const L = await controlRects(b);
      for (const k of ['joystick', 'action', 'jump', 'nav']) assert(L[k].length === 1, `${label}: ${k} ×${L[k].length}`);
      assert(L.camera.length >= 4, `${label}: ${L.camera.length} camera buttons`);
      assertApart(label, L, ['joystick', 'action', 'jump', 'camera', 'nav']);
      // JB's slot: 12 px left of the action button, centred on it.
      const act = L.action[0].r;
      const jmp = L.jump[0].r;
      assert(Math.abs(act.x - jmp.r - 12) < 0.6 && Math.abs((act.y + act.b) / 2 - (jmp.y + jmp.b) / 2) < 0.6, `${label}: jump ${JSON.stringify(jmp)} not 12 px left of the action button ${JSON.stringify(act)}, centred`);
      rows.push(`${label}: action ${box(act)}, jump ${box(jmp)}, camera ${L.camera.map((c) => box(c.r)).join(' ')}, joystick ${box(L.joystick[0].r)}, nav ${box(L.nav[0].r)}`);
      // Build mode: the strip against the joystick and the camera buttons.
      await b.locator('[data-testid=nav-build]').tap();
      await waitSnap(b, (s) => s.build?.mode !== 'off', 'build mode on', 15_000);
      await b.locator('[data-testid=build-dock]').waitFor({ timeout: 15_000 });
      await sleep(600);
      const LB = await controlRects(b);
      assert(LB.buildStrip.length > 0, `${label}: no build strip`);
      assertApart(`${label} build mode`, LB, ['joystick', 'action', 'jump', 'camera', 'buildStrip']);
      rows.push(`${label} build: strip ${LB.buildStrip.length} parts clear, camera ${LB.camera.map((c) => box(c.r)).join(' ')}`);
      await b.locator('[data-testid=build-done]').tap();
      await waitSnap(b, (s) => s.build?.mode === 'off', 'build mode off', 15_000);
      // Edit character (in-world, peek): the sheet's own ↺ ↻ against the joystick and the nav.
      await press(b, '[data-testid=nav-settings]');
      await b.waitForSelector('[data-testid=edit-character]', { timeout: 30_000 });
      await press(b, '[data-testid=edit-character]');
      await b.waitForSelector('[data-testid=customize-turn-right]', { timeout: 30_000 });
      await sleep(600);
      const LC = await controlRects(b);
      assert(LC.turn.length === 2, `${label}: ${LC.turn.length} sheet turn buttons`);
      for (const t of LC.turn) assert(t.r.y >= 0 && t.r.b <= h && t.r.x >= 0 && t.r.r <= w, `${label}: ${t.name} ${box(t.r)} is off the ${label} screen`);
      // Every sheet covers the joystick and the nav it opens over (as in portrait): those under the sheet are not
      // tappable and are left out; every control still on top must be clear of the ↺ ↻.
      const under = ['joystick', 'action', 'jump', 'camera', 'nav'].flatMap((k) => LC[k].filter((c) => !c.hit).map(() => k));
      const onTop = Object.fromEntries(['joystick', 'action', 'jump', 'camera', 'nav'].map((k) => [k, LC[k].filter((c) => c.hit)]));
      assertApart(`${label} Edit character`, { ...onTop, turn: LC.turn }, ['joystick', 'action', 'jump', 'camera', 'nav', 'turn']);
      rows.push(`${label} Edit character: ↺ ↻ ${LC.turn.map((c) => box(c.r)).join(' ')} (under the sheet: ${under.join(', ') || 'none'})`);
      await b.locator('[data-testid=panel-customize] .customize__actions .btn--quiet').tap();
      await waitSnap(b, (s) => !s.ui?.panel, 'Edit character closed', 30_000);
    }
    // Portrait: nothing moved (the fix is landscape-only).
    await b.setViewportSize(PIXEL.viewport);
    await sleep(900);
    await b.locator('[data-testid=touch-action]').waitFor({ timeout: 30_000 });
    const portrait1 = await controlRects(b);
    for (const k of ['joystick', 'action', 'jump', 'camera', 'nav']) assert(JSON.stringify(portrait0[k].map((c) => c.r)) === JSON.stringify(portrait1[k].map((c) => c.r)), `portrait ${k} moved: ${JSON.stringify(portrait0[k])} → ${JSON.stringify(portrait1[k])}`);
    return `${rows.join('; ')}; portrait ${PIXEL.viewport.width}x${PIXEL.viewport.height} unchanged (action ${box(portrait1.action[0].r)}, camera ${portrait1.camera.map((c) => box(c.r)).join(' ')})`;
  });
} catch (err) {
  record('script', false, String(err?.stack ?? err));
} finally {
  await browser.close().catch(() => undefined);
  await server.stop();
}

const failed = results.filter((r) => !r.ok);
console.log(`[leftovers] ${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
