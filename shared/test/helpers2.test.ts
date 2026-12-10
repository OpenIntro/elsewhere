/**
 * Help build my home, stage 2 (cycle 06, Brief H2): an accepted helper furnishes the owner's floors in a
 * house on a stone foundation ("propped"). The owner's ground floor tiles under a hosted ground piece are
 * its supports (`supportsOf`, pieces with `hostId` only), `validatePlacement`'s helper branch passes them
 * to `helperMayPlace`, and `removalPlan` already cascades.
 *  1. placement: a helper's bed and rug on the owner's floor in a propped house → ok; on bare slope
 *     → `helper_propped`; a helper roof → still `helper_roof`;
 *  2. removal: the owner removes the tile → the bed cascades; the host removes a hosted bed after
 *     uninvite; a helper's lamp on the helper's own table, removed top-down; the owner resting a piece
 *     on the helper's table → `OWNER_ON_HELPER_TEXT`;
 *  3. a property test of 500 random sequences with floors and helper furniture: afterwards everyone can
 *     remove every piece they own (top-down), the host every piece it hosts, and the home's
 *     qualification never changes because of a helper action;
 *  4. the cycle 05 fixture of 2,000 placements validates identically and `directDependents` answers as
 *     recorded on the base commit before this brief (no relations).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  HELPER_REFUSAL_TEXT,
  OWNER_ON_HELPER_TEXT,
  PIECES,
  PieceIndex,
  checkHouse,
  clearableNature,
  directDependents,
  findRoofSpan,
  helperMayPlace,
  homePropped,
  mayRemove,
  mulberry32,
  pieceTop,
  removalPlan,
  supportsOf,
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

type Ix = PieceIndex<PieceLike>;
type Req = Omit<PlaceRequest, 'variant'> & { kind: PieceKind };
let seq = 0;
function ctx(ix: Ix, builderId: string, helping?: readonly HelperHome[]) {
  return { index: ix, builderId, builderPos: null, players: [], cleared: CLEARED, ...(helping ? { helping } : {}) };
}
const attempt = (ix: Ix, who: string, r: Req, helping?: readonly HelperHome[]): PlacementResult => validatePlacement({ ...r, variant: v(r.kind) }, ctx(ix, who, helping));
const asPiece = (id: string, who: string, res: Extract<PlacementResult, { ok: true }>): PieceLike => ({ id, kind: res.kind, x: res.x, z: res.z, rot: res.rot, level: res.level, y: res.y, ownerId: who, ...(res.params ? { params: res.params } : {}), ...(res.hostId ? { hostId: res.hostId } : {}) });
function put(ix: Ix, who: string, r: Req, helping?: readonly HelperHome[], keep?: PlacementResult[]): PieceLike {
  const res = attempt(ix, who, r, helping);
  if (!res.ok) throw new Error(`${who} ${r.kind}@${String(r.x)},${String(r.z)} L${String(r.level)}: ${res.reason} ${res.label ?? ''}`);
  keep?.push(res);
  return addPlaced(ix, who, res);
}
function addPlaced(ix: Ix, who: string, res: Extract<PlacementResult, { ok: true }>): PieceLike {
  const p = asPiece(`h${++seq}`, who, res);
  ix.add(p);
  return p;
}
const apply = (ix: Ix, ids: readonly string[]) => ids.forEach((id) => ix.remove(id));

/** A 4 x 4 hut's wall lines x0..x0+4, z0..z0+4: 8 walls (doorway on the z0+4 side). */
function hutWalls(x0: number, z0: number): Req[] {
  return [
    { kind: 'wall', x: x0 + 1, z: z0, rot: 0, level: 0 },
    { kind: 'wall', x: x0 + 3, z: z0, rot: 0, level: 0 },
    { kind: 'wall', x: x0, z: z0 + 1, rot: 1, level: 0 },
    { kind: 'wall', x: x0, z: z0 + 3, rot: 1, level: 0 },
    { kind: 'wall', x: x0 + 4, z: z0 + 1, rot: 1, level: 0 },
    { kind: 'wall', x: x0 + 4, z: z0 + 3, rot: 1, level: 0 },
    { kind: 'doorway', x: x0 + 1, z: z0 + 4, rot: 0, level: 0 },
    { kind: 'wall_window', x: x0 + 3, z: z0 + 4, rot: 0, level: 0 },
  ];
}
/** The stage 1 sloped site: the hut stands on a stone foundation. */
const SLOPE = { x0: -54, z0: 2 };
/** The stage 1 flat site (no foundation). */
const FLAT = { x0: -25, z0: 17 };
const TILES: [number, number][] = [
  [1, 1],
  [3, 1],
  [1, 3],
  [3, 3],
];
type Site = { x0: number; z0: number };
const roomOf = (s: Site): Rect => ({ minX: s.x0, maxX: s.x0 + 4, minZ: s.z0, maxZ: s.z0 + 4 });
const home = (room: Rect, ownerId = OWNER): HelperHome[] => [{ ownerId, room }];

/**
 * Cycle 13 (Brief VT): on an empty index the owner's house is always the same requests in the same order (the
 * property test builds it 500 times, from at most 32 site and tile sets), so their validatePlacement verdicts are
 * kept per site and tiles; a rebuild adds the same pieces in the same order, with fresh ids, exactly as `put` does
 * after them. checkHouse still runs on every house.
 */
const houseVerdicts = new Map<string, Extract<PlacementResult, { ok: true }>[]>();
/** The owner's roofed hut with (some of) its four ground floor tiles. */
function ownerHouse(ix: Ix, site: Site = SLOPE, tiles: readonly [number, number][] = TILES) {
  const key = JSON.stringify([site.x0, site.z0, tiles]);
  const empty = ix.size === 0;
  const tape = empty ? houseVerdicts.get(key) : undefined;
  const kept: PlacementResult[] = [];
  let n = 0;
  const own = (r: Req) => (tape ? addPlaced(ix, OWNER, tape[n++]!) : put(ix, OWNER, r, undefined, kept));
  const walls = hutWalls(site.x0, site.z0).map((w) => own(w));
  const floors = tiles.map(([dx, dz]) => own({ kind: 'floor', x: site.x0 + dx, z: site.z0 + dz, rot: 0, level: 0 }));
  const roof = own({ kind: 'house_roof', x: site.x0 + 2, z: site.z0 + 2, rot: 0, level: 1, params: { w: 4, d: 4, style: 'gable', pitch: 1 } });
  if (empty && !tape) houseVerdicts.set(key, kept as Extract<PlacementResult, { ok: true }>[]);
  const door = walls[6]!;
  const house = checkHouse(ix.ownedBy(OWNER), door.id);
  if (!house.ok) throw new Error(`not a house: ${house.reason}`);
  return { walls, floors, roof, door, room: house.house.rect };
}
const tileAt = (floors: readonly PieceLike[], x: number, z: number) => floors.find((f) => Math.abs(f.x - x) < 1 && Math.abs(f.z - z) < 1)!;

/** In the SLOPE hut: a bed centred on the north-west tile (spanning two tiles), a rug on the east tiles. */
const BED = (s: Site = SLOPE): Req => ({ kind: 'bed', x: s.x0 + 1, z: s.z0 + 1.5, rot: 0, level: 0 });
const RUG = (s: Site = SLOPE): Req => ({ kind: 'rug', x: s.x0 + 3, z: s.z0 + 2.5, rot: 0, level: 0 });

describe('1. placement in a propped house', () => {
  it('a helper’s bed and rug on the owner’s floor → ok (hosted, standing on the boards); the floor tiles are their supports', () => {
    const ix: Ix = new PieceIndex();
    const { floors, room } = ownerHouse(ix);
    expect(homePropped(ix, home(room)[0]!)).toBe(true);
    const bed = attempt(ix, HELPER, BED(), home(room));
    expect(bed).toMatchObject({ ok: true, kind: 'bed', level: 0, hostId: OWNER });
    const nw = tileAt(floors, SLOPE.x0 + 1, SLOPE.z0 + 1);
    if (bed.ok) expect(bed.y).toBeCloseTo(pieceTop(nw), 2);
    const bp = put(ix, HELPER, BED(), home(room));
    // Its supports: the two west tiles it spans (the centre tile among them).
    expect(supportsOf(ix, bp).map((s) => s.id).sort()).toEqual([nw.id, tileAt(floors, SLOPE.x0 + 1, SLOPE.z0 + 3).id].sort());
    const rug = put(ix, HELPER, RUG(), home(room));
    expect(rug).toMatchObject({ hostId: OWNER, kind: 'rug' });
    expect(supportsOf(ix, rug).length).toBeGreaterThan(0);
    // A second helper too; and a table-top thing straight on the boards.
    expect(attempt(ix, HELPER2, { kind: 'chair', x: SLOPE.x0 + 3, z: SLOPE.z0 + 1, rot: 0, level: 0 }, home(room))).toMatchObject({ ok: true, hostId: OWNER });
    expect(attempt(ix, HELPER, { kind: 'table_lamp', x: SLOPE.x0 + 3.5, z: SLOPE.z0 + 1.5, rot: 0, level: 0 }, home(room))).toMatchObject({ ok: true, hostId: OWNER });
    // Without hostId the same piece has no supports (nothing changes for anyone else's pieces).
    const { hostId: _h, ...plain } = bp;
    expect(supportsOf(ix, plain)).toEqual([]);
  });

  it('on bare slope in that house → helper_propped (a missing tile, half over a hole, or centred on a tile seam)', () => {
    const ix: Ix = new PieceIndex();
    // Three tiles: the south-east one is missing.
    const { room } = ownerHouse(ix, SLOPE, TILES.slice(0, 3));
    const refused = { ok: false, reason: 'unsupported', label: HELPER_REFUSAL_TEXT.helper_propped };
    expect(attempt(ix, HELPER, { kind: 'chair', x: SLOPE.x0 + 3, z: SLOPE.z0 + 3, rot: 0, level: 0 }, home(room))).toEqual(refused);
    expect(attempt(ix, HELPER, { kind: 'table_lamp', x: SLOPE.x0 + 3, z: SLOPE.z0 + 3, rot: 0, level: 0 }, home(room))).toEqual(refused);
    // Centred on a floor tile but half over the hole.
    expect(attempt(ix, HELPER, { kind: 'bed', x: SLOPE.x0 + 3, z: SLOPE.z0 + 1.5, rot: 0, level: 0 }, home(room))).toEqual(refused);
    expect(attempt(ix, HELPER, { kind: 'rug', x: SLOPE.x0 + 3, z: SLOPE.z0 + 1.5, rot: 1, level: 0 }, home(room))).toEqual(refused);
    // Centred on the seam of two tiles: on no single tile.
    expect(attempt(ix, HELPER, { kind: 'chair', x: SLOPE.x0 + 2, z: SLOPE.z0 + 1, rot: 0, level: 0 }, home(room))).toEqual(refused);
    // The owner answers as before (no helper rule).
    expect(attempt(ix, OWNER, { kind: 'chair', x: SLOPE.x0 + 2, z: SLOPE.z0 + 1, rot: 0, level: 0 })).toMatchObject({ ok: true });
    expect('hostId' in attempt(ix, OWNER, { kind: 'chair', x: SLOPE.x0 + 1, z: SLOPE.z0 + 1, rot: 0, level: 0 })).toBe(false);
  });

  it('a helper roof → still helper_roof; ground walls / half walls / floors → helper_ground, also on the owner’s floor', () => {
    const ix: Ix = new PieceIndex();
    const { room } = ownerHouse(ix);
    for (const r of [
      { kind: 'roof_flat', x: SLOPE.x0 + 1, z: SLOPE.z0 + 1, rot: 0, level: 1 },
      { kind: 'chimney', x: SLOPE.x0 + 1, z: SLOPE.z0 + 1, rot: 0, level: 1 },
      { kind: 'house_roof', x: SLOPE.x0 + 2, z: SLOPE.z0 + 2, rot: 0, level: 1, params: { w: 4, d: 4, style: 'gable', pitch: 1 } },
    ] as Req[]) {
      expect(attempt(ix, HELPER, r, home(room)), r.kind).toEqual({ ok: false, reason: 'unsupported', label: HELPER_REFUSAL_TEXT.helper_roof });
    }
    expect(attempt(ix, HELPER, { kind: 'half_wall', x: SLOPE.x0 + 2, z: SLOPE.z0 + 1, rot: 1, level: 0 }, home(room))).toMatchObject({ ok: false, label: HELPER_REFUSAL_TEXT.helper_ground });
    // The pure rule: floor supports never let ground structure through.
    const rel = { helperId: HELPER, ownerId: OWNER };
    const tile = { ownerId: OWNER, kind: 'floor' as PieceKind, level: 0 };
    expect(helperMayPlace('half_wall', [tile], rel, true)).toBe('helper_ground');
    expect(helperMayPlace('bed', [tile], rel, true)).toBeNull();
    expect(helperMayPlace('bed', [{ ...tile, ownerId: STRANGER }], rel, true)).toBe('helper_propped');
    expect(helperMayPlace('bed', [], rel, true)).toBe('helper_propped');
    expect(helperMayPlace('house_roof', [tile], rel, true)).toBe('helper_roof');
  });

  it('outside the home, or not a helper: no hosted piece on the owner’s floor', () => {
    const ix: Ix = new PieceIndex();
    const { room } = ownerHouse(ix);
    const r = attempt(ix, STRANGER, BED());
    expect(r.ok && r.hostId).toBeFalsy();
    expect(attempt(ix, STRANGER, BED(), home({ minX: 100, maxX: 104, minZ: 100, maxZ: 104 }, 'zed'))).toEqual(r);
    expect(attempt(ix, HELPER, BED(), home(room))).toMatchObject({ ok: true, hostId: OWNER });
  });
});

describe('2. removal', () => {
  it('the owner removes the floor tile → the bed cascades (also the helper’s lamp on the boards)', () => {
    const ix: Ix = new PieceIndex();
    const { floors, room } = ownerHouse(ix);
    const bed = put(ix, HELPER, BED(), home(room));
    const ne = tileAt(floors, SLOPE.x0 + 3, SLOPE.z0 + 1);
    const lamp = put(ix, HELPER2, { kind: 'table_lamp', x: SLOPE.x0 + 3.5, z: SLOPE.z0 + 1.5, rot: 0, level: 0 }, home(room));
    const nw = tileAt(floors, SLOPE.x0 + 1, SLOPE.z0 + 1);
    expect(directDependents(ix, nw.id).map((q) => q.id)).toEqual([bed.id]);
    expect(removalPlan(ix, HELPER, nw.id)).toEqual({ ok: false, reason: 'not_owner' });
    const plan = removalPlan(ix, OWNER, nw.id);
    expect(plan).toMatchObject({ ok: true });
    if (plan.ok) expect(plan.ids.sort()).toEqual([nw.id, bed.id].sort());
    expect(removalPlan(ix, OWNER, ne.id)).toEqual({ ok: true, ids: [ne.id, lamp.id] });
    // The owner's own furniture on a tile still refuses the tile (top-down, as before).
    put(ix, OWNER, { kind: 'chair', x: SLOPE.x0 + 1, z: SLOPE.z0 + 3, rot: 0, level: 0 });
    expect(removalPlan(ix, OWNER, tileAt(floors, SLOPE.x0 + 1, SLOPE.z0 + 3).id)).toEqual({ ok: false, reason: 'supports_others' });
  });

  it('the host removes a hosted bed after uninvite (and after the helper left); nobody else can', () => {
    const ix: Ix = new PieceIndex();
    const { room } = ownerHouse(ix);
    const bed = put(ix, HELPER, BED(), home(room));
    const rug = put(ix, HELPER, RUG(), home(room));
    // Uninvited: the relation is gone (removalPlan never reads it).
    expect(removalPlan(ix, STRANGER, bed.id)).toEqual({ ok: false, reason: 'not_owner' });
    expect(removalPlan(ix, HELPER2, bed.id)).toEqual({ ok: false, reason: 'not_owner' });
    expect(removalPlan(ix, OWNER, bed.id)).toEqual({ ok: true, ids: [bed.id] });
    expect(removalPlan(ix, OWNER, rug.id)).toEqual({ ok: true, ids: [rug.id] });
    expect(removalPlan(ix, HELPER, rug.id)).toEqual({ ok: true, ids: [rug.id] });
  });

  it('a helper’s lamp on the helper’s own table → ok, removed top-down; the owner resting a piece on the helper’s table → refused', () => {
    const ix: Ix = new PieceIndex();
    const { floors, room } = ownerHouse(ix);
    const table = put(ix, HELPER, { kind: 'table', x: SLOPE.x0 + 1, z: SLOPE.z0 + 1.5, rot: 0, level: 0 }, home(room));
    expect(table.hostId).toBe(OWNER);
    const lamp = put(ix, HELPER, { kind: 'table_lamp', x: table.x, z: table.z, rot: 0, level: 0 }, home(room));
    expect(lamp).toMatchObject({ hostId: OWNER });
    expect(lamp.y).toBeCloseTo(table.y + PIECES.table.h, 2);
    // The lamp rests on the table, never on the boards below it.
    expect(supportsOf(ix, lamp).map((s) => s.id)).toEqual([table.id]);
    expect(removalPlan(ix, HELPER, table.id)).toEqual({ ok: false, reason: 'supports_others' });
    expect(removalPlan(ix, HELPER, lamp.id)).toEqual({ ok: true, ids: [lamp.id] });
    apply(ix, [lamp.id]);
    // The owner may not rest anything on the helper's table.
    expect(attempt(ix, OWNER, { kind: 'plant_small', x: table.x, z: table.z, rot: 0, level: 0 })).toEqual({ ok: false, reason: 'not_your_support', label: OWNER_ON_HELPER_TEXT });
    // Another helper neither.
    expect(attempt(ix, HELPER2, { kind: 'plant_small', x: table.x, z: table.z, rot: 0, level: 0 }, home(room))).toMatchObject({ ok: false, label: HELPER_REFUSAL_TEXT.helper_support });
    expect(removalPlan(ix, HELPER, table.id)).toEqual({ ok: true, ids: [table.id] });
    // The owner removing the tile takes table and lamp together.
    const lamp2 = put(ix, HELPER, { kind: 'table_lamp', x: table.x, z: table.z, rot: 0, level: 0 }, home(room));
    const plan = removalPlan(ix, OWNER, tileAt(floors, SLOPE.x0 + 1, SLOPE.z0 + 1).id);
    expect(plan.ok && plan.ids.sort()).toEqual([tileAt(floors, SLOPE.x0 + 1, SLOPE.z0 + 1).id, table.id, lamp2.id].sort());
  });
});

describe('3. property: nobody is griefed, and a helper never changes the home', () => {
  it('500 random sequences with floors and helper furniture', () => {
    const rnd = mulberry32(6_2026);
    const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;
    const players = [OWNER, HELPER, HELPER2, STRANGER];
    const helpers = [HELPER, HELPER2];
    const stats = { placed: 0, hostedOnFloor: 0, removed: 0, floorCascades: 0, refusedHelper: 0, helperActions: 0, homeChecks: 0 };
    const MOUNTS: PieceKind[] = ['picture', 'wall_shelf', 'mirror'];
    const FURN: PieceKind[] = ['bed', 'rug', 'rug_round', 'chair', 'table', 'crate', 'stool', 'desk', 'plant_tall', 'kitchen_counter'];
    const TOPS: PieceKind[] = ['table_lamp', 'plant_small', 'record_player'];
    for (let s = 0; s < 500; s++) {
      const site = s % 5 === 4 ? FLAT : SLOPE;
      const ix: Ix = new PieceIndex();
      const tiles = TILES.filter(() => rnd() < 0.85);
      const { door, room } = ownerHouse(ix, site, tiles.length ? tiles : TILES);
      const homeOk = () => {
        const h = checkHouse(ix.ownedBy(OWNER), door.id);
        return h.ok ? JSON.stringify(h.house.rect) : h.reason;
      };
      // Cycle 13 (Brief VT): homeOk() of the index as it stands, when already computed since its last change
      // (the previous helper's check); every add or removal below forgets it.
      let homeNow: string | null = null;
      const accepted = new Set(helpers);
      const helpingOf = (who: string) => (accepted.has(who) ? home(room) : undefined);
      for (let op = 0; op < 28; op++) {
        const r = rnd();
        const who = rnd() < 0.55 ? pick(helpers) : pick(players);
        const isHelper = helpers.includes(who);
        const before = isHelper ? (homeNow ?? homeOk()) : '';
        if (r < 0.66) {
          const near = [...ix.all()];
          const k = rnd();
          let req: Req;
          if (k < 0.12) {
            const w = pick(near.filter((q) => q.kind === 'wall' || q.kind === 'wall_window' || q.kind === 'doorway'));
            if (!w) continue;
            req = { kind: pick(MOUNTS), x: w.x, z: w.z, rot: (w.rot + (rnd() < 0.5 ? 0 : 2)) % 4, level: w.level };
          } else if (k < 0.3) {
            const t = pick(near.filter((q) => PIECES[q.kind].surface));
            if (!t) continue;
            req = { kind: pick(TOPS), x: t.x, z: t.z, rot: 0, level: t.level };
          } else if (k < 0.85) {
            req = { kind: pick(FURN), x: site.x0 + 0.5 + Math.floor(rnd() * 7) * 0.5, z: site.z0 + 0.5 + Math.floor(rnd() * 7) * 0.5, rot: Math.floor(rnd() * 4), level: 0 };
            if (rnd() < 0.15) req = { ...req, kind: pick(TOPS) };
          } else if (k < 0.95) {
            // The owner (or anyone) lays a ground floor tile back.
            const [dx, dz] = pick(TILES);
            req = { kind: 'floor', x: site.x0 + dx, z: site.z0 + dz, rot: 0, level: 0 };
          } else {
            const span = findRoofSpan(ix, who, { x: site.x0 + 2, z: site.z0 + 2 }, 0);
            if (!span) continue;
            req = { kind: 'house_roof', x: span.x, z: span.z, rot: 0, level: span.level, params: { w: span.sx, d: span.sz, style: 'gable', pitch: 1 } };
          }
          const res = attempt(ix, who, req, helpingOf(who));
          if (res.ok) {
            const p = asPiece(`q${s}_${op}`, who, res);
            ix.add(p);
            homeNow = null;
            stats.placed++;
            if (p.hostId && p.level === 0 && supportsOf(ix, p).some((q) => q.kind === 'floor')) stats.hostedOnFloor++;
          } else if (res.label && Object.values(HELPER_REFUSAL_TEXT).includes(res.label)) stats.refusedHelper++;
        } else if (r < 0.9) {
          const cand = [...ix.all()].filter((p) => mayRemove(who, p));
          if (!cand.length) continue;
          const target = rnd() < 0.5 && who === OWNER ? (cand.find((p) => p.kind === 'floor' && p.level === 0) ?? pick(cand)) : pick(cand);
          const plan = removalPlan(ix, who, target.id);
          if (plan.ok) {
            if (target.kind === 'floor' && plan.ids.some((id) => ix.get(id)!.hostId)) stats.floorCascades++;
            apply(ix, plan.ids);
            homeNow = null;
            stats.removed++;
          }
        } else if (r < 0.96) accepted.delete(pick(helpers));
        else accepted.add(pick(helpers));
        if (isHelper) {
          stats.helperActions++;
          stats.homeChecks++;
          homeNow = homeOk();
          expect(homeNow, `sequence ${s} op ${op}: ${who} changed the home`).toBe(before);
        }
      }
      // Every hosted piece is hosted by the owner.
      for (const p of ix.all()) if (p.hostId) expect(p.hostId).toBe(OWNER);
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
      for (const who of players) expect(clearOut(copy(), who, (p) => p.ownerId === who), `sequence ${s}: ${who} stuck with own pieces`).toBe(true);
      expect(clearOut(copy(), OWNER, (p) => p.hostId === OWNER), `sequence ${s}: host stuck`).toBe(true);
      // Each helper, alone, removing everything it owns never touches the home.
      for (const hp of helpers) {
        const c = copy();
        const h0 = checkHouse(c.ownedBy(OWNER), door.id).ok;
        clearOut(c, hp, (p) => p.ownerId === hp);
        expect(checkHouse(c.ownedBy(OWNER), door.id).ok).toBe(h0);
      }
    }
    // The run exercised the new rule for real.
    expect(stats.hostedOnFloor).toBeGreaterThan(300);
    expect(stats.floorCascades).toBeGreaterThan(30);
    expect(stats.refusedHelper).toBeGreaterThan(50);
    expect(stats.homeChecks).toBeGreaterThan(5000);
  }, 180_000);
});

describe('4. nothing changes while nobody has helpers', () => {
  const fx = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/placements-helpers-baseline.json', import.meta.url)), 'utf8')) as {
    out: { owner: string; builderPos: { x: number; z: number } | null; players: { x: number; z: number }[]; req: PlaceRequest; res: PlacementResult }[];
  };
  const deps = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/dependents-h2-baseline.json', import.meta.url)), 'utf8')) as {
    base: string;
    checkpoints: { after: number; deps: Record<string, string[]> }[];
  };
  it(`the cycle 05 fixture of ${fx.out.length} placements validates identically, and directDependents answers as recorded on ${deps.base}`, () => {
    expect(fx.out.length).toBe(2000);
    expect(deps.checkpoints.length).toBe(4);
    const ix: Ix = new PieceIndex();
    let n = 0;
    let withDeps = 0;
    for (const [i, o] of fx.out.entries()) {
      const now = validatePlacement(o.req, { index: ix, builderId: o.owner, builderPos: o.builderPos, players: o.players, cleared: CLEARED });
      // Cycle 10 SD (R7): #892 was already refused as protected; the nearest protected thing is now Garden plot 6.
      // Cycle 11 SG-2 (QA F2, message only): a window-only mount's `mount_blocked` now names what it needs.
      expect(now, `#${i}`).toEqual(i === 892 ? { ...o.res, label: 'Garden plot 6' } : withWindowLabel(o.req.kind, o.res));
      if (now.ok) ix.add({ id: `f${++n}`, kind: now.kind, x: now.x, z: now.z, rot: now.rot, level: now.level, y: now.y, ownerId: o.owner, ...(now.params ? { params: now.params } : {}) });
      const cp = deps.checkpoints.find((c) => c.after === i + 1);
      if (!cp) continue;
      const got: Record<string, string[]> = {};
      for (const p of ix.all()) got[p.id] = directDependents(ix, p.id).map((q) => q.id).sort();
      expect(got, `after ${cp.after}`).toEqual(cp.deps);
      withDeps += Object.values(got).filter((d) => d.length).length;
    }
    expect(withDeps).toBeGreaterThan(100);
  }, 60_000);
});
