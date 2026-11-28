/**
 * Drag to build — the plan (pure; no DOM, no network, no three.js).
 *
 *  - `planRun(start, end, kind, rot)`: a straight run of walls / window walls / half walls / fences,
 *    snapped to the piece grid (1 m) and to the dominant axis of the drag (a diagonal drag follows the
 *    axis it moved most along), one piece-length apart.
 *  - `planRect(start, end, kind, rot)`: a rectangle of floors or rugs at the piece's footprint spacing
 *    (rounded up to the placement grid).
 *  - `planDrag(...)`: the cells as placement requests (kind / variant / x / z / rot / level only),
 *    each exactly what the single ghost would request at that cell (`aimRequest`, which the ghost
 *    itself uses), validated with the shared predicate for the green / red preview. Cells already
 *    holding an identical piece are skipped.
 *
 * At most DRAG_MAX pieces per drag. Every piece is still one ordinary placement the server validates
 * (see dragQueue.ts); nothing here is trusted by the server.
 */
import {
  CONFIG,
  PIECES,
  autoLevel,
  footprintOf,
  refusalText,
  snapToGrid,
  validatePlacement,
  type PieceKind,
  type PieceLike,
  type PlacementContext,
  type PlacementResult,
  type Vec2,
} from '@elsewhere/shared';

/** At most this many pieces per drag (one drag never floods the build bucket). */
export const DRAG_MAX = 16;

/** Single = today's one-piece flow; Line = a straight run; Area = a rectangle. */
export type DragMode = 'single' | 'line' | 'area';

const RUN_KINDS: ReadonlySet<PieceKind> = new Set<PieceKind>(['wall', 'wall_window', 'half_wall', 'fence']);
const RECT_KINDS: ReadonlySet<PieceKind> = new Set<PieceKind>(['floor', 'rug']);

/**
 * How a kind drags: a run (walls, fences), a rectangle (floors, rugs) or not at all (roofs, mounts,
 * table-top pieces, steps, doorways, pillars, furniture: those stay single).
 */
export function dragShape(kind: PieceKind): 'run' | 'rect' | null {
  return RUN_KINDS.has(kind) ? 'run' : RECT_KINDS.has(kind) ? 'rect' : null;
}

/** One cell of a drag: where the piece goes and how it is turned. */
export interface DragCellPos {
  x: number;
  z: number;
  rot: number;
}

const norm4 = (r: number) => ((Math.round(r) % 4) + 4) % 4;

/** A run's rotation for an axis (0 = along world X, 1 = along world Z): the chosen one if it already lies along it. */
function runRot(axis: 0 | 1, rot: number): number {
  const r = norm4(rot);
  return r % 2 === axis ? r : (r + 1) % 4;
}

/**
 * A straight run from `start` to `end` (ground points). The first piece is where the drag began
 * (snapped as the single ghost snaps); the run follows the dominant axis of the drag; one piece per
 * piece-length (rounded to the nearest whole piece), at most DRAG_MAX.
 */
export function planRun(start: Vec2, end: Vec2, kind: PieceKind, rot: number): DragCellPos[] {
  const dx0 = end.x - start.x;
  const dz0 = end.z - start.z;
  // Barely moved: one piece, turned as chosen.
  if (Math.abs(dx0) < 0.5 && Math.abs(dz0) < 0.5) {
    const s = snapToGrid(kind, start, norm4(rot));
    return [{ x: s.x, z: s.z, rot: norm4(rot) }];
  }
  const axis: 0 | 1 = Math.abs(dx0) >= Math.abs(dz0) ? 0 : 1;
  const r = runRot(axis, rot);
  const s = snapToGrid(kind, start, r);
  const len = PIECES[kind].w;
  const along = axis === 0 ? end.x - s.x : end.z - s.z;
  const dir = along < 0 ? -1 : 1;
  const n = Math.min(DRAG_MAX, Math.max(1, Math.round(Math.abs(along) / len) + 1));
  const out: DragCellPos[] = [];
  for (let i = 0; i < n; i++) {
    const off = dir * i * len;
    out.push(axis === 0 ? { x: s.x + off, z: s.z, rot: r } : { x: s.x, z: s.z + off, rot: r });
  }
  return out;
}

/** Spacing (world X, world Z) of a piece's footprint, rounded up to the placement grid. */
function rectStep(kind: PieceKind, rot: number): { sx: number; sz: number } {
  const d = PIECES[kind];
  const odd = norm4(rot) % 2 === 1;
  const g = CONFIG.building.grid;
  const up = (v: number) => Math.ceil(v / g - 1e-9) * g;
  return { sx: up(odd ? d.d : d.w), sz: up(odd ? d.w : d.d) };
}

/**
 * A rectangle from `start` to `end`: the first tile where the drag began (snapped as the single ghost
 * snaps), tiles at the footprint spacing towards the end point, at most DRAG_MAX in all (columns first,
 * then as many rows as fit).
 */
export function planRect(start: Vec2, end: Vec2, kind: PieceKind, rot = 0): DragCellPos[] {
  const r = norm4(rot);
  const s = snapToGrid(kind, start, r);
  const { sx, sz } = rectStep(kind, r);
  const ax = end.x - s.x;
  const az = end.z - s.z;
  const nx = Math.min(DRAG_MAX, Math.max(1, Math.round(Math.abs(ax) / sx) + 1));
  const ny = Math.min(Math.max(1, Math.floor(DRAG_MAX / nx)), Math.max(1, Math.round(Math.abs(az) / sz) + 1));
  const dxs = ax < 0 ? -1 : 1;
  const dzs = az < 0 ? -1 : 1;
  const out: DragCellPos[] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) out.push({ x: s.x + dxs * i * sx, z: s.z + dzs * j * sz, rot: r });
  return out;
}

/** A placement request as the client sends it (kind / variant / x / z / rot / level only). */
export interface DragRequest {
  kind: PieceKind;
  variant: string;
  x: number;
  z: number;
  rot: number;
  level: number;
}

/**
 * The single ghost's request at a ground point: snapped to the piece's grid, on the locked storey,
 * else on the `level` asked for (falling back to the lowest valid one), else the lowest valid storey
 * (`autoLevel`). The ghost (actions.ts `aimAt`) and every drag cell both come from here.
 */
export function aimRequest<P extends PieceLike>(
  kind: PieceKind,
  variant: string,
  p: Vec2,
  rot: number,
  lockLevel: number | null,
  level: number | undefined,
  ctx: PlacementContext<P>,
): { req: DragRequest; res: PlacementResult } {
  const snapped = snapToGrid(kind, p, rot);
  const lv = lockLevel ?? level;
  const base = { kind, variant, x: snapped.x, z: snapped.z, rot };
  let res = lv !== undefined ? validatePlacement({ ...base, level: lv }, ctx) : autoLevel(base, ctx);
  if (!res.ok && lv !== undefined && lockLevel === null) res = autoLevel(base, ctx);
  return { req: { ...base, level: res.ok ? res.level : (lv ?? 0) }, res };
}

/** One planned cell: its request and the shared predicate's verdict (green / red + why). */
export interface DragCell {
  req: DragRequest;
  ok: boolean;
  /** Refusal code / text when red. */
  reason?: string;
  message: string;
  /** Where the ghost stands (validated height, or the ground + storeys when refused). */
  y: number;
}

export interface DragPlan {
  kind: PieceKind;
  variant: string;
  /** Cells to build (identical pieces already there are left out), at most DRAG_MAX. */
  cells: DragCell[];
  /** Cells left out because an identical piece is already there. */
  skipped: DragCellPos[];
}

/** Same footprint, same kind and variant, same storey: the piece is already there. */
function identicalAt<P extends PieceLike & { variant?: string }>(ctx: PlacementContext<P>, req: DragRequest, levels: (l: number) => boolean): boolean {
  const fp = footprintOf(req);
  const eq = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  for (const q of ctx.index.query(fp)) {
    if (q.kind !== req.kind || !levels(q.level) || (q.variant !== undefined && q.variant !== req.variant)) continue;
    const f = footprintOf(q);
    if (eq(f.minX, fp.minX) && eq(f.maxX, fp.maxX) && eq(f.minZ, fp.minZ) && eq(f.maxZ, fp.maxZ)) return true;
  }
  return false;
}

/** Ground height fallback for refused cells (supplied by the caller: the shared groundHeight). */
export type HeightAt = (x: number, z: number) => number;

/**
 * Turn a drag into placement requests: each cell's request is what the single ghost would request
 * there; identical pieces already in place are skipped (on the locked storey, or — automatic storey —
 * at or below the storey the ghost would climb to).
 */
export function planDrag<P extends PieceLike & { variant?: string }>(
  mode: Exclude<DragMode, 'single'>,
  start: Vec2,
  end: Vec2,
  kind: PieceKind,
  variant: string,
  rot: number,
  lockLevel: number | null,
  ctx: PlacementContext<P>,
  heightAt: HeightAt,
): DragPlan | null {
  const shape = dragShape(kind);
  if (!shape) return null;
  let cells: DragCellPos[];
  if (shape === 'run') cells = planRun(start, end, kind, rot);
  else if (mode === 'line') {
    // Line with floors / rugs: one row along the dominant axis.
    const flat = Math.abs(end.x - start.x) >= Math.abs(end.z - start.z) ? { x: end.x, z: start.z } : { x: start.x, z: end.z };
    cells = planRect(start, flat, kind, rot);
  } else cells = planRect(start, end, kind, rot);
  const out: DragCell[] = [];
  const skipped: DragCellPos[] = [];
  for (const c of cells) {
    const { req, res } = aimRequest(kind, variant, c, c.rot, lockLevel, undefined, ctx);
    const planned = req.level;
    if (identicalAt(ctx, req, (l) => (lockLevel !== null ? l === lockLevel : l <= planned))) {
      skipped.push(c);
      continue;
    }
    if (res.ok) out.push({ req, ok: true, message: '', y: res.y });
    else out.push({ req, ok: false, reason: res.reason, message: refusalText(res.reason, res.label), y: heightAt(req.x, req.z) + req.level * CONFIG.building.storeyHeight });
  }
  return { kind, variant, cells: out, skipped };
}

/** "6 walls", "9 floor tiles", "1 fence" — the count for the status line. */
export function dragCountLabel(kind: PieceKind, n: number): string {
  const names: Partial<Record<PieceKind, [string, string]>> = {
    wall: ['wall', 'walls'],
    wall_window: ['window wall', 'window walls'],
    half_wall: ['half wall', 'half walls'],
    fence: ['fence', 'fences'],
    floor: ['floor tile', 'floor tiles'],
    rug: ['rug', 'rugs'],
  };
  const [one, many] = names[kind] ?? [PIECES[kind].name.toLowerCase(), `${PIECES[kind].name.toLowerCase()}s`];
  return `${n} ${n === 1 ? one : many}`;
}
