#!/usr/bin/env node
/**
 * Seats, reports and the weather log (cycle 10, Brief MQ): real browsers and protocol clients against the REAL
 * production build.
 *
 *   npm run build && npm run e2e:seats
 *
 * Own production server (scripts/lib/server.mjs; port $SEATS_PORT or 2725, fresh temp DATA_DIR) with
 * TRUST_PROXY=1 (so protocol clients can stand for other addresses through X-Forwarded-For, as Fly's proxy
 * would append them), an ADMIN_TOKEN, GATHERING_MIN_PROFILE_AGE_MINUTES=0 and GATHERING_LEAD_MINUTES=1.
 * A: desktop (1440x900, mouse; its own address, the socket's). B: Pixel 7 (touch; its own address through
 * X-Forwarded-For). Low graphics.
 *
 * Checks (named; exit 0 only if all pass):
 *  1. A joins. A protocol client posing as address X sends 30 matchmake POSTs in one second: exactly
 *     CONFIG.rateLimits.matchmakeBurst.capacity (10) get a seat (in A's room), the other 20 get 429 with Retry-After
 *  2. B (Pixel 7, its own address) joins within those 15 s: B is in the same room as A (admin players route:
 *     the debug snapshot has no room id), and B sees A and A sees B within 5 s
 *  3. A protocol client with a registered profile reports one gathering 3 times, disconnects, rejoins (a new
 *     session), reports again: `rate_limited`; A and B see nothing (no gathering answer or notice reaches them);
 *     the gathering stays on both pages
 *  4. Admin POST weather 'snow:0.6', then { reset: true }: GET /api/admin/weather `log` ends with the two entries
 *     (source 'admin'); the server restarted with WEATHER_FORCE=overcast:0.5 adds one 'env' entry; without the
 *     token the route is 401; the log is in no frame A or B received and not in the client bundle
 *  5. After all that, A and B both move with 0 corrections; zero console errors on either page
 *
 * Env: SEATS_PORT, SEATS_CLIENT_DIST (serve another client build), SEATS_VERBOSE=1, E2E_RESULT.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { CONFIG, ROOM_NAME } from '@elsewhere/shared';
import { assert, hopToward, keyboardWalk, sleep, snap, waitSnap } from './lib/browser.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { resultFile } from './lib/report.mjs';
import { ROOT, createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.SEATS_PORT ?? 2725);
const VERBOSE = !!process.env.SEATS_VERBOSE;
const ADMIN = randomBytes(18).toString('hex');
const SECRET = randomBytes(32).toString('hex');
const DATA_DIR = tempDir('elsewhere-seats-');
const clientEnv = process.env.SEATS_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.SEATS_CLIENT_DIST) } : {};
const baseEnv = {
  ...clientEnv,
  TRUST_PROXY: '1',
  ADMIN_TOKEN: ADMIN,
  SESSION_SECRET: SECRET,
  GATHERING_MIN_PROFILE_AGE_MINUTES: '0',
  GATHERING_LEAD_MINUTES: '1',
  GATHERINGS_ENABLED: '1',
};
for (const k of ['WEATHER_FORCE', 'MODERATOR_PROFILES']) delete process.env[k];
const serverOpts = { port: PORT, dataDir: DATA_DIR, label: 'seats', verbose: VERBOSE, logPrefix: '[seats] server: ' };
let server = createServer({ ...serverOpts, env: baseEnv });
const BASE = server.url;
const WS = BASE.replace(/^http/, 'ws');
const log = (...x) => console.log('[seats]', ...x);
const MIN = 60_000;
const STEP = 5 * MIN;
const BURST = CONFIG.rateLimits.matchmakeBurst.capacity;

/** Documentation-range addresses (as a trusted proxy would append them). */
const ADDR = { X: '198.51.100.7', B: '198.51.100.20', poster: '198.51.100.30', reporter: '198.51.100.31' };
const xff = (addr) => ({ 'x-forwarded-for': addr });

const results = [];
const pageErrors = [];
const out = resultFile('seats', () => pageErrors);
const pages = {};
/** Per page: correction frames, and every binary frame received (scanned for the override log in check 4). */
const wire = { A: { corrections: 0, frames: [] }, B: { corrections: 0, frames: [] } };
let outage = false;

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
  }
}
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label}: pageerror ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (outage && /WebSocket|ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE|Failed to load resource|Failed to fetch|net::|matchmake|reconnect|\[net\]/i.test(text)) return;
    pageErrors.push(`${label}: ${text}`);
  });
  page.on('websocket', (ws) => {
    ws.on('framereceived', (f) => {
      const p = f.payload;
      if (typeof p === 'string') return;
      wire[label].frames.push(p);
      if (wire[label].frames.length > 20_000) wire[label].frames.shift();
      if (p?.includes?.('correction')) wire[label].corrections++;
    });
  });
}
const LOW = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
const ready = (s) => s?.connection === 'connected' && s?.local?.ready && s.navReady && s.gatherings?.synced;
const listed = (s, id) => s?.gatherings?.list?.some((g) => g.id === id);

async function rest(method, p, { body, token, headers = {} } = {}) {
  const r = await fetch(`${BASE}${p}`, {
    method,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: r.status, json, text, headers: r.headers };
}
async function admin(method, p, body) {
  const r = await rest(method, p, { body, token: ADMIN });
  assert(r.status === 200, `admin ${method} ${p}: ${r.status} ${r.text.slice(0, 200)}`);
  return r.json;
}
async function guestToken(name, addr) {
  const r = await rest('POST', '/api/session/guest', { body: { name }, headers: xff(addr) });
  assert(r.status === 200, `guest ${name}: ${r.status} ${r.text.slice(0, 200)}`);
  return r.json.token;
}
/** A protocol client with its own session (token) and address; sends C2S.gathering and reads the answers. */
async function protocolClient(token, addr) {
  const room = await new Client(WS, { headers: xff(addr) }).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token });
  const got = [];
  room.onMessage('*', (type, m) => got.push({ type, m }));
  const ask = async (payload) => {
    const n = got.length;
    room.send('gathering', payload);
    for (let i = 0; i < 200; i++) {
      const hit = got.slice(n).find((g) => g.type === 'gathering_result');
      if (hit) return hit.m;
      await sleep(50);
    }
    throw new Error(`no gathering_result to ${JSON.stringify(payload)}`);
  };
  return { room, got, ask, leave: () => room.leave().catch(() => undefined) };
}
/** Restart the server with other env on the same data dir; every open page rejoins (a new session). */
async function restartWith(extra) {
  const sids = {};
  for (const [label, page] of Object.entries(pages)) sids[label] = (await snap(page))?.sessionId;
  outage = true;
  await server.stop();
  server = createServer({ ...serverOpts, env: { ...baseEnv, ...extra } });
  await server.start();
  for (const [label, page] of Object.entries(pages)) await waitSnap(page, (s) => ready(s) && s.sessionId !== sids[label], `${label}: rejoined after the restart`, 300_000);
  await sleep(1500);
  outage = false;
}
function bundleFiles(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) files.push(...bundleFiles(p));
    else if (/\.(js|html|json|css|map)$/.test(name)) files.push(p);
  }
  return files;
}

await server.start();
log(`server ${BASE}; data dir ${server.dataDir}${clientEnv.CLIENT_DIST ? `; client ${clientEnv.CLIENT_DIST}` : ''}`);
const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, suite: 'seats' });
const cleanup = [];
let a;
let b;
let roomA = '';
let reservedAt = 0;
let gatheringId = '';
try {
  const ctx = async (opts, label) => {
    const x = await browser.newContext(opts);
    await x.addInitScript(LOW);
    const p = await x.newPage();
    p.setDefaultTimeout(90_000);
    if (opts.hasTouch) p.__touch = true;
    watch(p, label);
    pages[label] = p;
    return p;
  };
  a = await ctx({ viewport: { width: 1440, height: 900 } }, 'A');
  b = await ctx({ ...devices['Pixel 7'], extraHTTPHeaders: xff(ADDR.B) }, 'B');
  // B's join (check 2) must come within the 15 s seat reservations of check 1's burst: load the page's assets now
  // (no autojoin: no join), so the later autojoin load comes from the browser's cache.
  await b.goto(`${BASE}/`);
  await sleep(2000);
  const bMatchmake = [];
  b.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/matchmake/')) bMatchmake.push(Date.now());
  });

  await check(`1. A joins; 30 matchmake POSTs from one address X in one second: exactly ${BURST} get a seat, ${30 - BURST} get 429 with Retry-After`, async () => {
    await a.goto(`${BASE}/?autojoin=1`);
    const sa = await waitSnap(a, ready, 'A joined', 180_000);
    roomA = (await admin('GET', '/api/admin/players')).players.find((p) => p.sessionId === sa.sessionId)?.roomId ?? '';
    assert(roomA, 'A is in no room on the server');
    const t0 = Date.now();
    const res = await Promise.all(
      Array.from({ length: 30 }, () => rest('POST', `/matchmake/joinOrCreate/${ROOM_NAME}`, { body: { protocolVersion: CONFIG.protocolVersion, name: 'Seat burst' }, headers: xff(ADDR.X) })),
    );
    const took = Date.now() - t0;
    reservedAt = t0;
    assert(took < 1000, `the 30 POSTs took ${took} ms (not one second)`);
    const seats = res.filter((r) => r.status === 200 && r.json?.sessionId);
    const refused = res.filter((r) => r.status === 429);
    assert(seats.length === BURST && refused.length === 30 - BURST, `statuses ${JSON.stringify(res.map((r) => r.status))}`);
    const rooms = [...new Set(seats.map((r) => r.json.roomId ?? r.json.room?.roomId))];
    assert(rooms.length === 1 && rooms[0] === roomA, `seats reserved in ${JSON.stringify(rooms)}, A is in ${roomA}`);
    const after = refused.map((r) => Number(r.headers.get('retry-after')));
    assert(after.every((s) => Number.isFinite(s) && s >= 1), `Retry-After ${JSON.stringify(after)}`);
    assert(refused.every((r) => r.json?.code === 429 && /rate_limited/.test(r.json?.error ?? '')), `429 body ${refused[0]?.text}`);
    return `${seats.length} seats in A's room ${roomA}, ${refused.length} x 429 (Retry-After ${Math.min(...after)}-${Math.max(...after)} s) in ${took} ms`;
  });

  await check('2. B (Pixel 7, its own address) joins within the 15 s of those reservations: same room as A; B sees A and A sees B within 5 s', async () => {
    await b.goto(`${BASE}/?autojoin=1`);
    const sb = await waitSnap(b, ready, 'B joined', 180_000);
    const joinedIn = Date.now() - reservedAt;
    const askedIn = (bMatchmake[0] ?? Infinity) - reservedAt;
    assert(askedIn <= 15_000, `B's matchmake POST came ${(askedIn / 1000).toFixed(1)} s after the burst (reservations last 15 s)`);
    const sa = await snap(a);
    const players = (await admin('GET', '/api/admin/players')).players;
    const rb = players.find((p) => p.sessionId === sb.sessionId)?.roomId;
    assert(rb === roomA, `B in room ${rb}, A in ${roomA}`);
    const t0 = Date.now();
    await waitSnap(b, (s) => s.players.some((p) => p.id === sa.sessionId), 'B sees A', 5_000);
    await waitSnap(a, (s) => s.players.some((p) => p.id === sb.sessionId), 'A sees B', 5_000);
    const seen = Date.now() - t0;
    return `B asked for a seat ${(askedIn / 1000).toFixed(1)} s and was in room ${rb} ${(joinedIn / 1000).toFixed(1)} s after the burst (reservations last 15 s); both see each other in ${seen} ms`;
  });

  await check('3. A registered reporter reports a gathering 3 times, reconnects, reports again: rate_limited; A and B see nothing; the gathering stays', async () => {
    const poster = await protocolClient(await guestToken('Poster', ADDR.poster), ADDR.poster);
    cleanup.push(poster.leave);
    const startsAt = Math.ceil((Date.now() + 8 * MIN) / STEP) * STEP;
    const posted = await poster.ask({ action: 'post', title: 'Tea at the fountain', place: 'cafe', startsAt });
    assert(posted.ok && posted.id, `post ${JSON.stringify(posted)}`);
    gatheringId = posted.id;
    await waitSnap(a, (s) => listed(s, gatheringId), 'A lists it', 30_000);
    await waitSnap(b, (s) => listed(s, gatheringId), 'B lists it', 30_000);
    const reg = await rest('POST', '/api/auth/register', {
      body: { username: `rep${randomBytes(3).toString('hex')}`, password: `pw-${randomBytes(8).toString('hex')}`, displayName: 'Reporter' },
      headers: xff(ADDR.reporter),
    });
    assert(reg.status === 200 && reg.json?.profile?.kind === 'registered', `register ${reg.status} ${reg.text.slice(0, 200)}`);
    const frames0 = { A: wire.A.frames.length, B: wire.B.frames.length };
    const answers = [];
    let r1 = await protocolClient(reg.json.token, ADDR.reporter);
    for (let i = 0; i < CONFIG.rateLimits.report.capacity; i++) answers.push(await r1.ask({ action: 'report', id: gatheringId, reason: 'spam' }));
    const sid1 = r1.room.sessionId;
    await r1.leave();
    await sleep(500);
    const r2 = await protocolClient(reg.json.token, ADDR.reporter);
    cleanup.push(r2.leave);
    assert(r2.room.sessionId !== sid1, 'the rejoin kept the session');
    const fourth = await r2.ask({ action: 'report', id: gatheringId, reason: 'spam' });
    await r2.leave();
    assert(answers.every((x) => x.ok), `first ${answers.length}: ${JSON.stringify(answers)}`);
    assert(!fourth.ok && fourth.reason === 'rate_limited', `after the reconnect: ${JSON.stringify(fourth)}`);
    const { reports } = await admin('GET', '/api/admin/reports?limit=50');
    const mine = reports.filter((x) => x.reporterProfileId === reg.json.profile.profileId);
    assert(mine.length === CONFIG.rateLimits.report.capacity, `${mine.length} reports stored`);
    await sleep(1500);
    for (const l of ['A', 'B']) {
      const s = await snap(pages[l]);
      assert(listed(s, gatheringId), `${l} no longer lists the gathering`);
      const leaked = wire[l].frames.slice(frames0[l]).filter((f) => f.includes('gathering_result') || f.includes('rate_limited'));
      // (The reporter joining the room is visible as a player, as anyone's join is; the reports and their answers are not.)
      assert(leaked.length === 0, `${l} received ${leaked.length} frame(s) about the reports`);
    }
    return `${answers.length} reports ok, reconnect (${sid1} → ${r2.room.sessionId}), 4th ${fourth.reason}; ${mine.length} stored; A and B still list ${gatheringId}, no frame about it`;
  });

  await check('4. The weather override log: two admin entries, one env entry after a restart with WEATHER_FORCE; 401 without the token; in no frame and not in the bundle', async () => {
    const before = (await admin('GET', '/api/admin/weather')).log;
    // The harness pins FESTIVE_FORCE=off and the summer phase: the first boot already wrote one env entry.
    assert(Array.isArray(before) && before.length >= 1 && before.at(-1).source === 'env', `boot log ${JSON.stringify(before)}`);
    await admin('POST', '/api/admin/weather', { weather: 'snow:0.6' });
    await admin('POST', '/api/admin/weather', { reset: true });
    const log1 = (await admin('GET', '/api/admin/weather')).log;
    const two = log1.slice(-2);
    assert(log1.length === before.length + 2, `log grew ${before.length} → ${log1.length}`);
    assert(two[0].source === 'admin' && two[0].override?.weather?.kind === 'snow' && two[0].override.weather.intensity === 0.6, `first ${JSON.stringify(two[0])}`);
    assert(two[1].source === 'admin' && two[1].override?.reset === true, `second ${JSON.stringify(two[1])}`);
    assert(two[0].ts <= two[1].ts && two[1].ts <= Date.now(), `times ${two[0].ts} ${two[1].ts}`);
    await restartWith({ WEATHER_FORCE: 'overcast:0.5' });
    const log2 = (await admin('GET', '/api/admin/weather')).log;
    const last = log2.at(-1);
    assert(log2.length === Math.min(20, log1.length + 1), `after the restart ${log1.length} → ${log2.length}`);
    assert(last.source === 'env' && last.override?.weather?.kind === 'overcast' && last.override.weather.intensity === 0.5, `env entry ${JSON.stringify(last)}`);
    const no = await rest('GET', '/api/admin/weather');
    const wrong = await rest('GET', '/api/admin/weather', { token: 'not-the-token' });
    assert(no.status === 401 && wrong.status === 401 && !/log/.test(no.text) && !/log/.test(wrong.text), `without token ${no.status}, wrong ${wrong.status}`);
    // Never in a frame: the kv key and the entries' `source` member appear in no frame either page received.
    for (const l of ['A', 'B']) {
      const hit = wire[l].frames.filter((f) => f.includes('weather:overrides') || f.includes('source'));
      assert(hit.length === 0, `${l}: ${hit.length} frame(s) carry the override log`);
    }
    const dist = clientEnv.CLIENT_DIST ?? path.join(ROOT, 'client/dist');
    const files = bundleFiles(dist);
    const leaks = files.filter((f) => {
      const t = readFileSync(f, 'utf8');
      return t.includes('weather:overrides') || t.includes('overrideLog') || t.includes(ADMIN);
    });
    assert(files.length > 0 && leaks.length === 0, `bundle files ${files.length}, leaking ${JSON.stringify(leaks)}`);
    return `log ${before.length} → ${log1.length} (admin snow:0.6, admin reset) → ${log2.length} after the restart (env ${JSON.stringify(last.override)}); 401 / 401 without / wrong token; ${wire.A.frames.length + wire.B.frames.length} frames and ${files.length} bundle files clean`;
  });

  await check('5. After all that, A and B both move with 0 corrections; zero console errors on either page', async () => {
    const c0 = { A: wire.A.corrections, B: wire.B.corrections };
    const sa0 = await snap(a);
    const sb0 = await snap(b);
    // A: a keyboard walk on the open lane east of the square (e2e:rain's walk); B: a touch hop on the same lane.
    await hopToward(a, { x: 14, z: 0 }, 0.8, 180_000);
    await keyboardWalk(a, [{ x: 18, z: 0 }], { reach: 0.45, timeout: 90_000 });
    await hopToward(b, { x: 16, z: 1.5 }, 1.2, 240_000);
    await sleep(1500);
    const sa = await snap(a);
    const sb = await snap(b);
    const movedA = Math.hypot(sa.local.x - sa0.local.x, sa.local.z - sa0.local.z);
    const movedB = Math.hypot(sb.local.x - sb0.local.x, sb.local.z - sb0.local.z);
    const meA = sa.players.find((p) => p.id === sa.sessionId);
    const meB = sb.players.find((p) => p.id === sb.sessionId);
    assert(movedA > 2 && movedB > 2, `moved A ${movedA.toFixed(2)} m, B ${movedB.toFixed(2)} m`);
    assert(meA && Math.hypot(meA.x - sa.local.x, meA.z - sa.local.z) < 0.3, `A server ${JSON.stringify(meA)} vs local ${JSON.stringify(sa.local)}`);
    assert(meB && Math.hypot(meB.x - sb.local.x, meB.z - sb.local.z) < 0.3, `B server ${JSON.stringify(meB)} vs local ${JSON.stringify(sb.local)}`);
    const corr = { A: wire.A.corrections - c0.A, B: wire.B.corrections - c0.B };
    assert(corr.A === 0 && corr.B === 0, `corrections ${JSON.stringify(corr)}`);
    assert(pageErrors.length === 0, pageErrors.slice(0, 6).join(' | '));
    return `A walked ${movedA.toFixed(1)} m, B ${movedB.toFixed(1)} m; 0 corrections; prediction = server (< 0.3 m); 0 console errors`;
  });
} catch (err) {
  results.push({ name: 'script', ok: false });
  out.add('script', false, String(err?.stack ?? err));
  log(`FAIL script — ${String(err?.stack ?? err)}`);
} finally {
  for (const f of cleanup) await f().catch(() => undefined);
  await browser.close().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
log(`${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
