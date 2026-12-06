#!/usr/bin/env node
/**
 * Cycle 09 QA abuse probes (docs/ideas/cycle-09-decisions.md section 7 item 3, plus the QA items on wetness,
 * the update pill and the moderator strike rule). Protocol clients (@colyseus/sdk), plain fetch and, for `vr`
 * and `wet`, one headless Chromium page, against production servers started through scripts/lib/server.mjs.
 * Prints one line per probe:
 *
 *   PROBE <id> <PASS|FAIL> <what was observed>
 *
 * PASS = the abuse was refused / the rule held. Exit code 1 if any probe FAILs.
 *
 *   npm run build && node scripts/qa-probes-09.mjs [--only td,vr,dw,wx,pr,wet,mo]
 *
 * Port QA_PROBE_PORT (default 2740). Each server gets a fresh temp data dir (removed at the end).
 * `vr` watches a page for 2 minutes after a mismatching restart; `wet` waits for the wetness to move by one
 * step (a few minutes); the rest take about a minute each.
 */
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { C2S, CONFIG, ROOM_NAME, S2C, weatherAt, wetnessAt } from '@elsewhere/shared';
import { ROOT, createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';

const PORT = Number(process.env.QA_PROBE_PORT ?? 2740);
const only = (() => {
  const i = process.argv.indexOf('--only');
  return i >= 0 ? new Set(process.argv[i + 1].split(',')) : null;
})();
const want = (g) => !only || only.has(g);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const k of ['TRUST_PROXY', 'ADMIN_TOKEN', 'MODERATOR_PROFILES', 'BUILD_ID', 'BACKUP_MAX_MB', 'PRUNE_TRIVIA_DAYS', 'RAIN_ENABLED', 'NODE_OPTIONS']) delete process.env[k];

const results = [];
function probe(id, ok, observed) {
  results.push({ id, ok, observed });
  console.log(`PROBE ${id} ${ok ? 'PASS' : 'FAIL'} ${observed}`);
}

let addrN = 0;
const freshAddr = () => {
  addrN++;
  return `198.18.${(addrN >> 8) & 255}.${addrN & 255}`;
};

const ADMIN_TOKEN = `qa-admin-${randomBytes(12).toString('hex')}`;
const SECRET = randomBytes(32).toString('hex');
// The harness pins weather off and summer unless the env names them: the probes name what they need.
const QUIET = { TRUST_PROXY: '1', ADMIN_TOKEN, SESSION_SECRET: SECRET, WEATHER_ENABLED: '0', FESTIVE_FORCE: 'off', SEASON_PHASE_FORCE: 'summer', BUILD_RANGE: '400' };

let main = null;
let base = '';
const dataDirs = [];
async function startMain(env = {}, dataDir) {
  if (main) await main.stop();
  const dir = dataDir ?? tempDir('elsewhere-qa09-');
  dataDirs.push(dir);
  main = createServer({ port: PORT, label: 'qa-probes-09', dataDir: dir, env: { ...QUIET, ...env } });
  await main.start();
  base = main.url;
  return main;
}

async function rest(p, { method = 'GET', body, token, headers = {}, raw, binary } = {}) {
  const res = await fetch(`${base}${p}`, {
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
const admin = (p, o = {}) => rest(p, { ...o, token: ADMIN_TOKEN });

async function guest(name) {
  const r = await rest('/api/session/guest', { method: 'POST', body: { name }, headers: { 'fly-client-ip': freshAddr() } });
  if (r.status !== 200) throw new Error(`guest ${name}: ${r.status} ${r.text}`);
  return { token: r.body.token, id: r.body.profile.profileId };
}
async function registered(display) {
  const username = `qa${randomBytes(4).toString('hex')}`;
  const password = `pw-${randomBytes(8).toString('hex')}`;
  const r = await rest('/api/auth/register', { method: 'POST', body: { username, password, displayName: display }, headers: { 'fly-client-ip': freshAddr() } });
  if (r.status !== 200) throw new Error(`register ${display}: ${r.status} ${r.text}`);
  return { token: r.body.token, id: r.body.profile.profileId };
}

/** A joined protocol client; records every message. */
async function join(who) {
  const client = new Client(base.replace(/^http/, 'ws'), { headers: { 'x-forwarded-for': freshAddr() } });
  const room = await client.joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token: who.token });
  const got = [];
  room.onMessage('*', (type, m) => got.push({ type, m, at: Date.now() }));
  await sleep(300);
  let req = 1000;
  const build = async (type, payload, ms = 4000) => {
    const reqId = ++req;
    room.send(type, { reqId, ...payload });
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const hit = got.find((g) => g.type === S2C.buildResult && g.m.reqId === reqId);
      if (hit) return hit.m;
      await sleep(20);
    }
    return null;
  };
  return { room, got, build, sid: room.sessionId, leave: () => room.leave().catch(() => undefined) };
}

/** Every piece id the server holds, by owner (a fresh protocol client's snapshot). */
async function piecesByOwner() {
  const g = await guest('Counter');
  const c = await join(g);
  await sleep(1500);
  const out = {};
  for (const { type, m } of c.got) {
    if (type !== S2C.buildSnapshot && type !== 'build_snapshot') continue;
    for (const p of m.pieces ?? []) (out[m.owners[p[8]]?.[0] ?? '?'] ??= []).push(p[0]);
  }
  await c.leave();
  for (const k of Object.keys(out)) out[k].sort();
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// TD: build_take_down_seasonal
// ---------------------------------------------------------------------------------------------------------
async function tdProbes() {
  await startMain({ FESTIVE_FORCE: 'on', WEATHER_ENABLED: '1', WEATHER_FORCE: 'clear', WEATHER_FORCE_COVER: '0' });
  const owner = await guest('Festive');
  const plain = await guest('Plain');
  const empty = await guest('Empty');
  const oc = await join(owner);
  const spots = [];
  for (const z of [5.5, 7, 8.5, 10]) for (const x of [-16.5, -15, -13.5, -12, -18]) spots.push({ x, z });
  let si = 0;
  const placeTree = async (c) => {
    while (si < spots.length) {
      const r = await c.build(C2S.buildPlace, { kind: 'holiday_tree', variant: 'warm', rot: 0, level: 0, ...spots[si++] });
      if (r?.ok) return r;
      if (r?.reason === 'rate_limited') {
        si--;
        await sleep(1000);
      }
    }
    throw new Error('no spot for a tree');
  };
  await placeTree(oc);
  await placeTree(oc);
  const pc = await join(plain);
  let crate = null;
  for (const s of [{ x: -10, z: 12 }, { x: -9, z: 13 }, { x: -11, z: 14 }, { x: -14, z: 12 }]) {
    crate = await pc.build(C2S.buildPlace, { kind: 'crate', variant: 'oak', rot: 0, level: 0, ...s });
    if (crate?.ok) break;
    await sleep(600);
  }
  const before = await piecesByOwner();
  const ec = await join(empty);
  const r1 = await ec.build(C2S.buildTakeDownSeasonal, {});
  probe('TD-1 guest with no pieces', r1?.ok === true && r1.removed === 0, JSON.stringify(r1));
  await sleep(600);
  const r2 = await pc.build(C2S.buildTakeDownSeasonal, {});
  probe('TD-2 profile with only a non-festive piece', r2?.ok === true && r2.removed === 0 && crate?.ok, `crate placed ${crate?.ok}; take-down ${JSON.stringify(r2)}`);

  // Junk payloads from the empty guest (raw sends: the helper's reqId would be overwritten).
  const junk = [[1, 2, 3], 'take it down', { reqId: 1e308 }, { reqId: 'x'.repeat(5000) }, { reqId: 7, ids: ['anything'], ownerId: owner.id, all: true }, null, { reqId: -1, __proto__: { x: 1 } }];
  const n0 = ec.got.filter((g) => g.type === S2C.buildResult).length;
  for (const j of junk) {
    ec.room.send(C2S.buildTakeDownSeasonal, j);
    await sleep(700);
  }
  await sleep(800);
  const answers = ec.got.filter((g) => g.type === S2C.buildResult).slice(n0).map((g) => g.m);
  const after1 = await piecesByOwner();
  probe(
    'TD-3 junk payloads (array, string, null, reqId 1e308 / 5000-char string / -1, extra keys naming another owner)',
    JSON.stringify(after1) === JSON.stringify(before) && answers.every((a) => a.ok === true ? a.removed === 0 : a.reason === 'rate_limited'),
    `${answers.length} answers ${JSON.stringify(answers.map((a) => (a.ok ? `ok:${a.removed}:${typeof a.reqId}${a.reqId === 0 ? '0' : ''}` : a.reason)))}; pieces unchanged ${JSON.stringify(after1) === JSON.stringify(before)}`,
  );

  // A burst of 30 from a fresh profile owning one tree: rate-limited after the build bucket, its tree removed
  // once, nothing of anyone else's changes; refusals counted towards the auto-mute (noteRateLimited).
  const burster = await guest('Burster');
  const bc = await join(burster);
  await sleep(4500); // refill this profile's build bucket is per profile: fresh anyway
  await placeTree(bc);
  await sleep(4500);
  const mine = (await piecesByOwner())[burster.id] ?? [];
  const removedSeen = [];
  bc.room.onMessage(S2C.buildRemoved, (m) => removedSeen.push(...(m.ids ?? [])));
  const nb = bc.got.length;
  for (let i = 0; i < 30; i++) bc.room.send(C2S.buildTakeDownSeasonal, { reqId: 5000 + i });
  await sleep(3000);
  const ans = bc.got.slice(nb).filter((g) => g.type === S2C.buildResult).map((g) => g.m);
  const okN = ans.filter((a) => a.ok).length;
  const removedTotal = ans.filter((a) => a.ok).reduce((n, a) => n + a.removed, 0);
  const rl = ans.filter((a) => !a.ok && a.reason === 'rate_limited').length;
  const after2 = await piecesByOwner();
  const othersSame = [owner.id, plain.id].every((id) => JSON.stringify(after2[id] ?? []) === JSON.stringify(before[id] ?? []));
  probe('TD-4 burst of 30', okN === CONFIG.rateLimits.build.capacity && rl === 30 - okN && removedTotal === 1 && mine.length === 1 && !(after2[burster.id] ?? []).length && othersSame, `${okN} answered ok (removed ${removedTotal} of its ${mine.length} tree), ${rl} rate_limited; others' pieces unchanged ${othersSame}`);
  await sleep(1500);
  const sanctions = (await admin('/api/admin/sanctions')).body?.sanctions ?? [];
  const muted = sanctions.filter((s) => s.profileId === burster.id && s.kind === 'chat_mute');
  const notice = bc.got.find((g) => g.type === S2C.notice && /too quickly/i.test(g.m?.text ?? ''));
  probe('TD-5 refused take-downs count towards the auto-mute (noteRateLimited)', muted.length === 1 && /build_take_down_seasonal/.test(muted[0].reason) && !!notice, `sanctions for the burster: ${JSON.stringify(muted.map((s) => ({ kind: s.kind, reason: s.reason, createdBy: s.createdBy })))}; notice "${notice?.m?.text ?? 'none'}"`);

  // Before join: a socket that has not finished joining. The SDK joins first, so send on a room whose player
  // has left the state (leave then send on the closed connection) as the closest wire-level case.
  const late = await guest('Late');
  const lc = await join(late);
  await placeTree(lc).catch(() => undefined);
  const lateBefore = (await piecesByOwner())[late.id] ?? [];
  await lc.leave();
  try {
    lc.room.send(C2S.buildTakeDownSeasonal, { reqId: 1 });
  } catch {
    /* closed */
  }
  await sleep(800);
  const lateAfter = (await piecesByOwner())[late.id] ?? [];
  probe('TD-6 a take-down sent after leaving (not joined) is ignored', JSON.stringify(lateBefore) === JSON.stringify(lateAfter) && lateBefore.length === 1, `pieces before ${lateBefore.length}, after ${lateAfter.length} (the before-join path is checked by server/test/takeDown.test.ts)`);
  for (const c of [oc, pc, ec, bc]) await c.leave();
}

// ---------------------------------------------------------------------------------------------------------
// VR: /api/health, BUILD_ID validation, no automatic reload
// ---------------------------------------------------------------------------------------------------------
async function vrProbes() {
  const fileId = readFileSync(path.join(ROOT, 'client', 'dist', 'build-id.txt'), 'utf8').trim();
  await startMain();
  const h = await rest('/api/health');
  const keys = Object.keys(h.body ?? {}).sort();
  probe('VR-1 /api/health keys', JSON.stringify(keys) === JSON.stringify(['buildId', 'ok', 'players', 'rooms', 'serverTime', 'uptimeSeconds', 'version']) && h.body.buildId === fileId, `${JSON.stringify(h.body)} (build-id.txt ${fileId})`);
  const bad = ['../etc', 'a b', 'x'.repeat(200), 'ok;rm', ''];
  const seen = [];
  for (const id of bad) {
    await startMain({ BUILD_ID: id });
    seen.push(`${JSON.stringify(id.length > 20 ? `${id.slice(0, 6)}…(${id.length})` : id)} → ${(await rest('/api/health')).body.buildId}`);
  }
  probe('VR-2 a BUILD_ID with ../, a space, 200 chars, ; or empty is ignored', seen.every((s) => s.endsWith(`→ ${fileId}`)), seen.join('; '));

  // A page through a mismatching restart: the pill, and no reload by itself for 2 minutes.
  const dir = tempDir('elsewhere-qa09-vr-');
  dataDirs.push(dir);
  await startMain({}, dir);
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, suite: 'qa-probes-09' });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    let navs = 0;
    page.on('framenavigated', (f) => {
      if (f === page.mainFrame()) navs++;
    });
    await page.goto(`${base}/?autojoin=1&gfx=test`);
    await page.waitForFunction(() => window.__ELSEWHERE__?.snapshot()?.connection === 'connected', null, { timeout: 120_000 });
    const navs0 = navs;
    await startMain({ BUILD_ID: 'qa-other' }, dir);
    await page.waitForFunction(() => window.__ELSEWHERE__?.snapshot()?.update?.pill === true, null, { timeout: 90_000 });
    const t0 = Date.now();
    while (Date.now() - t0 < 120_000) await sleep(5000);
    const u = await page.evaluate(() => window.__ELSEWHERE__.snapshot().update);
    const pill = await page.locator('[data-testid=update-pill]').count();
    probe('VR-3 a mismatching restart: the pill shows, and the page does not reload by itself in 2 min', navs === navs0 && u.pill === true && pill === 1, `main-frame navigations after joining: ${navs - navs0}; update ${JSON.stringify(u)}; pill on screen ${pill}`);
  } finally {
    await browser.close();
  }
}

// ---------------------------------------------------------------------------------------------------------
// DW: admin disk / backup routes, restore, memory guard, prune env
// ---------------------------------------------------------------------------------------------------------
async function dwProbes() {
  // Without ADMIN_TOKEN: both routes 404 like an unknown route.
  await startMain({ ADMIN_TOKEN: '' });
  const unknown = await rest('/api/admin/nope');
  const nt = [await rest('/api/admin/disk'), await rest('/api/admin/backup')];
  probe('DW-1 no ADMIN_TOKEN configured: both routes 404 as an unknown route', nt.every((r) => r.status === 404 && r.text === unknown.text), nt.map((r) => `${r.status} ${r.text.slice(0, 60)}`).join(' | '));

  const dir = tempDir('elsewhere-qa09-dw-');
  dataDirs.push(dir);
  await startMain({ PRUNE_TRIVIA_DAYS: 'abc' }, dir);
  const warnAbc = main.logs().filter((l) => /PRUNE_TRIVIA_DAYS/.test(l));
  const codes = [];
  for (const p of ['/api/admin/disk', '/api/admin/backup']) {
    codes.push(`${p} none ${(await rest(p)).status}`);
    codes.push(`${p} wrong ${(await rest(p, { token: 'wrong-token' })).status}`);
    codes.push(`${p} near-miss ${(await rest(p, { token: ADMIN_TOKEN.slice(0, -1) + 'x' })).status}`);
  }
  const bodies401 = (await rest('/api/admin/backup', { token: 'nope' })).text;
  probe('DW-2 both routes with no / a wrong / a near-miss token', codes.every((c) => c.endsWith(' 401')) && !bodies401.includes(ADMIN_TOKEN), `${codes.join('; ')}; body ${bodies401.slice(0, 80)}`);

  // Seed something to back up.
  const g = await guest('Seeder');
  const c = await join(g);
  let placed = 0;
  const seedReasons = [];
  for (const s of [{ x: -10, z: 12 }, { x: -9, z: 13.5 }, { x: -11, z: 14 }, { x: -14, z: 12 }, { x: -12.5, z: 10 }, { x: -16, z: 8 }]) {
    const r = await c.build(C2S.buildPlace, { kind: 'crate', variant: 'oak', rot: 0, level: 0, ...s });
    if (r?.ok) placed++;
    else seedReasons.push(r?.reason ?? 'no answer');
    await sleep(600);
  }
  await c.leave();
  const ids0 = (await piecesByOwner())[g.id] ?? [];
  if (!placed) console.log(`[dw] seeding placed nothing: ${seedReasons.join(', ')}`);

  // The token over the rest limit (30, 5/s): a burst of 45 disk reports from one address.
  const burst = [];
  await Promise.all(Array.from({ length: 45 }, async () => burst.push((await rest('/api/admin/disk', { token: ADMIN_TOKEN, headers: { 'fly-client-ip': '198.51.100.99' } })).status)));
  const tally = burst.reduce((m, s) => ((m[s] = (m[s] ?? 0) + 1), m), {});
  probe('DW-3 the token over the rest limit (45 disk reports at once, one address)', (tally[200] ?? 0) <= 1 && (tally[429] ?? 0) === 45 - (tally[200] ?? 0), `${JSON.stringify(tally)} (200 at most once: its own 1 per 10 s)`);
  await sleep(11_000);

  // Two concurrent backups: one 200, one 409; then one more within 10 min: 429.
  const [b1, b2] = await Promise.all([admin('/api/admin/backup', { binary: true, headers: { 'fly-client-ip': '198.51.100.20' } }), (async () => {
    await sleep(30);
    return admin('/api/admin/backup', { headers: { 'fly-client-ip': '198.51.100.21' } });
  })()]);
  const ok = [b1, b2].find((r) => r.status === 200);
  const other = [b1, b2].find((r) => r !== ok);
  probe('DW-4 two concurrent backups', !!ok && other?.status === 409, `${b1.status} / ${b2.status} ${other?.text?.slice(0, 90) ?? ''}`);
  await sleep(60_000);
  const b3 = await admin('/api/admin/backup', { headers: { 'fly-client-ip': '198.51.100.22' } });
  probe('DW-5 a backup 1 min after the last', b3.status === 429 && !!b3.headers.get('retry-after'), `${b3.status} Retry-After ${b3.headers.get('retry-after')} "${b3.text.slice(0, 100)}"`);

  // The file holds no secret (they are env, not in the DB).
  let secretHits = 'no backup';
  let restoreOk = false;
  let restoreDetail = '';
  if (ok?.buf) {
    const tar = gunzipSync(ok.buf).toString('latin1');
    secretHits = `ADMIN_TOKEN ${tar.includes(ADMIN_TOKEN)}, SESSION_SECRET ${tar.includes(SECRET)}, size ${(ok.buf.length / 1024).toFixed(0)} KB gz`;
    const work = tempDir('elsewhere-qa09-restore-');
    dataDirs.push(work);
    const file = path.join(work, 'world.tar.gz');
    writeFileSync(file, ok.buf);
    const target = path.join(work, 'restored');
    try {
      const outR = execFileSync('node', [path.join(ROOT, 'scripts', 'restore-backup.mjs'), file, target], { encoding: 'utf8' });
      // Refuses a non-empty target.
      let refused = '';
      try {
        execFileSync('node', [path.join(ROOT, 'scripts', 'restore-backup.mjs'), file, target], { encoding: 'utf8', stdio: 'pipe' });
        refused = 'NOT refused';
      } catch (e) {
        refused = `refused: ${String(e.stderr).trim().slice(0, 80)}`;
      }
      await startMain({}, target);
      const ids1 = (await piecesByOwner())[g.id] ?? [];
      restoreOk = placed > 0 && ids1.length === placed &&JSON.stringify(ids1) === JSON.stringify(ids0) && refused.startsWith('refused');
      restoreDetail = `${outR.trim().split('\n').pop()}; again into it: ${refused}; booted on it: ${ids1.length}/${placed} pieces, same ids ${JSON.stringify(ids1) === JSON.stringify(ids0)}`;
    } catch (e) {
      restoreDetail = `restore failed: ${String(e?.stderr ?? e).slice(0, 200)}`;
    }
  }
  probe('DW-6 the backup holds no ADMIN_TOKEN / SESSION_SECRET', /ADMIN_TOKEN false, SESSION_SECRET false/.test(secretHits), secretHits);
  probe('DW-7 restore into a fresh dir and boot', restoreOk, restoreDetail);

  // BACKUP_MAX_MB=1: refused with a readable text.
  await startMain({ BACKUP_MAX_MB: '1' }, dir);
  const big = await admin('/api/admin/backup');
  probe('DW-8 BACKUP_MAX_MB=1', big.status === 413 && /BACKUP_MAX_MB/.test(big.text), `${big.status} "${(big.body?.message ?? big.text).slice(0, 160)}"`);

  // The memory guard, live: a preload that holds ~820 MB of touched memory in the server process.
  const pre = path.join(tempDir('elsewhere-qa09-pre-'), 'fill.cjs');
  dataDirs.push(path.dirname(pre));
  writeFileSync(pre, "globalThis.__qaFill = Buffer.alloc(820 * 1024 * 1024, 1);\n");
  // Cycle 10 (Brief MM): the guard scales with the machine (refuses when RSS + 2 x the directory > 0.85 x the machine's
  // memory, the machine read from the cgroup / os or MEMORY_LIMIT_MB). On this 16 GB QA machine an 850 MB RSS fits,
  // so the probe names the production machine (1 GB) the old fixed 850 MB guard stood for.
  await startMain({ NODE_OPTIONS: `--require ${pre}`, MEMORY_LIMIT_MB: '1024' }, dir);
  const mem = await admin('/api/admin/backup', { binary: true });
  const memText = mem.buf ? mem.buf.toString('utf8', 0, 400) : mem.text;
  probe('DW-9 the memory guard (server RSS held near 850 MB by a preload, MEMORY_LIMIT_MB=1024)', mem.status === 413 && /memory/i.test(memText), `${mem.status} "${mem.status === 200 ? `(a ${mem.buf?.length ?? '?'}-byte backup)` : memText.slice(0, 200)}"`);

  // PRUNE_TRIVIA_DAYS 0 / -3 / abc: off, one warning each.
  const warns = [`abc: ${warnAbc.length} warning(s)`];
  let allOne = warnAbc.length === 1;
  for (const v of ['0', '-3']) {
    await startMain({ PRUNE_TRIVIA_DAYS: v }, dir);
    const w = main.logs().filter((l) => /PRUNE_TRIVIA_DAYS/.test(l));
    warns.push(`${v}: ${w.length} warning(s)`);
    if (w.length !== 1) allOne = false;
  }
  await sleep(10_500);
  const dry = await admin('/api/admin/disk?prune=dry');
  probe('DW-10 PRUNE_TRIVIA_DAYS=0, -3, abc: off, one warning', allOne && dry.status === 200, `${warns.join('; ')}; last warning "${warnAbc[0]?.slice(0, 120)}"; prune dry run ${JSON.stringify(dry.body?.prune ?? dry.text).slice(0, 160)}`);
}

// ---------------------------------------------------------------------------------------------------------
// TW / RA: the admin weather body
// ---------------------------------------------------------------------------------------------------------
async function wxProbes() {
  await startMain({ WEATHER_ENABLED: '1', SEASON_PHASE_FORCE: '' });
  const post = (body) => admin('/api/admin/weather', { method: 'POST', body });
  const m = await post({ phase: 'monsoon' });
  const n = await post({ phase: 7 });
  probe('WX-1 phase monsoon / 7', m.status === 400 && n.status === 400, `${m.status} "${m.body?.message}" / ${n.status}`);
  const r2 = await post({ weather: 'rain:2' });
  probe('WX-2 weather rain:2 clamped', r2.status === 200 && r2.body.payload.kind === 'rain' && r2.body.payload.intensity === 1 && r2.body.payload.wetness === 1, `${r2.status} kind ${r2.body?.payload?.kind} intensity ${r2.body?.payload?.intensity} wetness ${r2.body?.payload?.wetness}`);
  const ph = await post({ phase: 'early_spring' });
  const reset = await post({ reset: true });
  probe('WX-3 {reset:true} clears the phase too', ph.body?.admin?.phase === 'early_spring' && reset.status === 200 && !reset.body.admin.phase && reset.body.admin.weather === null, `before reset admin ${JSON.stringify(ph.body?.admin)}; after ${JSON.stringify(reset.body?.admin)}; payload phase ${reset.body?.payload?.phase}`);
  await startMain({ WEATHER_ENABLED: '1', RAIN_ENABLED: '0' });
  const off = await post({ weather: 'rain' });
  const off2 = await post({ weather: 'rain:0.5' });
  const st = (await admin('/api/admin/weather')).body;
  probe('WX-4 weather rain with RAIN_ENABLED=0', off.status === 400 && off2.status === 400 && st.payload.kind !== 'rain' && (st.payload.wetness ?? 0) === 0, `${off.status} "${off.body?.message}"; ${off2.status}; payload kind ${st.payload.kind} wetness ${st.payload.wetness}`);
  await startMain({ WEATHER_ENABLED: '1', RAIN_ENABLED: '0', WEATHER_FORCE: 'rain:0.8' });
  const envForce = main.logs().filter((l) => /WEATHER_FORCE/.test(l));
  const st2 = (await admin('/api/admin/weather')).body;
  probe('WX-5 WEATHER_FORCE=rain:0.8 with RAIN_ENABLED=0', envForce.length === 1 && st2.payload.kind !== 'rain', `${envForce.join(' / ')}; payload ${st2.payload.kind}`);
}

// ---------------------------------------------------------------------------------------------------------
// PR: the precip field on phone readings
// ---------------------------------------------------------------------------------------------------------
const READING = { v: 1, fps: 55, p50Ms: 16.7, p95Ms: 25, frames: 300, calls: 120, triangles: 90000, tier: 'phone', tierReason: 'auto', quality: 'low', dpr: 1.5, deviceDpr: 2.6, canvasW: 600, canvasH: 1300, viewW: 390, viewH: 840, device: 'phone', browser: 'chrome', browserMajor: 131, webgl: 2, msaa: false, shadowMap: 0 };
async function prProbes() {
  await startMain();
  await admin('/api/admin/perf', { method: 'DELETE' });
  const post = (token, body) => rest('/api/perf-reading', { method: 'POST', token, body, headers: { 'fly-client-ip': freshAddr() } });
  const cases = [['hail', 'hail'], ['1', 1], ['rain', 'rain'], ['10 KB', 'r'.repeat(10 * 1024)], ['object', { rain: true }]];
  const out = [];
  for (const [label, v] of cases) {
    const g = await guest(`P ${label}`);
    const r = await post(g.token, { ...READING, precip: v });
    out.push({ label, status: r.status });
  }
  const rows = (await admin('/api/admin/perf?limit=2000')).body;
  const list = rows.readings ?? rows.items ?? [];
  const precips = list.map((x) => x.precip ?? '(absent)');
  const st = Object.fromEntries(out.map((o) => [o.label, o.status]));
  // Compare with a junk field the readings already treat (gpu 10 KB: 413 for the body size).
  const g2 = await guest('Gpu');
  const gpu = await post(g2.token, { ...READING, gpu: 'g'.repeat(10 * 1024) });
  probe(
    'PR-1 precip hail / 1 / object dropped (reading kept), rain kept, 10 KB refused like any 10 KB field',
    st.hail === 200 && st['1'] === 200 && st.object === 200 && st.rain === 200 && st['10 KB'] === gpu.status && list.length === 4 && precips.filter((p) => p === 'rain').length === 1 && precips.filter((p) => p === '(absent)').length === 3,
    `statuses ${JSON.stringify(st)} (gpu 10 KB → ${gpu.status}); stored ${list.length}: precip ${JSON.stringify(precips)}; summary ${JSON.stringify((rows.summary ?? rows.medians ?? []).map?.((s) => `${s.device}|${s.tier}|${s.precip}:${s.count}`) ?? '')}`,
  );
}

// ---------------------------------------------------------------------------------------------------------
// WET: a wetness change reaches a connected client without a reconnect (model on, spring, short look)
// ---------------------------------------------------------------------------------------------------------
async function wetProbes() {
  // A seed whose spring weather is raining now with the slot lasting > 12 min and wetness in 0.1..0.8, so the
  // wetness climbs by steps while kind and intensity stay put.
  // Slots are aligned on the clock for every seed, so wait for a fresh slot when less than 8 min of this one is left.
  const slotMs = CONFIG.weather.slotMinutes * 60_000;
  const left = slotMs - (Date.now() % slotMs);
  if (left < 8 * 60_000) {
    console.log(`[wet] ${(left / 60_000).toFixed(1)} min left in this weather slot: waiting for the next one`);
    await sleep(left + 20_000);
  }
  const t = Date.now() + 30_000;
  let seed = null;
  for (let i = 0; i < 5000 && !seed; i++) {
    const s = `qa09-${i}`;
    const p = { seed: s, slotMs, slotsPerFront: CONFIG.weather.slotsPerFront, rain: true, seasonOf: () => 'spring', showers: true };
    const w = weatherAt(t, p);
    const wet = wetnessAt(t, p);
    if (w.kind === 'rain' && w.slotEnd - t > 7 * 60_000 && wet > 0.1 && wet < 0.75 && w.intensity > 0.3) seed = { s, w, wet };
  }
  if (!seed) return probe('WET-1 wetness reaches a connected client', false, 'no seed found');
  await startMain({ WEATHER_ENABLED: '1', SEASON_FORCE: 'spring', SEASON_PHASE_FORCE: '', WEATHER_SEED: seed.s });
  const g = await guest('Wetwatch');
  const c = await join(g);
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, suite: 'qa-probes-09' });
  try {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    await page.goto(`${base}/?autojoin=1&gfx=test`);
    await page.waitForFunction(() => window.__ELSEWHERE__?.snapshot()?.weather?.payload, null, { timeout: 120_000 });
    const s0 = await page.evaluate(() => ({ sid: window.__ELSEWHERE__.snapshot().sessionId, w: window.__ELSEWHERE__.snapshot().weather.payload, rejoins: window.__ELSEWHERE__.snapshot().net?.rejoins }));
    const w0 = s0.w.wetness;
    const t0 = Date.now();
    let s1 = s0;
    while (Date.now() - t0 < 10 * 60_000 && Date.now() < seed.w.slotEnd - 15_000) {
      await sleep(5000);
      s1 = await page.evaluate(() => ({ sid: window.__ELSEWHERE__.snapshot().sessionId, w: window.__ELSEWHERE__.snapshot().weather.payload, rejoins: window.__ELSEWHERE__.snapshot().net?.rejoins }));
      if (s1.w.wetness !== w0) break;
    }
    const proto = c.got.filter((x) => x.type === S2C.weather).map((x) => x.m);
    const pw = proto.map((m) => `${m.kind}:${m.intensity} wet ${m.wetness}`);
    const sameOtherwise = s1.w.kind === s0.w.kind && s1.w.intensity === s0.w.intensity && s1.w.phase === s0.w.phase && s1.w.snowCover === s0.w.snowCover;
    probe(
      'WET-1 a wetness-only change reaches already-connected clients without a reconnect',
      s1.w.wetness !== w0 && s1.sid === s0.sid && sameOtherwise && proto.length >= 2 && proto[proto.length - 1].wetness !== proto[0].wetness,
      `seed ${seed.s} (rain ${seed.w.intensity.toFixed(2)}, model wetness ${seed.wet.toFixed(3)}); page wetness ${w0} → ${s1.w.wetness} after ${((Date.now() - t0) / 1000).toFixed(0)} s, same session ${s1.sid === s0.sid}, rejoins ${s1.rejoins}, kind/intensity/phase/cover unchanged ${sameOtherwise}; protocol client got ${pw.join(' → ')}`,
    );
  } finally {
    await browser.close();
    await c.leave();
  }
}

// ---------------------------------------------------------------------------------------------------------
// MO (cycle 09 QA fix): the moderator's own flood does not mute them; a non-moderator's still does
// ---------------------------------------------------------------------------------------------------------
async function moProbes() {
  const dir = tempDir('elsewhere-qa09-mo-');
  dataDirs.push(dir);
  await startMain({}, dir);
  const mod = await registered('Owner');
  const reg = await registered('Plainreg');
  await startMain({ MODERATOR_PROFILES: mod.id }, dir);
  const flood = async (who) => {
    const c = await join(who);
    const res = [];
    for (let i = 0; i < 30; i++) {
      const n = c.got.length;
      c.room.send(C2S.mod, { action: 'listReports' });
      const t0 = Date.now();
      let r = null;
      while (!r && Date.now() - t0 < 3000) {
        r = c.got.slice(n).find((g) => g.type === S2C.modResult)?.m;
        await sleep(15);
      }
      res.push(r ? (r.ok ? 'ok' : r.reason) : 'none');
    }
    await sleep(1500);
    const chat = c.got.find((g) => g.type === S2C.notice && g.m?.code === 'chat_muted');
    await c.leave();
    return { res, chat };
  };
  const a = await flood(mod);
  const b = await flood(reg);
  const sanctions = (await admin('/api/admin/sanctions')).body?.sanctions ?? [];
  const mutedMod = sanctions.filter((s) => s.profileId === mod.id);
  const mutedReg = sanctions.filter((s) => s.profileId === reg.id && s.kind === 'chat_mute');
  const okA = a.res.filter((x) => x === 'ok').length;
  probe('MO-9 the moderator floods 30 mod actions: refused after the bucket, not muted', okA === CONFIG.rateLimits.mod.capacity && a.res.slice(okA).every((x) => x === 'rate_limited') && !mutedMod.length && !a.chat, `${okA} ok, ${30 - okA} rate_limited; sanctions on the moderator ${mutedMod.length}; mute notice ${a.chat ? 'yes' : 'no'}`);
  probe('MO-10 a registered non-moderator floods 30: refused, and auto-muted as before', b.res.every((x) => x === 'not_moderator' || x === 'rate_limited') && mutedReg.length === 1 && !!b.chat, `${b.res.filter((x) => x === 'not_moderator').length} not_moderator, ${b.res.filter((x) => x === 'rate_limited').length} rate_limited; mutes ${JSON.stringify(mutedReg.map((s) => s.reason))}`);
}

let failed = false;
try {
  if (want('td')) await tdProbes();
  if (want('wx')) await wxProbes();
  if (want('pr')) await prProbes();
  if (want('mo')) await moProbes();
  if (want('dw')) await dwProbes();
  if (want('vr')) await vrProbes();
  if (want('wet')) await wetProbes();
} catch (err) {
  console.error('[qa-probes-09] aborted:', err);
  failed = true;
} finally {
  if (main) await main.stop();
}
const bad = results.filter((r) => !r.ok);
console.log(`\n[qa-probes-09] ${results.length - bad.length}/${results.length} probes held${bad.length ? `; FAILED: ${bad.map((r) => r.id).join(' | ')}` : ''}`);
process.exit(failed || bad.length ? 1 : 0);
