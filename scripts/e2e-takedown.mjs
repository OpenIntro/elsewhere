#!/usr/bin/env node
/**
 * Cycle 09, Brief TD — "Take down my holiday pieces", end to end: real browsers against the REAL production
 * build (server/src/building `takeDownSeasonal`, client/src/build BuildUi `TakeDownCard` + actions `takeDown`).
 * The owner's ruling: holiday pieces stay after 6 January until their owners remove them ("It could be kind
 * of funny if they end up leaving them"); nothing reminds, asks or removes them by itself. This suite checks
 * exactly that, and the owner-pressed two-tap button.
 *
 *   npm run build && npm run e2e:takedown
 *
 * Own production server (scripts/lib/server.mjs; port $TAKEDOWN_PORT or 2717, fresh temp DATA_DIR) with
 * FESTIVE_FORCE=on WEATHER_FORCE=clear WEATHER_FORCE_COVER=0, ADMIN_TOKEN set (the memory-only weather
 * override, POST /api/admin/weather) and BUILD_RANGE=400. Desktop A (1440x900, mouse) and Pixel 7 B (touch
 * only) through `launchBrowser`; low graphics. C is a protocol client (scripts/lib/seed.mjs builderClient).
 * Every toast / dialog text on A and B is recorded from the DOM (a MutationObserver, across reloads).
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A places a wreath and a holiday tree (build UI); admin {festive:false}; A plays 60 s and rejoins: no
 *     toast, note or prompt about holiday pieces appears (every toast text recorded); the pieces still stand
 *     for A and B
 *  2. Remove mode shows "Take down my holiday pieces (2)"; two presses → both gone for A and B within 5 s;
 *     A's string lights, lantern and walls stay
 *  3. B's skipped pieces (see the deviation note): nothing of the catalogue can rest on a holiday tree (a
 *     crate on B's tree is refused); B with 41 holiday trees: the first take-down removes 40, skips 1
 *     ("Press again to take down the rest."), and nothing else of B's (its crate) or A's changes; the
 *     second press takes the last one
 *  4. A forged build_take_down from C (naming A's profile and pieces, junk payloads) removes nothing of A's
 *     or B's; C's third call within 30 s → rate_limited; with festive off a new wreath is still refused
 *     holiday_only (and A's wreath still stands)
 *  5. Pixel 7: the button passes the 8 px rule in the remove panel (412x915, 390x844, 844x390, and 360x800,
 *     393x851, 412x839, 800x360, 863x360, 915x412; on top at its
 *     centre by elementFromPoint; not armed by the tap that opened the remove tool); zero console errors
 *
 * Deviation (brief TD, check 3 as written: "B's holiday tree with a crate resting on it → '1 piece holds
 * something up'"): no piece of the catalogue can rest on a wreath or a holiday tree (neither is a surface,
 * a floor, a wall or structural), so that refusal cannot be produced in a real world; the skip path it would
 * take (removalPlan refused → skipped and counted, nothing changes) is covered by server/test/takeDown.test.ts.
 * Check 3 here proves the crate cannot rest on the tree and exercises the real skip path that can happen (the
 * cap of 40).
 *
 * Env: TAKEDOWN_PORT, TAKEDOWN_SHOTS (screenshot dir, default none: the button in the remove panel, armed,
 * on desktop and phone), TAKEDOWN_CLIENT_DIST (serve another client build; the static server refuses paths
 * containing `.claude/`, so a worktree build is served from a copy outside it), TAKEDOWN_VERBOSE=1, E2E_RESULT.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { PIECES } from '@elsewhere/shared';
import { assert, choosePiece, closeBuild, hopToward, openBuild, placeHere, rotateTo, sleep, snap, waitSnap, zoomOut } from './lib/browser.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { builderClient } from './lib/seed.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { ROOT, createServer } from './lib/server.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.TAKEDOWN_PORT ?? 2717);
const SHOTS = shotsDir(process.env.TAKEDOWN_SHOTS, null, ROOT);
const VERBOSE = !!process.env.TAKEDOWN_VERBOSE;
const ADMIN_TOKEN = `takedown-admin-${Math.random().toString(36).slice(2, 14)}`;
const env = {
  WEATHER_ENABLED: '1',
  FESTIVE_FORCE: 'on',
  WEATHER_FORCE: 'clear',
  WEATHER_FORCE_COVER: '0',
  WEATHER_SEED: 'e2e-takedown',
  ADMIN_TOKEN,
  BUILD_RANGE: '400',
  ...(process.env.TAKEDOWN_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.TAKEDOWN_CLIENT_DIST) } : {}),
};
const server = createServer({ port: PORT, env, label: 'takedown', verbose: VERBOSE, tmpPrefix: 'elsewhere-takedown-' });
const BASE = server.url;
const log = (...x) => console.log('[takedown]', ...x);

const pageErrors = [];
const out = resultFile('takedown', () => pageErrors);
const results = [];
let a = null;
let b = null;
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  out.add(name, ok, detail);
  log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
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
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 84 }).catch((e) => log('screenshot failed', name, e.message));
}
const ready = (s) => s?.local?.ready && s.build?.synced && s.navReady && s.weather?.payload;
const tap = (page, sel) => (page.__touch ? page.locator(sel).tap() : page.click(sel));

async function adminWeather(body) {
  const res = await fetch(`${BASE}/api/admin/weather`, { method: 'POST', headers: { authorization: `Bearer ${ADMIN_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert(res.ok, `admin weather ${JSON.stringify(body)}: HTTP ${res.status}`);
  return res.json();
}
const waitPayload = (page, pred, label, timeout = 20_000) => waitSnap(page, (s) => s.weather?.payload && pred(s.weather.payload), label, timeout);

/** Every toast / note / dialog text that appears on a page (across reloads: recorded in node). */
const notes = [];
const NOTE_SCAN = `(() => {
  const seen = new Map();
  const scan = () => {
    for (const el of document.querySelectorAll('[data-testid=toast], .toast, [role=dialog], [role=alertdialog], [role=alert]')) {
      const t = (el.textContent || '').replace(/\\s+/g, ' ').trim();
      if (!t || seen.get(el) === t) continue;
      seen.set(el, t);
      try { window.__tdNote(t); } catch {}
    }
  };
  new MutationObserver(scan).observe(document, { subtree: true, childList: true, characterData: true });
})();`;
/** Anything about holiday pieces a note could say (the owner's ruling: none may appear by itself). */
const HOLIDAY_RE = /holiday|wreath|festive|decorat|christmas|take (them|it|these|those)? ?down|tree/i;

/** Retry a protocol place through the build bucket's refusals. */
async function placeRetry(client, p) {
  let r = await client.place(p);
  for (let i = 0; i < 30 && !r.ok && r.reason === 'rate_limited'; i++) {
    await sleep(600);
    r = await client.place(p);
  }
  return r;
}
/** A protocol take-down; resolves with the result (or null after `wait` ms). */
async function sendTakeDown(client, payload, wait = 4000) {
  const got = [];
  const off = client.room.onMessage('build_take_down_result', (m) => got.push(m));
  client.room.send('build_take_down', payload);
  const t0 = Date.now();
  while (!got.length && Date.now() - t0 < wait) await sleep(50);
  if (typeof off === 'function') off();
  return got[0] ?? null;
}

/** The take-down button's rect, whether it is on top at its centre, and the smallest gap to any other visible control. */
async function gapCheck(page) {
  return page.evaluate(() => {
    const btn = document.querySelector('[data-testid=build-takedown]');
    if (!btn) return { error: 'no button' };
    const r = btn.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const top = document.elementFromPoint(cx, cy);
    const onTop = !!top && (top === btn || btn.contains(top));
    const SEL = 'button, [role=button], [role=menuitem], a[href], input, select, textarea, [data-testid=joystick], [data-testid=touch-action], [data-testid=touch-jump], [data-testid=camera-buttons] > *, [data-testid=toast], [data-testid=chat-preview], nav';
    const W = innerWidth;
    const H = innerHeight;
    let min = Infinity;
    let nearest = '';
    for (const el of document.querySelectorAll(SEL)) {
      if (el === btn || el.contains(btn) || btn.contains(el)) continue;
      const q = el.getBoundingClientRect();
      if (q.width < 1 || q.height < 1 || q.right <= 0 || q.bottom <= 0 || q.left >= W || q.top >= H) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue;
      const dx = Math.max(q.left - r.right, r.left - q.right, 0);
      const dy = Math.max(q.top - r.bottom, r.top - q.bottom, 0);
      const overlap = dx === 0 && dy === 0;
      const gap = overlap ? -1 : Math.hypot(dx, dy);
      if (gap < min) {
        min = gap;
        nearest = `${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)}"`;
      }
    }
    return { rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }, onTop, inView: r.left >= 0 && r.top >= 0 && r.right <= W && r.bottom <= H, min: Math.round(min * 10) / 10, nearest, text: btn.textContent, armed: btn.getAttribute('data-armed') };
  });
}

/** A's two walls on the cottage site's south line (outside faces towards the camera). */
const WALL1 = { x: -17, z: 2 };
const WALL2 = { x: -15, z: 2 };
const face = (w) => ({ x: w.x, z: w.z + 0.14 });
const STAND_A = { x: -16.5, z: 5.5 };
const TREE_A = { x: -13.5, z: 5.5 };
/** A walks between these while "playing" for 60 s. */
const LOOP = [
  { x: -12, z: 8 },
  { x: -16, z: 7 },
];
/** B's ground: open meadow by the Residential lane (x −19..−11, z 15..23). */
const SPOTS = [];
for (let x = -19; x <= -9; x++) for (let z = 13; z <= 25; z++) SPOTS.push([x, z]);

let tokenA = '';
let tokenB = '';
const ids = {};
let observer = null;
const removed = [];

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
log(`server ${BASE}${env.CLIENT_DIST ? `; client ${env.CLIENT_DIST}` : ''}; shots ${SHOTS ?? 'none'}`);
await server.start();
log(`data dir ${server.dataDir}`);
const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'takedown' });
const LOW_GFX = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const ctxB = await browser.newContext({ ...devices['Pixel 7'] });
for (const [ctx, label] of [
  [ctxA, 'A'],
  [ctxB, 'B'],
]) {
  await ctx.addInitScript(LOW_GFX);
  await ctx.exposeBinding('__tdNote', (_src, text) => notes.push({ who: label, text: String(text), at: Date.now() }));
  await ctx.addInitScript(NOTE_SCAN);
}
a = await ctxA.newPage();
b = await ctxB.newPage();
b.__touch = true;
watch(a, 'A(desktop)');
watch(b, 'B(phone)');

const piecesOf = async (page) => (await snap(page)).build.pieces;
const has = (list, id) => list.some((p) => p.id === id);

try {
  await a.goto(`${BASE}/?autojoin=1`);
  await b.goto(`${BASE}/?autojoin=1`);
  await waitSnap(a, ready, 'A ready (with a weather message)');
  await waitSnap(b, ready, 'B ready (with a weather message)');
  tokenA = await a.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
  tokenB = await b.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
  assert(tokenA && tokenB, 'no session tokens');
  observer = await builderClient(BASE, { name: 'Observer' });
  observer.room.onMessage('build_removed', (m) => removed.push({ ...m, at: Date.now() }));

  await check('1. A places a wreath and a holiday tree; admin {festive:false}; A plays 60 s and rejoins: no toast, note or prompt about holiday pieces; the pieces still stand for A and B', async () => {
    const p0 = (await snap(a)).weather.payload;
    assert(p0.festive === true, `start payload ${JSON.stringify(p0)}`);
    await hopToward(a, STAND_A, 1.0);
    await zoomOut(a, 1);
    await openBuild(a);
    await choosePiece(a, 'wall', { category: 'structure', variant: 'cream' });
    await rotateTo(a, 0, { key: true });
    const w1 = await placeHere(a, WALL1.x, WALL1.z);
    const w2 = await placeHere(a, WALL2.x, WALL2.z);
    ids.walls = [w1.id, w2.id];
    await choosePiece(a, 'string_lights', { category: 'decor', variant: 'festive' });
    ids.lights = (await placeHere(a, WALL1.x, WALL1.z, w1.y + 2.45, { level: 0, aim: face(WALL1) })).id;
    await choosePiece(a, 'wall_lantern', { category: 'decor' });
    ids.lantern = (await placeHere(a, WALL1.x, WALL1.z, w1.y + 2.22, { level: 0, aim: face(WALL1) })).id;
    await choosePiece(a, 'wreath', { category: 'decor' });
    const wreath = await placeHere(a, WALL2.x, WALL2.z, w2.y + 1.7, { level: 0, aim: face(WALL2) });
    assert(wreath.kind === 'wreath', `wreath ${JSON.stringify(wreath)}`);
    ids.wreath = wreath.id;
    await choosePiece(a, 'holiday_tree', { category: 'garden' });
    const tree = await placeHere(a, TREE_A.x, TREE_A.z);
    assert(tree.kind === 'holiday_tree', `tree ${JSON.stringify(tree)}`);
    ids.tree = tree.id;
    ids.aProfile = tree.ownerId;
    await closeBuild(a);
    const all = [ids.wreath, ids.tree, ids.lights, ids.lantern, ...ids.walls];
    await waitSnap(b, (s) => all.every((id) => has(s.build.pieces, id)), 'B has all of A’s pieces', 20_000);

    // 6 January has passed (the admin override, as the weather service would on the 7th).
    const tOff = Date.now();
    await adminWeather({ festive: false });
    await waitPayload(a, (p) => p.festive === false, 'A hears festive:false', 15_000);
    await waitPayload(b, (p) => p.festive === false, 'B hears festive:false', 15_000);
    // A plays for 60 s: walks about, looks round, opens and closes build mode once (place tool only).
    let i = 0;
    while (Date.now() - tOff < 60_000) {
      await hopToward(a, LOOP[i++ % LOOP.length], 1.5, 30_000).catch(() => undefined);
      if (i === 2) {
        await openBuild(a);
        await sleep(1500);
        await closeBuild(a);
      }
      await sleep(1000);
    }
    // …and rejoins (a reload: a fresh join with the same token).
    await a.reload();
    await waitSnap(a, ready, 'A ready after the rejoin', 90_000);
    await sleep(8000);
    const since = notes.filter((n) => n.at >= tOff);
    const bad = since.filter((n) => HOLIDAY_RE.test(n.text));
    assert(bad.length === 0, `notes about holiday pieces: ${JSON.stringify(bad)}`);
    assert(!(await a.$('[data-testid=build-takedown]')) && !(await b.$('[data-testid=build-takedown]')), 'a take-down control is showing outside the remove tool');
    for (const [label, page] of [
      ['A', a],
      ['B', b],
    ]) {
      const list = await piecesOf(page);
      for (const id of all) assert(has(list, id), `${label}: ${id} gone after the period`);
    }
    assert(!removed.some((m) => m.ids.some((id) => all.includes(id))), `pieces removed: ${JSON.stringify(removed)}`);
    return `wreath ${ids.wreath}, tree ${ids.tree} (+ lights, lantern, 2 walls); ${Math.round((Date.now() - tOff) / 1000)} s after festive:false incl. a rejoin: ${since.length} toast/note text(s) recorded, none about holiday pieces${since.length ? ` (${[...new Set(since.map((n) => n.text))].slice(0, 6).join(' | ')})` : ''}; all pieces stand for A and B`;
  });

  await check('2. Remove mode shows "Take down my holiday pieces (2)"; two presses → both gone for A and B within 5 s; A’s string lights, lantern and walls stay', async () => {
    await openBuild(a);
    await a.click('[data-testid=build-tool-remove]');
    await waitSnap(a, (s) => s.build.mode === 'remove', 'A in remove mode', 10_000);
    const btn = a.locator('[data-testid=build-takedown]');
    await btn.waitFor({ timeout: 10_000 });
    const label = (await btn.textContent())?.trim();
    assert(label === 'Take down my holiday pieces (2)', `button "${label}"`);
    assert(!(await btn.getAttribute('data-armed')), 'armed before any press');
    await shot(a, 'takedown-button-desktop');
    await btn.click();
    await a.waitForFunction(() => document.querySelector('[data-testid=build-takedown]')?.getAttribute('data-armed') === 'yes', null, { timeout: 5000 });
    const armedText = (await btn.textContent())?.trim();
    assert(armedText === 'Take down 2? Press again', `armed "${armedText}"`);
    const sent0 = (await snap(a)).takeDown?.sent ?? 0;
    assert(sent0 === 0, `sent before the second press: ${sent0}`);
    await shot(a, 'takedown-armed-desktop');
    const t0 = Date.now();
    await btn.click();
    const gone = (s) => !has(s.build.pieces, ids.wreath) && !has(s.build.pieces, ids.tree);
    await waitSnap(a, gone, 'A: wreath and tree gone', 5000);
    await waitSnap(b, gone, 'B: wreath and tree gone', Math.max(500, 5000 - (Date.now() - t0)));
    const secs = (Date.now() - t0) / 1000;
    assert(secs <= 5, `took ${secs} s`);
    const sa = await snap(a);
    assert(sa.takeDown?.last?.ok === true && sa.takeDown.last.removed === 2 && sa.takeDown.last.text === 'Took down 2 holiday pieces.', `result ${JSON.stringify(sa.takeDown)}`);
    for (const [label, page] of [
      ['A', a],
      ['B', b],
    ]) {
      const list = await piecesOf(page);
      for (const id of [ids.lights, ids.lantern, ...ids.walls]) assert(has(list, id), `${label}: ${id} was taken down`);
    }
    const msg = removed.filter((m) => m.ids.includes(ids.wreath));
    assert(msg.length === 1 && msg[0].by === 'owner' && msg[0].ids.length === 2, `buildRemoved ${JSON.stringify(msg)}`);
    await a.waitForFunction(() => !document.querySelector('[data-testid=build-takedown]'), null, { timeout: 5000 });
    const toast = notes.find((n) => n.who === 'A' && n.text.includes('Took down 2 holiday pieces.'));
    assert(toast, 'no result toast on A');
    // Nothing about it reaches anyone else (B sees the pieces go, nothing more).
    await sleep(1500);
    const toB = notes.filter((n) => n.who === 'B' && n.at >= t0 && HOLIDAY_RE.test(n.text));
    assert(toB.length === 0, `B was told: ${JSON.stringify(toB)}`);
    await closeBuild(a);
    return `gone on A and B after ${secs.toFixed(1)} s (one buildRemoved {by:'owner'}, 2 ids); toast "${toast.text}"; lights, lantern, 2 walls stay`;
  });

  await check('3. Nothing can rest on B’s holiday tree (a crate there is refused); B with 41 trees: 40 taken down, 1 skipped ("Press again…"), B’s crate and A’s pieces unchanged; the second press takes the last', async () => {
    await adminWeather({ festive: true });
    await waitPayload(b, (p) => p.festive === true, 'B hears festive:true', 15_000);
    const hb = await builderClient(BASE, { token: tokenB });
    let crateTry;
    let trees = 0;
    try {
      // B's crate, then B's trees on free spots of the meadow (bushes there refuse a spot: the next is tried).
      for (const [x, z] of SPOTS) {
        const c = await placeRetry(hb, { kind: 'crate', variant: PIECES.crate.variants[0].id, x, z });
        if (c.ok) {
          ids.bCrate = c.pieceId;
          break;
        }
      }
      assert(ids.bCrate, 'B could not place a crate');
      for (const [x, z] of SPOTS) {
        if (trees >= 41) break;
        const r = await placeRetry(hb, { kind: 'holiday_tree', variant: trees ? 'festive' : 'warm', x, z });
        if (!r.ok) continue;
        if (!trees) ids.bTreeSpot = { x, z };
        trees++;
      }
      // A crate on (in) the holiday tree: refused — nothing of the catalogue rests on a festive piece.
      crateTry = await placeRetry(hb, { kind: 'crate', variant: PIECES.crate.variants[0].id, x: ids.bTreeSpot.x, z: ids.bTreeSpot.z });
      assert(!crateTry.ok, `a crate was placed on the tree: ${JSON.stringify(crateTry)}`);
    } finally {
      await hb.leave();
    }
    assert(trees === 41, `B has ${trees} trees`);
    const bBefore = (await piecesOf(a)).filter((p) => p.ownerId !== ids.aProfile && (p.kind === 'holiday_tree' || p.id === ids.bCrate));
    const aBefore = (await piecesOf(a)).filter((p) => p.ownerId === ids.aProfile).map((p) => p.id).sort();
    await waitSnap(b, (s) => s.takeDown?.count === 41, 'B counts 41', 20_000);
    await sleep(4000); // the build bucket refills after the placements
    await openBuild(b);
    await tap(b, '[data-testid=build-tool-remove]');
    await waitSnap(b, (s) => s.build.mode === 'remove', 'B in remove mode', 10_000);
    const btn = b.locator('[data-testid=build-takedown]');
    await btn.waitFor({ timeout: 10_000 });
    assert((await btn.textContent())?.trim() === 'Take down my holiday pieces (41)', `B button "${await btn.textContent()}"`);
    await btn.tap();
    await b.waitForFunction(() => document.querySelector('[data-testid=build-takedown]')?.getAttribute('data-armed') === 'yes', null, { timeout: 5000 });
    await shot(b, 'takedown-armed-phone');
    await btn.tap();
    const r1 = (await waitSnap(b, (s) => s.takeDown?.last && s.takeDown.sent === 1, 'B first result', 10_000)).takeDown.last;
    assert(r1.ok && r1.removed === 40 && r1.skipped === 1 && r1.text === 'Took down 40 holiday pieces. Press again to take down the rest.', `first ${JSON.stringify(r1)}`);
    const left = await waitSnap(a, (s) => s.build.pieces.filter((p) => p.kind === 'holiday_tree' && p.ownerId !== ids.aProfile).length === 1, 'A sees one tree of B’s left', 10_000);
    assert(has(left.build.pieces, ids.bCrate), 'B’s crate gone');
    const crate0 = bBefore.find((p) => p.id === ids.bCrate);
    const crate1 = left.build.pieces.find((p) => p.id === ids.bCrate);
    assert(JSON.stringify(crate0) === JSON.stringify(crate1), `B's crate changed: ${JSON.stringify([crate0, crate1])}`);
    assert(JSON.stringify(left.build.pieces.filter((p) => p.ownerId === ids.aProfile).map((p) => p.id).sort()) === JSON.stringify(aBefore), 'A’s pieces changed');
    await b.waitForFunction(() => document.querySelector('[data-testid=build-takedown]')?.textContent?.trim() === 'Take down my holiday pieces (1)', null, { timeout: 5000 });
    await btn.tap();
    await b.waitForFunction(() => document.querySelector('[data-testid=build-takedown]')?.getAttribute('data-armed') === 'yes', null, { timeout: 5000 });
    await btn.tap();
    const r2 = (await waitSnap(b, (s) => s.takeDown?.sent === 2 && s.takeDown.last && s.takeDown.last !== r1 && s.takeDown.last.removed === 1, 'B second result', 10_000)).takeDown.last;
    assert(r2.ok && r2.skipped === 0 && r2.text === 'Took down 1 holiday piece.', `second ${JSON.stringify(r2)}`);
    await waitSnap(a, (s) => !s.build.pieces.some((p) => p.kind === 'holiday_tree' && p.ownerId !== ids.aProfile), 'A: B’s trees all gone', 10_000);
    assert(has(await piecesOf(a), ids.bCrate), 'B’s crate gone');
    await closeBuild(b);
    return `crate on the tree refused (${crateTry.reason}); 41 trees → "${r1.text}" (removed ${r1.removed}, skipped ${r1.skipped}); B's crate unchanged, A's ${aBefore.length} pieces unchanged; then "${r2.text}"`;
  });

  await check('4. A forged build_take_down from C removes nothing of A’s or B’s; C’s third call within 30 s → rate_limited; with festive off a new wreath is still refused holiday_only', async () => {
    // Festive pieces for A and B to aim at (festive is still on from check 3).
    const ha = await builderClient(BASE, { token: tokenA });
    const hb = await builderClient(BASE, { token: tokenB });
    try {
      const w = await placeRetry(ha, { kind: 'wreath', variant: 'red', x: WALL2.x, z: WALL2.z, rot: 0 });
      assert(w.ok, `A's wreath ${JSON.stringify(w)}`);
      ids.wreath2 = w.pieceId;
      const t = await placeRetry(hb, { kind: 'holiday_tree', variant: 'warm', x: ids.bTreeSpot.x, z: ids.bTreeSpot.z });
      assert(t.ok, `B's tree ${JSON.stringify(t)}`);
      ids.bTree2 = t.pieceId;
    } finally {
      await ha.leave();
      await hb.leave();
    }
    const targets = [ids.wreath2, ids.bTree2];
    await waitSnap(a, (s) => targets.every((id) => has(s.build.pieces, id)), 'A sees the new wreath and tree', 15_000);
    const c = await builderClient(BASE, { name: 'Cal' });
    const limited = [];
    c.room.onMessage('rate_limited', (m) => limited.push(m));
    let r1;
    let r2;
    let r3;
    let junk = [];
    try {
      // Junk: not plain objects → ignored (no answer, nothing removed).
      for (const p of [[], null, 'x', 42]) junk.push(await sendTakeDown(c, p, 800));
      junk = junk.filter(Boolean);
      // Naming A's profile and both pieces: the server reads the session's own profile only.
      r1 = await sendTakeDown(c, { reqId: 11, ownerId: ids.aProfile, profileId: ids.aProfile, ids: targets, kind: 'wreath' });
      r2 = await sendTakeDown(c, { reqId: 'x' });
      r3 = await sendTakeDown(c, { reqId: 13, pad: 'x'.repeat(10_000) });
    } finally {
      await c.leave();
    }
    assert(junk.length === 0, `junk answered: ${JSON.stringify(junk)}`);
    assert(r1 && !r1.ok && r1.reason === 'none' && r1.reqId === 11 && r1.text === 'You have no holiday pieces up.', `forged ${JSON.stringify(r1)}`);
    assert(r2 && r2.reqId === 0 && r2.reason === 'none', `reqId "x" ${JSON.stringify(r2)}`);
    assert(r3 && !r3.ok && r3.reason === 'rate_limited', `third call ${JSON.stringify(r3)}`);
    assert(limited.some((m) => m.action === 'build_take_down'), `no S2C.rateLimited: ${JSON.stringify(limited)}`);
    await sleep(1500);
    for (const [label, page] of [
      ['A', a],
      ['B', b],
    ]) {
      const list = await piecesOf(page);
      for (const id of [...targets, ids.lights, ids.lantern, ...ids.walls, ids.bCrate]) assert(has(list, id), `${label}: ${id} gone after C's calls`);
    }
    assert(!removed.some((m) => m.ids.some((id) => targets.includes(id))), 'a buildRemoved named A’s or B’s new pieces');
    // Festive off: a new wreath is refused holiday_only (C's and A's own), A's wreath stays up.
    await adminWeather({ festive: false });
    await waitPayload(a, (p) => p.festive === false, 'A hears festive:false', 15_000);
    const g = await builderClient(BASE, { token: tokenA });
    let refused;
    try {
      refused = await placeRetry(g, { kind: 'wreath', variant: 'red', x: WALL1.x, z: WALL1.z, rot: 2 });
    } finally {
      await g.leave();
    }
    assert(!refused.ok && refused.reason === 'holiday_only', `wreath with festive off: ${JSON.stringify(refused)}`);
    assert(has(await piecesOf(a), ids.wreath2), 'A’s wreath gone with the period');
    return `junk payloads unanswered; forged → "${r1.text}" (reqId ${r1.reqId}); reqId "x" → ${r2.reqId}; third call → ${r3.reason} (+ S2C.rateLimited, retry ${limited[0]?.retryInMs} ms); A's wreath and B's tree stand; festive off → ${refused.reason}`;
  });

  await check('5. Pixel 7: the take-down button passes the 8 px rule in the remove panel (412x915, 390x844, 844x390 + the six other phone viewports), on top at its centre, not armed by the opening tap; zero console errors', async () => {
    // B still has its tree from check 4 (festive off now: it stays, and the button is there).
    await waitSnap(b, (s) => s.takeDown?.count === 1, 'B counts 1', 10_000);
    const rows = [];
    // The brief's three (Pixel 7, 390x844, 844x390), then the rest of the cycle's phone list (rule 8 / e2e:jumpbutton).
    for (const [w, h] of [
      [412, 915],
      [390, 844],
      [844, 390],
      [360, 800],
      [393, 851],
      [412, 839],
      [800, 360],
      [863, 360],
      [915, 412],
    ]) {
      await b.setViewportSize({ width: w, height: h });
      await sleep(800);
      if ((await snap(b)).build.mode === 'off') await openBuild(b);
      if ((await snap(b)).build.mode !== 'remove') {
        // Through the UI: the dock's Remove tool (portrait) or ··· → "Remove or report a piece" (landscape strip).
        if (!(await b.locator('[data-testid=build-tool-remove]').first().isVisible().catch(() => false))) await tap(b, '[data-testid=build-more]');
        await b.locator('[data-testid=build-tool-remove]').first().tap();
      }
      await waitSnap(b, (s) => s.build.mode === 'remove', 'B in remove mode', 10_000);
      await b.locator('[data-testid=build-takedown]').waitFor({ timeout: 10_000 });
      await sleep(700);
      const g = await gapCheck(b);
      assert(!g.error, g.error);
      assert(g.onTop, `${w}x${h}: not on top at its centre`);
      assert(g.inView, `${w}x${h}: out of view ${JSON.stringify(g.rect)}`);
      assert(g.min >= 8, `${w}x${h}: ${g.min} px to ${g.nearest} (${JSON.stringify(g.rect)})`);
      assert(!g.armed, `${w}x${h}: armed by the opening tap`);
      rows.push(`${w}x${h} ${g.rect.w}x${g.rect.h}@${g.rect.x},${g.rect.y} min ${g.min} px (${g.nearest})`);
      await shot(b, `takedown-button-phone-${w}x${h}`);
      await closeBuild(b);
    }
    assert(pageErrors.length === 0, `console errors: ${pageErrors.slice(0, 5).join(' | ')}`);
    return `${rows.join('; ')}; 0 console errors`;
  });
} catch (err) {
  record('script', false, String(err?.stack ?? err));
} finally {
  await observer?.leave().catch(() => undefined);
  await browser.close().catch(() => undefined);
  await server.stop();
}

const failed = results.filter((r) => !r.ok);
log(`${results.length - failed.length}/${results.length} checks passed${pageErrors.length ? `; ${pageErrors.length} console error(s)` : ''}`);
process.exit(failed.length ? 1 : 0);
