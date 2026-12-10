#!/usr/bin/env node
/**
 * Every browser suite, one after another, with one summary.
 *
 *   npm run build && npm run e2e:all
 *   node scripts/e2e-all.mjs [--only build,build2] [--repeat N] [--with-player] [--with-ui]
 *   node scripts/e2e-all.mjs --affected <base> [--list]      (the merge gate; README Testing)
 *
 * Runs the production-server suites in SUITES order (each spawns its own server through
 * scripts/lib/server.mjs on its own default port, with a fresh temp data dir), one after another
 * by default (`--jobs N` runs N at a time; see README Testing for the measured trade-off).
 * Every suite launches Chromium through scripts/lib/gfx.mjs: the low-cost render profile
 * (`?gfx=test`) unless E2E_GFX=full, and one browser process per client unless E2E_BROWSERS=shared.
 * Each suite's output streams through unchanged and is also saved to
 * e2e-results/<suite>[.runN].log; each writes its result file ($E2E_RESULT) to
 * e2e-results/<suite>[.runN].json. At the end: a table (suite, checks passed/total, time),
 * the total wall-clock, and e2e-results/summary.json. Exit code 1 if anything failed,
 * 2 if the build is missing or older than the sources (run `npm run build`).
 *
 * Flags:
 *   --only a,b      run only these suites (names as in the table: acceptance, build, …)
 *   --repeat N      run the whole list N times (a pass needs every run green)
 *   --jobs N        run up to N suites at a time (default 1); output lines keep each suite's
 *                   own [prefix], the per-suite logs are unaffected
 *   --with-player   also run e2e-player (its own tsx server + Vite dev client)
 *   --with-ui       also run e2e-ui against $E2E_URL (an already running server; needs E2E_ADMIN_TOKEN)
 *   --affected B    the merge gate (cycle 11, R4): only the suites the change since B can reach, plus the smoke
 *                   set (acceptance, phone, update, seats). Changed paths = `git diff --name-only B...HEAD` ∪ the
 *                   working tree's diff ∪ untracked files, read against scripts/lib/suiteMap.mjs. Fails closed:
 *                   an unknown or missing B, any git error, a path no glob matches or a path on the always-full
 *                   list runs EVERY suite (the reason is printed). Prints each skipped suite and why. Not with
 *                   --only. `--jobs 1` unless given. A deploy candidate still needs a full pass (no --affected).
 *   --list          print the suite list and exit (with --affected: the gate's list, its reasons and the skips)
 *
 * Screenshots: suites that write to docs/screenshots/ by default (acceptance, combined, phone, camera)
 * write to e2e-results/shots/<suite>/ instead under this runner, so a run does not churn
 * the committed images; set ACCEPT_SHOTS / COMB_SHOTS / PHONE_SHOTS / CAMERA_SHOTS yourself to override. Every other
 * suite env var (ports, data dirs, *_VERBOSE) passes through.
 *
 * Every run first checks that each SUITES name has an entry in scripts/lib/suiteMap.mjs and the other way round
 * (exit 2 otherwise): a new suite is one SUITES line here plus one SUITE_MAP entry there.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fmtMs, formatSummary, mergeSummary, summaryRow } from './lib/report.mjs';
import { affectedSuites, mapProblems } from './lib/suiteMap.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'e2e-results');

/** The production-server suites, in run order, plus the opt-in ones. Default ports must all differ. */
const SUITES = [
  { name: 'acceptance', script: 'scripts/e2e-acceptance.mjs', port: ['ACCEPT_PORT', 2620], shots: 'ACCEPT_SHOTS' },
  { name: 'interiors', script: 'scripts/e2e-interiors.mjs', port: ['INT_PORT', 2631] },
  { name: 'activities', script: 'scripts/e2e-activities.mjs', port: ['ACT_PORT', 2633] },
  { name: 'build', script: 'scripts/e2e-build.mjs', port: ['BUILD_PORT', 2634] },
  { name: 'build2', script: 'scripts/e2e-build2.mjs', port: ['BUILD2_PORT', 2635] },
  { name: 'roofs', script: 'scripts/e2e-roofs.mjs', port: ['ROOFS_PORT', 2674], ifExists: true },
  { name: 'combined', script: 'scripts/e2e-combined.mjs', port: ['COMB_PORT', 2636], shots: 'COMB_SHOTS' },
  { name: 'built-interiors', script: 'scripts/e2e-built-interiors.mjs', port: ['BINT_PORT', 2641], ifExists: true },
  { name: 'phone', script: 'scripts/e2e-phone.mjs', port: ['PHONE_PORT', 2642], shots: 'PHONE_SHOTS', ifExists: true },
  { name: 'camera', script: 'scripts/e2e-camera.mjs', port: ['CAMERA_PORT', 2644], shots: 'CAMERA_SHOTS', ifExists: true },
  { name: 'homes', script: 'scripts/e2e-homes.mjs', port: ['HOMES_PORT', 2671], shots: 'HOMES_SHOTS', ifExists: true },
  { name: 'posthouse', script: 'scripts/e2e-posthouse.mjs', port: ['POSTHOUSE_PORT', 2675], ifExists: true },
  { name: 'terrain', script: 'scripts/e2e-terrain.mjs', port: ['TERRAIN_PORT', 2676], shots: 'TERRAIN_SHOTS', ifExists: true },
  { name: 'drag', script: 'scripts/e2e-drag.mjs', port: ['DRAG_PORT', 2677], shots: 'DRAG_SHOTS', ifExists: true },
  { name: 'homedoor', script: 'scripts/e2e-homedoor.mjs', port: ['HOMEDOOR_PORT', 2678], ifExists: true },
  { name: 'meadow', script: 'scripts/e2e-meadow.mjs', port: ['MEADOW_PORT', 2691], ifExists: true },
  { name: 'roomdrag', script: 'scripts/e2e-roomdrag.mjs', port: ['ROOMDRAG_PORT', 2693], shots: 'ROOMDRAG_SHOTS', ifExists: true },
  { name: 'helpers', script: 'scripts/e2e-helpers.mjs', port: ['HELPERS_PORT', 2692], ifExists: true },
  { name: 'meadow2', script: 'scripts/e2e-meadow2.mjs', port: ['MEADOW2_PORT', 2694], ifExists: true },
  { name: 'helpers2', script: 'scripts/e2e-helpers2.mjs', port: ['HELPERS2_PORT', 2695], ifExists: true },
  { name: 'glaze', script: 'scripts/e2e-glaze.mjs', port: ['GLAZE_PORT', 2696], ifExists: true },
  { name: 'stairs', script: 'scripts/e2e-stairs.mjs', port: ['STAIRS_PORT', 2697], shots: 'STAIRS_SHOTS', ifExists: true },
  { name: 'ladder', script: 'scripts/e2e-ladder.mjs', port: ['LADDER_PORT', 2699], shots: 'LADDER_SHOTS', ifExists: true },
  { name: 'upstairs', script: 'scripts/e2e-upstairs.mjs', port: ['UPSTAIRS_PORT', 2698], shots: 'UPSTAIRS_SHOTS', ifExists: true },
  { name: 'jump', script: 'scripts/e2e-jump.mjs', port: ['JUMP_PORT', 2700], shots: 'JUMP_SHOTS', ifExists: true },
  { name: 'blank', script: 'scripts/e2e-blank.mjs', port: ['BLANK_PORT', 2702], shots: 'BLANK_SHOTS', ifExists: true },
  { name: 'menu', script: 'scripts/e2e-menu.mjs', port: ['MENU_PORT', 2701], shots: 'MENU_SHOTS', ifExists: true },
  { name: 'weather', script: 'scripts/e2e-weather.mjs', port: ['WEATHER_PORT', 2703], ifExists: true },
  { name: 'snow', script: 'scripts/e2e-snow.mjs', port: ['SNOW_PORT', 2704], shots: 'SNOW_SHOTS', ifExists: true },
  { name: 'winterlights', script: 'scripts/e2e-winterlights.mjs', port: ['WINTERLIGHTS_PORT', 2705], shots: 'WINTERLIGHTS_SHOTS', ifExists: true },
  { name: 'festive-build', script: 'scripts/e2e-festive-build.mjs', port: ['FESTIVE_BUILD_PORT', 2706], shots: 'FESTIVE_BUILD_SHOTS', ifExists: true },
  { name: 'resync', script: 'scripts/e2e-resync.mjs', port: ['RESYNC_PORT', 2714], ifExists: true },
  { name: 'moderate', script: 'scripts/e2e-moderate.mjs', port: ['MODERATE_PORT', 2709], shots: 'MODERATE_SHOTS', ifExists: true },
  { name: 'jumpbutton', script: 'scripts/e2e-jumpbutton.mjs', port: ['JUMPBUTTON_PORT', 2715], shots: 'JUMPBUTTON_SHOTS', ifExists: true },
  { name: 'readings', script: 'scripts/e2e-readings.mjs', port: ['READINGS_PORT', 2710], shots: 'READINGS_SHOTS', ifExists: true },
  { name: 'gatherings', script: 'scripts/e2e-gatherings.mjs', port: ['GATHERINGS_PORT', 2711], shots: 'GATHERINGS_SHOTS', ifExists: true },
  { name: 'arrival', script: 'scripts/e2e-arrival.mjs', port: ['ARRIVAL_PORT', 2712], shots: 'ARRIVAL_SHOTS', ifExists: true },
  { name: 'leftovers', script: 'scripts/e2e-leftovers.mjs', port: ['LEFTOVERS_PORT', 2708], shots: 'LEFTOVERS_SHOTS', ifExists: true },
  { name: 'seasons', script: 'scripts/e2e-seasons.mjs', port: ['SEASONS_PORT', 2718], shots: 'SEASONS_SHOTS', ifExists: true },
  { name: 'rain', script: 'scripts/e2e-rain.mjs', port: ['RAIN_PORT', 2719], shots: 'RAIN_SHOTS', ifExists: true },
  { name: 'update', script: 'scripts/e2e-update.mjs', port: ['UPDATE_PORT', 2716], shots: 'UPDATE_SHOTS', ifExists: true },
  { name: 'takedown', script: 'scripts/e2e-takedown.mjs', port: ['TAKEDOWN_PORT', 2717], shots: 'TAKEDOWN_SHOTS', ifExists: true },
  { name: 'disk', script: 'scripts/e2e-disk.mjs', port: ['DISK_PORT', 2720], ifExists: true },
  // No `shots` key: SEASONLOOK_SHOTS switches that suite to a screenshot-only run (checks skipped, about an hour of
  // waiting for in-game noons), so setting it here made every e2e:all pass report seasonlook as 0/0 (cycle 10 QA).
  { name: 'seasonlook', script: 'scripts/e2e-seasonlook.mjs', port: ['SEASONLOOK_PORT', 2722], ifExists: true },
  { name: 'seedhouse', script: 'scripts/e2e-seedhouse.mjs', port: ['SEEDHOUSE_PORT', 2723], shots: 'SEEDHOUSE_SHOTS', ifExists: true },
  { name: 'seats', script: 'scripts/e2e-seats.mjs', port: ['SEATS_PORT', 2725], ifExists: true },
  { name: 'memory', script: 'scripts/e2e-memory.mjs', port: ['MEMORY_PORT', 2726], ifExists: true },
  { name: 'gardenlook', script: 'scripts/e2e-gardenlook.mjs', port: ['GARDENLOOK_PORT', 2762], shots: 'GARDENLOOK_SHOTS', ifExists: true },
  { name: 'springgarden', script: 'scripts/e2e-springgarden.mjs', port: ['SPRINGGARDEN_PORT', 2761], ifExists: true },
  { name: 'overlays', script: 'scripts/e2e-overlays.mjs', port: ['OVERLAYS_PORT', 2763], shots: 'OVERLAYS_SHOTS', ifExists: true },
  { name: 'townseasons', script: 'scripts/e2e-townseasons.mjs', port: ['TOWNSEASONS_PORT', 2760], ifExists: true },
  { name: 'almanac', script: 'scripts/e2e-almanac.mjs', port: ['ALMANAC_PORT', 2770], ifExists: true },
  { name: 'gardenmap', script: 'scripts/e2e-gardenmap.mjs', port: ['GARDENMAP_PORT', 2771], shots: 'GARDENMAP_SHOTS', ifExists: true },
  { name: 'homebeds', script: 'scripts/e2e-homebeds.mjs', port: ['HOMEBEDS_PORT', 2780], shots: 'HOMEBEDS_SHOTS', ifExists: true },
];
const OPTIONAL = {
  player: { name: 'player', script: 'scripts/e2e-player.mjs', port: ['E2E_SERVER_PORT', 2604] },
  ui: { name: 'ui', script: 'scripts/e2e-ui.mjs' },
  perf: { name: 'perf', script: 'scripts/perf-baseline.mjs', port: ['PERF_SERVER_PORT', 2672], shots: 'PERF_OUT_DIR' },
};

// ---------------------------------------------------------------------------
// The merge gate (--affected <base>): fails closed to every suite
// ---------------------------------------------------------------------------
function git(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 });
}
/** Changed paths since `base` (committed, staged, unstaged, untracked); throws on any git error. Renames are read
 *  as a delete plus an add, so the old path counts too. */
function changedPaths(base) {
  const lines = (out) => out.split('\n').map((l) => l.trim()).filter(Boolean);
  const files = new Set([
    ...lines(git(['diff', '--name-only', '--no-renames', `${base}...HEAD`, '--'])),
    ...lines(git(['diff', '--name-only', '--no-renames', 'HEAD', '--'])),
    ...lines(git(['ls-files', '--others', '--exclude-standard'])),
  ]);
  return [...files].sort();
}
function affectedGate(base, names) {
  const everything = (why) => ({ base, full: true, reasons: [why], run: names, skipped: [], paths: [] });
  if (!base || base.startsWith('-')) return everything(`no base given to --affected ("${base}")`);
  const why = (err) => String(err.stderr || err.message).trim().split('\n')[0];
  let commit;
  try {
    commit = git(['rev-parse', '--verify', '--quiet', `${base}^{commit}`]).trim();
  } catch (err) {
    // `--verify --quiet` exits 1 with nothing on stderr for an unknown name; anything else is git failing.
    if (err.status === 1 && !String(err.stderr ?? '').trim()) return everything(`base "${base}" is not a commit here`);
    return everything(`git failed: ${why(err)}`);
  }
  if (!commit) return everything(`base "${base}" is not a commit here`);
  let changed;
  try {
    changed = changedPaths(commit);
  } catch (err) {
    return everything(`git failed: ${why(err)}`);
  }
  return { base, commit, changed, ...affectedSuites(changed, names) };
}
function printGate(g) {
  const tag = '[e2e:all --affected]';
  console.log(`${tag} base ${g.base}${g.commit ? ` (${g.commit.slice(0, 10)})` : ''}; ${g.changed ? `${g.changed.length} changed path(s)` : 'changed paths unknown'}`);
  for (const p of g.paths) console.log(`${tag}   ${p.file} → ${p.suites.length ? p.suites.join(', ') : 'no suite'}${p.how === 'map' ? '' : ` (${p.how})`}`);
  if (g.full) {
    console.log(`${tag} EVERY suite runs (fail closed):`);
    for (const r of g.reasons) console.log(`${tag}   ${r}`);
  } else {
    console.log(`${tag} runs ${g.run.length}: ${g.run.join(', ')} (smoke set always included)`);
    // One reason today (no changed path reaches the suite); grouped by reason should the map grow others.
    const byWhy = new Map();
    for (const s of g.skipped) byWhy.set(s.why, [...(byWhy.get(s.why) ?? []), s.name]);
    console.log(`${tag} skips ${g.skipped.length}${g.skipped.length ? ':' : ''}`);
    for (const [w, names] of byWhy) console.log(`${tag}   ${names.join(', ')} — ${w}`);
  }
}

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const o = { only: null, repeat: 1, jobs: 1, withPlayer: false, withUi: false, list: false, affected: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => {
      const eq = a.indexOf('=');
      if (eq >= 0) return a.slice(eq + 1);
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      return argv[++i];
    };
    if (a === '--only' || a.startsWith('--only=')) o.only = val().split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--repeat' || a.startsWith('--repeat=')) o.repeat = Number(val());
    else if (a === '--jobs' || a.startsWith('--jobs=')) o.jobs = Number(val());
    // A missing base is not an argument error: the gate fails closed (every suite) and says why.
    else if (a === '--affected') o.affected = i + 1 < argv.length && !argv[i + 1].startsWith('--') ? argv[++i] : '';
    else if (a.startsWith('--affected=')) o.affected = a.slice('--affected='.length);
    else if (a === '--with-player') o.withPlayer = true;
    else if (a === '--with-ui') o.withUi = true;
    else if (a === '--list') o.list = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`unknown argument ${a} (see the header of scripts/e2e-all.mjs)`);
  }
  if (!Number.isInteger(o.repeat) || o.repeat < 1) throw new Error('--repeat needs a whole number >= 1');
  if (!Number.isInteger(o.jobs) || o.jobs < 1) throw new Error('--jobs needs a whole number >= 1');
  if (o.affected !== null && o.only) throw new Error('--affected and --only do not go together');
  return o;
}

let opts;
try {
  opts = parseArgs(process.argv.slice(2));
} catch (err) {
  console.error(`[e2e:all] ${err.message}`);
  process.exit(2);
}
if (opts.help) {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\*\n?/, '').replace(/^ \* ?/gm, ''));
  process.exit(0);
}

// The suite map must name exactly these suites (there is no vitest for scripts/, so this runs every time).
{
  const problems = mapProblems(SUITES.map((s) => s.name));
  if (problems.length) {
    console.error(`[e2e:all] scripts/lib/suiteMap.mjs does not match SUITES:\n  ${problems.join('\n  ')}`);
    process.exit(2);
  }
}

let suites = SUITES.filter((s) => !s.ifExists || existsSync(path.join(ROOT, s.script)));
let gate = null;
if (opts.affected !== null) {
  gate = affectedGate(opts.affected, suites.map((s) => s.name));
  suites = suites.filter((s) => gate.run.includes(s.name));
  printGate(gate);
}
if (opts.withPlayer) suites.push(OPTIONAL.player);
if (opts.withUi) suites.push(OPTIONAL.ui);
if (opts.only) {
  const known = new Set([...SUITES, ...Object.values(OPTIONAL)].map((s) => s.name));
  const bad = opts.only.filter((n) => !known.has(n));
  if (bad.length) {
    console.error(`[e2e:all] unknown suite(s) ${bad.join(', ')}; known: ${[...known].join(', ')}`);
    process.exit(2);
  }
  const all = [...SUITES, ...Object.values(OPTIONAL)];
  suites = opts.only.map((n) => all.find((s) => s.name === n));
  const missing = suites.filter((s) => !existsSync(path.join(ROOT, s.script)));
  if (missing.length) {
    console.error(`[e2e:all] not in this checkout: ${missing.map((s) => s.script).join(', ')}`);
    process.exit(2);
  }
}
if (opts.list) {
  for (const s of suites) console.log(`${s.name.padEnd(16)} ${s.script}${s.port ? `  (${s.port[0]}, default ${s.port[1]})` : ''}`);
  process.exit(0);
}

// Default ports must not collide (they did once: build and build2 both on 2634), so each suite can
// also run standalone next to another, and --jobs can run them side by side. (combined also uses
// its port + 1 for the legacy-data check.)
{
  const seen = new Map();
  for (const s of SUITES) {
    if (!s.port) continue;
    for (const p of s.name === 'combined' ? [s.port[1], s.port[1] + 1] : [s.port[1]]) {
      if (seen.has(p)) {
        console.error(`[e2e:all] ${s.name} and ${seen.get(p)} would both use port ${p}`);
        process.exit(2);
      }
      seen.set(p, s.name);
    }
  }
}

if (opts.jobs > 1) {
  // Ports set in the env must differ too once suites run side by side.
  const ports = new Map();
  for (const s of suites) {
    if (!s.port) continue;
    const p = Number(process.env[s.port[0]] ?? s.port[1]);
    if (ports.has(p)) {
      console.error(`[e2e:all] --jobs ${opts.jobs}: ${s.name} and ${ports.get(p)} would both use port ${p} (${s.port[0]})`);
      process.exit(2);
    }
    ports.set(p, s.name);
  }
}

if (opts.withUi && !process.env.E2E_ADMIN_TOKEN) {
  console.error('[e2e:all] --with-ui needs E2E_ADMIN_TOKEN (and E2E_URL: a running server; see README Testing)');
  process.exit(2);
}

// ---------------------------------------------------------------------------
// Build freshness: dist must be newer than its sources
// ---------------------------------------------------------------------------
function newest(dir, skip = /node_modules|\/dist\/|\.tsbuildinfo$/) {
  let best = { t: 0, file: null };
  if (!existsSync(dir)) return best;
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (skip.test(p)) continue;
      if (e.isDirectory()) walk(p);
      else {
        const t = statSync(p).mtimeMs;
        if (t > best.t) best = { t, file: p };
      }
    }
  };
  walk(dir);
  return best;
}
function buildProblems() {
  const rel = (p) => path.relative(ROOT, p);
  const shared = newest(path.join(ROOT, 'shared/src'));
  const out = [];
  const checks = [
    // tsc only rewrites what changed, so compare against the newest output file.
    { what: 'shared', dist: path.join(ROOT, 'shared/dist'), src: [shared] },
    { what: 'server', dist: path.join(ROOT, 'server/dist'), src: [newest(path.join(ROOT, 'server/src'))] },
    // Vite rewrites the whole bundle and bundles shared in.
    { what: 'client', dist: path.join(ROOT, 'client/dist'), src: [newest(path.join(ROOT, 'client/src')), newest(path.join(ROOT, 'client/public')), shared, ...['client/index.html', 'client/vite.config.ts'].filter((f) => existsSync(path.join(ROOT, f))).map((f) => ({ t: statSync(path.join(ROOT, f)).mtimeMs, file: path.join(ROOT, f) }))] },
  ];
  for (const c of checks) {
    const d = newest(c.dist, /node_modules/);
    if (!d.file) {
      out.push(`${c.what}: no build output in ${rel(c.dist)}`);
      continue;
    }
    const src = c.src.reduce((a, b) => (b.t > a.t ? b : a), { t: 0, file: null });
    if (src.t > d.t) out.push(`${c.what}: ${rel(src.file)} is newer than the build (${rel(c.dist)})`);
  }
  return out;
}
const stale = buildProblems();
if (stale.length) {
  console.error(`[e2e:all] the production build is missing or older than the sources:\n  ${stale.join('\n  ')}\nrun \`npm run build\` first.`);
  process.exit(2);
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------
mkdirSync(OUT, { recursive: true });
const startedAt = new Date().toISOString();
const t0All = Date.now();
const rows = [];
const current = new Set();
let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    // The suites' own handlers stop their servers; give them a moment, then write what we have.
    // No further suite starts (it would be orphaned when this process exits).
    stopping = true;
    for (const c of current) c.kill(sig);
    setTimeout(() => finish(sig === 'SIGINT' ? 130 : 143), 6000);
  });
}

function runSuite(s, run) {
  const tag = opts.repeat > 1 ? `${s.name}.run${run}` : s.name;
  const resultPath = path.join(OUT, `${tag}.json`);
  const logPath = path.join(OUT, `${tag}.log`);
  rmSync(resultPath, { force: true });
  const env = { ...process.env, E2E_RESULT: resultPath };
  if (s.shots && process.env[s.shots] === undefined) env[s.shots] = path.join(OUT, 'shots', s.name);
  const args = [path.join(ROOT, s.script)];
  if (s.name === 'ui' && process.env.E2E_URL) args.push(process.env.E2E_URL);
  // Cycle 11 QA: E2E_URL is for e2e-ui (above); e2e-player reads it too and would then run against the --with-ui
  // server instead of its own tsx server + Vite client (no reconnection check, a starved second client: 12/13).
  if (s.name === 'player') delete env.E2E_URL;
  const logFile = createWriteStream(logPath);
  console.log(`\n[e2e:all] ── ${tag} (${s.script}) ${'─'.repeat(Math.max(0, 50 - tag.length))}`);
  const t0 = Date.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    current.add(child);
    child.stdout.on('data', (d) => {
      process.stdout.write(d);
      logFile.write(d);
    });
    child.stderr.on('data', (d) => {
      process.stderr.write(d);
      logFile.write(d);
    });
    child.on('close', (code, signal) => {
      current.delete(child);
      logFile.end();
      const ms = Date.now() - t0;
      let result = null;
      try {
        result = JSON.parse(readFileSync(resultPath, 'utf8'));
      } catch {
        /* none written */
      }
      const exitCode = code ?? (signal ? 128 : 1);
      const row = summaryRow({ suite: s.name, run, exitCode, ms, result });
      console.log(`[e2e:all] ${tag}: ${row.ok ? 'PASS' : 'FAIL'} ${row.passed}/${row.total} checks in ${fmtMs(ms)}${signal ? ` (killed by ${signal})` : ''}`);
      resolve(row);
    });
  });
}

let finished = false;
function finish(code) {
  if (finished) return;
  finished = true;
  const order = (r) => r.run * 1000 + suites.findIndex((s) => s.name === r.suite);
  rows.sort((a, b) => order(a) - order(b));
  const summary = mergeSummary(rows, { startedAt, finishedAt: new Date().toISOString(), argv: process.argv.slice(2), jobs: opts.jobs, wallMs: Date.now() - t0All });
  writeFileSync(path.join(OUT, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(`\n[e2e:all] summary (${path.relative(ROOT, path.join(OUT, 'summary.json'))})\n`);
  console.log(formatSummary(summary));
  process.exit(code ?? (summary.ok ? 0 : 1));
}

console.log(`[e2e:all] ${suites.map((s) => s.name).join(', ')}${opts.repeat > 1 ? ` × ${opts.repeat} runs` : ''}${opts.jobs > 1 ? `, ${opts.jobs} at a time` : ''}; results in ${path.relative(ROOT, OUT)}/`);
// One queue over every (run, suite); a run's suites may overlap the next run's with --jobs > 1.
const queue = [];
for (let run = 1; run <= opts.repeat; run++) for (const s of suites) queue.push([s, run]);
async function worker() {
  while (queue.length && !stopping) {
    const [s, run] = queue.shift();
    rows.push(await runSuite(s, run));
  }
}
await Promise.all(Array.from({ length: Math.min(opts.jobs, queue.length) }, worker));
if (!stopping) finish();
