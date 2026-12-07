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
 * What the sky does. `rain` (Brief RA, cycle 09) is never produced while rain is off
 * (CONFIG.weather.rainEnabled, the server's RAIN_ENABLED): it is turned into `overcast` then.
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
  /** Rain on: CONFIG.weather.rainEnabled and the server's RAIN_ENABLED (off: rain fronts are overcast). */
  rain: boolean;
  /** Season of a moment (default seasonAt); the server passes a forced season here (SEASON_FORCE). */
  seasonOf?: (ms: number) => Season;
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
  // Brief RA: showers — inside a rain front some slots are dry (overcast). Only rain fronts draw this label,
  // so every other front (all of winter) is exactly as before.
  else if (kind === 'rain' && draw(p.seed, `shower:${slot}`) < CONFIG.weather.showerDryChance) kind = 'overcast';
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
  /** Brief TW: a forced season phase (SEASON_PHASE_FORCE, admin `phase`); absent / null = not forced. */
  phase?: SeasonPhaseSample | null;
}

/**
 * Parse a weather force string: 'clear' | 'overcast' | 'snow' | 'snow:0.8' | 'overcast:0.5' | 'rain' | 'rain:0.8'.
 * Intensity clamped to 0..1 (default 1; `clear` always 0). 'rain…' while rain is off, and anything else →
 * null (the caller logs a warning and ignores it, or refuses it).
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

// ---------------------------------------------------------------------------
// Cycle 09 (Brief TW): the thaw — the land follows the seasons. Pure, by UTC date.
// ---------------------------------------------------------------------------

/**
 * The look of the land through the year (finer than Season; northern hemisphere, UTC dates):
 * `deep_winter` 1 Dec – 14 Feb, `late_winter` 15 Feb – end of Feb, `early_spring` 1–31 Mar,
 * `spring` 1 Apr – 31 May, `summer` 1 Jun – 31 Aug, `autumn` 1 Sep – 30 Nov.
 */
export type SeasonPhase = 'deep_winter' | 'late_winter' | 'early_spring' | 'spring' | 'summer' | 'autumn';
export const SEASON_PHASES: readonly SeasonPhase[] = ['deep_winter', 'late_winter', 'early_spring', 'spring', 'summer', 'autumn'];

/** A phase and how far into it (0 at its first instant, → 1 at its last). */
export interface SeasonPhaseSample {
  phase: SeasonPhase;
  progress: number;
}

export function isSeasonPhase(v: unknown): v is SeasonPhase {
  return typeof v === 'string' && (SEASON_PHASES as readonly string[]).includes(v);
}

/** The season phase of a UTC moment, with 0..1 progress inside it (pure; [start, end) bounds in UTC ms). */
export function seasonPhaseAt(nowMs: number): SeasonPhaseSample {
  const d = new Date(nowMs);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const day = d.getUTCDate();
  let phase: SeasonPhase;
  let start: number;
  let end: number;
  if (m === 11) {
    phase = 'deep_winter';
    start = Date.UTC(y, 11, 1);
    end = Date.UTC(y + 1, 1, 15);
  } else if (m === 0 || (m === 1 && day < 15)) {
    phase = 'deep_winter';
    start = Date.UTC(y - 1, 11, 1);
    end = Date.UTC(y, 1, 15);
  } else if (m === 1) {
    phase = 'late_winter';
    start = Date.UTC(y, 1, 15);
    end = Date.UTC(y, 2, 1);
  } else if (m === 2) {
    phase = 'early_spring';
    start = Date.UTC(y, 2, 1);
    end = Date.UTC(y, 3, 1);
  } else if (m <= 4) {
    phase = 'spring';
    start = Date.UTC(y, 3, 1);
    end = Date.UTC(y, 5, 1);
  } else if (m <= 7) {
    phase = 'summer';
    start = Date.UTC(y, 5, 1);
    end = Date.UTC(y, 8, 1);
  } else {
    phase = 'autumn';
    start = Date.UTC(y, 8, 1);
    end = Date.UTC(y, 11, 1);
  }
  return { phase, progress: clamp((nowMs - start) / (end - start), 0, 1) };
}

/** SEASON_FORCE / the admin `season`: the middle of that season's main phase (winter → deep_winter 0.5). */
export function seasonPhaseForSeason(season: Season): SeasonPhaseSample {
  const phase: SeasonPhase = season === 'winter' ? 'deep_winter' : season;
  return { phase, progress: 0.5 };
}

/**
 * Parse a phase force (SEASON_PHASE_FORCE, the admin `phase` field): 'spring' (the middle of it, 0.5) or
 * 'spring:0.2' (progress clamped to 0..1). Anything else → null (the caller warns / refuses).
 */
export function parseSeasonPhaseForce(raw: string | undefined | null): SeasonPhaseSample | null {
  if (typeof raw !== 'string') return null;
  const parts = raw.trim().toLowerCase().split(':');
  const phase = parts[0];
  if (parts.length > 2 || !isSeasonPhase(phase)) return null;
  let progress = 0.5;
  if (parts.length === 2) {
    const s = parts[1]!.trim();
    const n = Number(s);
    if (s === '' || !Number.isFinite(n)) return null;
    progress = clamp(n, 0, 1);
  }
  return { phase, progress };
}

// ---------------------------------------------------------------------------
// Cycle 09 (Brief RA): spring showers — wet ground. Pure, deterministic, visual only.
// ---------------------------------------------------------------------------

/** How far back wetnessAt replays (wet ground dries from 1 in 1 / dryPerHour ≈ 1.5 h, so 12 h is plenty). */
export const WETNESS_LOOKBACK_HOURS = 12;

/** One step of the wetness model: `hours` of weather `w` from `wet`, clamped to 0..1. Pure. */
export function wetnessStep(wet: number, w: WeatherSample, hours: number): number {
  const c = CONFIG.weather.wetness;
  const next = w.kind === 'rain' ? wet + c.wetPerHour * clamp(w.intensity, 0, 1) * hours : wet - c.dryPerHour * hours;
  return clamp(next, 0, 1);
}

/**
 * 0..1 wet ground at `nowMs`, visual only: replays the slots of the last WETNESS_LOOKBACK_HOURS from 0, like
 * snowCoverAt: + CONFIG.weather.wetness.wetPerHour × intensity while it rains, − dryPerHour otherwise,
 * clamped to 0..1 at every step, the current slot counted up to `nowMs`. `sampleAt` replaces the model's
 * weather (the server passes a forced weather: as if it had held for the whole lookback). With rain off
 * (`p.rain` false) the model never rains, so the ground stays dry. Pure, deterministic, < 1 ms.
 */
export function wetnessAt(nowMs: number, p: WeatherParams, sampleAt?: (ms: number) => WeatherSample): number {
  let t = nowMs - WETNESS_LOOKBACK_HOURS * HOUR_MS;
  let wet = 0;
  while (t < nowMs) {
    const end = Math.min((weatherSlot(t, p.slotMs) + 1) * p.slotMs, nowMs);
    wet = wetnessStep(wet, sampleAt ? sampleAt(t) : weatherAt(t, p), (end - t) / HOUR_MS);
    t = end;
  }
  return wet;
}

/** Wetness on the CONFIG.weather.wetness.quantum grid (what the payload carries). */
export function quantizeWetness(w: number): number {
  const q = CONFIG.weather.wetness.quantum;
  return Number((Math.round(clamp(w, 0, 1) / q) * q).toFixed(4));
}
