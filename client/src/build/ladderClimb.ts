/**
 * Brief LD: the client's ladders and the climb both clients draw. The server moves a climber at once
 * (a `climb` correction for the climber, one patch for everyone else); this finds the ladder such a
 * move went up or down (its spots at both ends) so LocalPlayer and RemotePlayers can play the 0.6 s
 * climb along `ladderClimbPose` instead of a straight line through the floor.
 */
import { LADDER_CLIMB_MS, ladderClimbPose, ladderSpots, laddersOf, levelSurfaceAt, type LadderPlacement, type Vec2 } from '@elsewhere/shared';
import { LADDER_MESH_RISE } from './ladderMesh.js';
import { clientStairs, levelStandHeight, upstairsEnabled } from './stairsState.js';
import { pieces } from './store.js';

let seen = -1;
let list: LadderPlacement[] = [];
/** The ladders of the client's piece index (rebuilt when it changes). */
export function clientLadders(): readonly LadderPlacement[] {
  if (pieces.version !== seen) {
    seen = pieces.version;
    list = laddersOf(pieces.index);
  }
  return list;
}

/**
 * Cycle 07 QA: how much a drawn ladder is stretched upwards (BuildLayer), as `stairsDrawScale` does for
 * flights. The mesh reaches `LADDER_MESH_RISE` (a ground floor's boards to the floor above), but a ladder
 * standing on an upper floor climbs a whole storey to its landing (upper floors are flush), so without
 * this it was drawn 0.18 m short of the floor it leads to. 1 without a landing.
 */
export function ladderDrawScale(id: string): number {
  const l = clientLadders().find((q) => q.id === id);
  const top = l && ladderSpots(l).top;
  if (!l || !top) return 1;
  const h = levelSurfaceAt(pieces.index, top, l.level + 1, clientStairs());
  return h === null || h <= l.y ? 1 : (h - l.y) / LADDER_MESH_RISE;
}

/** How near a ladder's spots a move's two ends must be to count as a climb. */
const SPOT_MATCH = 0.5;

export interface Climb {
  ladder: LadderPlacement;
  up: boolean;
  /** Feet heights at the bottom and the top. */
  y0: number;
  y1: number;
  /** performance.now() when it started. */
  start: number;
}

/**
 * The climb a move from `from` to `to` is (one end at a ladder's bottom spot, the other at its top
 * spot), or null. `up` when it ended at the top. Heights: where feet stand at each spot.
 */
export function climbBetween(from: Vec2, to: Vec2, start: number): Climb | null {
  if (!upstairsEnabled()) return null;
  const near = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z) <= SPOT_MATCH;
  for (const l of clientLadders()) {
    const { bottom, top } = ladderSpots(l);
    if (!top) continue;
    const up = near(from, bottom) && near(to, top);
    const down = near(from, top) && near(to, bottom);
    if (!up && !down) continue;
    return { ladder: l, up, y0: levelStandHeight(bottom.x, bottom.z, l.level), y1: levelStandHeight(top.x, top.z, l.level + 1), start };
  }
  return null;
}

/** Where a climber is drawn at `now` (null once the climb is over). */
export function climbPose(c: Climb, now: number): { x: number; y: number; z: number } | null {
  const u = (now - c.start) / LADDER_CLIMB_MS;
  if (u >= 1) return null;
  return ladderClimbPose(c.ladder, c.up, c.y0, c.y1, u);
}
