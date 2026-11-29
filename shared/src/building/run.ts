/**
 * Building upward and along a run (UI helpers, shared so they are testable).
 * Part of the building rulebook; import it through the barrel `../building.js`, never directly.
 */
import { CONFIG } from '../config.js';
import type { Vec2 } from '../math.js';
import { type PieceKind, PIECES } from './catalog.js';
import { type PieceLike, yawOfRot } from './geometry.js';

// ---------------------------------------------------------------------------
// Building upward and along a run (UI helpers, shared so they are testable)
// ---------------------------------------------------------------------------

/** Kinds that form a storey (stack wall-on-wall). */
export const WALL_KINDS: readonly PieceKind[] = ['wall', 'wall_window', 'doorway', 'half_wall', 'pillar'];
export function isWallKind(k: PieceKind): boolean {
  return WALL_KINDS.includes(k);
}

/** Extend a wall upward: the same line and orientation, one storey higher. */
export function stackOnto(wall: Pick<PieceLike, 'kind' | 'x' | 'z' | 'rot' | 'level'>, kind: PieceKind): { x: number; z: number; rot: number; level: number } | null {
  if (!PIECES[wall.kind].structural || !isWallKind(kind)) return null;
  // Pillars are square: keep the wall's orientation only for wall-shaped pieces.
  const rot = kind === 'pillar' ? 0 : wall.kind === 'pillar' ? 0 : ((wall.rot % 4) + 4) % 4;
  return { x: wall.x, z: wall.z, rot, level: wall.level + 1 };
}

/** Next piece along a run of walls/fences: one piece-width further along its line (direction from the previous one). */
export function nextInRun(last: Pick<PieceLike, 'kind' | 'x' | 'z' | 'rot'>, prev?: Pick<PieceLike, 'x' | 'z'> | null): Vec2 {
  const w = PIECES[last.kind].w;
  const yaw = yawOfRot(last.rot);
  // Local +X in world space (rotateOffset: local x → (cos, -sin)).
  let dx = Math.cos(yaw);
  let dz = -Math.sin(yaw);
  if (prev && (prev.x - last.x) * dx + (prev.z - last.z) * dz > 0.01) {
    dx = -dx;
    dz = -dz;
  }
  const r = (v: number) => Math.round(v / CONFIG.building.grid) * CONFIG.building.grid + 0;
  return { x: r(last.x + dx * w), z: r(last.z + dz * w) };
}
