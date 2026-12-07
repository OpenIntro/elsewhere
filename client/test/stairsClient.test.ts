/**
 * Brief ST (cycle 06): the client side of stairs — prediction with levels against the server's
 * `upstairsMove`, the per-storey NavGrid and one-flight routes, the cutaway by level and the mesh.
 * Fixture: shared/test/stairsFixture.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CONFIG,
  PIECES,
  cachedLevelWorlds,
  defaultCollisionWorld,
  enclosureAt,
  footprintOf,
  groundHeight,
  isWalkable,
  levelMove,
  pieceColliders,
  stairsFoot,
  stairsOf,
  type PieceRecord,
  type Vec2,
} from '@elsewhere/shared';
import { upstairsMove } from '../../server/src/rooms/WorldRoom.js';
import { planCutaway, storeyProbeY } from '../src/build/builtCutaway.js';
import { templateFor, templateTriangles } from '../src/build/meshes.js';
import { clientStairs, levelStandHeight, predictMove } from '../src/build/stairsState.js';
import { markDirty, pieces } from '../src/build/store.js';
import { planRoute, storeyGrid, type StoreySource } from '../src/player/navigation.js';
import { NavGrid, findPath } from '../src/player/pathfinding.js';
import { BASE, FLIGHT_A, H, SITE, piece, stairsHouse } from '../../shared/test/stairsFixture.js';

const R = CONFIG.movement.playerRadius;
const house: PieceRecord[] = [...stairsHouse(), piece('stairs', FLIGHT_A.x, FLIGHT_A.z, 0, 0, BASE + PIECES.floor.h)];
// A roof over the house (flat tiles at level 3) so the cutaway has a roof to hide.
for (const x of [-21, -19, -17, -15]) for (const z of [-2, 0, 2, 4]) house.push(piece('roof_flat', x, z, 0, 3, BASE + 3 * H));

beforeAll(() => {
  for (const p of house) {
    pieces.index.add(p);
    const c = pieceColliders(p);
    if (c.length) defaultCollisionWorld().dynamic.set(p.id, c);
  }
  markDirty(null);
});
afterAll(() => {
  for (const p of house) {
    pieces.index.remove(p.id);
    defaultCollisionWorld().dynamic.remove(p.id);
  }
  markDirty(null);
});

const src = (): StoreySource => ({
  worlds: cachedLevelWorlds(pieces.index, clientStairs()),
  stairs: clientStairs(),
  version: pieces.version,
  floorsNear: (level, p, reach) => pieces.index.query({ minX: p.x - reach, maxX: p.x + reach, minZ: p.z - reach, maxZ: p.z + reach }, 0.01).filter((q) => q.level === level && q.kind === 'floor').map(footprintOf),
});
/** A small ground grid around the house (the island's grid is the same thing, larger). */
const groundGrid = () => new NavGrid({ bounds: { minX: SITE.x - 10, maxX: SITE.x + 10, minZ: SITE.z - 10, maxZ: SITE.z + 10 } }).build();

describe('ST client prediction', () => {
  it('up and down the flight: the same positions and levels as the server’s upstairsMove over a 3 s scripted walk', () => {
    expect(clientStairs()).toHaveLength(1);
    const dt = 1 / CONFIG.movement.sendRateHz;
    const foot = stairsFoot(FLIGHT_A);
    const top = { x: FLIGHT_A.x, z: FLIGHT_A.z + 2.2 };
    // 3 s: up the flight (1.5 s), then back down (1.5 s), at walking speed.
    const script: Vec2[] = [];
    let at = { ...foot };
    for (let i = 0; i < 45; i++) {
      const goal = i < 23 ? top : foot;
      const d = Math.hypot(goal.x - at.x, goal.z - at.z);
      const k = d > 0 ? Math.min(1, (CONFIG.movement.walkSpeed * dt) / d) : 0;
      at = { x: at.x + (goal.x - at.x) * k, z: at.z + (goal.z - at.z) * k };
      script.push(at);
    }
    let client = { at: { ...foot }, level: 0 };
    let server = { at: { ...foot }, level: 0, y: 0 };
    const levels: number[] = [];
    for (const to of script) {
      client = predictMove(client.at, to, client.level);
      server = upstairsMove(pieces.index, stairsOf(pieces.index), server.level, server.at, to);
      expect(client.at).toEqual(server.at);
      expect(client.level).toBe(server.level);
      // On the flight and upstairs the feet are at the server's y; on the ground floor the client lifts
      // them onto the boards (walkSurfaceAt, as before) while the server keeps the ground's height.
      const feet = levelStandHeight(client.at.x, client.at.z, client.level);
      if (server.y > groundHeight(server.at.x, server.at.z) + 0.2) expect(feet).toBeCloseTo(server.y, 6);
      else expect(feet).toBeCloseTo(BASE + PIECES.floor.h, 2);
      levels.push(client.level);
    }
    expect(levels).toContain(1);
    expect(levels.at(-1)).toBe(0);
    expect(server.y).toBeLessThan(BASE + 1);
  });
});

describe('ST per-storey nav and one-flight routes', () => {
  it('the level-1 NavGrid finds a path upstairs and never walks off a floor edge', () => {
    const g = storeyGrid(1, { x: SITE.x + 2, z: SITE.z + 3 }, src())!;
    expect(g).toBeTruthy();
    const world = src().worlds(1, { minX: 0, maxX: 0, minZ: 0, maxZ: 0 })!;
    const a = { x: SITE.x + 3, z: SITE.z - 2 };
    const b = { x: SITE.x - 3, z: SITE.z + 3.2 };
    const res = findPath(g, a, b)!;
    expect(res.exact).toBe(true);
    for (const p of res.points) expect(isWalkable(p, R, world)).toBe(true);
    // Off the floor (beyond the house, or down the stairwell): not reachable on level 1.
    const off = findPath(g, a, { x: SITE.x + 6, z: SITE.z })!;
    expect(off.exact).toBe(false);
    expect(isWalkable(off.goal, R, world)).toBe(true);
    const well = findPath(g, a, { x: SITE.x - 3, z: SITE.z })!;
    expect(well.exact).toBe(false);
  });

  it('a route from a ground point to a level-1 point goes up the flight (and back down)', () => {
    const ground = groundGrid();
    const from = { x: SITE.x + 2, z: SITE.z - 2 };
    const to = { x: SITE.x + 2, z: SITE.z + 3 };
    const route = planRoute(from, 0, to, 1, ground, src())!;
    expect(route).toBeTruthy();
    const onFlight = route.points.filter((p) => Math.abs(p.x - FLIGHT_A.x) < 1 && p.z > FLIGHT_A.z - 1.5 && p.z < FLIGHT_A.z + 1.5);
    expect(onFlight.length).toBeGreaterThan(0);
    // Following it with the shared prediction ends upstairs, at the goal.
    const follow = (start: Vec2, level: number, pts: readonly Vec2[]) => {
      let cur = { at: start, level };
      for (const wp of pts) {
        for (let i = 0; i < 200 && Math.hypot(wp.x - cur.at.x, wp.z - cur.at.z) > 0.05; i++) {
          const d = Math.hypot(wp.x - cur.at.x, wp.z - cur.at.z);
          const k = Math.min(1, 0.2 / d);
          cur = levelMove(src().worlds, src().stairs, cur.level, cur.at, { x: cur.at.x + (wp.x - cur.at.x) * k, z: cur.at.z + (wp.z - cur.at.z) * k }, R);
        }
      }
      return cur;
    };
    const up = follow(from, 0, route.points);
    expect(up.level).toBe(1);
    expect(Math.hypot(up.at.x - to.x, up.at.z - to.z)).toBeLessThan(0.1);
    const back = planRoute(to, 1, from, 0, ground, src())!;
    const down = follow(to, 1, back.points);
    expect(down.level).toBe(0);
    expect(Math.hypot(down.at.x - from.x, down.at.z - from.z)).toBeLessThan(0.1);
    // Two flights away (stage 2b): no route.
    expect(planRoute(from, 0, to, 2, ground, src())).toBeNull();
  });
});

describe('ST cutaway by level', () => {
  it('at level 1 the roof and storey 2 are hidden and storey 1’s floor stays; on the ground, everything above goes', () => {
    const p = { x: SITE.x + 2, z: SITE.z + 3, y: BASE + H };
    const e1 = enclosureAt(pieces.index, { x: p.x, z: p.z, y: storeyProbeY(pieces.index, p, 1) })!;
    expect(e1.storey).toBe(1);
    const plan1 = planCutaway(pieces.index, e1, Math.PI / 4, p);
    const hidden1 = new Set(plan1.hidden);
    const ids = (pred: (q: PieceRecord) => boolean) => house.filter(pred).map((q) => q.id);
    for (const id of ids((q) => q.kind === 'roof_flat')) expect(hidden1.has(id)).toBe(true);
    for (const id of ids((q) => q.kind === 'floor' && q.level === 2)) expect(hidden1.has(id)).toBe(true);
    for (const id of ids((q) => q.kind === 'floor' && q.level === 1)) expect(hidden1.has(id) || plan1.cut.includes(id)).toBe(false);
    // On the ground (a player half-way up the flight is still on level 0): storey 0, level 1 hidden.
    const g = { x: FLIGHT_A.x, z: FLIGHT_A.z, y: BASE + 1.4 };
    const e0 = enclosureAt(pieces.index, { x: g.x, z: g.z, y: storeyProbeY(pieces.index, g, 0) })!;
    expect(e0.storey).toBe(0);
    const hidden0 = new Set(planCutaway(pieces.index, e0, Math.PI / 4, g).hidden);
    for (const id of ids((q) => q.kind === 'floor' && q.level === 1)) expect(hidden0.has(id)).toBe(true);
  });
});

describe('ST stairs mesh', () => {
  it('the flight is under 600 triangles, in every wood', () => {
    for (const v of PIECES.stairs.variants) {
      const n = templateTriangles(templateFor('stairs', v.id));
      expect(n).toBeGreaterThan(100);
      expect(n).toBeLessThanOrEqual(600);
    }
  });
});
