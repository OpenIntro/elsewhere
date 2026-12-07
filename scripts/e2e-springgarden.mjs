#!/usr/bin/env node
/**
 * Brief SG (cycle 11) — garden pieces for spring; planters rest in winter, end to end: real browsers against the
 * REAL production build (shared catalog + validatePlacement's mount rule, server/src/building `place`, the weather
 * service's admin phase override, client/src/build/bloomPieces.ts on TQ-0's bloomLook palette).
 *
 *   npm run build && npm run e2e:springgarden
 *
 * Own production server (scripts/lib/server.mjs; port $SPRINGGARDEN_PORT or 2761, fresh temp DATA_DIR) with
 * WEATHER_FORCE=clear WEATHER_FORCE_COVER=0 FESTIVE_FORCE=off DAY_LENGTH_MINUTES=12, ADMIN_TOKEN set (the
 * memory-only override, POST /api/admin/weather {phase}) and BUILD_RANGE=400. The land's phase starts at the
 * harness's pin (summer) and is driven by the admin override only. Desktop A (1440x900, mouse) and Pixel 7 B
 * (touch only), both through `launchBrowser`; low graphics. The walls, the curtains and a planter are staged with
 * A's own token through the server path; the flower bed and the window box are placed by A through the real UI.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. A places a flower bed through the real build UI (Garden tab); B (Pixel 7) has it and draws it
 *  2. A window box: A's ghost is refused (mount_blocked, "Window box needs a wall with a window") on a plain wall
 *     and on a doorway, and a forged place on each is refused by the server with the same text; A places one under a window that has curtains on the same face, through the
 *     real UI; B has it. The build layer's draw calls with both new kinds (main + shadow pass) are reported
 *  3. Admin phase deep_winter → spring: the planter's, the flower bed's, the window box's and (SG-2) the window
 *     wall's built-in box's template colour
 *     hashes change on A and B; programs unchanged; build-layer calls unchanged; whole-frame calls unchanged
 *     (compared on reads with the same characters drawn, as e2e:seasonlook)
 *  4. A planter and the window wall's built-in box rest in deep_winter (stage bare: colours differ from baked) and
 *     bloom in summer (colour hash equals the baked one), on A and B
 *  5. Zero console errors on both pages
 *
 * `--scale N` (or SPRINGGARDEN_SCALE=N) instead measures only: the server with generous build rates, N pieces
 * (planters and flower beds, every variant, at spots the shared rules accept) seeded through the server path, one
 * Pixel 7 page at tier `phone`; the recolour step's time (bloomPieces.lastMs, frames, group uploads) for
 * summer → deep_winter → spring is printed and written to e2e-results/springgarden-scale.json.
 *
 * Env: SPRINGGARDEN_PORT, SPRINGGARDEN_SHOTS (screenshot dir, default none; docs/screenshots/springgarden for the
 * review set, taken at noon after the checks: both pieces in deep winter, late winter, spring and summer ×
 * desktop and Pixel 7, and a planter in deep winter beside the town's window boxes), SPRINGGARDEN_CLIENT_DIST
 * (serve another client build), SPRINGGARDEN_VERBOSE=1, E2E_RESULT.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { BUILDINGS, PIECES, PieceIndex, WORLD_BOUNDS, footprintOf, footprintSamples, isOnIsland, refusalText, validatePlacement } from '@elsewhere/shared';
import { assert, cameraSettled, choosePiece, closeBuild, hopToward, openBuild, placeHere, aimGhost, sleep, snap, waitSnap, zoomOut } from './lib/browser.mjs';
import { hop } from './lib/phone.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { builderClient } from './lib/seed.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { ROOT, createServer } from './lib/server.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const argv = process.argv.slice(2);
const SCALE = Number(argv.includes('--scale') ? argv[argv.indexOf('--scale') + 1] : (process.env.SPRINGGARDEN_SCALE ?? 0)) || 0;
const PORT = Number(process.env.SPRINGGARDEN_PORT ?? 2761);
const SHOTS = SCALE ? null : shotsDir(process.env.SPRINGGARDEN_SHOTS, null, ROOT);
const VERBOSE = !!process.env.SPRINGGARDEN_VERBOSE;
const ADMIN_TOKEN = `springgarden-admin-${Math.random().toString(36).slice(2, 14)}`;
const DAY_MIN = 12;
const env = {
  WEATHER_ENABLED: '1',
  WEATHER_FORCE: 'clear',
  WEATHER_FORCE_COVER: '0',
  FESTIVE_FORCE: 'off',
  WEATHER_SEED: 'e2e-springgarden',
  DAY_LENGTH_MINUTES: String(DAY_MIN),
  ADMIN_TOKEN,
  BUILD_RANGE: '400',
  ...(SCALE
    ? {
        BUILD_RATE_CAPACITY: '100000',
        BUILD_RATE_PER_SECOND: '100000',
        BUILD_MAX_PER_PLAYER: '100000',
        BUILD_CLEAR_DAILY: '100000',
        BUILD_MAX_PER_WORLD: String(SCALE + 1000),
      }
    : {}),
  ...(process.env.SPRINGGARDEN_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.SPRINGGARDEN_CLIENT_DIST) } : {}),
};
const server = createServer({ port: PORT, env, label: 'springgarden', verbose: VERBOSE, tmpPrefix: 'elsewhere-springgarden-' });
const BASE = server.url;
const log = (...x) => console.log('[springgarden]', ...x);

const pageErrors = [];
const out = resultFile(SCALE ? 'springgarden-scale' : 'springgarden', () => pageErrors);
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
const ready = (s) => s?.local?.ready && s.build?.synced && s.navReady && s.weather?.payload && s.bloomPieces;

async function admin(body) {
  const res = await fetch(`${BASE}/api/admin/weather`, { method: 'POST', headers: { authorization: `Bearer ${ADMIN_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert(res.ok, `admin weather ${JSON.stringify(body)}: HTTP ${res.status}`);
  return res.json().catch(() => null);
}
const STAGE_OF = { deep_winter: 'bare', late_winter: 'snowdrop', early_spring: 'daffodil', spring: 'tulip', summer: 'summer', autumn: 'aster' };
/** Admin phase → wait until every page shows the phase's bloom stage with the step finished. */
async function phase(name, pages) {
  await admin({ phase: name });
  const want = STAGE_OF[name];
  const snaps = [];
  for (const page of pages) snaps.push(await waitSnap(page, (s) => s.weather?.payload?.phase === name && s.bloomPieces?.stage === want && !s.bloomPieces.pending, `${page.__label}: ${name} (${want})`, 30_000));
  return snaps;
}
/** The tagged templates' hashes by kind (every variant drawn on this page). */
const hashes = (s) => Object.fromEntries(s.bloomPieces.templates.map((t) => [`${t.kind}:${t.variant}`, t]));
const kindsDrawn = (s) => new Set(s.bloomPieces.templates.map((t) => t.kind));

/** Calls of a few frames, keyed by the moving characters drawn (keepers / remotes); programs; build passes. */
async function frameStats(page, n = 10) {
  const reads = [];
  for (let i = 0; i < n; i++) {
    const q = await snap(page);
    const keepers = Object.entries(q.activities?.keepers ?? {}).filter(([, k]) => k.drawn).map(([id]) => id);
    const remotes = (q.remotes ?? []).filter((r) => r.visible).map((r) => r.id);
    const br = q.buildRender;
    reads.push({ calls: br.frame.calls, flowers: q.seasonLook?.flowersVisible ?? 0, programs: br.programs, build: (br.passes?.main ?? 0) + (br.passes?.shadow ?? 0), groups: br.drawCalls, sig: [...keepers, ...remotes].sort().join(',') });
    await sleep(250);
  }
  return { flowers: Math.max(...reads.map((r) => r.flowers)), programs: Math.max(...reads.map((r) => r.programs)), build: Math.min(...reads.map((r) => r.build)), groups: Math.max(...reads.map((r) => r.groups)), reads };
}
/**
 * `after` calls equal `before` calls, compared on reads with the same characters drawn (fewest per set), up to
 * `allow`: the land's own wildflower meshes (cycle 10, seasonLook.ts) are hidden in deep winter and drawn in spring,
 * one call each in the main pass and at most one in the shadow pass — not this brief's pieces, whose own calls are
 * compared exactly (`build`, `groups`).
 */
function callsUnchanged(before, after, label, allow = 0) {
  const by = (st) => {
    const m = new Map();
    for (const r of st.reads) (m.get(r.sig) ?? m.set(r.sig, []).get(r.sig)).push(r.calls);
    return m;
  };
  const [bm, am] = [by(before), by(after)];
  const common = [...bm.keys()].filter((k) => am.has(k));
  if (!common.length) {
    const [cb, ca] = [Math.min(...before.reads.map((r) => r.calls)), Math.min(...after.reads.map((r) => r.calls))];
    assert(Math.abs(ca - cb) <= allow, `${label} (fewest calls; no common character set): calls ${cb} → ${ca} (wildflower allowance ${allow})`);
    return `${label} calls ${cb} → ${ca} (fewest of each run)`;
  }
  const parts = common.map((k) => {
    const [cb, ca] = [Math.min(...bm.get(k)), Math.min(...am.get(k))];
    assert(Math.abs(ca - cb) <= allow, `${label} (characters drawn: ${k || 'none'}): calls ${cb} → ${ca} (wildflower allowance ${allow})`);
    return `${cb} → ${ca}`;
  });
  return `${label} calls ${parts[0]}`;
}

/** The site: a short wall row in the open meadow west of the Town Square (south faces towards the camera). */
const PLAIN = { kind: 'wall', x: -21, z: 3, rot: 0, variant: 'cream' };
const DOOR = { kind: 'doorway', x: -19, z: 3, rot: 0, variant: 'cream' };
const WINDOW = { kind: 'wall_window', x: -17, z: 3, rot: 0, variant: 'sage' };
const CURTAINS = { kind: 'curtains', x: WINDOW.x, z: WINDOW.z, rot: 0, variant: 'rose' };
const PLANTER = { kind: 'planter', x: -20, z: 5.5, rot: 0, variant: 'rose' };
const BED = { x: -15.5, z: 6, rot: 0 };
const STAND_A = { x: -18, z: 8.8 };
const STAND_B = { x: -16.5, z: 9.6 };
const face = (w) => ({ x: w.x, z: w.z + 0.16 });

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
log(`server ${BASE}${env.CLIENT_DIST ? `; client ${env.CLIENT_DIST}` : ''}; shots ${SHOTS ?? 'none'}${SCALE ? `; scale ${SCALE}` : ''}`);
await server.start();
log(`data dir ${server.dataDir}`);
const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'springgarden' });
const LOW_GFX = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;

try {
  if (SCALE) await scaleRun();
  else await checks();
} catch (err) {
  record('script', false, String(err?.stack ?? err));
} finally {
  await browser.close().catch(() => undefined);
  await server.stop();
}

async function checks() {
  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxB = await browser.newContext({ ...devices['Pixel 7'] });
  for (const ctx of [ctxA, ctxB]) await ctx.addInitScript(LOW_GFX);
  a = await ctxA.newPage();
  b = await ctxB.newPage();
  a.__label = 'A';
  b.__label = 'B';
  b.__touch = true;
  watch(a, 'A(desktop)');
  watch(b, 'B(phone)');

  await a.goto(`${BASE}/?autojoin=1`);
  await b.goto(`${BASE}/?autojoin=1`);
  await waitSnap(a, ready, 'A ready');
  await waitSnap(b, ready, 'B ready');
  const tokenA = await a.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
  assert(tokenA, 'no session token for A');
  // Staging (server path, A's own token): the three walls, curtains on the window's south face, a planter.
  const h = await builderClient(BASE, { token: tokenA });
  const staged = {};
  try {
    for (const p of [PLAIN, DOOR, WINDOW, CURTAINS, PLANTER]) {
      const r = await h.place(p);
      assert(r.ok, `staging ${p.kind}@${p.x},${p.z}: ${JSON.stringify(r)}`);
      staged[p.kind] = r.pieceId;
    }
  } finally {
    await h.leave();
  }
  await hopToward(a, STAND_A, 1.0);
  await zoomOut(a, 1);
  await hop(b, STAND_B, 1.2, 180_000);
  await waitSnap(b, (s) => Object.values(staged).every((id) => s.build.pieces.some((p) => p.id === id)), 'B has the staged pieces', 20_000);
  // Warm-up: build mode's own programs (palette thumbnails, ghost, footprint, overlay) compile the first time A opens
  // it, with an existing kind's ghost shown; the base is read after that, so the new kinds are measured alone.
  await openBuild(a);
  await choosePiece(a, 'planter', { category: 'garden' });
  await aimGhost(a, BED.x, BED.z).catch(() => undefined);
  await sleep(1000);
  await closeBuild(a);
  await sleep(1000);
  const base = { a: await frameStats(a, 6), b: await frameStats(b, 6) };
  let bedId = '';
  let boxId = '';

  await check('1. A places a flower bed through the real build UI (Garden tab); B (Pixel 7) has it and draws it', async () => {
    await openBuild(a);
    await choosePiece(a, 'flower_bed', { category: 'garden', variant: 'stone' });
    const bed = await placeHere(a, BED.x, BED.z);
    assert(bed.kind === 'flower_bed' && bed.variant === 'stone' && bed.level === 0, `bed ${JSON.stringify(bed)}`);
    bedId = bed.id;
    await closeBuild(a);
    const sb = await waitSnap(b, (s) => s.build.pieces.some((p) => p.id === bedId) && kindsDrawn(s).has('flower_bed'), 'B has and draws the flower bed', 20_000);
    const p = sb.build.pieces.find((q) => q.id === bedId);
    return `bed ${bedId} at (${p.x}, ${p.z}) rot ${p.rot}; B draws ${[...kindsDrawn(sb)].join(', ')}`;
  });

  await check('2. Window box: refused on a plain wall and a doorway (A’s ghost, and the server), placed under a window with curtains through the real UI; B has it', async () => {
    await openBuild(a);
    await choosePiece(a, 'window_box', { category: 'garden', variant: 'green' });
    // SG-2 (QA F2): the refusal names what the piece needs, the same text from A's ghost and from the server.
    const blocked = `${PIECES.window_box.name} needs a wall with a window`;
    assert(!/plain wall/.test(blocked) && refusalText('mount_blocked') !== blocked, `refusal text ${blocked}`);
    // Heights above each wall's own base (the meadow stands about a metre above sea level).
    const yOf = async (id) => (await snap(a)).build.pieces.find((q) => q.id === id).y;
    const plain = await aimGhost(a, PLAIN.x, PLAIN.z, (await yOf(staged.wall)) + 1.3, { level: 0, aim: face(PLAIN) });
    assert(plain.build.ghost.ok === false && plain.build.ghost.message === blocked, `plain-wall ghost ${JSON.stringify(plain.build.ghost)}`);
    const door = await aimGhost(a, DOOR.x, DOOR.z, (await yOf(staged.doorway)) + 2.35, { level: 0, aim: face(DOOR) });
    assert(door.build.ghost.ok === false && door.build.ghost.message === blocked, `doorway ghost ${JSON.stringify(door.build.ghost)}`);
    // The server decides: a forged place on each (A's own walls, A's own token) is refused the same.
    const h2 = await builderClient(BASE, { token: tokenA });
    let forged;
    try {
      forged = [await h2.place({ kind: 'window_box', variant: 'green', x: PLAIN.x, z: PLAIN.z, rot: 0 }), await h2.place({ kind: 'window_box', variant: 'green', x: DOOR.x, z: DOOR.z, rot: 0 })];
    } finally {
      await h2.leave();
    }
    for (const f of forged) assert(!f.ok && f.reason === 'mount_blocked' && f.message === blocked, `forged window box ${JSON.stringify(f)}`);
    const box = await placeHere(a, WINDOW.x, WINDOW.z, (await yOf(staged.wall_window)) + 0.5, { level: 0, aim: face(WINDOW) });
    assert(box.kind === 'window_box' && box.rot === 0 && box.x === WINDOW.x && box.z === WINDOW.z, `box ${JSON.stringify(box)}`);
    boxId = box.id;
    await closeBuild(a);
    const sb = await waitSnap(b, (s) => s.build.pieces.some((p) => p.id === boxId) && kindsDrawn(s).has('window_box'), 'B has and draws the window box', 20_000);
    const curtainsKept = sb.build.pieces.some((p) => p.id === staged.curtains);
    assert(curtainsKept, 'the curtains are gone');
    // The draw-call effect of the two new kinds (build layer, main + shadow pass) on each page.
    await cameraSettled(a).catch(() => undefined);
    const now = { a: await frameStats(a, 6), b: await frameStats(b, 6) };
    const dA = now.a.build - base.a.build;
    const dB = now.b.build - base.b.build;
    assert(dA <= 4 && dB <= 4, `build calls with both new kinds: A ${base.a.build} → ${now.a.build}, B ${base.b.build} → ${now.b.build}`);
    assert(now.a.programs <= base.a.programs && now.b.programs <= base.b.programs, `programs: A ${base.a.programs} → ${now.a.programs}, B ${base.b.programs} → ${now.b.programs}`);
    return `ghost "${blocked}" on the plain wall and the doorway; forged: ${forged.map((f) => `${f.reason} "${f.message}"`).join(', ')}; box ${boxId} under curtains ${staged.curtains}; build calls with both new kinds: A ${base.a.build} → ${now.a.build} (+${dA}), B ${base.b.build} → ${now.b.build} (+${dB}); programs A ${now.a.programs}, B ${now.b.programs}`;
  });

  let winter = null;
  await check('3. Admin deep_winter → spring: the three kinds’ (and the window wall’s built-in box’s) template colour hashes change (A, B); programs, build calls and frame calls unchanged', async () => {
    const [wa, wb] = await phase('deep_winter', [a, b]);
    winter = { a: wa, b: wb };
    await sleep(600);
    const before = { a: await frameStats(a), b: await frameStats(b) };
    const [sa, sb] = await phase('spring', [a, b]);
    await sleep(600);
    const after = { a: await frameStats(a), b: await frameStats(b) };
    const parts = [];
    for (const [label, w, s] of [['A', wa, sa], ['B', wb, sb]]) {
      const hw = hashes(w);
      const hs = hashes(s);
      for (const kind of ['planter', 'flower_bed', 'window_box', 'wall_window']) {
        const keys = Object.keys(hs).filter((k) => k.startsWith(`${kind}:`));
        assert(keys.length, `${label}: no ${kind} template`);
        for (const k of keys) assert(hw[k] && hw[k].now !== hs[k].now && hs[k].now !== hs[k].baked, `${label} ${k}: winter ${hw[k]?.now} → spring ${hs[k].now} (baked ${hs[k].baked})`);
      }
      const bf = before[label.toLowerCase()];
      const af = after[label.toLowerCase()];
      assert(af.programs === bf.programs, `${label}: programs ${bf.programs} → ${af.programs}`);
      assert(af.build === bf.build && af.groups === bf.groups, `${label}: build calls ${bf.build} → ${af.build}, groups ${bf.groups} → ${af.groups}`);
      const allow = 2 * Math.abs(af.flowers - bf.flowers);
      parts.push(`${label}: wildflower meshes ${bf.flowers} → ${af.flowers}; ${Object.keys(hs).length} templates rewritten (e.g. planter ${hw['planter:rose']?.now} → ${hs['planter:rose']?.now}), step ${s.bloomPieces.lastMs} ms, programs ${af.programs}, build calls ${af.build}, ${callsUnchanged(bf, af, label, allow)}`);
    }
    return parts.join('; ');
  });

  await check('4. A planter and the window wall’s built-in box rest in deep_winter (stage bare, colours ≠ baked) and bloom in summer (hash = baked), on A and B', async () => {
    const [wa, wb] = await phase('deep_winter', [a, b]);
    const [sa, sb] = await phase('summer', [a, b]);
    const parts = [];
    for (const [label, w, s] of [['A', wa, sa], ['B', wb, sb]]) {
      const pw = hashes(w)['planter:rose'];
      const ps = hashes(s)['planter:rose'];
      assert(pw && pw.stage === 'bare' && pw.now !== pw.baked, `${label} planter in deep winter ${JSON.stringify(pw)}`);
      assert(ps && ps.stage === 'summer' && ps.now === ps.baked, `${label} planter in summer ${JSON.stringify(ps)}`);
      // SG-2 (QA F4): the window wall's own flower box follows the same bloom tags.
      const ww = hashes(w)[`wall_window:${WINDOW.variant}`];
      const ws = hashes(s)[`wall_window:${WINDOW.variant}`];
      assert(ww && ww.stage === 'bare' && ww.now !== ww.baked, `${label} window wall in deep winter ${JSON.stringify(ww)}`);
      assert(ws && ws.stage === 'summer' && ws.now === ws.baked, `${label} window wall in summer ${JSON.stringify(ws)}`);
      for (const t of s.bloomPieces.templates) assert(t.now === t.baked, `${label} ${t.kind}:${t.variant} not baked in summer`);
      parts.push(`${label}: planter winter ${pw.now} (baked ${pw.baked}) → summer ${ps.now}; window wall winter ${ww.now} (baked ${ww.baked}) → summer ${ws.now}`);
    }
    void winter;
    return parts.join('; ');
  });

  await check('5. Zero console errors on both pages', async () => {
    assert(pageErrors.length === 0, `console errors: ${pageErrors.slice(0, 5).join(' | ')}`);
    return '0 console errors (A desktop, B Pixel 7)';
  });

  if (SHOTS) {
    try {
      await reviewShots(tokenA);
    } catch (err) {
      log('review shots failed:', err?.message ?? err);
    }
  }
}

async function hoursOf(page) {
  return (await snap(page)).snow.hours;
}
async function waitNoon(page, label) {
  const h = await hoursOf(page);
  if (h >= 11 && h < 12.2) return h;
  log(`${label}: waiting for noon (now ${h.toFixed(2)})`);
  const s = await waitSnap(page, (q) => q.snow.hours >= 11 && q.snow.hours < 12.2, `${label}: noon`, (DAY_MIN + 1) * 60_000);
  return s.snow.hours;
}

/** Review screenshots (SPRINGGARDEN_SHOTS), at noon. */
async function reviewShots(tokenA) {
  // More of both pieces for the set: a second window (box, no curtains) and two beds in other styles.
  const h = await builderClient(BASE, { token: tokenA });
  try {
    for (const p of [
      { kind: 'wall_window', x: -15, z: 3, rot: 0, variant: 'cream' },
      { kind: 'window_box', x: -15, z: 3, rot: 0, variant: 'oak' },
      { kind: 'flower_bed', x: -21.5, z: 6, rot: 0, variant: 'brick' },
      { kind: 'flower_bed', x: -18, z: 5.5, rot: 1, variant: 'oak' },
    ]) {
      const r = await h.place(p);
      if (!r.ok) log(`shots: ${p.kind}@${p.x},${p.z}: ${r.reason}`);
    }
  } finally {
    await h.leave();
  }
  await hopToward(a, { x: -16.5, z: 9 }, 0.8).catch(() => undefined);
  for (let i = 0; i < 2; i++) await a.keyboard.press('Equal');
  await hop(b, { x: -16.5, z: 9.4 }, 1.0, 120_000).catch(() => undefined);
  await waitNoon(a, 'shots');
  for (const ph of ['deep_winter', 'late_winter', 'spring', 'summer']) {
    await phase(ph, [a, b]);
    await sleep(1200);
    await cameraSettled(a).catch(() => undefined);
    await shot(a, `pieces-${ph.replace('_', '-')}-noon-desktop`);
    await shot(b, `pieces-${ph.replace('_', '-')}-noon-phone`);
  }
  // A planter in deep winter beside the town's window boxes: the nearest spot to a town building the rules accept.
  const spot = townSpot();
  if (!spot) {
    log('shots: no planter spot near a town building');
    return;
  }
  const g = await builderClient(BASE, { token: tokenA });
  try {
    const r = await g.place({ kind: 'planter', variant: 'marigold', x: spot.x, z: spot.z, rot: spot.rot });
    if (!r.ok) {
      log(`shots: town planter refused ${r.reason}`);
      return;
    }
  } finally {
    await g.leave();
  }
  await phase('deep_winter', [a, b]);
  await hopToward(a, { x: spot.x + 1.5, z: spot.z + 3 }, 1.0).catch(() => undefined);
  await hop(b, { x: spot.x + 1.5, z: spot.z + 3.2 }, 1.2, 150_000).catch(() => undefined);
  await waitNoon(a, 'town shots');
  await sleep(1200);
  await cameraSettled(a).catch(() => undefined);
  await shot(a, 'planter-beside-town-window-boxes-deep-winter-noon-desktop');
  await shot(b, 'planter-beside-town-window-boxes-deep-winter-noon-phone');
  await phase('summer', [a, b]);
}

/** A planter spot in front of a town cottage (its window boxes face the door side), the closest the shared rules accept. */
function townSpot() {
  const ix = new PieceIndex();
  let best = null;
  for (const bd of BUILDINGS) {
    if (bd.style !== 'cottage') continue;
    const fx = bd.position.x + Math.sin(bd.yaw) * (bd.depth / 2);
    const fz = bd.position.z + Math.cos(bd.yaw) * (bd.depth / 2);
    for (let dz = -5; dz <= 5; dz += 0.5) {
      for (let dx = -5; dx <= 5; dx += 0.5) {
        const x = Math.round((fx + dx) * 2) / 2;
        const z = Math.round((fz + dz) * 2) / 2;
        // In front of the façade only (not behind or inside the building).
        if ((x - bd.position.x) * Math.sin(bd.yaw) + (z - bd.position.z) * Math.cos(bd.yaw) < bd.depth / 2) continue;
        const v = validatePlacement({ kind: 'planter', variant: 'marigold', x, z, rot: 0, level: 0 }, { index: ix, builderId: 'me', builderPos: null, players: [], cleared: new Set() });
        if (!v.ok) continue;
        const d = Math.hypot(x - fx, z - fz);
        if (!best || d < best.d) best = { x, z, rot: 0, d, building: bd.id };
      }
    }
  }
  return best;
}

/** `--scale N`: the recolour step's time in an N-piece world on a Pixel 7 page at tier phone. */
async function scaleRun() {
  const t0 = Date.now();
  const list = scalePlan(SCALE);
  log(`scale: ${list.length} pieces planned`);
  const clients = await Promise.all([0, 1, 2, 3].map((i) => builderClient(BASE, { name: `Seeder${i}` })));
  const refused = {};
  try {
    await Promise.all(
      clients.map(async (c, i) => {
        for (let k = i; k < list.length; k += clients.length) {
          const r = await c.place(list[k]);
          if (!r.ok) refused[r.reason] = (refused[r.reason] ?? 0) + 1;
        }
      }),
    );
  } finally {
    for (const c of clients) await c.leave();
  }
  log(`scale: seeded in ${((Date.now() - t0) / 1000).toFixed(0)} s; refused ${JSON.stringify(refused)}`);
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  await ctx.addInitScript(`try { localStorage.setItem('elsewhere.gfxTier.v1', JSON.stringify({ choice: 'phone' })); } catch {}`);
  b = await ctx.newPage();
  b.__label = 'B';
  b.__touch = true;
  watch(b, 'B(phone)');
  await b.goto(`${BASE}/?autojoin=1`);
  const s0 = await waitSnap(b, (s) => ready(s) && s.build.count >= list.length - Object.values(refused).reduce((x, y) => x + y, 0), 'B ready with the pieces', 180_000);
  await sleep(3000);
  const steps = [];
  for (const ph of ['deep_winter', 'spring', 'summer']) {
    const before = (await snap(b)).bloomPieces.steps;
    const [s] = await phase(ph, [b]);
    const bp = s.bloomPieces;
    steps.push({ phase: ph, stage: bp.stage, ms: bp.lastMs, groupUploads: bp.groupUploads, templatesRecoloured: bp.templatesRecoloured, templates: bp.templates.length, steps: bp.steps - before });
    log(`scale: ${ph} → ${bp.stage}: ${bp.lastMs} ms CPU, ${bp.templates.length} templates, ${bp.groupUploads} group uploads`);
  }
  const s1 = await snap(b);
  const res = { pieces: s0.build.count, tier: s1.builtBulbs?.tier ?? null, programs: s1.buildRender.programs, groups: s1.buildRender.groups, steps };
  const file = path.join(ROOT, 'e2e-results', 'springgarden-scale.json');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(res, null, 2)}\n`);
  record(`scale ${SCALE}: recolour step on Pixel 7 (tier ${res.tier})`, pageErrors.length === 0, `${res.pieces} pieces, ${res.groups} groups; ${steps.map((x) => `${x.phase} ${x.ms} ms (${x.groupUploads} uploads)`).join(', ')}; ${pageErrors.length} console errors`);
}

/** N planters and flower beds (every variant) at grid spots the shared rules accept (nature kept). */
function scalePlan(n) {
  const ix = new PieceIndex();
  const out = [];
  const kinds = [];
  for (const k of ['planter', 'flower_bed']) for (const v of PIECES[k].variants) kinds.push([k, v.id]);
  let i = 0;
  // A 1 m grid, greedy: the island holds ~2,000 of them only this densely with every plant kept.
  for (let z = Math.ceil(WORLD_BOUNDS.minZ); z < WORLD_BOUNDS.maxZ && out.length < n; z += 1) {
    for (let x = Math.ceil(WORLD_BOUNDS.minX); x < WORLD_BOUNDS.maxX && out.length < n; x += 1) {
      const [kind, variant] = kinds[i % kinds.length];
      const p = { kind, variant, x, z, rot: 0, level: 0 };
      if (!footprintSamples(footprintOf(p)).every((q) => isOnIsland(q.x, q.z, 0.5))) continue;
      const v = validatePlacement(p, { index: ix, builderId: 'me', builderPos: null, players: [], cleared: new Set() });
      if (!v.ok) continue;
      ix.add({ ...p, id: `s${out.length}`, ownerId: 'me', y: v.y });
      out.push(p);
      i++;
    }
  }
  return out;
}

const failed = results.filter((r) => !r.ok);
log(`${results.length - failed.length}/${results.length} checks passed${pageErrors.length ? `; ${pageErrors.length} console error(s)` : ''}`);
process.exit(failed.length ? 1 : 0);
