/**
 * Brief ST (cycle 06, stairs stage 2a): the Stairs piece's rules.
 *
 *  - `stairsRule(req, ctx)`: the placement rule of a flight (own pieces only, never across a doorway,
 *    an opening above with your floor to land on, the switch) and, for every piece at level >= 1, the
 *    checks that keep a flight usable (nothing over a stairwell or in the first metre of its landing)
 *    and nobody upstairs walled in (a solid piece over a player on that level is refused).
 *  - `stairsOf(index)`: the flights of the piece index, as the stairs engine's data (levels.ts).
 *  - `routeDownExists` / `safeDropFor`: is a flight down within walking reach on a level, and where a
 *    stranded player is helped down to (the server's `relocateStranded`).
 *
 * Stairs rest on the ground or a floor like furniture: no support or cascade rule changes here.
 * Part of the building rulebook; import it through the barrel `../building.js`, never directly.
 */
import { CONFIG } from '../config.js';
import { defaultCollisionWorld, findNearestWalkable, isWalkable, isWalkableUpper, penetration, type CollisionWorld, type LevelWorlds } from '../collision.js';
import { helperHomeAt } from '../helpers.js';
import { cachedLevelWorlds, flightAt, onStairs, STAIRS_LENGTH, STAIRS_RAIL_INNER, STAIRS_WIDTH, stairsFootprint, type StairsPlacement } from '../levels.js';
import { rotateOffset, type Vec2 } from '../math.js';
import type { BoxCollider } from '../world/colliders.js';
import { pickSpawnPoint } from '../world/spawn.js';
import { PIECES, isPieceKind, type PieceKind } from './catalog.js';
import { expand, footprintOf, pieceTop, rectContains, rectsOverlap, yawOfRot, type PieceLike, type Rect } from './geometry.js';
import type { PieceIndex } from './pieceIndex.js';
import type { PlaceRequest, PlacementContext, PlacementResult } from './validate.js';

/** Refusal texts (the client shows them by the ghost; the server sends them with the refusal). */
export const STAIRS_TEXT = {
  off: 'Stairs are switched off',
  helper: 'Stairs are the owner’s to build',
  doorway: 'Stairs can’t block a doorway',
  opening: 'Leave an opening above the stairs',
  landing: 'Stairs need your floor to land on',
  floor: 'Stairs need your floor to stand on',
  sitUpstairs: 'Sitting upstairs comes later',
  helpedDown: 'You were helped down — the stairs changed',
} as const;

/** The clear entry in front of the bottom step, and the landing strip past the top that must stay clear. */
export const STAIRS_ENTRY = 1;
export const STAIRS_LANDING_CLEAR = 1;

let enabled = true;
/** BUILD_UPSTAIRS as the rules see it (the server sets it from its env, the client from `welcome.upstairs`). */
export function setStairsEnabled(on: boolean): void {
  enabled = on;
}
export function stairsEnabled(): boolean {
  return enabled;
}

const isStairs = (p: Pick<PieceLike, 'kind'>) => p.kind === 'stairs';

/** A placement as stairs data (`y`: the walk surface at its foot). */
function asPlacement(p: Pick<PieceLike, 'id' | 'x' | 'z' | 'rot' | 'level' | 'y'>, rise?: number): StairsPlacement {
  const s: StairsPlacement = { id: p.id, x: p.x, z: p.z, rot: p.rot, level: p.level, y: p.y, rail: STAIRS_RAIL_INNER };
  if (rise !== undefined) s.rise = rise;
  return s;
}

/** World point of a flight-local point (local +Z climbs). */
function at(s: Pick<StairsPlacement, 'x' | 'z' | 'rot'>, lx: number, lz: number): Vec2 {
  const o = rotateOffset({ x: lx, z: lz }, yawOfRot(s.rot));
  return { x: s.x + o.x, z: s.z + o.z };
}

/** Axis-aligned rect of a flight-local rect. */
function localRect(s: Pick<StairsPlacement, 'x' | 'z' | 'rot'>, x0: number, x1: number, z0: number, z1: number): Rect {
  const a = at(s, x0, z0);
  const b = at(s, x1, z1);
  return { minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minZ: Math.min(a.z, b.z), maxZ: Math.max(a.z, b.z) };
}

const HALF_W = STAIRS_WIDTH / 2;
const HALF_L = STAIRS_LENGTH / 2;
/** The first metre past the top end (where the landing is). */
export function landingStrip(s: Pick<StairsPlacement, 'x' | 'z' | 'rot'>): Rect {
  return localRect(s, -HALF_W, HALF_W, HALF_L, HALF_L + STAIRS_LANDING_CLEAR);
}
/** The clear metre in front of the bottom step. */
export function entryStrip(s: Pick<StairsPlacement, 'x' | 'z' | 'rot'>): Rect {
  return localRect(s, -HALF_W, HALF_W, -HALF_L - STAIRS_ENTRY, -HALF_L);
}
/** Where a player stands at the foot of a flight (on its level, in front of the bottom step). */
export function stairsFoot(s: Pick<StairsPlacement, 'x' | 'z' | 'rot'>): Vec2 {
  return at(s, 0, -HALF_L - 0.6);
}

/** Sample points of a rect, inset a little from its edges. */
function samples(r: Rect, step = 0.5, inset = 0.1): Vec2[] {
  const out: Vec2[] = [];
  const x0 = r.minX + inset;
  const x1 = r.maxX - inset;
  const z0 = r.minZ + inset;
  const z1 = r.maxZ - inset;
  const nx = Math.max(1, Math.ceil((x1 - x0) / step));
  const nz = Math.max(1, Math.ceil((z1 - z0) / step));
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) out.push({ x: x0 + ((x1 - x0) * i) / nx, z: z0 + ((z1 - z0) * j) / nz });
  return out;
}

/** Floor tiles at `level` holding p. */
function floorsAt<P extends PieceLike>(index: PieceIndex<P>, level: number, p: Vec2): P[] {
  return index.query({ minX: p.x, maxX: p.x, minZ: p.z, maxZ: p.z }, 0.01).filter((q) => q.level === level && q.kind === 'floor' && rectContains(footprintOf(q), p, -1e-6));
}

/** A solid piece's collision boxes at any level (as `pieceColliders` derives them on the ground). */
function boxesOf(p: Pick<PieceLike, 'id' | 'kind' | 'x' | 'z' | 'rot'>): BoxCollider[] {
  const d = PIECES[p.kind];
  const yaw = yawOfRot(p.rot);
  return (d.colliders ?? [{ x: 0, z: 0, hw: d.w / 2, hd: d.d / 2 }]).map((b, i) => {
    const o = rotateOffset({ x: b.x, z: b.z }, yaw);
    return { id: `st_${p.id}_${i}`, shape: 'box', source: 'structure', x: p.x + o.x, z: p.z + o.z, halfWidth: b.hw, halfDepth: b.hd, yaw };
  });
}

/** The walk-through gap of a doorway or gate, grown by 1 m on both sides (rect). */
function doorwayZone(q: Pick<PieceLike, 'x' | 'z' | 'rot'>): Rect {
  return localRect(q, -0.82, 0.82, -0.12 - 1, 0.12 + 1);
}

const refuse = (label: string, reason: 'unsupported' | 'not_your_support' = 'unsupported'): PlacementResult => ({ ok: false, reason, label });
/** The default "your own pieces" refusal. */
const notYours = (): PlacementResult => ({ ok: false, reason: 'not_your_support' });

/** Does a piece at `level` cover (part of) the flight? Roofs over an attic and wall mounts do not count. */
const covers = (kind: PieceKind) => PIECES[kind].layer !== 'roof' && !PIECES[kind].mount;

/** Flights near a rect (piece index). */
function flightsNear<P extends PieceLike>(index: PieceIndex<P>, r: Rect): P[] {
  return index.query(r, STAIRS_LENGTH + STAIRS_LANDING_CLEAR).filter(isStairs);
}

/**
 * Brief ST: the stairs rule, run by `validatePlacement` for a flight and for every piece at level >= 1
 * (after the request's kind, numbers, rotation and level are known to be valid). Null: no objection.
 */
export function stairsRule<P extends PieceLike>(req: PlaceRequest, ctx: PlacementContext<P>): PlacementResult | null {
  if (!isPieceKind(req.kind)) return null;
  const kind = req.kind;
  const x = req.x as number;
  const z = req.z as number;
  const rot = req.rot as number;
  const level = req.level as number;
  const d = PIECES[kind];
  const probe = { id: 'probe', kind, x, z, rot, level };
  const fp = footprintOf(probe);
  const r = CONFIG.movement.playerRadius + 0.05;

  // Never wall in somebody upstairs: a solid piece over a player standing on its level.
  if (level > 0 && d.solid && ctx.playersAt?.length) {
    const boxes = boxesOf(probe);
    for (const pl of ctx.playersAt) {
      if (pl.level !== level) continue;
      if (boxes.some((b) => penetration(pl, r, b)) || rectContains(expand(fp, r), pl)) return { ok: false, reason: 'player_in_way' };
    }
  }

  if (kind !== 'stairs') {
    // Any piece of a storey above a flight: keep its stairwell open and its landing clear.
    if (!covers(kind)) return null;
    for (const f of flightsNear(ctx.index, fp)) {
      if (f.level + 1 !== level) continue;
      const s = asPlacement(f);
      if (rectsOverlap(fp, stairsFootprint(s))) return refuse(STAIRS_TEXT.opening);
      if (d.solid && rectsOverlap(fp, landingStrip(s))) return refuse(STAIRS_TEXT.opening);
    }
    return null;
  }

  // --- A flight of stairs -------------------------------------------------------------------------
  if (!enabled) return refuse(STAIRS_TEXT.off);
  if (ctx.helping?.length && helperHomeAt(ctx.helping, fp)) return refuse(STAIRS_TEXT.helper, 'not_your_support');
  const me = ctx.builderId;
  const s = asPlacement({ id: 'probe', x, z, rot, level, y: 0 });

  // The floor it stands on: yours (on the ground, any tile under it; upstairs, tiles under all of it).
  for (const q of ctx.index.query(fp)) if (q.level === level && q.kind === 'floor' && q.ownerId !== me && rectsOverlap(fp, footprintOf(q))) return notYours();
  if (level > 0) for (const p of samples(fp)) if (!floorsAt(ctx.index, level, p).length) return refuse(STAIRS_TEXT.floor);

  // Never across a doorway: the flight and its entry stay off every doorway's gap and the metre either side of it.
  const entry = entryStrip(s);
  for (const q of ctx.index.query(expand(fp, STAIRS_ENTRY + 1.2))) {
    if (q.level !== level || (q.kind !== 'doorway' && q.kind !== 'gate')) continue;
    const zone = doorwayZone(q);
    if (rectsOverlap(fp, zone) || rectsOverlap(entry, zone)) return refuse(STAIRS_TEXT.doorway);
  }
  // An opening above: nothing of the storey above over the flight.
  for (const q of ctx.index.query(fp)) if (q.level === level + 1 && covers(q.kind) && rectsOverlap(fp, footprintOf(q))) return refuse(STAIRS_TEXT.opening);
  // Your floor to land on, all along the top end.
  const landing = landingStrip(s);
  for (const p of samples(landing)) {
    const tiles = floorsAt(ctx.index, level + 1, p);
    if (!tiles.length) return refuse(STAIRS_TEXT.landing);
    if (tiles.some((t) => t.ownerId !== me)) return notYours();
  }
  // Nothing solid in the first metre of the landing.
  for (const q of ctx.index.query(landing)) if (q.level === level + 1 && PIECES[q.kind].solid && boxesOf(q).some((b) => samples(landing, 0.25, 0.02).some((p) => penetration(p, 0.02, b)))) return refuse(STAIRS_TEXT.opening);

  // Last (it alone reads the island's colliders, so a refusal above never depends on them):
  // The entry must be walkable: on this level's ground or floor, clear of walls, furniture and the island's things.
  const world = ctx.collision ?? defaultCollisionWorld();
  const solids = ctx.index.query(entry, 0.5).filter((q) => q.level === level && PIECES[q.kind].solid && q.kind !== 'stairs');
  for (const p of samples(entry, 0.25, 0.15)) {
    const ground = level === 0 ? world.groundWalkable(p) : floorsAt(ctx.index, level, p).length > 0;
    const blocked = solids.some((q) => boxesOf(q).some((b) => penetration(p, 0.1, b))) || (level === 0 && staticAt(world, p));
    if (!ground || blocked) return refuse(STAIRS_TEXT.doorway);
  }
  return null;
}

/** A static (island) collider at p (cleared ones skipped). */
function staticAt(w: CollisionWorld, p: Vec2): boolean {
  for (const c of w.grid.query(p, 0.6, new Set())) if (!w.disabled.has(c.id) && penetration(p, 0.1, c)) return true;
  return false;
}

/**
 * Brief ST: the flights of a piece index, as stairs data. Each one's rise reaches the top of the
 * landing tile past its top end (a ground floor's boards are higher than the walls' base); without
 * a landing it climbs one storey.
 */
export function stairsOf<P extends PieceLike>(index: PieceIndex<P>): StairsPlacement[] {
  const out: StairsPlacement[] = [];
  for (const p of index.all()) {
    if (!isStairs(p)) continue;
    const mid = at(p, 0, HALF_L + 0.5);
    const tile = floorsAt(index, p.level + 1, mid)[0];
    const rise = tile ? pieceTop(tile) - p.y : undefined;
    out.push(asPlacement(p, rise !== undefined && rise > 0.5 && rise < 2 * CONFIG.building.storeyHeight ? Math.round(rise * 1000) / 1000 : undefined));
  }
  out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return out;
}

const STEP = 0.25;
const MAX_CELLS = 6000;

/**
 * Brief ST: can a character standing at p on `level` (>= 1) walk to a flight down from there (onto a
 * flight arriving at this level, which takes them down a storey)? False when p is not on a surface
 * of that level. Level 0 is always true. A flood over the level's walkable area (0.25 m cells).
 */
export function routeDownExists<P extends PieceLike>(index: PieceIndex<P>, stairs: readonly StairsPlacement[], p: Vec2, level: number, worlds: LevelWorlds = cachedLevelWorlds(index, stairs)): boolean {
  if (level < 1) return true;
  const radius = CONFIG.movement.playerRadius;
  const down = stairs.filter((s) => s.level + 1 === level);
  const world = worlds(level, { minX: p.x - 14, maxX: p.x + 14, minZ: p.z - 14, maxZ: p.z + 14 });
  // On a flight that climbs on from this level: the walk down starts at its foot.
  const climbing = flightAt(stairs, p, level);
  if (climbing) p = stairsFoot(climbing);
  if (!world || !isWalkableUpper(p, radius, world)) return false;
  if (!down.length) return false;
  if (down.some((s) => onStairs(s, p))) return true;
  const key = (i: number, j: number) => `${i},${j}`;
  const seen = new Set<string>([key(0, 0)]);
  const queue: [number, number][] = [[0, 0]];
  while (queue.length && seen.size < MAX_CELLS) {
    const [i, j] = queue.shift()!;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const ni = i + di;
      const nj = j + dj;
      const k = key(ni, nj);
      if (seen.has(k)) continue;
      seen.add(k);
      const q = { x: p.x + ni * STEP, z: p.z + nj * STEP };
      if (!isWalkable(q, radius, world)) continue;
      if (down.some((s) => onStairs(s, q))) return true;
      queue.push([ni, nj]);
    }
  }
  return false;
}

/** How far around a stranded player "their house" reaches (flights and doorways considered). */
export const HOUSE_REACH = 10;

/**
 * Brief ST: where a player stranded at p on `level` is helped down to, on the ground (level 0):
 * the foot of the nearest flight down in that house (remaining flights first, then `removed` ones —
 * the flight just taken away still leaves its foot on the ground floor), else the walkable ground
 * just outside the house's doorway, else a Town Square spawn.
 */
export function safeDropFor<P extends PieceLike>(index: PieceIndex<P>, stairs: readonly StairsPlacement[], p: Vec2, _level: number, opts: { removed?: readonly StairsPlacement[]; ground?: CollisionWorld } = {}): Vec2 & { via: 'stairs' | 'doorway' | 'square' } {
  const radius = CONFIG.movement.playerRadius;
  const g = opts.ground ?? defaultCollisionWorld();
  const d = (q: Vec2) => Math.hypot(q.x - p.x, q.z - p.z);
  const byDistance = (list: readonly StairsPlacement[]) =>
    list
      .filter((s) => s.level === 0)
      .map(stairsFoot)
      .filter((f) => d(f) <= HOUSE_REACH)
      .sort((a, b) => d(a) - d(b));
  for (const f of [...byDistance(stairs), ...byDistance(opts.removed ?? [])]) {
    const q = findNearestWalkable(f, radius, 1, g);
    if (q) return { ...q, via: 'stairs' };
  }
  const doors = index
    .query({ minX: p.x - HOUSE_REACH, maxX: p.x + HOUSE_REACH, minZ: p.z - HOUSE_REACH, maxZ: p.z + HOUSE_REACH })
    .filter((q) => q.level === 0 && q.kind === 'doorway')
    .sort((a, b) => d(a) - d(b));
  for (const door of doors) {
    // The doorway's outward side is the one away from where the player is (over the house's inside).
    const n = rotateOffset({ x: 0, z: 1 }, yawOfRot(door.rot));
    const side = (p.x - door.x) * n.x + (p.z - door.z) * n.z > 0 ? -1 : 1;
    const out = { x: door.x + n.x * side * 1.2, z: door.z + n.z * side * 1.2 };
    if (isWalkable(out, radius, g)) return { ...out, via: 'doorway' };
    const near = findNearestWalkable(out, radius, 0.75, g);
    if (near && (near.x - door.x) * n.x * side + (near.z - door.z) * n.z * side > 0.5) return { ...near, via: 'doorway' };
  }
  const spawn = pickSpawnPoint(0).position;
  const q = findNearestWalkable(spawn, radius, 8, g) ?? spawn;
  return { x: q.x, z: q.z, via: 'square' };
}
