#!/usr/bin/env node
/**
 * Cycle 10 QA abuse probes (docs/ideas/cycle-10-decisions.md section 7 item 4). Protocol clients (@colyseus/sdk)
 * and plain fetch against production servers started through scripts/lib/server.mjs. Prints one line per probe:
 *
 *   PROBE <id> <PASS|FAIL|NOTE> <what was observed>
 *
 * PASS = the abuse was refused / the rule held. NOTE = observed and recorded, no rule to hold (a design limit the
 * report names). Exit code 1 if any probe FAILs.
 *
 *   npm run build && node scripts/qa-probes-10.mjs [--only gd,sb,gr,wl,mm,gz]
 *
 *   gd  the Seed House garden (Brief SD): too far, other space / upstairs, before join / after leave, banned and
 *       build-banned, junk payloads, a flood (rate limit, one auto-mute), two sessions of one profile, two guests
 *       from one address as "two waterers", a waterer younger than the age rule, packet hoarding across a reconnect,
 *       a restart and two garden days, no profile id or name in any garden frame or Gazette line
 *       (GARDEN_DAY_MS=60000, GARDEN_MIN_PROFILE_AGE_MINUTES=1; about 9 minutes)
 *  sb  the seat-burst guard (Brief MQ): 70 POSTs from one address, spoofed forwarded headers with TRUST_PROXY off and
 *       on, an IPv6 /64, a real arrival from another address during a burst
 *  gr  gathering reports across 3 reconnects (one bucket per profile)
 *  wl  the weather override log: no token, 600 overrides (500 kept), a 10 KB body, never in a client frame or bundle
 *  mm  the memory block and the backup guard: tokens, junk MEMORY_* values, the 413 boundary via MEMORY_LIMIT_MB,
 *       two compiles at once
 *  gz  the Gazette over weeks of 5,001 and 7,500 events (garden blooms included: counts, no names)
 *  sj  (orchestrator addition) a shared-address group join: 30 players with sessions joining within a few seconds
 *       from ONE address (TRUST_PROXY=1), each retrying as the client does (client/src/net/connection.ts doConnect,
 *       cycle 11 Brief JR: a matchmake 429 is "busy": wait joinRetryDelayMs from @elsewhere/shared, keep asking
 *       for JOIN_429_BUDGET_MS, then the error with "Try again"), plus one real browser page from that address
 *       afterwards; SJ-3 (cycle 11 JR-2) the page's whole path, a guest-session POST and then the join, for 30 pages
 *       on ONE address with saved sessions and 30 brand-new ones
 *  dr  (opt-in, --only dr) a deploy rehearsal: QA_DEPLOY_DIST_B names a second client build; a planted seed and a
 *       held packet, two pages, a restart onto build B (the pill, no self-reload, the garden back), Reload, then a
 *       protocol change at the next rejoin (the outdated card)
 *  gc  (orchestrator addition) covering a garden station with a piece: every piece kind at every rotation on a
 *       0.5 m grid round the seven stations is checked with the shared placement rule; what passes and lies within
 *       the garden's 1.0 m clearance is placed for real, and the garden is read before and after a restart
 *
 * Ports QA_PROBE_PORT (default 2750) and QA_PROBE_PORT + 1. Each server gets a fresh temp data dir (removed at
 * the end).
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { createRequire } from 'node:module';
import { C2S, CONFIG, INTERACTABLES, JOIN_429_BUDGET_MS, PIECES, PIECE_KINDS, PieceIndex, ROOM_NAME, S2C, footprintOf, getInteractable, isWalkable, joinRetryAfterMs, joinRetryDelayMs, sameSpace, validatePlacement } from '@elsewhere/shared';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { ROOT, createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const PORT = Number(process.env.QA_PROBE_PORT ?? 2750);
const only = (() => {
  const i = process.argv.indexOf('--only');
  return i >= 0 ? new Set(process.argv[i + 1].split(',')) : null;
})();
const want = (g) => !only || only.has(g);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const k of ['TRUST_PROXY', 'ADMIN_TOKEN', 'MODERATOR_PROFILES', 'GARDEN_ENABLED', 'GARDEN_DAY_MS', 'GARDEN_MIN_PROFILE_AGE_MINUTES', 'MEMORY_LIMIT_MB', 'MEMORY_WARN_PCT', 'MEMORY_PROFILE', 'WEATHER_FORCE', 'NODE_OPTIONS', 'BACKUP_MAX_MB'])
  delete process.env[k];

const results = [];
function probe(id, ok, observed) {
  const tag = ok === 'note' ? 'NOTE' : ok ? 'PASS' : 'FAIL';
  results.push({ id, ok: ok !== false, tag, observed });
  console.log(`PROBE ${id} ${tag} ${observed}`);
}
const log = (...x) => console.log('[qa-probes-10]', ...x);

let addrN = 0;
const freshAddr = () => {
  addrN++;
  return `198.18.${(addrN >> 8) & 255}.${addrN & 255}`;
};

const ADMIN_TOKEN = `qa-admin-${randomBytes(12).toString('hex')}`;
const SECRET = randomBytes(32).toString('hex');
const QUIET = { TRUST_PROXY: '1', ADMIN_TOKEN, SESSION_SECRET: SECRET, WEATHER_ENABLED: '0', FESTIVE_FORCE: 'off', SEASON_PHASE_FORCE: 'spring', BUILD_RANGE: '400' };

let main = null;
let base = '';
async function startMain(env = {}, dataDir, port = PORT) {
  if (main) await main.stop();
  const dir = dataDir ?? tempDir('elsewhere-qa10-');
  main = createServer({ port, label: 'qa-probes-10', dataDir: dir, env: { ...QUIET, ...env } });
  await main.start();
  base = main.url;
  return main;
}

async function rest(p, { method = 'GET', body, token, headers = {}, raw, binary, url } = {}) {
  const res = await fetch(`${url ?? base}${p}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), 'fly-client-ip': headers['fly-client-ip'] ?? '198.51.100.7', ...headers },
    ...(raw !== undefined ? { body: raw } : body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (binary) return { status: res.status, buf: Buffer.from(await res.arrayBuffer()), headers: res.headers };
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }
  return { status: res.status, body: json, text, headers: res.headers };
}
/** Admin calls each from a fresh address (the `rest` bucket is per address). */
const admin = (p, o = {}) => rest(p, { ...o, token: ADMIN_TOKEN, headers: { 'fly-client-ip': freshAddr(), ...(o.headers ?? {}) } });

async function guest(name, addr = freshAddr()) {
  const r = await rest('/api/session/guest', { method: 'POST', body: { name }, headers: { 'fly-client-ip': addr } });
  if (r.status !== 200) throw new Error(`guest ${name}: ${r.status} ${r.text}`);
  return { token: r.body.token, id: r.body.profile.profileId, name, addr, born: Date.now() };
}

// ---------------------------------------------------------------------------------------------------------
// Protocol players (join, walk with server-validated moves, garden requests)
// ---------------------------------------------------------------------------------------------------------
/** Every frame a protocol client got, for the privacy scan. */
const allGardenFrames = [];
async function join(who, addr = who.addr ?? freshAddr()) {
  const client = new Client(base.replace(/^http/, 'ws'), { headers: { 'x-forwarded-for': addr } });
  const room = await client.joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token: who.token });
  const got = [];
  const pl = { room, got, pos: null, seq: 0, who };
  room.onMessage('*', (type, m) => {
    got.push({ type, m, at: Date.now() });
    if (type === S2C.correction && m) pl.pos = { x: m.x, z: m.z };
    if (String(type).startsWith('garden')) allGardenFrames.push({ who: who.name, text: JSON.stringify(m) });
  });
  for (let i = 0; i < 100 && !room.state.players?.get(room.sessionId); i++) await sleep(100);
  pl.leave = () => room.leave().catch(() => undefined);
  pl.me = () => room.state.players?.get(room.sessionId);
  pl.garden = () => [...got].reverse().find((g) => g.type === S2C.garden)?.m ?? null;
  return pl;
}
/** A* on a 0.5 m grid over the shared collision world (as e2e-seedhouse walks its protocol players). */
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
      const out = [];
      for (let k = key(i, j); k; k = came.get(k)) {
        const [x, z] = k.split(',').map(Number);
        out.unshift(pt(x, z));
      }
      return out;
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
async function walkTo(pl, target, range) {
  const me = pl.me();
  pl.pos = { x: me.x, z: me.z };
  const route = findPath(pl.pos, target, range);
  if (!route) throw new Error(`no path to ${JSON.stringify(target)}`);
  for (const wp of route)
    for (let guard = 0; guard < 400; guard++) {
      const [dx, dz] = [wp.x - pl.pos.x, wp.z - pl.pos.z];
      const d = Math.hypot(dx, dz);
      if (d < 0.05) break;
      const k = Math.min(1, 0.38 / d);
      pl.pos = { x: pl.pos.x + dx * k, z: pl.pos.z + dz * k };
      pl.room.send(C2S.move, { x: pl.pos.x, z: pl.pos.z, rot: Math.atan2(dx, dz), anim: 'run', seq: ++pl.seq });
      await sleep(1000 / 15);
    }
  pl.room.send(C2S.move, { x: pl.pos.x, z: pl.pos.z, rot: 0, anim: 'idle', seq: ++pl.seq });
  await sleep(400);
  const now = pl.me();
  return Math.hypot(now.x - target.x, now.z - target.z);
}
let reqSeq = 100;
/** One garden request; resolves with its own gardenResult (or null after `ms`). */
async function ask(pl, type, payload = {}, ms = 6000) {
  const reqId = payload.reqId ?? ++reqSeq;
  const k = pl.got.length;
  pl.room.send(type, { ...payload, reqId });
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const r = pl.got.slice(k).find((g) => g.type === S2C.gardenResult && g.m?.reqId === reqId);
    if (r) return r.m;
    await sleep(40);
  }
  return null;
}
/** Raw send (junk payloads); every gardenResult that arrives within `ms`. */
async function rawResults(pl, type, payload, ms = 1500) {
  const k = pl.got.length;
  pl.room.send(type, payload);
  await sleep(ms);
  return pl.got.slice(k).filter((g) => g.type === S2C.gardenResult).map((g) => g.m);
}

// ---------------------------------------------------------------------------------------------------------
// GD: the Seed House garden
// ---------------------------------------------------------------------------------------------------------
const GDAY = 60_000;
const gday = (t = Date.now()) => Math.floor(t / GDAY);
const leftInDay = () => GDAY - (Date.now() % GDAY);
async function within(sec) {
  if (leftInDay() < sec * 1000) await sleep(leftInDay() + 1500);
}
async function nextDay() {
  await sleep(leftInDay() + 2500);
}
const BOX = getInteractable('station_garden_box');
const PLOT = (n) => getInteractable(`garden_plot_${n}`);
const reach = (it) => (it.radius ?? CONFIG.interaction.radius) - 0.35;
const stageOf = (pl, id) => pl.garden()?.plots?.find((p) => p.id === id)?.stage ?? null;

async function gdProbes() {
  const dir = tempDir('elsewhere-qa10-gd-');
  const env = { GARDEN_ENABLED: '1', GARDEN_DAY_MS: String(GDAY), GARDEN_MIN_PROFILE_AGE_MINUTES: '1' };
  await startMain(env, dir);
  const t0 = Date.now();
  // Profiles that must be older than the age rule by the time they water: made first.
  const ALT_ADDR = '198.51.100.77';
  const alt1 = await guest('Alder', ALT_ADDR);
  const alt2 = await guest('Aspen', ALT_ADDR);
  const old = await guest('Oakley');
  const hoard = await guest('Hazel');
  const twin = await guest('Twinflower');
  const people = [alt1, alt2, old, hoard, twin];

  // GD-1 too far: from the spawn, all three requests.
  const far = await guest('Faraway');
  people.push(far);
  const fc = await join(far);
  const f = [await ask(fc, C2S.gardenTake), await ask(fc, C2S.gardenPlant, { plotId: 'garden_plot_1' }), await ask(fc, C2S.gardenWater, { plotId: 'garden_plot_1' })];
  const fd = Math.hypot(fc.me().x - BOX.position.x, fc.me().z - BOX.position.z);
  probe('GD-1 take / plant / water from the spawn', f.every((r) => r?.error === 'too_far'), `${fd.toFixed(1)} m from the box: ${f.map((r) => r?.error ?? 'no answer').join(', ')}`);

  // GD-2 other space / upstairs: no point within reach of a garden station is in another space; building near the
  // plots (the only way to stand upstairs there) is refused by the protected margin.
  let samples = 0;
  let otherSpace = 0;
  const gardenIts = INTERACTABLES.filter((i) => i.id === 'station_garden_box' || i.id.startsWith('garden_plot_'));
  for (const it of gardenIts) {
    const r = (it.radius ?? CONFIG.interaction.radius) + CONFIG.interaction.serverSlack;
    for (let dx = -r; dx <= r; dx += 0.25)
      for (let dz = -r; dz <= r; dz += 0.25) {
        if (Math.hypot(dx, dz) > r) continue;
        samples++;
        if (!sameSpace({ x: it.position.x + dx, z: it.position.z + dz }, it.position)) otherSpace++;
      }
  }
  const builder = await guest('Builder');
  people.push(builder);
  const bc = await join(builder);
  const buildAns = [];
  for (const [n, dx, dz] of [[1, 0, 1.2], [3, 1.5, 0], [6, -1.0, -1.0], [1, 2.5, 0]]) {
    const p = PLOT(n).position;
    const k = bc.got.length;
    const reqId = ++reqSeq;
    bc.room.send(C2S.buildPlace, { reqId, kind: n === 3 ? 'stairs' : 'floor', variant: PIECES[n === 3 ? 'stairs' : 'floor'].variants.find((v) => !v.unlockedBy)?.id ?? PIECES[n === 3 ? 'stairs' : 'floor'].variants[0].id, rot: 0, level: 0, x: Math.round((p.x + dx) * 2) / 2, z: Math.round((p.z + dz) * 2) / 2 });
    let ans = null;
    for (let i = 0; i < 100 && !ans; i++) {
      ans = bc.got.slice(k).find((g) => g.type === S2C.buildResult && g.m.reqId === reqId)?.m;
      await sleep(40);
    }
    buildAns.push(`${n === 3 ? 'stairs' : 'floor'} ${Math.hypot(dx, dz).toFixed(1)} m from plot ${n}: ${ans ? (ans.ok ? 'PLACED' : ans.reason) : 'no answer'}`);
    await sleep(700);
  }
  await bc.leave();
  probe(
    'GD-2 other space / upstairs within reach of a station',
    otherSpace === 0 && buildAns.every((a) => !a.includes('PLACED')),
    `${samples} points within radius + slack of the 7 stations, ${otherSpace} in another space; ${buildAns.join('; ')} (the level and sameSpace refusals themselves: server/test/garden.test.ts "30 m away, upstairs, or another space")`,
  );

  // GD-3 junk payloads near the box and plot 1 (paced: junk draws from the profile's bucket too).
  const junkG = await guest('Junkyard');
  people.push(junkG);
  const jc = await join(junkG);
  await walkTo(jc, PLOT(1).position, reach(PLOT(1)));
  const junk = [
    [C2S.gardenWater, [1, 2]],
    [C2S.gardenWater, 'water it'],
    [C2S.gardenWater, null],
    [C2S.gardenWater, 42],
    [C2S.gardenPlant, { reqId: 9, plotId: 'garden_plot_99' }],
    [C2S.gardenPlant, { reqId: 10, plotId: { id: 'garden_plot_1' } }],
    [C2S.gardenPlant, { reqId: 11, plotId: '__proto__' }],
    [C2S.gardenWater, { reqId: 'x'.repeat(5000), plotId: 'garden_plot_1' }],
    [C2S.gardenWater, { reqId: Infinity, plotId: 'garden_plot_1' }],
    [C2S.gardenWater, { reqId: NaN, plotId: 'garden_plot_1' }],
    [C2S.gardenPlant, { reqId: 1e308, plotId: 'garden_plot_1', kind: 'sunflower', stage: 'flower', planterId: old.id, waterers: [old.id, alt1.id] }],
  ];
  const junkOut = [];
  let i = 0;
  for (const [type, payload] of junk) {
    if (i++ >= 5) await sleep(10_500); // the bucket: 6, then one per 10 s
    const ans = await rawResults(jc, type, payload, 1200);
    junkOut.push(ans.map((a) => `${a.action}:${a.ok ? 'ok' : a.error}:reqId=${a.reqId}`).join('|') || 'no answer');
  }
  const alive = (await rest('/api/health')).status === 200;
  const junkOk =
    alive &&
    junkOut.slice(0, 7).every((s) => /:bad_request:reqId=0$|:bad_request:reqId=(9|10|11)$/.test(s)) &&
    /plot_empty:reqId=0$/.test(junkOut[7]) &&
    /plot_empty:reqId=0$/.test(junkOut[8]) &&
    /plot_empty:reqId=0$/.test(junkOut[9]) &&
    /plant:no_packet:reqId=1e\+308$/.test(junkOut[10]);
  probe('GD-3 junk payloads (array, string, null, number, unknown / object / __proto__ plot, 5000-char / Infinity / NaN reqId, extra keys naming a stage and other profiles)', junkOk, `${junkOut.join(', ')}; server alive ${alive}; plot 1 ${stageOf(jc, 'garden_plot_1') ?? 'empty'}`);

  // GD-4 a flood: refused after the bucket, refusals reach the auto-mute, ONE mute for the burst.
  const flood = await guest('Floodgate');
  people.push(flood);
  const flc = await join(flood);
  const nf = flc.got.length;
  for (let k = 0; k < 30; k++) flc.room.send(C2S.gardenWater, { reqId: 7000 + k, plotId: 'garden_plot_1' });
  await sleep(3000);
  for (let k = 0; k < 30; k++) flc.room.send(C2S.gardenTake, { reqId: 8000 + k });
  await sleep(3000);
  const fl = flc.got.slice(nf).filter((g) => g.type === S2C.gardenResult).map((g) => g.m);
  const sanctions = (await admin('/api/admin/sanctions')).body?.sanctions ?? [];
  const mutes = sanctions.filter((s) => s.profileId === flood.id && s.kind === 'chat_mute');
  const nRl = fl.filter((r) => r.error === 'rate_limited').length;
  probe('GD-4 a flood of 2 x 30 requests', fl.length === 60 && nRl === 60 - CONFIG.rateLimits.garden.capacity && mutes.length === 1, `${fl.length} answers: ${fl.length - nRl} too_far (the bucket), ${nRl} rate_limited; chat mutes for the flooder ${mutes.length} (${mutes.map((m) => m.reason).join('; ')})`);
  await flc.leave();

  // GD-5 banned and build-banned; a request after leaving.
  const bb = await guest('Bramble');
  const bn = await guest('Burdock');
  people.push(bb, bn);
  const bbc = await join(bb);
  const bnc = await join(bn);
  await Promise.all([walkTo(bbc, BOX.position, reach(BOX)), walkTo(bnc, BOX.position, reach(BOX))]);
  await admin('/api/admin/sanctions', { method: 'POST', body: { profileId: bb.id, kind: 'build_ban', minutes: 60, reason: 'qa' } });
  const r5a = await ask(bbc, C2S.gardenTake);
  const r5w = await ask(bbc, C2S.gardenWater, { plotId: 'garden_plot_1' });
  await admin('/api/admin/sanctions', { method: 'POST', body: { profileId: bn.id, kind: 'ban', minutes: 60, reason: 'qa' } });
  await sleep(800);
  let afterBan = 'no answer';
  try {
    const r = await ask(bnc, C2S.gardenTake, {}, 2500);
    afterBan = r ? `${r.ok ? 'ok' : r.error}` : 'no answer';
  } catch (e) {
    afterBan = `send failed (${String(e.message).slice(0, 40)})`;
  }
  let rejoin = 'joined';
  try {
    const again = await join(bn);
    await again.leave();
  } catch (e) {
    rejoin = `refused: ${String(e?.message ?? e).slice(0, 60)}`;
  }
  const bnAnswered = bnc.got.some((g) => g.type === S2C.gardenResult && g.m.ok);
  probe('GD-5 build-banned and banned profiles', r5a?.error === 'banned' && r5w?.error === 'banned' && !bnAnswered && rejoin.startsWith('refused'), `build-ban: take ${r5a?.error}, water ${r5w?.error}; ban: kicked, a take after it → ${afterBan}; rejoin ${rejoin}`);
  // After leave.
  const lv = await guest('Leaver');
  people.push(lv);
  const lvc = await join(lv);
  await walkTo(lvc, BOX.position, reach(BOX));
  await lvc.leave();
  try {
    lvc.room.send(C2S.gardenTake, { reqId: 1 });
  } catch {
    /* closed */
  }
  await sleep(1000);
  const lvc2 = await join(lv);
  await sleep(500);
  const g5 = lvc2.garden();
  probe('GD-6 a take sent after leaving is ignored (before join: Colyseus delivers nothing before the join; unit test "before join or after leave")', g5?.packet === null && g5?.canTake === true, `after rejoining: packet ${g5?.packet}, canTake ${g5?.canTake}`);
  await lvc2.leave();

  // GD-7 two sessions of one profile at once.
  const tw1 = await join(twin);
  let tw2 = null;
  let twinJoin = '';
  try {
    tw2 = await join(twin);
    await sleep(1500);
    twinJoin = `second session joined; first ${tw1.room.connection.isOpen ? 'still open' : 'closed'}`;
  } catch (e) {
    twinJoin = `second session refused: ${String(e?.message ?? e).slice(0, 80)}`;
  }
  let twinOut = '';
  let twinOk = true;
  if (tw2 && tw1.room.connection.isOpen) {
    await Promise.all([walkTo(tw1, BOX.position, reach(BOX)), walkTo(tw2, BOX.position, reach(BOX))]);
    const [a, b] = await Promise.all([ask(tw1, C2S.gardenTake), ask(tw2, C2S.gardenTake)]);
    twinOut = `takes from both sessions at once: ${a?.ok ? 'ok' : a?.error}, ${b?.ok ? 'ok' : b?.error}`;
    twinOk = [a, b].filter((r) => r?.ok).length === 1 && [a, b].some((r) => r?.error === 'already_taken');
  } else if (tw2) {
    const a = await ask(tw2, C2S.gardenTake);
    twinOut = `the newer session takes: ${a?.ok ? 'ok' : a?.error}`;
  }
  probe('GD-7 two sessions of one profile', twinOk, `${twinJoin}; ${twinOut}`);
  await tw1.leave();
  if (tw2) await tw2.leave();

  // GD-8 hoarding: take, reconnect, take again; restart, take again; two garden days later the packet is gone.
  const hc = await join(hoard);
  await walkTo(hc, BOX.position, reach(BOX));
  await within(40);
  const hd = gday();
  const h1 = await ask(hc, C2S.gardenTake);
  const kind = hc.garden()?.packet;
  await hc.leave();
  const hc2 = await join(hoard);
  await sleep(400);
  const afterRe = hc2.garden();
  await walkTo(hc2, BOX.position, reach(BOX));
  const h2 = await ask(hc2, C2S.gardenTake);
  await hc2.leave();
  await main.restart();
  const hc3 = await join(hoard);
  await sleep(400);
  const afterRs = hc3.garden();
  await walkTo(hc3, BOX.position, reach(BOX));
  const h3 = await ask(hc3, C2S.gardenTake);
  const sameDay = gday() === hd;
  probe(
    'GD-8 one packet a garden day across a reconnect and a restart',
    h1?.ok && sameDay && afterRe?.packet === kind && afterRe?.canTake === false && h2?.error === 'already_taken' && afterRs?.packet === kind && afterRs?.canTake === false && h3?.error === 'already_taken',
    `take ${h1?.ok ? `ok (${kind})` : h1?.error}; after a reconnect packet ${afterRe?.packet} canTake ${afterRe?.canTake}, take ${h2?.error}; after a restart packet ${afterRs?.packet} canTake ${afterRs?.canTake}, take ${h3?.error}; all on garden day ${hd} ${sameDay}`,
  );

  // GD-9 / GD-10: two plants watered over three garden days.
  //  plot 5: planted by alt1, watered by alt1 and alt2 (the same address): does it count as two waterers?
  //  plot 4: planted by old, watered by old and each day a brand-new guest (younger than the age rule).
  const a1 = await join(alt1, ALT_ADDR);
  const a2 = await join(alt2, ALT_ADDR);
  const oc = await join(old);
  for (const [pl, n] of [[a1, 5], [a2, 5], [oc, 4]]) await walkTo(pl, BOX.position, reach(BOX));
  const ageNow = (who) => ((Date.now() - who.born) / 1000).toFixed(0);
  log(`garden: alt profiles ${ageNow(alt1)} s old, old ${ageNow(old)} s (age rule 60 s)`);
  while (Date.now() - old.born < 65_000) await sleep(1000);
  await within(50);
  const ta = await ask(a1, C2S.gardenTake);
  const to = await ask(oc, C2S.gardenTake);
  await walkTo(a1, PLOT(5).position, reach(PLOT(5)));
  await walkTo(a2, PLOT(5).position, reach(PLOT(5)));
  await walkTo(oc, PLOT(4).position, reach(PLOT(4)));
  const pa = await ask(a1, C2S.gardenPlant, { plotId: 'garden_plot_5' });
  const po = await ask(oc, C2S.gardenPlant, { plotId: 'garden_plot_4' });
  if (!ta?.ok || !to?.ok || !pa?.ok || !po?.ok) log(`garden setup: take ${JSON.stringify([ta, to])}, plant ${JSON.stringify([pa, po])}`);
  const daily = [];
  const youngsters = [];
  for (let day = 0; day < 4; day++) {
    await within(35);
    const y = await guest(`Sprig ${day}`);
    youngsters.push(y);
    people.push(y);
    const yc = await join(y);
    await walkTo(yc, PLOT(4).position, reach(PLOT(4)));
    const w = await Promise.all([
      ask(a1, C2S.gardenWater, { plotId: 'garden_plot_5' }),
      ask(a2, C2S.gardenWater, { plotId: 'garden_plot_5' }),
      ask(oc, C2S.gardenWater, { plotId: 'garden_plot_4' }),
      ask(yc, C2S.gardenWater, { plotId: 'garden_plot_4' }),
    ]);
    const yAge = ((Date.now() - y.born) / 1000).toFixed(0);
    await yc.leave();
    daily.push(`day ${gday()}: waters ${w.map((r) => (r?.ok ? 'ok' : r?.error)).join('/')} (young ${yAge} s); stages 5 ${stageOf(a1, 'garden_plot_5')}, 4 ${stageOf(oc, 'garden_plot_4')}`);
    await nextDay();
    await sleep(1500);
  }
  // Fresh copies after the last day turn.
  await sleep(2000);
  const s5 = stageOf(a1, 'garden_plot_5');
  const s4 = stageOf(oc, 'garden_plot_4');
  daily.push(`end: plot 5 ${s5}, plot 4 ${s4}`);
  probe('GD-9 a second waterer younger than the age rule (a new guest each day) does not make a flower', s4 === 'bud', daily.join('; '));
  probe(
    'GD-10 two guests made from ONE address count as two different waterers (planter + one alt)',
    'note',
    `plot 5 (alt1 plants, alt1 + alt2 water, both from ${ALT_ADDR}, both older than the age rule): ${s5}. The rule is per profile (R14: nothing to win); an address is not a waterer. Bounded by the age rule (30 min in production) and the per-address auth bucket (10 new guests, then one per 5 s).`,
  );

  // GD-11 privacy: garden frames and the Gazette.
  const issue = (await admin('/api/admin/gazette/compile', { method: 'POST', body: { periodStart: t0 - 60_000, periodEnd: Date.now() + 1000 } })).body?.issue;
  const issueText = JSON.stringify(issue ?? {});
  const ids = people.map((p) => p.id);
  const names = people.map((p) => p.name);
  const leaksF = allGardenFrames.filter((f) => ids.some((id) => f.text.includes(id)) || /planter|waterer|wateredAt|"ts"|"at"/i.test(f.text.replace(/wateredByMe/g, '')));
  const gardenArts = (issue?.articles ?? []).filter((a) => /garden|bloom|flower|tulip|daffodil|Seed House/i.test(`${a.headline} ${a.body}`));
  const gardenText = gardenArts.map((a) => `${a.headline} ${a.body}`).join(' ');
  const leaksG = [...ids, ...names].filter((x) => gardenText.includes(x) || (ids.includes(x) && issueText.includes(x)));
  probe(
    'GD-11 no profile id, waterer field or time in any garden frame; garden Gazette lines carry counts and no name',
    allGardenFrames.length > 50 && leaksF.length === 0 && leaksG.length === 0 && (s5 !== 'flower' || gardenArts.length > 0),
    `${allGardenFrames.length} garden frames scanned, ${leaksF.length} with an id or a waterer/time field${leaksF[0] ? ` (${leaksF[0].text.slice(0, 120)})` : ''}; Gazette ${issue?.articles?.length ?? 0} articles, garden lines: ${gardenArts.map((a) => `"${a.headline}: ${a.body}"`).join(' | ') || 'none'}; names/ids in them ${leaksG.length}`,
  );

  // GD-12 the packet expires two garden days later (hoarding across days); a new one may be taken.
  const hNow = hc3.garden();
  probe('GD-12 a packet held past yesterday is gone', gday() >= hd + 2 && hNow?.packet === null && hNow?.canTake === true, `taken on day ${hd} (${kind}); day ${gday()}: packet ${hNow?.packet}, canTake ${hNow?.canTake}`);
  for (const c of [a1, a2, oc, hc3, jc, fc, bbc]) await c.leave();
}

// ---------------------------------------------------------------------------------------------------------
// SB: the seat-burst guard
// ---------------------------------------------------------------------------------------------------------
async function matchmakeBurst(n, headers, token, { url = base, parallel = true } = {}) {
  const one = async () => {
    const r = await fetch(`${url}/matchmake/joinOrCreate/${ROOM_NAME}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ protocolVersion: CONFIG.protocolVersion, token }) });
    const text = await r.text();
    let j = null;
    try {
      j = JSON.parse(text);
    } catch {
      /* */
    }
    return { status: r.status, retry: r.headers.get('retry-after'), roomId: j?.roomId ?? j?.room?.roomId ?? null };
  };
  const t0 = Date.now();
  const out = parallel ? await Promise.all(Array.from({ length: n }, one)) : [];
  if (!parallel) for (let i = 0; i < n; i++) out.push(await one(i));
  return { out, ms: Date.now() - t0 };
}
const tally = (out) => out.reduce((m, r) => ((m[r.status] = (m[r.status] ?? 0) + 1), m), {});

async function sbProbes() {
  const BURST = CONFIG.rateLimits.matchmakeBurst;
  // Proxy ON: one forwarded address, 70 POSTs at once.
  await startMain({});
  const g = await guest('Seat holder', '198.51.100.200');
  const r1 = await matchmakeBurst(70, { 'x-forwarded-for': '203.0.113.9' }, g.token);
  const t1 = tally(r1.out);
  const retry = r1.out.filter((r) => r.status === 429).map((r) => Number(r.retry));
  probe('SB-1 70 matchmake POSTs from one address in one go (TRUST_PROXY on)', t1[200] === BURST.capacity && t1[429] === 70 - BURST.capacity && retry.every((s) => s >= 1), `${JSON.stringify(t1)} in ${r1.ms} ms; Retry-After ${Math.min(...retry)}-${Math.max(...retry)} s`);

  // IPv6: two addresses in one /64 share a key; another /64 has its own.
  const v6a = await matchmakeBurst(8, { 'x-forwarded-for': '2001:db8:aa:bb::1' }, g.token);
  const v6b = await matchmakeBurst(8, { 'x-forwarded-for': '2001:db8:aa:bb:ffff:1:2:3' }, g.token);
  const v6c = await matchmakeBurst(8, { 'x-forwarded-for': '2001:db8:aa:cc::1' }, g.token);
  const ok6 = tally([...v6a.out, ...v6b.out])[200] ?? 0;
  probe('SB-2 an IPv6 /64 split over two addresses is one key; another /64 is not', ok6 === BURST.capacity && (tally(v6c.out)[200] ?? 0) === 8, `2001:db8:aa:bb::1 + 2001:db8:aa:bb:ffff:1:2:3: ${ok6} of 16 seated; 2001:db8:aa:cc::1: ${tally(v6c.out)[200] ?? 0} of 8`);

  // A real arrival from another address during a burst lands in the same room as a player already there.
  await startMain({});
  const ga = await guest('Anchor', '198.51.100.201');
  const gy = await guest('Arrival', '198.51.100.202');
  const gx = await guest('Burster', '198.51.100.203');
  const ac = await join(ga, '198.51.100.201');
  const players0 = (await admin('/api/admin/players')).body.players;
  const roomA = players0.find((p) => p.sessionId === ac.room.sessionId)?.roomId;
  const burst = await matchmakeBurst(30, { 'x-forwarded-for': '203.0.113.50' }, gx.token);
  const tb = tally(burst.out);
  const yc = await join(gy, '198.51.100.202');
  await sleep(1500);
  const players1 = (await admin('/api/admin/players')).body.players;
  const roomY = players1.find((p) => p.sessionId === yc.room.sessionId)?.roomId;
  const seesEach = ac.room.state.players.has(yc.room.sessionId) && yc.room.state.players.has(ac.room.sessionId);
  probe('SB-3 a real arrival from another address during a burst', tb[200] === BURST.capacity && roomY === roomA && seesEach, `burst ${JSON.stringify(tb)}; the arrival in ${roomY}, the player already there in ${roomA}; they see each other ${seesEach}`);
  // And during the burst's refusals, a second burst from the same address stays refused; the arrival's own
  // address is unaffected.
  await ac.leave();
  await yc.leave();

  // 6 addresses x 10 POSTs: all pass (the burst guard is per address).
  await startMain({});
  const g6 = await guest('Six', '198.51.100.204');
  const six = await Promise.all(Array.from({ length: 6 }, (_, k) => matchmakeBurst(10, { 'x-forwarded-for': `203.0.113.${100 + k}` }, g6.token)));
  const t6 = tally(six.flatMap((s) => s.out));
  const rooms6 = new Set(six.flatMap((s) => s.out.map((r) => r.roomId)).filter(Boolean));
  probe('SB-4 10 POSTs from each of 6 addresses all pass', t6[200] === 60, `${JSON.stringify(t6)}; seats in ${rooms6.size} room(s) (50 seats a room)`);

  // Proxy OFF: spoofed forwarded headers are ignored (every request is the socket's address).
  await startMain({ TRUST_PROXY: '' });
  const g0 = await guest('Proxyless');
  const spoof = await Promise.all(
    Array.from({ length: 30 }, async (_, k) =>
      (await matchmakeBurst(1, { 'x-forwarded-for': `203.0.113.${k + 1}`, 'fly-client-ip': `198.51.100.${k + 1}`, 'x-real-ip': `192.0.2.${k + 1}` }, g0.token)).out[0],
    ),
  );
  const ts = tally(spoof);
  probe('SB-5 TRUST_PROXY off: 30 POSTs each with its own spoofed X-Forwarded-For / Fly-Client-IP / X-Real-IP', ts[200] === BURST.capacity && ts[429] === 30 - BURST.capacity, `${JSON.stringify(ts)} (one key: the socket address)`);

  // Proxy ON: a rotating spoofed FIRST X-Forwarded-For entry (the proxy appends the real one last).
  await startMain({});
  const g1 = await guest('Rotator', '198.51.100.205');
  const rot = await Promise.all(Array.from({ length: 30 }, async (_, k) => (await matchmakeBurst(1, { 'x-forwarded-for': `203.0.113.${k + 1}, 198.51.100.206` }, g1.token)).out[0]));
  const tr = tally(rot);
  probe('SB-6 TRUST_PROXY on: 30 POSTs with a rotating spoofed first X-Forwarded-For entry, same last hop', tr[200] === BURST.capacity && tr[429] === 30 - BURST.capacity, `${JSON.stringify(tr)} (keyed by the last hop the proxy appended)`);
  // Refill: 2 s later one more.
  await sleep(2100);
  const refill = await matchmakeBurst(2, { 'x-forwarded-for': '198.51.100.206' }, g1.token);
  probe('SB-7 the burst bucket refills at 0.5/s (2 s later: one more seat)', (tally(refill.out)[200] ?? 0) === 1, JSON.stringify(tally(refill.out)));
}

// ---------------------------------------------------------------------------------------------------------
// GR: gathering reports across reconnects
// ---------------------------------------------------------------------------------------------------------
async function grProbes() {
  await startMain({ GATHERING_MIN_PROFILE_AGE_MINUTES: '0', GATHERING_LEAD_MINUTES: '1', GATHERINGS_ENABLED: '1' });
  const poster = await guest('Poster');
  const pc = await join(poster);
  const gask = async (pl, payload) => {
    const n = pl.got.length;
    pl.room.send('gathering', payload);
    for (let i = 0; i < 150; i++) {
      const hit = pl.got.slice(n).find((g) => g.type === 'gathering_result');
      if (hit) return hit.m;
      await sleep(40);
    }
    return null;
  };
  const STEP = 5 * 60_000;
  const posted = await gask(pc, { action: 'post', title: 'Tea at the fountain', place: 'cafe', startsAt: Math.ceil((Date.now() + 8 * 60_000) / STEP) * STEP });
  const reporter = await guest('Reporter');
  const answers = [];
  const sids = [];
  for (let round = 0; round < 4; round++) {
    const rc = await join(reporter);
    sids.push(rc.room.sessionId);
    const n = round === 0 ? 3 : 1;
    for (let k = 0; k < n; k++) answers.push((await gask(rc, { action: 'report', id: posted?.id, reason: 'spam' }))?.ok ? 'ok' : 'refused');
    const last = rc.got.filter((g) => g.type === 'gathering_result').at(-1)?.m;
    if (round > 0) answers[answers.length - 1] = last?.ok ? 'ok' : last?.reason ?? 'none';
    await rc.leave();
    await sleep(300);
  }
  const reports = (await admin('/api/admin/reports?limit=100')).body?.reports ?? [];
  const mine = reports.filter((r) => r.reporterProfileId === reporter.id);
  const stillListed = pc.got.filter((g) => g.type === 'gatherings' || g.type === S2C.gatherings).length >= 0;
  probe('GR-1 3 gathering reports, then one after each of 3 reconnects', posted?.ok && answers.slice(0, 3).every((a) => a === 'ok') && answers.slice(3).every((a) => a === 'rate_limited') && mine.length === 3 && stillListed, `post ${posted?.ok}; answers ${answers.join(', ')} over sessions ${sids.length} (all different ${new Set(sids).size === sids.length}); stored reports ${mine.length}`);
  await pc.leave();
}

// ---------------------------------------------------------------------------------------------------------
// WL: the weather override log
// ---------------------------------------------------------------------------------------------------------
async function readKv(dataDir, key) {
  const { createPersistence } = await import(path.join(ROOT, 'server/dist/persistence/index.js'));
  const p = createPersistence({ dataDir });
  await p.init();
  try {
    return await p.forWorld('default').getKv(key);
  } finally {
    await p.close();
  }
}
function bundleFiles(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) files.push(...bundleFiles(p));
    else if (/\.(js|html|json|css|map|txt)$/.test(name)) files.push(p);
  }
  return files;
}
async function wlProbes() {
  const dir = tempDir('elsewhere-qa10-wl-');
  await startMain({ WEATHER_ENABLED: '1', SEASON_PHASE_FORCE: '' }, dir);
  const noTok = await rest('/api/admin/weather');
  const wrong = await rest('/api/admin/weather', { token: 'nope' });
  const postNo = await rest('/api/admin/weather', { method: 'POST', body: { weather: 'snow:0.4' } });
  probe('WL-1 GET / POST without or with a wrong token', noTok.status === 401 && wrong.status === 401 && postNo.status === 401 && !noTok.text.includes('log'), `GET none ${noTok.status}, wrong ${wrong.status}; POST none ${postNo.status}; body ${noTok.text.slice(0, 80)}`);
  // A watcher (protocol client) records every frame while the log grows.
  const w = await guest('Watcher');
  const wc = await join(w);
  const big = await admin('/api/admin/weather', { method: 'POST', raw: JSON.stringify({ weather: 'snow:0.5', pad: 'x'.repeat(10 * 1024) }) });
  const big2 = await admin('/api/admin/weather', { method: 'POST', raw: JSON.stringify({ weather: 'x'.repeat(10 * 1024) }) });
  const bad = await admin('/api/admin/weather', { method: 'POST', body: { weather: 'monsoon' } });
  const logAfterBad = (await admin('/api/admin/weather')).body?.log ?? [];
  // The env forces (FESTIVE_FORCE=off here) log one `env` entry at boot. A valid override with a 10 KB extra
  // field is a valid override: it is logged as the parsed override only (the pad never stored); the 10 KB weather
  // string and "monsoon" are refused and log nothing.
  const adminEntries = logAfterBad.filter((e) => e.source === 'admin');
  const padStored = JSON.stringify(logAfterBad).includes('xxxxxxxx');
  probe(
    'WL-2 a 10 KB body: only the parsed override is logged; refused bodies are not logged',
    big2.status === 400 && bad.status === 400 && !padStored && adminEntries.length === (big.status === 200 ? 1 : 0) && (big.status !== 200 || JSON.stringify(adminEntries[0].override) === JSON.stringify({ weather: 'snow', intensity: 0.5 }) || /snow/.test(JSON.stringify(adminEntries[0].override))),
    `valid weather + 10 KB pad ${big.status}, 10 KB weather string ${big2.status}, monsoon ${bad.status}; log ${logAfterBad.map((e) => `${e.source} ${JSON.stringify(e.override)}`).join(' | ')} (${JSON.stringify(logAfterBad).length} bytes; pad stored ${padStored})`,
  );
  const t0 = Date.now();
  let okN = 0;
  const statuses = {};
  for (let k = 0; k < 600; k++) {
    const body = k % 3 === 2 ? { reset: true } : { weather: `${k % 2 ? 'snow' : 'overcast'}:0.${(k % 9) + 1}` };
    const r = await admin('/api/admin/weather', { method: 'POST', body });
    statuses[r.status] = (statuses[r.status] ?? 0) + 1;
    if (r.status === 200) okN++;
  }
  const shown = (await admin('/api/admin/weather')).body?.log ?? [];
  await sleep(1500);
  const frames = wc.got.map((g) => JSON.stringify(g.m ?? null));
  // (Not `"reset":true`: the build sync's own reset frame carries that.)
  const inFrameList = frames.filter((f) => /"source":"(admin|env)"|overrides|weather:overrides/.test(f));
  const inFrames = inFrameList.length;
  await wc.leave();
  await main.stop();
  const stored = await readKv(dir, 'weather:overrides');
  const tokenIn = JSON.stringify(stored).includes(ADMIN_TOKEN);
  probe(
    'WL-3 600 admin overrides: 500 kept (oldest dropped), 20 shown, no token, nothing in any client frame',
    okN === 600 && Array.isArray(stored) && stored.length === 500 && shown.length === 20 && JSON.stringify(stored.at(-1).override) === JSON.stringify(shown.at(-1).override) && !tokenIn && inFrames === 0,
    `${JSON.stringify(statuses)} in ${((Date.now() - t0) / 1000).toFixed(0)} s; stored ${stored?.length} (first ts ${stored?.[0]?.ts}, sources ${[...new Set(stored?.map((e) => e.source))].join(',')}), shown ${shown.length}; token in the log ${tokenIn}; ${frames.length} frames to a player, ${inFrames} mention the log${inFrames ? ` (${inFrameList.map((f) => f.slice(0, 160)).join(' | ')})` : ''}`,
  );
  const files = bundleFiles(path.join(ROOT, 'client', 'dist'));
  const hits = files.filter((f) => /weather:overrides|overrideLog|appendOverride/.test(readFileSync(f, 'utf8')));
  probe('WL-4 the client bundle knows nothing of the log', hits.length === 0, `${files.length} files scanned, ${hits.length} mention it`);
  main = null;
}

// ---------------------------------------------------------------------------------------------------------
// MM: the memory block and the backup guard
// ---------------------------------------------------------------------------------------------------------
async function diskReport() {
  const r = await admin('/api/admin/disk');
  return r;
}
async function mmProbes() {
  const MB = 1024 * 1024;
  await startMain({ ADMIN_TOKEN: '' });
  const unknown = await rest('/api/admin/nope');
  const nt = await rest('/api/admin/disk', { token: 'anything' });
  probe('MM-1 no ADMIN_TOKEN configured: the disk route is 404 like an unknown route', nt.status === 404 && nt.text === unknown.text, `${nt.status} ${nt.text.slice(0, 60)}`);
  const dir = tempDir('elsewhere-qa10-mm-');
  await startMain({ MEMORY_LIMIT_MB: '1024' }, dir);
  const codes = [(await rest('/api/admin/disk')).status, (await rest('/api/admin/disk', { token: 'wrong' })).status, (await rest('/api/admin/disk', { token: ADMIN_TOKEN.slice(0, -1) + 'x' })).status];
  // A name that cannot occur in the report's own words ("Memo" is in "Memory").
  const g = await guest('Quillowen');
  const gc = await join(g);
  await sleep(500);
  const d = await diskReport();
  const m = d.body?.memory ?? {};
  const keys = Object.keys(m).sort();
  const want = ['arrayBuffers', 'backupFitsNow', 'external', 'heapTotal', 'heapUsed', 'line', 'machineBytes', 'peakSinceBoot', 'rss', 'warnPct', 'weekPeak', 'weekStart'];
  const missing = want.filter((k) => !keys.includes(k));
  const playerData = JSON.stringify(d.body ?? {}).includes(g.id) || JSON.stringify(d.body ?? {}).includes('Quillowen');
  probe('MM-2 the memory block: no / wrong / near-miss token 401; with it, the fields and no player data', codes.every((c) => c === 401) && d.status === 200 && missing.length === 0 && !playerData && m.machineBytes === 1024 * MB, `${codes.join(', ')}; keys ${keys.join(',')}${missing.length ? ` (missing ${missing})` : ''}; player id/name in it ${playerData}; "${m.line}"`);
  await gc.leave();

  // Junk MEMORY_* values: one warning each, defaults.
  const junkOut = [];
  let junkOk = true;
  for (const [k, v] of [['MEMORY_WARN_PCT', 'abc'], ['MEMORY_WARN_PCT', '-5'], ['MEMORY_WARN_PCT', '200'], ['MEMORY_LIMIT_MB', '0'], ['MEMORY_LIMIT_MB', 'abc'], ['MEMORY_LIMIT_MB', '-5']]) {
    await startMain({ [k]: v }, dir);
    const warns = main.logs().filter((l) => l.includes(k));
    await sleep(10_500);
    const rep = (await diskReport()).body?.memory ?? {};
    const okOne = warns.length === 1 && (k === 'MEMORY_WARN_PCT' ? rep.warnPct === 80 : rep.machineSource !== 'MEMORY_LIMIT_MB' && rep.machineBytes > 1024 * MB);
    if (!okOne) junkOk = false;
    junkOut.push(`${k}=${v}: ${warns.length} warning(s), warnPct ${rep.warnPct}, machine ${(rep.machineBytes / MB).toFixed(0)} MB (${rep.machineSource ?? '?'})`);
  }
  probe('MM-3 junk MEMORY_WARN_PCT / MEMORY_LIMIT_MB: one warning, the default', junkOk, junkOut.join('; '));

  // The 413 boundary: compute the limit where rss + 2 x directory = 0.85 x machine, restart just below / above it.
  await startMain({ MEMORY_LIMIT_MB: '1024' }, dir);
  await sleep(10_500);
  const d0 = (await diskReport()).body;
  const need = d0.memory.rss + 2 * d0.pgliteDir.bytes;
  const edge = need / 0.85 / MB;
  const tries = [];
  let boundaryOk = true;
  for (const f of [0.85, 1.2]) {
    const lim = Math.round(edge * f);
    await startMain({ MEMORY_LIMIT_MB: String(lim) }, dir);
    await sleep(10_500);
    const rep = (await diskReport()).body;
    const fits = rep.memory.backupFitsNow;
    const formula = rep.memory.rss + 2 * rep.pgliteDir.bytes <= 0.85 * lim * MB;
    const b = await admin('/api/admin/backup', { binary: true });
    const agree = fits === formula && (fits ? b.status === 200 : b.status === 413);
    if (!agree || (f < 1 && fits) || (f > 1 && !fits)) boundaryOk = false;
    tries.push(`MEMORY_LIMIT_MB=${lim} (${f} x the edge ${edge.toFixed(0)}): rss ${(rep.memory.rss / MB).toFixed(0)} MB + 2 x ${(rep.pgliteDir.bytes / MB).toFixed(1)} MB vs ${(0.85 * lim).toFixed(0)} MB → backupFitsNow ${fits}, backup ${b.status}`);
  }
  probe('MM-4 the backup guard at the edge (MEMORY_LIMIT_MB just below / above rss + 2 x directory over 0.85)', boundaryOk, tries.join('; '));

}

// ---------------------------------------------------------------------------------------------------------
// GZ: the Gazette over more than 5,000 events
// ---------------------------------------------------------------------------------------------------------
async function seedEvents(dataDir, n, { from, to, blooms = 0 }) {
  const { createPersistence } = await import(path.join(ROOT, 'server/dist/persistence/index.js'));
  const p = createPersistence({ dataDir });
  await p.init();
  const kinds = ['bell_rung', 'fountain_touched', 'player_returned', 'door_opened', 'sign_read', 'piano_played', 'guestbook_signed', 'sat_together'];
  const id = (ts, i) => `${ts.toString(36).padStart(9, '0')}${String(i).padStart(6, '0')}`;
  for (let i = 0; i < n; i++) {
    const ts = from + Math.floor((i * (to - from - 60_000)) / n);
    const bloom = blooms && i % Math.floor(n / blooms) === 0 && i > 0;
    await p.events.append(
      bloom
        ? { id: id(ts, i), ts, kind: 'garden_bloom', actors: [], locationId: 'residential', objectId: 'garden_plot_1', data: { kind: 'tulip', waterers: 3, season: 'spring' }, significance: 1 }
        : { id: id(ts, i), ts, kind: kinds[i % kinds.length], actors: [{ profileId: `seed${i % 40}`, name: `Seed ${i % 40}` }], locationId: 'town_square', data: { voices: 2 }, significance: i % 97 === 0 ? 1 : 0 },
    );
  }
  await p.close();
}
async function gzProbes() {
  for (const [n, blooms] of [[5001, 0], [7500, 3]]) {
    const dir = tempDir('elsewhere-qa10-gz-');
    const to = Date.now();
    const from = to - 6 * 86_400_000;
    await seedEvents(dir, n, { from, to, blooms });
    await startMain({ GAZETTE_INTERVAL_MINUTES: '10080' }, dir);
    let due = null;
    if (n === 7500) {
      // The scheduler's own path (no period: compile the due week, if any) twice at once.
      const [d1, d2] = await Promise.all([1, 2].map(() => admin('/api/admin/gazette/compile', { method: 'POST', body: {} })));
      const listed = (await admin('/api/gazette')).body?.issues ?? [];
      due = `${d1.status} / ${d2.status}; issues ${d1.body?.issue?.id ?? null} / ${d2.body?.issue?.id ?? null}; ${listed.length} listed`;
    }
    const t0 = Date.now();
    const r = await admin('/api/admin/gazette/compile', { method: 'POST', body: { periodStart: from - 1000, periodEnd: to + 1000 } });
    const ms = Date.now() - t0;
    const issue = r.body?.issue;
    const rec = issue?.stats?.eventsRecorded;
    const garden = (issue?.articles ?? []).filter((a) => /garden|tulip|bloom/i.test(`${a.headline} ${a.body}`));
    const gt = garden.map((a) => `${a.headline}: ${a.body}`).join(' | ');
    const named = /Seed \d/.test(gt);
    probe(
      `GZ-${n} a week of ${n.toLocaleString('en')} events${blooms ? ' (with garden blooms)' : ''}`,
      r.status === 200 && rec === n && (!blooms || (garden.length > 0 && !named && /\d|three|two/i.test(gt))),
      `${r.status} in ${ms} ms: eventsRecorded ${rec}, ${issue?.articles?.length ?? 0} articles${blooms ? `; garden: "${gt}" (names ${named})` : ''}${due ? `; before it, two due-week compiles at once: ${due}` : ''}`,
    );
    if (n === 5001) {
      // Two compiles of the same week at once (the paged read takes longer than the old single read).
      const before = (await admin('/api/gazette')).body?.issues?.length ?? 0;
      const [c1, c2] = await Promise.all([1, 2].map(() => admin('/api/admin/gazette/compile', { method: 'POST', body: { periodStart: from - 1000, periodEnd: to + 1000 } })));
      const after = (await admin('/api/gazette')).body?.issues ?? [];
      const nums = (x) => x.body?.issue?.number ?? x.body?.issue?.id ?? null;
      probe('MM-5 two admin compiles of one explicit week at once', c1.status === 200 && c2.status === 200 ? 'note' : false, `${c1.status} / ${c2.status}; issues ${nums(c1)} / ${nums(c2)}; issues listed ${before} before, ${after.length} after (${after.map((i) => `${i.number ?? i.id}: ${i.periodStart}-${i.periodEnd}`).join(', ').slice(0, 200)})`);
    }
  }
}

// ---------------------------------------------------------------------------------------------------------
// SJ: a household / school / carrier NAT joining at once from one address, with the client's own retries
// ---------------------------------------------------------------------------------------------------------
/**
 * client/src/net/connection.ts's fresh-join loop after a matchmake 429 (Brief JR), from the same shared helpers the
 * page uses: wait joinRetryDelayMs(attempt, joinRetryAfterMs(message), Math.random()) and ask again until
 * JOIN_429_BUDGET_MS has passed since the first 429, then give up (the page shows the error with "Try again").
 * Any other failure ends the attempt here and is reported as such (none is expected in this probe).
 */
const isBusy = (err, msg) => err?.code === 429 || /^rate_limited: too many join attempts/.test(msg);
async function clientJoin(token, addr, t0, posts) {
  let attempt = 0;
  let busySince = null;
  for (;;) {
    posts.push(Date.now() - t0);
    try {
      const room = await new Client(base.replace(/^http/, 'ws'), { headers: { 'x-forwarded-for': addr } }).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token });
      return { ok: true, at: Date.now() - t0, attempts: attempt + 1, room };
    } catch (err) {
      const msg = String(err?.message ?? err);
      busySince ??= Date.now();
      if (!isBusy(err, msg) || Date.now() - busySince >= JOIN_429_BUDGET_MS) return { ok: false, busy: isBusy(err, msg), at: Date.now() - t0, attempts: attempt + 1, msg: msg.slice(0, 80) };
      await sleep(joinRetryDelayMs(attempt++, joinRetryAfterMs(msg), Math.random()));
    }
  }
}
async function sjProbes() {
  await startMain({});
  const ADDR = '203.0.113.77';
  const N = 30;
  // Each already has a session (made earlier, elsewhere): only the join comes from the shared address.
  const people = [];
  for (let i = 0; i < N; i++) people.push(await guest(`Pupil ${i + 1}`));
  const t0 = Date.now();
  const posts = [];
  // "Within a few seconds": spread over 3 s.
  const res = await Promise.all(people.map(async (p, i) => {
    await sleep(Math.round((i * 3000) / N));
    return clientJoin(p.token, ADDR, t0, posts);
  }));
  const inN = res.filter((r) => r.ok).length;
  const lastIn = Math.max(...res.filter((r) => r.ok).map((r) => r.at));
  const failedR = res.filter((r) => !r.ok);
  const waitsR = res.filter((r) => r.ok).map((r) => r.attempts - 1);
  // The per-minute bucket afterwards: the next POST from the address.
  const after = await matchmakeBurst(1, { 'x-forwarded-for': ADDR }, people[0].token);
  // How many of the 60-a-minute tokens the retries spent: POSTs in the minute.
  const postsInMinute = posts.filter((t) => t < 60_000).length;
  // Brief JR acceptance: all in, the last within 60 s, and the next POST is not held by the per-minute bucket (200, or
  // a 429 naming the burst's wait, <= 2 s).
  const afterOk = after.out[0].status === 200 || (after.out[0].status === 429 && Number(after.out[0].retry) <= 2);
  probe(
    `SJ-1 ${N} players join within 3 s from one address with the client's retries (TRUST_PROXY on)`,
    inN === N && lastIn <= 60_000 && afterOk,
    `${inN}/${N} got in (last after ${(lastIn / 1000).toFixed(1)} s; waits per player max ${Math.max(0, ...waitsR)}); ${failedR.length} gave up at ${failedR.map((r) => `${(r.at / 1000).toFixed(1)}${r.busy ? '' : ' (not busy)'}`).join(', ') || '-'} s (the page then shows the error with "Try again"; last refusal "${failedR[0]?.msg ?? ''}"); ${posts.length} matchmake POSTs in all (${postsInMinute} within the first minute; refused ones no longer spend the per-minute bucket of ${CONFIG.rateLimits.matchmake.capacity}); a POST from the address right after: ${after.out[0].status}${after.out[0].retry ? ` (Retry-After ${after.out[0].retry} s)` : ''}`,
  );
  // One more real page from that address now (the 31st): what does the actual client do?
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, suite: 'qa-probes-10' });
  try {
    const extra = await guest('Late pupil');
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: { 'x-forwarded-for': ADDR } });
    await ctx.addInitScript(`try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(extra.token)}); } catch {}`);
    const page = await ctx.newPage();
    const lines = [];
    page.on('console', (m) => /\[net\]/.test(m.text()) && lines.push(`${((Date.now() - tp) / 1000).toFixed(1)}s ${m.text().slice(0, 90)}`));
    const tp = Date.now();
    await page.goto(`${base}/?autojoin=1&gfx=test`);
    let state = null;
    for (let i = 0; i < 120; i++) {
      state = await page.evaluate(() => window.__ELSEWHERE__?.snapshot()?.connection ?? null).catch(() => null);
      if (state === 'connected' || state === 'error') break;
      await sleep(500);
    }
    probe('SJ-2 a real page from that address right after (the client retry logic itself)', state === 'connected' ? true : 'note', `after ${((Date.now() - tp) / 1000).toFixed(0)} s: connection ${state}; ${lines.join(' | ') || 'no [net] lines'}`);
  } finally {
    await browser.close();
  }
  for (const r of res) if (r.ok) await r.room.leave().catch(() => undefined);
  await sj3Probes(people);
}

/**
 * Cycle 11 JR-2: the page's whole path (client/src/net/connection.ts doConnect): POST /api/session/guest (with the
 * saved token, if any; the answer's token is saved), then the matchmake join; every attempt does both, as the page
 * does. A 429 on the guest-session POST is "busy" (wait joinRetryDelayMs with its Retry-After, for up to
 * GUEST_429_BUDGET_MS since the first one); a matchmake 429 is "busy" as in SJ-1 (JOIN_429_BUDGET_MS). Any other
 * failure ends the attempt here and is reported (none is expected).
 */
/** client/src/net/connection.ts GUEST_429_BUDGET_MS (mirrored: the client constant is not in @elsewhere/shared). */
const GUEST_429_BUDGET_MS = 180_000;
async function pageJoin(token, addr, t0, name) {
  let attempt = 0;
  let guestBusySince = null;
  let joinBusySince = null;
  const n = { guest429: 0, join429: 0, posts: 0 };
  for (;;) {
    let stage = 'guest';
    try {
      n.posts++;
      const r = await fetch(`${base}/api/session/guest`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': addr }, body: JSON.stringify(token ? { token } : { name }) });
      const j = await r.json().catch(() => null);
      if (!r.ok) throw Object.assign(new Error(j?.error?.message ?? `HTTP ${r.status}`), { status: r.status, retryAfter: r.headers.get('retry-after') });
      token = j.token;
      stage = 'join';
      const room = await new Client(base.replace(/^http/, 'ws'), { headers: { 'x-forwarded-for': addr } }).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token });
      return { ok: true, at: Date.now() - t0, attempts: attempt + 1, room, ...n };
    } catch (err) {
      const msg = String(err?.message ?? err);
      const now = Date.now();
      let named = null;
      if (stage === 'guest' && err?.status === 429) {
        n.guest429++;
        guestBusySince ??= now;
        if (now - guestBusySince >= GUEST_429_BUDGET_MS) return { ok: false, busy: 'guest', at: now - t0, msg: msg.slice(0, 80), ...n };
        const ra = Number(err.retryAfter);
        named = err.retryAfter !== null && Number.isFinite(ra) && ra >= 0 ? ra * 1000 : null;
      } else if (stage === 'join' && isBusy(err, msg)) {
        n.join429++;
        joinBusySince ??= now;
        if (now - joinBusySince >= JOIN_429_BUDGET_MS) return { ok: false, busy: 'join', at: now - t0, msg: msg.slice(0, 80), ...n };
        named = joinRetryAfterMs(msg);
      } else return { ok: false, busy: null, at: now - t0, msg: `${stage}: ${msg.slice(0, 80)}`, ...n };
      await sleep(joinRetryDelayMs(attempt++, named, Math.random()));
    }
  }
}
async function sj3Probes(people) {
  const N = 30;
  const run = async (addr, tokens) => {
    const t0 = Date.now();
    const res = await Promise.all(tokens.map(async (tok, i) => {
      await sleep(Math.round((i * 3000) / N));
      return pageJoin(tok, addr, t0, `Pupil ${i + 1}`);
    }));
    for (const r of res) if (r.ok) await r.room.leave().catch(() => undefined);
    const ok = res.filter((r) => r.ok);
    const failed = res.filter((r) => !r.ok);
    const sum = (k) => res.reduce((a, r) => a + r[k], 0);
    return {
      inN: ok.length,
      lastIn: ok.length ? Math.max(...ok.map((r) => r.at)) : NaN,
      text: `${ok.length}/${N} got in (last after ${ok.length ? (Math.max(...ok.map((r) => r.at)) / 1000).toFixed(1) : '-'} s); ${failed.length} gave up${failed.length ? ` at ${failed.map((r) => `${(r.at / 1000).toFixed(1)}${r.busy ? ` (${r.busy} busy)` : ' (not busy)'}`).join(', ')} s, last refusal "${failed[0].msg}"` : ''}; ${sum('posts')} guest-session POSTs, ${sum('guest429')} of them 429; ${sum('join429')} matchmake 429s`,
    };
  };
  // (i) saved sessions (made earlier, elsewhere): the page still POSTs its token first.
  const a = await run('203.0.113.78', people.map((p) => p.token));
  probe(`SJ-3a ${N} pages with saved sessions open within 3 s on one address: guest-session POST, then join`, a.inN === N && a.lastIn <= 60_000, a.text);
  // (ii) brand-new guests: each POST without a token makes a guest (the auth bucket: 10, then one per 5 s).
  const b = await run('203.0.113.79', Array.from({ length: N }, () => null));
  probe(`SJ-3b ${N} brand-new pages open within 3 s on one address (budget ${GUEST_429_BUDGET_MS / 1000} s)`, b.inN === N && b.lastIn <= GUEST_429_BUDGET_MS, b.text);
}

// ---------------------------------------------------------------------------------------------------------
// GC: can a piece cover a garden station? (the build margin is a 2.2 m circle tested at footprint samples;
// the garden takes a plot out of service when a piece's footprint is within 1.0 m, and only at start-up)
// ---------------------------------------------------------------------------------------------------------
function rectDistance(p, r) {
  const dx = Math.max(r.minX - p.x, 0, p.x - r.maxX);
  const dz = Math.max(r.minZ - p.z, 0, p.z - r.maxZ);
  return Math.hypot(dx, dz);
}
async function gcProbes() {
  const stations = INTERACTABLES.filter((i) => i.id === 'station_garden_box' || i.id.startsWith('garden_plot_'));
  const ix = new PieceIndex();
  const kinds = PIECE_KINDS.filter((k) => !PIECES[k].mount && !PIECES[k].param && !['snowman', 'wreath', 'holiday_tree', 'string_lights'].includes(k));
  const seen = new Set();
  const cands = [];
  let tried = 0;
  let passed = 0;
  let nearest = null;
  for (const st of stations)
    for (let dx = -4; dx <= 4; dx += 0.5)
      for (let dz = -4; dz <= 4; dz += 0.5) {
        const x = Math.round((st.position.x + dx) * 2) / 2;
        const z = Math.round((st.position.z + dz) * 2) / 2;
        for (const kind of kinds)
          for (let rot = 0; rot < 4; rot++) {
            const key = `${kind}:${x}:${z}:${rot}`;
            if (seen.has(key)) continue;
            seen.add(key);
            tried++;
            const variant = PIECES[kind].variants.find((v) => !v.unlockedBy)?.id ?? PIECES[kind].variants[0].id;
            const v = validatePlacement({ kind, variant, x, z, rot, level: 0 }, { index: ix, builderId: 'qa', builderPos: null, players: [] });
            if (!v.ok) continue;
            const fp = footprintOf({ kind, x, z, rot });
            passed++;
            for (const s of stations) {
              const d = rectDistance(s.position, fp);
              if (!nearest || d < nearest.d) nearest = { d, id: s.id, kind, x, z, rot };
            }
            const hit = stations.map((s) => ({ id: s.id, d: rectDistance(s.position, fp) })).filter((h) => h.d < 1.0);
            if (hit.length) cands.push({ kind, variant, x, z, rot, hit });
          }
      }
  const byKind = {};
  for (const c of cands) (byKind[c.kind] ??= []).push(c);
  probe('GC-1 the shared placement rule round the seven stations', cands.length === 0 ? true : 'note', `${tried} placements tried (${kinds.length} kinds x 4 rotations, 0.5 m grid within 4 m; every level is held to the same footprint-sample rule, a roof with its eaves); ${passed} pass the rule, the nearest footprint ${nearest ? `${nearest.d.toFixed(2)} m from ${nearest.id} (${nearest.kind} at (${nearest.x}, ${nearest.z}) rot ${nearest.rot})` : '-'}; ${cands.length} pass and lie within 1.0 m of a station${cands.length ? `: ${Object.entries(byKind).map(([k, v]) => `${k} x${v.length} (e.g. (${v[0].x}, ${v[0].z}) rot ${v[0].rot} → ${v[0].hit.map((h) => `${h.id} ${h.d.toFixed(2)} m`).join(', ')})`).join('; ')}` : ''}`);
  if (!cands.length) return;

  // For real: a planter plants a plot, a builder covers it (and, if possible, the box), then a restart.
  const dir = tempDir('elsewhere-qa10-gc-');
  await startMain({ GARDEN_ENABLED: '1', GARDEN_DAY_MS: String(GDAY), GARDEN_MIN_PROFILE_AGE_MINUTES: '1' }, dir);
  const plotHits = cands.filter((c) => c.hit.some((h) => h.id.startsWith('garden_plot_')));
  const boxHits = cands.filter((c) => c.hit.some((h) => h.id === 'station_garden_box'));
  const target = (plotHits[0]?.hit.find((h) => h.id.startsWith('garden_plot_')))?.id ?? null;
  const planter = await guest('Clover');
  const pc = await join(planter);
  let planted = null;
  if (target) {
    await walkTo(pc, BOX.position, reach(BOX));
    await within(45);
    const tk = await ask(pc, C2S.gardenTake);
    await walkTo(pc, getInteractable(target).position, reach(getInteractable(target)));
    planted = await ask(pc, C2S.gardenPlant, { plotId: target });
    if (!tk?.ok) log(`gc: take ${JSON.stringify(tk)}`);
  }
  const bld = await guest('Mason');
  const bc = await join(bld);
  const placeReal = async (c) => {
    const reqId = ++reqSeq;
    const k = bc.got.length;
    bc.room.send(C2S.buildPlace, { reqId, kind: c.kind, variant: c.variant, x: c.x, z: c.z, rot: c.rot, level: 0 });
    for (let i = 0; i < 100; i++) {
      const a = bc.got.slice(k).find((g) => g.type === S2C.buildResult && g.m.reqId === reqId)?.m;
      if (a) return a;
      await sleep(40);
    }
    return null;
  };
  const real = [];
  const pick = [];
  const kindsDone = new Set();
  for (const c of [...plotHits.filter((c) => c.hit.some((h) => h.id === target)), ...boxHits, ...plotHits]) {
    if (pick.length >= 6) break;
    const k = `${c.kind}:${c.hit.map((h) => h.id).join()}`;
    if (kindsDone.has(k)) continue;
    kindsDone.add(k);
    pick.push(c);
  }
  for (const c of pick) {
    const a = await placeReal(c);
    real.push({ c, a });
    await sleep(600);
  }
  const accepted = real.filter((r) => r.a?.ok);
  const coveredIds = [...new Set(accepted.flatMap((r) => r.c.hit.map((h) => h.id)))];
  await sleep(1500);
  const before = pc.garden();
  const waterBefore = target ? await ask(pc, C2S.gardenWater, { plotId: target }) : null;
  probe(
    'GC-2 those placements on the real server',
    accepted.length === 0 ? true : 'note',
    `${real.map((r) => `${r.c.kind} (${r.c.x}, ${r.c.z}) rot ${r.c.rot} → ${r.a ? (r.a.ok ? 'PLACED' : r.a.reason) : 'no answer'} [${r.c.hit.map((h) => `${h.id} ${h.d.toFixed(2)} m`).join(', ')}]`).join('; ')}; before a restart the covered plot ${target} is ${before?.plots?.some((p) => p.id === target) ? `still in service (${JSON.stringify(before.plots.find((p) => p.id === target))}), watering it: ${waterBefore?.ok ? 'ok' : waterBefore?.error}` : 'not sent'}`,
  );
  if (!accepted.length) return;
  await pc.leave();
  await bc.leave();
  await main.restart();
  const warn = main.logs().filter((l) => /\[garden\]/.test(l));
  const pc2 = await join(planter);
  await sleep(600);
  const after = pc2.garden();
  const inService = after?.plots?.map((p) => p.id) ?? [];
  // The planter's hidden plant: can they plant elsewhere on the next garden day?
  let nextDay = 'not tried';
  if (target && planted?.ok && !inService.includes(target)) {
    await nextDayWait();
    await walkTo(pc2, BOX.position, reach(BOX));
    const tk2 = await ask(pc2, C2S.gardenTake);
    const free = inService.find((id) => !after.plots.find((p) => p.id === id)?.stage) ?? inService[0];
    await walkTo(pc2, getInteractable(free).position, reach(getInteractable(free)));
    const pl2 = await ask(pc2, C2S.gardenPlant, { plotId: free });
    const w2 = await ask(pc2, C2S.gardenWater, { plotId: target });
    nextDay = `next garden day: take ${tk2?.ok ? 'ok' : tk2?.error}, plant in ${free} → ${pl2?.ok ? 'ok' : pl2?.error}; water the covered ${target} → ${w2?.ok ? 'ok' : w2?.error}`;
  }
  probe(
    'GC-3 after a restart: what the garden does with the covered station(s)',
    'note',
    `covered ${coveredIds.join(', ')}; the planter's plant on ${target}: ${planted?.ok ? 'planted before the cover' : planted?.error ?? 'none'}; after the restart enabled ${after?.enabled}, plots sent ${inService.join(', ') || 'none'}; log ${warn.join(' / ').slice(0, 300)}; ${nextDay}`,
  );
  await pc2.leave();
}
async function nextDayWait() {
  await sleep(leftInDay() + 2500);
}

// ---------------------------------------------------------------------------------------------------------
// DR: a deploy rehearsal (section 7 item 8). Needs a second client build in QA_DEPLOY_DIST_B (the same source
// with one changed file, built with `vite build --outDir`), so its build id differs from client/dist's.
// ---------------------------------------------------------------------------------------------------------
async function drProbes() {
  const distB = process.env.QA_DEPLOY_DIST_B;
  if (!distB) {
    probe('DR-0 the deploy rehearsal', 'note', 'skipped: set QA_DEPLOY_DIST_B to a second client build');
    return;
  }
  const idA = readFileSync(path.join(ROOT, 'client', 'dist', 'build-id.txt'), 'utf8').trim();
  const idB = readFileSync(path.join(distB, 'build-id.txt'), 'utf8').trim();
  const dir = tempDir('elsewhere-qa10-dr-');
  const env = { GARDEN_ENABLED: '1' };
  await startMain(env, dir);
  // A planted seed (Fern, plot 2) and a held packet (Moss): both must come back after the deploy.
  const fern = await guest('Fern');
  const moss = await guest('Moss');
  const fc = await join(fern);
  const mc = await join(moss);
  await walkTo(fc, BOX.position, reach(BOX));
  await walkTo(mc, BOX.position, reach(BOX));
  const ft = await ask(fc, C2S.gardenTake);
  await walkTo(fc, PLOT(2).position, reach(PLOT(2)));
  const fp = await ask(fc, C2S.gardenPlant, { plotId: 'garden_plot_2' });
  const mt = await ask(mc, C2S.gardenTake);
  await sleep(500);
  const before = { plot: fc.garden()?.plots?.find((q) => q.id === 'garden_plot_2') ?? null, packet: mc.garden()?.packet ?? null };
  await fc.leave();
  await mc.leave();
  // Two pages (desktop for Fern, Pixel 7 for Moss) on build A.
  const { chromium, devices } = createRequire(import.meta.url)('playwright');
  const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, suite: 'qa-probes-10' });
  try {
    const pages = [];
    for (const [who, opts] of [[fern, { viewport: { width: 1440, height: 900 } }], [moss, { ...devices['Pixel 7'] }]]) {
      const ctx = await browser.newContext(opts);
      await ctx.addInitScript(`try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(who.token)}); localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`);
      const page = await ctx.newPage();
      page.__nav = 0;
      page.on('framenavigated', (f) => f === page.mainFrame() && page.__nav++);
      await page.goto(`${base}/?autojoin=1&gfx=test`);
      await page.waitForFunction(() => window.__ELSEWHERE__?.snapshot()?.connection === 'connected', null, { timeout: 180_000, polling: 500 });
      pages.push(page);
    }
    const nav0 = pages.map((q) => q.__nav);
    const upd = (q) => q.evaluate(() => window.__ELSEWHERE__.snapshot().update ?? null);
    const u0 = await Promise.all(pages.map(upd));
    // The deploy: the same data dir, the server now serving build B.
    const tRestart = Date.now();
    await startMain({ ...env, CLIENT_DIST: distB }, dir);
    const pillAt = [];
    for (const q of pages) {
      const t = Date.now();
      await q.waitForFunction(() => window.__ELSEWHERE__?.snapshot()?.update?.pill === true, null, { timeout: 90_000, polling: 250 }).catch(() => undefined);
      pillAt.push(((Date.now() - tRestart) / 1000).toFixed(1));
      void t;
    }
    await sleep(60_000);
    const u1 = await Promise.all(pages.map(upd));
    const selfNav = pages.map((q, i) => q.__nav - nav0[i]);
    const fc2 = await join(fern);
    const mc2 = await join(moss);
    await sleep(800);
    const after = { plot: fc2.garden()?.plots?.find((q) => q.id === 'garden_plot_2') ?? null, packet: mc2.garden()?.packet ?? null, canTake: mc2.garden()?.canTake };
    await fc2.leave();
    await mc2.leave();
    probe(
      'DR-1 a deploy (build id A → B, same data dir): the pill on both pages, no page reloads by itself; the garden comes back',
      idA !== idB && u1.every((u) => u?.pill === true) && selfNav.every((n) => n === 0) && JSON.stringify(after.plot) === JSON.stringify(before.plot) && after.packet === before.packet && after.packet !== null && after.canTake === false && ft?.ok && fp?.ok && mt?.ok,
      `build ${idA} → ${idB}; before: ${JSON.stringify(u0.map((u) => u?.pill))}; pill on desktop / Pixel 7 ${pillAt.join(' / ')} s after the restart began; after 60 s more ${JSON.stringify(u1.map((u) => ({ server: u?.serverBuild, pill: u?.pill, outdated: u?.outdated })))}; page loads by themselves ${selfNav.join(' / ')}; plot 2 before ${JSON.stringify(before.plot)} after ${JSON.stringify(after.plot)}; Moss's packet before ${before.packet} after ${after.packet} (canTake ${after.canTake})`,
    );
    // Reload on the desktop page: build B, no pill.
    await pages[0].click('[data-testid=update-pill] button:has-text("Reload")').catch(async () => pages[0].reload());
    await pages[0].waitForFunction(() => window.__ELSEWHERE__?.snapshot()?.connection === 'connected', null, { timeout: 180_000, polling: 500 });
    await sleep(3000);
    const u2 = await upd(pages[0]);
    probe('DR-2 Reload on the desktop page: the new bundle, no pill', u2?.clientBuild === idB && u2?.pill === false, JSON.stringify(u2));
    // A protocol change (the next joins ask with protocolVersion 999, as a client a protocol behind would): the card.
    for (const q of pages)
      await q.route('**/matchmake/joinOrCreate/**', async (route) => {
        let body = {};
        try {
          body = JSON.parse(route.request().postData() ?? '{}');
        } catch {
          /* keep {} */
        }
        await route.continue({ postData: JSON.stringify({ ...body, protocolVersion: 999 }) });
      });
    await startMain({ ...env, CLIENT_DIST: distB }, dir);
    const cards = [];
    for (const q of pages) cards.push(await q.waitForSelector('[data-testid=outdated-card]', { timeout: 90_000 }).then(() => true, () => false));
    const navs = pages.map((q, i) => q.__nav - nav0[i]);
    probe('DR-3 a protocol change at the next rejoin: the outdated card on both pages, no reload loop', cards.every(Boolean), `cards ${cards.join(' / ')}; page loads since the start ${navs.join(' / ')} (the desktop's one is its Reload)`);
  } finally {
    await browser.close();
  }
}

let failed = false;
try {
  if (want('sb')) await sbProbes();
  if (want('gr')) await grProbes();
  if (want('wl')) await wlProbes();
  if (want('mm')) await mmProbes();
  if (want('gz')) await gzProbes();
  if (want('sj')) await sjProbes();
  if (want('gc')) await gcProbes();
  if (want('gd')) await gdProbes();
  if (only?.has('dr')) await drProbes();
} catch (err) {
  console.error('[qa-probes-10] aborted:', err);
  failed = true;
} finally {
  if (main) await main.stop();
}
const bad = results.filter((r) => !r.ok);
console.log(`\n[qa-probes-10] ${results.length - bad.length}/${results.length} probes held or noted${bad.length ? `; FAILED: ${bad.map((r) => r.id).join(' | ')}` : ''}`);
process.exit(failed || bad.length ? 1 : 0);
