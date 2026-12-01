/**
 * Brief BL: the holiday tree's shape — a tiered cone fir with emissive bulbs and a star on top,
 * parameterised by height. Kept isolated in this one file on purpose: the Town Square builder (Brief WL)
 * is making the big square tree in a small pure module of its own (suggested
 * `client/src/world/festiveTree.ts`, parameterised by height) and the owner wants the two trees to match.
 * After the WL merge this file should be replaced by that module (its constants and geometry builder),
 * keeping `festiveTreeBulbs` / `festiveTreeMesh` as thin adapters so seasonalMeshes.ts and bulbLayout.ts
 * do not change.
 *
 * Local frame: origin on the ground at the trunk, +Y up, +Z the piece's front (the star faces it).
 * The pot (BL's potted fir) is drawn by the caller below `base`.
 */
import { Color } from 'three';
import { T, box, cone, cyl, type AddOpts, type ColorLike, type GeoBuilder } from '../world/geom.js';

const FLAT: AddOpts = { ao: false, jitter: 0.03 };
const SOFT: AddOpts = { ao: false, jitter: 0.06, grad: 0.18 };

/** Shape constants (fractions of the tree's height above its base). */
export const FESTIVE_TREE = {
  /** Three tiers, widest at the bottom: [base y, height, radius] as fractions of the tree height. */
  tiers: [
    [0.06, 0.42, 0.31],
    [0.32, 0.38, 0.25],
    [0.56, 0.36, 0.17],
  ] as const,
  /** Trunk under the lowest tier. */
  trunk: { r: 0.04, h: 0.08 },
  /** Star centre (fraction of the height) and its ray length (metres per metre of height). */
  starY: 0.965,
  starRay: 0.075,
  /** Colours: needles (two shades), trunk, star gold. */
  colors: { fir: '#3f6a45', firDark: '#2f5236', trunk: '#6b4e36', star: '#e8c24a' },
  /** Festive bulbs: warm white, red, green, gold (no blue-white flashing). */
  festive: ['#ffd9a0', '#ff5a4a', '#62d46e', '#ffc23a'] as const,
} as const;

export interface TreeBulb {
  x: number;
  y: number;
  z: number;
  /** Bulb radius (metres). */
  size: number;
  /** 'bulb' = a string bulb; 'star' = the star's glow. */
  role: 'bulb' | 'star';
}

/**
 * Bulb spots on a tree `height` tall standing on `base` (metres): `count` bulbs wound in a spiral over the
 * tiers, just outside the needles, plus the star's glow. Pure and deterministic.
 */
export function festiveTreeBulbs(height: number, base = 0, count = 20): TreeBulb[] {
  const out: TreeBulb[] = [];
  const tiers = FESTIVE_TREE.tiers;
  const per = Math.ceil(count / tiers.length);
  let n = 0;
  tiers.forEach(([y0, h, r], ti) => {
    for (let k = 0; k < per && n < count; k++, n++) {
      // Along the tier's lower two thirds, a turn and a bit per tier (offset per tier so rows do not line up).
      const u = (k + 0.5) / per;
      const yy = y0 + h * (0.1 + 0.55 * u);
      const rr = r * (1 - (yy - y0) / h) + 0.012;
      const a = u * Math.PI * 2.6 + ti * 1.9;
      out.push({ x: Math.sin(a) * rr * height, y: base + yy * height, z: Math.cos(a) * rr * height, size: 0.022 * Math.min(1.6, height / 1.2), role: 'bulb' });
    }
  });
  out.push({ x: 0, y: base + FESTIVE_TREE.starY * height, z: 0, size: 0.034 * Math.min(1.6, height / 1.2), role: 'star' });
  return out;
}

/** The fir (trunk, three tiers) and the star, `height` tall on `base`, in the solid bucket. */
export function festiveTreeMesh(B: GeoBuilder, height: number, base = 0, fir: ColorLike = FESTIVE_TREE.colors.fir): void {
  const h = height;
  const t = FESTIVE_TREE.trunk;
  B.add('solid', cyl(t.r * h, t.r * h * 1.2, t.h * h, 6), FESTIVE_TREE.colors.trunk, T(0, base + (t.h * h) / 2, 0), FLAT);
  FESTIVE_TREE.tiers.forEach(([y0, th, r], i) => {
    const c = new Color(fir as Color).lerp(new Color(FESTIVE_TREE.colors.firDark), 0.25 - i * 0.12);
    B.add('solid', cone(r * h, th * h, 9), c, T(0, base + (y0 + th / 2) * h, 0, i * 0.35), SOFT);
  });
  // The star: five rays in the front plane around a small centre.
  const sy = base + FESTIVE_TREE.starY * h;
  const ray = FESTIVE_TREE.starRay * h;
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    B.add('solid', box(0.022 * h, ray, 0.018 * h), FESTIVE_TREE.colors.star, T(Math.sin(a) * ray * 0.5, sy + Math.cos(a) * ray * 0.5, 0, 0, 0, -a), FLAT);
  }
  B.add('solid', box(0.04 * h, 0.04 * h, 0.03 * h), FESTIVE_TREE.colors.star, T(0, sy, 0, 0, 0, Math.PI / 4), FLAT);
}
