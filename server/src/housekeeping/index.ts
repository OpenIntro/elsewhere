/**
 * Brief DW — disk watch, nightly tidy-up and a world backup download.
 *
 *  - disk():        the volume (statfs on DATA_DIR), the PGlite directory, the database and its largest
 *                   tables, the oldest event and the last 7 days' events, as one readable line + numbers.
 *  - warnings:      checked at boot + 60 s, then every 6 h; each kind at most once per UTC day; plain
 *                   `console.warn` lines starting `[disk]` (volume above DISK_WARN_PCT, louder above 85 %,
 *                   more than 4,000 events in the last 7 days: the Gazette reads at most 5,000 per issue).
 *  - pruning:       one run per night in 02:30-04:30 UTC, batches of 500 with a 200 ms pause, at most 60 s
 *                   (continues the next night). Trivia = significance-0 world events older than
 *                   PRUNE_TRIVIA_DAYS (off unless set, minimum 14); sessions that expired or were revoked more
 *                   than 30 days ago (PRUNE_SESSIONS, on). No other table is ever pruned.
 *  - backup():      PGlite only: a gzip tarball of the whole data directory, built in memory by PGlite and
 *                   streamed out once; one at a time, at most one per 10 minutes, refused when the directory
 *                   is larger than BACKUP_MAX_MB or the memory it needs would not fit (1 GB machine).
 *
 * Reads and writes go through `persistence.sql` (writes are tracked by flush()); the dump through
 * `persistence.backup()` (R12). Not a room hook: created in services.ts, started there, stopped at shutdown.
 */
import fs from 'node:fs';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import type { PersistenceService } from '../persistence/index.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MB = 1024 * 1024;

/** Fixed numbers from the brief (not env). */
export const HOUSEKEEPING = {
  loudPct: 85,
  eventsWarn7d: 4000,
  firstCheckMs: 60_000,
  checkEveryMs: 6 * HOUR,
  /** Prune window, minutes after 00:00 UTC: [02:30, 04:30). */
  windowStartMin: 150,
  windowEndMin: 270,
  /** How often the scheduler looks at the clock. */
  tickMs: 5 * MINUTE,
  batch: 500,
  pauseMs: 200,
  runBudgetMs: 60_000,
  sessionsDeadMs: 30 * DAY,
  triviaMinDays: 14,
  backupGapMs: 10 * MINUTE,
  memoryCeilingBytes: 850 * MB,
  walkCap: 20_000,
} as const;

/** The tables the report counts (exact COUNT(*)). */
export const REPORT_TABLES = ['world_events', 'sessions', 'activity_notes', 'world_kv', 'world_sets', 'build_pieces', 'mail_notes', 'profiles'] as const;

export interface HousekeepingOptions {
  /** DISK_WARN_PCT. */
  warnPct: number;
  /** PRUNE_TRIVIA_DAYS (null = off; below 14 is treated as off). */
  pruneTriviaDays: number | null;
  /** PRUNE_SESSIONS. */
  pruneSessions: boolean;
  /** BACKUP_MAX_MB. */
  backupMaxMb: number;
}

export interface HousekeepingDeps {
  persistence: PersistenceService;
  /** DATA_DIR (PGlite lives in `${dataDir}/pglite`). */
  dataDir: string;
  databaseUrl?: string | undefined;
  options: HousekeepingOptions;
  /** Clock (tests). */
  now?: () => number;
  /** Tests: pauses between batches (default a real 200 ms timer). */
  sleep?: (ms: number) => Promise<void>;
  /** Tests: the resident set size the memory guard reads (default process.memoryUsage().rss). */
  rss?: () => number;
  /** Tests: where warnings and the run lines go (default console.warn / console.log). */
  warn?: (line: string) => void;
  log?: (line: string) => void;
  /** Tests: override the batch size / run budget (defaults HOUSEKEEPING.batch / runBudgetMs). */
  batch?: number;
  runBudgetMs?: number;
}

export interface TableReport {
  name: string;
  rows: number;
  bytes: number;
}

export interface PruneCounts {
  /** null = that kind of pruning is off. */
  trivia: number | null;
  sessions: number | null;
  /** Cut-offs used (ms since epoch; null = off). */
  triviaBefore: number | null;
  sessionsBefore: number | null;
}

export interface PruneRun {
  at: number;
  ms: number;
  trivia: number;
  sessions: number;
  /** Rows deleted per batch, in order (trivia batches first). */
  batches: number[];
  /** True when the 60 s budget ran out (the rest waits for the next night). */
  stopped: boolean;
}

export interface DiskReport {
  /** One readable line for the owner. */
  line: string;
  at: number;
  driver: 'pglite' | 'postgres';
  /** statfs of DATA_DIR; null on Postgres when DATA_DIR is not a mount (or statfs failed). */
  volume: { totalBytes: number; usedBytes: number; freeBytes: number; usedPct: number } | null;
  /** `${DATA_DIR}/pglite` (null on Postgres). `capped`: the walk stopped at 20,000 entries. */
  pgliteDir: { bytes: number; entries: number; capped: boolean } | null;
  databaseBytes: number;
  tables: TableReport[];
  oldestEventTs: number | null;
  eventsLast7Days: number;
  /** The warnings that hold right now (logged at most once a day each). */
  warnings: string[];
  pruning: {
    triviaDays: number | null;
    sessions: boolean;
    lastRun: PruneRun | null;
  };
  backup: { maxMb: number; running: boolean; lastFinishedAt: number | null };
}

export interface BackupRefusal {
  refused: 'postgres' | 'running' | 'too_soon' | 'too_big' | 'memory';
  /** HTTP status the admin route answers with. */
  status: 501 | 409 | 429 | 413;
  code: 'not_implemented' | 'rate_limited' | 'bad_request';
  message: string;
  /** too_soon: seconds until the next backup may start. */
  retryAfterSeconds?: number;
}

export interface BackupReady {
  stream: Readable;
  bytes: number;
}

export interface Housekeeping {
  disk(): Promise<DiskReport>;
  pruneDryRun(): Promise<PruneCounts>;
  /** `requester`: the caller's rate-limit key, for the log line (never a token). */
  backup(requester?: string): Promise<BackupReady | BackupRefusal>;
  start(): void;
  stop(): void;
  /** One scheduler step: prunes when inside the night window and not yet run this UTC night. Exposed for tests. */
  tick(): Promise<PruneRun | null>;
  /** One pruning run now, whatever the clock (tests; the scheduler calls it inside the window). */
  pruneNow(): Promise<PruneRun>;
  /** The warning check (boot + 60 s, then every 6 h). Returns the lines it logged. Exposed for tests. */
  checkWarnings(): Promise<string[]>;
}

export const isBackupRefusal = (r: BackupReady | BackupRefusal): r is BackupRefusal => 'refused' in r;

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

export function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= MB) return `${Math.round(n / MB)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} kB`;
  return `${n} B`;
}

export function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)} M`;
  if (n >= 10_000) return `${Math.round(n / 1000)} k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')} k`;
  return String(n);
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const thousands = (n: number) => n.toLocaleString('en-US');

export function diskLine(r: Omit<DiskReport, 'line' | 'warnings'>): string {
  const parts: string[] = [];
  if (r.volume) parts.push(`Volume ${formatBytes(r.volume.totalBytes)}, ${formatBytes(r.volume.usedBytes)} used (${Math.round(r.volume.usedPct)} %).`);
  parts.push(`Database ${formatBytes(r.databaseBytes)}${r.pgliteDir ? ` (directory ${formatBytes(r.pgliteDir.bytes)}${r.pgliteDir.capped ? '+' : ''})` : ''}.`);
  const largest = [...r.tables].sort((a, b) => b.bytes - a.bytes || b.rows - a.rows).slice(0, 3);
  if (largest.length) {
    const items = largest.map((t, i) => {
      const rows = `${formatCount(t.rows)}${i === 0 ? ' rows' : ''}`;
      const oldest = t.name === 'world_events' && r.oldestEventTs !== null ? ` (oldest ${isoDay(r.oldestEventTs)})` : '';
      return `${t.name} ${rows}${oldest}`;
    });
    parts.push(`Largest: ${items.join(', ')}.`);
  }
  parts.push(`Last 7 days: ${thousands(r.eventsLast7Days)} events.`);
  parts.push(`Pruning: trivia ${r.pruning.triviaDays ? `older than ${r.pruning.triviaDays} days` : 'off'}, sessions ${r.pruning.sessions ? 'on' : 'off'}.`);
  return parts.join(' ');
}

// ---------------------------------------------------------------------------
// Filesystem
// ---------------------------------------------------------------------------

/** Size of a directory tree (async; stops after `cap` entries). A missing directory is 0. */
export async function dirSize(dir: string, cap: number = HOUSEKEEPING.walkCap): Promise<{ bytes: number; entries: number; capped: boolean }> {
  let bytes = 0;
  let entries = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop()!;
    let list: fs.Dirent[];
    try {
      list = await fs.promises.readdir(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of list) {
      if (entries >= cap) return { bytes, entries, capped: true };
      entries++;
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) {
        try {
          bytes += (await fs.promises.stat(p)).size;
        } catch {
          /* gone meanwhile */
        }
      }
    }
  }
  return { bytes, entries, capped: false };
}

async function volumeOf(dir: string, requireMount: boolean): Promise<DiskReport['volume']> {
  try {
    if (requireMount) {
      const [a, b] = await Promise.all([fs.promises.stat(dir), fs.promises.stat(path.dirname(dir))]);
      if (a.dev === b.dev) return null;
    }
    const s = await fs.promises.statfs(dir);
    const totalBytes = s.blocks * s.bsize;
    if (!totalBytes) return null;
    const usedBytes = (s.blocks - s.bfree) * s.bsize;
    return { totalBytes, usedBytes, freeBytes: s.bavail * s.bsize, usedPct: (usedBytes / totalBytes) * 100 };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------

export function createHousekeeping(deps: HousekeepingDeps): Housekeeping {
  const { persistence, options } = deps;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const rss = deps.rss ?? (() => process.memoryUsage().rss);
  const warn = deps.warn ?? ((l: string) => console.warn(l));
  const log = deps.log ?? ((l: string) => console.log(l));
  const batch = deps.batch ?? HOUSEKEEPING.batch;
  const budget = deps.runBudgetMs ?? HOUSEKEEPING.runBudgetMs;
  const pgliteDir = path.join(deps.dataDir, 'pglite');
  const triviaDays = options.pruneTriviaDays !== null && options.pruneTriviaDays >= HOUSEKEEPING.triviaMinDays ? options.pruneTriviaDays : null;
  const isPglite = () => !deps.databaseUrl && persistence.driver === 'pglite';
  const q = persistence.sql.query;

  let lastRun: PruneRun | null = null;
  let lastRunDay: string | null = null;
  let pruning = false;
  let stopping = false;
  const warnedOn = new Map<string, string>();
  const timers: NodeJS.Timeout[] = [];
  let backupRunning = false;
  let lastBackupAt: number | null = null;

  const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

  async function eventsLast7Days(): Promise<number> {
    const rows = await q<{ n: unknown }>('SELECT COUNT(*)::float8 AS n FROM world_events WHERE ts >= $1', [now() - 7 * DAY]);
    return n(rows[0]?.n);
  }

  async function disk(): Promise<DiskReport> {
    const driver = isPglite() ? 'pglite' : 'postgres';
    const [volume, dir, dbSize, tables, oldest, last7] = await Promise.all([
      volumeOf(deps.dataDir, driver === 'postgres'),
      driver === 'pglite' ? dirSize(pgliteDir) : Promise.resolve(null),
      q<{ n: unknown }>('SELECT pg_database_size(current_database())::float8 AS n'),
      (async () => {
        const out: TableReport[] = [];
        for (const name of REPORT_TABLES) {
          // Names come from the fixed list above (never from a request).
          const rows = await q<{ rows: unknown; bytes: unknown }>(`SELECT (SELECT COUNT(*) FROM ${name})::float8 AS rows, pg_total_relation_size('${name}')::float8 AS bytes`);
          out.push({ name, rows: n(rows[0]?.rows), bytes: n(rows[0]?.bytes) });
        }
        return out;
      })(),
      q<{ ts: unknown }>('SELECT MIN(ts)::float8 AS ts FROM world_events'),
      eventsLast7Days(),
    ]);
    const base = {
      at: now(),
      driver,
      volume,
      pgliteDir: dir,
      databaseBytes: n(dbSize[0]?.n),
      tables,
      oldestEventTs: oldest[0]?.ts === null || oldest[0]?.ts === undefined ? null : n(oldest[0].ts),
      eventsLast7Days: last7,
      pruning: { triviaDays, sessions: options.pruneSessions, lastRun },
      backup: { maxMb: options.backupMaxMb, running: backupRunning, lastFinishedAt: lastBackupAt },
    } as const;
    return { ...base, tables: [...tables], line: diskLine({ ...base, tables: [...tables] }), warnings: warningsFor(volume, last7).map((w) => w.line) };
  }

  function warningsFor(volume: DiskReport['volume'], last7: number): { kind: string; line: string }[] {
    const out: { kind: string; line: string }[] = [];
    if (volume && volume.usedPct > options.warnPct) {
      out.push({
        kind: 'volume',
        line: `[disk] the volume is ${Math.round(volume.usedPct)} % full (${formatBytes(volume.usedBytes)} of ${formatBytes(volume.totalBytes)}; warning above ${options.warnPct} %). Download a backup; extending the volume (fly volumes extend) costs money and is the owner's call.`,
      });
    }
    if (volume && volume.usedPct > HOUSEKEEPING.loudPct) {
      out.push({
        kind: 'volume_loud',
        line: `[disk] WARNING: THE VOLUME IS ${Math.round(volume.usedPct)} % FULL (above ${HOUSEKEEPING.loudPct} %): only ${formatBytes(volume.freeBytes)} left. When it fills, the world cannot save. Act now.`,
      });
    }
    if (last7 > HOUSEKEEPING.eventsWarn7d) {
      out.push({
        kind: 'events',
        line: `[disk] the last 7 days hold ${thousands(last7)} events (more than ${thousands(HOUSEKEEPING.eventsWarn7d)}): the Gazette reads at most 5,000 events per issue, so a busy week may lose its latest events.`,
      });
    }
    return out;
  }

  async function checkWarnings(): Promise<string[]> {
    const [volume, last7] = await Promise.all([volumeOf(deps.dataDir, !isPglite()), eventsLast7Days()]);
    const today = isoDay(now());
    const logged: string[] = [];
    for (const w of warningsFor(volume, last7)) {
      if (warnedOn.get(w.kind) === today) continue;
      warnedOn.set(w.kind, today);
      warn(w.line);
      logged.push(w.line);
    }
    return logged;
  }

  function cutoffs(at: number) {
    return {
      triviaBefore: triviaDays !== null ? at - triviaDays * DAY : null,
      sessionsBefore: options.pruneSessions ? at - HOUSEKEEPING.sessionsDeadMs : null,
    };
  }

  async function pruneDryRun(): Promise<PruneCounts> {
    const c = cutoffs(now());
    const trivia = c.triviaBefore === null ? null : n((await q<{ n: unknown }>('SELECT COUNT(*)::float8 AS n FROM world_events WHERE significance = 0 AND ts < $1', [c.triviaBefore]))[0]?.n);
    const sessions =
      c.sessionsBefore === null
        ? null
        : n((await q<{ n: unknown }>('SELECT COUNT(*)::float8 AS n FROM sessions WHERE expires_at < $1 OR revoked_at < $1', [c.sessionsBefore]))[0]?.n);
    return { trivia, sessions, ...c };
  }

  async function pruneNow(): Promise<PruneRun> {
    if (pruning) throw new Error('a pruning run is already going');
    pruning = true;
    const at = now();
    const deadline = at + budget;
    const c = cutoffs(at);
    const run: PruneRun = { at, ms: 0, trivia: 0, sessions: 0, batches: [], stopped: false };
    const steps: { kind: 'trivia' | 'sessions'; sql: string; cutoff: number }[] = [];
    if (c.triviaBefore !== null) {
      steps.push({
        kind: 'trivia',
        cutoff: c.triviaBefore,
        sql: `DELETE FROM world_events WHERE id IN (SELECT id FROM world_events WHERE significance = 0 AND ts < $1 ORDER BY ts LIMIT ${batch}) RETURNING id`,
      });
    }
    if (c.sessionsBefore !== null) {
      steps.push({
        kind: 'sessions',
        cutoff: c.sessionsBefore,
        sql: `DELETE FROM sessions WHERE token_hash IN (SELECT token_hash FROM sessions WHERE expires_at < $1 OR revoked_at < $1 LIMIT ${batch}) RETURNING token_hash`,
      });
    }
    try {
      outer: for (const step of steps) {
        for (;;) {
          if (now() >= deadline || stopping) {
            run.stopped = true;
            break outer;
          }
          const deleted = (await persistence.sql.write(step.sql, [step.cutoff])).length;
          run[step.kind] += deleted;
          if (deleted) run.batches.push(deleted);
          if (deleted < batch) break;
          await sleep(HOUSEKEEPING.pauseMs);
        }
      }
    } finally {
      pruning = false;
    }
    run.ms = now() - at;
    lastRun = run;
    log(
      `[housekeeping] pruned trivia ${triviaDays === null ? 'off' : thousands(run.trivia)}, sessions ${options.pruneSessions ? thousands(run.sessions) : 'off'} in ${run.batches.length} batch(es), ${run.ms} ms${run.stopped ? ' — stopped at the 60 s limit, continues next night' : ''}`,
    );
    return run;
  }

  async function tick(): Promise<PruneRun | null> {
    if (triviaDays === null && !options.pruneSessions) return null;
    const t = now();
    const d = new Date(t);
    const min = d.getUTCHours() * 60 + d.getUTCMinutes();
    if (min < HOUSEKEEPING.windowStartMin || min >= HOUSEKEEPING.windowEndMin) return null;
    const day = isoDay(t);
    if (lastRunDay === day || pruning) return null;
    lastRunDay = day;
    return pruneNow();
  }

  async function backup(requester = 'unknown'): Promise<BackupReady | BackupRefusal> {
    if (!isPglite() || !persistence.backup) {
      return { refused: 'postgres', status: 501, code: 'not_implemented', message: 'Backups are for the built-in database only. Use pg_dump for a hosted database.' };
    }
    if (backupRunning) return { refused: 'running', status: 409, code: 'rate_limited', message: 'A backup is already running. Try again when it has finished.' };
    const t = now();
    if (lastBackupAt !== null && t - lastBackupAt < HOUSEKEEPING.backupGapMs) {
      const retryAfterSeconds = Math.ceil((HOUSEKEEPING.backupGapMs - (t - lastBackupAt)) / 1000);
      return { refused: 'too_soon', status: 429, code: 'rate_limited', message: `A backup finished less than 10 minutes ago. Try again in ${Math.ceil(retryAfterSeconds / 60)} min.`, retryAfterSeconds };
    }
    backupRunning = true;
    let handedOver = false;
    try {
      const dir = await dirSize(pgliteDir);
      const max = options.backupMaxMb * MB;
      if (dir.bytes > max) {
        return {
          refused: 'too_big',
          status: 413,
          code: 'bad_request',
          message: `The world's database directory is ${formatBytes(dir.bytes)}, larger than BACKUP_MAX_MB (${options.backupMaxMb} MB); the backup is built in memory, so it is refused. Rely on Fly's volume snapshots, or raise BACKUP_MAX_MB only if the machine has the memory.`,
        };
      }
      const r0 = rss();
      if (r0 + 2 * dir.bytes > HOUSEKEEPING.memoryCeilingBytes) {
        return {
          refused: 'memory',
          status: 413,
          code: 'bad_request',
          message: `Not enough memory for a backup right now: the server uses ${formatBytes(r0)} and the backup needs about ${formatBytes(2 * dir.bytes)} more (limit ${formatBytes(HOUSEKEEPING.memoryCeilingBytes)}). Try again when fewer people are on.`,
        };
      }
      log(`[backup] started for ${requester} (directory ${formatBytes(dir.bytes)}, rss ${formatBytes(r0)})`);
      // Stall and memory while the dump is built and sent (reported on the closing line).
      const loop = monitorEventLoopDelay({ resolution: 10 });
      loop.enable();
      let peak = r0;
      const sampler = setInterval(() => {
        peak = Math.max(peak, rss());
      }, 25);
      sampler.unref();
      const t0 = now();
      const finish = () => {
        clearInterval(sampler);
        loop.disable();
      };
      let blob: Blob | null;
      try {
        blob = await persistence.backup();
      } catch (err) {
        finish();
        throw err;
      }
      if (!blob) {
        finish();
        return { refused: 'postgres', status: 501, code: 'not_implemented', message: 'Backups are for the built-in database only. Use pg_dump for a hosted database.' };
      }
      const bytes = blob.size;
      const dumpMs = now() - t0;
      peak = Math.max(peak, rss());
      const stream = Readable.fromWeb(blob.stream() as unknown as NodeWebReadableStream<Uint8Array>);
      blob = null; // the stream holds the only reference: released once it is read
      let closed = false;
      const done = () => {
        if (closed) return;
        closed = true;
        finish();
        backupRunning = false;
        lastBackupAt = now();
        const after = rss();
        log(
          `[backup] ${stream.readableEnded ? 'sent' : 'aborted after'} ${formatBytes(bytes)} to ${requester} in ${now() - t0} ms (dump ${dumpMs} ms); event-loop stall max ${Math.round(loop.max / 1e6)} ms; rss ${Math.round(r0 / MB)} → ${Math.round(peak / MB)} (peak) → ${Math.round(after / MB)} MB`,
        );
      };
      stream.once('close', done);
      stream.once('error', done);
      handedOver = true;
      return { stream, bytes };
    } finally {
      if (!handedOver) backupRunning = false;
    }
  }

  return {
    disk,
    pruneDryRun,
    backup,
    tick,
    pruneNow,
    checkWarnings,
    start() {
      if (timers.length) return;
      stopping = false;
      const safe = (what: string, p: Promise<unknown>) => p.catch((err: unknown) => console.error(`[housekeeping] ${what} failed`, err));
      const first = setTimeout(() => {
        void safe('disk check', checkWarnings());
        const every = setInterval(() => void safe('disk check', checkWarnings()), HOUSEKEEPING.checkEveryMs);
        every.unref();
        timers.push(every);
      }, HOUSEKEEPING.firstCheckMs);
      first.unref();
      timers.push(first);
      const prune = setInterval(() => void safe('pruning', tick()), HOUSEKEEPING.tickMs);
      prune.unref();
      timers.push(prune);
    },
    stop() {
      stopping = true;
      for (const t of timers.splice(0)) clearTimeout(t);
    },
  };
}
