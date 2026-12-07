/**
 * Cycle 06 QA: a drawn flight meets the landing it walks to. The stairs mesh climbs STAIRS_MESH_RISE (a
 * ground floor's boards to the floor above); a flight on an upper floor (storey 1 -> 2) climbs a whole
 * storey, because upper floors are flush with their level. Without the stretch its top tread sat 0.18 m
 * below the landing while the player walked at the landing's height. Fixture: the ST two-storey house.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONFIG, PIECES, levelSurfaceAt, type PieceRecord } from '@elsewhere/shared';
import { STAIRS_MESH_RISE } from '../src/build/stairsMesh.js';
import { clientStairs, stairsDrawScale } from '../src/build/stairsState.js';
import { markDirty, pieces } from '../src/build/store.js';
import { BASE, FLIGHT_A, FLIGHT_B, H, piece, stairsHouse } from '../../shared/test/stairsFixture.js';

const a = piece('stairs', FLIGHT_A.x, FLIGHT_A.z, 0, 0, BASE + PIECES.floor.h);
const b = piece('stairs', FLIGHT_B.x, FLIGHT_B.z, 0, 1, BASE + H);
const house: PieceRecord[] = [...stairsHouse(), a, b];

beforeAll(() => {
  for (const p of house) pieces.index.add(p);
  markDirty(null);
});
afterAll(() => {
  for (const p of house) pieces.index.remove(p.id);
  markDirty(null);
});

describe('drawn flights reach their landing', () => {
  it('the top of each drawn flight is the landing top the player walks onto (within 1 mm)', () => {
    const flights = clientStairs();
    for (const f of [a, b]) {
      const s = flights.find((q) => q.id === f.id)!;
      expect(s.rise, f.id).toBeDefined();
      const top = f.y + STAIRS_MESH_RISE * stairsDrawScale(f.id);
      // The landing the flight walks onto (a point just past its top end, on the level above).
      const landing = levelSurfaceAt(pieces.index, { x: f.x, z: f.z + PIECES.stairs.d / 2 + 0.5 }, f.level + 1, flights)!;
      expect(Math.abs(top - landing), f.id).toBeLessThan(0.001);
    }
    // Ground floor to storey 1: drawn as modelled; storey 1 to 2: stretched by a whole storey over the mesh rise.
    expect(stairsDrawScale(a.id)).toBeCloseTo(1, 2);
    expect(stairsDrawScale(b.id)).toBeCloseTo(CONFIG.building.storeyHeight / STAIRS_MESH_RISE, 3);
    expect(stairsDrawScale('no-such-flight')).toBe(1);
  });
});
