/**
 * Cycle 07, Brief MF — the movement-fixture diff rule (pure helpers, no I/O).
 *
 * The three recorded movement fixtures (`shared/test/fixtures/moves-level0.json`,
 * `server/test/fixtures/moves-level0-room.json`, `server/test/fixtures/unseated-moves.json`) may only
 * change where a NEW static collider stands. The rule (orchestrator ruling, cycle 07):
 *  1. replaying with the new colliders switched off reproduces the previous recording exactly;
 *  2. every DIRECTLY changed row — its starting state (position, level, carried budget, the move sent)
 *     identical to the previous recording, its result different — lies within `DIFF_RULE_METRES` of a
 *     new collider (its start, end, the swept segment between them, the segment to its target, and its
 *     isWalkable probe point when that answer changed);
 *  3. (ruling 2: causation, not segment boundaries) every other changed row is a KNOCK-ON: its
 *     starting state differs, and the row before it is changed too (direct or knock-on). So each run
 *     of changed rows starts with a direct change and continues without a gap until the starting
 *     state again equals the previous recording. A changed row that is not direct and whose
 *     predecessor is unchanged fails, and no run is longer than `MAX_RUN` (150) rows. No numeric
 *     tolerance: a 2e-14 difference in the carried budget is a real difference;
 *  4. every row not listed in `changedRows` equals the previous recording exactly.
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
  /** True when the starting state equals the previous recording's (a direct change); false: a knock-on. */
  direct: boolean;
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
 * Builds the `changedRows` entries between two recordings of the same moves. `geometry(row, i, which,
 * probeChanged)` gives a row's move; `probeChanged(old, new)` says whether the probe's answer differs
 * (then the probe counts); `startChanged(i)` says whether the row's starting state differs.
 */
export function changedRowsOf(
  set: ChangedRow['set'],
  oldRows: readonly unknown[],
  newRows: readonly unknown[],
  geometry: (row: unknown, index: number, which: 'old' | 'new', probeChanged: boolean) => MoveGeometry,
  probeChanged: (oldRow: unknown, newRow: unknown) => boolean,
  colliders: readonly Collider[],
  startChanged: (index: number) => boolean,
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
    return { set, index, old: a[index], new: b[index], direct: !startChanged(index), oldMove, newMove, distance: far.distance, collider: far.collider };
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

/** Sanity cap (ruling 2): no run of changed rows is longer than this. */
export const MAX_RUN = 150;

/** A run of changed rows: contiguous indices in one set, normally starting with a direct change. */
export interface ChangeRun {
  set: ChangedRow['set'];
  start: number;
  end: number;
  length: number;
  /** Direct changes inside the run (the first should be `start`). */
  direct: number[];
}

/** The runs of contiguous changed rows, per set, in index order. */
export function changeRuns(changed: readonly ChangedRow[]): ChangeRun[] {
  const runs: ChangeRun[] = [];
  const sorted = [...changed].sort((x, y) => (x.set === y.set ? x.index - y.index : x.set < y.set ? -1 : 1));
  for (const c of sorted) {
    const prev = runs.at(-1);
    if (prev && prev.set === c.set && prev.end === c.index - 1) {
      prev.end = c.index;
      prev.length++;
      if (c.direct) prev.direct.push(c.index);
    } else runs.push({ set: c.set, start: c.index, end: c.index, length: 1, direct: c.direct ? [c.index] : [] });
  }
  return runs;
}

/** A broken rule: the row and why. */
export interface Violation {
  set: ChangedRow['set'];
  index: number;
  why: string;
}

/**
 * The rule (clauses 2 and 3' above): direct changes within DIFF_RULE_METRES of `colliders` (distance
 * recomputed from the stored geometry); a knock-on only right after another changed row; runs at most
 * MAX_RUN rows.
 */
export function ruleViolations(changed: readonly ChangedRow[], colliders: readonly Collider[]): Violation[] {
  const out: Violation[] = [];
  const isChanged = new Set(changed.map((c) => `${c.set}#${c.index}`));
  for (const c of changed) {
    if (c.direct) {
      const d = Math.max(nearestColliderDistance(c.oldMove, colliders).distance, nearestColliderDistance(c.newMove, colliders).distance);
      if (!(d <= DIFF_RULE_METRES)) out.push({ set: c.set, index: c.index, why: `direct change ${d.toFixed(3)} m from the nearest new collider` });
    } else if (!isChanged.has(`${c.set}#${c.index - 1}`)) {
      out.push({ set: c.set, index: c.index, why: 'knock-on whose previous row is unchanged (its run does not start with a direct change)' });
    }
  }
  for (const r of changeRuns(changed)) if (r.length > MAX_RUN) out.push({ set: r.set, index: r.start, why: `run ${r.set}#${r.start}-${r.end} is ${r.length} rows (cap ${MAX_RUN})` });
  return out;
}
