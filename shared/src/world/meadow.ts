/**
 * Cove Meadow (cycle 05, stage 1): new open land on the south-west coast, past the Residential
 * District. Pure functions of (x, z), like the rest of the terrain.
 *
 * The patch is a rounded ellipse (a superellipse, exponent MEADOW.n, its ends eased into the old
 * coast) laid along the old coastline in
 * a coast-following frame around the origin:
 *  - `s`: arc length along the coast from the patch's middle (MEADOW.theta at the old coast radius);
 *  - `v`: radial offset from the OLD coastline (`|p| − shoreRadius(θ)`), > 0 out at sea.
 * It reaches `seaward` m out to sea and `inland` m back over the old land (2 × halfLength by
 * seaward + inland: 50 x 26 m). Because it follows the coast along every ray from the origin, the
 * enlarged island stays star-shaped from the origin (`landOutline` in terrain.ts).
 *
 * Only the part over the old sea changes any height (`terrain.ts` keeps every old-land height bit
 * for bit). The inland part exists so that the new coast takes over from the old one smoothly: in
 * `landDistance = max(inlandDistance, meadowDistance)` the old beach under the seam is no longer a
 * coast, so it is painted and heard as meadow, not sand.
 */
import { clamp, smoothstep } from '../math.js';
import { shoreRadius } from './terrain.js';

export const MEADOW = {
  id: 'cove_meadow',
  /** Angle (atan2(z, x)) of the patch's middle on the old coast: south-west of the Residential District. */
  theta: (140 * Math.PI) / 180,
  /** Half the patch's length along the coast (m of arc at the old coast radius). */
  halfLength: 25,
  /** How far past the old coast it reaches, at most (m). */
  seaward: 18,
  /** How far back over the old land the shape reaches (m; heights there are never changed). */
  inland: 8,
  /** Superellipse exponent (2 = ellipse; a little more = fuller, rounded ends). */
  n: 2.6,
  /** The last fraction of each end eased into the old coast (no notch where the coasts meet). */
  fillet: 0.35,
  /** Plateau height (m above the water) and the amplitude of its low roll. */
  plateau: 1.2,
  roll: 0.16,
  /** Width over which the ground climbs from the outer edge (0.25 m) to the plateau. */
  edgeRise: 8,
  /** Width over which the ground climbs from the seam (the old coast, 0.25 m) to the plateau. */
  seamRise: 6,
  /**
   * Seam hollow: how far the ground dips below the old coast's 0.25 m just past the seam, a shallow
   * wet trough where old land and meadow meet (0 = none). Capped at MEADOW_MAX_HOLLOW so the seam
   * stays at least WALKABLE_MIN_HEIGHT + 0.1 high.
   */
  hollowDepth: 0.02,
} as const;

/** The deepest seam hollow the profile allows (0.25 − 0.03 = 0.22 = WALKABLE_MIN_HEIGHT + 0.1). */
export const MEADOW_MAX_HOLLOW = 0.03;
/** Height of every coast, old and new, at the waterline-side edge of the land. */
const COAST_H = 0.25;

let r0Cache: number | null = null;
function r0(): number {
  if (r0Cache === null) r0Cache = shoreRadius(MEADOW.theta);
  return r0Cache;
}

function signedAngle(a: number, b: number): number {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** The coast-following frame at (x, z): `s` along the coast from the middle, `v` out from the old coast. */
export function meadowFrame(x: number, z: number): { s: number; v: number } {
  const theta = Math.atan2(z, x);
  return { s: signedAngle(theta, MEADOW.theta) * r0(), v: Math.hypot(x, z) - shoreRadius(theta) };
}

/**
 * The patch's outline in the frame, as a fraction of its depth at arc position s: a superellipse
 * (1 − |s/A|ⁿ)^(1/n), whose last `fillet` of each end is eased down to 0 with zero slope, so the new
 * coast meets the old one in a soft curve instead of a notch.
 */
function profile(s: number): number {
  const a = Math.abs(s) / MEADOW.halfLength;
  if (a >= 1) return 0;
  return Math.pow(1 - Math.pow(a, MEADOW.n), 1 / MEADOW.n) * smoothstep(1, 1 - MEADOW.fillet, a);
}
const DS = 0.01;
const slope = (s: number) => (profile(s + DS) - profile(s - DS)) / (2 * DS);

/**
 * A height-field gap (along v) as a distance: divided by √(1 + slope²) at the edge, where that is
 * exact, easing back to the plain gap a few metres off it, where that division would wildly
 * underestimate (near the eased ends the edge is steep in the frame: shallow ramps would run far out
 * to sea).
 */
function gapDistance(gap: number, edgeSlope: number): number {
  const norm = Math.sqrt(1 + edgeSlope * edgeSlope);
  return gap / (1 + (norm - 1) * Math.exp(-Math.abs(gap) / 8));
}

/** How far out from the old coast the patch reaches at arc position s (0 beyond its ends). */
export function meadowReach(s: number): number {
  return MEADOW.seaward * profile(s);
}

/**
 * Signed distance-ish to the patch edge in the frame (> 0 inside): the patch is the band
 * −inland·profile(s) < v < seaward·profile(s); each side's distance is its height-field gap over
 * √(1 + slope²) (exact on the edge, ≈ metres near it), and the patch distance is the smaller. Beyond
 * the ends it is minus the distance to the end point (≤ −|v|), so the skirt there is exactly the old
 * seabed. Continuous everywhere.
 */
export function meadowDistanceAt(s: number, v: number): number {
  const k = slope(s);
  const out = gapDistance(MEADOW.seaward * profile(s) - v, MEADOW.seaward * k);
  const back = gapDistance(v + MEADOW.inland * profile(s), MEADOW.inland * k);
  const past = Math.abs(s) - MEADOW.halfLength;
  // Beyond the ends: the distance to the end point (never above −|v|, so the skirt there is the old seabed).
  if (past > 0) return -Math.hypot(past, v);
  return Math.min(out, back);
}

/** Signed distance-ish to the patch edge (> 0 inside the meadow's shape, old land included). */
export function meadowDistance(x: number, z: number): number {
  const f = meadowFrame(x, z);
  return meadowDistanceAt(f.s, f.v);
}

/** The plateau with its low roll (1.0–1.4 m). */
function plateauAt(x: number, z: number): number {
  const roll = 0.6 * Math.sin(x * 0.21 + 0.7) * Math.cos(z * 0.17 - 1.1) + 0.4 * Math.sin((x + z) * 0.11 + 2.3);
  return MEADOW.plateau + MEADOW.roll * roll;
}

/**
 * Ground height over the OLD sea (v > 0) given the old seabed there: the meadow inside the patch, a
 * skirt dropping into the sea outside it exactly like the old coast (0.25 m at the edge, −0.5 m per m),
 * and the old seabed wherever that is higher. Continuous at the seam (v → 0: 0.25, as the old coast)
 * and at the outer edge (0.25 both sides).
 */
export function meadowSeaHeight(x: number, z: number, v: number, s: number, seabed: number): number {
  const md = meadowDistanceAt(s, v);
  if (md <= 0) return Math.max(seabed, COAST_H + md * 0.5);
  const edge = smoothstep(0, MEADOW.edgeRise, md);
  const seam = smoothstep(0, MEADOW.seamRise, v);
  const hollow = Math.min(MEADOW_MAX_HOLLOW, Math.max(0, MEADOW.hollowDepth)) * Math.sin(Math.PI * clamp(v / MEADOW.seamRise, 0, 1)) * edge;
  const h = COAST_H + (plateauAt(x, z) - COAST_H) * edge * seam - hollow;
  return Math.max(seabed, h);
}

// ---------------------------------------------------------------------------
// Cove Meadow stage 2 (cycle 06): the entrance
// ---------------------------------------------------------------------------

/** A gatepost or lantern post of the meadow's entrance (its collider: `meadowDecorColliders()`, colliders.ts). */
export interface MeadowDecor {
  id: string;
  kind: 'gatepost' | 'lantern';
  position: { x: number; z: number };
  /** Facing: the Meadow Trail's direction there (atan2(dx, dz)); a box collider's local z runs along it. */
  yaw: number;
  /** Collider: a box for a fieldstone gatepost, a circle for a lantern post's footing. */
  shape: { type: 'box'; halfWidth: number; halfDepth: number } | { type: 'circle'; radius: number };
  /** Height of the post (m). */
  height: number;
}

/**
 * Two low fieldstone gateposts where the Meadow Trail leaves the Residential loop (beside House 3's
 * garden fence) and five lantern posts along the trail to the meadow's north tip, lit from dusk by
 * `lightsShouldBeOn` (halos only, no point lights).
 *
 * NOT in decor.ts on purpose: decor joins DECOR_OBSTACLES, which nature generation uses, so every later
 * tree / rock / bush id would shift. Nothing here protects ground or feeds nature generation. Every post
 * stands inside ground the cycle 05 trail band (half width 0.7 + 0.5 m) already protects: lanterns 0.86 m
 * off the trail's centreline, gateposts 1.04 m, each collider + the 0.05 m placement margin < 1.2 m out
 * (shared/test/meadowDecor.test.ts).
 *
 * The gate (MF rework, cycle 07): the gateposts stand 1.9 m apart (inner faces), centred on the trail at
 * (-44.47, 20.81), each 0.18 m across the trail x 0.4 m along it. 1.9 m is the smallest gap at which the
 * client's NavGrid (0.5 m cells, 0.4 m radius + 0.1 m margin) has two adjacent walkable cell centres side
 * by side through the gate (client/test/meadowGate.test.ts); at the cycle 06 gap (1.1 m) it had none, and
 * click-to-move went round House 4. The posts are thin so that even 1.9 m apart they stay on ground
 * buildableAt already refuses: no placement verdict changes. Literal positions: meadow.ts cannot import paths.ts (import cycle).
 *
 * Collision: solid (MEADOW_DECOR_SOLID, on since cycle 07). The posts stand at the trail's edge, off its walking line.
 */
export const MEADOW_DECOR: readonly MeadowDecor[] = [
  { id: 'meadow_gatepost_n', kind: 'gatepost', position: { x: -44.43, z: 19.77 }, yaw: -1.609, shape: { type: 'box', halfWidth: 0.09, halfDepth: 0.2 }, height: 1.05 },
  { id: 'meadow_gatepost_s', kind: 'gatepost', position: { x: -44.51, z: 21.85 }, yaw: -1.609, shape: { type: 'box', halfWidth: 0.09, halfDepth: 0.2 }, height: 1.05 },
  { id: 'meadow_lantern_1', kind: 'lantern', position: { x: -47.19, z: 19.79 }, yaw: -1.652, shape: { type: 'circle', radius: 0.12 }, height: 1.75 },
  { id: 'meadow_lantern_2', kind: 'lantern', position: { x: -50.42, z: 21.25 }, yaw: -1.652, shape: { type: 'circle', radius: 0.12 }, height: 1.75 },
  { id: 'meadow_lantern_3', kind: 'lantern', position: { x: -53.51, z: 19.58 }, yaw: -1.498, shape: { type: 'circle', radius: 0.12 }, height: 1.75 },
  { id: 'meadow_lantern_4', kind: 'lantern', position: { x: -55.4, z: 21.86 }, yaw: -0.588, shape: { type: 'circle', radius: 0.12 }, height: 1.75 },
  { id: 'meadow_lantern_5', kind: 'lantern', position: { x: -58.44, z: 23.32 }, yaw: -0.588, shape: { type: 'circle', radius: 0.12 }, height: 1.75 },
];

/**
 * Whether the entrance's colliders (`meadowDecorColliders()` in colliders.ts) join COLLIDERS. ON since
 * cycle 07 (Brief MF): the gateposts and lantern posts are solid, appended after the 424 cycle 05
 * colliders. Turning it on re-recorded the movement fixtures through scripts/rerecord-movement-fixtures.mjs
 * (only moves at a post, and their knock-ons, changed; ARCHITECTURE.md "Movement fixtures") and moved
 * two meadow.test.ts pins (the spawn flood fill, and the non-walkable meadow cells now under the
 * signpost or a post). meadowDecor.test.ts proves no placement verdict changes, nothing is cut off and
 * the walking line stays ≥ 0.9 m free.
 */
export const MEADOW_DECOR_SOLID = true;
