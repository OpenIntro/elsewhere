#!/usr/bin/env node
/**
 * Things by your home's door (cycle 04, Brief HD), end to end: real browsers
 * against the REAL production build (server/src/homes/door.ts, letters).
 *
 *   npm run build && npm run e2e:homedoor
 *
 * Spawns its own production server (scripts/lib/server.mjs; port $HOMEDOOR_PORT
 * or 2678, fresh temp DATA_DIR unless $HOMEDOOR_DATA_DIR). Client A: desktop
 * 1440x900 (mouse), the home owner. Client B: Pixel 7 emulation (touch only;
 * it walks by tap-to-move). Low graphics.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A's home (a 4 x 4 hut staged through the real server path with A's own token, then home_set)
 *     shows a letterbox and a guest book on both clients, at the same spots, < 250 triangles each
 *  2. B writes to A from A's player card (the card route) and sees only "Posted."; A reads it at A's
 *     letterbox; B opening A's letterbox (forged interact / list, B's own token) gets nothing
 *  3. B signs A's book from inside; A (book open) sees it live and takes it down; it is gone on B
 *  4. A blocks B; B's next signing is refused with "You can’t sign this book."
 *  5. zero console / page errors on every page
 *  6. (Brief ML) B writes to A (A has a home): A gets the letter note once, A's Home badge reads 1, A's map
 *     labels the Post House and marks it and A's home, A's own letterbox flag is up on A's screen; on B's
 *     screen A's flag is down and B's map marks nothing
 *  7. (Brief ML) A writes to B (phone, no home): B's note covers none of the joystick, the action button or
 *     the camera buttons (elementFromPoint at 390x844 and 844x390); B reads at the Post House pigeonholes;
 *     B's badge and markers clear within 2 s; zero console / page errors
 *
 * The server runs with BUILD_RANGE=400 (the staging client does not walk) and
 * DAY_LENGTH_MINUTES=1: check 4 needs B's once-a-world-day signature back, so
 * B waits for the next world day (≤ 1 min) and reopens the book. The once-a-day
 * rule itself is covered by server/test/homeDoor.test.ts.
 * Env: HOMEDOOR_PORT, HOMEDOOR_DATA_DIR, HOMEDOOR_SHOTS (default none), HOMEDOOR_CLIENT_DIST
 * (serve another client build), HOMEDOOR_VERBOSE=1, E2E_RESULT.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@colyseus/sdk';
import { CONFIG, HOME_BOOK_REFUSED_TEXT, HOME_DOOR_RADIUS, LETTER_POSTED_TEXT, ROOM_NAME, addInteractableResolver } from '@elsewhere/shared';
import { assert, onCanvas, press, query, sleep, snap, tapOrClick, waitSnap } from './lib/browser.mjs';
import { closePanel, hop, useThing } from './lib/phone.mjs';
import { createServer } from './lib/server.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { builderClient } from './lib/seed.mjs';
import { HUT, interiorScene } from './e2e-built-interiors.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.HOMEDOOR_PORT ?? 2678);
const SHOTS = shotsDir(process.env.HOMEDOOR_SHOTS, null, ROOT);
// LETTERS_PER_PAIR_PER_DAY: check 6 sends B → A a second time the same day (the cap itself is server-tested).
const env = { BUILD_RANGE: '400', DAY_LENGTH_MINUTES: '1', LETTERS_PER_PAIR_PER_DAY: '3',...(process.env.HOMEDOOR_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.HOMEDOOR_CLIENT_DIST) } : {}) };
const server = createServer({ port: PORT, env, label: 'homedoor', verbose: !!process.env.HOMEDOOR_VERBOSE, tmpPrefix: 'elsewhere-homedoor-', ...(process.env.HOMEDOOR_DATA_DIR ? { dataDir: process.env.HOMEDOOR_DATA_DIR } : {}) });
const BASE = server.url;

const log = (...x) => console.log('[homedoor]', ...x);
const pageErrors = [];
const out = resultFile('homedoor', () => pageErrors);
const results = [];
let a;
let b;
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  out.add(name, ok, detail);
  console.log(`[homedoor] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    record(name, true, `${detail ?? ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`.trim());
  } catch (err) {
    record(name, false, String(err?.message ?? err));
    for (const [label, page] of [['A', a], ['B', b]]) if (page) await shot(page, `fail-${name.split('.')[0]}-${label}`);
  }
}
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label} pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(`${label} console.error: ${m.text()}`);
  });
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 82 }).catch((e) => log('screenshot failed', name, e.message));
}
const ready = (s) => s?.local?.ready && s.build?.synced && s.homes?.synced && s.letters?.synced && s.homeDoor && s.navReady;
const text = async (page, sel) => ((await page.textContent(sel).catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();

/** A protocol client holding an existing session token (a "modified client"): records every message. */
async function forger(token) {
  const room = await new Client(BASE).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token });
  const got = [];
  room.onMessage('*', (type, m) => got.push({ type, m }));
  return { room, got, leave: () => room.leave().catch(() => undefined) };
}

/** Tap (touch) / click another player's character until their player card opens. */
async function openPlayerCard(page, sessionId) {
  const kind = page.__touch ? 'touch' : 'mouse';
  for (let i = 0; i < 30; i++) {
    const s = await snap(page);
    const p = s.players.find((q) => q.id === sessionId);
    assert(p, `no player ${sessionId} in the room state`);
    const at = await query(page, 'worldToScreen', p.x, p.z);
    if (at) {
      for (const dy of [30, 40, 20, 50, 12, 60]) {
        const pk = await query(page, 'pick', at.x, at.y - dy, kind);
        if (pk?.kind === 'player' && pk.id === sessionId && (await onCanvas(page, at.x, at.y - dy))) {
          await tapOrClick(page, at.x, at.y - dy);
          if (await page.waitForSelector('[data-testid=player-card]', { timeout: 6000 }).then(() => true, () => false)) return;
          break;
        }
      }
    }
    await sleep(500);
  }
  throw new Error(`could not open the player card of ${sessionId}`);
}

/** The door things as the clients see them, so the shared lib helpers (useThing) can find them by id. */
const doorThings = new Map();
addInteractableResolver((id) => doorThings.get(id));
function learnDoorThings(home) {
  for (const [kind, spot] of [
    ['home_letterbox', home.letterbox],
    ['home_book', home.book],
  ]) {
    doorThings.set(spot.id, { id: spot.id, kind, name: kind, locationId: 'residential', position: { x: spot.x, z: spot.z }, yaw: 0, prompt: '', synced: false, radius: HOME_DOOR_RADIUS });
  }
}

const scene = interiorScene();
const MSG = 'Dear neighbour, I left you this at your door. — B';
const LINE = 'What a lovely little hut!';
const DOORSTEP = { x: -18.8, z: 5.4 };
/** Inside the hut, a step from the doorway (-19, 3). */
const INSIDE_B = { x: -18.6, z: 1.7 };
/** B (touch) in through the doorway: to the doorstep, then a tap inside (tap-to-move routes through the doorway). */
async function walkInB() {
  const s = await snap(b);
  const inHut = (q) => q.x > HUT.x0 && q.x < HUT.x1 && q.z > HUT.z0 && q.z < HUT.z1;
  if (inHut(s.local)) return;
  await hop(b, DOORSTEP, 1.0, 180_000);
  await hop(b, INSIDE_B, 1.0, 120_000);
}
/**
 * Brief TJ (cycle 12): the page's last pointer downs (where, on what), for the log when a sheet was found open
 * that the suite did not open. Installed on B after it joins.
 */
async function logTaps(page) {
  await page.evaluate(() => {
    if (window.__tjTaps) return;
    const log = (window.__tjTaps = []);
    window.addEventListener(
      'pointerdown',
      (e) => {
        const up = e.target?.closest?.('[data-testid]');
        const pick = window.__ELSEWHERE__?.query?.('pick', e.clientX, e.clientY, 'touch') ?? null;
        log.push({ t: Math.round(performance.now()), x: Math.round(e.clientX), y: Math.round(e.clientY), on: `${e.target?.tagName}${up ? `<${up.getAttribute('data-testid')}>` : ''}`, pick: pick ? `${pick.kind}:${pick.id}` : null });
        if (log.length > 12) log.shift();
      },
      true,
    );
  });
}
/**
 * Brief TJ (cycle 12): close a sheet the suite did not open, by its own state (snapshot().ui.panel), before
 * looking for a thing behind it. Diagnosis (cycle 11 run B, --jobs 2, load 8-12): check 3 failed with B's
 * `profile` sheet (A's player card) open over the book's aim point (263, 426; the sheet's header) while B's
 * prompt target was A; useThing aims at the book every 600 ms for 180 s and never closes a sheet, and hop()
 * returns once B has arrived without closing a sheet its last tap opened. Logged with B's last pointer downs.
 */
async function closeStraySheet(page, where) {
  const s = await snap(page);
  if (!s.ui?.panel) return;
  const taps = await page.evaluate(() => (window.__tjTaps ?? []).slice(-6)).catch(() => null);
  log(`${where}: a "${s.ui.panel}" sheet the suite did not open is up (prompt target ${JSON.stringify(s.target)}, at (${s.local.x.toFixed(2)}, ${s.local.z.toFixed(2)}), ${Math.round(performance.now())} ms); last pointer downs ${JSON.stringify(taps)}; closing it`);
  await closePanel(page);
  await waitSnap(page, (q) => !q.ui?.panel, `${where}: the stray sheet closed`, 15_000);
}
const NEAR_A = { x: -16.6, z: 6.6 };
let sidA = '';
let sidB = '';
let pidA = '';
let tokenA = '';
let tokenB = '';

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
log(`server ${BASE}${env.CLIENT_DIST ? `; client ${env.CLIENT_DIST}` : ''}; shots ${SHOTS ?? 'none'}`);
await server.start();
log(`data dir ${server.dataDir}`);
const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'homedoor' });
const LOW_GFX = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const ctxB = await browser.newContext({ ...devices['Pixel 7'] });
for (const ctx of [ctxA, ctxB]) await ctx.addInitScript(LOW_GFX);
a = await ctxA.newPage();
b = await ctxB.newPage();
b.__touch = true;
watch(a, 'A(desktop)');
watch(b, 'B(phone)');

try {
  await a.goto(`${BASE}/?autojoin=1`);
  await b.goto(`${BASE}/?autojoin=1`);
  const sa0 = await waitSnap(a, ready, 'A ready');
  const sb0 = await waitSnap(b, ready, 'B ready');
  sidA = sa0.sessionId;
  sidB = sb0.sessionId;
  await logTaps(b);
  tokenA = await a.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
  tokenB = await b.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
  assert(tokenA && tokenB, 'no session tokens');

  await check('1. A\'s home shows a letterbox and a guest book on both clients', async () => {
    const h = await builderClient(BASE, { token: tokenA });
    const answers = [];
    h.room.onMessage('home_result', (m) => answers.push(m));
    let door = '';
    try {
      for (const p of [...scene.hutWalls.north, ...scene.hutWalls.west, ...scene.hutWalls.east, ...scene.hutWalls.south, scene.hutRoof]) {
        let r = await h.place(p);
        for (let i = 0; i < 10 && !r.ok && r.reason === 'rate_limited'; i++) {
          await sleep(800);
          r = await h.place(p);
        }
        assert(r.ok, `${p.kind}@${p.x},${p.z}: ${r.reason} ${r.message ?? ''}`);
        if (p.kind === 'doorway') door = r.pieceId;
      }
      h.room.send('home_set', { pieceId: door });
      for (let i = 0; i < 200 && !answers.length; i++) await sleep(50);
      assert(answers[0]?.ok, `home_set ${JSON.stringify(answers[0])}`);
    } finally {
      await h.leave();
    }
    const has = (s) => s.homeDoor?.homes?.find((x) => x.owner === s.homes?.homes?.find((q) => q.doorPieceId === door)?.profileId);
    const sa = await waitSnap(a, (s) => has(s) && s.homeDoor.rendered.letterboxes >= 1 && s.homeDoor.rendered.books >= 1, 'A draws them', 30_000);
    const sb = await waitSnap(b, (s) => has(s) && s.homeDoor.rendered.letterboxes >= 1 && s.homeDoor.rendered.books >= 1, 'B draws them', 30_000);
    const ha = has(sa);
    const hb = has(sb);
    pidA = ha.owner;
    assert(pidA === sa.homes.mine?.profileId, `the home is not A's: ${pidA}`);
    assert(JSON.stringify(ha) === JSON.stringify(hb), `the clients disagree: A ${JSON.stringify(ha)} B ${JSON.stringify(hb)}`);
    assert(ha.inside, 'the spots fell back outside the door');
    for (const s of [ha.letterbox, ha.book]) assert(s.x > HUT.x0 && s.x < HUT.x1 && s.z > HUT.z0 && s.z < HUT.z1, `spot outside the hut ${JSON.stringify(s)}`);
    const tri = sa.homeDoor.rendered.triangles;
    assert(tri.letterbox > 0 && tri.letterbox <= 250 && tri.book > 0 && tri.book <= 250, `triangles ${JSON.stringify(tri)}`);
    learnDoorThings(ha);
    await shot(a, 'home-door-A');
    await shot(b, 'home-door-B');
    return `letterbox (${ha.letterbox.x}, ${ha.letterbox.z}), book (${ha.book.x}, ${ha.book.z}) on both; ${tri.letterbox} / ${tri.book} triangles`;
  });

  await check('2. B writes to A from A\'s player card; A reads it at A\'s letterbox; B opening A\'s letterbox gets nothing', async () => {
    assert(pidA, 'no home from check 1');
    await hop(a, DOORSTEP, 0.9, 180_000);
    await hop(b, NEAR_A, 1.2, 240_000);
    await openPlayerCard(b, sidA);
    await press(b, '[data-testid=pc-letter]');
    await b.waitForSelector('[data-testid=letter-compose-card]', { timeout: 10_000 });
    await b.fill('[data-testid=letter-compose-input]', MSG);
    const before = (await snap(b)).letters.result?.at ?? 0;
    await press(b, '[data-testid=letter-compose-send]');
    const done = await waitSnap(b, (x) => x.letters?.result?.action === 'send' && x.letters.result.at > before, 'B gets an answer', 20_000);
    assert(done.letters.result.ok && done.letters.result.text === LETTER_POSTED_TEXT, `B's answer ${JSON.stringify(done.letters.result)}`);
    const shown = await text(b, '[data-testid=letter-compose-card] [data-testid=letters-result]');
    assert(shown === LETTER_POSTED_TEXT, `B sees "${shown}"`);
    await shot(b, 'card-posted');
    await closePanel(b);
    await waitSnap(a, (x) => x.letters?.waiting === 1, 'A: 1 waiting', 20_000);
    // A goes in and opens the letterbox.
    await useThing(a, `hl:${pidA}`, { panel: 'panel-letterbox', timeout: 120_000 });
    await waitSnap(a, (x) => Array.isArray(x.letters?.inbox) && x.letters.inbox.length === 1 && x.letters.waiting === 0, 'A lists the letter at home', 20_000);
    const read = await text(a, '[data-testid=panel-letterbox] .letter__text');
    assert(read === MSG, `A reads "${read}"`);
    await shot(a, 'letterbox');
    // B (a modified client with B's own token) tries A's letterbox.
    const f = await forger(tokenB);
    try {
      await sleep(800);
      const n = f.got.length;
      f.room.send('interact', { id: `hl:${pidA}` });
      f.room.send('letter_list', {});
      f.room.send('mail_read', { mailboxId: `hl:${pidA}` });
      await sleep(2500);
      const after = f.got.slice(n);
      const leaked = after.filter((g) => g.type === 'letters' || g.type === 'mail' || JSON.stringify(g.m ?? '').includes('neighbour'));
      assert(!leaked.length, `B got ${JSON.stringify(leaked)}`);
      const ir = after.find((g) => g.type === 'interact_result');
      assert(ir && ir.m.ok === false, `interact answer ${JSON.stringify(ir)}`);
    } finally {
      await f.leave();
    }
    const sb = await snap(b);
    assert(sb.letters.inbox === null, `B's page inbox ${JSON.stringify(sb.letters.inbox)}`);
    await closePanel(a);
    return `B → A "Posted." from the card; A read it at home; B's forged letterbox interact → ${'refused'}, no letters`;
  });

  await check('3. B signs A\'s book from inside; A sees it live and takes it down; it is gone on B', async () => {
    const book = `hb:${pidA}`;
    // A stands at the letterbox, a metre away: step over to the book first (its prompt then wins).
    await useThing(a, book, { panel: 'panel-homebook', approach: doorThings.get(book).position, near: 0.5, timeout: 120_000 });
    await waitSnap(a, (x) => x.homeDoor?.book?.owner === pidA && Array.isArray(x.homeDoor.book.entries), 'A has the book open', 15_000);
    // B walks in through the doorway first (the book stands 0.7 m inside it; walking straight at it can
    // stop outside the wall within reach of the tap helper's 1.3 m, where nothing can be signed).
    await walkInB();
    await closeStraySheet(b, 'check 3, B inside, before the book');
    await useThing(b, book, { panel: 'panel-homebook', approach: INSIDE_B, near: 1.0, timeout: 180_000 });
    await waitSnap(b, (x) => x.homeDoor?.book?.owner === pidA && Array.isArray(x.homeDoor.book.entries), 'B has the book open', 15_000);
    const sb0 = await snap(b);
    const inside = sb0.local.x > HUT.x0 && sb0.local.x < HUT.x1 && sb0.local.z > HUT.z0 && sb0.local.z < HUT.z1 + 0.6;
    assert(inside, `B is not inside / in the doorway: (${sb0.local.x.toFixed(2)}, ${sb0.local.z.toFixed(2)})`);
    await b.fill('[data-testid=homebook-input]', LINE);
    await press(b, '[data-testid=homebook-submit]');
    const sb = await waitSnap(b, (x) => x.homeDoor?.book?.result?.action === 'sign', 'B gets an answer', 20_000);
    assert(sb.homeDoor.book.result.ok, `B's answer ${JSON.stringify(sb.homeDoor.book.result)}`);
    const sa = await waitSnap(a, (x) => x.homeDoor?.book?.entries?.some((e) => e.text === LINE), 'A sees it live', 15_000);
    const entry = sa.homeDoor.book.entries.find((e) => e.text === LINE);
    await a.waitForSelector(`[data-testid=panel-homebook] [data-entry="${entry.id}"]`, { timeout: 10_000 });
    await shot(a, 'book-signed');
    await press(a, `[data-testid=panel-homebook] [data-entry="${entry.id}"] [data-testid=homebook-remove]`);
    await waitSnap(a, (x) => x.homeDoor?.book?.result?.action === 'remove' && x.homeDoor.book.result.ok, 'A took it down', 15_000);
    await waitSnap(b, (x) => Array.isArray(x.homeDoor?.book?.entries) && !x.homeDoor.book.entries.some((e) => e.id === entry.id), 'gone on B', 15_000);
    await b.waitForSelector(`[data-testid=panel-homebook] [data-entry="${entry.id}"]`, { state: 'detached', timeout: 10_000 });
    return `B signed from (${sb0.local.x.toFixed(2)}, ${sb0.local.z.toFixed(2)}); A saw ${entry.id} live, took it down; gone on B`;
  });

  await check('4. A blocks B; B\'s next signing is refused with the neutral text', async () => {
    const f = await forger(tokenA);
    try {
      await sleep(500);
      f.room.send('block', { target: sidB });
      for (let i = 0; i < 100 && !f.got.some((g) => g.type === 'moderation' && g.m.action === 'blocked'); i++) await sleep(50);
      assert(f.got.some((g) => g.type === 'moderation' && g.m.action === 'blocked'), 'no block ack');
    } finally {
      await f.leave();
    }
    // B signed today (world day): wait for the next day (DAY_LENGTH_MINUTES=1) and open the book again.
    const book = `hb:${pidA}`;
    const t0 = Date.now();
    let form = false;
    while (Date.now() - t0 < 120_000) {
      await closePanel(b);
      await walkInB();
      await closeStraySheet(b, 'check 4, B inside, before the book');
      await useThing(b, book, { panel: 'panel-homebook', approach: INSIDE_B, near: 1.0, timeout: 60_000 });
      form = !!(await b.waitForSelector('[data-testid=homebook-input]', { timeout: 4000 }).catch(() => null));
      if (form) break;
      await sleep(8000);
    }
    assert(form, 'B never got the signing form back (a new world day)');
    await b.fill('[data-testid=homebook-input]', 'Signing again.');
    const before = (await snap(b)).homeDoor.book.result?.at ?? 0;
    await press(b, '[data-testid=homebook-submit]');
    const sb = await waitSnap(b, (x) => x.homeDoor?.book?.result?.action === 'sign' && x.homeDoor.book.result.at > before, 'B gets an answer', 20_000);
    assert(!sb.homeDoor.book.result.ok && sb.homeDoor.book.result.text === HOME_BOOK_REFUSED_TEXT, `B's answer ${JSON.stringify(sb.homeDoor.book.result)}`);
    const shown = await text(b, '[data-testid=homebook-result]');
    assert(shown === HOME_BOOK_REFUSED_TEXT, `B sees "${shown}"`);
    await shot(b, 'book-refused');
    return `refused: "${shown}"`;
  });

  await check('5. zero console / page errors on every page', async () => {
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return 'none';
  });
  // --- Brief ML: "You have a letter" (recipient-only signals from lettersWaiting) ---------------------
  /** B (touch) stands within a couple of metres of A, so B's round action button is up ("Say hi"). */
  const besideA = async () => {
    const sa = await snap(a);
    await hop(b, { x: sa.local.x + 1.3, z: sa.local.z + 0.9 }, 0.6, 240_000);
  };
  /** Write `body` from `from`'s player card of `toSid` and wait for "Posted.". */
  async function writeFromCard(from, toSid, body) {
    await openPlayerCard(from, toSid);
    await press(from, '[data-testid=pc-letter]');
    await from.waitForSelector('[data-testid=letter-compose-card]', { timeout: 10_000 });
    await from.fill('[data-testid=letter-compose-input]', body);
    const before = (await snap(from)).letters.result?.at ?? 0;
    await press(from, '[data-testid=letter-compose-send]');
    const done = await waitSnap(from, (x) => x.letters?.result?.action === 'send' && x.letters.result.at > before, 'an answer to the letter', 20_000);
    assert(done.letters.result.ok && done.letters.result.text === LETTER_POSTED_TEXT, `answer ${JSON.stringify(done.letters.result)}`);
    await closePanel(from);
  }
  const letterMarks = (page) => page.$$eval('[data-testid^=map-letter-]', (els) => els.map((e) => e.getAttribute('data-testid')));
  async function openMap(page) {
    await press(page, '[data-testid=nav-map]');
    await page.waitForSelector('[data-testid=panel-map] [data-testid=map-post-house]', { timeout: 15_000 });
  }
  /** Every control's centre hits the control, and the letter note's box meets none of them. */
  const controlsClear = (page) =>
    page.evaluate(() => {
      const note = document.querySelector('[data-testid=letter-toast]')?.getBoundingClientRect() ?? null;
      const out = { note: !!note, ok: [], bad: [], missing: [] };
      for (const sel of ['[data-testid=joystick]', '[data-testid=touch-action]', '[data-testid=camera-buttons] button']) {
        const els = [...document.querySelectorAll(sel)];
        if (!els.length) out.missing.push(sel);
        for (const el of els) {
          const r = el.getBoundingClientRect();
          if (r.width < 2 || r.height < 2) continue;
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          const hit = document.elementFromPoint(cx, cy);
          const name = el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? sel;
          if (hit && (hit === el || el.contains(hit))) out.ok.push(name);
          else out.bad.push(`${name} @${Math.round(cx)},${Math.round(cy)} hit ${hit?.closest('[data-testid]')?.getAttribute('data-testid') ?? hit?.tagName}`);
          if (note && note.left < r.right && r.left < note.right && note.top < r.bottom && r.top < note.bottom) out.bad.push(`the note overlaps ${name}`);
        }
      }
      return out;
    });

  await check('6. B writes to A: A gets the note once, the Home badge, the map marks and A\'s own flag up; B sees none of it', async () => {
    assert(pidA, 'no home from check 1');
    // Check 4 left A blocking B: lift it (A's own token) so B's letter reaches A.
    const f = await forger(tokenA);
    try {
      await sleep(500);
      f.room.send('unblock', { target: sidB });
      for (let i = 0; i < 100 && !f.got.some((g) => g.type === 'moderation' && g.m.action === 'unblocked'); i++) await sleep(50);
      assert(f.got.some((g) => g.type === 'moderation' && g.m.action === 'unblocked'), 'no unblock ack');
    } finally {
      await f.leave();
    }
    await closePanel(a);
    await closePanel(b);
    await hop(a, DOORSTEP, 0.9, 180_000);
    await besideA();
    const sa0 = await snap(a);
    assert(sa0.letters.waiting === 0, `A already has ${sa0.letters.waiting} waiting`);
    assert(!(await a.$('[data-testid=nav-home-badge]')), 'A has a Home badge with nothing waiting');
    const posted0 = sa0.letterNotice.posted;
    await writeFromCard(b, sidA, 'A second letter, for your letterbox. — B');
    await waitSnap(a, (x) => x.letters?.waiting === 1, 'A: 1 waiting', 20_000);
    await waitSnap(a, (x) => x.letterNotice?.posted === posted0 + 1 && x.letterNotice.note, 'A gets the note', 10_000);
    await a.waitForSelector('[data-testid=letter-toast]', { timeout: 5000 });
    const note = await text(a, '[data-testid=letter-toast] .toast__text');
    assert(note === 'You have a letter waiting at the Post House or your letterbox', `A's note: "${note}"`);
    const badge = await text(a, '[data-testid=nav-home] [data-testid=nav-home-badge]');
    assert(badge === '1', `A's Home badge "${badge}"`);
    const flagA = (await snap(a)).letterFlag;
    const lb = doorThings.get(`hl:${pidA}`).position;
    assert(flagA.owner === pidA && flagA.raised && flagA.at && Math.hypot(flagA.at.x - lb.x, flagA.at.z - lb.z) < 0.02, `A's flag ${JSON.stringify(flagA)}`);
    await shot(a, 'letters-toast-desktop');
    // "Show me" opens the map: the Post House labelled, an envelope on it and on A's home.
    await press(a, '[data-testid=letter-toast-show]');
    await a.waitForSelector('[data-testid=panel-map] [data-testid=map-post-house]', { timeout: 15_000 });
    const label = await text(a, '[data-testid=map-post-house]');
    assert(label === 'Post House', `Post House label "${label}"`);
    const marksA = (await letterMarks(a)).sort();
    assert(JSON.stringify(marksA) === JSON.stringify(['map-letter-my_home', 'map-letter-post_house']), `A's map marks ${JSON.stringify(marksA)}`);
    assert(!(await a.$('[data-testid=letter-toast]')), 'the note stayed after "Show me"');
    await shot(a, 'letters-map-desktop');
    await closePanel(a);
    if (SHOTS) {
      // Screenshots only: A steps inside, by the letterbox (its flag up on A's screen), zoomed in; then back out.
      await hop(a, DOORSTEP, 0.9, 120_000);
      await hop(a, INSIDE_B, 1.0, 120_000);
      await a.mouse.move(720, 450);
      for (let i = 0; i < 4; i++) await a.mouse.wheel(0, -240).then(() => sleep(150));
      await sleep(1200);
      await shot(a, 'letters-flag-up-desktop');
      for (let i = 0; i < 4; i++) await a.mouse.wheel(0, 240).then(() => sleep(150));
      await hop(a, DOORSTEP, 0.9, 180_000);
    }
    // B: A's letterbox flag down, no marks, no badge, no footprint of A's home.
    const sb = await snap(b);
    assert(!sb.letterFlag.raised && sb.letterFlag.owner !== pidA && sb.letterFlag.down === sb.homeDoor.rendered.letterboxes && sb.homeDoor.rendered.letterboxes >= 1, `B's flags ${JSON.stringify(sb.letterFlag)} of ${sb.homeDoor.rendered.letterboxes}`);
    assert(!(await b.$('[data-testid=nav-home-badge]')), 'B has a Home badge');
    await openMap(b);
    const marksB = await letterMarks(b);
    assert(!marksB.length && !(await b.$(`[data-testid=map-home-${pidA}]`)) && !(await b.$('[data-testid=map-own-home]')), `B's map marks ${JSON.stringify(marksB)}`);
    await closePanel(b);
    // Once: nothing more while the count stays.
    await sleep(2500);
    const after = (await snap(a)).letterNotice.posted;
    assert(after === posted0 + 1, `A got ${after - posted0} notes`);
    return `note "${note}" once; badge ${badge}; marks ${marksA.join(', ')}; A's flag up at (${flagA.at.x.toFixed(2)}, ${flagA.at.z.toFixed(2)}); B: ${sb.letterFlag.down}/${sb.homeDoor.rendered.letterboxes} flags down, no marks`;
  });

  await check('7. A writes to B (phone, no home): the note covers no control; B reads at the pigeonholes; badge and marks clear within 2 s; no errors', async () => {
    await closePanel(a);
    await closePanel(b);
    await besideA();
    // The round action button is up next to A ("Say hi").
    await b.waitForSelector('[data-testid=touch-action]', { timeout: 15_000 });
    const posted0 = (await snap(b)).letterNotice.posted;
    await writeFromCard(a, sidB, 'Thank you for the letters! — A');
    await waitSnap(b, (x) => x.letters?.waiting === 1 && x.letterNotice?.posted === posted0 + 1, 'B gets the note', 20_000);
    await b.waitForSelector('[data-testid=letter-toast]', { timeout: 5000 });
    const note = await text(b, '[data-testid=letter-toast] .toast__text');
    assert(note === 'You have a letter waiting at the Post House', `B's note: "${note}"`);
    const pixel = b.viewportSize();
    const seen = [];
    for (const vp of [
      { width: 390, height: 844 },
      { width: 844, height: 390 },
    ]) {
      await b.setViewportSize(vp);
      await sleep(700);
      const r = await controlsClear(b);
      assert(r.note, `no note on screen at ${vp.width}x${vp.height}`);
      assert(!r.missing.length && !r.bad.length, `${vp.width}x${vp.height}: missing ${JSON.stringify(r.missing)} bad ${JSON.stringify(r.bad)}`);
      seen.push(`${vp.width}x${vp.height}: ${r.ok.length} controls clear`);
      await shot(b, `letters-toast-phone-${vp.width}x${vp.height}`);
    }
    await b.setViewportSize(pixel);
    await sleep(500);
    const badge = await text(b, '[data-testid=nav-home-badge]');
    assert(badge === '1', `B's Home badge "${badge}"`);
    await shot(b, 'letters-badge-phone');
    await openMap(b);
    const marks = await letterMarks(b);
    assert(JSON.stringify(marks) === JSON.stringify(['map-letter-post_house']), `B's map marks ${JSON.stringify(marks)}`);
    await shot(b, 'letters-map-phone');
    await closePanel(b);
    // B reads it at the Post House pigeonholes.
    await useThing(b, 'station_post_pigeonholes', { panel: 'panel-letters-slots', timeout: 240_000 });
    await waitSnap(b, (x) => x.letters?.waiting === 0, 'B read it', 20_000);
    const t0 = Date.now();
    await b.waitForSelector('[data-testid=nav-home-badge]', { state: 'detached', timeout: 2000 });
    const gone = Date.now() - t0;
    const sb = await snap(b);
    assert(sb.letterNotice.badge === 0 && !sb.letterFlag.raised, `B after reading ${JSON.stringify(sb.letterNotice)}`);
    await closePanel(b);
    await openMap(b);
    const left = await letterMarks(b);
    assert(!left.length, `B's map still marks ${JSON.stringify(left)}`);
    await closePanel(b);
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return `note "${note}"; ${seen.join('; ')}; read at the pigeonholes; badge gone ${gone} ms after the read; no marks; no errors`;
  });
} catch (err) {
  record('script', false, String(err?.stack ?? err));
} finally {
  await browser.close().catch(() => undefined);
  await server.stop();
}

const failed = results.filter((r) => !r.ok);
console.log(`[homedoor] ${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
