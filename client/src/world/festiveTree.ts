/**
 * Cycle 08w (Brief WL, amendment A1): the holiday fir's look, one source for every tree of the season.
 * The Town Square's big tree (WinterLights) and the player-buildable holiday tree (Brief BL) share these
 * proportions, colours and the geometry builder, parameterised by height, so they match in style.
 *
 * Pure: no DOM, no React, no clock. Local frame: origin at the base of the trunk (centre of the
 * footprint), +Y up; `height` is from the base to the tip of the star.
 *  - `festiveTreeShape(h)`: the silhouette (trunk, stacked drooping tiers, star) as numbers;
 *  - `festiveTreeRadiusAt(shape, y)`: the foliage radius at a height (0 outside the foliage);
 *  - `addFestiveTree(B, h, opts)`: trunk + tiers merged into a GeoBuilder bucket (vertex colours, no AO,
 *    so it works in any frame; the caller's `B.at(...)` places it);
 *  - `festiveTreeBulbs(h, n)`: a spiral garland of n bulbs on the foliage surface (positions + colours);
 *  - `festiveStarRays(h)`: the star as six bulb instances (a core + five rays), for an instanced
 *    `bulbMaterial` layer: it glows with the bulbs, no extra geometry, no extra draw call.
 * Triangles (`festiveTreeTriangles`): 'mini' 154, 'low' 268, 'high' 616 (trunk + tiers; bulbs and star are instances).
 * A star ray or bulb is drawn as a unit icosahedron with matrix `T(x, y, z, yaw, 0, roll, sx, sy, sz)`
 * (geom.ts `T`; `festiveStarMatrix`).
 */
import { Matrix4 } from 'three';
import { cyl, lathe, T, type GeoBuilder } from './geom.js';

/** Colours and proportions (fractions of the height) of the holiday fir. */
export const FESTIVE_TREE = {
  needle: '#376b47',
  needleTip: '#53905a',
  trunk: '#5b402c',
  star: '#ffd25e',
  /** Bulb colours: warm white, red, green, gold (no blue-white). Garland bulbs cycle through them. */
  bulbs: ['#ffc77a', '#ff5446', '#6ad86e', '#ffd34f'] as readonly string[],
  /** Trunk radius / height; foliage starts at this fraction of the height. */
  trunkRadius: 0.045,
  foliageStart: 0.08,
  /** Foliage apex (the star sits on it) and the star's centre and radius. */
  apex: 0.9,
  starCentre: 0.945,
  starRadius: 0.055,
  /** Widest foliage radius (bottom tier) / height. */
  baseRadius: 0.34,
  /** Tier count by detail ('mini': small firs, e.g. on a cart or in a pot). */
  tiers: { mini: 3, low: 4, high: 5 },
  /** Lathe segments by detail. */
  segments: { mini: 6, low: 8, high: 12 },
} as const;

export type FestiveTreeDetail = 'mini' | 'low' | 'high';

export interface FestiveTreeTier {
  /** Bottom (the drooping lip) and top (the tip) of the tier, in the tree's frame. */
  y0: number;
  y1: number;
  /** Radius at the lip. */
  r: number;
}

export interface FestiveTreeShape {
  height: number;
  trunkRadius: number;
  /** Trunk from 0 up into the foliage. */
  trunkTop: number;
  foliageY0: number;
  apex: number;
  tiers: FestiveTreeTier[];
  star: { y: number; r: number };
}

/** The silhouette of a holiday fir `height` tall (base to star tip). */
export function festiveTreeShape(height: number, detail: FestiveTreeDetail = 'high'): FestiveTreeShape {
  const H = Math.max(0.2, height);
  const n = FESTIVE_TREE.tiers[detail];
  const y0 = FESTIVE_TREE.foliageStart * H;
  const apex = FESTIVE_TREE.apex * H;
  const span = apex - y0;
  const tiers: FestiveTreeTier[] = [];
  for (let i = 0; i < n; i++) {
    // Tiers overlap: each starts below the previous one's top, narrowing towards the apex.
    const lo = y0 + (span * i) / (n + 0.5);
    const hi = i === n - 1 ? apex : y0 + (span * (i + 1.7)) / (n + 0.5);
    const r = FESTIVE_TREE.baseRadius * H * (1 - (0.78 * i) / n);
    tiers.push({ y0: lo, y1: Math.min(apex, hi), r });
  }
  return {
    height: H,
    trunkRadius: FESTIVE_TREE.trunkRadius * H,
    trunkTop: y0 + span * 0.35,
    foliageY0: y0,
    apex,
    tiers,
    star: { y: FESTIVE_TREE.starCentre * H, r: FESTIVE_TREE.starRadius * H },
  };
}

/** Foliage radius at height y (the widest tier there; 0 below the foliage or above the apex). */
export function festiveTreeRadiusAt(shape: FestiveTreeShape, y: number): number {
  let r = 0;
  for (const t of shape.tiers) {
    if (y < t.y0 || y > t.y1) continue;
    r = Math.max(r, t.r * (1 - (y - t.y0) / (t.y1 - t.y0)));
  }
  return r;
}

/** The farthest any part (foliage, trunk, star) reaches from the tree's axis. */
export function festiveTreeMaxRadius(shape: FestiveTreeShape): number {
  return Math.max(shape.trunkRadius, shape.star.r, ...shape.tiers.map((t) => t.r));
}

/** One tier's profile for the lathe: tip, a slight outward bow, the drooping lip, the underside back in. */
function tierProfile(t: FestiveTreeTier, detail: FestiveTreeDetail): [number, number][] {
  const h = t.y1 - t.y0;
  // A concave upper surface, so the tiers read as stepped boughs rather than one smooth cone.
  if (detail !== 'high') return [[0.001, h], [t.r * 0.4, h * 0.5], [t.r, 0], [t.r * 0.6, h * 0.1], [0.001, h * 0.14]];
  return [[0.001, h], [t.r * 0.26, h * 0.62], [t.r * 0.68, h * 0.2], [t.r, 0], [t.r * 0.6, h * 0.1], [0.001, h * 0.14]];
}

/** Triangles `addFestiveTree` adds (trunk + tiers). */
export function festiveTreeTriangles(detail: FestiveTreeDetail = 'high'): number {
  const n = FESTIVE_TREE.tiers[detail];
  const seg = FESTIVE_TREE.segments[detail];
  const profile = detail === 'high' ? 6 : 5;
  const trunkSeg = trunkSegments(detail);
  return n * seg * (profile - 1) * 2 + trunkSeg * 2; // tiers + the open trunk's sides (its ends are hidden)
}

const trunkSegments = (d: FestiveTreeDetail): number => (d === 'high' ? 8 : d === 'low' ? 6 : 5);
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Add a holiday fir `height` tall to a GeoBuilder bucket (default 'solid'), in the builder's current frame.
 * Vertex colours only, `ao: false` (works in a piece's local frame). The star and the lights are not
 * geometry: draw them with `festiveStarRays` / `festiveTreeBulbs` as bulb instances.
 */
export function addFestiveTree(B: GeoBuilder, height: number, opts: { detail?: FestiveTreeDetail; bucket?: string } = {}): FestiveTreeShape {
  const detail = opts.detail ?? 'high';
  const bucket = opts.bucket ?? 'solid';
  const s = festiveTreeShape(height, detail);
  const trunkSeg = trunkSegments(detail);
  // Trunk: an open tube (its top is inside the foliage, its foot stands on whatever holds the tree).
  B.add(bucket, cyl(s.trunkRadius * 0.8, s.trunkRadius, s.trunkTop, trunkSeg, true), FESTIVE_TREE.trunk, T(0, s.trunkTop / 2, 0), { ao: false, jitter: 0.02 });
  s.tiers.forEach((t, i) => {
    const prof = tierProfile(t, detail);
    const key = `ftree${detail}${r3(t.r)},${r3(t.y1 - t.y0)}`;
    const shade = 1 - 0.08 * ((s.tiers.length - 1 - i) / s.tiers.length);
    B.add(bucket, lathe(key, prof, FESTIVE_TREE.segments[detail]), i === s.tiers.length - 1 ? FESTIVE_TREE.needleTip : FESTIVE_TREE.needle, T(0, t.y0, 0, i * 0.7), { ao: false, jitter: 0.05 * shade, grad: 0.35 });
  });
  return s;
}

export interface FestiveBulb {
  x: number;
  y: number;
  z: number;
  color: string;
}

/**
 * A spiral garland of `count` bulbs on the foliage surface (tree frame), bottom to top, `turns` times
 * round, colours cycling through FESTIVE_TREE.bulbs. Deterministic.
 */
export function festiveTreeBulbs(height: number, count: number, opts: { turns?: number; detail?: FestiveTreeDetail; offset?: number } = {}): FestiveBulb[] {
  const s = festiveTreeShape(height, opts.detail ?? 'high');
  const turns = opts.turns ?? 4.5;
  const out: FestiveBulb[] = [];
  const lo = s.foliageY0 + (s.apex - s.foliageY0) * 0.06;
  const hi = s.apex - (s.apex - s.foliageY0) * 0.1;
  for (let k = 0; k < count; k++) {
    const t = count === 1 ? 0.5 : k / (count - 1);
    const y = lo + (hi - lo) * t;
    const a = t * turns * Math.PI * 2 + (opts.offset ?? 0);
    // Sit on the surface (just outside it), never past the widest lip.
    const r = Math.max(0.02, festiveTreeRadiusAt(s, y)) * 0.97 + 0.015 * height;
    out.push({ x: Math.cos(a) * r, y, z: Math.sin(a) * r, color: FESTIVE_TREE.bulbs[k % FESTIVE_TREE.bulbs.length]! });
  }
  return out;
}

/** One bulb instance of the star: position, scale (of a unit icosahedron) and roll in the star's plane. */
export interface FestiveStarRay {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  /** Rotation about the star's facing axis (radians), then the star's yaw about Y. */
  roll: number;
  yaw: number;
}

/**
 * The star on the tip as six bulb instances: a round core and five pointed rays (stretched
 * icosahedra) in a vertical plane facing `yaw` (0 = facing +Z). Tree frame.
 */
export function festiveStarRays(height: number, yaw = 0): FestiveStarRay[] {
  const s = festiveTreeShape(height);
  const R = s.star.r;
  const out: FestiveStarRay[] = [{ x: 0, y: s.star.y, z: 0, sx: R * 0.42, sy: R * 0.42, sz: R * 0.3, roll: 0, yaw }];
  for (let k = 0; k < 5; k++) {
    const roll = (k / 5) * Math.PI * 2;
    // Ray centre halfway out along its direction (up first), in the plane facing `yaw`.
    const u = -Math.sin(roll) * R * 0.52;
    const w = Math.cos(roll) * R * 0.52;
    out.push({ x: u * Math.cos(yaw), y: s.star.y + w, z: -u * Math.sin(yaw), sx: R * 0.2, sy: R * 0.55, sz: R * 0.14, roll, yaw });
  }
  return out;
}

/** The instance matrix of a star ray (unit icosahedron), optionally offset (the tree's base in the world). */
export function festiveStarMatrix(r: FestiveStarRay, ox = 0, oy = 0, oz = 0, out = new Matrix4()): Matrix4 {
  return out.copy(T(ox + r.x, oy + r.y, oz + r.z, r.yaw, 0, r.roll, r.sx, r.sy, r.sz));
}
