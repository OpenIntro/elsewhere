#!/usr/bin/env node
/**
 * Brief YT (cycle 09) — the wild snow yeti, end to end against the REAL production build. The server decides
 * where it is and what it does (server/src/yeti); the pages only draw it from the server's leg.
 *
 *   npm run build && npm run e2e:yeti
 *
 * Own production server (scripts/lib/server.mjs; port $YETI_PORT or 2721, fresh temp DATA_DIR) with
 * YETI_ENABLED=1 YETI_FORCE=on SEASON_FORCE=winter WEATHER_FORCE_COVER=0.6 and an ADMIN_TOKEN; also
 * WEATHER_ENABLED=1 WEATHER_FORCE=clear FESTIVE_FORCE=off (no falling snow changes the frame) and
 * BUILD_RANGE=400 (A's protocol client builds a hut in the Cove Meadow from anywhere). With YETI_SHOTS the
 * world day is 4 minutes (DAY_LENGTH_MINUTES=4) so each shot can wait for daylight. Client A: desktop 1440x900.
 * Client B: Pixel 7 emulation (touch). C: a protocol client (a guest over the real socket, walking with
 * server-validated C2S.move). A's own session token also drives a short-lived protocol client for the hut.
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass; run in the order 1, 2, 3, 4, 6, 5 — 5 restarts):
 *  1. A and B both see the yeti; at one server time their poses agree within 0.3 m and with the admin GET's
 *     payload; player-count 2 on both, /api/health players 2, /api/today onlineNow 2, admin players 2; its label
 *     is data-kind="creature"; no yeti on the map, in the Gazette (admin compile) or in World Memory
 *  2. Admin goTo a rest waypoint; A walks within 6 m: curious facing A within 3 s; B sees the same moodSeq
 *  3. A mashes E for 20 s at "Wave · Snow yeti": the first press waves (mood wave, the keepsake text, the tuft
 *     in Things), the rest wait ("Not yet"): no rate_limited answer or S2C.rateLimited, no chat-mute notice,
 *     the keepsake once; a second wave 25 s later waves back without a second tuft; B taps the yeti from ~20 m
 *     → walks closer, then mashes the action button's "Wave" for 20 s (the same: answered, never limited or
 *     muted); forged C2S.yeti from 30 m → too_far, from inside the Café → indoors, a burst →
 *     rate_limited (and S2C.rateLimited)
 *  4. A builds a hut across an edge (protocol client, A's token): over 90 s every sampled pose (admin GET each
 *     2 s) is walkable, outside interiors and ≥ 3 m from every piece, and the blocked edge is never walked;
 *     A (keys) and B (taps) walk through the yeti with no correction
 *  6. A and B with Snow play on: A hits the yeti → startled, a flurry to A alone; a second hit within 15 s
 *     gets none; C (no Snow play) is never targeted and its throw is refused; no snowball fight in World
 *     Memory or the Gazette compile
 *  5. Second server start without YETI_FORCE (winter, cover 0.6): present; admin cover 0 + clear → leaving,
 *     absent, C2S.yeti refused `absent`; cover 0.6 → it rises at a den; restart → present at a rest waypoint,
 *     the same for A and B; Pixel 7 (a fresh page): no yeti mesh before 8 s and the first present payload,
 *     ≤ +1 draw call, programs unchanged; the frame measured with and without the yeti; zero console errors
 *
 * Env: YETI_PORT, YETI_SHOTS (screenshot dir, e.g. docs/screenshots/yeti; default none), YETI_CLIENT_DIST
 * (serve another client build; the static server refuses paths containing `.claude`), YETI_VERBOSE=1, E2E_RESULT.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@colyseus/sdk';
import { C2S, CONFIG, INTERACTABLES, PIECES, PieceIndex, ROOM_NAME, S2C, YETI_TEXT, footprintOf, groundHeight, interiorAnchor, interiorAt, isWalkable, protectedZoneAt, snowOutdoors, yetiPoseAt, yetiWaypoint } from '@elsewhere/shared';
import { assert, hopToward, keyboardRoute, query, sleep, snap, waitSnap } from './lib/browser.mjs';
import { createServer } from './lib/server.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.YETI_PORT ?? 2721);
const SHOTS = shotsDir(process.env.YETI_SHOTS, null, ROOT);
const ADMIN_TOKEN = `yeti-admin-${Math.random().toString(36).slice(2, 14)}`;
const SECRET = randomBytes(32).toString('hex');
/**
 * Every switch the suite depends on, pinned for every server start: scripts/lib/server.mjs spreads
 * process.env first, so an outer value (a QA plan's YETI_FORCE=on, WEATHER_FORCE=rain:0.8, SEASON_FORCE=spring…)
 * would otherwise leak in. An empty string reads as unset on the server and also keeps a local .env out.
 */
const baseEnv = {
  YETI_ENABLED: '1',
  YETI_FORCE: '',
  SNOWPLAY_ENABLED: '1',
  SEASON_FORCE: 'winter',
  SEASON_PHASE_FORCE: '',
  WEATHER_ENABLED: '1',
  WEATHER_FORCE: 'clear',
  WEATHER_FORCE_COVER: '0.6',
  WEATHER_SLOT_MINUTES: '',
  WEATHER_SEED: '',
  WEATHER_PHONE_PARTICLES: '',
  RAIN_ENABLED: '1',
  RAIN_PHONE_PARTICLES: '',
  FESTIVE_FORCE: 'off',
  BUILD_RANGE: '400',
  ADMIN_TOKEN,
  SESSION_SECRET: SECRET,
  DAY_LENGTH_MINUTES: SHOTS ? '4' : '',
  ...(process.env.YETI_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.YETI_CLIENT_DIST) } : {}),
};
const serverOpts = (env, dataDir) => ({ port: PORT, env, label: 'yeti', verbose: !!process.env.YETI_VERBOSE, tmpPrefix: 'elsewhere-yeti-', ...(dataDir ? { dataDir } : {}) });
let server = createServer(serverOpts({ ...baseEnv, YETI_FORCE: 'on' }));
const BASE = server.url;

const log = (...x) => console.log('[yeti]', ...x);
const pageErrors = [];
const out = resultFile('yeti', () => pageErrors);
const results = [];
const pages = {};
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  out.add(name, ok, detail);
  console.log(`[yeti] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    record(name, true, `${detail ?? ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`.trim());
  } catch (err) {
    record(name, false, String(err?.message ?? err));
    for (const [label, page] of Object.entries(pages)) if (page && !page.isClosed()) await shot(page, `fail-${name.split('.')[0]}-${label}`);
  }
}
const corrections = { A: 0, B: 0 };
/** Frames naming a rate limit (S2C.rateLimited or a rate_limited answer) or a chat mute reaching each page. */
const frames = { A: { limited: 0, muted: 0 }, B: { limited: 0, muted: 0 } };
/** The corrections themselves (S2C.correction decoded from the frame: the type, then its msgpack payload). */
const correctionLog = { A: [], B: [] };
const CORRECTION_TYPE = Buffer.concat([Buffer.from([0xa0 | 'correction'.length]), Buffer.from('correction')]);
/**
 * A minimal msgpack reader for the correction payload (the server packs with `useRecords: false`, so plain
 * msgpack: maps, strings, numbers, nil/bools). Anything else (an extension) throws, which reads as 'undecoded'
 * and fails check 4, so an unknown frame is never taken for a harmless one. Kept here so the suite needs no
 * msgpack package of its own.
 */
function unpackOne(buf, start = 0) {
  let o = start;
  const u8 = () => buf[o++];
  const take = (n) => { const s = buf.subarray(o, o + n); if (s.length < n) throw new Error('short'); o += n; return s; };
  const str = (n) => take(n).toString('utf8');
  const read = () => {
    const b = u8();
    if (b === undefined) throw new Error('short');
    if (b <= 0x7f) return b;
    if (b >= 0xe0) return b - 0x100;
    if ((b & 0xf0) === 0x80) return map(b & 0x0f);
    if ((b & 0xf0) === 0x90) return arr(b & 0x0f);
    if ((b & 0xe0) === 0xa0) return str(b & 0x1f);
    switch (b) {
      case 0xc0: return null;
      case 0xc2: return false;
      case 0xc3: return true;
      case 0xca: return take(4).readFloatBE(0);
      case 0xcb: return take(8).readDoubleBE(0);
      case 0xcc: return take(1).readUInt8(0);
      case 0xcd: return take(2).readUInt16BE(0);
      case 0xce: return take(4).readUInt32BE(0);
      case 0xcf: return Number(take(8).readBigUInt64BE(0));
      case 0xd0: return take(1).readInt8(0);
      case 0xd1: return take(2).readInt16BE(0);
      case 0xd2: return take(4).readInt32BE(0);
      case 0xd3: return Number(take(8).readBigInt64BE(0));
      case 0xd9: return str(take(1).readUInt8(0));
      case 0xda: return str(take(2).readUInt16BE(0));
      case 0xdb: return str(take(4).readUInt32BE(0));
      case 0xdc: return arr(take(2).readUInt16BE(0));
      case 0xdd: return arr(take(4).readUInt32BE(0));
      case 0xde: return map(take(2).readUInt16BE(0));
      case 0xdf: return map(take(4).readUInt32BE(0));
      default: throw new Error(`msgpack type 0x${b.toString(16)} not expected in a correction`);
    }
  };
  const arr = (n) => Array.from({ length: n }, read);
  const map = (n) => { const m = {}; for (let k = 0; k < n; k++) { const key = read(); m[String(key)] = read(); } return m; };
  return read();
}
function decodeCorrection(buf) {
  buf = Buffer.from(buf);
  const i = buf.indexOf(CORRECTION_TYPE);
  if (i < 0) return { reason: 'undecoded' };
  try {
    const c = unpackOne(buf, i + CORRECTION_TYPE.length);
    return c && typeof c.reason === 'string' ? { reason: c.reason, x: c.x, z: c.z } : { reason: 'undecoded' };
  } catch {
    return { reason: 'undecoded' };
  }
}
/** True while the server is down for a restart: the pages' failed loads and reconnects then are expected (as in e2e:build). */
let restarting = false;
function watch(page, label, key) {
  page.on('pageerror', (e) => pageErrors.push(`${label} pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (restarting && /WebSocket|ERR_CONNECTION_REFUSED|Failed to load resource|Failed to fetch|net::|matchmake|reconnect|\[net\]/i.test(m.text())) return;
    if (m.type() === 'error') pageErrors.push(`${label} console.error: ${m.text()}`);
  });
  // Server corrections reaching this page (the frame names its message type).
  page.on('websocket', (ws) => {
    ws.on('framereceived', (f) => {
      const p = f.payload;
      if (typeof p !== 'string' && p?.includes?.('correction')) {
        corrections[key]++;
        correctionLog[key].push({ t: Date.now(), ...decodeCorrection(p) });
      }
      if (p?.includes?.('rate_limited')) frames[key].limited++;
      if (p?.includes?.('chat_muted')) frames[key].muted++;
    });
  });
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch((e) => log('screenshot failed', name, e.message));
}
async function http(p, { method = 'GET', token, body } = {}) {
  const r = await fetch(`${BASE}${p}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}
async function admin(method, p, body) {
  const r = await http(p, { method, token: ADMIN_TOKEN, body });
  assert(r.status === 200, `admin ${method} ${p} ${JSON.stringify(body ?? '')}: HTTP ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}
const yetiAdmin = () => admin('GET', '/api/admin/yeti');
const yetiSet = (body) => admin('POST', '/api/admin/yeti', body);
const weatherSet = (body) => admin('POST', '/api/admin/weather', body);
/** The yeti's pose now from the admin payload (server and suite share this machine's clock). */
function poseOf(payload, t = Date.now()) {
  return payload.phase === 'absent' ? null : yetiPoseAt(payload, t);
}
const dist = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

const LOW_GFX = `try { if (!localStorage.getItem('elsewhere.settings.v1')) localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
const joined = (s) => s?.local?.ready && s.navReady && s.build?.synced && s.weather?.payload && s.yeti && s.yetiModel;

// --- protocol clients ------------------------------------------------------------------------------------------
const proto = [];
class Proto {
  constructor(name) {
    this.name = name;
    this.inbox = new Map();
    this.seq = 0;
  }
  async connect(token) {
    if (!token) {
      const session = await http('/api/session/guest', { method: 'POST', body: { name: this.name } });
      assert(session.status === 200, `${this.name}: guest session ${session.status}`);
      token = session.body.token;
    }
    this.token = token;
    this.room = await new Client(BASE.replace(/^http/, 'ws')).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token, name: this.name });
    for (const type of Object.values(S2C)) this.room.onMessage(type, (p) => this.push(type, p));
    this.room.onMessage('*', () => undefined);
    const welcome = await this.next(S2C.welcome, () => true, 10_000);
    assert(welcome, `${this.name}: no welcome`);
    this.sid = welcome.sessionId;
    await this.until(() => this.me(), 'own player state');
    proto.push(this);
    return this;
  }
  push(type, p) {
    if (!this.inbox.has(type)) this.inbox.set(type, []);
    this.inbox.get(type).push(p);
    if (type === S2C.correction && this.pos) this.pos = { x: p.x, z: p.z };
  }
  got(type, pred = () => true) {
    return (this.inbox.get(type) ?? []).filter(pred);
  }
  async next(type, pred = () => true, timeout = 5000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const hit = this.got(type, pred)[0];
      if (hit) return hit;
      await sleep(25);
    }
    return null;
  }
  async until(fn, label, timeout = 8000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const v = fn();
      if (v) return v;
      await sleep(25);
    }
    throw new Error(`${this.name}: timed out waiting for ${label}`);
  }
  me() {
    return this.room.state.players?.get(this.sid);
  }
  send(type, payload) {
    this.room.send(type, payload);
  }
  /** Send a (possibly forged) C2S.yeti and resolve to the server's answer. */
  async yeti(payload) {
    const n = this.got(S2C.yetiResult).length;
    this.send(C2S.yeti, payload);
    await this.until(() => this.got(S2C.yetiResult).length > n, `${this.name}: the answer to C2S.yeti`);
    return this.got(S2C.yetiResult)[n];
  }
  async throwAt(target) {
    const n = this.got(S2C.snowballResult).length;
    this.send(C2S.snowball, { target });
    await this.until(() => this.got(S2C.snowballResult).length > n, `${this.name}: the answer to a throw`);
    return this.got(S2C.snowballResult)[n];
  }
  /** Walk (server-validated moves, ≈ 5.7 m/s) until within `range` of `target`. */
  async walkTo(target, range = 0.3) {
    const me = this.me();
    this.pos = { x: me.x, z: me.z };
    const route = findPath(this.pos, target, range);
    assert(route, `${this.name}: no path to ${JSON.stringify(target)}`);
    for (const wp of route) {
      for (let guard = 0; guard < 400; guard++) {
        const dx = wp.x - this.pos.x;
        const dz = wp.z - this.pos.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.05) break;
        const k = Math.min(1, 0.38 / d);
        this.pos = { x: this.pos.x + dx * k, z: this.pos.z + dz * k };
        this.send(C2S.move, { x: this.pos.x, z: this.pos.z, rot: Math.atan2(dx, dz), anim: 'run', seq: ++this.seq });
        await sleep(1000 / 15);
      }
    }
    this.send(C2S.move, { x: this.pos.x, z: this.pos.z, rot: 0, anim: 'idle', seq: ++this.seq });
    await sleep(400);
    const now = this.me();
    return { x: now.x, z: now.z, d: Math.hypot(now.x - target.x, now.z - target.z) };
  }
  async leave() {
    await this.room?.leave(true).catch(() => undefined);
  }
}
/** A* on a 0.5 m grid over the shared collision world (the server's own walkability rules). */
function findPath(from, to, range) {
  const G = 0.5;
  const key = (i, j) => `${i},${j}`;
  const pt = (i, j) => ({ x: i * G, z: j * G });
  const radius = CONFIG.movement.playerRadius + 0.12;
  const memo = new Map();
  const ok = (i, j) => {
    const k = key(i, j);
    if (!memo.has(k)) memo.set(k, isWalkable(pt(i, j), radius));
    return memo.get(k);
  };
  const si = Math.round(from.x / G);
  const sj = Math.round(from.z / G);
  const h = (i, j) => Math.hypot(i * G - to.x, j * G - to.z);
  const open = [[h(si, sj), 0, si, sj]];
  const came = new Map([[key(si, sj), null]]);
  const cost = new Map([[key(si, sj), 0]]);
  for (let iter = 0; open.length && iter < 400_000; iter++) {
    let bi = 0;
    for (let n = 1; n < open.length; n++) if (open[n][0] < open[bi][0]) bi = n;
    const [, g, i, j] = open.splice(bi, 1)[0];
    if (h(i, j) <= Math.max(range, 0.36)) {
      const outPath = [];
      for (let k = key(i, j); k; k = came.get(k)) {
        const [a, b] = k.split(',').map(Number);
        outPath.unshift(pt(a, b));
      }
      if (range < 0.36) outPath.push({ ...to });
      return outPath;
    }
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const ni = i + di;
      const nj = j + dj;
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

// --- places ----------------------------------------------------------------------------------------------------
const EMPTY = new PieceIndex();
const REST = 'stones_rest';
const W = yetiWaypoint(REST);
assert(W && W.kind === 'rest', `${REST} is not a rest waypoint`);
/** A thing you could use is in reach (its prompt would win over the yeti's, as it should). */
const thingNear = (p) => INTERACTABLES.some((it) => Math.hypot(it.position.x - p.x, it.position.z - p.z) < (it.radius ?? CONFIG.interaction.radius) + 1.5);
/** An open spot (a player fits with room to spare, outdoors) about `d` m from the yeti's rest spot towards the camera (SE). */
function spotNear(d, { bearing = Math.PI / 4, slack = [0, -0.5, 0.5, -1, 1], from = W } = {}) {
  for (let k = 0; k < 40; k++) {
    for (const s of [1, -1]) {
      const b = bearing + s * k * 0.05;
      for (const dd of slack.map((k) => d + k)) {
        const p = { x: from.x + Math.sin(b) * dd, z: from.z + Math.cos(b) * dd };
        if (isWalkable(p, CONFIG.movement.playerRadius + 0.45) && snowOutdoors(EMPTY, p) && !interiorAt(p, 4) && !protectedZoneAt(p, 4) && !thingNear(p)) return { x: Math.round(p.x * 100) / 100, z: Math.round(p.z * 100) / 100 };
      }
    }
  }
  throw new Error(`no open spot ${d} m from ${from.id ?? JSON.stringify(from)}`);
}
// The camera sits at +X +Z looking north-west: spots to the south-east keep the yeti up the screen.
const A_STAGE = spotNear(13);
const B_STAGE = spotNear(19.6);
const A_NEAR = spotNear(3.8, { slack: [0, -0.3, -0.6, 0.3, 0.6] });
const C_FAR = spotNear(30, { bearing: Math.PI / 2.4 });
/** Beside the rest spot, a quarter turn from the stage (out of the way of B's walk in from the south-east). */
const A_SIDE = spotNear(5, { bearing: (3 * Math.PI) / 4, slack: [0, 0.5, 1] });
const CAFE_IN = interiorAnchor('cafe', 'table_2').position;
// The hut: across the Cove Meadow edge cove_east–den_cove (open, buildable land); goTo cove_east leaves it one way out.
const HUT_EDGE = ['cove_east', 'den_cove'];
const HUT_C = (() => {
  const a = yetiWaypoint(HUT_EDGE[0]);
  const b = yetiWaypoint(HUT_EDGE[1]);
  return { x: Math.round((a.x + b.x) / 4) * 2, z: Math.round((a.z + b.z) / 4) * 2 };
})();
const HUT = [];
for (const dx of [-1, 1]) HUT.push({ x: HUT_C.x + dx, z: HUT_C.z - 2, rot: 0 }, { x: HUT_C.x + dx, z: HUT_C.z + 2, rot: 0 });
for (const dz of [-1, 1]) HUT.push({ x: HUT_C.x - 2, z: HUT_C.z + dz, rot: 1 }, { x: HUT_C.x + 2, z: HUT_C.z + dz, rot: 1 });

/** A protocol client on A's own session token that builds (the real server path). */
async function buildHut(token) {
  const room = await new Client(BASE.replace(/^http/, 'ws')).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token });
  const answers = new Map();
  room.onMessage(S2C.buildResult, (m) => answers.set(m.reqId, m));
  room.onMessage('*', () => undefined);
  let req = 500;
  const ask = async (type, payload) => {
    const reqId = ++req;
    room.send(type, { reqId, ...payload });
    for (let i = 0; i < 400 && !answers.has(reqId); i++) await sleep(25);
    const r = answers.get(reqId);
    assert(r, `no answer to ${type}`);
    return r;
  };
  const ids = [];
  try {
    await sleep(800);
    for (const w of HUT) {
      const place = () => ask(C2S.buildPlace, { kind: 'wall', variant: PIECES.wall.variants[0].id, x: w.x, z: w.z, rot: w.rot, level: 0 });
      let r = await place();
      if (!r.ok && r.natureId) {
        await ask(C2S.buildClear, { id: r.natureId });
        r = await place();
      }
      for (let i = 0; i < 20 && !r.ok && r.reason === 'rate_limited'; i++) {
        await sleep(1000);
        r = await place();
      }
      assert(r.ok, `the hut wall at ${w.x},${w.z}: ${JSON.stringify(r)}`);
      ids.push(r.pieceId);
    }
  } finally {
    await room.leave().catch(() => undefined);
  }
  return ids;
}
const pieceRects = () => HUT.map((w) => footprintOf({ kind: 'wall', x: w.x, z: w.z, rot: w.rot }));
function rectDistance(p, r) {
  const dx = Math.max(r.minX - p.x, 0, p.x - r.maxX);
  const dz = Math.max(r.minZ - p.z, 0, p.z - r.maxZ);
  return Math.hypot(dx, dz);
}
const onSegment = (p, a, b, eps = 0.3) => {
  const vx = b.x - a.x;
  const vz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.z - a.z) * vz) / (vx * vx + vz * vz)));
  return Math.hypot(a.x + vx * t - p.x, a.z + vz * t - p.z) < eps;
};

// --- page helpers ------------------------------------------------------------------------------------------------
const ys = async (page) => (await snap(page)).yeti;
/** The page's next yeti answer after `n0`. */
async function answerAfter(page, n0, label) {
  const s = await waitSnap(page, (q) => q.yeti.results.some((r) => r.n > n0), `${label}: the server's answer`, 10_000);
  return s.yeti.results.find((r) => r.n > n0);
}
/** Wait until the yeti stands up at a waypoint (after an admin goTo) and return the admin state. */
async function goTo(id, timeout = 20_000) {
  await yetiSet({ goTo: id });
  const w = yetiWaypoint(id);
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const s = await yetiAdmin();
    if (s.payload.phase === 'roaming' && s.node === id && dist(poseOf(s.payload), w) < 0.05) return s;
    await sleep(250);
  }
  throw new Error(`the yeti did not come up at ${id}: ${JSON.stringify(await yetiAdmin())}`);
}
/** The screen point that picks the yeti on a page (its pick anchors), or null. */
async function yetiScreenPoint(page, kind) {
  const y = (await snap(page)).yeti.pose;
  if (!y) return null;
  const vp = page.viewportSize();
  const g = groundHeight(y.x, y.z);
  for (const h of [1.4, 1.0, 1.9, 0.7, 2.2]) {
    const at = await query(page, 'worldToScreen', y.x, y.z, g + h);
    if (!at || at.x < 8 || at.y < 8 || at.x > vp.width - 8 || at.y > vp.height - 8) continue;
    // A real tap there must reach the canvas, not a HUD pill or button over it.
    const onCanvas = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName === 'CANVAS', [at.x, at.y]);
    if (!onCanvas) continue;
    const pk = await query(page, 'pick', at.x, at.y, kind);
    if (pk?.kind === 'yeti') return at;
  }
  return null;
}
async function closeSheets(page) {
  for (let i = 0; i < 3; i++) {
    const btn = page.locator('[data-testid=sheet-close]').first();
    if (!(await btn.isVisible().catch(() => false))) return;
    if (page.__touch) await btn.tap();
    else await btn.click();
    await sleep(400);
  }
}
async function promptText(page) {
  const el = page.locator('[data-testid=interact-prompt]');
  if (!(await el.count())) return '';
  return ((await el.first().innerText().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
}
/** Until the page's wave gate (client/src/net/yeti.ts, the server's limits mirrored) lets a wave out. */
const waveReady = (page, label) => waitSnap(page, (s) => s.yeti.waveWaitMs === 0, `${label}: the wave gate open`, 30_000);
/**
 * A real player mashing (combined QA): `press` every ~100 ms for `ms`. Returns what the page saw meanwhile —
 * the presses, the labels shown, its local limiter's refusals, and the rate-limit / mute frames that reached it.
 */
async function mash(page, key, press, read, ms) {
  const f0 = { ...frames[key] };
  const s0 = await snap(page);
  const labels = new Set();
  let presses = 0;
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await press();
    presses++;
    labels.add(await read());
    await sleep(100);
  }
  const s1 = await snap(page);
  const answers = s1.yeti.results.filter((r) => r.n > s0.yeti.resultN);
  return {
    presses,
    labels: [...labels].filter(Boolean),
    answers,
    sent: s1.yeti.resultN - s0.yeti.resultN,
    held: s1.yeti.held - s0.yeti.held,
    localLimited: s1.net.limitedSends - s0.net.limitedSends,
    limitedFrames: frames[key].limited - f0.limited,
    mutedFrames: frames[key].muted - f0.muted,
  };
}
function assertQuietMash(m, who) {
  const detail = `${who}: ${JSON.stringify({ ...m, answers: m.answers.map((r) => (r.ok ? (r.keepsake ? 'ok+keepsake' : 'ok') : r.reason)) })}`;
  assert(m.answers.length >= 1 && m.answers[0].ok, `no wave answered first: ${detail}`);
  assert(!m.answers.some((r) => r.reason === 'rate_limited'), `a rate_limited answer: ${detail}`);
  assert(m.limitedFrames === 0 && m.localLimited === 0, `rate limited while mashing: ${detail}`);
  assert(m.mutedFrames === 0, `a chat-mute notice: ${detail}`);
  assert(m.held > 0 && m.labels.some((l) => /Not yet/.test(l)), `the gate never held a press back / no "Not yet": ${detail}`);
  return `${who} mashed ${m.presses}× in 20 s → ${m.sent} sent (${m.answers.map((r) => (r.ok ? (r.keepsake ? 'ok+keepsake' : 'ok') : r.reason)).join(', ')}), ${m.held} held, labels ${m.labels.map((l) => `"${l}"`).join(' / ')}; no rate limit, no mute`;
}
/** Back to about the default camera zoom (70) by the page's own controls (check 3 zooms the phone out to find it). */
async function zoomHome(page) {
  for (let i = 0; i < 8; i++) {
    const z = (await snap(page)).camera?.zoomTarget;
    if (typeof z !== 'number' || (z > 70 / 1.2 && z < 70 * 1.2)) return z;
    const label = z < 70 ? 'Zoom in' : 'Zoom out';
    if (page.__touch) await page.locator(`button[aria-label="${label}"]`).first().tap().catch(() => undefined);
    else await page.keyboard.press(z < 70 ? 'Equal' : 'Minus');
    await sleep(300);
  }
  return (await snap(page)).camera?.zoomTarget;
}
async function actionText(page) {
  const el = page.locator('[data-testid=touch-action]');
  if (!(await el.count())) return '';
  return ((await el.first().innerText().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
}
/** Median of the whole frame's draw calls / triangles over a few frames (BuildLayer's renderer info). */
async function frameStats(page, n = 9) {
  const calls = [];
  const tris = [];
  for (let i = 0; i < n; i++) {
    await sleep(350);
    const s = await snap(page);
    calls.push(s.buildRender.frame.calls);
    tris.push(s.buildRender.frame.triangles);
  }
  const med = (xs) => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const s = await snap(page);
  const canvases = await page.evaluate(() => document.querySelectorAll('canvas').length);
  return { calls: med(calls), triangles: med(tris), programs: s.yetiModel.programs, yetiDraws: s.yetiModel.drawsLastFrame, contexts: s.contexts, canvases };
}
async function measure(page) {
  await query(page, 'yetiMeasureHidden', false);
  await sleep(600);
  const withY = await frameStats(page);
  await query(page, 'yetiMeasureHidden', true);
  await sleep(600);
  const without = await frameStats(page);
  await query(page, 'yetiMeasureHidden', false);
  return { with: withY, without };
}

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
log(`server ${BASE}${baseEnv.CLIENT_DIST ? `; client ${baseEnv.CLIENT_DIST}` : ''}; shots ${SHOTS ?? 'none'}`);
log(`stage A ${JSON.stringify(A_STAGE)} side ${JSON.stringify(A_SIDE)} B ${JSON.stringify(B_STAGE)} near ${JSON.stringify(A_NEAR)} far ${JSON.stringify(C_FAR)}; hut at ${JSON.stringify(HUT_C)}`);
await server.start();
log(`data dir ${server.dataDir}`);
const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'yeti' });

let a = null;
let b = null;
let ctxB = null;
let sidA = null;
let sidB = null;
let tokenA = null;
let C = null;
const suiteStart = Date.now();
const perf = {};
try {
  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  ctxB = await browser.newContext({ ...devices['Pixel 7'] });
  await ctxA.addInitScript(LOW_GFX);
  await ctxB.addInitScript(LOW_GFX);
  a = await ctxA.newPage();
  b = await ctxB.newPage();
  b.__touch = true;
  watch(a, 'A(desktop)', 'A');
  watch(b, 'B(phone)', 'B');
  pages.A = a;
  pages.B = b;
  await a.goto(`${BASE}/?autojoin=1`);
  const sa0 = await waitSnap(a, joined, 'A joined', 120_000);
  await b.goto(`${BASE}/?autojoin=1`);
  const sb0 = await waitSnap(b, joined, 'B joined', 120_000);
  sidA = sa0.sessionId;
  sidB = sb0.sessionId;
  tokenA = await a.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
  assert(tokenA, 'no session token in A');
  assert(sa0.weather.payload.snowCover >= 0.59 && sa0.weather.payload.season === 'winter', `A's weather ${JSON.stringify(sa0.weather.payload)}`);
  // Both walk out towards the Woods (the yeti is wherever the boot hash put it meanwhile).
  await Promise.all([hopToward(a, A_STAGE, 1.2, 300_000), hopToward(b, B_STAGE, 1.2, 300_000)]);

  await check('1. A and B see the same yeti (≤ 0.3 m at one server time, = the admin payload); every count says 2; creature label; not on the map, in the Gazette or World Memory', async () => {
    const st = await goTo(REST);
    await waitSnap(a, (s) => s.yeti.pose && s.yetiModel.created && s.yetiModel.visible, 'A: the yeti drawn', 30_000);
    await waitSnap(b, (s) => s.yeti.pose && s.yetiModel.created && s.yetiModel.visible, 'B: the yeti drawn', 30_000);
    // The same pose at one server time: a moment ahead of both pages' clocks.
    const T = Date.now() + 1500;
    const [pa, pb] = await Promise.all([query(a, 'yetiPoseAt', T), query(b, 'yetiPoseAt', T)]);
    const ad = await yetiAdmin();
    const pAdmin = poseOf(ad.payload, T);
    assert(pa && pb && pAdmin, `poses A ${JSON.stringify(pa)} B ${JSON.stringify(pb)} admin ${JSON.stringify(pAdmin)}`);
    const dAB = dist(pa, pb);
    const dA = dist(pa, pAdmin);
    const dB = dist(pb, pAdmin);
    assert(dAB <= 0.3 && dA <= 0.3 && dB <= 0.3, `poses differ: A–B ${dAB.toFixed(3)} m, A–admin ${dA.toFixed(3)}, B–admin ${dB.toFixed(3)}`);
    const [qa, qb] = [await ys(a), await ys(b)];
    assert(JSON.stringify(qa.payload) === JSON.stringify(ad.payload) && JSON.stringify(qb.payload) === JSON.stringify(ad.payload), `payloads differ:\nA ${JSON.stringify(qa.payload)}\nB ${JSON.stringify(qb.payload)}\nadmin ${JSON.stringify(ad.payload)}`);
    // Counts: it is not a player anywhere.
    const countA = (await a.locator('[data-testid=player-count]').innerText()).trim();
    const countB = (await b.locator('[data-testid=player-count]').innerText()).trim();
    const health = await http('/api/health');
    // /api/today is cached for a minute (TODAY_CACHE_MS): wait for a fresh answer.
    let today = await http('/api/today', { token: tokenA });
    for (let i = 0; i < 70 && today.body?.onlineNow !== 2; i++) {
      await sleep(1000);
      today = await http('/api/today', { token: tokenA });
    }
    const players = (await admin('GET', '/api/admin/players')).players;
    const sa = await snap(a);
    assert(countA === '2' && countB === '2', `player-count A ${countA} B ${countB}`);
    assert(health.body.players === 2, `/api/health players ${health.body.players}`);
    assert(today.status === 200 && today.body.onlineNow === 2, `/api/today ${today.status} ${JSON.stringify(today.body)}`);
    assert(players.length === 2 && players.every((p) => p.sessionId === sidA || p.sessionId === sidB), `admin players ${JSON.stringify(players)}`);
    assert(sa.players.length === 2 && !sa.players.some((p) => /yeti/i.test(`${p.id} ${p.name}`)), `A's players ${JSON.stringify(sa.players.map((p) => p.name))}`);
    // The creature label (A stands ~13 m away, inside its 18 m range).
    const label = a.locator('.ew-label[data-kind="creature"]').first();
    await label.waitFor({ state: 'attached', timeout: 15_000 });
    const labelText = (await label.innerText()).trim();
    const labelInfo = await label.evaluate((el) => ({ kind: el.getAttribute('data-kind'), dot: !!el.querySelector('.ew-dot') && getComputedStyle(el.querySelector('.ew-dot')).display !== 'none', italic: getComputedStyle(el).fontStyle, badge: getComputedStyle(el, '::after').content }));
    assert(labelText.includes('Snow yeti') && labelInfo.kind === 'creature' && !labelInfo.dot && labelInfo.italic === 'italic' && /wild/.test(labelInfo.badge), `label "${labelText}" ${JSON.stringify(labelInfo)}`);
    const playerLabels = await a.locator('.ew-label[data-kind="player"]').count();
    await sleep(800);
    await shot(a, 'yeti-label-desktop');
    // The map, the Gazette, World Memory: no yeti.
    await a.click('[data-testid=nav-map]');
    await a.locator('[data-testid=panel-map]').waitFor({ timeout: 15_000 });
    await sleep(800);
    const mapText = await a.locator('[data-testid=panel-map]').evaluate((el) => `${el.innerText} ${el.innerHTML}`);
    await closeSheets(a);
    assert(!/yeti/i.test(mapText), 'the map mentions the yeti');
    const mem = await http('/api/memory?limit=200');
    assert(mem.status === 200 && !/yeti/i.test(JSON.stringify(mem.body)), `World Memory mentions the yeti: ${JSON.stringify(mem.body).slice(0, 300)}`);
    const { issue } = await admin('POST', '/api/admin/gazette/compile', { periodStart: suiteStart, periodEnd: Date.now() });
    assert(!/yeti/i.test(JSON.stringify(issue ?? null)), 'the Gazette mentions the yeti');
    return `at ${st.node}; at T poses A (${pa.x.toFixed(2)}, ${pa.z.toFixed(2)}) B (${pb.x.toFixed(2)}, ${pb.z.toFixed(2)}) admin (${pAdmin.x.toFixed(2)}, ${pAdmin.z.toFixed(2)}): A–B ${dAB.toFixed(3)} m; payloads equal; player-count ${countA}/${countB}, health ${health.body.players}, today onlineNow ${today.body.onlineNow}, admin players ${players.length}; label "${labelText}" data-kind=creature, italic, no dot, badge ${labelInfo.badge} (${playerLabels} player label(s) beside it); map/memory/Gazette (${issue ? `${issue.articles.length} articles` : 'no issue'}): no yeti`;
  });

  await check('2. Admin goTo a rest waypoint; A walks within 6 m → curious facing A within 3 s; B sees the same moodSeq', async () => {
    const st = await goTo(REST);
    const seq0 = st.payload.moodSeq;
    // Sample A's position and the yeti's payload while A walks in.
    const samples = [];
    // B's payloads meanwhile (a mood can move on before a single read catches it: curious lasts 3 s).
    const seenB = [];
    let walking = true;
    const sampler = (async () => {
      while (walking) {
        const s = await snap(a);
        samples.push({ t: Date.now(), x: s.local.x, z: s.local.z, mood: s.yeti.payload?.mood, seq: s.yeti.payload?.moodSeq, yaw: s.yeti.payload?.yaw, pose: s.yeti.pose });
        await sleep(100);
      }
    })();
    const samplerB = (async () => {
      while (walking) {
        const p = (await snap(b)).yeti.payload;
        if (p) seenB.push({ seq: p.moodSeq, mood: p.mood });
        await sleep(100);
      }
    })();
    try {
      await hopToward(a, A_NEAR, 1.2, 120_000);
      // It may notice A (at 7 m) and look away again (3 s) before A has settled, so the sampler's record counts.
      const until = Date.now() + 8000;
      while (Date.now() < until && !samples.some((x) => x.mood === 'curious' && x.seq > seq0)) await sleep(200);
      await sleep(400);
    } finally {
      // Keep B's sampler on a moment longer, so B's copy of the newest mood is read too.
      await sleep(1500);
      walking = false;
      await sampler;
      await samplerB;
    }
    const within = samples.find((s) => s.pose && dist(s, s.pose) <= 6);
    const curious = samples.find((s) => s.mood === 'curious' && s.seq > seq0);
    assert(within && curious, `no sample within 6 m (${!!within}) or curious (${!!curious})`);
    const lag = curious.t - within.t;
    assert(lag <= 3000, `curious ${lag} ms after A came within 6 m`);
    const ad = await yetiAdmin();
    const sa = await snap(a);
    const want = Math.atan2(sa.local.x - curious.pose.x, sa.local.z - curious.pose.z);
    const off = Math.abs(wrap(curious.yaw - Math.atan2(curious.x - curious.pose.x, curious.z - curious.pose.z)));
    assert(off < 0.6, `facing ${curious.yaw.toFixed(2)} rad, A is at ${Math.atan2(curious.x - curious.pose.x, curious.z - curious.pose.z).toFixed(2)} rad from it (off ${off.toFixed(2)})`);
    // B got the same mood event: it held that moodSeq as curious at some read (or holds it now).
    const sbNow = (await snap(b)).yeti.payload;
    const bSaw = seenB.find((x) => x.seq === curious.seq) ?? (sbNow?.moodSeq === curious.seq ? { seq: sbNow.moodSeq, mood: sbNow.mood } : null);
    assert(bSaw && bSaw.mood === 'curious', `B never held moodSeq ${curious.seq} as curious: B read ${JSON.stringify(seenB.slice(-12))}`);
    const sb = { yeti: { payload: { moodSeq: bSaw.seq } } };
    await shot(a, 'yeti-curious-desktop');
    return `curious ${lag >= 0 ? `${lag} ms after` : `${-lag} ms before`} A came within 6 m (noticed at 7 m); facing off by ${off.toFixed(2)} rad (A now at ${want.toFixed(2)}); moodSeq ${curious.seq} on A and B (B ${sb.yeti.payload.moodSeq}); admin mood ${ad.payload.mood}`;
  });

  await check('3. A mashes E 20 s: one wave, keepsake once, no rate limit or mute; 25 s later waves back, no second tuft; B taps from ~20 m, walks closer, mashes "Wave" 20 s, never limited; forged too_far / indoors / rate_limited', async () => {
    const notes = [];
    // E at the prompt.
    const pr = await (async () => {
      const t0 = Date.now();
      while (Date.now() - t0 < 10_000) {
        const t = await promptText(a);
        if (/Wave/.test(t) && /Snow yeti/.test(t)) return t;
        await sleep(150);
      }
      throw new Error(`A's prompt: "${await promptText(a)}"`);
    })();
    const n0 = (await ys(a)).resultN;
    // A mashes E for 20 s from the first press (combined QA): the first press waves; the rest wait quietly.
    const mashA = mash(a, 'A', () => a.keyboard.press('e'), () => promptText(a), 20_000);
    const r1 = await answerAfter(a, n0, 'A wave');
    assert(r1.ok && r1.keepsake && r1.text === YETI_TEXT.keepsake, `A's wave: ${JSON.stringify(r1)}`);
    await waitSnap(a, (s) => s.yeti.payload?.mood === 'wave', 'A: the yeti waves', 5000);
    await waitSnap(b, (s) => s.yeti.payload?.mood === 'wave', 'B: the yeti waves', 5000);
    await sleep(500);
    await shot(a, 'yeti-wave-desktop');
    const toast = await a.locator('[data-testid=toast]', { hasText: 'tuft of white fur' }).first().waitFor({ timeout: 5000 }).then(() => true, () => false);
    assert(toast, 'no keepsake toast on A');
    const mA = await mashA;
    notes.push(assertQuietMash(mA, 'A (E)'));
    assert(mA.answers.filter((r) => r.keepsake).length === 1, `keepsakes while A mashed: ${mA.answers.filter((r) => r.keepsake).length}`);
    assert(!(await a.locator('[data-testid=toast]', { hasText: /Give it a moment|muted/i }).count()), 'a rate-limit or mute toast on A');
    await a.click('[data-testid=nav-inventory]');
    await a.locator('[data-testid=panel-inventory]').waitFor({ timeout: 10_000 });
    const tuftTile = await a.locator('[data-testid=panel-inventory] .item-tile', { hasText: 'Tuft of yeti fur' }).count();
    await closeSheets(a);
    assert(tuftTile === 1, `tuft tiles in Things: ${tuftTile}`);
    notes.push(`prompt "${pr}"; E → ${r1.text}; tuft in Things`);
    // 25 s later.
    await sleep(25_000);
    let near = poseOf((await yetiAdmin()).payload);
    if (!near || dist(near, (await snap(a)).local) > 8) {
      await goTo(REST);
      notes.push('(it had wandered: goTo again)');
      if (dist(W, (await snap(a)).local) > 6) await hopToward(a, A_NEAR, 0.8, 60_000);
    }
    await waveReady(a, 'A');
    const n1 = (await ys(a)).resultN;
    await a.keyboard.press('e');
    const r2 = await answerAfter(a, n1, 'A second wave');
    assert(r2.ok && !r2.keepsake && r2.text === YETI_TEXT.waved, `A's second wave: ${JSON.stringify(r2)}`);
    const prof = await http('/api/profile', { token: tokenA });
    const tufts = (prof.body?.profile?.inventory ?? []).filter((i) => i === 'yeti_tuft').length;
    assert(tufts === 1, `tufts in A's profile: ${tufts}`);
    notes.push(`second wave → "${r2.text}", ${tufts} tuft`);
    // B taps it from ~20 m (the yeti back at its rest spot first, so the distance is the staged one). A steps
    // round to its side first: B stops ~6 m short on A's side, where "Say hi" to A would rightly win.
    await hopToward(a, A_SIDE, 0.8, 60_000);
    await goTo(REST);
    await sleep(1500);
    const sb0 = await snap(b);
    const dB = dist(sb0.local, sb0.yeti.pose);
    let tap = await yetiScreenPoint(b, 'touch');
    // Zoom out (the phone's own button) while the yeti is off the portrait screen.
    for (let i = 0; i < 5 && !tap; i++) {
      await b.locator('button[aria-label="Zoom out"]').first().tap().catch(() => undefined);
      await sleep(1200);
      tap = await yetiScreenPoint(b, 'touch');
    }
    assert(tap, `B: the yeti is not on screen to tap (B ${dB.toFixed(1)} m away)`);
    await b.touchscreen.tap(tap.x, tap.y);
    await waitSnap(b, (s) => s.motion?.path || s.local.speed > 0.05, 'B: walking towards the yeti', 5000);
    await waitSnap(b, (s) => !s.motion?.path && s.local.speed < 0.05, 'B: the walk ended', 60_000);
    const sb1 = await snap(b);
    const dB1 = dist(sb1.local, sb1.yeti.pose);
    assert(dB1 <= 10, `B stopped ${dB1.toFixed(1)} m from the yeti`);
    const t0 = Date.now();
    let act = '';
    while (Date.now() - t0 < 10_000) {
      act = await actionText(b);
      if (/Wave/.test(act) && /Snow yeti/.test(act)) break;
      await sleep(150);
    }
    assert(/Wave/.test(act) && /Snow yeti/.test(act), `B's action button: "${act}"`);
    await sleep(Math.max(0, (await yetiAdmin()).lastWaveAt + CONFIG.yeti.waveGapMs + 200 - Date.now()));
    await waveReady(b, 'B');
    const nb = (await ys(b)).resultN;
    const tokenB = await b.evaluate(() => localStorage.getItem('elsewhere.session.v1'));
    const tuftsB = async () => ((await http('/api/profile', { token: tokenB })).body?.profile?.inventory ?? []).filter((i) => i === 'yeti_tuft').length;
    const tuftsB0 = await tuftsB();
    // B mashes the action button for 20 s from the first tap (combined QA).
    const mashB = mash(b, 'B', () => b.locator('[data-testid=touch-action]').tap({ timeout: 2000 }).catch(() => undefined), () => actionText(b), 20_000);
    const r3 = await answerAfter(b, nb, 'B wave');
    assert(r3.ok, `B's wave: ${JSON.stringify(r3)}`);
    await waitSnap(b, (s) => s.yeti.payload?.mood === 'wave', 'B: the yeti waves at B', 5000);
    await sleep(600);
    await shot(b, 'yeti-wave-phone');
    const mB = await mashB;
    notes.push(assertQuietMash(mB, 'B (action button)'));
    const tuftsB1 = await tuftsB();
    assert(tuftsB1 <= 1 && tuftsB1 - tuftsB0 === mB.answers.filter((r) => r.keepsake).length, `B's tufts ${tuftsB0} → ${tuftsB1}`);
    notes.push(`B tapped it from ${dB.toFixed(1)} m → walked to ${dB1.toFixed(1)} m; button "${act}" → ${r3.text}; B's tufts ${tuftsB0} → ${tuftsB1}`);
    // Forged messages from C (a protocol client).
    C = C ?? (await new Proto('Cove').connect());
    const far = await C.walkTo(C_FAR, 0.4);
    const yp = poseOf((await yetiAdmin()).payload);
    const dC = dist(far, yp);
    const rf = await C.yeti({ action: 'wave' });
    assert(!rf.ok && rf.reason === 'too_far', `C from ${dC.toFixed(1)} m: ${JSON.stringify(rf)}`);
    const rbad = await C.yeti({ action: 'hug' });
    assert(!rbad.ok && rbad.reason === 'bad_request', `C's bad action: ${JSON.stringify(rbad)}`);
    const inside = await C.walkTo(CAFE_IN, 0.6);
    assert(interiorAt(inside)?.id === 'cafe', `C is not inside the Café: ${JSON.stringify(inside)}`);
    await sleep(5500);
    const ri = await C.yeti({ action: 'wave' });
    assert(!ri.ok && ri.reason === 'indoors', `C inside the Café: ${JSON.stringify(ri)}`);
    const limited0 = C.got(S2C.rateLimited).length;
    const burst = [];
    for (let i = 0; i < 6; i++) burst.push(await C.yeti({ action: 'wave' }));
    const reasons = burst.map((r) => r.reason);
    assert(reasons.includes('rate_limited') && C.got(S2C.rateLimited).length > limited0, `burst: ${reasons.join(', ')}`);
    notes.push(`forged: from ${dC.toFixed(1)} m → ${rf.reason}; {action:'hug'} → ${rbad.reason}; Café → ${ri.reason}; burst → ${reasons.join(', ')}`);
    return notes.join('; ');
  });

  await check('4. A builds a hut across an edge: 90 s of poses all walkable, outside interiors, ≥ 3 m from every piece, the blocked edge never walked; A and B walk through the yeti with no correction', async () => {
    const ids = await buildHut(tokenA);
    const rects = pieceRects();
    const st = await goTo(HUT_EDGE[0]);
    const a0 = yetiWaypoint(HUT_EDGE[0]);
    const b0 = yetiWaypoint(HUT_EDGE[1]);
    const problems = [];
    let n = 0;
    let minD = Infinity;
    const legs = new Set();
    const t0 = Date.now();
    while (Date.now() - t0 < 90_000) {
      const s = await yetiAdmin();
      const p = poseOf(s.payload);
      if (p) {
        n++;
        const d = Math.min(...rects.map((r) => rectDistance(p, r)));
        minD = Math.min(minD, d);
        if (!isWalkable(p, CONFIG.movement.playerRadius)) problems.push(`not walkable at ${p.x.toFixed(2)},${p.z.toFixed(2)}`);
        if (interiorAt(p)) problems.push(`inside ${interiorAt(p).id}`);
        if (d < 3) problems.push(`${d.toFixed(2)} m from a hut wall at ${p.x.toFixed(2)},${p.z.toFixed(2)}`);
        const L = s.payload;
        if (L.fromX !== L.toX || L.fromZ !== L.toZ) {
          legs.add(`${L.fromX.toFixed(1)},${L.fromZ.toFixed(1)}→${L.toX.toFixed(1)},${L.toZ.toFixed(1)}`);
          const from = { x: L.fromX, z: L.fromZ };
          const to = { x: L.toX, z: L.toZ };
          if ((onSegment(from, a0, b0) && onSegment(to, a0, b0))) problems.push(`walked the blocked edge: ${JSON.stringify(L)}`);
        }
      }
      await sleep(2000);
    }
    assert(n >= 40, `only ${n} present samples`);
    assert(!problems.length, problems.slice(0, 5).join('; '));
    // Walk through it: back at its rest spot, A by the keys straight through, B by taps onto it.
    await goTo(REST);
    const c0 = { ...corrections };
    const l0 = { A: correctionLog.A.length, B: correctionLog.B.length };
    const y = poseOf((await yetiAdmin()).payload);
    const la = (await snap(a)).local;
    const ux = (y.x - la.x) / dist(y, la);
    const uz = (y.z - la.z) / dist(y, la);
    const beyond = { x: y.x + ux * 2.5, z: y.z + uz * 2.5 };
    const passA = [];
    let walking = true;
    const sampler = (async () => {
      while (walking) {
        const s = await snap(a);
        passA.push(dist(s.local, s.yeti.pose ?? y));
        await sleep(80);
      }
    })();
    try {
      await keyboardRoute(a, [y, isWalkable(beyond, 0.5) ? beyond : y], { timeout: 60_000 });
    } finally {
      walking = false;
      await sampler;
    }
    const closestA = Math.min(...passA);
    await zoomHome(b);
    await hopToward(b, y, 1.3, 120_000);
    const closestB = dist((await snap(b)).local, poseOf((await yetiAdmin()).payload) ?? y);
    await sleep(1500);
    const dc = { A: corrections.A - c0.A, B: corrections.B - c0.B };
    assert(closestA <= 0.6, `A passed ${closestA.toFixed(2)} m from the yeti at closest`);
    // Something solid in the way is answered with a `collision` correction (the server's resolveMovement moved
    // the claimed step). A `speed` correction is the move budget (a starved page sending late steps under load),
    // whatever stands there; anything not decoded counts as a collision.
    const got = { A: correctionLog.A.slice(l0.A), B: correctionLog.B.slice(l0.B) };
    const blocked = [...got.A, ...got.B].filter((c) => c.reason !== 'speed');
    assert(blocked.length === 0, `corrections while walking through it: ${JSON.stringify(got)}`);
    return `hut ${ids.length} walls at ${HUT_C.x},${HUT_C.z} across ${HUT_EDGE.join('–')}; from ${st.node}: ${n} samples over 90 s, nearest a wall ${minD.toFixed(2)} m, legs ${[...legs].join(' | ') || 'none'}; A walked through it (closest ${closestA.toFixed(2)} m), B to ${closestB.toFixed(2)} m; corrections A ${dc.A} B ${dc.B}${dc.A + dc.B ? ` (${[...got.A, ...got.B].map((c) => c.reason).join(', ')}: none a collision)` : ''}`;
  });

  await check('6. Snow play: A hits the yeti → startled, a flurry to A alone; a second hit within 15 s none; C (not playing) never targeted; no snowball fight in memory or the Gazette', async () => {
    // Both opt in by the top-bar pill.
    for (const [page, label] of [[a, 'A'], [b, 'B']]) {
      const pill = page.locator('[data-testid=hud-snowplay]');
      await pill.waitFor({ timeout: 10_000 });
      if ((await pill.getAttribute('aria-pressed')) !== 'true') {
        if (page.__touch) await pill.tap();
        else await pill.click();
      }
      await waitSnap(page, (s) => s.snowplay?.on, `${label}: Snow play on`, 10_000);
    }
    // The yeti at its rest spot, A a few metres from it, C walks over near it too (not playing).
    await goTo(REST);
    if (dist((await snap(a)).local, W) > 7) await hopToward(a, A_NEAR, 0.8, 60_000);
    C = C ?? (await new Proto('Cove').connect());
    const cNear = await C.walkTo(spotNear(6, { bearing: Math.PI / 2 }), 0.5);
    await sleep(1000);
    const evB0 = (await snap(b)).snowplay.events.map((e) => e.id);
    const n0 = (await snap(a)).snowplay.resultN;
    const seq0 = (await yetiAdmin()).payload.moodSeq;
    await query(a, 'snowballThrow', { kind: 'yeti' });
    const s1 = await waitSnap(a, (s) => s.snowplay.results.some((r) => r.n > n0), 'A: the throw answered', 10_000);
    const r1 = s1.snowplay.results.find((r) => r.n > n0);
    assert(r1.ok, `A's throw at the yeti: ${JSON.stringify(r1)}`);
    const sa = await waitSnap(a, (s) => s.snowplay.events.some((e) => e.from === 'yeti' && e.flurry), 'A: a flurry', 8000);
    const fl = sa.snowplay.events.filter((e) => e.from === 'yeti' && e.flurry);
    assert(fl.length === 1 && fl[0].to === sidA, `flurries: ${JSON.stringify(fl)}`);
    const st = await yetiAdmin();
    assert(st.payload.moodSeq > seq0 && ['startled', 'rest', 'walk'].includes(st.payload.mood), `after the hit: ${JSON.stringify(st.payload)}`);
    const startled = await waitSnap(b, (s) => s.yeti.payload && s.yeti.payload.moodSeq > seq0, 'B: the new mood', 5000);
    await shot(a, 'yeti-startled-desktop');
    // A second hit within 15 s: startled again, no flurry.
    await sleep(3300);
    const n1 = (await snap(a)).snowplay.resultN;
    await query(a, 'snowballThrow', { kind: 'yeti' });
    const s2 = await waitSnap(a, (s) => s.snowplay.results.some((r) => r.n > n1), 'A: the second throw answered', 10_000);
    const r2 = s2.snowplay.results.find((r) => r.n > n1);
    assert(r2.ok, `A's second throw: ${JSON.stringify(r2)}`);
    await sleep(3500);
    const fl2 = (await snap(a)).snowplay.events.filter((e) => e.from === 'yeti' && e.flurry);
    assert(fl2.length === 1, `a second flurry: ${JSON.stringify(fl2)}`);
    // C (not playing): its throw is refused; nothing ever aimed at C.
    const rc = await C.throwAt({ kind: 'yeti' });
    assert(!rc.ok && rc.reason === 'not_playing', `C's throw: ${JSON.stringify(rc)}`);
    const atC = C.got(S2C.snowball, (e) => e.to === C.sid);
    const atB = (await snap(b)).snowplay.events.filter((e) => !evB0.includes(e.id) && e.to === sidB);
    assert(!atC.length && !atB.length, `aimed at C ${JSON.stringify(atC)}, at B ${JSON.stringify(atB)}`);
    // No snowball fight anywhere.
    const mem = await http('/api/memory?kind=snowball_fight&limit=10');
    assert(mem.status === 200 && (mem.body.events ?? []).length === 0, `snowball_fight events: ${JSON.stringify(mem.body)}`);
    const { issue } = await admin('POST', '/api/admin/gazette/compile', { periodStart: suiteStart, periodEnd: Date.now() });
    assert(!(issue?.articles ?? []).some((x) => x.templateId === 'snowball_fight') && !/yeti/i.test(JSON.stringify(issue ?? null)), `Gazette: ${JSON.stringify(issue?.articles?.map((x) => x.templateId))}`);
    return `hit → mood seq ${seq0}→${st.payload.moodSeq} (B sees ${startled.yeti.payload.mood}); one flurry to A (${fl[0].id}); second hit 3.3 s later → ok, no flurry; C at ${cNear.x.toFixed(1)},${cNear.z.toFixed(1)} throw → ${rc.reason}, never targeted; snowball_fight events 0; Gazette ${issue ? issue.articles.map((x) => x.templateId).join(',') || 'empty' : 'no issue'}`;
  });

  // Screenshots (shots only). The camera follows the player and looks north-west from above, so a creature
  // 10 m up the screen is often under a tree's crown: each shot stands the player 3-4 m south-east of it,
  // and each waits for daylight (the shots' world day is 4 minutes).
  if (SHOTS) {
    const dismissToasts = async (page) => {
      for (const x of await page.locator('[data-testid=toast] .toast__x').all()) await x.click().catch(() => undefined);
    };
    /** Zoom the camera by n steps as a player does (n < 0: out): the phone's Zoom in / out button, the desktop's = / - keys. */
    const zoomBy = async (page, n) => {
      for (let i = 0; i < Math.abs(n); i++) {
        if (page.__touch) await page.locator(`button[aria-label="${n > 0 ? 'Zoom in' : 'Zoom out'}"]`).first().tap().catch(() => undefined);
        else await page.keyboard.press(n > 0 ? 'Equal' : 'Minus');
        await sleep(250);
      }
      await waitSnap(page, (s) => Math.abs(s.camera.zoom - s.camera.zoomTarget) < 0.5, 'the zoom settles', 10_000).catch(() => undefined);
      return (await snap(page)).camera.zoom;
    };
    const night = (page) =>
      waitSnap(page, (s) => !!s.meadow?.clock && s.meadow.clock.hours >= 20.5 && s.meadow.clock.hours <= 22, 'night', 5 * 60_000).catch(() => log('screenshots: no night within 5 min; shooting anyway'));
    const daylight = (page, until = 15) =>
      waitSnap(page, (s) => !!s.meadow?.clock && s.meadow.clock.hours >= 8.5 && s.meadow.clock.hours <= until, 'daylight', 5 * 60_000).catch(() => log('screenshots: no daylight within 5 min; shooting anyway'));
    try {
      // Walking (two frames) and footprints: it walks the leg stones_north → stones_rest past A. Up at
      // stones_north it picks one of three neighbours, so goTo again until it picks stones_rest.
      const ROAM = yetiWaypoint('stones_north');
      const legAt = (k) => ({ x: ROAM.x + (W.x - ROAM.x) * k, z: ROAM.z + (W.z - ROAM.z) * k });
      // A just south-east of the leg's middle: it walks past A, and its trail is in the middle of A's frame.
      await Promise.all([hopToward(a, spotNear(1.8, { from: legAt(0.5), slack: [0, 0.3, -0.3, 0.6, -0.6] }), 0.5, 120_000), hopToward(b, spotNear(9, { bearing: Math.PI / 2 + 0.3 }), 1, 120_000)]);
      let walked = null;
      for (let tries = 0; tries < 10 && !walked; tries++) {
        await daylight(a, 10.5); // early: the walk and its prints still in daylight
        await goTo('stones_north');
        let ad = await yetiAdmin();
        for (let i = 0; i < 40 && !ad.target; i++) {
          await sleep(250);
          ad = await yetiAdmin();
        }
        if (ad.target !== REST) continue;
        // Mid-stride and close to A (not looking at A: curious stops it for 3 s, then it walks on).
        const s1 = await waitSnap(a, (s) => s.yeti.pose?.moving && s.yeti.payload?.mood === 'walk' && dist(s.yeti.pose, s.local) < 4.2, 'A: it walks past', 30_000);
        await dismissToasts(a);
        await shot(a, 'yeti-walking-desktop');
        await sleep(300);
        const s2 = await snap(a);
        await shot(a, 'yeti-walking2-desktop');
        const heading = Math.atan2(W.x - ROAM.x, W.z - ROAM.z);
        walked = `walking frames at (${s1.yeti.pose.x.toFixed(2)}, ${s1.yeti.pose.z.toFixed(2)}) and (${s2.yeti.pose.x.toFixed(2)}, ${s2.yeti.pose.z.toFixed(2)}), facing ${s1.yeti.pose.yaw.toFixed(2)} / ${s2.yeti.pose.yaw.toFixed(2)} rad, its leg's heading ${heading.toFixed(2)} rad`;
      }
      if (walked) {
        log(`screenshots: ${walked}`);
        await waitSnap(a, (s) => s.yeti.pose && !s.yeti.pose.moving && s.yetiModel.prints >= 5, 'A: it arrives', 30_000);
        // At once (it walks on after a rest): the trail in the middle of A's frame, closer in (the camera's
        // own zoom) so the prints read as prints, not specks.
        const z = await zoomBy(a, 2);
        await dismissToasts(a);
        await sleep(400);
        await shot(a, 'yeti-footprints-desktop');
        const sp = await snap(a);
        log(`screenshots: footprints at zoom ${z.toFixed(0)}, ${sp.meadow?.clock?.hours?.toFixed(1)} h, ${sp.yetiModel.prints} prints, the yeti ${sp.yeti.pose ? dist(sp.yeti.pose, sp.local).toFixed(1) : '-'} m from A`);
        await zoomBy(a, -2);
      } else log('screenshots: it never chose the leg to stones_rest in 10 tries; no walking shots');
      // Standing (desktop and phone) and reacting: A south-east of the rest spot, B west of it (far enough
      // from A that A's prompt is the yeti's).
      await Promise.all([hopToward(a, spotNear(3.2, { slack: [0, 0.3, 0.6, -0.3] }), 0.6, 120_000), hopToward(b, spotNear(5, { bearing: -Math.PI / 2, slack: [0, 0.5, 1, -0.5] }), 0.9, 120_000)]);
      await daylight(a);
      await goTo(REST);
      await waitSnap(a, (s) => s.yeti.pose && !s.yeti.pose.moving && ['rest', 'curious'].includes(s.yeti.payload?.mood), 'A: it stands', 20_000);
      await sleep(3500); // curious looks for 3 s, then it rests
      await dismissToasts(a);
      await shot(a, 'yeti-standing-desktop');
      await shot(b, 'yeti-phone');
      const ad = await yetiAdmin();
      await sleep(Math.max(0, ad.lastWaveAt + CONFIG.yeti.waveGapMs + 300 - Date.now()));
      await waveReady(a, 'A');
      const nw = (await ys(a)).resultN;
      await a.keyboard.press('e');
      const rw = await answerAfter(a, nw, 'A wave (shot)');
      if (rw.ok) {
        await sleep(250);
        await dismissToasts(a);
        await sleep(450);
        await shot(a, 'yeti-wave-near-desktop');
      } else log(`screenshots: the wave for the shot was refused (${rw.reason})`);
      // B waving at night (Pixel 7, its own action button), zoomed in, mid-wave: the phone mesh's arm-up pose.
      // B stands where A stood (south-east of the rest spot: the yeti up the middle of the screen); A steps away
      // so B's button is the yeti's, not "Say hi".
      await Promise.all([hopToward(a, A_STAGE, 1.2, 120_000), hopToward(b, spotNear(3.4, { slack: [0, 0.3, 0.6, -0.3] }), 0.6, 120_000)]).catch((e) => log(`screenshots: night spots: ${e.message}`));
      await night(b);
      await goTo(REST);
      await waitSnap(b, (s) => s.yeti.pose && !s.yeti.pose.moving, 'B: it stands', 20_000);
      const zb = await zoomBy(b, 2);
      await sleep(Math.max(0, (await yetiAdmin()).lastWaveAt + CONFIG.yeti.waveGapMs + 300 - Date.now()));
      await waveReady(b, 'B');
      for (let i = 0; i < 40 && !/Wave/.test(await actionText(b)); i++) await sleep(150);
      const nbw = (await ys(b)).resultN;
      await b.locator('[data-testid=touch-action]').tap();
      const rbw = await answerAfter(b, nbw, 'B wave (night shot)');
      if (rbw.ok) {
        // At once: the wave lasts 2.5 s.
        await waitSnap(b, (s) => s.yetiModel.gesture === 'wave', 'B: the wave pose', 2500).catch(() => undefined);
        await shot(b, 'yeti-waving-phone-night');
        log(`screenshots: B's night wave at zoom ${zb.toFixed(0)}, ${(await snap(b)).meadow?.clock?.hours?.toFixed(1)} h, gesture ${(await snap(b)).yetiModel.gesture}`);
      } else log(`screenshots: B's night wave was refused (${rbw.reason})`);
      await zoomBy(b, -2);
    } catch (err) {
      log(`screenshots: ${err.message}`);
    }
  }

  // Desktop: the frame with and without the yeti (for the report).
  perf.desktop = await measure(a).catch((e) => ({ error: e.message }));

  await check('5. Without YETI_FORCE: present in winter; cover 0 + clear → leaving, absent, waves refused absent; cover 0.6 → rises at a den; restart → the same rest waypoint for A and B; Pixel 7: no mesh before 8 s, ≤ +1 draw, programs unchanged; zero console errors', async () => {
    const notes = [];
    const dataDir = server.dataDir;
    await C?.leave();
    restarting = true;
    await server.stop();
    server = createServer(serverOpts(baseEnv, dataDir));
    await server.start();
    await waitSnap(a, (s) => s.connection === 'connected' && s.local?.ready && s.yeti.payload, 'A: back after the restart', 120_000);
    await waitSnap(b, (s) => s.connection === 'connected' && s.local?.ready && s.yeti.payload, 'B: back after the restart', 120_000);
    restarting = false;
    let st = await yetiAdmin();
    assert(st.envForce === null && st.payload.phase !== 'absent', `without YETI_FORCE: ${JSON.stringify(st)}`);
    notes.push(`present without force (${st.payload.phase} at ${st.node})`);
    // Cover 0 and clear: it walks to a den and sinks.
    await weatherSet({ cover: 0, weather: 'clear' });
    const tLeave = Date.now();
    let sawLeaving = false;
    while (Date.now() - tLeave < 120_000) {
      st = await yetiAdmin();
      if (st.payload.phase === 'leaving') sawLeaving = true;
      if (st.payload.phase === 'absent') break;
      await sleep(400);
    }
    assert(sawLeaving && st.payload.phase === 'absent', `cover 0: leaving ${sawLeaving}, now ${JSON.stringify(st.payload)}`);
    await waitSnap(a, (s) => s.yeti.payload?.phase === 'absent' && !s.yetiModel.visible, 'A: gone', 10_000);
    await waitSnap(b, (s) => s.yeti.payload?.phase === 'absent' && !s.yetiModel.visible, 'B: gone', 10_000);
    await waveReady(a, 'A');
    const n0 = (await ys(a)).resultN;
    await query(a, 'yetiWave');
    const r0 = await answerAfter(a, n0, 'A wave while absent');
    assert(!r0.ok && r0.reason === 'absent', `waving at nothing: ${JSON.stringify(r0)}`);
    notes.push(`cover 0 → leaving → absent in ${((Date.now() - tLeave) / 1000).toFixed(1)} s; wave → ${r0.reason}`);
    // Snow again: it rises at a den.
    await weatherSet({ cover: 0.6 });
    const tArr = Date.now();
    let arrived = null;
    while (Date.now() - tArr < 30_000) {
      st = await yetiAdmin();
      if (st.payload.phase === 'arriving') {
        arrived = st;
        break;
      }
      await sleep(300);
    }
    assert(arrived && yetiWaypoint(arrived.node)?.kind === 'den', `cover 0.6: ${JSON.stringify(st)}`);
    notes.push(`cover 0.6 → rises at ${arrived.node}`);
    // Restart: at a rest waypoint, the same on A and B.
    restarting = true;
    await server.restart();
    await waitSnap(a, (s) => s.connection === 'connected' && s.local?.ready && s.yeti.payload && s.yeti.payload.phase !== 'absent', 'A: back after the second restart', 120_000);
    await waitSnap(b, (s) => s.connection === 'connected' && s.local?.ready && s.yeti.payload && s.yeti.payload.phase !== 'absent', 'B: back after the second restart', 120_000);
    restarting = false;
    st = await yetiAdmin();
    const [qa, qb] = [await ys(a), await ys(b)];
    assert(yetiWaypoint(st.node)?.kind === 'rest' && st.payload.phase === 'roaming', `after the restart: ${JSON.stringify(st)}`);
    assert(JSON.stringify(qa.payload) === JSON.stringify(st.payload) && JSON.stringify(qb.payload) === JSON.stringify(st.payload), `after the restart A ${JSON.stringify(qa.payload)} B ${JSON.stringify(qb.payload)} admin ${JSON.stringify(st.payload)}`);
    notes.push(`restart → resting at ${st.node} on both`);
    // Pixel 7: a fresh page; nothing before 8 s; then the frame with and without it.
    await b.close();
    b = await ctxB.newPage();
    b.__touch = true;
    watch(b, 'B2(phone)', 'B');
    pages.B = b;
    await b.goto(`${BASE}/?autojoin=1`);
    const early = [];
    const tLoad = Date.now();
    while (Date.now() - tLoad < 120_000) {
      const s = await snap(b).catch(() => null);
      if (s?.yetiModel) early.push({ t: Date.now() - tLoad, created: s.yetiModel.created, gate: s.yetiModel.gate, programs: s.yetiModel.programs, contexts: JSON.stringify(s.contexts) });
      if (s?.yetiModel?.created) break;
      await sleep(60);
    }
    // The programs over the 2 s after it was made (other things load then too, e.g. A's and C's avatars).
    const after = [];
    for (let i = 0; i < 10; i++) {
      await sleep(200);
      after.push((await snap(b)).yetiModel.programs);
    }
    const sb = await snap(b);
    assert(sb.yetiModel.created && sb.yetiModel.tier === 'phone', `B2's model: ${JSON.stringify(sb.yetiModel)}`);
    assert(sb.yetiModel.createdAfterFirstFrameMs >= 8000, `B2 made the yeti ${sb.yetiModel.createdAfterFirstFrameMs} ms after its first frame`);
    // The gate held it back while it was present and the page was younger than 8 s — unless the page (loaded
    // slowly) only got the yeti after 8 s, when there was nothing to hold back.
    const presentAt = sb.yetiModel.firstPresentAfterFirstFrameMs;
    assert(early.some((e) => e.gate === 'too-soon') || early.some((e) => e.gate === 'first-frame') || (presentAt !== null && presentAt >= 8000), `B2's gate never held it back (present ${presentAt} ms after its first frame): ${JSON.stringify(early.slice(0, 5))}`);
    assert(sb.yetiModel.triangles <= 500 && sb.yetiModel.meshes === 1, `B2's model: ${sb.yetiModel.triangles} triangles, ${sb.yetiModel.meshes} meshes`);
    const lastBefore = early.filter((e) => !e.created).at(-1) ?? null;
    const firstWith = early.find((e) => e.created) ?? null;
    const progBefore = lastBefore?.programs ?? null;
    const progJustAfter = firstWith?.programs ?? null;
    await waitSnap(b, joined, 'B2 joined', 120_000);
    // The yeti near B, so it is in view.
    const lb = (await snap(b)).local;
    if (dist(lb, W) > 12) await hopToward(b, B_STAGE, 1.5, 300_000);
    await goTo(REST);
    // Only near enough to have it in view (a tap on the last metre can meet its own pick anchor or A's).
    await hopToward(b, spotNear(7), 3, 120_000);
    await sleep(2500);
    const m = await measure(b);
    perf.phone = m;
    perf.phonePrograms = { lastBefore: lastBefore && { t: lastBefore.t, programs: lastBefore.programs }, firstWith: firstWith && { t: firstWith.t, programs: firstWith.programs }, next2s: after, beforeFirstDraw: (await snap(b)).yetiModel.programsBeforeFirstDraw, afterFirstDraw: (await snap(b)).yetiModel.programsAfterFirstDraw };
    assert(m.with.yetiDraws <= 1, `the yeti drew ${m.with.yetiDraws} calls in a frame on the phone`);
    assert(m.with.calls - m.without.calls <= 1, `frame calls with ${m.with.calls} vs without ${m.without.calls}`);
    // Programs: the page counts them just before and just after the one render that first drew the yeti
    // (frame-exact; the sampled counts around it also catch avatars and other things loading then, under load).
    const pm = (await snap(b)).yetiModel;
    assert(m.with.programs === m.without.programs && pm.programsBeforeFirstDraw !== null && pm.programsAfterFirstDraw === pm.programsBeforeFirstDraw, `programs just before its first draw ${pm.programsBeforeFirstDraw}, after it ${pm.programsAfterFirstDraw}; sampled: just before ${progBefore} (${lastBefore?.t} ms), as it is made ${progJustAfter} (${firstWith?.t} ms), then ${after.join(',')}; with ${m.with.programs}, without ${m.without.programs}; added that render: ${JSON.stringify(pm.programsAddedAtFirstDraw ?? [])}`);
    // No extra WebGL context: the page's live contexts are just the world's before the mesh, with it and without it.
    const ctxBefore = early.filter((e) => !e.created).at(-1)?.contexts ?? null;
    assert(JSON.stringify(m.with.contexts) === '["world"]' && JSON.stringify(m.without.contexts) === '["world"]' && (ctxBefore === null || ctxBefore === '["world"]') && m.with.canvases === m.without.canvases, `contexts before ${ctxBefore}, with ${JSON.stringify(m.with.contexts)} (${m.with.canvases} canvases), without ${JSON.stringify(m.without.contexts)} (${m.without.canvases})`);
    await shot(b, 'yeti-phone-near');
    await sleep(1000);
    assert(pageErrors.length === 0, `console errors: ${pageErrors.slice(0, 6).join(' | ')}`);
    notes.push(`B2: mesh made ${sb.yetiModel.createdAfterFirstFrameMs} ms after its first frame (gates seen ${[...new Set(early.map((e) => e.gate))].join('/')}), ${sb.yetiModel.triangles} tris, 1 mesh; frame with/without: calls ${m.with.calls}/${m.without.calls}, triangles ${m.with.triangles}/${m.without.triangles}, programs ${progBefore} just before it was made → ${progJustAfter} as it was (${firstWith?.t - lastBefore?.t} ms apart) → ${m.with.programs}/${m.without.programs} later with/without; contexts ${ctxBefore} before → ${JSON.stringify(m.with.contexts)}/${JSON.stringify(m.without.contexts)}, canvases ${m.with.canvases}/${m.without.canvases}; yeti draws ${m.with.yetiDraws}; 0 console errors`);
    return notes.join('; ');
  });
} catch (err) {
  results.push({ name: 'script', ok: false });
  out.add('script', false, String(err?.stack ?? err));
  log(`FAIL script — ${String(err?.stack ?? err)}`);
} finally {
  log(`perf (frame with / without the yeti): ${JSON.stringify(perf)}`);
  for (const P of proto) await P.leave();
  await browser.close().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
log(`${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
