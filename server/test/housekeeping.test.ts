/**
 * Brief DW: disk watch, the nightly tidy-up (exactly two rules) and the backup gate, over PGlite
 * (`memory://` and a temp-dir database), plus the two admin routes end to end (404 / 401 / 200).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { housekeepingEnvFrom } from '../src/env.js';
import { HOUSEKEEPING, backupFilename, createHousekeeping, nextRunAfter, sendBackup, type HousekeepingDeps } from '../src/persistence/housekeeping.js';
import http from 'node:http';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { createPersistence, type PersistenceService } from '../src/persistence/index.js';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 5, 12, 0, 0);
const dirs: string[] = [];
const tmp = (p: string) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), p));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

type Log = { level: string; msg: string }[];
function quietLog(into: Log = []) {
  return { log: { info: (m: string) => into.push({ level: 'info', msg: m }), warn: (m: string) => into.push({ level: 'warn', msg: m }), error: (m: string) => into.push({ level: 'error', msg: m }) }, lines: into };
}

async function memoryDb(): Promise<PersistenceService> {
  const p = createPersistence({ dataDir: 'memory://' });
  await p.init();
  return p;
}

/** Every row of every table except the two the rules may touch, in a stable order (for "nothing else changed"). */
async function snapshotOthers(p: PersistenceService): Promise<Record<string, unknown[]>> {
  const names = (await p.sql.query<{ name: string }>("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY 1")).map((r) => r.name);
  const out: Record<string, unknown[]> = {};
  for (const n of names) {
    if (n === 'world_events' || n === 'sessions') continue;
    out[n] = (await p.sql.query(`SELECT * FROM "${n}"`)).map((r) => JSON.stringify(r)).sort();
  }
  return out;
}

/**
 * A world with what a player would miss in every table (profiles, homes, pieces, letters, sanctions, reports,
 * notes, the moderators' audit, relations…), plus world_events of every significance and age, and sessions of
 * every state. Returns the ids the two rules may delete.
 */
async function seed(p: PersistenceService, days = 30) {
  const old = NOW - (days + 1) * DAY;
  const fresh = NOW - (days - 1) * DAY;
  for (const id of ['pA', 'pB']) {
    await p.profiles.save({ id, kind: 'registered', displayName: id, username: id.toLowerCase(), passwordHash: 'scrypt$hash', appearance: {} as never, createdAt: old - DAY, lastSeenAt: old, visits: 3, discoveries: [], inventory: [], lastPosition: null, stats: {}, blocked: [], muted: [] });
  }
  // World events: significance 0..3, old and new.
  const ev = async (id: string, ts: number, significance: 0 | 1 | 2 | 3) => p.events.append({ id, ts, kind: 'bell_rung', actors: [{ profileId: 'pA', name: 'pA' }], significance });
  await ev('e-old-0', old, 0);
  await ev('e-old-0b', old - 100 * DAY, 0);
  await ev('e-new-0', fresh, 0);
  await ev('e-old-1', old, 1);
  await ev('e-old-2', old, 2);
  await ev('e-old-3', old - 400 * DAY, 3);
  // Sessions: expired 31 d ago (goes), expired 29 d ago (stays), revoked 31 d ago (goes), revoked 10 d ago (stays), live (stays).
  const s = (tokenHash: string, expiresAt: number, revokedAt: number | null) => p.sessions.create({ tokenHash, profileId: 'pA', kind: 'registered', createdAt: NOW - 90 * DAY, expiresAt, revokedAt });
  await s('s-expired-31', NOW - 31 * DAY, null);
  await s('s-expired-29', NOW - 29 * DAY, null);
  await s('s-revoked-31', NOW + 30 * DAY, NOW - 31 * DAY);
  await s('s-revoked-10', NOW + 30 * DAY, NOW - 10 * DAY);
  await s('s-live', NOW + 30 * DAY, null);
  // Everything a player would miss (all of it OLD, so an over-broad rule would hit it).
  await p.sql.write("INSERT INTO build_pieces (id, kind, variant, x2, z2, rot, level, y, owner_id, owner_name, created_at) VALUES ('piece-1','wall','cream',2,4,0,0,0,'pA','pA',$1)", [old]);
  await p.sql.write("INSERT INTO homes (profile_id, door_piece_id, created_at) VALUES ('pA','piece-1',$1)", [old]);
  await p.sql.write("INSERT INTO home_helpers (owner_profile_id, helper_profile_id, invited_at) VALUES ('pA','pB',$1)", [old]);
  await p.sql.write("INSERT INTO activity_notes (id, board_id, profile_id, author_name, text, created_at) VALUES ('note-1','guestbook','pA','pA','hello',$1)", [old]);
  await p.sql.write("INSERT INTO activity_notes (id, board_id, profile_id, author_name, text, created_at) VALUES ('letter-1','letters','pB','pB','a letter',$1)", [old]);
  await p.sql.write("INSERT INTO nature_cleared (nature_id, profile_id, profile_name, cleared_at) VALUES ('bush_1','pA','pA',$1)", [old]);
  await p.sql.write("INSERT INTO poll_votes (poll_key, profile_id, option, voted_at) VALUES ('poll-1','pA',1,$1)", [old]);
  await p.mail.add({ id: 'mail-1', mailboxId: 'box', fromProfileId: 'pB', fromName: 'pB', text: 'old mail', ts: old });
  await p.reports.add({ id: 'rep-1', ts: old, reporterProfileId: 'pB', targetProfileId: 'pA', reason: 'spam', evidence: [] });
  await p.sanctions.add({ id: 'san-1', profileId: 'pA', kind: 'chat_mute', reason: 'x', createdAt: old, expiresAt: old + DAY, createdBy: 'admin', revokedAt: null });
  await p.relations.add('pA', 'pB', 'block', old);
  await p.worldState.setKv('mod:audit:0', [{ at: old, action: 'remove' }]);
  await p.worldState.addToSet('fountain', 'pA');
  await p.worldState.saveObject({ id: 'bell', active: true, value: 1, data: {}, updatedAt: old });
  await p.gazette.save({ id: 'g1', issueNumber: 1, publishedAt: old, periodStart: old - DAY, periodEnd: old } as never);
}

const ids = async (p: PersistenceService, table: 'world_events' | 'sessions') =>
  (await p.sql.query<{ id: string }>(table === 'world_events' ? 'SELECT id FROM world_events ORDER BY id' : 'SELECT token_hash AS id FROM sessions ORDER BY token_hash')).map((r) => r.id);

function hk(p: PersistenceService, opts: Partial<HousekeepingDeps['options']> = {}, extra: Partial<HousekeepingDeps> = {}) {
  const sleeps: number[] = [];
  const q = quietLog();
  const h = createHousekeeping({
    persistence: p,
    dataDir: null,
    options: { pruneTriviaDays: 0, pruneSessions: true, diskWarnPct: 70, ...opts },
    now: () => NOW,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    log: q.log,
    ...extra,
  });
  return { h, sleeps, lines: q.lines };
}

describe('housekeeping env (PRUNE_TRIVIA_DAYS, PRUNE_SESSIONS, DISK_WARN_PCT)', () => {
  it('defaults: trivia pruning OFF, sessions on, warn at 70 %; anything unreadable keeps the safe default', () => {
    const warns: string[] = [];
    expect(housekeepingEnvFrom({})).toEqual({ pruneTriviaDays: 0, pruneSessions: true, diskWarnPct: 70 });
    expect(housekeepingEnvFrom({ PRUNE_TRIVIA_DAYS: '90', PRUNE_SESSIONS: 'off', DISK_WARN_PCT: '60' })).toEqual({ pruneTriviaDays: 90, pruneSessions: false, diskWarnPct: 60 });
    for (const bad of ['-5', '2.5', 'yes', '1e3', ' 7 days']) expect(housekeepingEnvFrom({ PRUNE_TRIVIA_DAYS: bad }, (m) => warns.push(m)).pruneTriviaDays).toBe(0);
    expect(housekeepingEnvFrom({ PRUNE_SESSIONS: 'maybe', DISK_WARN_PCT: '150' }, (m) => warns.push(m))).toEqual({ pruneTriviaDays: 0, pruneSessions: true, diskWarnPct: 70 });
    expect(warns.length).toBe(7);
  });
});

describe('pruning: exactly two rules, nothing else (PGlite memory://)', { timeout: 60_000 }, () => {
  it('off by default for trivia: only sessions expired / revoked more than 30 days ago go', async () => {
    const p = await memoryDb();
    await seed(p);
    const before = await snapshotOthers(p);
    const { h } = hk(p);
    const r = await h.runNow();
    expect(r).toMatchObject({ dryRun: false, events: 0, sessions: 2 });
    expect(await ids(p, 'world_events')).toEqual(['e-new-0', 'e-old-0', 'e-old-0b', 'e-old-1', 'e-old-2', 'e-old-3']);
    expect(await ids(p, 'sessions')).toEqual(['s-expired-29', 's-live', 's-revoked-10']);
    expect(await snapshotOthers(p)).toEqual(before);
    await p.close();
  });

  it('PRUNE_TRIVIA_DAYS=30: significance-0 events older than 30 days go; significance >= 1 and newer stay; nothing else changes', async () => {
    const p = await memoryDb();
    await seed(p, 30);
    const before = await snapshotOthers(p);
    const { h } = hk(p, { pruneTriviaDays: 30 });
    const dry = await h.runNow(true);
    expect(dry).toMatchObject({ dryRun: true, events: 2, sessions: 2, batches: 0 });
    expect((await ids(p, 'world_events')).length).toBe(6); // the dry run deleted nothing
    expect((await ids(p, 'sessions')).length).toBe(5);
    const r = await h.runNow();
    expect(r).toMatchObject({ events: 2, sessions: 2 });
    expect(await ids(p, 'world_events')).toEqual(['e-new-0', 'e-old-1', 'e-old-2', 'e-old-3']);
    expect(await ids(p, 'sessions')).toEqual(['s-expired-29', 's-live', 's-revoked-10']);
    expect(await snapshotOthers(p)).toEqual(before);
    // A second run finds nothing more.
    expect(await h.runNow()).toMatchObject({ events: 0, sessions: 0 });
    await p.close();
  });

  it('both rules off: nothing is deleted at all', async () => {
    const p = await memoryDb();
    await seed(p);
    const before = await snapshotOthers(p);
    const { h } = hk(p, { pruneTriviaDays: 0, pruneSessions: false });
    expect(await h.runNow()).toMatchObject({ events: 0, sessions: 0, batches: 0 });
    expect((await ids(p, 'world_events')).length).toBe(6);
    expect((await ids(p, 'sessions')).length).toBe(5);
    expect(await snapshotOthers(p)).toEqual(before);
    expect((await h.disk()).housekeeping.nextRunAt).toBeNull();
    await p.close();
  });

  it('deletes in batches of 500, 50 ms apart, one run at a time', async () => {
    const p = await memoryDb();
    await p.sql.write(
      "INSERT INTO world_events (id, ts, kind, actors, significance) SELECT 'bulk-' || lpad(i::text, 5, '0'), $1, 'bell_rung', '[]', 0 FROM generate_series(1, 1203) AS i",
      [NOW - 40 * DAY],
    );
    await p.sql.write("INSERT INTO world_events (id, ts, kind, actors, significance) SELECT 'keep-' || i, $1, 'bell_rung', '[]', 1 FROM generate_series(1, 20) AS i", [NOW - 40 * DAY]);
    const { h, sleeps } = hk(p, { pruneTriviaDays: 30, pruneSessions: false });
    const [a, b] = [h.runNow(), h.runNow()];
    expect(a).toBe(b); // the second call joins the run in flight
    const r = await a;
    expect(r).toMatchObject({ events: 1203, sessions: 0, batches: 3 });
    expect(sleeps).toEqual([HOUSEKEEPING.batchGapMs, HOUSEKEEPING.batchGapMs]);
    expect(HOUSEKEEPING.batchSize).toBe(500);
    expect((await ids(p, 'world_events')).length).toBe(20);
    await p.close();
  });

  it('the nightly run is at 04:00 UTC', () => {
    expect(new Date(nextRunAfter(Date.UTC(2026, 11, 5, 3, 59))).toISOString()).toBe('2026-12-05T04:00:00.000Z');
    expect(new Date(nextRunAfter(Date.UTC(2026, 11, 5, 4, 0))).toISOString()).toBe('2026-12-06T04:00:00.000Z');
    expect(backupFilename(Date.UTC(2026, 0, 2, 3, 4))).toBe('elsewhere-20260102-0304.tar.gz');
  });
});

describe('disk report and warnings', { timeout: 60_000 }, () => {
  it('the report: volume, database, rows and oldest row per table, housekeeping state, dry run', async () => {
    const p = await memoryDb();
    await seed(p);
    const { h } = hk(p, { pruneTriviaDays: 30 });
    h.start();
    const d = await h.disk({ dryRun: true });
    expect(d.volume).toBeNull(); // memory://
    expect(d.database.driver).toBe('pglite');
    expect(d.database.bytes).toBeGreaterThan(0);
    const t = Object.fromEntries(d.tables.map((x) => [x.name, x]));
    expect(t.world_events).toEqual({ name: 'world_events', rows: 6, oldestTs: NOW - 400 * DAY - 31 * DAY });
    expect(t.sessions).toEqual({ name: 'sessions', rows: 5, oldestTs: NOW - 90 * DAY });
    expect(t.reports!.oldestTs).toBe(NOW - 31 * DAY);
    expect(t.mail_notes!.oldestTs).toBe(NOW - 31 * DAY);
    expect(t.activity_notes!.rows).toBe(2);
    expect(t.build_pieces).toEqual({ name: 'build_pieces', rows: 1, oldestTs: null });
    expect(d.housekeeping).toEqual({ pruneTriviaDays: 30, pruneSessions: true, lastRunAt: null, lastPruned: null, nextRunAt: Date.UTC(2026, 11, 6, 4) });
    expect(d.wouldPrune).toEqual({ events: 2, sessions: 2 });
    expect((await h.disk()).wouldPrune).toBeUndefined();
    await h.runNow();
    expect((await h.disk()).housekeeping).toMatchObject({ lastRunAt: NOW, lastPruned: { events: 2, sessions: 2 } });
    h.stop(); // shutting down: no further run, no next run
    expect((await h.disk()).housekeeping.nextRunAt).toBeNull();
    expect(await h.runNow()).toMatchObject({ events: 0, sessions: 0, batches: 0 });
    await p.close();
  });

  it('warning thresholds (fake statfs): info daily, warning above DISK_WARN_PCT daily, error above 85 % every 6 h', async () => {
    const p = await memoryDb();
    let t = NOW;
    let usedPct = 50;
    const blocks = 1000;
    const statfs = async () => ({ blocks, bsize: 1024 * 1024, bfree: blocks - (blocks * usedPct) / 100, bavail: blocks - (blocks * usedPct) / 100 });
    const { h, lines } = hk(p, {}, { dataDir: '/data', now: () => t, statfs });
    const r1 = await h.checkDisk();
    expect(r1).toMatchObject({ level: 'info' });
    expect(r1!.line).toMatch(/^\[disk\] volume 50 % used \(500 MB of 1000 MB\); database \d+ MB$/);
    t += 6 * 3_600_000;
    usedPct = 75;
    expect(await h.checkDisk()).toBeNull(); // not a day yet, not above 85
    t += 18 * 3_600_000;
    expect(await h.checkDisk()).toMatchObject({ level: 'warn' });
    t += 6 * 3_600_000;
    usedPct = 90;
    expect(await h.checkDisk()).toMatchObject({ level: 'error' });
    t += 6 * 3_600_000;
    expect(await h.checkDisk()).toMatchObject({ level: 'error' });
    expect(lines.map((l) => l.level)).toEqual(['info', 'warn', 'error', 'error']);
    expect((await h.disk()).volume).toEqual({ path: '/data', totalBytes: 1000 * 1024 * 1024, freeBytes: 100 * 1024 * 1024, usedPct: 90 });
    await p.close();
  });
});

describe('backup gate', { timeout: 120_000 }, () => {
  it('501 on the Postgres driver', async () => {
    const fake = { driver: 'postgres' as const, sql: { query: async () => [], write: async () => [] }, databaseBytes: async () => 1 };
    const q = quietLog();
    const h = createHousekeeping({ persistence: fake, dataDir: null, options: { pruneTriviaDays: 0, pruneSessions: true, diskWarnPct: 70 }, log: q.log });
    expect(await h.startBackup()).toMatchObject({ ok: false, refusal: 'postgres', status: 501 });
    expect((await h.disk()).volume).toBeNull();
    expect(q.lines.at(-1)?.msg).toMatch(/^\[backup\] refused postgres 0 \d+$/);
  });

  it('409 while one runs, 503 when free memory is short, 429 within 10 minutes; logs carry no token or address', async () => {
    let t = NOW;
    let free = 10 * 1024 ** 3;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const fake = {
      driver: 'pglite' as const,
      sql: { query: async () => [], write: async () => [] },
      databaseBytes: async () => 100 * 1024 * 1024,
      dumpDataDir: async () => {
        await gate;
        return new Blob([new Uint8Array([0x1f, 0x8b, 1, 2, 3])]);
      },
    };
    const q = quietLog();
    const h = createHousekeeping({ persistence: fake, dataDir: null, options: { pruneTriviaDays: 0, pruneSessions: true, diskWarnPct: 70 }, log: q.log, now: () => t, freemem: () => free });
    // 503: needs 100 MB × 2 + 150 MB = 350 MB.
    free = 349 * 1024 * 1024;
    expect(await h.startBackup()).toMatchObject({ ok: false, refusal: 'memory', status: 503, message: 'not enough free memory right now; try when fewer people are on' });
    free = 351 * 1024 * 1024;
    const first = h.startBackup();
    expect(await h.startBackup()).toMatchObject({ ok: false, refusal: 'busy', status: 409 });
    release();
    const b = await first;
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    expect(b.filename).toBe('elsewhere-20261205-1200.tar.gz');
    expect(await h.startBackup()).toMatchObject({ ok: false, refusal: 'busy', status: 409 }); // still streaming
    b.finish(true, 5);
    t += 9 * 60_000;
    expect(await h.startBackup()).toMatchObject({ ok: false, refusal: 'too_soon', status: 429, retryAfterSec: 60 });
    t += 61_000;
    const again = await h.startBackup();
    expect(again.ok).toBe(true);
    const msgs = q.lines.map((l) => l.msg);
    expect(msgs).toEqual([
      expect.stringMatching(/^\[backup\] refused memory 0 \d+$/),
      expect.stringMatching(/^\[backup\] refused busy 0 \d+$/),
      expect.stringMatching(/^\[backup\] refused busy 0 \d+$/),
      expect.stringMatching(/^\[backup\] ok 5 \d+$/),
      expect.stringMatching(/^\[backup\] refused too_soon 0 \d+$/),
    ]);
  });

  it('a failed dump does not start the 10-minute gap: the next attempt is allowed (and still 409 while one runs)', async () => {
    let t = NOW;
    let fail = true;
    const fake = {
      driver: 'pglite' as const,
      sql: { query: async () => [], write: async () => [] },
      databaseBytes: async () => 1024,
      dumpDataDir: async () => {
        await new Promise((r) => setTimeout(r, 20));
        if (fail) throw new Error('disk read failed');
        return new Blob([new Uint8Array([0x1f, 0x8b, 9])]);
      },
    };
    const q = quietLog();
    const h = createHousekeeping({ persistence: fake, dataDir: null, options: { pruneTriviaDays: 0, pruneSessions: true, diskWarnPct: 70 }, log: q.log, now: () => t, freemem: () => 8 * 1024 ** 3 });
    const failing = h.startBackup();
    expect(await h.startBackup()).toMatchObject({ ok: false, refusal: 'busy', status: 409 }); // concurrent: still 409
    await expect(failing).rejects.toThrow('disk read failed');
    t += 1000;
    fail = false;
    const ok = await h.startBackup(); // not 429: the failed dump did not count
    expect(ok.ok).toBe(true);
    if (ok.ok) ok.finish(true, 3);
    t += 1000;
    expect(await h.startBackup()).toMatchObject({ ok: false, refusal: 'too_soon', status: 429 }); // a completed one does
    expect(q.lines.map((l) => l.msg)).toEqual([
      expect.stringMatching(/^\[backup\] refused busy 0 \d+$/),
      expect.stringMatching(/^\[backup\] failed error 0 \d+$/),
      expect.stringMatching(/^\[backup\] ok 3 \d+$/),
      expect.stringMatching(/^\[backup\] refused too_soon 0 \d+$/),
    ]);
  });

  it('a stalled reader is cut off at the ceiling: the stream is destroyed and the flag cleared', async () => {
    const payload = randomBytes(32 * 1024 * 1024); // far more than the socket buffers hold
    const fake = {
      driver: 'pglite' as const,
      sql: { query: async () => [], write: async () => [] },
      databaseBytes: async () => 1024,
      dumpDataDir: async () => new Blob([payload]),
    };
    const q = quietLog();
    const h = createHousekeeping({ persistence: fake, dataDir: null, options: { pruneTriviaDays: 0, pruneSessions: true, diskWarnPct: 70 }, log: q.log, freemem: () => 8 * 1024 ** 3, backupMaxStreamMs: 400 });
    let sending: Promise<void> | null = null;
    const server = http.createServer((_req, res) => {
      sending = (async () => {
        const b = await h.startBackup();
        if (b.ok) await sendBackup(b, res);
      })();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as AddressInfo).port;
    // A client that sends the request and never reads the body.
    const sock = net.connect(port, '127.0.0.1');
    sock.pause();
    const closed = new Promise<void>((r) => sock.once('close', () => r()));
    sock.on('error', () => undefined);
    sock.write('GET /backup HTTP/1.1\r\nHost: x\r\n\r\n');
    const t0 = Date.now();
    while (!sending) await new Promise((r) => setTimeout(r, 10));
    expect(await Promise.race([sending, new Promise((r) => setTimeout(() => r('hung'), 5000))])).not.toBe('hung');
    expect(Date.now() - t0).toBeLessThan(4000);
    sock.resume(); // drain what was buffered; the server side is gone
    await Promise.race([closed, new Promise((r) => setTimeout(r, 5000))]);
    expect(sock.destroyed || sock.readableEnded).toBe(true);
    expect(q.lines.some((l) => /^\[backup\] failed timeout \d+ \d+$/.test(l.msg))).toBe(true);
    // The flag is cleared: the next attempt is not 409 (it is 429: that dump completed).
    expect(await h.startBackup()).toMatchObject({ ok: false, refusal: 'too_soon', status: 429 });
    sock.destroy();
    await new Promise((r) => server.close(r));
  });

  it('a temp-dir PGlite: database bytes = the data directory, a real dump restores into a fresh database', async () => {
    const dir = tmp('elsewhere-hk-');
    const p = createPersistence({ dataDir: dir });
    await p.init();
    await seed(p);
    await p.flush();
    const bytes = await p.databaseBytes();
    const du = Number(execFileSync('du', ['-sb', path.join(dir, 'pglite')]).toString().split(/\s/)[0]);
    expect(bytes).toBeGreaterThan(1_000_000);
    expect(Math.abs(bytes - du) / du).toBeLessThan(0.1); // du also counts directory entries
    const { h } = hk(p, {}, { dataDir: dir, freemem: () => 8 * 1024 ** 3 });
    const d = await h.disk();
    expect(d.volume).not.toBeNull();
    expect(d.volume!.totalBytes).toBeGreaterThan(0);
    const b = await h.startBackup();
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    const gz = Buffer.from(await b.blob.arrayBuffer());
    b.finish(true, gz.length);
    expect(gz[0]).toBe(0x1f);
    expect(gz[1]).toBe(0x8b);
    expect(gunzipSync(gz).length).toBeGreaterThan(gz.length);
    // Restore: unpack into a fresh DATA_DIR and open it like the server does; compare.
    const restored = tmp('elsewhere-hk-restore-');
    fs.mkdirSync(path.join(restored, 'pglite'));
    fs.writeFileSync(path.join(restored, 'backup.tar.gz'), gz);
    execFileSync('tar', ['-xzf', path.join(restored, 'backup.tar.gz'), '-C', path.join(restored, 'pglite')], { stdio: 'ignore' });
    const r = createPersistence({ dataDir: restored });
    await r.init();
    expect(await snapshotOthers(r)).toEqual(await snapshotOthers(p));
    expect(await ids(r, 'world_events')).toEqual(await ids(p, 'world_events'));
    expect(await ids(r, 'sessions')).toEqual(await ids(p, 'sessions'));
    await r.close();
    // The same file also opens with PGlite's own loadDataDir (the other restore route in DEPLOY.md).
    const { PGlite } = await import('@electric-sql/pglite');
    const viaLoad = await PGlite.create({ loadDataDir: new Blob([gz], { type: 'application/gzip' }) });
    expect(Number((await viaLoad.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM world_events')).rows[0]!.n)).toBe((await ids(p, 'world_events')).length);
    expect((await viaLoad.query<{ id: string }>("SELECT id FROM build_pieces")).rows.map((x) => x.id)).toEqual(['piece-1']);
    await viaLoad.close();
    await p.close();
  });
});

// ---------------------------------------------------------------------------
// The two routes, end to end over HTTP (a real express app with the API router; memory PGlite).
// ---------------------------------------------------------------------------
const ADMIN = 'dw-admin-token-0123456789abcdef';
describe('admin routes /api/admin/disk and /api/admin/backup', { timeout: 120_000 }, () => {
  let base = '';
  let close: () => Promise<void> = async () => {};
  let ENV: { adminToken: string | undefined };
  beforeAll(async () => {
    process.env.ADMIN_TOKEN = ADMIN;
    const express = (await import('express')).default;
    ENV = (await import('../src/env.js')).ENV as unknown as { adminToken: string | undefined };
    ENV.adminToken = ADMIN;
    const { createApiRouter } = await import('../src/http/api.js');
    const { initServices } = await import('../src/services.js');
    const svc = await initServices({ persistence: createPersistence({ dataDir: 'memory://' }) });
    const app = express();
    app.use(createApiRouter());
    const server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = async () => {
      svc.housekeeping.stop();
      svc.gazette.stop();
      await new Promise((r) => server.close(r));
      await svc.persistence.close();
    };
  }, 60_000);
  afterAll(() => close(), 60_000);

  const get = (p: string, token?: string) => fetch(base + p, token ? { headers: { authorization: `Bearer ${token}` } } : {});

  it('404 when ADMIN_TOKEN is unset; 401 without a token, with a wrong one, or with a player’s session token', async () => {
    ENV.adminToken = undefined;
    for (const p of ['/api/admin/disk', '/api/admin/backup']) {
      expect((await get(p)).status).toBe(404);
      expect((await get(p, ADMIN)).status).toBe(404);
    }
    ENV.adminToken = ADMIN;
    const guest = (await (await fetch(`${base}/api/session/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Player' }) })).json()) as { token: string };
    expect(typeof guest.token).toBe('string');
    for (const p of ['/api/admin/disk', '/api/admin/backup', '/api/admin/disk?dryRun=1']) {
      expect((await get(p)).status).toBe(401);
      expect((await get(p, 'wrong-token-wrong-token-wrong')).status).toBe(401);
      expect((await get(p, guest.token)).status).toBe(401);
      expect((await fetch(base + p, { headers: { 'x-admin-token': guest.token } })).status).toBe(401);
    }
  });

  it('200: the disk report; dryRun parsed strictly (1 only)', async () => {
    const r = await get('/api/admin/disk', ADMIN);
    expect(r.status).toBe(200);
    const body = (await r.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['database', 'housekeeping', 'tables', 'volume']);
    const dry = (await (await get('/api/admin/disk?dryRun=1', ADMIN)).json()) as { wouldPrune: unknown };
    expect(dry.wouldPrune).toEqual({ events: 0, sessions: 0 });
    for (const bad of ['yes', 'true', '0', '1&dryRun=1']) expect((await get(`/api/admin/disk?dryRun=${bad}`, ADMIN)).status).toBe(400);
  });

  it('200: the backup is a non-empty gzip attachment; a second within 10 minutes is 429', async () => {
    const r = await get('/api/admin/backup', ADMIN);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('application/gzip');
    expect(r.headers.get('content-disposition')).toMatch(/^attachment; filename="elsewhere-\d{8}-\d{4}\.tar\.gz"$/);
    expect(r.headers.get('cache-control')).toBe('no-store');
    const buf = Buffer.from(await r.arrayBuffer());
    expect(buf.length).toBeGreaterThan(1000);
    expect(Number(r.headers.get('content-length'))).toBe(buf.length);
    expect([buf[0], buf[1]]).toEqual([0x1f, 0x8b]);
    expect(gunzipSync(buf).includes(Buffer.from(ADMIN))).toBe(false); // the token never reaches the database
    const again = await get('/api/admin/backup', ADMIN);
    expect(again.status).toBe(429);
    expect(Number(again.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(((await again.json()) as { error: { code: string } }).error.code).toBe('rate_limited');
  });
});
