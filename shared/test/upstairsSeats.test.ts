/**
 * Brief LU (cycle 07): sitting upstairs — every seat kind at four rotations on a storey's floor, its
 * stand-up spot chosen on that storey (never over an opening, a stairwell, a ladder's gap or off a
 * floor edge), and ground seats exactly as before (the interactables recorded at a314ca6, before LU,
 * in fixtures/ground-seats-before-lu.json).
 * Fixtures: stairsFixture.ts (the two-storey house with an attic), ladderFixture.ts (the loft room).
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONFIG,
  PIECES,
  SEAT_TEXT,
  cachedLevelWorlds,
  footprintOf,
  groundHeight,
  isWalkable,
  ladderOpening,
  laddersOf,
  pieceSeat,
  pieceSeatInteractable,
  pieceTop,
  rotateOffset,
  setStairsEnabled,
  stairsFootprint,
  stairsOf,
  upstairsSeatExit,
  yawOfRot,
  type PieceIndex,
  type PieceKind,
  type PieceRecord,
  type Vec2,
} from '../src/index.js';
import { BASE, FLIGHT_A, FLIGHT_B, H, indexOf, piece, stairsHouse } from './stairsFixture.js';
import { LADDER, loftRoom } from './ladderFixture.js';

const R = CONFIG.movement.playerRadius;
const KINDS = (Object.keys(PIECES) as PieceKind[]).filter((k) => PIECES[k].seats?.length).sort();
const ROTS = [0, 1, 2, 3];

afterEach(() => setStairsEnabled(true));

/** The fixture house with both flights (0 → 1 west, 1 → 2 east). */
function house(): PieceRecord[] {
  return [...stairsHouse(), piece('stairs', FLIGHT_A.x, FLIGHT_A.z, 0, 0, BASE + PIECES.floor.h), piece('stairs', FLIGHT_B.x, FLIGHT_B.z, 0, 1, BASE + H)];
}

function floorTop(ix: PieceIndex<PieceRecord>, level: number, p: Vec2): number | null {
  for (const q of ix.query({ minX: p.x, maxX: p.x, minZ: p.z, maxZ: p.z }, 0.01)) {
    if (q.level !== level || q.kind !== 'floor') continue;
    const r = footprintOf(q);
    if (p.x >= r.minX && p.x <= r.maxX && p.z >= r.minZ && p.z <= r.maxZ) return pieceTop(q);
  }
  return null;
}

/** A seat piece resting on the floor at (x, z) of `level`. */
function seatOn(ix: PieceIndex<PieceRecord>, kind: PieceKind, x: number, z: number, rot: number, level: number): PieceRecord {
  const y = floorTop(ix, level, { x, z });
  if (y === null) throw new Error(`no floor at ${x},${z} level ${level}`);
  return piece(kind, x, z, rot, level, y);
}

/**
 * The hard constraint, as one check: the body standing at `e` on `level` is wholly over that level's
 * floor tiles (so not over an opening, a stairwell, a ladder's gap or past an edge), off every flight,
 * clear of every ladder's gap, and the real level world (with its flights) lets it stand there.
 */
function exitIsSafe(ix: PieceIndex<PieceRecord>, level: number, e: Vec2): string | null {
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * Math.PI * 2;
    if (floorTop(ix, level, { x: e.x + Math.cos(a) * R, z: e.z + Math.sin(a) * R }) === null) return 'off the floor';
  }
  if (floorTop(ix, level, e) === null) return 'off the floor';
  const stairs = stairsOf(ix);
  for (const s of stairs) {
    if (s.level !== level && s.level + 1 !== level) continue;
    const r = stairsFootprint(s);
    if (e.x > r.minX - R && e.x < r.maxX + R && e.z > r.minZ - R && e.z < r.maxZ + R) return 'on a flight';
  }
  for (const l of laddersOf(ix)) {
    if (l.level + 1 !== level) continue;
    const r = ladderOpening(l);
    if (e.x > r.minX - R && e.x < r.maxX + R && e.z > r.minZ - R && e.z < r.maxZ + R) return 'in a ladder gap';
  }
  if (!isWalkable(e, R, cachedLevelWorlds(ix, stairs)(level, { minX: e.x - 1, maxX: e.x + 1, minZ: e.z - 1, maxZ: e.z + 1 })!)) return 'not walkable';
  return null;
}

describe('LU: every seat kind upstairs, at four rotations', () => {
  for (const [level, x, z] of [
    [1, -17, -1.8],
    [2, -20, 1],
  ] as const) {
    it(`level ${level} at (${x}, ${z}): position, y and exit on the seat's storey floor`, () => {
      const pieces = house();
      const ix = indexOf(pieces);
      for (const kind of KINDS)
        for (const rot of ROTS) {
          const p = seatOn(ix, kind, x, z, rot, level);
          ix.add(p);
          const it = pieceSeatInteractable(p, ix)!;
          expect(it, `${kind} rot ${rot}`).toBeTruthy();
          expect(it.id).toBe(`bp:${p.id}`);
          expect(it.seats).toHaveLength(PIECES[kind].seats!.length);
          for (const [i, s] of it.seats.entries()) {
            const tag = `${kind} rot ${rot} seat ${i}`;
            expect(s.level, tag).toBe(level);
            expect(s.noRoom, tag).toBeUndefined();
            // On the storey's floor, at the seat's height above it (the seated formula: groundHeight + height).
            expect(floorTop(ix, level, s.position), tag).toBeCloseTo(p.y, 6);
            expect(groundHeight(s.position.x, s.position.z) + s.height, tag).toBeCloseTo(p.y + PIECES[kind].seats![i]!.h, 6);
            expect(exitIsSafe(ix, level, s.exit), tag).toBeNull();
            expect(s.exit).toEqual(upstairsSeatExit(ix, p, i));
          }
          ix.remove(p.id);
        }
    });
  }
});

/** The rotation whose seat faces `dir` (world), for a seat with yaw 0. */
const facing = (dir: Vec2) => ROTS.find((r) => {
  const f = rotateOffset({ x: 0, z: 1 }, yawOfRot(r));
  return f.x * dir.x + f.z * dir.z > 0.9;
})!;

describe('LU: an exit over an opening, a stairwell or an edge picks another spot', () => {
  it('a chair facing the stairwell (level 1): the spot in front is over the well, another is taken', () => {
    const ix = indexOf(house());
    // Level 1's stairwell is x [-22, -18], z [-1, 3]; the chair stands just east of it, facing west.
    const p = seatOn(ix, 'chair', -17.45, 1, facing({ x: -1, z: 0 }), 1);
    ix.add(p);
    const before = pieceSeat(p, 0)!.exit; // the spot a ground chair would use
    expect(floorTop(ix, 1, before)).toBeNull();
    const e = upstairsSeatExit(ix, p, 0)!;
    expect(e).toBeTruthy();
    expect(e).not.toEqual(before);
    expect(exitIsSafe(ix, 1, e)).toBeNull();
  });

  it('a chair facing the attic floor’s open edge (level 2, no walls): another spot', () => {
    const ix = indexOf(house());
    const p = seatOn(ix, 'chair', -21.55, 1, facing({ x: -1, z: 0 }), 2);
    ix.add(p);
    const before = pieceSeat(p, 0)!.exit;
    expect(floorTop(ix, 2, before)).toBeNull(); // past the edge
    const e = upstairsSeatExit(ix, p, 0)!;
    expect(e).toBeTruthy();
    expect(exitIsSafe(ix, 2, e)).toBeNull();
  });

  it('a chair facing a loft ladder’s gap: another spot', () => {
    const pieces = loftRoom({ rot: 0 });
    const ix = indexOf(pieces);
    const l = LADDER[0]!;
    ix.add(piece('ladder', l.x, l.z, l.rot, 0, BASE + PIECES.floor.h));
    // The gap is the tile (-19, 0); the chair stands on (-17, 0), facing west into it.
    const p = seatOn(ix, 'chair', -17.55, 0, facing({ x: -1, z: 0 }), 1);
    ix.add(p);
    expect(floorTop(ix, 1, pieceSeat(p, 0)!.exit)).toBeNull();
    const e = upstairsSeatExit(ix, p, 0);
    expect(e).toBeTruthy();
    expect(exitIsSafe(ix, 1, e!)).toBeNull();
  });

  it('a seat with no room on any side is unsittable, with its text', () => {
    // A lone 2 x 2 m tile up on level 1: every spot around a chair in its middle is past an edge.
    const ix = indexOf([piece('floor', -19, 1, 0, 1, BASE + H)]);
    const p = seatOn(ix, 'chair', -19, 1, 0, 1);
    ix.add(p);
    expect(upstairsSeatExit(ix, p, 0)).toBeNull();
    const it = pieceSeatInteractable(p, ix)!;
    expect(it.seats[0]).toMatchObject({ noRoom: true, level: 1 });
    expect(it.seats[0]!.exit).toEqual(it.seats[0]!.position);
    expect(SEAT_TEXT.noRoom).toBe('No room to stand up here');
  });
});

describe('LU: stand-up never lands in an opening, a stairwell or off a floor edge (sweep)', () => {
  const sweep = (name: string, pieces: PieceRecord[], level: number, step: number) =>
    it(`${name}: every seat kind, four rotations, every ${step} m over level ${level}`, () => {
      const ix = indexOf(pieces);
      const fl = pieces.filter((q) => q.level === level && q.kind === 'floor').map(footprintOf);
      const b = { minX: Math.min(...fl.map((r) => r.minX)), maxX: Math.max(...fl.map((r) => r.maxX)), minZ: Math.min(...fl.map((r) => r.minZ)), maxZ: Math.max(...fl.map((r) => r.maxZ)) };
      let seats = 0;
      let exits = 0;
      for (let x = b.minX + step / 2; x < b.maxX; x += step)
        for (let z = b.minZ + step / 2; z < b.maxZ; z += step) {
          if (floorTop(ix, level, { x, z }) === null) continue;
          for (const kind of KINDS)
            for (const rot of ROTS) {
              const p = seatOn(ix, kind, x, z, rot, level);
              ix.add(p);
              const it = pieceSeatInteractable(p, ix)!;
              for (const s of it.seats) {
                seats++;
                if (s.noRoom) continue;
                exits++;
                const why = exitIsSafe(ix, level, s.exit);
                if (why) throw new Error(`${kind} rot ${rot} at ${x},${z}: exit ${s.exit.x.toFixed(2)},${s.exit.z.toFixed(2)} ${why}`);
              }
              ix.remove(p.id);
            }
        }
      expect(exits).toBeGreaterThan(seats / 3);
    }, 180_000); // a sweep of a few thousand seats: a long budget for a loaded machine
  sweep('the house, by the 0 → 1 stairwell', house(), 1, 1);
  sweep('the house attic, by the 1 → 2 stairwell and open edges', house(), 2, 1);
  sweep('the loft room, by the ladder gap', [...loftRoom({ rot: 0 }), piece('ladder', LADDER[0]!.x, LADDER[0]!.z, 0, 0, BASE + PIECES.floor.h)], 1, 0.5);
});

describe('LU: ground seats are identical to before', () => {
  const recorded = JSON.parse(readFileSync(new URL('./fixtures/ground-seats-before-lu.json', import.meta.url), 'utf8')) as { kinds: string[]; entries: Record<string, { piece: PieceRecord; interactable: unknown }> };
  it('every seat kind at four rotations (two sites): the interactable recorded before LU, with or without the index', () => {
    expect(recorded.kinds).toEqual(KINDS);
    const entries = Object.values(recorded.entries);
    expect(entries).toHaveLength(KINDS.length * 4 * 2);
    const ix = indexOf(entries.map((e) => e.piece));
    for (const e of entries) {
      expect(pieceSeatInteractable(e.piece)).toEqual(e.interactable);
      expect(pieceSeatInteractable(e.piece, ix)).toEqual(e.interactable);
    }
  });

  it('BUILD_UPSTAIRS off: upstairs seats do not resolve; ground seats unchanged', () => {
    const ix = indexOf(house());
    const up = seatOn(ix, 'chair', -20, 1, 0, 2);
    const e = Object.values(recorded.entries)[0]!;
    setStairsEnabled(false);
    expect(pieceSeatInteractable(up, ix)).toBeNull();
    expect(pieceSeatInteractable(e.piece, ix)).toEqual(e.interactable);
    setStairsEnabled(true);
    expect(pieceSeatInteractable(up, ix)).toBeTruthy();
    // And without the index (callers that never pass one) upstairs seats stay unresolved, as before.
    expect(pieceSeatInteractable(up)).toBeNull();
  });
});
