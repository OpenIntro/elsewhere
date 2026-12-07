/**
 * Cycle 08w (Brief WS): the world's season, winter-lights period, weather and snow cover.
 *
 * Deterministic, not stored: everything is a pure function of real UTC time and a seed (the persisted world
 * id, or WEATHER_SEED) through shared/src/weather.ts, so a restart gives exactly the same weather and every
 * room of the process sees the same payload. Operator overrides: env forces (server/src/env.ts `weather`)
 * and a memory-only admin override (GET/POST API.adminWeather, gone at restart). Precedence for each field:
 * admin > env force > model; WEATHER_ENABLED=0 turns the model off (clear, no snow cover) but never beats an
 * explicit force.
 *
 * Delivered as S2C.weather: to each joining session right after its welcome (onPlayerJoin), and to a room
 * whenever the process-wide payload's change key differs from what that room last got (tick). One evaluation
 * per CONFIG.weather.evalMs per process, not per room. No C2S: no client input changes the weather.
 */
import {
  CONFIG,
  S2C,
  clamp,
  festiveAt,
  phaseSeason,
  seasonAt,
  seasonPhaseAt,
  SEASON_MID_PHASE,
  seasonalGate,
  snowCoverAt,
  weatherAt,
  type Season,
  type SeasonPhaseSample,
  wetnessAt,
  type SeasonalGate,
  type WeatherOverride,
  type WeatherParams,
  type WeatherPayload,
  type WeatherSample,
} from '@elsewhere/shared';
import type { RoomContext, RoomHooks } from '../rooms/RoomContext.js';
import { createTimeSyncHandler, routeTimeSync } from './timeSync.js';

export interface WeatherOptions {
  enabled: boolean;
  seed: string;
  slotMs: number;
  particlesOnPhones: boolean;
  /** From env (parsed with parseWeatherForce etc.). */
  override: WeatherOverride;
  now?: () => number;
  /** The boot line (default console.log; tests pass a sink). */
  log?: (line: string) => void;
  /**
   * Cycle 09 (Brief RA): rain on (default CONFIG.weather.rainEnabled; RAIN_ENABLED through ENV.weather). Off: no
   * payload ever has `rain` (fronts and forces become `overcast`), wetness 0.
   */
  rain?: boolean;
}

export interface WeatherService extends RoomHooks {
  /** The payload as the server would send it now (cached for CONFIG.weather.evalMs). */
  current(): WeatherPayload;
  /** For building rules (BL): computed from current(). */
  gate(): SeasonalGate;
  /** Cycle 09 (Brief RA): rain is on in this process (CONFIG.weather.rainEnabled and RAIN_ENABLED). */
  rainEnabled(): boolean;
  /** Admin: replace the runtime override (null fields clear); returns the new payload. */
  setAdminOverride(o: Partial<WeatherOverride> | { reset: true }): WeatherPayload;
  adminState(): { payload: WeatherPayload; env: WeatherOverride; admin: WeatherOverride };
  /**
   * Brief RS: called for one session when its client asks for a resync (`C2S.timeSync {resync: true}`, sent
   * right after an automatic reconnect into the same session), under the request's limit of once a second per
   * session, joined players only. A throwing listener is logged and does not stop the others. Returns an unsubscribe.
   */
  onResync(fn: (ctx: RoomContext, sessionId: string) => void): () => void;
  /** The C2S.timeSync handler of one room, as the live room routes it (weather resend + onResync listeners; tests). */
  timeSyncHandler(ctx: RoomContext): (sessionId: string, raw: unknown) => boolean;
}

/** No override. `phase` (Brief TW) is optional and absent here: code reads it as `o.phase ?? null`. */
export const NO_OVERRIDE: WeatherOverride = Object.freeze({ weather: null, cover: null, season: null, festive: null });

const round2 = (v: number) => Math.round(v * 100) / 100;
/** Brief TW: phase progress as sent (1/16 steps). */
const round16 = (v: number) => Math.round(clamp(v, 0, 1) * 16) / 16;

/**
 * Brief TW (R7): the land's phase and season at `t`. A forced phase (admin beats env) implies its season;
 * a forced season alone stands for its middle phase; otherwise the server's UTC date. Progress 0.5 when forced.
 */
export function resolvePhase(t: number, env: WeatherOverride, admin: WeatherOverride): SeasonPhaseSample & { season: Season; forced: boolean } {
  const phaseForced = admin.phase ?? env.phase ?? null;
  const seasonForced = admin.season ?? env.season ?? null;
  if (phaseForced) return { phase: phaseForced, progress: 0.5, season: phaseSeason(phaseForced), forced: true };
  if (seasonForced) return { phase: SEASON_MID_PHASE[seasonForced], progress: 0.5, season: seasonForced, forced: true };
  const s = seasonPhaseAt(t);
  return { ...s, season: seasonAt(t), forced: false };
}
/** The model's cover on the CONFIG.weather.cover.quantum grid (so every client holds the same value between sends). */
function quantizeCover(c: number): number {
  const q = CONFIG.weather.cover.quantum;
  return Number((Math.round(clamp(c, 0, 1) / q) * q).toFixed(4));
}
/** Brief RA: wetness on the CONFIG.weather.wet.quantum grid. */
function quantizeWet(w: number): number {
  const q = CONFIG.weather.wet.quantum;
  return Number((Math.round(clamp(w, 0, 1) / q) * q).toFixed(4));
}

/**
 * What decides a re-send: season, festive, kind, intensity (0.01), snow cover (the quantum), forced,
 * particlesOnPhones — plus the next slot boundary, so a client that joined earlier and one that joins now
 * always hold an equal payload (one extra send per slot at most). Appended (cycle 09): wetness (Brief RA).
 */
export function weatherChangeKey(p: WeatherPayload): string {
  const q = CONFIG.weather.cover.quantum;
  return [
    p.season,
    p.festive ? 1 : 0,
    p.kind,
    round2(p.intensity).toFixed(2),
    Math.round(p.snowCover / q),
    p.forced ? 1 : 0,
    p.particlesOnPhones ? 1 : 0,
    p.nextChangeAt,
    // Brief TW: the land's phase and its progress (1/16).
    p.phase ?? '-',
    Math.round((p.phaseProgress ?? 0) * 16),
    // Brief RA: wet ground (on its 0.05 grid).
    Math.round((p.wetness ?? 0) / CONFIG.weather.wet.quantum),
  ].join('|');
}

const sameSample = (a: WeatherSample, b: WeatherSample) => a.kind === b.kind && round2(a.intensity) === round2(b.intensity);

const describe = (o: WeatherOverride): string => {
  const parts: string[] = [];
  if (o.weather) parts.push(`weather=${o.weather.kind}:${o.weather.intensity}`);
  if (o.cover !== null) parts.push(`cover=${o.cover}`);
  if (o.season) parts.push(`season=${o.season}`);
  if (o.festive !== null) parts.push(`festive=${o.festive ? 'on' : 'off'}`);
  if (o.phase) parts.push(`phase=${o.phase}`);
  return parts.length ? parts.join(' ') : 'none';
};

/**
 * Cycle 12 (Brief AL): the unforced model's params for `opts` — the same seed, slot, front length, rain rule and
 * showers createWeather's evaluate() passes when no season or phase is forced (the almanac samples with these).
 */
export function weatherModelParams(opts: Pick<WeatherOptions, 'seed' | 'slotMs' | 'rain'>): WeatherParams {
  return { seed: opts.seed, slotMs: opts.slotMs, slotsPerFront: CONFIG.weather.slotsPerFront, rain: (opts.rain ?? CONFIG.weather.rainEnabled) && CONFIG.weather.rainEnabled, seasonOf: seasonAt, showers: true };
}

export function createWeather(opts: WeatherOptions): WeatherService {
  const now = opts.now ?? Date.now;
  /** Brief RA: rain on in this process (the hard rule, the model's rain table, wetness). */
  const rainOn = (opts.rain ?? CONFIG.weather.rainEnabled) && CONFIG.weather.rainEnabled;
  const env: WeatherOverride = { ...NO_OVERRIDE, ...opts.override };
  let admin: WeatherOverride = { ...NO_OVERRIDE };
  /** The last evaluation (process-wide). */
  let cache: { at: number; payload: WeatherPayload } | null = null;
  /** What each room last got (by room id). */
  const roomKeys = new Map<string, string>();

  function evaluate(t: number): WeatherPayload {
    // Brief TW (R7): a forced phase forces its season too (the weather model and the land agree).
    const land = resolvePhase(t, env, admin);
    const forcedSeason: Season | null = (admin.phase ?? env.phase ?? null) ? land.season : (admin.season ?? env.season);
    const seasonOf = forcedSeason ? () => forcedSeason : seasonAt;
    const params: WeatherParams = { seed: opts.seed, slotMs: opts.slotMs, slotsPerFront: CONFIG.weather.slotsPerFront, rain: rainOn, seasonOf, showers: true };
    const model = weatherAt(t, params);
    const forcedWeather = admin.weather ?? env.weather;
    let sample: WeatherSample = forcedWeather ?? (opts.enabled ? { kind: model.kind, intensity: model.intensity } : { kind: 'clear', intensity: 0 });
    // Hard rule: no rain while rain is off (RAIN_ENABLED=0), whatever the table or the forces say.
    if (sample.kind === 'rain' && !rainOn) sample = { kind: 'overcast', intensity: sample.intensity };
    sample = { kind: sample.kind, intensity: sample.kind === 'clear' ? 0 : round2(clamp(sample.intensity, 0, 1)) };
    const forcedCover = admin.cover ?? env.cover;
    const snowCover = forcedCover !== null ? clamp(forcedCover, 0, 1) : opts.enabled ? quantizeCover(snowCoverAt(t, params)) : 0;
    const festive = admin.festive ?? env.festive ?? festiveAt(t);
    const forced = [admin, env].some((o) => o.weather !== null || o.cover !== null || o.season !== null || o.festive !== null || (o.phase ?? null) !== null);
    // Brief RA: wet ground. Under a weather force: rain → its intensity, else dry; otherwise the model (rain on).
    const wetness = !rainOn ? 0 : forcedWeather ? (sample.kind === 'rain' ? quantizeWet(sample.intensity) : 0) : opts.enabled ? quantizeWet(wetnessAt(t, params)) : 0;
    const prev = cache?.payload;
    const changed = !prev || !sameSample(prev, sample);
    return {
      season: seasonOf(t),
      festive,
      kind: sample.kind,
      intensity: sample.intensity,
      // First evaluation: no fade, and a `since` that a restarted server computes identically (the slot start).
      from: !prev ? { ...sample } : changed ? { kind: prev.kind, intensity: prev.intensity } : prev.from,
      since: !prev ? model.slotStart : changed ? t : prev.since,
      rampMs: CONFIG.weather.rampMs,
      snowCover,
      nextChangeAt: model.slotEnd,
      forced,
      particlesOnPhones: opts.particlesOnPhones,
      phase: land.phase,
      phaseProgress: round16(land.progress),
      wetness,
    };
  }

  function current(): WeatherPayload {
    const t = now();
    if (!cache || t - cache.at >= CONFIG.weather.evalMs || t < cache.at) {
      const payload = evaluate(t);
      // Keep the very same object while nothing that clients see changed (every room and joiner get equal payloads).
      cache = { at: t, payload: cache && weatherChangeKey(cache.payload) === weatherChangeKey(payload) && sameSample(cache.payload, payload) ? cache.payload : payload };
    }
    return cache.payload;
  }

  const first = current();
  (opts.log ?? console.log)(
    `[weather] season=${first.season} festive=${first.festive ? 'on' : 'off'} phase=${first.phase}:${first.phaseProgress} kind=${first.kind}:${first.intensity} cover=${first.snowCover} model=${opts.enabled ? 'on' : 'off'} rain=${rainOn ? 'on' : 'off'} wet=${first.wetness ?? 0} slot=${opts.slotMs / 60_000}min env overrides: ${describe(env)}`,
  );

  /** Send the current payload to a room if its key moved; true when sent. */
  function syncRoom(ctx: RoomContext): boolean {
    const p = current();
    const key = weatherChangeKey(p);
    if (roomKeys.get(ctx.roomId) === key) return false;
    roomKeys.set(ctx.roomId, key);
    ctx.broadcast(S2C.weather, p);
    return true;
  }

  /** Brief RS: what a reconnected session gets beyond the weather (services.ts registers it). */
  const resyncListeners = new Set<(ctx: RoomContext, sessionId: string) => void>();
  function fireResync(ctx: RoomContext, sid: string): void {
    for (const fn of resyncListeners) {
      try {
        fn(ctx, sid);
      } catch (err) {
        console.error('[weather] resync listener failed', err);
      }
    }
  }

  return {
    current,
    rainEnabled: () => rainOn,
    gate() {
      const p = current();
      return seasonalGate(p.snowCover, p.festive);
    },
    setAdminOverride(o) {
      if ('reset' in o && o.reset === true) admin = { ...NO_OVERRIDE };
      else {
        const patch = o as Partial<WeatherOverride>;
        // Brief TW: `phase` is kept only while set (an absent member = not forced).
        const phase = patch.phase !== undefined ? patch.phase : (admin.phase ?? null);
        admin = {
          weather: patch.weather !== undefined ? patch.weather : admin.weather,
          cover: patch.cover !== undefined ? (patch.cover === null ? null : clamp(patch.cover, 0, 1)) : admin.cover,
          season: patch.season !== undefined ? patch.season : admin.season,
          festive: patch.festive !== undefined ? patch.festive : admin.festive,
          ...(phase ? { phase } : {}),
        };
      }
      // Re-evaluate at once (rooms pick it up on their next tick).
      if (cache) cache = { at: -Infinity, payload: cache.payload };
      return current();
    },
    adminState() {
      return { payload: current(), env: { ...env }, admin: { ...admin } };
    },
    onRoomCreate(ctx) {
      roomKeys.set(ctx.roomId, weatherChangeKey(current()));
    },
    onResync(fn) {
      resyncListeners.add(fn);
      return () => void resyncListeners.delete(fn);
    },
    timeSyncHandler(ctx) {
      return createTimeSyncHandler(ctx, () => ctx.now(), current, (sid) => fireResync(ctx, sid));
    },
    onPlayerJoin(ctx, sessionId) {
      // Server-time sync answers (C2S.timeSync) ride on this hook: registered once per live room.
      routeTimeSync(ctx, current, (sid) => fireResync(ctx, sid));
      // A room whose key is stale gets the broadcast now (the joiner included); otherwise only the joiner.
      if (!syncRoom(ctx)) ctx.send(sessionId, S2C.weather, current());
    },
    tick(ctx) {
      syncRoom(ctx);
    },
    onRoomDispose(ctx) {
      roomKeys.delete(ctx.roomId);
    },
  };
}
