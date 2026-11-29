/**
 * Brief LD (cycle 07): ladders as level data — `laddersOf`, `ladderSpots`, `levelLinks`, and ladders
 * as a way down in `routeDownExists` / `safeDropFor`; the level world keeps an upstairs walker out of
 * the gap; the climb pose never passes through a floor. Fixture: shared/test/ladderFixture.ts.
 */
import { describe, expect, it } from 'vitest';
import {
  CONFIG,
  LADDER_CLIMB_LINE,
  PieceIndex,
  cachedLevelWorlds,
  defaultCollisionWorld,
  ladderClimbPose,
  ladderOfPiece,
  ladderSpots,
  laddersOf,
  levelLinks,
  levelMove,
  levelSurfaceAt,
  routeDownExists,
  safeDropFor,
  stairsFoot,
  stairsOf,
  type PieceRecord,
} from '@elsewhere/shared';
import { BASE, H, LADDER, SPOTS, indexOf, ladderPiece, loftRoom, piece } from './ladderFixture.js';
import { FLIGHT_A, stairsHouse } from './stairsFixture.js';

const R = CONFIG.movement.playerRadius;
const near = (a: { x: number; z: number }, b: { x: number; z: number }, eps = 1e-6) => Math.hypot(a.x - b.x, a.z - b.z) < eps;
/** The room with its ladder (rotation `rot`). */
const loft = (rot = 0): { pieces: PieceRecord[]; ix: PieceIndex<PieceRecord>; ladder: PieceRecord } => {
  const ladder = ladderPiece(rot);
  const pieces = [...loftRoom({ rot }), ladder];
  return { pieces, ix: indexOf(pieces), ladder };
};

describe('LD laddersOf / ladderSpots / levelLinks', () => {
  for (const rot of [0, 1, 2, 3]) {
    it(`rotation ${rot}: the landing edge, the bottom spot (level 0) and the top spot (level 1)`, () => {
      const { ix, ladder } = loft(rot);
      const [l] = laddersOf(ix);
      expect(l).toMatchObject({ id: ladder.id, level: 0, rot, landing: 1.5 });
      const s = ladderSpots(l!);
      expect(near(s.bottom, SPOTS[rot]!.bottom)).toBe(true);
      expect(near(s.top!, SPOTS[rot]!.top)).toBe(true);
      // The top spot is on the upper floor, the bottom spot at the foot (level 0).
      expect(levelSurfaceAt(ix, s.top!, 1)).toBeCloseTo(BASE + H, 5);
      const links = levelLinks(ix);
      expect(links).toEqual([{ kind: 'ladder', id: ladder.id, fromLevel: 0, toLevel: 1, bottom: s.bottom, top: s.top }]);
    });
  }
  it('lists flights and ladders together, each with its spots (flights first)', () => {
    const flight = piece('stairs', FLIGHT_A.x, FLIGHT_A.z, FLIGHT_A.rot, 0, BASE + 0.18);
    // The stairs house 40 m east, so the two buildings do not meet.
    const house = [...stairsHouse(), flight].map((p) => ({ ...p, x: p.x + 40 }));
    const { pieces, ladder } = loft(0);
    const ix = indexOf([...house, ...pieces]);
    const links = levelLinks(ix);
    expect(links.map((k) => k.kind)).toEqual(['stairs', 'ladder']);
    const [s] = stairsOf(ix);
    expect(links[0]).toMatchObject({ id: flight.id, fromLevel: 0, toLevel: 1, bottom: stairsFoot(s!) });
    expect(near(links[0]!.top, { x: FLIGHT_A.x + 40, z: FLIGHT_A.z + 2.1 })).toBe(true);
    expect(links[1]!.id).toBe(ladder.id);
  });
  it('a ladder whose landing is gone has no top spot and no link', () => {
    const { pieces } = loft(0);
    const ix = indexOf(pieces.filter((p) => !(p.kind === 'floor' && p.level === 1 && p.x === -19 && p.z === 2)));
    expect(laddersOf(ix)[0]!.landing).toBeNull();
    expect(ladderSpots(laddersOf(ix)[0]!).top).toBeNull();
    expect(levelLinks(ix)).toEqual([]);
  });
});

describe('LD: a ladder is a way down', () => {
  const upstairs = { x: -17, z: 2 };
  it('routeDownExists: true via the ladder only (no stairs), false once it is removed', () => {
    const { ix, ladder } = loft(0);
    expect(stairsOf(ix)).toEqual([]);
    expect(routeDownExists(ix, [], upstairs, 1, cachedLevelWorlds(ix, []))).toBe(true);
    ix.remove(ladder.id);
    expect(routeDownExists(ix, [], upstairs, 1, cachedLevelWorlds(ix, []))).toBe(false);
  });
  it('routeDownExists: false from a part of the floor the ladder’s top cannot be walked to', () => {
    const { pieces } = loft(0);
    // A wall across the upper floor between the far tiles and the landing.
    const ix = indexOf([...pieces, piece('wall', -18, 1, 1, 1, BASE + H), piece('wall', -18, 3, 1, 1, BASE + H)]);
    expect(routeDownExists(ix, [], { x: -19, z: 2.5 }, 1)).toBe(true);
    expect(routeDownExists(ix, [], { x: -17, z: 2 }, 1)).toBe(false);
  });
  it('safeDropFor: the ladder’s foot (remaining ladder, or the one just removed), before the doorway', () => {
    const { ix, ladder } = loft(0);
    const g = defaultCollisionWorld();
    const d1 = safeDropFor(ix, [], upstairs, 1, { ground: g });
    expect(d1.via).toBe('ladder');
    expect(Math.hypot(d1.x - SPOTS[0]!.bottom.x, d1.z - SPOTS[0]!.bottom.z)).toBeLessThan(0.3);
    ix.remove(ladder.id);
    const d2 = safeDropFor(ix, [], upstairs, 1, { ground: g, removedLadders: [ladderOfPiece(ladder)] });
    expect(d2.via).toBe('ladder');
    expect(Math.hypot(d2.x - SPOTS[0]!.bottom.x, d2.z - SPOTS[0]!.bottom.z)).toBeLessThan(0.3);
    // Without it: the doorway fallback, as before.
    expect(safeDropFor(ix, [], upstairs, 1, { ground: g }).via).toBe('doorway');
  });
});

describe('LD: the level world and the climb', () => {
  it('upstairs, nobody walks into the gap: the floor edge holds them at the landing', () => {
    const { ix } = loft(0);
    const worlds = cachedLevelWorlds(ix, []);
    let at = { ...SPOTS[0]!.top };
    for (let i = 0; i < 20; i++) at = levelMove(worlds, [], 1, at, { x: at.x, z: at.z - 0.2 }, R).at;
    expect(at.z).toBeGreaterThanOrEqual(1 + R - 1e-3); // the gap is z -1..1
    expect(levelMove(worlds, [], 1, at, { x: at.x, z: at.z - 0.2 }, R).level).toBe(1);
  });
  it('the climb pose: from the bottom spot to the top spot, vertical over the rungs, never below the foot or above the top', () => {
    const { ix } = loft(0);
    const l = laddersOf(ix)[0]!;
    const s = ladderSpots(l);
    const y0 = BASE + 0.18;
    const y1 = BASE + H + 0.18;
    expect(ladderClimbPose(l, true, y0, y1, 0)).toEqual({ x: s.bottom.x, y: y0, z: s.bottom.z });
    const end = ladderClimbPose(l, true, y0, y1, 1);
    expect(near(end, s.top!)).toBe(true);
    expect(end.y).toBeCloseTo(y1, 9);
    for (let u = 0; u <= 1.0001; u += 0.01) {
      const p = ladderClimbPose(l, true, y0, y1, u);
      expect(p.y).toBeGreaterThanOrEqual(y0 - 1e-9);
      expect(p.y).toBeLessThanOrEqual(y1 + 1e-9);
      // Between the two floors the body is over the rungs' line, under the gap (z -1..1), never under the landing.
      if (p.y > y0 + 1e-6 && p.y < y1 - 1e-6) expect(p.z).toBeCloseTo(LADDER[0]!.z + LADDER_CLIMB_LINE, 6);
      // Under the upper floor's height the body is never over the landing tile (z >= 1).
      if (p.y < y1 - 1e-6) expect(p.z).toBeLessThan(1);
    }
    // Down is the same path backwards.
    const down = ladderClimbPose(l, false, y0, y1, 0.3);
    const upAt = ladderClimbPose(l, true, y0, y1, 0.7);
    expect(down.x).toBeCloseTo(upAt.x, 9);
    expect(down.y).toBeCloseTo(upAt.y, 9);
    expect(down.z).toBeCloseTo(upAt.z, 9);
  });
});
