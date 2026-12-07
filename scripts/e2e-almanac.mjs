#!/usr/bin/env node
/**
 * Cycle 12 (Brief AL) — the island almanac, end to end against the REAL production build.
 *
 *   npm run build && npm run e2e:almanac        (or: node scripts/e2e-almanac.mjs)
 *
 * One production server at a time on $ALMANAC_PORT (2770) and one data dir, restarted between phases
 * (scripts/lib/server.mjs; WEATHER_ENABLED=1, WEATHER_SEED fixed, every weather / season force unset, an ADMIN_TOKEN,
 * a fixed SESSION_SECRET so the pages keep their sessions across restarts, BUILD_RANGE=400). Before the first boot
 * the data dir gets a fortnight of almanac history through the persistence API (the built server/dist/persistence):
 * `almanac:since` thirteen days ago at 09:00 UTC and its boot entries (one of them with the weather switched off for
 * five hours) — boot markers only; no weather, no snowman and no count is seeded. A staging boot with a one-minute
 * world day brings the world clock to about noon; the later boots keep it there (a very long world day).
 *
 * Desktop A (1440×900, mouse) and Pixel 7 B (touch) through `launchBrowser`, low graphics. Named checks (exit 0 only
 * if all pass):
 *  1. No env force: A and B open the Gazette's Almanac tab; the 14 days shown (snow and rain hours, cover, snowmen,
 *     keeper and off hours) equal the test's OWN computation from @elsewhere/shared (weatherAt / snowCoverAt with the
 *     seed, sampled every 15 minutes, the seeded boots), and equal the route's answer
 *  2. An admin `snow:0.8` force for 2 minutes then a reset: within 5 s of the force both pages show today as "set by
 *     the keeper", and today's snow equals the own computation with that window excluded (its snow not counted),
 *     also after the reset; the route's cache hit rate is reported
 *  3. A restart with WEATHER_FORCE_COVER=0.6 (and SEASON_FORCE=winter, so the snowman is offered on any date): B
 *     places a snowman through the real build UI by touch; today's snowmen count is 1 on both pages; the boot is shown
 *     forced (today "set by the keeper"); no profile id, name or address in any almanac response either page got
 *  4. B at 390×844 and 844×390: the Gazette's four tabs and every day cell on screen, uncovered (elementFromPoint) and
 *     readable (font ≥ 9 px, cell ≥ 28 px wide, no value clipped); the Almanac tab covers no control that the Gazette's
 *     other three tabs leave showing (the same sheet lies over the nav, and in portrait the joystick, on every tab), and
 *     the sheet's close button stays clear
 *  5. Zero console errors on A and B; GET /api/almanac → 401 without a session (and a bad one), 429 past the `rest`
 *     limit; the server logs free of errors
 *
 * Env: ALMANAC_PORT, ALMANAC_SHOTS (screenshot dir; default none — docs/screenshots/almanac for the review set:
 * desktop and Pixel 7 portrait at noon, a fortnight with a forced hour and a snowman day), ALMANAC_VERBOSE=1,
 * ALMANAC_CLIENT_DIST (serve another client build), E2E_RESULT.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { CONFIG, snowCoverAt, weatherAt } from '@elsewhere/shared';
import { assert, choosePiece, closeBuild, openBuild, placeHere, sleep, snap, waitSnap } from './lib/browser.mjs';
import { closePanel, hop } from './lib/phone.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { ROOT, createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.ALMANAC_PORT ?? 2770);
const SHOTS = shotsDir(process.env.ALMANAC_SHOTS, null, ROOT);
const VERBOSE = !!process.env.ALMANAC_VERBOSE;
const ADMIN = `almanac-admin-${randomBytes(12).toString('hex')}`;
const SECRET = randomBytes(32).toString('hex');
const SEED = 'e2e-almanac';
const DATA_DIR = tempDir('elsewhere-almanac-');
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const Q = 15 * MIN;
const log = (...x) => console.log('[almanac]', ...x);

/** Every force unset (an outer E2E_WEATHER=on run must not change what this suite tests). */
const baseEnv = {
  WEATHER_ENABLED: '1',
  WEATHER_SEED: SEED,
  WEATHER_SLOT_MINUTES: '',
  RAIN_ENABLED: '1',
  WEATHER_FORCE: '',
  WEATHER_FORCE_COVER: '',
  SEASON_FORCE: '',
  SEASON_PHASE_FORCE: '',
  FESTIVE_FORCE: 'off',
  ADMIN_TOKEN: ADMIN,
  SESSION_SECRET: SECRET,
  BUILD_RANGE: '400',
  DAY_LENGTH_MINUTES: '100000',
  ...(process.env.ALMANAC_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.ALMANAC_CLIENT_DIST) } : {}),
};
const PARAMS = { seed: SEED, slotMs: CONFIG.weather.slotMinutes * MIN, slotsPerFront: CONFIG.weather.slotsPerFront, rain: CONFIG.weather.rainEnabled, showers: true };

const results = [];
const pageErrors = [];
const out = resultFile('almanac', () => pageErrors);
const allLogs = [];
let a = null;
let b = null;
function record(name, ok, detail = '') {
  results.push({ name, ok });
  out.add(name, ok, detail);
  log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}
async function shot(page, name) {
  if (!SHOTS || !page) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 85 }).catch((e) => log('screenshot failed', name, e.message));
}
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    record(name, true, `${detail ?? ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`.trim());
  } catch (err) {
    record(name, false, String(err?.message ?? err));
    for (const [label, page] of [['A', a], ['B', b]]) await shot(page, `fail-${name.split('.')[0]}-${label}`);
  }
}

let server = null;
function serverWith(extra = {}, label = 'world') {
  return createServer({ port: PORT, env: { ...baseEnv, ...extra }, dataDir: DATA_DIR, label, verbose: VERBOSE, logPrefix: `[almanac] ${label}: ` });
}
async function stopKeep(h) {
  if (!h) return;
  await h.stop();
  allLogs.push(...h.logs().map((l) => `${h.port}: ${l}`));
}
async function http(p, { token, method = 'GET', body, headers = {} } = {}) {
  const r = await fetch(`${server.url}${p}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: r.status, text, json };
}
const adminWeather = async (body) => {
  const r = await http('/api/admin/weather', { token: ADMIN, method: 'POST', body });
  assert(r.status === 200, `admin weather ${JSON.stringify(body)}: ${r.status} ${r.text.slice(0, 200)}`);
  return r.json;
};
const overrideLog = async () => (await http('/api/admin/weather', { token: ADMIN })).json?.log ?? [];
const computedLines = () => [...allLogs, ...(server?.logs() ?? [])].filter((l) => /\[almanac\] computed /.test(l)).length;

// ---------------------------------------------------------------------------------------------------------
// The test's own almanac: @elsewhere/shared's model and the brief's rules, written here independently.
// ---------------------------------------------------------------------------------------------------------
const utcDate = (t) => new Date(t).toISOString().slice(0, 10);
const dayStart = (t) => Math.floor(t / DAY) * DAY;
const round1 = (v) => Math.round(v * 10) / 10;
const weatherForce = (o) => !!o && !o.reset && [o.weather, o.cover, o.season, o.phase].some((v) => v !== undefined && v !== null);
/** Forced windows [from, to): env-forced boots to the next boot; admin windows from a force to the clearing entry, a reset or the next boot. */
function windows(boots, log) {
  const bs = [...boots].sort((x, y) => x.ts - y.ts);
  const w = [];
  bs.forEach((bt, i) => bt.envForced && w.push([bt.ts, bs[i + 1]?.ts ?? Infinity]));
  const admins = log.filter((e) => e.source === 'admin');
  let open = null;
  const state = {};
  for (const ev of [...bs.map((bt) => ({ ts: bt.ts, boot: true })), ...admins.map((e) => ({ ts: e.ts, o: e.override }))].sort((x, y) => x.ts - y.ts || (x.boot ? -1 : 1))) {
    if (ev.boot || ev.o.reset) for (const k of Object.keys(state)) delete state[k];
    else for (const k of ['weather', 'cover', 'season', 'phase']) if (ev.o[k] !== undefined) ev.o[k] === null ? delete state[k] : (state[k] = true);
    const on = Object.keys(state).length > 0;
    if (on && open === null) open = ev.ts;
    if (!on && open !== null) {
      w.push([open, ev.ts]);
      open = null;
    }
  }
  if (open !== null) w.push([open, Infinity]);
  return w;
}
function ownDays({ now, since, boots, log }) {
  const w = windows(boots, log);
  const bs = [...boots].sort((x, y) => x.ts - y.ts);
  const days = [];
  for (let s = Math.max(dayStart(since), dayStart(now) - 13 * DAY); s <= dayStart(now); s += DAY) {
    let snow = 0;
    let rain = 0;
    let forced = 0;
    let off = 0;
    let cover = 0;
    for (let t = s; t < s + DAY; t += Q) {
      if (t < since || t > now || t < bs[0].ts) continue;
      if (w.some(([f, to]) => f < t + Q && to > t)) {
        forced++;
        continue;
      }
      const bootAt = bs.filter((bt) => bt.ts <= t).at(-1);
      if (bootAt && !bootAt.weatherOn) {
        off++;
        continue;
      }
      const m = weatherAt(t, PARAMS);
      if (m.kind === 'snow') snow++;
      if (m.kind === 'rain') rain++;
      cover = Math.max(cover, snowCoverAt(t, PARAMS));
    }
    days.push({ date: utcDate(s), snowHours: round1(snow / 4), rainHours: round1(rain / 4), maxCover: Math.round(cover * 100) / 100, forcedHours: round1(forced / 4), offHours: round1(off / 4) });
  }
  return days;
}
const hoursText = (h) => `${Number.isInteger(h) ? h : h.toFixed(1)} h`;
/** What a cell must show for a day. */
const hoursNumber = (h) => (Number.isInteger(h) ? String(h) : h.toFixed(1));
const cellText = (d, snowmen = 0) => ({ date: d.date, snow: hoursNumber(d.snowHours), rain: hoursNumber(d.rainHours), cover: `${Math.round(d.maxCover * 100)}%`, snowmen: String(snowmen), keeper: d.forcedHours > 0, off: d.offHours > 0 });

/** The cells a page shows. */
async function cellsOf(page) {
  return page.$$eval('[data-testid=almanac-day]', (els) =>
    els.map((e) => ({
      date: e.getAttribute('data-date'),
      snow: e.querySelector('[data-k=snow]')?.textContent ?? '',
      rain: e.querySelector('[data-k=rain]')?.textContent ?? '',
      cover: e.querySelector('[data-k=cover]')?.textContent ?? '',
      snowmen: e.querySelector('[data-k=snowmen]')?.textContent ?? '',
      keeper: !!e.querySelector('[data-testid=almanac-keeper]'),
      off: !!e.querySelector('.almanac__tag--off'),
    })),
  );
}
const tapSel = (page, sel) => (page.__touch ? page.locator(sel).first().tap() : page.locator(sel).first().click());
async function openAlmanac(page) {
  if (!(await page.$('[data-testid=panel-gazette]'))) await tapSel(page, '[data-testid=nav-gazette]');
  await page.waitForSelector('[data-testid=panel-gazette]', { timeout: 15_000 });
  const tab = page.locator('[data-testid=panel-gazette] [role=radio]', { hasText: 'Almanac' });
  if (page.__touch) await tab.tap();
  else await tab.click();
  await page.waitForSelector('[data-testid=almanac-day]', { timeout: 20_000 });
}
async function tabTo(page, name) {
  const tab = page.locator('[data-testid=panel-gazette] [role=radio]', { hasText: name });
  if (page.__touch) await tab.tap();
  else await tab.click();
}
/** Every visible control and whether elementFromPoint at its centre is that control. */
function controlsOf(page) {
  return page.evaluate(() => {
    const sels = { joystick: '[data-testid=joystick]', action: '[data-testid=touch-action]', jump: '[data-testid=touch-jump]', camera: '[data-testid=camera-buttons] > *', nav: 'nav.nav button', close: '[data-testid=sheet-close]', topbar: '[data-testid=topbar] button' };
    const res = [];
    for (const [k, sel] of Object.entries(sels)) {
      let i = 0;
      for (const el of document.querySelectorAll(sel)) {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        if (r.width < 1 || r.height < 1 || cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.05) continue;
        if (r.right < 0 || r.bottom < 0 || r.left > innerWidth || r.top > innerHeight) continue;
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        res.push({ k, i: i++, hit: !!top && (top === el || el.contains(top)), by: top ? `${top.tagName.toLowerCase()}.${String(top.className).split(' ')[0]}` : 'nothing' });
      }
    }
    return res;
  });
}
/** Wait until a page's cells satisfy `pred` (the view refetches on its own: a force, a new snowman). */
async function waitCells(page, pred, label, timeout) {
  const t0 = Date.now();
  let last = [];
  while (Date.now() - t0 < timeout) {
    last = await cellsOf(page).catch(() => []);
    if (last.length && pred(last)) return { cells: last, ms: Date.now() - t0 };
    await sleep(150);
  }
  throw new Error(`${label}: timed out after ${timeout} ms; today ${JSON.stringify(last.at(-1))}`);
}
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
function diff(shown, want) {
  const bad = [];
  if (shown.length !== want.length) bad.push(`${shown.length} cells, expected ${want.length}`);
  for (let i = 0; i < Math.max(shown.length, want.length); i++) if (!same(shown[i], want[i])) bad.push(`${want[i]?.date ?? shown[i]?.date}: shown ${JSON.stringify(shown[i])} want ${JSON.stringify(want[i])}`);
  return bad;
}

// ---------------------------------------------------------------------------------------------------------
const LOW = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
const NO_PERF_PROMPT = `try { localStorage.setItem('elsewhere.perfPrompt.v1', 'answered:0'); } catch {}`;
const ready = (s) => s?.connection === 'connected' && s.local?.ready && s.navReady && s.build?.synced;
/** B's snowman (as e2e:festive-build: open ground west of the square, reachable by touch hops). */
const SNOWMAN = { x: -14.5, z: 5.5 };
const STAND_B = { x: -13, z: 7.5 };

const responses = []; // every /api/almanac body a page got
const pageRequests = { n: 0 };
const suiteStart = Date.now();
let browser = null;
const seeded = {};
try {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  // The fortnight's boot markers, before any server opens the data dir.
  {
    const { createPersistence } = await import(path.join(ROOT, 'server/dist/persistence/index.js'));
    const p = createPersistence({ dataDir: DATA_DIR });
    await p.init();
    const now = Date.now();
    seeded.since = dayStart(now) - 13 * DAY + 9 * HOUR;
    seeded.boots = [
      { ts: seeded.since, envForced: false, weatherOn: true },
      { ts: seeded.since + 4 * DAY, envForced: false, weatherOn: false },
      { ts: seeded.since + 4 * DAY + 5 * HOUR, envForced: false, weatherOn: true },
    ];
    await p.worldState.setKv('almanac:since', seeded.since);
    await p.worldState.setKv('almanac:boots', seeded.boots);
    await p.close();
    log(`seeded since ${new Date(seeded.since).toISOString()} and ${seeded.boots.length} boot entries into ${DATA_DIR}`);
  }
  // Staging boot: a one-minute world day from its start reaches about noon in ~11 s; the later boots keep that time.
  server = serverWith({ DAY_LENGTH_MINUTES: '1' }, 'staging');
  await server.start();
  await sleep(11_000);
  await stopKeep(server);
  server = serverWith({}, 'phase1');
  await server.start();
  log(`server ${server.url}; data dir ${DATA_DIR}`);

  browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'almanac' });
  const pages = [];
  for (const [label, opts, touch] of [
    ['A(desktop)', { viewport: { width: 1440, height: 900 } }, false],
    ['B(phone)', { ...devices['Pixel 7'] }, true],
  ]) {
    const ctx = await browser.newContext({ ...opts, locale: 'en-GB' });
    await ctx.addInitScript(LOW);
    await ctx.addInitScript(NO_PERF_PROMPT);
    const page = await ctx.newPage();
    page.__touch = touch;
    page.on('pageerror', (e) => pageErrors.push(`${label} pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') pageErrors.push(`${label} console.error: ${m.text()}`);
    });
    page.on('request', (r) => {
      if (r.url().includes('/api/almanac')) pageRequests.n++;
    });
    page.on('response', async (r) => {
      if (!r.url().includes('/api/almanac')) return;
      responses.push({ label, status: r.status(), text: await r.text().catch(() => '') });
    });
    pages.push(page);
  }
  [a, b] = pages;
  for (const page of pages) await page.goto(`${server.url}/?autojoin=1`);
  await waitSnap(a, ready, 'A ready');
  await waitSnap(b, ready, 'B ready');

  await check('1. no env force: A and B open the Almanac tab; the 14 days equal the test’s own computation from @elsewhere/shared and the route’s answer', async () => {
    await openAlmanac(a);
    await openAlmanac(b);
    const now = Date.now();
    const want = ownDays({ now, since: seeded.since, boots: seeded.boots, log: await overrideLog() }).map((d) => cellText(d));
    assert(want.length === 14, `own computation has ${want.length} days`);
    const shownA = await cellsOf(a);
    const shownB = await cellsOf(b);
    const badA = diff(shownA, want);
    const badB = diff(shownB, want);
    assert(!badA.length, `A: ${badA.slice(0, 4).join(' | ')}`);
    assert(!badB.length, `B: ${badB.slice(0, 4).join(' | ')}`);
    const tok = await a.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
    const route = await http('/api/almanac', { token: tok });
    assert(route.status === 200 && route.json.enabled === true && route.json.since === seeded.since, `route ${route.status} ${route.text.slice(0, 200)}`);
    assert(same(route.json.days.map((d) => cellText(d, d.snowmen)), want), 'the route’s days differ from the own computation');
    const own = ownDays({ now, since: seeded.since, boots: seeded.boots, log: [] });
    for (let i = 0; i < own.length; i++) {
      const r = route.json.days[i];
      assert(r.snowHours === own[i].snowHours && r.rainHours === own[i].rainHours && r.maxCover === own[i].maxCover && r.offHours === own[i].offHours && r.forcedHours === own[i].forcedHours, `route day ${r.date}: ${JSON.stringify(r)} vs own ${JSON.stringify(own[i])}`);
    }
    const first = await a.textContent('[data-testid=almanac-first-snow]').catch(() => null);
    const snowDays = own.filter((d) => d.snowHours > 0).length;
    return `14 days on both, equal to the own computation (snow on ${snowDays} day(s), ${own.reduce((n, d) => n + d.snowHours, 0).toFixed(1)} h; rain ${own.reduce((n, d) => n + d.rainHours, 0).toFixed(1)} h; off ${own.reduce((n, d) => n + d.offHours, 0)} h on ${own.find((d) => d.offHours)?.date}); max cover ${Math.max(...own.map((d) => d.maxCover))}; ${route.json.days.filter((d) => d.stored).length} stored; first snow line: ${first ?? 'none'}`;
  });

  let cacheNote = '';
  await check('2. an admin snow:0.8 force for 2 minutes: within 5 s both pages show today as set by the keeper; its snow is not counted (before and after the reset)', async () => {
    const req0 = pageRequests.n;
    const comp0 = computedLines();
    const t0 = Date.now();
    await adminWeather({ weather: 'snow:0.8' });
    const today = utcDate(Date.now());
    const keeperToday = (cells) => cells.at(-1)?.date === today && cells.at(-1).keeper;
    const [ra, rb] = await Promise.all([waitCells(a, keeperToday, 'A keeper', 5_000), waitCells(b, keeperToday, 'B keeper', 5_000)]);
    const seenIn = Date.now() - t0;
    const verify = async (label) => {
      const now = Date.now();
      const logNow = await overrideLog();
      const want = ownDays({ now, since: seeded.since, boots: seeded.boots, log: logNow }).map((d) => cellText(d));
      for (const [pl, page] of [['A', a], ['B', b]]) {
        const { cells } = await waitCells(page, (c) => !diff(c, want).length, `${pl} ${label}: equal to the own computation`, 8_000).catch(async (e) => {
          throw new Error(`${e.message}; diff ${diff(await cellsOf(page), want).slice(0, 3).join(' | ')}`);
        });
        assert(cells.at(-1).keeper, `${pl} ${label}: today not set by the keeper`);
      }
      return want.at(-1);
    };
    const during = await verify('during the force');
    const unforced = ownDays({ now: Date.now(), since: seeded.since, boots: seeded.boots, log: [] }).at(-1);
    await sleep(Math.max(0, 2 * MIN - (Date.now() - t0)));
    await adminWeather({ reset: true });
    await sleep(1500);
    const after = await verify('after the reset');
    const entries = (await overrideLog()).slice(-2);
    const reqs = pageRequests.n - req0;
    const comps = computedLines() - comp0;
    cacheNote = `${reqs} page request(s), ${comps} computed → hit rate ${reqs ? Math.round((100 * (reqs - comps)) / reqs) : 0}%`;
    return `keeper on both ${seenIn} ms after the force (A ${ra.ms} ms, B ${rb.ms} ms of polling); window ${new Date(entries[0]?.ts).toISOString().slice(11, 19)}–${new Date(entries[1]?.ts).toISOString().slice(11, 19)} UTC; today during: ${during.snow} snow, keeper ${during.keeper}; after: ${after.snow} snow (unforced it would be ${hoursText(unforced.snowHours)}); cache: ${cacheNote}`;
  });

  let profiles = [];
  await check('3. a restart with WEATHER_FORCE_COVER=0.6: B places a snowman through the UI; today’s count is 1 on both pages; the boot shown forced; no id, name or address in any almanac response', async () => {
    // The pages leave first (a page left open on a stopped server logs refused connections as console errors).
    for (const page of [a, b]) await page.goto('about:blank');
    await stopKeep(server);
    server = serverWith({ WEATHER_FORCE_COVER: '0.6', SEASON_FORCE: 'winter' }, 'phase3');
    await server.start();
    for (const page of [a, b]) await page.goto(`${server.url}/?autojoin=1`);
    await waitSnap(a, ready, 'A ready after the restart');
    await waitSnap(b, (s) => ready(s) && s.weather?.payload?.snowCover >= 0.25, 'B ready with snow on the ground');
    profiles = (await http('/api/admin/players', { token: ADMIN })).json?.players ?? [];
    assert(profiles.length >= 2, `players ${JSON.stringify(profiles).slice(0, 200)}`);
    await openAlmanac(a);
    const today = utcDate(Date.now());
    const before = await cellsOf(a);
    assert(before.at(-1).date === today && before.at(-1).snowmen === '0' && before.at(-1).keeper, `A's today before the snowman: ${JSON.stringify(before.at(-1))}`);
    await hop(b, STAND_B, 1.0, 180_000);
    await openBuild(b);
    await choosePiece(b, 'snowman', { category: 'garden', variant: 'woolly' });
    const placed = await placeHere(b, SNOWMAN.x, SNOWMAN.z);
    assert(placed.kind === 'snowman', `placed ${JSON.stringify(placed)}`);
    await closeBuild(b);
    await openAlmanac(b);
    const one = (c) => c.at(-1)?.date === today && c.at(-1).snowmen === '1' && c.at(-1).keeper;
    const [ra, rb] = await Promise.all([waitCells(a, one, 'A: one snowman today', 15_000), waitCells(b, one, 'B: one snowman today', 15_000)]);
    // The own computation with the env-forced boot (its time: the env entry MQ logged at that boot).
    const logNow = await overrideLog();
    const envEntry = logNow.filter((e) => e.source === 'env').at(-1);
    assert(envEntry && envEntry.override.cover === 0.6, `no env entry for the forced boot: ${JSON.stringify(logNow.slice(-3))}`);
    const want = ownDays({ now: Date.now(), since: seeded.since, boots: [...seeded.boots, { ts: envEntry.ts, envForced: true, weatherOn: true }], log: logNow }).map((d, i, all) => cellText(d, i === all.length - 1 ? 1 : 0));
    const bad = diff(rb.cells, want);
    assert(!bad.length, `B vs own: ${bad.slice(0, 3).join(' | ')}`);
    // Privacy: every almanac body either page got, against every profile id and name and the addresses.
    const secrets = [...profiles.flatMap((p) => [p.profileId, p.name, p.sessionId]), '127.0.0.1', '::1', 'localhost'].filter(Boolean);
    const leaks = responses.filter((r) => secrets.some((s) => r.text.includes(s)));
    assert(!leaks.length, `an id, name or address in ${leaks.length} almanac response(s)`);
    assert(responses.length > 0 && responses.every((r) => r.status === 200), `responses ${responses.map((r) => r.status).join(',')}`);
    await shot(a, 'almanac-desktop');
    await shot(b, 'almanac-phone');
    return `snowman ${placed.id} by B's tap; today ${ra.cells.at(-1).snow} snow, ${ra.cells.at(-1).snowmen} snowman, keeper on both (A ${ra.ms} ms, B ${rb.ms} ms); ${responses.length} almanac responses scanned for ${secrets.length} ids / names / addresses: none`;
  });

  await check('4. B at 390×844 and 844×390: the four tabs and every day cell on screen, uncovered and readable; no control covered', async () => {
    const notes = [];
    for (const [w, h] of [
      [390, 844],
      [844, 390],
    ]) {
      await b.setViewportSize({ width: w, height: h });
      await sleep(800);
      await openAlmanac(b);
      await sleep(400);
      const tabs = await b.evaluate(() =>
        [...document.querySelectorAll('[data-testid=panel-gazette] [role=radio]')].map((el) => {
          const r = el.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return { text: el.textContent, x: r.left, y: r.top, r: r.right, b: r.bottom, hit: !!top && (top === el || el.contains(top)), font: parseFloat(getComputedStyle(el).fontSize) };
        }),
      );
      assert(tabs.length === 4, `${w}×${h}: ${tabs.length} tabs`);
      for (const t of tabs) assert(t.x >= 0 && t.y >= 0 && t.r <= w && t.b <= h && t.hit && t.font >= 11, `${w}×${h}: tab ${JSON.stringify(t)}`);
      const n = await b.locator('[data-testid=almanac-day]').count();
      assert(n === 14, `${w}×${h}: ${n} cells`);
      let minW = Infinity;
      let minFont = Infinity;
      for (let i = 0; i < n; i++) {
        const cell = b.locator('[data-testid=almanac-day]').nth(i);
        await cell.scrollIntoViewIfNeeded();
        const c = await cell.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          const fonts = [...el.querySelectorAll('span')].map((s) => parseFloat(getComputedStyle(s).fontSize));
          const clipped = [...el.querySelectorAll('.almanac__v, .almanac__wd, .almanac__dm, .almanac__tag')].some((s) => s.scrollWidth > s.clientWidth + 1 || s.getBoundingClientRect().right > r.right + 0.5);
          return { date: el.getAttribute('data-date'), x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width, hit: !!top && (top === el || el.contains(top)), font: Math.min(...fonts), clipped };
        });
        assert(c.x >= 0 && c.y >= 0 && c.r <= w && c.b <= h && c.hit, `${w}×${h}: cell ${c.date} not on screen or covered: ${JSON.stringify(c)}`);
        assert(c.w >= 28 && c.font >= 9 && !c.clipped, `${w}×${h}: cell ${c.date} unreadable: ${JSON.stringify(c)}`);
        minW = Math.min(minW, c.w);
        minFont = Math.min(minFont, c.font);
      }
      const rows = await b.evaluate(() => new Set([...document.querySelectorAll('[data-testid=almanac-day]')].map((e) => Math.round(e.getBoundingClientRect().top + window.scrollY))).size);
      // Controls: the Gazette sheet (the same sheet for every tab) may lie over some controls on a phone; the Almanac
      // tab must cover none that the existing tabs leave showing, and the sheet's own close button stays clear.
      const controls = await controlsOf(b);
      const covered = controls.filter((c) => !c.hit);
      const baseline = new Set();
      for (const other of ['Latest issue', 'What’s on', 'Town history']) {
        await tabTo(b, other);
        await sleep(500);
        for (const c of await controlsOf(b)) if (!c.hit) baseline.add(`${c.k}#${c.i}`);
      }
      await tabTo(b, 'Almanac');
      await b.waitForSelector('[data-testid=almanac-day]', { timeout: 20_000 });
      const extra = covered.filter((c) => !baseline.has(`${c.k}#${c.i}`));
      assert(!extra.length && !covered.some((c) => c.k === 'close'), `${w}×${h}: controls the Almanac covers and the other tabs do not: ${JSON.stringify(extra)}`);
      await shot(b, `almanac-phone-${w}x${h}`);
      notes.push(`${w}×${h}: 4 tabs, 14 cells in ${rows} row(s), narrowest ${minW.toFixed(0)} px, smallest text ${minFont} px; ${controls.length - covered.length} of ${controls.length} controls uncovered (${[...new Set(controls.filter((c) => c.hit).map((c) => c.k))].join(', ')}); under the sheet as on the other tabs: ${[...new Set(covered.map((c) => c.k))].join(', ') || 'none'}`);
    }
    await b.setViewportSize(devices['Pixel 7'].viewport);
    return notes.join('; ');
  });

  await check('5. zero console errors; /api/almanac 401 without a session, 429 past the rest limit', async () => {
    const none = await http('/api/almanac');
    const bad = await http('/api/almanac', { token: 'not-a-session-token-0123456789abcdef' });
    assert(none.status === 401 && bad.status === 401, `no session ${none.status}, bad ${bad.status}`);
    const tok = await a.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
    const burst = await Promise.all(Array.from({ length: 45 }, () => http('/api/almanac', { token: tok })));
    const limited = burst.filter((r) => r.status === 429).length;
    assert(limited > 0, `no 429 in a burst of 45 (${burst.map((r) => r.status).join(',')})`);
    await sleep(7000);
    assert((await http('/api/almanac', { token: tok })).status === 200, 'still limited after the refill');
    await sleep(1000);
    assert(pageErrors.length === 0, `console errors: ${pageErrors.slice(0, 5).join(' | ')}`);
    return `401 / 401; ${limited}/45 limited in a burst; 0 console errors on A and B`;
  });
  if (cacheNote) log(`cache (check 2): ${cacheNote}`);
} catch (err) {
  record('script', false, String(err?.stack ?? err));
} finally {
  await browser?.close().catch(() => undefined);
  await stopKeep(server).catch(() => undefined);
}

// The four keys' sizes after the suite (the report), read from the stopped server's data dir.
try {
  const { createPersistence } = await import(path.join(ROOT, 'server/dist/persistence/index.js'));
  const p = createPersistence({ dataDir: DATA_DIR });
  await p.init();
  const sizes = [];
  for (const k of ['almanac:since', 'almanac:boots', 'almanac:snowmen', 'almanac:days']) {
    const v = await p.worldState.getKv(k);
    sizes.push(`${k} ${JSON.stringify(v)?.length ?? 0} B${Array.isArray(v) ? ` (${v.length} entries)` : v && typeof v === 'object' ? ` (${Object.keys(v).length} days)` : ''}`);
  }
  await p.close();
  log(`keys: ${sizes.join('; ')}`);
} catch (err) {
  log('could not read the keys', err?.message ?? err);
}
const errors = allLogs.filter((l) => /\berror\b|unhandled|exception/i.test(l));
record('server logs free of errors', errors.length === 0, errors.length ? errors.slice(0, 5).join(' | ') : `${allLogs.length} lines`);
const failed = results.filter((r) => !r.ok).length;
log(`${results.length - failed}/${results.length} checks passed (${((Date.now() - suiteStart) / 1000).toFixed(0)} s)`);
process.exit(failed ? 1 : 0);
