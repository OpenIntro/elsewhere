/**
 * Brief JP test fixture (not a test file): a jump yard of real pieces on an open, nearly flat patch
 * of the Residential District (well away from the Cove Meadow), shared by the shared, server and
 * client jump tests.
 *
 *  - `YARD`: the patch's centre; x [-32, -20], z [14, 24] is walkable with no static colliders.
 *  - `world(pieces)`: a fresh collision world (the island's static colliders) with the pieces'
 *    colliders in its dynamic layer, and a piece index holding them.
 *  - `yardPieces()`: the fixture yard — one of every standable kind, low walls, a fence with a crate
 *    behind it, a gate, a bench, a planter, a table under a lamp, and a small walled house with a
 *    doorway, a table and a counter inside.
 */
import { PIECES, PieceIndex, createCollisionWorld, groundHeight, pieceColliders, type CollisionWorld, type PieceKind, type PieceRecord } from '@elsewhere/shared';

export const YARD = { x: -26, z: 19 };
export const OWNER = 'jumper';

let n = 0;
/** A piece record on the ground storey (y: the ground under its centre unless given). */
export function jp(kind: PieceKind, x: number, z: number, rot = 0, y = groundHeight(x, z), level = 0): PieceRecord {
  return { id: `jy${n++}`, kind, x, z, rot, level, y, ownerId: OWNER, ownerName: OWNER, variant: PIECES[kind].variants[0]!.id };
}

export function world(pieces: readonly PieceRecord[]): { world: CollisionWorld; index: PieceIndex<PieceRecord> } {
  const w = createCollisionWorld();
  const index = new PieceIndex<PieceRecord>();
  for (const p of pieces) {
    index.add(p);
    const c = pieceColliders(p);
    if (c.length) w.dynamic.set(p.id, c);
  }
  return { world: w, index };
}

/** The fixture yard (deterministic ids within one call order: build it once per test file). */
export function yardPieces(): PieceRecord[] {
  const x0 = YARD.x - 5;
  const z0 = YARD.z - 4;
  return [
    // A row of standable pieces, 2.5 m apart.
    jp('crate', x0, z0),
    jp('chest', x0 + 2.5, z0),
    jp('barrel', x0 + 5, z0),
    jp('table', x0 + 7.5, z0),
    jp('dining_table', x0 + 10, z0),
    jp('desk', x0, z0 + 2.5),
    jp('kitchen_counter', x0 + 2.5, z0 + 2.5),
    jp('shop_counter', x0 + 5, z0 + 2.5),
    jp('dresser', x0 + 7.5, z0 + 2.5),
    // A table under a lamp, a bench, a planter, a pillar.
    jp('table', x0 + 10, z0 + 2.5),
    jp('table_lamp', x0 + 10, z0 + 2.5, 0, groundHeight(x0 + 10, z0 + 2.5) + PIECES.table.h),
    jp('bench', x0, z0 + 5),
    jp('planter', x0 + 2.5, z0 + 5),
    jp('pillar', x0 + 5, z0 + 5),
    // A fence with a crate right behind it; a gate; a half wall.
    jp('fence', x0 + 8, z0 + 5),
    jp('crate', x0 + 8, z0 + 5.6),
    jp('gate', x0 + 10, z0 + 5),
    jp('half_wall', x0 + 1, z0 + 7.5),
    // A small walled house (4 x 4 m) with a doorway, a table and a counter inside.
    jp('wall', x0 + 6, z0 + 6.5),
    jp('doorway', x0 + 8, z0 + 6.5),
    jp('wall', x0 + 6, z0 + 10.5),
    jp('wall', x0 + 8, z0 + 10.5),
    jp('wall', x0 + 5, z0 + 7.5, 1),
    jp('wall', x0 + 5, z0 + 9.5, 1),
    jp('wall', x0 + 9, z0 + 7.5, 1),
    jp('wall', x0 + 9, z0 + 9.5, 1),
    jp('table', x0 + 6.5, z0 + 9.2),
    jp('kitchen_counter', x0 + 8, z0 + 8.2),
  ];
}
