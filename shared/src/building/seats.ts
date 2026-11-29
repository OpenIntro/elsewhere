/**
 * Sitting on built seats (chairs, benches, stools, sofas, armchairs, beds).
 * Part of the building rulebook; import it through the barrel `../building.js`, never directly.
 */
import { rotateOffset, type Vec2 } from '../math.js';
import type { Seat, SeatInteractable } from '../world/interactables.js';
import { groundHeight } from '../world/ground.js';
import { locationAt } from '../world/locations.js';
import { PIECES } from './catalog.js';
import { type PieceLike, yawOfRot } from './geometry.js';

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

/**
 * A built seat as a regular seat interactable, so the existing sit
 * interaction (seat refs, getSeat, stand-up exits, seated rendering) works
 * for it unchanged. Ground-level pieces only (upstairs is not walkable).
 */
export function pieceSeatInteractable(p: PieceLike): SeatInteractable | null {
  const def = PIECES[p.kind];
  if (!def.seats?.length || p.level !== 0) return null;
  const seats: Seat[] = [];
  for (let i = 0; i < def.seats.length; i++) {
    const s = pieceSeat(p, i)!;
    seats.push({ position: s.position, height: s.y - groundHeight(s.position.x, s.position.z), yaw: s.yaw, exit: s.exit });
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
