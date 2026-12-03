/**
 * Server-time sync (the clock rework after cycle 08w): the client's only server-time sample used to be the
 * welcome's `serverTime`, taken when the page got round to handling it. A page busy at join (a phone
 * compiling the world) ran its server clock seconds late for the whole session, and with it the day clock and
 * the weather fades. Now the client asks now and then (C2S.timeSync `{ t }`) and the server answers at once
 * (S2C.timeSync `{ t, serverTime }`, `t` echoed): the client keeps the answer with the shortest round trip.
 *
 * Registered on each Colyseus room from the weather service's onPlayerJoin hook (the menu-order pattern:
 * `matchMaker.getLocalRoomById(ctx.roomId).onMessage`), so WorldRoom's routing is not edited. Guards: a
 * joined player, `t` a finite number, at most one answer per `TIME_SYNC_MIN_INTERVAL_MS` per session (extra
 * requests are dropped silently). It changes nothing on the server.
 *
 * `{ t, resync: true }` (sent by a client right after Colyseus reconnected it into the same session, when
 * the room's broadcasts of the drop window are lost) also resends that session's current S2C.weather, at most
 * once per `WEATHER_RESYNC_MIN_INTERVAL_MS` per session, whatever the time answer's own limit says.
 * Brief RS: under that same limit it also calls `onResync(sid)` (the weather service fires its `onResync`
 * listeners: letters waiting, home helpers, the owner's menu tallies — services.ts), for that session only.
 */
import { matchMaker } from '@colyseus/core';
import { C2S, S2C, type TimeSyncRequest, type WeatherPayload } from '@elsewhere/shared';
import type { RoomContext } from '../rooms/RoomContext.js';

/** A session gets at most one answer this often (clients ask a handful of times after joining, then every 30 s). */
export const TIME_SYNC_MIN_INTERVAL_MS = 500;
/** A session gets at most one weather resend (`resync`) this often. */
export const WEATHER_RESYNC_MIN_INTERVAL_MS = 1000;

/** Validate a request: the echoed client time (any finite number of plausible size), or null. */
export function parseTimeSync(raw: unknown): TimeSyncRequest | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const t = (raw as Record<string, unknown>).t;
  if (typeof t !== 'number' || !Number.isFinite(t) || Math.abs(t) >= 1e15) return null;
  return (raw as Record<string, unknown>).resync === true ? { t, resync: true } : { t };
}

/**
 * The handler (unit tested): answers `sid` through ctx.send unless rate-limited or malformed. A `resync`
 * request (at most once a second per session) resends the weather (`weather`) and calls `onResync` (Brief RS).
 */
export function createTimeSyncHandler(ctx: RoomContext, now: () => number = Date.now, weather?: () => WeatherPayload, onResync?: (sid: string) => void) {
  const last = new Map<string, number>();
  const lastResync = new Map<string, number>();
  return (sid: string, raw: unknown): boolean => {
    if (!ctx.getPlayer(sid)) return false;
    const req = parseTimeSync(raw);
    if (!req) return false;
    const t = now();
    if (req.resync && (weather || onResync)) {
      const prevResync = lastResync.get(sid);
      if (prevResync === undefined || t - prevResync >= WEATHER_RESYNC_MIN_INTERVAL_MS) {
        lastResync.set(sid, t);
        if (lastResync.size > 4 * 256) for (const id of lastResync.keys()) if (!ctx.getPlayer(id)) lastResync.delete(id);
        if (weather) ctx.send(sid, S2C.weather, weather());
        onResync?.(sid);
      }
    }
    const prev = last.get(sid);
    if (prev !== undefined && t - prev < TIME_SYNC_MIN_INTERVAL_MS) return false;
    last.set(sid, t);
    if (last.size > 4 * 256) for (const id of last.keys()) if (!ctx.getPlayer(id)) last.delete(id);
    ctx.send(sid, S2C.timeSync, { t: req.t, serverTime: t });
    return true;
  };
}

const routed = new WeakSet<RoomContext>();
/** Register C2S.timeSync on the live Colyseus room behind `ctx` (once per room; no-op without one, e.g. in tests). */
export function routeTimeSync(ctx: RoomContext, weather?: () => WeatherPayload, onResync?: (sid: string) => void): void {
  if (routed.has(ctx)) return;
  const room = matchMaker.getLocalRoomById(ctx.roomId);
  if (!room) return;
  routed.add(ctx);
  const handle = createTimeSyncHandler(ctx, () => ctx.now(), weather, onResync);
  room.onMessage(C2S.timeSync, (client: { sessionId: string }, raw: unknown) => {
    try {
      handle(client.sessionId, raw);
    } catch (err) {
      console.error('[time] time_sync handler failed', err);
    }
  });
}
