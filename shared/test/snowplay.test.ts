/**
 * Brief SF: the pure snow-play rules — where a snowball may be thrown from (snowOutdoors), the cheap line of
 * sight (town building footprints, built enclosures and tall solid pieces block; benches and fences do not),
 * and the flight time.
 */
import { describe, expect, it } from 'vitest';
import { CONFIG, INTERIORS, PROTECTED_ZONES, PieceIndex, interiorAt, rotateOffset, snowOutdoors, snowballFlightMs, snowballLineClear, type PieceKind, type PieceLike, type Vec2 } from '@elsewhere/shared';

const H = CONFIG.building.storeyHeight;
function piece(kind: PieceKind, x: number, z: number, rot = 0, level = 0): PieceLike {
  return { id: `${kind}@${x},${z},${level}${rot % 2 ? 'v' : ''}`, kind, x, z, rot, level, y: level * H, ownerId: 'ivy' };
}
function index(list: PieceLike[]): PieceIndex {
  const ix = new PieceIndex();
  for (const p of list) ix.add(p);
  return ix;
}
/** A 4 × 4 hut on the meadow, wall lines x ox..ox+4, z oz..oz+4; doorways on the north and south sides at x = ox+1. */
function hut(ox: number, oz: number): PieceLike[] {
  const out: PieceLike[] = [];
  for (const x of [ox + 1, ox + 3]) {
    out.push(piece(x === ox + 1 ? 'doorway' : 'wall', x, oz, 0));
    out.push(piece(x === ox + 1 ? 'doorway' : 'wall', x, oz + 4, 0));
  }
  for (const z of [oz + 1, oz + 3]) {
    out.push(piece('wall', ox, z, 1));
    out.push(piece('wall', ox + 4, z, 1));
  }
  return out;
}

/** Open meadow west of the Town Square (the jump suites' yard): no town building on this line. */
const A: Vec2 = { x: -20, z: -6 };
const B: Vec2 = { x: -9, z: -6 };

describe('snowOutdoors', () => {
  const empty = new PieceIndex();
  it('the open meadow on the ground is outdoors', () => {
    expect(snowOutdoors(empty, { ...A, level: 0 })).toBe(true);
    expect(snowOutdoors(empty, A)).toBe(true);
  });
  it('upstairs is not', () => {
    expect(snowOutdoors(empty, { ...A, level: 1 })).toBe(false);
  });
  it('a town interior (the Café and every other) is not', () => {
    const cafe = INTERIORS.find((i) => i.purpose === 'cafe')!;
    expect(interiorAt(cafe.inner.center)).toBe(cafe);
    expect(snowOutdoors(empty, cafe.inner.center)).toBe(false);
    for (const i of INTERIORS) expect(snowOutdoors(empty, i.inner.center), i.id).toBe(false);
  });
  it('inside a built enclosure is not; just outside its door is', () => {
    const ix = index(hut(-20, -12));
    expect(snowOutdoors(ix, { x: -18, z: -10 })).toBe(false);
    expect(snowOutdoors(ix, { x: -19, z: -6.5 })).toBe(true);
  });
});

describe('snowballLineClear', () => {
  it('open ground: clear both ways', () => {
    const ix = new PieceIndex();
    expect(snowballLineClear(ix, A, B)).toBe(true);
    expect(snowballLineClear(ix, B, A)).toBe(true);
  });

  it('every town building footprint blocks a throw across it', () => {
    for (const z of PROTECTED_ZONES.filter((q) => q.kind === 'building')) {
      const far = z.halfWidth + 1.5;
      const a = { x: z.center.x + rotateOffset({ x: -far, z: 0 }, z.yaw).x, z: z.center.z + rotateOffset({ x: -far, z: 0 }, z.yaw).z };
      const b = { x: z.center.x + rotateOffset({ x: far, z: 0 }, z.yaw).x, z: z.center.z + rotateOffset({ x: far, z: 0 }, z.yaw).z };
      expect(snowballLineClear(new PieceIndex(), a, b), z.id).toBe(false);
    }
  });

  it('a wall (and a tall piece: a lamp) between the two blocks; a thin wall is never missed between samples', () => {
    expect(snowballLineClear(index([piece('wall', -14.5, -6, 1)]), A, B)).toBe(false);
    // The wall's 0.24 m depth lies between two 1 m samples of the line (x = -15 and -14).
    expect(snowballLineClear(index([piece('wall', -14.5, -6, 1)]), { x: -20, z: -6 }, { x: -9, z: -6 })).toBe(false);
    expect(snowballLineClear(index([piece('lamp', -14, -6)]), A, B)).toBe(false);
    // Beside the line: clear.
    expect(snowballLineClear(index([piece('wall', -14.5, -9, 1)]), A, B)).toBe(true);
  });

  it('a built enclosure blocks a throw straight through its two open doorways', () => {
    const ix = index(hut(-16, -8)); // doorways at x = -15 on z = -8 and z = -4
    const a = { x: -15, z: -12 };
    const b = { x: -15, z: 0 };
    expect(snowOutdoors(ix, a) && snowOutdoors(ix, b)).toBe(true);
    expect(snowballLineClear(ix, a, b)).toBe(false);
    // Past the hut: clear.
    expect(snowballLineClear(ix, { x: -10, z: -12 }, { x: -10, z: 0 })).toBe(true);
  });

  it('low things do not block: a bench, a fence, a crate, a half wall', () => {
    for (const k of ['bench', 'fence', 'crate', 'half_wall'] as PieceKind[]) {
      expect(snowballLineClear(index([piece(k, -14.5, -6, k === 'bench' || k === 'crate' ? 0 : 1)]), A, B), k).toBe(true);
    }
  });

  it('pieces upstairs do not block a ground-level throw', () => {
    expect(snowballLineClear(index([piece('wall', -14.5, -6, 1, 1)]), A, B)).toBe(true);
  });
});

describe('snowballFlightMs', () => {
  it('base + per metre', () => {
    expect(snowballFlightMs(0)).toBe(CONFIG.snowplay.flightBaseMs);
    expect(snowballFlightMs(10)).toBe(CONFIG.snowplay.flightBaseMs + 10 * CONFIG.snowplay.flightPerMetreMs);
    expect(snowballFlightMs(12)).toBe(450 + 12 * 35);
  });
  it('garbage reads as 0 m', () => {
    expect(snowballFlightMs(Number.NaN)).toBe(CONFIG.snowplay.flightBaseMs);
    expect(snowballFlightMs(-3)).toBe(CONFIG.snowplay.flightBaseMs);
  });
});
