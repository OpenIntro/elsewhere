#!/usr/bin/env node
/**
 * Brief DW — disk watch, tidy-up and a world backup download: server only (no browser), against the REAL
 * production build.
 *
 *   npm run build && npm run e2e:disk
 *
 * Own production servers (scripts/lib/server.mjs, fresh temp data dirs): the world on $DISK_PORT (2720) with an
 * ADMIN_TOKEN, BUILD_RANGE=400 (protocol clients do not walk) and gatherings open to new profiles; a server without
 * ADMIN_TOKEN, and the restored world, on $DISK_RESTORE_PORT (2721).
 *
 * Named checks (exit 0 only if all pass):
 *  1. Both routes: without ADMIN_TOKEN configured → 404 (the same body as an unknown route); with it, no token /
 *     a wrong token → 401 with only the error body (no attachment, no numbers); with the token the disk line and
 *     its numbers are present
 *  2. A seeded world (pieces placed, a home made, a letter sent, a gathering posted — protocol clients holding
 *     their own guest sessions) is backed up (elsewhere-<date>.tar.gz, gzip, holds neither ADMIN_TOKEN nor
 *     SESSION_SECRET); a second backup within 10 min → 429
 *  3. restore-backup.mjs refuses a non-empty target and restores into a fresh dir; a server started on it
 *     (DISK_RESTORE_PORT) lists the same piece ids (/api/admin/build/pieces), the home (S2C.homes to a new guest),
 *     the letter (/api/admin/letters?profile=) and the gathering (/api/admin/notes?board=gatherings)
 *  4. ?prune=dry answers counts (trivia off, sessions on); a server started with PRUNE_TRIVIA_DAYS=5 on the same
 *     world logs exactly one boot warning (minimum 14), reports trivia off and prunes nothing (same event count)
 *  5. During the backup of check 2: RSS before / peak / after and the longest event-loop stall (the server's own
 *     monitorEventLoopDelay over the dump and the download, from its `[backup] sent` line; also /proc VmRSS and
 *     GET / round trips sampled from here). Fails if the stall exceeds 1 s; the peak RSS growth is reported
 *     against 3 × the dump size (the brief's stop-and-report line) and checked against the backup route's own
 *     memory model (2 × the database directory)
 * After all: every server's log is free of errors.
 *
 * Env: DISK_PORT, DISK_RESTORE_PORT, DISK_VERBOSE=1, E2E_RESULT.
 */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { Client } from '@colyseus/sdk';
import { CONFIG, PIECES, ROOM_NAME, natureBlocking } from '@elsewhere/shared';
import { resultFile } from './lib/report.mjs';
import { builderClient } from './lib/seed.mjs';
import { ROOT, createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const run = promisify(execFile);
const PORT = Number(process.env.DISK_PORT ?? 2720);
const RESTORE_PORT = Number(process.env.DISK_RESTORE_PORT ?? 2721);
const VERBOSE = !!process.env.DISK_VERBOSE;
const ADMIN = `disk-admin-${randomBytes(12).toString('hex')}`;
const SECRET = randomBytes(32).toString('hex');
const DATA_DIR = tempDir('elsewhere-disk-');
const WORK = tempDir('elsewhere-disk-work-');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...x) => console.log('[disk]', ...x);
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

// Set (to empty = unset) so an outer environment never changes what this suite tests.
const baseEnv = {
  SESSION_SECRET: SECRET,
  ADMIN_TOKEN: ADMIN,
  BUILD_RANGE: '400',
  BUILD_RATE_CAPACITY: '1000',
  BUILD_RATE_PER_SECOND: '1000',
  GATHERING_MIN_PROFILE_AGE_MINUTES: '0',
  GATHERING_LEAD_MINUTES: '1',
  GATHERINGS_ENABLED: '1',
  PRUNE_TRIVIA_DAYS: '',
  PRUNE_SESSIONS: '',
  DISK_WARN_PCT: '',
  BACKUP_MAX_MB: '',
};
const serverOpts = (port, env, dataDir, label) => ({ port, env, dataDir, label, verbose: VERBOSE, logPrefix: `[disk] ${label}: ` });

const results = [];
const out = resultFile('disk');
const allLogs = [];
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
async function stopKeep(h) {
  await h.stop();
  allLogs.push(...h.logs().map((l) => `${h.port}: ${l}`));
}

async function req(base, p, { token, headers = {}, method = 'GET', body } = {}) {
  const r = await fetch(base + p, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const buf = Buffer.from(await r.arrayBuffer());
  let json = null;
  try {
    json = JSON.parse(buf.toString('utf8'));
  } catch {
    /* binary */
  }
  return { status: r.status, headers: r.headers, buf, json };
}
const admin = async (base, p) => {
  const r = await req(base, p, { token: ADMIN });
  assert(r.status === 200, `admin GET ${p}: ${r.status} ${r.buf.toString('utf8').slice(0, 200)}`);
  return r.json;
};
const guest = async (base, name) => {
  const r = await req(base, '/api/session/guest', { method: 'POST', body: { name } });
  assert(r.status === 200, `guest ${r.status}`);
  return { token: r.json.token, profileId: r.json.profile.profileId };
};
/** The disk route allows one report per 10 s per process: wait out the gap since the last one on that server. */
const diskAt = new Map();
async function disk(base, query = '') {
  const last = diskAt.get(base) ?? 0;
  const wait = last + 10_500 - Date.now();
  if (wait > 0) await sleep(wait);
  diskAt.set(base, Date.now());
  return admin(base, `/api/admin/disk${query}`);
}

/** e2e:helpers's hut (roofed), used by e2e:resync as a home: walls, a doorway, a window, a gable roof. */
const V = (k) => PIECES[k].variants[0].id;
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
const EXTRA = [
  { kind: 'wall', x: -12, z: 26, rot: 0, level: 0, variant: V('wall') },
  { kind: 'wall', x: -10, z: 26, rot: 0, level: 0, variant: V('wall') },
];

/** Wait for a message of `type` on a room (resolves with the payload, or null after `ms`). */
function next(room, type, pred = () => true, ms = 10_000) {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), ms);
    room.onMessage(type, (m) => {
      if (!pred(m)) return;
      clearTimeout(t);
      resolve(m);
    });
  });
}

/** VmRSS of a process (bytes), from /proc (Linux). */
function vmRss(pid) {
  try {
    const m = /VmRSS:\s+(\d+) kB/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'));
    return m ? Number(m[1]) * 1024 : null;
  } catch {
    return null;
  }
}
const MB = 1024 * 1024;
const mb = (n) => (n === null || n === undefined ? '?' : `${(n / MB).toFixed(1)} MB`);

// ---------------------------------------------------------------------------

const suiteStart = Date.now();
let server = null;
let seeded = null; // { pieces, homeOwner, letterTo, letterText, gatheringId, eventsBefore }
let backup = null; // { file, bytes, measure }

try {
  await check('1. Both routes: 404 without ADMIN_TOKEN configured; 401 with no token or a wrong one (nothing leaked); with the token the disk line and numbers', async () => {
    // A server with no ADMIN_TOKEN at all (on the restore port, before the restore uses it).
    const bare = createServer(serverOpts(RESTORE_PORT, { ...baseEnv, ADMIN_TOKEN: '' }, tempDir('elsewhere-disk-bare-'), 'no-token'));
    await bare.start();
    try {
      const unknown = await req(bare.url, '/api/admin/nothing-here');
      for (const p of ['/api/admin/disk', '/api/admin/disk?prune=dry', '/api/admin/backup']) {
        for (const token of [undefined, ADMIN]) {
          const r = await req(bare.url, p, { token });
          assert(r.status === 404, `no ADMIN_TOKEN: ${p} → ${r.status}`);
          assert(r.buf.equals(unknown.buf), `no ADMIN_TOKEN: ${p} body differs from an unknown route: ${r.buf.toString('utf8').slice(0, 200)}`);
          assert(!r.headers.get('content-disposition'), `no ADMIN_TOKEN: ${p} sent an attachment`);
        }
      }
    } finally {
      await stopKeep(bare);
    }

    server = createServer(serverOpts(PORT, baseEnv, DATA_DIR, 'world'));
    await server.start();
    const refusals = [];
    for (const p of ['/api/admin/disk', '/api/admin/disk?prune=dry', '/api/admin/backup']) {
      for (const [label, opts] of [
        ['no token', {}],
        ['wrong token', { token: 'wrong-token-0123456789abcdef' }],
        ['token + 1 char', { token: `${ADMIN}x` }],
        ['wrong X-Admin-Token', { headers: { 'x-admin-token': ADMIN.slice(0, -1) } }],
      ]) {
        const r = await req(server.url, p, opts);
        assert(r.status === 401, `${p} ${label}: ${r.status}`);
        assert(JSON.stringify(r.json) === JSON.stringify({ error: { code: 'unauthorized', message: 'Admin token required' } }), `${p} ${label}: body ${r.buf.toString('utf8').slice(0, 200)}`);
        assert(!r.headers.get('content-disposition'), `${p} ${label}: attachment header on a refusal`);
        refusals.push(r.status);
      }
    }
    const d = await disk(server.url);
    assert(typeof d.line === 'string' && /Database [\d.]+ [kMG]?B/.test(d.line) && /Last 7 days: [\d,]+ events\./.test(d.line), `disk line: ${d.line}`);
    assert(d.line.includes('Pruning: trivia off, sessions on.'), `pruning state in the line: ${d.line}`);
    assert(d.driver === 'pglite' && d.pgliteDir?.bytes > 0 && d.databaseBytes > 0, `numbers: ${JSON.stringify({ driver: d.driver, dir: d.pgliteDir, db: d.databaseBytes })}`);
    assert(d.volume === null || (d.volume.totalBytes > 0 && d.volume.usedPct >= 0), `volume: ${JSON.stringify(d.volume)}`);
    const names = d.tables.map((t) => t.name).sort().join(',');
    assert(names === 'activity_notes,build_pieces,mail_notes,profiles,sessions,world_events,world_kv,world_sets', `tables: ${names}`);
    const soon = await req(server.url, '/api/admin/disk', { token: ADMIN });
    assert(soon.status === 429, `a second report within 10 s → ${soon.status}`);
    return `${refusals.length} refusals (401, error body only); 404 ×6 without ADMIN_TOKEN; line: "${d.line}"`;
  });

  await check('2. A seeded world (pieces, a home, a letter, a gathering) is backed up; a second backup within 10 min → 429', async () => {
    assert(server, 'no server');
    const a = await guest(server.url, 'Ash');
    const b = await guest(server.url, 'Bea');
    // A: clear the plot, build the hut and two more walls, make it A's home.
    const sa = await builderClient(server.url, { token: a.token });
    const pieces = [];
    try {
      const cleared = new Set();
      for (let n = natureBlocking(HOME_RECT, cleared); n; n = natureBlocking(HOME_RECT, cleared)) {
        const r = await sa.clear(n.id);
        assert(r.ok || r.reason === 'already_cleared', `clear ${n.id}: ${r.reason}`);
        cleared.add(n.id);
      }
      for (const p of [...HOME, ...EXTRA]) {
        const r = await sa.place(p);
        assert(r.ok, `place ${p.kind}@${p.x},${p.z}: ${r.reason} ${r.message ?? ''}`);
        pieces.push(r.pieceId);
      }
      const home = next(sa.room, 'home_result');
      sa.room.send('home_set', { pieceId: pieces[6] });
      const hr = await home;
      assert(hr?.ok, `home_set: ${JSON.stringify(hr)}`);
      // A posts a gathering at the Workshop (the next whole 5 minutes at least 1 minute ahead).
      const step = 5 * 60_000;
      const startsAt = Math.ceil((Date.now() + 2 * 60_000) / step) * step;
      const g = next(sa.room, 'gathering_result', (m) => m.action === 'post');
      sa.room.send('gathering', { action: 'post', title: 'Backup tea', place: 'workshop', startsAt });
      const gr = await g;
      assert(gr?.ok, `gathering: ${JSON.stringify(gr)}`);
      // B (standing next to A at the spawn) writes A a letter from A's player card.
      const room = await new Client(server.url.replace(/^http/, 'ws')).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token: b.token });
      room.onMessage('*', () => undefined);
      try {
        const lr = next(room, 'letter_result', (m) => m?.action === 'send');
        room.send('letter_send', { to: a.profileId, text: 'Kept safe in the backup.', via: 'card' });
        const got = await lr;
        assert(got?.ok, `letter_send: ${JSON.stringify(got)}`);
      } finally {
        await room.leave().catch(() => undefined);
      }
      seeded = { pieces, homeOwner: a.profileId, letterTo: a.profileId, letterText: 'Kept safe in the backup.', gatheringId: gr.id };
    } finally {
      await sa.leave();
    }
    const listed = await admin(server.url, '/api/admin/build/pieces?limit=5000');
    seeded.pieceIds = listed.pieces.map((p) => p.id).sort();
    assert(seeded.pieceIds.length === pieces.length, `pieces listed ${seeded.pieceIds.length} ≠ placed ${pieces.length}`);
    const letters = await admin(server.url, `/api/admin/letters?profile=${encodeURIComponent(a.profileId)}`);
    assert(letters.letters.some((l) => l.text === seeded.letterText), `letter not stored: ${JSON.stringify(letters).slice(0, 300)}`);
    await sleep(1500); // let the leaves save their profiles

    // The backup, while sampling the server's RSS (/proc) and /api/health round trips from here.
    const pid = server.proc.pid;
    const before = vmRss(pid);
    let peak = before ?? 0;
    let maxRtt = 0;
    let baseRtt = 0;
    let maxHealth = 0;
    let during = false;
    let sampling = true;
    const sampler = (async () => {
      while (sampling) {
        const r = vmRss(pid);
        if (r) peak = Math.max(peak, r);
        await sleep(20);
      }
    })();
    const pinger = (async () => {
      // GET / (the client page; outside /api, so the pings do not spend the per-address `rest` bucket the
      // backup request needs). Warm the connection first, so a round trip measures the server, not a handshake.
      await fetch(`${server.url}/`).then((x) => x.arrayBuffer()).catch(() => undefined);
      while (sampling) {
        const t0 = performance.now();
        await fetch(`${server.url}/`).then((x) => x.arrayBuffer()).catch(() => undefined);
        if (during) maxRtt = Math.max(maxRtt, performance.now() - t0);
        else baseRtt = Math.max(baseRtt, performance.now() - t0);
        await sleep(25);
      }
    })();
    // /api/health (no file access) every 300 ms: within the per-address `rest` refill of 5/s.
    const health = (async () => {
      while (sampling) {
        const t0 = performance.now();
        await fetch(`${server.url}/api/health`).then((x) => x.arrayBuffer()).catch(() => undefined);
        if (during) maxHealth = Math.max(maxHealth, performance.now() - t0);
        await sleep(300);
      }
    })();
    await sleep(1500);
    during = true;
    const t0 = Date.now();
    const r = await req(server.url, '/api/admin/backup', { token: ADMIN });
    const ms = Date.now() - t0;
    sampling = false;
    await Promise.all([sampler, pinger, health]);
    await sleep(300);
    const after = vmRss(pid);
    assert(r.status === 200, `backup → ${r.status} ${r.buf.toString('utf8').slice(0, 200)}`);
    const cd = r.headers.get('content-disposition') ?? '';
    assert(/^attachment; filename="elsewhere-\d{4}-\d{2}-\d{2}\.tar\.gz"$/.test(cd), `Content-Disposition: ${cd}`);
    assert(r.buf.length > 1000 && r.buf.length === Number(r.headers.get('content-length')), `size ${r.buf.length} vs Content-Length ${r.headers.get('content-length')}`);
    assert(r.buf[0] === 0x1f && r.buf[1] === 0x8b, 'not gzip');
    const tar = gunzipSync(r.buf);
    assert(!tar.includes(Buffer.from(ADMIN)) && !tar.includes(Buffer.from(SECRET)), 'the backup holds ADMIN_TOKEN or SESSION_SECRET');
    const file = path.join(WORK, cd.match(/filename="([^"]+)"/)[1]);
    writeFileSync(file, r.buf);
    await sleep(200);
    const line = server.logs().find((l) => l.includes('[backup] sent'));
    assert(line, `no "[backup] sent" line in the server log`);
    const m = /stall max (\d+) ms; rss (\d+) → (\d+) \(peak\) → (\d+) MB/.exec(line);
    assert(m, `unreadable backup line: ${line}`);
    const dir = (await disk(server.url)).pgliteDir.bytes;
    backup = { file, bytes: r.buf.length, ms, line, server: { stallMs: Number(m[1]), rss0: Number(m[2]), peak: Number(m[3]), after: Number(m[4]) }, proc: { before, peak, after }, maxRtt, baseRtt, maxHealth, dir, tar: tar.length };

    const second = await req(server.url, '/api/admin/backup', { token: ADMIN });
    assert(second.status === 429, `second backup within 10 min → ${second.status}`);
    assert(second.json?.error?.code === 'rate_limited' && Number(second.headers.get('retry-after')) > 500, `second: ${second.buf.toString('utf8')} retry-after ${second.headers.get('retry-after')}`);
    return `${pieces.length} pieces, A's home, a letter to A, gathering ${seeded.gatheringId}; ${path.basename(file)} ${mb(r.buf.length)} (tar ${mb(tar.length)}) in ${ms} ms, no secrets inside; second → 429 "${second.json.error.message}"`;
  });

  await check('3. restore-backup.mjs into a fresh dir; a server on it lists the same pieces, the home, the letter and the gathering', async () => {
    assert(backup && seeded, 'no backup from check 2');
    const script = path.join(ROOT, 'scripts/restore-backup.mjs');
    // A non-empty target is refused, untouched.
    const busy = tempDir('elsewhere-disk-busy-');
    writeFileSync(path.join(busy, 'keep.txt'), 'mine');
    const refused = await run(process.execPath, [script, backup.file, busy]).then(
      () => null,
      (e) => e,
    );
    assert(refused && refused.code === 1 && /not empty/.test(refused.stderr), `non-empty target: ${refused ? `${refused.code} ${refused.stderr}` : 'accepted'}`);
    assert(readFileSync(path.join(busy, 'keep.txt'), 'utf8') === 'mine', 'the non-empty target was changed');
    const target = path.join(tempDir('elsewhere-disk-restored-'), 'world');
    const res = await run(process.execPath, [script, backup.file, target]);
    assert(/it opens: \d+ placed pieces/.test(res.stdout), `restore output: ${res.stdout} ${res.stderr}`);
    const restored = createServer(serverOpts(RESTORE_PORT, { ...baseEnv, SESSION_SECRET: randomBytes(32).toString('hex') }, target, 'restored'));
    await restored.start();
    try {
      const pieces = (await admin(restored.url, '/api/admin/build/pieces?limit=5000')).pieces.map((p) => p.id).sort();
      assert(JSON.stringify(pieces) === JSON.stringify(seeded.pieceIds), `pieces differ: ${pieces.length} vs ${seeded.pieceIds.length}`);
      const letters = await admin(restored.url, `/api/admin/letters?profile=${encodeURIComponent(seeded.letterTo)}`);
      assert(letters.letters.some((l) => l.text === seeded.letterText), `letter missing after restore: ${JSON.stringify(letters).slice(0, 300)}`);
      const notes = await admin(restored.url, '/api/admin/notes?board=gatherings&limit=50');
      assert(notes.notes.some((n) => n.id === seeded.gatheringId), `gathering ${seeded.gatheringId} missing after restore`);
      // The home: a new guest on the restored world is told about A's home.
      const g = await guest(restored.url, 'Cal');
      const room = await new Client(restored.url.replace(/^http/, 'ws')).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token: g.token });
      let homes = null;
      try {
        const got = next(room, 'homes', () => true, 15_000);
        room.onMessage('*', () => undefined);
        homes = await got;
      } finally {
        await room.leave().catch(() => undefined);
      }
      assert(homes?.homes?.some((h) => h.profileId === seeded.homeOwner), `home missing after restore: ${JSON.stringify(homes).slice(0, 300)}`);
      return `${res.stdout.trim().split('\n')[1]}; ${pieces.length} piece ids equal, A's home, the letter and the gathering present; non-empty target refused`;
    } finally {
      await stopKeep(restored);
    }
  });

  await check('4. ?prune=dry answers counts; a server with PRUNE_TRIVIA_DAYS=5 refuses it with one boot warning and prunes nothing', async () => {
    assert(server, 'no server');
    const dry = await disk(server.url, '?prune=dry');
    assert(dry.prune && dry.prune.trivia === null && Number.isInteger(dry.prune.sessions) && dry.prune.sessionsBefore > 0, `prune: ${JSON.stringify(dry.prune)}`);
    const events0 = dry.tables.find((t) => t.name === 'world_events').rows;
    await stopKeep(server);
    server = createServer(serverOpts(PORT, { ...baseEnv, PRUNE_TRIVIA_DAYS: '5' }, DATA_DIR, 'world-5d'));
    await server.start();
    diskAt.delete(server.url);
    const warnings = server.logs().filter((l) => l.includes('PRUNE_TRIVIA_DAYS'));
    assert(warnings.length === 1 && /PRUNE_TRIVIA_DAYS=5 refused .*minimum 14.*trivia pruning stays off/.test(warnings[0]), `boot warnings: ${JSON.stringify(warnings)}`);
    const d = await disk(server.url, '?prune=dry');
    assert(d.prune.trivia === null && d.pruning.triviaDays === null && d.line.includes('Pruning: trivia off'), `5-day server: ${JSON.stringify(d.prune)} ${d.line}`);
    const events1 = d.tables.find((t) => t.name === 'world_events').rows;
    assert(events1 >= events0, `events went from ${events0} to ${events1}`);
    assert(!server.logs().some((l) => l.includes('[housekeeping] pruned')), 'a pruning run happened');
    return `dry: ${JSON.stringify({ trivia: dry.prune.trivia, sessions: dry.prune.sessions })}; boot warning "${warnings[0].replace(/^.*\[housekeeping\]/, '[housekeeping]')}"; events ${events0} → ${events1}, no run`;
  });

  await check('5. The backup while serving: event-loop stall and RSS before / peak / after', async () => {
    assert(backup, 'no backup from check 2');
    const s = backup.server;
    // The larger of the server's own sampling and /proc (the dump runs in one go, between the server's samples).
    const growthMb = Math.max(s.peak - s.rss0, Math.round(((backup.proc.peak ?? 0) - (backup.proc.before ?? 0)) / MB));
    const dumpMb = backup.bytes / MB;
    const ratio = growthMb / dumpMb;
    const detail =
      `dump ${mb(backup.bytes)} (directory ${mb(backup.dir)}), download ${backup.ms} ms; server: stall max ${s.stallMs} ms, rss ${s.rss0} → ${s.peak} (peak) → ${s.after} MB ` +
      `(growth ${growthMb} MB = ${ratio.toFixed(1)} × dump${ratio > 3 ? ' — ABOVE the brief’s 3 × dump line: reported' : ''}); ` +
      `/proc VmRSS ${mb(backup.proc.before)} → ${mb(backup.proc.peak)} → ${mb(backup.proc.after)}; longest GET / round trip ${Math.round(backup.maxRtt)} ms during the backup (${Math.round(backup.baseRtt)} ms in the 1.5 s before), longest /api/health ${Math.round(backup.maxHealth)} ms; server line: ${backup.line.replace(/^.*\[backup\]/, '[backup]')}`;
    log(`backup measures: ${detail}`);
    assert(s.stallMs <= 1000, `event-loop stall ${s.stallMs} ms > 1 s`);
    assert(backup.maxRtt <= 1500, `a page request took ${Math.round(backup.maxRtt)} ms during the backup`);
    // The route's memory guard assumes about 2 × the directory on top of rss (+ 64 MB for the measuring noise).
    assert(growthMb * MB <= 2 * backup.dir + 64 * MB, `peak RSS grew ${growthMb} MB, more than 2 × the directory (${mb(backup.dir)}) the memory guard plans for`);
    return detail;
  });
} finally {
  if (server) await stopKeep(server).catch(() => undefined);
}

const errors = allLogs.filter((l) => /\berror\b|unhandled|exception/i.test(l));
out.add('server logs free of errors', errors.length === 0, errors.slice(0, 5).join(' | '));
if (errors.length) log(`FAIL server logs: ${errors.slice(0, 5).join(' | ')}`);
else log(`PASS server logs free of errors (${allLogs.length} lines from ${new Set(allLogs.map((l) => l.split(':')[0])).size} servers)`);
const failed = results.filter((r) => !r.ok).length + (errors.length ? 1 : 0);
log(`${results.length - results.filter((r) => !r.ok).length}/${results.length} checks passed, logs ${errors.length ? 'with errors' : 'clean'} (${((Date.now() - suiteStart) / 1000).toFixed(0)} s)`);
process.exit(failed ? 1 : 0);
