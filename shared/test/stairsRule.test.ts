/**
 * Brief ST (cycle 06): the Stairs placement rule (shared/src/building/stairs.ts `stairsRule`, run by
 * `validatePlacement`). Fixture: shared/test/stairsFixture.ts (an 8 x 8 m two-storey house).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { CONFIG, PIECES, STAIRS_TEXT, foundationOf, refusalText, setStairsEnabled, terrainHeight, validatePlacement, type PieceRecord, type PlacementResult } from '@elsewhere/shared';
import { BASE, COLS, DOOR, FLIGHT_A, FLIGHT_B, H, OWNER, ROWS, SITE, indexOf, piece, stairsHouse } from './stairsFixture.js';

afterEach(() => setStairsEnabled(true));

const req = (at: { x: number; z: number; rot: number; level: number }, kind = 'stairs') => ({ kind, variant: PIECES.stairs.variants[0]!.id, x: at.x, z: at.z, rot: at.rot, level: at.level });
function place(pieces: PieceRecord[], at: { x: number; z: number; rot: number; level: number }, extra: Record<string, unknown> = {}): PlacementResult {
  return validatePlacement(req(at), { index: indexOf(pieces), builderId: OWNER, builderPos: null, players: [], ...extra });
}
const text = (r: PlacementResult) => (r.ok ? 'ok' : refusalText(r.reason, r.label));
const without = (pieces: PieceRecord[], drop: (p: PieceRecord) => boolean) => pieces.filter((p) => !drop(p));

describe('ST stairs rule: allowed', () => {
  it('on your ground floor: rests on the boards', () => {
    const r = place(stairsHouse(), FLIGHT_A);
    expect(r).toMatchObject({ ok: true, kind: 'stairs', level: 0 });
    expect(r.ok && r.y).toBeCloseTo(BASE + PIECES.floor.h, 2);
  });
  it('on the ground inside your room (no ground floor)', () => {
    const r = place(stairsHouse({ groundFloor: false }), FLIGHT_A);
    expect(text(r)).toBe('ok');
  });
  it('on your ground floor in a propped house (stone foundation)', () => {
    const base = Math.round((terrainHeight(SITE.x, SITE.z) + 0.9) * 100) / 100;
    const house = stairsHouse({ base });
    const wall = house.find((p) => p.kind === 'wall' && p.level === 0)!;
    expect(foundationOf(wall).height).toBeGreaterThan(0.5); // really propped
    const r = place(house, FLIGHT_A);
    expect(r.ok && r.y).toBeCloseTo(base + PIECES.floor.h, 2);
  });
  it('from storey 1 to storey 2', () => {
    const r = place(stairsHouse(), FLIGHT_B);
    expect(r).toMatchObject({ ok: true, level: 1 });
    expect(r.ok && r.y).toBeCloseTo(BASE + H, 2);
  });
});

describe('ST stairs rule: refused, each with its text', () => {
  it('no landing', () => {
    const house = without(stairsHouse(), (p) => p.kind === 'floor' && p.level === 1 && p.z === ROWS[3]);
    expect(text(place(house, FLIGHT_A))).toBe(STAIRS_TEXT.landing);
  });
  it('a floor over the flight (no opening)', () => {
    const house = [...stairsHouse(), piece('floor', COLS[0]!, ROWS[2]!, 0, 1, BASE + H)];
    expect(text(place(house, FLIGHT_A))).toBe(STAIRS_TEXT.opening);
  });
  it('a solid piece in the first metre of the landing', () => {
    const house = [...stairsHouse(), piece('chair', FLIGHT_A.x, SITE.z + 2.5, 0, 1, BASE + H)];
    expect(text(place(house, FLIGHT_A))).toBe(STAIRS_TEXT.opening);
    // Further onto the landing it is fine.
    const ok = [...stairsHouse(), piece('chair', FLIGHT_A.x, SITE.z + 3.5, 0, 1, BASE + H)];
    expect(text(place(ok, FLIGHT_A))).toBe('ok');
  });
  it('footprint or entry over a doorway gap or the metre inside it', () => {
    const house = stairsHouse();
    // The entry (a metre in front of the bottom step) in the doorway's inside metre.
    expect(text(place(house, { x: DOOR.x, z: SITE.z - 0.5, rot: 0, level: 0 }))).toBe(STAIRS_TEXT.doorway);
    // The flight's own footprint over that metre.
    expect(text(place(house, { x: DOOR.x, z: SITE.z - 2, rot: 1, level: 0 }))).toBe(STAIRS_TEXT.doorway);
  });
  it('the entry into a wall', () => {
    const house = [...stairsHouse(), piece('wall', FLIGHT_A.x, SITE.z - 1.5, 0, 0, BASE)];
    expect(text(place(house, FLIGHT_A))).toBe(STAIRS_TEXT.doorway);
  });
  it('a helper builder', () => {
    const room = { minX: SITE.x - 4, maxX: SITE.x + 4, minZ: SITE.z - 4, maxZ: SITE.z + 4 };
    const house = stairsHouse();
    const r = validatePlacement(req(FLIGHT_A), { index: indexOf(house), builderId: 'helper', builderPos: null, players: [], helping: [{ ownerId: OWNER, room } as never] });
    expect(text(r)).toBe(STAIRS_TEXT.helper);
  });
  it("someone else's floor, or someone else's landing", () => {
    const floorTheirs = stairsHouse().map((p) => (p.kind === 'floor' && p.level === 0 ? { ...p, ownerId: 'other' } : p));
    expect(text(place(floorTheirs, FLIGHT_A))).toBe(refusalText('not_your_support'));
    const landingTheirs = stairsHouse().map((p) => (p.kind === 'floor' && p.level === 1 && p.z === ROWS[3] ? { ...p, ownerId: 'other' } : p));
    expect(text(place(landingTheirs, FLIGHT_A))).toBe(refusalText('not_your_support'));
  });
  it('the switch off (BUILD_UPSTAIRS=0)', () => {
    setStairsEnabled(false);
    expect(text(place(stairsHouse(), FLIGHT_A))).toBe(STAIRS_TEXT.off);
    setStairsEnabled(true);
    expect(text(place(stairsHouse(), FLIGHT_A))).toBe('ok');
  });
  it('upstairs, stairs need your floor under all of them', () => {
    const house = without(stairsHouse(), (p) => p.kind === 'floor' && p.level === 1 && p.x === COLS[3] && p.z === ROWS[1]);
    expect(text(place(house, FLIGHT_B))).toBe(STAIRS_TEXT.floor);
  });
});

describe('ST: pieces of the storey above a flight, and players upstairs', () => {
  const withA = () => [...stairsHouse(), piece('stairs', FLIGHT_A.x, FLIGHT_A.z, 0, 0, BASE + PIECES.floor.h)];
  it('a floor over an existing flight, or a solid piece on its landing, is refused; elsewhere upstairs is fine', () => {
    const ctx = { index: indexOf(withA()), builderId: OWNER, builderPos: null, players: [] };
    expect(text(validatePlacement({ kind: 'floor', variant: 'planks', x: COLS[0]!, z: ROWS[2]!, rot: 0, level: 1 }, ctx))).toBe(STAIRS_TEXT.opening);
    expect(text(validatePlacement({ kind: 'chair', variant: 'oak', x: FLIGHT_A.x, z: SITE.z + 2.5, rot: 0, level: 1 }, ctx))).toBe(STAIRS_TEXT.opening);
    expect(text(validatePlacement({ kind: 'chair', variant: 'oak', x: SITE.x + 1, z: SITE.z + 2, rot: 0, level: 1 }, ctx))).toBe('ok');
  });
  it('a solid level-1 piece over a player standing on level 1 is refused (and not over a player on the ground)', () => {
    const at = { x: SITE.x + 1, z: SITE.z + 2 };
    const chair = { kind: 'chair', variant: 'oak', x: at.x, z: at.z, rot: 0, level: 1 };
    const base = { index: indexOf(withA()), builderId: OWNER, builderPos: null, players: [] };
    expect(validatePlacement(chair, { ...base, playersAt: [{ ...at, level: 1 }] })).toEqual({ ok: false, reason: 'player_in_way' });
    expect(text(validatePlacement(chair, { ...base, playersAt: [{ ...at, level: 0 }] }))).toBe('ok');
    // A rug (not solid) over them is fine.
    expect(text(validatePlacement({ ...chair, kind: 'rug', variant: 'madder' }, { ...base, playersAt: [{ ...at, level: 1 }] }))).toBe('ok');
  });
  it('the catalog piece: Build tab, 2 x 3 m, one storey, solid, levels 0..maxLevel-1, ground colliders as rails and the space under the upper two thirds', () => {
    const d = PIECES.stairs;
    expect([d.category, d.w, d.d, d.h, d.solid, d.minLevel, d.maxLevel]).toEqual(['structure', 2, 3, H, true, 0, CONFIG.building.maxLevel - 1]);
    expect(d.colliders).toEqual([
      { x: -0.94, z: 0, hw: 0.06, hd: 1.5 },
      { x: 0.94, z: 0, hw: 0.06, hd: 1.5 },
      { x: 0, z: 0.5, hw: 0.88, hd: 1 },
    ]);
  });
});
