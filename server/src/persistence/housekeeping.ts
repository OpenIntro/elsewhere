/**
 * Brief DW: disk watch, nightly tidy-up and the world backup download.
 *
 *  - disk():   how full the volume is (statfs of DATA_DIR), the database's size, rows and oldest row per table,
 *              and the housekeeping state; `{ dryRun: true }` adds what tonight's run would delete.
 *  - A disk line in the log at boot and every 24 h (a warning above DISK_WARN_PCT), an error every 6 h above 85 %.
 *  - Nightly at 04:00 UTC, one run at a time, in batches of 500 rows 50 ms apart, exactly two rules and
 *    nothing else, ever:
 *      PRUNE_TRIVIA_DAYS > 0 (default 0 = OFF): world_events with significance 0 older than N whole days;
 *      PRUNE_SESSIONS (default on): sessions expired, or revoked, more than 30 days ago (unusable since).
 *    Profiles, homes, pieces, letters, sanctions, reports, notes, the moderators' audit, every significant
 *    event: never touched.
 *  - startBackup(): the gate in front of `GET /api/admin/backup` (PGlite only): 501 on Postgres, 409 while
 *    one runs, 429 more than once per 10 minutes, 503 when free memory is short (the compressed dump is held
 *    in memory until it has been sent; the margin is the brief's databaseBytes × 2 + 150 MB, kept on purpose).
 *    Each attempt logs `[backup] <ok|refused reason> <bytes> <ms>` (no token, no address).
 *
 * Timers are unref'd: they never keep the process alive, and a run interrupted by shutdown simply stops
 * between batches (deletes go through `sql.write`, so the shutdown flush awaits the batch in flight).
 */
import { statfs as fsStatfs } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import os from 'node:os';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import type { PersistenceService } from './index.js';

export interface HousekeepingOptions {
  /** 0 = off. Whole days. */
  pruneTriviaDays: number;
  pruneSessions: boolean;
  /** Volume use (%) above which the daily disk line is a warning. */
  diskWarnPct: number;
}

export interface DiskVolume {
  path: string;
  totalBytes: number;
  freeBytes: number;
  usedPct: number;
}

export interface DiskReport {
  volume: DiskVolume | null;
  database: { driver: 'pglite' | 'postgres'; bytes: number };
  tables: { name: string; rows: number; oldestTs: number | null }[];
  housekeeping: {
    pruneTriviaDays: number;
    pruneSessions: boolean;
    lastRunAt: number | null;
    lastPruned: { events: number; sessions: number } | null;
    nextRunAt: number | null;
  };
  /** Only with `dryRun`: what a run with the current settings would delete now (nothing is deleted). */
  wouldPrune?: { events: number; sessions: number };
}

export interface PruneReport {
  dryRun: boolean;
  at: number;
  events: number;
  sessions: number;
  /** DELETE statements issued (0 on a dry run). */
  batches: number;
  ms: number;
}

export type BackupRefusal = 'postgres' | 'busy' | 'too_soon' | 'memory';
export type BackupStart =
  | {
      ok: true;
      blob: Blob;
      filename: string;
      finish(ok: boolean, bytesSent: number): void;
      /** Called once if the download outlives the ceiling (HOUSEKEEPING.backupMaxStreamMs): destroy the stream, return bytes sent. */
      onAbort(fn: () => number): void;
    }
  | { ok: false; refusal: BackupRefusal; status: 501 | 409 | 429 | 503; message: string; retryAfterSec?: number };

export interface DiskLine {
  level: 'info' | 'warn' | 'error';
  line: string;
}

interface StatfsLike {
  blocks: number | bigint;
  bsize: number | bigint;
  bavail: number | bigint;
  bfree: number | bigint;
}

export interface HousekeepingDeps {
  persistence: Pick<PersistenceService, 'driver' | 'sql' | 'databaseBytes' | 'dumpDataDir'>;
  /** The volume to watch (DATA_DIR); null or 'memory://' = none (memory database, or Postgres). */
  dataDir: string | null;
  options: HousekeepingOptions;
  now?: () => number;
  log?: { info(msg: string): void; warn(msg: string): void; error(msg: string): void };
  /** Tests: a fake statfs / freemem / sleep. */
  statfs?: (path: string) => Promise<StatfsLike>;
  freemem?: () => number;
  sleep?: (ms: number) => Promise<void>;
  batchSize?: number;
  /** Tests: a shorter download ceiling. */
  backupMaxStreamMs?: number;
}

export interface Housekeeping {
  start(): void;
  stop(): void;
  disk(opts?: { dryRun?: boolean }): Promise<DiskReport>;
  runNow(dryRun?: boolean): Promise<PruneReport>;
  /** The disk line due now (logged), or null when none is due. Runs at start and every 6 h. */
  checkDisk(): Promise<DiskLine | null>;
  startBackup(): Promise<BackupStart>;
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
export const HOUSEKEEPING = {
  batchSize: 500,
  batchGapMs: 50,
  /** Safety stop for one run (5 million rows); the next night goes on. */
  maxBatches: 10_000,
  sessionGraceMs: 30 * DAY_MS,
  runHourUtc: 4,
  diskCheckMs: 6 * HOUR_MS,
  diskLineMs: DAY_MS,
  diskErrorPct: 85,
  backupGapMs: 10 * 60_000,
  backupMemMarginBytes: 150 * 1024 * 1024,
  /** A download that has not finished after this is destroyed and the backup flag cleared. */
  backupMaxStreamMs: 5 * 60_000,
} as const;

/** Tables with a timestamp column for "oldest row" (others report null). */
const TS_COLUMN: Record<string, string> = {
  world_events: 'ts',
  sessions: 'created_at',
  reports: 'ts',
  mail_notes: 'ts',
  activity_notes: 'created_at',
};

const MB = 1024 * 1024;
const mb = (n: number) => Math.round(n / MB);
const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

/** The next 04:00 UTC strictly after `t`. */
export function nextRunAfter(t: number, hourUtc: number = HOUSEKEEPING.runHourUtc): number {
  const d = new Date(t);
  const at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hourUtc, 0, 0, 0);
  return at > t ? at : at + DAY_MS;
}

/** `elsewhere-<UTC yyyymmdd-hhmm>.tar.gz` */
export function backupFilename(t: number): string {
  const d = new Date(t);
  const p = (x: number) => String(x).padStart(2, '0');
  return `elsewhere-${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}.tar.gz`;
}

export function createHousekeeping(deps: HousekeepingDeps): Housekeeping {
  const { persistence, options } = deps;
  const now = deps.now ?? Date.now;
  const log = deps.log ?? { info: (m: string) => console.log(m), warn: (m: string) => console.warn(m), error: (m: string) => console.error(m) };
  const statfs = deps.statfs ?? ((p: string) => fsStatfs(p) as Promise<StatfsLike>);
  const freemem = deps.freemem ?? (() => os.freemem());
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref?.()));
  const batchSize = deps.batchSize ?? HOUSEKEEPING.batchSize;
  const maxStreamMs = deps.backupMaxStreamMs ?? HOUSEKEEPING.backupMaxStreamMs;
  const volumePath = deps.dataDir && deps.dataDir !== 'memory://' ? deps.dataDir : null;
  // Only a whole number of days >= 1 switches trivia pruning on.
  const triviaDays = Number.isInteger(options.pruneTriviaDays) && options.pruneTriviaDays >= 1 ? options.pruneTriviaDays : 0;
  const anyRule = triviaDays > 0 || options.pruneSessions;

  let stopped = false;
  let running: Promise<PruneReport> | null = null;
  let lastRunAt: number | null = null;
  let lastPruned: { events: number; sessions: number } | null = null;
  let nextRunAt: number | null = null;
  let nightly: ReturnType<typeof setTimeout> | null = null;
  let diskTimer: ReturnType<typeof setInterval> | null = null;
  let lastLineAt: number | null = null;
  let backupRunning = false;
  let lastBackupAt: number | null = null;

  async function volume(): Promise<DiskVolume | null> {
    if (!volumePath || persistence.driver !== 'pglite') return null;
    try {
      const s = await statfs(volumePath);
      const bsize = Number(s.bsize);
      const total = Number(s.blocks) * bsize;
      const free = Number(s.bavail) * bsize;
      const used = (Number(s.blocks) - Number(s.bfree)) * bsize;
      const usedPct = used + free > 0 ? Math.round((used / (used + free)) * 1000) / 10 : 0;
      return { path: volumePath, totalBytes: total, freeBytes: free, usedPct };
    } catch {
      return null;
    }
  }

  // --- the two rules (and nothing else) -------------------------------------------------------------
  const triviaCutoff = () => now() - triviaDays * DAY_MS;
  const sessionCutoff = () => now() - HOUSEKEEPING.sessionGraceMs;
  const SESSIONS_WHERE = 'expires_at < $1 OR (revoked_at IS NOT NULL AND revoked_at < $1)';

  async function deleteTriviaBatch(cutoff: number): Promise<number> {
    const rows = await persistence.sql.write(
      `WITH d AS (
         DELETE FROM world_events
          WHERE significance = 0 AND ts < $1
            AND id IN (SELECT id FROM world_events WHERE significance = 0 AND ts < $1 ORDER BY ts LIMIT $2)
          RETURNING 1)
       SELECT COUNT(*) AS n FROM d`,
      [cutoff, batchSize],
    );
    return n(rows[0]?.n);
  }

  async function deleteSessionsBatch(cutoff: number): Promise<number> {
    const rows = await persistence.sql.write(
      `WITH d AS (
         DELETE FROM sessions
          WHERE (${SESSIONS_WHERE})
            AND token_hash IN (SELECT token_hash FROM sessions WHERE ${SESSIONS_WHERE} LIMIT $2)
          RETURNING 1)
       SELECT COUNT(*) AS n FROM d`,
      [cutoff, batchSize],
    );
    return n(rows[0]?.n);
  }

  async function wouldPrune(): Promise<{ events: number; sessions: number }> {
    const events = triviaDays > 0 ? n((await persistence.sql.query<{ n: unknown }>('SELECT COUNT(*) AS n FROM world_events WHERE significance = 0 AND ts < $1', [triviaCutoff()]))[0]?.n) : 0;
    const sessions = options.pruneSessions ? n((await persistence.sql.query<{ n: unknown }>(`SELECT COUNT(*) AS n FROM sessions WHERE ${SESSIONS_WHERE}`, [sessionCutoff()]))[0]?.n) : 0;
    return { events, sessions };
  }

  async function prune(): Promise<PruneReport> {
    const t0 = now();
    let batches = 0;
    const drain = async (batch: (cutoff: number) => Promise<number>, cutoff: number): Promise<number> => {
      let total = 0;
      while (!stopped && batches < HOUSEKEEPING.maxBatches) {
        const k = await batch(cutoff);
        batches++;
        total += k;
        if (k < batchSize) break;
        await sleep(HOUSEKEEPING.batchGapMs);
      }
      return total;
    };
    // Cutoffs are fixed at the start of the run.
    const events = triviaDays > 0 ? await drain(deleteTriviaBatch, triviaCutoff()) : 0;
    const sessions = options.pruneSessions ? await drain(deleteSessionsBatch, sessionCutoff()) : 0;
    const report: PruneReport = { dryRun: false, at: t0, events, sessions, batches, ms: now() - t0 };
    lastRunAt = t0;
    lastPruned = { events, sessions };
    log.info(`[housekeeping] pruned ${events} trivia events (older than ${triviaDays || '-'} days; ${triviaDays ? 'on' : 'off'}), ${sessions} old sessions (${options.pruneSessions ? 'on' : 'off'}) in ${report.ms} ms, ${batches} batches`);
    return report;
  }

  function runNow(dryRun = false): Promise<PruneReport> {
    if (dryRun) {
      const t0 = now();
      return wouldPrune().then((w) => ({ dryRun: true, at: t0, ...w, batches: 0, ms: now() - t0 }));
    }
    if (running) return running;
    running = prune().finally(() => {
      running = null;
    });
    return running;
  }

  function scheduleNightly(): void {
    if (stopped || !anyRule) {
      nextRunAt = null;
      return;
    }
    nextRunAt = nextRunAfter(now());
    nightly = setTimeout(() => {
      runNow(false)
        .catch((err: unknown) => log.error(`[housekeeping] nightly run failed: ${err instanceof Error ? err.message : String(err)}`))
        .finally(scheduleNightly);
    }, Math.max(1000, nextRunAt - now()));
    nightly.unref?.();
  }

  async function checkDisk(): Promise<DiskLine | null> {
    const v = await volume();
    const dbBytes = await persistence.databaseBytes().catch(() => 0);
    const t = now();
    const line = v
      ? `[disk] volume ${Math.round(v.usedPct)} % used (${mb(v.totalBytes - v.freeBytes)} MB of ${mb(v.totalBytes)} MB); database ${mb(dbBytes)} MB`
      : `[disk] volume not measured (${persistence.driver === 'pglite' ? 'memory database' : 'Postgres driver'}); database ${mb(dbBytes)} MB`;
    let out: DiskLine | null = null;
    if (v && v.usedPct > HOUSEKEEPING.diskErrorPct) out = { level: 'error', line: `${line} — above ${HOUSEKEEPING.diskErrorPct} %: free space now (see docs/DEPLOY.md)` };
    else if (lastLineAt === null || t - lastLineAt >= HOUSEKEEPING.diskLineMs - 60_000)
      out = v && v.usedPct > options.diskWarnPct ? { level: 'warn', line: `${line} — above DISK_WARN_PCT ${options.diskWarnPct} %` } : { level: 'info', line };
    if (out) {
      lastLineAt = t;
      log[out.level](out.line);
    }
    return out;
  }

  async function tables(): Promise<DiskReport['tables']> {
    const names = (
      await persistence.sql.query<{ name: string }>(
        "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY table_name",
      )
    )
      .map((r) => String(r.name))
      .filter((x) => /^[a-z_][a-z0-9_]*$/.test(x));
    const out: DiskReport['tables'] = [];
    for (const name of names) {
      const col = TS_COLUMN[name];
      const r = (await persistence.sql.query<{ rows: unknown; oldest?: unknown }>(`SELECT COUNT(*) AS rows${col ? `, MIN(${col}) AS oldest` : ''} FROM "${name}"`))[0];
      out.push({ name, rows: n(r?.rows), oldestTs: col && r?.oldest !== null && r?.oldest !== undefined ? n(r.oldest) : null });
    }
    return out;
  }

  async function startBackup(): Promise<BackupStart> {
    const t0 = now();
    const refuse = (refusal: BackupRefusal, status: 501 | 409 | 429 | 503, message: string, retryAfterSec?: number): BackupStart => {
      log.info(`[backup] refused ${refusal} 0 ${now() - t0}`);
      return { ok: false, refusal, status, message, ...(retryAfterSec !== undefined ? { retryAfterSec } : {}) };
    };
    if (persistence.driver !== 'pglite' || !persistence.dumpDataDir) return refuse('postgres', 501, 'Backups here are PGlite only; on Postgres use pg_dump');
    if (backupRunning) return refuse('busy', 409, 'A backup is already running; try again when it has finished');
    if (lastBackupAt !== null && t0 - lastBackupAt < HOUSEKEEPING.backupGapMs) {
      return refuse('too_soon', 429, 'One backup per 10 minutes', Math.ceil((lastBackupAt + HOUSEKEEPING.backupGapMs - t0) / 1000));
    }
    backupRunning = true;
    try {
      const dbBytes = await persistence.databaseBytes();
      if (freemem() < dbBytes * 2 + HOUSEKEEPING.backupMemMarginBytes) {
        backupRunning = false;
        return refuse('memory', 503, 'not enough free memory right now; try when fewer people are on');
      }
      const blob = await persistence.dumpDataDir();
      // Only a dump that completed counts towards the 10-minute gap (a failed one leaves the next attempt allowed).
      lastBackupAt = t0;
      let done = false;
      let onAbort: (() => number) | null = null;
      const finish = (ok: boolean, bytesSent: number, why = 'aborted') => {
        if (done) return;
        done = true;
        clearTimeout(ceiling);
        backupRunning = false;
        if (ok) log.info(`[backup] ok ${bytesSent} ${now() - t0}`);
        else log.warn(`[backup] failed ${why} ${bytesSent} ${now() - t0}`);
      };
      // Hard ceiling on how long one download may hold the flag and the compressed dump in memory: a reader that
      // stalls (or is very slow) is cut off, the stream destroyed and the flag cleared.
      const ceiling = setTimeout(() => {
        if (done) return;
        const sent = onAbort?.() ?? 0; // destroys the stream; returns the bytes sent so far
        finish(false, sent, 'timeout');
      }, maxStreamMs);
      ceiling.unref?.();
      return {
        ok: true,
        blob,
        filename: backupFilename(t0),
        finish: (ok, bytesSent) => finish(ok, bytesSent),
        onAbort(fn) {
          onAbort = fn;
        },
      };
    } catch (err) {
      backupRunning = false;
      log.error(`[backup] failed error 0 ${now() - t0}`);
      throw err;
    }
  }

  return {
    start() {
      stopped = false;
      checkDisk().catch((err: unknown) => log.error(`[disk] check failed: ${err instanceof Error ? err.message : String(err)}`));
      diskTimer = setInterval(() => {
        checkDisk().catch((err: unknown) => log.error(`[disk] check failed: ${err instanceof Error ? err.message : String(err)}`));
      }, HOUSEKEEPING.diskCheckMs);
      diskTimer.unref?.();
      scheduleNightly();
    },
    stop() {
      stopped = true;
      if (nightly) clearTimeout(nightly);
      if (diskTimer) clearInterval(diskTimer);
      nightly = null;
      diskTimer = null;
      nextRunAt = null;
    },
    async disk(opts = {}) {
      const report: DiskReport = {
        volume: await volume(),
        database: { driver: persistence.driver, bytes: await persistence.databaseBytes() },
        tables: await tables(),
        housekeeping: { pruneTriviaDays: triviaDays, pruneSessions: options.pruneSessions, lastRunAt, lastPruned, nextRunAt },
      };
      if (opts.dryRun) report.wouldPrune = await wouldPrune();
      return report;
    },
    runNow,
    checkDisk,
    startBackup,
  };
}

/**
 * Send an accepted backup as the HTTP response (application/gzip attachment), streamed out of the compressed
 * dump. Resolves when the response has ended, failed or been cut off by the ceiling; `finish` is always called.
 */
export async function sendBackup(b: Extract<BackupStart, { ok: true }>, res: ServerResponse): Promise<void> {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/gzip');
  res.setHeader('Content-Disposition', `attachment; filename="${b.filename}"`);
  res.setHeader('Content-Length', String(b.blob.size));
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  let sent = 0;
  const src = Readable.fromWeb(b.blob.stream() as unknown as WebReadableStream<Uint8Array>);
  src.on('data', (c: Uint8Array) => {
    sent += c.length;
  });
  b.onAbort(() => {
    src.destroy();
    res.destroy();
    return sent;
  });
  try {
    await pipeline(src, res);
    b.finish(true, sent);
  } catch {
    b.finish(false, sent);
    res.destroy();
  }
}
