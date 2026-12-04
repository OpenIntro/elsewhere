#!/usr/bin/env node
/**
 * Cycle 09, Brief TD — taking down the holiday pieces, end to end against the REAL production build
 * (server/src/building `takeDownSeasonal` routed from `routeMenuOrders`, client/src/build/takeDown.ts,
 * client/src/ui/TakeDownToast.tsx, the Remove tool's button in client/src/build/BuildUi.tsx).
 *
 *   npm run build && npm run e2e:takedown
 *
 * Own production server (scripts/lib/server.mjs; port $TAKEDOWN_PORT or 2717, fresh temp DATA_DIR) with the
 * weather on, FESTIVE_FORCE=on, WEATHER_FORCE=clear, WEATHER_FORCE_COVER=0, ADMIN_TOKEN set (the memory-only
 * weather override POST /api/admin/weather is the lever for `festive`) and BUILD_RANGE=400 (pieces are
 * staged through the real server path with each player's own token: scripts/lib/seed.mjs builderClient).
 * Desktop A (1440x900, mouse) and Pixel 7 B (touch only), both through `launchBrowser`; low graphics.
 * A protocol observer records every S2C.buildRemoved.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A owns a wreath, a holiday tree and string lights (placed with festive: true); admin festive:false;
 *     A reloads: the note shows once, not before 20 s after the join, with the brief's words
 *  2. A: Take down → Yes: both holiday pieces go for A and for B within 5 s (one buildRemoved, by owner);
 *     A's string lights and wall stay; snapshot().takeDown.last = {removed: 2, skipped: 0}
 *  3. B owns a holiday tree: the Remove tool's button reads "(1)" on B only; B confirms; the tree goes;
 *     A's pieces untouched
 *  4. Protocol client C sends build_take_down_seasonal (junk payloads, then 10 in a burst): none of A's or
 *     B's pieces change; C's own holiday tree goes once; the burst is rate-limited
 *  5. B: a new holiday piece under festive:true, then festive:false: the note shows; at 390x844 neither the
 *     note nor the Remove tool's button sits over the joystick, the action or the jump button
 *     (elementFromPoint); "Keep them" → after a reload the note does not return; zero console errors
 *
 * Env: TAKEDOWN_PORT, TAKEDOWN_SHOTS (screenshot dir, default none; docs/screenshots/takedown for the
 * review set: the note and the confirm step on desktop, the note and the Remove-tool button on Pixel 7),
 * TAKEDOWN_CLIENT_DIST (serve another client build), TAKEDOWN_VERBOSE=1, E2E_RESULT.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { assert, closeBuild, openBuild, sleep, snap, waitSnap } from './lib/browser.mjs';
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

const NOTE_TEXT = 'Your wreath and holiday tree are still up. The holidays are over — take them down?';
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
const ready = (s) => s?.local?.ready && s.build?.synced && s.weather?.payload && s.takeDown;
const tap = (page, sel) => (page.__touch ? page.locator(sel).tap() : page.click(sel));
const has = (s, id) => s.build.pieces.some((p) => p.id === id);

async function adminWeather(body) {
  const res = await fetch(`${BASE}/api/admin/weather`, { method: 'POST', headers: { authorization: `Bearer ${ADMIN_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert(res.ok, `admin weather ${JSON.stringify(body)}: HTTP ${res.status}`);
  return res.json();
}
async function waitFestive(page, festive) {
  return waitSnap(page, (s) => s.weather?.payload?.festive === festive, `festive ${festive}`, 20_000);
}
/** Place through the real server path with this player's own token (retries a rate-limited answer). */
async function stage(token, list) {
  const h = await builderClient(BASE, { token });
  const ids = [];
  try {
    for (const p of list) {
      let r = await h.place(p);
      for (let i = 0; i < 10 && !r.ok && r.reason === 'rate_limited'; i++) {
        await sleep(800);
        r = await h.place(p);
      }
      assert(r.ok, `stage ${p.kind}@${p.x},${p.z}: ${r.reason} ${r.message ?? ''}`);
      ids.push(r.pieceId);
    }
  } finally {
    await h.leave();
  }
  return ids;
}
const tokenOf = (page) => page.evaluate(() => localStorage.getItem('elsewhere.session.v1'));

/** Whether `sel`'s element (and its buttons) sits over the joystick, the action or the jump button: overlap + elementFromPoint. */
async function clearOfControls(page, sel) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return { missing: true, bad: [] };
    const r = el.getBoundingClientRect();
    const bad = [];
    const controls = [];
    for (const s of ['[data-testid=joystick]', '[data-testid=touch-action]', '[data-testid=touch-jump]']) {
      for (const x of document.querySelectorAll(s)) {
        const q = x.getBoundingClientRect();
        const cs = getComputedStyle(x);
        if (q.width < 1 || q.height < 1 || cs.display === 'none' || cs.visibility === 'hidden') continue;
        controls.push(s);
        if (r.left < q.right && q.left < r.right && r.top < q.bottom && q.top < r.bottom) bad.push(`overlaps ${s}`);
        // The control's own centre is still the control (nothing of ours on top of it).
        const top = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
        if (top && el.contains(top)) bad.push(`${s} centre is under ${sel}`);
      }
    }
    for (const btn of el.querySelectorAll('button')) {
      const q = btn.getBoundingClientRect();
      const top = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
      if (!top || !btn.contains(top)) bad.push(`button "${btn.textContent}" is covered by ${top?.getAttribute('data-testid') ?? top?.className ?? 'nothing'}`);
      if (q.left < 0 || q.top < 0 || q.right > innerWidth || q.bottom > innerHeight) bad.push(`button "${btn.textContent}" off screen`);
    }
    return { missing: false, bad, controls, rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) } };
  }, sel);
}

// Staging: the festive-build suite's wall, and holiday trees on the open ground in front of it (the first
// free spot of a small grid: a bush or a piece in the way just moves on to the next one).
const WALL = { kind: 'wall', x: -17, z: 2, rot: 0, variant: 'cream' };
const SPOTS = [];
for (const z of [5.5, 7, 8.5, 10]) for (const x of [-16.5, -15, -13.5, -12, -18]) SPOTS.push({ x, z });
let spotNext = 0;
/** One holiday tree for this token on the next free spot (refusals for the spot itself try the next). */
async function stageTree(token, variant = 'warm') {
  const h = await builderClient(BASE, { token });
  try {
    while (spotNext < SPOTS.length) {
      const p = { kind: 'holiday_tree', variant, ...SPOTS[spotNext++] };
      let r = await h.place(p);
      for (let i = 0; i < 10 && !r.ok && r.reason === 'rate_limited'; i++) {
        await sleep(800);
        r = await h.place(p);
      }
      if (r.ok) return r.pieceId;
      if (VERBOSE) log(`spot ${p.x},${p.z}: ${r.reason}`);
      if (['holiday_only', 'disabled', 'banned', 'player_cap', 'world_cap', 'rate_limited'].includes(r.reason)) throw new Error(`stage tree: ${r.reason} ${r.message ?? ''}`);
    }
    throw new Error('no free spot for a holiday tree');
  } finally {
    await h.leave();
  }
}

let tokenA = '';
let tokenB = '';
let profA = '';
let profB = '';
const ids = {};
const removed = [];
let observer = null;

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
log(`server ${BASE}${env.CLIENT_DIST ? `; client ${env.CLIENT_DIST}` : ''}; shots ${SHOTS ?? 'none'}`);
await server.start();
log(`data dir ${server.dataDir}`);
const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'takedown' });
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
  const sa = await waitSnap(a, ready, 'A ready');
  const sb = await waitSnap(b, ready, 'B ready');
  tokenA = await tokenOf(a);
  tokenB = await tokenOf(b);
  assert(tokenA && tokenB, 'no session tokens');
  profA = sa.takeDown.me ?? (await waitSnap(a, (s) => s.takeDown?.me, 'A profile')).takeDown.me;
  profB = sb.takeDown.me ?? (await waitSnap(b, (s) => s.takeDown?.me, 'B profile')).takeDown.me;
  observer = await builderClient(BASE, { name: 'Observer' });
  observer.room.onMessage('build_removed', (m) => removed.push({ ...m, at: Date.now() }));

  await check('1. A owns a wreath, a holiday tree and string lights; admin festive:false; after a reload the note shows once, ≥ 20 s after the join', async () => {
    const p0 = (await snap(a)).weather.payload;
    assert(p0.festive === true, `start payload ${JSON.stringify(p0)}`);
    const [wall, wreath, lights] = await stage(tokenA, [
      WALL,
      { kind: 'wreath', variant: 'red', x: WALL.x, z: WALL.z, rot: 2 },
      { kind: 'string_lights', variant: 'festive', x: WALL.x, z: WALL.z, rot: 0 },
    ]);
    const tree = await stageTree(tokenA);
    Object.assign(ids, { wall, wreath, lights, tree });
    await waitSnap(a, (s) => [wall, wreath, lights, tree].every((id) => has(s, id)), 'A sees its pieces', 20_000);
    assert((await snap(a)).takeDown.mine === 2, `mine ${(await snap(a)).takeDown.mine}`);
    await adminWeather({ festive: false });
    await waitFestive(a, false);
    await a.reload();
    await waitSnap(a, ready, 'A ready after the reload');
    const joinedAt = (await waitSnap(a, (s) => s.takeDown?.joinedAt, 'A joined')).takeDown.joinedAt;
    // Poll: the note appears at ≥ 20 s after the join (the controls hint, if any, gone by then).
    let seenAt = null;
    const t0 = Date.now();
    while (Date.now() - t0 < 45_000) {
      const r = await a.evaluate(() => ({ note: document.querySelectorAll('[data-testid=take-down-note]').length, hint: !!document.querySelector('[data-testid=controls-hint]'), now: Date.now() }));
      if (r.note) {
        assert(r.note === 1, `${r.note} notes`);
        assert(!r.hint, 'the note shows with the controls hint');
        seenAt = r.now;
        break;
      }
      await sleep(200);
    }
    assert(seenAt, 'no note within 45 s of the reload');
    const after = seenAt - joinedAt;
    assert(after >= 20_000, `note after ${after} ms (< 20 s)`);
    const text = await a.textContent('[data-testid=take-down-note-text]');
    assert(text === NOTE_TEXT, `note text "${text}"`);
    const s = await snap(a);
    assert(s.takeDown.noteShown === true && s.takeDown.shownHere === true, `takeDown ${JSON.stringify(s.takeDown)}`);
    const prefs = await a.evaluate(() => JSON.parse(localStorage.getItem('elsewhere.ui.v1') ?? '{}')?.state?.takeDownShown ?? []);
    assert(prefs.includes(profA), `takeDownShown not written when shown: ${JSON.stringify(prefs)}`);
    await shot(a, 'takedown-note-desktop');
    return `note ${(after / 1000).toFixed(1)} s after the join: "${text}"`;
  });

  await check('2. A: Take down → Yes: both holiday pieces go for A and B within 5 s; lights and wall stay; last = {removed: 2, skipped: 0}', async () => {
    assert(ids.tree && ids.wreath, 'no pieces from check 1');
    await a.waitForSelector('[data-testid=take-down-note]', { timeout: 5_000 });
    await tap(a, '[data-testid=take-down-note-take]');
    const q = await a.textContent('[data-testid=take-down-note-text]');
    assert(q === "Take down 2 holiday pieces? This can't be undone.", `question "${q}"`);
    await shot(a, 'takedown-confirm-desktop');
    const n0 = removed.length;
    const t0 = Date.now();
    await tap(a, '[data-testid=take-down-note-yes]');
    const gone = (s) => !has(s, ids.tree) && !has(s, ids.wreath);
    await waitSnap(a, gone, 'A: holiday pieces gone', 5_000);
    await waitSnap(b, gone, 'B: holiday pieces gone', Math.max(500, 5_000 - (Date.now() - t0)));
    const secs = (Date.now() - t0) / 1000;
    const sa2 = await waitSnap(a, (s) => s.takeDown.last && !s.takeDown.pending, 'A has the answer', 5_000);
    assert(sa2.takeDown.last.removed === 2 && sa2.takeDown.last.skipped === 0, `last ${JSON.stringify(sa2.takeDown.last)}`);
    for (const page of [a, b]) {
      const s = await snap(page);
      assert(has(s, ids.lights) && has(s, ids.wall), 'lights or wall gone');
    }
    await sleep(300);
    const msgs = removed.slice(n0);
    assert(msgs.length === 1 && msgs[0].by === 'owner' && msgs[0].ids.length === 2, `buildRemoved ${JSON.stringify(msgs)}`);
    assert(!(await a.$('[data-testid=take-down-note]')), 'note still open');
    const toast = await a.locator('[data-testid=toast]', { hasText: 'Took down 2 holiday pieces.' }).count();
    assert(toast === 1, 'no outcome toast');
    return `gone on both after ${secs.toFixed(1)} s; one buildRemoved (${msgs[0].ids.length} ids); last ${JSON.stringify(sa2.takeDown.last)}`;
  });

  await check('3. B owns a holiday tree: the Remove tool button reads (1) on B only; B confirms; the tree goes; A’s pieces untouched', async () => {
    await adminWeather({ festive: true });
    await waitFestive(b, true);
    const bTree = await stageTree(tokenB, 'festive');
    ids.bTree = bTree;
    await waitSnap(b, (s) => has(s, bTree), 'B sees its tree', 20_000);
    await openBuild(b);
    await tap(b, '[data-testid=build-tool-remove]');
    await b.waitForSelector('[data-testid=take-down-button]', { timeout: 10_000 });
    const label = (await b.textContent('[data-testid=take-down-button]'))?.trim();
    assert(label === 'Take down my holiday pieces (1)', `B's button "${label}"`);
    await shot(b, 'takedown-remove-button-phone');
    await openBuild(a);
    await tap(a, '[data-testid=build-tool-remove]');
    await waitSnap(a, (s) => s.build.mode === 'remove', 'A in remove mode', 10_000);
    await sleep(400);
    assert((await a.locator('[data-testid=take-down]').count()) === 0, 'A shows a take-down button without holiday pieces');
    const n0 = removed.length;
    await tap(b, '[data-testid=take-down-button]');
    const q = (await b.textContent('[data-testid=take-down-confirm-text]'))?.trim();
    assert(q === "Take down 1 holiday piece? This can't be undone.", `B's question "${q}"`);
    await tap(b, '[data-testid=take-down-yes]');
    await waitSnap(b, (s) => !has(s, bTree), 'B: tree gone', 5_000);
    await waitSnap(a, (s) => !has(s, bTree), 'A: tree gone', 5_000);
    await waitSnap(b, (s) => s.takeDown.last?.removed === 1, 'B has the answer', 5_000);
    await b.waitForSelector('[data-testid=take-down]', { state: 'detached', timeout: 5_000 });
    const sa3 = await snap(a);
    assert(has(sa3, ids.lights) && has(sa3, ids.wall), "A's pieces changed");
    await sleep(300);
    const msgs = removed.slice(n0);
    assert(msgs.length === 1 && msgs[0].ids.length === 1 && msgs[0].ids[0] === bTree, `buildRemoved ${JSON.stringify(msgs)}`);
    await closeBuild(a);
    await closeBuild(b);
    return `B "${label}" → "${q}" → gone; A's lights and wall kept`;
  });

  await check('4. Protocol client C: junk payloads and a burst of 10: nothing of A’s or B’s changes; C’s own tree goes once; the burst is rate-limited', async () => {
    // festive is still on (check 3): A and B each get a holiday tree, C stages its own.
    const aTree2 = await stageTree(tokenA);
    const bTree2 = await stageTree(tokenB);
    Object.assign(ids, { aTree2, bTree2 });
    const c = await builderClient(BASE, { name: 'Forger' });
    const answers = [];
    c.room.onMessage('build_result', (m) => {
      if (m.action === 'takeDown') answers.push(m);
    });
    let cTree;
    try {
      cTree = await stageTree(c.token, 'festive');
      await waitSnap(a, (s) => [aTree2, bTree2, cTree].every((id) => has(s, id)), 'A sees the three trees', 20_000);
      const before = (await snap(a)).build.pieces.map((p) => p.id).sort();
      const n0 = removed.length;
      await sleep(4_500); // the build bucket refills (8, 2/s)
      // Junk first: an array, a string, a bad reqId with extra keys; then a plain one.
      c.room.send('build_take_down_seasonal', ['junk']);
      c.room.send('build_take_down_seasonal', 'junk');
      c.room.send('build_take_down_seasonal', { reqId: 'x', id: aTree2, ownerId: profA, profileId: profB, ids: [aTree2, bTree2] });
      c.room.send('build_take_down_seasonal', { reqId: 7 });
      const t0 = Date.now();
      while (answers.length < 4 && Date.now() - t0 < 5_000) await sleep(50);
      assert(answers.length === 4, `${answers.length} answers to 4 calls`);
      const removedCounts = answers.map((m) => m.removed);
      assert(answers.every((m) => m.ok) && removedCounts.filter((n) => n === 1).length === 1 && removedCounts.reduce((x, y) => x + y, 0) === 1, `answers ${JSON.stringify(answers)}`);
      // Answers may arrive out of order (the call that removes waits for the database; the others answer at once).
      const reqIds = answers.map((m) => m.reqId).sort((x, y) => x - y);
      assert(JSON.stringify(reqIds) === '[0,0,0,7]', `reqIds ${answers.map((m) => m.reqId)}`);
      // The burst.
      await sleep(4_500);
      answers.length = 0;
      for (let i = 0; i < 10; i++) c.room.send('build_take_down_seasonal', { reqId: 100 + i });
      const t1 = Date.now();
      while (answers.length < 10 && Date.now() - t1 < 5_000) await sleep(50);
      const limited = answers.filter((m) => !m.ok && m.reason === 'rate_limited').length;
      assert(answers.length === 10, `${answers.length} answers to the burst`);
      assert(limited >= 1 && answers.filter((m) => m.ok).every((m) => m.removed === 0), `burst ${JSON.stringify(answers.map((m) => (m.ok ? `ok:${m.removed}` : m.reason)))}`);
      await sleep(500);
      const msgs = removed.slice(n0);
      assert(msgs.length === 1 && msgs[0].ids.length === 1 && msgs[0].ids[0] === cTree, `buildRemoved ${JSON.stringify(msgs)}`);
      const sa4 = await snap(a);
      const sb4 = await snap(b);
      for (const s of [sa4, sb4]) for (const id of [aTree2, bTree2, ids.lights, ids.wall]) assert(has(s, id), `${id} gone`);
      const now = sa4.build.pieces.map((p) => p.id).sort();
      assert(JSON.stringify(now) === JSON.stringify(before.filter((id) => id !== cTree)), 'other pieces changed');
      return `C's tree went once; 4 junk/plain answers ${JSON.stringify(removedCounts)}; burst ${10 - limited} ok, ${limited} rate_limited; A and B unchanged`;
    } finally {
      await c.leave();
    }
  });

  await check('5. B: new holiday piece (festive:true), then festive:false: the note shows; note and button clear of the controls at 390x844; Keep them → no note after a reload; zero console errors', async () => {
    await b.setViewportSize({ width: 390, height: 844 });
    const bTree3 = await stageTree(tokenB, 'festive');
    ids.bTree3 = bTree3;
    await waitSnap(b, (s) => has(s, bTree3) && s.takeDown.mine === 2, 'B sees its two trees', 20_000);
    await adminWeather({ festive: false });
    await waitFestive(b, false);
    await b.waitForSelector('[data-testid=take-down-note]', { timeout: 30_000 });
    const text = await b.textContent('[data-testid=take-down-note-text]');
    assert(text === 'Your 2 holiday trees are still up. The holidays are over — take them down?', `B's note "${text}"`);
    await sleep(500);
    const g1 = await clearOfControls(b, '[data-testid=take-down-note]');
    assert(!g1.missing && g1.bad.length === 0, `note: ${JSON.stringify(g1)}`);
    await shot(b, 'takedown-note-phone');
    await tap(b, '[data-testid=take-down-note-keep]');
    await b.waitForSelector('[data-testid=take-down-note]', { state: 'detached', timeout: 5_000 });
    // The Remove tool's button at 390x844.
    await openBuild(b);
    await tap(b, '[data-testid=build-tool-remove]');
    await b.waitForSelector('[data-testid=take-down-button]', { timeout: 10_000 });
    await sleep(500);
    const g2 = await clearOfControls(b, '[data-testid=take-down]');
    assert(!g2.missing && g2.bad.length === 0, `button: ${JSON.stringify(g2)}`);
    await tap(b, '[data-testid=take-down-button]');
    const g3 = await clearOfControls(b, '[data-testid=take-down]');
    assert(!g3.missing && g3.bad.length === 0, `confirm: ${JSON.stringify(g3)}`);
    await tap(b, '[data-testid=take-down-cancel]');
    await closeBuild(b);
    // Reload: the note does not come back (25 s after the join, festive still false, B still owns two trees).
    await b.reload();
    await waitSnap(b, ready, 'B ready after the reload');
    const joined = (await waitSnap(b, (s) => s.takeDown?.joinedAt, 'B joined')).takeDown.joinedAt;
    const t0 = Date.now();
    let appeared = false;
    while (Date.now() - t0 < 26_000) {
      if (await b.$('[data-testid=take-down-note]')) appeared = true;
      await sleep(250);
    }
    const s = await snap(b);
    assert(!appeared, 'the note came back after Keep them');
    assert(s.takeDown.mine === 2 && s.weather.payload.festive === false && s.takeDown.shownHere === true, `B ${JSON.stringify(s.takeDown)}`);
    assert(Date.now() - joined >= 20_000, 'waited less than 20 s');
    assert(has(s, ids.bTree3) && has(s, ids.bTree2), "B's trees changed without B");
    assert(pageErrors.length === 0, `console errors: ${pageErrors.slice(0, 5).join(' | ')}`);
    return `note ${g1.rect.w}x${g1.rect.h} at (${g1.rect.x}, ${g1.rect.y}), controls ${g1.controls.length}; button ${g2.rect.w}x${g2.rect.h} at (${g2.rect.x}, ${g2.rect.y}); no note for ${((Date.now() - joined) / 1000).toFixed(0)} s after the reload; 0 console errors`;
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
