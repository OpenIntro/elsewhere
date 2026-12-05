/**
 * Click/tap-to-move into the Post House (House 3, cycle 03 Brief PH): a NavGrid
 * over the Residential District (and the Town Square it is reached from) finds
 * a path from every spawn point to the letters anchors `desk` and `pigeonholes`,
 * in through the 1.8 m door, and every smoothed segment of it can actually be
 * walked by the shared movement resolution (client prediction = server).
 * Also: the Post House furniture art stays inside its triangle budget.
 */
import { describe, expect, it } from 'vitest';
import { CONFIG, SPAWN_POINTS, getBuilding, getInterior, interiorAnchor, resolveMovement, spaceAt, zoneLocal, type Vec2 } from '@elsewhere/shared';
import { NavGrid, findPath } from '../src/player/pathfinding.js';
import { GeoBuilder } from '../src/world/geom.js';
import { buildFurniturePiece } from '../src/world/arch/furniture.js';

const R = CONFIG.movement.playerRadius;
const house = getBuilding('house_3');
const room = getInterior('house_3')!;
const door = room.doors[0]!;

// Residential District (centre -34,16, radius 16) plus the way in from the Town Square spawn ring.
const grid = new NavGrid({ bounds: { minX: -62, maxX: 12, minZ: -8, maxZ: 38 } }).build();

/** Walk one straight segment the way the character does: small resolveMovement steps toward the end. */
function walkSegment(a: Vec2, b: Vec2): Vec2 {
  let p = { ...a };
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const n = Math.max(1, Math.ceil(len / 0.1));
  for (let i = 1; i <= n; i++) p = resolveMovement(p, { x: a.x + ((b.x - a.x) * i) / n, z: a.z + ((b.z - a.z) * i) / n }, R);
  return p;
}

describe('Post House navigation (click/tap-to-move)', () => {
  it('the door leaves room for a grid path: at least one walkable cell row straight through the opening', () => {
    expect(house.doorWidth).toBeGreaterThanOrEqual(1.6);
    let open = 0;
    for (let lx = -house.doorWidth / 2; lx <= house.doorWidth / 2; lx += 0.05) {
      const p = { x: door.position.x + Math.cos(house.yaw) * lx, z: door.position.z - Math.sin(house.yaw) * lx };
      if (grid.walkableAt(p.x, p.z)) open++;
    }
    expect(open).toBeGreaterThan(0);
  });

  for (const anchor of ['desk', 'pigeonholes'] as const) {
    it(`every spawn point → ${anchor}: a path through the door, each segment walkable by resolveMovement`, () => {
      const target = interiorAnchor('house_3', anchor).position;
      for (const sp of SPAWN_POINTS) {
        const from = sp.position;
        const res = findPath(grid, from, target);
        expect(res, `${sp.id} → ${anchor}`).not.toBeNull();
        if (!res) continue;
        expect(res.exact, `${sp.id} → ${anchor} exact`).toBe(true);
        expect(res.points.at(-1), `${sp.id} → ${anchor} ends at the anchor`).toEqual(target);
        // Each smoothed segment, walked in small steps, arrives where it should (nothing blocks it).
        let prev = from;
        let throughDoor = false;
        for (const p of res.points) {
          const end = walkSegment(prev, p);
          expect(Math.hypot(end.x - p.x, end.z - p.z), `${sp.id} → ${anchor}: segment to (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`).toBeLessThan(0.05);
          // Crossing the front wall line happens within the door opening.
          for (let t = 0; t <= 1; t += 0.02) {
            const q = { x: prev.x + (p.x - prev.x) * t, z: prev.z + (p.z - prev.z) * t };
            const l = zoneLocal(room.footprint, q);
            if (Math.abs(l.z - room.footprint.halfDepth) < 0.15 && Math.abs(l.x) < room.footprint.halfWidth) {
              expect(Math.abs(l.x), `${sp.id} → ${anchor} crosses the front wall in the doorway`).toBeLessThan(house.doorWidth / 2);
              throughDoor = true;
            }
          }
          prev = p;
        }
        expect(throughDoor, `${sp.id} → ${anchor} goes through the door`).toBe(true);
        expect(spaceAt(prev)).toBe('house_3');
      }
    });
  }

  it('and back out again from both anchors to the lane outside', () => {
    for (const anchor of ['desk', 'pigeonholes'] as const) {
      const from = interiorAnchor('house_3', anchor).position;
      const res = findPath(grid, from, door.outside)!;
      expect(res.exact).toBe(true);
      let prev = from;
      for (const p of res.points) {
        const end = walkSegment(prev, p);
        expect(Math.hypot(end.x - p.x, end.z - p.z)).toBeLessThan(0.05);
        prev = p;
      }
      expect(spaceAt(prev)).toBe('outdoors');
    }
  });
});

describe('Post House furniture art', () => {
  function triangles(kinds: readonly string[]): number {
    const B = new GeoBuilder(3);
    for (const f of room.furniture.filter((x) => kinds.includes(x.kind))) buildFurniturePiece(B, room, house, f);
    let tris = 0;
    for (const g of B.build().values()) tris += (g.index ? g.index.count : g.attributes.position!.count) / 3;
    return tris;
  }

  it('pigeonholes + post counter together stay within 2,500 triangles', () => {
    const pigeon = triangles(['pigeonholes']);
    const counter = triangles(['post_counter']);
    // Measured: pigeonholes 1,142 + post counter 848 = 1,990 triangles (writing desk 1,084, parcel shelf 912).
    expect(pigeon).toBeGreaterThan(300); // really drawn (cubbies, letters, plates)
    expect(counter).toBeGreaterThan(200);
    expect(pigeon + counter).toBeLessThanOrEqual(2500);
  });
});
