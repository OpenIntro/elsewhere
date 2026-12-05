/**
 * Brief DW: disk report, warnings, nightly pruning (boundaries, batches, window, budget), backup refusals,
 * and a dump that loads back into a fresh PGlite with the same rows. PGlite in temp dirs.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { newGuestProfile } from '../src/auth/index.js';
import { housekeepingEnvFrom } from '../src/env.js';
import { HOUSEKEEPING, REPORT_TABLES, createHousekeeping, dirSize, isBackupRefusal, machineMemory, weekStartOf, type HousekeepingDeps, type HousekeepingOptions } from '../src/housekeeping/index.js';
import { createPersistence, type PersistenceService } from '../src/persistence/index.js';

const DAY = 86_400_000;
const dirs: string[] = [];
const open: PersistenceService[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-hk-'));
  dirs.push(d);
  return d;
};
afterAll(async () => {
  await Promise.all(open.map((p) => p.close().catch(() => undefined)));
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
}, 120_000);

async function world(): Promise<{ p: PersistenceService; dir: string }> {
  const dir = tmp();
  const p = createPersistence({ dataDir: dir });
  await p.init();
  open.push(p);
  return { p, dir };
}

const OPTS: HousekeepingOptions = { warnPct: 70, pruneTriviaDays: null, pruneSessions: true, backupMaxMb: 300 };
function hk(p: PersistenceService, dir: string, extra: Partial<HousekeepingDeps> & { options?: Partial<HousekeepingOptions> } = {}) {
  const logs: string[] = [];
  const warns: string[] = [];
  const sleeps: number[] = [];
  const h = createHousekeeping({
    persistence: p,
    dataDir: dir,
    log: (l) => logs.push(l),
    warn: (l) => warns.push(l),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    ...extra,
    options: { ...OPTS, ...extra.options },
  });
  return { h, logs, warns, sleeps };
}

let seq = 0;
async function event(p: PersistenceService, ts: number, significance: number) {
  const id = `e${String(++seq).padStart(8, '0')}`;
  await p.sql.write('INSERT INTO world_events (id, ts, kind, significance) VALUES ($1, $2, $3, $4)', [id, ts, 'test', significance]);
  return id;
}
async function manyEvents(p: PersistenceService, n: number, ts: number, significance = 0) {
  await p.sql.write(`INSERT INTO world_events (id, ts, kind, significance) SELECT 'm' || $3 || '-' || g, $1, 'test', $2 FROM generate_series(1, ${n}) g`, [ts, significance, String(++seq)]);
}
const ids = async (p: PersistenceService, table: string, col = 'id') => (await p.sql.query<{ id: string }>(`SELECT ${col} AS id FROM ${table} ORDER BY ${col}`)).map((r) => r.id);
async function counts(p: PersistenceService) {
  const out: Record<string, number> = {};
  for (const t of [...REPORT_TABLES, 'homes', 'reports', 'sanctions', 'gazette_issues']) out[t] = Number((await p.sql.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM ${t}`))[0]!.n);
  return out;
}
async function seedOthers(p: PersistenceService, t: number) {
  const prof = newGuestProfile('Fern');
  await p.profiles.save(prof);
  await p.sql.write(`INSERT INTO build_pieces (id, kind, variant, x2, z2, rot, level, y, owner_id, owner_name, created_at) VALUES ('pc1', 'wall', 'cream', 2, 4, 0, 0, 0, $1, 'Fern', $2), ('pc2', 'doorway', 'cream', 4, 4, 1, 0, 0, $1, 'Fern', $2)`, [prof.id, t - 400 * DAY]);
  await p.sql.write(`INSERT INTO homes (profile_id, door_piece_id, show_on_map, created_at) VALUES ($1, 'pc2', true, $2)`, [prof.id, t - 300 * DAY]);
  await p.sql.write(`INSERT INTO mail_notes (id, mailbox_id, from_profile_id, from_name, text, ts) VALUES ('mn1', 'mb', $1, 'Fern', 'An old letter', $2)`, [prof.id, t - 500 * DAY]);
  await p.sql.write(
    `INSERT INTO activity_notes (id, board_id, profile_id, author_name, text, created_at, expires_at, removed_at) VALUES ('an1', 'notices', $1, 'Fern', 'Old notice', $2, $2, $2), ('an2', 'gatherings', $1, 'Fern', '{"title":"x"}', $2, $2, NULL)`,
    [prof.id, t - 400 * DAY],
  );
  await p.worldState.setKv('old-thing', { t: t - 400 * DAY });
  await p.worldState.addToSet('fountain', 'someone');
  return prof;
}

describe('housekeeping env (PRUNE_TRIVIA_DAYS, PRUNE_SESSIONS, DISK_WARN_PCT, BACKUP_MAX_MB)', () => {
  it('defaults: warn at 70 %, trivia off, sessions on, backups up to 300 MB', () => {
    const warns: string[] = [];
    expect(housekeepingEnvFrom({}, (m) => warns.push(m))).toEqual({ warnPct: 70, pruneTriviaDays: null, pruneSessions: true, backupMaxMb: 300, memoryWarnPct: 80, memoryLimitMb: null, memoryProfile: false });
    expect(warns).toEqual([]);
  });
  it('PRUNE_TRIVIA_DAYS below 14, zero, negative or not a number: off with exactly one warning each', () => {
    for (const v of ['5', '0', '-3', 'abc', '13', '14.5']) {
      const warns: string[] = [];
      expect(housekeepingEnvFrom({ PRUNE_TRIVIA_DAYS: v }, (m) => warns.push(m)).pruneTriviaDays).toBeNull();
      expect(warns).toHaveLength(1);
      expect(warns[0]).toContain('minimum 14');
    }
    expect(housekeepingEnvFrom({ PRUNE_TRIVIA_DAYS: '14' }, () => undefined).pruneTriviaDays).toBe(14);
    expect(housekeepingEnvFrom({ PRUNE_TRIVIA_DAYS: '90' }, () => undefined).pruneTriviaDays).toBe(90);
  });
  it('PRUNE_SESSIONS=0 keeps them; junk warns and stays on; DISK_WARN_PCT / BACKUP_MAX_MB parse', () => {
    expect(housekeepingEnvFrom({ PRUNE_SESSIONS: '0' }).pruneSessions).toBe(false);
    const warns: string[] = [];
    const e = housekeepingEnvFrom({ PRUNE_SESSIONS: 'maybe', DISK_WARN_PCT: '60', BACKUP_MAX_MB: '120' }, (m) => warns.push(m));
    expect(e).toEqual({ warnPct: 60, pruneTriviaDays: null, pruneSessions: true, backupMaxMb: 120, memoryWarnPct: 80, memoryLimitMb: null, memoryProfile: false });
    expect(warns).toHaveLength(1);
    expect(housekeepingEnvFrom({ DISK_WARN_PCT: '150', BACKUP_MAX_MB: '-1' }, () => undefined)).toMatchObject({ warnPct: 70, backupMaxMb: 300 });
  });
});

describe('housekeeping pruning', { timeout: 60_000 }, () => {
  it('trivia: only significance 0 strictly older than the cut-off; never significance >= 1; nothing in other tables', async () => {
    const { p, dir } = await world();
    const now = Date.UTC(2027, 0, 10, 3, 0);
    const cutoff = now - 30 * DAY;
    const prof = await seedOthers(p, now);
    const gone = [await event(p, cutoff - 1, 0), await event(p, cutoff - 100 * DAY, 0)];
    const kept = [await event(p, cutoff, 0), await event(p, cutoff + 1, 0), await event(p, cutoff - 100 * DAY, 1), await event(p, cutoff - 100 * DAY, 2), await event(p, cutoff - 100 * DAY, 3), await event(p, now, 0)];
    await p.sessions.create({ tokenHash: 'live', profileId: prof.id, kind: 'guest', createdAt: now - 400 * DAY, expiresAt: now + DAY, revokedAt: null });
    const before = await counts(p);
    const { h } = hk(p, dir, { now: () => now, options: { pruneTriviaDays: 30 } });
    const dry = await h.pruneDryRun();
    expect(dry).toMatchObject({ trivia: 2, sessions: 0, triviaBefore: cutoff });
    const run = await h.pruneNow();
    expect(run).toMatchObject({ trivia: 2, sessions: 0, stopped: false });
    const left = await ids(p, 'world_events');
    for (const id of gone) expect(left).not.toContain(id);
    for (const id of kept) expect(left).toContain(id);
    const after = await counts(p);
    expect(after).toEqual({ ...before, world_events: before.world_events! - 2 });
  });

  it('trivia is off unless PRUNE_TRIVIA_DAYS >= 14 is set (null, or 5 passed straight in)', async () => {
    const { p, dir } = await world();
    const now = Date.UTC(2027, 0, 10, 3, 0);
    await event(p, now - 400 * DAY, 0);
    for (const days of [null, 5, 13]) {
      const { h, logs } = hk(p, dir, { now: () => now, options: { pruneTriviaDays: days } });
      expect((await h.pruneDryRun()).trivia).toBeNull();
      const run = await h.pruneNow();
      expect(run.trivia).toBe(0);
      expect(logs.at(-1)).toContain('trivia off');
      expect((await h.disk()).line).toContain('Pruning: trivia off, sessions on.');
    }
    expect(await ids(p, 'world_events')).toHaveLength(1);
  });

  it('sessions: expired or revoked more than 30 days ago go; unexpired unrevoked and recently dead stay', async () => {
    const { p, dir } = await world();
    const now = Date.UTC(2027, 0, 10, 3, 0);
    const cut = now - 30 * DAY;
    const prof = newGuestProfile('Moss');
    await p.profiles.save(prof);
    const s = (tokenHash: string, expiresAt: number, revokedAt: number | null) => p.sessions.create({ tokenHash, profileId: prof.id, kind: 'guest', createdAt: now - 900 * DAY, expiresAt, revokedAt });
    await s('expired-long-ago', cut - 1, null);
    await s('revoked-long-ago', now + 90 * DAY, cut - 1);
    await s('expired-at-cutoff', cut, null);
    await s('expired-yesterday', now - DAY, null);
    await s('revoked-yesterday', now + 90 * DAY, now - DAY);
    await s('live', now + DAY, null);
    await s('live-old', now + 1, null);
    const { h } = hk(p, dir, { now: () => now });
    expect((await h.pruneDryRun()).sessions).toBe(2);
    expect((await h.pruneNow()).sessions).toBe(2);
    expect(await ids(p, 'sessions', 'token_hash')).toEqual(['expired-at-cutoff', 'expired-yesterday', 'live', 'live-old', 'revoked-yesterday']);
    // PRUNE_SESSIONS=0: nothing.
    await s('expired-long-ago-2', cut - DAY, null);
    const off = hk(p, dir, { now: () => now, options: { pruneSessions: false } });
    expect((await off.h.pruneDryRun()).sessions).toBeNull();
    expect((await off.h.pruneNow()).sessions).toBe(0);
    expect(await ids(p, 'sessions', 'token_hash')).toContain('expired-long-ago-2');
  });

  it('batches of 500 with a 200 ms pause; the dry-run count equals what the run then deletes', async () => {
    const { p, dir } = await world();
    const now = Date.UTC(2027, 0, 10, 3, 0);
    await manyEvents(p, 1234, now - 60 * DAY);
    await manyEvents(p, 50, now - 60 * DAY, 1);
    const { h, sleeps } = hk(p, dir, { now: () => now, options: { pruneTriviaDays: 14, pruneSessions: false } });
    const dry = await h.pruneDryRun();
    expect(dry.trivia).toBe(1234);
    const run = await h.pruneNow();
    expect(run.batches).toEqual([500, 500, 234]);
    expect(run.trivia).toBe(dry.trivia);
    expect(sleeps).toEqual([HOUSEKEEPING.pauseMs, HOUSEKEEPING.pauseMs]);
    expect((await h.pruneDryRun()).trivia).toBe(0);
    expect(await ids(p, 'world_events')).toHaveLength(50);
  });

  it('a run stops after 60 s and the next run continues', async () => {
    const { p, dir } = await world();
    let t = Date.UTC(2027, 0, 10, 3, 0);
    await manyEvents(p, 1600, t - 60 * DAY);
    // Each pause costs 25 s of (fake) clock: 500 @0 s, 500 @25 s, 500 @50 s, then 75 s >= 60 s → stop.
    const { h } = hk(p, dir, {
      now: () => t,
      sleep: async () => {
        t += 25_000;
      },
      options: { pruneTriviaDays: 14 },
    });
    const first = await h.pruneNow();
    expect(first).toMatchObject({ trivia: 1500, stopped: true, batches: [500, 500, 500] });
    const second = await h.pruneNow();
    expect(second).toMatchObject({ trivia: 100, stopped: false });
  });

  it('runs once per night, only inside 02:30-04:30 UTC', async () => {
    const { p, dir } = await world();
    let t = Date.UTC(2027, 0, 10, 2, 29);
    const { h } = hk(p, dir, { now: () => t });
    expect(await h.tick()).toBeNull();
    t = Date.UTC(2027, 0, 10, 2, 30);
    expect(await h.tick()).not.toBeNull();
    t = Date.UTC(2027, 0, 10, 3, 45);
    expect(await h.tick()).toBeNull();
    t = Date.UTC(2027, 0, 11, 4, 30);
    expect(await h.tick()).toBeNull();
    t = Date.UTC(2027, 0, 11, 12, 0);
    expect(await h.tick()).toBeNull();
    t = Date.UTC(2027, 0, 12, 4, 29);
    expect(await h.tick()).not.toBeNull();
    // Both kinds off: never runs.
    const off = hk(p, dir, { now: () => Date.UTC(2027, 0, 13, 3, 0), options: { pruneSessions: false, pruneTriviaDays: null } });
    expect(await off.h.tick()).toBeNull();
  });
});

describe('housekeeping disk report and warnings', { timeout: 60_000 }, () => {
  it('reports the volume, the directory, the database, every table, the oldest event and the last 7 days', async () => {
    const { p, dir } = await world();
    const now = Date.now();
    await seedOthers(p, now);
    await event(p, Date.UTC(2026, 4, 2, 12), 1);
    await manyEvents(p, 1200, now - DAY);
    const { h } = hk(p, dir, { now: () => now });
    const r = await h.disk();
    expect(r.driver).toBe('pglite');
    expect(r.volume?.totalBytes).toBeGreaterThan(0);
    expect(r.pgliteDir?.bytes).toBeGreaterThan(1_000_000);
    expect(r.databaseBytes).toBeGreaterThan(0);
    expect(r.tables.map((t) => t.name).sort()).toEqual([...REPORT_TABLES].sort());
    expect(r.tables.find((t) => t.name === 'world_events')?.rows).toBe(1201);
    expect(r.tables.find((t) => t.name === 'build_pieces')?.rows).toBe(2);
    expect(r.oldestEventTs).toBe(Date.UTC(2026, 4, 2, 12));
    expect(r.eventsLast7Days).toBe(1200);
    expect(r.line).toMatch(/^Volume [\d.]+ [kMG]?B, [\d.]+ [kMG]?B used \(\d+ %\)\. Database [\d.]+ [kMG]?B/);
    expect(r.line).toContain('Last 7 days: 1,200 events.');
    expect(r.line).toContain('(oldest 2026-05-02)');
    expect(r.line).toContain('Pruning: trivia off, sessions on.');
    expect(r.pruning).toEqual({ triviaDays: null, sessions: true, lastRun: null });
    expect(r.warnings).toEqual([]);
  });

  it('warns once per UTC day per kind: above DISK_WARN_PCT, louder above 85 %, and above 4,000 events in 7 days', async () => {
    const { p, dir } = await world();
    let t = Date.now();
    const { h, warns } = hk(p, dir, { now: () => t, options: { warnPct: 1 } });
    const first = await h.checkWarnings();
    expect(first).toHaveLength(1);
    expect(first[0]).toMatch(/^\[disk\] the volume is \d+ % full/);
    expect(await h.checkWarnings()).toEqual([]);
    await manyEvents(p, 4001, t - DAY);
    const events = await h.checkWarnings();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatch(/^\[disk\] the last 7 days hold 4,001 events/);
    t += DAY;
    expect(await h.checkWarnings()).toHaveLength(2);
    expect(warns.every((w) => w.startsWith('[disk]'))).toBe(true);
    // The loud line: a volume that reads 90 % full.
    const statfs = vi.spyOn(fs.promises, 'statfs').mockResolvedValue({ type: 0, bsize: 4096, blocks: 1000, bfree: 100, bavail: 100, files: 0, ffree: 0 } as unknown as fs.StatsFs);
    try {
      const loud = hk(p, dir, { now: () => t });
      const lines = await loud.h.checkWarnings();
      expect(lines.filter((l) => l.startsWith('[disk] the volume is 90 % full'))).toHaveLength(1);
      expect(lines.filter((l) => l.startsWith('[disk] WARNING: THE VOLUME IS 90 % FULL'))).toHaveLength(1);
      expect(await loud.h.checkWarnings()).toEqual([]);
    } finally {
      statfs.mockRestore();
    }
  });
});

describe('housekeeping backup', { timeout: 120_000 }, () => {
  const drain = async (s: NodeJS.ReadableStream) => {
    const parts: Buffer[] = [];
    for await (const c of s) parts.push(Buffer.from(c as Buffer));
    return Buffer.concat(parts);
  };

  it('refuses while one runs (409), within 10 min of the last (429), too big (413), not enough memory (413), on Postgres (501)', async () => {
    const { p, dir } = await world();
    let t = Date.now();
    const { h, logs } = hk(p, dir, { now: () => t, rss: () => 200 * 1024 * 1024 });
    const first = await h.backup('203.0.113.7');
    expect(isBackupRefusal(first)).toBe(false);
    const running = await h.backup();
    expect(running).toMatchObject({ refused: 'running', status: 409 });
    if (isBackupRefusal(first)) throw new Error('unreachable');
    const bytes = await drain(first.stream);
    await new Promise((r) => setImmediate(r));
    expect(bytes.length).toBe(first.bytes);
    expect(bytes[0]).toBe(0x1f);
    expect(bytes[1]).toBe(0x8b);
    expect(logs.some((l) => l.startsWith('[backup] started for 203.0.113.7'))).toBe(true);
    expect(logs.some((l) => /^\[backup\] sent .* to 203\.0\.113\.7 in \d+ ms .*event-loop stall max \d+ ms; rss \d+ → \d+ \(peak\) → \d+ MB$/.test(l))).toBe(true);
    t += 9 * 60_000;
    expect(await h.backup()).toMatchObject({ refused: 'too_soon', status: 429, retryAfterSeconds: 60 });
    t += 61_000;
    const again = await h.backup();
    expect(isBackupRefusal(again)).toBe(false);
    if (!isBackupRefusal(again)) await drain(again.stream);

    const big = hk(p, dir, { options: { backupMaxMb: 1 } });
    const tooBig = await big.h.backup();
    expect(tooBig).toMatchObject({ refused: 'too_big', status: 413, code: 'bad_request' });
    expect(isBackupRefusal(tooBig) && tooBig.message).toContain('BACKUP_MAX_MB (1 MB)');

    // Brief MM: the ceiling is 0.85 × the machine (here a pretend 1,000 MB machine).
    const ceiling = HOUSEKEEPING.memoryCeilingShare * 1000 * 1024 * 1024;
    // (disk() now also writes the weekly memory row once: measure the directory after it.)
    expect((await big.h.disk()).pgliteDir!.bytes).toBeGreaterThan(0);
    const dirBytes = (await dirSize(path.join(dir, 'pglite'))).bytes;
    const tight = hk(p, dir, { rss: () => ceiling - 2 * dirBytes + 1, options: { memoryLimitMb: 1000 } });
    expect(await tight.h.backup()).toMatchObject({ refused: 'memory', status: 413 });
    const fits = hk(p, dir, { rss: () => ceiling - 2 * dirBytes - 4096, options: { memoryLimitMb: 1000 } });
    const ok = await fits.h.backup();
    expect(isBackupRefusal(ok)).toBe(false);
    if (!isBackupRefusal(ok)) await drain(ok.stream);

    const pg = hk(p, dir, { databaseUrl: 'postgres://example.invalid/db' });
    expect(await pg.h.backup()).toMatchObject({ refused: 'postgres', status: 501, code: 'not_implemented' });
  });

  it('a dump loads into a fresh directory with identical build_pieces, homes, mail_notes and activity_notes rows', async () => {
    const { p, dir } = await world();
    const now = Date.now();
    await seedOthers(p, now);
    await manyEvents(p, 300, now - DAY);
    // The test process holds many databases: the memory guard reads a server-sized rss here.
    const { h } = hk(p, dir, { rss: () => 200 * 1024 * 1024 });
    const out = await h.backup();
    if (isBackupRefusal(out)) throw new Error(out.message);
    const bytes = await drain(out.stream);
    // A write after the dump is not in it.
    await p.sql.write(`INSERT INTO mail_notes (id, mailbox_id, from_profile_id, from_name, text, ts) VALUES ('after', 'mb', 'x', 'X', 'later', 1)`);
    const target = path.join(tmp(), 'restored', 'pglite');
    fs.mkdirSync(target, { recursive: true });
    const db = await PGlite.create(target, { loadDataDir: new Blob([bytes]) });
    try {
      for (const [table, order] of [
        ['build_pieces', 'id'],
        ['homes', 'profile_id'],
        ['mail_notes', 'id'],
        ['activity_notes', 'id'],
        ['profiles', 'id'],
      ] as const) {
        const orig = (await p.sql.query(`SELECT * FROM ${table} ORDER BY ${order}`)).filter((r) => r.id !== 'after');
        const back = (await db.query(`SELECT * FROM ${table} ORDER BY ${order}`)).rows;
        expect(back, table).toEqual(orig);
        expect(back.length, table).toBeGreaterThan(0);
      }
      expect((await db.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM world_events')).rows[0]!.n).toBe(300);
    } finally {
      await db.close();
    }
  });
});

describe('admin routes /api/admin/disk and /api/admin/backup', { timeout: 60_000 }, () => {
  async function serve(adminToken: string | undefined) {
    vi.resetModules();
    if (adminToken) process.env.ADMIN_TOKEN = adminToken;
    else delete process.env.ADMIN_TOKEN;
    const express = (await import('express')).default;
    const { createApiRouter } = await import('../src/http/api.js');
    const { initServices } = await import('../src/services.js');
    const { createPersistence: cp } = await import('../src/persistence/index.js');
    const svc = await initServices({ persistence: cp({ dataDir: 'memory://' }) });
    const app = express();
    app.use(createApiRouter());
    const srv = app.listen(0);
    await new Promise((r) => srv.once('listening', r));
    const base = `http://localhost:${(srv.address() as AddressInfo).port}`;
    return {
      base,
      async close() {
        svc.housekeeping.stop();
        svc.gazette.stop();
        await new Promise((r) => srv.close(r));
        await svc.persistence.close();
      },
    };
  }

  it('without ADMIN_TOKEN configured both answer 404 exactly like an unknown route', async () => {
    const s = await serve(undefined);
    try {
      const unknown = await fetch(`${s.base}/api/admin/nothing-here`);
      const unknownBody = await unknown.text();
      for (const route of ['/api/admin/disk', '/api/admin/disk?prune=dry', '/api/admin/backup']) {
        for (const headers of [{}, { authorization: 'Bearer some-token-0123456789' }]) {
          const r = await fetch(s.base + route, { headers });
          expect(r.status, route).toBe(404);
          expect(await r.text()).toBe(unknownBody);
        }
      }
    } finally {
      await s.close();
    }
  });

  it('with ADMIN_TOKEN: a missing or wrong token is 401 with nothing else in the body; the right one answers', async () => {
    const ADMIN = 'hk-admin-token-0123456789abcdef';
    const s = await serve(ADMIN);
    try {
      for (const route of ['/api/admin/disk', '/api/admin/disk?prune=dry', '/api/admin/backup']) {
        for (const headers of [{}, { authorization: 'Bearer wrong-token' }, { 'x-admin-token': `${ADMIN}x` }, { authorization: ADMIN }]) {
          const r = await fetch(s.base + route, { headers });
          expect(r.status, `${route} ${JSON.stringify(headers)}`).toBe(401);
          expect(r.headers.get('content-disposition')).toBeNull();
          expect(await r.json()).toEqual({ error: { code: 'unauthorized', message: 'Admin token required' } });
        }
      }
      const ok = await fetch(`${s.base}/api/admin/disk?prune=dry`, { headers: { authorization: `Bearer ${ADMIN}` } });
      expect(ok.status).toBe(200);
      const body = (await ok.json()) as { line: string; prune: { trivia: number | null; sessions: number }; memory: { line: string; machineBytes: number; backupFitsNow: boolean } };
      expect(body.line).toContain('Pruning: trivia off, sessions on.');
      // Brief MM: the memory block rides on the same admin-only route (404 / 401 above).
      expect(body.memory.line).toMatch(/^Memory: .* of .*; peak this week .*\(the Node process only\)\./);
      expect(body.memory.machineBytes).toBeGreaterThan(0);
      expect(typeof body.memory.backupFitsNow).toBe('boolean');
      expect(body.prune).toMatchObject({ trivia: null, sessions: 0 });
      // One report per 10 s per process.
      const soon = await fetch(`${s.base}/api/admin/disk`, { headers: { authorization: `Bearer ${ADMIN}` } });
      expect(soon.status).toBe(429);
      // The test process holds many databases: let the memory guard read a server-sized rss.
      const real = process.memoryUsage();
      const mem = vi.spyOn(process, 'memoryUsage').mockReturnValue({ ...real, rss: 200 * 1024 * 1024 });
      const b = await fetch(`${s.base}/api/admin/backup`, { headers: { authorization: `Bearer ${ADMIN}` } }).finally(() => mem.mockRestore());
      expect(b.status).toBe(200);
      expect(b.headers.get('content-disposition')).toMatch(/^attachment; filename="elsewhere-\d{4}-\d{2}-\d{2}\.tar\.gz"$/);
      const bytes = Buffer.from(await b.arrayBuffer());
      expect(bytes.length).toBe(Number(b.headers.get('content-length')));
      expect(bytes.includes(Buffer.from(ADMIN))).toBe(false);
      const again = await fetch(`${s.base}/api/admin/backup`, { headers: { authorization: `Bearer ${ADMIN}` } });
      expect(again.status).toBe(429);
      expect(Number(again.headers.get('retry-after'))).toBeGreaterThan(500);
    } finally {
      await s.close();
    }
  });
});

// ---------------------------------------------------------------------------
// Brief MM: the server's memory.
// ---------------------------------------------------------------------------

const MB = 1024 * 1024;
const fakeUsage = (rss: number, heapUsed = 100 * MB): NodeJS.MemoryUsage => ({ rss, heapUsed, heapTotal: heapUsed + 20 * MB, external: 50 * MB, arrayBuffers: 40 * MB });

describe('housekeeping memory env (MEMORY_WARN_PCT, MEMORY_LIMIT_MB, MEMORY_PROFILE)', () => {
  it('junk MEMORY_WARN_PCT (abc, -5, 200, 0) is 80 with exactly one warning; 1..99 parse', () => {
    for (const v of ['abc', '-5', '200', '0', '100']) {
      const warns: string[] = [];
      expect(housekeepingEnvFrom({ MEMORY_WARN_PCT: v }, (m) => warns.push(m)).memoryWarnPct, v).toBe(80);
      expect(warns, v).toHaveLength(1);
      expect(warns[0]).toContain('MEMORY_WARN_PCT');
    }
    expect(housekeepingEnvFrom({ MEMORY_WARN_PCT: '65' }, () => undefined).memoryWarnPct).toBe(65);
  });
  it('MEMORY_LIMIT_MB=0 or junk is ignored with one warning; a positive number is used; MEMORY_PROFILE=1 only', () => {
    for (const v of ['0', '-1', 'lots']) {
      const warns: string[] = [];
      expect(housekeepingEnvFrom({ MEMORY_LIMIT_MB: v }, (m) => warns.push(m)).memoryLimitMb, v).toBeNull();
      expect(warns, v).toHaveLength(1);
    }
    expect(housekeepingEnvFrom({ MEMORY_LIMIT_MB: '1024' }, () => undefined).memoryLimitMb).toBe(1024);
    expect(housekeepingEnvFrom({ MEMORY_PROFILE: '1' }).memoryProfile).toBe(true);
    expect(housekeepingEnvFrom({ MEMORY_PROFILE: 'yes' }).memoryProfile).toBe(false);
  });
});

describe('housekeeping memory: machine size, report, warnings', { timeout: 60_000 }, () => {
  it('machine size: MEMORY_LIMIT_MB, else a cgroup memory.max that is a number, else os.totalmem() (max, missing, junk, above the machine)', () => {
    const d = tmp();
    const file = path.join(d, 'memory.max');
    const total = () => 16 * 1024 * MB;
    expect(machineMemory(512, file, total)).toEqual({ bytes: 512 * MB, source: 'MEMORY_LIMIT_MB' });
    expect(machineMemory(null, file, total)).toEqual({ bytes: 16 * 1024 * MB, source: 'os' }); // missing
    fs.writeFileSync(file, 'max\n');
    expect(machineMemory(null, file, total)).toEqual({ bytes: 16 * 1024 * MB, source: 'os' });
    fs.writeFileSync(file, '1073741824\n');
    expect(machineMemory(null, file, total)).toEqual({ bytes: 1073741824, source: 'cgroup' });
    expect(machineMemory(256, file, total)).toEqual({ bytes: 256 * MB, source: 'MEMORY_LIMIT_MB' });
    fs.writeFileSync(file, String(64 * 1024 * MB));
    expect(machineMemory(null, file, total)).toEqual({ bytes: 16 * 1024 * MB, source: 'os' });
    fs.writeFileSync(file, 'garbage');
    expect(machineMemory(0, file, total).source).toBe('os');
    // The housekeeping reads the same file when asked.
    fs.writeFileSync(file, String(1024 * MB));
    return (async () => {
      const { p, dir } = await world();
      const { h } = hk(p, dir, { cgroupMemoryMax: file, usage: () => fakeUsage(512 * MB) });
      expect(h.memory()).toMatchObject({ machineBytes: 1024 * MB, machineSource: 'cgroup', rss: 512 * MB });
    })();
  });

  it('the memory block and line; peaks; at most one warning a UTC day above MEMORY_WARN_PCT; the daily [memory] line beside the disk check', async () => {
    const { p, dir } = await world();
    let t = Date.UTC(2026, 11, 2, 10); // Wednesday 2 December 2026
    let rss = 512 * MB;
    const { h, warns, logs } = hk(p, dir, { now: () => t, usage: () => fakeUsage(rss, 180 * MB), options: { memoryLimitMb: 1024 } });
    const r = await h.disk();
    expect(Object.keys(r.memory).sort()).toEqual(['arrayBuffers', 'backupFitsNow', 'external', 'heapTotal', 'heapUsed', 'line', 'machineBytes', 'machineSource', 'peakSinceBoot', 'rss', 'warnPct', 'weekPeak', 'weekStart'].sort());
    expect(r.memory).toMatchObject({ machineBytes: 1024 * MB, rss: 512 * MB, heapUsed: 180 * MB, peakSinceBoot: 512 * MB, weekPeak: 512 * MB, weekStart: Date.UTC(2026, 10, 30), warnPct: 80, backupFitsNow: true });
    expect(r.memory.line).toBe('Memory: 512 MB of 1.0 GB (50 %); peak this week 512 MB (since Mon 30 Nov, 00:00 UTC); JavaScript heap 180 MB, outside the heap 50 MB (the Node process only). A backup would fit now.');
    expect(warns).toEqual([]);
    rss = 900 * MB; // 88 %
    await h.sampleMemory();
    await h.sampleMemory();
    expect(warns).toHaveLength(1);
    expect(warns[0]).toMatch(/^\[memory\] the server uses 900 MB of 1\.0 GB \(88 %; warning above 80 %\)/);
    rss = 600 * MB;
    expect(h.memory()).toMatchObject({ rss: 600 * MB, peakSinceBoot: 900 * MB, weekPeak: 900 * MB });
    rss = 950 * MB;
    t += 86_400_000;
    await h.sampleMemory();
    expect(warns).toHaveLength(2); // the next UTC day
    // The daily line: once a UTC day, from the disk check, through the log (not a warning).
    await h.checkWarnings();
    await h.checkWarnings();
    expect(logs.filter((l) => l.startsWith('[memory] Memory: 950 MB of 1.0 GB'))).toHaveLength(1);
    t += 86_400_000;
    await h.checkWarnings();
    expect(logs.filter((l) => l.startsWith('[memory] Memory: '))).toHaveLength(2);
    // The disk route's 4,000-event warning no longer says the Gazette loses events.
    expect(h.memory().line).not.toContain('5,000');
  });

  it('the memory block holds no player data: only numbers and the line', async () => {
    const { p, dir } = await world();
    await seedOthers(p, Date.now());
    const { h } = hk(p, dir);
    const m = (await h.disk()).memory;
    for (const [k, v] of Object.entries(m)) {
      if (k === 'line') expect(v).toMatch(/^Memory: [^\n]*$/);
      else if (k === 'machineSource') expect(['MEMORY_LIMIT_MB', 'cgroup', 'os']).toContain(v);
      else if (k === 'backupFitsNow') expect(typeof v).toBe('boolean');
      else expect(typeof v, k).toBe('number');
    }
    expect(JSON.stringify(m)).not.toContain('Fern');
  });
});

describe('housekeeping memory: the weekly peak across restarts (world_kv housekeeping:memory_week)', { timeout: 60_000 }, () => {
  it('survives a restart within the week, rewritten at most once an hour, resets when the week turns', async () => {
    const { p, dir } = await world();
    let t = Date.UTC(2026, 11, 2, 10); // Wednesday
    let rss = 300 * MB;
    const writes: unknown[] = [];
    const setKv = p.worldState.setKv.bind(p.worldState);
    p.worldState.setKv = async (k, v) => {
      if (k === HOUSEKEEPING.memoryWeekKey) writes.push(v);
      return setKv(k, v);
    };
    const opts = { now: () => t, usage: () => fakeUsage(rss), options: { memoryLimitMb: 1024 } };
    const a = hk(p, dir, opts).h;
    await a.sampleMemory();
    expect(writes).toEqual([{ weekStart: Date.UTC(2026, 10, 30), peak: 300 * MB }]);
    rss = 700 * MB;
    t += 10 * 60_000;
    await a.sampleMemory();
    expect(writes).toHaveLength(1); // not within the hour
    t += 51 * 60_000;
    await a.sampleMemory();
    expect(writes).toHaveLength(2); // an hour later, and it grew
    t += 2 * 3_600_000;
    await a.sampleMemory();
    expect(writes).toHaveLength(2); // nothing new to write
    expect(await p.worldState.getKv(HOUSEKEEPING.memoryWeekKey)).toEqual({ weekStart: Date.UTC(2026, 10, 30), peak: 700 * MB });

    // A restart on Friday: a fresh process at 200 MB still says 700 MB this week; since boot is its own.
    t = Date.UTC(2026, 11, 4, 9);
    rss = 200 * MB;
    const b = hk(p, dir, opts).h;
    const after = await b.sampleMemory();
    expect(after).toMatchObject({ weekPeak: 700 * MB, peakSinceBoot: 200 * MB, rss: 200 * MB });
    expect((await b.disk()).memory.weekPeak).toBe(700 * MB);

    // A clean shutdown keeps a peak reached since the last write (within the hour).
    rss = 760 * MB;
    b.memory();
    b.start();
    b.stop();
    await p.flush();
    expect(await p.worldState.getKv(HOUSEKEEPING.memoryWeekKey)).toEqual({ weekStart: Date.UTC(2026, 10, 30), peak: 760 * MB });

    // The week turns (Monday 7 December 00:00 UTC): a new peak, written at once.
    t = Date.UTC(2026, 11, 7, 0, 0, 30);
    rss = 250 * MB;
    const c = hk(p, dir, opts).h;
    const monday = await c.sampleMemory();
    expect(monday).toMatchObject({ weekPeak: 250 * MB, weekStart: Date.UTC(2026, 11, 7) });
    expect(await p.worldState.getKv(HOUSEKEEPING.memoryWeekKey)).toEqual({ weekStart: Date.UTC(2026, 11, 7), peak: 250 * MB });
    // The same process across the turn: last week's peak is dropped when the week turns.
    t = Date.UTC(2026, 11, 13, 23, 59);
    rss = 400 * MB;
    await c.sampleMemory();
    t = Date.UTC(2026, 11, 14, 0, 1);
    rss = 100 * MB;
    expect(await c.sampleMemory()).toMatchObject({ weekPeak: 100 * MB, weekStart: Date.UTC(2026, 11, 14), peakSinceBoot: 400 * MB });
    expect(await p.worldState.getKv(HOUSEKEEPING.memoryWeekKey)).toEqual({ weekStart: Date.UTC(2026, 11, 14), peak: 100 * MB });
    expect(weekStartOf(Date.UTC(2026, 11, 6, 23, 59))).toBe(Date.UTC(2026, 10, 30)); // Sunday belongs to the week before
  });
});

describe('housekeeping memory: the backup guard scales with the machine (0.85 × machineBytes)', { timeout: 120_000 }, () => {
  const drain = async (s: NodeJS.ReadableStream) => {
    for await (const _ of s) void _;
  };
  for (const limitMb of [400, 1024]) {
    it(`MEMORY_LIMIT_MB=${limitMb}: refuses at rss + 2 × directory > ${HOUSEKEEPING.memoryCeilingShare} × machine exactly, allows at it; backupFitsNow agrees`, async () => {
      const { p, dir } = await world();
      const ceiling = Math.floor(HOUSEKEEPING.memoryCeilingShare * limitMb * MB);
      const dirBytes = (await dirSize(path.join(dir, 'pglite'))).bytes;
      const over = hk(p, dir, { rss: () => ceiling - 2 * dirBytes + 1, options: { memoryLimitMb: limitMb } });
      const refused = await over.h.backup();
      expect(refused).toMatchObject({ refused: 'memory', status: 413, code: 'bad_request' });
      expect(isBackupRefusal(refused) && refused.message).toContain(`(limit ${limitMb === 1024 ? '870 MB' : '340 MB'})`);
      const at = hk(p, dir, { rss: () => ceiling - 2 * dirBytes, options: { memoryLimitMb: limitMb } });
      const ok = await at.h.backup();
      expect(isBackupRefusal(ok)).toBe(false);
      if (!isBackupRefusal(ok)) await drain(ok.stream);
      // The report's answer uses the same formula on the same numbers.
      const d0 = (await dirSize(path.join(dir, 'pglite'))).bytes;
      const yes = hk(p, dir, { usage: () => fakeUsage(ceiling - 2 * d0 - 64 * 1024), options: { memoryLimitMb: limitMb } });
      expect((await yes.h.disk()).memory.backupFitsNow).toBe(true);
      const no = hk(p, dir, { usage: () => fakeUsage(ceiling - 2 * d0 + 64 * 1024), options: { memoryLimitMb: limitMb } });
      const rep = await no.h.disk();
      expect(rep.memory.backupFitsNow).toBe(false);
      expect(rep.memory.line).toContain('A backup would not fit now');
    });
  }
  it('the same world: refused on a small machine, allowed on a large one (same rss)', async () => {
    const { p, dir } = await world();
    const rss = () => 300 * MB;
    expect(await hk(p, dir, { rss, options: { memoryLimitMb: 300 } }).h.backup()).toMatchObject({ refused: 'memory' });
    const big = await hk(p, dir, { rss, options: { memoryLimitMb: 2048 } }).h.backup();
    expect(isBackupRefusal(big)).toBe(false);
    if (!isBackupRefusal(big)) await drain(big.stream);
  });
});
