/**
 * Walk surface: characters standing on a ground-level floor or step.
 * Part of the building rulebook; import it through the barrel `../building.js`, never directly.
 */
import type { Vec2 } from '../math.js';
import { PIECES } from './catalog.js';
import { type PieceLike, yawOfRot, footprintOf, rectContains } from './geometry.js';
import type { PieceIndex } from './pieceIndex.js';
import { doorStairsHeightAt } from './foundation.js';

// ---------------------------------------------------------------------------
// Walk surface (characters standing on a ground-level floor or step)
// ---------------------------------------------------------------------------

/**
 * Height of the top of the ground-level floor tile or step a character at `p`
 * stands on, or null when none. Purely visual (floors and steps do not block
 * and do not change the server's movement rules): renderers lift feet onto
 * the boards instead of sinking them into the slab.
 */
export function walkSurfaceAt<P extends PieceLike>(index: PieceIndex<P>, p: Vec2): number | null {
  let top: number | null = doorStairsHeightAt(index, p);
  for (const q of index.query({ minX: p.x, maxX: p.x, minZ: p.z, maxZ: p.z }, 0.01)) {
    if (q.level !== 0 || (q.kind !== 'floor' && q.kind !== 'steps')) continue;
    if (!rectContains(footprintOf(q), p, -0.01)) continue;
    let h = q.y + PIECES[q.kind].h;
    if (q.kind === 'steps') {
      // Lower tread over the whole step, upper tread over the back half (local -Z).
      const yaw = yawOfRot(q.rot);
      const lz = (p.x - q.x) * Math.sin(yaw) + (p.z - q.z) * Math.cos(yaw);
      h = q.y + (lz < 0.03 ? STEP_UPPER : STEP_LOWER);
    }
    if (top === null || h > top) top = h;
  }
  return top;
}
/** Tread heights of the `steps` piece (must match the renderer). */
export const STEP_LOWER = 0.2;
export const STEP_UPPER = 0.36;
