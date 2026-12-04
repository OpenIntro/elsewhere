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
import { HOUSEKEEPING, REPORT_TABLES, createHousekeeping, isBackupRefusal, type HousekeepingDeps, type HousekeepingOptions } from '../src/housekeeping/index.js';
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
    expect(housekeepingEnvFrom({}, (m) => warns.push(m))).toEqual({ warnPct: 70, pruneTriviaDays: null, pruneSessions: true, backupMaxMb: 300 });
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
    expect(e).toEqual({ warnPct: 60, pruneTriviaDays: null, pruneSessions: true, backupMaxMb: 120 });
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

    const dirBytes = (await big.h.disk()).pgliteDir!.bytes;
    const tight = hk(p, dir, { rss: () => HOUSEKEEPING.memoryCeilingBytes - 2 * dirBytes + 1 });
    expect(await tight.h.backup()).toMatchObject({ refused: 'memory', status: 413 });
    const fits = hk(p, dir, { rss: () => HOUSEKEEPING.memoryCeilingBytes - 2 * dirBytes - 4096 });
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
      const body = (await ok.json()) as { line: string; prune: { trivia: number | null; sessions: number } };
      expect(body.line).toContain('Pruning: trivia off, sessions on.');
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
