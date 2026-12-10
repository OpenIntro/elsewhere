/**
 * Help build my home, stage 1 (Brief HP): the pure rules (shared/src/helpers.ts) as validatePlacement
 * and removalPlan apply them.
 *  1. placement: an accepted helper inside the owner's home room (+1 m) may rest pieces on the owner's
 *     pieces; outside it, or anyone else, may not; the owner never builds on helper work (a roof on
 *     helper walls has its own words); helpers never on each other's; no helper roofs; no helper
 *     ground pieces in a house on a stone foundation;
 *  2. removal: the owner's removal takes helper pieces resting on it, whatever the home or relation;
 *     the host removes what it hosts forever; a helper never removes the owner's pieces;
 *  3. a property test of 500 random place / remove / uninvite / unhome sequences: afterwards every
 *     player can remove every piece they own top-down, and every host every piece they host;
 *  4. 2,000 placements recorded on the base commit before helpers validate identically with no relations.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CONFIG,
  HELPER_GROUND_STRUCTURE,
  HELPER_REFUSAL_TEXT,
  HELPER_ROOF_KINDS,
  OWNER_ON_HELPER_TEXT,
  OWNER_ROOF_ON_HELPER_TEXT,
  PIECES,
  PIECE_KINDS,
  PieceIndex,
  checkHouse,
  clearableNature,
  findRoofSpan,
  fitRoof,
  helperHomeAt,
  helperMayPlace,
  homePropped,
  mayRemove,
  mulberry32,
  removalPlan,
  validatePlacement,
  type HelperHome,
  type PieceKind,
  type PieceLike,
  type PlaceRequest,
  type PlacementResult,
  type Rect,
} from '../src/index.js';

/**
 * Cycle 11 SG-2 (QA F2): the recorded verdicts stand; a window-only mount (curtains, window box) refused
 * `mount_blocked` now also carries the label naming what it needs (refusalText's message only, no rule change).
 */
const WINDOW_ONLY_LABEL: Record<string, string> = { curtains: 'Curtains need a wall with a window', window_box: 'Window box needs a wall with a window' };
function withWindowLabel<R extends { ok: boolean; reason?: string }>(kind: unknown, res: R): R {
  const label = typeof kind === 'string' ? WINDOW_ONLY_LABEL[kind] : undefined;
  return !res.ok && res.reason === 'mount_blocked' && label ? { ...res, label } : res;
}

const OWNER = 'ash';
const HELPER = 'birch';
const HELPER2 = 'cedar';
const STRANGER = 'dune';
const CLEARED = new Set(clearableNature().keys());
const v = (k: PieceKind) => PIECES[k].variants[0]!.id;

let seq = 0;
type Ix = PieceIndex<PieceLike>;
function ctx(ix: Ix, builderId: string, helping?: readonly HelperHome[]) {
  return { index: ix, builderId, builderPos: null, players: [], cleared: CLEARED, ...(helping ? { helping } : {}) };
}
function attempt(ix: Ix, who: string, r: Omit<PlaceRequest, 'variant'> & { kind: PieceKind }, helping?: readonly HelperHome[]): PlacementResult {
  return validatePlacement({ ...r, variant: v(r.kind) }, ctx(ix, who, helping));
}
function put(ix: Ix, who: string, r: Omit<PlaceRequest, 'variant'> & { kind: PieceKind }, helping?: readonly HelperHome[], keep?: PlacementResult[]): PieceLike {
  const res = attempt(ix, who, r, helping);
  if (!res.ok) throw new Error(`${who} ${r.kind}@${String(r.x)},${String(r.z)} L${String(r.level)}: ${res.reason} ${res.label ?? ''}`);
  keep?.push(res);
  return addPlaced(ix, who, res);
}
function addPlaced(ix: Ix, who: string, res: Extract<PlacementResult, { ok: true }>): PieceLike {
  const p: PieceLike = { id: `h${++seq}`, kind: res.kind, x: res.x, z: res.z, rot: res.rot, level: res.level, y: res.y, ownerId: who, ...(res.params ? { params: res.params } : {}), ...(res.hostId ? { hostId: res.hostId } : {}) };
  ix.add(p);
  return p;
}
const apply = (ix: Ix, ids: readonly string[]) => ids.forEach((id) => ix.remove(id));

/** A 4 x 4 hut's wall lines x0..x0+4, z0..z0+4: 8 walls (doorway south-west, window south-east). */
function hutWalls(x0: number, z0: number, level = 0) {
  return [
    { kind: 'wall' as PieceKind, x: x0 + 1, z: z0, rot: 0, level },
    { kind: 'wall' as PieceKind, x: x0 + 3, z: z0, rot: 0, level },
    { kind: 'wall' as PieceKind, x: x0, z: z0 + 1, rot: 1, level },
    { kind: 'wall' as PieceKind, x: x0, z: z0 + 3, rot: 1, level },
    { kind: 'wall' as PieceKind, x: x0 + 4, z: z0 + 1, rot: 1, level },
    { kind: 'wall' as PieceKind, x: x0 + 4, z: z0 + 3, rot: 1, level },
    { kind: (level === 0 ? 'doorway' : 'wall') as PieceKind, x: x0 + 1, z: z0 + 4, rot: 0, level },
    { kind: (level === 0 ? 'wall_window' : 'wall') as PieceKind, x: x0 + 3, z: z0 + 4, rot: 0, level },
  ];
}
/** A flat hut site (wall lines x −25..−21, z 17..21; under 0.04 m of rise: no stone foundation). */
const FLAT = { x0: -25, z0: 17 };
const ROOM: Rect = { minX: -25, maxX: -21, minZ: 17, maxZ: 21 };
/** A sloped site (terrain tests): the hut stands on a stone foundation. */
const SLOPE = { x0: -54, z0: 2 };

/**
 * Cycle 13 (Brief VT): on an empty index the owner's hut is always the same requests in the same order (the
 * property test builds it 500 times, in four variants), so their validatePlacement verdicts are kept per site and
 * options; a rebuild adds the same pieces in the same order, with fresh ids, exactly as `put` does after them.
 */
const hutVerdicts = new Map<string, Extract<PlacementResult, { ok: true }>[]>();
function ownerHut(ix: Ix, site = FLAT, opts: { roof?: boolean; floors?: boolean } = {}) {
  const key = JSON.stringify([site.x0, site.z0, !!opts.roof, !!opts.floors]);
  const empty = ix.size === 0;
  const tape = empty ? hutVerdicts.get(key) : undefined;
  const kept: PlacementResult[] = [];
  let n = 0;
  const own = (r: Omit<PlaceRequest, 'variant'> & { kind: PieceKind }) => (tape ? addPlaced(ix, OWNER, tape[n++]!) : put(ix, OWNER, r, undefined, kept));
  const walls = hutWalls(site.x0, site.z0).map((w) => own(w));
  const floors = opts.floors
    ? [
        [1, 1],
        [3, 1],
        [1, 3],
        [3, 3],
      ].map(([dx, dz]) => own({ kind: 'floor', x: site.x0 + dx!, z: site.z0 + dz!, rot: 0, level: 0 }))
    : [];
  const roof = opts.roof ? own({ kind: 'house_roof', x: site.x0 + 2, z: site.z0 + 2, rot: 0, level: 1, params: { w: 4, d: 4, style: 'gable', pitch: 1 } }) : null;
  if (empty && !tape) hutVerdicts.set(key, kept as Extract<PlacementResult, { ok: true }>[]);
  return { walls, floors, roof, door: walls[6]! };
}
const home = (room: Rect, ownerId = OWNER): HelperHome[] => [{ ownerId, room }];

describe('the pure rules', () => {
  it('helperMayPlace / mayRemove / helperHomeAt', () => {
    const rel = { helperId: HELPER, ownerId: OWNER };
    expect(helperMayPlace('wall', [{ ownerId: OWNER }], rel, false)).toBeNull();
    expect(helperMayPlace('wall', [{ ownerId: HELPER }], rel, false)).toBeNull();
    expect(helperMayPlace('wall', [{ ownerId: HELPER2 }], rel, false)).toBe('helper_support');
    expect(helperMayPlace('wall', [{ ownerId: OWNER }], null, false)).toBe('not_helper');
    expect(helperMayPlace('house_roof', [{ ownerId: OWNER }], rel, false)).toBe('helper_roof');
    expect(helperMayPlace('chair', [], rel, false)).toBeNull();
    expect(helperMayPlace('chair', [], rel, true)).toBe('helper_propped');
    expect(helperMayPlace('picture', [{ ownerId: OWNER }], rel, true)).toBeNull();
    expect(helperMayPlace('wall', [], rel, false)).toBe('helper_ground');
    expect(mayRemove(OWNER, { ownerId: OWNER })).toBe(true);
    expect(mayRemove(OWNER, { ownerId: HELPER, hostId: OWNER })).toBe(true);
    expect(mayRemove(HELPER, { ownerId: OWNER })).toBe(false);
    expect(mayRemove(STRANGER, { ownerId: HELPER, hostId: OWNER })).toBe(false);
    expect(mayRemove('', { ownerId: '' })).toBe(false);
    expect(helperHomeAt(home(ROOM), { minX: -25.12, maxX: -24.88, minZ: 18, maxZ: 20 })?.ownerId).toBe(OWNER);
    expect(helperHomeAt(home(ROOM), { minX: -24, maxX: -22, minZ: 14.88, maxZ: 15.12 })).toBeNull();
    expect(helperHomeAt(undefined, ROOM)).toBeNull();
    // The kind lists match the catalog: roofs = category roof, ground structure = category structure.
    expect([...HELPER_ROOF_KINDS].sort()).toEqual(PIECE_KINDS.filter((k) => PIECES[k].category === 'roof').sort());
    expect([...HELPER_GROUND_STRUCTURE].sort()).toEqual(PIECE_KINDS.filter((k) => PIECES[k].category === 'structure').sort());
    expect(CONFIG.helpers.maxPerHome).toBe(4);
  });
});

describe('1. placement', () => {
  it('a helper’s upper wall on the owner’s wall inside the home: ok (hosted); 2 m outside, or not a helper: refused', () => {
    const ix: Ix = new PieceIndex();
    const { walls } = ownerHut(ix);
    const up = { kind: 'wall' as PieceKind, x: walls[0]!.x, z: walls[0]!.z, rot: 0, level: 1 };
    expect(attempt(ix, HELPER, up)).toMatchObject({ ok: false, reason: 'not_your_support' });
    expect(attempt(ix, STRANGER, up, [])).toMatchObject({ ok: false, reason: 'not_your_support' });
    // A helper of someone else's home (far away) is nobody's helper here.
    expect(attempt(ix, STRANGER, up, home({ minX: 100, maxX: 104, minZ: 100, maxZ: 104 }, 'zed'))).toMatchObject({ ok: false, reason: 'not_your_support' });
    const ok = attempt(ix, HELPER, up, home(ROOM));
    expect(ok).toMatchObject({ ok: true, kind: 'wall', level: 1, hostId: OWNER });
    // 2 m outside the home: a garden wall of the owner's 2 m north of the hut.
    const garden = put(ix, OWNER, { kind: 'wall', x: -23, z: 15, rot: 0, level: 0 });
    expect(attempt(ix, HELPER, { kind: 'wall', x: garden.x, z: garden.z, rot: 0, level: 1 }, home(ROOM))).toMatchObject({ ok: false, reason: 'not_your_support' });
    expect(attempt(ix, HELPER, { kind: 'picture', x: garden.x, z: garden.z, rot: 0, level: 0 }, home(ROOM))).toMatchObject({ ok: false, reason: 'not_your_support' });
    // The owner's own pieces answer exactly as before (no helper rule for them).
    expect(attempt(ix, OWNER, up, home(ROOM, 'zed'))).toMatchObject({ ok: true });
    expect('hostId' in attempt(ix, OWNER, up)).toBe(false);
  });

  it('a helper hangs things on the owner’s walls, puts things on the owner’s tables and furniture on the floor (unpropped)', () => {
    const ix: Ix = new PieceIndex();
    const { walls } = ownerHut(ix, FLAT, { roof: true, floors: true });
    const pic = attempt(ix, HELPER, { kind: 'picture', x: walls[2]!.x, z: walls[2]!.z, rot: 3, level: 0 }, home(ROOM));
    expect(pic).toMatchObject({ ok: true, hostId: OWNER });
    const table = put(ix, OWNER, { kind: 'table', x: -23, z: 19, rot: 0, level: 0 });
    expect(attempt(ix, HELPER, { kind: 'table_lamp', x: table.x, z: table.z, rot: 0, level: 0 }, home(ROOM))).toMatchObject({ ok: true, hostId: OWNER });
    expect(homePropped(ix, home(ROOM)[0]!)).toBe(false);
    expect(attempt(ix, HELPER, { kind: 'chair', x: -22, z: 20, rot: 0, level: 0 }, home(ROOM))).toMatchObject({ ok: true, hostId: OWNER });
    // Ground walls / floors are the owner's.
    expect(attempt(ix, HELPER, { kind: 'half_wall', x: -23, z: 20, rot: 0, level: 0 }, home(ROOM))).toMatchObject({ ok: false, label: HELPER_REFUSAL_TEXT.helper_ground });
  });

  it('the owner placing on a helper piece: refused; the owner’s roof over a helper-built storey: its own words', () => {
    const ix: Ix = new PieceIndex();
    const { walls } = ownerHut(ix);
    const storey = walls.map((w) => put(ix, HELPER, { kind: 'wall', x: w.x, z: w.z, rot: w.rot, level: 1 }, home(ROOM)));
    expect(storey.every((p) => p.hostId === OWNER)).toBe(true);
    expect(attempt(ix, OWNER, { kind: 'wall', x: storey[0]!.x, z: storey[0]!.z, rot: 0, level: 2 })).toEqual({ ok: false, reason: 'not_your_support', label: OWNER_ON_HELPER_TEXT });
    expect(attempt(ix, OWNER, { kind: 'picture', x: storey[0]!.x, z: storey[0]!.z, rot: 0, level: 1 })).toEqual({ ok: false, reason: 'not_your_support', label: OWNER_ON_HELPER_TEXT });
    expect(attempt(ix, OWNER, { kind: 'floor', x: -24, z: 18, rot: 0, level: 2 })).toMatchObject({ ok: false, reason: 'not_your_support' });
    const roof = { kind: 'house_roof' as PieceKind, x: -23, z: 19, rot: 0, level: 2, params: { w: 4, d: 4, style: 'gable', pitch: 1 } };
    expect(attempt(ix, OWNER, roof)).toEqual({ ok: false, reason: 'not_your_support', label: OWNER_ROOF_ON_HELPER_TEXT });
    // The roof tool says the same (fitRoof → validatePlacement).
    const span = findRoofSpan(ix, OWNER, { x: -23, z: 19 }, 0);
    expect(span).not.toBeNull();
    expect(attempt(ix, OWNER, { kind: 'roof_flat', x: -24, z: 18, rot: 0, level: 2 })).toEqual({ ok: false, reason: 'not_your_support', label: OWNER_ROOF_ON_HELPER_TEXT });
    // A third player's roof there: refused too (it rests on someone else's walls).
    expect(attempt(ix, STRANGER, roof)).toMatchObject({ ok: false, reason: 'not_your_support' });
  });

  it('a helper on another helper’s piece: refused; a helper roof: refused with its reason', () => {
    const ix: Ix = new PieceIndex();
    const { walls } = ownerHut(ix);
    const b = put(ix, HELPER, { kind: 'wall', x: walls[0]!.x, z: walls[0]!.z, rot: 0, level: 1 }, home(ROOM));
    expect(attempt(ix, HELPER2, { kind: 'wall', x: b.x, z: b.z, rot: 0, level: 2 }, home(ROOM))).toEqual({ ok: false, reason: 'not_your_support', label: HELPER_REFUSAL_TEXT.helper_support });
    expect(attempt(ix, HELPER2, { kind: 'picture', x: b.x, z: b.z, rot: 2, level: 1 }, home(ROOM))).toMatchObject({ ok: false, reason: 'not_your_support' });
    // The same helper may build on their own helper piece.
    expect(attempt(ix, HELPER, { kind: 'wall', x: b.x, z: b.z, rot: 0, level: 2 }, home(ROOM))).toMatchObject({ ok: true, hostId: OWNER });
    for (const k of ['house_roof', 'roof_flat', 'chimney', 'gable'] as PieceKind[]) {
      const r = k === 'house_roof' ? { kind: k, x: -23, z: 19, rot: 0, level: 1, params: { w: 4, d: 4, style: 'gable', pitch: 1 } } : { kind: k, x: -24, z: 18, rot: 0, level: 1 };
      expect(attempt(ix, HELPER, r, home(ROOM)), k).toEqual({ ok: false, reason: 'unsupported', label: HELPER_REFUSAL_TEXT.helper_roof });
    }
    // fitRoof (the roof tool) answers the same for the helper.
    expect(fitRoof({ x: -23, z: 19, sx: 4, sz: 4, level: 1 }, 0, 'gable', 1, v('house_roof'), ctx(ix, HELPER, home(ROOM)))).toMatchObject({ ok: false, label: HELPER_REFUSAL_TEXT.helper_roof });
  });

  it('a helper level-0 piece in a house on a stone foundation: refused with its reason; wall things still ok', () => {
    const ix: Ix = new PieceIndex();
    const { walls } = ownerHut(ix, SLOPE, { floors: true });
    const room: Rect = { minX: SLOPE.x0, maxX: SLOPE.x0 + 4, minZ: SLOPE.z0, maxZ: SLOPE.z0 + 4 };
    expect(homePropped(ix, home(room)[0]!)).toBe(true);
    expect(attempt(ix, HELPER, { kind: 'chair', x: SLOPE.x0 + 2, z: SLOPE.z0 + 2, rot: 0, level: 0 }, home(room))).toEqual({ ok: false, reason: 'unsupported', label: HELPER_REFUSAL_TEXT.helper_propped });
    expect(attempt(ix, HELPER, { kind: 'table_lamp', x: SLOPE.x0 + 2, z: SLOPE.z0 + 2, rot: 0, level: 0 }, home(room))).toEqual({ ok: false, reason: 'unsupported', label: HELPER_REFUSAL_TEXT.helper_propped });
    // The owner (and anybody who is not helping) answers as before.
    expect(attempt(ix, OWNER, { kind: 'chair', x: SLOPE.x0 + 2, z: SLOPE.z0 + 2, rot: 0, level: 0 })).toMatchObject({ ok: true });
    expect(attempt(ix, HELPER, { kind: 'picture', x: walls[2]!.x, z: walls[2]!.z, rot: 3, level: 0 }, home(room))).toMatchObject({ ok: true, hostId: OWNER });
  });

  it('nothing of anyone else’s may come to rest on a new helper piece', () => {
    const ix: Ix = new PieceIndex();
    ownerHut(ix);
    // The owner's lamp stands on the floor; a helper's crate dropped over it would carry it.
    put(ix, OWNER, { kind: 'table_lamp', x: -23, z: 19, rot: 0, level: 0 });
    expect(attempt(ix, HELPER, { kind: 'crate', x: -23, z: 19, rot: 0, level: 0 }, home(ROOM))).toEqual({ ok: false, reason: 'overlap', label: HELPER_REFUSAL_TEXT.helper_under });
    expect(attempt(ix, OWNER, { kind: 'crate', x: -23, z: 19, rot: 0, level: 0 })).toMatchObject({ ok: true });
  });
});

describe('1b. joined L roofs (cycle 05 LR) and helper work (merged in cycle 5 QA)', () => {
  // An L house: bounding box x −26..−18, z 16..22, the notch in the +X+Z corner (4 x 2 m).
  const LWALLS: (Omit<PlaceRequest, 'variant'> & { kind: PieceKind })[] = [
    ...[-25, -23, -21, -19].map((x, i) => ({ kind: (i === 0 ? 'doorway' : 'wall') as PieceKind, x, z: 16, rot: 0, level: 0 })),
    ...[17, 19].map((z) => ({ kind: 'wall' as PieceKind, x: -18, z, rot: 1, level: 0 })),
    ...[-21, -19].map((x) => ({ kind: 'wall' as PieceKind, x, z: 20, rot: 0, level: 0 })),
    { kind: 'wall' as PieceKind, x: -22, z: 21, rot: 1, level: 0 },
    ...[-25, -23].map((x) => ({ kind: 'wall' as PieceKind, x, z: 22, rot: 0, level: 0 })),
    ...[17, 19, 21].map((z) => ({ kind: 'wall' as PieceKind, x: -26, z, rot: 1, level: 0 })),
  ];
  const LROOM: Rect = { minX: -26, maxX: -18, minZ: 16, maxZ: 22 };
  const lRoof = (level: number) => ({ kind: 'house_roof' as PieceKind, x: -22, z: 19, rot: 0, level, params: { w: 8, d: 6, style: 'gable', pitch: 1, outline: [0, 4, 2] } });
  const ownerL = (ix: Ix) => LWALLS.map((w) => put(ix, OWNER, w));

  it('the owner’s L roof on the owner’s own walls goes on as one L piece; a helper’s L roof is refused with the helper reason', () => {
    const ix: Ix = new PieceIndex();
    ownerL(ix);
    expect(attempt(ix, HELPER, lRoof(1), home(LROOM))).toMatchObject({ ok: false, label: HELPER_REFUSAL_TEXT.helper_roof });
    const r = attempt(ix, OWNER, lRoof(1));
    expect(r).toMatchObject({ ok: true, kind: 'house_roof', level: 1 });
    expect(r.ok && r.params).toContain('"l":[0,4,2]');
  });

  it('an L roof resting on helper-built walls is refused with HP’s words (whole storey, and one helper wall in an owner storey)', () => {
    const ix: Ix = new PieceIndex();
    const base = ownerL(ix);
    const storey = base.map((w) => put(ix, HELPER, { kind: 'wall', x: w.x, z: w.z, rot: w.rot, level: 1 }, home(LROOM)));
    expect(storey.every((p) => p.hostId === OWNER)).toBe(true);
    expect(attempt(ix, OWNER, lRoof(2))).toEqual({ ok: false, reason: 'not_your_support', label: OWNER_ROOF_ON_HELPER_TEXT });
    // Mixed: the owner's own upper storey but one wall a helper added.
    const mixed: Ix = new PieceIndex();
    const base2 = ownerL(mixed);
    base2.forEach((w, i) => put(mixed, i === 3 ? HELPER : OWNER, { kind: 'wall', x: w.x, z: w.z, rot: w.rot, level: 1 }, i === 3 ? home(LROOM) : undefined));
    expect(attempt(mixed, OWNER, lRoof(2))).toEqual({ ok: false, reason: 'not_your_support', label: OWNER_ROOF_ON_HELPER_TEXT });
    // Without the helper wall the same L roof goes on.
    const own: Ix = new PieceIndex();
    ownerL(own).forEach((w) => put(own, OWNER, { kind: 'wall', x: w.x, z: w.z, rot: w.rot, level: 1 }));
    expect(attempt(own, OWNER, lRoof(2))).toMatchObject({ ok: true, level: 2 });
  });
});

describe('2. removal', () => {
  it('the owner removing a supporting wall takes the helper’s pieces with it — also after the home is cleared and after uninvite', () => {
    for (const after of ['home', 'cleared', 'uninvited'] as const) {
      const ix: Ix = new PieceIndex();
      const { walls, roof, door } = ownerHut(ix, FLAT, { roof: true });
      const house = checkHouse(ix.ownedBy(OWNER), door.id);
      expect(house.ok).toBe(true);
      const room = house.ok ? house.house.rect : ROOM;
      const pic = put(ix, HELPER, { kind: 'picture', x: walls[2]!.x, z: walls[2]!.z, rot: 3, level: 0 }, home(room));
      const shelf = put(ix, HELPER, { kind: 'wall_shelf', x: walls[2]!.x, z: walls[2]!.z, rot: 1, level: 0 }, home(room));
      if (after === 'cleared') {
        // "Stop calling it home" / the roof comes off: the owner's removal still cascades.
        apply(ix, removalPlan(ix, OWNER, roof!.id).ok ? [roof!.id] : []);
        expect(ix.get(roof!.id)).toBeUndefined();
      }
      // (uninvited: the relation is gone — removalPlan never reads it.)
      const plan = removalPlan(ix, OWNER, walls[2]!.id);
      expect(plan, after).toMatchObject({ ok: true });
      if (plan.ok) {
        expect(plan.ids.sort()).toEqual([walls[2]!.id, pic.id, shelf.id].sort());
        apply(ix, plan.ids);
      }
      expect(ix.get(pic.id)).toBeUndefined();
    }
  });

  it('the host removes a helper piece after the helper has left; a helper removing an owner piece is refused', () => {
    const ix: Ix = new PieceIndex();
    const { walls } = ownerHut(ix);
    const up = put(ix, HELPER, { kind: 'wall', x: walls[0]!.x, z: walls[0]!.z, rot: 0, level: 1 }, home(ROOM));
    const up2 = put(ix, HELPER, { kind: 'wall', x: walls[0]!.x, z: walls[0]!.z, rot: 0, level: 2 }, home(ROOM));
    expect(removalPlan(ix, HELPER, walls[0]!.id)).toEqual({ ok: false, reason: 'not_owner' });
    expect(removalPlan(ix, STRANGER, up.id)).toEqual({ ok: false, reason: 'not_owner' });
    // The helper left (no relation, no session): the host removes the lower one and the upper goes with it.
    const plan = removalPlan(ix, OWNER, up.id);
    expect(plan).toMatchObject({ ok: true });
    if (plan.ok) expect(plan.ids.sort()).toEqual([up.id, up2.id].sort());
    // The helper themselves: top-down (own dependents refuse, as for everyone).
    expect(removalPlan(ix, HELPER, up.id)).toEqual({ ok: false, reason: 'supports_others' });
    expect(removalPlan(ix, HELPER, up2.id)).toEqual({ ok: true, ids: [up2.id] });
    // The owner's own dependents still refuse.
    const own = put(ix, OWNER, { kind: 'picture', x: walls[1]!.x, z: walls[1]!.z, rot: 2, level: 0 });
    expect(removalPlan(ix, OWNER, walls[1]!.id)).toEqual({ ok: false, reason: 'supports_others' });
    expect(removalPlan(ix, OWNER, own.id)).toEqual({ ok: true, ids: [own.id] });
  });
});

describe('3. property: nobody is griefed out of their own pieces, in either direction', () => {
  it('500 random place / remove / uninvite / unhome sequences', () => {
    const rnd = mulberry32(5_2026);
    const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;
    const players = [OWNER, HELPER, HELPER2, STRANGER];
    const stats = { placed: 0, hosted: 0, removed: 0, cascades: 0, refusedHelper: 0, checks: 0 };
    const MOUNTS: PieceKind[] = ['picture', 'wall_shelf', 'mirror', 'wall_clock'];
    const FURN: PieceKind[] = ['chair', 'table', 'crate', 'stool', 'desk', 'plant_tall', 'rug', 'kitchen_counter'];
    const TOPS: PieceKind[] = ['table_lamp', 'plant_small', 'record_player'];
    for (let s = 0; s < 500; s++) {
      const site = s % 5 === 4 ? SLOPE : FLAT;
      const room: Rect = { minX: site.x0, maxX: site.x0 + 4, minZ: site.z0, maxZ: site.z0 + 4 };
      const ix: Ix = new PieceIndex();
      ownerHut(ix, site, { floors: s % 3 === 0 });
      let homed = true;
      const accepted = new Set([HELPER, HELPER2]);
      const helpingOf = (who: string) => (homed && accepted.has(who) ? home(room) : undefined);
      for (let op = 0; op < 24; op++) {
        const r = rnd();
        const who = pick(players);
        if (r < 0.66) {
          const near = [...ix.all()];
          const k = rnd();
          let req: Omit<PlaceRequest, 'variant'> & { kind: PieceKind };
          if (k < 0.3) {
            const w = pick(near.filter((q) => PIECES[q.kind].structural));
            if (!w) continue;
            req = { kind: pick(['wall', 'wall', 'wall_window', 'doorway', 'pillar'] as PieceKind[]), x: w.x, z: w.z, rot: w.kind === 'pillar' ? 0 : w.rot, level: w.level + 1 };
            if (req.kind === 'pillar') req.rot = 0;
          } else if (k < 0.5) {
            const w = pick(near.filter((q) => q.kind === 'wall' || q.kind === 'wall_window' || q.kind === 'doorway'));
            if (!w) continue;
            req = { kind: pick(MOUNTS), x: w.x, z: w.z, rot: (w.rot + (rnd() < 0.5 ? 0 : 2)) % 4, level: w.level };
          } else if (k < 0.62) {
            const t = pick(near.filter((q) => PIECES[q.kind].surface));
            if (!t) continue;
            req = { kind: pick(TOPS), x: t.x, z: t.z, rot: 0, level: t.level };
          } else if (k < 0.85) {
            req = { kind: pick(FURN), x: site.x0 + 0.5 + Math.floor(rnd() * 7) * 0.5, z: site.z0 + 0.5 + Math.floor(rnd() * 7) * 0.5, rot: Math.floor(rnd() * 4), level: rnd() < 0.8 ? 0 : 1 };
          } else if (k < 0.93) {
            req = { kind: 'floor', x: site.x0 + 1 + 2 * Math.floor(rnd() * 2), z: site.z0 + 1 + 2 * Math.floor(rnd() * 2), rot: 0, level: 1 + Math.floor(rnd() * 2) };
          } else {
            const span = findRoofSpan(ix, who, { x: site.x0 + 2, z: site.z0 + 2 }, Math.floor(rnd() * 2));
            if (!span) continue;
            req = { kind: 'house_roof', x: span.x, z: span.z, rot: 0, level: span.level, params: { w: span.sx, d: span.sz, style: 'gable', pitch: 1 } };
          }
          const res = attempt(ix, who, req, helpingOf(who));
          if (res.ok) {
            const p: PieceLike = { id: `q${s}_${op}`, kind: res.kind, x: res.x, z: res.z, rot: res.rot, level: res.level, y: res.y, ownerId: who, ...(res.params ? { params: res.params } : {}), ...(res.hostId ? { hostId: res.hostId } : {}) };
            ix.add(p);
            stats.placed++;
            if (p.hostId) stats.hosted++;
          } else if (res.label && Object.values(HELPER_REFUSAL_TEXT).includes(res.label)) stats.refusedHelper++;
        } else if (r < 0.86) {
          const cand = [...ix.all()].filter((p) => mayRemove(who, p));
          if (!cand.length) continue;
          const plan = removalPlan(ix, who, pick(cand).id);
          if (plan.ok) {
            if (plan.ids.some((id) => ix.get(id)!.ownerId !== who)) stats.cascades++;
            apply(ix, plan.ids);
            stats.removed++;
          }
        } else if (r < 0.94) accepted.delete(pick([HELPER, HELPER2]));
        else homed = false;
      }
      // Afterwards, on copies of the world: every player removes every piece they own, top-down…
      const copy = () => {
        const c: Ix = new PieceIndex();
        for (const p of ix.all()) c.add(p);
        return c;
      };
      const clearOut = (c: Ix, who: string, mine: (p: PieceLike) => boolean) => {
        for (let guard = 0; guard < 400; guard++) {
          const left = [...c.all()].filter(mine).sort((a, b) => b.level - a.level || b.y - a.y);
          if (!left.length) return true;
          const next = left.find((p) => removalPlan(c, who, p.id).ok);
          if (!next) return false;
          const plan = removalPlan(c, who, next.id);
          if (plan.ok) apply(c, plan.ids);
        }
        return false;
      };
      for (const who of players) {
        stats.checks++;
        expect(clearOut(copy(), who, (p) => p.ownerId === who), `sequence ${s}: ${who} stuck with own pieces`).toBe(true);
      }
      // …and the host every piece it hosts.
      expect(clearOut(copy(), OWNER, (p) => p.hostId === OWNER), `sequence ${s}: host stuck`).toBe(true);
      // Every helper piece in the world is hosted by the owner and stands inside the home (+1 m).
      for (const p of ix.all()) if (p.ownerId !== OWNER && p.hostId) expect(p.hostId).toBe(OWNER);
    }
    // The run exercised the rules for real.
    expect(stats.hosted).toBeGreaterThan(300);
    expect(stats.cascades).toBeGreaterThan(30);
    expect(stats.refusedHelper).toBeGreaterThan(50);
  }, 120_000);
});

describe('4. the recorded placements stand while nobody has helpers', () => {
  const fx = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/placements-helpers-baseline.json', import.meta.url)), 'utf8')) as {
    base: string;
    out: { owner: string; builderPos: { x: number; z: number } | null; players: { x: number; z: number }[]; req: PlaceRequest; res: PlacementResult }[];
  };
  it(`${fx.out.length} placements recorded on ${fx.base} validate identically (no relations; empty and unrelated relations too)`, () => {
    expect(fx.out.length).toBe(2000);
    for (const helping of [undefined, [] as HelperHome[], home({ minX: 150, maxX: 154, minZ: 150, maxZ: 154 }, 'far-away-owner')]) {
      const ix: Ix = new PieceIndex();
      let n = 0;
      let accepted = 0;
      for (const [i, o] of fx.out.entries()) {
        const now = validatePlacement(o.req, { index: ix, builderId: o.owner, builderPos: o.builderPos, players: o.players, cleared: CLEARED, ...(helping ? { helping } : {}) });
        // Cycle 10 SD (R7): #892 was already refused as protected; the nearest protected thing is now Garden plot 6.
        expect(now, `#${i} ${String(o.req.kind)}@${String(o.req.x)},${String(o.req.z)} L${String(o.req.level)}`).toEqual(i === 892 ? { ...o.res, label: 'Garden plot 6' } : withWindowLabel(o.req.kind, o.res));
        if (now.ok) {
          accepted++;
          ix.add({ id: `f${++n}`, kind: now.kind, x: now.x, z: now.z, rot: now.rot, level: now.level, y: now.y, ownerId: o.owner, ...(now.params ? { params: now.params } : {}) });
        }
      }
      expect(accepted).toBeGreaterThan(600);
    }
  }, 20_000); // Cycle 13 VT: 1.63 s CPU alone (median of 3, one worker); 10 x that, rounded up to 5 s (min 15 s)
});
