/**
 * Building on slopes: level foundations and door stairs.
 * Part of the building rulebook; import it through the barrel `../building.js`, never directly.
 */
import { CONFIG } from '../config.js';
import type { Vec2 } from '../math.js';
import { terrainHeight } from '../world/terrain.js';
import { type PieceKind, PIECES } from './catalog.js';
import { type PieceLike, type Rect, yawOfRot, WALL_HALF, footprintOf, rectsOverlap, expand, rectContains, footprintSamples } from './geometry.js';
import type { PieceIndex } from './pieceIndex.js';

// ---------------------------------------------------------------------------
// Building on slopes: level foundations
// ---------------------------------------------------------------------------

/** Ground-storey pieces that stand level on a stone foundation on sloping ground. */
export const FOUNDATION_KINDS: ReadonlySet<PieceKind> = new Set<PieceKind>(['floor', 'wall', 'wall_window', 'doorway', 'half_wall', 'pillar']);
/** House pieces whose first piece looks ahead for the rest of the house (a lone half wall does not). */
const LOOKAHEAD_KINDS: ReadonlySet<PieceKind> = new Set<PieceKind>(['floor', 'wall', 'wall_window', 'doorway', 'pillar']);

/** Lowest and highest terrain under a footprint (0.25 m samples). */
export function groundRange(fp: Rect): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const s of footprintSamples(fp, 0.25)) {
    const h = terrainHeight(s.x, s.z);
    min = Math.min(min, h);
    max = Math.max(max, h);
  }
  return { min, max };
}

export type FoundationResult = { ok: true; base: number; prop: number } | { ok: false; reason: 'too_steep' | 'ground_high'; label?: string };

/**
 * The level a ground-storey house piece stands at (its `y`), and how high its foundation is.
 *  - It touches a house of yours (one of your ground-storey house pieces): exactly that house's
 *    level, so walls, floors and doorways line up and roofs and upper storeys sit true. The ground
 *    may rise up to `groundTolerance` above it (hidden under the boards). Where it rises more, a
 *    piece on gentle ground (the old rule's limit) stands on its own ground as it always did; on
 *    steeper ground it is refused ("start from the uphill side").
 *  - Else, a piece of yours within HOUSE_LINK m whose level fits here (the far wall of a house built
 *    walls first): that level.
 *  - Else it starts a house: on sloping ground (`lookaheadFromRise` or more under it) the highest
 *    ground within `lookahead` m around it (a half wall: under it), so the rest of a small house fits
 *    under the same level — but never more than `maxProp` above the lowest ground under it, never
 *    below the highest. On flat ground (and within `flatEpsilon`) the plain old answer (the highest
 *    ground under it) stands.
 *  - The foundation (level − lowest ground under it) may be at most `maxProp`.
 */
export function foundationBase<P extends PieceLike>(index: PieceIndex<P>, ownerId: string, kind: PieceKind, fp: Rect, exclude?: string): FoundationResult {
  const P = CONFIG.building.prop;
  const { min, max } = groundRange(fp);
  const fits = (b: number) => max <= b + P.groundTolerance + 1e-6 && b - min <= P.maxProp + 1e-6;
  let touching = -Infinity;
  let nearest: { d: number; y: number } | null = null;
  for (const q of index.query(fp, HOUSE_LINK)) {
    if (q.id === exclude || q.level !== 0 || q.ownerId !== ownerId || !FOUNDATION_KINDS.has(q.kind)) continue;
    const qf = footprintOf(q);
    if (rectsOverlap(expand(fp, 0.25), qf, 0)) touching = Math.max(touching, q.y);
    else {
      const d = rectGap(fp, qf);
      if (d <= HOUSE_LINK && fits(q.y) && (!nearest || d < nearest.d)) nearest = { d, y: q.y };
    }
  }
  let base = max;
  if (Number.isFinite(touching)) {
    // Part of a house of yours: its level, exactly — unless the ground here rises above it. Then a piece the
    // old rule took (gentle ground, at most maxSlope under it) stands on its own ground as before; only
    // where the old rule refused anyway is it refused, saying what to do.
    if (max > touching + P.groundTolerance + 1e-6) {
      if (max - min > CONFIG.building.maxSlope + 1e-6) return { ok: false, reason: 'ground_high' };
      base = max;
    } else base = touching;
  } else if (nearest) {
    // The other side of a house being built (walls first): the same level, when it fits here.
    base = nearest.y;
  } else if (LOOKAHEAD_KINDS.has(kind) && max - min >= P.lookaheadFromRise) {
    // Level with the highest ground around (so the rest of a small house fits under it), within this piece's own limit.
    const look = groundRange(expand(fp, P.lookahead)).max;
    if (look - max > P.flatEpsilon) base = Math.max(max, Math.min(look, min + P.maxProp));
  }
  const prop = base - min;
  if (prop > P.maxProp + 1e-6) return { ok: false, reason: 'too_steep', label: prop.toFixed(1) };
  return { ok: true, base, prop };
}
/** Pieces of yours within this gap (metres) of a new ground piece belong to the same house when its level fits. */
const HOUSE_LINK = 4.5;
function rectGap(a: Rect, b: Rect): number {
  const dx = Math.max(0, b.minX - a.maxX, a.minX - b.maxX);
  const dz = Math.max(0, b.minZ - a.maxZ, a.minZ - b.maxZ);
  return Math.hypot(dx, dz);
}

/** A ground floor tile under a point (furniture on it stands on its boards, whatever the slope). */
export function floorUnder<P extends PieceLike>(index: PieceIndex<P>, x: number, z: number): P | null {
  for (const q of index.query({ minX: x, maxX: x, minZ: z, maxZ: z }, 0.01)) if (q.level === 0 && q.kind === 'floor' && rectContains(footprintOf(q), { x, z }, -0.01)) return q;
  return null;
}

/** How tall a ground piece's foundation is (0 on flat ground or for pieces without one) and where it ends. */
export function foundationOf(p: Pick<PieceLike, 'kind' | 'x' | 'z' | 'rot' | 'level' | 'y'>): { bottom: number; height: number } {
  if (p.level !== 0 || !FOUNDATION_KINDS.has(p.kind)) return { bottom: p.y, height: 0 };
  const { min } = groundRange(footprintOf(p));
  return { bottom: min, height: Math.max(0, p.y - min) };
}

/** Door stairs: a propped doorway gets stone steps down to the ground on each side without a floor of yours. */
export interface DoorStairs {
  /** Unit vector from the doorway out along the stairs. */
  dir: Vec2;
  /** Start (at the wall face, centre of the door gap) and length (metres). */
  from: Vec2;
  length: number;
  /** Top of the stairs (the floor's top) and the ground at their foot. */
  top: number;
  foot: number;
  /** Number of treads. */
  treads: number;
}
/** The door gap's width the stairs span. */
export const DOOR_STAIRS_WIDTH = 1.5;
/** Rise below which a doorway needs no stairs (a floor's own 0.18 m edge is a step). */
const DOOR_STAIRS_MIN_RISE = 0.3;
const TREAD_RISE = 0.2;
const TREAD_RUN = 0.32;
/** Stairs for a ground-storey doorway (empty unless it stands on a foundation). */
export function doorStairsOf<P extends PieceLike>(index: PieceIndex<P>, door: P): DoorStairs[] {
  if (door.kind !== 'doorway' || door.level !== 0) return [];
  const top = door.y + PIECES.floor.h;
  const yaw = yawOfRot(door.rot);
  const n = { x: Math.sin(yaw), z: Math.cos(yaw) };
  const out: DoorStairs[] = [];
  for (const s of [1, -1]) {
    const dir = { x: n.x * s, z: n.z * s };
    const from = { x: door.x + dir.x * WALL_HALF, z: door.z + dir.z * WALL_HALF };
    // A floor of the same house on this side: that is the inside.
    const inside = { x: door.x + dir.x * 0.9, z: door.z + dir.z * 0.9 };
    if (floorUnder(index, inside.x, inside.z)) continue;
    const near = terrainHeight(from.x + dir.x * 0.3, from.z + dir.z * 0.3);
    if (top - near < DOOR_STAIRS_MIN_RISE) continue;
    const treads = Math.max(1, Math.ceil((top - near) / TREAD_RISE) - 1);
    const length = treads * TREAD_RUN;
    const foot = terrainHeight(from.x + dir.x * length, from.z + dir.z * length);
    out.push({ dir, from, length, top, foot, treads });
  }
  return out;
}
/** Height of the door stairs at a point (null when not on any). */
export function doorStairsHeightAt<P extends PieceLike>(index: PieceIndex<P>, p: Vec2): number | null {
  let best: number | null = null;
  const R = CONFIG.building.prop.maxProp / TREAD_RISE * TREAD_RUN + 1.2;
  for (const q of index.query({ minX: p.x - R, maxX: p.x + R, minZ: p.z - R, maxZ: p.z + R })) {
    if (q.kind !== 'doorway' || q.level !== 0) continue;
    for (const st of doorStairsOf(index, q)) {
      const dx = p.x - st.from.x;
      const dz = p.z - st.from.z;
      const along = dx * st.dir.x + dz * st.dir.z;
      const across = Math.abs(-dx * st.dir.z + dz * st.dir.x);
      if (along < -0.05 || along > st.length || across > DOOR_STAIRS_WIDTH / 2) continue;
      // Tread i (from the top) covers along ∈ [i·run, (i+1)·run] at top − (i+1)·rise·… (even steps down to the foot).
      const i = Math.min(st.treads - 1, Math.max(0, Math.floor(along / TREAD_RUN)));
      const h = st.top - ((i + 1) * (st.top - st.foot)) / (st.treads + 1);
      if (best === null || h > best) best = h;
    }
  }
  return best;
}
