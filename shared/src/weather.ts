/**
 * Cycle 08w (Brief WS): seasons, the winter-lights period and the weather model.
 *
 * Everything here is a pure function of real UTC time and a seed: the server evaluates it and sends the
 * result (S2C.weather); a restart yields exactly the same weather, nothing is stored. Visual only: nothing
 * here touches movement, collision or the world data.
 *
 * Pure, no DOM / Node APIs; imports only ./config.js and ./math.js (never ./building*).
 */
import { CONFIG } from './config.js';
import { clamp, hashString, mulberry32 } from './math.js';

/** One world season, from the server's UTC date (northern-hemisphere meteorological seasons). */
export type Season = 'winter' | 'spring' | 'summer' | 'autumn';
export const SEASONS: readonly Season[] = ['winter', 'spring', 'summer', 'autumn'];

/**
 * What the sky does. `rain` is never produced while rain is off (WeatherParams.rain false: CONFIG.weather.rainEnabled
 * or the server's RAIN_ENABLED=0); it is turned into `overcast`. Cycle 09 (Brief RA): clients draw rain.
 */
export type WeatherKind = 'clear' | 'overcast' | 'snow' | 'rain';
export const WEATHER_KINDS: readonly WeatherKind[] = ['clear', 'overcast', 'snow', 'rain'];

export interface WeatherSample {
  kind: WeatherKind;
  /** 0..1 strength; 0 for `clear`. */
  intensity: number;
}

/** Everything the deterministic model needs besides the time. */
export interface WeatherParams {
  /** World seed (default: the persisted world id). Same seed + same time = same weather, on every boot. */
  seed: string;
  /** Real ms per weather slot (CONFIG.weather.slotMinutes; env WEATHER_SLOT_MINUTES). */
  slotMs: number;
  /** Slots per front: the kind is fixed for a whole front, the intensity varies per slot. */
  slotsPerFront: number;
  /** Rain on (CONFIG.weather.rainEnabled, and the server's RAIN_ENABLED): false turns drawn `rain` into `overcast`. */
  rain: boolean;
  /** Season of a moment (default seasonAt); the server passes a forced season here (SEASON_FORCE). */
  seasonOf?: (ms: number) => Season;
  /**
   * Cycle 09 (Brief RA): break rain fronts into showers (later slots may be dry, see weatherAt). The server
   * passes true; absent/false keeps every front whole, exactly the cycle 08w model (and its tests).
   */
  showers?: boolean;
}

const HOUR_MS = 3_600_000;

/** Season of a UTC moment: Dec–Feb winter, Mar–May spring, Jun–Aug summer, Sep–Nov autumn. */
export function seasonAt(nowMs: number): Season {
  const m = new Date(nowMs).getUTCMonth();
  if (m === 11 || m <= 1) return 'winter';
  if (m <= 4) return 'spring';
  if (m <= 7) return 'summer';
  return 'autumn';
}

/** Winter lights / holiday decorations: 1 December 00:00:00 UTC ≤ t < 7 January 00:00:00 UTC, any year. */
export function festiveAt(nowMs: number): boolean {
  const d = new Date(nowMs);
  const m = d.getUTCMonth();
  return m === 11 || (m === 0 && d.getUTCDate() <= 6);
}

/** Index of the slot that contains `nowMs` (floor(nowMs / slotMs)); slot 0 starts at the unix epoch. */
export function weatherSlot(nowMs: number, slotMs: number): number {
  return Math.floor(nowMs / slotMs);
}

/** A uniform [0, 1) number from the seed and a label (stable across boots and platforms). */
function draw(seed: string, label: string): number {
  return mulberry32(hashString(`${seed}|${label}`))();
}

/** The kind drawn for one front (before the rain rule). */
function frontKind(seed: string, front: number, season: Season): WeatherKind {
  const table = CONFIG.weather.seasons[season];
  const u = draw(seed, `front:${front}`);
  let acc = 0;
  for (const k of WEATHER_KINDS) {
    acc += table[k];
    if (u < acc) return k;
  }
  // Rounding: the table sums to 1 within float error; fall back to the last kind with weight.
  for (let i = WEATHER_KINDS.length - 1; i >= 0; i--) if (table[WEATHER_KINDS[i]!] > 0) return WEATHER_KINDS[i]!;
  return 'clear';
}

/**
 * The weather of the slot containing `nowMs`: the front's kind (drawn with the season's table in
 * CONFIG.weather.seasons from a hash of seed + front index), the slot's intensity (hash of seed + slot
 * index, CONFIG.weather.intensity[kind] range), and the slot's bounds. Pure and deterministic.
 */
export function weatherAt(nowMs: number, p: WeatherParams): WeatherSample & { slotStart: number; slotEnd: number } {
  const slot = weatherSlot(nowMs, p.slotMs);
  const per = Math.max(1, Math.floor(p.slotsPerFront));
  const front = Math.floor(slot / per);
  const frontStart = front * per * p.slotMs;
  const season = (p.seasonOf ?? seasonAt)(frontStart);
  let kind = frontKind(p.seed, front, season);
  if (kind === 'rain' && !p.rain) kind = 'overcast';
  // Brief RA (cycle 09): showers (when p.showers). A rain front's first slot always rains (R15); each later
  // slot is a dry (overcast) gap with chance CONFIG.weather.showerDryChance, intensity from the overcast range.
  if (kind === 'rain' && p.showers === true && slot - front * per >= 1 && draw(p.seed, `shower:${slot}`) < CONFIG.weather.showerDryChance) kind = 'overcast';
  const range = CONFIG.weather.intensity[kind];
  const u = draw(p.seed, `slot:${slot}`);
  const intensity = kind === 'clear' ? 0 : range.min + (range.max - range.min) * u * u;
  const slotStart = slot * p.slotMs;
  return { kind, intensity, slotStart, slotEnd: slotStart + p.slotMs };
}

/**
 * 0..1 snow lying on the ground at `nowMs`, visual only: replays the slots of the last
 * CONFIG.weather.cover.lookbackHours from 0 (build while it snows: buildPerHour × intensity; melt
 * otherwise: meltPerHourWinter in winter, meltPerHourOther outside it), clamped to 0..1 at every step,
 * the current slot counted up to `nowMs`. Pure, deterministic, < 1 ms.
 */
export function snowCoverAt(nowMs: number, p: WeatherParams): number {
  const c = CONFIG.weather.cover;
  const seasonOf = p.seasonOf ?? seasonAt;
  let t = nowMs - c.lookbackHours * HOUR_MS;
  let cover = 0;
  while (t < nowMs) {
    const w = weatherAt(t, p);
    const end = Math.min(w.slotEnd, nowMs);
    const hours = (end - t) / HOUR_MS;
    if (w.kind === 'snow') cover += c.buildPerHour * w.intensity * hours;
    else cover -= (seasonOf(t) === 'winter' ? c.meltPerHourWinter : c.meltPerHourOther) * hours;
    cover = clamp(cover, 0, 1);
    t = end;
  }
  return cover;
}

/**
 * Cycle 09 (Brief RA): 0..1 how wet the ground is at `nowMs`, visual only: replays the slots of the last
 * CONFIG.weather.wet.lookbackHours from 0 (in rain: + wetPerHour × intensity × hours; otherwise − dryPerHour ×
 * hours), clamped to 0..1 at every step, the current slot counted up to `nowMs`. 0 when rain is off. Pure, < 1 ms.
 */
export function wetnessAt(nowMs: number, p: WeatherParams): number {
  if (!p.rain) return 0;
  const c = CONFIG.weather.wet;
  let t = nowMs - c.lookbackHours * HOUR_MS;
  let wet = 0;
  while (t < nowMs) {
    const w = weatherAt(t, p);
    const end = Math.min(w.slotEnd, nowMs);
    const hours = (end - t) / HOUR_MS;
    if (w.kind === 'rain') wet += c.wetPerHour * w.intensity * hours;
    else wet -= c.dryPerHour * hours;
    wet = clamp(wet, 0, 1);
    t = end;
  }
  return wet;
}

/** What building rules need from the weather (server: authoritative; client: preview and palette only). */
export interface SeasonalGate {
  /** The winter-lights period is on (holiday pieces may be placed). */
  festive: boolean;
  /** snowCover ≥ CONFIG.weather.snowmanMinCover (a snowman may be placed). */
  snowOnGround: boolean;
  /** snowCover < CONFIG.weather.meltBelowCover (snowmen melt). Hysteresis: never true while snowOnGround. */
  snowGone: boolean;
}
export function seasonalGate(snowCover: number, festive: boolean): SeasonalGate {
  const snowOnGround = snowCover >= CONFIG.weather.snowmanMinCover;
  return { festive, snowOnGround, snowGone: !snowOnGround && snowCover < CONFIG.weather.meltBelowCover };
}

/** Operator overrides (env and admin), parsed. `null` fields = not forced. */
export interface WeatherOverride {
  weather: WeatherSample | null;
  cover: number | null;
  season: Season | null;
  festive: boolean | null;
  /** Cycle 09 (Brief TW): SEASON_PHASE_FORCE / admin `phase`. Implies the season (phaseSeason). */
  phase?: SeasonPhase | null;
}

/**
 * Parse a weather force string: 'clear' | 'overcast' | 'snow' | 'snow:0.8' | 'overcast:0.5'.
 * Intensity clamped to 0..1 (default 1; `clear` always 0). 'rain…' and anything else → null
 * (the caller logs a warning and ignores it) while rain is disabled.
 */
export function parseWeatherForce(raw: string | undefined | null, rainEnabled: boolean): WeatherSample | null {
  if (typeof raw !== 'string') return null;
  const parts = raw.trim().toLowerCase().split(':');
  if (parts.length > 2) return null;
  const kind = parts[0] as WeatherKind;
  if (!WEATHER_KINDS.includes(kind)) return null;
  if (kind === 'rain' && !rainEnabled) return null;
  let intensity = 1;
  if (parts.length === 2) {
    const s = parts[1]!.trim();
    if (s === '') return null;
    const n = Number(s);
    if (!Number.isFinite(n)) return null;
    intensity = clamp(n, 0, 1);
  }
  return { kind, intensity: kind === 'clear' ? 0 : intensity };
}

/** Cycle 09 (Brief TW): what the land looks like, by the server's UTC date (northern hemisphere, as seasons). */
export type SeasonPhase = 'deep_winter' | 'late_winter' | 'early_spring' | 'spring' | 'summer' | 'autumn';
export const SEASON_PHASES: readonly SeasonPhase[] = ['deep_winter', 'late_winter', 'early_spring', 'spring', 'summer', 'autumn'];

export interface SeasonPhaseSample {
  phase: SeasonPhase;
  /** 0..1, linear in time from the phase's first instant to its last. */
  progress: number;
}

/**
 * UTC bounds (start inclusive, end exclusive), every year:
 *   deep_winter  1 Dec 00:00 – 15 Feb 00:00 (spans the year boundary)
 *   late_winter  15 Feb 00:00 – 1 Mar 00:00 (leap years included)
 *   early_spring 1 Mar – 1 Apr
 *   spring       1 Apr – 1 Jun
 *   summer       1 Jun – 1 Sep
 *   autumn       1 Sep – 1 Dec
 * Invariant (unit tested over every hour of 2027 and 2028): phaseSeason(seasonPhaseAt(t).phase) === seasonAt(t).
 */
export function seasonPhaseAt(nowMs: number): SeasonPhaseSample {
  const y = new Date(nowMs).getUTCFullYear();
  const at = (year: number, month: number, day: number): number => Date.UTC(year, month, day);
  // [phase, start, end) for the phases that can contain a moment of year `y` (deep_winter twice: it spans the boundary).
  const spans: [SeasonPhase, number, number][] = [
    ['deep_winter', at(y - 1, 11, 1), at(y, 1, 15)],
    ['late_winter', at(y, 1, 15), at(y, 2, 1)],
    ['early_spring', at(y, 2, 1), at(y, 3, 1)],
    ['spring', at(y, 3, 1), at(y, 5, 1)],
    ['summer', at(y, 5, 1), at(y, 8, 1)],
    ['autumn', at(y, 8, 1), at(y, 11, 1)],
    ['deep_winter', at(y, 11, 1), at(y + 1, 1, 15)],
  ];
  for (const [phase, start, end] of spans) {
    if (nowMs >= start && nowMs < end) return { phase, progress: clamp((nowMs - start) / (end - start), 0, 1) };
  }
  // Unreachable for finite times (the spans cover the whole year); NaN lands here.
  return { phase: 'summer', progress: 0 };
}

const PHASE_SEASON: Readonly<Record<SeasonPhase, Season>> = {
  deep_winter: 'winter',
  late_winter: 'winter',
  early_spring: 'spring',
  spring: 'spring',
  summer: 'summer',
  autumn: 'autumn',
};

/** The season a phase belongs to (deep_winter/late_winter → winter, early_spring/spring → spring, …). */
export function phaseSeason(phase: SeasonPhase): Season {
  return PHASE_SEASON[phase];
}

/** The phase a forced season stands for (SEASON_FORCE without SEASON_PHASE_FORCE), at progress 0.5. */
export const SEASON_MID_PHASE: Readonly<Record<Season, SeasonPhase>> = { winter: 'deep_winter', spring: 'spring', summer: 'summer', autumn: 'autumn' };

/** 'deep_winter' … 'autumn' (trimmed, lower-case) → the phase; anything else → null. */
export function parseSeasonPhase(raw: string | undefined | null): SeasonPhase | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();
  return (SEASON_PHASES as readonly string[]).includes(s) ? (s as SeasonPhase) : null;
}
