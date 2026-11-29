#!/usr/bin/env node
/**
 * Help build my home, stage 1 (cycle 05, Brief HP): helpers end to end — real browsers against the
 * REAL production build.
 *
 *   npm run build && npm run e2e:helpers
 *
 * Own production server (scripts/lib/server.mjs; port $HELPERS_PORT or 2692, fresh temp DATA_DIR unless
 * $HELPERS_DATA_DIR). A's 4 x 4 hut (walls, doorway, window, house roof) is staged through the REAL
 * server path first — a protocol client holding A's own session token on a staging server (range and
 * rate opened, like e2e:roofs) — and made A's home; then the real server (default settings) runs the
 * checks. Desktop A (1440x900, mouse, the owner), phone B (Pixel 7, touch only, the helper). Low
 * graphics. Every client launches through scripts/lib/gfx.mjs `launchBrowser`.
 *
 * Checks (named; exit 0 only if all pass):
 *  1. A invites B from the Home panel; B accepts by touch (the invite toast)
 *  2. B places a chair inside and a picture on A's wall; A sees both, with "Added by B"
 *  3. B's roof on A's house is refused with the reason shown (the ghost and the strip; a forged
 *     house roof from B's own token gets the same reason from the server)
 *  4. A stops calling it home, then removes the wall holding B's picture: both go on both clients,
 *     and B gets the notice
 *  5. restart: the relation and the chair persist; A removes the chair; zero console errors
 *
 * Env: HELPERS_PORT, HELPERS_DATA_DIR, HELPERS_SHOTS (screenshot dir, default none),
 * HELPERS_CLIENT_DIST (serve another client build), HELPERS_VERBOSE=1, E2E_RESULT.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { CONFIG, HELPER_REFUSAL_TEXT, PIECES, ROOM_NAME, natureBlocking } from '@elsewhere/shared';
import { assert, aimGhost, buildState, choosePiece, closeBuild, hopToward, openBuild, placeHere, press, screenOf, sleep, snap, tapOrClick, waitSnap } from './lib/browser.mjs';
import { closePanel, rectOf } from './lib/phone.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { builderClient } from './lib/seed.mjs';
import { ROOT, createServer } from './lib/server.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.HELPERS_PORT ?? 2692);
const SHOTS = shotsDir(process.env.HELPERS_SHOTS, null, ROOT);
const VERBOSE = !!process.env.HELPERS_VERBOSE;
const DATA_DIR = process.env.HELPERS_DATA_DIR ?? mkdtempSync(path.join(tmpdir(), 'elsewhere-helpers-'));
const SECRET = randomBytes(32).toString('hex');
const clientEnv = process.env.HELPERS_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.HELPERS_CLIENT_DIST) } : {};
for (const k of ['BUILD_RANGE', 'BUILD_RATE_CAPACITY', 'BUILD_RATE_PER_SECOND', 'BUILD_MAX_PER_PLAYER']) delete process.env[k];
const serverOpts = { port: PORT, dataDir: DATA_DIR, label: 'helpers', verbose: VERBOSE, logPrefix: '[helpers] server: ' };
const staging = createServer({ ...serverOpts, env: { ...clientEnv, SESSION_SECRET: SECRET, BUILD_RANGE: '400', BUILD_RATE_CAPACITY: '1000', BUILD_RATE_PER_SECOND: '1000' } });
const server = createServer({ ...serverOpts, env: { ...clientEnv, SESSION_SECRET: SECRET } });
const BASE = server.url;
const log = (...x) => console.log('[helpers]', ...x);

/** A flat 4 x 4 hut (under 0.04 m of rise, so no stone foundation): wall lines x −25..−21, z 17..21. */
const V = (k) => PIECES[k].variants[0].id;
const HUT = [
  { kind: 'wall', x: -24, z: 17, rot: 0 },
  { kind: 'wall', x: -22, z: 17, rot: 0 },
  { kind: 'wall', x: -25, z: 18, rot: 1 },
  { kind: 'wall', x: -25, z: 20, rot: 1 },
  { kind: 'wall', x: -21, z: 18, rot: 1 },
  { kind: 'wall', x: -21, z: 20, rot: 1 },
  { kind: 'doorway', x: -24, z: 21, rot: 0 },
  { kind: 'wall_window', x: -22, z: 21, rot: 0 },
].map((p) => ({ ...p, level: 0, variant: V(p.kind) }));
const HUT_RECT = { minX: -25.6, maxX: -20.4, minZ: 16.4, maxZ: 21.6 };
const ROOF = { kind: 'house_roof', x: -23, z: 19, rot: 0, level: 1, variant: V('house_roof'), params: { w: 4, d: 4, style: 'gable', pitch: 1 } };
/** The west wall's inside face holds B's picture. */
const PIC_WALL = { x: -25, z: 18 };
const CHAIR = { x: -22.5, z: 19.5 };
const OUTSIDE_A = { x: -21.5, z: 23.6 };
const OUTSIDE_B = { x: -24.6, z: 23.8 };
const INSIDE_B = { x: -23.6, z: 19.2 };
const INSIDE_A = { x: -23.4, z: 18.4 };

const results = [];
const pageErrors = [];
const out = resultFile('helpers', () => pageErrors);
let restarting = false;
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
    if (m.type() !== 'error') return;
    if (restarting && /WebSocket|ERR_CONNECTION_REFUSED|Failed to load resource|Failed to fetch|net::|matchmake|reconnect|\[net\]/i.test(m.text())) return;
    pageErrors.push(`${label}: ${m.text()}`);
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
const statusText = async (page) => ((await page.textContent('[data-testid=build-status]').catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
/** Remove tool → click / tap a piece → the selection card. */
async function selectPiece(page, piece, yUp) {
  if ((await buildState(page)).mode !== 'remove') await press(page, '[data-testid=build-tool-remove]');
  await waitSnap(page, (s) => s.build.mode === 'remove', 'remove tool', 10_000);
  for (let i = 0; i < 6; i++) {
    const pt = await screenOf(page, piece.x, piece.z, piece.y + yUp + i * 0.1);
    await tapOrClick(page, pt.x, pt.y);
    const s = await waitSnap(page, (x) => !!x.build.selected, 'a selection', 4_000).catch(() => null);
    if (s?.build.selected === piece.id) return page.waitForSelector('[data-testid=build-selected]', { timeout: 10_000 });
    await sleep(300);
  }
  throw new Error(`could not select ${piece.kind} ${piece.id}`);
}
/** A protocol client holding an existing session token (what a modified client could send). */
async function forger(token) {
  const room = await new Client(BASE).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token });
  const got = new Map();
  room.onMessage('build_result', (m) => got.set(m.reqId, m));
  room.onMessage('*', () => undefined);
  return {
    async place(p) {
      const reqId = 900 + Math.floor(Math.random() * 1000);
      room.send('build_place', { reqId, ...p });
      for (let i = 0; i < 200 && !got.has(reqId); i++) await sleep(50);
      return got.get(reqId);
    },
    leave: () => room.leave().catch(() => undefined),
  };
}

const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'helpers' });
let tokA = '';
let pidA = '';
let pidB = '';
let nameB = '';
let nameA = '';
let picture = null;
let chair = null;
try {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  // --- staging: A's hut through the real server path, made A's home ---------------------------
  await staging.start();
  log(`staging server ${BASE}; data dir ${DATA_DIR}${clientEnv.CLIENT_DIST ? `; client ${clientEnv.CLIENT_DIST}` : ''}`);
  tokA = (await (await fetch(`${BASE}/api/session/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Ash' }) })).json()).token;
  const st = await builderClient(BASE, { token: tokA });
  // Bushes / small rocks on the hut's ground are cleared first, as a player would (the clear tool).
  const cleared = new Set();
  for (let n = natureBlocking(HUT_RECT, cleared); n; n = natureBlocking(HUT_RECT, cleared)) {
    const r = await st.clear(n.id);
    assert(r.ok || r.reason === 'already_cleared', `staging clear ${n.id}: ${r.reason}`);
    cleared.add(n.id);
  }
  const placed = [];
  for (const p of [...HUT, ROOF]) {
    const r = await st.place(p);
    assert(r.ok, `staging ${p.kind}@${p.x},${p.z}: ${r.reason} ${r.message ?? ''}`);
    placed.push(r.pieceId);
  }
  const homeRes = new Promise((res) => st.room.onMessage('home_result', res));
  st.room.send('home_set', { pieceId: placed[6] });
  const hr = await Promise.race([homeRes, sleep(10_000).then(() => null)]);
  assert(hr?.ok, `staging home_set: ${JSON.stringify(hr)}`);
  await st.leave();
  await staging.stop();
  await server.start();
  log(`server ${BASE}`);

  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxB = await browser.newContext({ ...devices['Pixel 7'] });
  for (const ctx of [ctxA, ctxB]) await ctx.addInitScript(LOW);
  await ctxA.addInitScript(`try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(tokA)}); } catch {}`);
  a = await ctxA.newPage();
  b = await ctxB.newPage();
  b.__touch = true;
  watch(a, 'A(desktop)');
  watch(b, 'B(phone)');
  for (const p of [a, b]) await p.goto(`${BASE}/?autojoin=1`);
  const sa0 = await waitSnap(a, (s) => ready(s) && s.homes?.mine, 'A joined with a home', 120_000);
  const sb0 = await waitSnap(b, ready, 'B joined', 120_000);
  pidA = sa0.homes.mine.profileId;
  pidB = sb0.helpers.me;
  nameB = sb0.players.find((p) => p.id === selfId(sb0))?.name ?? '';
  nameA = sa0.players.find((p) => p.id === selfId(sa0))?.name ?? '';
  const idB = selfId(sb0);
  assert(pidA && pidB && nameB, `ids A ${pidA} B ${pidB} (${nameB})`);

  await check('1. A invites B from the Home panel; B accepts by touch', async () => {
    await hopToward(a, OUTSIDE_A, 1.2, 240_000);
    await hopToward(b, OUTSIDE_B, 1.2, 300_000);
    await openHomePanel(a);
    const btn = `[data-testid=helper-invite-btn][data-session="${idB}"]`;
    await a.waitForSelector(btn, { timeout: 30_000 });
    await shot(a, 'helpers-1-A-panel');
    await press(a, btn);
    await waitSnap(a, (s) => s.helpers.helpers.some((h) => h.profileId === pidB && h.status === 'invited'), 'A lists B as invited', 15_000);
    await b.waitForSelector('[data-testid=helper-invite-toast]', { timeout: 15_000 });
    const toast = ((await b.textContent('[data-testid=helper-invite-toast]')) ?? '').replace(/\s+/g, ' ');
    assert(toast.includes(`${nameA} invites you to help build their home`), `toast: ${toast}`);
    // The toast stays clear of the touch joystick and action button (it sits in the HUD's top toast stack).
    const tr = await rectOf(b, '[data-testid=helper-invite-toast]');
    for (const sel of ['[data-testid=joystick]', '[data-testid=touch-action]']) {
      const r = await rectOf(b, sel);
      if (r && r.w > 0) assert(tr.x + tr.w <= r.x || r.x + r.w <= tr.x || tr.y + tr.h <= r.y || r.y + r.h <= tr.y, `invite toast ${JSON.stringify(tr)} overlaps ${sel} ${JSON.stringify(r)}`);
    }
    await shot(b, 'helpers-1-B-toast');
    await press(b, '[data-testid=helper-toast-accept]');
    const sb = await waitSnap(b, (s) => s.helpers.helping.some((h) => h.ownerId === pidA) && s.helpers.rooms.length === 1, 'B helps A (room known)', 15_000);
    await waitSnap(a, (s) => s.helpers.helpers.some((h) => h.profileId === pidB && h.status === 'helping'), 'A lists B as helping', 15_000);
    await a.waitForSelector(`[data-testid=helper-entry][data-profile="${pidB}"][data-status=helping]`, { timeout: 10_000 });
    await closePanel(a);
    return `B helps A; B's room ${JSON.stringify(sb.helpers.rooms[0].room)}; toast "${toast.slice(0, 60)}…"`;
  });

  await check('2. B places a chair inside and a picture on A’s wall; A sees both, with "Added by B"', async () => {
    await hopToward(b, INSIDE_B, 0.8, 240_000);
    await enterBuild(b);
    await choosePiece(b, 'chair', { category: 'kitchen' });
    chair = await placeHere(b, CHAIR.x, CHAIR.z, undefined, { level: 0 });
    assert(chair.ownerId === pidB && chair.hostId === pidA, `chair ${JSON.stringify(chair)}`);
    await choosePiece(b, 'picture', { category: 'decor' });
    const wall = pieceOf(await snap(b), { kind: 'wall', ...PIC_WALL, level: 0 });
    // Point at the wall's inside face (the room is cut away for B, who stands inside).
    picture = await placeHere(b, wall.x, wall.z, wall.y + 1.8, { level: 0, aim: { x: wall.x + 0.13, z: wall.z } });
    assert(picture.kind === 'picture' && picture.hostId === pidA && picture.ownerId === pidB, `picture ${JSON.stringify(picture)}`);
    await shot(b, 'helpers-2-B-built');
    await leaveBuild(b);
    await waitSnap(a, (s) => [chair, picture].every((p) => s.build.pieces.some((q) => q.id === p.id && q.hostId === pidA)), 'A sees both (hosted)', 20_000);
    // A, inside, picks each with the remove tool: "Added by B for you", with Remove.
    await hopToward(a, INSIDE_A, 0.8, 240_000);
    await openBuild(a);
    const texts = [];
    for (const [p, up] of [[chair, 0.5], [picture, 1.8]]) {
      await selectPiece(a, p, up);
      await a.waitForSelector('[data-testid=build-selected][data-hosted=yes] [data-testid=build-remove]', { timeout: 10_000 });
      const by = ((await a.textContent('[data-testid=build-by]')) ?? '').trim();
      assert(by === `Added by ${nameB} for you`, `card says "${by}"`);
      texts.push(by);
    }
    await shot(a, 'helpers-2-A-card');
    await press(a, '[data-testid=build-tool-remove]').catch(() => undefined);
    await closeBuild(a);
    return `chair ${chair.id} and picture ${picture.id} (host ${pidA}); A's card: "${texts[0]}"`;
  });

  await check('3. B’s roof on A’s house is refused with the reason shown', async () => {
    await enterBuild(b);
    await choosePiece(b, 'roof_flat', { category: 'roof' });
    // Point at the floor of the room (cut away for B inside): the tile's lowest storey is on A's walls.
    // (A refused ghost keeps the storey it was asked for; the lowest a roof tile may take is the first, on A's walls.)
    const g = await aimGhost(b, -24, 18);
    assert(!g.build.ghost.ok && g.build.ghost.message === HELPER_REFUSAL_TEXT.helper_roof, `ghost ${JSON.stringify(g.build.ghost)}`);
    // Place is not offered for a refused ghost (tapping it would only repeat the reason); the strip says why.
    if (await b.locator('[data-testid=build-place]').isEnabled().catch(() => false)) await press(b, '[data-testid=build-place]');
    const strip = await statusText(b);
    assert(strip.includes(HELPER_REFUSAL_TEXT.helper_roof), `strip: ${strip}`);
    await shot(b, 'helpers-3-B-roof-refused');
    await leaveBuild(b);
    // The server says the same to a forged house roof from B's own token.
    const tokB = await b.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
    const f = await forger(tokB);
    let r;
    try {
      r = await f.place({ kind: 'house_roof', variant: ROOF.variant, x: ROOF.x, z: ROOF.z, rot: 0, level: 1, params: ROOF.params });
    } finally {
      await f.leave();
    }
    assert(r && !r.ok, `forged roof ${JSON.stringify(r)}`);
    // (It joins where B stands — the saved position — so the roof is in range: the helper rule answers.)
    assert(r.message === HELPER_REFUSAL_TEXT.helper_roof, `forged roof answer ${JSON.stringify(r)}`);
    return `ghost + strip: "${HELPER_REFUSAL_TEXT.helper_roof}"; forged house roof → ${r.reason} "${r.message}"`;
  });

  await check('4. A stops calling it home, then removes the wall holding B’s picture: both go on both clients, and B gets the notice', async () => {
    await openHomePanel(a);
    await press(a, '[data-testid=home-panel-stop]');
    await waitSnap(a, (s) => !s.homes?.mine, 'home cleared', 15_000);
    await closePanel(a);
    await waitSnap(b, (s) => s.helpers.rooms.length === 0, 'B has no room to help with', 15_000);
    await openBuild(a);
    const wall = pieceOf(await snap(a), { kind: 'wall', ...PIC_WALL, level: 0 });
    await selectPiece(a, wall, 0.8);
    await a.waitForSelector('[data-testid=build-selected][data-owner=me] [data-testid=build-remove]', { timeout: 10_000 });
    await press(a, '[data-testid=build-remove]');
    const gone = (s) => !s.build.pieces.some((q) => q.id === wall.id || q.id === picture.id);
    await waitSnap(a, gone, 'wall + picture gone on A', 20_000);
    await waitSnap(b, gone, 'wall + picture gone on B', 20_000);
    const t0 = Date.now();
    let note = '';
    while (Date.now() - t0 < 10_000 && !note) {
      note = await b.evaluate(() => [...document.querySelectorAll('[data-testid=toast]')].map((t) => t.textContent ?? '').find((t) => /took down a wall/.test(t)) ?? '');
      if (!note) await sleep(200);
    }
    assert(note && note.includes(`${nameA} took down a wall that held one of your pieces`), `B's notice: "${note}"`);
    await shot(b, 'helpers-4-B-notice');
    await closeBuild(a);
    return `wall ${wall.id} + picture ${picture.id} gone on both; B: "${note.trim()}"`;
  });

  await check('5. restart: the relation and the chair persist; A removes the chair; zero console errors', async () => {
    assert(chair, 'no chair');
    restarting = true;
    await server.restart();
    for (const p of [a, b]) await p.reload();
    for (const p of [a, b]) await waitSnap(p, (s) => ready(s) && s.connection === 'connected', 'rejoined', 120_000);
    restarting = false;
    await waitSnap(a, (s) => s.helpers.helpers.some((h) => h.profileId === pidB && h.status === 'helping'), 'A still lists B helping', 20_000);
    await waitSnap(b, (s) => s.helpers.helping.some((h) => h.ownerId === pidA), 'B still helps A', 20_000);
    for (const p of [a, b]) await waitSnap(p, (s) => s.build.pieces.some((q) => q.id === chair.id && q.hostId === pidA), 'the chair is back (hosted)', 30_000);
    const sa = await snap(a);
    const local = sa.local;
    if (Math.hypot(local.x - INSIDE_A.x, local.z - INSIDE_A.z) > 1.5) await hopToward(a, INSIDE_A, 0.8, 240_000);
    await openBuild(a);
    const c = (await snap(a)).build.pieces.find((q) => q.id === chair.id);
    await selectPiece(a, c, 0.5);
    await a.waitForSelector('[data-testid=build-selected][data-hosted=yes] [data-testid=build-remove]', { timeout: 10_000 });
    await press(a, '[data-testid=build-remove]');
    for (const p of [a, b]) await waitSnap(p, (s) => !s.build.pieces.some((q) => q.id === chair.id), 'chair gone', 20_000);
    await closeBuild(a);
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return 'relation A→B helping and the hosted chair survived the restart; A (host) removed it; no console errors';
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
