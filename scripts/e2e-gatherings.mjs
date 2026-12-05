#!/usr/bin/env node
/**
 * Gatherings — "I'll come" (cycle 08, Brief GA): real browsers against the REAL production build.
 *
 *   npm run build && npm run e2e:gatherings
 *
 * Own production server (scripts/lib/server.mjs; port $GATHERINGS_PORT or 2711, fresh temp DATA_DIR) with
 * GATHERING_MIN_PROFILE_AGE_MINUTES=0 GATHERING_LEAD_MINUTES=1 GATHERING_DURATION_MINUTES=2 and an
 * ADMIN_TOKEN. Before it, a staging server on the same data dir registers A's account, and the real server
 * starts with MODERATOR_PROFILES=<A's id> (Brief MO). A: desktop (1440x900, mouse, New York time, registered,
 * a moderator). B: Pixel 7 (touch only, Tokyo time). C: desktop
 * (London time). B and C are guests, each with its own session; a few extra real guests post through a protocol
 * client (their own sessions, the same C2S.gathering a page sends). Low graphics. Start times are whole
 * 5-minute steps (UTC), so the first gathering starts 8-13 minutes after it is posted.
 *
 * Checks (named; exit 0 only if all pass):
 *  1. A posts "Piano night" at the Café from What's on; B sees it with the start in B's own time and "your
 *     time"; B taps I'll come → the count is 1 on both; A sees B's name; B takes it back and does it again
 *  2. C blocks A: C does not see it; C's forged RSVP is refused; A's second post is refused `one_each`
 *  3. At the start, B gets the note; Show me opens the map with the Café marked (and the note keeps clear of
 *     the phone controls at 390x844 and 844x390)
 *  4. A and B walk into the Café during the 2 minutes; after the end an admin Gazette compile has "2 people
 *     gathered at the Café" and no title; a second gathering at the same time with only A present (A waited
 *     at the Workshop for its start) records nothing
 *  5. A title with a word from the filter list shows masked on B; B's report (server-built details with the
 *     stored title) is in the admin reports; admin DELETE of a third gathering removes it from both within
 *     35 s; zero console errors
 *  6. Brief MO: A (a moderator) sees "Remove (moderator)" on another player's gathering and B does not; B's
 *     forged `mod removeNote` (protocol client, B's own token) is refused `not_moderator` (a log line, not in the audit ring); A
 *     removes it and it leaves A's and B's lists within 35 s; the audit has A's removal; zero console errors
 *
 * Env: GATHERINGS_PORT, GATHERINGS_SHOTS (screenshot dir, default docs/screenshots/gatherings; 0 = none),
 * GATHERINGS_CLIENT_DIST (serve another client build), GATHERINGS_VERBOSE=1, E2E_RESULT.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { CONFIG, ROOM_NAME } from '@elsewhere/shared';
import { assert, hopToward, press, sleep, snap, waitSnap } from './lib/browser.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { ROOT, createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.GATHERINGS_PORT ?? 2711);
const SHOTS = shotsDir(process.env.GATHERINGS_SHOTS, 'docs/screenshots/gatherings', ROOT);
const VERBOSE = !!process.env.GATHERINGS_VERBOSE;
const ADMIN = randomBytes(18).toString('hex');
const clientEnv = process.env.GATHERINGS_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.GATHERINGS_CLIENT_DIST) } : {};
const DATA_DIR = tempDir('elsewhere-gatherings-');
const SECRET = randomBytes(32).toString('hex');
const serverOpts = { port: PORT, dataDir: DATA_DIR, label: 'gatherings', verbose: VERBOSE, logPrefix: '[gatherings] server: ' };
const gatheringEnv = {
  ...clientEnv,
  SESSION_SECRET: SECRET,
  ADMIN_TOKEN: ADMIN,
  GATHERING_MIN_PROFILE_AGE_MINUTES: '0',
  GATHERING_LEAD_MINUTES: '1',
  GATHERING_DURATION_MINUTES: '2',
  GATHERINGS_ENABLED: '1',
};
delete process.env.MODERATOR_PROFILES;
const staging = createServer({ ...serverOpts, env: gatheringEnv });
let server = staging;
const BASE = server.url;
const log = (...x) => console.log('[gatherings]', ...x);
const MIN = 60_000;
const STEP = 5 * MIN;
const DURATION = 2 * MIN;

/** Walkable spots (checked against the shared collision and locations). */
const CAFE_A = { x: 14, z: -5 };
const CAFE_B = { x: 13, z: -7 };
const WORKSHOP = { x: 26, z: 9 };

const results = [];
const pageErrors = [];
const out = resultFile('gatherings', () => pageErrors);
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
    log(`FAIL ${name} — ${String(err?.message ?? err)}`);
    for (const [l, p] of Object.entries(pages)) if (p && !p.isClosed()) await shot(p, `fail-${name.split('.')[0]}-${l}`);
  }
}
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label}: pageerror ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(`${label}: ${m.text()}`);
  });
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page
    .screenshot({
      path: path.join(SHOTS, `${name}.jpg`),
      type: 'jpeg',
      quality: 82,
    })
    .catch(() => undefined);
}
const LOW = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
const ready = (s) => s?.local?.ready && s.navReady && s.gatherings?.synced;

async function guest(name) {
  const r = await fetch(`${BASE}/api/session/guest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  assert(r.ok, `guest session ${r.status}`);
  return (await r.json()).token;
}
async function admin(method, p, body) {
  const r = await fetch(`${BASE}${p}`, {
    method,
    headers: {
      authorization: `Bearer ${ADMIN}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  assert(r.ok, `admin ${method} ${p}: ${r.status} ${text.slice(0, 200)}`);
  return JSON.parse(text);
}
/** A real guest's protocol session (its own token): send C2S.gathering and read the answers. */
async function protocolClient(tokenOrName) {
  const token = tokenOrName.length > 40 ? tokenOrName : await guest(tokenOrName);
  const room = await new Client(BASE.replace(/^http/, 'ws')).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token });
  const got = [];
  room.onMessage('*', (type, m) => got.push({ type, m }));
  const ask = async (payload, type = 'gathering_result') => {
    const n = got.length;
    room.send('gathering', payload);
    for (let i = 0; i < 200; i++) {
      const hit = got.slice(n).find((g) => g.type === type);
      if (hit) return hit.m;
      await sleep(50);
    }
    throw new Error(`no ${type} to ${JSON.stringify(payload)}`);
  };
  return { room, got, ask, leave: () => room.leave().catch(() => undefined) };
}
async function openWhatsOn(page) {
  // A tap can be lost while a full-quality page is busy (swiftshader under load): try the nav button again.
  for (let i = 0; i < 3 && !(await page.$('[data-testid=panel-gazette]')); i++) {
    await press(page, '[data-testid=nav-gazette]');
    await page.waitForSelector('[data-testid=panel-gazette]', { state: 'attached', timeout: 30_000 }).catch(() => undefined);
  }
  await page.waitForSelector('[data-testid=panel-gazette]', { state: 'attached', timeout: 5_000 });
  await press(page, '[data-testid=panel-gazette] [role=radio]:has-text("What")');
  await page.waitForSelector('[data-testid=whatson]', { state: 'attached', timeout: 30_000 });
}
async function closeSheets(page) {
  for (let i = 0; i < 3 && (await page.$('[data-testid=sheet-close]')); i++) {
    await press(page, '[data-testid=sheet-close] >> nth=0').catch(() => undefined);
    await sleep(250);
  }
}
const item = (id) => `[data-testid=gathering][data-id="${id}"]`;
const listed = (s, id) => s.gatherings?.list?.find((g) => g.id === id);
/** The local date / time inputs of a UTC instant in the page's own time zone. */
const localInputs = (page, ms) =>
  page.evaluate((t) => {
    const d = new Date(t);
    const p = (n) => String(n).padStart(2, '0');
    return {
      date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
      time: `${p(d.getHours())}:${p(d.getMinutes())}`,
    };
  }, ms);
const hhmm = (ms, timeZone) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(ms));
/** The server's own view of where everyone is (admin route; `location` is the server's). */
const whereIs = async (pid) => (await admin('GET', '/api/admin/players')).players.filter((p) => p.profileId === pid).map((p) => p.location);
/** Every rect of the phone's controls that a new control must keep clear of. */
const CONTROLS = ['[data-testid=joystick]', '[data-testid=touch-action]', '[data-testid=camera-buttons]', 'nav.nav', '.ew-touch-jump'];
/** `overlap: false` for controls inside a sheet (the sheet covers the touch controls; only what is on top counts). */
async function clearOfControls(page, sel, { overlap = true } = {}) {
  await page.locator(sel).first().scrollIntoViewIfNeeded().catch(() => undefined);
  return page.evaluate(
    ([sel, controls]) => {
      const el = document.querySelector(sel);
      if (!el) return { ok: false, why: `${sel} missing` };
      const r = el.getBoundingClientRect();
      const bad = [];
      for (const c of controls)
        for (const x of document.querySelectorAll(c)) {
          const q = x.getBoundingClientRect();
          if (q.width < 1 || q.height < 1) continue;
          if (r.left < q.right && q.left < r.right && r.top < q.bottom && q.top < r.bottom) bad.push(c);
        }
      // Every button of it is the topmost element at its own centre.
      for (const b of el.querySelectorAll('button')) {
        const q = b.getBoundingClientRect();
        const top = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
        if (!top || !(top === b || b.contains(top))) bad.push(`button "${b.textContent || b.getAttribute('aria-label')}" covered by ${top?.className || top?.tagName}`);
      }
      return {
        ok: bad.length === 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
        why: bad.join(', ') || `rect ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)} in ${innerWidth}x${innerHeight}`,
      };
    },
    [sel, overlap ? CONTROLS : []],
  );
}

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const suiteStart = Date.now();
// Staging: A registers an account (a moderator must be a registered profile), then the real server lists A.
const regA = await (async () => {
  await staging.start();
  const r = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: `ash${randomBytes(3).toString('hex')}`, password: `pw-${randomBytes(8).toString('hex')}`, displayName: 'Ash' }),
  });
  const body = await r.json();
  await staging.stop();
  if (!r.ok || body?.profile?.kind !== 'registered') throw new Error(`register A: ${r.status} ${JSON.stringify(body)}`);
  return { token: body.token, id: body.profile.profileId };
})();
server = createServer({ ...serverOpts, env: { ...gatheringEnv, MODERATOR_PROFILES: regA.id } });
await server.start();
log(`server ${BASE}; data dir ${server.dataDir}; moderator ${regA.id}${clientEnv.CLIENT_DIST ? `; client ${clientEnv.CLIENT_DIST}` : ''}`);
const browser = await launchBrowser(chromium, {
  args: SWIFTSHADER_ARGS,
  shots: SHOTS,
  suite: 'gatherings',
});
let a;
let b;
let c;
let first = '';
let firstAt = 0;
let second = '';
let tokC = '';
let tokB = '';
let pidA = '';
let pidB = '';
let nameB = '';
let aToCafe = null;
const cleanup = [];
try {
  const tokA = regA.token;
  tokB = await guest('Birch');
  tokC = await guest('Cedar');
  const ctx = async (opts, token, label, tz) => {
    const x = await browser.newContext({
      ...opts,
      locale: 'en-GB',
      timezoneId: tz,
    });
    await x.addInitScript(LOW);
    await x.addInitScript(`try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(token)}); } catch {}`);
    const p = await x.newPage();
    watch(p, label);
    return p;
  };
  a = await ctx({ viewport: { width: 1440, height: 900 } }, tokA, 'A(desktop)', 'America/New_York');
  b = await ctx({ ...devices['Pixel 7'] }, tokB, 'B(phone)', 'Asia/Tokyo');
  c = await ctx({ viewport: { width: 1280, height: 800 } }, tokC, 'C(desktop)', 'Europe/London');
  b.__touch = true;
  Object.assign(pages, { A: a, B: b, C: c });
  for (const p of [a, b, c]) await p.goto(`${BASE}/?autojoin=1`);
  const [sa, sb] = [await waitSnap(a, (s) => ready(s) && s.mod?.moderator === true, 'A joined as a moderator', 120_000), await waitSnap(b, ready, 'B joined', 120_000)];
  await waitSnap(c, ready, 'C joined', 120_000);
  {
    const players = (await admin('GET', '/api/admin/players')).players;
    pidA = players.find((p) => p.sessionId === sa.sessionId)?.profileId ?? '';
    pidB = players.find((p) => p.sessionId === sb.sessionId)?.profileId ?? '';
    nameB = players.find((p) => p.sessionId === sb.sessionId)?.name ?? 'Birch';
  }
  assert(pidA && pidB, `profile ids A ${pidA} B ${pidB}`);
  for (const [p, l] of [
    [a, 'A'],
    [b, 'B'],
    [c, 'C'],
  ])
    assert((await snap(p)).gatherings.list.length === 0, `${l} starts with an empty list (nothing pre-seeded)`);

  await check('1. A posts "Piano night" at the Café; B sees it in B’s own time; I’ll come → 1 on both; A sees B’s name; B takes it back and does it again', async () => {
    await openWhatsOn(b);
    await b.waitForSelector('[data-testid=whatson-empty]', {
      timeout: 30_000,
    });
    await shot(b, 'gatherings-phone-empty');
    await openWhatsOn(a);
    await a.waitForSelector('[data-testid=whatson-empty]', {
      timeout: 30_000,
    });
    await press(a, '[data-testid=gathering-new]');
    await a.waitForSelector('[data-testid=gathering-form]', {
      timeout: 30_000,
    });
    // 8 to 13 minutes ahead, on a whole step: time for checks 1-2 and the walks before it starts.
    firstAt = Math.ceil((Date.now() + 8 * MIN) / STEP) * STEP;
    const li = await localInputs(a, firstAt);
    await a.fill('[data-testid=gathering-title-input]', 'Piano night');
    await a.selectOption('[data-testid=gathering-place]', 'cafe');
    await a.fill('[data-testid=gathering-date]', li.date);
    await a.fill('[data-testid=gathering-time-input]', li.time);
    await press(a, '[data-testid=gathering-post]');
    const sa1 = await waitSnap(a, (s) => s.gatherings.list.some((g) => g.mine && g.title === 'Piano night'), 'A sees the posted gathering', 30_000);
    const g = sa1.gatherings.list.find((x) => x.mine);
    first = g.id;
    assert(g.place === 'cafe' && g.startsAt === firstAt && g.endsAt === firstAt + DURATION && g.going === 0, `posted ${JSON.stringify(g)}`);
    // B: the start in Tokyo time, labelled as B's own time.
    const sb1 = await waitSnap(b, (s) => !!listed(s, first), 'B sees it', 30_000);
    assert(!listed(sb1, first).mine && listed(sb1, first).going === 0, `B's view ${JSON.stringify(listed(sb1, first))}`);
    await b.waitForSelector(`${item(first)} [data-testid=gathering-time]`, {
      timeout: 30_000,
    });
    const whenB = (await b.textContent(`${item(first)} [data-testid=gathering-when]`)).trim();
    const whenA = (await a.textContent(`${item(first)} [data-testid=gathering-when]`)).trim();
    const tokyo = hhmm(firstAt, 'Asia/Tokyo');
    const ny = hhmm(firstAt, 'America/New_York');
    assert(whenB.includes(tokyo) && /your time/.test(whenB), `B reads "${whenB}" (Tokyo ${tokyo})`);
    assert(whenA.includes(ny) && /your time/.test(whenA), `A reads "${whenA}" (New York ${ny})`);
    assert((await b.textContent(`${item(first)} [data-testid=gathering-title]`)).trim() === 'Piano night', 'B title');
    for (const vp of [
      { width: 390, height: 844 },
      { width: 844, height: 390 },
    ]) {
      await b.setViewportSize(vp);
      await sleep(700);
      const rsvp = await clearOfControls(b, `${item(first)} .whatson__actions`, { overlap: false });
      assert(rsvp.ok, `B's I'll come at ${vp.width}x${vp.height}: ${rsvp.why}`);
      const plan = await clearOfControls(b, '[data-testid=gathering-new]', { overlap: false });
      assert(plan.ok, `B's Plan a gathering at ${vp.width}x${vp.height}: ${plan.why}`);
    }
    await b.setViewportSize(devices['Pixel 7'].viewport);
    await sleep(700);
    await shot(a, 'gatherings-desktop-whatson-posted');
    await press(b, `${item(first)} [data-testid=gathering-rsvp]`);
    const going = (n) => (s) => listed(s, first)?.going === n;
    await waitSnap(b, (s) => going(1)(s) && listed(s, first).iAmGoing, 'B: 1, me', 30_000);
    await waitSnap(a, (s) => going(1)(s) && (listed(s, first).goingNames ?? []).includes(nameB), 'A: 1 with B’s name', 30_000);
    await a.waitForSelector(`${item(first)} [data-testid=gathering-names]:has-text("${nameB}")`, { timeout: 30_000 });
    const countA = (await a.textContent(`${item(first)} [data-testid=gathering-count]`)).trim();
    const countB = (await b.textContent(`${item(first)} [data-testid=gathering-count]`)).trim();
    assert(/^1 person/.test(countA) && /^1 person/.test(countB), `counts "${countA}" / "${countB}"`);
    // B never sees the names (only the poster does).
    assert(!(await b.$(`${item(first)} [data-testid=gathering-names]`)) && !listed(await snap(b), first).goingNames, 'B sees names');
    await shot(a, 'gatherings-desktop-whatson-names');
    await shot(b, 'gatherings-phone-whatson-going');
    await press(b, `${item(first)} [data-testid=gathering-unrsvp]`);
    await waitSnap(b, going(0), 'B: 0 after taking it back', 30_000);
    await waitSnap(a, (s) => going(0)(s) && !(listed(s, first).goingNames ?? []).length, 'A: 0', 30_000);
    await press(b, `${item(first)} [data-testid=gathering-rsvp]`);
    await waitSnap(b, (s) => going(1)(s) && listed(s, first).iAmGoing, 'B: 1 again', 30_000);
    await waitSnap(a, going(1), 'A: 1 again', 30_000);
    return `${first} at ${new Date(firstAt).toISOString()}; A reads "${whenA}", B reads "${whenB}"; A: "${countA}", names [${nameB}]; take back → 0 → 1`;
  });

  await check('2. C blocks A: C does not see it; C’s forged RSVP is refused; A’s second post is refused one_each', async () => {
    assert(first, 'no first gathering');
    await openWhatsOn(c);
    await c.waitForSelector(item(first), { timeout: 30_000 });
    await closeSheets(c);
    // C's own second session (C's token) blocks A by profile id, as the player card does.
    const f = await protocolClient(tokC);
    cleanup.push(f.leave);
    await sleep(400);
    f.room.send('block', { profileId: pidA });
    for (let i = 0; i < 100 && !f.got.some((x) => x.type === 'moderation' && x.m.action === 'blocked'); i++) await sleep(50);
    assert(
      f.got.some((x) => x.type === 'moderation' && x.m.action === 'blocked'),
      'no block ack',
    );
    await openWhatsOn(c);
    await waitSnap(c, (s) => s.gatherings.synced && !listed(s, first), 'C no longer lists it', 30_000);
    await c.waitForSelector('[data-testid=whatson-empty]', {
      timeout: 30_000,
    });
    assert(!(await c.$(item(first))), 'C still shows it');
    const forged = await f.ask({ action: 'rsvp', id: first });
    const missing = await f.ask({
      action: 'rsvp',
      id: 'gat_00000000-0000-0000-0000-000000000000',
    });
    assert(!forged.ok && forged.reason === 'not_found' && forged.text === missing.text, `forged RSVP answered ${JSON.stringify(forged)} (missing: ${JSON.stringify(missing)})`);
    const acked = f.got.findIndex((x) => x.type === 'moderation' && x.m.action === 'blocked');
    await sleep(1100); // list is answered at most once a second per session
    const listAfter = await f.ask({ action: 'list' }, 'gatherings');
    assert(!listAfter.gatherings.some((g) => g.id === first), 'C’s session is still sent A’s gathering');
    assert(
      f.got
        .slice(acked)
        .filter((x) => x.type === 'gatherings')
        .every((x) => !x.m.gatherings.some((g) => g.id === first)),
      'a list after the block carried A’s gathering',
    );
    const sa = await snap(a);
    assert(listed(sa, first).going === 1, `A's count changed: ${listed(sa, first).going}`);
    await f.leave();
    // A tries a second one.
    await press(a, '[data-testid=gathering-new]');
    await a.waitForSelector('[data-testid=gathering-form]', {
      timeout: 30_000,
    });
    await a.fill('[data-testid=gathering-title-input]', 'Second one');
    await a.selectOption('[data-testid=gathering-place]', 'town_hall');
    await press(a, '[data-testid=gathering-post]');
    await a.waitForSelector('[data-testid=gathering-result][data-reason=one_each]', { timeout: 30_000 });
    const text = (await a.textContent('[data-testid=gathering-result]')).trim();
    assert((await snap(a)).gatherings.list.filter((g) => g.mine).length === 1, 'A has two');
    await shot(a, 'gatherings-desktop-one-each');
    await closeSheets(a);
    await closeSheets(c);
    await c.context().close();
    delete pages.C;
    return `C's list lost it after the block; forged RSVP → ${forged.reason} ("${forged.text}", same as a missing id); A's second post → one_each ("${text}")`;
  });

  // The second gathering, at the same time at the Workshop, posted by another real guest who then leaves.
  if (firstAt) {
    const p = await protocolClient('Dune');
    const r = await p.ask({
      action: 'post',
      title: 'Quiet hour',
      place: 'workshop',
      startsAt: firstAt,
    });
    assert(r.ok, `second gathering: ${JSON.stringify(r)}`);
    second = r.id;
    await p.leave();
    log(`second gathering ${second} (Workshop, same start) posted by Dune, who left`);
  }

  await check('3. At the start, B gets the note; Show me opens the map with the Café marked', async () => {
    assert(first, 'no first gathering');
    await closeSheets(b);
    // Before it starts: A waits at the Workshop, B walks to the Café.
    await Promise.all([hopToward(a, WORKSHOP, 1.5, 240_000), hopToward(b, CAFE_B, 1.5, 300_000)]);
    assert(Date.now() < firstAt, `the walks took until ${new Date().toISOString()} (start ${new Date(firstAt).toISOString()})`);
    assert((await whereIs(pidA)).includes('workshop') && (await whereIs(pidB)).includes('cafe'), `server locations A ${await whereIs(pidA)} B ${await whereIs(pidB)}`);
    assert(!(await b.$('[data-testid=gathering-toast]')), 'note before the start');
    // A: from 7 s after the start (an attendance tick at the Workshop), into the Café.
    aToCafe = (async () => {
      while (Date.now() < firstAt + 7000) await sleep(500);
      assert((await whereIs(pidA)).includes('workshop'), 'A left the Workshop early');
      await hopToward(a, CAFE_A, 1.5, 90_000);
      return Date.now();
    })();
    aToCafe.catch(() => undefined);
    // The readings prompt (Brief PR; due after 5 minutes of play on a phone) may be up now; the note takes the slot.
    const readingsBefore = !!(await b.$('[data-testid=perf-prompt]'));
    await b.waitForSelector('[data-testid=gathering-toast]', {
      timeout: firstAt - Date.now() + 30_000,
    });
    const lag = Date.now() - firstAt;
    const text = (await b.textContent('[data-testid=gathering-toast] .toast__text')).trim();
    assert(text === 'Piano night is starting at the Café', `note "${text}"`);
    assert(!(await a.$('[data-testid=gathering-toast]')), 'the poster got a note');
    await shot(b, 'gatherings-phone-start-note');
    const sizes = [];
    let jumpSeen = false;
    for (const vp of [
      { width: 390, height: 844 },
      { width: 844, height: 390 },
    ]) {
      await b.setViewportSize(vp);
      await sleep(700);
      const r = await clearOfControls(b, '[data-testid=gathering-toast]');
      assert(r.ok, `note at ${vp.width}x${vp.height}: ${r.why}`);
      // Brief PR: one prompt at a time — the readings prompt is never on screen with the note.
      assert(!(await b.$('[data-testid=perf-prompt]')), `the readings prompt is on screen with the note at ${vp.width}x${vp.height}`);
      jumpSeen ||= !!(await b.$('.ew-touch-jump'));
      sizes.push(`${vp.width}x${vp.height} ok`);
    }
    await b.setViewportSize(devices['Pixel 7'].viewport);
    await sleep(700);
    await press(b, '[data-testid=gathering-toast-show]');
    await b.waitForSelector('[data-testid=panel-map]', { timeout: 30_000 });
    await b.waitForSelector(`[data-testid="map-gathering-${first}"]`, {
      timeout: 30_000,
    });
    const label = await b.getAttribute(`[data-testid="map-gathering-${first}"]`, 'data-label');
    assert(label === 'Now: Piano night', `marker ${label}`);
    assert(!(await b.$('[data-testid=gathering-toast]')), 'note still up after Show me');
    await shot(b, 'gatherings-phone-map-marker');
    await closeSheets(b);
    assert(jumpSeen, 'no jump button on the phone to check against');
    return `note ${lag} ms after the start: "${text}"; readings prompt ${readingsBefore ? 'was up and yielded to it' : 'was not up'}; clear of the controls incl. the jump button (${sizes.join(', ')}); map marks the Café ("${label}")`;
  });

  await check('4. A and B walk into the Café during the 2 minutes; the Gazette has "2 people gathered at the Café" and no title; with only A at the second, nothing', async () => {
    assert(aToCafe, 'A never set off');
    const arrived = await aToCafe;
    assert(arrived < firstAt + DURATION - 5000, `A reached the Café at +${Math.round((arrived - firstAt) / 1000)} s (the gathering lasts ${DURATION / 1000} s)`);
    assert((await whereIs(pidA)).includes('cafe') && (await whereIs(pidB)).includes('cafe'), 'server locations: both in the Café');
    while (Date.now() < firstAt + DURATION + 4000) await sleep(500);
    await waitSnap(a, (s) => !listed(s, first) && !listed(s, second), 'both gatherings over on A', 30_000);
    const mem = await (await fetch(`${BASE}/api/memory?kind=gathering_held&limit=10`)).json();
    const events = mem.events ?? [];
    assert(events.length === 1, `gathering_held events: ${JSON.stringify(events)}`);
    assert(events[0].data?.count === 2 && events[0].locationId === 'cafe' && events[0].actors.length === 0, `event ${JSON.stringify(events[0])}`);
    const { issue } = await admin('POST', '/api/admin/gazette/compile', {
      periodStart: suiteStart,
      periodEnd: Date.now(),
    });
    assert(issue, 'no issue compiled');
    const art = issue.articles.find((x) => x.templateId === 'gathering_held');
    assert(art && art.body.includes('2 people gathered at the Café'), `article ${JSON.stringify(art)} in ${issue.articles.map((x) => x.templateId).join(',')}`);
    const all = JSON.stringify(issue);
    assert(!/Piano night|Quiet hour/.test(all), 'a title reached the Gazette');
    assert(!all.includes('gathered at the Workshop'), 'the Workshop one was announced');
    return `memory: 1 gathering_held {count 2, cafe, no actors}; Gazette "${art.headline}": "${art.body}"; the Workshop one (only A): nothing; A arrived +${Math.round((arrived - firstAt) / 1000)} s`;
  });

  await check('5. A filtered word shows masked on B; B’s report is in the admin reports; admin DELETE of a third gathering removes it from both within 35 s; zero console errors', async () => {
    const t = Math.ceil((Date.now() + 10 * MIN) / STEP) * STEP;
    const p2 = await protocolClient('Elm');
    const r2 = await p2.ask({
      action: 'post',
      title: 'Bad shit karaoke',
      place: 'town_square',
      startsAt: t,
    });
    assert(r2.ok, `masked post ${JSON.stringify(r2)}`);
    await p2.leave();
    const p3 = await protocolClient('Fir');
    const r3 = await p3.ask({
      action: 'post',
      title: 'Sunset swim',
      place: 'waterfront',
      startsAt: t + STEP,
    });
    assert(r3.ok, `third post ${JSON.stringify(r3)}`);
    await p3.leave();
    await openWhatsOn(b);
    await b.waitForSelector(`${item(r2.id)} [data-testid=gathering-title]`, {
      timeout: 30_000,
    });
    const shown = (await b.textContent(`${item(r2.id)} [data-testid=gathering-title]`)).trim();
    assert(shown === 'Bad s*** karaoke', `B sees "${shown}"`);
    await b.locator(`${item(r2.id)}`).scrollIntoViewIfNeeded();
    await shot(b, 'gatherings-phone-whatson-masked');
    await press(b, `${item(r2.id)} [data-testid=gathering-report]`);
    await press(b, `${item(r2.id)} [data-testid=gathering-report-yes]`);
    await b.waitForSelector('[data-testid=gathering-result][data-ok=yes]', {
      timeout: 30_000,
    });
    const { reports } = await admin('GET', '/api/admin/reports?limit=20');
    const rep = reports.find((x) => (x.details ?? '').includes(r2.id));
    assert(rep && rep.reporterProfileId === pidB && rep.details.includes('"Bad s*** karaoke"') && rep.details.startsWith(`Gathering ${r2.id}:`), `report ${JSON.stringify(rep)}`);
    // The third: listed on both, then removed by the admin route.
    await waitSnap(a, (s) => !!listed(s, r3.id), 'A lists the third', 30_000);
    await waitSnap(b, (s) => !!listed(s, r3.id), 'B lists the third', 30_000);
    const del0 = Date.now();
    await admin('DELETE', `/api/admin/notes/${r3.id}`);
    await Promise.all([waitSnap(a, (s) => !listed(s, r3.id), 'gone on A', 35_000), waitSnap(b, (s) => !listed(s, r3.id), 'gone on B', 35_000)]);
    const took = Date.now() - del0;
    assert(took <= 35_000, `removal took ${took} ms`);
    await b.waitForSelector(item(r3.id), {
      state: 'detached',
      timeout: 5_000,
    });
    await shot(b, 'gatherings-phone-whatson-after-removal');
    await closeSheets(b);
    // The posting form on the phone (screenshot only; B posts nothing).
    await openWhatsOn(b);
    await press(b, '[data-testid=gathering-new]');
    await b.waitForSelector('[data-testid=gathering-form]', {
      timeout: 30_000,
    });
    await b.fill('[data-testid=gathering-title-input]', 'Tea by the fountain');
    await b.locator('[data-testid=gathering-form]').scrollIntoViewIfNeeded();
    await shot(b, 'gatherings-phone-form');
    await closeSheets(b);
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return `B sees "${shown}"; report ${rep.id}: "${rep.details}"; admin DELETE gone from A and B in ${(took / 1000).toFixed(1)} s; no console errors`;
  });

  await check('6. A moderator removes a gathering and it leaves everyone’s list; a non-moderator’s forged removal is refused, changes nothing and is a log line only (not in the audit ring)', async () => {
    const t = Math.ceil((Date.now() + 10 * MIN) / STEP) * STEP;
    const pg = await protocolClient('Gale');
    const rg = await pg.ask({ action: 'post', title: 'Kite flying', place: 'waterfront', startsAt: t });
    assert(rg.ok, `Gale's post ${JSON.stringify(rg)}`);
    await pg.leave();
    await waitSnap(a, (s) => !!listed(s, rg.id), 'A lists Gale’s gathering', 30_000);
    await waitSnap(b, (s) => !!listed(s, rg.id), 'B lists Gale’s gathering', 30_000);
    assert((await snap(b)).mod?.moderator === false, 'B thinks it is a moderator');
    // B: no moderator button; B's own session forges MO's removeNote anyway.
    await openWhatsOn(b);
    await b.waitForSelector(item(rg.id), { state: 'attached', timeout: 30_000 });
    assert(!(await b.$(`${item(rg.id)} [data-testid=gathering-mod-remove]`)), 'B has the moderator button');
    await closeSheets(b);
    const fb = await protocolClient(tokB);
    cleanup.push(fb.leave);
    await sleep(400);
    const n0 = fb.got.length;
    fb.room.send('mod', { action: 'removeNote', noteId: rg.id });
    let forged = null;
    for (let i = 0; i < 200 && !forged; i++) {
      forged = fb.got.slice(n0).find((x) => x.type === 'mod_result')?.m ?? null;
      if (!forged) await sleep(50);
    }
    await fb.leave();
    assert(forged && !forged.ok && forged.reason === 'not_moderator', `B's forged removal answered ${JSON.stringify(forged)}`);
    await sleep(1500);
    assert(!!listed(await snap(a), rg.id) && !!listed(await snap(b), rg.id), 'the forged removal took it down');
    // A: Remove (moderator) → Yes.
    await openWhatsOn(a);
    await a.waitForSelector(`${item(rg.id)} [data-testid=gathering-mod-remove]`, { timeout: 30_000 });
    await shot(a, 'gatherings-desktop-moderator');
    await press(a, `${item(rg.id)} [data-testid=gathering-mod-remove]`);
    await press(a, `${item(rg.id)} [data-testid=gathering-remove-yes]`);
    const t0 = Date.now();
    await waitSnap(a, (s) => s.mod?.last?.action === 'removeNote' && s.mod.last.ok === true, 'A’s removeNote answered ok', 30_000);
    await Promise.all([waitSnap(a, (s) => !listed(s, rg.id), 'gone on A', 35_000), waitSnap(b, (s) => !listed(s, rg.id), 'gone on B', 35_000)]);
    const took = Date.now() - t0;
    assert(took <= 35_000, `moderator removal took ${took} ms`);
    await closeSheets(a);
    const { audit } = await admin('GET', '/api/admin/moderators');
    const mine = audit.find((e) => e.moderatorId === pidA && e.action === 'removeNote' && e.target === rg.id && e.ok === true);
    assert(mine, `audit ${JSON.stringify(audit.slice(0, 6))}`);
    // Since eb6cc1a a non-moderator's refusals never reach the audit ring: a log line only (as e2e:moderate check 1).
    const inRing = audit.filter((e) => e.moderatorId === pidB);
    assert(inRing.length === 0, `B's refusal in the audit ring: ${JSON.stringify(inRing)}`);
    const lines = server.logs().filter((l) => l.includes(`[mod] ${pidB} `) && l.includes('removeNote') && l.includes('not_moderator'));
    assert(lines.length >= 1, `no log line for B's refused removeNote`);
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return `B forged removeNote → ${forged.reason} ("${forged.text}"), still listed; A removed it, gone from A and B in ${(took / 1000).toFixed(1)} s; audit ring: A ok, nothing from B (${lines.length} log line); no console errors`;
  });
} catch (err) {
  results.push({ name: 'script', ok: false });
  out.add('script', false, String(err?.stack ?? err));
  log(`FAIL script — ${String(err?.stack ?? err)}`);
} finally {
  for (const f of cleanup) await f().catch(() => undefined);
  await browser.close().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
log(`${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
