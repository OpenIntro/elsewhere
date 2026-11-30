/**
 * Brief JP (cycle 07): jumping, as pure rules shared by the server (authoritative) and the client
 * (prediction). Nothing here trusts a client: the server calls `planJump` with its own state.
 *
 *   planJump(input)          -> where a hop along `yaw` lands (a standable top, or the ground)
 *   perchMove(piece, a, b)   -> a move by someone standing on a top (stays on it, or steps down beside it)
 *   standTopOf(piece)        -> the height a piece offers to stand on (null: not standable)
 *   standTopAt(index, p)     -> the standable top a character at p stands on (perched), if any
 *
 * Rules:
 *  - A hop is up to CONFIG.jump.distance along the facing. On the ground storey it can land on the top
 *    of a player-built `standTop` piece (crate, chest, barrel, tables, desk, counters, dresser) at most
 *    CONFIG.jump.maxRise above the takeoff: the first one along the facing, from topMinDistance on,
 *    whose footprint (inset topInset) holds the landing point, not covered by a table-top piece, and
 *    reached by a straight hop that `resolveMovement` lets through in the ground world WITHOUT that
 *    piece (every other collider still counts: no crossing walls, fences, gates or the shore).
 *  - Otherwise the hop is a ground move: the same `resolveMovement` as walking (or `levelMove`, with
 *    stairs and upstairs), so it ends this side of anything a walk would stop at.
 *  - Upstairs (level >= 1) a hop is only that level move: floor edges, stairwells and ladder openings
 *    stop it like a walk. Nobody perches upstairs.
 *  - Perched, a move within the top stays on it; a move off its edge lands outside the piece's
 *    collider on walkable ground beside it, reached without crossing anything; with no such spot the
 *    character stays on the top.
 */
import { PIECES } from './building/catalog.js';
import { footprintOf, pieceColliders, pieceTop, rectContains, type PieceLike, type Rect } from './building/geometry.js';
import type { PieceIndex } from './building/pieceIndex.js';
import { walkSurfaceAt } from './building/walk.js';
import { defaultCollisionWorld, isWalkable, resolveMovement, type CollisionWorld, type DynamicColliderLayer, type LevelWorlds } from './collision.js';
import { CONFIG } from './config.js';
import { levelMove, levelSurfaceAt, onStairs, type StairsPlacement } from './levels.js';
import type { Vec2 } from './math.js';
import { groundHeight } from './world/ground.js';

const J = CONFIG.jump;
/** A table-top piece (lamp, small plant, record player) this close to a landing point covers it. */
export const JUMP_TOP_COVER = 0.25;
/** A hop "reaches" its landing when the resolved end is this close to it. */
const REACH_EPS = 1e-3;

/** The height a piece offers to stand on (its top), or null when it is not standable (Brief JP). */
export function standTopOf(p: Pick<PieceLike, 'kind' | 'level' | 'y'> & Partial<PieceLike>): number | null {
  const d = PIECES[p.kind];
  if (!d?.standTop || p.level !== 0) return null;
  return pieceTop(p as PieceLike);
}

/** Is a character at p over this standable piece's top (its centre over the footprint)? */
export function overTop(piece: PieceLike, p: Vec2): boolean {
  return standTopOf(piece) !== null && rectContains(footprintOf(piece), p, -1e-6);
}

/** The standable top a character at p stands on (its centre over the piece's footprint), if any. */
export function standTopAt<P extends PieceLike>(index: PieceIndex<P>, p: Vec2): P | null {
  if (!index.size) return null;
  let best: P | null = null;
  let bestTop = -Infinity;
  for (const q of index.query({ minX: p.x, maxX: p.x, minZ: p.z, maxZ: p.z }, 0.01)) {
    const top = standTopOf(q);
    if (top === null || top <= bestTop || !rectContains(footprintOf(q), p, -1e-6)) continue;
    best = q;
    bestTop = top;
  }
  return best;
}

/** Is the spot p on a piece's top covered by a table-top piece (a lamp, a plant, the record player)? */
export function topCovered<P extends PieceLike>(index: PieceIndex<P>, p: Vec2): boolean {
  for (const q of index.query({ minX: p.x, maxX: p.x, minZ: p.z, maxZ: p.z }, JUMP_TOP_COVER + 0.5)) {
    if (q.level !== 0 || !PIECES[q.kind].top) continue;
    if (rectContains(footprintOf(q), p, -JUMP_TOP_COVER)) return true;
  }
  return false;
}

/** Is a character at p on `level` on a flight of stairs (climbing it, or at its top end)? */
export function onFlight(stairs: readonly StairsPlacement[], p: Vec2, level: number): boolean {
  for (const s of stairs) if ((s.level === level || s.level + 1 === level) && onStairs(s, p)) return true;
  return false;
}

/**
 * The collision world minus some pieces' colliders (the top being landed on, the top jumped from).
 * Everything else — static colliders, other pieces, the ground predicate — is the world's own.
 */
export function worldWithout(world: CollisionWorld, pieces: readonly PieceLike[]): CollisionWorld {
  if (!pieces.length) return world;
  const skip = new Set<string>();
  for (const p of pieces) for (const c of pieceColliders(p)) skip.add(c.id);
  if (!skip.size) return world;
  const base = world.dynamic;
  const dynamic = Object.create(base) as DynamicColliderLayer;
  dynamic.queryInto = (p, radius, out) => {
    base.queryInto(p, radius, out);
    for (const c of out) if (skip.has(c.id)) out.delete(c);
  };
  return { ...world, dynamic };
}

/** The arc of a hop rising `dy` (landing minus takeoff): its apex above the takeoff and its airtime. */
export function jumpArc(dy: number): { apex: number; durationMs: number } {
  const apex = Math.max(J.minApex, dy + J.apexClearance);
  const top = J.maxRise + J.apexClearance;
  const k = Math.min(1, Math.max(0, (apex - J.minApex) / (top - J.minApex)));
  return { apex, durationMs: Math.round(J.minDurationMs + (J.maxDurationMs - J.minDurationMs) * k) };
}

/**
 * Height along an arc at u (0 = takeoff, 1 = landing) from y0 to y1, peaking `apex` above y0 (a
 * parabola; needs apex > y1 - y0, which `jumpArc` guarantees).
 */
export function jumpArcY(u: number, y0: number, y1: number, apex: number): number {
  const t = Math.min(1, Math.max(0, u));
  const dy = y1 - y0;
  const h = Math.max(apex, dy + 1e-3, 1e-3);
  const a = 2 * h + 2 * Math.sqrt(h * (h - dy));
  const b = dy - a;
  return y0 + a * t + b * t * t;
}

/** Where the feet are at p before a jump: a top when perched, else the floor / ground there. */
export function jumpTakeoffHeight<P extends PieceLike>(index: PieceIndex<P>, p: Vec2, level: number, perchedOn?: P | null, stairs: readonly StairsPlacement[] = []): number {
  const top = perchedOn ? standTopOf(perchedOn) : null;
  if (top !== null) return top;
  if (level >= 1) return levelSurfaceAt(index, p, level, stairs) ?? groundHeight(p.x, p.z);
  const g = groundHeight(p.x, p.z);
  const s = index.size ? walkSurfaceAt(index, p) : null;
  return s !== null && s > g ? s : g;
}

export interface JumpInput<P extends PieceLike> {
  index: PieceIndex<P>;
  from: Vec2;
  level: number;
  /** Facing (radians, the `rot` convention: forward = (sin yaw, cos yaw)). */
  yaw: number;
  /** The top the jumper stands on (perched), if any. */
  perchedOn?: P | null;
  /** The longest hop allowed (default CONFIG.jump.distance; the server passes its move budget too). */
  maxDist?: number;
  /** The ground collision world (default: the process-wide one). */
  world?: CollisionWorld;
  /** With stairs or upstairs: the level worlds and flights (hops then resolve as `levelMove`). */
  upper?: { worlds: LevelWorlds; stairs: readonly StairsPlacement[] } | null;
  radius?: number;
}

export interface JumpPlan<P extends PieceLike = PieceLike> {
  /** `top`: standing on a piece's top afterwards (perched); `ground`: on the floor / ground. */
  kind: 'top' | 'ground';
  at: Vec2;
  level: number;
  /** The piece stood on (kind `top`). */
  piece: P | null;
  /** Height of the feet at the takeoff and at the landing (the top, or the floor / ground). */
  fromY: number;
  toY: number;
  /** Horizontal distance travelled (it consumes the move budget). */
  dist: number;
  apex: number;
  durationMs: number;
}

/** Plan a jump (the server's rule; the client predicts with the same call on the same pieces). */
export function planJump<P extends PieceLike>(input: JumpInput<P>): JumpPlan<P> {
  const { index, from, level } = input;
  const r = input.radius ?? CONFIG.movement.playerRadius;
  const world = input.world ?? defaultCollisionWorld();
  const perched = level === 0 ? (input.perchedOn ?? null) : null;
  const stairs = input.upper?.stairs ?? [];
  const maxDist = Math.max(0, Math.min(J.distance, Number.isFinite(input.maxDist) ? input.maxDist! : J.distance));
  const yaw = Number.isFinite(input.yaw) ? input.yaw : 0;
  const ux = Math.sin(yaw);
  const uz = Math.cos(yaw);
  const fromY = jumpTakeoffHeight(index, from, level, perched, stairs);
  const plan = (kind: 'top' | 'ground', at: Vec2, lv: number, piece: P | null, toY: number): JumpPlan<P> => {
    const { apex, durationMs } = jumpArc(toY - fromY);
    return { kind, at, level: lv, piece, fromY, toY, dist: Math.hypot(at.x - from.x, at.z - from.z), apex, durationMs };
  };

  // Onto a top (ground storey only): the first standable one along the facing.
  if (level === 0 && index.size && maxDist >= J.topMinDistance) {
    const n = Math.floor((maxDist - J.topMinDistance) / J.topStep + 1e-9);
    for (let i = 0; i <= n; i++) {
      const s = J.topMinDistance + i * J.topStep;
      const q = { x: from.x + ux * s, z: from.z + uz * s };
      for (const c of index.query({ minX: q.x, maxX: q.x, minZ: q.z, maxZ: q.z }, 0.01)) {
        if (perched && c.id === perched.id) continue;
        const top = standTopOf(c);
        if (top === null || top - fromY > J.maxRise + 1e-9) continue;
        if (!rectContains(footprintOf(c), q, J.topInset)) continue;
        if (topCovered(index, q)) continue;
        const clear = worldWithout(world, perched ? [c, perched] : [c]);
        const via = resolveMovement(from, q, r, clear);
        if (Math.hypot(via.x - q.x, via.z - q.z) > REACH_EPS) continue;
        return plan('top', q, 0, c, top);
      }
    }
  }

  const target = { x: from.x + ux * maxDist, z: from.z + uz * maxDist };
  if (perched) {
    // Off a top: the hop is a perched move (it stays on the top, or lands beside it on the ground).
    const m = perchMove(perched, from, target, world, r);
    if (m.perched) return plan('top', m.at, 0, perched, standTopOf(perched)!);
    return plan('ground', m.at, 0, null, jumpTakeoffHeight(index, m.at, 0, null, stairs));
  }
  if (input.upper) {
    const m = levelMove(input.upper.worlds, stairs, level, from, target, r, world);
    return plan('ground', m.at, m.level, null, jumpTakeoffHeight(index, m.at, m.level, null, stairs));
  }
  if (level !== 0) return plan('ground', { x: from.x, z: from.z }, level, null, fromY);
  const at = resolveMovement(from, target, r, world);
  return plan('ground', at, 0, null, jumpTakeoffHeight(index, at, 0, null, stairs));
}

function clampInto(r: Rect, p: Vec2, inset: number): Vec2 {
  const cx = (r.minX + r.maxX) / 2;
  const cz = (r.minZ + r.maxZ) / 2;
  const x = r.maxX - r.minX > 2 * inset ? Math.min(r.maxX - inset, Math.max(r.minX + inset, p.x)) : cx;
  const z = r.maxZ - r.minZ > 2 * inset ? Math.min(r.maxZ - inset, Math.max(r.minZ + inset, p.z)) : cz;
  return { x, z };
}

/**
 * A move by someone standing on `piece`'s top (perched). It resolves in the ground world without the
 * piece (other colliders still count). Ending over the top (its footprint inset by topInset): still
 * perched there. Off the edge: the first spot along the move, from where it left the top, that is
 * walkable ground outside the piece's collider and is reached without crossing anything; with none,
 * the character stays on the top (the nearest point on it).
 */
export function perchMove(piece: PieceLike, from: Vec2, to: Vec2, world: CollisionWorld = defaultCollisionWorld(), radius: number = CONFIG.movement.playerRadius): { at: Vec2; perched: boolean } {
  const fp = footprintOf(piece);
  const without = worldWithout(world, [piece]);
  const g = resolveMovement(from, to, radius, without);
  if (rectContains(fp, g, J.topInset)) return { at: g, perched: true };
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const len = Math.hypot(dx, dz);
  if (len > 1e-6) {
    const ux = dx / len;
    const uz = dz / len;
    for (let k = 0; k <= radius + 0.6 + 1e-9; k += 0.05) {
      const q = { x: g.x + ux * k, z: g.z + uz * k };
      if (!isWalkable(q, radius, world)) continue;
      const via = resolveMovement(from, q, radius, without);
      if (Math.hypot(via.x - q.x, via.z - q.z) <= REACH_EPS) return { at: q, perched: false };
    }
  }
  return { at: clampInto(fp, g, J.topInset), perched: true };
}
