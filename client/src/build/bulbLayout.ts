/**
 * Brief BL: where the bulbs of the built lights are (string lights, the wreath, the holiday tree) — pure
 * layout, no scene. BuiltBulbs.tsx draws them as one instanced layer with the world's `bulbMaterial`
 * (the Lamps.tsx bulbs' program: zero new programs); seasonalMeshes.ts draws the cords, sockets and
 * firs around the same spots.
 *
 *  - `bulbSpots(kind, variant)`: a piece's bulbs in its local frame (catalog conventions: wall mounts
 *    centred on the wall's centre line, the face at +Z = WALL_HALF; ground pieces on their base);
 *  - `layoutBulbs(pieces, …)`: the bulbs of every piece in world space, nearest to the camera focus
 *    first, at most the tier's cap; pieces hidden or cut by the built-interior cutaway give none.
 */
import { PIECES, WALL_HALF, type PieceKind } from '@elsewhere/shared';
import { FESTIVE_TREE, festiveStarRays, festiveTreeBulbs } from '../world/festiveTree.js';

export type BulbTier = 'high' | 'phone' | 'safe';
/** Bulbs drawn at most, per graphics tier (nearest to the focus first). */
export const BULB_CAPS: Readonly<Record<BulbTier, number>> = { high: 2048, phone: 512, safe: 256 };
/**
 * Triangles of one bulb per tier: an icosahedron (20) on high, an octahedron (8) on phone / safe — a 2-3 cm
 * bulb reads the same, and the staged scene stays inside the phone budget (client/test/builtBulbs.test.ts).
 */
export const BULB_TRIS: Readonly<Record<BulbTier, number>> = { high: 20, phone: 8, safe: 8 };
/** Phone / safe: bulb colours update at most this often (and only when the level moved), no twinkle. */
export const BULB_COLOR_HZ_LOW = 10;

export interface BulbSpot {
  x: number;
  y: number;
  z: number;
  /** Radius (metres). */
  size: number;
  /** CSS hex colour when lit. */
  color: string;
  /**
   * The holiday tree's star (Brief WL's festiveTree.ts `festiveStarRays`): a stretched, turned bulb — scale of
   * the unit bulb per axis (instead of `size`), roll in the star's plane and yaw (local frame).
   */
  ray?: { sx: number; sy: number; sz: number; roll: number; yaw: number };
}

/** Festive mixes: warm white, red, green, gold — never blue-white flashing (the Town Square tree's own). */
export const FESTIVE_MIX: readonly string[] = FESTIVE_TREE.bulbs;

/** String lights: the cord's ends and sag (local x along the wall). */
export const STRING_CORD = { x0: -0.95, x1: 0.95, top: 2.55, sag: 0.07, z: WALL_HALF + 0.035, drop: 0.04, bulbs: 10 } as const;
export const stringCordY = (x: number): number => STRING_CORD.top - STRING_CORD.sag * (1 - (x / STRING_CORD.x1) ** 2);
/** The wreath's ring on the wall face. */
export const WREATH_RING = { y: 1.7, z: WALL_HALF + 0.055, r: 0.215, bulbs: 8 } as const;
/**
 * The holiday tree: a pot this high, then the Town Square tree's fir (client/src/world/festiveTree.ts, detail
 * 'mini': the small potted fir) this tall from its base to the tip of its star.
 */
export const TREE_POT_H = 0.3;
export const TREE_FIR_H = 1.2;
export const TREE_DETAIL = 'mini' as const;
/** Garland bulbs on the tree; the star is six more bulb instances (a core and five rays): 20 in all. */
export const TREE_BULBS = 14;

const accentOf = (kind: PieceKind, variant: string): string => (PIECES[kind].variants.find((v) => v.id === variant) ?? PIECES[kind].variants[0]!).colors.accent ?? '#ffd9a0';
const isMixed = (variant: string) => variant === 'festive';

const cache = new Map<string, readonly BulbSpot[]>();
/** A piece's bulbs in its local frame (cached per kind + variant; empty for kinds without bulbs). */
export function bulbSpots(kind: PieceKind, variant: string): readonly BulbSpot[] {
  const key = `${kind}|${variant}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const accent = accentOf(kind, variant);
  const col = (i: number) => (isMixed(variant) ? FESTIVE_MIX[i % FESTIVE_MIX.length]! : accent);
  let out: BulbSpot[] = [];
  if (kind === 'string_lights') {
    const n = STRING_CORD.bulbs;
    const step = (STRING_CORD.x1 - STRING_CORD.x0) / n;
    for (let i = 0; i < n; i++) {
      const x = STRING_CORD.x0 + step * (i + 0.5);
      out.push({ x, y: stringCordY(x) - STRING_CORD.drop, z: STRING_CORD.z, size: 0.026, color: col(i) });
    }
  } else if (kind === 'wreath') {
    const n = WREATH_RING.bulbs;
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.5) / n) * Math.PI * 2;
      out.push({ x: Math.sin(a) * WREATH_RING.r, y: WREATH_RING.y + Math.cos(a) * WREATH_RING.r, z: WREATH_RING.z + 0.05, size: 0.02, color: variant === 'plaid' ? (i % 2 ? '#ffd9a0' : accent) : col(i) });
    }
  } else if (kind === 'holiday_tree') {
    out = festiveTreeBulbs(TREE_FIR_H, TREE_BULBS, { detail: TREE_DETAIL, turns: 2.5 }).map((b, i) => ({ x: b.x, y: TREE_POT_H + b.y, z: b.z, size: 0.022, color: isMixed(variant) ? b.color : col(i) }));
    for (const r of festiveStarRays(TREE_FIR_H)) out.push({ x: r.x, y: TREE_POT_H + r.y, z: r.z, size: Math.max(r.sx, r.sy, r.sz), color: FESTIVE_TREE.star, ray: { sx: r.sx, sy: r.sy, sz: r.sz, roll: r.roll, yaw: r.yaw } });
  }
  cache.set(key, out);
  return out;
}

/** Kinds whose bulbs this layer draws (the lantern is a lamp: halos and the glow bucket). */
export const BULB_KINDS: ReadonlySet<PieceKind> = new Set<PieceKind>(['string_lights', 'wreath', 'holiday_tree']);

export interface BulbPiece {
  id: string;
  kind: PieceKind;
  variant: string;
  x: number;
  y: number;
  z: number;
  rot: number;
}

export interface WorldBulb {
  x: number;
  y: number;
  z: number;
  size: number;
  color: string;
  /** The piece it belongs to. */
  id: string;
  /** A star ray: per-axis scale, roll and world yaw (see BulbSpot.ray). */
  ray?: { sx: number; sy: number; sz: number; roll: number; yaw: number };
}

export interface BulbLayout {
  bulbs: WorldBulb[];
  /** Pieces with bulbs (before the cap; hidden / cut ones excluded). */
  pieces: number;
  /** Bulbs before the cap. */
  wanted: number;
  cap: number;
}

/**
 * The bulbs of every light piece in world space, nearest to `focus` first (piece by piece), at most `cap`.
 * Pieces in `hidden` or `cut` (the built-interior cutaway: the camera-side walls of your room and what
 * hangs on them, everything above your storey) give no bulbs.
 */
export function layoutBulbs(all: Iterable<BulbPiece>, focus: { x: number; z: number }, cap: number, hidden: ReadonlySet<string> = new Set(), cut: ReadonlySet<string> = new Set()): BulbLayout {
  const list: { p: BulbPiece; d: number; spots: readonly BulbSpot[] }[] = [];
  let wanted = 0;
  for (const p of all) {
    if (!BULB_KINDS.has(p.kind) || hidden.has(p.id) || cut.has(p.id)) continue;
    const spots = bulbSpots(p.kind, p.variant);
    if (!spots.length) continue;
    list.push({ p, d: (p.x - focus.x) ** 2 + (p.z - focus.z) ** 2, spots });
    wanted += spots.length;
  }
  // Nearest first; ties by id so the layout is deterministic.
  list.sort((a, b) => a.d - b.d || (a.p.id < b.p.id ? -1 : a.p.id > b.p.id ? 1 : 0));
  const bulbs: WorldBulb[] = [];
  for (const { p, spots } of list) {
    const yaw = (((p.rot % 4) + 4) % 4) * (Math.PI / 2);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    for (const b of spots) {
      if (bulbs.length >= cap) break;
      // Local → world exactly as the build layer's instance matrices (makeRotationY(yaw)).
      const w: WorldBulb = { x: p.x + b.x * c + b.z * s, y: p.y + b.y, z: p.z - b.x * s + b.z * c, size: b.size, color: b.color, id: p.id };
      if (b.ray) w.ray = { ...b.ray, yaw: b.ray.yaw + yaw };
      bulbs.push(w);
    }
    if (bulbs.length >= cap) break;
  }
  return { bulbs, pieces: list.length, wanted, cap };
}

/**
 * Lit level of the bulbs from the world's evening glow (as the build lamps: env.glow > 0.04 → on), and the
 * brightness multiplier of a bulb's colour: small coloured glass by day, bright from dusk.
 */
export function bulbLevel(glow: number): number {
  return glow > 0.04 ? Math.min(1, glow * 1.25) : 0;
}
export function bulbBrightness(level: number): number {
  return 0.32 + level * 1.9;
}
