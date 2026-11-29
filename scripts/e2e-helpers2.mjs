#!/usr/bin/env node
/**
 * Help build my home, stage 2 (cycle 06, Brief H2): a helper furnishes the owner's floors in a house on
 * a stone foundation — real browsers against the REAL production build.
 *
 *   npm run build && npm run e2e:helpers2
 *
 * Own production server (scripts/lib/server.mjs; port $HELPERS2_PORT or 2695, fresh temp DATA_DIR unless
 * $HELPERS2_DATA_DIR). Staged through the REAL server path first, on a staging server with range and
 * rate opened (like e2e:helpers): A's 4 x 4 hut on the slope (walls on a stone foundation, doorway,
 * window, four floor tiles, house roof), made A's home; B is invited and accepts (protocol clients holding
 * A's and B's own session tokens, standing together). Then the real server (default settings) runs the
 * checks. Desktop A (1440x900, mouse, the owner), phone B (Pixel 7, touch only, the helper). Low
 * graphics. Every client launches through scripts/lib/gfx.mjs `launchBrowser`.
 *
 * Checks (named; exit 0 only if all pass):
 *  1. B places a bed and a rug on A's floor; A sees them, with "Added by B"
 *  2. A removes the floor tile under the bed: the bed goes on both clients, and B gets the notice
 *  3. A uninvites B, then removes B's rug: it goes on both clients
 *  4. zero console errors
 *
 * Env: HELPERS2_PORT, HELPERS2_DATA_DIR, HELPERS2_SHOTS (screenshot dir, default none),
 * HELPERS2_CLIENT_DIST (serve another client build), HELPERS2_VERBOSE=1, E2E_RESULT.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PIECES, natureBlocking } from '@elsewhere/shared';
import { assert, buildState, choosePiece, closeBuild, hopToward, openBuild, placeHere, press, rotateTo, screenOf, sleep, snap, tapOrClick, waitSnap } from './lib/browser.mjs';
import { closePanel } from './lib/phone.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { builderClient } from './lib/seed.mjs';
import { ROOT, createServer } from './lib/server.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.HELPERS2_PORT ?? 2695);
const SHOTS = shotsDir(process.env.HELPERS2_SHOTS, null, ROOT);
const VERBOSE = !!process.env.HELPERS2_VERBOSE;
const DATA_DIR = process.env.HELPERS2_DATA_DIR ?? mkdtempSync(path.join(tmpdir(), 'elsewhere-helpers2-'));
const SECRET = randomBytes(32).toString('hex');
const clientEnv = process.env.HELPERS2_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.HELPERS2_CLIENT_DIST) } : {};
for (const k of ['BUILD_RANGE', 'BUILD_RATE_CAPACITY', 'BUILD_RATE_PER_SECOND', 'BUILD_MAX_PER_PLAYER']) delete process.env[k];
const serverOpts = { port: PORT, dataDir: DATA_DIR, label: 'helpers2', verbose: VERBOSE, logPrefix: '[helpers2] server: ' };
const staging = createServer({ ...serverOpts, env: { ...clientEnv, SESSION_SECRET: SECRET, BUILD_RANGE: '400', BUILD_RATE_CAPACITY: '1000', BUILD_RATE_PER_SECOND: '1000' } });
const server = createServer({ ...serverOpts, env: { ...clientEnv, SESSION_SECRET: SECRET } });
const BASE = server.url;
const log = (...x) => console.log('[helpers2]', ...x);

/**
 * The sloped site of the shared helper tests (wall lines x −54..−50, z 2..6): the hut's walls stand on a
 * stone foundation. Doorway on the east half of the south side, window on the west half.
 */
const V = (k) => PIECES[k].variants[0].id;
const HUT = [
  { kind: 'wall', x: -53, z: 2, rot: 0 },
  { kind: 'wall', x: -51, z: 2, rot: 0 },
  { kind: 'wall', x: -54, z: 3, rot: 1 },
  { kind: 'wall', x: -54, z: 5, rot: 1 },
  { kind: 'wall', x: -50, z: 3, rot: 1 },
  { kind: 'wall', x: -50, z: 5, rot: 1 },
  { kind: 'wall_window', x: -53, z: 6, rot: 0 },
  { kind: 'doorway', x: -51, z: 6, rot: 0 },
].map((p) => ({ ...p, level: 0, variant: V(p.kind) }));
const DOOR_INDEX = 7;
const FLOORS = [
  [-53, 3],
  [-51, 3],
  [-53, 5],
  [-51, 5],
].map(([x, z]) => ({ kind: 'floor', x, z, rot: 0, level: 0, variant: V('floor') }));
const HUT_RECT = { minX: -54.6, maxX: -49.4, minZ: 1.4, maxZ: 6.6 };
const ROOF = { kind: 'house_roof', x: -52, z: 4, rot: 0, level: 1, variant: V('house_roof'), params: { w: 4, d: 4, style: 'gable', pitch: 1 } };
/** The bed: centred on the south-west tile (0.5 m in from its seams), over all four tiles. */
const BED = { x: -52.5, z: 4.5, rot: 0 };
/** The south-west tile under the bed's centre, and a point of it the bed does not cover (A picks it there). */
const BED_TILE = { x: -53, z: 5 };
const BED_TILE_FREE = { x: -53.6, z: 5.3 };
/** The rug: turned, on the north-east tile. */
const RUG = { x: -51, z: 3, rot: 1 };
const OUTSIDE = { x: -51, z: 8.6 };
const INSIDE_B = { x: -50.7, z: 4.4 };
const INSIDE_A = { x: -51.1, z: 5.3 };

const results = [];
const pageErrors = [];
const out = resultFile('helpers2', () => pageErrors);
let a = null;
let b = null;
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
    for (const [l, p] of [['A', a], ['B', b]]) if (p) await shot(p, `fail-${name.split('.')[0]}-${l}`);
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
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 82 }).catch(() => undefined);
}
const LOW = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
const ready = (s) => s?.local?.ready && s.navReady && s.build?.synced && s.helpers?.synced;
const selfId = (s) => s.sessionId ?? s.local?.id;
const pieceOf = (s, p) => s.build.pieces.find((q) => q.kind === p.kind && q.x === p.x && q.z === p.z && q.level === (p.level ?? 0));
async function enterBuild(page) {
  if (!page.__touch) return openBuild(page);
  if (!(await page.$('[data-testid=build-dock]'))) await press(page, '[data-testid=nav-build]');
  await page.waitForSelector('[data-testid=build-dock]', { timeout: 20_000 });
  await waitSnap(page, (s) => s.build?.synced && s.build.mode !== 'off', 'build mode on', 30_000);
}
async function leaveBuild(page) {
  if (!page.__touch) return closeBuild(page);
  if (await page.$('[data-testid=build-done]')) await press(page, '[data-testid=build-done]');
  await waitSnap(page, (s) => s.build?.mode === 'off', 'build mode off', 15_000);
}
async function openHomePanel(page) {
  if (!(await page.$('[data-testid=panel-home]'))) await press(page, '[data-testid=nav-home]');
  await page.waitForSelector('[data-testid=home-panel]', { timeout: 15_000 });
}
/** Remove tool → click / tap a piece (at `at`, default its centre) → the selection card. */
async function selectPiece(page, piece, yUp, at = piece) {
  if ((await buildState(page)).mode !== 'remove') await press(page, '[data-testid=build-tool-remove]');
  await waitSnap(page, (s) => s.build.mode === 'remove', 'remove tool', 10_000);
  for (let i = 0; i < 6; i++) {
    const pt = await screenOf(page, at.x, at.z, piece.y + yUp + i * 0.05);
    await tapOrClick(page, pt.x, pt.y);
    const s = await waitSnap(page, (x) => !!x.build.selected, 'a selection', 4_000).catch(() => null);
    if (s?.build.selected === piece.id) return page.waitForSelector('[data-testid=build-selected]', { timeout: 10_000 });
    await sleep(300);
  }
  throw new Error(`could not select ${piece.kind} ${piece.id}`);
}
/** Wait for a toast matching `re` on the page (the notice). */
async function toastText(page, re, ms = 10_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const t = await page.evaluate((src) => [...document.querySelectorAll('[data-testid=toast]')].map((x) => x.textContent ?? '').find((x) => new RegExp(src).test(x)) ?? '', re.source);
    if (t) return t;
    await sleep(200);
  }
  return '';
}

/** Stage A's propped home and B's accepted invitation through the real server path. */
async function stage() {
  await staging.start();
  log(`staging server ${BASE}; data dir ${DATA_DIR}${clientEnv.CLIENT_DIST ? `; client ${clientEnv.CLIENT_DIST}` : ''}`);
  const guest = async (name) => (await (await fetch(`${BASE}/api/session/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) })).json()).token;
  const tokA = await guest('Ash');
  const tokB = await guest('Birch');
  const st = await builderClient(BASE, { token: tokA });
  const cleared = new Set();
  for (let n = natureBlocking(HUT_RECT, cleared); n; n = natureBlocking(HUT_RECT, cleared)) {
    const r = await st.clear(n.id);
    assert(r.ok || r.reason === 'already_cleared', `staging clear ${n.id}: ${r.reason}`);
    cleared.add(n.id);
  }
  const placed = [];
  for (const p of [...HUT, ...FLOORS, ROOF]) {
    const r = await st.place(p);
    assert(r.ok, `staging ${p.kind}@${p.x},${p.z}: ${r.reason} ${r.message ?? ''}`);
    placed.push(r.pieceId);
  }
  const homeRes = new Promise((res) => st.room.onMessage('home_result', res));
  st.room.send('home_set', { pieceId: placed[DOOR_INDEX] });
  const hr = await Promise.race([homeRes, sleep(10_000).then(() => null)]);
  assert(hr?.ok, `staging home_set: ${JSON.stringify(hr)}`);
  // B joins (where new guests join, next to A's client) and is invited; B accepts.
  const sb = await builderClient(BASE, { token: tokB });
  let invites = [];
  sb.room.onMessage('home_helpers', (m) => (invites = m.invites ?? invites));
  const answer = (c) => new Promise((res) => c.room.onMessage('home_helper_result', res));
  const inv = answer(st);
  st.room.send('home_helper', { action: 'invite', target: sb.room.sessionId });
  const ir = await Promise.race([inv, sleep(10_000).then(() => null)]);
  assert(ir?.ok, `staging invite: ${JSON.stringify(ir)}`);
  for (let i = 0; i < 100 && !invites.length; i++) await sleep(100);
  assert(invites.length === 1, `B's invitations: ${JSON.stringify(invites)}`);
  const ownerId = invites[0].ownerId;
  const acc = answer(sb);
  sb.room.send('home_helper', { action: 'accept', profileId: ownerId });
  const ar = await Promise.race([acc, sleep(10_000).then(() => null)]);
  assert(ar?.ok, `staging accept: ${JSON.stringify(ar)}`);
  await sb.leave();
  await st.leave();
  await staging.stop();
  return { tokA, tokB, pidA: ownerId };
}

const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'helpers2' });
let pidA = '';
let pidB = '';
let nameA = '';
let nameB = '';
let bed = null;
let rug = null;
try {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  const staged = await stage();
  pidA = staged.pidA;
  await server.start();
  log(`server ${BASE}`);

  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxB = await browser.newContext({ ...devices['Pixel 7'] });
  for (const ctx of [ctxA, ctxB]) await ctx.addInitScript(LOW);
  await ctxA.addInitScript(`try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(staged.tokA)}); } catch {}`);
  await ctxB.addInitScript(`try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(staged.tokB)}); } catch {}`);
  a = await ctxA.newPage();
  b = await ctxB.newPage();
  b.__touch = true;
  watch(a, 'A(desktop)');
  watch(b, 'B(phone)');
  for (const p of [a, b]) await p.goto(`${BASE}/?autojoin=1`);
  const sa0 = await waitSnap(a, (s) => ready(s) && s.homes?.mine, 'A joined with a home', 120_000);
  const sb0 = await waitSnap(b, (s) => ready(s) && s.helpers.helping.some((h) => h.ownerId === pidA) && s.helpers.rooms.length === 1, 'B joined, helping A', 120_000);
  assert(sa0.homes.mine.profileId === pidA, `A's home ${sa0.homes.mine.profileId} vs ${pidA}`);
  pidB = sb0.helpers.me;
  nameA = sa0.players.find((p) => p.id === selfId(sa0))?.name ?? '';
  nameB = sb0.players.find((p) => p.id === selfId(sb0))?.name ?? '';
  assert(pidA && pidB && nameA && nameB, `ids A ${pidA} B ${pidB} (${nameA}, ${nameB})`);

  await check('1. B places a bed and a rug on A’s floor; A sees them, with "Added by B"', async () => {
    await hopToward(b, OUTSIDE, 1.2, 300_000);
    await hopToward(b, INSIDE_B, 0.6, 240_000);
    await enterBuild(b);
    await choosePiece(b, 'bed', { category: 'bedbath' });
    await rotateTo(b, BED.rot);
    bed = await placeHere(b, BED.x, BED.z, undefined, { level: 0 });
    assert(bed.kind === 'bed' && bed.ownerId === pidB && bed.hostId === pidA && bed.rot === BED.rot, `bed ${JSON.stringify(bed)}`);
    const tile = pieceOf(await snap(b), { kind: 'floor', ...BED_TILE, level: 0 });
    assert(tile && bed.y > tile.y, `bed y ${bed.y} on the boards (tile y ${tile?.y})`);
    await choosePiece(b, 'rug', { category: 'living' });
    await rotateTo(b, RUG.rot);
    rug = await placeHere(b, RUG.x, RUG.z, undefined, { level: 0 });
    assert(rug.kind === 'rug' && rug.ownerId === pidB && rug.hostId === pidA, `rug ${JSON.stringify(rug)}`);
    await shot(b, 'helpers2-1-B-built');
    await leaveBuild(b);
    await waitSnap(a, (s) => [bed, rug].every((p) => s.build.pieces.some((q) => q.id === p.id && q.hostId === pidA && q.ownerId === pidB)), 'A sees both (hosted)', 20_000);
    await hopToward(a, OUTSIDE, 1.2, 300_000);
    await hopToward(a, INSIDE_A, 0.6, 240_000);
    await openBuild(a);
    const texts = [];
    for (const [p, up] of [[bed, 0.55], [rug, 0.03]]) {
      await selectPiece(a, p, up);
      await a.waitForSelector('[data-testid=build-selected][data-hosted=yes] [data-testid=build-remove]', { timeout: 10_000 });
      const by = ((await a.textContent('[data-testid=build-by]')) ?? '').trim();
      assert(by === `Added by ${nameB} for you`, `card says "${by}"`);
      texts.push(by);
    }
    await shot(a, 'helpers2-1-A-card');
    await press(a, '[data-testid=build-tool-remove]').catch(() => undefined);
    await closeBuild(a);
    return `bed ${bed.id} (y ${bed.y}) and rug ${rug.id}, host ${pidA}; A's card: "${texts[0]}"`;
  });

  await check('2. A removes the floor tile under the bed: the bed goes on both clients, and B gets the notice', async () => {
    assert(bed, 'no bed');
    await openBuild(a);
    const tile = pieceOf(await snap(a), { kind: 'floor', ...BED_TILE, level: 0 });
    assert(tile && tile.ownerId === pidA, `tile ${JSON.stringify(tile)}`);
    await selectPiece(a, tile, PIECES.floor.h, BED_TILE_FREE);
    await a.waitForSelector('[data-testid=build-selected][data-owner=me] [data-testid=build-remove]', { timeout: 10_000 });
    await press(a, '[data-testid=build-remove]');
    const gone = (s) => !s.build.pieces.some((q) => q.id === tile.id || q.id === bed.id);
    await waitSnap(a, gone, 'tile + bed gone on A', 20_000);
    await waitSnap(b, gone, 'tile + bed gone on B', 20_000);
    // The rug (on another tile) stays.
    for (const p of [a, b]) assert((await snap(p)).build.pieces.some((q) => q.id === rug.id), 'the rug stays');
    const note = await toastText(b, /took down a floor/);
    assert(note.includes(`${nameA} took down a floor that held one of your pieces`), `B's notice: "${note}"`);
    await shot(b, 'helpers2-2-B-notice');
    await press(a, '[data-testid=build-tool-remove]').catch(() => undefined);
    await closeBuild(a);
    return `tile ${tile.id} + bed ${bed.id} gone on both; B: "${note.trim()}"`;
  });

  await check('3. A uninvites B, then removes B’s rug: it goes on both clients', async () => {
    assert(rug, 'no rug');
    await openHomePanel(a);
    const entry = `[data-testid=helper-entry][data-profile="${pidB}"] [data-testid=helper-remove]`;
    await a.waitForSelector(entry, { timeout: 15_000 });
    await press(a, entry);
    await waitSnap(a, (s) => !s.helpers.helpers.some((h) => h.profileId === pidB), 'A no longer lists B', 15_000);
    await waitSnap(b, (s) => !s.helpers.helping.some((h) => h.ownerId === pidA) && s.helpers.rooms.length === 0, 'B no longer helps A', 15_000);
    await closePanel(a);
    await openBuild(a);
    const r = (await snap(a)).build.pieces.find((q) => q.id === rug.id);
    assert(r && r.hostId === pidA, `rug still hosted ${JSON.stringify(r)}`);
    await selectPiece(a, r, 0.03);
    await a.waitForSelector('[data-testid=build-selected][data-hosted=yes] [data-testid=build-remove]', { timeout: 10_000 });
    await press(a, '[data-testid=build-remove]');
    for (const [p, l] of [[a, 'A'], [b, 'B']]) await waitSnap(p, (s) => !s.build.pieces.some((q) => q.id === rug.id), `rug gone on ${l}`, 20_000);
    await shot(a, 'helpers2-3-A-rug-removed');
    await closeBuild(a);
    return `B uninvited; A (host) removed rug ${rug.id}; gone on both`;
  });

  await check('4. zero console errors', async () => {
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return 'no console errors on either client';
  });
} catch (err) {
  results.push({ name: 'script', ok: false });
  out.add('script', false, String(err?.stack ?? err));
  log(`FAIL script — ${String(err?.stack ?? err)}`);
} finally {
  await browser.close().catch(() => undefined);
  await staging.stop().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
log(`${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
