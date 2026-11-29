/**
 * Brief SE (cycle 06): the stairs engine, stage 1 — pure, level-aware movement data.
 *
 * Level 0 is the ground: the static island plus ground-level pieces (collision.ts, unchanged).
 * Level L >= 1 is the storey on top of level L-1's walls. Its walkable area is the union of the
 * floor tiles at that level and the stairs arriving at it; its colliders are the solid pieces at
 * that level plus walls along every floor edge nothing continues past (upper-floor edges act as
 * walls) and rails along the stairwell. This module builds a CollisionWorld per level from the
 * piece index, so the same `resolveMovement` algorithm runs upstairs (see collision.ts
 * `resolveMovementUpper`).
 *
 * There is no `stairs` catalog piece yet: stairs are passed in as data (`StairsPlacement[]`).
 * Stage 2 adds the piece and `stairsOf(index)`; the server's list is empty in production, so with
 * `BUILD_UPSTAIRS` on or off nobody reaches level 1 this cycle. `pieceColliders` stays level-0
 * only; upper-level colliders are derived here from `PIECES[kind].colliders`.
 */
// Brief ST: the rulebook's submodules directly (not the barrel), so building/stairs.ts may use this module.
import { PIECES } from './building/catalog.js';
import { footprintOf, pieceTop, yawOfRot, type PieceLike, type Rect } from './building/geometry.js';
import type { PieceIndex } from './building/pieceIndex.js';
import { createCollisionWorld, defaultCollisionWorld, isWalkable, isWalkableUpper, resolveMovement, resolveMovementUpper, type CollisionWorld, type LevelWorlds } from './collision.js';
import { CONFIG } from './config.js';
import { rotateOffset, type Vec2 } from './math.js';
import type { BoxCollider } from './world/colliders.js';

/** Stairs footprint: 2 m wide (local X) and 3 m long along the run (local Z). */
export const STAIRS_WIDTH = 2;
export const STAIRS_LENGTH = 3;
/** Edge walls and stair rails: thickness (their inner face lies on the edge). */
export const LEVEL_EDGE_THICKNESS = 0.1;
/** How finely floor edges are tested for a neighbouring floor. */
const EDGE_STEP = 0.25;
/** Piece query margin around a move: neighbours whose edges matter (a floor tile is 2 m). */
const NEAR_MARGIN = 2.5;

/**
 * A flight of stairs, as data (stage 1). The run climbs one storey along local +Z: the bottom end
 * (local z = -1.5) stands on `level`, the top end (local z = +1.5) arrives at `level + 1`.
 */
export interface StairsPlacement {
  id: string;
  x: number;
  z: number;
  /** Quarter turns, as pieces (yawOfRot). */
  rot: number;
  /** The level the bottom of the run stands on. */
  level: number;
  /** Walk-surface height at the bottom of the run; the top is one storey higher. */
  y: number;
  /**
   * Brief ST (optional): how far the run climbs (default one storey). A built flight's rise reaches
   * its landing's top exactly (shared/src/building/stairs.ts `stairsOf`).
   */
  rise?: number;
  /**
   * Brief ST (optional): distance from the run's centre line to the inner face of its side rails.
   * Absent (stage 1 data): the rails stand just outside the footprint. A built flight's rails stand
   * inside it (`STAIRS_RAIL_INNER`), as its ground colliders do.
   */
  rail?: number;
}

/** Brief ST: a built flight's side rails, inner face from the centre line and thickness (match the catalog's colliders). */
export const STAIRS_RAIL_INNER = 0.88;
export const STAIRS_RAIL_THICKNESS = 0.12;

/** World -> stairs-local (inverse of rotateOffset). */
function toLocal(s: StairsPlacement, p: Vec2): Vec2 {
  const yaw = yawOfRot(s.rot);
  const c = Math.cos(yaw);
  const n = Math.sin(yaw);
  const wx = p.x - s.x;
  const wz = p.z - s.z;
  return { x: wx * c - wz * n, z: wx * n + wz * c };
}

/** Axis-aligned footprint of a flight of stairs. */
export function stairsFootprint(s: StairsPlacement): Rect {
  const odd = (((s.rot % 4) + 4) % 4) % 2 === 1;
  const hw = (odd ? STAIRS_LENGTH : STAIRS_WIDTH) / 2;
  const hd = (odd ? STAIRS_WIDTH : STAIRS_LENGTH) / 2;
  return { minX: s.x - hw, maxX: s.x + hw, minZ: s.z - hd, maxZ: s.z + hd };
}

/** Brief ST: is p on the flight's footprint (its edges included)? */
export function onStairs(s: StairsPlacement, p: Vec2): boolean {
  const l = toLocal(s, p);
  return Math.abs(l.x) <= STAIRS_WIDTH / 2 + 1e-9 && Math.abs(l.z) <= STAIRS_LENGTH / 2 + 1e-9;
}

/** Surface height on a flight of stairs at p (linear along the run). */
export function stairsHeightAt(s: StairsPlacement, p: Vec2): number {
  const t = Math.min(1, Math.max(0, (toLocal(s, p).z + STAIRS_LENGTH / 2) / STAIRS_LENGTH));
  return s.y + t * (s.rise ?? CONFIG.building.storeyHeight);
}

const rectHas = (r: Rect, p: Vec2, eps = 1e-6) => p.x >= r.minX - eps && p.x <= r.maxX + eps && p.z >= r.minZ - eps && p.z <= r.maxZ + eps;

/**
 * Height of the walk surface at p on `level`, or null when there is none (off the floor).
 * Level >= 1: the floor tiles at that level (their top, `pieceTop`) and any stairs arriving at or
 * leaving from it. Level 0: only stairs standing on the ground (the ground itself and ground-level
 * floors are `groundHeight` / `walkSurfaceAt`, unchanged).
 */
export function levelSurfaceAt<P extends PieceLike>(index: PieceIndex<P>, p: Vec2, level: number, stairs: readonly StairsPlacement[] = []): number | null {
  let top: number | null = null;
  if (level >= 1) {
    for (const q of index.query({ minX: p.x, maxX: p.x, minZ: p.z, maxZ: p.z }, 0.01)) {
      if (q.level !== level || q.kind !== 'floor' || !rectHas(footprintOf(q), p)) continue;
      const h = pieceTop(q);
      if (top === null || h > top) top = h;
    }
  }
  for (const s of stairs) {
    if ((s.level !== level && s.level + 1 !== level) || !onStairs(s, p)) continue;
    const h = stairsHeightAt(s, p);
    if (top === null || h > top) top = h;
  }
  return top;
}

/** Floor tiles and stairs that make up `level`'s walkable area near `near` (or everywhere). */
function walkableRects<P extends PieceLike>(index: PieceIndex<P>, level: number, stairs: readonly StairsPlacement[], near?: Rect): { floors: Rect[]; flights: StairsPlacement[] } {
  const floors: Rect[] = [];
  const pieces = near ? index.query(near, NEAR_MARGIN) : [...index.all()];
  for (const q of pieces) if (q.level === level && q.kind === 'floor') floors.push(footprintOf(q));
  const flights = stairs.filter((s) => (s.level === level || s.level + 1 === level) && (!near || overlaps(stairsFootprint(s), near, NEAR_MARGIN)));
  return { floors, flights };
}

const overlaps = (a: Rect, b: Rect, m = 0) => a.minX < b.maxX + m && b.minX - m < a.maxX && a.minZ < b.maxZ + m && b.minZ - m < a.maxZ;

/** A wall box along [a, b] (axis-aligned), its inner face on the line, standing out towards `out`. */
function edgeBox(id: string, a: Vec2, b: Vec2, out: Vec2): BoxCollider {
  const t = LEVEL_EDGE_THICKNESS;
  const horizontal = a.z === b.z;
  const len = horizontal ? Math.abs(b.x - a.x) : Math.abs(b.z - a.z);
  return {
    id,
    shape: 'box',
    source: 'structure',
    x: (a.x + b.x) / 2 + out.x * (t / 2),
    z: (a.z + b.z) / 2 + out.z * (t / 2),
    halfWidth: horizontal ? len / 2 : t / 2,
    halfDepth: horizontal ? t / 2 : len / 2,
    yaw: 0,
  };
}

/** Walls along the parts of a rect's sides where nothing walkable continues (`covered`). */
function openEdges(id: string, r: Rect, covered: (p: Vec2) => boolean, sides: readonly ('n' | 's' | 'w' | 'e')[], out: BoxCollider[]): void {
  const probe = LEVEL_EDGE_THICKNESS / 2;
  const side = (s: 'n' | 's' | 'w' | 'e') => {
    // n = +Z side, s = -Z side, e = +X side, w = -X side.
    const horizontal = s === 'n' || s === 's';
    const fixed = s === 'n' ? r.maxZ : s === 's' ? r.minZ : s === 'e' ? r.maxX : r.minX;
    const dir = s === 'n' || s === 'e' ? 1 : -1;
    const lo = horizontal ? r.minX : r.minZ;
    const hi = horizontal ? r.maxX : r.maxZ;
    const at = (u: number): Vec2 => (horizontal ? { x: u, z: fixed } : { x: fixed, z: u });
    const outward: Vec2 = horizontal ? { x: 0, z: dir } : { x: dir, z: 0 };
    let runStart: number | null = null;
    const n = Math.max(1, Math.round((hi - lo) / EDGE_STEP));
    for (let i = 0; i <= n; i++) {
      const u0 = lo + ((hi - lo) * i) / n;
      const u1 = lo + ((hi - lo) * (i + 1)) / n;
      const open = i < n && !covered(horizontal ? { x: (u0 + u1) / 2, z: fixed + dir * probe } : { x: fixed + dir * probe, z: (u0 + u1) / 2 });
      if (open && runStart === null) runStart = u0;
      if (!open && runStart !== null) {
        out.push(edgeBox(`${id}_${s}${out.length}`, at(runStart), at(u0), outward));
        runStart = null;
      }
    }
  };
  for (const s of sides) side(s);
}

/** The stairs-local side names of a flight, as world sides of its footprint: [left, right, bottom, top]. */
function stairsSides(s: StairsPlacement): ['n' | 's' | 'w' | 'e', 'n' | 's' | 'w' | 'e', 'n' | 's' | 'w' | 'e', 'n' | 's' | 'w' | 'e'] {
  // Local +Z (the top) maps to forward(yaw) = rotateOffset({0,1}).
  const f = rotateOffset({ x: 0, z: 1 }, yawOfRot(s.rot));
  const name = (v: Vec2) => (Math.abs(v.z) > Math.abs(v.x) ? (v.z > 0 ? 'n' : 's') : v.x > 0 ? 'e' : 'w');
  const top = name(f);
  const bottom = name({ x: -f.x, z: -f.z });
  const sideA = name({ x: f.z, z: -f.x });
  const sideB = name({ x: -f.z, z: f.x });
  return [sideA, sideB, bottom, top];
}

/**
 * Colliders of `level` (>= 1), optionally only near a rect: the solid pieces at that level (from
 * `PIECES[kind].colliders`, as `pieceColliders` derives them at ground level), walls along every
 * floor edge with no floor or stairs past it, and rails along the sides and bottom of each flight
 * of stairs that arrives at this level (its top end stays open onto the landing).
 */
export function levelColliders<P extends PieceLike>(index: PieceIndex<P>, level: number, stairs: readonly StairsPlacement[] = [], near?: Rect): BoxCollider[] {
  const out: BoxCollider[] = [];
  if (level < 1) return out;
  const pieces = near ? index.query(near, NEAR_MARGIN) : [...index.all()];
  for (const p of pieces) {
    const d = PIECES[p.kind];
    if (!d.solid || p.level !== level) continue;
    const yaw = yawOfRot(p.rot);
    const boxes = d.colliders ?? [{ x: 0, z: 0, hw: d.w / 2, hd: d.d / 2 }];
    boxes.forEach((b, i) => {
      const o = rotateOffset({ x: b.x, z: b.z }, yaw);
      out.push({ id: `bpl${level}_${p.id}_${i}`, shape: 'box', source: 'structure', x: p.x + o.x, z: p.z + o.z, halfWidth: b.hw, halfDepth: b.hd, yaw });
    });
  }
  const { floors, flights } = walkableRects(index, level, stairs, near);
  const arriving = flights.filter((s) => s.level + 1 === level).map((s) => ({ s, r: stairsFootprint(s) }));
  const leaving = flights.filter((s) => s.level === level).map(stairsFootprint);
  // A floor edge is open where a floor, a flight leaving upwards, or a stairwell continues (the
  // stairwell's own rails close its sides and bottom).
  // (Brief ST: floors by a point query of the index — the same floors as a scan, without the scan.)
  const floorAt = (p: Vec2) => index.query({ minX: p.x, maxX: p.x, minZ: p.z, maxZ: p.z }, 0.01).some((q) => q.level === level && q.kind === 'floor' && rectHas(footprintOf(q), p));
  const landing = (p: Vec2) => floorAt(p) || leaving.some((r) => rectHas(r, p));
  const covered = (p: Vec2) => landing(p) || arriving.some((a) => rectHas(a.r, p));
  for (const [i, r] of floors.entries()) openEdges(`lvl${level}_f${i}`, r, covered, ['n', 's', 'w', 'e'], out);
  for (const { s, r } of arriving) {
    const [a, b, bottom, top] = stairsSides(s);
    if (s.rail === undefined) openEdges(`lvl${level}_s${s.id}`, r, () => false, [a, b, bottom], out);
    else {
      // Brief ST: a built flight's own rails (inside its footprint, as on the ground) and a wall across its bottom.
      out.push(...railBoxes(s, `lvl${level}_r${s.id}`));
      openEdges(`lvl${level}_s${s.id}`, r, () => false, [bottom], out);
    }
    // Top end: open where a landing continues, walled where it does not.
    openEdges(`lvl${level}_t${s.id}`, r, landing, [top], out);
  }
  return out;
}

/**
 * A collision world for `level` (>= 1) near `near`: its colliders, and ground = "on this level's
 * floor or stairs". Built per query from the piece index (nothing is cached in stage 1).
 */
export function levelWorld<P extends PieceLike>(index: PieceIndex<P>, level: number, stairs: readonly StairsPlacement[] = [], near?: Rect): CollisionWorld | null {
  if (!(level >= 1)) return null;
  return createCollisionWorld(levelColliders(index, level, stairs, near), (p) => levelSurfaceAt(index, p, level, stairs) !== null);
}

/** A `CollisionWorld.levels` provider over a piece index and a stairs list. */
export function levelWorlds<P extends PieceLike>(index: PieceIndex<P>, stairs: readonly StairsPlacement[] = []): LevelWorlds {
  return (level, near) => levelWorld(index, level, stairs, near);
}

/**
 * The level after a move from `from` to `to` on `level`. It changes only when the move crosses the
 * top end of a flight along its run: outwards from the stairs (climbing) on the flight's own level
 * goes up one; inwards onto the stairs from the landing goes down one. Crossing a side or the bottom
 * end, or a move on any other level, keeps the level.
 */
export function stairsTransition(stairs: readonly StairsPlacement[], from: Vec2, to: Vec2, level: number): number {
  const top = STAIRS_LENGTH / 2;
  const half = STAIRS_WIDTH / 2;
  for (const s of stairs) {
    if (s.level !== level && s.level + 1 !== level) continue;
    const a = toLocal(s, from);
    const b = toLocal(s, to);
    const up = s.level === level && a.z <= top && b.z > top;
    const down = s.level + 1 === level && a.z > top && b.z <= top;
    if (!up && !down) continue;
    const k = (top - a.z) / (b.z - a.z);
    const x = a.x + (b.x - a.x) * k;
    if (Math.abs(x) > half) continue;
    return up ? level + 1 : level - 1;
  }
  return level;
}

/** The rect around a move, padded by the body radius (the `near` of a level query). */
export function moveBounds(from: Vec2, to: Vec2, radius: number): Rect {
  return { minX: Math.min(from.x, to.x) - radius, maxX: Math.max(from.x, to.x) + radius, minZ: Math.min(from.z, to.z) - radius, maxZ: Math.max(from.z, to.z) + radius };
}


// ---------------------------------------------------------------------------
// Brief ST (stairs stage 2a): moving on a flight, cached level worlds
// ---------------------------------------------------------------------------

/** The side rails of a flight as oriented boxes (`rail` inside the footprint, else just outside it). */
export function railBoxes(s: StairsPlacement, id = `rail_${s.id}`): BoxCollider[] {
  const inner = s.rail ?? STAIRS_WIDTH / 2;
  const t = s.rail === undefined ? LEVEL_EDGE_THICKNESS : STAIRS_RAIL_THICKNESS;
  const yaw = yawOfRot(s.rot);
  return [-1, 1].map((side, i) => {
    const o = rotateOffset({ x: side * (inner + t / 2), z: 0 }, yaw);
    return { id: `${id}_${i}`, shape: 'box' as const, source: 'structure' as const, x: s.x + o.x, z: s.z + o.z, halfWidth: t / 2, halfDepth: STAIRS_LENGTH / 2, yaw };
  });
}

/** -1 beyond the bottom end, +1 beyond the top end (within the run's width), 0 otherwise. */
function beyondEnd(s: StairsPlacement, p: Vec2): -1 | 0 | 1 {
  const l = toLocal(s, p);
  if (Math.abs(l.x) > STAIRS_WIDTH / 2 + 1e-9) return 0;
  return l.z > STAIRS_LENGTH / 2 ? 1 : l.z < -STAIRS_LENGTH / 2 ? -1 : 0;
}

/** The flight a character at p on `level` is climbing (its bottom stands on that level), if any. */
export function flightAt(stairs: readonly StairsPlacement[], p: Vec2, level: number): StairsPlacement | undefined {
  for (const s of stairs) if (s.level === level && onStairs(s, p)) return s;
  return undefined;
}

const railWorlds = new WeakMap<StairsPlacement, CollisionWorld>();
/** A flight on its own: its rails, and only its footprint to stand on. */
function flightOnly(s: StairsPlacement): CollisionWorld {
  let w = railWorlds.get(s);
  if (!w) railWorlds.set(s, (w = createCollisionWorld(railBoxes(s), (p) => onStairs(s, p))));
  return w;
}

/**
 * Brief ST: a move by a character on a flight (its `from` on the footprint, on the flight's own
 * level). The ground's colliders of the flight itself (the space under it) do not apply to the
 * climber: the move runs between the rails, and may leave over the top end (onto the landing, the
 * level above) or the bottom end (back onto the flight's level), each only where the character
 * can stand. Otherwise it stays on the flight.
 */
function flightMove(s: StairsPlacement, worlds: LevelWorlds, from: Vec2, to: Vec2, radius: number, ground?: CollisionWorld): Vec2 {
  const near = moveBounds(from, to, radius);
  const up = worlds(s.level + 1, near);
  const down = s.level === 0 ? null : worlds(s.level, near);
  const g = ground ?? defaultCollisionWorld();
  const surface = (p: Vec2) => {
    if (onStairs(s, p)) return true;
    const b = beyondEnd(s, p);
    if (b === 1) return !!up && up.groundWalkable(p);
    if (b === -1) return s.level === 0 ? g.groundWalkable(p) : !!down && down.groundWalkable(p);
    return false;
  };
  const at = resolveMovement(from, to, radius, createCollisionWorld(flightOnly(s).colliders, surface));
  if (onStairs(s, at)) return at;
  const b = beyondEnd(s, at);
  const ok = b === 1 ? isWalkableUpper(at, radius, up) : b === -1 ? (s.level === 0 ? isWalkable(at, radius, g) : isWalkableUpper(at, radius, down)) : false;
  return ok ? at : resolveMovement(from, to, radius, flightOnly(s));
}

/** Brief ST: can a character of `radius` stand at p on `level` (on a flight there: between its rails)? */
export function standsOnLevel(worlds: LevelWorlds, stairs: readonly StairsPlacement[], level: number, p: Vec2, radius: number, ground?: CollisionWorld): boolean {
  const f = flightAt(stairs, p, level);
  if (f) return isWalkable(p, radius, flightOnly(f));
  if (level === 0) return isWalkable(p, radius, ground);
  return isWalkableUpper(p, radius, worlds(level, moveBounds(p, p, radius)));
}

/**
 * Brief ST: one move with levels — the server's `upstairsMove` and the client's prediction both run
 * exactly this. On a flight: `flightMove`. Else level 0: `resolveMovement` on the ground world,
 * unchanged; level >= 1: that level's world. The level then changes only through `stairsTransition`,
 * and only where the character can stand on the new level.
 */
export function levelMove(worlds: LevelWorlds, stairs: readonly StairsPlacement[], level: number, from: Vec2, to: Vec2, radius: number, ground?: CollisionWorld): { at: Vec2; level: number } {
  const f = stairs.length ? flightAt(stairs, from, level) : undefined;
  const at = f ? flightMove(f, worlds, from, to, radius, ground) : level === 0 ? resolveMovement(from, to, radius, ground) : resolveMovementUpper(from, to, radius, worlds(level, moveBounds(from, to, radius)));
  let next = stairs.length ? stairsTransition(stairs, from, at, level) : level;
  if (next !== level && !standsOnLevel(worlds, stairs, next, at, radius, ground)) next = level;
  return { at, level: next };
}

interface LevelCache {
  stairs: readonly StairsPlacement[];
  size: number;
  worlds: Map<number, CollisionWorld | null>;
}
const levelCache = new WeakMap<object, LevelCache>();

/**
 * Brief ST: `levelWorlds` memoised: one whole-level world per level, kept until the stairs list
 * changes (callers rebuild it from the index on every piece change), the index's size changes, or
 * `invalidateLevelWorlds` is called. The same colliders and surface as the per-query worlds.
 */
export function cachedLevelWorlds<P extends PieceLike>(index: PieceIndex<P>, stairs: readonly StairsPlacement[] = []): LevelWorlds {
  return (level) => {
    if (!(level >= 1)) return null;
    let e = levelCache.get(index);
    if (!e || e.stairs !== stairs || e.size !== index.size) levelCache.set(index, (e = { stairs, size: index.size, worlds: new Map() }));
    let w = e.worlds.get(level);
    if (w === undefined) e.worlds.set(level, (w = levelWorld(index, level, stairs)));
    return w;
  };
}

/** Brief ST: drop the cached level worlds of an index (call on every piece change). */
export function invalidateLevelWorlds(index: object): void {
  levelCache.delete(index);
}

// ---------------------------------------------------------------------------
// Brief LD (cycle 07): the loft ladder, as data
// ---------------------------------------------------------------------------

/** A loft ladder's footprint: 1 m wide (local X) and 0.4 m deep (local Z); its back (local -Z) is against a wall. */
export const LADDER_WIDTH = 1;
export const LADDER_DEPTH = 0.4;
/** How far a ladder's spots lie into their clear metre (in front of the ladder, onto the landing). */
export const LADDER_SPOT_IN = 0.6;
/** The line a climber's body follows up and down the rungs (ladder-local z, just in front of them). */
export const LADDER_CLIMB_LINE = LADDER_DEPTH / 2 + 0.25;
/** How long a climb takes (the server moves you at once; both clients draw this tween). */
export const LADDER_CLIMB_MS = 600;

/**
 * A loft ladder, as data. It stands on `level` against a wall (its back, local -Z) under a gap in the
 * floor of `level + 1`; you stand in front of it (local +Z) to climb. `landing` is the ladder-local z
 * where the landing (the first floor of `level + 1` in front of the gap) begins, or null when there is
 * none (a ladder whose landing went: it leads nowhere).
 */
export interface LadderPlacement {
  id: string;
  x: number;
  z: number;
  /** Quarter turns, as pieces (yawOfRot). */
  rot: number;
  /** The level its foot stands on (its top reaches `level + 1`). */
  level: number;
  /** Height of its foot. */
  y: number;
  landing: number | null;
}

/** World point of a ladder-local point. */
export function ladderPoint(l: Pick<LadderPlacement, 'x' | 'z' | 'rot'>, lx: number, lz: number): Vec2 {
  const o = rotateOffset({ x: lx, z: lz }, yawOfRot(l.rot));
  return { x: l.x + o.x, z: l.z + o.z };
}

/**
 * Brief LD: a ladder's two spots — `bottom` on its level (the middle of the clear metre in front of it)
 * and `top` on `level + 1` (the middle of the landing's first metre; null without a landing).
 */
export function ladderSpots(l: LadderPlacement): { bottom: Vec2; top: Vec2 | null } {
  return { bottom: ladderPoint(l, 0, LADDER_DEPTH / 2 + LADDER_SPOT_IN), top: l.landing === null ? null : ladderPoint(l, 0, l.landing + LADDER_SPOT_IN) };
}

/**
 * Brief LD: where a climber is drawn `u` (0..1) of the way through a climb (both clients). Up: from the
 * bottom spot to the rungs at the foot's height, straight up them to the top's height, then over onto
 * the landing; down: the same path backwards. Vertical first, then horizontal: the body never passes
 * through a floor slab (the rungs stand under the gap, the landing is walked onto at its own height).
 */
export function ladderClimbPose(l: LadderPlacement, up: boolean, y0: number, y1: number, u: number): { x: number; y: number; z: number } {
  const s = ladderSpots(l);
  const top = s.top ?? ladderPoint(l, 0, LADDER_CLIMB_LINE);
  const foot = ladderPoint(l, 0, LADDER_CLIMB_LINE);
  const pts = [
    { x: s.bottom.x, y: y0, z: s.bottom.z },
    { x: foot.x, y: y0, z: foot.z },
    { x: foot.x, y: y1, z: foot.z },
    { x: top.x, y: y1, z: top.z },
  ];
  if (!up) pts.reverse();
  const lens = [1, 2, 3].map((i) => Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y, pts[i]!.z - pts[i - 1]!.z));
  const total = lens[0]! + lens[1]! + lens[2]!;
  let d = Math.min(1, Math.max(0, u)) * total;
  for (let i = 0; i < 3; i++) {
    const len = lens[i]!;
    if (d <= len || i === 2) {
      const k = len > 0 ? Math.min(1, d / len) : 1;
      const a = pts[i]!;
      const b = pts[i + 1]!;
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k };
    }
    d -= len;
  }
  return pts[3]!;
}
