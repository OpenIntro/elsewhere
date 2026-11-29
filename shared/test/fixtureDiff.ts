/**
 * Cycle 07, Brief MF — the movement-fixture diff rule (pure helpers, no I/O).
 *
 * The three recorded movement fixtures (`shared/test/fixtures/moves-level0.json`,
 * `server/test/fixtures/moves-level0-room.json`, `server/test/fixtures/unseated-moves.json`) may only
 * change where a NEW static collider stands: every row whose recording differs from the previous one
 * must lie within `DIFF_RULE_METRES` of a new collider (its start, its end, the swept segment between
 * them, the segment to its target, and its isWalkable probe point when that output changed), and every
 * other row must equal the previous recording exactly.
 *
 * The procedure (`node scripts/rerecord-movement-fixtures.mjs --dry`, then without `--dry`) is in
 * ARCHITECTURE.md, "Movement fixtures". The tests use `patchToPrevious` to rebuild the previous
 * recording from the new rows and the fixture's stored `changedRows`, and compare its sha256 with the
 * stored `previousSha256` / `previousRowsSha256`: a row that changed without being listed (or listed
 * with a wrong previous value) breaks that sha.
 */
import { createHash } from 'node:crypto';
import type { Collider, Vec2 } from '@elsewhere/shared';

/** The rule's distance: a changed row must lie within this of a new collider (m). */
export const DIFF_RULE_METRES = 1.5;

/** Where a row's move happened: start, target (null when not finite), end, and an isWalkable probe. */
export interface MoveGeometry {
  from: Vec2;
  to: Vec2 | null;
  end: Vec2;
  /** A point the row also queried (isWalkable); only counted when that output changed. */
  probe?: Vec2 | null;
}

/** One changed row as stored in a fixture's `changedRows`. */
export interface ChangedRow {
  /** 'rows': the stored rows; 'hash': the moves only hashed (sha256). */
  set: 'rows' | 'hash';
  index: number;
  /** The previous recording's row, and the new one (exactly as JSON-serialised). */
  old: unknown;
  new: unknown;
  /** Geometry of the old and the new move (start, target, end, probe when it changed). */
  oldMove: MoveGeometry;
  newMove: MoveGeometry;
  /** Distance (m) to the nearest new collider: the larger of the old and the new move's. */
  distance: number;
  /** That collider's id. */
  collider: string;
}

export const sha256 = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex');

/** Round-trips through JSON (what the fixture files store: NaN / Infinity become null). */
export const asJson = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Indices of rows that differ (compared as JSON). Both lists must have the same length. */
export function diffRows(oldRows: readonly unknown[], newRows: readonly unknown[]): number[] {
  if (oldRows.length !== newRows.length) throw new Error(`row counts differ: ${oldRows.length} vs ${newRows.length}`);
  const out: number[] = [];
  for (let i = 0; i < oldRows.length; i++) if (JSON.stringify(oldRows[i]) !== JSON.stringify(newRows[i])) out.push(i);
  return out;
}

const finite = (p: Vec2 | null | undefined): p is Vec2 => !!p && Number.isFinite(p.x) && Number.isFinite(p.z);

/** Distance from p to the collider's surface (0 inside). */
function pointToCollider(p: Vec2, c: Collider): number {
  if (c.shape === 'circle') return Math.max(0, Math.hypot(p.x - c.x, p.z - c.z) - c.radius);
  // Local frame (inverse of rotateOffset: local x → (cos, −sin), local z → (sin, cos)).
  const cs = Math.cos(c.yaw);
  const sn = Math.sin(c.yaw);
  const wx = p.x - c.x;
  const wz = p.z - c.z;
  const lx = wx * cs - wz * sn;
  const lz = wx * sn + wz * cs;
  const dx = Math.max(0, Math.abs(lx) - c.halfWidth);
  const dz = Math.max(0, Math.abs(lz) - c.halfDepth);
  return Math.hypot(dx, dz);
}

/** Distance from segment a-b to the collider's surface (sampled every 5 mm; exact at the ends). */
function segmentToCollider(a: Vec2, b: Vec2, c: Collider): number {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const n = Math.max(1, Math.ceil(len / 0.005));
  let best = Infinity;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const d = pointToCollider({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }, c);
    if (d < best) best = d;
    if (best === 0) break;
  }
  return best;
}

/**
 * The distance from a move (its start, end and the swept segment between them; the segment to its
 * target when finite; its probe when given) to the nearest of `colliders`, with that collider's id.
 */
export function nearestColliderDistance(move: MoveGeometry, colliders: readonly Collider[]): { distance: number; collider: string } {
  let best = { distance: Infinity, collider: '' };
  for (const c of colliders) {
    let d = Infinity;
    if (finite(move.from) && finite(move.end)) d = Math.min(d, segmentToCollider(move.from, move.end, c));
    else if (finite(move.end)) d = Math.min(d, pointToCollider(move.end, c));
    if (finite(move.from) && finite(move.to)) d = Math.min(d, segmentToCollider(move.from, move.to, c));
    if (finite(move.probe)) d = Math.min(d, pointToCollider(move.probe, c));
    if (d < best.distance) best = { distance: d, collider: c.id };
  }
  return best;
}

/**
 * Builds the `changedRows` entries between two recordings of the same moves. `geometry(row, i)` gives
 * a row's move; `probeChanged(old, new)` says whether only-probe outputs differ (then the probe counts).
 */
export function changedRowsOf(
  set: ChangedRow['set'],
  oldRows: readonly unknown[],
  newRows: readonly unknown[],
  geometry: (row: unknown, index: number, which: 'old' | 'new', probeChanged: boolean) => MoveGeometry,
  probeChanged: (oldRow: unknown, newRow: unknown) => boolean,
  colliders: readonly Collider[],
): ChangedRow[] {
  const a = asJson(oldRows);
  const b = asJson(newRows);
  return diffRows(a, b).map((index) => {
    const pc = probeChanged(a[index], b[index]);
    const oldMove = geometry(a[index], index, 'old', pc);
    const newMove = geometry(b[index], index, 'new', pc);
    const o = nearestColliderDistance(oldMove, colliders);
    const n = nearestColliderDistance(newMove, colliders);
    const far = o.distance >= n.distance ? o : n;
    return { set, index, old: a[index], new: b[index], oldMove, newMove, distance: far.distance, collider: far.collider };
  });
}

/** The previous recording of `set`, rebuilt from the new rows by putting back every changed row's old value. */
export function patchToPrevious(newRows: readonly unknown[], changed: readonly ChangedRow[], set: ChangedRow['set']): unknown[] {
  const out = asJson(newRows).slice();
  for (const c of changed) {
    if (c.set !== set) continue;
    if (c.index < 0 || c.index >= out.length) throw new Error(`changed row ${set}#${c.index} out of range`);
    if (JSON.stringify(out[c.index]) !== JSON.stringify(c.new)) throw new Error(`changed row ${set}#${c.index}: the new row differs from the recorded one`);
    out[c.index] = c.old;
  }
  return out;
}

/** The rule: the changed rows (by distance, recomputed from their stored geometry) that break it. */
export function ruleViolations(changed: readonly ChangedRow[], colliders: readonly Collider[]): ChangedRow[] {
  return changed.filter((c) => {
    const d = Math.max(nearestColliderDistance(c.oldMove, colliders).distance, nearestColliderDistance(c.newMove, colliders).distance);
    return !(d <= DIFF_RULE_METRES);
  });
}
