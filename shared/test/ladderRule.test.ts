/**
 * Brief LD (cycle 07): the Loft ladder's placement rule (shared/src/building/stairs.ts `ladderRule`,
 * dispatched by `validatePlacement`). Fixture: shared/test/ladderFixture.ts (the 4 x 4 m room with
 * one upper tile left out).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { HELPER_GROUND_STRUCTURE, LADDER_TEXT, PIECES, PIECE_KINDS, foundationOf, refusalText, setStairsEnabled, terrainHeight, validatePlacement, type PieceRecord, type PlacementResult } from '@elsewhere/shared';
import { BASE, GAP, H, LADDER, OWNER, ROOM, indexOf, ladderPiece, loftRoom, piece } from './ladderFixture.js';

afterEach(() => setStairsEnabled(true));

type At = { x: number; z: number; rot: number; level: number };
const req = (at: At) => ({ kind: 'ladder', variant: PIECES.ladder.variants[0]!.id, x: at.x, z: at.z, rot: at.rot, level: at.level });
function place(pieces: PieceRecord[], at: At = LADDER[0]!, extra: Record<string, unknown> = {}): PlacementResult {
  return validatePlacement(req(at), { index: indexOf(pieces), builderId: OWNER, builderPos: null, players: [], ...extra });
}
const text = (r: PlacementResult) => (r.ok ? 'ok' : refusalText(r.reason, r.label));
const without = (pieces: PieceRecord[], drop: (p: PieceRecord) => boolean) => pieces.filter((p) => !drop(p));
const theirs = (pieces: PieceRecord[], pick: (p: PieceRecord) => boolean) => pieces.map((p) => (pick(p) ? { ...p, ownerId: 'other' } : p));

describe('LD ladder catalog', () => {
  it('appended to the catalog: a 1 x 0.4 m wooden structure piece, levels 0..maxLevel-1, solid; helpers never build it', () => {
    expect(PIECE_KINDS.indexOf('ladder')).toBe(56); // the last of the 57 cycle-07 kinds; cycle 08w appends after it (prefix pin: seasonalPieces.test.ts)
    expect(PIECES.ladder).toMatchObject({ category: 'structure', w: 1, d: 0.4, solid: true, minLevel: 0, maxLevel: 2 });
    expect(PIECES.ladder.variants.map((v) => v.id)).toEqual(PIECES.chair.variants.map((v) => v.id)); // the wood palette
    expect(HELPER_GROUND_STRUCTURE.has('ladder')).toBe(true);
  });
});

describe('LD ladder rule: allowed', () => {
  for (const rot of [0, 1, 2, 3]) {
    it(`rotation ${rot}: in the 4 x 4 room against its wall, under the one tile left out; rests on the boards`, () => {
      const r = place(loftRoom({ rot }), LADDER[rot]!);
      expect(text(r)).toBe('ok');
      expect(r).toMatchObject({ ok: true, kind: 'ladder', level: 0, rot });
      expect(r.ok && r.y).toBeCloseTo(BASE + PIECES.floor.h, 2);
    });
  }
  it('on flat ground inside the room (no ground floor)', () => {
    expect(text(place(loftRoom({ groundFloor: false })))).toBe('ok');
  });
  it('in a propped house (stone foundation): on the raised boards', () => {
    const base = Math.round((terrainHeight(-18, 1) + 0.9) * 100) / 100;
    const room = loftRoom({ base });
    expect(foundationOf(room.find((p) => p.kind === 'wall')!).height).toBeGreaterThan(0.5);
    const r = place(room);
    expect(text(r)).toBe('ok');
    expect(r.ok && r.y).toBeCloseTo(base + PIECES.floor.h, 2);
  });
  it('from storey 1 to storey 2 (the same room one storey up)', () => {
    // The lower room with its whole upper floor, walls on that floor, and a level-2 floor with the gap.
    const lower = loftRoom({ noGap: true });
    const walls1 = lower.filter((p) => p.level === 0 && p.kind !== 'floor').map((p) => ({ ...p, id: `${p.id}w`, level: 1, y: p.y + H }));
    const floor2 = loftRoom().filter((p) => p.kind === 'floor' && p.level === 1).map((p) => ({ ...p, id: `${p.id}f`, level: 2, y: p.y + H }));
    const r = place([...lower, ...walls1, ...floor2], { ...LADDER[0]!, level: 1 });
    expect(text(r)).toBe('ok');
    expect(r.ok && r.level).toBe(1);
  });
});

describe('LD ladder rule: refused, each with its text', () => {
  it('no opening (the tile over it is there)', () => {
    expect(text(place(loftRoom({ noGap: true })))).toBe(LADDER_TEXT.opening);
    // ...or anything else of the storey above over the gap (a pillar standing over it).
    const pillar = [...loftRoom(), piece('pillar', -19, 0, 0, 1, BASE + H)];
    expect(text(place(pillar))).toBe(LADDER_TEXT.opening);
  });
  it('no landing (nothing of yours above to step onto)', () => {
    const room = without(loftRoom(), (p) => p.kind === 'floor' && p.level === 1 && p.x === -19 && p.z === 2);
    expect(text(place(room))).toBe(LADDER_TEXT.landing);
  });
  it('the landing blocked (a solid piece in its first metre); further in is fine', () => {
    expect(text(place([...loftRoom(), piece('chair', -19, 1.5, 0, 1, BASE + H)]))).toBe(LADDER_TEXT.landingBlocked);
    expect(text(place([...loftRoom(), piece('chair', -19, 2.5, 0, 1, BASE + H)]))).toBe('ok');
  });
  it('not against a wall (a metre out from it, or with the wall gone)', () => {
    expect(text(place(loftRoom(), { ...LADDER[0]!, z: 0 }))).toBe(LADDER_TEXT.wall);
    expect(text(place(without(loftRoom(), (p) => p.kind === 'wall' && p.z === ROOM.z0 && p.x === -19)))).toBe(LADDER_TEXT.wall);
    // A half wall is not a wall to lean on.
    const half = loftRoom().map((p) => (p.kind === 'wall' && p.z === ROOM.z0 && p.x === -19 ? { ...p, kind: 'half_wall' as const } : p));
    expect(text(place(half))).toBe(LADDER_TEXT.wall);
  });
  it('in a doorway, or in the metre inside it', () => {
    // Against the doorway itself (the doorway on the wall it leans on).
    const doorBehind = loftRoom().map((p) => (p.kind === 'wall' && p.z === ROOM.z0 && p.x === -19 ? { ...p, kind: 'doorway' as const } : p));
    expect(text(place(doorBehind))).toBe(LADDER_TEXT.doorway);
    // Against the wall next to a doorway, in its inside metre: rot 3's ladder (SE corner) with the doorway in the south wall's east half.
    const southDoor = loftRoom({ rot: 3 }).map((p) => (p.kind === 'doorway' ? { ...p, kind: 'wall' as const } : p.kind === 'wall' && p.z === ROOM.z0 && p.x === -17 ? { ...p, kind: 'doorway' as const } : p));
    expect(text(place(southDoor, LADDER[3]!))).toBe(LADDER_TEXT.doorway);
  });
  it('the bottom spot blocked (furniture in the metre in front of it)', () => {
    const room = [...loftRoom(), piece('chair', -19, 0.5, 0, 0, BASE + PIECES.floor.h)];
    expect(text(place(room))).toBe(LADDER_TEXT.foot);
  });
  it("someone else's wall, floor or landing", () => {
    const n = refusalText('not_your_support');
    expect(text(place(theirs(loftRoom(), (p) => p.kind === 'wall' && p.z === ROOM.z0 && p.x === -19)))).toBe(n);
    expect(text(place(theirs(loftRoom(), (p) => p.kind === 'floor' && p.level === 0 && p.x === -19 && p.z === 0)))).toBe(n);
    expect(text(place(theirs(loftRoom(), (p) => p.kind === 'floor' && p.level === 1 && p.x === -19 && p.z === 2)))).toBe(n);
  });
  it('a helper builder (even inside a home they help with)', () => {
    const room = { minX: ROOM.x0, maxX: ROOM.x1, minZ: ROOM.z0, maxZ: ROOM.z1 };
    const r = validatePlacement(req(LADDER[0]!), { index: indexOf(loftRoom()), builderId: 'helper', builderPos: null, players: [], helping: [{ ownerId: OWNER, room } as never] });
    expect(text(r)).toBe(LADDER_TEXT.helper);
  });
  it('the switch off (BUILD_UPSTAIRS=0): "Ladders are switched off"', () => {
    setStairsEnabled(false);
    expect(text(place(loftRoom()))).toBe(LADDER_TEXT.off);
  });
  it('the usual rules still apply: overlap with another ladder, too far from the builder', () => {
    const room = [...loftRoom(), ladderPiece(0)];
    expect(text(place(room))).toBe(refusalText('overlap'));
    expect(text(place(loftRoom(), LADDER[0]!, { builderPos: { x: 40, z: 40 } }))).toBe(refusalText('too_far'));
  });
});

describe('LD: the storey above keeps a ladder usable', () => {
  it('a floor tile over the gap, or a solid piece on the landing’s first metre, is refused; elsewhere fine', () => {
    const room = [...loftRoom(), ladderPiece(0)];
    const gap = GAP[0]!;
    const tile = validatePlacement({ kind: 'floor', variant: 'planks', x: gap.x, z: gap.z, rot: 0, level: 1 }, { index: indexOf(room), builderId: OWNER, builderPos: null, players: [] });
    expect(text(tile)).toBe(LADDER_TEXT.keepGap);
    const chair = validatePlacement({ kind: 'chair', variant: 'oak', x: -19, z: 1.5, rot: 0, level: 1 }, { index: indexOf(room), builderId: OWNER, builderPos: null, players: [] });
    expect(text(chair)).toBe(LADDER_TEXT.keepGap);
    const far = validatePlacement({ kind: 'chair', variant: 'oak', x: -17, z: 2.5, rot: 0, level: 1 }, { index: indexOf(room), builderId: OWNER, builderPos: null, players: [] });
    expect(text(far)).toBe('ok');
  });
});
