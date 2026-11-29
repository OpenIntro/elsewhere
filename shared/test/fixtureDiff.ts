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
 *  3. every other changed row is a KNOCK-ON: its starting state differs, and a direct change comes
 *     before it in the same chained walk segment (the walks re-seat every `segment` moves: 25 in the
 *     shared walk, 100 in the room walk), so the changes end at or before the next re-seat;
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

/** A run of knock-on rows after a direct change, inside one walk segment. */
export interface KnockOnRun {
  set: ChangedRow['set'];
  /** The direct change it follows. */
  after: number;
  start: number;
  end: number;
  length: number;
}

/** The knock-on runs (consecutive knock-on rows in one segment), each with the direct change before it (-1: none). */
export function knockOnRuns(changed: readonly ChangedRow[], segment: number): KnockOnRun[] {
  const runs: KnockOnRun[] = [];
  const lastDirect = new Map<string, number>();
  for (const c of [...changed].sort((x, y) => (x.set === y.set ? x.index - y.index : x.set < y.set ? -1 : 1))) {
    const seg = Math.floor(c.index / segment);
    const key = `${c.set}:${seg}`;
    if (c.direct) {
      lastDirect.set(key, c.index);
      continue;
    }
    const prev = runs.at(-1);
    if (prev && prev.set === c.set && prev.end === c.index - 1 && Math.floor(prev.start / segment) === seg) {
      prev.end = c.index;
      prev.length++;
    } else runs.push({ set: c.set, after: lastDirect.get(key) ?? -1, start: c.index, end: c.index, length: 1 });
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
 * The rule (2 and 3 above): direct changes within DIFF_RULE_METRES of `colliders` (distance recomputed
 * from the stored geometry); knock-ons only after a direct change earlier in the same `segment`.
 */
export function ruleViolations(changed: readonly ChangedRow[], colliders: readonly Collider[], segment: number): Violation[] {
  const out: Violation[] = [];
  const directAt = (set: string, seg: number, before: number) => changed.some((d) => d.direct && d.set === set && Math.floor(d.index / segment) === seg && d.index < before);
  for (const c of changed) {
    if (c.direct) {
      const d = Math.max(nearestColliderDistance(c.oldMove, colliders).distance, nearestColliderDistance(c.newMove, colliders).distance);
      if (!(d <= DIFF_RULE_METRES)) out.push({ set: c.set, index: c.index, why: `direct change ${d.toFixed(3)} m from the nearest new collider` });
    } else if (!directAt(c.set, Math.floor(c.index / segment), c.index)) {
      out.push({ set: c.set, index: c.index, why: `knock-on with no direct change before it in its segment (moves ${Math.floor(c.index / segment) * segment}–${Math.floor(c.index / segment) * segment + segment - 1})` });
    }
  }
  return out;
}
