#!/usr/bin/env node
/**
 * Brief MN — a menu board for your shop, and ordering from it, end to end: real browsers against the
 * REAL production build (server/src/building `orderFromMenu`, activities `serveTreat`).
 *
 *   npm run build && npm run e2e:menu
 *
 * Spawns its own production server (scripts/lib/server.mjs; port $MENU_PORT or 2701, fresh temp
 * DATA_DIR unless $MENU_DATA_DIR). Client A: desktop 1440x900 (mouse), the shop's builder. Client B:
 * Pixel 7 emulation (touch only; it walks by tap-to-move), the customer. Low graphics.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A's 4 x 4 room (walls and doorway staged through the server path with A's own token); A places a
 *     menu board on an inside wall through the real build UI (palette, the menu editor: a title and 3
 *     lines — one cup, two parcels, one without a price); B sees the chalk board (same menu, drawn)
 *  2. B (touch), standing outside the doorway, taps the board: the panel reads, with the footer;
 *     tapping a line's Order is refused with "Step inside the shop to order."
 *  3. B walks in and orders a line: B's server `held` is the order_* item and B's chip names it; A sees
 *     B holding it; A's panel tally shows ×1 and A got the note; no item text in A's chat or bubbles
 *  4. A edits the menu (Edit words); B's next order from the old panel is refused with "The menu just
 *     changed"; after reopening (and the cooldown) B orders again and it succeeds
 *  5. (cycle 07 QA) Inside the shop, the board by click (A, desktop) and by tap (B, phone, double-tap
 *     to jump on): at its pick spot the menu panel opens, nobody jumps or walks out, and A orders from the
 *     click-opened panel; a phone double-tap on the board opens the menu and its second tap is dropped
 *     (no walk, no jump, still inside: cycle 07 QA D3); on the board's drawn face (a 3 x 3 grid) a click /
 *     tap is the board at the centre and at 6 or more of the 9 points, never takes the player outside, and
 *     the face centre clicked (A) and tapped (B) for real opens the menu (cycle 07 QA D2)
 *  6. B reports the menu (the server records the decoded menu); zero console / page errors on both pages
 *
 * Orders are free: prices are display text and nothing anywhere is paid (server/test/menuOrder.test.ts).
 * BUILD_RANGE=400: the staging client does not walk. With MENU_SHOTS set (e.g. docs/screenshots/menu)
 * the server runs short world days (DAY_LENGTH_MINUTES=4) so the night shots, taken after the checks,
 * do not wait long; an A-frame is staged on open land for its own shots.
 * Env: MENU_PORT, MENU_DATA_DIR, MENU_SHOTS (default none), MENU_CLIENT_DIST (serve another client
 * build), MENU_VERBOSE=1, E2E_RESULT.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MENU_FREE_TEXT, MENU_TEXT, PIECES, addInteractableResolver, parseMenu, pieceMenuInteractable } from '@elsewhere/shared';
import { assert, buildState, cameraSettled, choosePiece, closeBuild, onCanvas, openBuild, placeHere, press, query, screenOf, sleep, snap, tapOrClick, waitSnap, zoomOut } from './lib/browser.mjs';
import { closePanel, hop, touchDoubleTap, useThing } from './lib/phone.mjs';
import { createServer } from './lib/server.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { builderClient } from './lib/seed.mjs';
import { HUT, interiorScene } from './e2e-built-interiors.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.MENU_PORT ?? 2701);
const SHOTS = shotsDir(process.env.MENU_SHOTS, null, ROOT);
const ADMIN_TOKEN = `menu-admin-${Math.random().toString(36).slice(2, 14)}`;
const env = {
  BUILD_RANGE: '400',
  ADMIN_TOKEN,
  ...(SHOTS ? { DAY_LENGTH_MINUTES: '4' } : {}),
  ...(process.env.MENU_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.MENU_CLIENT_DIST) } : {}),
};
const server = createServer({ port: PORT, env, label: 'menu', verbose: !!process.env.MENU_VERBOSE, tmpPrefix: 'elsewhere-menu-', ...(process.env.MENU_DATA_DIR ? { dataDir: process.env.MENU_DATA_DIR } : {}) });
const BASE = server.url;

const log = (...x) => console.log('[menu]', ...x);
const pageErrors = [];
const out = resultFile('menu', () => pageErrors);
const results = [];
let a;
let b;
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  out.add(name, ok, detail);
  console.log(`[menu] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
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
const ready = (s) => s?.local?.ready && s.build?.synced && s.navReady && s.menu;
const text = async (page, sel) => ((await page.textContent(sel).catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
const texts = (page, sel) => page.$$eval(sel, (els) => els.map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim()));

/** The menu as the scripts' own interactable lookup sees it (so the shared useThing helper finds "bp:<id>"). */
const known = new Map();
addInteractableResolver((id) => known.get(id));
function learnMenu(piece) {
  const it = pieceMenuInteractable(piece);
  assert(it, `not a readable menu: ${JSON.stringify(piece)}`);
  known.set(it.id, it);
  return it;
}

const scene = interiorScene();
const TITLE = 'Ivy’s Kitchen';
const LINES = [
  { item: 'Fig cake', price: '2', cup: false },
  { item: 'Mint tea', price: '1', cup: true },
  { item: 'Seed bun', price: '', cup: false },
];
const EXPECT = JSON.stringify({ t: TITLE, l: LINES.map((l) => [l.item, l.price, l.cup ? 'c' : 'p']) });
/** On the north wall's inner face (the wall z −1, x −18..−16), looking into the hut (+z). */
const BOARD = { kind: 'menu_board', x: -17, z: -1, rot: 0 };
/** Outside the hut, a step from its doorway (−19, 3): beyond the room's +0.3 m, within reading reach, the board on a phone's screen. */
const OUTSIDE_B = { x: -17.6, z: 4.1 };
const INSIDE_B = { x: -18.6, z: 1.7 };
const INSIDE_A = { x: -17.4, z: 1.9 };
const DOORSTEP = { x: -18.8, z: 5.4 };
const cameraSettledSafe = (page) => cameraSettled(page).catch(() => undefined);
const inHut = (q) => q.x > HUT.x0 && q.x < HUT.x1 && q.z > HUT.z0 && q.z < HUT.z1;
let sidA = '';
let sidB = '';
let tokenA = '';
let board = null;
let lastOkAt = 0;

/** Order line `i` from the open panel; resolves with the server's answer. */
async function orderLine(page, i) {
  const before = (await snap(page)).menu.result?.at ?? 0;
  await page.locator('[data-testid=menu-line] [data-testid=menu-order]').nth(i).waitFor({ timeout: 10_000 });
  if (page.__touch) await page.locator('[data-testid=menu-line] [data-testid=menu-order]').nth(i).tap();
  else await page.locator('[data-testid=menu-line] [data-testid=menu-order]').nth(i).click();
  const s = await waitSnap(page, (x) => x.menu?.result && x.menu.result.at > before, 'an answer to the order', 20_000);
  return s.menu.result;
}
/** Walk B in through the doorway (tap-to-move routes through it). */
async function walkInB() {
  if (inHut((await snap(b)).local)) return;
  await hop(b, DOORSTEP, 1.0, 180_000);
  await hop(b, INSIDE_B, 1.0, 180_000);
  assert(inHut((await snap(b)).local), 'B did not get inside');
}
async function walkInA() {
  if (inHut((await snap(a)).local)) return;
  await hop(a, DOORSTEP, 0.9, 180_000);
  await hop(a, INSIDE_A, 0.8, 180_000);
  assert(inHut((await snap(a)).local), 'A did not get inside');
}

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
log(`server ${BASE}${env.CLIENT_DIST ? `; client ${env.CLIENT_DIST}` : ''}; shots ${SHOTS ?? 'none'}`);
await server.start();
log(`data dir ${server.dataDir}`);
const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'menu' });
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
  tokenA = await a.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
  assert(tokenA, 'no session token for A');

  await check('1. A places a menu board on an inside wall through the build UI (title + 3 lines); B sees the chalk board', async () => {
    const h = await builderClient(BASE, { token: tokenA });
    try {
      for (const p of [...scene.hutWalls.north, ...scene.hutWalls.west, ...scene.hutWalls.east, ...scene.hutWalls.south]) {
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
    await waitSnap(a, (s) => s.build.pieces.filter((p) => p.level === 0 && (p.kind === 'wall' || p.kind === 'doorway' || p.kind === 'wall_window')).length >= 8, 'A has the walls', 20_000);
    await walkInA();
    await openBuild(a);
    await choosePiece(a, 'menu_board', { category: PIECES.menu_board.category });
    await a.waitForSelector('[data-testid=build-dock] [data-testid=menu-editor]', { timeout: 10_000 });
    await a.fill('[data-testid=menu-edit-title]', TITLE);
    for (let i = 1; i < LINES.length; i++) await a.click('[data-testid=menu-edit-add]');
    for (let i = 0; i < LINES.length; i++) {
      await a.locator('[data-testid=menu-edit-item]').nth(i).fill(LINES[i].item);
      if (LINES[i].price) await a.locator('[data-testid=menu-edit-price]').nth(i).fill(LINES[i].price);
      if (LINES[i].cup) await a.locator('[data-testid=menu-edit-serving]').nth(i).click();
    }
    const serving = await a.$$eval('[data-testid=menu-edit-serving]', (els) => els.map((e) => e.getAttribute('data-serving')));
    assert(JSON.stringify(serving) === JSON.stringify(['parcel', 'cup', 'parcel']), `servings ${JSON.stringify(serving)}`);
    await shot(a, 'menu-editor');
    const wall = (await buildState(a)).pieces.find((p) => p.x === BOARD.x && p.z === BOARD.z && p.level === 0 && PIECES[p.kind].structural);
    assert(wall, 'no north wall');
    const placed = await placeHere(a, BOARD.x, BOARD.z, wall.y + 1.5, { level: 0, aim: { x: BOARD.x, z: BOARD.z + 0.14 } });
    assert(placed.kind === 'menu_board' && placed.rot === BOARD.rot, `placed ${JSON.stringify(placed)}`);
    assert(placed.text === EXPECT, `stored ${placed.text}, expected ${EXPECT}`);
    board = placed;
    learnMenu(board);
    await closeBuild(a);
    // B: the same menu, drawn as a chalkboard (its lettering holder is up).
    const sb = await waitSnap(b, (s) => s.build.pieces.some((p) => p.id === board.id && p.text === EXPECT) && (s.buildRender?.signs ?? 0) >= 1, 'B has the board, drawn', 30_000);
    const m = parseMenu(sb.build.pieces.find((p) => p.id === board.id).text);
    assert(m.title === TITLE && m.lines.length === 3 && m.lines.filter((l) => l.serving === 'cup').length === 1 && m.lines.filter((l) => !l.price).length === 1, `B's menu ${JSON.stringify(m)}`);
    await shot(a, 'board-in-shop-day');
    return `${board.id} on the north wall's inner face (rot ${board.rot}); B draws ${sb.buildRender.signs} lettered board(s)`;
  });

  await check('2. B (touch) outside the doorway taps the board: the panel reads with the footer; an order is refused "Step inside the shop to order."', async () => {
    assert(board, 'no board from check 1');
    await hop(b, DOORSTEP, 1.0, 180_000);
    await hop(b, OUTSIDE_B, 0.5, 120_000);
    // The board is a few metres off, behind the camera buttons at a phone's default zoom: zoom out a little (as a player would).
    const it = known.get(`bp:${board.id}`);
    let zoomedOut = 0;
    for (let i = 0; i < 4; i++) {
      const at = await query(b, 'worldToScreen', it.position.x, it.position.z);
      if (at && at.x > 40 && at.x < b.viewportSize().width - 80 && at.y > 80 && (await onCanvas(b, at.x, at.y))) break;
      await zoomOut(b, 1);
      zoomedOut++;
    }
    await useThing(b, `bp:${board.id}`, { panel: 'panel-menu', approach: OUTSIDE_B, near: 0.6, timeout: 90_000 });
    const s = await snap(b);
    assert(!inHut(s.local) && s.local.z > HUT.z1 + 0.3, `B is not outside: (${s.local.x.toFixed(2)}, ${s.local.z.toFixed(2)})`);
    const items = await texts(b, '[data-testid=panel-menu] [data-testid=menu-item]');
    assert(JSON.stringify(items) === JSON.stringify(LINES.map((l) => l.item)), `B reads ${JSON.stringify(items)}`);
    const prices = await texts(b, '[data-testid=panel-menu] [data-testid=menu-price]');
    assert(JSON.stringify(prices) === JSON.stringify(['2', '1']), `prices ${JSON.stringify(prices)}`);
    const foot = await text(b, '[data-testid=panel-menu] [data-testid=menu-free]');
    assert(foot === MENU_FREE_TEXT, `footer "${foot}"`);
    const title = await text(b, '[data-testid=panel-menu] .sheet__title');
    await shot(b, 'read-panel-phone');
    const r = await orderLine(b, 0);
    assert(!r.ok && r.code === 'outside' && r.text === MENU_TEXT.outside, `answer ${JSON.stringify(r)}`);
    const shown = await text(b, '[data-testid=panel-menu] [data-testid=menu-result]');
    assert(shown === 'Step inside the shop to order.', `B sees "${shown}"`);
    assert(!(await snap(b)).ui.held, 'B holds something');
    // Back to the default zoom (the Zoom in button, as many notches).
    await closePanel(b);
    for (let i = 0; i < zoomedOut; i++) {
      await b.locator('button[aria-label="Zoom in"]').tap().catch(() => undefined);
      await sleep(400);
    }
    return `B at (${s.local.x.toFixed(2)}, ${s.local.z.toFixed(2)}) reads "${title}": ${items.join(', ')}; footer shown; order → "${shown}"`;
  });

  await check('3. B walks in and orders: B holds the order_* item and B\'s chip names it; A sees it; A\'s tally ×1 and the note; no item text in A\'s chat or bubbles', async () => {
    await closePanel(b);
    await walkInB();
    await useThing(b, `bp:${board.id}`, { panel: 'panel-menu', approach: INSIDE_B, near: 1.0, timeout: 90_000 });
    const r = await orderLine(b, 0);
    assert(r.ok && r.item === 'order_parcel' && r.label === 'Fig cake', `answer ${JSON.stringify(r)}`);
    lastOkAt = Date.now();
    const shownB = await text(b, '[data-testid=panel-menu] [data-testid=menu-result]');
    assert(/^You take a Fig cake from .+’s menu\.$/.test(shownB), `B sees "${shownB}"`);
    // B's held, as the server synced it to B and to A.
    await waitSnap(b, (x) => x.ui?.held === 'order_parcel', 'B holds the parcel', 10_000);
    const sa = await waitSnap(a, (x) => x.menu?.heldBy?.[sidB] === 'order_parcel', 'A sees B holding the parcel', 10_000);
    const chip = b.locator('[data-testid=drink-sip]');
    await chip.waitFor({ timeout: 10_000 });
    const chipLabel = await chip.getAttribute('aria-label');
    assert(chipLabel === 'Enjoy your fig cake', `B's chip "${chipLabel}"`);
    await shot(b, 'customer-holding-order');
    // A: the note (counts only), then A's own panel with today's tally.
    const sn = await waitSnap(a, (x) => x.menu?.notes?.includes('One order from your menu'), 'A gets the note', 15_000);
    await useThing(a, `bp:${board.id}`, { panel: 'panel-menu', approach: INSIDE_A, near: 1.0, timeout: 90_000 });
    await waitSnap(a, (x) => x.menu?.tallies?.[board.id]?.counts?.[0] === 1, "A's tally", 15_000);
    await a.waitForSelector('[data-testid=panel-menu] [data-testid=menu-tally-line]', { timeout: 10_000 });
    const tally = await texts(a, '[data-testid=panel-menu] [data-testid=menu-tally-line]');
    assert(JSON.stringify(tally) === JSON.stringify(['×1', '×0', '×0']), `A's tally ${JSON.stringify(tally)}`);
    await shot(a, 'owner-tally');
    await shot(a, 'read-panel-desktop');
    // No item text anywhere on A's screen but A's own menu panel: chat, bubbles, toasts.
    const sa2 = await snap(a);
    const chat = (sa2.ui?.rawChat ?? []).map((m) => m.text).join(' | ');
    const outsidePanel = await a.evaluate(() => {
      const parts = [];
      for (const sel of ['[data-testid=world-overlay]', '[data-testid=chat]', '[data-testid=chat-log]', '.toasts', '[data-testid=toasts]']) for (const el of document.querySelectorAll(sel)) parts.push(el.textContent ?? '');
      return parts.join(' | ');
    });
    for (const name of LINES.map((l) => l.item)) {
      assert(!chat.toLowerCase().includes(name.toLowerCase()), `A's chat has "${name}": ${chat}`);
      assert(!outsidePanel.toLowerCase().includes(name.toLowerCase()), `A's overlay / toasts have "${name}"`);
    }
    await closePanel(a);
    void sa;
    return `B: "${shownB}", chip "${chipLabel}"; A sees B with ${sa.menu.heldBy[sidB]}; A's note "${sn.menu.notes.at(-1)}"; tally ${tally.join(' ')}`;
  });

  await check('4. A edits the menu (Edit words); B\'s order from the old panel is refused "The menu just changed"; reopened, after the cooldown, it succeeds', async () => {
    // B has the menu open (the old one) and keeps it open.
    await closePanel(b);
    await useThing(b, `bp:${board.id}`, { panel: 'panel-menu', approach: INSIDE_B, near: 1.0, timeout: 90_000 });
    const oldRev = (await snap(b)).menu.open.rev;
    // A: build mode, the remove tool, select the board, Edit words, change the first item, Save.
    await openBuild(a);
    await press(a, '[data-testid=build-tool-remove]');
    await waitSnap(a, (s) => s.build.mode === 'remove', 'remove tool', 10_000);
    const wall = (await buildState(a)).pieces.find((p) => p.x === BOARD.x && p.z === BOARD.z && p.level === 0 && PIECES[p.kind].structural);
    let selected = false;
    for (const [dy, dx] of [[1.6, 0], [1.4, 0.2], [1.8, -0.2], [1.3, 0]]) {
      const p = await screenOf(a, BOARD.x + dx, BOARD.z + 0.12, wall.y + dy);
      await a.mouse.click(p.x, p.y);
      if (await waitSnap(a, (s) => s.build.selected === board.id, 'board selected', 3000).then(() => true, () => false)) {
        selected = true;
        break;
      }
    }
    assert(selected, 'could not select the board');
    await press(a, '[data-testid=build-edit-open]');
    await a.waitForSelector('[data-testid=build-edit] [data-testid=menu-editor]', { timeout: 10_000 });
    await a.locator('[data-testid=build-edit] [data-testid=menu-edit-item]').nth(0).fill('Plum cake');
    await shot(a, 'menu-edit-words');
    await press(a, '[data-testid=build-edit-save]');
    const newText = EXPECT.replace('Fig cake', 'Plum cake');
    await waitSnap(a, (s) => s.build.pieces.find((p) => p.id === board.id)?.text === newText, 'A has the edited menu', 15_000);
    await closeBuild(a);
    await waitSnap(b, (s) => s.build.pieces.find((p) => p.id === board.id)?.text === newText, 'B has the edited menu', 15_000);
    // B's panel still shows the menu B read: its order names the old rev.
    const stillOld = await texts(b, '[data-testid=panel-menu] [data-testid=menu-item]');
    assert(stillOld[0] === 'Fig cake' && (await snap(b)).menu.open.rev === oldRev, `B's panel ${JSON.stringify(stillOld)}`);
    const r1 = await orderLine(b, 1);
    assert(!r1.ok && r1.code === 'changed' && r1.text.startsWith('The menu just changed'), `answer ${JSON.stringify(r1)}`);
    const shown1 = await text(b, '[data-testid=panel-menu] [data-testid=menu-result]');
    assert(shown1.startsWith('The menu just changed'), `B sees "${shown1}"`);
    // Reopen; wait out the cooldown since B's last order; order again.
    await closePanel(b);
    const wait = lastOkAt + 21_000 - Date.now();
    if (wait > 0) await sleep(wait);
    await useThing(b, `bp:${board.id}`, { panel: 'panel-menu', approach: INSIDE_B, near: 1.0, timeout: 90_000 });
    const items = await texts(b, '[data-testid=panel-menu] [data-testid=menu-item]');
    assert(items[0] === 'Plum cake', `B reopened ${JSON.stringify(items)}`);
    const r2 = await orderLine(b, 0);
    assert(r2.ok && r2.label === 'Plum cake' && r2.item === 'order_parcel', `answer ${JSON.stringify(r2)}`);
    lastOkAt = Date.now();
    return `old panel → "${shown1}"; reopened (${items.join(', ')}) → "${r2.text}"`;
  });

  await check('5. Inside the shop: a click (A, desktop) and a tap (B, phone) on the board open the menu (no jump, no walk outside); A orders from it; clicks / taps on the board face stay inside', async () => {
    assert(board, 'no board from check 1');
    await closePanel(a);
    await closePanel(b);
    await walkInA();
    await walkInB();
    const it = known.get(`bp:${board.id}`);
    const wall = (await buildState(a)).pieces.find((p) => p.x === BOARD.x && p.z === BOARD.z && p.level === 0 && PIECES[p.kind].structural);
    const out = [];
    /** Where on screen `page` picks the board (scanning around its pick anchor), or null. */
    const pickSpot = async (page) => {
      const kind = page.__touch ? 'touch' : 'mouse';
      const c = await query(page, 'worldToScreen', it.position.x, it.position.z, wall.y + 0.7);
      for (const [dx, dy] of [[0, 0], [0, -8], [0, 8], [8, 0], [-8, 0], [0, -16], [0, 16]]) {
        const x = c.x + dx;
        const y = c.y + dy;
        if ((await query(page, 'pick', x, y, kind))?.id === it.id && (await onCanvas(page, x, y))) return { x, y };
      }
      return null;
    };
    const jumped = async (page, sid) => {
      const s = await snap(page);
      const me = s.jump?.players?.find((p) => p.id === sid);
      return !!s.jump?.jumping || !!s.jump?.perch || me?.anim === 'jump';
    };
    /** One click / tap (or a touch double-tap) at the board's pick spot: the menu opens, nobody jumps or leaves the shop. */
    const atPickSpot = async (label, page, sid, double) => {
      await cameraSettledSafe(page);
      const sp = await pickSpot(page);
      assert(sp, `${label}: no screen point picks the board`);
      const before = (await snap(page)).local;
      // World taps (walk / jump, `snap().taps`) logged from here on (by page time: the log keeps the last 8).
      const tapsFrom = await page.evaluate(() => performance.now());
      let second = null;
      // Diagnostics: each pointer event on the canvas as the page saw it (event time, handler time), and
      // the camera's focus shift (a phone sheet re-frames the view) sampled every animation frame.
      if (double)
        await page.evaluate(() => {
          const log = (window.__ftTapLog = { ev: [], cam: [] });
          const c = document.querySelector('canvas');
          for (const t of ['pointerdown', 'pointerup'])
            c?.addEventListener(t, (e) => log.ev.length < 12 && log.ev.push({ t, at: Math.round(e.timeStamp), ran: Math.round(performance.now()), x: Math.round(e.clientX), y: Math.round(e.clientY) }), { capture: true });
          const t0 = performance.now();
          const tick = () => {
            const sh = window.__ELSEWHERE__?.snapshot()?.cameraShift;
            if (sh && log.cam.length < 40) log.cam.push({ at: Math.round(performance.now()), s: [sh.shift.x, sh.shift.y], tg: [sh.target.x, sh.target.y] });
            if (performance.now() - t0 < 4000) requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
      if (!double) await tapOrClick(page, sp.x, sp.y);
      else {
        // A second tap soon after (a double-tap on the board, as an impatient player might), its touch
        // 400 ms after the first lift by the event times the page sees: longer than the jump's 300 ms
        // window, within the used-tap guard's 600 ms (input.ts USED_TAP_GUARD_MS). Both taps' events go out
        // back to back with those times (scripts/lib/phone.mjs touchDoubleTap): two touchscreen.tap calls
        // reached the page 0.3-1.5 s apart on a loaded machine.
        const sent = await touchDoubleTap(page, sp.x, sp.y, { dx: 2, dy: 1, hold: 60, gap: 400 });
        second = { gapMs: sent[2] - sent[1] };
        await sleep(120);
        const s2 = await snap(page);
        second.panel = s2.ui?.panel ?? null;
        second.path = s2.motion?.path?.goal ?? null;
        second.after = { pick: await query(page, 'pick', sp.x + 2, sp.y + 1, 'touch'), ground: await query(page, 'groundFromScreen', sp.x + 2, sp.y + 1), indoorClick: await query(page, 'indoorClick', sp.x + 2, sp.y + 1), playerMenu: s2.ui?.playerMenu ?? null, players: s2.players.map((p) => [p.id === sidA ? 'A' : p.id === sidB ? 'B' : p.id, +p.x.toFixed(2), +p.z.toFixed(2)]), camera: s2.camera?.focus ?? null };
      }
      await page.waitForSelector('[data-testid=panel-menu]', { timeout: 15_000 });
      await sleep(150);
      const route = (await snap(page)).motion?.path ?? null;
      await sleep(1500);
      const s = await snap(page);
      const taps = (s.taps ?? []).filter((t) => t.at >= Math.floor(tapsFrom)).map((t) => `${t.route}:${t.ok}`);
      if (double) {
        second.events = await page.evaluate(() => window.__ftTapLog);
        const ev = second.events?.ev ?? [];
        const up1 = ev.find((e) => e.t === 'pointerup');
        const down2 = ev.filter((e) => e.t === 'pointerdown')[1];
        second.eventGapMs = up1 && down2 ? down2.at - up1.at : null;
        if (process.env.E2E_DIAG) log(`[diag] ${label} double-tap: gap sent ${second.gapMs} ms, event gap seen (up1 → down2) ${second.eventGapMs} ms; ${JSON.stringify(second)}`);
      }
      const how = `${page.__touch ? (double ? 'double-tap' : 'tap') : 'click'} at (${Math.round(sp.x)}, ${Math.round(sp.y)})`;
      assert(inHut(s.local), `${label} left the shop after a ${how}: (${s.local.x.toFixed(2)}, ${s.local.z.toFixed(2)}) from (${before.x.toFixed(2)}, ${before.z.toFixed(2)}); taps after the first ${JSON.stringify(taps)}; walk ${JSON.stringify(route)?.slice(0, 300)}; board read spot ${JSON.stringify(it.position)}; second tap ${JSON.stringify(second)}`);
      assert(!(await jumped(page, sid)), `${label} jumped after a ${how}`);
      // A double-tap's second tap is part of the use (cycle 07 QA D3: UsedTapGuard): never a walk or a jump.
      if (double) assert(taps.length === 0, `${label}: the second tap of a ${how} was a world tap: ${JSON.stringify(taps)}; second tap ${JSON.stringify(second)}`);
      out.push(`${label} ${how} opened the menu (taps ${JSON.stringify(taps)}), still inside`);
    };
    await atPickSpot('A', a, sidA, false);
    const r = await orderLine(a, 2);
    assert(r.ok && r.label === 'Seed bun', `A's order from the click-opened panel: ${JSON.stringify(r)}`);
    await waitSnap(a, (x) => x.ui?.held === 'order_parcel', 'A holds the order', 10_000);
    out.push(`A ordered: "${r.text}"`);
    await closePanel(a);
    await atPickSpot('B', b, sidB, false);
    await closePanel(b);
    await walkInB();
    // A double-tap on the board (phone): the first tap opens the menu at once and the phone's sheet
    // re-frames the camera, so the second tap used to land on the ground outside and walk B out of the
    // shop (cycle 07 QA D3). Now the second tap is dropped: the menu is open and B is still inside.
    await atPickSpot('B', b, sidB, true);
    await closePanel(b);
    await walkInB();
    // The board's drawn face: a 3 x 3 grid of points on it (0.9 x 1.0 m, 1.1-2.1 m up the wall's inner side).
    for (const [label, page] of [['A', a], ['B', b]]) {
      // A out of the shop before B looks (A, standing between B and the board, is what B's taps pick).
      if (label === 'B') await hop(a, DOORSTEP, 0.9, 180_000);
      await cameraSettledSafe(page);
      const kind = page.__touch ? 'touch' : 'mouse';
      const face = [];
      // Cycle 07 QA D2: a click / tap on the board's face is the board (its face pick anchor, or the indoor
      // ray meeting the board): the centre always, and at least 6 of the 9 points.
      const onBoard = [];
      let centreOnBoard = false;
      for (const fy of [1.2, 1.6, 2.0]) {
        for (const fx of [-0.35, 0, 0.35]) {
          const p = await query(page, 'worldToScreen', BOARD.x + fx, BOARD.z + 0.16, wall.y + fy);
          if (!p || !(await onCanvas(page, p.x, p.y))) {
            face.push(`(${fx},${fy}) off-canvas`);
            continue;
          }
          const pick = await query(page, 'pick', p.x, p.y, kind);
          const res = pick ? null : await query(page, 'indoorClick', p.x, p.y);
          const g = pick || res ? null : await query(page, 'storeyFromScreen', p.x, p.y);
          const what = pick ? `pick:${pick.id === it.id ? 'board' : pick.id}` : res ? (res.kind === 'walk' ? `walk(${res.at.x.toFixed(1)},${res.at.z.toFixed(1)})` : res.kind === 'interact' ? `interact:${res.id === it.id ? 'board' : res.id}` : res.kind) : g ? `ground(${g.x.toFixed(1)},${g.z.toFixed(1)})` : 'none';
          face.push(`(${fx},${fy})→${what}`);
          if (pick?.id === it.id || (res?.kind === 'interact' && res.id === it.id)) {
            onBoard.push(`(${fx},${fy})`);
            if (fx === 0 && fy === 1.6) centreOnBoard = true;
          }
          if (res?.kind === 'walk') assert(inHut(res.at), `${label}: a ${kind} on the board face at (${fx}, ${fy}) walks outside to ${JSON.stringify(res.at)}`);
          if (g) assert(inHut(g), `${label}: a ${kind} on the board face at (${fx}, ${fy}) falls through to the ground outside ${JSON.stringify(g)}`);
        }
      }
      assert(centreOnBoard, `${label}: a ${kind} on the board's face centre is not the board: ${face.join(' ')}`);
      assert(onBoard.length >= 6, `${label}: only ${onBoard.length} of 9 board face points are the board: ${face.join(' ')}`);
      // Click / tap the face centre for real: the menu opens and the player stays inside.
      const c = await query(page, 'worldToScreen', BOARD.x, BOARD.z + 0.16, wall.y + 1.6);
      await tapOrClick(page, c.x, c.y);
      await sleep(2500);
      const s = await snap(page);
      const opened = !!(await page.$('[data-testid=panel-menu]'));
      assert(inHut(s.local), `${label}: a ${kind} on the board's face centre took the player out to (${s.local.x.toFixed(2)}, ${s.local.z.toFixed(2)})`);
      assert(opened, `${label}: a ${kind} on the board's face centre did not open the menu (face ${face.join(' ')})`);
      out.push(`${label} face [${face.join(' ')}] (${onBoard.length}/9 the board); centre ${kind}: menu opened, still inside at (${s.local.x.toFixed(2)}, ${s.local.z.toFixed(2)})`);
      log(`${label} face: ${face.join(' ')}; centre ${kind} opened the menu: ${opened}`);
      await closePanel(page);
    }
    return out.join('; ');
  });

  await check('6. B reports the menu (the server records the decoded menu); zero console / page errors on both pages', async () => {
    if (!(await b.$('[data-testid=panel-menu]'))) await useThing(b, `bp:${board.id}`, { panel: 'panel-menu', approach: INSIDE_B, near: 1.0, timeout: 90_000 });
    await press(b, '[data-testid=panel-menu] [data-testid=menu-report]');
    let rep = null;
    for (let i = 0; i < 60 && !rep; i++) {
      const res = await fetch(`${BASE}/api/admin/reports?limit=20`, { headers: { Authorization: `Bearer ${ADMIN_TOKEN}` } });
      assert(res.ok, `admin reports ${res.status}`);
      rep = ((await res.json()).reports ?? []).find((x) => String(x.details ?? '').includes(board.id)) ?? null;
      if (!rep) await sleep(250);
    }
    assert(rep, 'no report about the menu on the server');
    const want = `menu: "${TITLE} — Plum cake (2), Mint tea (1) [cup], Seed bun"`;
    assert(rep.details.includes(want), `report details "${rep.details}"`);
    assert(!rep.details.includes('"l":'), 'the report holds the raw JSON');
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return `report ${rep.id}: "${rep.details}"; no errors`;
  });

  if (SHOTS) {
    // Screenshots only: an A-frame on open land (read-only: not in a shop), by day; then both by night.
    const h = await builderClient(BASE, { token: tokenA });
    try {
      const r = await h.place({ kind: 'menu_aframe', variant: 'green', x: -14, z: 4.5, rot: 0, text: JSON.stringify({ t: 'Garden stall', l: [['Apples', 'free', 'p'], ['Lemonade', '1', 'c']] }) });
      log('a-frame', r.ok ? r.pieceId : `${r.reason} ${r.message}`);
    } finally {
      await h.leave();
    }
    await closePanel(a);
    await closePanel(b);
    await hop(a, { x: -15.6, z: 6.2 }, 1.0, 120_000).catch((e) => log('hop', e.message));
    await sleep(1500);
    await shot(a, 'aframe-day');
    const night = await waitSnap(a, (s) => s.meadow?.clock?.lightsOn === true, 'night', 300_000).then(() => true, () => false);
    if (night) {
      await sleep(1500);
      await shot(a, 'aframe-night');
      await hop(a, INSIDE_A, 0.8, 180_000).catch((e) => log('hop', e.message));
      await sleep(1500);
      await shot(a, 'board-in-shop-night');
    } else log('no night within 5 min: night shots skipped');
  }
} catch (err) {
  record('script', false, String(err?.stack ?? err));
} finally {
  await browser.close().catch(() => undefined);
  await server.stop();
}

const failed = results.filter((r) => !r.ok);
console.log(`[menu] ${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
