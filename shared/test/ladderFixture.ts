/**
 * Brief LD test fixture (not a test file): the one-drag 4 x 4 m room of real pieces at the stairs
 * fixture's open meadow site — walls x -20..-16, z -1..3 (centres on the 0.5 m grid), a doorway, a
 * ground floor, and an upper floor (level 1) with one tile left out: the gap a Loft ladder climbs
 * through. Shared by the shared, server and client ladder tests.
 *
 * For each rotation r, `LADDER[r]` stands against the wall behind it under the gap `GAP[r]`, and
 * `loftRoom({ rot: r })` leaves that tile out and puts the doorway on a wall segment away from it:
 *   rot 0: against the south wall, climbs facing +Z; gap (-19, 0), landing tile (-19, 2).
 *   rot 1: against the west wall, facing +X; gap (-19, 2), landing (-17, 2).
 *   rot 2: against the north wall, facing -Z; gap (-17, 2), landing (-17, 0).
 *   rot 3: against the east wall, facing -X; gap (-17, 0), landing (-19, 0).
 */
import { CONFIG, PIECES, type PieceKind, type PieceRecord } from '@elsewhere/shared';
import { BASE, OWNER, piece } from './stairsFixture.js';

export { BASE, OWNER, indexOf, piece } from './stairsFixture.js';
export const H = CONFIG.building.storeyHeight;
/** The room's wall lines. */
export const ROOM = { x0: -20, x1: -16, z0: -1, z1: 3 };
/** Floor tile centres. */
export const TILE_X = [-19, -17];
export const TILE_Z = [0, 2];
export const GAP: Record<number, { x: number; z: number }> = { 0: { x: -19, z: 0 }, 1: { x: -19, z: 2 }, 2: { x: -17, z: 2 }, 3: { x: -17, z: 0 } };
export const LADDER: Record<number, { x: number; z: number; rot: number; level: number }> = {
  0: { x: -19, z: -0.5, rot: 0, level: 0 },
  1: { x: -19.5, z: 2, rot: 1, level: 0 },
  2: { x: -17, z: 2.5, rot: 2, level: 0 },
  3: { x: -16.5, z: 0, rot: 3, level: 0 },
};
/** Where each rotation's room has its doorway: a wall segment whose inside metre the ladder keeps off. */
export const DOOR: Record<number, { x: number; z: number; rot: number }> = {
  0: { x: -17, z: 3, rot: 0 },
  1: { x: -16, z: 0, rot: 1 },
  2: { x: -19, z: -1, rot: 0 },
  3: { x: -20, z: 2, rot: 1 },
};
/** Expected spots: the bottom spot 0.8 m in front of the ladder's centre, the top spot 0.6 m onto the landing. */
export const SPOTS: Record<number, { bottom: { x: number; z: number }; top: { x: number; z: number } }> = {
  0: { bottom: { x: -19, z: 0.3 }, top: { x: -19, z: 1.6 } },
  1: { bottom: { x: -18.7, z: 2 }, top: { x: -17.4, z: 2 } },
  2: { bottom: { x: -17, z: 1.7 }, top: { x: -17, z: 0.4 } },
  3: { bottom: { x: -17.3, z: 0 }, top: { x: -18.6, z: 0 } },
};

export interface LoftOpts {
  /** Which rotation's gap and doorway (default 0). */
  rot?: number;
  base?: number;
  owner?: string;
  /** Ground-floor tiles (default true). */
  groundFloor?: boolean;
  /** Leave the gap filled (no opening) — default false. */
  noGap?: boolean;
}

/** The room's pieces (no ladder). */
export function loftRoom(o: LoftOpts = {}): PieceRecord[] {
  const rot = o.rot ?? 0;
  const base = o.base ?? BASE;
  const owner = o.owner ?? OWNER;
  const door = DOOR[rot]!;
  const out: PieceRecord[] = [];
  const add = (kind: PieceKind, x: number, z: number, r: number, level: number, y: number) => out.push(piece(kind, x, z, r, level, y, owner));
  const isDoor = (x: number, z: number) => door.x === x && door.z === z;
  for (const x of TILE_X) {
    add(isDoor(x, ROOM.z0) ? 'doorway' : 'wall', x, ROOM.z0, 0, 0, base);
    add(isDoor(x, ROOM.z1) ? 'doorway' : 'wall', x, ROOM.z1, 0, 0, base);
  }
  for (const z of TILE_Z) {
    add(isDoor(ROOM.x0, z) ? 'doorway' : 'wall', ROOM.x0, z, 1, 0, base);
    add(isDoor(ROOM.x1, z) ? 'doorway' : 'wall', ROOM.x1, z, 1, 0, base);
  }
  const gap = GAP[rot]!;
  for (const x of TILE_X)
    for (const z of TILE_Z) {
      if (o.groundFloor !== false) add('floor', x, z, 0, 0, base);
      if (o.noGap || !(gap.x === x && gap.z === z)) add('floor', x, z, 0, 1, base + H);
    }
  return out;
}

/** The ladder piece for a rotation (owner, y = the ground floor's top). */
export function ladderPiece(rot = 0, owner = OWNER, base = BASE): PieceRecord {
  const l = LADDER[rot]!;
  return piece('ladder', l.x, l.z, l.rot, 0, base + PIECES.floor.h, owner);
}
