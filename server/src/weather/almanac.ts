/**
 * Cycle 12 (Brief AL): the island almanac — the last fourteen UTC days of the island's weather, as counts.
 *
 * Nothing about the weather is stored: a day is re-derived from the deterministic model (shared/src/weather.ts
 * `weatherAt` / `snowCoverAt` with the weather service's own seed and params), sampled every 15 minutes. What is
 * stored (`world_kv` only, four keys; no schema change) is what the model cannot know:
 *
 *  - `almanac:since`   ms of the first boot with the almanac (written once). No day before it is ever shown.
 *  - `almanac:boots`   `{ ts, envForced, weatherOn }[]`, the last ALMANAC_BOOTS_MAX boots: an env force or
 *                      WEATHER_ENABLED=0 covers a boot's whole window (until the next boot).
 *  - `almanac:snowmen` `{ [date]: count }` of snowman pieces placed per UTC day (removals and melts never
 *                      subtract), the last ALMANAC_SNOWMEN_DAYS days.
 *  - `almanac:days`    finished days as first computed (the last ALMANAC_DAYS), shown as stored afterwards.
 *
 * A sample stands for the 15 minutes after it. It is **forced** ("set by the keeper") when that quarter hour
 * touches an env-forced boot window or an admin window (from MQ's override log: from an admin entry that sets
 * weather, cover, season or phase to the entry that clears them, a reset, or the next boot) — conservative: when in
 * doubt, forced. Otherwise it is **off** when its boot had the model switched off. Only the remaining samples
 * count as weather. Samples before `since` or before the oldest boot still listed are not counted at all.
 *
 * Writes are serialized per key; a failed write is logged and never thrown. Counts only: no id, name or address.
 */
import { snowCoverAt, weatherAt, type AlmanacDay, type AlmanacResponse, type WeatherOverride, type WeatherParams, type WeatherSample } from '@elsewhere/shared';
import type { PersistenceService } from '../persistence/index.js';
import type { OverrideLogEntry } from './overrideLog.js';

export const ALMANAC_SINCE_KEY = 'almanac:since';
export const ALMANAC_BOOTS_KEY = 'almanac:boots';
export const ALMANAC_SNOWMEN_KEY = 'almanac:snowmen';
export const ALMANAC_DAYS_KEY = 'almanac:days';
/** Boot entries kept (oldest dropped). */
export const ALMANAC_BOOTS_MAX = 60;
/** Days of snowman tallies kept. */
export const ALMANAC_SNOWMEN_DAYS = 30;
/** Days shown (today included) and finished days stored. */
export const ALMANAC_DAYS = 14;
/** One sample per quarter hour. */
export const ALMANAC_SAMPLE_MS = 15 * 60_000;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export interface AlmanacBoot {
  ts: number;
  /** An env force that changes the weather or the cover (WEATHER_FORCE, WEATHER_FORCE_COVER, SEASON_FORCE, SEASON_PHASE_FORCE). */
  envForced: boolean;
  /** WEATHER_ENABLED at that boot. */
  weatherOn: boolean;
}
/** A finished day as stored (the response's day without its `stored` flag). */
export type StoredAlmanacDay = Omit<AlmanacDay, 'stored'>;

export interface AlmanacSampler {
  weatherAt(t: number): WeatherSample;
  snowCoverAt(t: number): number;
}
/** The model as the weather service runs it unforced. */
export function modelSampler(params: WeatherParams): AlmanacSampler {
  return { weatherAt: (t) => weatherAt(t, params), snowCoverAt: (t) => snowCoverAt(t, params) };
}

/** 'YYYY-MM-DD' of a UTC moment. */
export function utcDate(t: number): string {
  return new Date(t).toISOString().slice(0, 10);
}
const dayStart = (t: number) => Math.floor(t / DAY_MS) * DAY_MS;
const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;

/** Does an override (env or an admin patch) force something that changes the weather the island had? */
export function forcesWeather(o: Partial<WeatherOverride> | { reset: true } | null | undefined): boolean {
  if (!o || 'reset' in o) return false;
  const w = o as Partial<WeatherOverride>;
  return (w.weather ?? null) !== null || (w.cover ?? null) !== null || (w.season ?? null) !== null || (w.phase ?? null) !== null;
}

/** [from, to) */
export interface Window {
  from: number;
  to: number;
}

/**
 * The windows in which the weather or cover was forced: env-forced boots (to the next boot), env entries of MQ's log
 * (a boot this almanac did not see, e.g. an older server: to the next boot it did see), and admin windows (an admin
 * entry setting weather / cover / season / phase opens one; the entry that clears the last of them, a reset, or the
 * next boot closes it). An open window ends at +Infinity.
 */
export function forcedWindows(boots: readonly AlmanacBoot[], overrides: readonly OverrideLogEntry[]): Window[] {
  const bs = [...boots].sort((a, b) => a.ts - b.ts);
  const nextBootAfter = (t: number) => bs.find((b) => b.ts > t)?.ts ?? Infinity;
  const out: Window[] = [];
  bs.forEach((b, i) => {
    if (b.envForced) out.push({ from: b.ts, to: bs[i + 1]?.ts ?? Infinity });
  });
  for (const e of overrides) if (e.source === 'env' && forcesWeather(e.override)) out.push({ from: e.ts, to: nextBootAfter(e.ts) });
  // Admin windows: replay the admin state (memory-only: a boot clears it).
  type Ev = { ts: number; boot: true } | { ts: number; boot: false; o: OverrideLogEntry['override'] };
  const evs: Ev[] = [...bs.map((b): Ev => ({ ts: b.ts, boot: true })), ...overrides.filter((e) => e.source === 'admin').map((e): Ev => ({ ts: e.ts, boot: false, o: e.override }))];
  // Stable: a boot at the same ms as an admin entry comes first (the entry belongs to the new process).
  evs.sort((a, b) => a.ts - b.ts || (a.boot === b.boot ? 0 : a.boot ? -1 : 1));
  const active = { weather: false, cover: false, season: false, phase: false };
  let openAt: number | null = null;
  const any = () => active.weather || active.cover || active.season || active.phase;
  for (const ev of evs) {
    if (ev.boot || 'reset' in ev.o) {
      active.weather = active.cover = active.season = active.phase = false;
    } else {
      const o = ev.o as Partial<WeatherOverride>;
      for (const k of ['weather', 'cover', 'season', 'phase'] as const) if (o[k] !== undefined) active[k] = o[k] !== null;
    }
    if (any() && openAt === null) openAt = ev.ts;
    else if (!any() && openAt !== null) {
      out.push({ from: openAt, to: ev.ts });
      openAt = null;
    }
  }
  if (openAt !== null) out.push({ from: openAt, to: Infinity });
  return out;
}

export interface AlmanacInput {
  now: number;
  since: number;
  boots: readonly AlmanacBoot[];
  overrides: readonly OverrideLogEntry[];
  /** { [date]: count } */
  snowmen: Readonly<Record<string, number>>;
  /** Finished days as first computed. */
  stored: readonly StoredAlmanacDay[];
  sampler: AlmanacSampler;
}
export interface AlmanacResult {
  firstSnow: string | null;
  days: AlmanacDay[];
  /** Finished days computed here for the first time (the caller stores them). */
  newlyFinished: StoredAlmanacDay[];
}

/** The current winter (1 November – 15 March, UTC) as [start, end), or null outside it. */
export function winterOf(t: number): Window | null {
  const d = new Date(t);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  if (m >= 10) return { from: Date.UTC(y, 10, 1), to: Date.UTC(y + 1, 2, 16) };
  if (m < 2 || (m === 2 && d.getUTCDate() <= 15)) return { from: Date.UTC(y - 1, 10, 1), to: Date.UTC(y, 2, 16) };
  return null;
}

type SampleClass = 'skip' | 'forced' | 'off' | 'weather';

function classifier(input: AlmanacInput) {
  const boots = [...input.boots].sort((a, b) => a.ts - b.ts);
  const firstBoot = boots[0]?.ts ?? Infinity;
  const forced = forcedWindows(boots, input.overrides);
  return (t: number): SampleClass => {
    if (t < input.since || t < firstBoot || t > input.now) return 'skip';
    const end = t + ALMANAC_SAMPLE_MS;
    if (forced.some((w) => w.from < end && w.to > t)) return 'forced';
    let boot: AlmanacBoot | undefined;
    for (const b of boots) {
      if (b.ts <= t) boot = b;
      else break;
    }
    return boot && !boot.weatherOn ? 'off' : 'weather';
  };
}

/** One UTC day (its samples up to `now`). */
function computeDay(start: number, input: AlmanacInput, classify: (t: number) => SampleClass): StoredAlmanacDay {
  let snow = 0;
  let rain = 0;
  let forced = 0;
  let off = 0;
  let maxCover = 0;
  for (let t = start; t < start + DAY_MS; t += ALMANAC_SAMPLE_MS) {
    const c = classify(t);
    if (c === 'skip') continue;
    if (c === 'forced') forced++;
    else if (c === 'off') off++;
    else {
      const w = input.sampler.weatherAt(t);
      if (w.kind === 'snow') snow++;
      else if (w.kind === 'rain') rain++;
      maxCover = Math.max(maxCover, input.sampler.snowCoverAt(t));
    }
  }
  const per = HOUR_MS / ALMANAC_SAMPLE_MS;
  const date = utcDate(start);
  return { date, snowHours: round1(snow / per), rainHours: round1(rain / per), maxCover: round2(maxCover), snowmen: Math.max(0, Math.floor(input.snowmen[date] ?? 0)), forcedHours: round1(forced / per), offHours: round1(off / per) };
}

/**
 * The almanac (pure): the days from max(since's day, today − 13) to today, oldest first. A stored finished day is
 * returned as stored (`stored: true`); a finished day computed now is returned and listed in `newlyFinished`.
 */
export function almanacDays(input: AlmanacInput): AlmanacResult {
  const classify = classifier(input);
  const today = dayStart(input.now);
  const first = Math.max(dayStart(input.since), today - (ALMANAC_DAYS - 1) * DAY_MS);
  const storedBy = new Map(input.stored.map((d) => [d.date, d]));
  const days: AlmanacDay[] = [];
  const newlyFinished: StoredAlmanacDay[] = [];
  for (let s = first; s <= today; s += DAY_MS) {
    const kept = storedBy.get(utcDate(s));
    if (kept) {
      days.push({ ...kept, stored: true });
      continue;
    }
    const d = computeDay(s, input, classify);
    days.push({ ...d, stored: false });
    if (s + DAY_MS <= input.now) newlyFinished.push(d);
  }
  // The first unforced, weather-on snow sample of this winter since `since` (a stored day: its stored snow hours).
  let firstSnow: string | null = null;
  const winter = winterOf(input.now);
  if (winter) {
    const from = Math.max(input.since, winter.from);
    for (let s = dayStart(from); s <= today && !firstSnow; s += DAY_MS) {
      const date = utcDate(s);
      const kept = storedBy.get(date) ?? newlyFinished.find((d) => d.date === date);
      if (kept) {
        if (kept.snowHours > 0) firstSnow = date;
        continue;
      }
      for (let t = Math.max(s, Math.ceil(from / ALMANAC_SAMPLE_MS) * ALMANAC_SAMPLE_MS); t < s + DAY_MS; t += ALMANAC_SAMPLE_MS) {
        if (classify(t) === 'weather' && input.sampler.weatherAt(t).kind === 'snow') {
          firstSnow = date;
          break;
        }
      }
    }
  }
  return { firstSnow, days, newlyFinished };
}

// ---------------------------------------------------------------------------------------------------------
// The service (services.ts): boot markers, the snowman tally, the cached response.
// ---------------------------------------------------------------------------------------------------------

export interface AlmanacOptions {
  persistence: Pick<PersistenceService, 'worldState'>;
  /** WEATHER_ENABLED now. */
  enabled: boolean;
  /** The env forces of this boot (ENV.weather.override). */
  envOverride: WeatherOverride;
  /** The model's params (weatherModelParams) — or a sampler (tests). */
  params?: WeatherParams;
  sampler?: AlmanacSampler;
  /** MQ's override log (readOverrides). */
  readOverrides: () => Promise<OverrideLogEntry[]>;
  now?: () => number;
  log?: (msg: string, err?: unknown) => void;
}

export interface AlmanacService {
  /** Write `since` if absent and append this boot's entry. Never throws. */
  boot(): Promise<void>;
  /** building.onChange: count added snowman pieces into today's tally (removals never subtract). */
  noteChange(change: { added: readonly { kind: string }[] }): void;
  /** GET API.almanac's body (cached per UTC hour, override log, boots length and tally version). */
  response(): Promise<AlmanacResponse>;
  /** Requests answered and responses computed (the cache hit rate). */
  stats(): { requests: number; computed: number };
  /** Every queued write done (tests). */
  flush(): Promise<void>;
}

export function createAlmanac(opts: AlmanacOptions): AlmanacService {
  const now = opts.now ?? Date.now;
  const log = opts.log ?? ((m: string, e?: unknown) => (e === undefined ? console.log(m) : console.error(m, e)));
  const kv = opts.persistence.worldState;
  const sampler = opts.sampler ?? (opts.params ? modelSampler(opts.params) : null);
  if (!sampler) throw new Error('createAlmanac: params or sampler required');
  let since = now();
  let boots: AlmanacBoot[] = [];
  let snowmen: Record<string, number> = {};
  let tallyVersion = 0;
  let cache: { key: string; body: AlmanacResponse } | null = null;
  let requests = 0;
  let computed = 0;
  let booted: Promise<void> | null = null;

  /** One write queue per key. */
  const queues = new Map<string, Promise<void>>();
  function write(key: string, value: () => unknown): Promise<void> {
    const next = (queues.get(key) ?? Promise.resolve()).then(async () => {
      try {
        await kv.setKv(key, value());
      } catch (err) {
        log(`[almanac] ${key} write failed`, err);
      }
    });
    queues.set(key, next);
    return next;
  }
  async function read<T>(key: string): Promise<T | null> {
    try {
      return await kv.getKv<T>(key);
    } catch (err) {
      log(`[almanac] ${key} read failed`, err);
      return null;
    }
  }
  const isBoot = (v: unknown): v is AlmanacBoot =>
    !!v && typeof v === 'object' && typeof (v as AlmanacBoot).ts === 'number' && typeof (v as AlmanacBoot).envForced === 'boolean' && typeof (v as AlmanacBoot).weatherOn === 'boolean';
  const isDay = (v: unknown): v is StoredAlmanacDay => !!v && typeof v === 'object' && typeof (v as StoredAlmanacDay).date === 'string' && typeof (v as StoredAlmanacDay).snowHours === 'number';
  /** Keep the newest `n` dates of a tally. */
  const trimTally = (t: Record<string, number>, n: number) => Object.fromEntries(Object.entries(t).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).slice(-n));

  async function doBoot(): Promise<void> {
    const t = now();
    const storedSince = await read<number>(ALMANAC_SINCE_KEY);
    if (typeof storedSince === 'number' && Number.isFinite(storedSince)) since = storedSince;
    else {
      since = t;
      await write(ALMANAC_SINCE_KEY, () => t);
    }
    const rawBoots = await read<unknown>(ALMANAC_BOOTS_KEY);
    boots = Array.isArray(rawBoots) ? rawBoots.filter(isBoot) : [];
    boots.push({ ts: t, envForced: forcesWeather(opts.envOverride), weatherOn: opts.enabled });
    if (boots.length > ALMANAC_BOOTS_MAX) boots = boots.slice(boots.length - ALMANAC_BOOTS_MAX);
    const snapshot = [...boots];
    await write(ALMANAC_BOOTS_KEY, () => snapshot);
    const rawTally = await read<unknown>(ALMANAC_SNOWMEN_KEY);
    const loaded: Record<string, number> = {};
    if (rawTally && typeof rawTally === 'object' && !Array.isArray(rawTally)) {
      for (const [k, v] of Object.entries(rawTally as Record<string, unknown>)) if (/^\d{4}-\d{2}-\d{2}$/.test(k) && typeof v === 'number' && v >= 0) loaded[k] = Math.floor(v);
    }
    // Additions heard before the read finished are kept on top.
    for (const [k, v] of Object.entries(snowmen)) loaded[k] = (loaded[k] ?? 0) + v;
    snowmen = trimTally(loaded, ALMANAC_SNOWMEN_DAYS);
    log(`[almanac] boot: since ${new Date(since).toISOString()}, ${boots.length} boot(s) kept, this one ${opts.enabled ? 'weather on' : 'weather off'}${snapshot[snapshot.length - 1]!.envForced ? ', env-forced' : ''}`);
  }

  async function compute(overrides: OverrideLogEntry[]): Promise<AlmanacResponse> {
    if (!opts.enabled) return { enabled: false, since, firstSnow: null, days: [] };
    const rawDays = await read<unknown>(ALMANAC_DAYS_KEY);
    const stored = Array.isArray(rawDays) ? rawDays.filter(isDay) : [];
    const r = almanacDays({ now: now(), since, boots, overrides, snowmen, stored, sampler: sampler! });
    if (r.newlyFinished.length) {
      const all = new Map(stored.map((d) => [d.date, d]));
      for (const d of r.newlyFinished) if (!all.has(d.date)) all.set(d.date, d);
      const kept = [...all.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).slice(-ALMANAC_DAYS);
      void write(ALMANAC_DAYS_KEY, () => kept);
    }
    return { enabled: true, since, firstSnow: r.firstSnow, days: r.days };
  }

  return {
    boot() {
      booted ??= doBoot().catch((err) => log('[almanac] boot failed', err));
      return booted;
    },
    noteChange(change) {
      let n = 0;
      for (const p of change.added) if (p.kind === 'snowman') n++;
      if (!n) return;
      const date = utcDate(now());
      snowmen = trimTally({ ...snowmen, [date]: (snowmen[date] ?? 0) + n }, ALMANAC_SNOWMEN_DAYS);
      tallyVersion++;
      void write(ALMANAC_SNOWMEN_KEY, () => snowmen);
    },
    async response() {
      requests++;
      await booted;
      let overrides: OverrideLogEntry[] = [];
      try {
        overrides = await opts.readOverrides();
      } catch (err) {
        log('[almanac] override log read failed', err);
      }
      const last = overrides[overrides.length - 1];
      const key = [Math.floor(now() / HOUR_MS), overrides.length, last ? last.ts : 0, boots.length, tallyVersion].join('|');
      if (cache && cache.key === key) return cache.body;
      const t0 = Date.now();
      const body = await compute(overrides);
      computed++;
      log(`[almanac] computed ${body.days.length} day(s) in ${Date.now() - t0} ms (${computed} of ${requests} request(s) computed)`);
      cache = { key, body };
      return body;
    },
    stats: () => ({ requests, computed }),
    async flush() {
      await booted;
      await Promise.all([...queues.values()]);
    },
  };
}
