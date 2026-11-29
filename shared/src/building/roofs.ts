/**
 * House roofs: parametric roof params, edge coverage, the roof tool (rectangle spans) and joined L roofs.
 * Part of the building rulebook; import it through the barrel `../building.js`, never directly.
 */
import { CONFIG } from '../config.js';
import type { Vec2 } from '../math.js';
import { type PieceKind, PIECES } from './catalog.js';
import { type PieceLike, type Rect, footprintOf, rectsOverlap, expand, rectContains } from './geometry.js';
import type { PieceIndex } from './pieceIndex.js';
import { type PlacementContext, type PlacementResult, validatePlacement } from './validate.js';

// ---------------------------------------------------------------------------
// House roofs (parametric) and wall mounts
// ---------------------------------------------------------------------------

export type RoofStyle = 'gable' | 'hip';
/**
 * One whole roof over a rectangle of walls. In the piece's local frame the
 * ridge runs along local Z: `w` = span across the ridge (local X), `d` =
 * length along it (local Z), both measured between wall centre lines. rot 0 →
 * ridge along world Z, rot 1 → ridge along world X ("Rotate turns the ridge").
 */
export interface RoofParams {
  w: number;
  d: number;
  style: RoofStyle;
  /** 0 = gentle (≈ 32°), 1 = steep (≈ 42°). */
  pitch: 0 | 1;
  /** Eave overhang beyond the wall lines on every side (one of ROOF_OVERHANGS; default ROOF_OVERHANG). */
  overhang: number;
  /**
   * L roofs only (absent on every rectangle roof): the notch cut out of the w x d rectangle, as
   * [corner, a, b] — see RoofOutline. Stored as `l`.
   */
  outline?: RoofOutline;
}
export const ROOF_STYLES: readonly RoofStyle[] = ['gable', 'hip'];
/** Default eave overhang beyond the wall lines on every side (metres). */
export const ROOF_OVERHANG = 0.45;
/**
 * Allowed overhangs, widest first. The roof tool takes the widest one whose
 * eaves stay on buildable land, so a house built right up to a protected zone
 * still gets a roof (with shorter eaves) instead of a refusal.
 */
export const ROOF_OVERHANGS: readonly number[] = [0.45, 0.25, 0];
/** Rise per metre of half-span for each pitch. */
export const ROOF_PITCH_SLOPE = [0.62, 0.9] as const;

export function roofRise(r: RoofParams): number {
  // An L: the ridge height of the wider wing (both wings have the same pitch).
  if (r.outline) return (Math.max(r.w - r.outline[1], r.d - r.outline[2]) / 2) * ROOF_PITCH_SLOPE[r.pitch];
  return (r.w / 2) * ROOF_PITCH_SLOPE[r.pitch];
}

/** Parse/validate roof params (object from a request, or the stored JSON string). Null when invalid. */
export function parseRoofParams(v: unknown): RoofParams | null {
  let o: unknown = v;
  if (typeof v === 'string') {
    try {
      o = JSON.parse(v);
    } catch {
      return null;
    }
  }
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  const { minSpan, maxSpan } = CONFIG.building.roof;
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= minSpan && n <= maxSpan;
  if (!ok(r.w) || !ok(r.d)) return null;
  const style = r.style ?? r.s;
  if (style !== 'gable' && style !== 'hip') return null;
  const pitch = r.pitch ?? r.p;
  if (pitch !== 0 && pitch !== 1) return null;
  const over = r.overhang ?? r.o ?? ROOF_OVERHANG;
  if (typeof over !== 'number' || !ROOF_OVERHANGS.includes(over)) return null;
  const l = r.outline !== undefined ? r.outline : r.l;
  if (l === undefined) return { w: r.w, d: r.d, style, pitch, overhang: over };
  const outline = parseRoofOutline(l, r.w, r.d);
  return outline ? { w: r.w, d: r.d, style, pitch, overhang: over, outline } : null;
}
/** Stored form (the default overhang is left out, so roofs stored before it existed read the same). */
export function roofParamsString(r: Omit<RoofParams, 'overhang'> & { overhang?: number }): string {
  const o = r.overhang ?? ROOF_OVERHANG;
  return JSON.stringify({ w: r.w, d: r.d, s: r.style, p: r.pitch, ...(o !== ROOF_OVERHANG ? { o } : {}), ...(r.outline ? { l: [...r.outline] } : {}) });
}

function overlapArea(a: Rect, b: Rect): number {
  return Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)) * Math.max(0, Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ));
}
const area = (r: Rect) => (r.maxX - r.minX) * (r.maxZ - r.minZ);

/**
 * House roof support rule: the walls/pillars of the storey below run along at
 * least 3 of its 4 edges — an edge counts when at least half of its length is
 * walled (a wall end merely touching a corner does not count). Returns how
 * many edges are supported.
 */
export function roofEdgesSupported(fp: Rect, supports: readonly Pick<PieceLike, 'kind' | 'x' | 'z' | 'rot'>[]): number {
  const c = roofEdgeCoverage(fp, supports);
  return ROOF_SIDES.filter((k) => c[k] >= ROOF_EDGE_MIN).length;
}

/** A roof edge counts as walled when at least this fraction of it is. */
export const ROOF_EDGE_MIN = 0.5;
/** Sides of a roof rectangle: north = −Z (minZ), south = +Z, west = −X, east = +X (see math.ts). */
export type RoofSide = 'north' | 'south' | 'west' | 'east';
export const ROOF_SIDES: readonly RoofSide[] = ['north', 'south', 'west', 'east'];

/** How much of each edge of a roof rectangle is walled by `supports` (0..1 per side). */
export function roofEdgeCoverage(fp: Rect, supports: readonly Pick<PieceLike, 'kind' | 'x' | 'z' | 'rot'>[]): Record<RoofSide, number> {
  const m = 0.2;
  const along = (horizontal: boolean, line: number, a: number, b: number) => {
    const spans: [number, number][] = [];
    for (const q of supports) {
      const f = footprintOf(q);
      if (horizontal ? f.minZ - m <= line && f.maxZ + m >= line : f.minX - m <= line && f.maxX + m >= line) {
        const lo = Math.max(a, horizontal ? f.minX : f.minZ);
        const hi = Math.min(b, horizontal ? f.maxX : f.maxZ);
        if (hi > lo) spans.push([lo, hi]);
      }
    }
    spans.sort((p, q) => p[0] - q[0]);
    let covered = 0;
    let at = a;
    for (const [lo, hi] of spans) {
      const s0 = Math.max(lo, at);
      if (hi > s0) {
        covered += hi - s0;
        at = hi;
      }
    }
    return covered / (b - a);
  };
  return { north: along(true, fp.minZ, fp.minX, fp.maxX), south: along(true, fp.maxZ, fp.minX, fp.maxX), west: along(false, fp.minX, fp.minZ, fp.maxZ), east: along(false, fp.maxX, fp.minZ, fp.maxZ) };
}

// ---------------------------------------------------------------------------
// House-roof tool: find the rectangle of walls a roof should cover
// ---------------------------------------------------------------------------

/** A roof span in world terms: centre, extents between wall centre lines, and the storey it sits on. */
export interface RoofSpan {
  x: number;
  z: number;
  /** World X / Z extent between wall centre lines. */
  sx: number;
  sz: number;
  level: number;
  /** An L span (detectRoofOutline): the notch of the sx x sz rectangle, world frame (the roof goes on at rot 0). */
  outline?: RoofOutline;
}

/** Roof params for a span and a ridge choice (rot 0: ridge along world Z, rot 1: along world X). */
export function roofParamsFor(span: Pick<RoofSpan, 'sx' | 'sz' | 'outline'>, rot: number, style: RoofStyle, pitch: 0 | 1, overhang = ROOF_OVERHANG): RoofParams {
  // An L span is always placed at rot 0 (its outline fixes both ridges).
  if (span.outline) return { w: span.sx, d: span.sz, style, pitch, overhang, outline: span.outline };
  return rot % 2 === 0 ? { w: span.sx, d: span.sz, style, pitch, overhang } : { w: span.sz, d: span.sx, style, pitch, overhang };
}

/** How far outside a rectangle's wall lines a probe may be and still count as "this house" (the outer face and just beyond). */
const ROOF_PROBE_SLACK = 0.75;

/**
 * The roof rectangle around a point: among the rectangles whose sides lie on
 * the wall lines of one house — `ownerId`'s walls of storey `wallLevel` that
 * touch each other or end within a metre of each other (walls, window walls, doorways, pillars; the ends of walls
 * give lines too, so an open porch side still has one),
 * the ones containing `p` that the placement rule would accept (your walls
 * along at least three sides, each at least half walled — exactly
 * `roofEdgeCoverage` over the same supports `validatePlacement` uses). The
 * best one wins: most walled sides, then the most completely walled, then
 * the most metres of wall along its edges, then the smallest (so a garden wall touching a corner, a wall left out, an odd
 * 3 m side with a gap or a neighbouring house never confuse it). Null when
 * nothing qualifies. `minSides` 2 also finds a half-built house (for the
 * "which sides are open" message; the placement rule still needs 3).
 */
export function findRoofSpan<P extends PieceLike>(index: PieceIndex<P>, ownerId: string, p: Vec2, wallLevel: number, minSides = 3): RoofSpan | null {
  const { minSpan, maxSpan } = CONFIG.building.roof;
  const R = maxSpan + 1;
  const near = index.query({ minX: p.x - R, maxX: p.x + R, minZ: p.z - R, maxZ: p.z + R }).filter((q) => q.ownerId === ownerId && q.level === wallLevel && PIECES[q.kind].structural);
  if (!near.length) return null;
  // One house = walls that touch, or whose ENDS are within a metre of each other (the gap at the end of
  // an odd 3 m side). A wall merely pointing at the middle of another house's wall does not join it, so
  // separate houses never combine into one false rectangle.
  const ends = (q: P): Vec2[] => {
    if (q.kind === 'pillar') return [{ x: q.x, z: q.z }];
    const f = footprintOf(q);
    return q.rot % 2 === 1 ? [{ x: q.x, z: f.minZ }, { x: q.x, z: f.maxZ }] : [{ x: f.minX, z: q.z }, { x: f.maxX, z: q.z }];
  };
  const joined = (q: P, n: P) => rectsOverlap(expand(footprintOf(q), 0.2), footprintOf(n), 0) || ends(q).some((e) => ends(n).some((o) => Math.hypot(e.x - o.x, e.z - o.z) <= 1.05));
  const groups: P[][] = [];
  const seen = new Set<string>();
  for (const q0 of near) {
    if (seen.has(q0.id)) continue;
    const g: P[] = [];
    const queue = [q0];
    seen.add(q0.id);
    while (queue.length) {
      const q = queue.pop()!;
      g.push(q);
      for (const n of near) if (!seen.has(n.id) && joined(q, n)) {
        seen.add(n.id);
        queue.push(n);
      }
    }
    groups.push(g);
  }
  const half = (v: number) => Math.round(v * 2) / 2;
  const pairs = (vals: Set<number>, c: number): [number, number][] => {
    const v = [...vals].sort((a, b) => a - b);
    const out: [number, number][] = [];
    for (const a of v) for (const b of v) if (b - a >= minSpan && b - a <= maxSpan && Number.isInteger(b - a) && a <= c + ROOF_PROBE_SLACK && b >= c - ROOF_PROBE_SLACK) out.push([a, b]);
    return out;
  };
  const isSupport = (fp: Rect, q: P) => {
    const qfp = footprintOf(q);
    return rectsOverlap(expand(fp, 0.2), qfp, 0) && !rectsOverlap(expand(fp, -0.2), qfp, 0);
  };
  const better = (a: number[], b: number[]) => {
    for (let i = 0; i < a.length; i++) if (Math.abs(a[i]! - b[i]!) > 1e-6) return a[i]! > b[i]!;
    return false;
  };
  let best: { span: RoofSpan; key: number[] } | null = null;
  for (const group of groups) {
    const xs = new Set<number>();
    const zs = new Set<number>();
    for (const q of group) {
      const f = footprintOf(q);
      if (q.kind === 'pillar') {
        xs.add(half(q.x));
        zs.add(half(q.z));
      } else if (q.rot % 2 === 1) {
        xs.add(half(q.x));
        zs.add(half(f.minZ));
        zs.add(half(f.maxZ));
      } else {
        zs.add(half(q.z));
        xs.add(half(f.minX));
        xs.add(half(f.maxX));
      }
    }
    for (const [x0, x1] of pairs(xs, p.x))
      for (const [z0, z1] of pairs(zs, p.z)) {
        const fp: Rect = { minX: x0, maxX: x1, minZ: z0, maxZ: z1 };
        const cov = roofEdgeCoverage(fp, group.filter((q) => isSupport(fp, q)));
        const sides = ROOF_SIDES.filter((k) => cov[k] >= ROOF_EDGE_MIN).length;
        if (sides < minSides) continue;
        // Most walled sides; then the most closed (fractions: no roof running on over open ground);
        // then the most metres of wall (an open porch keeps the whole house, not half of it); then the smallest.
        // A half-built house (minSides < 3, red ghost only): the outline of the walls you have, i.e. metres first.
        const frac = ROOF_SIDES.reduce((a, k) => a + Math.min(1, cov[k]), 0);
        const metres = (cov.north + cov.south) * (x1 - x0) + (cov.west + cov.east) * (z1 - z0);
        const area = (x1 - x0) * (z1 - z0);
        const key = minSides >= 3 ? [sides, frac, metres, -area] : [sides, metres, frac, -area];
        if (!best || better(key, best.key)) best = { span: { x: (x0 + x1) / 2, z: (z0 + z1) / 2, sx: x1 - x0, sz: z1 - z0, level: wallLevel + 1 }, key };
      }
  }
  return best?.span ?? null;
}

/**
 * The roof for a set of probe points (where the cursor points, NEAREST THE
 * CAMERA FIRST: the wall it hit, the cursor ray at your storeys' wall-top and
 * mid-wall heights, the ground): for the first probe that lies in a house of
 * yours, the TOP storey of that house's walls that forms a roof rectangle
 * around it. Roofs go on top — pointing at the ground floor of a two-storey
 * house roofs the house, not the first floor — and a probe further along the
 * ray (a house behind) only counts when the nearer ones find nothing.
 */
export function roofSpanAt<P extends PieceLike>(index: PieceIndex<P>, ownerId: string, probes: readonly Vec2[], minSides = 3): RoofSpan | null {
  for (const p of probes) {
    for (let level = CONFIG.building.maxLevel - 1; level >= 0; level--) {
      const s = findRoofSpan(index, ownerId, p, level, minSides);
      if (s) return s;
    }
  }
  return null;
}

/**
 * The placement the roof tool offers for a span: the widest eaves that stay
 * on buildable land, validated by `validatePlacement` — the same predicate the
 * server runs, so a green ghost is a roof the server accepts (barring
 * server-only checks: rate limit, caps, blocked players). When no overhang
 * works the result is the refusal with the default eaves.
 */
export function fitRoof<P extends PieceLike>(span: RoofSpan, rot: number, style: RoofStyle, pitch: 0 | 1, variant: string, ctx: PlacementContext<P>): PlacementResult {
  let first: PlacementResult | null = null;
  for (const o of ROOF_OVERHANGS) {
    const r = roofParamsFor(span, rot, style, pitch, o);
    const res = validatePlacement({ kind: 'house_roof', variant, x: span.x, z: span.z, rot: span.outline ? 0 : rot % 2, level: span.level, params: { w: r.w, d: r.d, style: r.style, pitch: r.pitch, overhang: o, ...(r.outline ? { outline: r.outline } : {}) } }, ctx);
    if (res.ok) return res;
    first ??= res;
    // Only the eaves can be shortened: anything else is not about where the eaves reach.
    if (res.reason !== 'protected' && res.reason !== 'out_of_bounds' && res.reason !== 'water') break;
  }
  return first!;
}

/** Two-corner span (fallback): corners on wall centre lines (whole metres). */
export function roofSpanFromCorners(a: Vec2, b: Vec2, level: number): RoofSpan | null {
  const x0 = Math.round(Math.min(a.x, b.x));
  const x1 = Math.round(Math.max(a.x, b.x));
  const z0 = Math.round(Math.min(a.z, b.z));
  const z1 = Math.round(Math.max(a.z, b.z));
  const { minSpan, maxSpan } = CONFIG.building.roof;
  const sx = x1 - x0;
  const sz = z1 - z0;
  if (sx < minSpan || sz < minSpan || sx > maxSpan || sz > maxSpan) return null;
  return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, sx, sz, level };
}

// ---------------------------------------------------------------------------
// Joined L roofs (cycle 05 LR): one house roof over an L-shaped house
// ---------------------------------------------------------------------------
//
// An L roof is a house roof whose params carry an `outline`: the w x d
// rectangle (local frame, wall centre lines) with one corner cut away.
// [corner, a, b]: the corner of the notch (0: +X+Z, 1: −X+Z, 2: −X−Z,
// 3: +X−Z) and its size along local X (a) and local Z (b), whole metres, so
// all six corners lie on the 0.5 m grid whenever the rectangle's do. The two
// wings: wing A runs the full length along local X (ridge along X, span
// d − b), wing B the full length along local Z (ridge along Z, span w − a);
// both ≥ CONFIG.building.roof.minSpan, each at least as long as it is wide.
// Both wings have the same pitch; the ridge height is the wider wing's
// (roofRise). Every other shape keeps rectangle roofs (no outline), whose
// params, footprint and rules are exactly as before.

/** The notch of an L roof: [corner 0..3, a (local X), b (local Z)] in whole metres. */
export type RoofOutline = [corner: 0 | 1 | 2 | 3, a: number, b: number];
/** Sign of the notch corner per `corner` (local X, local Z). */
const L_CORNER: readonly (readonly [number, number])[] = [
  [1, 1],
  [-1, 1],
  [-1, -1],
  [1, -1],
];
/** An L roof rests on your walls along at least this many of its six edges (one open side: a porch). */
export const L_ROOF_MIN_SIDES = 5;

/** Validate an L outline for a w x d roof (null when invalid). */
export function parseRoofOutline(v: unknown, w: number, d: number): RoofOutline | null {
  if (!Array.isArray(v) || v.length !== 3) return null;
  const [q, a, b] = v as unknown[];
  if (q !== 0 && q !== 1 && q !== 2 && q !== 3) return null;
  if (typeof a !== 'number' || typeof b !== 'number' || !Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < 1) return null;
  const { minSpan } = CONFIG.building.roof;
  // Wings at least minSpan wide, and each wing at least as long as it is wide (else it is no L).
  if (w - a < minSpan || d - b < minSpan || w < d - b || d < w - a) return null;
  return [q, a, b];
}

/** Map a local vector of a piece at rot to world (quarter turns, as footprintOf / yawOfRot). */
function rotLocal(v: Vec2, rot: number): Vec2 {
  const k = ((rot % 4) + 4) % 4;
  return k === 0 ? { x: v.x, z: v.z } : k === 1 ? { x: v.z, z: -v.x } : k === 2 ? { x: -v.x, z: -v.z } : { x: -v.z, z: v.x };
}
/** Map a local rectangle of a piece at (x, z, rot) to world. */
function worldRect(r: Rect, x: number, z: number, rot: number): Rect {
  const a = rotLocal({ x: r.minX, z: r.minZ }, rot);
  const b = rotLocal({ x: r.maxX, z: r.maxZ }, rot);
  return { minX: x + Math.min(a.x, b.x), maxX: x + Math.max(a.x, b.x), minZ: z + Math.min(a.z, b.z), maxZ: z + Math.max(a.z, b.z) };
}

/** The rectangles of an L roof in its LOCAL frame (wall centre lines): both full wings, B's part beyond A, the notch. */
export function roofOutlineRects(r: Pick<RoofParams, 'w' | 'd'> & { outline: RoofOutline }): { a: Rect; b: Rect; bOnly: Rect; notch: Rect } {
  const [q, na, nb] = r.outline;
  const [sx, sz] = L_CORNER[q]!;
  const hw = r.w / 2;
  const hd = r.d / 2;
  // The notch's range on one axis, or the range of the wing away from it.
  const span = (s: number, h: number, n: number, notch: boolean): [number, number] => (notch ? (s > 0 ? [h - n, h] : [-h, -h + n]) : s > 0 ? [-h, h - n] : [-h + n, h]);
  const [nx0, nx1] = span(sx, hw, na, true);
  const [nz0, nz1] = span(sz, hd, nb, true);
  const [az0, az1] = span(sz, hd, nb, false);
  const [bx0, bx1] = span(sx, hw, na, false);
  return {
    a: { minX: -hw, maxX: hw, minZ: az0, maxZ: az1 },
    b: { minX: bx0, maxX: bx1, minZ: -hd, maxZ: hd },
    bOnly: { minX: bx0, maxX: bx1, minZ: nz0, maxZ: nz1 },
    notch: { minX: nx0, maxX: nx1, minZ: nz0, maxZ: nz1 },
  };
}

/** The six corners of an L roof's outline in its local frame (wall centre lines), in order round the outline. */
export function roofOutlineCorners(r: Pick<RoofParams, 'w' | 'd'> & { outline: RoofOutline }): Vec2[] {
  const [q, a, b] = r.outline;
  const [sx, sz] = L_CORNER[q]!;
  const X = (sx * r.w) / 2;
  const Z = (sz * r.d) / 2;
  const Xi = X - sx * a;
  const Zi = Z - sz * b;
  return [
    { x: -X, z: -Z },
    { x: X, z: -Z },
    { x: X, z: Zi },
    { x: Xi, z: Zi },
    { x: Xi, z: Z },
    { x: -X, z: Z },
  ];
}

type PartsPiece = Pick<PieceLike, 'kind' | 'x' | 'z' | 'rot'> & { params?: string | undefined };
/** The L params of a piece, or null (any other piece, every rectangle roof). */
function lParamsOf(p: PartsPiece): (RoofParams & { outline: RoofOutline }) | null {
  if (PIECES[p.kind].param !== 'roof' || !p.params) return null;
  const r = parseRoofParams(p.params);
  return r?.outline ? (r as RoofParams & { outline: RoofOutline }) : null;
}

/**
 * The rectangles whose union is what a piece covers: two for an L roof (wing A
 * and the part of wing B beyond it — disjoint, so the empty notch is never
 * covered), else its footprint alone. Used by the roof clash rule, the built
 * interiors' cover collection and so the homes room; `footprintOf` stays the
 * bounding box for everything else (index, range, picking, fade).
 */
export function footprintPartsOf(p: PartsPiece): Rect[] {
  const r = lParamsOf(p);
  if (!r) return [footprintOf(p)];
  const l = roofOutlineRects(r);
  return [worldRect(l.a, p.x, p.z, p.rot), worldRect(l.bOnly, p.x, p.z, p.rot)];
}

/** An axis-aligned edge of a roof outline in world terms: along X (`horizontal`) at z = line, or along Z at x = line, from lo to hi. */
export interface OutlineEdge {
  horizontal: boolean;
  line: number;
  lo: number;
  hi: number;
  /** Outward normal (unit, axis-aligned). */
  out: Vec2;
}

/** The six edges of an L roof's outline in world terms (wall centre lines); empty for any other piece. */
export function roofOutlineEdges(p: PartsPiece): OutlineEdge[] {
  const r = lParamsOf(p);
  if (!r) return [];
  const l = roofOutlineRects(r);
  const arms = [worldRect(l.a, p.x, p.z, p.rot), worldRect(l.b, p.x, p.z, p.rot)];
  const cs = roofOutlineCorners(r).map((c) => {
    const m = rotLocal(c, p.rot);
    return { x: p.x + m.x, z: p.z + m.z };
  });
  const inside = (q: Vec2) => arms.some((a) => rectContains(a, q, 0.01));
  return cs.map((c, i) => {
    const n = cs[(i + 1) % cs.length]!;
    const horizontal = Math.abs(c.z - n.z) < 1e-9;
    const line = horizontal ? c.z : c.x;
    const lo = horizontal ? Math.min(c.x, n.x) : Math.min(c.z, n.z);
    const hi = horizontal ? Math.max(c.x, n.x) : Math.max(c.z, n.z);
    const mid = (lo + hi) / 2;
    const plus = !inside(horizontal ? { x: mid, z: line + 0.3 } : { x: line + 0.3, z: mid });
    return { horizontal, line, lo, hi, out: horizontal ? { x: 0, z: plus ? 1 : -1 } : { x: plus ? 1 : -1, z: 0 } };
  });
}

/** Fraction of an outline edge walled by footprints `fps` (the rule of roofEdgeCoverage: within 0.2 m of the line). */
function edgeCover(fps: readonly Rect[], horizontal: boolean, line: number, a: number, b: number): number {
  const m = 0.2;
  const spans: [number, number][] = [];
  for (const f of fps) {
    if (horizontal ? f.minZ - m <= line && f.maxZ + m >= line : f.minX - m <= line && f.maxX + m >= line) {
      const lo = Math.max(a, horizontal ? f.minX : f.minZ);
      const hi = Math.min(b, horizontal ? f.maxX : f.maxZ);
      if (hi > lo) spans.push([lo, hi]);
    }
  }
  spans.sort((p, q) => p[0] - q[0]);
  let covered = 0;
  let at = a;
  for (const [lo, hi] of spans) {
    const s0 = Math.max(lo, at);
    if (hi > s0) {
      covered += hi - s0;
      at = hi;
    }
  }
  return b - a > 1e-9 ? covered / (b - a) : 0;
}

/** How much of each of the six edges of an L roof is walled by `supports` (0..1 per edge, in outline order). */
export function roofOutlineCoverage(edges: readonly OutlineEdge[], supports: readonly Pick<PieceLike, 'kind' | 'x' | 'z' | 'rot'>[]): number[] {
  const fps = supports.map((q) => footprintOf(q));
  return edges.map((e) => edgeCover(fps, e.horizontal, e.line, e.lo, e.hi));
}

/** supportsOf, roof branch: does a house roof (footprint fp) rest on the structural piece with footprint qfp? */
export function roofRestsOn(p: PartsPiece, fp: Rect, qfp: Rect): boolean {
  const r = lParamsOf(p);
  // A rectangle roof: exactly the rule as before.
  if (!r) return rectsOverlap(expand(fp, 0.2), qfp, 0) && !rectsOverlap(expand(fp, -0.2), qfp, 0);
  // An L: within 0.2 m of one of its six edges, and not standing inside either wing.
  const l = roofOutlineRects(r);
  const arms = [worldRect(l.a, p.x, p.z, p.rot), worldRect(l.b, p.x, p.z, p.rot)];
  const strip = (e: OutlineEdge): Rect => (e.horizontal ? { minX: e.lo - 0.2, maxX: e.hi + 0.2, minZ: e.line - 0.2, maxZ: e.line + 0.2 } : { minX: e.line - 0.2, maxX: e.line + 0.2, minZ: e.lo - 0.2, maxZ: e.hi + 0.2 });
  return roofOutlineEdges(p).some((e) => rectsOverlap(strip(e), qfp, 0)) && !arms.some((a) => rectsOverlap(expand(a, -0.2), qfp, 0));
}

/** The house-roof support rule: a rectangle on ≥ 3 of its 4 edges, an L on ≥ 5 of its 6, each edge at least half walled by `own`. */
export function roofSupportedBy(p: PartsPiece, own: readonly Pick<PieceLike, 'kind' | 'x' | 'z' | 'rot'>[]): boolean {
  if (!lParamsOf(p)) return roofEdgesSupported(footprintOf(p), own) >= 3;
  return roofOutlineCoverage(roofOutlineEdges(p), own).filter((c) => c >= ROOF_EDGE_MIN).length >= L_ROOF_MIN_SIDES;
}

const sideName = (n: Vec2): RoofSide => (n.z < 0 ? 'north' : n.z > 0 ? 'south' : n.x < 0 ? 'west' : 'east');
/** The specific refusal for an L roof without enough of your walls along its outline. */
export function lRoofSupportRefusal<P extends PieceLike>(p: PartsPiece, all: readonly P[], own: readonly P[]): PlacementResult {
  const edges = roofOutlineEdges(p);
  if (roofOutlineCoverage(edges, all).filter((c) => c >= ROOF_EDGE_MIN).length >= L_ROOF_MIN_SIDES) return { ok: false, reason: 'not_your_support', label: 'Some of these walls are someone else’s — a roof rests on your own walls' };
  const cov = roofOutlineCoverage(edges, own);
  const open = [...new Set(edges.filter((_, i) => cov[i]! < ROOF_EDGE_MIN).map((e) => sideName(e.out)))];
  const names = open.length > 2 ? `${open.slice(0, -1).join(', ')} and ${open[open.length - 1]}` : open.join(' and ');
  return { ok: false, reason: 'unsupported', label: `An L roof needs your walls on five of its six sides — the ${names} ${open.length > 1 ? 'sides are' : 'side is'} open` };
}

/** Total area shared by two sets of rectangles (each set disjoint) / the area of one set. */
export function partsOverlapArea(a: readonly Rect[], b: readonly Rect[]): number {
  let s = 0;
  for (const r of a) for (const q of b) s += overlapArea(r, q);
  return s;
}
export function partsArea(a: readonly Rect[]): number {
  return a.reduce((s, r) => s + area(r), 0);
}

/**
 * Does an L outline (edge coverage `cov`) take in the whole house whose wall
 * footprints are `fps`? Not when the house goes on past one of its outer
 * corners (a wall carrying an outer edge on beyond the corner: a T, or a
 * longer arm), nor when its one open edge is a false one (a wall of the house
 * stands inside the L parallel to it, within 2.5 m — the real edge, set back).
 */
function lOutlineIsTheHouse(p: PartsPiece, cov: readonly number[], fps: readonly Rect[]): boolean {
  const edges = roofOutlineEdges(p);
  const r = lParamsOf(p)!;
  const l = roofOutlineRects(r);
  const arms = [worldRect(l.a, p.x, p.z, p.rot), worldRect(l.b, p.x, p.z, p.rot)];
  const runsAlong = (f: Rect, horizontal: boolean, line: number) => (horizontal ? f.maxX - f.minX > f.maxZ - f.minZ && f.minZ - 0.2 <= line && f.maxZ + 0.2 >= line : f.maxZ - f.minZ > f.maxX - f.minX && f.minX - 0.2 <= line && f.maxX + 0.2 >= line);
  for (const e of edges) {
    // Each end of the edge that is an outer corner: the L turns there, so no wall may carry the line on outwards.
    for (const [end, dir] of [
      [e.lo, -1],
      [e.hi, 1],
    ] as const) {
      const beyond = e.horizontal ? { x: end + dir * 0.6, z: e.line } : { x: e.line, z: end + dir * 0.6 };
      const outer = !arms.some((a) => rectContains(a, { x: beyond.x - e.out.x * 0.3, z: beyond.z - e.out.z * 0.3 }, 0));
      if (!outer) continue;
      for (const f of fps) {
        if (!runsAlong(f, e.horizontal, e.line)) continue;
        const lo = e.horizontal ? f.minX : f.minZ;
        const hi = e.horizontal ? f.maxX : f.maxZ;
        if (dir < 0 ? lo < end - 0.5 && hi > end - 0.3 : hi > end + 0.5 && lo < end + 0.3) return false;
      }
    }
  }
  const open = cov.findIndex((c) => c < ROOF_EDGE_MIN);
  if (open >= 0) {
    const e = edges[open]!;
    for (const f of fps) {
      const horizontalWall = f.maxX - f.minX > f.maxZ - f.minZ;
      if (horizontalWall !== e.horizontal) continue;
      const at = e.horizontal ? (f.minZ + f.maxZ) / 2 : (f.minX + f.maxX) / 2;
      const inward = (e.line - at) * (e.horizontal ? e.out.z : e.out.x);
      if (inward < 0.5 || inward > 2.5) continue;
      const c = { x: (f.minX + f.maxX) / 2, z: (f.minZ + f.maxZ) / 2 };
      if (!arms.some((a) => rectContains(a, c, 0.2))) continue;
      const lo = Math.max(e.lo, e.horizontal ? f.minX : f.minZ);
      const hi = Math.min(e.hi, e.horizontal ? f.maxX : f.maxZ);
      if (hi - lo >= ROOF_EDGE_MIN * (e.hi - e.lo)) return false;
    }
  }
  return true;
}

/**
 * The L roof around a point (the roof tool tries this before findRoofSpan):
 * among the L outlines whose edges lie on the wall lines of one house of
 * `ownerId`'s at storey `wallLevel` (grouped as findRoofSpan groups them) and
 * that contain `p` (not in the notch), the ones that really are an L:
 *  - your walls along at least five of the six edges, each at least half
 *    walled — exactly the rule validatePlacement applies to the result;
 *  - the notch is open (its two outer sides are not walled — else it is a
 *    rectangle house with a room in the corner) and no wall runs across
 *    between the wings (else they are two rooms, roofed one by one);
 *  - it is the whole house: no wall carries an outer edge on past a corner
 *    (a T, a U, a longer arm) and an open edge is not a false one
 *    (lOutlineIsTheHouse);
 *  - no house roof is on the storey above yet (an L already roofed with two
 *    rectangle roofs, or half of it, keeps today's rectangle tool).
 * Ranked as findRoofSpan ranks rectangles. Null when none: the caller falls
 * back to the rectangle. The span is in world terms and goes on at rot 0.
 */
export function detectRoofOutline<P extends PieceLike>(index: PieceIndex<P>, ownerId: string, p: Vec2, wallLevel: number): RoofSpan | null {
  const { minSpan, maxSpan } = CONFIG.building.roof;
  const R = maxSpan + 1;
  const area0 = { minX: p.x - R, maxX: p.x + R, minZ: p.z - R, maxZ: p.z + R };
  const near = index.query(area0).filter((q) => q.ownerId === ownerId && q.level === wallLevel && PIECES[q.kind].structural);
  if (near.length < 5) return null;
  // Grouped exactly as findRoofSpan groups them (footprints and ends computed once).
  const fpOf = new Map(near.map((q) => [q.id, footprintOf(q)] as const));
  const endsOf = new Map(
    near.map((q) => {
      const f = fpOf.get(q.id)!;
      const e: Vec2[] = q.kind === 'pillar' ? [{ x: q.x, z: q.z }] : q.rot % 2 === 1 ? [{ x: q.x, z: f.minZ }, { x: q.x, z: f.maxZ }] : [{ x: f.minX, z: q.z }, { x: f.maxX, z: q.z }];
      return [q.id, e] as const;
    }),
  );
  const joined = (q: P, n: P) => rectsOverlap(expand(fpOf.get(q.id)!, 0.2), fpOf.get(n.id)!, 0) || endsOf.get(q.id)!.some((e) => endsOf.get(n.id)!.some((o) => Math.hypot(e.x - o.x, e.z - o.z) <= 1.05));
  const groups: P[][] = [];
  const seen = new Set<string>();
  for (const q0 of near) {
    if (seen.has(q0.id)) continue;
    const g: P[] = [];
    const queue = [q0];
    seen.add(q0.id);
    while (queue.length) {
      const q = queue.pop()!;
      g.push(q);
      for (const n of near)
        if (!seen.has(n.id) && joined(q, n)) {
          seen.add(n.id);
          queue.push(n);
        }
    }
    groups.push(g);
  }
  const half = (v: number) => Math.round(v * 2) / 2;
  const slack = ROOF_PROBE_SLACK;
  const roofsAbove = index.query(area0).filter((q) => q.level === wallLevel + 1 && PIECES[q.kind].layer === 'roof');
  const lPiece = (span: RoofSpan) => ({ kind: 'house_roof' as PieceKind, x: span.x, z: span.z, rot: 0, params: roofParamsString({ w: span.sx, d: span.sz, style: 'gable', pitch: 0, outline: span.outline! }) });
  type Cand = { span: RoofSpan; key: number[]; group: P[] };
  const cands: Cand[] = [];
  let budget = 400_000;
  for (const group of groups) {
    if (group.length < 5) continue;
    const xsSet = new Set<number>();
    const zsSet = new Set<number>();
    for (const q of group) {
      const f = footprintOf(q);
      if (q.kind === 'pillar') {
        xsSet.add(half(q.x));
        zsSet.add(half(q.z));
      } else if (q.rot % 2 === 1) {
        xsSet.add(half(q.x));
        zsSet.add(half(f.minZ));
        zsSet.add(half(f.maxZ));
      } else {
        zsSet.add(half(q.z));
        xsSet.add(half(f.minX));
        xsSet.add(half(f.maxX));
      }
    }
    const xs = [...xsSet].sort((a, b) => a - b);
    const zs = [...zsSet].sort((a, b) => a - b);
    const N = 32;
    if (xs.length > N || zs.length > N) continue;
    // Coverage of outline edges by the walls running along them (memoised per segment between two lines).
    const fps = group.map((q) => footprintOf(q));
    const alongX = fps.filter((f) => f.maxX - f.minX >= f.maxZ - f.minZ - 1e-6);
    const alongZ = fps.filter((f) => f.maxZ - f.minZ >= f.maxX - f.minX - 1e-6);
    const memo = new Float64Array(2 * N * N * N).fill(-1);
    const cover = (horizontal: boolean, li: number, i: number, j: number): number => {
      const u = i < j ? i : j;
      const v = i < j ? j : i;
      const k = ((horizontal ? N : 0) + li) * N * N + u * N + v;
      let c = memo[k]!;
      if (c < 0) {
        c = horizontal ? edgeCover(alongX, true, zs[li]!, xs[u]!, xs[v]!) : edgeCover(alongZ, false, xs[li]!, zs[u]!, zs[v]!);
        memo[k] = c;
      }
      return c;
    };
    const okSpan = (s: number) => s >= minSpan && s <= maxSpan && Number.isInteger(s);
    for (let i0 = 0; i0 < xs.length; i0++)
      for (let i1 = i0 + 1; i1 < xs.length; i1++) {
        const x0 = xs[i0]!;
        const x1 = xs[i1]!;
        if (!okSpan(x1 - x0) || x0 > p.x + slack || x1 < p.x - slack) continue;
        for (let k0 = 0; k0 < zs.length; k0++)
          for (let k1 = k0 + 1; k1 < zs.length; k1++) {
            const z0 = zs[k0]!;
            const z1 = zs[k1]!;
            if (!okSpan(z1 - z0) || z0 > p.z + slack || z1 < p.z - slack) continue;
            const w = x1 - x0;
            const d = z1 - z0;
            for (const corner of [0, 1, 2, 3] as const) {
              const [sx, sz] = L_CORNER[corner]!;
              // Line indices: the bbox sides away from the notch (full edges) and beside it.
              const kFull = sz > 0 ? k0 : k1;
              const iFull = sx > 0 ? i0 : i1;
              const kNotch = sz > 0 ? k1 : k0;
              const iNotch = sx > 0 ? i1 : i0;
              const fullX = cover(true, kFull, i0, i1);
              const fullZ = cover(false, iFull, k0, k1);
              // At most one of the six edges may be open.
              if (fullX < ROOF_EDGE_MIN && fullZ < ROOF_EDGE_MIN) continue;
              for (let ir = i0 + 1; ir < i1 && budget > 0; ir++)
                for (let kr = k0 + 1; kr < k1 && budget > 0; kr++) {
                  budget--;
                  const xr = xs[ir]!;
                  const zr = zs[kr]!;
                  const a = sx > 0 ? x1 - xr : xr - x0;
                  const b = sz > 0 ? z1 - zr : zr - z0;
                  // A valid outline (parseRoofOutline's rule, without allocating).
                  if (!Number.isInteger(a) || !Number.isInteger(b) || w - a < minSpan || d - b < minSpan || w < d - b || d < w - a) continue;
                  // The point is in the L, not deep in the notch (the notch: between the inner lines and the bbox corner).
                  const nx0 = Math.min(xr, sx > 0 ? x1 : x0);
                  const nx1 = Math.max(xr, sx > 0 ? x1 : x0);
                  const nz0 = Math.min(zr, sz > 0 ? z1 : z0);
                  const nz1 = Math.max(zr, sz > 0 ? z1 : z0);
                  if (p.x >= nx0 + slack && p.x <= nx1 - slack && p.z >= nz0 + slack && p.z <= nz1 - slack) continue;
                  // The six edges: full along X, the end of wing A beside the notch, the notch's two sides, the end of wing B, full along Z.
                  const cov = [fullX, cover(false, iNotch, kFull, kr), cover(true, kr, ir, iNotch), cover(false, ir, kr, kNotch), cover(true, kNotch, iFull, ir), fullZ];
                  const sides = cov.filter((c) => c >= ROOF_EDGE_MIN).length;
                  if (sides < L_ROOF_MIN_SIDES) continue;
                  // The notch is open (its outer sides are not walled) and nothing divides the wings.
                  if (cover(true, kNotch, ir, iNotch) >= ROOF_EDGE_MIN || cover(false, iNotch, kr, kNotch) >= ROOF_EDGE_MIN) continue;
                  if (cover(false, ir, kFull, kr) >= ROOF_EDGE_MIN || cover(true, kr, iFull, ir) >= ROOF_EDGE_MIN) continue;
                  const span: RoofSpan = { x: (x0 + x1) / 2, z: (z0 + z1) / 2, sx: w, sz: d, level: wallLevel + 1, outline: [corner, a, b] };
                  const l = roofOutlineRects({ w, d, outline: span.outline! });
                  if (![l.a, l.b].some((r) => rectContains(expand(worldRect(r, span.x, span.z, 0), slack), p))) continue;
                  const parts = footprintPartsOf(lPiece(span));
                  if (roofsAbove.some((q) => partsOverlapArea(parts, footprintPartsOf(q)) > 0.05)) continue;
                  if (!lOutlineIsTheHouse(lPiece(span), cov, fps)) continue;
                  const lens = [w, d - b, a, b, w - a, d];
                  const frac = cov.reduce((s, c) => s + Math.min(1, c), 0);
                  const metres = cov.reduce((s, c, i) => s + c * lens[i]!, 0);
                  cands.push({ span, key: [sides, frac, metres, -partsArea(parts)], group });
                }
            }
          }
      }
  }
  cands.sort((u, v) => {
    for (let i = 0; i < u.key.length; i++) if (Math.abs(u.key[i]! - v.key[i]!) > 1e-6) return v.key[i]! - u.key[i]!;
    return 0;
  });
  // The exact placement rule (supports as supportsOf finds them), best candidate first.
  for (const c of cands.slice(0, 8)) {
    const lp = lPiece(c.span);
    const fp = footprintOf(lp);
    const own = c.group.filter((q) => roofRestsOn(lp, fp, footprintOf(q)));
    if (roofSupportedBy(lp, own)) return c.span;
  }
  return null;
}

/**
 * The roof tool's target for a set of probe points (as roofSpanAt: nearest
 * probe first, the top storey of the house first): on each storey an L
 * outline (detectRoofOutline) first, else the rectangle (findRoofSpan, as
 * before). roofSpanAt itself is unchanged and finds rectangles only.
 */
export function roofTargetAt<P extends PieceLike>(index: PieceIndex<P>, ownerId: string, probes: readonly Vec2[]): RoofSpan | null {
  for (const p of probes) {
    for (let level = CONFIG.building.maxLevel - 1; level >= 0; level--) {
      const s = detectRoofOutline(index, ownerId, p, level) ?? findRoofSpan(index, ownerId, p, level, 3);
      if (s) return s;
    }
  }
  return null;
}
