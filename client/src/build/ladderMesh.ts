/**
 * Brief LD: the Loft ladder's mesh — two wooden rails leaning back against the wall behind it, rungs
 * between them and a little foot block under each rail, in the piece's wood. Local frame as the
 * catalog: 1 m along X, the back (local -Z) against the wall. The ladder climbs from its foot (local
 * z +0.12, on the floor it stands on) to the wall face (local z -0.38, where the 0.5 m grid puts the
 * wall's face behind a ladder against it), up to the floor above (`LADDER_MESH_RISE`) and half a metre
 * past it as handholds. Under 300 triangles (client/test/ladderClient.test.ts).
 */
import { Color } from 'three';
import { CONFIG, PIECES } from '@elsewhere/shared';
import { T, box, type AddOpts, type ColorLike, type GeoBuilder } from '../world/geom.js';

type C = Readonly<Record<string, string>>;
const FLAT: AddOpts = { ao: false, jitter: 0.03 };
const SOFT: AddOpts = { ao: false, jitter: 0.05, grad: 0.12 };
const shade = (c: ColorLike, k: number) => new Color(c as Color).multiplyScalar(k);

/** How high the drawn ladder reaches before its handholds: from a ground floor's boards to the floor above. */
export const LADDER_MESH_RISE = CONFIG.building.storeyHeight - PIECES.floor.h;
/** Rungs on the ladder. */
export const LADDER_RUNGS = 9;
/** Handholds above the floor above. */
const OVER = 0.5;
/** Local z of the rails' feet and of their tops (at the wall's face). */
const FOOT_Z = 0.12;
const TOP_Z = -0.38;

export function ladderMesh(B: GeoBuilder, c: C): void {
  const W = PIECES.ladder.w;
  const rise = LADDER_MESH_RISE + OVER;
  const lean = Math.atan2(FOOT_Z - TOP_Z, rise);
  const len = Math.hypot(rise, FOOT_Z - TOP_Z);
  const zAt = (y: number) => FOOT_Z + (TOP_Z - FOOT_Z) * (y / rise);
  const railX = W / 2 - 0.07;
  for (const sx of [-1, 1]) {
    // A rail, leaning back: its centre half-way up, tilted so its top meets the wall.
    B.add('solid', box(0.07, len, 0.06), c.main!, T(sx * railX, rise / 2, zAt(rise / 2), 0, -lean), SOFT);
    // A foot block on the floor.
    B.add('solid', box(0.1, 0.05, 0.12), shade(c.trim!, 0.9), T(sx * railX, 0.025, FOOT_Z), FLAT);
  }
  const step = LADDER_MESH_RISE / (LADDER_RUNGS + 0.5);
  for (let i = 1; i <= LADDER_RUNGS; i++) {
    const y = i * step;
    B.add('solid', box(2 * railX - 0.04, 0.045, 0.05), i % 2 ? c.trim! : shade(c.trim!, 1.06), T(0, y, zAt(y), 0, -lean), FLAT);
  }
}
