/**
 * Brief ST test fixture (not a test file): an 8 x 8 m two-storey house of real pieces at SITE (open
 * meadow west of the Town Square), with a doorway in the south wall, a ground floor, an upper floor
 * with a stairwell over the west flight's spot and an attic floor (level 2) with a stairwell over the
 * east flight's spot. Shared by the shared, server and client stairs tests.
 *
 *   flight A (level 0 → 1): rot 0, centre (SITE.x - 2.5, SITE.z + 0.5): x [-21.5, -19.5], z [0, 3];
 *     its landing is the level-1 row z [3, 5].
 *   flight B (level 1 → 2): rot 0, centre (SITE.x + 2.5, SITE.z + 0.5): x [-16.5, -14.5], z [0, 3];
 *     its landing is the level-2 row z [3, 5].
 */
import { CONFIG, PIECES, PieceIndex, groundHeight, type PieceKind, type PieceRecord } from '@elsewhere/shared';

export const H = CONFIG.building.storeyHeight;
export const SITE = { x: -18, z: 1 };
export const BASE = groundHeight(SITE.x, SITE.z);
export const OWNER = 'owner';
export const DOOR = { x: SITE.x + 1, z: SITE.z - 4 };
export const FLIGHT_A = { x: SITE.x - 2.5, z: SITE.z + 0.5, rot: 0, level: 0 };
export const FLIGHT_B = { x: SITE.x + 2.5, z: SITE.z + 0.5, rot: 0, level: 1 };
/** Column / row centres of the 2 m floor grid (x: -21, -19, -17, -15; z: -2, 0, 2, 4). */
export const COLS = [-3, -1, 1, 3].map((d) => SITE.x + d);
export const ROWS = [-3, -1, 1, 3].map((d) => SITE.z + d);

export interface HouseOpts {
  /** Base height of the house (a propped house stands above the ground). */
  base?: number;
  /** Ground-floor tiles (default true). */
  groundFloor?: boolean;
  /** The attic floor (level 2) and level-1 walls (default true). */
  attic?: boolean;
  /** Owner of everything (default OWNER). */
  owner?: string;
}

let n = 0;
export function piece(kind: PieceKind, x: number, z: number, rot: number, level: number, y: number, ownerId = OWNER): PieceRecord {
  return { id: `sf${n++}`, kind, x, z, rot, level, y, ownerId, ownerName: ownerId, variant: PIECES[kind].variants[0]!.id };
}

/** The house's pieces (no stairs). */
export function stairsHouse(o: HouseOpts = {}): PieceRecord[] {
  const base = o.base ?? BASE;
  const owner = o.owner ?? OWNER;
  const out: PieceRecord[] = [];
  const add = (kind: PieceKind, x: number, z: number, rot: number, level: number, y: number) => out.push(piece(kind, x, z, rot, level, y, owner));
  const wallLevels = o.attic === false ? [0] : [0, 1];
  for (const level of wallLevels) {
    for (const c of COLS) {
      add(level === 0 && c === DOOR.x ? 'doorway' : 'wall', c, SITE.z - 4, 0, level, base + level * H);
      add('wall', c, SITE.z + 4, 0, level, base + level * H);
    }
    for (const r of ROWS) {
      add('wall', SITE.x - 4, r, 1, level, base + level * H);
      add('wall', SITE.x + 4, r, 1, level, base + level * H);
    }
  }
  for (const [ci, c] of COLS.entries())
    for (const [ri, r] of ROWS.entries()) {
      if (o.groundFloor !== false) add('floor', c, r, 0, 0, base);
      // Level 1: a stairwell over flight A (west two columns, middle two rows).
      if (!(ci <= 1 && (ri === 1 || ri === 2))) add('floor', c, r, 0, 1, base + H);
      // Level 2: a stairwell over flight B (east two columns, middle two rows).
      if (o.attic !== false && !(ci >= 2 && (ri === 1 || ri === 2))) add('floor', c, r, 0, 2, base + 2 * H);
    }
  return out;
}

export function indexOf(pieces: readonly PieceRecord[]): PieceIndex<PieceRecord> {
  const ix = new PieceIndex<PieceRecord>();
  for (const p of pieces) ix.add(p);
  return ix;
}
