/**
 * Brief DW: the scripted backup-and-restore check (`npm run check:restore`; not part of e2e:all).
 *
 *   npm run build && npm run check:restore
 *
 * 1. Starts a production server (port $RESTORE_PORT, default 2722) on a fresh temp DATA_DIR (migrations run),
 *    stops it, and in this script's own seeding step fills `world_events` to about $RESTORE_SEED_MB (200) MB
 *    on disk through SQL (PGlite opened directly on the stopped server's data directory).
 * 2. Starts it again and seeds through the REAL paths with protocol clients: A places 200 pieces, B builds
 *    a hut and makes it their home, B posts A a letter (the player-card route).
 * 3. Downloads GET /api/admin/backup (the admin token; without it: 401), while sampling the server's RSS
 *    (/proc/<pid>/status, every 20 ms) and timing /api/health every 100 ms (how long the game process
 *    stalls). Peak RSS must stay under $RESTORE_MAX_RSS_MB (800).
 * 4. Unpacks the .tar.gz into a FRESH DATA_DIR and starts a second server on it (same SESSION_SECRET): the
 *    same pieces (ids, kinds, positions, owners), the home, the letter, every table's row count, and A's
 *    session token all work there.
 * 5. Twice: the restored server's own backup is restored into a third server and compared with the original.
 *
 * Prints one JSON line per round and exits non-zero on any failure. Test tooling only.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { Client } from '@colyseus/sdk';
import { CONFIG, PIECES, PieceIndex, ROOM_NAME, WORLD_BOUNDS, natureBlocking, validatePlacement } from '@elsewhere/shared';
import { builderClient } from './lib/seed.mjs';
import { createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const PORT = Number(process.env.RESTORE_PORT ?? 2722);
const SEED_MB = Number(process.env.RESTORE_SEED_MB ?? 200);
const MAX_RSS_MB = Number(process.env.RESTORE_MAX_RSS_MB ?? 800);
const PIECE_COUNT = 200;
const ADMIN_TOKEN = `restore-admin-${randomBytes(12).toString('hex')}`;
const SESSION_SECRET = randomBytes(32).toString('hex');
const env = {
  ADMIN_TOKEN,
  SESSION_SECRET,
  BUILD_RANGE: '400',
  BUILD_RATE_CAPACITY: '1000',
  BUILD_RATE_PER_SECOND: '1000',
  BUILD_CLEAR_DAILY: '100',
  ...(process.env.RESTORE_CLIENT_DIST ? { CLIENT_DIST: path.resolve(process.env.RESTORE_CLIENT_DIST) } : {}),
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log('[restore]', ...a);
const MB = 1024 * 1024;
const failures = [];
function check(cond, msg) {
  if (!cond) {
    failures.push(msg);
    throw new Error(msg);
  }
}

function dirBytes(dir) {
  let n = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) n += dirBytes(p);
    else if (e.isFile()) n += statSync(p).size;
  }
  return n;
}

const admin = (base, p, init = {}) => fetch(base + p, { ...init, headers: { authorization: `Bearer ${ADMIN_TOKEN}`, ...(init.headers ?? {}) } });
const adminJson = async (base, p) => {
  const r = await admin(base, p);
  check(r.ok, `${p}: HTTP ${r.status}`);
  return r.json();
};
const guest = async (base, name) => (await (await fetch(`${base}/api/session/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) })).json());

// ---------------------------------------------------------------------------
// Step 1: trivia to ~SEED_MB through SQL, with the server stopped.
// ---------------------------------------------------------------------------
async function seedEvents(dataDir) {
  const { PGlite } = await import('@electric-sql/pglite');
  const pg = await PGlite.create(path.join(dataDir, 'pglite'));
  const t0 = Date.now();
  // 25 different md5s per row (~800 hex chars): realistic for gzip (about 2:1), no TOAST compression.
  const pad = Array.from({ length: 25 }, (_, j) => `md5((i * 25 + ${j})::text)`).join(' || ');
  let chunk = 0;
  const target = SEED_MB * MB;
  while (dirBytes(path.join(dataDir, 'pglite')) < target) {
    const from = chunk * 20_000 + 1;
    await pg.query(
      `INSERT INTO world_events (id, ts, kind, actors, data, significance)
       SELECT 'seed-' || lpad(i::text, 8, '0'), $1::bigint - i, 'bell_rung', '[]'::jsonb, jsonb_build_object('pad', ${pad}), 0
         FROM generate_series($2::int, $3::int) AS i`,
      [Date.now() - 60 * 86_400_000, from, from + 19_999],
    );
    chunk++;
    if (chunk > 400) throw new Error('seeding did not reach the target size');
  }
  await pg.exec('CHECKPOINT');
  const rows = Number((await pg.query('SELECT COUNT(*)::int AS n FROM world_events')).rows[0].n);
  await pg.close();
  return { rows, bytes: dirBytes(path.join(dataDir, 'pglite')), ms: Date.now() - t0 };
}

// ---------------------------------------------------------------------------
// Step 2: pieces, a home and a letter through the real paths.
// ---------------------------------------------------------------------------
const V = (k) => PIECES[k].variants.find((v) => !v.unlockedBy).id;
const HOME = [
  { kind: 'wall', x: -24, z: 17, rot: 0 },
  { kind: 'wall', x: -22, z: 17, rot: 0 },
  { kind: 'wall', x: -25, z: 18, rot: 1 },
  { kind: 'wall', x: -25, z: 20, rot: 1 },
  { kind: 'wall', x: -21, z: 18, rot: 1 },
  { kind: 'wall', x: -21, z: 20, rot: 1 },
  { kind: 'doorway', x: -24, z: 21, rot: 0 },
  { kind: 'wall_window', x: -22, z: 21, rot: 0 },
  { kind: 'house_roof', x: -23, z: 19, rot: 0, level: 1, params: { w: 4, d: 4, style: 'gable', pitch: 1 } },
].map((p) => ({ level: 0, ...p, variant: V(p.kind) }));
const HOME_RECT = { minX: -25.6, maxX: -20.4, minZ: 16.4, maxZ: 21.6 };

/** Candidate floor tiles on free land (the shared rulebook), away from the home. */
function floorCandidates() {
  const ix = new PieceIndex();
  let n = 0;
  for (const p of HOME) ix.add({ id: `h${n++}`, kind: p.kind, x: p.x, z: p.z, rot: p.rot, level: p.level, y: 0, ownerId: 'B' });
  const out = [];
  for (let z = Math.ceil(WORLD_BOUNDS.minZ / 2) * 2; z < WORLD_BOUNDS.maxZ; z += 2) {
    for (let x = Math.ceil(WORLD_BOUNDS.minX / 2) * 2; x < WORLD_BOUNDS.maxX; x += 2) {
      if (x > HOME_RECT.minX - 4 && x < HOME_RECT.maxX + 4 && z > HOME_RECT.minZ - 4 && z < HOME_RECT.maxZ + 4) continue;
      const req = { kind: 'floor', variant: V('floor'), x, z, rot: 0, level: 0 };
      const v = validatePlacement(req, { index: ix, builderId: 'A', builderPos: null, players: [] });
      if (!v.ok) continue;
      ix.add({ id: `f${n++}`, kind: 'floor', x, z, rot: 0, level: 0, y: v.y, ownerId: 'A' });
      out.push(req);
    }
  }
  return out;
}

async function seedWorld(base) {
  const a = await guest(base, 'Ash');
  const b = await guest(base, 'Bea');
  // A: 200 pieces.
  const sa = await builderClient(base, { token: a.token });
  const placed = [];
  try {
    for (const req of floorCandidates()) {
      if (placed.length >= PIECE_COUNT) break;
      const r = await sa.place(req);
      if (r.ok) placed.push(r.pieceId);
    }
  } finally {
    await sa.leave();
  }
  check(placed.length === PIECE_COUNT, `placed ${placed.length} of ${PIECE_COUNT} pieces`);
  // B: a hut, made B's home.
  const sb = await builderClient(base, { token: b.token });
  try {
    const cleared = new Set();
    for (let nb = natureBlocking(HOME_RECT, cleared); nb; nb = natureBlocking(HOME_RECT, cleared)) {
      const r = await sb.clear(nb.id);
      check(r.ok || r.reason === 'already_cleared', `clear ${nb.id}: ${r.reason}`);
      cleared.add(nb.id);
    }
    const ids = [];
    for (const p of HOME) {
      const r = await sb.place(p);
      check(r.ok, `home ${p.kind}@${p.x},${p.z}: ${r.reason} ${r.message ?? ''}`);
      ids.push(r.pieceId);
    }
    const res = new Promise((r) => sb.room.onMessage('home_result', r));
    sb.room.send('home_set', { pieceId: ids[6] });
    const hr = await Promise.race([res, sleep(10_000).then(() => null)]);
    check(hr?.ok, `home_set: ${JSON.stringify(hr)}`);
  } finally {
    await sb.leave();
  }
  // B posts A a letter (both at the spawn: the player-card route).
  const ra = await new Client(base).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token: a.token });
  ra.onMessage('*', () => undefined);
  const rb = await new Client(base).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token: b.token });
  rb.onMessage('*', () => undefined);
  const text = `Restore check letter ${randomBytes(4).toString('hex')}`;
  try {
    await sleep(500);
    const res = new Promise((r) => rb.onMessage('letter_result', (m) => m?.action === 'send' && r(m)));
    rb.send('letter_send', { to: a.profile.profileId, text, via: 'card' });
    const got = await Promise.race([res, sleep(8000).then(() => null)]);
    check(got?.ok, `letter_send: ${JSON.stringify(got)}`);
  } finally {
    await ra.leave().catch(() => undefined);
    await rb.leave().catch(() => undefined);
  }
  return { a, b, text, placed };
}

// ---------------------------------------------------------------------------
// What a server holds (read through admin routes and a protocol client).
// ---------------------------------------------------------------------------
async function homesOf(base, token) {
  const room = await new Client(base).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token });
  try {
    const got = new Promise((r) => room.onMessage('homes', r));
    room.onMessage('*', () => undefined);
    const homes = await Promise.race([got, sleep(10_000).then(() => null)]);
    check(homes, 'no homes message on join (token rejected?)');
    return homes.homes.map((h) => ({ profileId: h.profileId, doorPieceId: h.doorPieceId, ownerName: h.ownerName })).sort((x, y) => x.profileId.localeCompare(y.profileId));
  } finally {
    await room.leave().catch(() => undefined);
  }
}

/** Pieces, A's letters and every table's row count, read through admin routes only (no join, so nothing is written). */
async function snapshot(base, seeded) {
  const pieces = (await adminJson(base, '/api/admin/build/pieces?limit=5000')).pieces
    .map((p) => ({ id: p.id, kind: p.kind, x: p.x, z: p.z, rot: p.rot, level: p.level, ownerId: p.ownerId }))
    .sort((x, y) => x.id.localeCompare(y.id));
  const letters = (await adminJson(base, `/api/admin/letters?profile=${encodeURIComponent(seeded.a.profile.profileId)}`)).letters.map((l) => ({ id: l.id, fromProfileId: l.fromProfileId, text: l.text, ts: l.ts }));
  const disk = await adminJson(base, '/api/admin/disk');
  const rows = Object.fromEntries(disk.tables.map((t) => [t.name, t.rows]));
  return { pieces, letters, rows, dbBytes: disk.database.bytes };
}

function same(label, a, b) {
  const x = JSON.stringify(a);
  const y = JSON.stringify(b);
  check(x === y, `${label} differ after restore:\n  before ${x.slice(0, 400)}\n  after  ${y.slice(0, 400)}`);
}

// ---------------------------------------------------------------------------
// Step 3: the download, measured.
// ---------------------------------------------------------------------------
function rssMb(pid) {
  try {
    const s = readFileSync(`/proc/${pid}/status`, 'utf8');
    const kb = (k) => Number(new RegExp(`^${k}:\\s+(\\d+) kB`, 'm').exec(s)?.[1] ?? 0);
    return { rss: kb('VmRSS') / 1024, hwm: kb('VmHWM') / 1024 };
  } catch {
    return { rss: 0, hwm: 0 };
  }
}

async function download(server, outFile) {
  // Admin-only: no token / a player's token → 401.
  check((await fetch(`${server.url}/api/admin/backup`)).status === 401, 'backup without a token was not 401');
  const pid = server.proc.pid;
  // The same /api/health timing for 5 s with nothing running, for comparison (the machine may be busy).
  let idleMax = 0;
  for (let i = 0; i < 50; i++) {
    const t = performance.now();
    await fetch(`${server.url}/api/health`).then((r) => r.arrayBuffer()).catch(() => undefined);
    idleMax = Math.max(idleMax, performance.now() - t);
    await sleep(100);
  }
  // In-process event-loop delay (the server's own monitor; reset=1 starts a new window), idle then during the backup.
  const loopOf = async () => (await adminJson(server.url, '/api/admin/build/stats?reset=1')).eventLoopDelayMs;
  await loopOf();
  await sleep(3000);
  const idleLoop = await loopOf();
  const before = rssMb(pid);
  let peak = before.rss;
  let sampling = true;
  const sampler = (async () => {
    while (sampling) {
      peak = Math.max(peak, rssMb(pid).rss);
      await sleep(20);
    }
  })();
  let stallMax = 0;
  let pings = 0;
  const pinger = (async () => {
    while (sampling) {
      const t = performance.now();
      await fetch(`${server.url}/api/health`).then((r) => r.arrayBuffer()).catch(() => undefined);
      stallMax = Math.max(stallMax, performance.now() - t);
      pings++;
      await sleep(100);
    }
  })();
  const t0 = performance.now();
  const r = await admin(server.url, '/api/admin/backup');
  const headersMs = performance.now() - t0;
  if (r.status !== 200) check(false, `backup: HTTP ${r.status} ${await r.text().catch(() => '')}`);
  check(r.headers.get('content-type') === 'application/gzip', `backup content-type ${r.headers.get('content-type')}`);
  check(/^attachment; filename="elsewhere-\d{8}-\d{4}\.tar\.gz"$/.test(r.headers.get('content-disposition') ?? ''), `content-disposition ${r.headers.get('content-disposition')}`);
  const buf = Buffer.from(await r.arrayBuffer());
  const totalMs = performance.now() - t0;
  sampling = false;
  await Promise.all([sampler, pinger]);
  const after = rssMb(pid);
  const backupLoop = await loopOf();
  const ms = (x) => Math.round(x * 10) / 10;
  check(buf.length > 0 && buf[0] === 0x1f && buf[1] === 0x8b, 'backup is not a non-empty gzip');
  writeFileSync(outFile, buf);
  return { bytes: buf.length, headersMs: Math.round(headersMs), totalMs: Math.round(totalMs), rssBeforeMb: Math.round(before.rss), rssPeakMb: Math.round(peak), vmHwmMb: Math.round(after.hwm), healthMaxMs: Math.round(stallMax), healthPings: pings, healthIdleMaxMs: Math.round(idleMax), loopIdleMs: { p99: ms(idleLoop.p99), max: ms(idleLoop.max) }, loopDuringBackupMs: { p50: ms(backupLoop.p50), p99: ms(backupLoop.p99), max: ms(backupLoop.max) } };
}

function restoreInto(tarball) {
  const dir = tempDir('elsewhere-restored-');
  mkdirSync(path.join(dir, 'pglite'), { recursive: true });
  execFileSync('tar', ['-xzf', tarball, '-C', path.join(dir, 'pglite')], { stdio: ['ignore', 'ignore', 'pipe'] });
  return dir;
}

// ---------------------------------------------------------------------------
async function main() {
  const t0 = Date.now();
  const dataDir = tempDir('elsewhere-restore-');
  const first = createServer({ port: PORT, env, dataDir, label: 'restore' });
  await first.start();
  await first.stop();
  const seeded0 = await seedEvents(dataDir);
  log(`seeded ${seeded0.rows} world_events by SQL: data dir ${Math.round(seeded0.bytes / MB)} MB in ${seeded0.ms} ms`);
  await first.start();
  const seeded = await seedWorld(first.url);
  log(`seeded through the real paths: ${seeded.placed.length} pieces (A), B's home, a letter to A`);
  // The homes as A's client sees them on join (this join is in the backup: it comes first).
  const homes0 = await homesOf(first.url, seeded.a.token);
  await sleep(500);
  const original = await snapshot(first.url, seeded);
  check(homes0.some((h) => h.profileId === seeded.b.profile.profileId), 'B has no home before the backup');
  check(original.letters.some((l) => l.text === seeded.text), 'A has no letter before the backup');
  check(original.pieces.length === PIECE_COUNT + HOME.length, `pieces before: ${original.pieces.length}`);

  let source = first;
  let pre = original;
  const rounds = [];
  for (let round = 1; round <= 2; round++) {
    const tarball = path.join(tempDir('elsewhere-backup-'), 'backup.tar.gz');
    const m = await download(source, tarball);
    await source.stop();
    const restoredDir = restoreInto(tarball);
    const next = createServer({ port: PORT, env, dataDir: restoredDir, label: `restore-${round}` });
    await next.start();
    // Read before anyone joins the restored server: it must hold exactly what the source held at the backup.
    const post = await snapshot(next.url, seeded);
    same('pieces (ids, kinds, positions, owners)', original.pieces, post.pieces);
    same('letters', original.letters, post.letters);
    same('rows per table', pre.rows, post.rows);
    // A's session token still works there, and B's home is the same.
    const homes = await homesOf(next.url, seeded.a.token);
    same('homes', homes0, homes);
    await sleep(500);
    pre = await snapshot(next.url, seeded);
    const result = { round, ...m, rssLimitMb: MAX_RSS_MB, dbMb: Math.round(post.dbBytes / MB), pieces: post.pieces.length, homes: homes.length, letters: post.letters.length, worldEvents: post.rows.world_events, tables: Object.keys(post.rows).length };
    log(JSON.stringify(result));
    check(m.rssPeakMb < MAX_RSS_MB, `round ${round}: peak RSS ${m.rssPeakMb} MB >= ${MAX_RSS_MB} MB`);
    rounds.push(result);
    source = next;
  }
  await source.stop();
  log(`PASS: 2 rounds of backup → fresh DATA_DIR → second server, identical world (${Math.round((Date.now() - t0) / 1000)} s)`);
  return rounds;
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('[restore] FAIL:', err?.message ?? err);
    if (failures.length > 1) for (const f of failures) console.error('  -', f);
    process.exit(1);
  });
