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
  PieceIndex,
  WALL_KINDS,
  autoLevel,
  enclosureAt,
  footprintOf,
  groundRange,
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

/** Single = today's one-piece flow; Line = a straight run; Area = a rectangle; Room = walls round a rectangle (planRoom). */
export type DragMode = 'single' | 'line' | 'area' | 'room';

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
  /** Cells to build (identical pieces already there are left out), at most DRAG_MAX. A room's cells carry their own kind in `req` (walls, the doorway, floors). */
  cells: DragCell[];
  /** Cells left out because an identical piece is already there. */
  skipped: DragCellPos[];
  /** Room drag / Floor this room: what the plan is ("room" = walls round a rectangle, "floor" = the missing floor of a room). */
  shape?: 'room' | 'floor';
  /** Why the plan is empty when it is not for lack of room (the cap: ROOM_TOO_BIG). */
  message?: string;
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
  mode: Exclude<DragMode, 'single' | 'room'>,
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

// ---------------------------------------------------------------------------
// Room drag (cycle 05 Brief RD): walls round a rectangle, one doorway, floors when the house stands
// propped (or when chosen) — and "Floor this room" for a floorless house of yours. Every piece is still
// one ordinary placement through the queue; nothing here is trusted by the server.
// ---------------------------------------------------------------------------

/** The status text of a room that does not fit one drag (the plan is then empty). */
export const ROOM_TOO_BIG = 'Too big for one drag — 6 x 4 m at most with floors';

/** Wall kinds that drag a room, and the opening each gets (a fence pen gets a gate). */
const ROOM_DOOR: Partial<Record<PieceKind, PieceKind>> = { wall: 'doorway', wall_window: 'doorway', fence: 'gate' };

/** Does this kind drag a room in Room mode (walls, window walls, fences)? */
export function roomApplies(kind: PieceKind): boolean {
  return ROOM_DOOR[kind] !== undefined;
}

/** The opening a room of this wall kind gets on its door side. */
export function roomDoorKind(kind: PieceKind): PieceKind {
  return ROOM_DOOR[kind] ?? 'doorway';
}

/** Room sides, in the order Rotate steps through them: 0 = north (−z), 1 = east (+x), 2 = south (+z), 3 = west (−x). */
export type RoomSide = 0 | 1 | 2 | 3;

interface Box {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** A room drag's rectangle (wall centre lines): the press corner on the 1 m grid, whole 2 m wall lengths towards the end point, at least one wall a side. */
export function roomRect(start: Vec2, end: Vec2): Box & { nx: number; nz: number } {
  const g = CONFIG.building.grid;
  const ax = Math.round(Math.round(start.x / g) * g);
  const az = Math.round(Math.round(start.z / g) * g);
  const len = PIECES.wall.w;
  const dx = end.x - ax;
  const dz = end.z - az;
  const nx = Math.max(1, Math.round(Math.abs(dx) / len));
  const nz = Math.max(1, Math.round(Math.abs(dz) / len));
  const bx = ax + (dx < 0 ? -1 : 1) * nx * len;
  const bz = az + (dz < 0 ? -1 : 1) * nz * len;
  return { minX: Math.min(ax, bx), maxX: Math.max(ax, bx), minZ: Math.min(az, bz), maxZ: Math.max(az, bz), nx, nz };
}

/** One cell of a room plan: where, how turned, and which piece (wall / doorway / floor). */
export interface RoomCell extends DragCellPos {
  kind: PieceKind;
}

/**
 * A room from `start` to `end` (ground points, opposite corners): walls round the outline — each side a
 * `planRun` from corner to corner, so corners are shared, never doubled — with one opening (doorway, a
 * fence's gate) in the middle of side `doorSide`, and, when `floors`, the floor tiles inside (`planRect`).
 * More than DRAG_MAX pieces: no cells and ROOM_TOO_BIG. Order: walls first, floors last.
 */
export function planRoom(start: Vec2, end: Vec2, wallKind: PieceKind, doorSide: number, floors: boolean): { cells: RoomCell[]; message: string } {
  const r = roomRect(start, end);
  const half = PIECES.wall.w / 2;
  const side = norm4(doorSide) as RoomSide;
  const total = 2 * (r.nx + r.nz) + (floors ? r.nx * r.nz : 0);
  if (total > DRAG_MAX) return { cells: [], message: ROOM_TOO_BIG };
  // Each side as a run between its corners (from the first wall's centre to the last one's).
  const sides: Record<RoomSide, DragCellPos[]> = {
    0: planRun({ x: r.minX + half, z: r.minZ }, { x: r.maxX - half, z: r.minZ }, wallKind, 0),
    1: planRun({ x: r.maxX, z: r.minZ + half }, { x: r.maxX, z: r.maxZ - half }, wallKind, 1),
    2: planRun({ x: r.minX + half, z: r.maxZ }, { x: r.maxX - half, z: r.maxZ }, wallKind, 0),
    3: planRun({ x: r.minX, z: r.minZ + half }, { x: r.minX, z: r.maxZ - half }, wallKind, 1),
  };
  const door = roomDoorKind(wallKind);
  const cells: RoomCell[] = [];
  for (const s of [0, 1, 2, 3] as RoomSide[]) {
    const run = sides[s];
    const at = Math.floor((run.length - 1) / 2);
    run.forEach((c, i) => cells.push({ ...c, kind: s === side && i === at ? door : wallKind }));
  }
  if (floors) {
    const tiles = planRect({ x: r.minX + PIECES.floor.w / 2, z: r.minZ + PIECES.floor.d / 2 }, { x: r.maxX - PIECES.floor.w / 2, z: r.maxZ - PIECES.floor.d / 2 }, 'floor', 0);
    for (const t of tiles) cells.push({ ...t, kind: 'floor' });
  }
  return { cells, message: '' };
}

/** The side of a room rectangle nearest a point (where the doorway goes first; Rotate steps on from it). */
export function nearestRoomSide(r: Box, p: Vec2 | null): RoomSide {
  if (!p) return 2;
  const dx = (p.x - (r.minX + r.maxX) / 2) / Math.max(1, r.maxX - r.minX);
  const dz = (p.z - (r.minZ + r.maxZ) / 2) / Math.max(1, r.maxZ - r.minZ);
  if (Math.abs(dx) > Math.abs(dz)) return dx > 0 ? 1 : 3;
  return dz > 0 ? 2 : 0;
}

/** A ground wall higher than this above the lowest ground under it stands propped (the room then gets floors). */
export const ROOM_PROPPED = 0.15;

/** Uphill first: the highest ground under the piece first (on a slope the first piece sets the house's level). */
function uphillFirst(cells: readonly RoomCell[]): RoomCell[] {
  const top = new Map<RoomCell, number>();
  for (const c of cells) top.set(c, groundRange(footprintOf(c)).max);
  return [...cells].sort((a, b) => top.get(b)! - top.get(a)!);
}

/** Walls first (uphill first), floors last (uphill first). */
function sendOrder(cells: readonly RoomCell[]): RoomCell[] {
  return [...uphillFirst(cells.filter((c) => c.kind !== 'floor')), ...uphillFirst(cells.filter((c) => c.kind === 'floor'))];
}

/** The variant a piece of `kind` takes in a room of `variant` (the same style when it has it). */
function variantIn(kind: PieceKind, variant: string): string {
  return PIECES[kind].variants.some((v) => v.id === variant) ? variant : PIECES[kind].variants[0]!.id;
}

/**
 * Plan cells in the order the queue will send them: each one's request is what the single ghost would
 * request there once the cells before it stand (they are put into the index for the moment of planning,
 * then taken out again), so on a slope every wall and floor shows the level the house will have.
 */
function planInOrder<P extends PieceLike & { variant?: string }>(
  cells: readonly RoomCell[],
  variants: (k: PieceKind) => string,
  lockLevel: number | null,
  ctx: PlacementContext<P>,
  heightAt: HeightAt,
): { cells: DragCell[]; skipped: DragCellPos[] } {
  const out: DragCell[] = [];
  const skipped: DragCellPos[] = [];
  const temp: string[] = [];
  try {
    cells.forEach((c, i) => {
      // A room's floors go on the storey its walls stand on (the single ghost with that storey locked),
      // never up onto the walls as a ceiling.
      const lock = c.kind === 'floor' && lockLevel === null ? (out.find((o) => o.ok && o.req.kind !== 'floor')?.req.level ?? 0) : lockLevel;
      const { req, res } = aimRequest(c.kind, variants(c.kind), c, c.rot, lock, undefined, ctx);
      const planned = req.level;
      if (identicalAt(ctx, req, (l) => (lock !== null ? l === lock : l <= planned))) {
        skipped.push(c);
        return;
      }
      if (res.ok) {
        out.push({ req, ok: true, message: '', y: res.y });
        const id = `~plan${i}`;
        ctx.index.add({ id, kind: req.kind, variant: req.variant, x: req.x, z: req.z, rot: req.rot, level: req.level, y: res.y, ownerId: ctx.builderId, ownerName: '' } as unknown as P);
        temp.push(id);
      } else out.push({ req, ok: false, reason: res.reason, message: refusalText(res.reason, res.label), y: heightAt(req.x, req.z) + req.level * CONFIG.building.storeyHeight });
    });
  } finally {
    for (const id of temp) ctx.index.remove(id);
  }
  return { cells: out, skipped };
}

/**
 * Room mode: the room from `start` to `end` as placement requests — walls (uphill first), then floors.
 * Floors come when `floorsChosen` (the Floors checkbox) or when any wall would stand propped on a
 * foundation (a floorless propped house walks on the bare slope). Over the cap: an empty plan with
 * ROOM_TOO_BIG as its message.
 */
export function planRoomDrag<P extends PieceLike & { variant?: string }>(
  start: Vec2,
  end: Vec2,
  wallKind: PieceKind,
  variant: string,
  floorVariant: string,
  doorSide: number,
  floorsChosen: boolean,
  lockLevel: number | null,
  ctx: PlacementContext<P>,
  heightAt: HeightAt,
): DragPlan | null {
  if (!roomApplies(wallKind)) return null;
  const variants = (k: PieceKind) => (k === 'floor' ? variantIn('floor', floorVariant) : variantIn(k, variant));
  const empty = (message: string): DragPlan => ({ kind: wallKind, variant, cells: [], skipped: [], shape: 'room', message });
  let room = planRoom(start, end, wallKind, doorSide, floorsChosen);
  if (room.message) return empty(room.message);
  let planned = planInOrder(sendOrder(room.cells), variants, lockLevel, ctx, heightAt);
  const propped = planned.cells.some((c) => c.ok && c.req.level === 0 && c.req.kind !== 'floor' && c.y - groundRange(footprintOf(c.req)).min > ROOM_PROPPED);
  if (!floorsChosen && propped) {
    room = planRoom(start, end, wallKind, doorSide, true);
    if (room.message) return empty(room.message);
    planned = planInOrder(sendOrder(room.cells), variants, lockLevel, ctx, heightAt);
  }
  return { kind: wallKind, variant, cells: planned.cells, skipped: planned.skipped, shape: 'room' };
}

/** "7 walls, 1 doorway, 4 floor tiles" — a room plan's count for the status line. */
export function roomCountLabel(cells: readonly { req: { kind: PieceKind } }[]): string {
  const n = new Map<PieceKind, number>();
  for (const c of cells) n.set(c.req.kind, (n.get(c.req.kind) ?? 0) + 1);
  // Walls, then the opening, then floors (whatever order the pieces go in).
  const rank = (k: PieceKind) => (k === 'floor' ? 2 : k === 'doorway' || k === 'gate' ? 1 : 0);
  return [...n]
    .sort((a, b) => rank(a[0]) - rank(b[0]))
    .map(([k, v]) => dragCountLabel(k, v))
    .join(', ');
}

/** "Floor this room": the room of yours a point stands in and its missing floor tiles. */
export interface RoomFloorOffer {
  /** The room (wall centre lines) and the rectangles whose union it is. */
  rect: Box;
  parts: Box[];
  /** Floor tiles the room has room for. */
  total: number;
  /** The tiles with no floor yet (ground storey; the house's level is set when each is validated). */
  missing: DragCellPos[];
}

/**
 * "Floor this room" (pure): the room containing `p`, found over ONLY your own pieces (as the homes rule
 * finds a house: `enclosureAt` on an index of the owner's pieces, so nobody else's building can make or
 * change your room), on the ground storey, and the floor tiles it is missing. Not offered (null) when
 * there is no such room, when any wall-type piece on its outline belongs to someone else, or when the
 * floor is already full.
 */
export function floorThisRoom<P extends PieceLike>(index: PieceIndex<P>, me: string, p: Vec2 & { y?: number }): RoomFloorOffer | null {
  if (!me) return null;
  const R = 14;
  const mine = new PieceIndex<P>();
  for (const q of index.query({ minX: p.x - R, maxX: p.x + R, minZ: p.z - R, maxZ: p.z + R })) if (q.ownerId === me) mine.add(q);
  const e = enclosureAt(mine, p);
  if (!e || e.storey !== 0) return null;
  // Every boundary wall is yours: no wall-type piece of anyone else stands on the room's outline.
  for (const q of index.query(e.rect, 0.5)) {
    if (q.ownerId === me || q.level !== e.storey || !WALL_KINDS.includes(q.kind)) continue;
    if (onOutline(e.parts, footprintOf(q))) return null;
  }
  const fw = PIECES.floor.w;
  const fd = PIECES.floor.d;
  const tiles: DragCellPos[] = [];
  const seen = new Set<string>();
  for (const r of e.parts) {
    const nx = Math.round((r.maxX - r.minX) / fw);
    const nz = Math.round((r.maxZ - r.minZ) / fd);
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const s = snapToGrid('floor', { x: r.minX + fw / 2 + i * fw, z: r.minZ + fd / 2 + j * fd }, 0);
        const k = `${s.x},${s.z}`;
        if (seen.has(k)) continue;
        seen.add(k);
        tiles.push({ x: s.x, z: s.z, rot: 0 });
      }
  }
  const floored = (t: DragCellPos) => index.query({ minX: t.x, maxX: t.x, minZ: t.z, maxZ: t.z }, 0.01).some((q) => q.kind === 'floor' && q.level === e.storey && within(footprintOf(q), t, -0.01));
  const missing = tiles.filter((t) => !floored(t));
  if (!missing.length) return null;
  return { rect: { ...e.rect }, parts: e.parts.map((r) => ({ ...r })), total: tiles.length, missing };
}

/** The missing floor of a room as placement requests (ground storey, uphill first, at most DRAG_MAX). */
export function planFloorThisRoom<P extends PieceLike & { variant?: string }>(offer: RoomFloorOffer, floorVariant: string, ctx: PlacementContext<P>, heightAt: HeightAt): DragPlan {
  const v = variantIn('floor', floorVariant);
  const cells = uphillFirst(offer.missing.map((t) => ({ ...t, kind: 'floor' as PieceKind }))).slice(0, DRAG_MAX);
  const planned = planInOrder(cells, () => v, 0, ctx, heightAt);
  return { kind: 'floor', variant: v, cells: planned.cells, skipped: planned.skipped, shape: 'floor' };
}

function within(r: Box, p: Vec2, m = 0): boolean {
  return p.x >= r.minX - m && p.x <= r.maxX + m && p.z >= r.minZ - m && p.z <= r.maxZ + m;
}

/** Does a wall-type piece's footprint lie along the outline of the union of `parts` (its centre within 0.3 m of an edge, overlapping the edge's span)? */
function onOutline(parts: readonly Box[], f: Box): boolean {
  const cx = (f.minX + f.maxX) / 2;
  const cz = (f.minZ + f.maxZ) / 2;
  const w = f.maxX - f.minX;
  const d = f.maxZ - f.minZ;
  const T = 0.3;
  for (const r of parts) {
    if (w >= d - 1e-6 && (Math.abs(cz - r.minZ) <= T || Math.abs(cz - r.maxZ) <= T) && f.maxX > r.minX + 0.05 && f.minX < r.maxX - 0.05) return true;
    if (d >= w - 1e-6 && (Math.abs(cx - r.minX) <= T || Math.abs(cx - r.maxX) <= T) && f.maxZ > r.minZ + 0.05 && f.minZ < r.maxZ - 0.05) return true;
  }
  return false;
}
