/**
 * Brief ST: the Stairs piece's mesh — a 2 x 3 m wooden flight in the piece's wood: treads, two
 * stringers along the slope and a handrail on posts on each side (either side may be the open one).
 * Local frame as the catalog: 2 m along X, the run climbs along +Z from z = -1.5 to +1.5. The flight
 * rises `STAIRS_MESH_RISE`, the height from a ground floor's boards to the floor above. Under 600
 * triangles (client/test/stairsClient.test.ts).
 */
import { Color } from 'three';
import { CONFIG, PIECES } from '@elsewhere/shared';
import { T, box, type AddOpts, type ColorLike, type GeoBuilder } from '../world/geom.js';

type C = Readonly<Record<string, string>>;
const FLAT: AddOpts = { ao: false, jitter: 0.03 };
const SOFT: AddOpts = { ao: false, jitter: 0.05, grad: 0.12 };
const shade = (c: ColorLike, k: number) => new Color(c as Color).multiplyScalar(k);

/** Treads in the flight. */
export const STAIRS_TREADS = 12;
/** How high the drawn flight climbs: one storey less a ground floor's boards (its landing's top). */
export const STAIRS_MESH_RISE = CONFIG.building.storeyHeight - PIECES.floor.h;

export function stairsMesh(B: GeoBuilder, c: C): void {
  const W = PIECES.stairs.w;
  const L = PIECES.stairs.d;
  const rise = STAIRS_MESH_RISE;
  const riser = rise / STAIRS_TREADS;
  const going = L / STAIRS_TREADS;
  const treadW = W - 0.26;
  for (let i = 0; i < STAIRS_TREADS; i++) {
    const y = (i + 1) * riser;
    const z = -L / 2 + (i + 0.5) * going;
    B.add('solid', box(treadW, 0.05, going + 0.03), i % 2 ? c.main! : shade(c.main!, 0.96), T(0, y - 0.025, z), SOFT);
    // A dark riser board under each tread's front edge.
    B.add('solid', box(treadW, riser - 0.05, 0.025), shade(c.trim!, 0.9), T(0, y - 0.05 - (riser - 0.05) / 2, z - going / 2 + 0.0125), FLAT);
  }
  // Stringers along the slope (their foot sits on the floor, their head under the landing's edge).
  const slope = Math.atan2(rise, L);
  const len = Math.hypot(rise, L) + 0.1;
  for (const sx of [-1, 1]) B.add('solid', box(0.08, 0.26, len), c.trim!, T(sx * (W / 2 - 0.09), rise / 2 - 0.06, 0, 0, -slope), SOFT);
  // Handrails: three posts per side and a rail 0.9 m above the treads, parallel to the slope.
  for (const sx of [-1, 1]) {
    const x = sx * (W / 2 - 0.06);
    for (const t of [0.04, 0.5, 0.96]) {
      const z = -L / 2 + t * L;
      const base = t * rise;
      B.add('solid', box(0.06, 0.92, 0.06), shade(c.trim!, 1.05), T(x, base + 0.46, z), FLAT);
    }
    B.add('solid', box(0.07, 0.06, len), c.accent ?? c.trim!, T(x, rise / 2 + 0.92, 0, 0, -slope), SOFT);
  }
}
