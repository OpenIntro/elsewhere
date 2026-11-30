/**
 * Player building, server-authoritative.
 *
 *  - State: every piece of the world lives in an in-memory PieceIndex
 *    (loaded from `build_pieces` at boot) and in the shared dynamic collider
 *    layer, so movement validation (WorldRoom → resolveMovement) treats solid
 *    ground-level pieces like walls of the static world.
 *  - Sync: pieces are NOT part of the Colyseus schema (a few thousand entries
 *    would bloat every full-state encode and patch). A joining client gets
 *    S2C.buildSnapshot in compact chunks (CONFIG.building.snapshotChunk rows
 *    of tuples + an owner table); afterwards only deltas (S2C.buildPlaced /
 *    S2C.buildRemoved) are broadcast to every room instance of the world.
 *  - Validation: shared validatePlacement (grid, rotation, level, bounds,
 *    protected zones, slope, static obstacles, overlap, support, players in
 *    the way, range) plus here: enabled switch, bans/build bans, per-profile
 *    rate limit, per-player and per-world caps, sign text (filterText + length,
 *    muted players can't write), and blocks (no building within
 *    BLOCK_RADIUS of pieces owned by someone you blocked / who blocked you).
 *  - Ownership: the owner removes a piece, and so does its host (a helper
 *    piece's home owner, shared/src/helpers.ts, forever). Your own pieces
 *    resting on it refuse; other owners' pieces resting on it go with it
 *    (whatever the home or relation status), and those owners get a notice.
 *    Admins remove anything (with everything resting on it).
 *  - Helpers: `setHelping` (server/src/homes/helpers.ts) gives the homes a
 *    profile helps with; each placement is validated with them, fresh.
 *  - Workshop styles (Brief GZ): `setUnlocked` records what the town has unlocked (finished projects with
 *    `unlocks`, rebuilt at load from the project's persisted `completed[]` — no table of its own). Every
 *    placement is validated with that set (locked styles refuse 'locked'); the set rides in the first
 *    snapshot chunk and S2C.buildUnlocked tells every room instance when it grows.
 *  - Memory: first_build per profile, world milestones of pieces ever
 *    placed, structure_roofed when a roof closes a structure of walls with a
 *    doorway. Only real events.
 */
import { randomBytes } from 'node:crypto';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import {
  CONFIG,
  PIECES,
  PIECE_KINDS,
  PieceIndex,
  S2C,
  cascadeRemoval,
  defaultCollisionWorld,
  findNearestWalkable,
  getSeat,
  canRegrow,
  clearCost,
  footprintOf,
  isPieceKind,
  natureItem,
  pieceIdOfInteract,
  pieceSeatInteractable,
  SEAT_TEXT,
  registerInteractableResolver,
  seatRef,
  parseSeatRef,
  validateClear,
  locationAt,
  pickSpawnPoint,
  pieceColliders,
  refusalText,
  removalPlan,
  resolveMovement,
  validatePlacement,
  variantIndex,
  unlocksFrom,
  type BuildClearPayload,
  type BuildEditTextPayload,
  type BuildPlacePayload,
  type InteractResult,
  type Interactable,
  type BuildRefusal,
  type BuildRemovePayload,
  type BuildResultPayload,
  type BuildSnapshotPayload,
  type CollisionWorld,
  type HelperHome,
  type LocationId,
  type PieceRecord,
  type PieceView,
  type PieceWire,
  type RateLimitRule,
  type Vec2,
  STAIRS_TEXT,
  cachedLevelWorlds,
  invalidateLevelWorlds,
  routeDownExists,
  safeDropFor,
  stairsOf,
  standsOnLevel,
  type StairsPlacement,
  LADDER_CLIMB_MS,
  LADDER_TEXT,
  LADDER_USE_RADIUS,
  ladderOfPiece,
  ladderSpots,
  laddersOf,
  stairsEnabled,
  isWalkable,
  overTop,
} from '@elsewhere/shared';
import type { MemoryService } from '../memory/index.js';
import type { ModerationService } from '../moderation/index.js';
import { RateLimiter } from '../moderation/rateLimit.js';
import { filterText, sanitizeText } from '../moderation/text.js';
import type { PersistenceService } from '../persistence/index.js';
import type { RoomContext, RoomHooks } from '../rooms/RoomContext.js';
import { createPieceRepository, type ClearedRecord, type PieceRepository } from './repository.js';

/** Pieces of a profile within this distance are off-limits to anyone with a block relation to it. */
export const BLOCK_RADIUS = 4;
const STRUCTURE_SEARCH_LIMIT = 300;

export interface BuildingOptions {
  enabled: boolean;
  range: number;
  maxPerPlayer: number;
  maxPerWorld: number;
  rate: RateLimitRule;
  /** Clears (bushes / small rocks) one profile may make per real day. */
  clearDaily: number;
  /** Cleared plants grow back after this long (ms) unless built over. */
  regrowMs: number;
}

export const DEFAULT_BUILDING_OPTIONS: BuildingOptions = {
  enabled: true,
  range: CONFIG.building.range,
  maxPerPlayer: CONFIG.building.maxPiecesPerPlayer,
  maxPerWorld: CONFIG.building.maxPiecesPerWorld,
  rate: CONFIG.rateLimits.build,
  clearDaily: CONFIG.building.clear.dailyPerPlayer,
  regrowMs: CONFIG.building.clear.regrowMs,
};

export interface BuildingDeps {
  persistence: PersistenceService;
  memory: MemoryService;
  moderation: ModerationService;
  worldId?: string;
  now?: () => number;
  options?: Partial<BuildingOptions>;
  /** Collision world whose dynamic layer receives piece colliders (default: the process-wide one). */
  collision?: CollisionWorld;
}

export interface BuildStats {
  pieces: number;
  owners: number;
  placedTotal: number;
  validation: { count: number; avgMs: number; maxMs: number };
  eventLoopDelayMs: { p50: number; p99: number; max: number };
  /** Micro-benchmark: resolveMovement next to pieces (µs per call). */
  moveResolveUs?: number;
  snapshotBytes: number;
}

/** What changed in one place / remove / edit / admin removal (homes re-check their rooms from it). */
export interface PieceChange {
  added: readonly PieceRecord[];
  removed: readonly PieceRecord[];
  /** Pieces whose text changed (sign edits). */
  updated: readonly PieceRecord[];
}

export interface BuildingService extends RoomHooks {
  readonly index: PieceIndex<PieceRecord>;
  /** Called after every committed change (after its broadcast). Returns an unsubscribe. */
  onChange(fn: (change: PieceChange) => void): () => void;
  /** Called right after the snapshot went to one client (join, or C2S.buildSync). Returns an unsubscribe. */
  onSnapshotSent(fn: (ctx: RoomContext, sessionId: string) => void): () => void;
  load(): Promise<void>;
  place(ctx: RoomContext, sessionId: string, payload: BuildPlacePayload): Promise<void>;
  remove(ctx: RoomContext, sessionId: string, payload: BuildRemovePayload): Promise<void>;
  /** Teleport the player to the Town Square (rate limiting is done by the caller). */
  unstuck(ctx: RoomContext, sessionId: string): void;
  /** The homes a profile helps with (server/src/homes/helpers.ts); read fresh at every placement. */
  setHelping(fn: ((profileId: string) => readonly HelperHome[]) | null): void;
  /**
   * Brief GZ: the town unlocked Workshop styles (unlock ids = finished project ids with `unlocks`). Unlocks only
   * grow: ids are added to the set; when it changed, S2C.buildUnlocked goes to every room instance.
   */
  setUnlocked(ids: readonly string[]): void;
  /** The unlock ids in force (sorted). */
  unlocked(): string[];
  /** Admin: remove pieces (and everything resting on them). Returns removed ids. */
  adminRemove(ids: readonly string[]): Promise<string[]>;
  /** Admin: remove every piece a profile owns (and what rests on them). */
  adminRemoveProfile(profileId: string): Promise<string[]>;
  /**
   * Brief ST: after a committed removal, everyone upstairs (every room) who no longer stands on their
   * level or can no longer reach a flight down is helped down (level 0, a correction, a notice).
   * `removed`: the pieces just taken away (a removed flight's foot still counts). Returns how many.
   */
  relocateStranded(removed?: readonly PieceRecord[]): number;
  /**
   * Brief JP: anyone standing on (or landing on) the top of a piece that just went is put down on the
   * nearest walkable ground (no fall). Called next to `relocateStranded` after every committed removal.
   */
  dropPerched(removed?: readonly PieceRecord[]): number;
  list(opts?: { ownerId?: string; limit?: number }): PieceRecord[];
  /** The compact snapshot (cached until the next change). */
  snapshotChunks(): BuildSnapshotPayload[];
  /** Send the whole snapshot to one client (join, or C2S.buildSync after a reconnection). */
  sendSnapshot(ctx: RoomContext, sessionId: string): void;
  /** Counters and timings; `reset` starts a new measurement window (validation + event-loop histograms). */
  stats(benchmark?: boolean, reset?: boolean): BuildStats;
  /** Clear a bush / small rock (C2S.buildClear). */
  clear(ctx: RoomContext, sessionId: string, payload: BuildClearPayload): Promise<void>;
  /** Owner edits the words on a sign / name board (C2S.buildEditText). */
  editText(ctx: RoomContext, sessionId: string, payload: BuildEditTextPayload): Promise<void>;
  /** Sit on / stand up from a built seat ("bp:<pieceId>" interactables, routed by WorldRoom.handleInteract). */
  interact(ctx: RoomContext, sessionId: string, target: Interactable): InteractResult;
  /** Ids of cleared bushes / rocks, with who cleared them. */
  clearedList(opts?: { profileId?: string }): ClearedRecord[];
  /** Regrow cleared plants whose time has come (also runs from the room tick). Returns the ids that grew back. */
  regrow(force?: boolean): Promise<string[]>;
  /** Admin: restore cleared plants (by id, or every one a profile cleared). Returns restored ids. */
  adminRestoreNature(opts: { ids?: readonly string[]; profileId?: string }): Promise<string[]>;
}

export function toView(p: PieceRecord): PieceView {
  const v: PieceView = { id: p.id, kind: p.kind, variant: p.variant, x: p.x, z: p.z, rot: p.rot, level: p.level, y: p.y, ownerId: p.ownerId, ownerName: p.ownerName };
  if (p.text) v.text = p.text;
  if (p.params) v.params = p.params;
  if (p.hostId) v.hostId = p.hostId;
  return v;
}

function getSeatSafe(ref: string) {
  try {
    return getSeat(ref);
  } catch {
    return null;
  }
}
const rectNear = (a: { minX: number; maxX: number; minZ: number; maxZ: number }, b: { minX: number; maxX: number; minZ: number; maxZ: number }) =>
  a.minX - 0.3 < b.maxX && b.minX - 0.3 < a.maxX && a.minZ - 0.3 < b.maxZ && b.minZ - 0.3 < a.maxZ;

let idCounter = 0;
function pieceId(now: number): string {
  idCounter = (idCounter + 1) % 1296;
  return `p${now.toString(36)}${idCounter.toString(36).padStart(2, '0')}${randomBytes(2).toString('hex')}`;
}

export function createBuilding(deps: BuildingDeps): BuildingService {
  const { persistence, memory, moderation } = deps;
  const worldId = deps.worldId ?? 'default';
  const now = deps.now ?? Date.now;
  const opts: BuildingOptions = { ...DEFAULT_BUILDING_OPTIONS, ...deps.options };
  const collision = deps.collision ?? defaultCollisionWorld();
  const repo: PieceRepository = createPieceRepository(persistence, worldId);
  const ws = persistence.forWorld(worldId);
  const index = new PieceIndex<PieceRecord>();
  const limiter = new RateLimiter({ build: opts.rate }, now);
  const rooms = new Set<RoomContext>();
  /** Brief LD: when each session last climbed a ladder (one climb per climb's length). */
  const lastClimb = new Map<string, number>();
  let placedTotal = 0;
  const vstats = { count: 0, total: 0, max: 0 };
  const loop = monitorEventLoopDelay({ resolution: 10 });
  loop.enable();

  /** Snapshot chunks, rebuilt lazily after any change (joins never re-encode an unchanged world). */
  let snapCache: BuildSnapshotPayload[] | null = null;
  /** Cleared bushes / rocks (nature id → who and when). */
  const cleared = new Map<string, ClearedRecord>();
  /** Clears per profile (daily cap; survives regrowth, not restarts — rows still count after a restart). */
  const clearLog = new Map<string, { at: number; id: string }[]>();
  let lastRegrowCheck = 0;
  const applyCleared = (id: string, on: boolean) => {
    snapCache = null;
    const col = natureItem(id)?.colliderId;
    if (col) {
      if (on) collision.disabled.add(col);
      else collision.disabled.delete(col);
    }
  };
  const clearedSet = () => new Set(cleared.keys()) as ReadonlySet<string>;
  /** Brief GZ: unlock ids the town has earned at the Workshop (see setUnlocked). */
  let unlockedIds: ReadonlySet<string> = new Set<string>();
  let helpingOf: ((profileId: string) => readonly HelperHome[]) | null = null;
  const helpingFor = (profileId: string): { helping?: readonly HelperHome[] } => {
    const h = helpingOf?.(profileId);
    return h && h.length ? { helping: h } : {};
  };
  const changeListeners = new Set<(c: PieceChange) => void>();
  const snapshotListeners = new Set<(ctx: RoomContext, sid: string) => void>();
  const changed = (c: Partial<PieceChange>) => {
    const change: PieceChange = { added: c.added ?? [], removed: c.removed ?? [], updated: c.updated ?? [] };
    for (const fn of changeListeners) {
      try {
        fn(change);
      } catch (err) {
        console.error('[building] change listener failed', err);
      }
    }
  };
  // Built seats resolve as interactables ("bp:<pieceId>") everywhere the seat flow looks them up.
  registerInteractableResolver((id) => {
    const pid = pieceIdOfInteract(id);
    const p = pid ? index.get(pid) : undefined;
    return p ? (pieceSeatInteractable(p, index) ?? undefined) : undefined;
  });
  /** Sessions seated on a piece, in every room of the world. */
  const seatedOn = (pieceId: string): { ctx: RoomContext; sid: string; seat: number }[] => {
    const out: { ctx: RoomContext; sid: string; seat: number }[] = [];
    for (const ctx of rooms)
      for (const sid of ctx.sessionIds()) {
        const ref = ctx.getPlayer(sid)?.seat;
        const r = ref ? parseSeatRef(ref) : null;
        if (r && pieceIdOfInteract(r.interactableId) === pieceId) out.push({ ctx, sid, seat: r.seatIndex });
      }
    return out;
  };
  /** Stand someone up from a built seat (piece removed by a moderator). */
  const standUp = (ctx: RoomContext, sid: string) => {
    const p = ctx.getPlayer(sid);
    if (!p || !p.seat) return;
    const seat = getSeatSafe(p.seat);
    p.seat = '';
    if (p.anim === 'sit') p.anim = 'idle';
    if (seat?.level) {
      // Brief LU: an upstairs seat's exit was chosen on its storey (`upstairsSeatExit`): stand up there.
      ctx.teleport(sid, seat.exit.x, seat.exit.z, 'teleport', seat.level);
    } else if (seat) {
      const exit = findNearestWalkable(seat.exit, CONFIG.movement.playerRadius, 4, collision) ?? seat.exit;
      ctx.teleport(sid, exit.x, exit.z);
    }
  };
  const addLive = (p: PieceRecord) => {
    snapCache = null;
    index.add(p);
    const cols = pieceColliders(p);
    if (cols.length) collision.dynamic.set(p.id, cols);
  };
  const removeLive = (id: string) => {
    snapCache = null;
    index.remove(id);
    collision.dynamic.remove(id);
  };

  const result = (ctx: RoomContext, sid: string, reqId: number, action: BuildResultPayload['action'], reason: BuildRefusal | null, extra: { label?: string; pieceId?: string } = {}) => {
    const payload: BuildResultPayload = reason ? { reqId, action, ok: false, reason, message: refusalText(reason, extra.label) } : { reqId, action, ok: true };
    if (!reason && extra.pieceId) payload.pieceId = extra.pieceId;
    ctx.send(sid, S2C.buildResult, payload);
  };

  const broadcastAll = (fn: (ctx: RoomContext) => void) => {
    for (const ctx of rooms) {
      try {
        fn(ctx);
      } catch (err) {
        console.error('[building] broadcast failed', err);
      }
    }
  };

  /** Every player position in every room of this world. */
  const playerPositions = (): Vec2[] => {
    const out: Vec2[] = [];
    for (const ctx of rooms) {
      for (const sid of ctx.sessionIds()) {
        const p = ctx.getPlayer(sid);
        if (p) out.push({ x: p.x, z: p.z });
      }
    }
    return out;
  };

  /** Brief ST: every player in every room of this world with the level they stand on. */
  const playersAtLevels = (): { x: number; z: number; level: number }[] => {
    const out: { x: number; z: number; level: number }[] = [];
    for (const ctx of rooms) {
      for (const sid of ctx.sessionIds()) {
        const p = ctx.getPlayer(sid);
        if (p) out.push({ x: p.x, z: p.z, level: p.level ?? 0 });
      }
    }
    return out;
  };

  async function isBuildBanned(profileId: string): Promise<boolean> {
    const active = await persistence.sanctions.active(now(), profileId);
    return active.some((s) => s.kind === 'ban' || s.kind === 'build_ban');
  }

  /** Block relation (either way) with the owner of any piece near the footprint. */
  async function blockedNear(builderId: string, piece: { kind: BuildPlacePayload['kind']; x: number; z: number; rot: number; params?: string }): Promise<boolean> {
    const owners = new Set<string>();
    for (const q of index.query(footprintOf(piece), BLOCK_RADIUS)) if (q.ownerId !== builderId) owners.add(q.ownerId);
    for (const owner of owners) {
      if (moderation.isBlockedBetween(builderId, owner)) return true;
      const rel = await persistence.relations.list(owner);
      if (rel.blocked.includes(builderId)) return true;
      const mine = await persistence.relations.list(builderId);
      if (mine.blocked.includes(owner)) return true;
    }
    return false;
  }

  function structureAround(p: PieceRecord): PieceRecord[] {
    const seen = new Map<string, PieceRecord>();
    const queue: PieceRecord[] = [];
    const structural = (q: PieceRecord) => PIECES[q.kind].structural && q.ownerId === p.ownerId;
    for (const q of index.query(footprintOf(p), 0.25)) if (q.level === p.level - 1 && structural(q)) queue.push(q);
    while (queue.length && seen.size < STRUCTURE_SEARCH_LIMIT) {
      const q = queue.shift()!;
      if (seen.has(q.id)) continue;
      seen.set(q.id, q);
      for (const n of index.query(footprintOf(q), 0.2)) if (!seen.has(n.id) && structural(n) && Math.abs(n.level - q.level) <= 1) queue.push(n);
    }
    return [...seen.values()];
  }

  async function recordMemory(ctx: RoomContext, p: PieceRecord): Promise<void> {
    const actor = { profileId: p.ownerId, name: p.ownerName };
    const loc = locationAt(p)?.id as LocationId | undefined;
    const where = loc ? { locationId: loc } : {};
    if (await ws.addToSet('builders', p.ownerId)) {
      await memory.record({ kind: 'first_build', actors: [actor], ...where, objectId: p.id, significance: 1, data: { piece: p.kind } });
    }
    if ((CONFIG.building.milestones as readonly number[]).includes(placedTotal)) {
      await memory.announce(ctx, { kind: 'milestone', actors: [actor], ...where, objectId: p.id, significance: placedTotal >= 100 ? 2 : 1, data: { milestone: 'build_pieces', contributions: placedTotal } }, `The island's ${placedTotal}th piece was just placed`);
    }
    const layer = PIECES[p.kind].layer;
    if (layer === 'roof' && p.level >= 1) {
      const s = structureAround(p);
      const walls = s.filter((q) => q.kind === 'wall' || q.kind === 'wall_window' || q.kind === 'doorway');
      if (walls.length >= 4 && walls.some((q) => q.kind === 'doorway')) {
        const key = s.map((q) => q.id).sort()[0]!;
        if (await ws.addToSet('roofed_structures', key)) {
          await memory.announce(ctx, { kind: 'structure_roofed', actors: [actor], ...where, objectId: key, significance: 2, data: { walls: walls.length } }, `${p.ownerName} finished a roof`);
        }
      }
    }
    // A name on a finished building (walls + doorway + roof): the island learns its name, once per sign.
    if (PIECES[p.kind].mount && PIECES[p.kind].text && p.text) {
      const wall = index.get(directSupportId(p) ?? '');
      if (wall) {
        const s = structureAround({ ...wall, level: wall.level + 1 });
        const walls = s.filter((q) => q.kind === 'wall' || q.kind === 'wall_window' || q.kind === 'doorway');
        const roofed = [...index.ownedBy(p.ownerId)].some((q) => PIECES[q.kind].layer === 'roof' && s.some((w) => w.level === q.level - 1 && rectNear(footprintOf(q), footprintOf(w))));
        if (walls.length >= 4 && walls.some((q) => q.kind === 'doorway') && roofed && (await ws.addToSet('named_buildings', p.id))) {
          await memory.announce(ctx, { kind: 'building_named', actors: [actor], ...where, objectId: p.id, significance: 2, data: { name: p.text } }, `${p.ownerName} named their house “${p.text}”`);
        }
      }
    }
  }

  function directSupportId(p: PieceRecord): string | null {
    for (const q of index.query(footprintOf(p), 0.4)) if (q.x === p.x && q.z === p.z && q.level === p.level && q.id !== p.id && !PIECES[q.kind].mount) return q.id;
    return null;
  }

  function wireRow(p: PieceRecord, ownerIdx: number): PieceWire {
    const row: PieceWire = [p.id, PIECE_KINDS.indexOf(p.kind), Math.max(0, variantIndex(p.kind, p.variant)), Math.round(p.x * 2), Math.round(p.z * 2), p.rot, p.level, Math.round(p.y * 100), ownerIdx, p.text ?? ''];
    if (p.params || p.hostId) row.push(p.params ?? '');
    if (p.hostId) row.push(p.hostId);
    return row;
  }

  /** Other owners whose pieces went with a removal (helper pieces on the owner's walls…) are told, in every room. */
  function notifyCascade(byName: string, byId: string, p: PieceRecord, gone: readonly PieceRecord[]): void {
    const per = new Map<string, number>();
    for (const q of gone) if (q.ownerId !== byId) per.set(q.ownerId, (per.get(q.ownerId) ?? 0) + 1);
    if (!per.size) return;
    const what = PIECES[p.kind].name.toLowerCase();
    for (const [ownerId, n] of per) {
      const text = `${byName || 'The builder'} took down a ${what} that held ${n === 1 ? 'one of your pieces' : `${n} of your pieces`} — ${n === 1 ? 'it went' : 'they went'} with it.`;
      for (const ctx of rooms) {
        const sid = ctx.sessionForProfile(ownerId);
        if (sid) ctx.notice(sid, { level: 'info', code: 'build_cascade', text });
      }
    }
  }

  /**
   * Brief LD: climb a ladder — up from its level (at its bottom spot) or down from the level above (at
   * its top spot). The server decides: BUILD_UPSTAIRS, your level and reach, a landing, a destination
   * you can stand on with nobody on it, and one climb per climb's length; then it moves you there
   * (`ctx.teleport(..., 'climb', level)`). The client's claim plays no part.
   */
  function climb(ctx: RoomContext, sid: string, piece: PieceRecord, id: string): InteractResult {
    const p = ctx.getPlayer(sid);
    if (!p) return { id, ok: false, error: 'not_found' };
    const refuse = (error: InteractResult['error'], text?: string): InteractResult => {
      if (text) ctx.notice(sid, { level: 'info', code: 'ladder', text });
      return { id, ok: false, error };
    };
    if (!stairsEnabled()) return refuse('forbidden', LADDER_TEXT.off);
    if (p.seat) return refuse('forbidden');
    const level = p.level ?? 0;
    const l = laddersOf(index).find((q) => q.id === piece.id);
    if (!l) return refuse('not_found');
    const { bottom, top } = ladderSpots(l);
    const up = level === l.level;
    if (!up && level !== l.level + 1) return refuse('too_far');
    if (!top) return refuse('forbidden', LADDER_TEXT.noLanding);
    const from = up ? bottom : top;
    if (Math.hypot(p.x - from.x, p.z - from.z) > LADDER_USE_RADIUS + CONFIG.interaction.serverSlack) return refuse('too_far');
    const t = now();
    if (t - (lastClimb.get(sid) ?? -Infinity) < LADDER_CLIMB_MS) return refuse('cooldown');
    const to = up ? top : bottom;
    const toLevel = up ? l.level + 1 : l.level;
    const stairs = stairsOf(index);
    const r = CONFIG.movement.playerRadius;
    if (!standsOnLevel(cachedLevelWorlds(index, stairs), stairs, toLevel, to, r, collision)) return refuse('forbidden', LADDER_TEXT.blocked);
    for (const c of rooms)
      for (const other of c.sessionIds()) {
        const q = c.getPlayer(other);
        if (!q || other === sid || (q.level ?? 0) !== toLevel) continue;
        if (Math.hypot(q.x - to.x, q.z - to.z) < 0.5) return refuse('occupied', LADDER_TEXT.occupied);
      }
    lastClimb.set(sid, t);
    ctx.teleport(sid, to.x, to.z, 'climb', toLevel);
    return { id, ok: true };
  }

  const service: BuildingService = {
    index,

    setHelping(fn) {
      helpingOf = fn;
    },

    async load() {
      for (const p of index.all()) collision.dynamic.remove(p.id);
      index.clear();
      snapCache = null;
      for (const p of await repo.loadAll()) addLive(p);
      placedTotal = Math.max(index.size, (await ws.getKv<number>('build:placedTotal')) ?? 0);
      for (const id of cleared.keys()) applyCleared(id, false);
      cleared.clear();
      for (const c of await repo.loadCleared()) {
        if (!natureItem(c.natureId)) continue;
        cleared.set(c.natureId, c);
        applyCleared(c.natureId, true);
      }
      // Brief GZ: what the town unlocked is the Workshop project's own persisted completed[] (server/src/activities).
      const project = await ws.getKv<{ completed?: unknown }>('activities:project');
      const completed = Array.isArray(project?.completed) ? project.completed.filter((id): id is string => typeof id === 'string') : [];
      unlockedIds = new Set(unlocksFrom(completed));
    },

    setUnlocked(ids) {
      const known = new Set(unlocksFrom(ids.filter((id) => typeof id === 'string')));
      const next = new Set([...unlockedIds, ...known]);
      if (next.size === unlockedIds.size) return;
      unlockedIds = next;
      snapCache = null;
      const unlocked = service.unlocked();
      broadcastAll((c) => c.broadcast(S2C.buildUnlocked, { unlocked }));
    },
    unlocked() {
      return [...unlockedIds].sort();
    },

    onRoomCreate(ctx) {
      rooms.add(ctx);
    },
    onRoomDispose(ctx) {
      rooms.delete(ctx);
    },
    onPlayerLeave(_ctx, sid) {
      lastClimb.delete(sid);
    },
    onPlayerJoin(ctx, sid) {
      service.sendSnapshot(ctx, sid);
    },

    sendSnapshot(ctx, sid) {
      for (const chunk of service.snapshotChunks()) ctx.send(sid, S2C.buildSnapshot, chunk);
      for (const fn of snapshotListeners) {
        try {
          fn(ctx, sid);
        } catch (err) {
          console.error('[building] snapshot listener failed', err);
        }
      }
    },

    onChange(fn) {
      changeListeners.add(fn);
      return () => void changeListeners.delete(fn);
    },
    onSnapshotSent(fn) {
      snapshotListeners.add(fn);
      return () => void snapshotListeners.delete(fn);
    },

    snapshotChunks() {
      if (snapCache) return snapCache;
      const all = [...index.all()];
      const size = CONFIG.building.snapshotChunk;
      const chunks: BuildSnapshotPayload[] = [];
      for (let i = 0; i === 0 || i < all.length; i += size) {
        const owners: [string, string][] = [];
        const ownerIdx = new Map<string, number>();
        const rows = all.slice(i, i + size).map((p) => {
          let k = ownerIdx.get(p.ownerId);
          if (k === undefined) {
            k = owners.length;
            ownerIdx.set(p.ownerId, k);
            owners.push([p.ownerId, p.ownerName]);
          }
          return wireRow(p, k);
        });
        const chunk: BuildSnapshotPayload = { reset: i === 0, done: i + size >= all.length, total: all.length, owners, pieces: rows };
        if (i === 0) {
          chunk.cleared = [...cleared.keys()];
          // (only once something is unlocked: a world without unlocks sends exactly the old first chunk)
          if (unlockedIds.size) chunk.unlocked = service.unlocked();
        }
        chunks.push(chunk);
      }
      snapCache = chunks;
      return chunks;
    },

    async place(ctx, sid, m) {
      const reqId = typeof m.reqId === 'number' && Number.isFinite(m.reqId) ? m.reqId : 0;
      const fail = (r: BuildRefusal, label?: string) => result(ctx, sid, reqId, 'place', r, label !== undefined ? { label } : {});
      const player = ctx.getPlayer(sid);
      const profile = ctx.getProfile(sid);
      if (!player || !profile) return;
      if (!opts.enabled) return fail('disabled');
      if (limiter.take(profile.id, 'build') > 0) return fail('rate_limited');
      if (await isBuildBanned(profile.id)) return fail('banned');
      if (index.size >= opts.maxPerWorld) return fail('world_cap');
      if (index.countFor(profile.id) >= opts.maxPerPlayer) return fail('player_cap');

      // Sign text: sanitized, length-checked, profanity-masked; muted players can't write.
      let text: string | undefined;
      if (isPieceKind(m.kind) && PIECES[m.kind].text) {
        const clean = sanitizeText(m.text);
        if (!clean) return fail('text_required');
        const max = PIECES[m.kind].textMax ?? CONFIG.building.signMaxLength;
        if ([...clean].length > max) return fail('text_too_long', String(max));
        if (moderation.chatMutedFor(profile.id) > 0) return fail('muted');
        text = filterText(clean);
      }

      const t0 = performance.now();
      const v = validatePlacement(m, { index, builderId: profile.id, builderPos: { x: player.x, z: player.z }, range: opts.range, players: playerPositions(), playersAt: playersAtLevels(), collision, cleared: clearedSet(), unlocked: unlockedIds, ...helpingFor(profile.id) });
      const dt = performance.now() - t0;
      vstats.count++;
      vstats.total += dt;
      vstats.max = Math.max(vstats.max, dt);
      if (!v.ok) {
        if (v.natureId) {
          const payload: BuildResultPayload = { reqId, action: 'place', ok: false, reason: v.reason, message: refusalText(v.reason, v.label), natureId: v.natureId };
          return ctx.send(sid, S2C.buildResult, payload);
        }
        return fail(v.reason, v.label);
      }
      if (await blockedNear(profile.id, v)) return fail('blocked');

      // Re-validate after the async checks (another request may have landed meanwhile), then commit synchronously.
      const again = validatePlacement(m, { index, builderId: profile.id, builderPos: { x: player.x, z: player.z }, range: opts.range, players: playerPositions(), playersAt: playersAtLevels(), collision, cleared: clearedSet(), unlocked: unlockedIds, ...helpingFor(profile.id) });
      if (!again.ok) return fail(again.reason, again.label);
      if (index.size >= opts.maxPerWorld) return fail('world_cap');
      if (index.countFor(profile.id) >= opts.maxPerPlayer) return fail('player_cap');
      const piece: PieceRecord = { id: pieceId(now()), kind: again.kind, variant: again.variant, x: again.x, z: again.z, rot: again.rot, level: again.level, y: again.y, ownerId: profile.id, ownerName: profile.displayName, createdAt: now() };
      if (text) piece.text = text;
      if (again.params) piece.params = again.params;
      if (again.hostId) piece.hostId = again.hostId;
      addLive(piece);
      try {
        await repo.insert(piece);
      } catch (err) {
        removeLive(piece.id);
        console.error('[building] insert failed', err);
        ctx.error(sid, 'internal', 'Could not save that piece', 'build_place');
        return;
      }
      placedTotal++;
      void ws.setKv('build:placedTotal', placedTotal).catch((err) => console.error('[building] counter save failed', err));
      profile.stats.piecesPlaced = (profile.stats.piecesPlaced ?? 0) + 1;
      const view = toView(piece);
      broadcastAll((c) => c.broadcast(S2C.buildPlaced, { piece: view, by: c === ctx ? sid : '' }));
      result(ctx, sid, reqId, 'place', null, { pieceId: piece.id });
      changed({ added: [piece] });
      void recordMemory(ctx, piece).catch((err) => console.error('[building] memory failed', err));
    },

    async remove(ctx, sid, m) {
      const reqId = typeof m.reqId === 'number' && Number.isFinite(m.reqId) ? m.reqId : 0;
      const fail = (r: BuildRefusal) => result(ctx, sid, reqId, 'remove', r);
      const profile = ctx.getProfile(sid);
      if (!profile) return;
      if (limiter.take(profile.id, 'build') > 0) return fail('rate_limited');
      const p = typeof m.id === 'string' ? index.get(m.id) : undefined;
      if (!p) return fail('not_found');
      // Its builder or its host (shared removalPlan): your own pieces on it refuse; others' go with it.
      const plan = removalPlan(index, profile.id, p.id);
      if (!plan.ok) return fail(plan.reason);
      if (seatedOn(p.id).length) return fail('occupied');
      const gone = plan.ids.map((id) => index.get(id)).filter((q): q is PieceRecord => !!q);
      for (const q of gone) if (q.id !== p.id) for (const s of seatedOn(q.id)) standUp(s.ctx, s.sid);
      for (const q of gone) removeLive(q.id);
      try {
        await repo.remove(plan.ids);
      } catch (err) {
        for (const q of gone) addLive(q);
        console.error('[building] delete failed', err);
        ctx.error(sid, 'internal', 'Could not remove that piece', 'build_remove');
        return;
      }
      broadcastAll((c) => c.broadcast(S2C.buildRemoved, { ids: plan.ids, by: 'owner' }));
      result(ctx, sid, reqId, 'remove', null, { pieceId: p.id });
      changed({ removed: gone });
      notifyCascade(profile.displayName, profile.id, p, gone);
      service.relocateStranded(gone);
      service.dropPerched(gone);
    },

    dropPerched(removed = []) {
      const tops = removed.filter((q) => q.level === 0 && PIECES[q.kind]?.standTop);
      if (!tops.length) return 0;
      const r = CONFIG.movement.playerRadius;
      let moved = 0;
      for (const ctx of rooms) {
        for (const sid of ctx.sessionIds()) {
          const p = ctx.getPlayer(sid);
          if (!p || (p.level ?? 0) !== 0) continue;
          const at = { x: p.x, z: p.z };
          if (!tops.some((q) => overTop(q, at))) continue;
          // Where the piece stood is usually free ground now; else the nearest walkable spot.
          const to = isWalkable(at, r, collision) ? at : (findNearestWalkable(at, r, 4, collision) ?? findNearestWalkable(at, r, 8, collision) ?? at);
          ctx.teleport(sid, to.x, to.z);
          moved++;
        }
      }
      return moved;
    },

    relocateStranded(removed = []) {
      invalidateLevelWorlds(index);
      const stairs = stairsOf(index);
      const worlds = cachedLevelWorlds(index, stairs);
      const r = CONFIG.movement.playerRadius;
      const gone: StairsPlacement[] = removed.filter((q) => q.kind === 'stairs').map((q) => ({ id: q.id, x: q.x, z: q.z, rot: q.rot, level: q.level, y: q.y }));
      // Brief LD: ladders count as a way down (routeDownExists reads the index's ladders); a ladder just
      // removed still leaves its foot to be helped down to.
      const ladders = laddersOf(index);
      const goneLadders = removed.filter((q) => q.kind === 'ladder').map(ladderOfPiece);
      let moved = 0;
      for (const ctx of rooms) {
        for (const sid of ctx.sessionIds()) {
          const p = ctx.getPlayer(sid);
          if (!p || !(p.level >= 1)) continue;
          const at = { x: p.x, z: p.z };
          if (standsOnLevel(worlds, stairs, p.level, at, r, collision) && routeDownExists(index, stairs, at, p.level, worlds, ladders)) continue;
          const drop = safeDropFor(index, stairs, at, p.level, { removed: gone, removedLadders: goneLadders, ground: collision });
          p.level = 0;
          ctx.teleport(sid, drop.x, drop.z); // on the ground, with a correction to their client
          ctx.notice(sid, { level: 'info', code: 'helped_down', text: STAIRS_TEXT.helpedDown });
          moved++;
        }
      }
      return moved;
    },

    unstuck(ctx, sid) {
      const p = ctx.getPlayer(sid);
      if (!p) return;
      const spawn = pickSpawnPoint(Math.floor(Math.random() * 8));
      const to = findNearestWalkable(spawn.position, CONFIG.movement.playerRadius, 8, collision) ?? spawn.position;
      p.level = 0; // Brief SE: Unstuck always returns to the ground (the Town Square), from any level
      ctx.teleport(sid, to.x, to.z);
      p.rot = spawn.yaw;
      ctx.notice(sid, { level: 'info', code: 'unstuck', text: 'Back in the Town Square.' });
    },

    async clear(ctx, sid, m) {
      const reqId = typeof m.reqId === 'number' && Number.isFinite(m.reqId) ? m.reqId : 0;
      const fail = (r: BuildRefusal, label?: string) => result(ctx, sid, reqId, 'clear', r, label !== undefined ? { label } : {});
      const player = ctx.getPlayer(sid);
      const profile = ctx.getProfile(sid);
      if (!player || !profile) return;
      if (!opts.enabled) return fail('disabled');
      if (limiter.take(profile.id, 'build') > 0) return fail('rate_limited');
      const v = validateClear(m.id, { builderPos: { x: player.x, z: player.z }, range: opts.range, cleared: clearedSet() });
      if (!v.ok) return fail(v.reason, v.label);
      if (await isBuildBanned(profile.id)) return fail('banned');
      const t = now();
      const day = 86_400_000;
      const log = (clearLog.get(profile.id) ?? []).filter((x) => t - x.at < day);
      // The day's allowance is counted in clears: a tree uses CONFIG.building.clear.treeCost of them.
      const spent =
        log.reduce((a, x) => a + clearCost(natureItem(x.id)), 0) +
        [...cleared.values()].filter((c) => c.profileId === profile.id && t - c.clearedAt < day && !log.some((x) => x.at === c.clearedAt && x.id === c.natureId)).reduce((a, c) => a + clearCost(natureItem(c.natureId)), 0);
      const cost = clearCost(v.item);
      if (spent + cost > opts.clearDaily) {
        const left = Math.max(0, opts.clearDaily - spent);
        return fail('clear_cap', cost > 1 && left > 0 ? `A tree uses ${cost} of your ${opts.clearDaily} clears a day — you have ${left} left today` : undefined);
      }
      if (cleared.has(v.item.id)) return fail('already_cleared');
      const rec: ClearedRecord = { natureId: v.item.id, profileId: profile.id, profileName: profile.displayName, clearedAt: t };
      cleared.set(rec.natureId, rec);
      applyCleared(rec.natureId, true);
      try {
        await repo.insertCleared(rec);
      } catch (err) {
        cleared.delete(rec.natureId);
        applyCleared(rec.natureId, false);
        console.error('[building] clear failed', err);
        ctx.error(sid, 'internal', 'Could not clear that', 'build_clear');
        return;
      }
      log.push({ at: t, id: rec.natureId });
      clearLog.set(profile.id, log);
      broadcastAll((c) => c.broadcast(S2C.natureCleared, { ids: [rec.natureId], by: c === ctx ? sid : '' }));
      result(ctx, sid, reqId, 'clear', null, { pieceId: rec.natureId });
    },

    async editText(ctx, sid, m) {
      const reqId = typeof m.reqId === 'number' && Number.isFinite(m.reqId) ? m.reqId : 0;
      const fail = (r: BuildRefusal, label?: string) => result(ctx, sid, reqId, 'edit', r, label !== undefined ? { label } : {});
      const profile = ctx.getProfile(sid);
      if (!profile) return;
      if (limiter.take(profile.id, 'build') > 0) return fail('rate_limited');
      const p = typeof m.id === 'string' ? index.get(m.id) : undefined;
      if (!p) return fail('not_found');
      if (p.ownerId !== profile.id) return fail('not_owner');
      if (!PIECES[p.kind].text) return fail('not_text');
      if (await isBuildBanned(profile.id)) return fail('banned');
      const clean = sanitizeText(m.text);
      if (!clean) return fail('text_required');
      const max = PIECES[p.kind].textMax ?? CONFIG.building.signMaxLength;
      if ([...clean].length > max) return fail('text_too_long', String(max));
      if (moderation.chatMutedFor(profile.id) > 0) return fail('muted');
      const text = filterText(clean);
      const before = p.text;
      p.text = text;
      snapCache = null;
      try {
        await repo.updateText(p.id, text);
      } catch (err) {
        if (before === undefined) delete p.text;
        else p.text = before;
        console.error('[building] edit failed', err);
        ctx.error(sid, 'internal', 'Could not save that', 'build_edit_text');
        return;
      }
      const view = toView(p);
      broadcastAll((c) => c.broadcast(S2C.buildUpdated, { piece: view }));
      result(ctx, sid, reqId, 'edit', null, { pieceId: p.id });
      changed({ updated: [p] });
    },

    interact(ctx, sid, target) {
      const pid = pieceIdOfInteract(target.id);
      const piece = pid ? index.get(pid) : undefined;
      if (piece?.kind === 'ladder') return climb(ctx, sid, piece, target.id);
      const it = piece ? pieceSeatInteractable(piece, index) : null;
      const p = ctx.getPlayer(sid);
      if (!it || !p || !piece) return { id: target.id, ok: false, error: 'not_found' };
      // Brief LU: a seat is used from its own storey only (WorldRoom checks it too).
      if ((p.level ?? 0) !== piece.level) return { id: target.id, ok: false, error: 'too_far' };
      // Already on it: stand up (to the seat's exit).
      const mine = p.seat ? parseSeatRef(p.seat) : null;
      if (mine && mine.interactableId === it.id) {
        standUp(ctx, sid);
        return { id: target.id, ok: true };
      }
      const taken = new Set(seatedOn(piece.id).map((s) => s.seat));
      const open = it.seats.map((s, i) => ({ s, i })).filter(({ i }) => !taken.has(i));
      if (!open.length) return { id: target.id, ok: false, error: 'occupied' };
      // Brief LU: an upstairs seat with nowhere to stand up onto is not sat on.
      const free = open.filter(({ s }) => !s.noRoom);
      if (!free.length) {
        ctx.notice(sid, { level: 'info', code: 'seat_no_room', text: SEAT_TEXT.noRoom });
        return { id: target.id, ok: false, error: 'forbidden' };
      }
      free.sort((a, b) => Math.hypot(a.s.position.x - p.x, a.s.position.z - p.z) - Math.hypot(b.s.position.x - p.x, b.s.position.z - p.z));
      const choice = free[0]!;
      if (p.seat) p.seat = '';
      p.seat = seatRef(it.id, choice.i);
      p.anim = 'sit';
      p.rot = choice.s.yaw;
      ctx.teleport(sid, choice.s.position.x, choice.s.position.z, 'seated', piece.level);
      return { id: target.id, ok: true };
    },

    clearedList(o = {}) {
      return [...cleared.values()].filter((c) => !o.profileId || c.profileId === o.profileId).sort((a, b) => b.clearedAt - a.clearedAt);
    },

    async regrow(force = false) {
      const t = now();
      const players = playerPositions();
      const due = [...cleared.values()].filter((c) => force || t - c.clearedAt >= opts.regrowMs);
      const back: string[] = [];
      for (const c of due) {
        const n = natureItem(c.natureId);
        if (n && canRegrow(index, n, players)) back.push(c.natureId);
      }
      if (!back.length) return [];
      await repo.removeCleared(back);
      for (const id of back) {
        cleared.delete(id);
        applyCleared(id, false);
      }
      broadcastAll((c) => c.broadcast(S2C.natureRestored, { ids: back, by: 'regrow' }));
      return back;
    },

    async adminRestoreNature(o) {
      const ids = (o.ids ?? [...cleared.values()].filter((c) => c.profileId === o.profileId).map((c) => c.natureId)).filter((id) => cleared.has(id));
      if (!ids.length) return [];
      await repo.removeCleared(ids);
      for (const id of ids) {
        cleared.delete(id);
        applyCleared(id, false);
      }
      broadcastAll((c) => c.broadcast(S2C.natureRestored, { ids, by: 'admin' }));
      return ids;
    },

    tick() {
      // Regrowth check twice a minute (the first room's tick drives it).
      const t = now();
      if (t - lastRegrowCheck < 30_000) return;
      lastRegrowCheck = t;
      void service.regrow().catch((err) => console.error('[building] regrow failed', err));
    },

    async adminRemove(ids) {
      const known = ids.filter((id) => index.get(id));
      if (!known.length) return [];
      const all = cascadeRemoval(index, known);
      for (const id of all) for (const s of seatedOn(id)) standUp(s.ctx, s.sid);
      await repo.remove(all);
      const gone = all.map((id) => index.get(id)).filter((p): p is PieceRecord => !!p);
      for (const id of all) removeLive(id);
      broadcastAll((c) => c.broadcast(S2C.buildRemoved, { ids: all, by: 'admin' }));
      changed({ removed: gone });
      service.relocateStranded(gone);
      service.dropPerched(gone);
      return all;
    },

    async adminRemoveProfile(profileId) {
      return service.adminRemove(index.ownedBy(profileId).map((p) => p.id));
    },

    list(o = {}) {
      const all = o.ownerId ? index.ownedBy(o.ownerId) : [...index.all()];
      all.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
      return all.slice(0, Math.max(1, Math.min(5000, o.limit ?? 200)));
    },

    stats(benchmark = false, reset = false) {
      const owners = new Set([...index.all()].map((p) => p.ownerId)).size;
      const out: BuildStats = {
        pieces: index.size,
        owners,
        placedTotal,
        validation: { count: vstats.count, avgMs: vstats.count ? vstats.total / vstats.count : 0, maxMs: vstats.max },
        eventLoopDelayMs: { p50: loop.percentile(50) / 1e6, p99: loop.percentile(99) / 1e6, max: loop.max / 1e6 },
        snapshotBytes: service.snapshotChunks().reduce((n, c) => n + JSON.stringify(c).length, 0),
      };
      if (reset) {
        loop.reset();
        vstats.count = vstats.total = vstats.max = 0;
      }
      if (benchmark) {
        // Walk a small loop around each of up to 200 pieces: worst-case-ish movement cost next to walls.
        const sample = [...index.all()].filter((p) => p.level === 0).slice(0, 200);
        let calls = 0;
        const t0 = performance.now();
        for (const p of sample) {
          for (let a = 0; a < 8; a++) {
            const from = { x: p.x + Math.cos(a) * 1.6, z: p.z + Math.sin(a) * 1.6 };
            resolveMovement(from, { x: p.x, z: p.z }, CONFIG.movement.playerRadius, collision);
            calls++;
          }
        }
        out.moveResolveUs = calls ? ((performance.now() - t0) * 1000) / calls : 0;
      }
      return out;
    },
  };
  return service;
}
