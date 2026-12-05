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
  seasonAt,
  seasonPhaseAt,
  seasonPhaseForSeason,
  seasonalGate,
  snowCoverAt,
  weatherAt,
  type SeasonPhaseSample,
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
}

export interface WeatherService extends RoomHooks {
  /** The payload as the server would send it now (cached for CONFIG.weather.evalMs). */
  current(): WeatherPayload;
  /** For building rules (BL): computed from current(). */
  gate(): SeasonalGate;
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

export const NO_OVERRIDE: WeatherOverride = Object.freeze({ weather: null, cover: null, season: null, festive: null });

const round2 = (v: number) => Math.round(v * 100) / 100;
/** Brief TW: clients recompute the land's look when the phase or this progress step changes. */
export const PHASE_PROGRESS_STEP = 0.05;
/** The model's cover on the CONFIG.weather.cover.quantum grid (so every client holds the same value between sends). */
function quantizeCover(c: number): number {
  const q = CONFIG.weather.cover.quantum;
  return Number((Math.round(clamp(c, 0, 1) / q) * q).toFixed(4));
}

/**
 * What decides a re-send: season, festive, kind, intensity (0.01), snow cover (the quantum), forced,
 * particlesOnPhones — plus the next slot boundary, so a client that joined earlier and one that joins now
 * always hold an equal payload (one extra send per slot at most). Brief TW: plus the season phase and its
 * progress in PHASE_PROGRESS_STEP steps.
 */
export function weatherChangeKey(p: WeatherPayload): string {
  const q = CONFIG.weather.cover.quantum;
  return [p.season, p.festive ? 1 : 0, p.kind, round2(p.intensity).toFixed(2), Math.round(p.snowCover / q), p.forced ? 1 : 0, p.particlesOnPhones ? 1 : 0, p.nextChangeAt, p.phase ?? '-', p.phaseProgress === undefined ? '-' : Math.round(p.phaseProgress / PHASE_PROGRESS_STEP)].join('|');
}

const sameSample = (a: WeatherSample, b: WeatherSample) => a.kind === b.kind && round2(a.intensity) === round2(b.intensity);

const describe = (o: WeatherOverride): string => {
  const parts: string[] = [];
  if (o.weather) parts.push(`weather=${o.weather.kind}:${o.weather.intensity}`);
  if (o.cover !== null) parts.push(`cover=${o.cover}`);
  if (o.season) parts.push(`season=${o.season}`);
  if (o.festive !== null) parts.push(`festive=${o.festive ? 'on' : 'off'}`);
  if (o.phase) parts.push(`phase=${o.phase.phase}:${o.phase.progress}`);
  return parts.length ? parts.join(' ') : 'none';
};

export function createWeather(opts: WeatherOptions): WeatherService {
  const now = opts.now ?? Date.now;
  const env: WeatherOverride = { ...NO_OVERRIDE, ...opts.override };
  let admin: WeatherOverride = { ...NO_OVERRIDE };
  /** The last evaluation (process-wide). */
  let cache: { at: number; payload: WeatherPayload } | null = null;
  /** What each room last got (by room id). */
  const roomKeys = new Map<string, string>();

  function evaluate(t: number): WeatherPayload {
    const forcedSeason = admin.season ?? env.season;
    const seasonOf = forcedSeason ? () => forcedSeason : seasonAt;
    const params: WeatherParams = { seed: opts.seed, slotMs: opts.slotMs, slotsPerFront: CONFIG.weather.slotsPerFront, rain: CONFIG.weather.rainEnabled, seasonOf };
    const model = weatherAt(t, params);
    const forcedWeather = admin.weather ?? env.weather;
    let sample: WeatherSample = forcedWeather ?? (opts.enabled ? { kind: model.kind, intensity: model.intensity } : { kind: 'clear', intensity: 0 });
    // Hard rule: no rain while it is not built, whatever the table or the forces say.
    if (sample.kind === 'rain' && !CONFIG.weather.rainEnabled) sample = { kind: 'overcast', intensity: sample.intensity };
    sample = { kind: sample.kind, intensity: sample.kind === 'clear' ? 0 : round2(clamp(sample.intensity, 0, 1)) };
    const forcedCover = admin.cover ?? env.cover;
    const snowCover = forcedCover !== null ? clamp(forcedCover, 0, 1) : opts.enabled ? quantizeCover(snowCoverAt(t, params)) : 0;
    const festive = admin.festive ?? env.festive ?? festiveAt(t);
    const forced = [admin, env].some((o) => o.weather !== null || o.cover !== null || o.season !== null || o.festive !== null || !!o.phase);
    const phase = phaseOf(t);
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
      ...(phase ? { phase: phase.phase, phaseProgress: round2(phase.progress) } : {}),
    };
  }

  /**
   * Brief TW: the land's season phase. Precedence admin > env > model, as for every field; at each level a
   * forced phase beats a forced season (mapped to the middle of its main phase). With the weather model off
   * (WEATHER_ENABLED=0) and nothing forced: none (clients draw the land as before, in its summer look).
   */
  function phaseOf(t: number): SeasonPhaseSample | null {
    for (const o of [admin, env]) {
      if (o.phase) return o.phase;
      if (o.season) return seasonPhaseForSeason(o.season);
    }
    return opts.enabled ? seasonPhaseAt(t) : null;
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
    `[weather] season=${first.season} phase=${first.phase ?? 'none'}:${first.phaseProgress ?? '-'} festive=${first.festive ? 'on' : 'off'} kind=${first.kind}:${first.intensity} cover=${first.snowCover} model=${opts.enabled ? 'on' : 'off'} slot=${opts.slotMs / 60_000}min env overrides: ${describe(env)}`,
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
    gate() {
      const p = current();
      return seasonalGate(p.snowCover, p.festive);
    },
    setAdminOverride(o) {
      if ('reset' in o && o.reset === true) admin = { ...NO_OVERRIDE };
      else {
        const patch = o as Partial<WeatherOverride>;
        admin = {
          weather: patch.weather !== undefined ? patch.weather : admin.weather,
          cover: patch.cover !== undefined ? (patch.cover === null ? null : clamp(patch.cover, 0, 1)) : admin.cover,
          season: patch.season !== undefined ? patch.season : admin.season,
          festive: patch.festive !== undefined ? patch.festive : admin.festive,
          phase: patch.phase !== undefined ? patch.phase : admin.phase,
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
