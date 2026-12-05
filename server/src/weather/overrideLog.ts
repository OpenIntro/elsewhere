/**
 * Cycle 10 (Brief MQ, from AL): the weather override log. Every time the weather is forced — by the env forces at
 * boot (`WEATHER_FORCE`, `WEATHER_FORCE_COVER`, `SEASON_FORCE`, `SEASON_PHASE_FORCE`, `FESTIVE_FORCE`) or by the
 * admin route (POST API.adminWeather, `{ reset: true }` included) — one entry records when and what, so a later
 * reader (the almanac, cycle 11) never tells a forced snow as weather.
 *
 *  - Storage (no migration): one `world_kv` row `weather:overrides` = an array of entries, oldest first, capped at
 *    OVERRIDE_LOG_MAX (the oldest dropped).
 *  - An entry holds the time, the source and the override as parsed (never the raw request body, a token, an
 *    address or any player data). Read only through the admin token (GET API.adminWeather `log`).
 *  - Appends are serialized per persistence instance (read-modify-write of one row). A failed write is logged and
 *    never thrown to the caller: the admin request and the boot go on.
 *  - Never written on a change of the weather model itself.
 */
import type { WeatherOverride } from '@elsewhere/shared';
import type { PersistenceService } from '../persistence/index.js';

export const OVERRIDE_LOG_KEY = 'weather:overrides';
/** Entries kept (oldest dropped). */
export const OVERRIDE_LOG_MAX = 500;
/** Entries GET API.adminWeather returns (newest last). */
export const OVERRIDE_LOG_SHOWN = 20;

export interface OverrideLogEntry {
  ts: number;
  source: 'env' | 'admin';
  override: Partial<WeatherOverride> | { reset: true };
}

type LogPersistence = Pick<PersistenceService, 'worldState'>;

/** One queue per persistence instance (tests open several). */
const queues = new WeakMap<object, Promise<void>>();

/** Only the known override fields, as parsed; anything else is dropped. */
function clean(o: Partial<WeatherOverride> | { reset: true }): Partial<WeatherOverride> | { reset: true } {
  if ('reset' in o && o.reset === true) return { reset: true };
  const src = o as Partial<WeatherOverride>;
  const out: Partial<WeatherOverride> = {};
  if (src.weather !== undefined) out.weather = src.weather === null ? null : { kind: src.weather.kind, intensity: src.weather.intensity };
  if (src.cover !== undefined) out.cover = src.cover;
  if (src.season !== undefined) out.season = src.season;
  if (src.festive !== undefined) out.festive = src.festive;
  if (src.phase !== undefined) out.phase = src.phase;
  return out;
}

function isEntry(v: unknown): v is OverrideLogEntry {
  if (v === null || typeof v !== 'object') return false;
  const e = v as Record<string, unknown>;
  return typeof e.ts === 'number' && (e.source === 'env' || e.source === 'admin') && e.override !== null && typeof e.override === 'object';
}

async function readAll(persistence: LogPersistence): Promise<OverrideLogEntry[]> {
  const raw = await persistence.worldState.getKv<unknown>(OVERRIDE_LOG_KEY);
  return Array.isArray(raw) ? raw.filter(isEntry) : [];
}

/**
 * Append one entry (serialized; capped at OVERRIDE_LOG_MAX). Resolves once written; a failure is logged with
 * `log` (default console.error) and never rejects.
 */
export function appendOverride(persistence: LogPersistence, entry: OverrideLogEntry, log: (msg: string, err: unknown) => void = (m, e) => console.error(m, e)): Promise<void> {
  const prev = queues.get(persistence) ?? Promise.resolve();
  const next = prev.then(async () => {
    try {
      const all = await readAll(persistence);
      all.push({ ts: entry.ts, source: entry.source, override: clean(entry.override) });
      await persistence.worldState.setKv(OVERRIDE_LOG_KEY, all.length > OVERRIDE_LOG_MAX ? all.slice(all.length - OVERRIDE_LOG_MAX) : all);
    } catch (err) {
      log('[weather] override log write failed', err);
    }
  });
  queues.set(persistence, next);
  return next;
}

/** The newest `limit` entries, oldest first (newest last). */
export async function readOverrides(persistence: LogPersistence, limit: number): Promise<OverrideLogEntry[]> {
  await (queues.get(persistence) ?? Promise.resolve());
  const all = await readAll(persistence);
  const n = Math.max(0, Math.floor(limit));
  return n === 0 ? [] : all.slice(-n);
}

/** The env forces that are set (non-null fields only); null when none is. */
export function envForces(o: WeatherOverride): Partial<WeatherOverride> | null {
  const out: Partial<WeatherOverride> = {};
  if (o.weather !== null) out.weather = o.weather;
  if (o.cover !== null) out.cover = o.cover;
  if (o.season !== null) out.season = o.season;
  if (o.festive !== null) out.festive = o.festive;
  if ((o.phase ?? null) !== null) out.phase = o.phase;
  return Object.keys(out).length ? out : null;
}

/** Boot (services.ts, right after createWeather): one `source: 'env'` entry when any env force is set. */
export async function logEnvOverrideAtBoot(persistence: LogPersistence, override: WeatherOverride, now: () => number = Date.now): Promise<boolean> {
  const forces = envForces(override);
  if (!forces) return false;
  await appendOverride(persistence, { ts: now(), source: 'env', override: forces });
  return true;
}
