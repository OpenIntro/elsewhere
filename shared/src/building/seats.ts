/**
 * Sitting on built seats (chairs, benches, stools, sofas, armchairs, beds).
 * Part of the building rulebook; import it through the barrel `../building.js`, never directly.
 */
import { createCollisionWorld, isWalkableUpper, penetration } from '../collision.js';
import { CONFIG } from '../config.js';
import { levelColliders, stairsFootprint } from '../levels.js';
import { rotateOffset, type Vec2 } from '../math.js';
import type { Seat, SeatInteractable } from '../world/interactables.js';
import { groundHeight } from '../world/ground.js';
import { locationAt } from '../world/locations.js';
import { PIECES } from './catalog.js';
import { footprintOf, type PieceLike, yawOfRot } from './geometry.js';
import type { PieceIndex } from './pieceIndex.js';
// Brief LU: the BUILD_UPSTAIRS switch as the rules see it (stairs.ts reads this module's ids only at call time).
import { stairsEnabled } from './stairs.js';

/** World pose of seat `i` of a piece (null when it has none). */
export function pieceSeat(p: Pick<PieceLike, 'kind' | 'x' | 'z' | 'rot' | 'y'>, i: number): { position: Vec2; y: number; yaw: number; exit: Vec2 } | null {
  const s = PIECES[p.kind].seats?.[i];
  if (!s) return null;
  const yaw = yawOfRot(p.rot);
  const o = rotateOffset({ x: s.x, z: s.z }, yaw);
  const facing = yaw + s.yaw;
  const out = rotateOffset({ x: s.x, z: s.z + 0.8 }, yaw);
  const sideways = Math.abs(s.yaw) > 0.1 ? rotateOffset({ x: s.x + Math.sign(s.x || 1) * 0.85, z: s.z }, yaw) : out;
  return { position: { x: p.x + o.x, z: p.z + o.z }, y: p.y + s.h, yaw: facing, exit: { x: p.x + sideways.x, z: p.z + sideways.z } };
}

// ---------------------------------------------------------------------------
// Sitting on built seats (chairs, benches, stools, sofas, armchairs, beds)
// ---------------------------------------------------------------------------

/** Interactable id of a built piece ("bp:<pieceId>"). */
export const PIECE_INTERACT_PREFIX = 'bp:';
export function pieceInteractId(pieceId: string): string {
  return `${PIECE_INTERACT_PREFIX}${pieceId}`;
}
export function pieceIdOfInteract(id: string): string | null {
  return id.startsWith(PIECE_INTERACT_PREFIX) ? id.slice(PIECE_INTERACT_PREFIX.length) : null;
}

// ---------------------------------------------------------------------------
// Brief LU (cycle 07): seats upstairs, their exits chosen on the seat's own storey
// ---------------------------------------------------------------------------

/** Brief LU: the refusal when no stand-up spot of an upstairs seat is clear. */
export const SEAT_TEXT = {
  noRoom: 'No room to stand up here',
} as const;

/** How far past a seat piece's edge a stand-up spot lies (the body's radius and a little room). */
const EXIT_CLEAR = 0.5;
/** How close to a seat piece the "same room" check starts (inside its own collider it is skipped). */
const SEGMENT_STEP = 0.1;

/** Seat-local stand-up candidates of seat `i`: today's exit (front, or the side for sideways seats), then front, sides, back. */
function exitCandidates(p: Pick<PieceLike, 'kind'>, i: number): Vec2[] {
  const def = PIECES[p.kind];
  const s = def.seats![i]!;
  const side = Math.sign(s.x || 1);
  const first = Math.abs(s.yaw) > 0.1 ? { x: s.x + side * 0.85, z: s.z } : { x: s.x, z: s.z + 0.8 };
  return [
    first,
    { x: s.x, z: Math.max(s.z + 0.8, def.d / 2 + EXIT_CLEAR) },
    { x: side * (def.w / 2 + EXIT_CLEAR), z: s.z },
    { x: -side * (def.w / 2 + EXIT_CLEAR), z: s.z },
    { x: s.x, z: -def.d / 2 - EXIT_CLEAR },
  ];
}

/** A floor tile of `level` under p (stairs, gaps and the space past a floor's edge are not floor). */
function floorUnder<P extends PieceLike>(index: PieceIndex<P>, level: number, p: Vec2): boolean {
  for (const q of index.query({ minX: p.x, maxX: p.x, minZ: p.z, maxZ: p.z }, 0.01)) {
    if (q.level !== level || q.kind !== 'floor') continue;
    const r = footprintOf(q);
    if (p.x >= r.minX - 1e-6 && p.x <= r.maxX + 1e-6 && p.z >= r.minZ - 1e-6 && p.z <= r.maxZ + 1e-6) return true;
  }
  return false;
}

/**
 * Brief LU: where someone stands up from seat `i` of an upstairs piece (level >= 1), or null when there
 * is no room. The first candidate (today's exit, front, sides, back) that, on the seat's own storey:
 *  - the body can stand at (that level's world: its walls, furniture, and walls along every floor edge);
 *  - lies wholly over floor tiles of that level (never over a stairwell, a ladder's gap or off an edge);
 *  - is off every flight of stairs leaving or arriving at that level;
 *  - is reached from the seat in a straight line over floor without passing through anything but the
 *    seat piece itself (it stays in the seat's room).
 */
export function upstairsSeatExit<P extends PieceLike>(index: PieceIndex<P>, p: Pick<PieceLike, 'id' | 'kind' | 'x' | 'z' | 'rot' | 'level' | 'y'>, i: number): Vec2 | null {
  const def = PIECES[p.kind];
  if (!def.seats?.[i] || !(p.level >= 1)) return null;
  const level = p.level;
  const r = CONFIG.movement.playerRadius;
  const reach = Math.max(def.w, def.d) / 2 + EXIT_CLEAR + r + 0.5;
  const near = { minX: p.x - reach, maxX: p.x + reach, minZ: p.z - reach, maxZ: p.z + reach };
  // No flights are passed in: a stairwell's edges are then walled (the conservative reading).
  const colliders = levelColliders(index, level, [], near);
  const world = createCollisionWorld(colliders, (q) => floorUnder(index, level, q));
  const others = colliders.filter((c) => !c.id.startsWith(`bpl${level}_${p.id}_`));
  const flights = index.query(near, 3).filter((q) => q.kind === 'stairs' && (q.level === level || q.level + 1 === level));
  const yaw = yawOfRot(p.rot);
  const seat = pieceSeat(p, i)!.position;
  for (const c of exitCandidates(p, i)) {
    const o = rotateOffset(c, yaw);
    const e = { x: p.x + o.x, z: p.z + o.z };
    if (!isWalkableUpper(e, r, world)) continue;
    let ok = true;
    for (let k = 0; k < 16 && ok; k++) {
      const a = (k / 16) * Math.PI * 2;
      if (!floorUnder(index, level, { x: e.x + Math.cos(a) * (r + 0.05), z: e.z + Math.sin(a) * (r + 0.05) })) ok = false;
    }
    if (!ok) continue;
    if (flights.some((f) => {
      const fr = stairsFootprint(f);
      return e.x > fr.minX - r && e.x < fr.maxX + r && e.z > fr.minZ - r && e.z < fr.maxZ + r;
    })) continue;
    const len = Math.hypot(e.x - seat.x, e.z - seat.z);
    const n = Math.max(1, Math.ceil(len / SEGMENT_STEP));
    for (let k = 1; k <= n && ok; k++) {
      const q = { x: seat.x + ((e.x - seat.x) * k) / n, z: seat.z + ((e.z - seat.z) * k) / n };
      if (!floorUnder(index, level, q) || others.some((b) => penetration(q, 0.05, b))) ok = false;
    }
    if (ok) return e;
  }
  return null;
}

/**
 * A built seat as a regular seat interactable, so the existing sit
 * interaction (seat refs, getSeat, stand-up exits, seated rendering) works
 * for it unchanged. Ground-level pieces as before; Brief LU: pieces upstairs
 * (level >= 1) too when upstairs is on and the piece index is given, each
 * seat with its `level` and an exit on that storey (`upstairsSeatExit`; a
 * seat without one is marked `noRoom` and keeps its own position as exit).
 */
export function pieceSeatInteractable<P extends PieceLike>(p: PieceLike, index?: PieceIndex<P>): SeatInteractable | null {
  const def = PIECES[p.kind];
  if (!def.seats?.length) return null;
  const upstairs = p.level >= 1;
  if (p.level !== 0 && !(upstairs && index && stairsEnabled() && Number.isInteger(p.level))) return null;
  const seats: Seat[] = [];
  for (let i = 0; i < def.seats.length; i++) {
    const s = pieceSeat(p, i)!;
    const seat: Seat = { position: s.position, height: s.y - groundHeight(s.position.x, s.position.z), yaw: s.yaw, exit: s.exit };
    if (upstairs) {
      const exit = upstairsSeatExit(index!, p, i);
      seat.exit = exit ?? { ...s.position };
      seat.level = p.level;
      if (!exit) seat.noRoom = true;
    }
    seats.push(seat);
  }
  const loc = locationAt(p);
  return {
    id: pieceInteractId(p.id),
    kind: def.seats.length > 1 ? 'bench' : 'chair',
    name: def.name,
    locationId: (loc?.id ?? 'town_square') as SeatInteractable['locationId'],
    position: { x: p.x, z: p.z },
    yaw: yawOfRot(p.rot),
    prompt: 'Sit',
    synced: false,
    radius: Math.max(1.6, Math.max(def.w, def.d) / 2 + 1.1),
    seats,
  };
}
