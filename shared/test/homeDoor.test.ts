/**
 * Where a home's letterbox and guest book stand (shared/src/homes.ts
 * `doorSpots`, cycle 04 Brief HD): two spots 0.7 m inside the doorway, moved
 * along the wall when furniture takes one, outside the door when nothing
 * inside is free. Checked independently of the implementation: each spot is
 * inside the room, keeps a player's radius from every piece collider, and a
 * player can walk to it from outside (grid search through the real colliders).
 */
import { describe, expect, it } from 'vitest';
import {
  CONFIG,
  PieceIndex,
  atHomeDoor,
  checkHouse,
  doorSpots,
  footprintOf,
  insideHome,
  pieceColliders,
  roofParamsString,
  type DoorSpots,
  type HomePiece,
  type House,
  type PieceKind,
  type Vec2,
} from '@elsewhere/shared';

const H = CONFIG.building.storeyHeight;
const R = CONFIG.movement.playerRadius;

let seq = 0;
function piece(kind: PieceKind, x: number, z: number, rot = 0, level = 0, extra: Partial<HomePiece> = {}): HomePiece {
  return { id: `p${++seq}:${kind}@${x},${z}`, kind, x, z, rot, level, y: level * H, ownerId: 'ivy', ...extra };
}
type Side = 'n' | 's' | 'w' | 'e';
/** A 6 x 6 house (wall lines 0..6) with its doorway in the middle of `side`, a house roof and floor tiles. */
function house(side: Side, furniture: HomePiece[] = []): { list: HomePiece[]; home: House; index: PieceIndex<HomePiece> } {
  const list: HomePiece[] = [];
  for (const c of [1, 3, 5]) {
    list.push(piece(side === 'n' && c === 3 ? 'doorway' : 'wall', c, 0, 0));
    list.push(piece(side === 's' && c === 3 ? 'doorway' : 'wall', c, 6, 0));
    list.push(piece(side === 'w' && c === 3 ? 'doorway' : 'wall', 0, c, 1));
    list.push(piece(side === 'e' && c === 3 ? 'doorway' : 'wall', 6, c, 1));
  }
  for (const x of [1, 3, 5]) for (const z of [1, 3, 5]) list.push(piece('floor', x, z));
  list.push(piece('house_roof', 3, 3, 0, 1, { params: roofParamsString({ w: 6, d: 6, style: 'gable', pitch: 1 }) }));
  list.push(...furniture);
  const door = list.find((p) => p.kind === 'doorway')!;
  const r = checkHouse(list, door.id);
  if (!r.ok) throw new Error(`fixture is not a home: ${r.reason}`);
  const index = new PieceIndex<HomePiece>();
  for (const p of list) index.add(p);
  return { list, home: r.house, index };
}
/** The doorway's centre and outward direction per side. */
const DOOR: Record<Side, { c: Vec2; out: Vec2 }> = {
  n: { c: { x: 3, z: 0 }, out: { x: 0, z: -1 } },
  s: { c: { x: 3, z: 6 }, out: { x: 0, z: 1 } },
  w: { c: { x: 0, z: 3 }, out: { x: -1, z: 0 } },
  e: { c: { x: 6, z: 3 }, out: { x: 1, z: 0 } },
};

/** Axis-aligned boxes of every piece collider (quarter-turn yaws). */
function boxes(list: HomePiece[]) {
  return list.flatMap((p) =>
    pieceColliders(p).map((b) => {
      const odd = Math.round(b.yaw / (Math.PI / 2)) % 2 !== 0;
      const hw = odd ? b.halfDepth : b.halfWidth;
      const hd = odd ? b.halfWidth : b.halfDepth;
      return { minX: b.x - hw, maxX: b.x + hw, minZ: b.z - hd, maxZ: b.z + hd };
    }),
  );
}
/** A player of radius r (a hair less, for float slack) standing at p touches no collider. */
function standable(bx: ReturnType<typeof boxes>, p: Vec2, r = R - 0.01): boolean {
  return bx.every((b) => Math.hypot(Math.max(b.minX - p.x, 0, p.x - b.maxX), Math.max(b.minZ - p.z, 0, p.z - b.maxZ)) >= r);
}
/** Grid search (0.1 m) from a point 1.5 m outside the door: every target reachable by a player? */
function reachable(list: HomePiece[], from: Vec2, targets: Vec2[]): boolean {
  const bx = boxes(list);
  const step = 0.1;
  const x0 = -3;
  const z0 = -3;
  const n = 120;
  const key = (i: number, j: number) => i * n + j;
  const cell = (p: Vec2) => [Math.round((p.x - x0) / step), Math.round((p.z - z0) / step)] as const;
  const at = (i: number, j: number) => ({ x: x0 + i * step, z: z0 + j * step });
  const seen = new Set<number>();
  const [si, sj] = cell(from);
  const q: [number, number][] = [[si, sj]];
  seen.add(key(si, sj));
  while (q.length) {
    const [i, j] = q.shift()!;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const a = i + di;
      const b = j + dj;
      if (a < 0 || b < 0 || a >= n || b >= n || seen.has(key(a, b))) continue;
      if (!standable(bx, at(a, b))) continue;
      seen.add(key(a, b));
      q.push([a, b]);
    }
  }
  return targets.every((t) => {
    const [i, j] = cell(t);
    return seen.has(key(i, j));
  });
}
function expectGood(list: HomePiece[], home: House, s: DoorSpots, side: Side) {
  const d = DOOR[side];
  const bx = boxes(list);
  for (const spot of [s.letterbox, s.book]) {
    if (s.inside) expect(insideHome(home, spot), `inside ${JSON.stringify(spot)}`).toBe(true);
    expect(standable(bx, spot), `walkable ${JSON.stringify(spot)}`).toBe(true);
    // No furniture under it.
    for (const p of list) {
      if (p.level !== 0 || !['chair', 'dresser', 'table', 'armchair', 'bed', 'chest'].includes(p.kind)) continue;
      const f = footprintOf(p);
      expect(spot.x > f.minX - 0.25 && spot.x < f.maxX + 0.25 && spot.z > f.minZ - 0.25 && spot.z < f.maxZ + 0.25, `${p.kind} under ${JSON.stringify(spot)}`).toBe(false);
    }
    // A player there may use it (inside / doorway rule).
    expect(atHomeDoor(home, s, spot)).toBe(true);
  }
  expect(Math.hypot(s.letterbox.x - s.book.x, s.letterbox.z - s.book.z)).toBeGreaterThan(0.45);
  const outside = { x: d.c.x + d.out.x * 1.5, z: d.c.z + d.out.z * 1.5 };
  expect(reachable(list, outside, [s.letterbox, s.book]), 'reachable through the doorway').toBe(true);
}

describe('doorSpots', () => {
  for (const side of ['n', 's', 'w', 'e'] as Side[]) {
    it(`door on the ${side} side: two spots 0.7 m inside, one each side of the opening, walkable and reachable`, () => {
      const { list, home, index } = house(side);
      const s = doorSpots(home, index)!;
      expect(s.inside).toBe(true);
      const d = DOOR[side];
      for (const spot of [s.letterbox, s.book]) {
        // 0.7 m in from the wall line, 1.1 m to the side of the doorway's centre.
        const depth = -((spot.x - d.c.x) * d.out.x + (spot.z - d.c.z) * d.out.z);
        const lateral = Math.abs((spot.x - d.c.x) * d.out.z - (spot.z - d.c.z) * d.out.x);
        expect(depth).toBeCloseTo(0.7, 6);
        expect(lateral).toBeCloseTo(1.1, 6);
      }
      // One on each side.
      const sideOf = (p: Vec2) => Math.sign((p.x - d.c.x) * d.out.z - (p.z - d.c.z) * d.out.x);
      expect(sideOf(s.letterbox)).toBe(-sideOf(s.book));
      expectGood(list, home, s, side);
      // Deterministic.
      expect(doorSpots(home, index)).toEqual(s);
    });

    it(`door on the ${side} side, a chair on one side: both move to free spots, still walkable and reachable`, () => {
      const base = house(side);
      const before = doorSpots(base.home, base.index)!;
      const chair = piece('chair', before.letterbox.x, before.letterbox.z, 0);
      const { list, home, index } = house(side, [chair]);
      const s = doorSpots(home, index)!;
      expect(s.inside).toBe(true);
      expect(Math.hypot(s.letterbox.x - chair.x, s.letterbox.z - chair.z)).toBeGreaterThan(0.5);
      expect(Math.hypot(s.book.x - chair.x, s.book.z - chair.z)).toBeGreaterThan(0.5);
      expectGood(list, home, s, side);
    });

    it(`door on the ${side} side, chairs on both sides: no free side, so both stand just outside the door`, () => {
      const base = house(side);
      const b0 = doorSpots(base.home, base.index)!;
      const furn = [piece('chair', b0.letterbox.x, b0.letterbox.z), piece('chair', b0.book.x, b0.book.z)];
      const { list, home, index } = house(side, furn);
      const s = doorSpots(home, index)!;
      expect(s.inside).toBe(false);
      const d = DOOR[side];
      for (const spot of [s.letterbox, s.book]) {
        const out = (spot.x - d.c.x) * d.out.x + (spot.z - d.c.z) * d.out.z;
        expect(out).toBeCloseTo(0.7, 6);
        expect(insideHome(home, spot)).toBe(false);
      }
      expectGood(list, home, s, side);
    });

    it(`door on the ${side} side, a dresser along the wall on one side and a chair on the other: they find room further along`, () => {
      const base = house(side);
      const b0 = doorSpots(base.home, base.index)!;
      const d = DOOR[side];
      // A chair on the book's side; a dresser deep against the wall on the letterbox side, past the first spot.
      const lat = { x: d.out.z, z: -d.out.x };
      const sgn = Math.sign((b0.letterbox.x - d.c.x) * lat.x + (b0.letterbox.z - d.c.z) * lat.z);
      const inX = d.c.x - d.out.x * 0.5 + lat.x * sgn * 2.4;
      const inZ = d.c.z - d.out.z * 0.5 + lat.z * sgn * 2.4;
      const rot = d.out.x === 0 ? 0 : 1;
      const furn = [piece('chair', b0.book.x, b0.book.z), piece('dresser', inX, inZ, rot)];
      const { list, home, index } = house(side, furn);
      const s = doorSpots(home, index)!;
      expect(s.inside).toBe(true);
      for (const spot of [s.letterbox, s.book]) expect(Math.hypot(spot.x - furn[0]!.x, spot.z - furn[0]!.z)).toBeGreaterThan(0.5);
      expectGood(list, home, s, side);
    });
  }

  it('a doorway at the corner of a 4 x 4 hut: both spots on the free side of the opening', () => {
    const list: HomePiece[] = [piece('wall', 1, 0), piece('wall', 3, 0), piece('wall', 0, 1, 1), piece('wall', 0, 3, 1), piece('wall', 4, 1, 1), piece('wall', 4, 3, 1), piece('doorway', 1, 4), piece('wall_window', 3, 4)];
    list.push(piece('house_roof', 2, 2, 0, 1, { params: roofParamsString({ w: 4, d: 4, style: 'gable', pitch: 1 }) }));
    const r = checkHouse(list, list.find((p) => p.kind === 'doorway')!.id);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const index = new PieceIndex<HomePiece>();
    for (const p of list) index.add(p);
    const s = doorSpots(r.house, index)!;
    expect(s.inside).toBe(true);
    expect(s.letterbox.x).toBeGreaterThan(1.5);
    expect(s.book.x).toBeGreaterThan(1.5);
    expectGood(list, r.house, s, 's');
  });

  it('a table right inside the doorway: no way in, so both stand just outside the door', () => {
    const { list, home, index } = house('s', [piece('dining_table', 3, 5.2, 0)]);
    const s = doorSpots(home, index)!;
    expect(s.inside).toBe(false);
    for (const spot of [s.letterbox, s.book]) {
      expect(spot.z).toBeGreaterThan(6);
      expect(insideHome(home, spot)).toBe(false);
      expect(atHomeDoor(home, s, spot)).toBe(true);
    }
  });

  it('no door piece in the index → null', () => {
    const { home } = house('s');
    expect(doorSpots(home, new PieceIndex<HomePiece>())).toBeNull();
  });
});

describe('atHomeDoor (who may use the things by the door)', () => {
  it('inside the room and in the doorway band yes; outside the wall, even within reach, no', () => {
    const { home, index } = house('s');
    const s = doorSpots(home, index)!;
    expect(atHomeDoor(home, s, { x: 3, z: 3 })).toBe(true);
    expect(atHomeDoor(home, s, { x: 3, z: 6.5 })).toBe(true); // in the opening, a step out
    expect(atHomeDoor(home, s, { x: 3, z: 6.8 })).toBe(false); // in front of the door: spots are inside
    // Right behind the wall next to the letterbox (it is 0.7 m in; this is 0.6 m out).
    expect(atHomeDoor(home, s, { x: s.letterbox.x, z: 6.6 })).toBe(false);
    expect(atHomeDoor(home, s, { x: -0.6, z: 3 })).toBe(false);
  });
});
