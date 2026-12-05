#!/usr/bin/env node
/**
 * Brief VR — "Elsewhere was updated": the reload pill after a deploy, and an honest stop on a protocol change,
 * end to end against the REAL production build (client/src/net/update.ts, ui/UpdatePill.tsx, ui/OutdatedCard.tsx,
 * net/connection.ts doConnect's catch; server/src/env.ts readBuildId → /api/health buildId).
 *
 *   npm run build && npm run e2e:update
 *
 * Spawns its own production server (scripts/lib/server.mjs; port $UPDATE_PORT or 2716, a fresh temp DATA_DIR unless
 * $UPDATE_DATA_DIR, a fixed SESSION_SECRET so the pages' saved sessions survive restarts) and RESTARTS it on the same
 * port and data dir, as a deploy does: with BUILD_ID=other (the server pretends to serve another client build),
 * then without BUILD_ID (client/dist/build-id.txt again, the pages' own build). Low graphics.
 * Pages: A desktop 1440x900; B Pixel 7 (touch).
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A and B join (no pill on a first load); restart with BUILD_ID=other: both want the pill within 20 s of
 *     rejoining (A shows it; B is building, check 2); A presses Reload: the page reloads and shows no pill (first
 *     load), snapshot().update.serverBuild === 'other'
 *  2. B is in build mode at the restart: no pill while building; the pill appears within 2 s of Done. Build mode
 *     ends with the connection (client/src/build/BuildUi.tsx exits it while not connected), so B enters it again
 *     right after its rejoin; the pill then waits until Done
 *  3. Restart again without BUILD_ID: after the rejoin no pill on either page, serverBuild === clientBuild;
 *     GET / carries a revalidating Cache-Control (max-age=0 or no-cache)
 *  4. The next rejoin of A (and B) is intercepted (page.route on matchmake joinOrCreate, protocolVersion → 999):
 *     the outdated card shows with Reload; no further matchmake request in the next 30 s
 *  5. At 390x844 and 844x390 (B): the pill and the card are hit by elementFromPoint at their centres; the pill
 *     covers none of the top bar's other items, the joystick or the action/jump buttons and the bar does not wrap;
 *     zero console errors other than the expected connection lines while the server is away (allow-listed by
 *     text); no page ever reloaded by itself
 *
 * Env: UPDATE_PORT, UPDATE_DATA_DIR, UPDATE_SHOTS (screenshot dir; default none), UPDATE_CLIENT_DIST or CLIENT_DIST
 * (serve another client build), UPDATE_VERBOSE=1, E2E_RESULT.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { assert, closeBuild, openBuild, sleep, snap, waitSnap } from './lib/browser.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { ROOT, createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.UPDATE_PORT ?? 2716);
const SHOTS = shotsDir(process.env.UPDATE_SHOTS, null, ROOT);
const VERBOSE = !!process.env.UPDATE_VERBOSE;
const DIST = process.env.UPDATE_CLIENT_DIST ?? process.env.CLIENT_DIST;
const DIST_DIR = DIST ? path.resolve(DIST) : path.join(ROOT, 'client/dist');
const DATA_DIR = process.env.UPDATE_DATA_DIR ? path.resolve(process.env.UPDATE_DATA_DIR) : tempDir('elsewhere-update-');
const SECRET = randomBytes(32).toString('hex');
const log = (...x) => console.log('[update]', ...x);
const LOW = `try { if (!localStorage.getItem('elsewhere.settings.v1')) localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
/** Console errors expected while the server is away or refusing (the rejoin lines), allow-listed by text. */
const EXPECTED_WHILE_AWAY =
  /WebSocket|ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE|Failed to load resource|Failed to fetch|net::|matchmake|protocol_mismatch|\[net\]/i;

/** One server process on PORT and DATA_DIR; `extra` env on top (BUILD_ID). */
function serverWith(extra = {}) {
  return createServer({
    port: PORT,
    dataDir: DATA_DIR,
    label: 'update',
    verbose: VERBOSE,
    logPrefix: '[update] server: ',
    env: { SESSION_SECRET: SECRET, ...(DIST ? { CLIENT_DIST: DIST_DIR } : {}), ...extra },
  });
}
let server = serverWith();
const BASE = server.url;

const results = [];
const pageErrors = [];
const out = resultFile('update', () => pageErrors);
const pages = {};
/** Main-frame navigations per page (a page must never reload by itself). */
const loads = {};
/** Matchmake requests per page, with times. */
const matchmakes = {};
let away = false;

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
  loads[label] = 0;
  matchmakes[label] = [];
  page.on('pageerror', (e) => pageErrors.push(`${label}: pageerror ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (away && EXPECTED_WHILE_AWAY.test(text)) return;
    pageErrors.push(`${label}: ${text}`);
  });
  page.on('framenavigated', (f) => {
    if (f === page.mainFrame()) loads[label]++;
  });
  page.on('request', (r) => {
    if (r.url().includes('/matchmake/')) matchmakes[label].push({ at: Date.now(), url: r.url() });
  });
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => undefined);
}
const ready = (s) => s?.connection === 'connected' && s.local?.ready && s.update?.checks >= 1;
const pillOn = (page) => page.locator('[data-testid=update-pill]').count();

/** Stop the server and start it again (same port and data dir) with `extra` env; returns when healthy. */
async function restartWith(extra) {
  away = true;
  await server.stop();
  server = serverWith(extra);
  await server.start();
  return Date.now();
}
/** Wait until `page` has joined a NEW session (a fresh rejoin) whose build check answered; returns when. */
async function rejoined(page, before, label, timeout = 60_000) {
  const t0 = Date.now();
  let s = null;
  while (Date.now() - t0 < timeout) {
    s = await snap(page).catch(() => null);
    if (s?.connection === 'connected' && s.sessionId && s.sessionId !== before.sessionId && s.update?.checks > before.update.checks)
      return { at: Date.now(), s };
    await sleep(200);
  }
  throw new Error(`${label} did not rejoin within ${timeout / 1000} s: ${JSON.stringify({ connection: s?.connection, update: s?.update, net: s?.net })}`);
}
/** Wait for a new session id only (no build check), when the check's answer is what is being timed. */
async function newSession(page, before, label, timeout = 60_000) {
  const t0 = Date.now();
  let s = null;
  while (Date.now() - t0 < timeout) {
    s = await snap(page).catch(() => null);
    if (s?.connection === 'connected' && s.sessionId && s.sessionId !== before.sessionId) return Date.now();
    await sleep(100);
  }
  throw new Error(`${label} did not rejoin within ${timeout / 1000} s: ${JSON.stringify({ connection: s?.connection, net: s?.net })}`);
}

const overlaps = (p, q) => Math.min(p.r, q.r) - Math.max(p.x, q.x) > 0 && Math.min(p.b, q.b) - Math.max(p.y, q.y) > 0;
/** The pill / card and every control's rect; who is on top at each centre. */
async function geometry(page, what) {
  return page.evaluate((what) => {
    const rect = (el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width < 1 || r.height < 1 || cs.display === 'none' || cs.visibility === 'hidden') return null;
      return { x: r.left, y: r.top, r: r.right, b: r.bottom };
    };
    const el = document.querySelector(what === 'pill' ? '[data-testid=update-pill]' : '[data-testid=outdated-card] .error-screen__card');
    const self = el ? rect(el) : null;
    let top = null;
    if (self) {
      const hit = document.elementFromPoint((self.x + self.r) / 2, (self.y + self.b) / 2);
      top = hit && el.contains(hit) ? 'self' : `${hit?.tagName}.${hit?.className}`;
    }
    const buttons = [];
    if (el)
      for (const b of el.querySelectorAll('button')) {
        const q = rect(b);
        if (!q) continue;
        const hit = document.elementFromPoint((q.x + q.r) / 2, (q.y + q.b) / 2);
        buttons.push({ text: b.textContent?.trim() || b.getAttribute('aria-label'), ok: !!hit && (hit === b || b.contains(hit)) });
      }
    const groups = {
      brand: '.topbar__brand',
      online: '[data-testid=hud-online]',
      clock: '[data-testid=hud-clock]',
      connection: '[data-testid=hud-connection]',
      joystick: '[data-testid=joystick]',
      action: '[data-testid=touch-action]',
      jump: '[data-testid=touch-jump]',
    };
    const found = {};
    for (const [k, sel] of Object.entries(groups)) found[k] = [...document.querySelectorAll(sel)].map(rect).filter(Boolean);
    // Cycle 09 QA: the brand box shrinks (min-width 0) but its text does not, so also take the place name's and the
    // wordmark's drawn text extent (a Range over each), which is what the eye sees under the pill.
    for (const el of document.querySelectorAll('.topbar__mark, .topbar__place')) {
      if (!rect(el)) continue;
      const range = document.createRange();
      range.selectNodeContents(el);
      const q = range.getBoundingClientRect();
      if (q.width >= 1) found.brand.push({ x: q.left, y: q.top, r: q.right, b: q.bottom });
    }
    // The status row: every visible item on one line (the bar never wraps).
    const status = [...document.querySelectorAll('.topbar__status > *')].map(rect).filter(Boolean);
    const widths = [...document.querySelectorAll('.topbar__brand, .topbar__status > *')].map(
      (e) => `${e.className.split(' ')[0]}/${e.getAttribute('data-testid') ?? ''}:${Math.round(e.getBoundingClientRect().width)}`,
    );
    return { W: innerWidth, H: innerHeight, self, top, buttons, found, statusTops: status.map((r) => Math.round(r.y)), widths };
  }, what);
}
function assertClear(G, what, size) {
  assert(G.self, `${size}: no ${what}`);
  assert(G.top === 'self', `${size}: at the ${what}'s centre is ${G.top}`);
  assert(G.buttons.length && G.buttons.every((b) => b.ok), `${size}: ${what} buttons covered ${JSON.stringify(G.buttons)}`);
  assert(G.self.x >= 0 && G.self.y >= 0 && G.self.r <= G.W + 0.5 && G.self.b <= G.H + 0.5, `${size}: ${what} off screen ${JSON.stringify(G.self)}`);
  if (what !== 'pill') return;
  const bad = [];
  for (const [k, list] of Object.entries(G.found)) for (const r of list) if (overlaps(G.self, r)) bad.push(`${k} ${JSON.stringify(r)}`);
  assert(!bad.length, `${size}: the pill ${JSON.stringify(G.self)} overlaps ${bad.join(', ')}`);
  assert(
    G.found.joystick.length === 1 && G.found.jump.length === 1,
    `${size}: controls ${JSON.stringify(Object.fromEntries(Object.entries(G.found).map(([k, v]) => [k, v.length])))}`,
  );
  assert(new Set(G.statusTops).size === 1, `${size}: the top bar wraps (item tops ${G.statusTops.join(', ')}; widths ${G.widths.join(' ')})`);
}

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
let browser = null;
let A;
let B;
const ownBuild = readFileSync(path.join(DIST_DIR, 'build-id.txt'), 'utf8').trim();
const pillGeometry = [];

try {
  await server.start();
  log(`server ${BASE}; data dir ${DATA_DIR}; client build ${ownBuild}${DIST ? ` (${DIST_DIR})` : ''}`);
  browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'update' });
  const open = async (opts, label) => {
    const ctx = await browser.newContext({ ...opts, locale: 'en-GB' });
    await ctx.addInitScript(LOW);
    const page = await ctx.newPage();
    watch(page, label);
    pages[label] = page;
    return page;
  };
  A = await open({ viewport: { width: 1440, height: 900 } }, 'A');
  B = await open({ ...devices['Pixel 7'] }, 'B');
  B.__touch = true;

  // --- 1 + 2: a deploy with another client build.
  let bBuildingProof = '';
  let bWantedAt = 0;
  let bJoinAt = 0;
  await check('1. Restart with BUILD_ID=other: both want the pill within 20 s of rejoining; Reload → no pill, serverBuild other', async () => {
    await A.goto(`${BASE}/?autojoin=1`);
    await B.goto(`${BASE}/?autojoin=1`);
    const a0 = await waitSnap(A, ready, 'A joined', 120_000);
    const b0 = await waitSnap(B, ready, 'B joined', 120_000);
    await sleep(1500);
    for (const [l, p, s] of [
      ['A', A, a0],
      ['B', B, b0],
    ]) {
      const u = (await snap(p)).update;
      assert(u.clientBuild === ownBuild && u.serverBuild === ownBuild && u.pill === false && u.outdated === false, `${l} first load ${JSON.stringify(u)}`);
      assert((await pillOn(p)) === 0, `${l}: a pill on a first load`);
      assert(s.net.rejoins === 0, `${l} rejoined already`);
    }
    // Check 2's setup: B is in build mode at the restart. Build mode ends with the connection (BuildUi exits it
    // whenever the page is not connected), so B enters it again as soon as it has rejoined.
    await openBuild(B);
    const [aBefore, bBefore] = [await snap(A), await snap(B)];
    await restartWith({ BUILD_ID: 'other' });
    const [aJoin, bJoin] = await Promise.all([newSession(A, aBefore, 'A'), newSession(B, bBefore, 'B').then(async (t) => (await openBuild(B), t))]);
    bJoinAt = bJoin;
    bBuildingProof = `B back in build mode ${((Date.now() - bJoin) / 1000).toFixed(1)} s after its rejoin`;
    // A: the pill on screen within 20 s of its rejoin.
    await A.waitForSelector('[data-testid=update-pill]', { timeout: Math.max(1, aJoin + 20_000 - Date.now()) });
    const aPillMs = Date.now() - aJoin;
    // B (building): wanted within 20 s of its rejoin, not on screen.
    const bs = await waitSnap(B, (s) => s.update?.pill === true, 'B wants the pill', Math.max(1, bJoin + 20_000 - Date.now()));
    bWantedAt = Date.now();
    away = false;
    assert(bs.update.serverBuild === 'other', `B ${JSON.stringify(bs.update)}`);
    assert(bs.build?.mode !== 'off', `B is not building (${bs.build?.mode})`);
    const aText = (await A.innerText('[data-testid=update-pill]'))?.replace(/\s+/g, ' ').trim();
    assert(aText === 'Elsewhere was updated Reload', `pill text "${aText}"`);
    await shot(A, 'update-desktop-pill');
    // A presses Reload: the page reloads (once, by the player) and shows no pill.
    const aLoads = loads.A;
    // (Cycle 09 QA: wait for the main-frame navigation the page counts, not for a `load` event listened for after
    // the click: that missed a load already under way and timed out in 2 runs of 6, though the reload happened.
    // Whether the page then came back is the 'A joined after Reload' wait below.)
    await A.click('[data-testid=update-reload]');
    for (const t0 = Date.now(); loads.A === aLoads; ) {
      assert(Date.now() - t0 < 30_000, 'no navigation within 30 s of pressing Reload');
      await sleep(100);
    }
    const a1 = await waitSnap(A, ready, 'A joined after Reload', 120_000);
    await sleep(2500);
    const u = (await snap(A)).update;
    assert(loads.A === aLoads + 1, `A loads ${aLoads} → ${loads.A}`);
    assert(a1.net.rejoins === 0 && u.serverBuild === 'other' && u.pill === false && u.clientBuild === ownBuild, `A after Reload ${JSON.stringify(u)}`);
    assert((await pillOn(A)) === 0, 'A shows a pill after Reload');
    bBuildingProof += `; B wanted the pill ${((bWantedAt - bJoin) / 1000).toFixed(1)} s after its rejoin`;
    return `A's pill ${(aPillMs / 1000).toFixed(1)} s after its rejoin; ${bBuildingProof}; after Reload A ${JSON.stringify(u)}`;
  });

  await check('2. B in build mode at the restart: no pill while building; the pill within 2 s of Done', async () => {
    assert(bJoinAt && bWantedAt, 'check 1 did not get B to the pill');
    // Still building: the pill waits (watched for 3 s more).
    for (let i = 0; i < 6; i++) {
      const s = await snap(B);
      assert(s.build.mode !== 'off', `B left build mode (${s.build.mode})`);
      assert((await pillOn(B)) === 0, 'a pill while building');
      await sleep(500);
    }
    await shot(B, 'update-phone-building');
    // Timed inside the page (the Done click → the pill in the DOM), not through the test's polling.
    await B.evaluate(() => {
      window.__vrDone = null;
      window.__vrPill = null;
      document.addEventListener(
        'click',
        (e) => {
          if (window.__vrDone === null && e.target instanceof Element && e.target.closest('[data-testid=build-done]')) window.__vrDone = performance.now();
        },
        true,
      );
      const mo = new MutationObserver(() => {
        if (window.__vrPill === null && document.querySelector('[data-testid=update-pill]')) {
          window.__vrPill = performance.now();
          mo.disconnect();
        }
      });
      mo.observe(document.body, { childList: true, subtree: true });
    });
    const t0 = Date.now();
    await closeBuild(B);
    await B.waitForSelector('[data-testid=update-pill]', { timeout: 10_000 });
    const wall = Date.now() - t0;
    const t = await B.evaluate(() => ({ done: window.__vrDone, pill: window.__vrPill }));
    assert(t.done !== null && t.pill !== null, `timing ${JSON.stringify(t)}`);
    const ms = Math.round(t.pill - t.done);
    assert(ms <= 2_000, `pill ${ms} ms after Done (in the page; ${wall} ms by the test)`);
    await shot(B, 'update-phone-pill');
    return `no pill for ${((Date.now() - bWantedAt) / 1000).toFixed(1)} s while building; on screen ${ms} ms after Done (in the page; ${wall} ms by the test)`;
  });

  // Check 5's pill half, while B shows the pill.
  try {
    for (const [w, h] of [
      [390, 844],
      [844, 390],
    ]) {
      await B.setViewportSize({ width: w, height: h });
      await sleep(600);
      const G = await geometry(B, 'pill');
      assertClear(G, 'pill', `${w}x${h}`);
      const clock = G.found.clock.length;
      assert(w > 480 || clock === 0, `${w}x${h}: the clock shows beside the pill`);
      await shot(B, `update-phone-pill-${w}x${h}`);
      pillGeometry.push(
        `pill ${w}x${h} ${Math.round(G.self.x)},${Math.round(G.self.y)}–${Math.round(G.self.r)},${Math.round(G.self.b)}${clock ? '' : ' (clock hidden)'}`,
      );
    }
  } catch (err) {
    pillGeometry.push(`FAIL ${String(err?.message ?? err)}`);
  } finally {
    await B.setViewportSize(devices['Pixel 7'].viewport);
  }

  await check('3. Restart without BUILD_ID: no pill on either page, serverBuild === clientBuild; GET / revalidates', async () => {
    const [aBefore, bBefore] = [await snap(A), await snap(B)];
    await restartWith({});
    const [ra, rb] = await Promise.all([rejoined(A, aBefore, 'A'), rejoined(B, bBefore, 'B')]);
    away = false;
    await sleep(2000);
    for (const [l, p] of [
      ['A', A],
      ['B', B],
    ]) {
      const u = (await snap(p)).update;
      assert(u.serverBuild === ownBuild && u.clientBuild === ownBuild && u.pill === false, `${l} ${JSON.stringify(u)}`);
      assert((await pillOn(p)) === 0, `${l} shows a pill`);
    }
    const r = await fetch(`${BASE}/`);
    const cc = r.headers.get('cache-control') ?? '';
    assert(r.status === 200 && /max-age=0|no-cache/.test(cc), `GET / ${r.status} Cache-Control "${cc}"`);
    const h = await (await fetch(`${BASE}/api/health`)).json();
    assert(h.buildId === ownBuild, `health buildId ${h.buildId}`);
    return `rejoined (A ${ra.s.net.rejoins}, B ${rb.s.net.rejoins} rejoins); serverBuild ${ownBuild} on both, no pill; GET / Cache-Control "${cc}"`;
  });

  await check('4. A protocol change on the next rejoin: the outdated card with Reload; no further matchmake request in 30 s', async () => {
    for (const p of [A, B])
      await p.route('**/matchmake/joinOrCreate/**', async (route) => {
        const req = route.request();
        let body = {};
        try {
          body = JSON.parse(req.postData() ?? '{}');
        } catch {
          /* keep {} */
        }
        await route.continue({ postData: JSON.stringify({ ...body, protocolVersion: 999 }) });
      });
    away = true;
    await restartWith({});
    const rows = [];
    for (const [l, p] of [
      ['A', A],
      ['B', B],
    ]) {
      await p.waitForSelector('[data-testid=outdated-card]', { timeout: 60_000 });
      const text = (await p.textContent('[data-testid=outdated-card]'))?.replace(/\s+/g, ' ').trim();
      assert(
        text === 'Elsewhere was updated.Reload to keep playing.Reload' || text === 'Elsewhere was updated. Reload to keep playing. Reload',
        `card text "${text}"`,
      );
      assert((await p.locator('[data-testid=outdated-reload]').count()) === 1, `${l}: no Reload button`);
      const s = await snap(p);
      assert(s.update.outdated === true && s.connection === 'error', `${l} ${JSON.stringify({ update: s.update, connection: s.connection })}`);
      rows.push(l);
    }
    await shot(A, 'update-desktop-outdated');
    await sleep(1000);
    away = false;
    const counts = { A: matchmakes.A.length, B: matchmakes.B.length };
    const t0 = Date.now();
    await sleep(30_000);
    const more = { A: matchmakes.A.filter((m) => m.at > t0).length, B: matchmakes.B.filter((m) => m.at > t0).length };
    assert(more.A === 0 && more.B === 0, `matchmake requests after the card: ${JSON.stringify(more)}`);
    for (const p of [A, B]) assert(await p.$('[data-testid=outdated-card]'), 'the card went away');
    return `card on ${rows.join(' and ')}; matchmake requests so far A ${counts.A}, B ${counts.B}; none in the next 30 s`;
  });

  await check(
    '5. Pill and card at 390x844 and 844x390 (B): hit at their centres, clear of the top bar and the controls; zero unexpected console errors; no automatic reload',
    async () => {
      const failed = pillGeometry.find((r) => r.startsWith('FAIL'));
      assert(pillGeometry.length === 2 && !failed, failed ?? `pill geometry ${pillGeometry.join('; ')}`);
      const cards = [];
      try {
        for (const [w, h] of [
          [390, 844],
          [844, 390],
        ]) {
          await B.setViewportSize({ width: w, height: h });
          await sleep(500);
          const G = await geometry(B, 'card');
          assertClear(G, 'card', `${w}x${h}`);
          await shot(B, `update-phone-outdated-${w}x${h}`);
          cards.push(`card ${w}x${h} ${Math.round(G.self.x)},${Math.round(G.self.y)}–${Math.round(G.self.r)},${Math.round(G.self.b)}`);
        }
      } finally {
        await B.setViewportSize(devices['Pixel 7'].viewport);
      }
      assert(loads.B === 1 && loads.A === 2, `page loads A ${loads.A} (1 + the Reload press), B ${loads.B}`);
      assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
      return `${pillGeometry.join('; ')}; ${cards.join('; ')}; loads A ${loads.A}, B ${loads.B}; no unexpected console errors`;
    },
  );
} catch (err) {
  results.push({ name: 'script', ok: false });
  out.add('script', false, String(err?.stack ?? err));
  log(`FAIL script — ${String(err?.stack ?? err)}`);
} finally {
  await browser?.close().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
log(`${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
