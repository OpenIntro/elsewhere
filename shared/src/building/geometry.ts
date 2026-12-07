/**
 * Piece geometry: footprints (axis-aligned; rotations are quarter turns), wall mounts, colliders, tops, grid snapping.
 * Part of the building rulebook; import it through the barrel `../building.js`, never directly.
 */
import { CONFIG } from '../config.js';
import { rotateOffset, type Vec2 } from '../math.js';
import type { BoxCollider } from '../world/colliders.js';
import { type PieceKind, PIECES } from './catalog.js';
import { type RoofParams, parseRoofParams } from './roofs.js';
import type { PieceIndex } from './pieceIndex.js';

// ---------------------------------------------------------------------------
// Piece geometry (axis-aligned: rotations are quarter turns)
// ---------------------------------------------------------------------------

/** The minimal description of a piece needed by the rules. */
export interface PieceLike {
  id: string;
  kind: PieceKind;
  x: number;
  z: number;
  rot: number;
  level: number;
  y: number;
  ownerId: string;
  /** Parametric pieces only (house roof): compact JSON, see RoofParams. */
  params?: string;
  /** Helper pieces only (shared/src/helpers.ts): the home owner it was placed for, who may always remove it. */
  hostId?: string;
}

/** Axis-aligned footprint rectangle. */
export interface Rect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export function yawOfRot(rot: number): number {
  return (((rot % 4) + 4) % 4) * (Math.PI / 2);
}

/** World-space footprint of a piece kind at (x, z, rot). */
export function footprint(kind: PieceKind, x: number, z: number, rot: number): Rect {
  const d = PIECES[kind];
  const odd = (((rot % 4) + 4) % 4) % 2 === 1;
  const hw = (odd ? d.d : d.w) / 2;
  const hd = (odd ? d.w : d.d) / 2;
  return { minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd };
}

/** Local frame size (w × d) of a piece: params for parametric pieces, else the catalog's. */
export function pieceSize(kind: PieceKind, params?: string | RoofParams | null): { w: number; d: number } {
  const def = PIECES[kind];
  if (def.param === 'roof') {
    const r = typeof params === 'string' || params == null ? parseRoofParams(params) : params;
    if (r) return { w: r.w, d: r.d };
  }
  return { w: def.w, d: def.d };
}

/** Kinds a mount can hang on, and whether that wall has a door / window opening. */
const MOUNT_WALLS: Partial<Record<PieceKind, 'plain' | 'window' | 'door'>> = { wall: 'plain', wall_window: 'window', doorway: 'door' };
/** Half the thickness of a wall (mounts start at the face). */
export const WALL_HALF = 0.12;

/** World centre of what a mount occupies (it hangs off the face of the wall at x, z). */
export function mountCentre(kind: PieceKind, x: number, z: number, rot: number): Vec2 {
  const m = PIECES[kind].mount!;
  const yaw = yawOfRot(rot);
  const off = WALL_HALF + m.depth / 2;
  return { x: x + Math.sin(yaw) * off, z: z + Math.cos(yaw) * off };
}

/** Footprint of any placed piece (parametric size, wall mounts off the wall face). */
export function footprintOf(p: Pick<PieceLike, 'kind' | 'x' | 'z' | 'rot'> & { params?: string | undefined }): Rect {
  const def = PIECES[p.kind];
  const { w, d } = pieceSize(p.kind, p.params);
  const odd = (((p.rot % 4) + 4) % 4) % 2 === 1;
  const hw = (odd ? d : w) / 2;
  const hd = (odd ? w : d) / 2;
  const c = def.mount ? mountCentre(p.kind, p.x, p.z, p.rot) : { x: p.x, z: p.z };
  return { minX: c.x - hw, maxX: c.x + hw, minZ: c.z - hd, maxZ: c.z + hd };
}

/**
 * Wall-mount rule: the wall a mount hangs on — one of the builder's walls at
 * the same level whose centre is (x, z) and which runs across `rot` (the
 * mount faces out of it). Doorways only take mounts above the door, window
 * walls only curtains or mounts above the window.
 */
export function mountWall<P extends PieceLike>(index: PieceIndex<P>, kind: PieceKind, x: number, z: number, rot: number, level: number): { wall: P | null; reason?: 'unsupported' | 'mount_blocked' } {
  const m = PIECES[kind].mount;
  if (!m) return { wall: null, reason: 'unsupported' };
  for (const q of index.query({ minX: x - 0.05, maxX: x + 0.05, minZ: z - 0.05, maxZ: z + 0.05 })) {
    const type = MOUNT_WALLS[q.kind];
    if (!type || q.level !== level || Math.abs(q.x - x) > 1e-6 || Math.abs(q.z - z) > 1e-6 || q.rot % 2 !== rot % 2) continue;
    if (m.windowOnly && type !== 'window') return { wall: null, reason: 'mount_blocked' };
    if (!m.windowOnly && type === 'window' && m.y0 < 1.97) return { wall: null, reason: 'mount_blocked' };
    if (type === 'door' && m.y0 < 2.1) return { wall: null, reason: 'mount_blocked' };
    return { wall: q };
  }
  return { wall: null, reason: 'unsupported' };
}

export function rectsOverlap(a: Rect, b: Rect, shrink = 0.02): boolean {
  return a.minX + shrink < b.maxX && b.minX + shrink < a.maxX && a.minZ + shrink < b.maxZ && b.minZ + shrink < a.maxZ;
}
export function expand(r: Rect, m: number): Rect {
  return { minX: r.minX - m, maxX: r.maxX + m, minZ: r.minZ - m, maxZ: r.maxZ + m };
}
export function rectContains(r: Rect, p: Vec2, inset = 0): boolean {
  return p.x >= r.minX + inset && p.x <= r.maxX - inset && p.z >= r.minZ + inset && p.z <= r.maxZ - inset;
}

/** Top of a structural piece (where floors/roofs/walls above rest). */
export function pieceTop(p: PieceLike): number {
  const d = PIECES[p.kind];
  return d.structural ? p.y + CONFIG.building.storeyHeight : p.kind === 'floor' ? p.y + (p.level === 0 ? d.h : 0) : p.y + d.h;
}

/** Collision shapes for a piece (empty unless it is a solid piece on the ground). */
export function pieceColliders(p: PieceLike): BoxCollider[] {
  const d = PIECES[p.kind];
  if (!d.solid || p.level !== 0) return [];
  const yaw = yawOfRot(p.rot);
  const boxes = d.colliders ?? [{ x: 0, z: 0, hw: d.w / 2, hd: d.d / 2 }];
  return boxes.map((b, i) => {
    const o = rotateOffset({ x: b.x, z: b.z }, yaw);
    return { id: `bp_${p.id}_${i}`, shape: 'box', source: 'structure', x: p.x + o.x, z: p.z + o.z, halfWidth: b.hw, halfDepth: b.hd, yaw };
  });
}

/** Sample points across a footprint (corners, edges, centre, ~0.5 m spacing). */
export function footprintSamples(r: Rect, step = 0.5): Vec2[] {
  const out: Vec2[] = [];
  const nx = Math.max(1, Math.ceil((r.maxX - r.minX) / step));
  const nz = Math.max(1, Math.ceil((r.maxZ - r.minZ) / step));
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) out.push({ x: r.minX + ((r.maxX - r.minX) * i) / nx, z: r.minZ + ((r.maxZ - r.minZ) * j) / nz });
  return out;
}

/** Snap a cursor ground point to a piece's grid. */
export function snapToGrid(kind: PieceKind, p: Vec2, rot: number): Vec2 {
  const d = PIECES[kind];
  const s = d.snap;
  // Odd-width spans (e.g. 1 m steps across) keep their edges on grid lines.
  const odd = (((rot % 4) + 4) % 4) % 2 === 1;
  const w = odd ? d.d : d.w;
  const dd = odd ? d.w : d.d;
  const offX = s >= 1 && Math.round(w) % 2 === 1 ? 0.5 : 0;
  const offZ = s >= 1 && Math.round(dd) % 2 === 1 ? 0.5 : 0;
  const g = CONFIG.building.grid;
  const sx = Math.round((p.x - offX) / s) * s + offX;
  const sz = Math.round((p.z - offZ) / s) * s + offZ;
  return { x: Math.round(sx / g) * g, z: Math.round(sz / g) * g };
}

// ---------------------------------------------------------------------------
// Wire helpers (snapshot rows)
// ---------------------------------------------------------------------------

export interface PieceRecord extends PieceLike {
  variant: string;
  ownerName: string;
  text?: string;
  createdAt?: number;
}
