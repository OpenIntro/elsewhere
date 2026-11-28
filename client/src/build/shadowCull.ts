/**
 * Shadow casters culled to the view (pure; no three.js imports, so it is unit-testable).
 *
 * The key light's shadow box is a square around the view focus that is larger than the screen (Lighting.tsx:
 * radius = hypot(halfW, halfH) + 3), so three.js's own shadow-camera culling still renders build groups whose
 * shadow can never land on screen. This decides, per build group, whether its shadow can fall inside the
 * camera's view volume:
 *
 *  - the group's bounding sphere is swept along the light, away from the light (−keyDir), down to the
 *    lowest receiver (SHADOW_CULL.floorY): every point a piece of the group can shade lies on a light ray
 *    from one of its points, between that point and the ground, so it lies inside that swept capsule;
 *  - the sweep length is (group top − floor) / keyDir.y: the group's real top, not the sphere's (a flat
 *    48 m cell's sphere reaches ~30 m up); keyDir.y is clamped at low sun (SHADOW_CULL.minLightY) and the
 *    length at SHADOW_CULL.maxLength;
 *  - the capsule is grown by a margin (≥ 2 m: soft-shadow blur, texel snapping, a frame of camera motion)
 *    and tested against the view's planes (three's Frustum.planes: normals point inwards). It is culled
 *    only when it lies wholly outside one plane, so the test errs on the side of casting.
 *
 * A group whose own sphere meets the view always casts (the capsule starts at the sphere).
 *
 * `shadowBoxReachesView` is the same test with the group's box (the union of its instances' boxes, which
 * BuildLayer fits anyway): a 48 m cell's sphere pokes far past its pieces' corners and well below the
 * ground, so the box is the much tighter bound. Both bound every point of the group, so a caster passes
 * only if both say its shadow can reach the view.
 */

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}
/** A plane as three.js stores it: points p with normal·p + constant ≥ 0 are on its inner side. */
export interface PlaneLike {
  normal: Vec3Like;
  constant: number;
}

export const SHADOW_CULL = {
  /** Extra room around the swept shadow (m). */
  margin: 2.5,
  /** The lowest surface a shadow can land on that is ever on screen (m): below the creek bed / water. */
  floorY: -3,
  /** keyDir.y is never taken as lower than this (a sun on the horizon would sweep to infinity). */
  minLightY: 0.05,
  /** Longest sweep (m): the key light's shadow camera reaches 90 m towards the light, 70 m beyond its target. */
  maxLength: 160,
} as const;

export interface ShadowCullOptions {
  margin?: number;
  floorY?: number;
  minLightY?: number;
  maxLength?: number;
}

/** How far along −lightDir the shadow of a group whose top is at `top` can reach before it meets the floor. */
export function shadowSweepLength(top: number, lightDir: Vec3Like, opts: ShadowCullOptions = {}): number {
  const floorY = opts.floorY ?? SHADOW_CULL.floorY;
  const minY = opts.minLightY ?? SHADOW_CULL.minLightY;
  const maxL = opts.maxLength ?? SHADOW_CULL.maxLength;
  const len = Math.hypot(lightDir.x, lightDir.y, lightDir.z) || 1;
  const ly = Math.max(minY, lightDir.y / len);
  return Math.min(maxL, Math.max(0, top - floorY) / ly);
}

/**
 * Can the shadow of a group (bounding sphere `center` / `radius`, highest point `top`) fall inside the view
 * bounded by `planes`, with the key light coming from `lightDir` (towards the light, as env.keyDir)?
 * True when in doubt.
 */
export function shadowReachesView(center: Vec3Like, radius: number, top: number, lightDir: Vec3Like, planes: readonly PlaneLike[], opts: ShadowCullOptions = {}): boolean {
  if (!(radius >= 0) || !Number.isFinite(center.x + center.y + center.z)) return true;
  const margin = opts.margin ?? SHADOW_CULL.margin;
  const len = Math.hypot(lightDir.x, lightDir.y, lightDir.z) || 1;
  const t = shadowSweepLength(Math.min(top, center.y + radius), lightDir, opts) / len;
  // The far end of the sweep: the sphere's centre carried down the light ray.
  const bx = center.x - lightDir.x * t;
  const by = center.y - lightDir.y * t;
  const bz = center.z - lightDir.z * t;
  const reach = radius + margin;
  for (const p of planes) {
    const n = p.normal;
    const da = n.x * center.x + n.y * center.y + n.z * center.z + p.constant;
    const db = n.x * bx + n.y * by + n.z * bz + p.constant;
    if (da < -reach && db < -reach) return false;
  }
  return true;
}

/**
 * The same question for the group's axis-aligned box `min`..`max`: the box swept along −lightDir down to the
 * floor (the convex hull of the box and the box carried by the top's sweep length), grown by the margin,
 * against the view's planes. True when in doubt.
 */
export function shadowBoxReachesView(min: Vec3Like, max: Vec3Like, lightDir: Vec3Like, planes: readonly PlaneLike[], opts: ShadowCullOptions = {}): boolean {
  if (!Number.isFinite(min.x + min.y + min.z + max.x + max.y + max.z) || min.x > max.x || min.y > max.y || min.z > max.z) return true;
  const margin = opts.margin ?? SHADOW_CULL.margin;
  const len = Math.hypot(lightDir.x, lightDir.y, lightDir.z) || 1;
  const t = shadowSweepLength(max.y, lightDir, opts) / len;
  const ox = -lightDir.x * t;
  const oy = -lightDir.y * t;
  const oz = -lightDir.z * t;
  for (const p of planes) {
    const n = p.normal;
    // The box's corner farthest along the plane's inner normal, at both ends of the sweep: the hull is
    // wholly outside the plane only if both are.
    const fx = n.x >= 0 ? max.x : min.x;
    const fy = n.y >= 0 ? max.y : min.y;
    const fz = n.z >= 0 ? max.z : min.z;
    const da = n.x * fx + n.y * fy + n.z * fz + p.constant;
    const db = da + n.x * ox + n.y * oy + n.z * oz;
    if (da < -margin && db < -margin) return false;
  }
  return true;
}
