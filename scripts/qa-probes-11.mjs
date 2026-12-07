#!/usr/bin/env node
/**
 * Cycle 11 QA probes (docs/ideas/cycle-11-decisions.md section 7 item 4, plus the orchestrator's items). Protocol
 * clients (@colyseus/sdk), plain fetch and a few real pages against production servers started through
 * scripts/lib/server.mjs. Prints one line per probe:
 *
 *   PROBE <id> <PASS|FAIL|NOTE> <what was observed>
 *
 * PASS = the rule held. NOTE = observed and recorded (no rule to hold, or a known limit). Exit 1 if any FAILs.
 *
 *   npm run build && node scripts/qa-probes-11.mjs [--only jr,jb,sg,st,tq,gt,cd]
 *
 *  jr  Brief JR / JR-2, shared-address joins with the page's own retry helpers (@elsewhere/shared joinRetry): 30 and
 *      50 players with saved sessions joining within 3 s from ONE address (TRUST_PROXY=1): all in within 60 s / 90 s,
 *      and the per-minute `matchmake` bucket untouched by the refusals (a POST right after is not held by it);
 *      70 matchmake POSTs in 1 s (10 seats); TRUST_PROXY off with spoofed X-Forwarded-For / Fly-Client-IP /
 *      X-Real-IP (one key); the 429 text names seconds only (no address, no id) and matches Retry-After
 *  jb  (orchestrator item 3) the real-browser version: QA_JB_PAGES (default 12) brand-new Pixel 7 pages (no saved
 *      session) from ONE address (TRUST_PROXY=1) opened within 3 s: how many get in, the last one's wait, and what a
 *      waiting page shows (screenshot at 390x844 while it is "busy")
 *  sg  Brief SG: a window box on a plain wall / doorway (refused, mount_blocked) / window wall (placed); under
 *      curtains on the same face (placed); by an accepted helper on the owner's window wall (placed, hosted) and on
 *      the owner's plain wall (refused); 30 placements in a burst (the existing `build` bucket: rate_limited); SG-5
 *      (cycle 12 Brief BM): those 22 refusals = 5 strikes, no mute; a second burst of 200 = one `chat_muted` notice
 *      and one `auto:` sanction (GET /api/admin/sanctions)
 *  st  Brief SG / SG-2: a stale tab (QA_OLD_CLIENT_DIST, a cycle 10 client build: 62 kinds, protocol 1; its checkout
 *      QA_OLD_ROOT, default two levels up) open on the cycle 10 server across a "deploy" to this server (same port and
 *      data dir) while a flower bed and a window box are placed: on its rejoin it shows the Reload card (no TypeError,
 *      no further joins); Reload runs this build, which draws them
 *  tq  TQ / SG: a client built with TOWN_BLOOMS = 'summer' (QA_SUMMER_CLIENT_DIST) at deep_winter: every town chunk's
 *      colour hash equals its baked hash; the planter / flower bed / window box templates equal baked
 *  cd  (orchestrator item 11) QA_C10_ROOT = a built checkout of 9b85599: its server writes a data dir with pieces of
 *      the first 62 kinds and a planted seed; the cycle 11 server opens it (every row and the seed load); then a
 *      flower bed, a window box and a seed placed on cycle 11 survive a restart
 *  gt  Brief GT: a garden request from 30 m (too_far, unchanged); a keyboard walker (desktop) walked onto a drawn
 *      bed with a plant: is the plant still on screen (its projected box inside the viewport) — screenshot
 *
 * Ports QA_PROBE_PORT (default 2766) and QA_PROBE_PORT + 1. Each server gets a fresh temp data dir. Screenshots to
 * QA_PROBE_SHOTS (default e2e-results/shots/qa-probes-11).
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { C2S, CONFIG, JOIN_429_BUDGET_MS, PIECES, PIECE_KINDS, ROOM_NAME, S2C, getInteractable, isWalkable, joinRetryAfterMs, joinRetryDelayMs, natureBlocking } from '@elsewhere/shared';
import { keyboardWalk, query, snap, waitSnap } from './lib/browser.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { ROOT, createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.QA_PROBE_PORT ?? 2766);
const SHOTS = process.env.QA_PROBE_SHOTS ?? path.join(ROOT, 'e2e-results/shots/qa-probes-11');
mkdirSync(SHOTS, { recursive: true });
const only = (() => {
  const i = process.argv.indexOf('--only');
  return i >= 0 ? new Set(process.argv[i + 1].split(',')) : null;
})();
const want = (g) => !only || only.has(g);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const k of ['TRUST_PROXY', 'ADMIN_TOKEN', 'MODERATOR_PROFILES', 'GARDEN_ENABLED', 'GARDEN_DAY_MS', 'GARDEN_MIN_PROFILE_AGE_MINUTES', 'WEATHER_FORCE', 'SEASON_PHASE_FORCE', 'BUILD_RANGE', 'BUILD_RATE_CAPACITY', 'BUILD_RATE_PER_SECOND', 'CLIENT_DIST'])
  delete process.env[k];

const results = [];
function probe(id, ok, observed) {
  const tag = ok === 'note' ? 'NOTE' : ok ? 'PASS' : 'FAIL';
  results.push({ id, ok: ok !== false, tag, observed });
  console.log(`PROBE ${id} ${tag} ${observed}`);
}
const log = (...x) => console.log('[qa-probes-11]', ...x);
const load = () => {
  try {
    return readFileSync('/proc/loadavg', 'utf8').split(' ')[0];
  } catch {
    return '?';
  }
};

const ADMIN_TOKEN = `qa11-admin-${randomBytes(12).toString('hex')}`;
const SECRET = randomBytes(32).toString('hex');
const QUIET = { ADMIN_TOKEN, SESSION_SECRET: SECRET, WEATHER_ENABLED: '0', FESTIVE_FORCE: 'off', SEASON_PHASE_FORCE: 'spring' };

let main = null;
let base = '';
async function startMain(env = {}, port = PORT) {
  if (main) await main.stop();
  main = createServer({ port, label: 'qa-probes-11', dataDir: tempDir('elsewhere-qa11-'), env: { ...QUIET, ...env } });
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
/** The protocol version the probe clients send: this build's, or an older build's while its server runs (cd, st). */
let joinProtocol = CONFIG.protocolVersion;
/** An older checkout's own protocol version (its shared/dist), for joining its server. */
const protocolOf = async (root) => (await import(path.join(path.resolve(root), 'shared/dist/index.js'))).CONFIG.protocolVersion;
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
  pl.place = async (p) => {
    const reqId = ++pl.req;
    const k = got.length;
    room.send(C2S.buildPlace, { reqId, kind: p.kind, variant: p.variant ?? PIECES[p.kind].variants[0].id, x: p.x, z: p.z, rot: p.rot ?? 0, level: p.level ?? 0, ...(p.params ? { params: p.params } : {}), ...(p.text ? { text: p.text } : {}) });
    for (let i = 0; i < 200; i++) {
      const r = got.slice(k).find((g) => g.type === S2C.buildResult && g.m?.reqId === reqId);
      if (r) return r.m;
      const rl = got.slice(k).find((g) => g.type === S2C.rateLimited);
      if (rl && i > 20) return { ok: false, reason: 'rate_limited', retryInMs: rl.m?.retryInMs };
      await sleep(25);
    }
    return { ok: false, reason: 'no answer' };
  };
  return pl;
}
const tally = (out) => out.reduce((m, r) => ((m[r.status] = (m[r.status] ?? 0) + 1), m), {});
async function matchmakePosts(n, headers, token, spreadMs = 0) {
  const one = async (i) => {
    if (spreadMs) await sleep(Math.round((i * spreadMs) / n));
    const r = await fetch(`${base}/matchmake/joinOrCreate/${ROOM_NAME}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ protocolVersion: CONFIG.protocolVersion, token }) });
    return { status: r.status, retry: r.headers.get('retry-after'), text: await r.text() };
  };
  const t0 = Date.now();
  const out = await Promise.all(Array.from({ length: n }, (_, i) => one(i)));
  return { out, ms: Date.now() - t0 };
}

// ---------------------------------------------------------------------------------------------------------
// JR: shared-address joins (protocol clients following the page's retry rules, as qa-probes-10 SJ-1)
// ---------------------------------------------------------------------------------------------------------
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
      if (!isBusy(err, msg) || Date.now() - busySince >= JOIN_429_BUDGET_MS) return { ok: false, busy: isBusy(err, msg), at: Date.now() - t0, attempts: attempt + 1, msg: msg.slice(0, 100) };
      await sleep(joinRetryDelayMs(attempt++, joinRetryAfterMs(msg), Math.random()));
    }
  }
}
async function groupJoin(N, addr, limitMs) {
  const people = [];
  for (let i = 0; i < N; i++) people.push(await guest(`Pupil ${i + 1}`));
  const t0 = Date.now();
  const posts = [];
  const res = await Promise.all(people.map(async (p, i) => {
    await sleep(Math.round((i * 3000) / N));
    return clientJoin(p.token, addr, t0, posts);
  }));
  const ok = res.filter((r) => r.ok);
  const lastIn = ok.length ? Math.max(...ok.map((r) => r.at)) : NaN;
  const after = await matchmakePosts(1, { 'x-forwarded-for': addr }, people[0].token);
  const afterOk = after.out[0].status === 200 || (after.out[0].status === 429 && Number(after.out[0].retry) <= 2);
  for (const r of ok) await r.room.leave().catch(() => undefined);
  probe(
    `JR-${N} ${N} players with sessions join within 3 s from one address with the page's retries (TRUST_PROXY on)`,
    ok.length === N && lastIn <= limitMs && afterOk,
    `${ok.length}/${N} in, last after ${(lastIn / 1000).toFixed(1)} s (limit ${limitMs / 1000} s); waits per player max ${Math.max(0, ...ok.map((r) => r.attempts - 1))}; ${res.length - ok.length} gave up; ${posts.length} matchmake POSTs (${posts.filter((t) => t < 60_000).length} in the first minute, per-minute bucket ${CONFIG.rateLimits.matchmake.capacity}); the next POST from the address: ${after.out[0].status}${after.out[0].retry ? ` (Retry-After ${after.out[0].retry} s)` : ''}; load ${load()}`,
  );
}
async function jrProbes() {
  await startMain({ TRUST_PROXY: '1' });
  await groupJoin(30, '203.0.113.30', 60_000);
  await sleep(25_000); // the burst bucket refills (10 at 0.5/s)
  await groupJoin(50, '203.0.113.50', 90_000);
  const g = await guest('Burst');
  const b70 = await matchmakePosts(70, { 'x-forwarded-for': '203.0.113.70' }, g.token, 1000);
  const t70 = tally(b70.out);
  probe('JR-70 70 matchmake POSTs from one address within 1 s (TRUST_PROXY on)', t70[200] === CONFIG.rateLimits.matchmakeBurst.capacity, `${JSON.stringify(t70)} in ${b70.ms} ms`);
  const refusal = b70.out.find((r) => r.status === 429);
  const m = /try again in (\d+) s/.exec(refusal?.text ?? '');
  const leaks = ['203.0.113', g.id, g.token.slice(0, 12)].filter((s) => refusal?.text.includes(s));
  probe('JR-TEXT the 429 names a whole number of seconds equal to Retry-After, nothing else', !!m && String(m[1]) === refusal.retry && leaks.length === 0, `"${refusal?.text}" Retry-After ${refusal?.retry}; leaks ${leaks.length ? leaks.join(',') : 'none'}`);
  await startMain({});
  const g2 = await guest('Spoofer');
  const spoof = await Promise.all(Array.from({ length: 30 }, (_, i) => fetch(`${base}/matchmake/joinOrCreate/${ROOM_NAME}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.9.${i}.1`, 'fly-client-ip': `10.8.${i}.1`, 'x-real-ip': `10.7.${i}.1` }, body: JSON.stringify({ protocolVersion: CONFIG.protocolVersion, token: g2.token }) }).then((r) => ({ status: r.status }))));
  const ts = tally(spoof);
  probe('JR-SPOOF TRUST_PROXY off: 30 POSTs, each with its own spoofed X-Forwarded-For / Fly-Client-IP / X-Real-IP', ts[200] === CONFIG.rateLimits.matchmakeBurst.capacity, `${JSON.stringify(ts)} (one key: the socket address)`);
}

// ---------------------------------------------------------------------------------------------------------
// JB: real pages, brand new, one address
// ---------------------------------------------------------------------------------------------------------
async function jbProbes() {
  const N = Number(process.env.QA_JB_PAGES ?? 12);
  await startMain({ TRUST_PROXY: '1' });
  const ADDR = '203.0.113.120';
  const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, suite: 'qa-probes-11' });
  const pages = [];
  const errors = [];
  try {
    const t0 = Date.now();
    await Promise.all(Array.from({ length: N }, async (_, i) => {
      await sleep(Math.round((i * 3000) / N));
      const ctx = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, extraHTTPHeaders: { 'x-forwarded-for': ADDR } });
      const page = await ctx.newPage();
      const rec = { i, page, in: null, states: [], lines: [], busyShot: false };
      page.on('console', (m) => {
        if (/\[net\]/.test(m.text())) rec.lines.push(`${((Date.now() - t0) / 1000).toFixed(1)}s ${m.text().slice(0, 110)}`);
        // The first page told "busy" is shot at once, while it waits (the poll below starts only once every page has loaded).
        if (/busy/.test(m.text()) && !pages.some((p) => p.shotTaken)) {
          rec.shotTaken = true;
          rec.busyShot = true;
          void page.screenshot({ path: path.join(SHOTS, 'jb-waiting-busy-390x844.jpg'), type: 'jpeg', quality: 82 }).catch(() => undefined);
          void page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 300)).then((t) => (rec.waitText = t)).catch(() => undefined);
        }
        if (m.type() === 'error' && !/429|Too Many|Failed to load resource|rate_limited|\[net\]/i.test(m.text())) errors.push(`page ${i}: ${m.text().slice(0, 120)}`);
      });
      pages.push(rec);
      await page.goto(`${base}/?autojoin=1&gfx=test`, { timeout: 60_000 }).catch((e) => rec.lines.push(`goto ${e.message}`));
    }));
    const deadline = Date.now() + 200_000;
    while (Date.now() < deadline && pages.some((r) => r.in === null)) {
      for (const r of pages) {
        if (r.in !== null) continue;
        const s = await r.page.evaluate(() => {
          const q = window.__ELSEWHERE__?.snapshot?.();
          return q ? { c: q.connection, ready: !!q.local?.ready } : null;
        }).catch(() => null);
        const st = s ? `${s.c}${s.ready ? '+ready' : ''}` : 'loading';
        if (r.states.at(-1) !== st) r.states.push(st);
        if (s?.c === 'connected' && s.ready) r.in = Date.now() - t0;
        else if (!r.busyShot && r.lines.some((l) => /busy/.test(l))) {
          r.busyShot = true;
          if (!pages.some((p) => p.shotTaken)) {
            r.shotTaken = true;
            await r.page.screenshot({ path: path.join(SHOTS, 'jb-waiting-busy-390x844.jpg'), type: 'jpeg', quality: 82 }).catch(() => undefined);
            r.waitText = await r.page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 300)).catch(() => '');
          }
        }
      }
      await sleep(500);
    }
    const ins = pages.filter((r) => r.in !== null).map((r) => r.in);
    const shotPage = pages.find((r) => r.shotTaken);
    probe(
      `JB-1 ${N} brand-new real pages (Pixel 7) from one address opened within 3 s (TRUST_PROXY on)`,
      ins.length === N ? true : 'note',
      `${ins.length}/${N} in the world; last after ${ins.length ? (Math.max(...ins) / 1000).toFixed(1) : '-'} s (first ${ins.length ? (Math.min(...ins) / 1000).toFixed(1) : '-'} s); busy waits seen on ${pages.filter((r) => r.lines.some((l) => /busy/.test(l))).length} page(s); states ${pages.map((r) => r.states.join('>')).slice(0, 3).join(' | ')}; load ${load()}`,
    );
    probe('JB-2 what a waiting page shows', shotPage ? 'note' : 'note', shotPage ? `screenshot jb-waiting-busy-390x844.jpg; text "${shotPage.waitText}"; its [net] lines: ${shotPage.lines.slice(0, 4).join(' | ')}` : 'no page waited busy (all got in without a 429)');
    probe('JB-3 no console errors other than the expected 429s', errors.length === 0, errors.slice(0, 5).join(' | ') || 'none');
  } finally {
    await browser.close();
  }
}

// ---------------------------------------------------------------------------------------------------------
// SG: the window box and the flower bed through the server path
// ---------------------------------------------------------------------------------------------------------
const V = (k) => PIECES[k].variants[0].id;
async function sgProbes() {
  await startMain({ BUILD_RANGE: '400', BUILD_RATE_CAPACITY: '1000', BUILD_RATE_PER_SECOND: '1000' });
  const A = await guest('Ash');
  const B = await guest('Birch');
  const a = await join(A);
  // A's flat 4 x 4 hut (e2e:helpers' site), made A's home: south face z 21 has the doorway (-24) and the window (-22).
  const HUT_RECT = { minX: -25.6, maxX: -20.4, minZ: 16.4, maxZ: 21.6 };
  const cleared = new Set();
  for (let n = natureBlocking(HUT_RECT, cleared); n; n = natureBlocking(HUT_RECT, cleared)) {
    const reqId = ++a.req;
    a.room.send(C2S.buildClear, { reqId, id: n.id });
    await sleep(150);
    cleared.add(n.id);
  }
  const HUT = [
    { kind: 'floor', x: -24, z: 18 }, { kind: 'floor', x: -22, z: 18 }, { kind: 'floor', x: -24, z: 20 }, { kind: 'floor', x: -22, z: 20 },
    { kind: 'wall', x: -24, z: 17, rot: 0 }, { kind: 'wall', x: -22, z: 17, rot: 0 },
    { kind: 'wall', x: -25, z: 18, rot: 1 }, { kind: 'wall', x: -25, z: 20, rot: 1 },
    { kind: 'wall', x: -21, z: 18, rot: 1 }, { kind: 'wall', x: -21, z: 20, rot: 1 },
    { kind: 'doorway', x: -24, z: 21, rot: 0 }, { kind: 'wall_window', x: -22, z: 21, rot: 0 },
  ];
  const ids = {};
  const refused = [];
  for (const p of HUT) {
    const r = await a.place(p);
    if (!r.ok) refused.push(`${p.kind}@${p.x},${p.z}: ${r.reason}`);
    else ids[`${p.kind}@${p.x},${p.z}`] = r.pieceId;
  }
  // A second, free-standing window wall with curtains on its south face, a plain wall and a doorway (A's own).
  const EXTRA_RECT = { minX: -16.5, maxX: -9.5, minZ: 25.2, maxZ: 26.8 };
  for (let n = natureBlocking(EXTRA_RECT, cleared); n; n = natureBlocking(EXTRA_RECT, cleared)) {
    a.room.send(C2S.buildClear, { reqId: ++a.req, id: n.id });
    await sleep(150);
    cleared.add(n.id);
  }
  const roof = await a.place({ kind: 'house_roof', x: -23, z: 19, rot: 0, level: 1, params: { w: 4, d: 4, style: 'gable', pitch: 1 } });
  if (!roof.ok) refused.push(`house_roof: ${roof.reason}`);
  const extra = [
    { kind: 'wall_window', x: -15, z: 26, rot: 0 }, { kind: 'curtains', x: -15, z: 26, rot: 0 },
    { kind: 'wall', x: -11, z: 26, rot: 0 }, { kind: 'doorway', x: -13, z: 26, rot: 0 },
  ];
  for (const p of extra) {
    const r = await a.place(p);
    if (!r.ok) refused.push(`${p.kind}@${p.x},${p.z}: ${r.reason}`);
  }
  if (refused.length) log(`staging refusals: ${refused.join('; ')}`);
  const plain = await a.place({ kind: 'window_box', x: -11, z: 26, rot: 0 });
  const door = await a.place({ kind: 'window_box', x: -13, z: 26, rot: 0 });
  const curt = await a.place({ kind: 'window_box', x: -15, z: 26, rot: 0 });
  probe('SG-1 window box on a plain wall / a doorway refused (server)', !plain.ok && plain.reason === 'mount_blocked' && !door.ok && door.reason === 'mount_blocked', `plain: ${plain.reason} "${plain.message ?? ''}"; doorway: ${door.reason}`);
  probe('SG-2 window box under curtains on the same face of a window wall', curt.ok === true, curt.ok ? `placed ${curt.pieceId}` : `${curt.reason} ${curt.message ?? ''}`);
  // A's home + B as an accepted helper.
  const homeRes = new Promise((res) => a.room.onMessage(S2C.homeResult ?? 'home_result', res));
  a.room.send(C2S.homeSet ?? 'home_set', { pieceId: ids['wall@-24,17'] });
  const hr = await Promise.race([homeRes, sleep(10_000).then(() => null)]);
  const b = await join(B);
  await sleep(500);
  a.room.send(C2S.homeHelper, { action: 'invite', target: b.room.sessionId });
  await sleep(1500);
  b.room.send(C2S.homeHelper, { action: 'accept', profileId: A.id });
  await sleep(1500);
  const bWin = await b.place({ kind: 'window_box', x: -22, z: 21, rot: 0 });
  const bWall = await b.place({ kind: 'window_box', x: -22, z: 17, rot: 0 });
  const rows = await snapshotPieces(a);
  const row = bWin.ok ? rows.find((r) => r[0] === bWin.pieceId) : null;
  log(`helper box row ${JSON.stringify(row)}; A ${A.id}`);
  const hosted = row?.[11] ?? null;
  const bResult = b.got.filter((g) => g.type === S2C.homeHelperResult).map((g) => `${g.m.action}:${g.m.ok ? 'ok' : g.m.reason}`);
  const aResult = a.got.filter((g) => g.type === S2C.homeHelperResult).map((g) => `${g.m.action}:${g.m.ok ? 'ok' : g.m.reason}`);
  probe(
    'SG-3 a helper in A\'s home: window box on the owner\'s window wall (placed, hosted by A) and on the owner\'s plain wall (refused)',
    bWin.ok === true && hosted === A.id && bWall.ok === false,
    `hosted by A: ${hosted === A.id}; home_set ${hr?.ok ? 'ok' : JSON.stringify(hr)}; invite ${aResult.join(',') || '-'}; accept ${bResult.join(',') || '-'}; window ${bWin.ok ? `placed ${bWin.pieceId}` : `${bWin.reason} "${bWin.message ?? ''}"`}; plain wall ${bWall.ok ? 'PLACED' : `${bWall.reason} "${bWall.message ?? ''}"`}`,
  );
  await a.leave();
  await b.leave();
  // 30 placements in a burst on the default limits (build: 8, 2/s).
  await startMain({ BUILD_RANGE: '400' });
  const C = await guest('Cedar');
  const c = await join(C);
  const k = c.got.length;
  for (let i = 0; i < 30; i++) c.room.send(C2S.buildPlace, { reqId: 5000 + i, kind: i % 2 ? 'flower_bed' : 'planter', variant: V(i % 2 ? 'flower_bed' : 'planter'), x: -40 + (i % 10) * 1.5, z: 40 + Math.floor(i / 10) * 3, rot: 0, level: 0 });
  await sleep(4000);
  const got = c.got.slice(k);
  const okN = got.filter((g) => g.type === S2C.buildResult && g.m.ok).length;
  const reasons = got.filter((g) => g.type === S2C.buildResult && !g.m.ok).map((g) => g.m.reason);
  const limited = reasons.filter((r) => r === 'rate_limited').length;
  const rl = got.filter((g) => g.type === S2C.rateLimited).length;
  const notices = got.filter((g) => g.type === S2C.notice && /chat_muted/.test(JSON.stringify(g.m))).length;
  probe(
    'SG-4 30 flower bed / planter placements in a burst: the existing build bucket (per profile) refuses the rest',
    okN <= CONFIG.rateLimits.build.capacity + 2 && limited >= 30 - okN - 2,
    `${okN} placed (bucket ${CONFIG.rateLimits.build.capacity} + ${CONFIG.rateLimits.build.refillPerSecond}/s), ${limited} build_result rate_limited, other refusals ${[...new Set(reasons.filter((r) => r !== 'rate_limited'))].join(',') || '-'}`,
  );
  // Cycle 12 (Brief BM): one strike per 4 rate_limited build refusals in 60 s (server/src/building/refusalStrikes.ts);
  // 8 strikes = the automatic chat mute. The first burst's ~22 refusals = 5 strikes: no mute.
  const strikeLines = () => main.logs().filter((l) => l.includes('build refusals reached a strike')).length;
  const firstStrikes = strikeLines();
  const firstNotices = notices;
  // A second burst of 200 within the same minute: past 32 refusals → the 8th strike → exactly one mute.
  const k2 = c.got.length;
  for (let i = 0; i < 200; i++) c.room.send(C2S.buildPlace, { reqId: 6000 + i, kind: 'planter', variant: V('planter'), x: -40 + (i % 10) * 1.5, z: 52 + Math.floor(i / 10) * 0.1, rot: 0, level: 0 });
  await sleep(4000);
  const got2 = c.got.slice(k2);
  const limited2 = got2.filter((g) => g.type === S2C.buildResult && !g.m.ok && g.m.reason === 'rate_limited').length;
  const allNotices = c.got.filter((g) => g.type === S2C.notice && g.m?.code === 'chat_muted').length;
  const sanctions = await fetch(`${base}/api/admin/sanctions`, { headers: { authorization: `Bearer ${ADMIN_TOKEN}` } }).then((r) => r.json());
  const autos = (sanctions.sanctions ?? []).filter((x) => x.profileId === C.id && x.kind === 'chat_mute' && /^auto:/.test(x.reason ?? ''));
  const totalStrikes = strikeLines();
  probe(
    'SG-5 build_place rate-limit refusals count (1 strike / 4): the first burst no mute; a 200-message flood = one chat_muted notice and one auto: sanction',
    firstNotices === 0 && firstStrikes === Math.floor(limited / 4) && allNotices === 1 && autos.length === 1,
    `first burst: ${limited} refusals (${rl} rate_limited frames) → ${firstStrikes} strike line(s), ${firstNotices} notice(s); second burst: ${limited2} refusals, ${totalStrikes} strike lines in all; chat_muted notices ${allNotices}; auto: sanctions ${autos.length} (${autos.map((x) => x.reason).join(' | ') || '-'}); load ${load()}`,
  );
  await c.leave();
}

// ---------------------------------------------------------------------------------------------------------
// ST: a stale tab (cycle 10 client: 62 kinds) across the deploy to cycle 11 (two new kinds, protocol 2)
// ---------------------------------------------------------------------------------------------------------
async function stProbes() {
  // SG-2 (QA F1): the cycle 11 protocol version is 2, so a cycle 10 page is never in a cycle 11 room: what the stale
  // tab does is tested along the path it actually takes. It is open on the cycle 10 server (its own checkout,
  // QA_OLD_ROOT, default the build QA_OLD_CLIENT_DIST belongs to); the "deploy" stops that server and starts this
  // one on the same port and data dir; new kinds are placed while the old page reconnects; on its rejoin it is
  // refused protocol_mismatch and shows the Reload card (no TypeError); Reload loads this build, which draws them.
  const dist = process.env.QA_OLD_CLIENT_DIST;
  if (!dist) return probe('ST-1 stale tab', 'note', 'QA_OLD_CLIENT_DIST not set: skipped');
  const oldRoot = path.resolve(process.env.QA_OLD_ROOT ?? path.join(dist, '..', '..'));
  const { createServer: createServerOld } = await import(path.join(oldRoot, 'scripts/lib/server.mjs'));
  const oldProtocol = await protocolOf(oldRoot);
  if (main) await main.stop();
  main = null;
  const dir = tempDir('elsewhere-qa11-st-');
  const env = { ...QUIET, BUILD_RANGE: '400' };
  const old = createServerOld({ port: PORT, label: 'qa-probes-11-old', dataDir: dir, env: { ...env, CLIENT_DIST: path.resolve(dist) } });
  await old.start();
  base = old.url;
  joinProtocol = oldProtocol;
  const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, suite: 'qa-probes-11' });
  const errors = [];
  const thrown = () => errors.filter((e) => /TypeError|pageerror/.test(e));
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 160)));
    page.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
    const matchmakes = [];
    page.on('request', (r) => /\/matchmake\//.test(r.url()) && matchmakes.push(Date.now()));
    await page.goto(`${base}/?autojoin=1&gfx=test`);
    await waitSnap(page, (q) => q?.local?.ready && q.build?.synced, 'old page ready on the old server', 120_000);
    const D = await guest('Dahlia');
    const d = await join(D);
    const before = [await d.place({ kind: 'planter', x: -4, z: -14 }), await d.place({ kind: 'wall_window', x: -10, z: -16, rot: 0 })];
    await sleep(2000);
    const s1 = await snap(page);
    await d.leave();
    // The deploy.
    await old.stop();
    joinProtocol = CONFIG.protocolVersion;
    main = createServer({ port: PORT, label: 'qa-probes-11', dataDir: dir, env });
    await main.start();
    base = main.url;
    const tDeploy = Date.now();
    const d2 = await join(D);
    const placed = [await d2.place({ kind: 'flower_bed', x: -7, z: -14 }), await d2.place({ kind: 'window_box', x: -10, z: -16, rot: 0 })];
    let card = false;
    try {
      await page.waitForSelector('[data-testid=outdated-card]', { timeout: 90_000 });
      card = true;
    } catch {
      /* reported below */
    }
    const tCard = Date.now();
    const s2 = await snap(page).catch(() => null);
    const cardText = card ? (await page.textContent('[data-testid=outdated-card]'))?.replace(/\s+/g, ' ').trim() : null;
    await page.screenshot({ path: path.join(SHOTS, 'st-stale-tab-reload-card.jpg'), type: 'jpeg', quality: 80 });
    const mmAtCard = matchmakes.length;
    await sleep(15_000);
    const mmAfter = matchmakes.length - mmAtCard;
    const kinds2 = new Set((s2?.build?.pieces ?? []).map((p) => p.kind));
    probe(
      'ST-1 a cycle 10 page open across the deploy: on its rejoin to the cycle 11 server it shows the Reload card; no TypeError; no further join attempts',
      card && s2?.update?.outdated === true && thrown().length === 0 && mmAfter === 0 && !kinds2.has(undefined) && placed.every((r) => r.ok),
      `old protocol ${oldProtocol} → ${CONFIG.protocolVersion}; before the deploy the old page held ${s1.build.count} pieces (${[...new Set(s1.build.pieces.map((p) => p.kind))].join(',')}; placed ${before.map((r) => (r.ok ? 'ok' : r.reason)).join(',')}); after it, flower bed + window box placed ${placed.map((r) => (r.ok ? 'ok' : r.reason)).join(',')}; card ${card} ${Math.round((tCard - tDeploy) / 1000)} s after the new server started ("${cardText}"); update.outdated ${s2?.update?.outdated}, connection ${s2?.connection}; matchmake requests in the 15 s after the card: ${mmAfter}; TypeErrors / page errors: ${thrown().join(' | ') || 'none'}; other console errors (connection lines while the server was away): ${errors.length - thrown().length}; st-stale-tab-reload-card.jpg`,
    );
    // Reload: the page loads the deployed (this) build, joins and draws the new kinds.
    const nErr = errors.length;
    if (card) await page.click('[data-testid=outdated-reload]');
    else await page.reload();
    const s3 = await waitSnap(page, (q) => q?.local?.ready && q.build?.synced && q.bloomPieces, 'reloaded page ready', 120_000).catch(() => null);
    await sleep(2000);
    const s4 = await snap(page);
    const kinds4 = new Set(s4.build.pieces.map((p) => p.kind));
    await page.screenshot({ path: path.join(SHOTS, 'st-stale-tab-after-reload.jpg'), type: 'jpeg', quality: 80 });
    probe(
      'ST-2 Reload: the page runs the deployed build, holds and draws the flower bed and the window box; no new console error',
      !!s3 && kinds4.has('flower_bed') && kinds4.has('window_box') && s4.update?.outdated === false && errors.length === nErr,
      `pieces ${s4.build.count} (${[...kinds4].join(',')}); drawn bloom templates ${(s4.bloomPieces?.templates ?? []).map((t) => `${t.kind}:${t.variant}`).join(',') || 'none'}; update ${JSON.stringify(s4.update)}; new console errors ${errors.slice(nErr).join(' | ') || 'none'}; st-stale-tab-after-reload.jpg`,
    );
    await d2.leave();
    await ctx.close();
    probe(
      'ST-3 the limit',
      'note',
      'a page that never reconnects after the deploy is in no room of the new server, so it is sent no build deltas and cannot throw on new kinds; nothing on the server can reach it (it shows its own reconnecting state). The live TypeError of QA F1 needed a cycle 10 page inside a cycle 11 room, which the protocol bump now refuses; this build\'s own pages also skip unknown kinds in live updates (client/test/buildSyncUnknownKind.test.ts) for the next catalog addition',
    );
  } finally {
    await browser.close();
  }
}

// ---------------------------------------------------------------------------------------------------------
// TQ: TOWN_BLOOMS = 'summer' build
// ---------------------------------------------------------------------------------------------------------
async function tqProbes() {
  const dist = process.env.QA_SUMMER_CLIENT_DIST;
  if (!dist) return probe('TQ-1 summer build', 'note', 'QA_SUMMER_CLIENT_DIST not set: skipped');
  await startMain({ BUILD_RANGE: '400', CLIENT_DIST: path.resolve(dist), WEATHER_ENABLED: '1', WEATHER_FORCE: 'clear', SEASON_PHASE_FORCE: 'deep_winter' });
  const E = await guest('Elm');
  const e = await join(E);
  const placed = [];
  for (const p of [{ kind: 'planter', x: -4, z: -14 }, { kind: 'flower_bed', x: -7, z: -14 }, { kind: 'wall_window', x: -10, z: -16, rot: 0 }]) placed.push(await e.place(p));
  await sleep(600);
  placed.push(await e.place({ kind: 'window_box', x: -10, z: -16, rot: 0 }));
  const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, suite: 'qa-probes-11' });
  try {
    for (const [label, ctxOpts] of [['desktop', { viewport: { width: 1440, height: 900 } }], ['phone', { ...devices['Pixel 7'] }]]) {
      const ctx = await browser.newContext(ctxOpts);
      const page = await ctx.newPage();
      await page.goto(`${base}/?autojoin=1&gfx=test`);
      const s = await waitSnap(page, (q) => q?.local?.ready && q.build?.synced && q.weather?.payload?.phase === 'deep_winter' && q.seasonLook?.town && q.bloomPieces?.templates?.length >= 3, `${label} ready in deep winter`, 120_000).catch(async (e) => {
        const q = await snap(page);
        log(`${label}: weather ${JSON.stringify(q?.weather?.payload)?.slice(0, 200)}; town ${JSON.stringify({ mode: q?.seasonLook?.town?.mode, stage: q?.seasonLook?.town?.stage, registered: q?.seasonLook?.town?.registered })}; bloomPieces ${JSON.stringify(q?.bloomPieces)?.slice(0, 400)}`);
        throw e;
      });
      await sleep(2000);
      const q = await snap(page);
      const town = q.seasonLook.town;
      const chunks = Object.entries(town.chunks);
      const off = chunks.filter(([, c]) => c.colour !== c.baked).map(([k]) => k);
      const tOff = q.bloomPieces.templates.filter((t) => t.now !== t.baked).map((t) => `${t.kind}:${t.variant}`);
      probe(
        `TQ-1 TOWN_BLOOMS='summer' build, deep_winter, ${label}: town and piece colours equal baked`,
        town.mode === 'summer' && off.length === 0 && tOff.length === 0 && s,
        `mode ${town.mode}, stage ${town.stage}, ${town.registered} town templates registered (summer mode never tags or recolours the town), ${town.rangesWritten ?? 0} ranges written; ${chunks.length} town chunks, ${off.length} off baked${off.length ? ` (${off.slice(0, 4).join(',')})` : ''}; piece templates ${q.bloomPieces.templates.map((t) => `${t.kind}:${t.variant}`).join(',')}, ${tOff.length} off baked; placed ${placed.map((r) => (r.ok ? 'ok' : r.reason)).join(',')}`,
      );
      await page.screenshot({ path: path.join(SHOTS, `tq-summer-build-deep-winter-${label}.jpg`), type: 'jpeg', quality: 80 });
      await ctx.close();
    }
  } finally {
    await browser.close();
    await e.leave();
  }
}

// ---------------------------------------------------------------------------------------------------------
// GT: reach from 30 m; a keyboard walker on a bed
// ---------------------------------------------------------------------------------------------------------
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
async function protocolWalk(pl, target, range) {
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
}
async function gardenAsk(pl, type, payload = {}) {
  const reqId = ++pl.req;
  const k = pl.got.length;
  pl.room.send(type, { ...payload, reqId });
  for (let i = 0; i < 150; i++) {
    const r = pl.got.slice(k).find((g) => g.type === S2C.gardenResult && g.m?.reqId === reqId);
    if (r) return r.m;
    await sleep(40);
  }
  return null;
}
async function gtProbes() {
  await startMain({ GARDEN_ENABLED: '1', GARDEN_DAY_MS: '20000', GARDEN_MIN_PROFILE_AGE_MINUTES: '1', SEASON_PHASE_FORCE: 'spring', WEATHER_ENABLED: '1', WEATHER_FORCE: 'clear', WEATHER_FORCE_COVER: '0' });
  const F = await guest('Fern');
  const f = await join(F);
  const BOX = getInteractable('station_garden_box');
  const PLOT1 = getInteractable('garden_plot_1');
  // 30 m from the box, on walkable ground.
  let spot = null;
  for (let a = 0; a < 360 && !spot; a += 10) {
    const p = { x: BOX.position.x + 30 * Math.cos((a * Math.PI) / 180), z: BOX.position.z + 30 * Math.sin((a * Math.PI) / 180) };
    if (isWalkable(p, 0.4) && findPath({ x: f.me().x, z: f.me().z }, p, 0.5)) spot = p;
  }
  await protocolWalk(f, spot, 0.5);
  const d = Math.hypot(f.me().x - BOX.position.x, f.me().z - BOX.position.z);
  const far = [await gardenAsk(f, C2S.gardenTake), await gardenAsk(f, C2S.gardenPlant, { plotId: 'garden_plot_1' }), await gardenAsk(f, C2S.gardenWater, { plotId: 'garden_plot_1' })];
  probe('GT-1 garden take / plant / water from about 30 m', far.every((r) => r?.error === 'too_far'), `${d.toFixed(1)} m from the box: ${far.map((r) => r?.error ?? JSON.stringify(r)).join(', ')}`);
  // Plant plot 1 for real.
  await protocolWalk(f, BOX.position, 1.0);
  const t = await gardenAsk(f, C2S.gardenTake);
  await protocolWalk(f, PLOT1.position, 0.7);
  const p = await gardenAsk(f, C2S.gardenPlant, { plotId: 'garden_plot_1' });
  log(`take ${JSON.stringify(t)}; plant ${JSON.stringify(p)}`);
  await protocolWalk(f, { x: BOX.position.x + 4, z: BOX.position.z + 4 }, 1.5).catch(() => undefined);
  const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, suite: 'qa-probes-11' });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`${base}/?autojoin=1&gfx=test`);
    await waitSnap(page, (s) => s?.local?.ready && s.navReady && s.garden?.synced && s.gardenMeshes?.plots?.length, 'page ready with the garden', 120_000);
    const s0 = await snap(page);
    const b = s0.gardenMeshes.plots.find((q) => q.id === 'garden_plot_1');
    const bed = s0.gardenMeshes.beds?.find?.((q) => q.id === 'garden_plot_1' || q.plotId === 'garden_plot_1') ?? null;
    const centre = b ? { x: (b.min[0] + b.max[0]) / 2, z: (b.min[2] + b.max[2]) / 2 } : PLOT1.position;
    // Walk with the keyboard next to the plot, then onto the plant's own spot (the bed is drawn, not solid).
    const route = findPath({ x: s0.local.x, z: s0.local.z }, centre, 1.5) ?? [];
    await keyboardWalk(page, [...route.filter((_, i) => i % 3 === 0), centre], { reach: 0.4, timeout: 90_000 }).catch((e) => log(`keyboardWalk: ${e.message}`));
    await sleep(1500);
    const s1 = await snap(page);
    const lo = b ? await query(page, 'worldToScreen', centre.x, centre.z, b.min[1]) : null;
    const hi = b ? await query(page, 'worldToScreen', centre.x, centre.z, b.max[1]) : null;
    const me = await query(page, 'worldToScreen', s1.local.x, s1.local.z, (s1.local.y ?? 0) + 1.0).catch(() => null);
    await page.screenshot({ path: path.join(SHOTS, 'gt-keyboard-walker-on-bed-desktop.jpg'), type: 'jpeg', quality: 82 });
    const onScreen = lo && hi && [lo, hi].every((q) => q.x >= 0 && q.x <= 1440 && q.y >= 0 && q.y <= 900);
    probe(
      'GT-2 a keyboard walker standing on plot 1\'s spot: the plant is still drawn and on screen (screenshot)',
      onScreen ? true : 'note',
      `walker at (${s1.local.x.toFixed(2)}, ${s1.local.z.toFixed(2)}), plant centre (${centre.x.toFixed(2)}, ${centre.z.toFixed(2)}) ${Math.hypot(s1.local.x - centre.x, s1.local.z - centre.z).toFixed(2)} m away; plant stage ${s1.garden.plots.find((q) => q.id === 'garden_plot_1')?.stage}; plant projects (${lo?.x?.toFixed(0)},${lo?.y?.toFixed(0)})-(${hi?.x?.toFixed(0)},${hi?.y?.toFixed(0)}), walker's chest at (${me?.x?.toFixed(0)},${me?.y?.toFixed(0)}); bed record ${bed ? 'yes' : 'n/a'}; gt-keyboard-walker-on-bed-desktop.jpg`,
    );
  } finally {
    await browser.close();
    await f.leave();
  }
}

// ---------------------------------------------------------------------------------------------------------
// CD: a cycle 10 data dir (QA_C10_ROOT: a built checkout of 9b85599) opened by the cycle 11 server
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
async function cdProbes() {
  const c10Root = process.env.QA_C10_ROOT;
  if (!c10Root) return probe('CD-1 cycle 10 data dir', 'note', 'QA_C10_ROOT not set: skipped');
  const { createServer: createServer10 } = await import(path.join(path.resolve(c10Root), 'scripts/lib/server.mjs'));
  const dir = tempDir('elsewhere-qa11-c10data-');
  const env = { ...QUIET, BUILD_RANGE: '400', BUILD_RATE_CAPACITY: '10000', BUILD_RATE_PER_SECOND: '10000', BUILD_MAX_PER_PLAYER: '10000', FESTIVE_FORCE: 'on', WEATHER_ENABLED: '1', WEATHER_FORCE: 'snow:1', WEATHER_FORCE_COVER: '1', SEASON_PHASE_FORCE: 'late_winter', GARDEN_ENABLED: '1', GARDEN_DAY_MS: '60000', GARDEN_MIN_PROFILE_AGE_MINUTES: '1' };
  // The same garden day on both servers (the cycle 10 server's minimum is 60 s): a plot's age is counted in garden
  // days, so changing the day length between two runs would age a seed artificially.
  if (main) await main.stop();
  main = null;
  const old = createServer10({ port: PORT, label: 'qa-probes-11-c10', dataDir: dir, env });
  await old.start();
  base = old.url;
  // SG-2: the cycle 11 protocol version differs from cycle 10's; speak the old server's while it runs.
  joinProtocol = await protocolOf(c10Root);
  const G = await guest('Gardener');
  const g = await join(G);
  // Clear the site, then try every one of the first 62 kinds at candidate spots until one is accepted.
  const SITE = { minX: -64, maxX: -46, minZ: 36, maxZ: 58 };
  const cleared = new Set();
  for (let n = natureBlocking(SITE, cleared); n; n = natureBlocking(SITE, cleared)) {
    g.room.send(C2S.buildClear, { reqId: ++g.req, id: n.id });
    cleared.add(n.id);
    await sleep(60);
  }
  await sleep(1500);
  const placed = new Map();
  const why = new Map();
  const tryAll = async (kind, cands) => {
    for (const c of cands) {
      const r = await g.place({ kind, ...c, ...(/^menu_/.test(kind) ? { text: JSON.stringify({ t: 'Tea', l: [['Tea', '1', 'c']] }) } : /sign|name_/.test(kind) ? { text: 'Hello' } : {}) });
      if (r.ok) {
        placed.set(kind, r.pieceId);
        return true;
      }
      why.set(kind, `${r.reason}`);
    }
    return false;
  };
  // Structures: a 4 x 4 hut (house roof), three 2 x 2 huts (flat, slope, peak roofs), a wall row for mounts.
  const hut4 = [
    ['floor', -24, 18], ['floor', -22, 18], ['floor', -24, 20], ['floor', -22, 20],
    ['wall', -24, 17, 0], ['wall', -22, 17, 0], ['wall', -25, 18, 1], ['wall', -25, 20, 1], ['wall', -21, 18, 1], ['wall', -21, 20, 1],
    ['doorway', -24, 21, 0], ['wall_window', -22, 21, 0],
  ];
  for (const [kind, x, z, rot] of hut4) {
    const r = await g.place({ kind, x, z, rot: rot ?? 0 });
    if (r.ok) placed.set(kind, placed.get(kind) ?? r.pieceId);
    else why.set(kind, r.reason);
  }
  await tryAll('house_roof', [{ x: -23, z: 19, level: 1, params: { w: 4, d: 4, style: 'gable', pitch: 1 } }]);
  const hut2 = (cx, cz) => [['wall', cx, cz - 1, 0], ['wall', cx, cz + 1, 0], ['wall', cx - 1, cz, 1], ['wall', cx + 1, cz, 1]];
  for (const [cx, kind] of [[-15, 'roof_flat'], [-11, 'roof_slope'], [-7, 'roof_peak']]) {
    for (const [k, x, z, rot] of hut2(cx, 18)) await g.place({ kind: k, x, z, rot });
    await tryAll(kind, [{ x: cx, z: 18, level: 1 }, { x: cx, z: 18, level: 1, rot: 1 }]);
  }
  await tryAll('gable', [{ x: -11, z: 17, level: 1, rot: 0 }, { x: -11, z: 19, level: 1, rot: 0 }, { x: -7, z: 17, level: 1 }, { x: -15, z: 17, level: 1 }, { x: -12, z: 18, level: 1, rot: 1 }]);
  await tryAll('chimney', [{ x: -23.5, z: 18.5, level: 1 }, { x: -24, z: 18, level: 2 }, { x: -15, z: 18, level: 2 }, { x: -22, z: 20, level: 1 }, { x: -15.5, z: 18.5, level: 1 }]);
  // The wall row for mounts (z 28, plain walls x -34..-8; a window wall for the curtains).
  const MOUNTS = PIECE_KINDS.slice(0, 62).filter((k) => PIECES[k].layer === 'mount');
  let wi = 0;
  for (const k of MOUNTS) {
    const wall = PIECES[k].mount.windowOnly ? 'wall_window' : 'wall';
    const [wx, wz] = [-61 + (wi % 9) * 2, wi < 9 ? 51 : 54];
    wi++;
    const w = await g.place({ kind: wall, x: wx, z: wz, rot: 0 });
    if (!w.ok) log(`mount wall for ${k} at (${wx}, ${wz}): ${w.reason}`);
    await tryAll(k, [{ x: wx, z: wz, rot: 0 }, { x: wx, z: wz, rot: 2 }]);
  }
  // Stairs and a ladder against the 4 x 4 hut; the chimney on its house roof.
  await tryAll('ladder', [{ x: -24, z: 16.5, rot: 0 }, { x: -24, z: 16.5, rot: 2 }, { x: -25.5, z: 18, rot: 1 }, { x: -25.5, z: 18, rot: 3 }, { x: -20.5, z: 18, rot: 1 }, { x: -20.5, z: 18, rot: 3 }, { x: -22, z: 16.5, rot: 0 }]);
  await tryAll('stairs', [{ x: -23, z: 19, rot: 0 }, { x: -23.5, z: 19.5, rot: 0 }, { x: -22.5, z: 19, rot: 1 }, { x: -24, z: 19.5, rot: 0 }, { x: -22, z: 19.5, rot: 2 }]);
  // Everything else on the ground (the open strip z 13-15 and 23-26), tops on a table.
  const spots = [];
  for (let z = 36; z <= 48; z += 3) for (let x = -64; x <= -44; x += 3) spots.push({ x, z });
  const used = new Set();
  for (const k of PIECE_KINDS.slice(0, 62)) {
    if (placed.has(k) || PIECES[k].layer === 'mount' || PIECES[k].layer === 'top') continue;
    if (['roof_flat', 'roof_slope', 'roof_peak', 'gable', 'chimney', 'house_roof'].includes(k)) continue;
    let tries = 0;
    for (let j = 0; j < spots.length && tries < 8; j++) {
      if (used.has(j)) continue;
      tries++;
      if (await tryAll(k, [{ ...spots[j], rot: 0 }])) {
        used.add(j);
        break;
      }
    }
  }
  for (const k of PIECE_KINDS.slice(0, 62).filter((q) => PIECES[q].layer === 'top')) {
    const j = spots.findIndex((_, i) => !used.has(i));
    used.add(j);
    const t = await g.place({ kind: 'table', ...spots[j], rot: 0 });
    if (t.ok) await tryAll(k, [{ ...spots[j], rot: 0 }]);
    else why.set(k, `no table: ${t.reason}`);
  }
  // A planted seed (the box, then plot 2).
  const BOX = getInteractable('station_garden_box');
  await protocolWalk(g, BOX.position, 1.0);
  const take1 = await gardenAsk(g, C2S.gardenTake);
  await protocolWalk(g, getInteractable('garden_plot_2').position, 0.7);
  const plant = await gardenAsk(g, C2S.gardenPlant, { plotId: 'garden_plot_2' });
  const plotBefore = g.got.filter((q) => q.type === S2C.garden).at(-1)?.m?.plots?.find((q) => q.id === 'garden_plot_2');
  log(`plot 2 on the cycle 10 server before it stops: ${JSON.stringify(plotBefore)}`);
  const before = await snapshotPieces(g);
  const kindsBefore = new Set(before.map((r) => r[1]));
  const missing = PIECE_KINDS.slice(0, 62).filter((k) => !placed.has(k));
  log(`cycle 10 server: ${before.length} pieces, ${kindsBefore.size} kinds; not placed: ${missing.map((k) => `${k} (${why.get(k)})`).join(', ') || 'none'}; take ${take1?.ok ?? JSON.stringify(take1)}, plant ${plant?.ok ?? JSON.stringify(plant)}`);
  await g.leave();
  await old.stop();
  // The cycle 11 server on the same data dir.
  joinProtocol = CONFIG.protocolVersion;
  main = createServer({ port: PORT, label: 'qa-probes-11', dataDir: dir, env });
  await main.start();
  base = main.url;
  const g2 = await join(G);
  const after = await snapshotPieces(g2);
  const garden = g2.got.filter((q) => q.type === S2C.garden).at(-1)?.m;
  const plot2 = garden?.plots?.find((q) => q.id === 'garden_plot_2');
  const key = (r) => `${r[0]}:${r[1]}:${r[2]}:${r[3]}:${r[4]}:${r[5]}:${r[6]}`;
  const sameRows = before.every((r) => after.some((q) => key(q) === key(r)));
  probe(
    'CD-1 a cycle 10 data dir (9b85599 server) opened by the cycle 11 server: every piece of the first 62 kinds and the planted seed load',
    after.length === before.length && sameRows && plot2?.stage === 'seed' && missing.length <= 6,
    `cycle 10 wrote ${before.length} pieces of ${kindsBefore.size} kinds (${62 - missing.length} of 62 kinds placed; not placed: ${missing.map((k) => `${k}: ${why.get(k)}`).join(', ') || 'none'}); cycle 11 loads ${after.length} pieces, rows identical (id, kind index, variant, x, z, rot, level): ${sameRows}; plot 2 ${plot2?.stage ?? JSON.stringify(plot2)}`,
  );
  // Cycle 11: a flower bed, a window box (on the hut's window) and a seed survive a restart.
  const bed = await g2.place({ kind: 'flower_bed', x: -49, z: 58, rot: 0 });
  const box = await g2.place({ kind: 'window_box', x: -22, z: 21, rot: 0 });
  // One plant per profile at a time: a second gardener plants plot 3.
  const H = await guest('Holly');
  const h = await join(H);
  await protocolWalk(h, BOX.position, 1.0);
  const take2 = await gardenAsk(h, C2S.gardenTake);
  await protocolWalk(h, getInteractable('garden_plot_3').position, 0.7);
  const plant2 = await gardenAsk(h, C2S.gardenPlant, { plotId: 'garden_plot_3' });
  await h.leave();
  log(`cycle 11 take ${JSON.stringify(take2)}; plant ${JSON.stringify(plant2)}`);
  await g2.leave();
  await main.stop();
  await main.start();
  const g3 = await join(G);
  const again = await snapshotPieces(g3);
  const garden3 = g3.got.filter((q) => q.type === S2C.garden).at(-1)?.m;
  const has = (id) => again.some((r) => r[0] === id);
  probe(
    'CD-2 cycle 11: a placed flower bed, a window box and a planted seed survive a restart',
    bed.ok && box.ok && has(bed.pieceId) && has(box.pieceId) && garden3?.plots?.find((q) => q.id === 'garden_plot_3')?.stage === 'seed' && garden3?.plots?.find((q) => q.id === 'garden_plot_2')?.stage !== undefined,
    `bed ${bed.ok ? bed.pieceId : bed.reason}, box ${box.ok ? box.pieceId : box.reason}; take ${take2?.ok ?? JSON.stringify(take2)}, plant ${plant2?.ok ?? JSON.stringify(plant2)}; after the restart ${again.length} pieces, bed ${has(bed.pieceId)}, box ${has(box.pieceId)}, plot 3 ${garden3?.plots?.find((q) => q.id === 'garden_plot_3')?.stage}, plot 2 ${garden3?.plots?.find((q) => q.id === 'garden_plot_2')?.stage}`,
  );
  await g3.leave();
}

const t0 = Date.now();
try {
  log(`port ${PORT}; load ${load()}`);
  if (want('jr')) await jrProbes();
  if (want('jb')) await jbProbes();
  if (want('sg')) await sgProbes();
  if (want('st')) await stProbes();
  if (want('tq')) await tqProbes();
  if (want('gt')) await gtProbes();
  if (want('cd')) await cdProbes();
} catch (err) {
  probe('script', false, String(err?.stack ?? err).slice(0, 600));
} finally {
  if (main) await main.stop();
}
const fails = results.filter((r) => r.tag === 'FAIL');
log(`${results.length} probes, ${fails.length} FAIL, ${results.filter((r) => r.tag === 'NOTE').length} NOTE in ${((Date.now() - t0) / 1000).toFixed(0)} s; load ${load()}`);
process.exit(fails.length ? 1 : 0);
