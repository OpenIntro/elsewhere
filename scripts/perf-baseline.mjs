#!/usr/bin/env node
/**
 * Rendering baseline for player building: seeds the 2,000-piece mix through the REAL server path and
 * reads what the build layer and the whole frame cost in four fixed views (three before cycle 05). Test tooling only.
 *
 *   npm run perf:baseline                       (needs shared built: `npm run build -w shared` or `npm run build`)
 *   node scripts/perf-baseline.mjs [--pieces 2000] [--out <file>] [--no-compare] [--write] [--views a,b,a]
 *
 * Runs against the DEV client, because the fixed views need the dev-only `?time=` / `?cam=` overrides:
 * a tsx server from the sources (PORT $PERF_SERVER_PORT, default 2672, fresh temp DATA_DIR, generous
 * BUILD_RANGE / rate / cap env overrides so the seeders place from where they stand — every other rule
 * applies) and Vite ($PERF_VITE_PORT, default 2673; $PERF_VITE_CONFIG for a custom config). Seeding uses
 * the plan of scripts/build-scale.mts (huts with roofs and furniture, then yards, then pillars and lamps;
 * every clearable plant cleared first), placed one at a time in plan order by 8 protocol clients
 * (scripts/lib/seed.mjs), so every run loads the same pieces in the same order.
 *
 * Then one desktop browser profile (1440x900, headless Chromium, software WebGL) loads each view in turn,
 * standing at the same spawn point every time (protocol joins line up the server's join-order spawn
 * counter first; later pages of the profile resume where it stood), alone in the room:
 *   default      `?autojoin=1&time=0.5&quality=medium&weather=clear&doors=0&fountain=0&portal=0&runes=0`
 *                the default spawn, camera following you (world state fixed: it follows the server otherwise)
 *   town_square  `… &cam=town_square`
 *   corner       `… &cam=-62,-74,30`                           a corner of the island with no pieces in view
 *   meadow       `… &cam=-55.5,46.5,30`                        Cove Meadow (cycle 05), the new land, bare
 * Each view: `snapshot().buildRender` — all groups (`drawCalls` / `triangles`: every instanced mesh with
 * instances) and `visible` (meshes whose bounding sphere meets the camera frustum, and the pieces in view),
 * the whole frame (`buildRender.frame`: the renderer's calls / triangles, shadow pass included; median of
 * 6 rendered frames) and the frame meter (`snapshot().frame`). Frame times on this machine say nothing
 * about real devices: only the counts are compared.
 *
 * Also the build layer's own draw calls in that frame (`buildRender.passes`: main + shadow pass, counted
 * by the renderer's per-object hooks): the rest of the frame is noisy between identical runs (the shop
 * keepers walk server-timed routes in and out of view and of the shadow box: ±70 calls in the Town Square).
 *
 * Writes the result to docs/perf/baseline.json ($PERF_OUT_DIR/baseline.json if set; `--out` for any
 * other file) and exits non-zero if, in any view, visible build triangles or whole-frame calls are more
 * than 10% above the reference: the committed docs/perf/baseline.json (`git show HEAD:`), else the file
 * on disk before the run. Whole-frame calls are compared with the world's share held at the reference's
 * (reference calls − reference build share + this run's build share), so the keepers cannot fail or pass
 * a run. A run that regresses does not overwrite the reference unless `--write`.
 * `--no-compare` measures only (used for docs/perf/baseline-before.json). `--views town_square,town_square`
 * (diagnostics) measures only those views, repeats allowed, without comparing, into
 * e2e-results/perf-views.json unless `--out` is given.
 *
 * Cycle 08w (Brief WS): the server always runs with WEATHER_ENABLED=0 and FESTIVE_FORCE=off, so the committed
 * reference stays comparable in December. Measuring options (server env forces / the stored graphics tier):
 *   --festive on|off     FESTIVE_FORCE          --weather snow:1   WEATHER_FORCE (the dev `weather=clear` is dropped)
 *   --cover 0.6          WEATHER_FORCE_COVER    --tier high|phone|safe   localStorage elsewhere.gfxTier.v1 {choice}
 * With any of them the run only measures (never compares, never writes the reference) and writes
 * e2e-results/perf-<label>.json (label from the options, e.g. `town_square-festive-snow1-cover0.6-phone`;
 * Cycle 09 (Brief TW, R8): the land's look is pinned to SEASON_PHASE_FORCE=summer (the reference's look);
 * `--phase deep_winter|late_winter|early_spring|spring|summer|autumn` is a measuring option like the ones above.
 * `--label x` or `--out` to choose). Every view also records `programs` (`__ELSEWHERE_WORLD__.info()`).
 *
 * Cycle 11 (Brief ST, R5): every view also records and prints where it looked — the camera focus (the dev camera's
 * `&cam=` target when the view sets one, else `snapshot().camera.focus`) and the player's position (`snapshot().local`). Every run that measures the default
 * view (not `--views` diagnostics) records "default view looks where the reference looked": the camera focus within
 * 1 m of the reference's and the player within 0.3 m of HOME, else it fails with "a different view: …" and the
 * per-mesh `breakdown()` diff against the reference (cycle 10 QA: a garden-centred view gives a smaller frame that
 * reads like a regression or a fix). A reference without a focus (older files) skips the camera part with a note.
 * A different view is treated like a regression: the reference is not overwritten unless `--write`.
 *
 * Cycle 12 (Brief PV, R8): the tier reference, docs/perf/baseline-tiers.json (keyed by tier and phase: summer and deep
 * winter differ, e.g. the garden at phone 44 vs 45 programs). With `--tier phone|safe [--phase p]`:
 *   --compare-tiers   measures default, town_square and garden and compares each view's programs and whole-frame calls
 *                     EXACTLY against the entry for that tier and phase; a mismatch fails with "a different state" and
 *                     the full mesh diff (every mesh by `parent/name`: shown/hidden, its draws in one frame main+shadow,
 *                     the program it is drawn with; and the programs gone / new).
 *   --write-tiers     measures the same and keeps the run in e2e-results/perf-tiers-history-<tier>-<phase>.json; writes the
 *                     entry only when the last three runs of the same clean commit passed and are identical (programs
 *                     and calls in every view, and the program lists); else refuses and prints the differences.
 *   --winter-beds frost|mulch  Brief WB's `?winterBeds=` page query (a measuring option); allowed with --compare-tiers
 *                     (the frost look must match the default look's entry), refused by --write-tiers.
 * Every view of every run also prints its nature state (`natureState`): A when some nature instances are at zero scale
 * (Nature built after the join's cleared set: the reference's state), B when none are (built before it). A tier
 * reference is written only from runs with every view in state A; a view in state B fails --compare-tiers as
 * "a different state (state B)" with the mesh diff.
 * Neither ever writes docs/perf/baseline.json. Every view of every run first waits until the world reports itself
 * settled (`waitSettled`: the season look holds the server's phase with no town recolour pending, the tier is the one
 * asked for, and programs, season step, town stage and the build's pieces / groups are unchanged for 3 s and 10
 * rendered frames). The scene state is read through three.js's own `__THREE_DEVTOOLS__` announcement (an init script
 * of these runs only), with `breakdown(Infinity)` for the full mesh list: no client code was added for it.
 */
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG, INTERACTABLES, PATHS, PIECES, PieceIndex, SPAWN_POINTS, WORLD_BOUNDS, clearableNature, distanceToPolyline, footprintOf, footprintSamples, isOnIsland, validatePlacement } from '@elsewhere/shared';
import { resultFile } from './lib/report.mjs';
import { builderClient } from './lib/seed.mjs';
import { beforeTempDirRemoval, tempDir } from './lib/tempdir.mjs';

async function loadPlaywright() {
  try {
    return createRequire(import.meta.url)('playwright');
  } catch {
    return import('playwright');
  }
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const N = Number(arg('pieces', '2000'));
const DIAG = !!arg('views', '');
// Brief WS: measuring options (see the header). Any of them: measure only, into e2e-results/perf-<label>.json.
const FESTIVE = arg('festive', '');
const WEATHER = arg('weather', '');
const COVER = arg('cover', '');
const TIER = arg('tier', '');
const PHASE = arg('phase', '');
if (PHASE && !['deep_winter', 'late_winter', 'early_spring', 'spring', 'summer', 'autumn'].includes(PHASE)) throw new Error('--phase deep_winter|late_winter|early_spring|spring|summer|autumn');
if (FESTIVE && !['on', 'off'].includes(FESTIVE)) throw new Error('--festive on|off');
if (TIER && !['high', 'phone', 'safe'].includes(TIER)) throw new Error('--tier high|phone|safe');
if (COVER && !(Number(COVER) >= 0 && Number(COVER) <= 1)) throw new Error('--cover 0..1');
// Cycle 12 (Brief PV, R8): the tier reference (docs/perf/baseline-tiers.json): `--compare-tiers` compares, `--write-tiers`
// records (only from three consecutive identical runs). Both need `--tier phone|safe`, measure default, town_square and
// garden, and take no other measuring option than `--phase` (the reference is of the default world state).
// Cycle 12 (Brief PV): `--winter-beds frost|mulch` adds Brief WB's page query `?winterBeds=` (that page's look only); a
// measuring option, and allowed with --compare-tiers (the frost look must draw what the default look draws).
const WINTER_BEDS = arg('winter-beds', '');
if (WINTER_BEDS && !['frost', 'mulch'].includes(WINTER_BEDS)) throw new Error('--winter-beds frost|mulch');
const COMPARE_TIERS = args.includes('--compare-tiers');
const WRITE_TIERS = args.includes('--write-tiers');
const TIER_MODE = COMPARE_TIERS || WRITE_TIERS;
if (TIER_MODE && !['phone', 'safe'].includes(TIER)) throw new Error('--compare-tiers / --write-tiers need --tier phone|safe');
if (WRITE_TIERS && WINTER_BEDS) throw new Error('--write-tiers records the default look only (no --winter-beds)');
if (TIER_MODE && (FESTIVE || WEATHER || COVER || arg('views', ''))) throw new Error('--compare-tiers / --write-tiers take only --tier and --phase (no --festive/--weather/--cover/--views)');
const TIERS_REL = 'docs/perf/baseline-tiers.json';
// `--tiers-file <path>`: compare against another copy of the tier reference (a negative test); writing always goes to TIERS_REL.
const TIERS_FILE = arg('tiers-file', TIERS_REL);
const TIER_VIEW_NAMES = ['default', 'town_square', 'garden'];
const MEASURE_FLAGS = !!(FESTIVE || WEATHER || COVER || TIER || PHASE || WINTER_BEDS);
const LABEL =
  arg('label', '') ||
  [arg('views', '') ? [...new Set(arg('views', '').split(','))].join('+') : TIER_MODE ? 'tiers' : 'all', FESTIVE && `festive${FESTIVE === 'on' ? '' : '-off'}`, WEATHER && WEATHER.replace(/[^a-z0-9.]/gi, ''), COVER && `cover${COVER}`, TIER, PHASE, WINTER_BEDS && `beds-${WINTER_BEDS}`]
    .filter(Boolean)
    .join('-');
const COMPARE = !args.includes('--no-compare') && !DIAG && !MEASURE_FLAGS;
const FORCE_WRITE = args.includes('--write');
const SERVER_PORT = Number(process.env.PERF_SERVER_PORT ?? 2672);
const VITE_PORT = Number(process.env.PERF_VITE_PORT ?? 2673);
const REF_REL = 'docs/perf/baseline.json';
const OUT = path.resolve(ROOT, arg('out', MEASURE_FLAGS ? `e2e-results/perf-${LABEL}.json` : DIAG ? 'e2e-results/perf-views.json' : process.env.PERF_OUT_DIR ? path.join(process.env.PERF_OUT_DIR, 'baseline.json') : REF_REL));
if (MEASURE_FLAGS && OUT === path.resolve(ROOT, REF_REL)) throw new Error('a run with --festive/--weather/--cover/--tier never writes the reference (nor --phase)');
const SEEDERS = 8;
/** Fixed time, quality and world state (weather, doors, fountain, portal, runes follow the server otherwise). */
// Brief WS: with a server weather force the dev `weather=clear` override would hide it, so it is dropped then.
const QUERY = `autojoin=1&time=0.5&quality=medium${WEATHER || COVER ? '' : '&weather=clear'}&doors=0&fountain=0&portal=0&runes=0${WINTER_BEDS ? `&winterBeds=${WINTER_BEDS}` : ''}`;
const ALL_VIEWS = [
  { name: 'default', query: '' },
  { name: 'town_square', query: '&cam=town_square' },
  { name: 'corner', query: '&cam=-62,-74,30' },
  // Cycle 05: Cove Meadow, the new land (bare in stage 1; the seeding plan keeps to the old island).
  { name: 'meadow', query: '&cam=-55.5,46.5,30' },
];
/** Diagnostics only (never in the baseline): the Seed House garden's beds and seed box (Brief SD), for `--views garden`. */
const DIAG_VIEWS = [...ALL_VIEWS, { name: 'garden', query: '&cam=-41.2,32,30' }];
/** `--views a,b,a` (diagnostics: measure some views, repeats allowed, in that order); the baseline uses all four. */
const VIEWS = arg('views', '')
  ? arg('views', '')
      .split(',')
      .map((n, i, a) => ({ ...DIAG_VIEWS.find((v) => v.name === n), name: a.indexOf(n) === i ? n : `${n}#${i}` }))
  : TIER_MODE
    ? TIER_VIEW_NAMES.map((n) => DIAG_VIEWS.find((v) => v.name === n))
    : ALL_VIEWS;
const MEDIUM = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'medium' }, version: 1 })); } catch {}`;
/** Brief WS: `--tier`: the stored graphics-tier choice (client/src/game/gfxTier.ts TIER_STORAGE_KEY). */
const TIER_SCRIPT = TIER ? `try { localStorage.setItem('elsewhere.gfxTier.v1', JSON.stringify({ choice: ${JSON.stringify(TIER)} })); } catch {}` : '';
const DATA_DIR = tempDir('elsewhere-perf-');
const log = (...a) => console.log('[perf]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const consoleErrors = [];
const rec = resultFile('perf', () => consoleErrors);
const checks = [];
function record(name, ok, detail = '') {
  checks.push({ name, ok });
  rec.add(name, ok, detail);
  log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

// ---------------------------------------------------------------------------
// Processes (own process groups, killed on any exit)
// ---------------------------------------------------------------------------
const children = [];
function start(name, cmd, argv, opts) {
  const child = spawn(cmd, argv, { ...opts, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const tail = (d) => process.env.PERF_VERBOSE && process.stdout.write(`[${name}] ${d}`);
  child.stdout.on('data', tail);
  child.stderr.on('data', (d) => (process.env.PERF_VERBOSE || /error/i.test(String(d))) && process.stderr.write(`[${name}] ${d}`));
  children.push(child);
  return child;
}
function killAll() {
  for (const c of children) {
    try {
      process.kill(-c.pid, 'SIGKILL');
    } catch {
      /* gone */
    }
  }
}
process.on('exit', killAll);
beforeTempDirRemoval(killAll); // stop the server before its data dir goes
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, () => process.exit(sig === 'SIGINT' ? 130 : 143));

async function waitHttp(url, timeout = 60_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      /* not yet */
    }
    await sleep(250);
  }
  throw new Error(`timeout waiting for ${url}`);
}

async function startServer() {
  // A distinctly named entry file so other runs' `pkill -f src/index.ts` cleanups don't hit this server.
  const entry = path.join(DATA_DIR, `perf-baseline-server-${SERVER_PORT}.ts`);
  writeFileSync(entry, `import ${JSON.stringify(path.join(ROOT, 'server', 'src', 'index.ts'))};\n`);
  start('server', 'npx', ['tsx', '--conditions=source', entry], {
    cwd: path.join(ROOT, 'server'),
    env: {
      ...process.env,
      PORT: String(SERVER_PORT),
      DATA_DIR,
      BUILD_RANGE: '400',
      BUILD_RATE_CAPACITY: '100000',
      BUILD_RATE_PER_SECOND: '100000',
      BUILD_MAX_PER_PLAYER: '100000',
      BUILD_CLEAR_DAILY: '100000',
      BUILD_MAX_PER_WORLD: String(N + 1000),
      // Brief WS: weather off and the winter-lights period off unless a measuring option asks (the reference stays comparable).
      WEATHER_ENABLED: '0',
      FESTIVE_FORCE: FESTIVE || 'off',
      ...(WEATHER ? { WEATHER_FORCE: WEATHER } : { WEATHER_FORCE: '' }),
      ...(COVER ? { WEATHER_FORCE_COVER: COVER } : { WEATHER_FORCE_COVER: '' }),
      SEASON_FORCE: '',
      // Brief TW (R8): summer unless --phase (a measuring option).
      SEASON_PHASE_FORCE: PHASE || 'summer',
    },
  });
  await waitHttp(`http://localhost:${SERVER_PORT}/api/health`, 90_000);
}
async function startVite() {
  const viteArgs = ['vite', '--port', String(VITE_PORT), '--strictPort'];
  if (process.env.PERF_VITE_CONFIG) viteArgs.push('--config', process.env.PERF_VITE_CONFIG);
  start('vite', 'npx', viteArgs, { cwd: path.join(ROOT, 'client'), env: { ...process.env, VITE_SERVER_PORT: String(SERVER_PORT) } });
  await waitHttp(`http://localhost:${VITE_PORT}/`, 90_000);
}

// ---------------------------------------------------------------------------
// The 2,000-piece mix (same plan as scripts/build-scale.mts), checked locally with the shared rulebook.
// ---------------------------------------------------------------------------
const CLEARED = new Set(clearableNature().keys());
/**
 * The plan stays on the island as it was before Cove Meadow (cycle 05): a ground piece must stand
 * wholly within the old island's 0.5 m margin, as building's bounds were then. New land would otherwise
 * take huts from the hut pass and end the fill pass earlier, moving ~290 pieces out of the existing
 * views, so the comparison would no longer be like for like. The meadow view shows the bare meadow.
 */
const onOldIsland = (kind, x, z, rot, level) => level > 0 || footprintSamples(footprintOf({ kind, x, z, rot })).every((q) => isOnIsland(q.x, q.z, 0.5));
/**
 * The Meadow Trail and its signpost (cycle 05) protect a strip of the old land too. A ground piece there
 * keeps its slot in the plan without being placed (a placeholder, dropped at the end), so the pieces
 * after it — and where the fill pass ends — stay those of the cycle 04 plan.
 */
const MEADOW_TRAIL = PATHS.find((q) => q.id === 'trail_cove_meadow');
const MEADOW_SIGN = INTERACTABLES.find((i) => i.id === 'sign_cove_meadow');
const onMeadowTrail = (kind, x, z, rot, level) =>
  level === 0 &&
  footprintSamples(footprintOf({ kind, x, z, rot })).some(
    (q) => (MEADOW_TRAIL && distanceToPolyline(q, MEADOW_TRAIL.points) < MEADOW_TRAIL.width / 2 + 0.5 + 1e-6) || (MEADOW_SIGN && Math.hypot(q.x - MEADOW_SIGN.position.x, q.z - MEADOW_SIGN.position.z) < 1.6 + 1e-6),
  );
function planPieces() {
  const ix = new PieceIndex();
  const out = [];
  let n = 0;
  const tryPut = (seeder, kind, x, z, rot = 0, level = 0, params, text) => {
    if (!onOldIsland(kind, x, z, rot, level)) return false;
    // Only the styles every builder has (the Workshop's glazes are locked on a fresh server): the same choice as before them.
    const open = PIECES[kind].variants.filter((v) => !v.unlockedBy);
    const variant = open[(x + z + level) % open.length | 0]?.id ?? open[0].id;
    const v = validatePlacement({ kind, variant, x, z, rot, level, ...(params ? { params } : {}) }, { index: ix, builderId: `s${seeder}`, builderPos: null, players: [], cleared: CLEARED });
    if (!v.ok && v.reason === 'protected' && (v.label === MEADOW_TRAIL?.name || v.label === MEADOW_SIGN?.name) && onMeadowTrail(kind, x, z, rot, level)) {
      out.push({ placeholder: true });
      return true;
    }
    if (!v.ok) return false;
    ix.add({ id: `l${n++}`, kind, x, z, rot, level, y: v.y, ownerId: `s${seeder}`, ...(v.params ? { params: v.params } : {}) });
    out.push({ seeder, kind, variant, x, z, rot, level, ...(params ? { params } : {}), ...(text ? { text } : {}) });
    return true;
  };
  let plot = 0;
  for (let cz = Math.ceil(WORLD_BOUNDS.minZ / 7) * 7; cz < WORLD_BOUNDS.maxZ && out.length < N; cz += 7) {
    for (let cx = Math.ceil(WORLD_BOUNDS.minX / 8) * 8; cx < WORLD_BOUNDS.maxX && out.length < N; cx += 8) {
      const s = plot++ % SEEDERS;
      const hut = [
        ['floor', cx - 1, cz, 0, 0],
        ['floor', cx + 1, cz, 0, 0],
        ['wall', cx - 1, cz - 1, 0, 0],
        ['wall_window', cx + 1, cz - 1, 0, 0],
        ['wall', cx - 2, cz, 1, 0],
        ['wall', cx + 2, cz, 1, 0],
        ['doorway', cx - 1, cz + 1, 0, 0],
        ['wall_window', cx + 1, cz + 1, 0, 0],
      ];
      if (!hut.every(([k, x, z, r]) => onOldIsland(k, x, z, r, 0) && validatePlacement({ kind: k, variant: PIECES[k].variants[0].id, x, z, rot: r, level: 0 }, { index: ix, builderId: `s${s}`, builderPos: null, players: [] }).ok)) continue;
      for (const [k, x, z, r, l] of hut) if (out.length < N) tryPut(s, k, x, z, r, l);
      const storeys = plot % 2 === 0 ? 2 : 1;
      if (storeys === 2) for (const [k, x, z, r] of hut) if (out.length < N && k !== 'floor') tryPut(s, k === 'doorway' ? 'wall_window' : k, x, z, r, 1);
      if (out.length < N) tryPut(s, 'house_roof', cx, cz, 1, storeys, { w: 2, d: 4, style: plot % 3 === 0 ? 'hip' : 'gable', pitch: plot % 2 });
      if (out.length < N) tryPut(s, 'table', cx - 0.5, cz);
      if (out.length < N) tryPut(s, 'table_lamp', cx - 0.5, cz);
      if (out.length < N) tryPut(s, 'chair', cx + 1, cz, 3);
      if (out.length < N) tryPut(s, 'picture', cx - 1, cz - 1, 0);
      if (out.length < N) tryPut(s, 'name_board', cx - 1, cz + 1, 0, 0, undefined, 'Hut');
      if (out.length < N) tryPut(s, 'lamp', cx + 2.5, cz + 2);
      if (out.length < N) tryPut(s, 'crate', cx - 2.5, cz + 2);
      if (out.length < N) tryPut(s, 'fence', cx, cz + 3, 0);
      if (out.length < N) tryPut(s, 'planter', cx + 3, cz - 2);
    }
  }
  let k = 0;
  for (let cz = Math.ceil(WORLD_BOUNDS.minZ / 2) * 2; cz < WORLD_BOUNDS.maxZ && out.length < N; cz += 2) {
    for (let cx = Math.ceil(WORLD_BOUNDS.minX / 2) * 2; cx < WORLD_BOUNDS.maxX && out.length < N; cx += 2) {
      const s = k++ % SEEDERS;
      if (!tryPut(s, 'floor', cx, cz)) continue;
      const FILL = ['rug', 'crate', 'sofa', 'bookshelf', 'plant_tall', 'dining_table', 'barrel', 'armchair', 'bed', 'kitchen_counter', 'stove', 'fireplace'];
      if (out.length < N) tryPut(s, FILL[k % FILL.length], cx, cz);
    }
  }
  for (let cz = Math.ceil(WORLD_BOUNDS.minZ / 2) * 2 + 1; cz < WORLD_BOUNDS.maxZ && out.length < N; cz += 2) {
    for (let cx = Math.ceil(WORLD_BOUNDS.minX / 2) * 2 + 1; cx < WORLD_BOUNDS.maxX && out.length < N; cx += 2) {
      const s = k++ % SEEDERS;
      tryPut(s, k % 2 ? 'pillar' : 'lamp', cx, cz);
    }
  }
  return out.filter((o) => !o.placeholder);
}

const seedTokens = [];
async function seed(base) {
  const plan = planPieces();
  const clients = [];
  for (let i = 0; i < SEEDERS; i++) clients.push(await builderClient(base, { name: `Seeder ${i + 1}` }));
  const refused = {};
  const t0 = Date.now();
  try {
    const ids = [...CLEARED];
    await Promise.all(
      clients.map(async (c, i) => {
        for (const id of ids.filter((_, j) => j % SEEDERS === i)) {
          const r = await c.clear(id);
          if (!r.ok && r.reason !== 'already_cleared') refused[`clear:${r.reason}`] = (refused[`clear:${r.reason}`] ?? 0) + 1;
        }
      }),
    );
    // One placement at a time, in plan order (each by its seeder): every run gives the server, and so every
    // joining client, the same pieces in the same order. Instance order matters to three.js's instanced
    // bounding spheres (an incremental union), so an interleaved seeding would change what is culled.
    for (const o of plan) {
      const r = await clients[o.seeder].place(o);
      if (!r.ok) refused[r.reason ?? 'unknown'] = (refused[r.reason ?? 'unknown'] ?? 0) + 1;
    }
  } finally {
    for (const c of clients) await c.leave();
  }
  // The seeders' guest tokens: alignSpawn's holder rejoins with one (a fresh guest session would spend one
  // more of the per-IP auth budget the probes and the measuring browser need).
  seedTokens.push(...clients.map((c) => c.token));
  return { planned: plan.length, refused, ms: Date.now() - t0 };
}

// ---------------------------------------------------------------------------
// Browser measurement
// ---------------------------------------------------------------------------
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};
/** Resolves after the page has rendered `n` more animation frames. */
const frames = (page, n) =>
  page.evaluate(
    (n) =>
      new Promise((r) => {
        let k = 0;
        const f = () => (++k >= n ? r() : requestAnimationFrame(f));
        requestAnimationFrame(f);
      }),
    n,
  );

/**
 * Brief PV: three.js announces every Scene and WebGLRenderer it creates to `window.__THREE_DEVTOOLS__` (the browser
 * devtools' hook, in every build). The tier runs install one before the page loads, so the script can read the scene
 * (every mesh's visibility and program) and count each mesh's draws in one frame with no client code of its own.
 */
const THREE_HOOK = `(() => {
  const seen = { scenes: [], renderers: [] };
  const t = new EventTarget();
  t.addEventListener('observe', (e) => {
    const d = e.detail;
    if (d && d.isScene) seen.scenes.push(d);
    else if (d && d.isWebGLRenderer) seen.renderers.push(d);
  });
  window.__THREE_DEVTOOLS__ = t;
  window.__PERF_THREE__ = seen;
})();`;

/**
 * Brief PV: before sampling, wait until the world reports itself settled through `snapshot()` fields that exist: the
 * season look holds the server's phase with no town recolour pending, the graphics tier is the one asked for, and
 * nothing changes for 3 s of rendered frames (compiled programs, the season step, the town's stage, the build's
 * pieces and groups). The town's architecture chunks are built in one synchronous pass at mount (`buildWorld()`),
 * so there is no "chunk not built yet" state to wait for. Returns the wait and the last tuple, or `settled: false`.
 */
async function waitSettled(page, { phase, tier, timeoutMs = 90_000, quietMs = 3000 }) {
  const t0 = Date.now();
  let last = null;
  let since = Date.now();
  let quietFrames = 0;
  const changes = [];
  while (Date.now() - t0 < timeoutMs) {
    await frames(page, 1);
    const now = await page.evaluate(() => {
      const s = window.__ELSEWHERE__?.snapshot?.() ?? {};
      const sl = s.seasonLook ?? null;
      return {
        programs: window.__ELSEWHERE_WORLD__?.info?.()?.programs ?? null,
        phase: sl?.phase ?? null,
        step: sl?.step ?? null,
        town: sl?.town ? { stage: sl.town.stage ?? null, pending: sl.town.pending ?? null } : null,
        tier: s.gfx?.tier ?? null,
        pieces: s.build?.count ?? null,
        groups: s.buildRender?.groups ?? null,
      };
    });
    const ready = now.phase === phase && (!now.town || now.town.pending === null) && (!tier || now.tier === tier) && now.programs !== null;
    if (!ready || JSON.stringify(now) !== JSON.stringify(last)) {
      if (changes.length < 12) changes.push(`${((Date.now() - t0) / 1000).toFixed(1)}s ${last ? Object.keys(now).filter((k) => JSON.stringify(now[k]) !== JSON.stringify(last[k])).map((k) => `${k}=${JSON.stringify(now[k])}`).join(' ') : 'first'}${ready ? '' : ' (not ready)'}`);
      last = now;
      since = Date.now();
      quietFrames = 0;
    } else if (++quietFrames >= 10 && Date.now() - since >= quietMs) {
      return { settled: true, ms: Date.now() - t0, state: now, changes };
    }
    await sleep(100);
  }
  return { settled: false, ms: Date.now() - t0, state: last, changes };
}

/**
 * Brief PV: the nature state of the page (backlog: "Nature's meshes depend on when the join snapshot arrives").
 * The run's seeding clears every clearable plant, so once the join's cleared set is applied to the drawn meshes some
 * nature instances are at zero scale: state A (Nature built after the cleared set arrived; the reference's state).
 * No zero-scale instance at all: state B (built before it; in the dev client StrictMode's second `useMemo` call took
 * the slots, so the drawn meshes are never hidden). Null without the three.js hook.
 */
async function natureState(page) {
  return page
    .evaluate(() => {
      const scene = window.__PERF_THREE__?.scenes?.find((sc) => sc.getObjectByName?.('architecture'));
      const group = scene?.getObjectByName('nature');
      if (!group) return null;
      let meshes = 0;
      let zeroMeshes = 0;
      let emptyMeshes = 0;
      let zero = 0;
      for (const o of group.children) {
        if (!o.isInstancedMesh) continue;
        meshes++;
        const a = o.instanceMatrix.array;
        let z = 0;
        for (let i = 0; i < o.count; i++) if (a[i * 16] === 0 && a[i * 16 + 5] === 0 && a[i * 16 + 10] === 0) z++;
        zero += z;
        if (z) zeroMeshes++;
        if (z && z === o.count) emptyMeshes++;
      }
      return { state: zero > 0 ? 'A' : 'B', meshes, zeroMeshes, emptyMeshes, zeroInstances: zero };
    })
    .catch(() => null);
}

/**
 * Brief PV: the scene's state for the tier reference and its diff: every mesh (`breakdown(Infinity)`'s list, keyed
 * `parent/name`) with its triangles, instance count, visibility (itself and every parent), the program it is drawn
 * with and its draws in one rendered frame (main pass / shadow pass, counted by wrapping `renderBufferDirect`);
 * and the renderer's program list. Without the three.js hook only `breakdown(Infinity)` is available.
 */
async function sceneState(page, nFrames = 6) {
  return page.evaluate(async (nFrames) => {
    const W = window.__ELSEWHERE_WORLD__;
    const breakdown = W?.breakdown?.(Infinity) ?? null;
    const seen = window.__PERF_THREE__;
    const gl = seen?.renderers?.at(-1) ?? null;
    const scene = seen?.scenes?.find((sc) => sc.getObjectByName?.('architecture')) ?? null;
    if (!gl || !scene) return { breakdown, meshes: null, programs: null, note: 'no three.js hook: breakdown(Infinity) only' };
    const hash = (str) => {
      let h = 0x811c9dc5;
      for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 0x01000193);
      return (h >>> 0).toString(36);
    };
    const progKey = (p) => `#${hash(String(p.cacheKey))}`;
    // A program by its key's hash, named after the materials drawn with it (the program's own name is often empty).
    const users = new Map();
    const matProg = (m) => {
      const p = m && gl.properties.get(m).currentProgram;
      if (!p) return `${m?.type ?? '?'}#none`;
      const label = `${m.type.replace(/^Mesh/, '').replace(/Material$/, '')}${m.name ? `(${m.name})` : ''}`;
      (users.get(p) ?? users.set(p, new Set()).get(p)).add(label);
      return `${label}${progKey(p)}`;
    };
    if (!gl.__perfDraws) {
      const orig = gl.renderBufferDirect;
      gl.__perfDraws = { on: false, map: new Map() };
      gl.renderBufferDirect = function (camera, sc, geometry, material, object, group) {
        const d = gl.__perfDraws;
        if (!d.on) return orig.call(this, camera, sc, geometry, material, object, group);
        // Only a real draw counts (the renderer's own call counter moved: an empty instance or range draws nothing).
        const before = gl.info.render.calls;
        const out = orig.call(this, camera, sc, geometry, material, object, group);
        const n = gl.info.render.calls - before;
        if (n > 0) {
          const e = d.map.get(object) ?? { main: 0, shadow: 0 };
          // Shadow passes hand renderBufferDirect no scene (WebGLShadowMap); the main pass always does.
          if (sc === null) e.shadow += n;
          else e.main += n;
          d.map.set(object, e);
        }
        return out;
      };
    }
    // Whole rendered frames, each counted on its own: from one animation frame to the next (the render loop runs
    // once in between). Several, so what moves from frame to frame shows as a range.
    const perFrame = [];
    await new Promise((r) => requestAnimationFrame(() => r()));
    for (let k = 0; k < nFrames; k++) {
      gl.__perfDraws.map = new Map();
      gl.__perfDraws.on = true;
      await new Promise((r) => requestAnimationFrame(() => r()));
      gl.__perfDraws.on = false;
      perFrame.push(gl.__perfDraws.map);
    }
    const shown = (o) => {
      for (let x = o; x; x = x.parent) if (!x.visible) return false;
      return true;
    };
    const rows = [];
    scene.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      const g = o.geometry;
      const n = (g.index ? g.index.count : g.attributes.position.count) / 3;
      const c = o.count ?? 1;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const prog = mats.map(matProg).join('+');
      for (const m of [o.customDepthMaterial, o.customDistanceMaterial]) if (m) matProg(m);
      const f = perFrame.map((m) => {
        const d = m.get(o);
        return d ? [d.main, d.shadow] : [0, 0];
      });
      // The bounding sphere the renderer culls with (an InstancedMesh keeps its own, computed once from its instances).
      const sphere = o.isInstancedMesh ? o.boundingSphere : g.boundingSphere;
      let bound = sphere ? `r${sphere.radius.toFixed(1)}@${sphere.center.x.toFixed(1)},${sphere.center.y.toFixed(1)},${sphere.center.z.toFixed(1)}` : 'r?';
      // Instances drawn at zero scale (a cleared plant, a covered flower): the bounding sphere may include them.
      if (o.isInstancedMesh) {
        const a = o.instanceMatrix.array;
        let zero = 0;
        for (let i = 0; i < o.count; i++) if (a[i * 16] === 0 && a[i * 16 + 5] === 0 && a[i * 16 + 10] === 0) zero++;
        if (zero) bound += ` zero${zero}`;
      }
      // Name boards are grouped by their piece's server id (new every run): one name for all of them.
      rows.push({ name: `${o.parent?.name ?? ''}/${o.name}`.replace(/^sign:[^/]*/, 'sign:*'), tris: Math.round(n * c), count: c, visible: shown(o), f, program: prog, bound });
    });
    const programs = (gl.info.programs ?? []).map((p) => `${[...(users.get(p) ?? ['(no mesh now)'])].sort().join(',')}${progKey(p)}`).sort();
    return { breakdown, meshes: rows, programs, frameCalls: gl.info.render.calls, frames: nFrames };
  }, nFrames);
}

/**
 * Brief PV rework (cycle 12 ruling): meshes whose draws legitimately move from frame to frame or run to run. The ONE
 * place they are listed, each with its reason; every other mesh is the static share and is compared exactly. Nothing
 * goes on this list without a diagnosis (README "Rendering cost", cycle 12 PV). `extra`: the documented allowance on
 * top of the range the reference runs' own frames showed.
 */
const DYNAMIC_MESHES = [
  { id: 'characters', match: (name) => name === '/character', extra: 1, why: "character bodies: the player's (a new guest gets a new look every run, so its triangles differ) and the walking shop keepers', whose bodies enter and leave the shadow box (a body's shadow draw 0 <-> 1: the documented allowance of 1)" },
  { id: 'life', match: (name) => name.startsWith('life/'), extra: 0, why: "the keepers' props and the island's ambient life move on server-timed routes (their bounding spheres move from frame to frame)" },
  { id: 'indoor-markers', match: (name) => name === 'activities-indoor/', extra: 0, why: 'the indoor activity markers are shown or hidden by server state (57-61 of 64 at zero scale from run to run)' },
];
const dynamicOf = (name) => DYNAMIC_MESHES.find((d) => d.match(name)) ?? null;
const span = (xs) => (Math.min(...xs) === Math.max(...xs) ? `${xs[0]}` : `${Math.min(...xs)}..${Math.max(...xs)}`);
/** A mesh row as one comparable string (visibility, draws per pass over the counted frames, program, size). */
const meshSig = (r) => `${r.visible ? 'shown' : 'hidden'} ${span(r.f.map((x) => x[0]))}+${span(r.f.map((x) => x[1]))} ${r.program} ${r.tris}t x${r.count}`;
/**
 * The tier view's state: the static share (every mesh not in DYNAMIC_MESHES: compared signature, calls per counted
 * frame) and the dynamic share (per class: calls per counted frame), plus bounding spheres and the dynamic meshes'
 * signatures for the diff only.
 */
function summarizeState(st) {
  if (!st?.meshes) return { programs: st?.programs ?? null, note: st?.note ?? 'no mesh state' };
  const meshes = {};
  const bounds = {};
  const dynamic = {};
  const staticCalls = Array(st.frames).fill(0);
  const dynCalls = Object.fromEntries(DYNAMIC_MESHES.map((d) => [d.id, Array(st.frames).fill(0)]));
  for (const r of st.meshes) {
    const d = dynamicOf(r.name);
    const target = d ? dynCalls[d.id] : staticCalls;
    r.f.forEach(([m, sh], k) => (target[k] += m + sh));
    if (d) (dynamic[r.name] ??= []).push(`${meshSig(r)} ${r.bound}`);
    else {
      (meshes[r.name] ??= []).push(meshSig(r));
      (bounds[r.name] ??= []).push(r.bound);
    }
  }
  for (const o of [meshes, bounds, dynamic]) for (const k of Object.keys(o)) o[k].sort();
  return {
    programs: st.programs,
    frames: st.frames,
    static: { calls: [Math.min(...staticCalls), Math.max(...staticCalls)] },
    dynamic: Object.fromEntries(Object.entries(dynCalls).map(([id, xs]) => [id, [Math.min(...xs), Math.max(...xs)]])),
    meshes,
    bounds,
    dynamicMeshes: dynamic,
  };
}
/** JSON with one line per array of strings (a mesh's signatures), so the tier reference stays short and diffable. */
const compactJson = (v) => JSON.stringify(v, null, 1).replace(/\[\n\s+("(?:[^"\\]|\\.)*"(?:,\n\s+"(?:[^"\\]|\\.)*")*)\n\s+\]/g, (_, body) => `[${body.replace(/,\n\s+/g, ', ')}]`);
/** Every difference between two states (programs, then meshes by name), as printable lines. */
function stateDiff(now, was) {
  const lines = [];
  const pa = new Set(now?.programs ?? []);
  const pb = new Set(was?.programs ?? []);
  for (const p of pb) if (!pa.has(p)) lines.push(`program gone: ${p}`);
  for (const p of pa) if (!pb.has(p)) lines.push(`program new: ${p}`);
  const a = now?.meshes ?? {};
  const b = was?.meshes ?? {};
  // Static meshes whose compared signature is the same but whose culling sphere or zero-scale count moved (info).
  for (const name of Object.keys(now?.bounds ?? {}).sort())
    if (JSON.stringify(now.bounds[name]) !== JSON.stringify(was?.bounds?.[name]) && JSON.stringify(a[name]) === JSON.stringify(b[name]))
      lines.push(`info (not compared) bounds of ${name}: was [${(was?.bounds?.[name] ?? []).join(' | ')}] → now [${now.bounds[name].join(' | ')}]`);
  for (const name of Object.keys({ ...(now?.dynamicMeshes ?? {}), ...(was?.dynamicMeshes ?? {}) }).sort())
    if (JSON.stringify(now?.dynamicMeshes?.[name]) !== JSON.stringify(was?.dynamicMeshes?.[name]))
      lines.push(`info (dynamic, ${dynamicOf(name)?.id}) ${name}: was [${(was?.dynamicMeshes?.[name] ?? []).join(' | ')}] → now [${(now?.dynamicMeshes?.[name] ?? []).join(' | ')}]`);
  for (const name of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
    const x = a[name] ?? [];
    const y = b[name] ?? [];
    if (JSON.stringify(x) === JSON.stringify(y)) continue;
    const gone = y.filter((s) => !x.includes(s));
    const added = x.filter((s) => !y.includes(s));
    lines.push(`mesh ${name}: ${gone.length ? `was [${gone.join(' | ')}]` : ''}${gone.length && added.length ? ' → ' : ''}${added.length ? `now [${added.join(' | ')}]` : ''}${!gone.length && !added.length ? `count ${y.length} → ${x.length}` : ''}`);
  }
  return lines;
}

/** Where the measuring player stands in every view: the spawn point the first measurement got before. */
const HOME = SPAWN_POINTS[1].position;

/**
 * The server hands out spawn points by join order (WorldRoom.joinCounter). Join and leave with protocol clients
 * until one gets the spawn point before HOME: the next join (the measuring browser) then spawns at HOME.
 *
 * The counter lives in the room instance, and an empty room is disposed: if the room emptied between the
 * last probe leaving and the browser joining (the warm-up page's 20 s reconnection grace was all that kept it
 * open), the browser joined a NEW room at counter 0 and spawned at SPAWN_POINTS[0] (-4.5, -0.6) instead of
 * HOME, a race lost in some runs. So a holder client (a seeder's profile again: no extra guest session
 * against the per-IP auth limit) joins first and stays until the browser has joined (`release()`, called
 * by the first view): the room cannot empty in between.
 */
async function alignSpawn(base) {
  const prev = SPAWN_POINTS[0].position;
  const holder = await builderClient(base, { name: 'Spawn holder', token: seedTokens[0] });
  try {
    for (let i = 0; i < SPAWN_POINTS.length * 2; i++) {
      const c = await builderClient(base, { name: `Probe ${i + 1}` });
      let me = null;
      for (let t = 0; t < 200 && !me; t++) {
        me = c.room.state?.players?.get(c.room.sessionId) ?? null;
        if (!me) await sleep(25);
      }
      const at = me ? { x: me.x, z: me.z } : null;
      await c.leave();
      if (at && Math.hypot(at.x - prev.x, at.z - prev.z) < 0.5) {
        let held = true;
        return { probes: i + 1, release: async () => held && ((held = false), await holder.leave()) };
      }
    }
  } catch (err) {
    await holder.leave();
    throw err;
  }
  await holder.leave();
  throw new Error('could not line up the spawn point');
}

async function measureView(ctx, view, expect, onJoined = async () => undefined) {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => consoleErrors.push(`${view.name} pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(`${view.name}: ${m.text()}`));
  try {
    await page.goto(`http://localhost:${VITE_PORT}/?${QUERY}${view.query}`);
    await page.waitForFunction(
      (n) => {
        const s = window.__ELSEWHERE__?.snapshot();
        return s?.connection === 'connected' && s.local?.ready && s.build?.synced && s.build.count >= n && s.buildRender && s.buildRender.instances > 0;
      },
      expect,
      { timeout: 240_000, polling: 250 },
    );
    await onJoined();
    // Alone in the room: the previous view's player stays for the reconnection grace (and would be drawn).
    await page.waitForFunction(() => window.__ELSEWHERE__.snapshot().players.length === 1, null, { timeout: 120_000, polling: 500 });
    // Settle: camera ease, fades, shadow maps, first-use shader compiles.
    await frames(page, 8);
    await sleep(2000);
    // Brief PV: then until the world says it is settled (season look applied, nothing compiling or changing).
    const settle = await waitSettled(page, { phase: PHASE || 'summer', tier: TIER || null });
    record(`view ${view.name}: the world reported itself settled`, settle.settled, `${settle.settled ? 'after' : 'not within'} ${(settle.ms / 1000).toFixed(1)} s; ${JSON.stringify(settle.state)}; changes: ${settle.changes.join('; ')}`);
    const samples = [];
    for (let i = 0; i < 6; i++) {
      await frames(page, 2);
      samples.push(await page.evaluate(() => {
        const s = window.__ELSEWHERE__.snapshot();
        // Where two fixed world points land on screen: the same numbers in two runs mean the same view.
        const q = (x, z) => {
          const p = window.__ELSEWHERE__.query('worldToScreen', x, z, 0);
          return p ? [Math.round(p.x), Math.round(p.y)] : null;
        };
        const info = window.__ELSEWHERE_WORLD__?.info?.() ?? null;
        const programs = info?.programs ?? null;
        // The frame is drawn from the dev camera (`&cam=`) when one is set, else from the player rig's.
        const dev = window.__ELSEWHERE_WORLD__?.overrides?.cam ?? null;
        const focus = dev ? { x: dev.x, z: dev.z } : (s.camera?.focus ?? null);
        return { buildRender: s.buildRender, frame: s.frame, local: s.local, camera: s.camera, focus, pieces: s.build.count, players: s.players.length, probe: [q(0, 0), q(20, 20)], programs, gfx: s.gfx ?? null, info };
      }));
    }
    const last = samples.at(-1);
    const br = last.buildRender;
    const state = TIER_MODE ? await sceneState(page) : null;
    const nature = await natureState(page);
    return {
      pieces: last.pieces,
      local: { x: Math.round(last.local.x * 100) / 100, z: Math.round(last.local.z * 100) / 100 },
      // Cycle 11 (R5): where the camera looked (its focus on the ground), to tell two runs' views apart.
      focus: last.focus ? { x: Math.round(last.focus.x * 100) / 100, z: Math.round(last.focus.z * 100) / 100 } : null,
      players: last.players,
      screenProbe: last.probe,
      build: {
        groups: br.groups,
        meshes: br.meshes ?? null,
        chunkSize: br.chunkSize ?? null,
        all: { drawCalls: br.drawCalls, triangles: br.triangles, instances: br.instances },
        visible: { drawCalls: median(samples.map((s) => s.buildRender.visible.drawCalls)), triangles: median(samples.map((s) => s.buildRender.visible.triangles)), pieces: median(samples.map((s) => s.buildRender.visible.pieces)) },
      },
      frame: {
        calls: median(samples.map((s) => s.buildRender.frame.calls)),
        triangles: median(samples.map((s) => s.buildRender.frame.triangles)),
        callsRange: [Math.min(...samples.map((s) => s.buildRender.frame.calls)), Math.max(...samples.map((s) => s.buildRender.frame.calls))],
        // The build layer's own draw calls in that frame, counted by the renderer's per-object hooks.
        build: { main: median(samples.map((s) => s.buildRender.passes?.main ?? NaN)), shadow: median(samples.map((s) => s.buildRender.passes?.shadow ?? NaN)) },
      },
      meter: last.frame ?? null,
      // Brief WS: compiled programs at the end of the view (the phone fault is about these) and the tier state.
      programs: last.programs,
      gfx: last.gfx,
      // Cycle 10 QA (diagnostics only, never compared): the renderer's own state at the last sample (shadow map,
      // quality level, pixel ratio, geometries, textures) and the heaviest meshes, to tell two runs' scenes apart.
      info: last.info,
      // Brief PV: the tier runs keep the full list (`breakdown(Infinity)`); the default reference keeps its 40.
      breakdown: state ? state.breakdown : await page.evaluate(() => window.__ELSEWHERE_WORLD__?.breakdown?.(40) ?? null).catch(() => null),
      settle: { settled: settle.settled, ms: settle.ms, changes: settle.changes },
      // Brief PV: which state Nature was built in (A: after the join's cleared set; B: before it). See natureState().
      nature,
      // Brief PV: the full state (every mesh's visibility, draws and program; the program list) for the tier reference.
      ...(state ? { state: summarizeState(state) } : {}),
    };
  } finally {
    await page.close();
    // The room keeps a closed page's player for the reconnection grace; the next view must not draw it.
    // Leaving also saves the profile's position, so the next page of this profile resumes right there.
    await sleep((CONFIG.network.reconnectGraceSeconds + 3) * 1000);
  }
}

/** Where a view looked, for its printed line. */
function where(m) {
  const f = m.focus ? `(${m.focus.x.toFixed(2)}, ${m.focus.z.toFixed(2)})` : '(none)';
  return `camera focus ${f}, player (${m.local.x.toFixed(2)}, ${m.local.z.toFixed(2)})`;
}

/** Per mesh (`breakdown()` rows: parent/name, triangles): this run against the reference's, largest change first. */
function breakdownDiff(now, was) {
  if (!Array.isArray(now)) return ['breakdown(): none recorded in this run'];
  const sum = (rows) => {
    const out = new Map();
    for (const r of rows ?? []) out.set(r.name, (out.get(r.name) ?? 0) + r.tris);
    return out;
  };
  if (!Array.isArray(was)) return ['breakdown() diff: the reference has no breakdown; this run\'s heaviest meshes:', ...now.slice(0, 15).map((r) => `${r.name}: ${r.tris} tris × ${r.count}`)];
  const [a, b] = [sum(now), sum(was)];
  const rows = [...new Set([...a.keys(), ...b.keys()])]
    .map((name) => ({ name, now: a.get(name) ?? 0, was: b.get(name) ?? 0 }))
    .filter((r) => r.now !== r.was)
    .sort((x, y) => Math.abs(y.now - y.was) - Math.abs(x.now - x.was));
  return [`breakdown() diff against the reference (${rows.length} mesh group(s) differ; the 25 largest):`, ...rows.slice(0, 25).map((r) => `${r.name}: ${r.was} → ${r.now} tris`)];
}

function readReference() {
  try {
    return { from: `git HEAD:${REF_REL}`, data: JSON.parse(execFileSync('git', ['show', `HEAD:${REF_REL}`], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString()) };
  } catch {
    /* not committed (or not a git checkout) */
  }
  const f = path.join(ROOT, REF_REL);
  if (existsSync(f)) return { from: REF_REL, data: JSON.parse(readFileSync(f, 'utf8')) };
  return null;
}

// ---------------------------------------------------------------------------
// Brief PV: the tier reference (docs/perf/baseline-tiers.json), keyed by tier and phase.
// ---------------------------------------------------------------------------
const RUN_LOAD = { start: os.loadavg()[0] };
const tierView = (m) => ({ programs: m.programs, calls: m.frame.calls, callsRange: m.frame.callsRange, focus: m.focus, local: m.local, nature: m.nature ?? null, state: m.state ?? null });
const natureLabel = (n) => (n ? `nature state ${n.state} (${n.meshes} meshes, ${n.zeroMeshes} with zero-scale instances, ${n.emptyMeshes} wholly zero)` : 'nature state unknown');
function readTiers(file = TIERS_FILE) {
  const f = path.resolve(ROOT, file);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
}
function headCommit() {
  try {
    const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    const dirty = execFileSync('git', ['status', '--porcelain', '--', 'client', 'shared', 'server', 'scripts'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    return dirty ? `${head}+dirty` : head;
  } catch {
    return 'unknown';
  }
}
const fmtRange = ([lo, hi]) => (lo === hi ? `${lo}` : `${lo}..${hi}`);
/** One view's static and dynamic shares as a line (this run, and the reference's when given). */
function shares(a, b) {
  const st = a?.state;
  if (!st?.static) return 'no mesh state';
  const ref = b?.state;
  const dyn = DYNAMIC_MESHES.map((d) => `${d.id} ${fmtRange(st.dynamic[d.id])}${ref?.dynamic ? ` (reference ${fmtRange(ref.dynamic[d.id])}${d.extra ? ` ±${d.extra}` : ''})` : ''}`).join(', ');
  return `static share ${fmtRange(st.static.calls)}${ref?.static ? ` (reference ${fmtRange(ref.static.calls)})` : ''}; dynamic ${dyn}; whole frame ${a.calls}${b ? ` (reference ${b.calls})` : ''}`;
}
/**
 * Why one view differs from a reference view, or null. Exact: the program count, the nature state, the static share
 * (one value in every counted frame, equal to the reference's) and every static mesh's signature (visibility, draws
 * per pass, program, size). The dynamic share of each DYNAMIC_MESHES class must stay within the range the reference's
 * own frames showed, plus that class's documented `extra`.
 */
function viewProblems(a, b) {
  const out = [];
  if (a.programs !== b.programs) out.push(`programs ${a.programs} (reference ${b.programs})`);
  if ((a.nature?.state ?? null) !== (b.nature?.state ?? null)) out.push(`${natureLabel(a.nature)}, reference ${natureLabel(b.nature)}`);
  const s = a.state;
  const r = b.state;
  if (!s?.static || !r?.static) {
    out.push('no static / dynamic shares to compare (an older reference or no three.js hook)');
    return out;
  }
  if (s.static.calls[0] !== s.static.calls[1] || s.static.calls[0] !== r.static.calls[0] || r.static.calls[0] !== r.static.calls[1]) out.push(`static share ${fmtRange(s.static.calls)} (reference ${fmtRange(r.static.calls)})`);
  const names = [...new Set([...Object.keys(s.meshes), ...Object.keys(r.meshes)])].filter((n) => JSON.stringify(s.meshes[n]) !== JSON.stringify(r.meshes[n]));
  if (names.length) out.push(`${names.length} static mesh name(s) differ (${names.slice(0, 4).join(', ')}${names.length > 4 ? ', …' : ''})`);
  for (const d of DYNAMIC_MESHES) {
    const [lo, hi] = s.dynamic[d.id];
    const [rlo, rhi] = r.dynamic[d.id];
    if (lo < rlo - d.extra || hi > rhi + d.extra) out.push(`dynamic ${d.id} ${fmtRange([lo, hi])} outside the reference's ${fmtRange([rlo, rhi])}${d.extra ? ` ±${d.extra}` : ''}`);
  }
  return out;
}
/** The differences between two runs' views with the full mesh diff, as lines (empty: they match). */
function tierDiff(now, was) {
  const lines = [];
  for (const name of TIER_VIEW_NAMES) {
    const a = now[name];
    const b = was[name];
    if (!a && !b) continue;
    if (!a || !b) {
      lines.push(`${name}: ${a ? 'not in the reference' : 'not measured'}`);
      continue;
    }
    const p = viewProblems(a, b);
    if (!p.length) continue;
    lines.push(`${name}: a different state${a.nature?.state === 'B' ? ' (state B)' : ''}: ${p.join('; ')}; ${shares(a, b)}`);
    const d = stateDiff(a.state, b.state);
    lines.push(`${name}: full mesh diff, ${d.length} line(s) by mesh name, visibility, draws and program (static meshes compared; "info" lines are not):`, ...d.map((l) => `  ${l}`));
  }
  return lines;
}
/** The reference's dynamic ranges: the union of the runs' own frames. */
function unionDynamic(runs, name) {
  return Object.fromEntries(DYNAMIC_MESHES.map((d) => [d.id, [Math.min(...runs.map((h) => h.views[name].state.dynamic[d.id][0])), Math.max(...runs.map((h) => h.views[name].state.dynamic[d.id][1]))]]));
}
function tierReference(views, result) {
  const phase = PHASE || 'summer';
  const now = Object.fromEntries(TIER_VIEW_NAMES.filter((n) => views[n]).map((n) => [n, tierView(views[n])]));
  RUN_LOAD.end = os.loadavg()[0];
  const loads = `load ${RUN_LOAD.start.toFixed(2)} at the start, ${RUN_LOAD.end.toFixed(2)} at the end`;
  result.setup.load = { start: RUN_LOAD.start, end: RUN_LOAD.end };
  if (COMPARE_TIERS) {
    const ref = readTiers()?.tiers?.[TIER]?.[phase] ?? null;
    if (!ref) record(`tier reference for ${TIER} at ${phase}`, false, `none in ${TIERS_FILE} (record it with --write-tiers)`);
    else {
      for (const name of TIER_VIEW_NAMES) {
        const diff = tierDiff({ [name]: now[name] }, { [name]: ref.views?.[name] });
        record(`${name}: matches the tier reference (${TIER}, ${phase})`, diff.length === 0, diff.length === 0 ? `${now[name].programs} programs; ${shares(now[name], ref.views[name])}; ${natureLabel(now[name].nature)}; ${loads}` : `${diff[0]}; ${loads}`);
        for (const line of diff.slice(1)) log(line);
      }
    }
  }
  if (WRITE_TIERS) {
    // Every --write-tiers run is kept (per tier and phase, per tree); the file is written only when the last three
    // runs of this tree passed, had every view in state A and are identical on the static share (programs, static
    // calls, every static mesh's signature, the program lists). The dynamic ranges stored are the three runs' union.
    const commit = headCommit();
    const histFile = path.join(ROOT, 'e2e-results', `perf-tiers-history-${TIER}-${phase}.json`);
    const hist = existsSync(histFile) ? JSON.parse(readFileSync(histFile, 'utf8')) : [];
    const okSoFar = checks.every((c) => c.ok);
    hist.push({ at: result.measuredAt, commit, ok: okSoFar, load: result.setup.load, views: now });
    mkdirSync(path.dirname(histFile), { recursive: true });
    writeFileSync(histFile, `${JSON.stringify(hist, null, 1)}\n`);
    const last3 = hist.filter((h) => h.commit === commit && h.views?.default?.state?.static).slice(-3);
    const progs = (h) => TIER_VIEW_NAMES.map((n) => JSON.stringify(h.views[n]?.state?.programs ?? null)).join();
    const staticSame = (x, y) =>
      progs(x) === progs(y) &&
      TIER_VIEW_NAMES.every((n) => {
        const a = x.views[n];
        const b = y.views[n];
        return a.programs === b.programs && JSON.stringify(a.state.static) === JSON.stringify(b.state.static) && a.state.static.calls[0] === a.state.static.calls[1] && JSON.stringify(a.state.meshes) === JSON.stringify(b.state.meshes);
      });
    const dirty = commit.endsWith('+dirty') || commit === 'unknown';
    // Cycle 12 ruling: the reference is state A (the usual state); a run with a view in state B never counts.
    const allA = (h) => TIER_VIEW_NAMES.every((n) => h.views[n]?.nature?.state === 'A');
    const identical = last3.length === 3 && last3.every((h) => h.ok && allA(h)) && staticSame(last3[1], last3[0]) && staticSame(last3[2], last3[0]);
    if (identical && !dirty) {
      const file = readTiers(TIERS_REL) ?? { tiers: {} };
      file.note =
        'Brief PV (cycle 12): per tier and phase, the views default, town_square and garden (headless Chromium, SwiftShader, 1440x900, the 2,000-piece mix), all in nature state A (Nature built after the join\'s cleared set; a view with no zero-scale nature instance is state B and fails). `--compare-tiers` compares exactly the program count and the static share: every mesh not in the script\'s DYNAMIC_MESHES list (`state.meshes`: shown/hidden, draws per pass over the counted frames, program, size) and its calls per frame (`state.static.calls`); each DYNAMIC_MESHES class (`state.dynamic`) must stay within the range of these runs\' own frames plus its documented allowance. `calls` (the whole frame, median of 6 samples), `bounds`, `dynamicMeshes` and the program list are kept for the diff only. Written by `--write-tiers` from three consecutive runs of one commit identical on the static share.';
      file.tiers[TIER] ??= {};
      const views3 = Object.fromEntries(TIER_VIEW_NAMES.map((n) => [n, { ...now[n], state: { ...now[n].state, dynamic: unionDynamic(last3, n) }, callsSeen: [...new Set(last3.map((h) => h.views[n].calls))].sort((p, q) => p - q) }]));
      file.tiers[TIER][phase] = { recordedAt: result.measuredAt, commit, runs: last3.map((h) => ({ at: h.at, load: h.load })), views: views3 };
      writeFileSync(path.join(ROOT, TIERS_REL), `${compactJson(file)}\n`);
      record(`tier reference written (${TIER}, ${phase})`, true, `three runs of ${commit} identical on the static share: ${TIER_VIEW_NAMES.map((n) => `${n} ${now[n].programs} programs, ${shares(views3[n])}`).join('; ')}; ${loads}`);
    } else {
      const why = dirty
        ? 'the tree has uncommitted changes under client, shared, server or scripts (or no git)'
        : last3.length < 3
          ? `${last3.length} of 3 runs of ${commit} so far`
          : !last3.every((h) => h.ok)
            ? 'one of the last three runs failed a check'
            : !last3.every(allA)
              ? `one of the last three runs had a view in state B (${last3.map((h) => TIER_VIEW_NAMES.map((n) => h.views[n]?.nature?.state ?? '?').join('')).join(', ')})`
              : 'the last three runs differ on the static share';
      // Refuses: a run short of three is not a failure, everything else is.
      record(`tier reference not written yet (${TIER}, ${phase})`, !dirty && last3.length < 3 && okSoFar, `${why}; ${loads}`);
      if (last3.length === 3) for (const [i, h] of last3.entries()) if (i) for (const line of tierDiff(h.views, last3[0].views)) log(`run ${i + 1} vs run 1: ${line}`);
    }
  }
}

// ---------------------------------------------------------------------------
let browser = null;
let exitCode = 1;
try {
  const ref = COMPARE ? readReference() : null;
  log(`data dir ${DATA_DIR}; server :${SERVER_PORT}, vite :${VITE_PORT}; reference ${ref ? ref.from : 'none'}`);
  await startServer();
  await startVite();
  const base = `http://localhost:${SERVER_PORT}`;
  const seeding = await seed(base);
  const placed = (await (await fetch(`${base}/api/health`)).json().catch(() => ({}))).pieces ?? null;
  log('seeding:', JSON.stringify({ ...seeding, placed }));

  const { chromium } = await loadPlaywright();
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  // Warm-up load: Vite's first dependency optimisation may reload the page once; not measured.
  {
    const ctx = await browser.newContext({ viewport: { width: 800, height: 600 } });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${VITE_PORT}/?${QUERY}&cam=-62,-74,30`);
    await page.waitForFunction(() => window.__ELSEWHERE__?.snapshot()?.connection === 'connected', null, { timeout: 240_000, polling: 250 });
    await sleep(3000);
    await ctx.close();
  }
  const expect = seeding.planned - Object.values(seeding.refused).reduce((a, b) => a + b, 0);
  record('seeded the piece mix through the real server path', expect >= N * 0.98, `${expect} of ${seeding.planned} planned placed in ${seeding.ms} ms; refused ${JSON.stringify(seeding.refused)}`);

  // One profile for every view (it resumes where it stood), starting at HOME.
  const { probes, release } = await alignSpawn(base);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(MEDIUM);
  if (TIER_SCRIPT) await ctx.addInitScript(TIER_SCRIPT);
  // Brief PV: every run reads the nature state (A / B) through the three.js hook; reading changes nothing drawn.
  await ctx.addInitScript(THREE_HOOK);
  const views = {};
  for (const v of VIEWS) {
    const t0 = Date.now();
    views[v.name] = await measureView(ctx, v, expect, release);
    const m = views[v.name];
    record(`view ${v.name} measured`, m.pieces >= expect, `${Math.round((Date.now() - t0) / 1000)} s; ${natureLabel(m.nature)}; ${where(m)}; pieces ${m.pieces}; build all ${m.build.all.drawCalls} calls / ${m.build.all.triangles} tris; visible ${m.build.visible.drawCalls} calls / ${m.build.visible.triangles} tris / ${m.build.visible.pieces} pieces; frame ${m.frame.calls} calls (${m.frame.callsRange.join('-')}; build ${m.frame.build.main} + ${m.frame.build.shadow} shadow) / ${m.frame.triangles} tris`);
  }
  await release();
  await ctx.close();
  const away = Object.entries(views).filter(([, m]) => Math.hypot(m.local.x - HOME.x, m.local.z - HOME.z) > 0.3);
  record('the player stood at the same spawn point in every view', away.length === 0, `(${HOME.x.toFixed(2)}, ${HOME.z.toFixed(2)}) after ${probes} probe join(s)${away.length ? `; elsewhere in ${away.map(([n, m]) => `${n} (${m.local.x}, ${m.local.z})`).join(', ')}` : ''}`);
  if (views.corner) record('corner view shows no pieces', views.corner.build.visible.pieces === 0, `${views.corner.build.visible.pieces} pieces in view`);
  const busiest = Object.entries(views).sort((a, b) => b[1].build.visible.pieces - a[1].build.visible.pieces)[0][0];
  const result = {
    measuredAt: new Date().toISOString(),
    setup: { client: 'dev (tsx server + Vite)', viewport: '1440x900', quality: 'medium', time: 0.5, renderer: 'headless Chromium, software WebGL (SwiftShader)', pieces: Object.values(views)[0].pieces, seeding, ...(MEASURE_FLAGS ? { label: LABEL, festive: FESTIVE || 'off', weather: WEATHER || null, cover: COVER || null, tier: TIER || 'auto', phase: PHASE || 'summer', winterBeds: WINTER_BEDS || null } : {}) },
    note: 'Counts are what is compared; frame times on a software renderer say nothing about real devices.',
    busiest,
    views,
  };

  let regressed = false;
  // Cycle 11 (R5): the default view must look where the reference looked, or nothing below compares like for like.
  if (views.default && !DIAG) {
    const vref = (ref ?? readReference())?.data?.views?.default ?? null;
    const m = views.default;
    const player = Math.hypot(m.local.x - HOME.x, m.local.z - HOME.z);
    const refFocus = vref?.focus ?? null;
    const cam = refFocus && m.focus ? Math.hypot(m.focus.x - refFocus.x, m.focus.z - refFocus.z) : null;
    if (!refFocus) log('note: the reference has no camera focus (an older file): the camera part of the default-view check is skipped');
    const same = player <= 0.3 && (!refFocus || (cam !== null && cam <= 1));
    const fmt = (q) => (q ? `(${q.x.toFixed(2)}, ${q.z.toFixed(2)})` : '(none)');
    record(
      'default view looks where the reference looked',
      same,
      same
        ? `camera at ${fmt(m.focus)}${refFocus ? ` (${cam.toFixed(2)} m from the reference's ${fmt(refFocus)})` : ''}, player at ${fmt(m.local)} (${player.toFixed(2)} m from HOME)`
        : `a different view: camera at ${fmt(m.focus)}, player at ${fmt(m.local)}, reference ${fmt(refFocus)} (player ${player.toFixed(2)} m from HOME ${fmt(HOME)}${cam !== null ? `, camera ${cam.toFixed(2)} m off` : ''})`,
    );
    if (!same) {
      regressed = true;
      for (const line of breakdownDiff(m.breakdown, vref?.breakdown)) log(`  ${line}`);
    }
  }
  if (ref) {
    for (const [name, m] of Object.entries(views)) {
      const r = ref.data.views?.[name];
      if (!r) continue;
      // Whole-frame calls with the world's share held at the reference's: the keepers walk server-timed
      // routes in and out of the view and the shadow box (±70 calls in the Town Square between identical
      // runs), which says nothing about this code. The build layer's share is exact.
      const buildNow = m.frame.build.main + m.frame.build.shadow;
      const buildWas = r.frame.build.main + r.frame.build.shadow;
      const tri = { now: m.build.visible.triangles, was: r.build.visible.triangles };
      const calls = { now: r.frame.calls - buildWas + buildNow, was: r.frame.calls };
      const okTri = tri.now <= tri.was * 1.1;
      const okCalls = calls.now <= calls.was * 1.1;
      regressed ||= !okTri || !okCalls;
      record(`${name}: within 10% of the reference`, okTri && okCalls, `visible build triangles ${tri.now} vs ${tri.was}; whole-frame calls ${calls.now} vs ${calls.was} (build share ${buildNow} vs ${buildWas}; measured whole frame ${m.frame.calls})`);
    }
  }
  record('zero console errors', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' | '));
  if (TIER_MODE) tierReference(views, result);
  if (!regressed || FORCE_WRITE) {
    mkdirSync(path.dirname(OUT), { recursive: true });
    writeFileSync(OUT, `${JSON.stringify(result, null, 2)}\n`);
    log(`wrote ${path.relative(ROOT, OUT)}`);
  } else {
    const side = path.join(ROOT, 'e2e-results', 'perf-baseline.latest.json');
    mkdirSync(path.dirname(side), { recursive: true });
    writeFileSync(side, `${JSON.stringify(result, null, 2)}\n`);
    log(`regressed: reference kept; this run written to ${path.relative(ROOT, side)}`);
  }
  exitCode = checks.every((c) => c.ok) ? 0 : 1;
} catch (err) {
  console.error('[perf] error:', err);
  record('run completed', false, String(err?.message ?? err));
  exitCode = 1;
} finally {
  await browser?.close().catch(() => undefined);
  killAll();
}
process.exit(exitCode);
