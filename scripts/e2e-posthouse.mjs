#!/usr/bin/env node
/**
 * The Post House + Letters, stage 1, end to end: real browsers against the
 * REAL production build (server/src/letters; the room is House 3).
 *
 *   npm run build && npm run e2e:posthouse
 *
 * Spawns its own production server (scripts/lib/server.mjs; port $POSTHOUSE_PORT
 * or 2675, fresh temp DATA_DIR unless $POSTHOUSE_DATA_DIR). Client A: desktop
 * 1440x900 (mouse). Client B: Pixel 7 emulation (touch only; it walks by
 * tap-to-move). Client C: a third desktop page. Low graphics.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A walks into the Post House by click-to-move; the cutaway opens; the desk prompt shows
 *  2. B makes and pins a home (protocol helpers, B's own session token); A writes to B from the
 *     desk (real UI) and gets only "Posted."; B's Home panel shows "1 letter waiting"
 *  3. B walks to the pigeonholes (tap-to-move) and reads it; C's forged letterList / mailRead
 *     (C's own session token) get nothing
 *  4. B blocks A; A's next letter (from the same open desk) is refused with "This letter can't be delivered."
 *  4b. A (desktop) just inside the door clicks the pigeonhole wall with the mouse where the anchor pick misses and the
 *     bare ground ray lands behind the house (default camera, then turned once): the server position
 *     never leaves the Post House during the walk, and the letters panel opens
 *  5. zero console / page errors on every page
 *
 * The server runs with BUILD_RANGE=400 (the protocol helper does not walk) and
 * LETTERS_PER_PAIR_PER_DAY=3 (check 4 writes to B a second time on the same day;
 * the 1-a-day cap itself is covered by server/test/letters.test.ts).
 * Env: POSTHOUSE_PORT, POSTHOUSE_DATA_DIR, POSTHOUSE_SHOTS (default none), POSTHOUSE_CLIENT_DIST
 * (serve another client build; CLIENT_DIST also passes through), POSTHOUSE_VERBOSE=1, E2E_RESULT.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@colyseus/sdk';
import { CONFIG, LETTER_POSTED_TEXT, LETTER_UNDELIVERABLE_TEXT, ROOM_NAME, getInteractable, interiorAnchor, interiorAt, rotateOffset, zoneLocal } from '@elsewhere/shared';
import { assert, cameraSettled, onCanvas, press, query, sleep, snap, waitSnap } from './lib/browser.mjs';
import { closePanel, hop, useThing } from './lib/phone.mjs';
import { createServer } from './lib/server.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { builderClient } from './lib/seed.mjs';
import { interiorScene } from './e2e-built-interiors.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.POSTHOUSE_PORT ?? 2675);
const SHOTS = shotsDir(process.env.POSTHOUSE_SHOTS, null, ROOT);
const env = { BUILD_RANGE: '400', LETTERS_PER_PAIR_PER_DAY: '3', ...(process.env.POSTHOUSE_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.POSTHOUSE_CLIENT_DIST) } : {}) };
const server = createServer({ port: PORT, env, label: 'posthouse', verbose: !!process.env.POSTHOUSE_VERBOSE, tmpPrefix: 'elsewhere-posthouse-', ...(process.env.POSTHOUSE_DATA_DIR ? { dataDir: process.env.POSTHOUSE_DATA_DIR } : {}) });
const BASE = server.url;

const log = (...x) => console.log('[posthouse]', ...x);
const pageErrors = [];
const out = resultFile('posthouse', () => pageErrors);
const results = [];
let a;
let b;
let c;
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  out.add(name, ok, detail);
  console.log(`[posthouse] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    record(name, true, `${detail ?? ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`.trim());
  } catch (err) {
    record(name, false, String(err?.message ?? err));
    for (const [label, page] of [['A', a], ['B', b], ['C', c]]) if (page) await shot(page, `fail-${name.split('.')[0]}-${label}`);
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
const where = (p) => interiorAt(p)?.id ?? 'outdoors';
const ready = (s) => s?.local?.ready && s.build?.synced && s.homes?.synced && s.letters?.synced && s.navReady;

/** A protocol client holding an existing session token (a "modified client"): records every message. */
async function forger(token) {
  const room = await new Client(BASE).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token });
  const got = [];
  room.onMessage('*', (type, m) => got.push({ type, m }));
  return { room, got, leave: () => room.leave().catch(() => undefined) };
}

const DESK = getInteractable('station_post_desk');
const SLOTS = getInteractable('station_post_pigeonholes');
const DESK_SPOT = interiorAnchor('house_3', 'desk').position;
const POST = interiorAt(DESK.position);
const scene = interiorScene();
let sidA = '';
let pidB = '';
let nameB = '';
let tokenB = '';

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
log(`server ${BASE}${env.CLIENT_DIST ? `; client ${env.CLIENT_DIST}` : ''}; shots ${SHOTS ?? 'none'}`);
await server.start();
log(`data dir ${server.dataDir}`);
const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'posthouse' });
const LOW_GFX = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const ctxB = await browser.newContext({ ...devices['Pixel 7'] });
const ctxC = await browser.newContext({ viewport: { width: 1280, height: 800 } });
for (const ctx of [ctxA, ctxB, ctxC]) await ctx.addInitScript(LOW_GFX);
a = await ctxA.newPage();
b = await ctxB.newPage();
c = await ctxC.newPage();
b.__touch = true;
watch(a, 'A(desktop)');
watch(b, 'B(phone)');
watch(c, 'C(desktop)');

try {
  await a.goto(`${BASE}/?autojoin=1`);
  await b.goto(`${BASE}/?autojoin=1`);
  await c.goto(`${BASE}/?autojoin=1`);
  const sa0 = await waitSnap(a, ready, 'A ready');
  const sb0 = await waitSnap(b, ready, 'B ready');
  await waitSnap(c, ready, 'C ready');
  sidA = sa0.sessionId;
  nameB = sb0.players.find((p) => p.id === sb0.sessionId)?.name ?? '';
  tokenB = await b.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
  assert(tokenB, 'no session token in B');

  await check('1. A walks into the Post House by click-to-move; the cutaway opens; the desk prompt shows', async () => {
    assert(POST?.id === 'house_3', `desk station is in ${POST?.id}`);
    const door = POST.doors[0];
    const inside = async (s) => where(s.local) === 'house_3';
    const front = { x: door.outside.x + Math.sin(door.yaw) * 2, z: door.outside.z + Math.cos(door.yaw) * 2 };
    await hop(a, front, 2.5, 240_000, inside);
    if (!(await inside(await snap(a)))) await hop(a, door.inside, 0.8, 120_000, inside);
    // Close to the desk: its prompt (the station's own reach decides, as for a player).
    await hop(a, DESK_SPOT, 0.9, 120_000);
    if (!(await waitSnap(a, (x) => x.target?.id === DESK.id, 'desk targeted', 8000).catch(() => null))) await hop(a, DESK_SPOT, 0.45, 60_000).catch(() => undefined);
    const s = await waitSnap(a, (x) => where(x.local) === 'house_3' && x.interior?.active === 'house_3' && x.interior.amount > 0.9 && x.target?.id === DESK.id, 'inside, cutaway open, targeting the desk', 30_000);
    const prompt = ((await a.textContent('[data-testid=interact-prompt]').catch(() => '')) ?? '').trim();
    assert(/Write a letter/.test(prompt), `prompt "${prompt}"`);
    await shot(a, 'desk-prompt');
    return `at (${s.local.x.toFixed(2)}, ${s.local.z.toFixed(2)}) in house_3, cutaway ${s.interior.amount.toFixed(2)}, prompt "${prompt}"`;
  });

  await check('2. B makes and pins a home; A writes to B from the desk and sees only "Posted."; B\'s Home panel shows "1 letter waiting"', async () => {
    const h = await builderClient(BASE, { token: tokenB });
    const homeAnswers = [];
    h.room.onMessage('home_result', (m) => homeAnswers.push(m));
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
      const ask = async (type, payload) => {
        const n = homeAnswers.length;
        h.room.send(type, payload);
        for (let i = 0; i < 200 && homeAnswers.length === n; i++) await sleep(50);
        return homeAnswers[n];
      };
      const set = await ask('home_set', { pieceId: door });
      assert(set?.ok, `home_set ${JSON.stringify(set)}`);
      const pin = await ask('home_pin', { on: true });
      assert(pin?.ok, `home_pin ${JSON.stringify(pin)}`);
    } finally {
      await h.leave();
    }
    const sb = await waitSnap(b, (x) => x.homes?.mine?.pinned, "B's home pinned", 20_000);
    pidB = sb.homes.mine.profileId;
    // A opens the desk (E at the prompt) and writes to B through the panel.
    await waitSnap(a, (x) => x.homes?.homes?.some((q) => q.profileId === pidB && q.pinned), "B's pin on A", 20_000);
    if (await a.$('[data-testid=panel-letters-desk]')) await closePanel(a);
    await waitSnap(a, (x) => x.target?.id === DESK.id, 'A targets the desk', 15_000);
    await a.keyboard.press('KeyE');
    await a.waitForSelector('[data-testid=panel-letters-desk]', { timeout: 20_000 });
    const sa = await waitSnap(a, (x) => x.letters?.recipients?.some((r) => r.profileId === pidB), 'B among A\'s recipients', 20_000);
    const rec = sa.letters.recipients.find((r) => r.profileId === pidB);
    assert(rec.routes.includes('home') && rec.name === nameB, `recipient ${JSON.stringify(rec)}`);
    await a.selectOption('[data-testid=letters-recipient]', pidB);
    await a.fill('[data-testid=letters-input]', 'Dear neighbour, <b>welcome</b> to the island.\nSee you at the café.');
    await press(a, '[data-testid=letters-send]');
    const done = await waitSnap(a, (x) => x.letters?.result?.action === 'send', 'A gets an answer', 20_000);
    assert(done.letters.result.ok && done.letters.result.text === LETTER_POSTED_TEXT, `A's answer ${JSON.stringify(done.letters.result)}`);
    const shown = ((await a.textContent('[data-testid=letters-result]')) ?? '').trim();
    assert(shown === LETTER_POSTED_TEXT, `A sees "${shown}"`);
    await shot(a, 'desk-posted');
    // B: the Home panel line.
    await waitSnap(b, (x) => x.letters?.waiting === 1, 'B: 1 waiting', 20_000);
    await press(b, '[data-testid=nav-home]');
    await b.waitForSelector('[data-testid=home-letters-waiting]', { timeout: 15_000 });
    const line = ((await b.textContent('[data-testid=home-letters-waiting]')) ?? '').trim();
    assert(/^1 letter waiting/.test(line), `B's Home panel: "${line}"`);
    await shot(b, 'home-letters-waiting');
    await closePanel(b);
    return `B's home pinned (door ${door}); A → B "Posted."; B's Home panel: "${line}"`;
  });

  await check('3. B reads it at the pigeonholes (tap-to-move); C\'s forged letterList / mailRead get nothing', async () => {
    await useThing(b, SLOTS.id, { panel: 'panel-letters-slots', timeout: 120_000 });
    const sb = await waitSnap(b, (x) => Array.isArray(x.letters?.inbox) && x.letters.inbox.length === 1 && x.letters.waiting === 0, 'B lists one letter', 20_000);
    const text = ((await b.textContent('[data-testid=letters-list] .letter__text')) ?? '').trim();
    assert(text.includes('<b>welcome</b>') && text.includes('café'), `B reads "${text}"`);
    const html = await b.innerHTML('[data-testid=letters-list] .letter__text');
    assert(!/<b>/.test(html), `the letter rendered as HTML: ${html}`);
    await shot(b, 'pigeonhole');
    // C: a modified client with C's own token asks for B's letters.
    const tokenC = await c.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
    assert(tokenC, 'no session token in C');
    const f = await forger(tokenC);
    try {
      await sleep(800);
      const n = f.got.length;
      f.room.send('letter_list', { profileId: pidB, mailboxId: `letters:${pidB}` });
      f.room.send('mail_read', { mailboxId: `letters:${pidB}` });
      f.room.send('mail_send', { mailboxId: `letters:${pidB}`, text: 'forged' });
      await sleep(2500);
      const after = f.got.slice(n);
      const leaked = after.filter((g) => g.type === 'letters' || g.type === 'mail' || JSON.stringify(g.m ?? '').includes('welcome'));
      assert(!leaked.length, `C got ${JSON.stringify(leaked)}`);
      const errs = after.filter((g) => g.type === 'error').map((g) => g.m.code);
      assert(errs.length >= 3, `C's forged requests: ${JSON.stringify(after.map((g) => g.type))}`);
      const sc = await snap(c);
      assert(sc.letters.inbox === null, `C's page inbox ${JSON.stringify(sc.letters.inbox)}`);
      const sbAfter = await snap(b);
      assert(sbAfter.letters.inbox.length === 1, 'B lost a letter');
      return `B reads 1 letter (${sb.letters.inbox[0]}), shown as text; C's forged requests → ${errs.join(', ')}, nothing else`;
    } finally {
      await f.leave();
    }
  });

  await check('4. B blocks A; A\'s next letter is refused with "This letter can\'t be delivered."', async () => {
    const f = await forger(tokenB);
    try {
      await sleep(500);
      f.room.send('block', { target: sidA });
      for (let i = 0; i < 100 && !f.got.some((g) => g.type === 'moderation' && g.m.action === 'blocked'); i++) await sleep(50);
      assert(f.got.some((g) => g.type === 'moderation' && g.m.action === 'blocked'), 'no block ack');
    } finally {
      await f.leave();
    }
    // A's pin view updates; the desk panel is still open with the list from before.
    await waitSnap(a, (x) => !x.homes?.homes?.some((q) => q.profileId === pidB && q.pinned), "B's pin gone from A", 20_000);
    await a.waitForSelector('[data-testid=panel-letters-desk]', { timeout: 5000 });
    await a.selectOption('[data-testid=letters-recipient]', pidB);
    await a.fill('[data-testid=letters-input]', 'Another line for you.');
    const before = (await snap(a)).letters.result?.at ?? 0;
    await press(a, '[data-testid=letters-send]');
    const done = await waitSnap(a, (x) => x.letters?.result?.action === 'send' && x.letters.result.at > before, 'A gets the refusal', 20_000);
    assert(!done.letters.result.ok && done.letters.result.text === LETTER_UNDELIVERABLE_TEXT, `A's answer ${JSON.stringify(done.letters.result)}`);
    const shown = ((await a.textContent('[data-testid=letters-result]')) ?? '').trim();
    assert(shown === LETTER_UNDELIVERABLE_TEXT, `A sees "${shown}"`);
    await sleep(1000);
    const sb = await snap(b);
    assert(sb.letters.waiting === 0, `B was told something: waiting ${sb.letters.waiting}`);
    await shot(a, 'desk-refused');
    return `refused: "${shown}"; B's waiting count stays 0`;
  });

  await check('4b. A (desktop, mouse) inside clicks the pigeonholes away from their pick spot: the server position never leaves the Post House; the letters panel opens', async () => {
    if (await a.$('[data-testid=panel-letters-desk]')) await closePanel(a);
    const pig = POST.furniture.find((f) => f.kind === 'pigeonholes');
    const at = (lx, lz) => {
      const o = rotateOffset({ x: lx, z: lz }, POST.footprint.yaw);
      return { x: POST.footprint.center.x + o.x, z: POST.footprint.center.z + o.z };
    };
    const l = zoneLocal(POST.footprint, pig.position);
    const done = [];
    // The default camera, then turned once: a point on the pigeonhole wall the anchor pick misses and
    // whose bare ground ray lands outside the house (the owner's click).
    for (const turn of [0, 1]) {
      // From just inside the door, so the walk to the pigeonholes crosses the room.
      await hop(a, POST.doors[0].inside, 0.6, 90_000);
      if (turn) {
        await a.keyboard.press('BracketRight');
        await sleep(600);
      }
      await cameraSettled(a, 6000);
      let aim = null;
      for (const h of [1.3, 1.6, 1.9, 1.0]) {
        for (const lx of [0, -0.4, 0.4, -0.8, 0.8]) {
          const p = at(l.x + lx, l.z + pig.shape.halfDepth);
          const sp = await query(a, 'worldToScreen', p.x, p.z, POST.floorY + h);
          if (!sp || !(await onCanvas(a, sp.x, sp.y))) continue;
          if (await query(a, 'pick', sp.x, sp.y, 'mouse')) continue;
          const g = await query(a, 'groundFromScreen', sp.x, sp.y);
          if (g && where(g) !== 'house_3') aim = { ...sp, h, lx, g };
          if (aim) break;
        }
        if (aim) break;
      }
      if (!aim) continue;
      const s0 = await snap(a);
      assert(where(s0.local) === 'house_3', `A is not in the Post House: ${JSON.stringify(s0.local)}`);
      await a.mouse.click(aim.x, aim.y);
      const t0 = Date.now();
      let samples = 0;
      let opened = false;
      while (Date.now() - t0 < 30_000) {
        const s = await snap(a);
        const me = s.players.find((p) => p.id === sidA);
        if (me) {
          samples++;
          assert(where(me) === 'house_3', `turn ${turn}: the server put A at (${me.x.toFixed(2)}, ${me.z.toFixed(2)}), outside the Post House (clicked h ${aim.h} lx ${aim.lx}; bare ground ray (${aim.g.x.toFixed(2)}, ${aim.g.z.toFixed(2)}))`);
        }
        if (await a.$('[data-testid=panel-letters-slots]')) {
          opened = true;
          break;
        }
        await sleep(100);
      }
      assert(opened, `turn ${turn}: the letters panel did not open; A at ${JSON.stringify((await snap(a)).local)}`);
      const end = (await snap(a)).players.find((p) => p.id === sidA);
      done.push(`turn ${turn}: h ${aim.h} lx ${aim.lx} (ground ray outside at ${aim.g.x.toFixed(1)}, ${aim.g.z.toFixed(1)}) → panel at (${end.x.toFixed(2)}, ${end.z.toFixed(2)}), ${samples} samples inside`);
      await closePanel(a);
    }
    await a.keyboard.press('BracketLeft');
    assert(done.length > 0, 'no point on the pigeonholes the anchor pick misses with the ground ray outside (the case under test)');
    return done.join('; ');
  });

  await check('5. zero console / page errors on every page', async () => {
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
console.log(`[posthouse] ${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
