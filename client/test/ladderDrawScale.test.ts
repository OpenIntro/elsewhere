/**
 * Cycle 07 QA: a drawn Loft ladder reaches the floor it leads to, as cycle 06 QA did for flights
 * (client/test/stairsDrawScale.test.ts). The ladder mesh climbs LADDER_MESH_RISE (a ground floor's boards
 * to the floor above); a ladder standing on storey 1 climbs a whole storey to storey 2, because upper
 * floors are flush with their level. Without the stretch it was drawn 0.18 m short of its landing.
 * Fixture: the LD loft room (shared/test/ladderFixture.ts), and a second one with a loft on its loft.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONFIG, PIECES, ladderSpots, laddersOf, levelSurfaceAt, type PieceRecord } from '@elsewhere/shared';
import { ladderDrawScale } from '../src/build/ladderClimb.js';
import { LADDER_MESH_RISE } from '../src/build/ladderMesh.js';
import { markDirty, pieces } from '../src/build/store.js';
import { BASE, H, ROOM, TILE_X, TILE_Z, ladderPiece, loftRoom, piece } from '../../shared/test/ladderFixture.js';

// Storey 0 -> 1: the LD room with its gap at (-19, 0) and a ladder under it.
const ground = ladderPiece(0);
// Storey 1 -> 2, 40 m west: the same room with its upper floor filled in, walls on storey 1, a storey-2
// floor with the gap at (-19, 0) and a ladder on storey 1 under it.
const DX = -40;
const two: PieceRecord[] = loftRoom({ noGap: true });
for (const x of TILE_X) for (const z of [ROOM.z0, ROOM.z1]) two.push(piece('wall', x, z, 0, 1, BASE + H));
for (const z of TILE_Z) for (const x of [ROOM.x0, ROOM.x1]) two.push(piece('wall', x, z, 1, 1, BASE + H));
for (const x of TILE_X) for (const z of TILE_Z) if (!(x === -19 && z === 0)) two.push(piece('floor', x, z, 0, 2, BASE + 2 * H));
const high: PieceRecord = { ...ladderPiece(0), level: 1, y: BASE + H, x: ladderPiece(0).x + DX };
const all: PieceRecord[] = [...loftRoom(), ground, ...two.map((p) => ({ ...p, x: p.x + DX })), high];

beforeAll(() => {
  for (const p of all) pieces.index.add(p);
  markDirty(null);
});
afterAll(() => {
  for (const p of all) pieces.index.remove(p.id);
  markDirty(null);
});

describe('drawn ladders reach their landing', () => {
  it('the top of each drawn ladder is the landing top the climber arrives on (within 1 mm)', () => {
    const ladders = laddersOf(pieces.index);
    for (const p of [ground, high]) {
      const l = ladders.find((q) => q.id === p.id)!;
      const top = ladderSpots(l).top;
      expect(top, p.id).not.toBeNull();
      const landing = levelSurfaceAt(pieces.index, top!, p.level + 1);
      expect(landing, p.id).not.toBeNull();
      expect(Math.abs(p.y + LADDER_MESH_RISE * ladderDrawScale(p.id) - landing!), p.id).toBeLessThan(0.001);
    }
    // Ground floor to storey 1: drawn as modelled; storey 1 to 2: stretched by a whole storey over the mesh rise.
    expect(ladderDrawScale(ground.id)).toBeCloseTo(1, 6);
    expect(ladderDrawScale(high.id)).toBeCloseTo(CONFIG.building.storeyHeight / LADDER_MESH_RISE, 6);
    expect(CONFIG.building.storeyHeight - LADDER_MESH_RISE).toBeCloseTo(PIECES.floor.h, 6);
    expect(ladderDrawScale('no-such-ladder')).toBe(1);
  });
});
