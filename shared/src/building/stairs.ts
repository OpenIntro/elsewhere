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
 * Brief LD (cycle 07): the Loft ladder's rules live here too — `ladderRule` (placement), `laddersOf`
 * (the index's ladders as data), `levelLinks` (every flight and ladder with its bottom and top spots),
 * and ladders count as a way down in `routeDownExists` / `safeDropFor`.
 *
 * Stairs rest on the ground or a floor like furniture: no support or cascade rule changes here.
 * Part of the building rulebook; import it through the barrel `../building.js`, never directly.
 */
import { CONFIG } from '../config.js';
import { defaultCollisionWorld, findNearestWalkable, isWalkable, isWalkableUpper, penetration, type CollisionWorld, type LevelWorlds } from '../collision.js';
import { helperHomeAt } from '../helpers.js';
import { cachedLevelWorlds, flightAt, LADDER_DEPTH, LADDER_WIDTH, ladderPoint, ladderSpots, onStairs, STAIRS_LENGTH, STAIRS_RAIL_INNER, STAIRS_WIDTH, stairsFootprint, type LadderPlacement, type StairsPlacement } from '../levels.js';
import { rotateOffset, type Vec2 } from '../math.js';
import type { BoxCollider } from '../world/colliders.js';
import type { LadderInteractable } from '../world/interactables.js';
import { locationAt } from '../world/locations.js';
import { pickSpawnPoint } from '../world/spawn.js';
import { PIECES, isPieceKind, type PieceKind } from './catalog.js';
import { expand, footprintOf, pieceTop, rectContains, rectsOverlap, yawOfRot, type PieceLike, type Rect } from './geometry.js';
import type { PieceIndex } from './pieceIndex.js';
import { pieceInteractId } from './seats.js';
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
    // Brief LD: and a ladder's gap open and the first metre of its landing clear.
    for (const q of ctx.index.query(fp, LADDER_REACH)) {
      if (q.kind !== 'ladder' || q.level + 1 !== level) continue;
      if (rectsOverlap(fp, ladderOpening(q))) return refuse(LADDER_TEXT.keepGap);
      const e = landingEdge(ctx.index, q);
      if (d.solid && e !== null && rectsOverlap(fp, ladderLanding(q, e))) return refuse(LADDER_TEXT.keepGap);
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
export function routeDownExists<P extends PieceLike>(index: PieceIndex<P>, stairs: readonly StairsPlacement[], p: Vec2, level: number, worlds: LevelWorlds = cachedLevelWorlds(index, stairs), ladders: readonly LadderPlacement[] = laddersOf(index)): boolean {
  if (level < 1) return true;
  const radius = CONFIG.movement.playerRadius;
  const down = stairs.filter((s) => s.level + 1 === level);
  // Brief LD: a ladder's top spot on this level is a way down too (its foot is on the level below).
  const tops: Vec2[] = [];
  for (const l of ladders) {
    const t = l.level + 1 === level ? ladderSpots(l).top : null;
    if (t) tops.push(t);
  }
  const atTop = (q: Vec2) => tops.some((t) => Math.hypot(t.x - q.x, t.z - q.z) <= LADDER_TOP_REACH);
  const world = worlds(level, { minX: p.x - 14, maxX: p.x + 14, minZ: p.z - 14, maxZ: p.z + 14 });
  // On a flight that climbs on from this level: the walk down starts at its foot.
  const climbing = flightAt(stairs, p, level);
  if (climbing) p = stairsFoot(climbing);
  if (!world || !isWalkableUpper(p, radius, world)) return false;
  if (!down.length && !tops.length) return false;
  if (down.some((s) => onStairs(s, p)) || atTop(p)) return true;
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
      if (down.some((s) => onStairs(s, q)) || atTop(q)) return true;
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
 * Brief LD: a ground ladder's foot (its bottom spot) counts as a flight's foot: the remaining flights'
 * and ladders' feet first (nearest first), then those of the flights and ladders just removed
 * (`removed`, `removedLadders`), all before the doorway fallback.
 */
export function safeDropFor<P extends PieceLike>(index: PieceIndex<P>, stairs: readonly StairsPlacement[], p: Vec2, _level: number, opts: { removed?: readonly StairsPlacement[]; removedLadders?: readonly LadderPlacement[]; ground?: CollisionWorld } = {}): Vec2 & { via: 'stairs' | 'ladder' | 'doorway' | 'square' } {
  const radius = CONFIG.movement.playerRadius;
  const g = opts.ground ?? defaultCollisionWorld();
  const d = (q: Vec2) => Math.hypot(q.x - p.x, q.z - p.z);
  const byDistance = (list: readonly StairsPlacement[], ladders: readonly LadderPlacement[]) =>
    [
      ...list.filter((s) => s.level === 0).map((s) => ({ f: stairsFoot(s), via: 'stairs' as const })),
      ...ladders.filter((l) => l.level === 0).map((l) => ({ f: ladderSpots(l).bottom, via: 'ladder' as const })),
    ]
      .filter((c) => d(c.f) <= HOUSE_REACH)
      .sort((a, b) => d(a.f) - d(b.f));
  for (const c of [...byDistance(stairs, laddersOf(index)), ...byDistance(opts.removed ?? [], opts.removedLadders ?? [])]) {
    const q = findNearestWalkable(c.f, radius, 1, g);
    if (q) return { ...q, via: c.via };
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

// ---------------------------------------------------------------------------
// Brief LD (cycle 07): the Loft ladder
// ---------------------------------------------------------------------------

/** Refusal texts and prompts of the Loft ladder (the client shows them; the server sends them). */
export const LADDER_TEXT = {
  off: 'Ladders are switched off',
  helper: 'Ladders are the owner’s to build',
  wall: 'A ladder stands against one of your walls',
  opening: 'Leave a gap in your floor above the ladder',
  landing: 'A ladder needs your floor above to step onto',
  landingBlocked: 'Keep the top of the ladder clear',
  doorway: 'A ladder can’t block a doorway',
  foot: 'Keep the metre in front of the ladder clear',
  floor: 'A ladder needs your floor to stand on',
  keepGap: 'Keep the gap over the ladder open',
  noLanding: 'This ladder leads nowhere now',
  occupied: 'Someone is in the way at the other end',
  blocked: 'Something is in the way at the other end',
  climbUp: 'Climb up',
  climbDown: 'Climb down',
} as const;

/** The gap above a ladder is its footprint widened by this much (sideways and in front). */
export const LADDER_OPENING_MARGIN = 0.3;
/** How far in front of the ladder a landing may begin (ladder-local z of its edge, at most). */
export const LADDER_MAX_GAP = LADDER_DEPTH / 2 + 2.5;
/** How near the wall's face a ladder's back must be (the 0.5 m grid leaves 0.18 m behind a ladder by a wall). */
const LADDER_WALL_GAP = 0.25;
/** A query margin that reaches a ladder's gap and landing from a piece's footprint. */
const LADDER_REACH = LADDER_MAX_GAP + 1.5;
/** How near a ladder's top spot counts as having reached it (the flood's step is 0.25 m). */
const LADDER_TOP_REACH = 0.3;
/** Walls a ladder may stand against (a doorway counts, so the doorway rule can say why not). */
const LADDER_WALLS: ReadonlySet<PieceKind> = new Set<PieceKind>(['wall', 'wall_window', 'doorway']);

const HALF_LW = LADDER_WIDTH / 2;
const HALF_LD = LADDER_DEPTH / 2;

/** Axis-aligned rect of a ladder-local rect. */
function ladderRect(l: Pick<PieceLike, 'x' | 'z' | 'rot'>, x0: number, x1: number, z0: number, z1: number): Rect {
  const a = ladderPoint(l, x0, z0);
  const b = ladderPoint(l, x1, z1);
  return { minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minZ: Math.min(a.z, b.z), maxZ: Math.max(a.z, b.z) };
}
/** The gap a ladder needs in the floor above: its footprint widened sideways and in front (not behind, where the wall is). */
export function ladderOpening(l: Pick<PieceLike, 'x' | 'z' | 'rot'>): Rect {
  const m = LADDER_OPENING_MARGIN;
  return ladderRect(l, -HALF_LW - m, HALF_LW + m, -HALF_LD, HALF_LD + m);
}
/** The clear metre in front of a ladder (its bottom spot's strip). */
export function ladderFootStrip(l: Pick<PieceLike, 'x' | 'z' | 'rot'>): Rect {
  return ladderRect(l, -HALF_LW, HALF_LW, HALF_LD, HALF_LD + 1);
}
/** The landing's first metre (ladder-local z from `edge`), where its top spot is. */
export function ladderLanding(l: Pick<PieceLike, 'x' | 'z' | 'rot'>, edge: number): Rect {
  return ladderRect(l, -HALF_LW, HALF_LW, edge, edge + 1);
}

/** Ladder-local z of a world point. */
function localZ(l: Pick<PieceLike, 'x' | 'z' | 'rot'>, p: Vec2): number {
  const f = rotateOffset({ x: 0, z: 1 }, yawOfRot(l.rot));
  return (p.x - l.x) * f.x + (p.z - l.z) * f.z;
}

/**
 * Where a ladder's landing begins (ladder-local z of the near edge of the first floor tile of
 * `level + 1` straight in front of it), or null: no tile within LADDER_MAX_GAP, or a tile reaching
 * back over the ladder's gap.
 */
export function landingEdge<P extends PieceLike>(index: PieceIndex<P>, l: Pick<PieceLike, 'x' | 'z' | 'rot' | 'level'>): number | null {
  for (let lz = HALF_LD; lz <= LADDER_MAX_GAP + 1e-9; lz += 0.05) {
    const tile = floorsAt(index, l.level + 1, ladderPoint(l, 0, lz))[0];
    if (!tile) continue;
    const r = footprintOf(tile);
    const e = Math.min(...[{ x: r.minX, z: r.minZ }, { x: r.maxX, z: r.minZ }, { x: r.minX, z: r.maxZ }, { x: r.maxX, z: r.maxZ }].map((c) => localZ(l, c)));
    const edge = Math.round(e * 1e6) / 1e6;
    return edge < HALF_LD + LADDER_OPENING_MARGIN - 1e-6 ? null : edge;
  }
  return null;
}

/** A ladder piece as ladder data. */
function asLadder<P extends PieceLike>(index: PieceIndex<P> | null, p: Pick<PieceLike, 'id' | 'x' | 'z' | 'rot' | 'level' | 'y'>): LadderPlacement {
  return { id: p.id, x: p.x, z: p.z, rot: p.rot, level: p.level, y: p.y, landing: index ? landingEdge(index, p) : null };
}

/** Brief LD: the ladders of a piece index, as data (sorted by id); `landing` null where a ladder's landing is gone. */
export function laddersOf<P extends PieceLike>(index: PieceIndex<P>): LadderPlacement[] {
  const out: LadderPlacement[] = [];
  for (const p of index.all()) if (p.kind === 'ladder') out.push(asLadder(index, p));
  out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return out;
}

/** Brief LD: a removed ladder piece as ladder data (its foot, for `safeDropFor`'s `removedLadders`). */
export function ladderOfPiece(p: Pick<PieceLike, 'id' | 'x' | 'z' | 'rot' | 'level' | 'y'>): LadderPlacement {
  return asLadder(null, p);
}

/** Brief LD: one way between two levels — a flight of stairs or a ladder — with its spot on each. */
export interface LevelLink {
  kind: 'stairs' | 'ladder';
  /** The piece id. */
  id: string;
  fromLevel: number;
  toLevel: number;
  /** Where you stand to use it on `fromLevel` (a flight's foot, a ladder's bottom spot). */
  bottom: Vec2;
  /** Where you arrive on `toLevel` (a flight's landing, a ladder's top spot). */
  top: Vec2;
}

/**
 * Brief LD: every flight of stairs and every ladder with a landing, with their bottom and top spots
 * (flights first, then ladders, each by id). The later routes (Brief LU) walk between these spots.
 */
export function levelLinks<P extends PieceLike>(index: PieceIndex<P>): LevelLink[] {
  const out: LevelLink[] = [];
  for (const s of stairsOf(index)) out.push({ kind: 'stairs', id: s.id, fromLevel: s.level, toLevel: s.level + 1, bottom: stairsFoot(s), top: at(s, 0, HALF_L + 0.6) });
  for (const l of laddersOf(index)) {
    const { bottom, top } = ladderSpots(l);
    if (top) out.push({ kind: 'ladder', id: l.id, fromLevel: l.level, toLevel: l.level + 1, bottom, top });
  }
  return out;
}

/**
 * Brief LD: the Loft ladder's placement rule, dispatched from `validatePlacement` (after the request's
 * kind, numbers, rotation and level are valid). Null: no objection. Caps, the rate limit, bans and
 * build bans are the server's, as for any piece.
 */
export function ladderRule<P extends PieceLike>(req: PlaceRequest, ctx: PlacementContext<P>): PlacementResult | null {
  if (req.kind !== 'ladder') return null;
  const x = req.x as number;
  const z = req.z as number;
  const rot = req.rot as number;
  const level = req.level as number;
  const probe = { id: 'probe', kind: 'ladder' as const, x, z, rot, level };
  const fp = footprintOf(probe);
  if (!enabled) return refuse(LADDER_TEXT.off);
  if (ctx.helping?.length && helperHomeAt(ctx.helping, fp)) return refuse(LADDER_TEXT.helper, 'not_your_support');
  const me = ctx.builderId;

  // The floor it stands on: yours (on the ground, any tile under it; upstairs, tiles under all of it).
  for (const q of ctx.index.query(fp)) if (q.level === level && q.kind === 'floor' && q.ownerId !== me && rectsOverlap(fp, footprintOf(q))) return notYours();
  if (level > 0) for (const p of samples(fp, 0.25)) if (!floorsAt(ctx.index, level, p).length) return refuse(LADDER_TEXT.floor);

  // Against a wall: just behind its back edge (along all of it) one of your walls of this storey, running along it.
  const odd = (r: number) => (((r % 4) + 4) % 4) % 2;
  const walls = ctx.index.query(fp, LADDER_WALL_GAP + 0.3).filter((q) => q.level === level && LADDER_WALLS.has(q.kind) && odd(q.rot) === odd(rot));
  let foreign = false;
  for (const lx of [-HALF_LW + 0.05, 0, HALF_LW - 0.05]) {
    const behind = ladderPoint(probe, lx, -HALF_LD - LADDER_WALL_GAP);
    const hits = walls.filter((q) => rectContains(footprintOf(q), behind, -1e-6));
    if (!hits.length) return refuse(LADDER_TEXT.wall);
    if (!hits.some((q) => q.ownerId === me)) foreign = true;
  }
  if (foreign) return notYours();

  // Never in a doorway: the ladder and the metre in front of it stay off every doorway's gap and the metre inside it.
  const foot = ladderFootStrip(probe);
  for (const q of ctx.index.query(expand(fp, 2.5))) {
    if (q.level !== level || (q.kind !== 'doorway' && q.kind !== 'gate')) continue;
    const zone = doorwayZone(q);
    if (rectsOverlap(fp, zone) || rectsOverlap(foot, zone)) return refuse(LADDER_TEXT.doorway);
  }

  // A gap above: nothing of the storey above over the ladder (widened by 0.3 m sideways and in front).
  const gap = ladderOpening(probe);
  for (const q of ctx.index.query(gap)) if (q.level === level + 1 && covers(q.kind) && rectsOverlap(gap, footprintOf(q))) return refuse(LADDER_TEXT.opening);

  // Your floor to step onto, touching the gap in front, its first metre free of solid pieces (the top spot).
  const edge = landingEdge(ctx.index, probe);
  if (edge === null) return refuse(LADDER_TEXT.landing);
  const landing = ladderLanding(probe, edge);
  for (const p of samples(landing)) {
    const tiles = floorsAt(ctx.index, level + 1, p);
    if (!tiles.length) return refuse(LADDER_TEXT.landing);
    if (tiles.some((t) => t.ownerId !== me)) return notYours();
  }
  for (const q of ctx.index.query(landing)) if (q.level === level + 1 && PIECES[q.kind].solid && boxesOf(q).some((b) => samples(landing, 0.25, 0.02).some((p) => penetration(p, 0.02, b)))) return refuse(LADDER_TEXT.landingBlocked);

  // Last (it alone reads the island's colliders): the metre in front (the bottom spot) is walkable on this level.
  const world = ctx.collision ?? defaultCollisionWorld();
  const solids = ctx.index.query(foot, 0.5).filter((q) => q.level === level && PIECES[q.kind].solid);
  for (const p of samples(foot, 0.25, 0.15)) {
    const ground = level === 0 ? world.groundWalkable(p) : floorsAt(ctx.index, level, p).length > 0;
    const blocked = solids.some((q) => boxesOf(q).some((b) => penetration(p, 0.1, b))) || (level === 0 && staticAt(world, p));
    if (!ground || blocked) return refuse(LADDER_TEXT.foot);
  }
  return null;
}

/** Brief LD: how near a ladder's spot on your level you must be to climb it (the server adds its slack). */
export const LADDER_USE_RADIUS = 1.6;
/** Brief LD: a ladder's spot on the level you are on (its bottom spot on its level, its top spot one up), or null. */
export function ladderSpotOn(l: LadderPlacement, level: number): Vec2 | null {
  const s = ladderSpots(l);
  return level === l.level ? s.bottom : level === l.level + 1 ? s.top : null;
}

/**
 * Brief LD: a built ladder as an interactable ("bp:<pieceId>") seen from `level`: on its own level its
 * bottom spot ("Climb up"), one level up its top spot ("Climb down"); null from any other level, for a
 * piece that is not a ladder, or (from above) without a landing. Both the server's ladder branch and
 * the client's targeting use it.
 */
export function ladderInteractable<P extends PieceLike>(index: PieceIndex<P>, p: P, level: number): LadderInteractable | null {
  if (p.kind !== 'ladder') return null;
  const spot = ladderSpotOn(asLadder(index, p), level);
  if (!spot) return null;
  const up = level === p.level;
  return {
    id: pieceInteractId(p.id),
    kind: 'ladder',
    name: PIECES.ladder.name,
    locationId: (locationAt(spot)?.id ?? 'town_square') as LadderInteractable['locationId'],
    position: spot,
    yaw: yawOfRot(p.rot),
    prompt: up ? LADDER_TEXT.climbUp : LADDER_TEXT.climbDown,
    synced: false,
    radius: LADDER_USE_RADIUS,
    pieceId: p.id,
    level,
  };
}
