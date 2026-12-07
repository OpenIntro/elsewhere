/**
 * The persistent world room (one instance ≈ one shard of The Commons).
 *
 * Foundation responsibilities (owned here):
 *  - join/leave/reconnect, profile resolution, spawn, welcome payload
 *  - authoritative movement: speed budget + shared collision (resolveMovement)
 *  - generic validation for interactions (exists, in range, rate limit)
 *  - emotes, reactions, appearance/name updates
 *  - routing every other message to the service seams (chat, moderation, …)
 *  - profile lifecycle: resume at last position, first-visit / return memory,
 *    periodic autosave, save on leave and on dispose (graceful shutdown)
 */
import { Room, type AuthContext, type Client } from '@colyseus/core';
import {
  C2S,
  CONFIG,
  S2C,
  SYNCED_INTERACTABLES,
  dist,
  findNearestWalkable,
  getInteractable,
  groundHeight,
  isEmote,
  isFiniteNumber,
  isLocomotionAnim,
  isReaction,
  PIECE_INTERACT_PREFIX,
  locationAt,
  pickSpawnPoint,
  resolveMovement,
  sameSpace,
  sanitizeAppearance,
  validateDisplayName,
  wrapAngle,
  type C2SPayloads,
  type C2SType,
  type ErrorCode,
  type JoinOptions,
  type LocationId,
  type RateLimitAction,
  type S2CPayloads,
  type S2CType,
  worldTimeAt,
  isWalkable,
  PieceIndex,
  levelSurfaceAt,
  levelWorld,
  moveBounds,
  isWalkableUpper,
  cachedLevelWorlds,
  levelMove,
  pieceIdOfInteract,
  routeDownExists,
  safeDropFor,
  setStairsEnabled,
  stairsOf,
  ladderInteractable,
  LADDER_CLIMB_MS,
  defaultCollisionWorld,
  onFlight,
  overTop,
  perchMove,
  planJump,
  standTopOf,
  type CollisionWorld,
  type PieceLike,
  type StairsPlacement,
  type Vec2,
} from '@elsewhere/shared';
import { newGuestProfile, toProfileSummary } from '../auth/index.js';
import { ENV } from '../env.js';
import { addressLimiter, joinAddressKey } from '../http/addressLimits.js';
import type { StoredProfile } from '../persistence/index.js';
import { services, type ServerServices } from '../services.js';
import { applyEmote } from './emotes.js';
import { roomRegistry, type RoomContext, type TimerHandle } from './RoomContext.js';
import { ObjectState, PlayerState, WorldState } from './schema.js';
import { getSeat } from '@elsewhere/shared'; // Brief SU: handleMove's walk-off stand

interface ClientAuth {
  profile: StoredProfile;
}

interface MoveTrack {
  lastAt: number;
  /** Distance the player may still travel (refills at max speed, capped). */
  budget: number;
  seq: number;
  /** Brief SU: where the last accepted move left the player (set by handleMove; the walk-off reference). */
  free?: { x: number; z: number };
  /** Brief JP: in the air until then (ms): moves are not applied, no second jump. */
  airUntil?: number;
  /** Brief JP: the piece whose top the player stands on (perched); cleared by every teleport. */
  perch?: string;
  /** Brief LD/JP: a ladder climb is drawn until then (ms): no jumping off a ladder. */
  climbUntil?: number;
}

const EMPTY_INDEX = new PieceIndex<PieceLike>();
const MOVE_BUDGET_CAP = CONFIG.movement.runSpeed * 0.6 + CONFIG.movement.distanceSlack;
const AUTOSAVE_MS = 60_000;
/** Join-time bookkeeping (memory, collective) waits this long so the first state sync is not delayed. */
export const JOIN_SETTLE_MS = 1500;
/** Moved players' positions are persisted this often (a hard kill loses at most this much movement). */
export const POSITION_SAVE_MS = 2000;
/** A client's resume hint is only used within this distance of the saved position. */
const RESUME_HINT_MAX_M = 3;

/**
 * Where a returning player appears. The SAVED position is authoritative; the
 * client's `resume` hint (untrusted) is only a tie-breaker when it is close to
 * the saved spot and walkable.
 */
export function resumePosition(saved: { x: number; z: number } | null | undefined, hint?: unknown): { x: number; z: number } | null {
  if (!saved || !isFiniteNumber(saved.x) || !isFiniteNumber(saved.z)) return null;
  const h = hint as { x?: unknown; z?: unknown } | undefined;
  if (h && isFiniteNumber(h.x) && isFiniteNumber(h.z) && Math.hypot(h.x - saved.x, h.z - saved.z) <= RESUME_HINT_MAX_M && isWalkable({ x: h.x, z: h.z }) && sameSpace(saved, { x: h.x, z: h.z })) {
    return { x: h.x, z: h.z };
  }
  return isWalkable(saved) ? { x: saved.x, z: saved.z } : findNearestWalkable(saved, CONFIG.movement.playerRadius, 4);
}
/**
 * Brief SE: where a returning player resumes UPSTAIRS, or null (resume on the ground as before).
 * Only called with BUILD_UPSTAIRS on. The saved level is kept when the saved spot is still
 * walkable on that level (its floor is still there); otherwise the player resumes on the ground.
 */
export function resumeLevel(saved: { x: number; z: number; level?: unknown } | null | undefined, index: PieceIndex<PieceLike> | undefined, stairs: readonly StairsPlacement[]): { x: number; z: number; level: number; y: number } | null {
  if (!saved || !isFiniteNumber(saved.x) || !isFiniteNumber(saved.z) || !index) return null;
  const level = saved.level;
  if (typeof level !== 'number' || !Number.isInteger(level) || level < 1 || level > CONFIG.building.maxLevel) return null;
  let at = { x: saved.x, z: saved.z };
  const r = CONFIG.movement.playerRadius;
  if (!isWalkableUpper(at, r, levelWorld(index, level, stairs, moveBounds(at, at, r)))) {
    // Brief ST: a saved spot rounded to the centimetre can graze a wall someone stood against: nudge it
    // (at most 0.3 m, on that level), rather than dropping them to the ground.
    const world = levelWorld(index, level, stairs, moveBounds(at, at, r + 0.4));
    const q = world ? findNearestWalkable(at, r, 0.3, world) : null;
    if (!q) return null;
    at = q;
  }
  // Brief ST: and only with a flight down within walking reach (nobody resumes trapped upstairs).
  if (!routeDownExists(index, stairs, at, level)) return null;
  const y = levelSurfaceAt(index, at, level, stairs);
  return y === null ? null : { ...at, level, y };
}

/** Brief ST: a saved position upstairs (level >= 1)? */
function savedUpstairs(saved: unknown): saved is { x: number; z: number; level: number } {
  const s = saved as { x?: unknown; z?: unknown; level?: unknown } | null | undefined;
  return !!s && isFiniteNumber(s.x) && isFiniteNumber(s.z) && typeof s.level === 'number' && s.level >= 1;
}

/** The position saved for a player: `{x, z}` on the ground (as before), plus `level` upstairs. */
export function savedPosition(p: PlayerState): { x: number; z: number; level?: number } {
  const pos: { x: number; z: number; level?: number } = { x: Math.round(p.x * 100) / 100, z: Math.round(p.z * 100) / 100 };
  if (p.level) pos.level = p.level;
  return pos;
}

/** Brief SE: the room's stairs engine (BUILD_UPSTAIRS). Stage 1's stairs list is empty in production; tests inject one. */
export interface UpstairsConfig {
  enabled: boolean;
  stairs: readonly StairsPlacement[];
}

/**
 * Brief SE (BUILD_UPSTAIRS on): a move on `level`. Level 0 resolves exactly as with the flag off;
 * an upper level resolves in that level's collision world (levels.ts). Then the level changes only
 * when the accepted move crossed a flight of stairs along its run, and only if the player can stand
 * there on the new level. The client's claimed level plays no part.
 */
export function upstairsMove(index: PieceIndex<PieceLike> | undefined, stairs: readonly StairsPlacement[], level: number, from: Vec2, target: Vec2): { at: Vec2; level: number; y: number } {
  const r = CONFIG.movement.playerRadius;
  const pieces = index ?? EMPTY_INDEX;
  // Brief ST: the shared `levelMove` (the client predicts with the same function), on cached level worlds.
  const { at, level: next } = levelMove(cachedLevelWorlds(pieces, stairs), stairs, level, from, target, r);
  const y = levelSurfaceAt(pieces, at, next, stairs) ?? groundHeight(at.x, at.z);
  return { at, level: next, y };
}

/** A join after this much absence is remembered as a return. */
const RETURN_AFTER_MS = 60 * 60_000;
/** Close code sent on admin kick / ban (4000-4999 are application codes). */
export const KICK_CLOSE_CODE = 4003;

export class WorldRoom extends Room<{ state: WorldState }> {
  override maxClients = CONFIG.network.maxClientsPerRoom;
  override state = new WorldState();

  private svc!: ServerServices;
  private ctx!: RoomContext;
  private moves = new Map<string, MoveTrack>();
  private profiles = new Map<string, StoredProfile>();
  private joinCounter = 0;
  private joinedAt = new Map<string, number>();
  private kicked = new Set<string>();
  /** Sessions that moved since the last position flush. */
  private dirtyPos = new Set<string>();
  private animTimers = new Map<string, TimerHandle>();
  /** Brief SE: BUILD_UPSTAIRS and the stairs list (empty: there is no stairs piece yet). */
  upstairs: UpstairsConfig = { enabled: ENV.buildUpstairs, stairs: [] };
  /** Brief ST: unsubscribes the stairs list from building changes. */
  private stopStairs: (() => void) | null = null;
  /** Brief JP: PLAYER_JUMP (tests switch it). */
  jumpEnabled: boolean = ENV.playerJump;
  /** Brief JP: the ground collision world jumps and perched moves resolve in (the building service's; tests inject theirs). */
  collision: CollisionWorld = defaultCollisionWorld();

  override async onCreate(): Promise<void> {
    this.svc = services();
    this.ctx = this.createContext();
    // Brief ST: the stairs list is the piece index's flights, refreshed on every committed build change.
    setStairsEnabled(this.upstairs.enabled);
    const building = this.svc.building;
    if (building) {
      const refresh = () => void (this.upstairs.stairs = stairsOf(building.index));
      refresh();
      this.stopStairs = building.onChange(refresh);
    }
    this.setPatchRate(1000 / CONFIG.network.patchRateHz);

    const facts = this.svc.collective.facts();
    this.state.clockEpoch = facts.clockEpochMs;
    this.state.dayLengthMs = ENV.dayLengthMs;
    for (const it of SYNCED_INTERACTABLES) {
      this.state.objects.set(it.id, new ObjectState({ id: it.id, active: it.kind === 'pickup', updatedAt: Date.now() }));
    }

    this.registerMessages();
    this.setSimulationInterval((dt) => {
      for (const h of this.svc.hooks) {
        try {
          h.tick?.(this.ctx, dt);
        } catch (err) {
          console.error('[WorldRoom] tick hook failed', err);
        }
      }
    }, 1000 / CONFIG.network.tickRateHz);
    this.clock.setInterval(() => void this.saveAllProfiles(), AUTOSAVE_MS);
    this.clock.setInterval(() => void this.flushPositions(), POSITION_SAVE_MS);

    for (const h of this.svc.hooks) await h.onRoomCreate?.(this.ctx);
    roomRegistry.add(this.ctx);
  }

  override async onAuth(_client: Client, options: Partial<JoinOptions> | undefined, context?: AuthContext): Promise<ClientAuth> {
    const opts = options ?? {};
    if (opts.protocolVersion !== CONFIG.protocolVersion) {
      throw new Error(`protocol_mismatch: server ${CONFIG.protocolVersion}, client ${String(opts.protocolVersion)}`);
    }
    const identity = await this.svc.auth.verify(typeof opts.token === 'string' ? opts.token : undefined);
    let profile = identity ? await this.svc.persistence.profiles.get(identity.profileId) : null;
    if (profile && (await this.svc.moderation.isBanned(profile.id))) throw new Error('forbidden: this account is suspended');
    if (!profile) {
      // A new guest takes the same per-address `auth` token as POST /api/session/guest (shared
      // bucket), so joining without a token is no way around that limit. The shipped client
      // always joins with a session token, so it never gets here.
      if (addressLimiter.take(joinAddressKey(context), 'auth') > 0) throw new Error('rate_limited: too many new guests from this address; try again shortly');
      // No/invalid token: ephemeral guest (not persisted beyond this process).
      profile = newGuestProfile(opts.name, opts.appearance);
      await this.svc.persistence.profiles.save(profile);
    } else if (profile.kind === 'guest') {
      // Guests may refresh name/appearance at join time.
      const v = validateDisplayName(opts.name);
      if (v.ok) profile.displayName = v.name;
      if (opts.appearance) profile.appearance = sanitizeAppearance(opts.appearance);
    }
    return { profile };
  }

  override async onJoin(client: Client, options: Partial<JoinOptions> | undefined, auth?: ClientAuth): Promise<void> {
    const profile = (client.auth as ClientAuth | undefined)?.profile ?? auth?.profile;
    if (!profile) throw new Error('unauthorized');
    const firstVisit = profile.visits === 0;
    const returning = !firstVisit && Date.now() - profile.lastSeenAt > RETURN_AFTER_MS;
    profile.visits += 1;
    profile.lastSeenAt = Date.now();
    profile.inventory ??= [];
    profile.stats ??= {};
    await this.svc.persistence.profiles.save(profile);
    this.profiles.set(client.sessionId, profile);
    this.joinedAt.set(client.sessionId, Date.now());

    const spawn = pickSpawnPoint(this.joinCounter++);
    // Returning players resume where they left (if that spot is still walkable).
    const pos = resumePosition(profile.lastPosition, options?.resume) ?? findNearestWalkable(spawn.position) ?? spawn.position;
    const player = new PlayerState({
      id: client.sessionId,
      profileId: profile.id,
      name: profile.displayName,
      appearance: JSON.stringify(profile.appearance),
      x: pos.x,
      y: groundHeight(pos.x, pos.z),
      z: pos.z,
      rot: spawn.yaw,
      anim: 'idle',
      location: locationAt(pos)?.id ?? '',
    });
    const up = this.upstairs.enabled ? resumeLevel(profile.lastPosition, this.svc.building?.index, this.upstairs.stairs) : null;
    if (up) {
      // Brief SE: keep a saved upstairs level only with BUILD_UPSTAIRS on, and only where its floor still is.
      player.x = up.x;
      player.z = up.z;
      player.y = up.y;
      player.level = up.level;
      player.location = locationAt(up)?.id ?? '';
    } else if (this.svc.building && savedUpstairs(profile.lastPosition)) {
      // Brief ST: saved upstairs but not resumed there (floor or flight gone, or the switch off): on the
      // ground at the same safety fallback as a stranded player (the flight's foot, the doorway, the square).
      const drop = safeDropFor(this.svc.building.index, stairsOf(this.svc.building.index), { x: profile.lastPosition.x, z: profile.lastPosition.z }, 1);
      player.x = drop.x;
      player.z = drop.z;
      player.y = groundHeight(drop.x, drop.z);
      player.location = locationAt(drop)?.id ?? '';
    }
    this.state.players.set(client.sessionId, player);
    this.moves.set(client.sessionId, { lastAt: Date.now(), budget: MOVE_BUDGET_CAP, seq: 0 });

    for (const h of this.svc.hooks) await h.onPlayerPreJoin?.(this.ctx, client.sessionId);
    const facts = this.svc.collective.facts();
    const portal = this.state.objects.get('portal_arch');
    const relations = await this.svc.moderation.listRelations(profile.id);
    this.sendTo(client.sessionId, S2C.welcome, {
      sessionId: client.sessionId,
      serverTime: Date.now(),
      clockEpoch: this.state.clockEpoch,
      dayLengthMs: this.state.dayLengthMs,
      profile: toProfileSummary(profile),
      blocked: [...profile.blocked],
      muted: [...profile.muted],
      blockedProfiles: relations.blocked,
      mutedProfiles: relations.muted,
      recentChat: this.svc.chat.recent(profile.id, this.roomId),
      world: {
        fountainStage: facts.fountainStage,
        fountainContributors: facts.fountainContributors,
        portalAwake: portal?.active ?? false,
        portalAwakenings: facts.portalAwakenings,
        portalAwakeUntil: portal?.active ? (facts.portalAwakeUntil ?? 0) : 0,
      },
      // Brief ST: the client learns BUILD_UPSTAIRS here (off: it predicts nobody climbing).
      upstairs: this.upstairs.enabled,
      // Brief JP: PLAYER_JUMP (off: the client does nothing on Space or a double-tap).
      jump: this.jumpEnabled,
      buildId: ENV.buildId,
    });
    for (const h of this.svc.hooks) await h.onPlayerJoin?.(this.ctx, client.sessionId);

    // Memory/collective bookkeeping must not delay the join (state sync starts after the JOIN_ROOM round trip).
    const actor = { profileId: profile.id, name: profile.displayName };
    const sid = client.sessionId;
    const location = player.location;
    // Deferred: a client only receives its first full state after acking JOIN_ROOM; keep that window quiet.
    this.ctx.setTimeout(() => void bookkeeping().catch((err) => console.error("[WorldRoom] join bookkeeping failed", err)), JOIN_SETTLE_MS);
    const bookkeeping = async () => {
      if (firstVisit) {
        await this.svc.memory.record({ kind: 'player_first_visit', actors: [actor], ...(location ? { locationId: location as LocationId } : {}), significance: 1 });
        await this.svc.collective.signal(this.ctx, { type: 'first_visit', sessionId: sid, profileId: profile.id });
      } else if (returning) {
        await this.svc.memory.record({ kind: 'player_returned', actors: [actor], significance: 0, data: { visits: profile.visits } });
      }
    };
  }

  override async onDrop(client: Client): Promise<void> {
    // Kicked/banned sessions get no reconnection grace: onLeave runs right away.
    if (this.kicked.delete(client.sessionId)) return;
    // Keep the player's body in the world briefly so a flaky connection can resume.
    const player = this.state.players.get(client.sessionId);
    if (player) player.anim = 'idle';
    // Rejects (e.g. "not joined" when the socket drops mid-join, or on timeout) — never let it go unhandled.
    this.allowReconnection(client, CONFIG.network.reconnectGraceSeconds).catch(() => undefined);
  }

  override async onReconnect(client: Client): Promise<void> {
    const t = this.moves.get(client.sessionId);
    if (t) t.lastAt = Date.now();
  }

  override async onLeave(client: Client, code?: number): Promise<void> {
    const sid = client.sessionId;
    for (const h of this.svc.hooks) await h.onPlayerLeave?.(this.ctx, sid);
    await this.saveProfile(sid);
    this.joinedAt.delete(sid);
    this.kicked.delete(sid);
    this.animTimers.get(sid)?.clear();
    this.animTimers.delete(sid);
    this.state.players.delete(sid);
    this.moves.delete(sid);
    this.profiles.delete(sid);
    void code; // consented vs. dropped is already distinguished by onDrop
  }

  override async onDispose(): Promise<void> {
    this.stopStairs?.();
    roomRegistry.delete(this.ctx);
    await this.saveAllProfiles();
    for (const h of this.svc.hooks) await h.onRoomDispose?.(this.ctx);
  }

  /** Copy live state (position, time online) into the stored profile and persist it. */
  private async saveProfile(sid: string): Promise<void> {
    const profile = this.profiles.get(sid);
    if (!profile) return;
    const p = this.state.players.get(sid);
    const t = Date.now();
    if (p) profile.lastPosition = savedPosition(p);
    const since = this.joinedAt.get(sid);
    if (since) {
      profile.stats.timeOnlineMs = (profile.stats.timeOnlineMs ?? 0) + (t - since);
      this.joinedAt.set(sid, t);
    }
    profile.lastSeenAt = t;
    try {
      await this.svc.persistence.profiles.save(profile);
    } catch (err) {
      console.error('[WorldRoom] profile save failed', profile.id, err);
    }
  }

  /** Cheap, frequent position persistence (survives a hard kill): one UPDATE per moved player. */
  private async flushPositions(): Promise<void> {
    if (!this.dirtyPos.size) return;
    const sids = [...this.dirtyPos];
    this.dirtyPos.clear();
    const t = Date.now();
    await Promise.all(
      sids.map(async (sid) => {
        const profile = this.profiles.get(sid);
        const p = this.state.players.get(sid);
        if (!profile || !p) return;
        profile.lastPosition = savedPosition(p);
        profile.lastSeenAt = t;
        try {
          await this.svc.persistence.profiles.savePosition(profile.id, profile.lastPosition, t);
        } catch (err) {
          console.error('[WorldRoom] position save failed', profile.id, err);
        }
      }),
    );
  }

  private async saveAllProfiles(): Promise<void> {
    await Promise.all([...this.profiles.keys()].map((sid) => this.saveProfile(sid)));
  }

  // -------------------------------------------------------------------------
  // Messages
  // -------------------------------------------------------------------------

  private on<T extends C2SType>(type: T, limit: RateLimitAction | null, handler: (sessionId: string, payload: C2SPayloads[T]) => void | Promise<void>): void {
    this.onMessage(type, (client: Client, raw: unknown) => {
      const sid = client.sessionId;
      if (!this.state.players.has(sid)) return;
      if (limit) {
        const wait = this.svc.moderation.rateLimiter.take(sid, limit);
        if (wait > 0) {
          if (limit !== 'move') {
            this.sendTo(sid, S2C.rateLimited, { action: type, retryInMs: wait });
            this.svc.moderation.noteRateLimited(this.ctx, sid, type);
          }
          return;
        }
      }
      // Payloads are plain JSON objects; anything else is coerced to {} and fails per-field validation.
      const payload = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as C2SPayloads[T];
      Promise.resolve()
        .then(() => handler(sid, payload))
        .catch((err: unknown) => {
          console.error(`[WorldRoom] ${type} handler failed`, err);
          this.ctx.error(sid, 'internal', 'Something went wrong', type);
        });
    });
  }

  private registerMessages(): void {
    const s = this.svc;
    this.on(C2S.move, 'move', (sid, m) => this.handleMove(sid, m));
    // Brief JP: rate-limited inside (a refused jump is answered with a correction, so the client un-predicts it).
    this.on(C2S.jump, null, (sid, m) => this.handleJump(sid, m));
    this.on(C2S.stand, null, (sid) => s.interactions.stand(this.ctx, sid));
    this.on(C2S.emote, 'emote', (sid, m) => this.handleEmote(sid, m.emote));
    this.on(C2S.reaction, 'reaction', (sid, m) => {
      if (!isReaction(m.emoji)) return this.ctx.error(sid, 'bad_request', 'Unknown reaction', C2S.reaction);
      const me = this.state.players.get(sid)!;
      const targetPlayer = typeof m.target === 'string' ? this.state.players.get(m.target) : undefined;
      if (targetPlayer && s.moderation.isBlockedBetween(me.profileId, targetPlayer.profileId)) return this.ctx.error(sid, 'blocked', 'You cannot react to that player', C2S.reaction);
      const payload: S2CPayloads['reaction'] = { sessionId: sid, emoji: m.emoji, ts: Date.now() };
      if (targetPlayer) payload.target = targetPlayer.id;
      this.ctx.broadcast(S2C.reaction, payload, {
        filter: (to) => {
          const l = this.state.players.get(to);
          return !!l && (to === sid || (!s.moderation.isBlockedBetween(l.profileId, me.profileId) && !s.moderation.isMutedBy(l.profileId, me.profileId)));
        },
      });
    });
    this.on(C2S.chat, null, (sid, m) => s.chat.handleChat(this.ctx, sid, m));
    this.on(C2S.whisper, null, (sid, m) => s.chat.handleWhisper(this.ctx, sid, m));
    this.on(C2S.typing, null, (sid, m) => s.chat.handleTyping(this.ctx, sid, m));
    this.on(C2S.interact, 'interact', (sid, m) => this.handleInteract(sid, m));
    this.on(C2S.dropItem, 'interact', (sid) => s.interactions.dropItem(this.ctx, sid));
    this.on(C2S.mailSend, 'mail', (sid, m) => s.interactions.mailSend(this.ctx, sid, m));
    this.on(C2S.mailRead, null, (sid, m) => s.interactions.mailRead(this.ctx, sid, m));
    this.on(C2S.updateProfile, 'appearance', (sid, m) => this.handleUpdateProfile(sid, m));
    this.on(C2S.block, 'social', (sid, m) => s.moderation.block(this.ctx, sid, m));
    this.on(C2S.unblock, 'social', (sid, m) => s.moderation.unblock(this.ctx, sid, m));
    this.on(C2S.mute, 'social', (sid, m) => s.moderation.mute(this.ctx, sid, m));
    this.on(C2S.unmute, 'social', (sid, m) => s.moderation.unmute(this.ctx, sid, m));
    this.on(C2S.report, 'report', (sid, m) => s.moderation.report(this.ctx, sid, m));
    // Building rate-limits per profile inside the service (survives reconnects).
    this.on(C2S.buildPlace, null, (sid, m) => s.building.place(this.ctx, sid, m));
    this.on(C2S.buildRemove, null, (sid, m) => s.building.remove(this.ctx, sid, m));
    // Building activities (server/src/activities): actions + piano notes, each with its own rate limit.
    this.on(C2S.activity, 'activity', (sid, m) => s.activities.handle(this.ctx, sid, m));
    this.on(C2S.pianoNote, 'piano', (sid, m) => s.activities.pianoNote(this.ctx, sid, m));
    this.on(C2S.unstuck, 'unstuck', (sid) => {
      if (this.state.players.get(sid)?.seat) s.interactions.stand(this.ctx, sid);
      s.building.unstuck(this.ctx, sid);
    });
    this.on(C2S.buildSync, 'buildSync', (sid) => s.building.sendSnapshot(this.ctx, sid));
    this.on(C2S.buildClear, null, (sid, m) => s.building.clear(this.ctx, sid, m));
    this.on(C2S.buildEditText, null, (sid, m) => s.building.editText(this.ctx, sid, m));
    // Homes (server/src/homes) rate-limit per profile inside the service.
    this.on(C2S.homeSet, null, (sid, m) => s.homes.set(this.ctx, sid, m));
    this.on(C2S.homeClear, null, (sid) => s.homes.clear(this.ctx, sid));
    this.on(C2S.homePin, null, (sid, m) => s.homes.pin(this.ctx, sid, m));
    // Letters (server/src/letters) rate-limit per profile inside the service.
    this.on(C2S.letterSend, null, async (sid, m) => void (await s.letters.send(this.ctx, sid, m)));
    this.on(C2S.letterList, null, (sid) => s.letters.list(this.ctx, sid));
    this.on(C2S.letterDelete, null, (sid, m) => s.letters.remove(this.ctx, sid, m));
    this.on(C2S.letterReport, null, (sid, m) => s.letters.report(this.ctx, sid, m));
    this.on(C2S.letterRecipients, null, (sid) => s.letters.recipients(this.ctx, sid));
    this.on(C2S.lettersReceive, null, (sid, m) => s.letters.receive(this.ctx, sid, m));
    // Help build my home (server/src/homes/helpers.ts) rate-limits per profile inside the service.
    this.on(C2S.homeHelper, null, (sid, m) => s.homes.helpers.handle(this.ctx, sid, m));
  }

  private handleMove(sid: string, m: C2SPayloads['move']): void {
    const p = this.state.players.get(sid);
    const track = this.moves.get(sid);
    if (!p || !track) return;
    if (!isFiniteNumber(m.x) || !isFiniteNumber(m.z) || !isFiniteNumber(m.rot)) return;
    const seq = isFiniteNumber(m.seq) ? m.seq : track.seq + 1;
    if (seq <= track.seq) return; // stale / reordered
    track.seq = seq;
    // Brief JP: in the air, or standing on a top: a separate path (walking below is unchanged).
    if (track.perch || (track.airUntil ?? 0) > Date.now()) return this.handlePerchedMove(sid, m, p, track, seq);

    if (p.seat) {
      // A move away from the seat means the client walked off before it knew it sat: stand it up
      // here (the existing stand: seat freed once, exit through the resolver, built seats too), then
      // validate this move from the exit like any other. The exit is not sent as a teleport: the
      // client never saw the seat, and a snap to the exit is the pull-back this avoids. A later
      // `stand` finds no seat and does nothing. "Away" = more than 0.15 m from the seat AND more than
      // 1.2 m from where the player stood before sitting: a tap-to-sit arrives mid-stride, and the
      // few moves its slow-down still sends (< 1 m, measured from the last accepted move) must not
      // stand you straight back up.
      const seat = getSeat(p.seat);
      const to = { x: m.x, z: m.z };
      if (seat && dist(seat.position, to) > 0.15 && dist(track.free ?? seat.position, to) > 1.2) {
        const quiet: RoomContext = Object.create(this.ctx, {
          teleport: {
            value: (who: string, x: number, z: number, reason?: 'teleport' | 'seated' | 'climb', level = 0) => {
              if (who !== sid) return this.ctx.teleport(who, x, z, reason, level);
              p.x = x;
              p.z = z;
              // Brief LU: standing up from an upstairs seat keeps its storey (as the room's teleport would).
              const index = level >= 1 && this.upstairs?.enabled ? this.svc.building?.index : undefined;
              const lv = index && Number.isInteger(level) && level <= CONFIG.building.maxLevel ? level : 0;
              p.y = lv && index ? (levelSurfaceAt(index, { x, z }, lv, this.upstairs.stairs) ?? groundHeight(x, z)) : groundHeight(x, z);
              if (p.level !== lv) p.level = lv;
            },
          },
        });
        this.svc.interactions.stand(quiet, sid);
      }
      if (p.seat) {
        // Still seated (a move at the seat, or `stand` rate-limited): tell the client where it really is.
        this.sendTo(sid, S2C.correction, { x: p.x, z: p.z, y: p.y, seq, reason: 'seated' });
        return;
      }
    }

    const now = Date.now();
    const dt = Math.min(1, Math.max(0, (now - track.lastAt) / 1000));
    track.lastAt = now;
    track.budget = Math.min(MOVE_BUDGET_CAP, track.budget + CONFIG.movement.runSpeed * CONFIG.movement.speedTolerance * dt);

    const from = { x: p.x, z: p.z };
    const claimed = { x: m.x, z: m.z };
    let target = claimed;
    const wanted = dist(from, claimed);
    let reason: 'speed' | 'collision' = 'collision';
    if (wanted > track.budget) {
      const k = track.budget / wanted;
      target = { x: from.x + (claimed.x - from.x) * k, z: from.z + (claimed.z - from.z) * k };
      reason = 'speed';
    }
    // Brief SE: only with BUILD_UPSTAIRS on does the level take part (the server's stairs decide it).
    const up = this.upstairs?.enabled ? upstairsMove(this.svc.building?.index, this.upstairs.stairs, p.level, from, target) : null;
    const resolved = up ? up.at : resolveMovement(from, target, CONFIG.movement.playerRadius);
    track.budget = Math.max(0, track.budget - dist(from, resolved));

    p.x = resolved.x;
    p.z = resolved.z;
    p.y = up ? up.y : groundHeight(resolved.x, resolved.z);
    if (up && p.level !== up.level) p.level = up.level;
    track.free = resolved;
    p.rot = wrapAngle(m.rot);
    const anim = isLocomotionAnim(m.anim) ? m.anim : 'idle';
    // A looping emote (dance) persists until the player actually moves.
    if (!((p.anim === 'dance' || p.anim === 'wave') && anim === 'idle')) p.anim = anim;
    const loc = locationAt(resolved)?.id ?? '';
    if (p.location !== loc) p.location = loc;
    this.dirtyPos.add(sid);

    // A claimed level is never trusted (Brief SE): a claim other than the server's level is corrected.
    const forgedLevel = m.level !== undefined && m.level !== p.level;
    if (dist(resolved, claimed) > CONFIG.movement.correctionThreshold || forgedLevel) {
      this.sendTo(sid, S2C.correction, p.level ? { x: p.x, z: p.z, y: p.y, seq, reason, level: p.level } : { x: p.x, z: p.z, y: p.y, seq, reason });
    }
  }

  /**
   * Brief JP: a jump. The server plans the hop (`planJump`) from its own position, level, perch and move
   * budget; the payload only gives the facing (and, untrusted, the client's predicted landing, which only
   * decides whether a correction is needed). Refused (switch off, seated, in the air, climbing, on a
   * flight, over the rate limit): a `jump` correction to where the player still is.
   */
  private handleJump(sid: string, m: C2SPayloads['jump']): void {
    const p = this.state.players.get(sid);
    const track = this.moves.get(sid);
    if (!p || !track) return;
    if (!isFiniteNumber(m.yaw)) return this.ctx.error(sid, 'bad_request', 'Bad jump', C2S.jump);
    const seq = isFiniteNumber(m.seq) ? m.seq : track.seq + 1;
    if (seq <= track.seq) return; // stale / reordered
    track.seq = seq;
    const stay = () => this.sendTo(sid, S2C.correction, p.level ? { x: p.x, z: p.z, y: p.y, seq, reason: 'jump', level: p.level } : { x: p.x, z: p.z, y: p.y, seq, reason: 'jump' });
    const limiter = this.svc.moderation?.rateLimiter;
    const wait = limiter ? limiter.take(sid, 'jump') : 0;
    if (wait > 0) {
      this.sendTo(sid, S2C.rateLimited, { action: C2S.jump, retryInMs: wait });
      this.svc.moderation.noteRateLimited(this.ctx, sid, C2S.jump);
      return stay();
    }
    const now = Date.now();
    if (!(this.jumpEnabled ?? true) || p.seat || (track.airUntil ?? 0) > now || (track.climbUntil ?? 0) > now) return stay();
    const level = p.level ?? 0;
    const up = !!this.upstairs?.enabled;
    const index = this.svc.building?.index ?? EMPTY_INDEX;
    const stairs = up ? this.upstairs.stairs : [];
    const from = { x: p.x, z: p.z };
    if (onFlight(stairs, from, level)) return stay();
    // The move budget refills as for walking; the hop spends it (no speed gain from jumping).
    const dt = Math.min(1, Math.max(0, (now - track.lastAt) / 1000));
    track.lastAt = now;
    track.budget = Math.min(MOVE_BUDGET_CAP, track.budget + CONFIG.movement.runSpeed * CONFIG.movement.speedTolerance * dt);
    const perched = track.perch ? index.get(track.perch) : undefined;
    const perchedOn = perched && level === 0 && overTop(perched, from) ? perched : null;
    const yaw = wrapAngle(m.yaw);
    const plan = planJump({ index, from, level, yaw, perchedOn, maxDist: track.budget, world: this.collision ?? defaultCollisionWorld(), upper: up ? { worlds: cachedLevelWorlds(index, stairs), stairs } : null });
    track.budget = Math.max(0, track.budget - plan.dist);
    p.x = plan.at.x;
    p.z = plan.at.z;
    p.y = plan.kind === 'top' ? plan.toY : up ? (levelSurfaceAt(index, plan.at, plan.level, stairs) ?? groundHeight(plan.at.x, plan.at.z)) : groundHeight(plan.at.x, plan.at.z);
    if (p.level !== plan.level) p.level = plan.level;
    p.rot = yaw;
    p.anim = 'jump';
    p.animSeq = (p.animSeq + 1) % 65536;
    track.perch = plan.kind === 'top' && plan.piece ? plan.piece.id : undefined;
    track.airUntil = now + Math.max(0, plan.durationMs - CONFIG.jump.airGraceMs);
    track.free = plan.at;
    const loc = locationAt(plan.at)?.id ?? '';
    if (p.location !== loc) p.location = loc;
    this.dirtyPos.add(sid);
    // The jump pose ends with the arc (unless a move or an emote replaced it).
    const timers = this.animTimers;
    timers?.get(sid)?.clear();
    timers?.delete(sid);
    const handle = this.ctx.setTimeout(() => {
      timers?.delete(sid);
      const cur = this.state.players.get(sid);
      if (cur && cur.anim === 'jump') cur.anim = 'idle';
    }, plan.durationMs);
    timers?.set(sid, handle);
    const predicted = isFiniteNumber(m.x) && isFiniteNumber(m.z) ? { x: m.x, z: m.z } : null;
    if (!predicted || dist(predicted, plan.at) > 0.05) {
      this.sendTo(sid, S2C.correction, p.level ? { x: p.x, z: p.z, y: p.y, seq, reason: 'jump', level: p.level } : { x: p.x, z: p.z, y: p.y, seq, reason: 'jump' });
    }
  }

  /**
   * Brief JP: a move while in the air (not applied: the hop decided where you land) or while standing
   * on a top (`perchMove`: stay on it, or step down beside it). Budget and corrections as for walking.
   */
  private handlePerchedMove(sid: string, m: C2SPayloads['move'], p: PlayerState, track: MoveTrack, seq: number): void {
    const now = Date.now();
    if ((track.airUntil ?? 0) > now) return;
    const index = this.svc.building?.index;
    const world = this.collision ?? defaultCollisionWorld();
    const r = CONFIG.movement.playerRadius;
    const piece = track.perch ? index?.get(track.perch) : undefined;
    const from = { x: p.x, z: p.z };
    if (!piece || (p.level ?? 0) !== 0 || !overTop(piece, from)) {
      // The top is gone (removals put you down already): down on the nearest walkable ground.
      track.perch = undefined;
      const to = isWalkable(from, r, world) ? from : (findNearestWalkable(from, r, 4, world) ?? from);
      this.ctx.teleport(sid, to.x, to.z);
      return;
    }
    const dt = Math.min(1, Math.max(0, (now - track.lastAt) / 1000));
    track.lastAt = now;
    track.budget = Math.min(MOVE_BUDGET_CAP, track.budget + CONFIG.movement.runSpeed * CONFIG.movement.speedTolerance * dt);
    const claimed = { x: m.x, z: m.z };
    let target = claimed;
    const wanted = dist(from, claimed);
    let reason: 'speed' | 'collision' = 'collision';
    if (wanted > track.budget) {
      const k = track.budget / wanted;
      target = { x: from.x + (claimed.x - from.x) * k, z: from.z + (claimed.z - from.z) * k };
      reason = 'speed';
    }
    const moved = perchMove(piece, from, target, world, r);
    track.budget = Math.max(0, track.budget - dist(from, moved.at));
    p.x = moved.at.x;
    p.z = moved.at.z;
    if (moved.perched) {
      p.y = standTopOf(piece) ?? groundHeight(moved.at.x, moved.at.z);
    } else {
      track.perch = undefined;
      const up = this.upstairs?.enabled ? this.svc.building?.index : undefined;
      p.y = up ? (levelSurfaceAt(up, moved.at, 0, this.upstairs.stairs) ?? groundHeight(moved.at.x, moved.at.z)) : groundHeight(moved.at.x, moved.at.z);
    }
    track.free = moved.at;
    p.rot = wrapAngle(m.rot);
    const anim = isLocomotionAnim(m.anim) ? m.anim : 'idle';
    if (!((p.anim === 'dance' || p.anim === 'wave') && anim === 'idle')) p.anim = anim;
    const loc = locationAt(moved.at)?.id ?? '';
    if (p.location !== loc) p.location = loc;
    this.dirtyPos.add(sid);
    if (dist(moved.at, claimed) > CONFIG.movement.correctionThreshold || (m.level !== undefined && m.level !== 0)) {
      this.sendTo(sid, S2C.correction, { x: p.x, z: p.z, y: p.y, seq, reason });
    }
  }

  private handleEmote(sid: string, emote: unknown): void {
    applyEmote(this.ctx, sid, emote, this.animTimers);
  }

  private async handleInteract(sid: string, m: C2SPayloads['interact']): Promise<void> {
    const p = this.state.players.get(sid);
    if (!p) return;
    // Brief ST: a target is on one level (the island's things and ground pieces 0, built seats their
    // piece's level) and only reachable from it. Brief LU: seats upstairs resolve (BUILD_UPSTAIRS on) and
    // are sat on from their own storey; with the switch off they do not resolve (not_found).
    const built = typeof m.id === 'string' && m.id.startsWith(PIECE_INTERACT_PREFIX) ? this.svc.building?.index.get(pieceIdOfInteract(m.id) ?? '') : undefined;
    // Brief LD: a ladder belongs to both its levels (its bottom spot on L, its top spot on L + 1); the
    // building service's ladder branch checks the reach, the destination, the switch and the rate.
    if (built?.kind === 'ladder') {
      const it = ladderInteractable(this.svc.building.index, built, p.level ?? 0);
      if (!it) return this.sendTo(sid, S2C.interactResult, { id: String(m.id), ok: false, error: 'too_far' });
      return this.sendTo(sid, S2C.interactResult, this.svc.building.interact(this.ctx, sid, it));
    }
    const targetLevel = built?.level ?? 0;
    const target = typeof m.id === 'string' ? getInteractable(m.id) : undefined;
    if (!target) {
      this.sendTo(sid, S2C.interactResult, { id: String(m.id), ok: false, error: 'not_found' });
      return;
    }
    if ((p.level ?? 0) !== targetLevel) {
      this.sendTo(sid, S2C.interactResult, { id: target.id, ok: false, error: 'too_far' });
      return;
    }
    const range = (target.radius ?? CONFIG.interaction.radius) + CONFIG.interaction.serverSlack;
    // No interacting through walls: indoor things need you indoors in the same building (doors: either side).
    if (dist({ x: p.x, z: p.z }, target.position) > range || !sameSpace({ x: p.x, z: p.z }, target.position, target.kind === 'door')) {
      if (process.env.ELSEWHERE_DEBUG) console.log(`[WorldRoom] too_far ${p.name} ${target.id} player=(${p.x.toFixed(2)},${p.z.toFixed(2)}) target=(${target.position.x.toFixed(2)},${target.position.z.toFixed(2)}) d=${dist({ x: p.x, z: p.z }, target.position).toFixed(2)} range=${range.toFixed(2)}`);
      this.sendTo(sid, S2C.interactResult, { id: target.id, ok: false, error: 'too_far' });
      return;
    }
    // A home's letterbox / guest book (server/src/homes/door.ts checks owner, inside-or-doorway and the book's rules).
    if (target.kind === 'home_letterbox' || target.kind === 'home_book') {
      this.sendTo(sid, S2C.interactResult, await this.svc.homes.door.interact(this.ctx, sid, target, m as import('@elsewhere/shared').HomeDoorInteractPayload));
      return;
    }
    const result = target.id.startsWith(PIECE_INTERACT_PREFIX)
      ? this.svc.building.interact(this.ctx, sid, target) // a player-built seat
      : target.kind === 'station' || target.kind === 'keeper'
        ? await this.svc.activities.interact(this.ctx, sid, target)
        : await this.svc.interactions.interact(this.ctx, sid, target, m);
    this.sendTo(sid, S2C.interactResult, result);
  }

  private async handleUpdateProfile(sid: string, m: C2SPayloads['update_profile']): Promise<void> {
    const p = this.state.players.get(sid);
    const profile = this.profiles.get(sid);
    if (!p || !profile) return;
    if (m.name !== undefined) {
      const v = validateDisplayName(m.name);
      if (!v.ok) return this.ctx.error(sid, 'invalid_name', `Name rejected: ${v.reason}`, C2S.updateProfile);
      profile.displayName = v.name;
      p.name = v.name;
    }
    if (m.appearance !== undefined) {
      profile.appearance = sanitizeAppearance(m.appearance);
      p.appearance = JSON.stringify(profile.appearance);
    }
    await this.svc.persistence.profiles.save(profile);
    this.sendTo(sid, S2C.profile, toProfileSummary(profile));
  }

  // -------------------------------------------------------------------------
  // Context for services
  // -------------------------------------------------------------------------

  private sendTo<T extends S2CType>(sessionId: string, type: T, payload: S2CPayloads[T]): void {
    this.clients.get(sessionId)?.send(type, payload);
  }

  private createContext(): RoomContext {
    const room = this;
    return {
      get roomId() {
        return room.roomId;
      },
      state: room.state,
      now: () => Date.now(),
      worldTime: () => worldTimeAt(Date.now(), { epochMs: room.state.clockEpoch, dayLengthMs: room.state.dayLengthMs }),
      getPlayer: (id) => room.state.players.get(id),
      getObject: (id) => room.state.objects.get(id),
      getProfile: (id) => room.profiles.get(id),
      saveProfile: async (id) => {
        const p = room.profiles.get(id);
        if (!p) return;
        try {
          await room.svc.persistence.profiles.save(p);
        } catch (err) {
          console.error('[WorldRoom] profile save failed', p.id, err);
        }
      },
      sessionForProfile: (profileId) => {
        for (const [sid, p] of room.profiles) if (p.id === profileId) return sid;
        return undefined;
      },
      kick: (sid, reason) => {
        const c = room.clients.getById(sid);
        if (!c) return;
        room.kicked.add(sid);
        c.send(S2C.notice, { level: 'error', code: 'kicked', text: reason === 'banned' ? 'You have been removed from the island.' : 'You have been disconnected by a moderator.' });
        c.leave(KICK_CLOSE_CODE, reason);
      },
      sessionIds: () => [...room.state.players.keys()],
      send: (sid, type, payload) => room.sendTo(sid, type, payload),
      broadcast: (type, payload, options) => {
        for (const c of room.clients) {
          if (options?.except === c.sessionId) continue;
          if (options?.filter && !options.filter(c.sessionId)) continue;
          c.send(type, payload);
        }
      },
      notice: (sid, notice) => room.sendTo(sid, S2C.notice, notice),
      error: (sid, code: ErrorCode, message, inResponseTo) => {
        const payload: S2CPayloads['error'] = { code, message };
        if (inResponseTo) payload.inResponseTo = inResponseTo;
        room.sendTo(sid, S2C.error, payload);
      },
      setTimeout: (fn, ms) => {
        const d = room.clock.setTimeout(fn, ms);
        return { clear: () => d.clear() };
      },
      teleport: (sid, x, z, reason = 'teleport', level = 0) => {
        const p = room.state.players.get(sid);
        if (!p) return;
        // Brief LD: a teleport may name a storey (a ladder climb); without one, as before, the ground
        // (Brief SE). Upstairs only with BUILD_UPSTAIRS on and a building service to stand on.
        const index = level >= 1 ? room.svc?.building?.index : undefined;
        const lv = Number.isInteger(level) && level >= 1 && level <= CONFIG.building.maxLevel && room.upstairs?.enabled && index ? level : 0;
        p.x = x;
        p.z = z;
        p.y = lv && index ? (levelSurfaceAt(index, { x, z }, lv, room.upstairs.stairs) ?? groundHeight(x, z)) : groundHeight(x, z);
        if (p.level !== lv) p.level = lv;
        const t = room.moves.get(sid);
        if (t) {
          // Brief JP: a teleport ends any jump and any perch (the player stands where it put them).
          t.perch = undefined;
          t.airUntil = 0;
          if (reason === 'climb') t.climbUntil = Date.now() + LADDER_CLIMB_MS;
        }
        room.sendTo(sid, S2C.correction, lv ? { x, z, y: p.y, seq: t?.seq ?? 0, reason, level: lv } : { x, z, y: p.y, seq: t?.seq ?? 0, reason });
      },
    };
  }
}

