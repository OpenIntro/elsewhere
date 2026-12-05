/**
 * Brief PR (cycle 08) — phone readings: the store, the daily caps, the ring and the owner's summary.
 *
 * A reading is exactly the shared `PerfReadingPayload` (after `cleanPerfReading`) plus two fields the
 * server adds: `hour` (arrival time rounded DOWN to the hour, UTC ms) and `version` (the game version).
 * Nothing that identifies a player is stored: no profile id, session, account name, IP, user agent or
 * exact time. The per-profile daily cap (3 per profile per UTC day) and the global daily cap (300 per
 * UTC day) are counted in memory only and forgotten at restart.
 *
 * Storage: `world_kv` (no migration). A ring of 20 buckets × 100 readings under `perf:readings:<n>`;
 * `perf:readings:head` is the bucket being filled. When it is full the head moves on and the next bucket
 * (the oldest) is overwritten, so the last 1,901-2,000 readings are kept. Readings older than 90 days are
 * dropped on every write and every read. Writes are serialised in this process (one server process).
 */
import type { PerfPrecip, PerfReadingPayload } from '@elsewhere/shared';

export interface StoredPerfReading extends PerfReadingPayload {
  /** Arrival time rounded down to the hour (UTC ms). */
  hour: number;
  /** The game version that stored it. */
  version: string;
}

export interface PerfSummaryRow {
  device: PerfReadingPayload['device'];
  tier: PerfReadingPayload['tier'];
  browser: PerfReadingPayload['browser'];
  /** Brief RA: what was falling while the frames were measured; absent = not reported (readings before cycle 09). */
  precip?: PerfPrecip;
  count: number;
  medianFps: number;
  medianP95Ms: number;
  medianCalls: number;
}

export interface PerfKv {
  getKv<T>(key: string): Promise<T | null>;
  setKv(key: string, value: unknown): Promise<void>;
}

export interface PerfReadingsOptions {
  kv: PerfKv;
  version: string;
  now?: () => number;
  perProfileDaily?: number;
  globalDaily?: number;
  buckets?: number;
  perBucket?: number;
  maxAgeMs?: number;
}

export type PerfAddResult = { ok: true } | { ok: false; reason: 'profile_cap' | 'global_cap'; retryAfterSec: number };

export const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
export const PERF_KEY_PREFIX = 'perf:readings:';
export const PERF_HEAD_KEY = 'perf:readings:head';
export const PERF_RETENTION_MS = 90 * DAY_MS;

/** Seconds from `now` to the next UTC midnight (at least 1). */
export function secondsToNextUtcDay(now: number): number {
  const next = (Math.floor(now / DAY_MS) + 1) * DAY_MS;
  return Math.max(1, Math.ceil((next - now) / 1000));
}

/** Median (the mean of the middle two for an even count); 0 for none. */
export function median(xs: readonly number[]): number {
  if (!xs.length) return 0;
  const v = [...xs].sort((a, b) => a - b);
  const m = v.length >> 1;
  return v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2;
}

/**
 * Count and median fps / p95 ms / calls by device × tier × browser × precip (Brief RA: what was falling while
 * the frames were measured; readings without it form their own groups, with no `precip`). Most readings first.
 */
export function summarize(readings: readonly PerfReadingPayload[]): { count: number; groups: PerfSummaryRow[] } {
  const groups = new Map<string, PerfReadingPayload[]>();
  for (const r of readings) {
    const k = `${r.device}|${r.tier}|${r.browser}|${r.precip ?? '-'}`;
    let g = groups.get(k);
    if (!g) groups.set(k, (g = []));
    g.push(r);
  }
  const rows: PerfSummaryRow[] = [];
  for (const g of groups.values()) {
    const r0 = g[0]!;
    rows.push({
      device: r0.device,
      tier: r0.tier,
      browser: r0.browser,
      ...(r0.precip ? { precip: r0.precip } : {}),
      count: g.length,
      medianFps: Math.round(median(g.map((r) => r.fps)) * 10) / 10,
      medianP95Ms: Math.round(median(g.map((r) => r.p95Ms)) * 10) / 10,
      medianCalls: median(g.map((r) => r.calls)),
    });
  }
  rows.sort((a, b) => b.count - a.count || `${a.device}${a.tier}${a.browser}${a.precip ?? '-'}`.localeCompare(`${b.device}${b.tier}${b.browser}${b.precip ?? '-'}`));
  return { count: readings.length, groups: rows };
}

export interface PerfReadings {
  /** Store one cleaned reading for `profileId` (the id is used for the in-memory cap only, never stored). */
  add(reading: PerfReadingPayload, profileId: string): Promise<PerfAddResult>;
  /** Readings whose hour is at or after the hour containing `since`, newest first, at most `limit`; summary over all matching. */
  list(since: number, limit: number): Promise<{ readings: StoredPerfReading[]; summary: ReturnType<typeof summarize> }>;
  /** Remove every stored reading. Returns how many there were. */
  wipe(): Promise<number>;
}

export function createPerfReadings(opts: PerfReadingsOptions): PerfReadings {
  const now = opts.now ?? Date.now;
  const perProfileDaily = opts.perProfileDaily ?? 3;
  const globalDaily = opts.globalDaily ?? 300;
  const buckets = opts.buckets ?? 20;
  const perBucket = opts.perBucket ?? 100;
  const maxAgeMs = opts.maxAgeMs ?? PERF_RETENTION_MS;
  const kv = opts.kv;

  // In memory only (forgotten at restart): the UTC day the counts belong to, per-profile and global counts.
  let day = -1;
  let globalCount = 0;
  const perProfile = new Map<string, number>();
  const rollDay = (t: number) => {
    const d = Math.floor(t / DAY_MS);
    if (d !== day) {
      day = d;
      globalCount = 0;
      perProfile.clear();
    }
  };

  // Serialise every kv read-modify-write.
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = chain.then(fn, fn);
    chain = p.catch(() => undefined);
    return p;
  };

  const bucketKey = (i: number) => `${PERF_KEY_PREFIX}${i}`;
  const fresh = (r: StoredPerfReading, t: number) => r.hour >= t - maxAgeMs;
  const readHead = async () => {
    const h = await kv.getKv<number>(PERF_HEAD_KEY);
    return typeof h === 'number' && Number.isInteger(h) && h >= 0 && h < buckets ? h : 0;
  };
  /** Every bucket with expired entries dropped (written back when something expired). */
  const loadAll = async (t: number): Promise<StoredPerfReading[][]> => {
    const all: StoredPerfReading[][] = [];
    for (let i = 0; i < buckets; i++) {
      const raw = await kv.getKv<StoredPerfReading[]>(bucketKey(i));
      const list = Array.isArray(raw) ? raw : [];
      const kept = list.filter((r) => r && typeof r.hour === 'number' && fresh(r, t));
      if (kept.length !== list.length) await kv.setKv(bucketKey(i), kept);
      all.push(kept);
    }
    return all;
  };

  return {
    add(reading, profileId) {
      const t = now();
      rollDay(t);
      const mine = perProfile.get(profileId) ?? 0;
      if (mine >= perProfileDaily) return Promise.resolve({ ok: false, reason: 'profile_cap', retryAfterSec: secondsToNextUtcDay(t) });
      if (globalCount >= globalDaily) return Promise.resolve({ ok: false, reason: 'global_cap', retryAfterSec: secondsToNextUtcDay(t) });
      // Count before the write so concurrent requests cannot pass the caps together.
      perProfile.set(profileId, mine + 1);
      globalCount++;
      const stored: StoredPerfReading = { ...reading, hour: Math.floor(t / HOUR_MS) * HOUR_MS, version: opts.version };
      return serial(async () => {
        try {
          const all = await loadAll(t);
          let head = await readHead();
          if (all[head]!.length >= perBucket) {
            head = (head + 1) % buckets;
            all[head] = [];
            await kv.setKv(PERF_HEAD_KEY, head);
          }
          all[head]!.push(stored);
          await kv.setKv(bucketKey(head), all[head]);
          return { ok: true } as const;
        } catch (err) {
          // Nothing stored: give the counts back.
          perProfile.set(profileId, Math.max(0, (perProfile.get(profileId) ?? 1) - 1));
          globalCount = Math.max(0, globalCount - 1);
          throw err;
        }
      });
    },
    list(since, limit) {
      return serial(async () => {
        const t = now();
        const all = await loadAll(t);
        const head = await readHead();
        const from = Math.floor(Math.max(0, since) / HOUR_MS) * HOUR_MS;
        const out: StoredPerfReading[] = [];
        for (let k = 0; k < buckets; k++) {
          const b = all[(head - k + buckets) % buckets]!;
          for (let i = b.length - 1; i >= 0; i--) if (b[i]!.hour >= from) out.push(b[i]!);
        }
        return { readings: out.slice(0, Math.max(0, limit)), summary: summarize(out) };
      });
    },
    wipe() {
      return serial(async () => {
        let n = 0;
        for (let i = 0; i < buckets; i++) {
          const raw = await kv.getKv<unknown[]>(bucketKey(i));
          if (Array.isArray(raw)) n += raw.length;
          if (raw !== null) await kv.setKv(bucketKey(i), []);
        }
        await kv.setKv(PERF_HEAD_KEY, 0);
        return n;
      });
    },
  };
}

// ---------------------------------------------------------------------------
// This server process
// ---------------------------------------------------------------------------

let current: { kv: PerfKv; store: PerfReadings } | null = null;
/** The process's store over the given world kv (re-created when the persistence changes, e.g. in tests). */
export function perfReadingsFor(kv: PerfKv, version: string): PerfReadings {
  if (!current || current.kv !== kv) current = { kv, store: createPerfReadings({ kv, version }) };
  return current.store;
}
