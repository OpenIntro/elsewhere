/**
 * Brief MF rework (cycle 07): click-to-move goes through Cove Meadow's gateposts.
 *
 * With the posts solid, a 1.1 m gap left no 0.5 m NavGrid cell centre with 0.4 m radius + 0.1 m margin
 * of clearance, so a tap from the Residential loop to the trail just past the gate went 32.6 m round
 * House 4. The posts now stand 1.9 m apart, the smallest gap at which the island-wide grid (the one
 * navigation.ts uses: WORLD_BOUNDS, 0.5 m cells, default margin) has two adjacent walkable cell
 * centres side by side through the gate in both cell columns at the posts.
 */
import { describe, expect, it } from 'vitest';
import { CONFIG, MEADOW_DECOR, isWalkable, type Vec2 } from '@elsewhere/shared';
import { NavGrid, findPath, pathLength } from '../src/player/pathfinding.js';

const R = CONFIG.movement.playerRadius;
// The grid navigation.ts builds (navGrid(): new NavGrid() over WORLD_BOUNDS).
const grid = new NavGrid().build();

describe('Brief MF rework: click-to-move through the meadow gate', { timeout: 60_000 }, () => {
  const east = { x: -42.6, z: 20.9 };
  const west = { x: -47, z: 21 };
  for (const [name, from, to] of [
    ['east to west', east, west],
    ['west to east', west, east],
  ] as const) {
    it(`${name}: an exact path under 6 m (the straight line is 4.4 m)`, () => {
      const res = findPath(grid, from, to)!;
      expect(res).not.toBeNull();
      expect(res.exact).toBe(true);
      const len = pathLength(from, res.points);
      console.log(`[meadowGate] ${name}: ${len.toFixed(2)} m via ${JSON.stringify(res.points)}`);
      expect(len).toBeLessThan(6);
    });
  }

  it('the gate is two grid cells wide: in both cell columns at the posts, two adjacent rows are walkable between them', () => {
    const [n, s] = MEADOW_DECOR.filter((d) => d.kind === 'gatepost');
    const midX = (n!.position.x + s!.position.x) / 2;
    const lo = Math.min(n!.position.z, s!.position.z);
    const hi = Math.max(n!.position.z, s!.position.z);
    for (const col of [grid.colOf(midX), grid.colOf(midX) + (grid.centerX(grid.colOf(midX)) < midX ? 1 : -1)]) {
      const rows: number[] = [];
      for (let row = grid.rowOf(lo); row <= grid.rowOf(hi); row++) if (grid.walk[grid.index(col, row)]) rows.push(row);
      const pairs = rows.filter((r) => rows.includes(r + 1)).length;
      console.log(`[meadowGate] column x=${grid.centerX(col)}: walkable rows z=${rows.map((r) => grid.minZ + (r + 0.5) * grid.cell).join(', ')}`);
      expect(pairs, `column x=${grid.centerX(col)}`).toBeGreaterThanOrEqual(1);
    }
  });

  it("House 4's back-garden pocket at (-44.22, 29.2) has no nav exit — pre-existing (also at e0c34b6, before the posts were solid), left as is", () => {
    // QA (cycle 07) found a player there after the old detour. The pocket is closed by House 4's garden
    // fences (fence_house_4_1 / _3) and mailbox, far from every meadow post; the same 2-cell component
    // and the same start-only answer were measured on e0c34b6 (MEADOW_DECOR_SOLID off, 424 colliders).
    const p = { x: -44.22, z: 29.2 };
    expect(isWalkable(p, R)).toBe(true);
    const res = findPath(grid, p, east)!;
    expect(res.exact).toBe(false);
    expect(res.points.length).toBe(1);
    for (const d of MEADOW_DECOR) expect(Math.hypot(d.position.x - p.x, d.position.z - p.z)).toBeGreaterThan(7);
  });
});
