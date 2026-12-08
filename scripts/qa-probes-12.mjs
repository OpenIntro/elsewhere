#!/usr/bin/env node
/**
 * Cycle 12 QA probes (docs/ideas/cycle-12-decisions.md section 7 items 4 and 9, plus the orchestrator's items).
 * Protocol clients (@colyseus/sdk), plain fetch and a few real pages against production servers started through
 * scripts/lib/server.mjs (and, for `old`, an older checkout's own server). Prints one line per probe:
 *
 *   PROBE <id> <PASS|FAIL|NOTE> <what was observed>
 *
 * PASS = the rule held. NOTE = observed and recorded (no rule to hold, or a known limit). Exit 1 if any FAILs.
 *
 *   npm run build && node scripts/qa-probes-12.mjs [--only bm,bm0,al,alc,ab,gb,jb,old]
 *
 *  bm   Brief BM: a 200-message flood of each of build_place / build_remove / build_clear / build_edit_text (junk
 *       payloads past the bucket: they are refused `rate_limited` before any validation) from a fresh profile →
 *       exactly one `chat_muted` notice and one `auto:` sanction per profile; 31 refusals in 60 s → 7 strike lines,
 *       no mute, the 32nd → the 8th strike → the mute; a flood split over two sessions of one profile → one mute; a
 *       listed moderator's flood → muted; a mix of junk frames (null, a string, an array, a 60 KB text) counted and
 *       the server still healthy; reconnecting does not refill the profile's bucket
 *  bm0  BUILD_REFUSALS_PER_STRIKE = 0 (the owner's revert, D3): a copy of this build's server/dist with only that
 *       constant set to 0 (under node_modules/.qa12-bm0, removed afterwards; nothing in the tree is edited): a
 *       200-message flood → no strike line, no notice, no sanction
 *  al   Brief AL, one server: GET /api/almanac 401 without / with a bad session, 200 with a guest's; the body's
 *       shape (enabled, since, firstSnow, days of exactly the eight fields), no profile id / name / token /
 *       address anywhere in it; 429 past the per-address `rest` limit (30, 5/s), not bypassed by a new session or
 *       (TRUST_PROXY off) by spoofed X-Forwarded-For / Fly-Client-IP / X-Real-IP; an admin `snow:0.8` force shows as
 *       forced hours at once (cache keyed by the override log) and stays forced after the reset
 *  alc  Brief AL across restarts (a constant-offset clock preload in the server process: NODE_OPTIONS --import):
 *       an env-forced boot then clean boots (the forced window ends at the clean boot); WEATHER_ENABLED=0 →
 *       `enabled: false`, no days, then shown as off hours; 70 restarts 8 h apart → `almanac:boots` 60 entries,
 *       `almanac:days` ≤ 14, `since` unchanged, key sizes; the model swapped (another WEATHER_SEED) → every stored day
 *       returned as stored; the data dir's tables and `world_kv` keys (only the four `almanac:*` keys new)
 *  ab   abuse of the new server surfaces: the admin compile (no / bad token, junk bodies, ten explicit compiles of one
 *       period at once → one issue, `replace: true` → a new one, `replace: "true"` → the existing one), the almanac
 *       route (methods, a long query, a 16 KB header), a snowman placed and removed five times (the day's count)
 *  gb   Brief GB on real pages (desktop A, Pixel 7 B): the map's cells 3 · 2 · 1 over 6 · 5 · 4; a cell in reach
 *       opens its plot at once (no walk); a cell out of reach walks and opens, the server position within reach; no
 *       profile id or name in the map; the result of a request on one plot shown in another plot's sheet (the known
 *       leftover); GARDEN_ENABLED=0 → the map says resting
 *  jb   PL: QA_JB_PAGES (default 12) brand-new Pixel 7 pages from ONE address (TRUST_PROXY=1) through the real
 *       onboarding (no ?autojoin) within 3 s: all get in; the pages that wait busy show the new entering line
 *       (screenshot); a returning page's ordinary reconnect (server restart) never shows it
 *  old  section 7 item 9, the cycle 11 candidate (QA_OLD_ROOT, a built checkout of it): (a) its client
 *       (CLIENT_DIST) against this server: guest join (no protocol_mismatch), four walls by a drag, a garden take /
 *       plant / water, the Gazette's three tabs, zero console errors; (b) an old page open on the old server across a
 *       "deploy" to this server (same port and data dir): it rejoins without the Reload card, no TypeError; (c)
 *       rollback: the old server boots this server's data dir: the same pieces and garden, no error line, the
 *       almanac keys ignored; (d) `git diff <old> -- shared/src/config.ts` empty and protocolVersion equal
 *
 * Ports QA_PROBE_PORT (default 2772) and QA_PROBE_PORT + 1. Each server gets a fresh temp data dir. Screenshots to
 * QA_PROBE_SHOTS (default e2e-results/shots/qa-probes-12).
 */
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@colyseus/sdk';
import { C2S, CONFIG, PIECES, ROOM_NAME, S2C, getInteractable, groundHeight, isWalkable } from '@elsewhere/shared';
import { press, snap, waitSnap } from './lib/browser.mjs';
import { closePanel, useThing } from './lib/phone.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { ROOT, createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.QA_PROBE_PORT ?? 2772);
const SHOTS = process.env.QA_PROBE_SHOTS ?? path.join(ROOT, 'e2e-results/shots/qa-probes-12');
mkdirSync(SHOTS, { recursive: true });
const only = (() => {
  const i = process.argv.indexOf('--only');
  return i >= 0 ? new Set(process.argv[i + 1].split(',')) : null;
})();
const want = (g) => !only || only.has(g);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const k of ['TRUST_PROXY', 'ADMIN_TOKEN', 'MODERATOR_PROFILES', 'GARDEN_ENABLED', 'GARDEN_DAY_MS', 'GARDEN_MIN_PROFILE_AGE_MINUTES', 'WEATHER_FORCE', 'WEATHER_FORCE_COVER', 'WEATHER_ENABLED', 'WEATHER_SEED', 'SEASON_FORCE', 'SEASON_PHASE_FORCE', 'BUILD_RANGE', 'BUILD_RATE_CAPACITY', 'BUILD_RATE_PER_SECOND', 'CLIENT_DIST', 'NODE_OPTIONS', 'E2E_WEATHER'])
  delete process.env[k];

const results = [];
function probe(id, ok, observed) {
  const tag = ok === 'note' ? 'NOTE' : ok ? 'PASS' : 'FAIL';
  results.push({ id, ok: ok !== false, tag, observed });
  console.log(`PROBE ${id} ${tag} ${observed}`);
}
const log = (...x) => console.log('[qa-probes-12]', ...x);
const load = () => {
  try {
    return readFileSync('/proc/loadavg', 'utf8').split(' ')[0];
  } catch {
    return '?';
  }
};

const ADMIN_TOKEN = `qa12-admin-${randomBytes(12).toString('hex')}`;
const SECRET = randomBytes(32).toString('hex');
const QUIET = { ADMIN_TOKEN, SESSION_SECRET: SECRET, WEATHER_ENABLED: '0', FESTIVE_FORCE: 'off', SEASON_PHASE_FORCE: 'spring' };
/** The almanac's servers: the weather on, a fixed seed, every force unset. */
const ALM = { ADMIN_TOKEN, SESSION_SECRET: SECRET, WEATHER_ENABLED: '1', WEATHER_SEED: 'qa12-almanac', FESTIVE_FORCE: 'off', WEATHER_FORCE: '', WEATHER_FORCE_COVER: '', SEASON_FORCE: '', SEASON_PHASE_FORCE: '' };

let main = null;
let base = '';
async function startMain(env = {}, { port = PORT, dataDir = null } = {}) {
  if (main) await main.stop();
  main = createServer({ port, label: 'qa-probes-12', dataDir: dataDir ?? tempDir('elsewhere-qa12-'), env: { ...QUIET, ...env } });
  await main.start();
  base = main.url;
  return main;
}
let addrN = 0;
const freshAddr = () => `198.18.${(++addrN >> 8) & 255}.${addrN & 255}`;
async function guest(name, addr = freshAddr()) {
  const r = await fetch(`${base}/api/session/guest`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': addr, 'fly-client-ip': addr }, body: JSON.stringify({ name }) });
  const j = await r.json();
  if (r.status !== 200) throw new Error(`guest ${name}: ${r.status} ${JSON.stringify(j)}`);
  return { token: j.token, id: j.profile.profileId, name, addr };
}
let joinProtocol = CONFIG.protocolVersion;
async function join(who, addr = who.addr ?? freshAddr()) {
  const room = await new Client(base.replace(/^http/, 'ws'), { headers: { 'x-forwarded-for': addr } }).joinOrCreate(ROOM_NAME, { protocolVersion: joinProtocol, token: who.token });
  const got = [];
  const pl = { room, got, pos: null, seq: 0, req: 1000, who };
  room.onMessage('*', (type, m) => {
    got.push({ type, m, at: Date.now() });
    if (type === S2C.correction && m) pl.pos = { x: m.x, z: m.z };
  });
  for (let i = 0; i < 100 && !room.state.players?.get(room.sessionId); i++) await sleep(100);
  pl.me = () => room.state.players?.get(room.sessionId);
  pl.leave = () => room.leave().catch(() => undefined);
  pl.ask = async (type, payload) => {
    const reqId = ++pl.req;
    const k = got.length;
    room.send(type, { reqId, ...payload });
    for (let i = 0; i < 200; i++) {
      const r = got.slice(k).find((g) => (g.type === S2C.buildResult || g.type === S2C.gardenResult) && g.m?.reqId === reqId);
      if (r) return r.m;
      await sleep(25);
    }
    return { ok: false, reason: 'no answer' };
  };
  pl.place = (p) => pl.ask(C2S.buildPlace, { kind: p.kind, variant: p.variant ?? PIECES[p.kind].variants[0].id, x: p.x, z: p.z, rot: p.rot ?? 0, level: p.level ?? 0, ...(p.params ? { params: p.params } : {}), ...(p.text ? { text: p.text } : {}) });
  return pl;
}
async function http(p, { token, method = 'GET', body, headers = {}, raw } = {}) {
  const r = await fetch(`${base}${p}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined || raw !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    ...(raw !== undefined ? { body: raw } : body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: r.status, text, json, retry: r.headers.get('retry-after') };
}
const sanctionsOf = async (profileId) => ((await http('/api/admin/sanctions', { token: ADMIN_TOKEN })).json?.sanctions ?? []).filter((x) => x.profileId === profileId && x.kind === 'chat_mute' && /^auto:/.test(x.reason ?? ''));
const strikeLines = (srv = main) => srv.logs().filter((l) => l.includes('build refusals reached a strike')).length;
const mutedNotices = (pl) => pl.got.filter((g) => g.type === S2C.notice && g.m?.code === 'chat_muted').length;
const limitedOf = (pl, from = 0) => pl.got.slice(from).filter((g) => g.type === S2C.buildResult && g.m?.ok === false && g.m?.reason === 'rate_limited').length;

// ---------------------------------------------------------------------------------------------------------
// BM: build floods reach the automatic mute
// ---------------------------------------------------------------------------------------------------------
/** One junk-ish message of each build action (refused `rate_limited` past the bucket before any validation). */
const FLOOD = {
  [C2S.buildPlace]: (i) => ({ reqId: 7000 + i, kind: 'planter', variant: PIECES.planter.variants[0].id, x: 300 + i, z: 300, rot: 0, level: 0 }),
  [C2S.buildRemove]: (i) => ({ reqId: 7000 + i, id: `nope-${i}` }),
  [C2S.buildClear]: (i) => ({ reqId: 7000 + i, id: `nope-${i}` }),
  [C2S.buildEditText]: (i) => ({ reqId: 7000 + i, id: `nope-${i}`, text: 'x' }),
};
async function flood(pl, type, n) {
  const k = pl.got.length;
  for (let i = 0; i < n; i++) pl.room.send(type, FLOOD[type](i));
  await sleep(3000);
  return limitedOf(pl, k);
}
async function bmProbes() {
  await startMain({ BUILD_RANGE: '400', TRUST_PROXY: '1' });
  for (const type of Object.keys(FLOOD)) {
    const G = await guest(`Flood ${type.split("_").pop()}`);
    const g = await join(G);
    const s0 = strikeLines();
    const limited = await flood(g, type, 200);
    await sleep(1500);
    const autos = await sanctionsOf(G.id);
    const strikes = strikeLines() - s0;
    probe(`BM-1 ${type}: a 200-message flood → one chat_muted notice and one auto: sanction`, mutedNotices(g) === 1 && autos.length === 1, `${limited} rate_limited refusals, ${strikes} strike lines, ${mutedNotices(g)} chat_muted notice(s), ${autos.length} auto: sanction(s) (${autos.map((a) => a.reason).join(' | ') || '-'}); load ${load()}`);
    await g.leave();
  }
  // 31 vs 32 refusals within 60 s (one at a time, each answered before the next).
  {
    const G = await guest('Counter');
    const g = await join(G);
    const s0 = strikeLines();
    let i = 0;
    const t0 = Date.now();
    const sendOne = async () => {
      const k = g.got.length;
      g.room.send(C2S.buildRemove, FLOOD[C2S.buildRemove](i++));
      for (let w = 0; w < 200; w++) {
        if (g.got.slice(k).some((q) => q.type === S2C.buildResult)) break;
        await sleep(5);
      }
    };
    while (limitedOf(g) < 31 && Date.now() - t0 < 30_000) await sendOne();
    await sleep(2000);
    const at31 = { limited: limitedOf(g), strikes: strikeLines() - s0, notices: mutedNotices(g), autos: (await sanctionsOf(G.id)).length, sent: i, ms: Date.now() - t0 };
    while (limitedOf(g) < 32 && Date.now() - t0 < 40_000) await sendOne();
    await sleep(2000);
    const at32 = { limited: limitedOf(g), strikes: strikeLines() - s0, notices: mutedNotices(g), autos: (await sanctionsOf(G.id)).length, sent: i, ms: Date.now() - t0 };
    probe('BM-2 31 rate_limited build refusals in 60 s → 7 strikes, no mute; the 32nd → the 8th strike and the mute', at31.limited === 31 && at31.strikes === 7 && at31.notices === 0 && at31.autos === 0 && at32.limited === 32 && at32.strikes === 8 && at32.notices === 1 && at32.autos === 1, `at 31: ${JSON.stringify(at31)}; at 32: ${JSON.stringify(at32)}`);
    await g.leave();
  }
  // Reconnecting does not refill the profile's bucket: empty it, leave, rejoin at once, ask again.
  {
    const G = await guest('Rejoiner');
    const g = await join(G);
    const k0 = g.got.length;
    for (let j = 0; j < 12; j++) g.room.send(C2S.buildRemove, FLOOD[C2S.buildRemove](j));
    for (let w = 0; w < 100 && g.got.slice(k0).filter((q) => q.type === S2C.buildResult).length < 12; w++) await sleep(20);
    const tLeft = Date.now();
    await g.leave();
    const g2 = await join(G);
    const k = g2.got.length;
    const gap = Date.now() - tLeft;
    for (let j = 0; j < 10; j++) g2.room.send(C2S.buildRemove, FLOOD[C2S.buildRemove](900 + j));
    await sleep(1500);
    const answered = g2.got.slice(k).filter((q) => q.type === S2C.buildResult);
    const lim = answered.filter((q) => q.m.reason === 'rate_limited').length;
    const refill = Math.ceil((gap / 1000) * CONFIG.rateLimits.build.refillPerSecond) + 1;
    probe('BM-3 leaving and rejoining (a new session of the same profile) does not refill the build bucket', answered.length === 10 && 10 - lim <= refill && 10 - lim < CONFIG.rateLimits.build.capacity, `bucket emptied (12 removals), rejoined ${gap} ms later; 10 removals: ${lim} rate_limited, ${10 - lim} let through (refill in that time ≤ ${refill}; a fresh bucket would let ${CONFIG.rateLimits.build.capacity} through)`);
    await g2.leave();
  }
  // Two sessions of one profile at once.
  {
    const G = await guest('Twin');
    const g1 = await join(G);
    const g2 = await join(G, freshAddr());
    const both = !!g1.me() && !!g2.me();
    const k1 = g1.got.length;
    const k2 = g2.got.length;
    for (let i = 0; i < 100; i++) {
      g1.room.send(C2S.buildPlace, FLOOD[C2S.buildPlace](i));
      g2.room.send(C2S.buildRemove, FLOOD[C2S.buildRemove](i));
    }
    await sleep(4000);
    const autos = await sanctionsOf(G.id);
    const n = mutedNotices(g1) + mutedNotices(g2);
    probe('BM-4 a flood split over two sessions of one profile → one mute', autos.length === 1 && n === 1, `both sessions in the room: ${both}; refusals ${limitedOf(g1, k1)} + ${limitedOf(g2, k2)}; chat_muted notices ${mutedNotices(g1)} + ${mutedNotices(g2)}; auto: sanctions ${autos.length}`);
    await g1.leave();
    await g2.leave();
  }
  // A listed moderator floods.
  {
    const M = await guest('Hazel');
    const dir = main.dataDir;
    await startMain({ BUILD_RANGE: '400', TRUST_PROXY: '1', MODERATOR_PROFILES: M.id }, { dataDir: dir });
    const m = await join(M);
    const limited = await flood(m, C2S.buildPlace, 200);
    await sleep(1500);
    const autos = await sanctionsOf(M.id);
    const isMod = main.logs().some((l) => /moderator/i.test(l));
    probe('BM-5 a listed moderator\'s build flood → muted (README: moderators\' floods count)', autos.length === 1 && mutedNotices(m) === 1, `${limited} refusals; ${mutedNotices(m)} notice(s), ${autos.length} auto: sanction(s); MODERATOR_PROFILES set to its id (a boot line mentions moderators: ${isMod})`);
    await m.leave();
  }
  // Junk frames past the bucket.
  {
    const G = await guest('Junk');
    const g = await join(G);
    const s0 = strikeLines();
    const junk = [null, 'a string', [1, 2, 3], 42, { reqId: 'x' }, { reqId: 1e309 }, { id: { $gt: '' } }, { text: 'y'.repeat(4000), id: 'nope' }];
    for (let i = 0; i < 64; i++) {
      const type = Object.keys(FLOOD)[i % 4];
      g.room.send(type, junk[i % junk.length]);
    }
    await sleep(3000);
    const strikes = strikeLines() - s0;
    const answered = g.got.filter((q) => q.type === S2C.buildResult);
    const limited = answered.filter((q) => q.m.reason === 'rate_limited').length;
    const errs = main.logs().filter((l) => /TypeError|Unhandled|uncaught|\[building\].*failed/i.test(l));
    probe('BM-6 64 junk frames (null, a string, an array, a number, bad reqId, an object id, a 4 KB text) across the four actions: each answered, the ones past the bucket counted', answered.length === 64 && strikes === Math.floor(limited / 4) && limited >= 50 && errs.length === 0, `${answered.length} build_result answers (${limited} rate_limited, reqIds ${[...new Set(answered.map((q) => q.m.reqId))].join(',')}); ${strikes} strike lines; muted ${mutedNotices(g)}; error lines ${errs.slice(0, 2).join(' | ') || 'none'}`);
    // An oversize frame (over the transport's 16 KB maxPayload): that connection closes; the server and others go on.
    const H = await guest('Oversize');
    const h = await join(H);
    const closed = new Promise((r) => h.room.onLeave((code) => r(code)));
    h.room.send(C2S.buildEditText, { reqId: 1, id: 'nope', text: 'x'.repeat(60_000) });
    const code = await Promise.race([closed, sleep(5000).then(() => 'still open')]);
    const health = await http('/api/health');
    const other = await g.ask(C2S.buildRemove, { id: 'nope' });
    probe('BM-6b a 60 KB build frame closes only that connection; the server and other sessions go on', code !== 'still open' && health.status === 200 && other.reason !== 'no answer', `leave code ${code}; health ${health.status}; another session's request answered ${other.reason ?? other.ok}`);
    await g.leave();
  }
  const ids = main.logs().filter((l) => l.includes('build refusals reached a strike') && /prof_|[0-9a-f]{8}-[0-9a-f]{4}/.test(l));
  probe('BM-7 the strike lines carry no id', ids.length === 0, `${strikeLines()} strike lines, ${ids.length} with an id-like token; sample "${main.logs().find((l) => l.includes('reached a strike')) ?? '-'}"`);
}

// ---------------------------------------------------------------------------------------------------------
// BM0: BUILD_REFUSALS_PER_STRIKE = 0 in a copy of the built server
// ---------------------------------------------------------------------------------------------------------
async function spawnServer({ entry, port, dataDir, env, label }) {
  const lines = [];
  const proc = spawn(process.execPath, [entry], { cwd: ROOT, env: { ...process.env, NODE_ENV: 'production', ...env, PORT: String(port), DATA_DIR: dataDir }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const s of [proc.stdout, proc.stderr]) s.on('data', (d) => lines.push(...String(d).split('\n').filter(Boolean)));
  const exit = new Promise((r) => proc.once('exit', r));
  const url = `http://localhost:${port}`;
  for (let t0 = Date.now(); Date.now() - t0 < 30_000; ) {
    if (proc.exitCode !== null) throw new Error(`${label} exited ${proc.exitCode}: ${lines.slice(-5).join(' | ')}`);
    try {
      if ((await fetch(`${url}/api/health`)).ok) break;
    } catch {
      /* not yet */
    }
    await sleep(200);
  }
  return {
    url,
    logs: () => lines.slice(),
    async stop() {
      if (proc.exitCode !== null) return;
      proc.kill('SIGTERM');
      if (!(await Promise.race([exit.then(() => true), sleep(15_000).then(() => false)]))) proc.kill('SIGKILL');
      await exit;
    },
  };
}
async function bm0Probes() {
  if (main) await main.stop();
  main = null;
  const copy = path.join(ROOT, 'node_modules/.qa12-bm0');
  rmSync(copy, { recursive: true, force: true });
  cpSync(path.join(ROOT, 'server/dist'), path.join(copy, 'dist'), { recursive: true });
  const f = path.join(copy, 'dist/building/refusalStrikes.js');
  const src = readFileSync(f, 'utf8');
  const patched = src.replace(/export const BUILD_REFUSALS_PER_STRIKE = 4;/, 'export const BUILD_REFUSALS_PER_STRIKE = 0;');
  writeFileSync(f, patched);
  let srv = null;
  try {
    srv = await spawnServer({ entry: path.join(copy, 'dist/index.js'), port: PORT + 1, dataDir: tempDir('elsewhere-qa12-bm0-'), env: { ...QUIET, SESSION_SECRET: SECRET, BUILD_RANGE: '400', TRUST_PROXY: '1', CLIENT_DIST: path.join(ROOT, 'client/dist') }, label: 'bm0' });
    base = srv.url;
    const G = await guest('Zero');
    const g = await join(G);
    const limited = await flood(g, C2S.buildPlace, 200);
    await sleep(1500);
    const autos = await sanctionsOf(G.id);
    const strikes = strikeLines(srv);
    probe('BM0-1 BUILD_REFUSALS_PER_STRIKE = 0 (a copy of the build, only that constant changed): a 200-message flood → no strike, no mute', patched !== src && limited > 100 && strikes === 0 && mutedNotices(g) === 0 && autos.length === 0, `constant patched ${patched !== src}; ${limited} rate_limited refusals; ${strikes} strike lines; ${mutedNotices(g)} notices; ${autos.length} auto: sanctions`);
    await g.leave();
  } finally {
    if (srv) await srv.stop();
    rmSync(copy, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------------------------------------
// AL: the almanac route on one server
// ---------------------------------------------------------------------------------------------------------
const DAY_KEYS = ['date', 'snowHours', 'rainHours', 'maxCover', 'snowmen', 'forcedHours', 'offHours', 'stored'].sort().join();
const sum = (days, k) => Math.round(days.reduce((a, d) => a + (d[k] ?? 0), 0) * 100) / 100;
/** Anything a player could be identified by, in a response body. */
function leaksIn(text, people) {
  const out = [];
  for (const p of people) {
    for (const v of [p.id, p.name, p.token?.slice(0, 16), p.addr]) if (v && text.includes(v)) out.push(v);
  }
  for (const re of [/prof_/, /profileId/i, /displayName/i, /\b198\.18\./, /\b203\.0\.113\./, /"name"/, /sessionId/i]) if (re.test(text)) out.push(String(re));
  return out;
}
async function almanac(token, headers = {}) {
  return http('/api/almanac', { token, headers });
}
async function alProbes() {
  await startMain({ ...ALM });
  const people = [];
  const A = await guest('Almanac Reader');
  people.push(A);
  const none = await almanac(undefined);
  const bad = await almanac('not-a-token');
  const forged = await almanac(`${A.token.slice(0, -4)}AAAA`);
  probe('AL-1 GET /api/almanac without a session / with a bad one / a forged one → 401', none.status === 401 && bad.status === 401 && forged.status === 401, `${none.status} / ${bad.status} / ${forged.status}; body "${none.text.slice(0, 100)}"`);
  const r = await almanac(A.token);
  const body = r.json ?? {};
  const shapeOk = r.status === 200 && Object.keys(body).sort().join() === ['days', 'enabled', 'firstSnow', 'since'].sort().join() && body.enabled === true && Array.isArray(body.days) && body.days.every((d) => Object.keys(d).sort().join() === DAY_KEYS);
  probe('AL-2 the body: enabled, since, firstSnow, days (eight fields each); today only on a fresh world', shapeOk && body.days.length === 1 && body.since <= Date.now(), `${r.status}; keys ${Object.keys(body).join(',')}; ${body.days?.length} day(s): ${JSON.stringify(body.days?.at(-1))}; firstSnow ${body.firstSnow}; since ${new Date(body.since ?? 0).toISOString()}`);
  // Players in the world (their names and ids must never appear).
  const B = await guest('Birgit Almanac');
  people.push(B);
  const b = await join(B);
  const a = await join(A);
  await b.place({ kind: 'planter', x: -6, z: -14 });
  const r2 = await almanac(B.token);
  const leaks = leaksIn(r2.text, people);
  probe('AL-3 no profile id, name, token or address in the body (two players in the world)', r2.status === 200 && leaks.length === 0, `${r2.text.length} bytes; leaks ${leaks.join(',') || 'none'}`);
  await a.leave();
  await b.leave();
  // An admin force: shown at once as forced hours (the cache is keyed by the override log), and still after the reset.
  // The quarter hour a world first boots in lies before \`since\` and is never counted, so the server is restarted
  // 40 minutes later on its own (shifted) clock first: two counted quarter hours, then the force.
  await startMain({ ...ALM, ...clockEnv(40 * 60_000) }, { dataDir: main.dataDir });
  const r2b = await almanac(A.token);
  const f0 = sum(r2b.json.days, 'forcedHours');
  const s0 = sum(r2b.json.days, 'snowHours');
  const force = await http('/api/admin/weather', { token: ADMIN_TOKEN, method: 'POST', body: { weather: 'snow:0.8' } });
  const r3 = await almanac(A.token);
  const f1 = sum(r3.json.days, 'forcedHours');
  await sleep(1000);
  const reset = await http('/api/admin/weather', { token: ADMIN_TOKEN, method: 'POST', body: { reset: true } });
  const r4 = await almanac(A.token);
  const f2 = sum(r4.json.days, 'forcedHours');
  probe('AL-4 an admin snow:0.8 force → that quarter hour "set by the keeper" at once; still forced after the reset; its snow not counted', force.status === 200 && reset.status === 200 && f0 === 0 && f1 >= 0.25 && f2 >= 0.25 && sum(r4.json.days, 'snowHours') <= s0, `after a restart 40 min on: ${JSON.stringify(r2b.json.days.at(-1))}; forced hours ${f0} → ${f1} (after the force) → ${f2} (after the reset); snow hours ${s0} → ${sum(r4.json.days, 'snowHours')}`);
  // The rest limit (per address; TRUST_PROXY off: the socket address).
  const t0 = Date.now();
  const burst = await Promise.all(Array.from({ length: 45 }, () => almanac(A.token)));
  const st = burst.reduce((m, x) => ((m[x.status] = (m[x.status] ?? 0) + 1), m), {});
  const r429 = burst.find((x) => x.status === 429);
  probe('AL-5 45 requests at once from one address → 429 past the rest limit (30, then 5/s), Retry-After set', (st[429] ?? 0) >= 10 && !!r429?.retry, `${JSON.stringify(st)} in ${Date.now() - t0} ms; Retry-After ${r429?.retry}; body "${r429?.text.slice(0, 80)}"`);
  const spoof = await Promise.all(Array.from({ length: 10 }, (_, i) => almanac(A.token, { 'x-forwarded-for': `10.1.${i}.1`, 'fly-client-ip': `10.2.${i}.1`, 'x-real-ip': `10.3.${i}.1` })));
  const sp = spoof.reduce((m, x) => ((m[x.status] = (m[x.status] ?? 0) + 1), m), {});
  probe('AL-6 rate-limit bypass attempts while limited: spoofed X-Forwarded-For / Fly-Client-IP / X-Real-IP (TRUST_PROXY off)', (sp[429] ?? 0) >= 8, `${JSON.stringify(sp)} (one key: the socket address)`);
  await sleep(8000);
  // A new session does not get a new bucket: a burst of 45 from a second guest made on the same address.
  const A2 = await guest('Second Session');
  const burst2 = await Promise.all(Array.from({ length: 45 }, () => almanac(A2.token)));
  const st2 = burst2.reduce((m, x) => ((m[x.status] = (m[x.status] ?? 0) + 1), m), {});
  probe('AL-7 a fresh session on the same address shares the address bucket', (st2[429] ?? 0) >= 10, `${JSON.stringify(st2)}`);
  // The route's cache: computed lines vs requests.
  const computed = main.logs().filter((l) => /\[almanac\] computed /.test(l));
  probe('AL-8 the response cache (per UTC hour, override log, boots, snowman tally)', 'note', `${computed.length} computed line(s) for ${4 + 45 + 45 + 10 - (st[429] ?? 0) - (st2[429] ?? 0) - (sp[429] ?? 0)} answered requests; last "${computed.at(-1) ?? '-'}"`);
}

// ---------------------------------------------------------------------------------------------------------
// ALC: the almanac across restarts (a shifted clock in the server process)
// ---------------------------------------------------------------------------------------------------------
const HOUR = 3_600_000;
let clockFile = null;
function clockEnv(offsetMs) {
  if (!clockFile) {
    clockFile = path.join(tempDir('elsewhere-qa12-clock-'), 'clock.mjs');
    writeFileSync(clockFile, `const off = Number(process.env.QA12_CLOCK_OFFSET_MS || 0);\nif (off) {\n  const Real = Date; const realNow = Real.now.bind(Real);\n  class Shifted extends Real { constructor(...a) { if (a.length === 0) super(realNow() + off); else super(...a); } static now() { return realNow() + off; } }\n  globalThis.Date = Shifted;\n}\n`);
  }
  return { NODE_OPTIONS: `--import ${pathToFileURL(clockFile).href}`, QA12_CLOCK_OFFSET_MS: String(Math.round(offsetMs)) };
}
async function kvOf(dataDir) {
  const { PGlite } = await import(pathToFileURL(createRequire(path.join(ROOT, 'server/package.json')).resolve('@electric-sql/pglite')).href);
  const db = new PGlite(path.join(dataDir, 'pglite'));
  try {
    const kv = (await db.query('SELECT key, length(value::text) AS n, value::text AS v FROM world_kv ORDER BY key')).rows;
    const tables = (await db.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name")).rows.map((r) => r.table_name);
    const cols = (await db.query("SELECT table_name || '.' || column_name AS c FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1")).rows.map((r) => r.c);
    return { kv, tables, cols };
  } finally {
    await db.close();
  }
}
async function alcBoot(dir, offsetMs, extra = {}) {
  await startMain({ ...ALM, ...clockEnv(offsetMs), ...extra }, { dataDir: dir });
  const g = await guest('Clock Reader');
  return { g, r: await almanac(g.token) };
}
async function alcProbes() {
  // (1) env-forced boot, then clean boots.
  {
    const dir = tempDir('elsewhere-qa12-alc1-');
    const b1 = await alcBoot(dir, 0, { WEATHER_FORCE: 'snow:0.8' });
    const f1 = sum(b1.r.json.days, 'forcedHours');
    await alcBoot(dir, 1 * HOUR);
    const b3 = await alcBoot(dir, 3 * HOUR);
    const f3 = sum(b3.r.json.days, 'forcedHours');
    const counted = sum(b3.r.json.days, 'snowHours') + sum(b3.r.json.days, 'rainHours');
    probe('ALC-1 an env-forced boot is forced until the next (clean) boot, and no longer', f1 >= 0 && f3 >= 1 && f3 <= 1.5, `forced hours at the forced boot ${f1}; two clean boots later (+1 h, +3 h): ${f3} (window +0 h to +1 h: 4-5 quarter hours, as a quarter touching the window counts); days ${JSON.stringify(b3.r.json.days.map((d) => [d.date, d.forcedHours, d.snowHours, d.rainHours]))}; unforced snow + rain hours ${counted}`);
    // WEATHER_ENABLED=0, then on again.
    await startMain({ ...ALM, ...clockEnv(4 * HOUR), WEATHER_ENABLED: '0' }, { dataDir: dir });
    const g = await guest('Off Reader');
    const off = await almanac(g.token);
    const b6 = await alcBoot(dir, 6 * HOUR);
    const offH = sum(b6.r.json.days, 'offHours');
    probe('ALC-2 WEATHER_ENABLED=0 → enabled false and no days; back on: the off boot shown as off hours, never as weather', off.status === 200 && off.json?.enabled === false && off.json?.days?.length === 0 && offH >= 2 && offH <= 2.25, `off boot: ${off.status} ${off.text.slice(0, 120)}; back on at +6 h: off hours ${offH}, forced ${sum(b6.r.json.days, 'forcedHours')}`);
    // An admin force then a reset on the running server.
    const before = sum(b6.r.json.days, 'forcedHours');
    await http('/api/admin/weather', { token: ADMIN_TOKEN, method: 'POST', body: { cover: 0.6 } });
    const mid = await almanac(b6.g.token);
    await http('/api/admin/weather', { token: ADMIN_TOKEN, method: 'POST', body: { reset: true } });
    const after = await almanac(b6.g.token);
    probe('ALC-3 an admin cover force then reset: forced from the force (a cover force counts too)', sum(mid.json.days, 'forcedHours') > before && sum(after.json.days, 'forcedHours') === sum(mid.json.days, 'forcedHours'), `forced hours ${before} → ${sum(mid.json.days, 'forcedHours')} → ${sum(after.json.days, 'forcedHours')}`);
    await main.stop();
    const kv = await kvOf(dir);
    const keys = kv.kv.filter((r) => r.key.startsWith('almanac:')).map((r) => r.key);
    probe('ALC-4 the data dir: the four almanac keys in world_kv', keys.sort().join() === ['almanac:boots', 'almanac:days', 'almanac:since', 'almanac:snowmen'].filter((k) => keys.includes(k)).join() && keys.includes('almanac:since') && keys.includes('almanac:boots'), `almanac keys ${keys.join(', ')}; all world_kv keys ${kv.kv.map((r) => r.key).join(', ')}`);
  }
  // (2) 70 restarts, 8 h apart: the caps; then the model swapped.
  {
    const dir = tempDir('elsewhere-qa12-alc2-');
    let since = null;
    let last = null;
    const t0 = Date.now();
    for (let i = 0; i < 70; i++) {
      const b = await alcBoot(dir, i * 8 * HOUR);
      since ??= b.r.json.since;
      last = b.r.json;
      if (b.r.json.since !== since) log(`boot ${i}: since moved ${since} → ${b.r.json.since}`);
    }
    await main.stop();
    const kv = await kvOf(dir);
    const v = (k) => {
      const row = kv.kv.find((r) => r.key === k);
      return row ? { n: row.n, val: JSON.parse(row.v) } : null;
    };
    const boots = v('almanac:boots');
    const days = v('almanac:days');
    const sinceKv = v('almanac:since');
    probe('ALC-5 70 restarts 8 h apart: almanac:boots keeps 60, almanac:days ≤ 14, since written once; the response 14 days', boots?.val.length === 60 && (days?.val.length ?? 0) <= 14 && (days?.val.length ?? 0) >= 13 && sinceKv?.val === since && last.days.length === 14 && last.days[0].date >= new Date(since).toISOString().slice(0, 10), `boots ${boots?.val.length} (${boots?.n} bytes), days ${days?.val.length} (${days?.n} bytes), snowmen ${v('almanac:snowmen')?.n ?? 'absent'} bytes, since ${sinceKv?.val === since ? 'unchanged' : `${sinceKv?.val} vs ${since}`} (${sinceKv?.n} bytes); last response ${last.days.length} days ${last.days[0]?.date}..${last.days.at(-1)?.date}, stored ${last.days.filter((d) => d.stored).length}; ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    // The model swapped for the stored days: another seed. Stored days come back as stored; today is recomputed.
    const same = await alcBoot(dir, 69 * 8 * HOUR + 600_000);
    const swapped = await alcBoot(dir, 69 * 8 * HOUR + 1_200_000, { WEATHER_SEED: 'qa12-another-seed' });
    const stored = (r) => r.json.days.filter((d) => d.stored);
    const k = (d) => JSON.stringify([d.date, d.snowHours, d.rainHours, d.maxCover, d.forcedHours, d.offHours]);
    const equal = stored(same.r).length === stored(swapped.r).length && stored(same.r).every((d, i) => k(d) === k(stored(swapped.r)[i]));
    const todayA = same.r.json.days.at(-1);
    const todayB = swapped.r.json.days.at(-1);
    probe('ALC-6 the model swapped (another WEATHER_SEED): every stored day returned exactly as stored', equal && stored(same.r).length >= 13, `${stored(same.r).length} stored days identical: ${equal}; today (recomputed) ${k(todayA)} → ${k(todayB)}`);
    await main.stop();
    const kv2 = await kvOf(dir);
    // Tables and columns against a data dir the cycle 11 candidate wrote, when given.
    const oldRoot = process.env.QA_OLD_ROOT;
    if (oldRoot) {
      const oldDir = tempDir('elsewhere-qa12-c11schema-');
      const { createServer: createOld } = await import(path.join(path.resolve(oldRoot), 'scripts/lib/server.mjs'));
      const old = createOld({ port: PORT + 1, label: 'qa-probes-12-c11', dataDir: oldDir, env: { ...QUIET } });
      await old.start();
      await old.stop();
      const kvOld = await kvOf(oldDir);
      const newCols = kv2.cols.filter((c) => !kvOld.cols.includes(c));
      const goneCols = kvOld.cols.filter((c) => !kv2.cols.includes(c));
      const newKeys = kv2.kv.map((r) => r.key).filter((x) => !kvOld.kv.some((r) => r.key === x));
      probe('ALC-7 persistence schema: the same tables and columns as the cycle 11 candidate; new world_kv keys only almanac:*', newCols.length === 0 && goneCols.length === 0 && kv2.tables.join() === kvOld.tables.join() && newKeys.every((x) => x.startsWith('almanac:')), `${kv2.tables.length} tables, ${kv2.cols.length} columns; new columns ${newCols.join(',') || 'none'}, gone ${goneCols.join(',') || 'none'}; world_kv keys new since cycle 11: ${newKeys.join(', ') || 'none'}`);
    } else probe('ALC-7 persistence schema against cycle 11', 'note', `QA_OLD_ROOT not set: tables ${kv2.tables.join(',')}`);
  }
}

// ---------------------------------------------------------------------------------------------------------
// AB: abuse of the new server surfaces
// ---------------------------------------------------------------------------------------------------------
async function abProbes() {
  await startMain({ ...ALM, BUILD_RANGE: '400', TRUST_PROXY: '1', WEATHER_FORCE: 'snow:1', WEATHER_FORCE_COVER: '0.6', SEASON_FORCE: 'winter' });
  const C = '/api/admin/gazette/compile';
  const noTok = await http(C, { method: 'POST', body: {} });
  const badTok = await http(C, { method: 'POST', body: {}, token: `${ADMIN_TOKEN}x` });
  const near = await http(C, { method: 'POST', body: {}, token: ADMIN_TOKEN.slice(0, -1) });
  probe('AB-1 the admin compile without / with a wrong / a near-miss token → 401, nothing compiled', [noTok, badTok, near].every((r) => r.status === 401), `${noTok.status} / ${badTok.status} / ${near.status}; body "${noTok.text.slice(0, 80)}"`);
  // Events for an issue: a player places a few pieces.
  const G = await guest('Compiler');
  const g = await join(G);
  const t0 = Date.now() - 60_000;
  for (let i = 0; i < 3; i++) await g.place({ kind: 'planter', x: -6 + i * 1.5, z: -14 });
  await sleep(1500);
  const end = Date.now() + 1000;
  const junk = [
    { periodStart: 'abc' },
    { periodStart: -5, periodEnd: 10 },
    { periodStart: 1e20, periodEnd: 1e21 },
    { periodStart: t0, periodEnd: t0 - 1000 },
    { periodStart: { $gt: 0 } },
    { periodStart: [t0], periodEnd: [end] },
    'not json',
  ];
  const jr = [];
  for (const b of junk) {
    const r = typeof b === 'string' ? await http(C, { method: 'POST', raw: b, token: ADMIN_TOKEN }) : await http(C, { method: 'POST', body: b, token: ADMIN_TOKEN });
    jr.push(`${JSON.stringify(b).slice(0, 40)} → ${r.status}${r.json?.existing ? ' existing' : ''}${r.json?.issue ? ` issue ${r.json.issue.periodStart}-${r.json.issue.periodEnd}` : r.json?.issue === null ? ' no issue' : ''}`);
  }
  const health1 = await http('/api/health');
  probe('AB-2 junk compile bodies (strings, negatives, 1e20, end before start, objects, arrays, not JSON): answered, server healthy', health1.status === 200 && !main.logs().some((l) => /TypeError|Unhandled/.test(l)), `${jr.join('; ')}; health ${health1.status}`);
  // A period no junk body above can have compiled.
  const p0 = t0 + 7;
  const all = await Promise.all(Array.from({ length: 10 }, () => http(C, { method: 'POST', body: { periodStart: p0, periodEnd: end }, token: ADMIN_TOKEN })));
  const ids = new Set(all.map((r) => r.json?.issue?.id).filter(Boolean));
  const existing = all.filter((r) => r.json?.existing === true).length;
  const rep = await http(C, { method: 'POST', body: { periodStart: p0, periodEnd: end, replace: true }, token: ADMIN_TOKEN });
  const repStr = await http(C, { method: 'POST', body: { periodStart: p0, periodEnd: end, replace: 'true' }, token: ADMIN_TOKEN });
  probe('AB-3 ten explicit compiles of one period at once → one issue (nine existing); replace: true → a new issue; replace: "true" → the existing one', ids.size === 1 && existing === 9 && rep.json?.issue?.id && !ids.has(rep.json.issue.id) && repStr.json?.existing === true, `statuses ${[...new Set(all.map((r) => r.status))].join(',')}; issue ids ${ids.size}; existing ${existing}; replace:true → ${rep.status} ${rep.json?.issue?.id ? (ids.has(rep.json.issue.id) ? 'the same issue' : 'a new issue') : JSON.stringify(rep.json).slice(0, 80)}${rep.json?.existing ? ' existing' : ''}; replace:"true" → ${repStr.json?.existing ? 'existing' : 'compiled'} ${repStr.json?.issue?.id === rep.json?.issue?.id ? '(the replacement, newest)' : ''}`);
  // The almanac route: methods, a long query, a large header.
  const A = await guest('Prober');
  const post = await http('/api/almanac', { method: 'POST', token: A.token, body: { days: 99 } });
  const del = await http('/api/almanac', { method: 'DELETE', token: A.token });
  const q = await http(`/api/almanac?days=9999&since=0&${'x'.repeat(4000)}=1`, { token: A.token });
  const big = await http('/api/almanac', { token: A.token, headers: { 'x-pad': 'y'.repeat(16_000) } });
  const health2 = await http('/api/health');
  probe('AB-4 the almanac route: POST / DELETE not served, a long query ignored, a 16 KB header answered, server healthy', post.status === 404 && del.status === 404 && q.status === 200 && (q.json?.days?.length ?? 0) <= 14 && health2.status === 200, `POST ${post.status}, DELETE ${del.status}, long query ${q.status} (${q.json?.days?.length} days), 16 KB header ${big.status}, health ${health2.status}`);
  // A snowman placed and removed five times: the day's count.
  const before = (await almanac(A.token)).json?.days?.at(-1)?.snowmen ?? 0;
  const res = [];
  for (let i = 0; i < 5; i++) {
    const p = await g.place({ kind: 'snowman', x: -14.5, z: 5.5 });
    res.push(p.ok ? 'placed' : p.reason);
    if (p.ok) res.push((await g.ask(C2S.buildRemove, { id: p.pieceId })).ok ? 'removed' : 'kept');
    await sleep(1100);
  }
  const after = (await almanac(A.token)).json?.days?.at(-1)?.snowmen ?? 0;
  probe('AB-5 one player places and removes a snowman five times: the almanac counts every placement (removals never subtract, by the brief)', 'note', `today's snowmen ${before} → ${after} for ${res.filter((x) => x === 'placed').length} placements of one snowman (${res.join(',')}); one player can raise the day's count at the build bucket's pace (2/s), so "snowmen went up" counts placements, not snowmen`);
  await g.leave();
}

// ---------------------------------------------------------------------------------------------------------
// GB: the bed map on real pages
// ---------------------------------------------------------------------------------------------------------
async function mapCells(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-testid=garden-map] [data-testid=garden-map-cell]')].map((e) => {
      const r = e.getBoundingClientRect();
      return { id: e.getAttribute('data-plot'), n: e.querySelector('.bedmap__n')?.textContent, row: e.getAttribute('data-row'), stage: e.getAttribute('data-stage'), mine: e.getAttribute('data-mine') === '1', watered: e.getAttribute('data-watered') === '1', text: (e.textContent ?? '').trim(), x: Math.round(r.left), y: Math.round(r.top) };
    }),
  );
}
const sheetTitle = (page) => page.evaluate(() => document.querySelector('[data-testid=panel-garden-box] .sheet__title, [data-testid=panel-garden-plot] .sheet__title')?.textContent ?? '').catch(() => '');
async function openStation(page, id) {
  const name = getInteractable(id).name;
  for (let i = 0; i < 3; i++) {
    if ((await sheetTitle(page)) === name) return;
    if (await page.$('[data-testid=sheet-close]')) await closePanel(page);
    await useThing(page, id, { panel: id === 'station_garden_box' ? 'panel-garden-box' : 'panel-garden-plot', near: 1.0, timeout: 90_000 });
  }
  if ((await sheetTitle(page)) !== name) throw new Error(`${id}: sheet did not open`);
}
async function tapCell(page, id) {
  const name = getInteractable(id).name;
  const s0 = (await snap(page)).local;
  const t0 = Date.now();
  await press(page, `[data-testid=garden-map-cell][data-plot=${id}]`);
  await page.waitForFunction((n) => document.querySelector('[data-testid=panel-garden-plot] .sheet__title')?.textContent === n, name, { timeout: 90_000 });
  const ms = Date.now() - t0;
  const s1 = (await snap(page)).local;
  return { ms, walked: Math.hypot(s1.x - s0.x, s1.z - s0.z) };
}
const reach = (p, id) => Math.hypot(p.x - getInteractable(id).position.x, p.z - getInteractable(id).position.z);
async function gbProbes() {
  await startMain({ GARDEN_ENABLED: '1', GARDEN_DAY_MS: '60000', GARDEN_MIN_PROFILE_AGE_MINUTES: '0', SEASON_PHASE_FORCE: 'late_winter', DAY_LENGTH_MINUTES: '100000' });
  const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, suite: 'qa-probes-12' });
  const errors = [];
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(`try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); localStorage.setItem('elsewhere.ui.v1', JSON.stringify({ state: { controlsHintSeen: true }, version: 1 })); localStorage.setItem('elsewhere.perfPrompt.v1', 'answered:1'); } catch {}`);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 140)));
    await page.goto(`${base}/?autojoin=1&gfx=test`);
    await waitSnap(page, (q) => q?.local?.ready && q.navReady, 'A ready', 120_000);
    // Another player's plant in plot 2 (a protocol gardener), so the map is mixed.
    const P = await guest('Petra Gardener');
    const p = await join(P);
    const walk = async (pl, target, range) => {
      const me = pl.me();
      pl.pos = { x: me.x, z: me.z };
      const route = findPath(pl.pos, target, range);
      for (const wp of route ?? []) {
        for (let guard = 0; guard < 400; guard++) {
          const d = Math.hypot(wp.x - pl.pos.x, wp.z - pl.pos.z);
          if (d < 0.05) break;
          const k = Math.min(1, 0.38 / d);
          pl.pos = { x: pl.pos.x + (wp.x - pl.pos.x) * k, z: pl.pos.z + (wp.z - pl.pos.z) * k };
          pl.room.send(C2S.move, { x: pl.pos.x, z: pl.pos.z, rot: 0, anim: 'run', seq: ++pl.seq });
          await sleep(1000 / 15);
        }
      }
      pl.room.send(C2S.move, { x: pl.pos.x, z: pl.pos.z, rot: 0, anim: 'idle', seq: ++pl.seq });
      await sleep(300);
    };
    await walk(p, getInteractable('station_garden_box').position, 1.0);
    const take = await p.ask(C2S.gardenTake, {});
    await walk(p, getInteractable('garden_plot_2').position, 0.7);
    const plant = await p.ask(C2S.gardenPlant, { plotId: 'garden_plot_2' });
    log(`P take ${take.ok ?? JSON.stringify(take)}, plant ${plant.ok ?? JSON.stringify(plant)}`);
    await openStation(page, 'station_garden_box');
    await sleep(800);
    const cells = await mapCells(page);
    const order = cells.map((c) => c.id.replace('garden_plot_', '')).join('');
    const rowsOk = cells.slice(0, 3).every((c) => c.row === 'front') && cells.slice(3).every((c) => c.row === 'back') && cells[0].y < cells[3].y;
    await page.screenshot({ path: path.join(SHOTS, 'gb-seedbox-map-desktop.jpg'), type: 'jpeg', quality: 82 });
    probe('GB-1 the seed box sheet\'s map: cells 3 · 2 · 1 over 6 · 5 · 4 (front row on top); another player\'s plant shows its stage, not "yours"', order === '321654' && rowsOk && cells.find((c) => c.id === 'garden_plot_2')?.stage === 'seed' && !cells.find((c) => c.id === 'garden_plot_2')?.mine, `order ${order}; rows ${cells.map((c) => c.row[0]).join('')}; plot 2 ${JSON.stringify(cells.find((c) => c.id === 'garden_plot_2'))}; gb-seedbox-map-desktop.jpg`);
    const s0 = (await snap(page)).local;
    // In reach (the seed box's neighbour): which plot is nearest the box? "In reach" is the client's own rule for a
    // tap on a thing (navigation.ts walkToInteract: within the interactable's radius less 0.35 m it interacts at once,
    // else it walks up first), not the server's radius.
    const near = ['garden_plot_1', 'garden_plot_2', 'garden_plot_3', 'garden_plot_4', 'garden_plot_5', 'garden_plot_6'].sort((x, y) => reach(s0, x) - reach(s0, y));
    const tapReach = (id) => (getInteractable(id).radius ?? CONFIG.interaction.radius) - 0.35;
    const inReach = near.find((id) => reach(s0, id) <= tapReach(id));
    const farId = near.at(-1);
    let r1 = null;
    if (inReach) {
      r1 = await tapCell(page, inReach);
      probe('GB-2 a cell in reach opens its plot at once (no walk)', r1.walked < 0.3 && r1.ms < 3000, `${inReach} at ${reach(s0, inReach).toFixed(2)} m: opened in ${r1.ms} ms, walked ${r1.walked.toFixed(2)} m`);
      await closePanel(page);
      await openStation(page, 'station_garden_box');
    } else probe('GB-2 a cell in reach opens its plot at once', 'note', `no plot within a tap's reach (radius less 0.35 m: ${tapReach(near[0]).toFixed(2)} m) of where A stands at the seed box (${near.map((id) => `${id.slice(-1)} ${reach(s0, id).toFixed(2)} m`).join(', ')}): a cell tap there walks a little first, as a tap on the bed in the world does; the in-reach case is e2e:gardenmap check 1's`);
    const r2 = await tapCell(page, farId);
    await sleep(1500);
    const me = (await snap(page)).local;
    const serverMe = await (async () => {
      const others = [...p.room.state.players.values()].filter((q) => q.id !== p.room.sessionId);
      return others[0] ? { x: others[0].x, z: others[0].z } : null;
    })();
    probe('GB-3 a cell out of reach walks and opens that plot; the server position within reach', r2.walked > 0.5 && !!serverMe && reach(serverMe, farId) <= (getInteractable(farId).radius ?? 1.6) + 0.3, `${farId}: ${reach(s0, farId).toFixed(1)} m away at the box; opened after ${r2.ms} ms, walked ${r2.walked.toFixed(1)} m; client at ${reach(me, farId).toFixed(2)} m, server (as P sees A) at ${serverMe ? reach(serverMe, farId).toFixed(2) : '?'} m (station radius ${getInteractable(farId).radius ?? '?'})`);
    // Privacy: the map's text and attributes in A's view hold no profile id or name of P.
    const html = await page.evaluate(() => document.querySelector('[data-testid=garden-map]')?.outerHTML ?? '');
    const leaked = [P.id, P.name, 'Petra'].filter((v) => html.includes(v));
    probe('GB-4 the map in A\'s sheet carries no other player\'s id or name', leaked.length === 0 && html.length > 0, `${html.length} chars of map markup; leaks ${leaked.join(',') || 'none'}`);
    // The known leftover: the last garden result shown on another plot's sheet. A takes a packet at the box (a
    // "take" result), plants in the far plot (a "plant" result there), then taps plot 2's cell: does plot 2's sheet
    // show the plant result of the far plot?
    await closePanel(page);
    await openStation(page, 'station_garden_box');
    await press(page, '[data-testid=garden-take]');
    await sleep(1500);
    await tapCell(page, farId);
    await sleep(500);
    if (await page.$('[data-testid=garden-plant]')) await press(page, '[data-testid=garden-plant]');
    await sleep(1500);
    const here = await page.evaluate(() => document.querySelector('[data-testid=garden-result]')?.textContent ?? null);
    const t2 = await tapCell(page, 'garden_plot_2');
    await sleep(800);
    const there = await page.evaluate(() => ({ title: document.querySelector('[data-testid=panel-garden-plot] .sheet__title')?.textContent, result: document.querySelector('[data-testid=garden-result]')?.textContent ?? null }));
    await page.screenshot({ path: path.join(SHOTS, 'gb-result-on-another-plot-desktop.jpg'), type: 'jpeg', quality: 82 });
    probe('GB-5 (known leftover) the last garden result is shown on another plot\'s sheet', there.result ? 'note' : true, `on ${farId}'s sheet: "${here}"; after tapping plot 2's cell (${t2.ms} ms) its sheet "${there.title}" shows "${there.result}"${there.result ? ' — the far plot\'s result on plot 2\'s sheet (Result reads the store\'s last answer, not keyed by plot)' : ''}; gb-result-on-another-plot-desktop.jpg`);
    await p.leave();
    await ctx.close();
    // GARDEN_ENABLED=0: the map says resting.
    await startMain({ GARDEN_ENABLED: '0', SEASON_PHASE_FORCE: 'late_winter' });
    const ctx2 = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 844 } });
    await ctx2.addInitScript(`try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); localStorage.setItem('elsewhere.ui.v1', JSON.stringify({ state: { controlsHintSeen: true }, version: 1 })); localStorage.setItem('elsewhere.perfPrompt.v1', 'answered:1'); } catch {}`);
    const ph = await ctx2.newPage();
    ph.__touch = true;
    ph.on('pageerror', (e) => errors.push(`phone pageerror ${e.message}`));
    ph.on('console', (m) => m.type() === 'error' && errors.push(`phone ${m.text().slice(0, 140)}`));
    await ph.goto(`${base}/?autojoin=1&gfx=test`);
    await waitSnap(ph, (q) => q?.local?.ready && q.navReady, 'phone ready', 120_000);
    await openStation(ph, 'station_garden_box');
    await sleep(800);
    const paused = await ph.evaluate(() => ({ caption: document.querySelector('[data-testid=garden-map] figcaption')?.textContent, enabled: document.querySelector('[data-testid=garden-map]')?.getAttribute('data-enabled'), stages: [...document.querySelectorAll('[data-testid=garden-map-cell]')].map((e) => e.getAttribute('data-stage')), note: !!document.querySelector('[data-testid=garden-paused]') }));
    await ph.screenshot({ path: path.join(SHOTS, 'gb-paused-map-390x844.jpg'), type: 'jpeg', quality: 82 });
    probe('GB-6 GARDEN_ENABLED=0: the seed box sheet says resting and the map says the garden is resting', paused.note && paused.enabled === '0' && /resting/.test(paused.caption ?? ''), `${JSON.stringify(paused)}; gb-paused-map-390x844.jpg`);
    await ctx2.close();
  } finally {
    await browser.close();
  }
  probe('GB-7 zero console errors', errors.length === 0, errors.slice(0, 4).join(' | ') || 'none');
}
function findPath(from, to, range) {
  const G = 0.5;
  const key = (i, j) => `${i},${j}`;
  const pt = (i, j) => ({ x: i * G, z: j * G });
  const radius = CONFIG.movement.playerRadius + 0.12;
  const walk = new Map();
  const ok = (i, j) => {
    const k = key(i, j);
    if (!walk.has(k)) walk.set(k, isWalkable(pt(i, j), radius));
    return walk.get(k);
  };
  const [si, sj] = [Math.round(from.x / G), Math.round(from.z / G)];
  const h = (i, j) => Math.hypot(i * G - to.x, j * G - to.z);
  const open = [[h(si, sj), 0, si, sj]];
  const came = new Map([[key(si, sj), null]]);
  const cost = new Map([[key(si, sj), 0]]);
  for (let iter = 0; open.length && iter < 400_000; iter++) {
    let bi = 0;
    for (let n = 1; n < open.length; n++) if (open[n][0] < open[bi][0]) bi = n;
    const [, g, i, j] = open.splice(bi, 1)[0];
    if (h(i, j) <= range) {
      const route = [];
      for (let k = key(i, j); k; k = came.get(k)) {
        const [x, z] = k.split(',').map(Number);
        route.unshift(pt(x, z));
      }
      return route;
    }
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const [ni, nj] = [i + di, j + dj];
      if (!ok(ni, nj) || (di && dj && (!ok(i + di, j) || !ok(i, j + dj)))) continue;
      const ng = g + Math.hypot(di, dj) * G;
      const k = key(ni, nj);
      if (ng < (cost.get(k) ?? Infinity)) {
        cost.set(k, ng);
        came.set(k, key(i, j));
        open.push([ng + h(ni, nj), ng, ni, nj]);
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------
// JB: brand-new pages through the real onboarding, one address
// ---------------------------------------------------------------------------------------------------------
const BUSY_TEXT = 'Lots of people are arriving from your network — you’ll be in shortly.';
async function jbProbes() {
  const N = Number(process.env.QA_JB_PAGES ?? 12);
  await startMain({ TRUST_PROXY: '1' });
  const ADDR = '203.0.113.121';
  const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, suite: 'qa-probes-12' });
  const errors = [];
  const pages = [];
  try {
    const t0 = Date.now();
    await Promise.all(Array.from({ length: N }, async (_, i) => {
      await sleep(Math.round((i * 3000) / N));
      const ctx = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, extraHTTPHeaders: { 'x-forwarded-for': ADDR } });
      await ctx.addInitScript(`try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`);
      const page = await ctx.newPage();
      const rec = { i, page, ctx, in: null, lines: [], busy: null, shot: false, err: null };
      pages.push(rec);
      page.on('pageerror', (e) => errors.push(`page ${i}: pageerror ${e.message}`));
      page.on('console', (m) => m.type() === 'error' && !/429|Too Many|Failed to load resource|rate_limited|\[net\]/i.test(m.text()) && errors.push(`page ${i}: ${m.text().slice(0, 120)}`));
      try {
        const tap = (sel) => page.locator(sel).first().tap();
        await page.goto(`${base}/?gfx=test`, { timeout: 60_000 });
        await page.waitForSelector('[data-testid=enter-guest]', { timeout: 60_000 });
        await tap('[data-testid=enter-guest]');
        await page.waitForSelector('[data-testid=customize]', { timeout: 60_000 });
        await tap('[data-testid=customize-save]');
        await page.waitForSelector('[data-testid=name-step]', { timeout: 60_000 });
        await page.fill('[data-testid=name-input]', `Pupil ${i + 1}`);
        await tap('[data-testid=enter-world]');
        rec.entered = Date.now() - t0;
      } catch (e) {
        rec.err = e.message.slice(0, 120);
      }
    }));
    const deadline = Date.now() + 240_000;
    while (Date.now() < deadline && pages.some((r) => r.in === null && !r.err)) {
      for (const r of pages) {
        if (r.in !== null || r.err) continue;
        const st = await r.page.evaluate(() => {
          const q = window.__ELSEWHERE__?.snapshot?.();
          return { c: q?.connection, ready: !!q?.local?.ready, text: document.querySelector('[data-testid=entering-text]')?.textContent ?? null };
        }).catch(() => null);
        if (!st) continue;
        if (st.text && r.lines.at(-1) !== st.text) r.lines.push(st.text);
        if (st.text === BUSY_TEXT && r.busy === null) {
          r.busy = Date.now() - t0;
          if (!pages.some((q) => q.shot)) {
            r.shot = true;
            await r.page.screenshot({ path: path.join(SHOTS, 'jb-onboarding-busy-390x844.jpg'), type: 'jpeg', quality: 82 }).catch(() => undefined);
          }
        }
        if (st.c === 'connected' && st.ready) r.in = Date.now() - t0;
      }
      await sleep(300);
    }
    const ins = pages.filter((r) => r.in !== null);
    const busy = pages.filter((r) => r.busy !== null);
    probe(`JB-1 ${N} brand-new Pixel 7 pages from one address through the real onboarding (no ?autojoin), opened within 3 s`, ins.length === N && pages.every((r) => !r.err), `${ins.length}/${N} in; last in after ${(Math.max(0, ...ins.map((r) => r.in)) / 1000).toFixed(1)} s; ${busy.length} showed the busy line (first after ${busy.length ? (Math.min(...busy.map((r) => r.busy)) / 1000).toFixed(1) : '-'} s)${busy.length ? '; jb-onboarding-busy-390x844.jpg' : ''}; lines seen ${[...new Set(pages.flatMap((r) => r.lines))].map((l) => (l === BUSY_TEXT ? 'busy' : l)).join(' / ')}; errors in onboarding ${pages.filter((r) => r.err).map((r) => `${r.i}: ${r.err}`).join('; ') || 'none'}`);
    probe('JB-2 a page that waited busy shows the new entering line (and every page got in)', busy.length > 0 ? ins.length === N : 'note', busy.length ? `${busy.length} page(s) busy, all in` : 'no page waited busy in this run (the guest-session and join buckets let all of them in)');
    // A returning page's ordinary reconnect (the server restarts under it) never shows the busy line.
    const keep = ins[0];
    if (keep) {
      for (const r of pages) if (r !== keep) await r.ctx.close().catch(() => undefined);
      const seen = [];
      const stop = { on: true };
      const watch = (async () => {
        while (stop.on) {
          const t = await keep.page.evaluate(() => document.body.innerText).catch(() => '');
          if (t.includes(BUSY_TEXT)) seen.push(Date.now());
          await sleep(200);
        }
      })();
      await main.restart();
      await waitSnap(keep.page, (q) => q?.connection === 'connected' && q.local?.ready, 'reconnected', 90_000).catch(() => null);
      await sleep(2000);
      stop.on = false;
      await watch;
      const s = await snap(keep.page).catch(() => null);
      probe('JB-3 a returning page\'s ordinary reconnect (server restart) never shows the busy line', seen.length === 0 && s?.connection === 'connected', `reconnected ${s?.connection}; busy line seen ${seen.length} time(s)`);
    }
  } finally {
    await browser.close();
  }
  probe('JB-4 zero page errors (429 / connection lines excepted)', errors.length === 0, errors.slice(0, 4).join(' | ') || 'none');
}

// ---------------------------------------------------------------------------------------------------------
// OLD: the cycle 11 candidate's client and server around this one
// ---------------------------------------------------------------------------------------------------------
async function snapshotPieces(pl) {
  const k = pl.got.length;
  pl.room.send(C2S.buildSync, {});
  const rows = [];
  for (let i = 0; i < 200; i++) {
    const chunks = pl.got.slice(k).filter((g) => g.type === S2C.buildSnapshot);
    const last = chunks.at(-1);
    if (last?.m?.done) {
      const from = chunks.map((c) => c.m.reset).lastIndexOf(true);
      for (const c of chunks.slice(from)) rows.push(...c.m.pieces);
      return rows;
    }
    await sleep(50);
  }
  throw new Error('no build snapshot');
}
async function oldProbes() {
  const oldRoot = process.env.QA_OLD_ROOT;
  if (!oldRoot) return probe('OLD the cycle 11 candidate', 'note', 'QA_OLD_ROOT not set: skipped');
  const root = path.resolve(oldRoot);
  const oldDist = path.join(root, 'client/dist');
  const oldBuild = readFileSync(path.join(oldDist, 'build-id.txt'), 'utf8').trim();
  const oldHead = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  // (d) the protocol.
  const diff = execFileSync('git', ['diff', '--stat', oldHead, 'HEAD', '--', 'shared/src/config.ts'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const oldProto = (await import(pathToFileURL(path.join(root, 'shared/dist/index.js')).href)).CONFIG.protocolVersion;
  probe('OLD-d git diff <cycle 11> -- shared/src/config.ts is empty; protocolVersion equal', diff === '' && oldProto === CONFIG.protocolVersion, `old ${oldHead} (client build ${oldBuild}); diff "${diff || 'empty'}"; protocol ${oldProto} → ${CONFIG.protocolVersion}`);
  const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, suite: 'qa-probes-12' });
  const PREFS = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); localStorage.setItem('elsewhere.ui.v1', JSON.stringify({ state: { controlsHintSeen: true }, version: 1 })); localStorage.setItem('elsewhere.perfPrompt.v1', 'answered:1'); } catch {}`;
  try {
    // (a) the old client against this server.
    {
      await startMain({ CLIENT_DIST: oldDist, BUILD_RANGE: '400', GARDEN_ENABLED: '1', GARDEN_DAY_MS: '60000', GARDEN_MIN_PROFILE_AGE_MINUTES: '0', SEASON_PHASE_FORCE: 'late_winter', WEATHER_ENABLED: '1', WEATHER_SEED: 'qa12-old' });
      const errors = [];
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await ctx.addInitScript(PREFS);
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 140)));
      const frames = [];
      page.on('websocket', (ws) => ws.on('framereceived', (f) => typeof f.payload === 'string' && /protocol_mismatch/.test(f.payload) && frames.push(f.payload.slice(0, 80))));
      await page.goto(`${base}/?autojoin=1&gfx=test`);
      const s = await waitSnap(page, (q) => q?.local?.ready && q.navReady && q.build?.synced, 'old client ready on this server', 120_000).catch((e) => ({ err: e.message }));
      const served = await page.evaluate(() => fetch('/build-id.txt').then((r) => r.text())).catch(() => '?');
      const ok1 = !s.err && s.connection === 'connected' && !s.update?.outdated;
      probe('OLD-a1 the cycle 11 client against the cycle 12 server: guest join, no protocol_mismatch, no Reload card', ok1 && frames.length === 0, `served build ${served.trim()} (old ${oldBuild}); connection ${s.connection ?? s.err}; update ${JSON.stringify(s.update ?? null)}; protocol_mismatch frames ${frames.length}`);
      // Four walls by a drag (as e2e:drag: the dock's line mode, then mouse down-move-up between two ground points).
      const { openBuild, choosePiece, closeBuild, screenOf, cameraSettled, hopToward, zoomOut } = await import('./lib/browser.mjs');
      let wallsMsg = '';
      let walls = 0;
      try {
        // e2e:drag's site (the Town Square refuses building).
        await hopToward(page, { x: 19, z: -21 }, 1.0, 240_000);
        await openBuild(page);
        await zoomOut(page, 1);
        await choosePiece(page, 'wall', { category: 'structure' });
        await press(page, '[data-testid=build-drag-line]');
        await waitSnap(page, (q) => q.buildDrag?.mode === 'line', 'line mode', 10_000);
        const from = { x: 16, z: -28 };
        const to = { x: 22, z: -28 }; // 2 m walls: four along 6 m (centres 16, 18, 20, 22)
        await cameraSettled(page).catch(() => undefined);
        const a = await screenOf(page, from.x, from.z, groundHeight(from.x, from.z));
        const b = await screenOf(page, to.x, to.z, groundHeight(to.x, to.z));
        const n0 = (await snap(page)).build.count;
        await page.mouse.move(a.x, a.y, { steps: 2 });
        await page.mouse.down();
        for (let i = 1; i <= 10; i++) {
          await page.mouse.move(a.x + ((b.x - a.x) * i) / 10, a.y + ((b.y - a.y) * i) / 10);
          await sleep(25);
        }
        await page.mouse.up();
        const done = await waitSnap(page, (q) => q.buildDrag?.queue?.phase !== 'running' && q.buildDrag?.view?.phase === 'done', 'drag done', 40_000).catch(() => null);
        await sleep(1500);
        walls = (await snap(page)).build.count - n0;
        wallsMsg = `line drag (${from.x}, ${from.z}) → (${to.x}, ${to.z}): ${walls} wall(s) placed; drag ${done?.buildDrag?.queue?.text}; refusals ${JSON.stringify((done?.buildDrag?.queue?.items ?? []).map((i) => i.reason ?? i.label ?? i.state)).slice(0, 200)}`;
        await page.screenshot({ path: path.join(SHOTS, 'old-a-walls-cycle11-client.jpg'), type: 'jpeg', quality: 80 });
      } catch (e) {
        wallsMsg = `drag failed: ${e.message.slice(0, 160)}`;
      } finally {
        await closeBuild(page).catch(() => undefined);
      }
      probe('OLD-a2 the cycle 11 client drags a row of walls on the cycle 12 server', walls >= 3, wallsMsg);
      // Garden take / plant / water by the old client's own garden sheet.
      let garden = '';
      try {
        await openStation(page, 'station_garden_box');
        await press(page, '[data-testid=garden-take]');
        await waitSnap(page, (q) => q.garden?.packet, 'packet', 20_000);
        await closePanel(page);
        const plot = 'garden_plot_1';
        await openStation(page, plot);
        await press(page, '[data-testid=garden-plant]');
        await waitSnap(page, (q) => q.garden?.plots?.find((x) => x.id === plot)?.stage === 'seed', 'planted', 20_000);
        await sleep(600);
        if (await page.$('[data-testid=garden-water]')) await press(page, '[data-testid=garden-water]');
        await sleep(1500);
        const last = (await snap(page)).garden?.last;
        garden = `take ok, plant ok, water ${JSON.stringify(last)}`;
        await closePanel(page);
      } catch (e) {
        garden = `failed: ${e.message.slice(0, 160)}`;
      }
      probe('OLD-a3 the cycle 11 client takes, plants and waters in the garden on the cycle 12 server', /^take ok, plant ok, water \{"reqId":\d+,"action":"water","ok":true/.test(garden), garden);
      // The Gazette's three tabs (the old client has no Almanac tab).
      let tabs = [];
      try {
        await page.locator('[data-testid=nav-gazette]').first().click();
        await page.waitForSelector('[data-testid=panel-gazette]', { timeout: 15_000 });
        tabs = await page.$$eval('[data-testid=panel-gazette] [role=radio]', (els) => els.map((e) => e.textContent.trim()));
        for (const t of tabs) {
          await page.locator('[data-testid=panel-gazette] [role=radio]', { hasText: t }).click();
          await sleep(800);
        }
        await page.screenshot({ path: path.join(SHOTS, 'old-a-gazette-cycle11-client.jpg'), type: 'jpeg', quality: 80 });
      } catch (e) {
        tabs.push(`failed: ${e.message.slice(0, 80)}`);
      }
      probe('OLD-a4 the cycle 11 client\'s Gazette: its three tabs on the cycle 12 server; zero console errors', tabs.length === 3 && errors.length === 0, `tabs ${tabs.join(' / ')}; console errors ${errors.slice(0, 3).join(' | ') || 'none'}`);
      await ctx.close();
    }
    // (b) an old page on the old server across a "deploy" to this server; (c) rollback.
    {
      if (main) await main.stop();
      main = null;
      const { createServer: createOld } = await import(path.join(root, 'scripts/lib/server.mjs'));
      const dir = tempDir('elsewhere-qa12-old-');
      const env = { ...QUIET, BUILD_RANGE: '400', GARDEN_ENABLED: '1', GARDEN_DAY_MS: '60000', GARDEN_MIN_PROFILE_AGE_MINUTES: '0', WEATHER_ENABLED: '1', WEATHER_SEED: 'qa12-old', SEASON_PHASE_FORCE: 'late_winter' };
      const old = createOld({ port: PORT, label: 'qa-probes-12-c11', dataDir: dir, env: { ...env, CLIENT_DIST: oldDist } });
      await old.start();
      base = old.url;
      const errors = [];
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await ctx.addInitScript(PREFS);
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 160)));
      await page.goto(`${base}/?autojoin=1&gfx=test`);
      await waitSnap(page, (q) => q?.local?.ready && q.build?.synced, 'old page on the old server', 120_000);
      const D = await guest('Dahlia');
      const d = await join(D);
      const placed = [await d.place({ kind: 'planter', x: -4, z: -14 }), await d.place({ kind: 'flower_bed', x: -7, z: -14 }), await d.place({ kind: 'wall_window', x: -10, z: -16, rot: 0 })];
      placed.push(await d.place({ kind: 'window_box', x: -10, z: -16, rot: 0 }));
      await sleep(1500);
      const before = await snapshotPieces(d);
      await d.leave();
      await old.stop();
      // The deploy serves this build's client, as a real one does (the old page may show its update pill).
      main = createServer({ port: PORT, label: 'qa-probes-12', dataDir: dir, env });
      await main.start();
      base = main.url;
      const tDeploy = Date.now();
      const s = await waitSnap(page, (q) => q?.connection === 'connected' && q.local?.ready && q.build?.synced && q.build.count >= before.length, 'old page rejoined the new server', 120_000).catch((e) => ({ err: e.message }));
      const card = !!(await page.$('[data-testid=outdated-card]'));
      // A new piece placed on the new server reaches the old page.
      const d2 = await join(D);
      const more = await d2.place({ kind: 'planter', x: -2, z: -14 });
      await sleep(2000);
      const s2 = await snap(page).catch(() => null);
      await page.screenshot({ path: path.join(SHOTS, 'old-b-cycle11-page-after-deploy.jpg'), type: 'jpeg', quality: 80 });
      const typeErr = errors.filter((e) => /TypeError|pageerror/.test(e));
      probe('OLD-b a cycle 11 page open across the deploy to the cycle 12 server (same port and data dir): rejoins without the Reload card, no TypeError', !s.err && !card && typeErr.length === 0 && s2?.build?.count === before.length + (more.ok ? 1 : 0), `rejoined ${s.err ? s.err : `after ${Math.round((Date.now() - tDeploy) / 1000)} s`}; Reload card ${card}; update ${JSON.stringify(s2?.update ?? null)}; pieces ${before.length} before, ${s2?.build?.count} after (+1 placed live: ${more.ok}); TypeErrors ${typeErr.join(' | ') || 'none'}; other console lines ${errors.length - typeErr.length} (connection lines while the server was away)`);
      // Garden state on cycle 12 (a seed) for the rollback.
      const G = await guest('Rollback Gardener');
      const g = await join(G);
      g.pos = null;
      const walk = async (pl, target, range) => {
        const me = pl.me();
        pl.pos = { x: me.x, z: me.z };
        for (const wp of findPath(pl.pos, target, range) ?? []) {
          for (let guard = 0; guard < 400; guard++) {
            const dd = Math.hypot(wp.x - pl.pos.x, wp.z - pl.pos.z);
            if (dd < 0.05) break;
            const k = Math.min(1, 0.38 / dd);
            pl.pos = { x: pl.pos.x + (wp.x - pl.pos.x) * k, z: pl.pos.z + (wp.z - pl.pos.z) * k };
            pl.room.send(C2S.move, { x: pl.pos.x, z: pl.pos.z, rot: 0, anim: 'run', seq: ++pl.seq });
            await sleep(1000 / 15);
          }
        }
        pl.room.send(C2S.move, { x: pl.pos.x, z: pl.pos.z, rot: 0, anim: 'idle', seq: ++pl.seq });
        await sleep(300);
      };
      await walk(g, getInteractable('station_garden_box').position, 1.0);
      const take = await g.ask(C2S.gardenTake, {});
      await walk(g, getInteractable('garden_plot_4').position, 0.7);
      const plant = await g.ask(C2S.gardenPlant, { plotId: 'garden_plot_4' });
      const almanacBody = await almanac(G.token);
      const after12 = await snapshotPieces(g);
      await g.leave();
      await d2.leave();
      await ctx.close();
      await main.stop();
      const kv12 = await kvOf(dir);
      // (c) rollback: the old server on the cycle-12-written data dir.
      const back = createOld({ port: PORT, label: 'qa-probes-12-c11-rollback', dataDir: dir, env: { ...env, CLIENT_DIST: oldDist } });
      await back.start();
      base = back.url;
      const H = await guest('After Rollback');
      const h = await join(H);
      const rows = await snapshotPieces(h);
      const garden = h.got.filter((q) => q.type === S2C.garden).at(-1)?.m;
      const plot4 = garden?.plots?.find((q) => q.id === 'garden_plot_4');
      const key = (r) => `${r[0]}:${r[1]}:${r[2]}:${r[3]}:${r[4]}:${r[5]}:${r[6]}`;
      const same = after12.length === rows.length && after12.every((r) => rows.some((q) => key(q) === key(r)));
      const oldAlm = await http('/api/almanac', { token: H.token });
      const errLines = back.logs().filter((l) => /error|TypeError|almanac/i.test(l) && !/rate|ECONNRESET/i.test(l));
      await h.leave();
      await back.stop();
      const kvBack = await kvOf(dir);
      const almKeys = (kv) => kv.kv.filter((r) => r.key.startsWith('almanac:')).map((r) => `${r.key}=${r.n}`).join(',');
      probe('OLD-c rollback: the cycle 11 server boots the cycle-12-written data dir: the same pieces and garden, no error line, the almanac keys ignored (left as they were)', same && plot4?.stage === 'seed' && errLines.length === 0 && oldAlm.status === 404 && almKeys(kv12) === almKeys(kvBack) && take.ok && plant.ok, `cycle 12 almanac ${almanacBody.status}; pieces ${after12.length} on cycle 12, ${rows.length} after the rollback, rows identical ${same}; plot 4 ${plot4?.stage ?? JSON.stringify(plot4)}; the old server's /api/almanac ${oldAlm.status}; almanac keys before ${almKeys(kv12)} / after ${almKeys(kvBack)}; error lines ${errLines.slice(0, 3).join(' | ') || 'none'}`);
    }
  } finally {
    await browser.close();
  }
}

const t0 = Date.now();
try {
  log(`port ${PORT}; load ${load()}; build ${readFileSync(path.join(ROOT, 'client/dist/build-id.txt'), 'utf8').trim()}`);
  if (want('bm')) await bmProbes();
  if (want('bm0')) await bm0Probes();
  if (want('al')) await alProbes();
  if (want('alc')) await alcProbes();
  if (want('ab')) await abProbes();
  if (want('gb')) await gbProbes();
  if (want('jb')) await jbProbes();
  if (want('old')) await oldProbes();
} catch (err) {
  probe('script', false, String(err?.stack ?? err).slice(0, 600));
} finally {
  if (main) await main.stop();
  if (existsSync(path.join(ROOT, 'node_modules/.qa12-bm0'))) rmSync(path.join(ROOT, 'node_modules/.qa12-bm0'), { recursive: true, force: true });
}
const fails = results.filter((r) => r.tag === 'FAIL');
log(`${results.length} probes, ${fails.length} FAIL, ${results.filter((r) => r.tag === 'NOTE').length} NOTE in ${((Date.now() - t0) / 1000).toFixed(0)} s; load ${load()}`);
process.exit(fails.length ? 1 : 0);
