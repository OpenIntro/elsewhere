/**
 * Brief QL: House 4's back-garden pocket. Reproduction (the island-wide NavGrid navigation.ts uses:
 * 0.5 m cells, 0.4 m radius + 0.1 m margin): the two cells at (-44.25, 29.25) / (-44.25, 29.75), between
 * the cottage, its garden fence (fence_house_4_1) and its mailbox, form their own grid component. The only
 * way out on the grid is diagonal, to (-43.75, 28.75), and the grid never cuts a corner, so findPath from
 * there resolves every target to a spot inside the pocket (one point, never exact): a player standing there
 * could not tap-to-move anywhere. The shared collision does not close it: a straight walk to (-43.75, 28.75)
 * is clear. navigation.ts `findGroundPath` now steps out onto the open ground first.
 */
import { describe, expect, it } from 'vitest';
import { CONFIG, isWalkable, resolveMovement, type Vec2 } from '@elsewhere/shared';
import { NavGrid, findPath, segmentClear } from '../src/player/pathfinding.js';
import { POCKET_CELLS, findGroundPath, pocketExit } from '../src/player/navigation.js';

const R = CONFIG.movement.playerRadius;
const grid = new NavGrid().build();
const POCKET = { x: -44.22, z: 29.2 };
const TARGETS: Vec2[] = [
  { x: -38.9, z: 26 }, // House 4's gravel path
  { x: -37.2, z: 24.4 }, // where it meets the Residential loop
  { x: -40.4, z: 28.4 }, // the path's top end, by the garden
  { x: -45.5, z: 33.5 }, // north of the cottage
  { x: -52, z: 22 }, // behind it, by the meadow trail
  { x: -44.47, z: 20.81 }, // the meadow gate
];

/** Follow a path's waypoints with the shared movement (as LocalPlayer does, without prediction): where you end up. */
function follow(from: Vec2, points: readonly Vec2[]): { end: Vec2; stuck: boolean } {
  let p = { ...from };
  let i = 0;
  let still = 0;
  for (let step = 0; step < 6000 && i < points.length; step++) {
    const wp = points[i]!;
    const d = Math.hypot(wp.x - p.x, wp.z - p.z);
    if (d <= (i === points.length - 1 ? 0.12 : 0.45)) {
      i++;
      continue;
    }
    const s = Math.min(d, CONFIG.movement.walkSpeed / 30);
    const q = resolveMovement(p, { x: p.x + ((wp.x - p.x) / d) * s, z: p.z + ((wp.z - p.z) / d) * s }, R);
    still = Math.hypot(q.x - p.x, q.z - p.z) < 1e-3 ? still + 1 : 0;
    p = q;
    if (still > 30) return { end: p, stuck: true };
  }
  return { end: p, stuck: false };
}

describe("House 4's back-garden pocket", () => {
  it('reproduction: the pocket is its own small grid component, and findPath from it is swallowed (one point, never exact)', () => {
    expect(isWalkable(POCKET, R)).toBe(true);
    const start = grid.nearestCell(POCKET.x, POCKET.z, 0, 8);
    const comp = grid.comp[start]!;
    let cells = 0;
    for (const c of grid.comp) if (c === comp) cells++;
    expect(cells).toBeLessThanOrEqual(POCKET_CELLS);
    for (const t of TARGETS) {
      const res = findPath(grid, POCKET, t)!;
      expect(res.exact).toBe(false);
      expect(res.points.length).toBe(1);
      expect(Math.hypot(res.goal.x - POCKET.x, res.goal.z - POCKET.z)).toBeLessThan(1);
    }
  });

  it('the shared collision does not close it: the pocket opens onto the garden in a straight walk', () => {
    const exit = pocketExit(grid, POCKET)!;
    expect(exit).not.toBeNull();
    expect(exit.length).toBe(1);
    expect(Math.hypot(exit[0]!.x - POCKET.x, exit[0]!.z - POCKET.z)).toBeLessThan(1.2);
    expect(segmentClear(POCKET, exit[0]!, grid, 0.1)).toBe(true);
    expect(isWalkable(exit[0]!, R)).toBe(true);
  });

  it('from the pocket, tap-to-move routes now reach every target (exact, walked with the shared collision)', () => {
    for (const t of TARGETS) {
      const res = findGroundPath(grid, POCKET, t)!;
      expect(res.exact, `to (${t.x}, ${t.z})`).toBe(true);
      const w = follow(POCKET, res.points);
      expect(w.stuck, `to (${t.x}, ${t.z}): stuck at (${w.end.x.toFixed(2)}, ${w.end.z.toFixed(2)})`).toBe(false);
      expect(Math.hypot(w.end.x - t.x, w.end.z - t.z), `to (${t.x}, ${t.z})`).toBeLessThan(0.3);
    }
  });

  it('routes from outside never end in the pocket, and nothing changes away from it', () => {
    const start = grid.nearestCell(POCKET.x, POCKET.z, 0, 8);
    const pocketComp = grid.comp[start]!;
    for (const from of TARGETS) {
      expect(pocketExit(grid, from)).toBeNull();
      const res = findGroundPath(grid, from, POCKET)!;
      expect(grid.comp[grid.index(grid.colOf(res.goal.x), grid.rowOf(res.goal.z))]).not.toBe(pocketComp);
      for (const to of TARGETS) expect(findGroundPath(grid, from, to)).toEqual(findPath(grid, from, to));
    }
  });

  it('from every walkable spot of House 4’s garden a tap-to-move route reaches the path exactly', () => {
    const bad: string[] = [];
    let spots = 0;
    for (let x = -50; x <= -38; x += 0.25) {
      for (let z = 22; z <= 32; z += 0.25) {
        const p = { x, z };
        if (!isWalkable(p, R)) continue;
        spots++;
        const res = findGroundPath(grid, p, TARGETS[0]!);
        if (!res?.exact) bad.push(`(${x}, ${z})`);
      }
    }
    expect(spots).toBeGreaterThan(500);
    expect(bad).toEqual([]);
  });
});
