/**
 * Brief SF: snowball fights (both players opt in), server-authoritative.
 *
 *  - Snow play is a per-SESSION flag (C2S.snowPlay {on}); nothing is stored. Off by default; the client
 *    re-sends its stored choice after every welcome. The room hears who is playing (S2C.snowPlayers) on
 *    join, on every change and on a same-session resync (services.ts wires `sendRoster` to weather.onResync).
 *  - A throw (C2S.snowball {target}) is decided here, at the throw, in this order (first failure answers,
 *    always with S2C.snowballResult): joined + plain object + well-formed target (`bad_request`) →
 *    SNOWPLAY_ENABLED and snow on the ground (`no_snow`) → thrower playing (`not_playing`) → chat-muted
 *    (`muted`) → rate limits (`rate_limited`, each with S2C.rateLimited): `minIntervalMs` since the profile's
 *    last accepted throw, then `perTargetPerMinute` accepted throws at one target profile (neither charges
 *    the bucket nor counts as a moderation strike: a real client mirrors them with the shared
 *    `createSnowballPacer` and never sends early), then the per-profile `snowball` bucket (charged by every
 *    request that reaches it; ONLY its refusals are moderation strikes, so a scripted flood still
 *    auto-mutes while ordinary play never does) → the target is in this room, is not the thrower's own
 *    profile (a second session of the same person) / the yeti is there (`no_target`) → the target is
 *    playing and neither blocked the other (`unavailable`: one neutral text for both, so a block is never
 *    revealed) → both outdoors (`indoors`) → server distance ≤ range (`too_far`) → the cheap line of sight
 *    (`line`). On success one S2C.snowball goes to everyone in the room except sessions whose profile
 *    blocks or is blocked by the thrower's (R21; positions at the throw, `landsAt` from snowballFlightMs).
 *    No dodging, no physics, no scores.
 *  - Blocks (R21): the roster is per viewer — a viewer never sees as playing anyone they block or who blocks
 *    them. It is sent on every change and re-checked once a second per room (a block made mid-session shows
 *    within a second); the lookups are the moderation service's in-memory sets (no DB per throw or tick).
 *  - The Gazette (rule 11): per `locationAt` location of the thrower, within `fight.windowMs`, at least
 *    `minThrowers` distinct thrower profiles and `minPairs` distinct pairs of people who threw at each other
 *    (unordered: A→B and B→A are one pair) → one
 *    `snowball_fight` World Memory event (place and count only, never names), at most one per location per
 *    `perLocationCooldownMs`. Throws at the yeti and the yeti's flurries never count.
 *  - Seam for Brief YT: `setYetiTarget` (the yeti's position and its hit reaction), `flurry` (the yeti's
 *    spray back at a thrower: validated here, broadcast with `flurry: true`, never counted).
 *  - Messages are registered on each Colyseus room from the join hooks (the gatherings pattern), so
 *    server/src/rooms/* is not edited.
 */
import { matchMaker } from '@colyseus/core';
import {
  C2S,
  CONFIG,
  S2C,
  SNOWBALL_REFUSAL_TEXT,
  locationAt,
  snowOutdoors,
  snowballFlightMs,
  snowballLineClear,
  type LocationId,
  type PieceIndex,
  type PieceLike,
  type RateLimitRule,
  type SeasonalGate,
  type SnowballEvent,
  type SnowballRefusal,
  type SnowballResultPayload,
  type SnowballTarget,
  type SnowPlayersPayload,
  type Vec2,
} from '@elsewhere/shared';
import type { MemoryService } from '../memory/index.js';
import type { ModerationService } from '../moderation/index.js';
import { RateLimiter } from '../moderation/rateLimit.js';
import type { RoomContext, RoomHooks } from '../rooms/RoomContext.js';

/** Brief YT's yeti as a snowball target: where it stands now (null while absent) and its reaction to a hit. */
export interface YetiSnowTarget {
  position(): Vec2 | null;
  hit(ctx: RoomContext, sid: string): void;
}

export interface SnowplayOptions {
  /** SNOWPLAY_ENABLED (default on). */
  enabled?: boolean;
  /** Bucket overrides (tests); default CONFIG.rateLimits.snowPlay / snowball. */
  rates?: { snowPlay?: RateLimitRule; snowball?: RateLimitRule };
}

export interface SnowplayDeps {
  moderation: Pick<ModerationService, 'isBlockedBetween' | 'chatMutedFor' | 'noteRateLimited'>;
  building: { readonly index: PieceIndex<PieceLike> };
  weather: { gate(): SeasonalGate };
  memory: Pick<MemoryService, 'record'>;
  options?: SnowplayOptions;
  now?: () => number;
  /** Internal decisions (refusal codes as decided), for tests and the server log. */
  log?: (e: { action: 'snowPlay' | 'snowball'; profileId: string; ok: boolean; code?: SnowballRefusal; to?: string }) => void;
}

export interface SnowplayService extends RoomHooks {
  readonly enabled: boolean;
  /** Has this session switched Snow play on? */
  isPlaying(ctx: RoomContext, sid: string): boolean;
  /** Brief YT: the yeti as a target (null: no yeti; `{kind:'yeti'}` throws are refused `no_target`). */
  setYetiTarget(t: YetiSnowTarget | null): void;
  /** Brief YT: the yeti's snow flurry back at `toSid` from `from`; validated here; never counted. */
  flurry(ctx: RoomContext, toSid: string, from: Vec2): boolean;
  /** The roster to one session (join, resync). */
  sendRoster(ctx: RoomContext, sid: string): void;
  /** One C2S.snowPlay (the room route calls this; tests call it directly). */
  handlePlay(ctx: RoomContext, sid: string, raw: unknown): void;
  /** One C2S.snowball. */
  handleThrow(ctx: RoomContext, sid: string, raw: unknown): void;
  /** Await queued work (the Gazette record; tests). */
  flush(): Promise<void>;
}

const SID_MAX = 64;
const MINUTE = 60_000;
/** Throws remembered per location for the Gazette rule (a hard cap, oldest dropped). */
const FIGHT_LOG_MAX = 400;

interface FightThrow {
  at: number;
  from: string;
  to: string;
}

export function createSnowplay(deps: SnowplayDeps): SnowplayService {
  const { moderation, building, weather, memory } = deps;
  const now = deps.now ?? Date.now;
  const enabled = deps.options?.enabled ?? true;
  const cfg = CONFIG.snowplay;
  const limiter = new RateLimiter(
    { snowPlay: deps.options?.rates?.snowPlay ?? CONFIG.rateLimits.snowPlay, snowball: deps.options?.rates?.snowball ?? CONFIG.rateLimits.snowball },
    now,
  );
  const log = deps.log ?? (() => undefined);

  const playing = new Map<RoomContext, Set<string>>();
  const routed = new WeakSet<RoomContext>();
  /** Profile → server ms of its last accepted throw. */
  const lastThrow = new Map<string, number>();
  /** `${from}\0${to}` (profiles) → server ms of accepted throws in the last minute. */
  const perTarget = new Map<string, number[]>();
  const fights = new Map<LocationId, FightThrow[]>();
  const lastFight = new Map<LocationId, number>();
  let yeti: YetiSnowTarget | null = null;
  let seq = 0;
  let lastPrune = 0;
  let pending: Promise<unknown> = Promise.resolve();

  const profileOf = (ctx: RoomContext, sid: string): string | undefined => {
    const p = ctx.getPlayer(sid);
    return p?.profileId || ctx.getProfile(sid)?.id || undefined;
  };
  const setOf = (ctx: RoomContext): Set<string> => {
    let s = playing.get(ctx);
    if (!s) playing.set(ctx, (s = new Set()));
    return s;
  };
  const isPlaying = (ctx: RoomContext, sid: string): boolean => !!playing.get(ctx)?.has(sid) && !!ctx.getPlayer(sid);
  const snowLies = (): boolean => {
    if (!enabled) return false;
    try {
      return weather.gate().snowOnGround;
    } catch {
      return false;
    }
  };

  /** True when the two profiles' sessions must not see each other play (either blocked the other). */
  const blockedPair = (a: string | undefined, b: string | undefined): boolean => !!a && !!b && a !== b && moderation.isBlockedBetween(a, b);
  /** The roster as `viewer` may see it (R21: minus anyone in a block with the viewer). */
  function roster(ctx: RoomContext, viewer: string): SnowPlayersPayload {
    if (!enabled) return { sessionIds: [], paused: true };
    const vp = profileOf(ctx, viewer);
    const ids: string[] = [];
    for (const s of playing.get(ctx) ?? []) {
      if (ids.length >= cfg.rosterMax) break;
      const p = ctx.getPlayer(s);
      if (!p) continue;
      if (s !== viewer && blockedPair(vp, p.profileId || undefined)) continue;
      ids.push(s);
    }
    return { sessionIds: ids };
  }
  /** Last roster key sent to each session (per room), so the once-a-second check sends only changes. */
  const sentRoster = new Map<RoomContext, Map<string, string>>();
  const lastCheck = new Map<RoomContext, number>();
  function sendRosterTo(ctx: RoomContext, sid: string, force: boolean): void {
    const r = roster(ctx, sid);
    const key = `${r.paused ? 'p' : ''}${r.sessionIds.join(',')}`;
    let m = sentRoster.get(ctx);
    if (!m) sentRoster.set(ctx, (m = new Map()));
    if (!force && m.get(sid) === key) return;
    m.set(sid, key);
    ctx.send(sid, S2C.snowPlayers, r);
  }
  function pushRoster(ctx: RoomContext): void {
    for (const sid of ctx.sessionIds()) if (ctx.getPlayer(sid)) sendRosterTo(ctx, sid, false);
  }

  function answer(ctx: RoomContext, sid: string, p: SnowballResultPayload): void {
    ctx.send(sid, S2C.snowballResult, p);
  }
  function refuse(ctx: RoomContext, sid: string, action: 'snowPlay' | 'snowball', pid: string, code: SnowballRefusal, to?: string): void {
    log({ action, profileId: pid, ok: false, code, ...(to ? { to } : {}) });
    answer(ctx, sid, { action, ok: false, reason: code, text: SNOWBALL_REFUSAL_TEXT[code] });
  }
  /** A pace refusal. `strike`: the token bucket only (QA rework) — interval and per-target refusals are no strike. */
  function limited(ctx: RoomContext, sid: string, pid: string, wait: number, type: typeof C2S.snowPlay | typeof C2S.snowball, strike: boolean): void {
    ctx.send(sid, S2C.rateLimited, { action: type, retryInMs: Math.max(1, Math.ceil(wait)) });
    if (strike) moderation.noteRateLimited(ctx, sid, type);
    refuse(ctx, sid, type === C2S.snowPlay ? 'snowPlay' : 'snowball', pid, 'rate_limited');
  }

  function parseTarget(raw: unknown): SnowballTarget | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const t = (raw as { target?: unknown }).target;
    if (!t || typeof t !== 'object' || Array.isArray(t)) return null;
    const k = (t as { kind?: unknown }).kind;
    if (k === 'yeti') return { kind: 'yeti' };
    if (k !== 'player') return null;
    const s = (t as { sessionId?: unknown }).sessionId;
    if (typeof s !== 'string' || !s || s.length > SID_MAX) return null;
    return { kind: 'player', sessionId: s };
  }

  function prune(t: number): void {
    if (t - lastPrune < 10_000) return;
    lastPrune = t;
    for (const [k, list] of perTarget) {
      const keep = list.filter((x) => t - x < MINUTE);
      if (keep.length) perTarget.set(k, keep);
      else perTarget.delete(k);
    }
    for (const [k, at] of lastThrow) if (t - at > cfg.minIntervalMs) lastThrow.delete(k);
    for (const [loc, list] of fights) {
      const keep = list.filter((x) => t - x.at <= cfg.fight.windowMs);
      if (keep.length) fights.set(loc, keep);
      else fights.delete(loc);
    }
  }

  /** Rule 11: count one accepted player→player throw towards a Gazette line for its place. */
  function countForGazette(loc: LocationId | undefined, from: string, to: string, t: number): void {
    if (!loc || from === to) return;
    const list = (fights.get(loc) ?? []).filter((x) => t - x.at <= cfg.fight.windowMs);
    list.push({ at: t, from, to });
    if (list.length > FIGHT_LOG_MAX) list.splice(0, list.length - FIGHT_LOG_MAX);
    fights.set(loc, list);
    const prev = lastFight.get(loc);
    if (prev !== undefined && t - prev < cfg.fight.perLocationCooldownMs) return;
    // A pair is two different people (a throw within one profile never reaches here: `no_target`).
    const throwers = new Set(list.map((x) => x.from));
    // A pair is the two people, whichever way the snowball went (A→B and B→A are one pair): with directed
    // pairs three throwers would always make three pairs, and the brief's "3 throwers but 2 pairs" could not happen.
    const pairs = new Set(list.map((x) => (x.from < x.to ? `${x.from}\u0000${x.to}` : `${x.to}\u0000${x.from}`)));
    if (throwers.size < cfg.fight.minThrowers || pairs.size < cfg.fight.minPairs) return;
    const people = new Set([...list.map((x) => x.from), ...list.map((x) => x.to)]);
    lastFight.set(loc, t);
    fights.delete(loc);
    pending = pending
      .then(() => memory.record({ kind: 'snowball_fight', actors: [], locationId: loc, data: { count: people.size }, significance: 1 }))
      .catch((err: unknown) => console.error('[snowplay] gazette record failed', err));
  }

  function route(ctx: RoomContext): void {
    if (routed.has(ctx)) return;
    const room = matchMaker.getLocalRoomById(ctx.roomId);
    if (!room) return;
    routed.add(ctx);
    room.onMessage(C2S.snowPlay, (client: { sessionId: string }, raw: unknown) => {
      try {
        service.handlePlay(ctx, client.sessionId, raw);
      } catch (err) {
        console.error('[snowplay] snow_play failed', err);
        ctx.error(client.sessionId, 'internal', 'Something went wrong', C2S.snowPlay);
      }
    });
    room.onMessage(C2S.snowball, (client: { sessionId: string }, raw: unknown) => {
      try {
        service.handleThrow(ctx, client.sessionId, raw);
      } catch (err) {
        console.error('[snowplay] snowball failed', err);
        ctx.error(client.sessionId, 'internal', 'Something went wrong', C2S.snowball);
      }
    });
  }

  function broadcastThrow(ctx: RoomContext, from: string, to: string, a: Vec2, b: Vec2, flurry: boolean): SnowballEvent {
    const at = now();
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    const ev: SnowballEvent = { id: ++seq, from, to, fx: a.x, fz: a.z, tx: b.x, tz: b.z, at, landsAt: at + snowballFlightMs(d), ...(flurry ? { flurry: true } : {}) };
    // R21: everyone in the room except the sessions in a block with the thrower (the yeti blocks nobody).
    const fromPid = from === 'yeti' ? undefined : profileOf(ctx, from);
    if (!fromPid) ctx.broadcast(S2C.snowball, ev);
    else for (const s of ctx.sessionIds()) if (s === from || !blockedPair(fromPid, profileOf(ctx, s))) ctx.send(s, S2C.snowball, ev);
    return ev;
  }

  const service: SnowplayService = {
    enabled,
    isPlaying,
    setYetiTarget(t) {
      yeti = t;
    },
    sendRoster(ctx, sid) {
      if (!ctx.getPlayer(sid)) return;
      sendRosterTo(ctx, sid, true);
    },
    flurry(ctx, toSid, from) {
      if (!snowLies()) return false;
      const p = ctx.getPlayer(toSid);
      if (!p || !isPlaying(ctx, toSid)) return false;
      if (!Number.isFinite(from.x) || !Number.isFinite(from.z)) return false;
      const idx = building.index;
      if (!snowOutdoors(idx, { x: p.x, z: p.z, level: p.level }) || !snowOutdoors(idx, { x: from.x, z: from.z, level: 0 })) return false;
      if (Math.hypot(p.x - from.x, p.z - from.z) > cfg.range) return false;
      if (!snowballLineClear(idx, from, { x: p.x, z: p.z })) return false;
      broadcastThrow(ctx, 'yeti', toSid, from, { x: p.x, z: p.z }, true);
      return true;
    },
    handlePlay(ctx, sid, raw) {
      const pid = profileOf(ctx, sid);
      if (!ctx.getPlayer(sid) || !pid) return;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw) || typeof (raw as { on?: unknown }).on !== 'boolean') return refuse(ctx, sid, 'snowPlay', pid, 'bad_request');
      const wait = limiter.take(pid, 'snowPlay');
      if (wait > 0) return limited(ctx, sid, pid, wait, C2S.snowPlay, true);
      const on = (raw as { on: boolean }).on;
      const set = setOf(ctx);
      const was = set.has(sid);
      if (on) set.add(sid);
      else set.delete(sid);
      log({ action: 'snowPlay', profileId: pid, ok: true });
      answer(ctx, sid, { action: 'snowPlay', ok: true, on, text: on ? 'Snow play is on.' : 'Snow play is off.' });
      if (was !== on) pushRoster(ctx);
    },
    handleThrow(ctx, sid, raw) {
      const me = ctx.getPlayer(sid);
      const pid = profileOf(ctx, sid);
      if (!me || !pid) return;
      const t = now();
      prune(t);
      const target = parseTarget(raw);
      if (!target) return refuse(ctx, sid, 'snowball', pid, 'bad_request');
      if (!snowLies()) return refuse(ctx, sid, 'snowball', pid, 'no_snow');
      if (!isPlaying(ctx, sid)) return refuse(ctx, sid, 'snowball', pid, 'not_playing');
      if (moderation.chatMutedFor(pid) > 0) return refuse(ctx, sid, 'snowball', pid, 'muted');
      // Rate limits: the interval and the per-target minute (accepted throws; no strike, no bucket charge),
      // then the bucket (every request that got there; its refusals are the only moderation strikes).
      const last = lastThrow.get(pid);
      if (last !== undefined && t - last < cfg.minIntervalMs) return limited(ctx, sid, pid, cfg.minIntervalMs - (t - last), C2S.snowball, false);
      const other = target.kind === 'player' && target.sessionId !== sid ? ctx.getPlayer(target.sessionId) : undefined;
      // Another session of the thrower's own profile is no target (`no_target` below); no pair key for it.
      const otherPid = other?.profileId && other.profileId !== pid ? other.profileId : undefined;
      const pairKey = otherPid ? `${pid}\u0000${otherPid}` : target.kind === 'yeti' ? `${pid}\u0000yeti` : '';
      if (pairKey) {
        const recent = (perTarget.get(pairKey) ?? []).filter((x) => t - x < MINUTE);
        if (recent.length >= cfg.perTargetPerMinute) return limited(ctx, sid, pid, MINUTE - (t - recent[0]!), C2S.snowball, false);
      }
      const wait = limiter.take(pid, 'snowball');
      if (wait > 0) return limited(ctx, sid, pid, wait, C2S.snowball, true);
      // The target.
      let to: Vec2;
      let toLevel = 0;
      if (target.kind === 'yeti') {
        const pos = yeti?.position() ?? null;
        if (!pos) return refuse(ctx, sid, 'snowball', pid, 'no_target', 'yeti');
        to = { x: pos.x, z: pos.z };
      } else {
        if (!other || !otherPid) return refuse(ctx, sid, 'snowball', pid, 'no_target');
        if (!isPlaying(ctx, target.sessionId) || blockedPair(pid, otherPid)) return refuse(ctx, sid, 'snowball', pid, 'unavailable', otherPid);
        to = { x: other.x, z: other.z };
        toLevel = other.level;
      }
      const from = { x: me.x, z: me.z };
      const idx = building.index;
      if (!snowOutdoors(idx, { ...from, level: me.level }) || !snowOutdoors(idx, { ...to, level: toLevel })) return refuse(ctx, sid, 'snowball', pid, 'indoors');
      if (Math.hypot(to.x - from.x, to.z - from.z) > cfg.range) return refuse(ctx, sid, 'snowball', pid, 'too_far');
      if (!snowballLineClear(idx, from, to)) return refuse(ctx, sid, 'snowball', pid, 'line');
      // Accepted.
      lastThrow.set(pid, t);
      const recent = (perTarget.get(pairKey) ?? []).filter((x) => t - x < MINUTE);
      recent.push(t);
      perTarget.set(pairKey, recent);
      const toId = target.kind === 'yeti' ? 'yeti' : target.sessionId;
      broadcastThrow(ctx, sid, toId, from, to, false);
      log({ action: 'snowball', profileId: pid, ok: true, to: otherPid ?? 'yeti' });
      answer(ctx, sid, { action: 'snowball', ok: true, text: '' });
      if (target.kind === 'yeti') {
        try {
          yeti?.hit(ctx, sid);
        } catch (err) {
          console.error('[snowplay] yeti hit failed', err);
        }
      } else if (otherPid) countForGazette(locationAt(from)?.id, pid, otherPid, t);
    },
    flush: async () => {
      await pending;
    },

    onRoomCreate(ctx) {
      playing.set(ctx, new Set());
    },
    onRoomDispose(ctx) {
      playing.delete(ctx);
      sentRoster.delete(ctx);
      lastCheck.delete(ctx);
    },
    tick(ctx) {
      // Once a second: the per-viewer rosters again (a block or unblock made since shows within a second).
      const t = now();
      if (t - (lastCheck.get(ctx) ?? 0) < 1000) return;
      lastCheck.set(ctx, t);
      if (!playing.get(ctx)?.size) return;
      pushRoster(ctx);
    },
    onPlayerPreJoin(ctx) {
      // Register the routes before the welcome goes out, so a client's first C2S.snowPlay always has a handler.
      route(ctx);
    },
    onPlayerJoin(ctx, sid) {
      route(ctx);
      service.sendRoster(ctx, sid);
    },
    onPlayerLeave(ctx, sid) {
      sentRoster.get(ctx)?.delete(sid);
      const set = playing.get(ctx);
      if (set?.delete(sid)) pushRoster(ctx);
    },
  };
  return service;
}
