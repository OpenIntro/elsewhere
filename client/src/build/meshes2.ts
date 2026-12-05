/**
 * Round-2 piece geometry: the parametric house roof (built with the town's
 * own roof kit so it reads like the houses: scalloped clay courses, ridge
 * cap, bargeboards, closed gable ends), the chimney, facade name signs and
 * the furnishings. Same conventions as meshes.ts (local frame: origin at the
 * footprint centre on the piece's base, +Z = front; wall mounts: origin at
 * the wall's centre line, the face at +Z = WALL_HALF) and a tight triangle
 * budget: small parts are plain boxes, spheres are low-segment.
 */
import { BoxGeometry, BufferAttribute, BufferGeometry, Color, Matrix4, Quaternion, Vector3 } from 'three';
import { CONFIG, PIECES, ROOF_OVERHANG, ROOF_PITCH_SLOPE, WALL_HALF, parseRoofParams, roofOutlineRects, roofRise, type PieceKind, type Rect, type RoofOutline, type RoofParams } from '@elsewhere/shared';
import { gableEnds, roof } from '../world/arch/kit.js';
import { stairsMesh } from './stairsMesh.js';
import { ladderMesh } from './ladderMesh.js';
import { menuAframeMesh, menuBoardMesh } from './menuMesh.js';
import { LANTERN, holidayTreeMesh, snowmanMesh, stringLightsMesh, wallLanternMesh, wreathMesh } from './seasonalMeshes.js';
import { GeoBuilder, T, box, cone, cyl, gableWall, rbox, sphere as sphereHi, type AddOpts, type ColorLike } from '../world/geom.js';

type C = Readonly<Record<string, string>>;
const FLAT: AddOpts = { ao: false, jitter: 0.03 };
const SOFT: AddOpts = { ao: false, jitter: 0.05, grad: 0.12 };
const shade = (c: ColorLike, k: number) => new Color(c as Color).multiplyScalar(k);
const mixc = (a: ColorLike, b: ColorLike, t: number) => new Color(a as Color).lerp(new Color(b as Color), t);
const rb = (w: number, h: number, d: number, r = 0.08) => (r < 0.045 ? box(w, h, d) : rbox(w, h, d, r));
const sphere = (r: number) => sphereHi(r, r < 0.15 ? 6 : 8, r < 0.15 ? 4 : 6);
const IRON = '#3f3f42';
const LEAF = '#6f8f52';
const LEAF2 = '#8fac62';
const CREAM = '#ecdfc7';
const BRASS = '#b8925a';

function put(B: GeoBuilder, geo: ReturnType<typeof box>, color: ColorLike, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0, opts: AddOpts = SOFT, bucket: 'solid' | 'glass' | 'glow' = 'solid'): void {
  B.add(bucket, geo, color, T(x, y, z, ry, rx, rz), opts);
}
/** Base-anchored box from y0 to y1. */
function slab(B: GeoBuilder, w: number, y0: number, y1: number, d: number, color: ColorLike, x = 0, z = 0, r = 0.04, opts: AddOpts = SOFT): void {
  put(B, rb(w, y1 - y0, d, r), color, x, (y0 + y1) / 2, z, 0, 0, 0, opts);
}
function legs(B: GeoBuilder, w: number, d: number, h: number, t: number, color: ColorLike): void {
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) slab(B, t, 0, h, t, color, sx * (w / 2 - t / 2 - 0.03), sz * (d / 2 - t / 2 - 0.03), 0.02, FLAT);
}
/** Lantern-like glow (lamp glass / fire): drawn in the 'glow' bucket, coloured by the clock. */
function glow(B: GeoBuilder, w: number, h: number, d: number, x: number, y: number, z: number): void {
  B.add('glow', box(w, h, d), new Color(1, 1, 1), T(x, y, z), { ao: false, jitter: 0 });
}

// ---------------------------------------------------------------------------
// House roof (parametric) + chimney
// ---------------------------------------------------------------------------

export function houseRoof(B: GeoBuilder, c: C, params: string | undefined): void {
  const r = parseRoofParams(params) ?? { w: 4, d: 4, style: 'gable' as const, pitch: 1 as const, overhang: ROOF_OVERHANG };
  // One roof over an L-shaped house (params with an outline); every rectangle roof as before.
  if (r.outline) return lRoof(B, c, r as RoofParams & { outline: RoofOutline });
  const rise = roofRise(r);
  const color = c.main!;
  // Wall plate / fascia band over the wall tops so the eaves meet the walls cleanly.
  slab(B, r.w + 0.3, -0.02, 0.12, r.d + 0.3, shade(c.trim!, 0.92), 0, 0, 0.03, FLAT);
  if (r.style === 'hip') {
    hipRoof(B, r, color);
    return;
  }
  // Ridge along local Z, like the town's gable roofs; closed gable ends in plaster at both ends.
  roof(B, { span: r.w, rise, length: r.d + r.overhang * 1.4, color, tiles: 'scallop', courses: Math.max(5, Math.round(r.w * 1.35)), overhang: r.overhang, curve: 0.1 });
  gableEnds(B, r.w, rise, r.d + 0.14, mixc(CREAM, c.accent!, 0.08));
  // A little round vent in each gable.
  for (const s of [-1, 1]) {
    put(B, cyl(0.16, 0.16, 0.06, 12), shade(c.trim!, 0.9), 0, rise * 0.45, s * (r.d / 2 + 0.06), 0, Math.PI / 2, 0, FLAT);
    B.add('glass', cyl(0.11, 0.11, 0.07, 12), new Color(0.7, 0.5, 0.3), T(0, rise * 0.45, s * (r.d / 2 + 0.07), 0, Math.PI / 2, 0), { ao: false, jitter: 0 });
  }
}

// --- Hip roof (player houses only; the town's kit `pavilionRoof` is left as it is) ---------
//
// The roof surface is lofted from rings: every point at run distance s from
// the nearest eave sits at the same height, so the four facets meet exactly
// along the hips and the ridge (they share the ring corners). The slope is
// slightly convex like the gable's (`roof` curve 0.1). Same footprint, eave
// datum and ridge height as the earlier hip: eaves W x D = (w, d) + 2 x
// overhang at y = HIP_EAVE_Y, ridge at HIP_EAVE_Y + roofRise along the longer
// side. Tiles, caps and the fascia sit on that surface.

/** Height of the eave line above the piece base (the earlier hip's datum). */
export const HIP_EAVE_Y = 0.05;
const HIP_CURVE = 0.1;
const HIP_BANDS = 6;
/** Hip cap radius (the earlier hip's, so its eave corners reach as far out). */
const HIP_CAP_R = 0.11;
/** Tile size along a course and its course pitch on the slope (as the gable's scallops). */
const TILE_SEG = 0.36;
const COURSE_PITCH = 0.58;

export interface HipFrame {
  /** Half extents of the eave rectangle (local X / Z). */
  hw: number;
  hd: number;
  rise: number;
  /** Horizontal run from any eave to the ridge (= the shorter half extent). */
  run: number;
  /** Ridge half-length along X (ridge along X) or Z. */
  rl: number;
  rd: number;
}
export function hipFrame(r: RoofParams): HipFrame {
  const hw = r.w / 2 + r.overhang;
  const hd = r.d / 2 + r.overhang;
  const run = Math.min(hw, hd);
  return { hw, hd, rise: roofRise(r), run, rl: hw - run, rd: hd - run };
}
/** Height above the eave datum at fraction u of the run (0 eave, 1 ridge) and its slope dy/ds. */
function hipProfile(f: HipFrame, u: number): { y: number; slope: number } {
  return { y: HIP_EAVE_Y + f.rise * u + 2 * u * (1 - u) * HIP_CURVE, slope: (f.rise + 2 * HIP_CURVE * (1 - 2 * u)) / f.run };
}
/** The four facets: outward normal (nx, nz), rotation about Y from the +Z facet, eave distance, half-length at the eave. */
function hipFacets(f: HipFrame): { nx: number; nz: number; ry: number; eave: number; half: number }[] {
  return [
    { nx: 0, nz: 1, ry: 0, eave: f.hd, half: f.hw },
    { nx: 1, nz: 0, ry: Math.PI / 2, eave: f.hw, half: f.hd },
    { nx: 0, nz: -1, ry: Math.PI, eave: f.hd, half: f.hw },
    { nx: -1, nz: 0, ry: -Math.PI / 2, eave: f.hw, half: f.hd },
  ];
}
/** A point on a facet: run distance s in from its eave, v along it (+v = the facet's local +X). */
function facetPoint(fc: { nx: number; nz: number; eave: number }, s: number, v: number, y: number): [number, number, number] {
  // Local +X of the facet is the +Z facet's +X turned by ry: (cos ry, -sin ry) = (nz, -nx).
  return [fc.nx * (fc.eave - s) + fc.nz * v, y, fc.nz * (fc.eave - s) - fc.nx * v];
}

/** The roof's facets as one non-indexed geometry (position, normal, uv). Exported for tests. */
export function hipSurface(r: RoofParams): BufferGeometry {
  const f = hipFrame(r);
  const pos: number[] = [];
  const nrm: number[] = [];
  for (const fc of hipFacets(f)) {
    for (let k = 0; k < HIP_BANDS; k++) {
      const u0 = k / HIP_BANDS;
      const u1 = (k + 1) / HIP_BANDS;
      const s0 = f.run * u0;
      const s1 = f.run * u1;
      const p0 = hipProfile(f, u0);
      const p1 = hipProfile(f, u1);
      const l0 = fc.half - s0;
      const l1 = Math.max(0, fc.half - s1);
      const a = facetPoint(fc, s0, -l0, p0.y);
      const b = facetPoint(fc, s0, l0, p0.y);
      const c = facetPoint(fc, s1, l1, p1.y);
      const d = facetPoint(fc, s1, -l1, p1.y);
      // Smooth along the slope within a facet, sharp across the hips.
      const n = (sl: number) => {
        const k2 = 1 / Math.hypot(1, sl);
        return [fc.nx * sl * k2, k2, fc.nz * sl * k2];
      };
      const n0 = n(p0.slope);
      const n1 = n(p1.slope);
      pos.push(...a, ...b, ...c);
      nrm.push(...n0, ...n0, ...n1);
      if (l1 > 1e-6) {
        pos.push(...a, ...c, ...d);
        nrm.push(...n0, ...n1, ...n1);
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nrm), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  return g;
}

/** Tiles of the same-size gable (its scallop loop in kit `roof`, as houseRoof calls it). */
function gableTileCount(r: RoofParams): number {
  const n = Math.max(5, Math.round(r.w * 1.35));
  const len = r.d + r.overhang * 1.4;
  const count = Math.max(2, Math.round(len / 0.36));
  const seg = len / count;
  let tiles = 0;
  for (let i = 0; i < n; i++)
    for (let k = 0; k < count; k++) {
      const z = -len / 2 + (k + 0.5) * seg + ((i % 2) - 0.5) * seg * 0.5;
      if (Math.abs(z) <= len / 2 - seg * 0.45) tiles++;
    }
  return tiles * 2;
}

interface HipTile {
  facet: number;
  /** Run fraction of the course, the tile centre along it and its length. */
  u: number;
  v: number;
  len: number;
  dark: boolean;
}
/**
 * Scalloped courses on every facet, staggered like the gable's, cut where
 * they meet a hip (the hip cap covers the cut). Coarsened if needed so the
 * hip never has more tile triangles than the same-size gable.
 */
export function hipTiles(r: RoofParams): HipTile[] {
  const f = hipFrame(r);
  const slopeLen = Math.hypot(f.run, f.rise);
  const budget = Math.floor((gableTileCount(r) * 12) / HIP_TILE_TRIS);
  let scale = 1;
  let out: HipTile[] = [];
  for (let attempt = 0; attempt < 8; attempt++) {
    out = [];
    const n = Math.max(4, Math.round(slopeLen / (COURSE_PITCH * scale)));
    const facets = hipFacets(f);
    facets.forEach((fc, fi) => {
      for (let i = 0; i < n; i++) {
        const u = (i + 0.35) / n;
        const half = fc.half - f.run * u - 0.05;
        if (half < 0.06) continue;
        const count = Math.max(1, Math.round((half * 2) / (TILE_SEG * scale)));
        const seg = (half * 2) / count;
        const off = ((i % 2) - 0.5) * seg * 0.5;
        for (let k = -1; k <= count; k++) {
          const c = -half + (k + 0.5) * seg + off;
          const lo = Math.max(-half, c - seg * 0.46);
          const hi = Math.min(half, c + seg * 0.46);
          if (hi - lo < 0.1) continue;
          out.push({ facet: fi, u, v: (lo + hi) / 2, len: hi - lo, dark: (k + i + fi) % 4 === 0 });
        }
      }
    });
    if (out.length <= budget) break;
    scale *= Math.sqrt(out.length / budget) * 1.02;
  }
  return out;
}

/** One tile: a box (1 x 0.085 x 0.2; x along the course, z down the slope) without its hidden underside. */
let tileGeo: BufferGeometry | null = null;
const HIP_TILE_TRIS = 10;
function hipTileGeometry(): BufferGeometry {
  if (tileGeo) return tileGeo;
  const box3 = new BoxGeometry(1, 0.085, 0.2).toNonIndexed();
  // BoxGeometry faces in order +x, -x, +y, -y, +z, -z (6 vertices each once non-indexed): drop -y.
  const keep = [0, 1, 2, 4, 5];
  const g = new BufferGeometry();
  for (const name of ['position', 'normal', 'uv'] as const) {
    const src = box3.getAttribute(name);
    const size = src.itemSize;
    const arr = new Float32Array(keep.length * 6 * size);
    keep.forEach((face, j) => arr.set((src.array as Float32Array).subarray(face * 6 * size, (face + 1) * 6 * size), j * 6 * size));
    g.setAttribute(name, new BufferAttribute(arr, size));
  }
  box3.dispose();
  return (tileGeo = g);
}

function hipRoof(B: GeoBuilder, r: RoofParams, color: ColorLike): void {
  const f = hipFrame(r);
  // Same colouring as the gable roof of the same variant (kit `roof`).
  const col = mixc(color, '#8a8078', 0.24);
  const dark = shade(col, 0.84);
  const cap = shade(col, 0.82);
  const NO_AO: AddOpts = { ao: false };
  B.add('solid', hipSurface(r), col, undefined, { ao: false, grad: 0.12 });
  // Fascia: the earlier hip's eave band, top flush with the eave line so the first course laps over it.
  B.add('solid', rbox(f.hw * 2 + 0.1, 0.17, f.hd * 2 + 0.1, 0.07), shade(col, 0.72), T(0, HIP_EAVE_Y - 0.085, 0), NO_AO);
  // Tile courses.
  const facets = hipFacets(f);
  const tile = hipTileGeometry();
  for (const t of hipTiles(r)) {
    const fc = facets[t.facet]!;
    const p = hipProfile(f, t.u);
    const ang = Math.atan(p.slope);
    const [x, y, z] = facetPoint(fc, f.run * t.u, t.v, p.y);
    // Lift the tile off the surface along its normal, as the gable's scallops sit on its slab.
    const lift = 0.035;
    const nx = fc.nx * Math.sin(ang) * lift;
    const nz = fc.nz * Math.sin(ang) * lift;
    B.add('solid', tile, t.dark ? dark : col, T(x + nx, y + Math.cos(ang) * lift, z + nz, fc.ry, ang, 0, t.len * 0.999, 1, 1), { ao: false, jitter: 0.07 });
  }
  // Hip caps: a rounded cap in short pieces following each (gently curved) hip, then the ridge.
  const up = 0.05;
  const corner = (sx: number, sz: number, u: number): Vector3 => {
    const s = f.run * u;
    return new Vector3(sx * Math.max(0, f.hw - s), hipProfile(f, u).y + up, sz * Math.max(0, f.hd - s));
  };
  const Y = new Vector3(0, 1, 0);
  for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
    for (let k = 0; k < HIP_BANDS; k++) {
      const a = corner(sx, sz, k / HIP_BANDS);
      const b = corner(sx, sz, (k + 1) / HIP_BANDS);
      const dir = b.clone().sub(a);
      const len = dir.length();
      const q = new Quaternion().setFromUnitVectors(Y, dir.normalize());
      // Pieces overlap a little so the cap reads as one (never past the eave corner); the eave end is closed.
      const lo = k > 0 ? 0.03 : 0;
      const mid = a.clone().add(b).multiplyScalar(0.5).addScaledVector(dir, (0.03 - lo) / 2);
      B.add('solid', cyl(HIP_CAP_R, HIP_CAP_R, len + 0.03 + lo, 6, k > 0), cap, new Matrix4().compose(mid, q, new Vector3(1, 1, 1)), NO_AO);
    }
  }
  const top = HIP_EAVE_Y + f.rise;
  const ridge = Math.max(f.rl, f.rd);
  if (ridge > 0.01) B.add('solid', cyl(0.12, 0.12, ridge * 2 + 0.04, 10, true), cap, T(0, top + 0.06, 0, f.rl > f.rd ? 0 : Math.PI / 2, 0, Math.PI / 2), NO_AO);
  // A small finial at each ridge end (one at the peak of a square roof).
  const ends: [number, number][] = ridge > 0.01 ? [[f.rl, f.rd], [-f.rl, -f.rd]] : [[0, 0]];
  for (const [ex, ez] of ends) B.add('solid', sphereHi(0.14, 8, 6), shade(cap, 0.95), T(ex, top + 0.08, ez), NO_AO);
}

// --- L roofs (cycle 05 LR, look reworked in cycle 06 LL) -----------------------------------
//
// One roof over an L: two wings (shared `roofOutlineRects`), each over its own eave rectangle (the wing's
// walls + the overhang on every side), at ONE slope. Each wing is a height field: the lowest of its facet
// planes (each rising from one of its eaves), so its facets meet in its ridge and hips. Hip style: four
// facets per wing (a hip at both ends). Gable style: the two long slopes, a gable at the wing's free end
// (the end beyond the other wing) and a HIP at its outer end (the end at the L's outer corner, the corner
// opposite the notch) — so the L reads as the classic one: a gable at the end of each wing, a hip down to
// the outer corner and a valley down to the inner corner, meeting where the ridges meet (on unequal wings
// the hip runs up to the wider wing's ridge and the valley to the narrower one's, joined by a short hip).
// The roof is the upper envelope of the two wings (where both stand, the higher wins).
//
// The plan is cut exactly on the PLANAR facets: each facet's plan polygon minus the convex region where the
// other wing is higher, in convex pieces; every vertex lying on another piece's edge is inserted into that
// edge (no T-junctions). Then every piece is cut into bands along lines of equal run from the eave (one set
// of lines for the whole roof, so neighbouring pieces are cut at the same points) and every vertex is lifted
// onto the BOWED surface: each wing's slope bows like the rectangle roofs' (+2·u·(1−u)·0.1 m at the fraction
// u of the wing's run from eave to ridge: no bow at the eave or the ridge, so the eave line and the ridge
// heights are the planar ones). A vertex takes the envelope height of the bowed wings, so neighbouring
// pieces share their edges exactly — no gaps, no two triangles over the same ground (no z-fighting).
// Eave datum and slope as the rectangle roof of the wider wing.

/**
 * Gable L: the surface is lifted by this much over the rectangle gable's nominal line (the slope carried
 * through the wall tops) so the walls' outer faces (0.12 m out) stay under the tiles — the rectangle gable's
 * thick bevelled slab covers them the same way (its top runs ~0.07 m above that line).
 */
export function lGableLift(slope: number): number {
  return 0.12 * slope + 0.03;
}
/** The rectangle roofs' bow (kit `roof` curve 0.1 as houseRoof calls it, HIP_CURVE). */
const L_CURVE = HIP_CURVE;
/** Bands per wing run (as the rectangle hip's rings). */
const L_BANDS = 5;

/** y = a·x + b·z + c (local frame). */
interface Plane {
  a: number;
  b: number;
  c: number;
}
type P2 = { x: number; z: number };
/** A half-plane L(p) = a·x + b·z + c ≥ 0. */
type Half = Plane;
interface LFacet {
  wing: number;
  /** The planar facet (the bow is added on top: see lBowedY). */
  plane: Plane;
  /** Convex plan polygon (before the other wing is taken out). */
  poly: P2[];
  /** Downslope direction (axis-aligned unit) and the eave line's coordinate along it (run from the eave s = eave − down·p). */
  down: P2;
  eave: number;
  /** The wing's run from the eave to its ridge (the bow's span). */
  run: number;
}
interface LWing {
  /** Eave rectangle (local frame). */
  rect: { minX: number; maxX: number; minZ: number; maxZ: number };
  ridgeAlongX: boolean;
  /** Horizontal run from an eave to the wing's ridge. */
  run: number;
  facets: LFacet[];
}
export interface LRoofFrame {
  style: 'gable' | 'hip';
  /** Common slope dy/dx of every (planar) facet, eave height (local y at the eave line) and overhang. */
  slope: number;
  eaveY: number;
  overhang: number;
  wings: LWing[];
  /** Gable ends (gable style, one at each wing's free end): wall-line position, the wing's span across, its ridge height above the wall tops, its face normal. */
  gables: { at: P2; span: number; rise: number; normal: P2 }[];
  /** Local rectangles (wall centre lines). */
  rects: ReturnType<typeof roofOutlineRects>;
}
const evalPlane = (p: Plane, x: number, z: number) => p.a * x + p.b * z + p.c;

/** The L roof's wings, facets and slope (local frame). Exported for tests. */
export function lRoofFrame(r: RoofParams & { outline: RoofOutline }): LRoofFrame {
  const rects = roofOutlineRects(r);
  const o = r.overhang;
  const spanA = rects.a.maxZ - rects.a.minZ; // across wing A (ridge along X)
  const spanB = rects.b.maxX - rects.b.minX; // across wing B (ridge along Z)
  const wide = Math.max(spanA, spanB);
  const rise = roofRise(r);
  const hip = r.style === 'hip';
  // Gable: the rectangle gable's pitch (rise over the half span, eaves dropping below the wall tops); hip: the
  // rectangle hip's (eaves at HIP_EAVE_Y, the ridge roofRise above them over the wider wing's half span + eaves).
  const slope = hip ? rise / (wide / 2 + o) : ROOF_PITCH_SLOPE[r.pitch];
  const eaveY = hip ? HIP_EAVE_Y : -slope * o + lGableLift(slope);
  const grow = (q: Rect) => ({ minX: q.minX - o, maxX: q.maxX + o, minZ: q.minZ - o, maxZ: q.maxZ + o });
  const ea = grow(rects.a);
  const eb = grow(rects.b);
  // The notch's side of the bounding box: wing B lies beyond A towards it (z), A beyond B (x). Each wing's free
  // end is on the notch's side, its outer end on the other.
  const notchZ = rects.notch.minZ > rects.a.minZ ? 1 : -1;
  const notchX = rects.notch.minX > rects.b.minX ? 1 : -1;
  type E = { minX: number; maxX: number; minZ: number; maxZ: number };
  // A facet rising from one eave of `e`: down (outward) and the eave line's coordinate along it.
  const sides = (e: E) => ({
    xMin: { down: { x: -1, z: 0 }, eave: -e.minX },
    xMax: { down: { x: 1, z: 0 }, eave: e.maxX },
    zMin: { down: { x: 0, z: -1 }, eave: -e.minZ },
    zMax: { down: { x: 0, z: 1 }, eave: e.maxZ },
  });
  const makeWing = (wing: number, e: E, ridgeAlongX: boolean, ends: ('xMin' | 'xMax' | 'zMin' | 'zMax')[]): LWing => {
    const run = Math.min(e.maxX - e.minX, e.maxZ - e.minZ) / 2;
    const s = sides(e);
    const keys = [...(ridgeAlongX ? (['zMin', 'zMax'] as const) : (['xMin', 'xMax'] as const)), ...ends];
    const facets: LFacet[] = keys.map((k) => {
      const { down, eave } = s[k];
      return { wing, down, eave, run, poly: [], plane: { a: -slope * down.x, b: -slope * down.z, c: eaveY + slope * eave } };
    });
    // Each facet's plan polygon: where it is the lowest of the wing's planes (the wing's ridge and hips bound it).
    for (const f of facets) {
      let poly: P2[] = [{ x: e.minX, z: e.minZ }, { x: e.maxX, z: e.minZ }, { x: e.maxX, z: e.maxZ }, { x: e.minX, z: e.maxZ }];
      for (const g of facets) if (g !== f) poly = clipPoly(poly, { a: g.plane.a - f.plane.a, b: g.plane.b - f.plane.b, c: g.plane.c - f.plane.c });
      f.poly = dedupe(poly);
    }
    return { rect: e, ridgeAlongX, run, facets };
  };
  const outerX = notchX > 0 ? 'xMin' : 'xMax';
  const freeX = notchX > 0 ? 'xMax' : 'xMin';
  const outerZ = notchZ > 0 ? 'zMin' : 'zMax';
  const freeZ = notchZ > 0 ? 'zMax' : 'zMin';
  const wings: LWing[] = [makeWing(0, ea, true, hip ? [outerX, freeX] : [outerX]), makeWing(1, eb, false, hip ? [outerZ, freeZ] : [outerZ])];
  const gables: LRoofFrame['gables'] = [];
  if (!hip) {
    gables.push({ at: { x: (notchX * r.w) / 2, z: (rects.a.minZ + rects.a.maxZ) / 2 }, span: spanA, rise: (spanA / 2) * slope, normal: { x: notchX, z: 0 } });
    gables.push({ at: { x: (rects.b.minX + rects.b.maxX) / 2, z: (notchZ * r.d) / 2 }, span: spanB, rise: (spanB / 2) * slope, normal: { x: 0, z: notchZ } });
  }
  return { style: r.style, slope, eaveY, overhang: o, wings, gables, rects };
}

/** Drop repeated points (consecutive, and the last against the first). */
function dedupe(pts: P2[]): P2[] {
  const out = pts.filter((p, i) => i === 0 || Math.hypot(p.x - pts[i - 1]!.x, p.z - pts[i - 1]!.z) > 1e-9);
  while (out.length > 1 && Math.hypot(out[0]!.x - out[out.length - 1]!.x, out[0]!.z - out[out.length - 1]!.z) <= 1e-9) out.pop();
  return out;
}

/** Sutherland–Hodgman: the part of a convex polygon where h ≥ 0. */
function clipPoly(poly: readonly P2[], h: Half): P2[] {
  const out: P2[] = [];
  const E = 1e-9;
  for (let i = 0; i < poly.length; i++) {
    const u = poly[i]!;
    const v = poly[(i + 1) % poly.length]!;
    const lu = evalPlane(h, u.x, u.z);
    const lv = evalPlane(h, v.x, v.z);
    if (lu >= -E) out.push(u);
    if ((lu > E && lv < -E) || (lu < -E && lv > E)) {
      const t = lu / (lu - lv);
      out.push({ x: u.x + (v.x - u.x) * t, z: u.z + (v.z - u.z) * t });
    }
  }
  return out;
}
function polyArea(p: readonly P2[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const u = p[i]!;
    const v = p[(i + 1) % p.length]!;
    s += u.x * v.z - v.x * u.z;
  }
  return Math.abs(s) / 2;
}
const neg = (h: Half): Half => ({ a: -h.a, b: -h.b, c: -h.c });
const rectHalves = (r: { minX: number; maxX: number; minZ: number; maxZ: number }): Half[] => [
  { a: 1, b: 0, c: -r.minX },
  { a: -1, b: 0, c: r.maxX },
  { a: 0, b: 1, c: -r.minZ },
  { a: 0, b: -1, c: r.maxZ },
];
/** Convex polygon minus a convex region (the intersection of half-planes): disjoint convex pieces. */
function subtract(poly: P2[], region: readonly Half[]): P2[][] {
  const out: P2[][] = [];
  let rest = poly;
  for (const h of region) {
    if (rest.length < 3) break;
    const outside = clipPoly(rest, neg(h));
    if (outside.length >= 3 && polyArea(outside) > 1e-9) out.push(outside);
    rest = clipPoly(rest, h);
  }
  return out;
}

export interface LPiece {
  facet: LFacet;
  poly: P2[];
}
/** Run from the facet's eave at a plan point. */
const runAt = (fc: LFacet, p: P2) => fc.eave - (fc.down.x * p.x + fc.down.z * p.z);
/** Snap to 0.1 mm (a corner computed from different facets is one vertex) and drop repeats. */
function snapPieces(pieces: LPiece[]): void {
  const sn = (v: number) => Math.round(v * 1e4) / 1e4;
  for (const pc of pieces) {
    const pts = pc.poly.map((p) => ({ x: sn(p.x), z: sn(p.z) }));
    pc.poly = pts.filter((p, k) => {
      const q = pts[(k + 1) % pts.length]!;
      return Math.abs(p.x - q.x) > 1e-9 || Math.abs(p.z - q.z) > 1e-9;
    });
  }
}
/** T-junctions: put every vertex lying on another piece's edge into that edge. */
function fillTJunctions(pieces: LPiece[]): void {
  const verts = new Map<string, P2>();
  for (const pc of pieces) for (const p of pc.poly) verts.set(`${p.x},${p.z}`, p);
  const all = [...verts.values()];
  for (const pc of pieces) {
    const out: P2[] = [];
    for (let k = 0; k < pc.poly.length; k++) {
      const u = pc.poly[k]!;
      const v = pc.poly[(k + 1) % pc.poly.length]!;
      out.push(u);
      const dx = v.x - u.x;
      const dz = v.z - u.z;
      const len2 = dx * dx + dz * dz;
      const on: { t: number; p: P2 }[] = [];
      for (const w of all) {
        const t = ((w.x - u.x) * dx + (w.z - u.z) * dz) / len2;
        if (t <= 1e-6 || t >= 1 - 1e-6) continue;
        const cross = Math.abs((w.x - u.x) * dz - (w.z - u.z) * dx) / Math.sqrt(len2);
        if (cross < 2e-4) on.push({ t, p: w });
      }
      on.sort((p, q) => p.t - q.t);
      for (const o of on) out.push(o.p);
    }
    pc.poly = out;
  }
}
/** The band lines: runs from the eave shared by the whole roof (each wing's run in L_BANDS, merged), clear of every piece corner. */
function bandLevels(f: LRoofFrame, pieces: readonly LPiece[]): number[] {
  const corners: number[] = [];
  for (const pc of pieces) for (const p of pc.poly) corners.push(runAt(pc.facet, p));
  const levels: number[] = [];
  const cand = f.wings.flatMap((w) => Array.from({ length: L_BANDS - 1 }, (_, k) => (w.run * (k + 1)) / L_BANDS)).sort((a, b) => a - b);
  for (const s of cand) {
    if (levels.some((l) => Math.abs(l - s) < 0.12)) continue;
    if (f.wings.some((w) => Math.abs(w.run - s) < 0.12) || corners.some((c) => Math.abs(c - s) < 0.01)) continue;
    levels.push(s);
  }
  return levels;
}
/**
 * The visible pieces of every facet (plan), snapped, with every T-junction vertex inserted, and cut into bands
 * of equal run (so the bowed surface is drawn in straight strips). Exported for tests.
 */
export function lRoofPieces(f: LRoofFrame): LPiece[] {
  let pieces: LPiece[] = [];
  for (const [i, wing] of f.wings.entries()) {
    const other = f.wings[1 - i]!;
    for (const fc of wing.facets) {
      if (fc.poly.length < 3 || polyArea(fc.poly) < 1e-9) continue;
      // Where the other wing stands higher than this facet: its domain ∩ every one of its planes ≥ this plane.
      // A plane both wings share (an outer eave in line) belongs to the first wing only.
      const region: Half[] = rectHalves(other.rect);
      let empty = false;
      for (const g of other.facets) {
        const h = { a: g.plane.a - fc.plane.a, b: g.plane.b - fc.plane.b, c: g.plane.c - fc.plane.c };
        if (Math.abs(h.a) < 1e-9 && Math.abs(h.b) < 1e-9) {
          if (Math.abs(h.c) < 1e-9 ? i < 1 - i : h.c < 0) empty = true;
          continue;
        }
        region.push(h);
      }
      const visible = empty ? [fc.poly] : subtract(fc.poly, region);
      for (const poly of visible) pieces.push({ facet: fc, poly });
    }
  }
  snapPieces(pieces);
  pieces = pieces.filter((pc) => pc.poly.length >= 3 && polyArea(pc.poly) > 1e-8);
  fillTJunctions(pieces);
  // Bands: cut every piece at the shared levels (on any edge two pieces share, the run from the eave is the same
  // on both sides — the planes meet where they are at the same height — so both are cut at the same points).
  const levels = bandLevels(f, pieces);
  const banded: LPiece[] = [];
  for (const pc of pieces) {
    const fc = pc.facet;
    let rest = pc.poly;
    for (const s of levels) {
      if (rest.length < 3) break;
      // run ≤ s  ⇔  down·p − (eave − s) ≥ 0.
      const below: Half = { a: fc.down.x, b: fc.down.z, c: s - fc.eave };
      const lo = clipPoly(rest, below);
      if (lo.length >= 3 && polyArea(lo) > 1e-9) banded.push({ facet: fc, poly: lo });
      rest = clipPoly(rest, neg(below));
    }
    if (rest.length >= 3 && polyArea(rest) > 1e-9) banded.push({ facet: fc, poly: rest });
  }
  // Unequal wings: the narrower ridge runs into the wider wing's bowed slope a few cm before its planar end (the
  // other slope stands higher there by its bow). A vertex 0.12 m from such a ridge end keeps the ridge level up
  // to there (the rise into the junction stays under the caps).
  for (const pc of banded) {
    const fc = pc.facet;
    const run = f.wings[fc.wing]!.run;
    const top = lProfile(f, run, run).y;
    const out: P2[] = [];
    for (let k = 0; k < pc.poly.length; k++) {
      const u = pc.poly[k]!;
      const v = pc.poly[(k + 1) % pc.poly.length]!;
      out.push(u);
      const len = Math.hypot(v.x - u.x, v.z - u.z);
      if (len < 0.3 || Math.abs(runAt(fc, u) - run) > 1e-6 || Math.abs(runAt(fc, v) - run) > 1e-6) continue;
      const add = (e: P2, o: P2) => ({ x: e.x + (o.x - e.x) * (0.12 / len), z: e.z + (o.z - e.z) * (0.12 / len) });
      if (lHeight(f, u.x, u.z) > top + 1e-4) out.push(add(u, v));
      if (lHeight(f, v.x, v.z) > top + 1e-4) out.push(add(v, u));
    }
    pc.poly = out;
  }
  snapPieces(banded);
  const out = banded.filter((pc) => pc.poly.length >= 3 && polyArea(pc.poly) > 1e-8);
  fillTJunctions(out);
  return out;
}

/** A wing's bowed height at run s from its eave (no bow at the eave or the ridge), and its slope there. */
function lProfile(f: LRoofFrame, run: number, s: number): { y: number; slope: number } {
  const u = Math.min(1, Math.max(0, s / run));
  return { y: f.eaveY + f.slope * s + 2 * L_CURVE * u * (1 - u), slope: f.slope + (2 * L_CURVE * (1 - 2 * u)) / run };
}
/** Height of the (bowed) roof surface at a plan point: the higher wing; −Infinity outside both. */
function lHeight(f: LRoofFrame, x: number, z: number): number {
  let y = -Infinity;
  const E = 1e-6;
  for (const w of f.wings) {
    const r = w.rect;
    if (x < r.minX - E || x > r.maxX + E || z < r.minZ - E || z > r.maxZ + E) continue;
    let h = Infinity;
    for (const fc of w.facets) h = Math.min(h, evalPlane(fc.plane, x, z));
    y = Math.max(y, lProfile(f, w.run, (h - f.eaveY) / f.slope).y);
  }
  return y;
}

/** Fan a convex plan polygon from a corner when no triangle would be degenerate (else from its centroid). */
function fanPoly(poly: readonly P2[]): P2[][] {
  const n = poly.length;
  const area2 = (a: P2, b: P2, c: P2) => (b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z);
  const sign = Math.sign(area2(poly[0]!, poly[1]!, poly[2]!) || area2(poly[0]!, poly[Math.floor(n / 2)]!, poly[n - 1]!)) || 1;
  for (let k = 0; k < n; k++) {
    const apex = poly[k]!;
    const tris: P2[][] = [];
    let ok = true;
    for (let i = 1; i < n - 1 && ok; i++) {
      const b = poly[(k + i) % n]!;
      const c = poly[(k + i + 1) % n]!;
      // Not degenerate: the third point stands clear of the line through the other two (> 0.5 mm).
      const a2 = area2(apex, b, c) * sign;
      if (a2 < 5e-4 * Math.hypot(c.x - b.x, c.z - b.z) || a2 < 5e-4 * Math.hypot(b.x - apex.x, b.z - apex.z)) ok = false;
      tris.push([apex, b, c]);
    }
    if (ok) return tris;
  }
  let cx = 0;
  let cz = 0;
  for (const p of poly) {
    cx += p.x / n;
    cz += p.z / n;
  }
  const c = { x: cx, z: cz };
  return poly.map((u, i) => [c, u, poly[(i + 1) % n]!]);
}

/** The L roof's surface as one non-indexed geometry (position, normal, uv). Exported for tests. */
export function lRoofSurface(r: RoofParams & { outline: RoofOutline }, frame = lRoofFrame(r), pieces = lRoofPieces(frame)): BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  for (const pc of pieces) {
    const fc = pc.facet;
    const run = frame.wings[fc.wing]!.run;
    // Smooth along the slope within a facet (its bow), sharp across ridges, hips and valleys.
    const normal = (p: P2) => {
      const sl = lProfile(frame, run, runAt(fc, p)).slope;
      const k = 1 / Math.hypot(sl, 1);
      return [fc.down.x * sl * k, k, fc.down.z * sl * k];
    };
    for (const [c, u, v] of fanPoly(pc.poly)) {
      const pts = [c!, u!, v!];
      // Face up (counter-clockwise seen from above).
      const up = (u!.z - c!.z) * (v!.x - c!.x) - (u!.x - c!.x) * (v!.z - c!.z);
      if (up < 0) pts.reverse();
      for (const p of pts) {
        pos.push(p.x, lHeight(frame, p.x, p.z), p.z);
        nrm.push(...normal(p));
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nrm), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  return g;
}

/**
 * Ridges, hips (convex) and valleys (concave) between neighbouring pieces, merged into straight runs (a bowed
 * hip or valley stays in its band segments, so its cap follows the curve). Exported for tests.
 */
export function lRoofCreases(frame: LRoofFrame, pieces: readonly LPiece[]): { a: Vector3; b: Vector3; valley: boolean }[] {
  const key = (p: P2) => `${p.x},${p.z}`;
  const edges = new Map<string, { u: P2; v: P2; pieces: number[] }>();
  pieces.forEach((pc, i) => {
    for (let k = 0; k < pc.poly.length; k++) {
      const u = pc.poly[k]!;
      const v = pc.poly[(k + 1) % pc.poly.length]!;
      const id = key(u) < key(v) ? `${key(u)}|${key(v)}` : `${key(v)}|${key(u)}`;
      const e = edges.get(id) ?? { u, v, pieces: [] };
      e.pieces.push(i);
      edges.set(id, e);
    }
  });
  const segs: { u: P2; v: P2; valley: boolean }[] = [];
  for (const e of edges.values()) {
    if (e.pieces.length !== 2) continue;
    const p1 = pieces[e.pieces[0]!]!;
    const p2 = pieces[e.pieces[1]!]!;
    const a1 = p1.facet.plane;
    const a2 = p2.facet.plane;
    if (Math.abs(a1.a - a2.a) < 1e-9 && Math.abs(a1.b - a2.b) < 1e-9 && Math.abs(a1.c - a2.c) < 1e-9) continue;
    let cx = 0;
    let cz = 0;
    for (const p of p1.poly) {
      cx += p.x / p1.poly.length;
      cz += p.z / p1.poly.length;
    }
    // Over piece 1, the other plane above it: they meet in a ridge (the lower one shows); below: a valley.
    segs.push({ u: e.u, v: e.v, valley: evalPlane(a2, cx, cz) < evalPlane(a1, cx, cz) });
  }
  mergeRuns(segs, (p) => lHeight(frame, p.x, p.z));
  return segs.map((s) => ({ a: new Vector3(s.u.x, lHeight(frame, s.u.x, s.u.z), s.u.z), b: new Vector3(s.v.x, lHeight(frame, s.v.x, s.v.z), s.v.z), valley: s.valley }));
}

/** Merge segments of the same kind that share an end and run on in a straight line (in plan and in height), in place. */
function mergeRuns(segs: { u: P2; v: P2; valley: boolean }[], height: (p: P2) => number): void {
  const key = (p: P2) => `${p.x},${p.z}`;
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < segs.length; i++)
      for (let j = i + 1; j < segs.length; j++) {
        const s = segs[i]!;
        const t = segs[j]!;
        if (s.valley !== t.valley) continue;
        const pairs: [P2, P2, P2 | null][] = [
          [s.u, s.v, key(t.u) === key(s.v) ? t.v : key(t.v) === key(s.v) ? t.u : null],
          [s.v, s.u, key(t.u) === key(s.u) ? t.v : key(t.v) === key(s.u) ? t.u : null],
        ];
        for (const [far, mid, end] of pairs) {
          if (!end) continue;
          const d1 = { x: mid.x - far.x, z: mid.z - far.z };
          const d2 = { x: end.x - mid.x, z: end.z - mid.z };
          const l1 = Math.hypot(d1.x, d1.z);
          const l2 = Math.hypot(d2.x, d2.z);
          if (Math.abs(d1.x * d2.z - d1.z * d2.x) > 1e-6 * l1 * l2 || d1.x * d2.x + d1.z * d2.z <= 0) continue;
          // Straight in height too (a bowed hip keeps its bends).
          if (Math.abs((height(mid) - height(far)) / l1 - (height(end) - height(mid)) / l2) > 1e-4) continue;
          segs[i] = { u: far, v: end, valley: s.valley };
          segs.splice(j, 1);
          merged = true;
          break outer;
        }
      }
  }
}

/** Free edges of the surface lying at the eave datum (the eaves; not the rakes of gable ends), merged into straight runs. */
export function lRoofEaves(frame: LRoofFrame, pieces: readonly LPiece[]): { u: P2; v: P2 }[] {
  const key = (p: P2) => `${p.x},${p.z}`;
  const edges = new Map<string, { u: P2; v: P2; n: number }>();
  for (const pc of pieces)
    for (let k = 0; k < pc.poly.length; k++) {
      const u = pc.poly[k]!;
      const v = pc.poly[(k + 1) % pc.poly.length]!;
      const id = key(u) < key(v) ? `${key(u)}|${key(v)}` : `${key(v)}|${key(u)}`;
      const e = edges.get(id) ?? { u, v, n: 0 };
      e.n++;
      edges.set(id, e);
    }
  const at = (p: P2) => Math.abs(lHeight(frame, p.x, p.z) - frame.eaveY) < 1e-3;
  const segs = [...edges.values()].filter((e) => e.n === 1 && at(e.u) && at(e.v)).map((e) => ({ u: e.u, v: e.v, valley: false }));
  mergeRuns(segs, () => frame.eaveY);
  return segs.map(({ u, v }) => ({ u, v }));
}

/**
 * Tile courses on every visible piece (clipped to it), staggered like the hip's. The courses lie at the same
 * runs from the eave all over the roof, so they line up across valleys, hips and the seams between pieces of
 * one slope; each tile sits on the bowed surface at its course's tilt. Exported for tests.
 */
export function lRoofTiles(frame: LRoofFrame, pieces: readonly LPiece[]): { x: number; z: number; y: number; ry: number; ang: number; len: number; dark: boolean }[] {
  const out: { x: number; z: number; y: number; ry: number; ang: number; len: number; dark: boolean }[] = [];
  // Group the pieces by plane (a slope two wings share is one slope) and course spacing from the widest wing.
  const planeKey = (fc: LFacet) => `${fc.plane.a.toFixed(6)},${fc.plane.b.toFixed(6)},${fc.plane.c.toFixed(6)}`;
  const byPlane = new Map<string, LPiece[]>();
  for (const pc of pieces) byPlane.set(planeKey(pc.facet), [...(byPlane.get(planeKey(pc.facet)) ?? []), pc]);
  const runMax = Math.max(...frame.wings.map((w) => w.run));
  const nMax = Math.max(3, Math.round(Math.hypot(runMax, runMax * frame.slope) / COURSE_PITCH));
  const pitch = runMax / nMax;
  let fi = 0;
  for (const list of byPlane.values()) {
    fi++;
    const fc0 = list[0]!.facet;
    const top = Math.max(...list.map((pc) => frame.wings[pc.facet.wing]!.run));
    const alongX = fc0.down.x === 0; // courses run along X on a ±Z facet
    const ry = Math.atan2(fc0.down.x, fc0.down.z);
    for (let i = 0; (i + 0.35) * pitch < top - 0.04; i++) {
      const t = (i + 0.35) * pitch;
      // The course line: down·p = eave − t.
      const line = (fc0.eave - t) * (alongX ? fc0.down.z : fc0.down.x);
      // The course's extent: the union of its stretches over the slope's pieces (pieces of one slope touch).
      const spans: [number, number, number][] = [];
      for (const pc of list) {
        let lo = Infinity;
        let hi = -Infinity;
        for (let k = 0; k < pc.poly.length; k++) {
          const u = pc.poly[k]!;
          const v = pc.poly[(k + 1) % pc.poly.length]!;
          const cu = alongX ? u.z : u.x;
          const cv = alongX ? v.z : v.x;
          const au = alongX ? u.x : u.z;
          const av = alongX ? v.x : v.z;
          if ((cu - line) * (cv - line) > 0 || Math.abs(cu - cv) < 1e-12) {
            if (Math.abs(cu - line) < 1e-9) {
              lo = Math.min(lo, au);
              hi = Math.max(hi, au);
            }
            continue;
          }
          const s = (line - cu) / (cv - cu);
          const a = au + (av - au) * s;
          lo = Math.min(lo, a);
          hi = Math.max(hi, a);
        }
        if (hi > lo) spans.push([lo, hi, frame.wings[pc.facet.wing]!.run]);
      }
      spans.sort((p, q) => p[0] - q[0]);
      const runs: [number, number, number][] = [];
      for (const sp of spans) {
        const last = runs[runs.length - 1];
        if (last && sp[0] <= last[1] + 1e-6) {
          last[1] = Math.max(last[1], sp[1]);
          last[2] = Math.max(last[2], sp[2]);
        } else runs.push([...sp]);
      }
      for (const [lo0, hi0, run] of runs) {
        const lo = lo0 + 0.05;
        const hi = hi0 - 0.05;
        const len = hi - lo;
        if (!(len > 0.12)) continue;
        const count = Math.max(1, Math.round(len / TILE_SEG));
        const seg = len / count;
        const off = ((i % 2) - 0.5) * seg * 0.5;
        const ang = Math.atan(lProfile(frame, run, t).slope);
        for (let k = -1; k <= count; k++) {
          const c = lo + (k + 0.5) * seg + off;
          const a = Math.max(lo, c - seg * 0.46);
          const b = Math.min(hi, c + seg * 0.46);
          if (b - a < 0.1) continue;
          const m = (a + b) / 2;
          const x = alongX ? m : line;
          const z = alongX ? line : m;
          out.push({ x, z, y: lHeight(frame, x, z), ry, ang, len: b - a, dark: (k + i + fi) % 4 === 0 });
        }
      }
    }
  }
  return out;
}

function lRoof(B: GeoBuilder, c: C, r: RoofParams & { outline: RoofOutline }): void {
  const frame = lRoofFrame(r);
  const pieces = lRoofPieces(frame);
  const col = mixc(c.main!, '#8a8078', 0.24);
  const dark = shade(col, 0.84);
  const cap = shade(col, 0.82);
  const NO_AO: AddOpts = { ao: false };
  const { a, b, bOnly } = frame.rects;
  // Wall plate over the wall tops and the fascia under the eave line: one box per wing, wing B only beyond A (no
  // two boxes share a face, so nothing flickers).
  const towards = bOnly.minZ >= a.maxZ - 1e-9 ? 1 : -1;
  const plates = (m: number) => {
    const ra = { minX: a.minX - m, maxX: a.maxX + m, minZ: a.minZ - m, maxZ: a.maxZ + m };
    const rb2 = { minX: bOnly.minX - m, maxX: bOnly.maxX + m, minZ: towards > 0 ? ra.maxZ : bOnly.minZ - m, maxZ: towards > 0 ? bOnly.maxZ + m : ra.minZ };
    return [ra, rb2];
  };
  if (frame.style === 'hip') {
    // As the rectangle hip: a wall plate over the wall tops and the eave band under the whole eave line.
    for (const q of plates(0.15)) B.add('solid', box(q.maxX - q.minX, 0.14, q.maxZ - q.minZ), shade(c.trim!, 0.92), T((q.minX + q.maxX) / 2, 0.05, (q.minZ + q.maxZ) / 2), FLAT);
    for (const q of plates(frame.overhang + 0.05)) B.add('solid', box(q.maxX - q.minX, 0.17, q.maxZ - q.minZ), shade(col, 0.72), T((q.minX + q.maxX) / 2, frame.eaveY - 0.085, (q.minZ + q.maxZ) / 2), NO_AO);
  } else {
    // Gable: the slope meets the wall tops at the wall line (no plate to show through); a fascia board under each
    // eave only — none across the gable ends (their bargeboards close them).
    for (const e of lRoofEaves(frame, pieces)) {
      const dx = e.v.x - e.u.x;
      const dz = e.v.z - e.u.z;
      const len = Math.hypot(dx, dz);
      // Inward: towards the roof (the side where the surface is).
      const nx = -dz / len;
      const nz = dx / len;
      const mx = (e.u.x + e.v.x) / 2;
      const mz = (e.u.z + e.v.z) / 2;
      const s = lHeight(frame, mx + nx * 0.2, mz + nz * 0.2) > -Infinity ? 1 : -1;
      // Boards along Z sit 2 mm lower, so two boards crossing at a corner share no face.
      const dy = Math.abs(dz) > Math.abs(dx) ? 0.002 : 0;
      B.add('solid', box(len + 0.04, 0.17, 0.08), shade(col, 0.72), T(mx + nx * s * 0.04, frame.eaveY - 0.085 - dy, mz + nz * s * 0.04, Math.atan2(-dz, dx), 0, 0), NO_AO);
    }
  }
  B.add('solid', lRoofSurface(r, frame, pieces), col, undefined, { ao: false, grad: 0.12 });
  const tile = hipTileGeometry();
  const lift = 0.035;
  for (const t of lRoofTiles(frame, pieces)) {
    const nx = Math.sin(t.ry) * Math.sin(t.ang) * lift;
    const nz = Math.cos(t.ry) * Math.sin(t.ang) * lift;
    B.add('solid', tile, t.dark ? dark : col, T(t.x + nx, t.y + Math.cos(t.ang) * lift, t.z + nz, t.ry, t.ang, 0, t.len * 0.999, 1, 1), { ao: false, jitter: 0.07 });
  }
  // Caps on the ridges and hips, a rounded lead roll in each valley; a bowed hip or valley in short pieces that
  // follow its curve (overlapping a little so the cap reads as one).
  const Y = new Vector3(0, 1, 0);
  for (const s of lRoofCreases(frame, pieces)) {
    const up = s.valley ? 0.03 : 0.05;
    const p0 = s.a.clone().setY(s.a.y + up);
    const p1 = s.b.clone().setY(s.b.y + up);
    const dir = p1.clone().sub(p0);
    const len = dir.length();
    if (len < 0.02) continue;
    const q = new Quaternion().setFromUnitVectors(Y, dir.normalize());
    const horizontal = Math.abs(s.a.y - s.b.y) < 1e-3;
    const rad = s.valley ? 0.09 : horizontal ? 0.12 : HIP_CAP_R;
    B.add('solid', cyl(rad, rad, len + 0.04, 6, true), cap, new Matrix4().compose(p0.clone().add(p1).multiplyScalar(0.5), q, new Vector3(1, 1, 1)), NO_AO);
  }
  // Gable style: plaster gable ends, bargeboards along their rakes and a round vent, as the rectangle gable.
  const plaster = mixc(CREAM, c.accent!, 0.08);
  for (const g of frame.gables) {
    const ry = g.normal.x !== 0 ? Math.PI / 2 : 0;
    const inward = 0.03;
    const gx = g.at.x - g.normal.x * inward;
    const gz = g.at.z - g.normal.z * inward;
    // The gable triangle on a plaster course as high as the lift (the slope stands lGableLift above the wall tops).
    const lift = lGableLift(frame.slope);
    B.add('solid', gableWall(g.span - 0.05, g.rise * 0.98, 0.16), plaster, T(gx, lift, gz, ry));
    B.add('solid', box(g.span - 0.05, lift, 0.16), plaster, T(gx, lift / 2, gz, ry));
    const vx = g.at.x + g.normal.x * 0.06;
    const vz = g.at.z + g.normal.z * 0.06;
    const rx = g.normal.z !== 0 ? Math.PI / 2 : 0;
    const rz = g.normal.x !== 0 ? Math.PI / 2 : 0;
    put(B, cyl(0.16, 0.16, 0.06, 12), shade(c.trim!, 0.9), vx, lift + g.rise * 0.45, vz, 0, rx, rz, FLAT);
    B.add('glass', cyl(0.11, 0.11, 0.07, 12), new Color(0.7, 0.5, 0.3), T(vx + g.normal.x * 0.01, lift + g.rise * 0.45, vz + g.normal.z * 0.01, 0, rx, rz), { ao: false, jitter: 0 });
    // Bargeboards: along both rakes at the eave edge of this end, raised by part of the bow like the rectangle
    // gable's (the bowed rake edge and its tiles stay behind the board).
    const edge = { x: g.at.x + g.normal.x * (frame.overhang + 0.05), z: g.at.z + g.normal.z * (frame.overhang + 0.05) };
    const across = { x: g.normal.z !== 0 ? 1 : 0, z: g.normal.x !== 0 ? 1 : 0 };
    const half = g.span / 2 + frame.overhang;
    for (const side of [-1, 1]) {
      const lo = new Vector3(edge.x + across.x * side * half, frame.eaveY, edge.z + across.z * side * half);
      const top = new Vector3(edge.x, frame.eaveY + frame.slope * half, edge.z);
      const ex = top.clone().sub(lo);
      const len = ex.length();
      ex.normalize();
      const ez = new Vector3(g.normal.x, 0, g.normal.z);
      const ey = ez.clone().cross(ex).normalize();
      // The board's up (ey) upwards on both rakes (turned half round the rake, so the basis stays right-handed).
      if (ey.y < 0) {
        ey.negate();
        ez.negate();
      }
      const m = new Matrix4().makeBasis(ex, ey, ez).setPosition(lo.clone().add(top).multiplyScalar(0.5).addScaledVector(ey, L_CURVE * 0.4 - 0.02));
      B.add('solid', rbox(len, 0.2, 0.1, 0.04), shade(col, 0.72), m, NO_AO);
    }
  }
}

function chimneyPiece(B: GeoBuilder, c: C): void {
  const h = PIECES.chimney.h;
  slab(B, 0.66, 0, h, 0.66, c.main!, 0, 0, 0.06);
  for (let i = 0; i < 5; i++) slab(B, 0.68, 0.35 + i * 0.45, 0.38 + i * 0.45, 0.68, shade(c.main!, 0.82), 0, 0, 0.01, FLAT);
  slab(B, 0.82, h - 0.02, h + 0.14, 0.82, c.trim!, 0, 0, 0.05, FLAT);
  put(B, cyl(0.13, 0.15, 0.26, 8), '#6b5e57', 0.12, h + 0.27, 0.08, 0, 0, 0, FLAT);
}

// ---------------------------------------------------------------------------
// Facade name signs (wall mounts) — the lettering is a canvas texture (BuildLayer)
// ---------------------------------------------------------------------------

/** Where a text piece's lettering goes (local frame). `back` = also on the reverse. */
export const TEXT_FACES: Partial<Record<PieceKind, { width: number; height: number; y: number; z: number; back?: boolean; font: number }>> = {
  name_board: { width: 1.6, height: 0.38, y: 2.33, z: WALL_HALF + 0.085, font: 64 },
  name_hanging: { width: 0.72, height: 0.34, y: 1.96, z: WALL_HALF + 0.597, back: true, font: 56 },
  name_plaque: { width: 0.52, height: 0.22, y: 1.62, z: WALL_HALF + 0.055, font: 52 },
};

function nameBoard(B: GeoBuilder, c: C): void {
  const m = PIECES.name_board.mount!;
  const z = WALL_HALF + m.depth / 2;
  slab(B, 1.76, m.y0, m.y1, m.depth, c.trim!, 0, z, 0.03);
  slab(B, 1.64, m.y0 + 0.05, m.y1 - 0.05, m.depth + 0.01, c.main!, 0, z, 0.02, FLAT);
  for (const sx of [-1, 1]) put(B, sphere(0.025), BRASS, sx * 0.8, (m.y0 + m.y1) / 2, z + m.depth / 2 + 0.01, 0, 0, 0, FLAT);
}

function nameHanging(B: GeoBuilder, c: C): void {
  const z0 = WALL_HALF;
  // Wall plate + bracket arm with a little scroll.
  slab(B, 0.12, 2.22, 2.5, 0.04, IRON, 0, z0 + 0.02, 0.01, FLAT);
  put(B, box(0.04, 0.04, 0.7), IRON, 0, 2.42, z0 + 0.37, 0, 0, 0, FLAT);
  put(B, box(0.03, 0.03, 0.42), IRON, 0, 2.3, z0 + 0.2, 0, -0.5, 0, FLAT);
  put(B, cyl(0.05, 0.05, 0.03, 8), IRON, 0, 2.42, z0 + 0.73, 0, 0, Math.PI / 2, FLAT);
  // Two chains and the board, parallel to the wall so it reads from the street.
  for (const sx of [-1, 1]) put(B, box(0.015, 0.16, 0.015), IRON, sx * 0.32, 2.32, z0 + 0.56, 0, 0, 0, FLAT);
  slab(B, 0.82, 1.74, 2.2, 0.06, c.trim!, 0, z0 + 0.56, 0.02);
  slab(B, 0.76, 1.78, 2.16, 0.07, c.main!, 0, z0 + 0.56, 0.02, FLAT);
}

function namePlaque(B: GeoBuilder, c: C): void {
  const m = PIECES.name_plaque.mount!;
  const z = WALL_HALF + m.depth / 2;
  slab(B, 0.62, m.y0, m.y1, m.depth, BRASS, 0, z, 0.02, FLAT);
  slab(B, 0.56, m.y0 + 0.03, m.y1 - 0.03, m.depth + 0.008, c.main!, 0, z, 0.01, FLAT);
}

// ---------------------------------------------------------------------------
// Furnishings
// ---------------------------------------------------------------------------

function bed(B: GeoBuilder, c: C): void {
  const wood = '#8a6648';
  slab(B, 1.3, 0.1, 0.42, 2.1, wood, 0, 0, 0.05); // frame
  legs(B, 1.3, 2.1, 0.12, 0.1, shade(wood, 0.85));
  slab(B, 1.3, 0.42, 1.05, 0.1, wood, 0, -1.0, 0.05); // headboard
  slab(B, 1.3, 0.42, 0.62, 0.08, wood, 0, 1.01, 0.04); // footboard
  slab(B, 1.22, 0.4, 0.56, 1.96, CREAM, 0, 0, 0.06); // mattress
  slab(B, 1.26, 0.5, 0.6, 1.3, c.main!, 0, 0.32, 0.06); // quilt
  slab(B, 1.28, 0.52, 0.56, 0.2, c.accent!, 0, -0.35, 0.03, FLAT); // turned-down sheet
  for (const sx of [-1, 1]) slab(B, 0.5, 0.56, 0.7, 0.32, '#f2ebdc', sx * 0.3, -0.78, 0.06); // pillows
}

function sofa(B: GeoBuilder, c: C): void {
  slab(B, 1.8, 0.1, 0.42, 0.85, c.main!, 0, 0, 0.08);
  legs(B, 1.8, 0.85, 0.1, 0.08, c.trim!);
  slab(B, 1.8, 0.42, 0.85, 0.22, shade(c.main!, 0.94), 0, -0.32, 0.09); // back
  for (const sx of [-1, 1]) slab(B, 0.2, 0.42, 0.66, 0.85, shade(c.main!, 0.97), sx * 0.8, 0, 0.08); // arms
  for (const sx of [-1, 1]) slab(B, 0.68, 0.4, 0.5, 0.6, mixc(c.main!, c.accent!, 0.15), sx * 0.35, 0.08, 0.06); // cushions
  slab(B, 0.34, 0.5, 0.78, 0.12, c.accent!, -0.52, -0.18, 0.05); // throw cushion
}

function armchair(B: GeoBuilder, c: C): void {
  slab(B, 0.9, 0.1, 0.42, 0.85, c.main!, 0, 0, 0.08);
  legs(B, 0.9, 0.85, 0.1, 0.07, c.trim!);
  slab(B, 0.9, 0.42, 0.9, 0.22, shade(c.main!, 0.94), 0, -0.32, 0.09);
  for (const sx of [-1, 1]) slab(B, 0.18, 0.42, 0.66, 0.85, shade(c.main!, 0.97), sx * 0.36, 0, 0.07);
  slab(B, 0.56, 0.4, 0.5, 0.6, mixc(c.main!, c.accent!, 0.15), 0, 0.08, 0.06);
}

function stool(B: GeoBuilder, c: C): void {
  put(B, cyl(0.21, 0.21, 0.06, 12), c.main!, 0, 0.6, 0, 0, 0, 0, FLAT);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    put(B, box(0.04, 0.6, 0.04), c.trim!, Math.sin(a) * 0.14, 0.3, Math.cos(a) * 0.14, 0, Math.cos(a) * 0.1, -Math.sin(a) * 0.1, FLAT);
  }
  put(B, cyl(0.15, 0.15, 0.02, 10), c.trim!, 0, 0.22, 0, 0, 0, 0, FLAT);
}

function desk(B: GeoBuilder, c: C): void {
  const h = PIECES.desk.h;
  slab(B, 1.3, h - 0.05, h, 0.65, c.main!, 0, 0, 0.03);
  legs(B, 1.3, 0.65, h - 0.05, 0.07, c.trim!);
  slab(B, 0.45, h - 0.26, h - 0.05, 0.58, shade(c.main!, 0.95), 0.38, 0, 0.02, FLAT); // drawer unit
  put(B, sphere(0.025), BRASS, 0.38, h - 0.15, 0.3, 0, 0, 0, FLAT);
  slab(B, 0.3, h, h + 0.03, 0.22, '#efe6d2', -0.25, 0.05, 0.01, FLAT); // papers
}

function diningTable(B: GeoBuilder, c: C): void {
  const h = PIECES.dining_table.h;
  slab(B, 1.8, h - 0.06, h, 1.0, c.main!, 0, 0, 0.04);
  slab(B, 1.6, h - 0.15, h - 0.06, 0.82, c.trim!, 0, 0, 0.02, FLAT);
  legs(B, 1.8, 1.0, h - 0.06, 0.09, c.trim!);
  slab(B, 1.2, h, h + 0.01, 0.34, mixc(CREAM, c.accent!, 0.3), 0, 0, 0.005, FLAT); // runner
}

function bookshelf(B: GeoBuilder, c: C): void {
  const h = PIECES.bookshelf.h;
  slab(B, 1.2, 0, h, 0.06, shade(c.main!, 0.85), 0, -0.17, 0.02, FLAT); // back
  for (const sx of [-1, 1]) slab(B, 0.06, 0, h, 0.4, c.main!, sx * 0.57, 0, 0.02, FLAT);
  const books = ['#8a4d3e', '#55627e', '#6f7f58', '#c4a061', '#7d5a73', '#a8705a'];
  for (let k = 0; k < 4; k++) {
    const y = 0.04 + k * 0.46;
    slab(B, 1.14, y, y + 0.04, 0.38, c.trim!, 0, 0, 0.01, FLAT);
    let x = -0.5;
    let i = k * 3;
    while (x < 0.44 && k < 4) {
      const w = 0.06 + B.random() * 0.05;
      const bh = 0.24 + B.random() * 0.12;
      if (B.random() > 0.15) put(B, box(w, bh, 0.26), books[i++ % books.length]!, x + w / 2, y + 0.04 + bh / 2, 0.02, 0, 0, 0, FLAT);
      x += w + 0.01;
    }
  }
  slab(B, 1.24, h - 0.04, h + 0.02, 0.44, c.trim!, 0, 0, 0.02, FLAT);
}

function dresser(B: GeoBuilder, c: C): void {
  const h = PIECES.dresser.h;
  slab(B, 1.1, 0.08, h - 0.04, 0.5, c.main!, 0, 0, 0.04);
  legs(B, 1.1, 0.5, 0.1, 0.07, c.trim!);
  slab(B, 1.16, h - 0.05, h, 0.54, c.trim!, 0, 0, 0.02, FLAT);
  for (let k = 0; k < 3; k++) {
    const y = 0.22 + k * 0.24;
    slab(B, 1.0, y - 0.09, y + 0.09, 0.02, shade(c.main!, 1.05), 0, 0.25, 0.01, FLAT);
    for (const sx of [-1, 1]) put(B, sphere(0.022), BRASS, sx * 0.25, y, 0.27, 0, 0, 0, FLAT);
  }
}

function kitchenCounter(B: GeoBuilder, c: C): void {
  const h = PIECES.kitchen_counter.h;
  slab(B, 1.16, 0.06, h - 0.05, 0.6, c.main!, 0, -0.02, 0.03);
  slab(B, 1.2, h - 0.05, h, 0.65, c.accent!, 0, 0, 0.02, FLAT); // stone top
  slab(B, 1.12, 0, 0.08, 0.54, shade(c.trim!, 0.8), 0, -0.04, 0.01, FLAT); // plinth
  for (const sx of [-1, 1]) {
    slab(B, 0.5, 0.14, h - 0.12, 0.02, shade(c.main!, 1.04), sx * 0.28, 0.29, 0.01, FLAT);
    put(B, box(0.02, 0.12, 0.02), c.trim!, sx * 0.08, h - 0.25, 0.31, 0, 0, 0, FLAT);
  }
}

function stove(B: GeoBuilder, c: C): void {
  const h = PIECES.stove.h;
  slab(B, 0.78, 0.08, h - 0.06, 0.62, c.main!, 0, 0, 0.05);
  legs(B, 0.78, 0.62, 0.1, 0.06, c.trim!);
  slab(B, 0.82, h - 0.06, h, 0.66, shade(c.main!, 0.8), 0, 0, 0.02, FLAT);
  for (const sx of [-1, 1]) put(B, cyl(0.12, 0.12, 0.03, 10), '#2f2f31', sx * 0.18, h + 0.015, 0, 0, 0, 0, FLAT);
  slab(B, 0.44, 0.24, 0.56, 0.03, c.trim!, 0, 0.31, 0.01, FLAT); // fire door
  glow(B, 0.32, 0.2, 0.02, 0, 0.4, 0.325); // fire window
  put(B, cyl(0.06, 0.06, 0.9, 8), '#2f2f31', 0.22, h + 0.45, -0.2, 0, 0, 0, FLAT); // flue
}

function sink(B: GeoBuilder, c: C): void {
  const h = PIECES.sink.h;
  slab(B, 0.86, 0.06, h - 0.06, 0.56, c.main!, 0, -0.02, 0.03);
  slab(B, 0.9, h - 0.12, h, 0.6, '#d6d0c4', 0, 0, 0.04); // stone basin rim
  slab(B, 0.66, h - 0.1, h + 0.005, 0.4, '#a8b4b6', 0, 0.02, 0.02, FLAT); // basin / water
  put(B, cyl(0.025, 0.025, 0.28, 8), BRASS, 0, h + 0.14, -0.24, 0, 0, 0, FLAT);
  put(B, box(0.03, 0.03, 0.16), BRASS, 0, h + 0.27, -0.17, 0, 0, 0, FLAT);
  slab(B, 0.4, 0.1, 0.5, 0.02, shade(c.main!, 1.05), 0, 0.27, 0.01, FLAT); // curtain/cupboard
}

function fireplace(B: GeoBuilder, c: C): void {
  const h = PIECES.fireplace.h;
  slab(B, 1.4, 0, h, 0.4, c.main!, 0, -0.1, 0.05); // chimney breast
  slab(B, 1.5, h - 0.08, h, 0.6, c.trim!, 0, 0, 0.03); // mantel
  slab(B, 1.5, 0, 0.08, 0.64, shade(c.main!, 0.8), 0, 0.02, 0.02, FLAT); // hearth stone
  slab(B, 0.8, 0.08, 0.78, 0.04, '#2f2a27', 0, 0.12, 0.01, FLAT); // opening
  for (let k = 0; k < 3; k++) put(B, box(0.5, 0.07, 0.07), '#6b4a36', 0, 0.14 + k * 0.03, 0.1 + (k - 1) * 0.06, (k - 1) * 0.3, 0, 0, FLAT); // logs
  glow(B, 0.5, 0.2, 0.05, 0, 0.26, 0.12); // fire
  for (let k = 0; k < 3; k++) put(B, cyl(0.04, 0.05, 0.14, 6), k % 2 ? '#c4a061' : BRASS, -0.45 + k * 0.45, h + 0.07, -0.05, 0, 0, 0, FLAT); // candlesticks/ornaments
}

function bathtub(B: GeoBuilder, c: C): void {
  const h = PIECES.bathtub.h;
  put(B, rbox(1.7, 0.46, 0.8, 0.16), c.main!, 0, h - 0.26, 0, 0, 0, 0, SOFT);
  slab(B, 1.5, h - 0.08, h - 0.04, 0.6, '#b9cbd0', 0, 0, 0.02, FLAT); // water
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) put(B, sphere(0.06), BRASS, sx * 0.68, 0.08, sz * 0.28, 0, 0, 0, FLAT);
  put(B, cyl(0.025, 0.025, 0.3, 8), BRASS, -0.78, h + 0.1, 0, 0, 0, 0, FLAT);
}

function chest(B: GeoBuilder, c: C): void {
  const h = PIECES.chest.h;
  slab(B, 0.9, 0, h - 0.12, 0.55, c.main!, 0, 0, 0.04);
  put(B, rbox(0.92, 0.14, 0.57, 0.06), shade(c.main!, 1.04), 0, h - 0.07, 0, 0, 0, 0, SOFT);
  for (const sx of [-1, 1]) slab(B, 0.06, 0.02, h - 0.02, 0.58, IRON, sx * 0.32, 0, 0.01, FLAT);
  put(B, box(0.1, 0.12, 0.03), BRASS, 0, h - 0.18, 0.29, 0, 0, 0, FLAT);
}

function barrel(B: GeoBuilder, c: C): void {
  const h = PIECES.barrel.h;
  put(B, cyl(0.27, 0.3, h * 0.5, 12), c.main!, 0, h * 0.25, 0, 0, 0, 0, SOFT);
  put(B, cyl(0.3, 0.27, h * 0.5, 12), c.main!, 0, h * 0.75, 0, 0, 0, 0, SOFT);
  for (const y of [0.12, h / 2, h - 0.12]) put(B, cyl(0.305, 0.305, 0.04, 12), IRON, 0, y, 0, 0, 0, 0, FLAT);
  put(B, cyl(0.26, 0.26, 0.02, 12), shade(c.main!, 0.85), 0, h, 0, 0, 0, 0, FLAT);
}

function floorLamp(B: GeoBuilder, c: C): void {
  put(B, cyl(0.16, 0.18, 0.04, 10), c.trim!, 0, 0.02, 0, 0, 0, 0, FLAT);
  put(B, cyl(0.02, 0.02, 1.3, 6), BRASS, 0, 0.68, 0, 0, 0, 0, FLAT);
  glow(B, 0.12, 0.1, 0.12, 0, 1.36, 0);
  put(B, cyl(0.13, 0.2, 0.26, 10, true), c.main!, 0, 1.42, 0, 0, 0, 0, FLAT);
}

function tableLamp(B: GeoBuilder, c: C): void {
  put(B, cyl(0.07, 0.09, 0.2, 10), c.accent!, 0, 0.1, 0, 0, 0, 0, FLAT);
  glow(B, 0.08, 0.07, 0.08, 0, 0.25, 0);
  put(B, cyl(0.08, 0.14, 0.18, 10, true), c.main!, 0, 0.33, 0, 0, 0, 0, FLAT);
}

function plantTall(B: GeoBuilder, c: C): void {
  put(B, cyl(0.24, 0.18, 0.42, 10), c.main!, 0, 0.21, 0, 0, 0, 0, SOFT);
  put(B, cyl(0.21, 0.21, 0.02, 10), '#5a4535', 0, 0.42, 0, 0, 0, 0, FLAT);
  for (let k = 0; k < 7; k++) {
    const a = k * 2.4;
    const y = 0.7 + (k % 4) * 0.16;
    put(B, sphere(0.2 + B.random() * 0.06), k % 2 ? c.trim! : c.accent!, Math.sin(a) * 0.15, y, Math.cos(a) * 0.15, 0, 0, 0, FLAT);
  }
  put(B, box(0.03, 0.5, 0.03), '#6b5a3a', 0, 0.65, 0, 0, 0, 0, FLAT);
}

function plantSmall(B: GeoBuilder, c: C): void {
  put(B, cyl(0.12, 0.09, 0.18, 8), c.main!, 0, 0.09, 0, 0, 0, 0, FLAT);
  for (let k = 0; k < 4; k++) put(B, sphere(0.09), k % 2 ? c.trim! : c.accent!, Math.sin(k * 1.6) * 0.06, 0.25 + (k % 2) * 0.06, Math.cos(k * 1.6) * 0.06, 0, 0, 0, FLAT);
}

function wallShelf(B: GeoBuilder, c: C): void {
  const m = PIECES.wall_shelf.mount!;
  const z = WALL_HALF + m.depth / 2;
  slab(B, 1.0, m.y0 + 0.02, m.y0 + 0.06, m.depth, c.main!, 0, z, 0.01, FLAT);
  for (const sx of [-1, 1]) put(B, box(0.04, 0.16, m.depth * 0.8), c.trim!, sx * 0.4, m.y0 - 0.06, z - 0.02, 0, 0, 0, FLAT);
  put(B, cyl(0.06, 0.06, 0.16, 8), '#b8735a', -0.3, m.y0 + 0.14, z, 0, 0, 0, FLAT);
  put(B, cyl(0.05, 0.05, 0.12, 8), '#cfe0e6', -0.13, m.y0 + 0.12, z, 0, 0, 0, FLAT);
  for (let k = 0; k < 4; k++) put(B, box(0.05, 0.22, 0.16), ['#8a4d3e', '#55627e', '#6f7f58', '#c4a061'][k]!, 0.12 + k * 0.06, m.y0 + 0.17, z, 0, 0, 0, FLAT);
}

function picture(B: GeoBuilder, c: C, variant: string): void {
  const m = PIECES.picture.mount!;
  const z = WALL_HALF + m.depth / 2;
  const cy = (m.y0 + m.y1) / 2;
  slab(B, 0.8, m.y0, m.y1, m.depth, c.main!, 0, z, 0.01, FLAT); // frame
  slab(B, 0.66, m.y0 + 0.07, m.y1 - 0.07, m.depth + 0.006, '#f1e8d6', 0, z, 0.005, FLAT); // mat
  const fz = z + m.depth / 2 + 0.006;
  // A few painted shapes, flat on the canvas.
  const p = (w: number, h: number, x: number, y: number, col: ColorLike) => put(B, box(w, h, 0.004), col, x, cy + y, fz, 0, 0, 0, FLAT);
  if (variant === 'harbour') {
    p(0.56, 0.24, 0, 0.1, c.trim!);
    p(0.56, 0.2, 0, -0.12, '#6f879c');
    p(0.12, 0.08, -0.1, -0.06, c.accent!);
    p(0.02, 0.16, -0.1, 0.04, '#5c4233');
  } else if (variant === 'flowers') {
    p(0.56, 0.44, 0, 0, '#d9cdb4');
    put(B, cyl(0.06, 0.05, 0.12, 8), '#8a9ca8', 0, cy - 0.14, fz, 0, 0, 0, FLAT);
    for (let k = 0; k < 5; k++) put(B, sphere(0.045), k % 2 ? c.trim! : '#f1d27a', -0.1 + k * 0.05, cy + 0.02 + (k % 2) * 0.05, fz + 0.01, 0, 0, 0, FLAT);
  } else {
    p(0.56, 0.22, 0, 0.11, c.accent!);
    p(0.56, 0.22, 0, -0.11, c.trim!);
    p(0.2, 0.08, 0.12, 0.02, mixc(c.trim!, '#5c6a40', 0.5));
    put(B, sphere(0.04), '#f4e3a8', -0.15, cy + 0.15, fz, 0, 0, 0, FLAT);
  }
}

/** The clock's dial (the hands are separate meshes in BuildLayer, set from the world clock). */
export const CLOCK_FACE = { y: 2.34, z: WALL_HALF + 0.075, r: 0.17 } as const;
function wallClock(B: GeoBuilder, c: C): void {
  const m = PIECES.wall_clock.mount!;
  const z = WALL_HALF + m.depth / 2;
  put(B, cyl(0.22, 0.22, m.depth, 16), c.main!, 0, CLOCK_FACE.y, z, 0, Math.PI / 2, 0, SOFT);
  put(B, cyl(0.18, 0.18, 0.01, 16), '#f3ecdc', 0, CLOCK_FACE.y, z + m.depth / 2, 0, Math.PI / 2, 0, FLAT);
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    put(B, box(0.012, k % 3 === 0 ? 0.04 : 0.02, 0.006), '#4a3627', Math.sin(a) * 0.145, CLOCK_FACE.y + Math.cos(a) * 0.145, z + m.depth / 2 + 0.008, 0, 0, -a, FLAT);
  }
}

function mirror(B: GeoBuilder, c: C): void {
  const m = PIECES.mirror.mount!;
  const z = WALL_HALF + m.depth / 2;
  slab(B, 0.6, m.y0, m.y1, m.depth, c.main!, 0, z, 0.02, FLAT);
  B.add('glass', box(0.48, m.y1 - m.y0 - 0.12, 0.01), new Color(0.75, 0.82, 0.86), T(0, (m.y0 + m.y1) / 2, z + m.depth / 2 + 0.004), { ao: false, jitter: 0 });
}

function curtains(B: GeoBuilder, c: C): void {
  const m = PIECES.curtains.mount!;
  const z = WALL_HALF + 0.05;
  put(B, cyl(0.02, 0.02, 1.3, 6), BRASS, 0, m.y1 - 0.04, z, 0, 0, Math.PI / 2, FLAT);
  for (const sx of [-1, 1]) {
    // Gathered drapes either side of the window: a few soft folds.
    for (let k = 0; k < 3; k++) put(B, box(0.1, m.y1 - m.y0 - 0.08, 0.05), shade(c.main!, 0.92 + k * 0.05), sx * (0.5 + k * 0.07), (m.y0 + m.y1) / 2 - 0.02, z - 0.01 + (k % 2) * 0.015, 0, 0, 0, FLAT);
    put(B, box(0.24, 0.04, 0.07), c.trim!, sx * 0.57, m.y0 + 0.45, z + 0.01, 0, 0, 0, FLAT); // tie-back
  }
}

function rugRound(B: GeoBuilder, c: C): void {
  put(B, cyl(0.8, 0.8, 0.02, 20), c.trim!, 0, 0.01, 0, 0, 0, 0, FLAT);
  put(B, cyl(0.66, 0.66, 0.026, 20), c.main!, 0, 0.013, 0, 0, 0, 0, FLAT);
  put(B, cyl(0.42, 0.42, 0.03, 18), c.accent!, 0, 0.015, 0, 0, 0, 0, FLAT);
  put(B, cyl(0.2, 0.2, 0.034, 14), c.main!, 0, 0.017, 0, 0, 0, 0, FLAT);
}

function shopCounter(B: GeoBuilder, c: C): void {
  const h = PIECES.shop_counter.h;
  slab(B, 1.6, 0.06, h - 0.05, 0.56, c.main!, 0, 0.02, 0.04);
  slab(B, 1.66, h - 0.05, h, 0.62, c.trim!, 0, 0, 0.02, FLAT);
  for (let k = 0; k < 5; k++) slab(B, 0.02, 0.12, h - 0.1, 0.02, shade(c.main!, 0.85), -0.64 + k * 0.32, 0.3, 0.005, FLAT); // panelling
  put(B, cyl(0.12, 0.14, 0.18, 10), '#cfe0e6', 0.5, h + 0.09, 0, 0, 0, 0, FLAT); // jar
  slab(B, 0.3, h, h + 0.1, 0.2, BRASS, -0.4, -0.05, 0.02, FLAT); // little till
}

function recordPlayer(B: GeoBuilder, c: C): void {
  slab(B, 0.42, 0, 0.12, 0.36, c.main!, 0, 0, 0.02, FLAT);
  put(B, cyl(0.14, 0.14, 0.012, 16), '#26221f', -0.04, 0.128, 0, 0, 0, 0, FLAT);
  put(B, cyl(0.04, 0.04, 0.014, 8), '#b4644c', -0.04, 0.13, 0, 0, 0, 0, FLAT);
  put(B, box(0.02, 0.02, 0.2), BRASS, 0.14, 0.14, 0.02, 0.4, 0, 0, FLAT);
  put(B, cone(0.12, 0.2, 8), BRASS, 0.12, 0.32, -0.1, 0, -0.9, 0, FLAT); // horn
}

/** Build the geometry of a round-2 kind; false = not one of them. */
export function buildRound2(B: GeoBuilder, kind: PieceKind, c: C, variant: string, params?: string): boolean {
  switch (kind) {
    case 'house_roof':
      houseRoof(B, c, params);
      return true;
    case 'chimney':
      chimneyPiece(B, c);
      return true;
    case 'name_board':
      nameBoard(B, c);
      return true;
    case 'name_hanging':
      nameHanging(B, c);
      return true;
    case 'name_plaque':
      namePlaque(B, c);
      return true;
    case 'bed':
      bed(B, c);
      return true;
    case 'sofa':
      sofa(B, c);
      return true;
    case 'armchair':
      armchair(B, c);
      return true;
    case 'stool':
      stool(B, c);
      return true;
    case 'desk':
      desk(B, c);
      return true;
    case 'dining_table':
      diningTable(B, c);
      return true;
    case 'bookshelf':
      bookshelf(B, c);
      return true;
    case 'dresser':
      dresser(B, c);
      return true;
    case 'kitchen_counter':
      kitchenCounter(B, c);
      return true;
    case 'stove':
      stove(B, c);
      return true;
    case 'sink':
      sink(B, c);
      return true;
    case 'fireplace':
      fireplace(B, c);
      return true;
    case 'bathtub':
      bathtub(B, c);
      return true;
    case 'chest':
      chest(B, c);
      return true;
    case 'barrel':
      barrel(B, c);
      return true;
    case 'floor_lamp':
      floorLamp(B, c);
      return true;
    case 'table_lamp':
      tableLamp(B, c);
      return true;
    case 'plant_tall':
      plantTall(B, c);
      return true;
    case 'plant_small':
      plantSmall(B, c);
      return true;
    case 'wall_shelf':
      wallShelf(B, c);
      return true;
    case 'picture':
      picture(B, c, variant);
      return true;
    case 'wall_clock':
      wallClock(B, c);
      return true;
    case 'mirror':
      mirror(B, c);
      return true;
    case 'curtains':
      curtains(B, c);
      return true;
    case 'rug_round':
      rugRound(B, c);
      return true;
    case 'shop_counter':
      shopCounter(B, c);
      return true;
    case 'record_player':
      recordPlayer(B, c);
      return true;
    case 'stairs':
      stairsMesh(B, c); // Brief ST (client/src/build/stairsMesh.ts)
      return true;
    case 'ladder':
      ladderMesh(B, c); // Brief LD (client/src/build/ladderMesh.ts)
      return true;
    case 'menu_board':
      menuBoardMesh(B, c); // Brief MN (client/src/build/menuMesh.ts)
      return true;
    case 'menu_aframe':
      menuAframeMesh(B, c); // Brief MN
      return true;
    case 'string_lights':
      stringLightsMesh(B, c, variant); // Brief BL (client/src/build/seasonalMeshes.ts; bulbs: BuiltBulbs.tsx)
      return true;
    case 'wall_lantern':
      wallLanternMesh(B, c); // Brief BL
      return true;
    case 'wreath':
      wreathMesh(B, c); // Brief BL
      return true;
    case 'holiday_tree':
      holidayTreeMesh(B, c); // Brief BL
      return true;
    case 'snowman':
      snowmanMesh(B, c, variant); // Brief BL
      return true;
    default:
      return false;
  }
}

/** Where the glowing bit (lamp glass, fire) of a light piece is, for halos and point lights (local y, z). */
export const GLOW_AT: Partial<Record<PieceKind, { y: number; z: number; size: number }>> = {
  lamp: { y: 1.97, z: 0, size: 1.3 },
  floor_lamp: { y: 1.38, z: 0, size: 0.9 },
  table_lamp: { y: 0.27, z: 0, size: 0.55 },
  fireplace: { y: 0.3, z: 0.2, size: 1.0 },
  stove: { y: 0.42, z: 0.36, size: 0.6 },
  // Signs are lit from just above the board (a halo on the lettering would wash it out).
  name_board: { y: 2.74, z: WALL_HALF + 0.26, size: 0.5 },
  name_hanging: { y: 2.42, z: WALL_HALF + 0.62, size: 0.42 },
  name_plaque: { y: 1.94, z: WALL_HALF + 0.18, size: 0.32 },
  // Brief BL: the wall lantern glows like the garden lamp (its glass, out from the wall face).
  wall_lantern: { y: LANTERN.y, z: WALL_HALF + LANTERN.z, size: 0.55 },
};
void CONFIG;
