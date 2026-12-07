/**
 * Cycle 08w, Brief BL: lights to build, holiday pieces and snowmen — the shared rules.
 *  - kind order: the 57 cycle-07 kinds keep their exact indices (the wire sends kind indices and cycle 07 is
 *    live); the five new kinds come after them, in order (R21: this replaces the two older "the ladder is
 *    last" pins with a strictly stronger one);
 *  - the catalog entries (no `structure` category, mount bands, the snowman's level and collider);
 *  - mount bands against the existing door / window rule (string lights and the lantern on a doorway, the
 *    wreath refused there);
 *  - the seasonal gate in validatePlacement (absent = not enforced; exact refusal codes and texts);
 *  - a snowman is refused wherever a crate is (Town Square, paths, door aprons, spawn, interactables).
 * Cycle 11, Brief SG (R3): the flower bed and the window box appended after the 62 kinds (pinned exactly); the
 * window box under a window (with or without curtains), refused on a plain wall and a doorway.
 */
import { describe, expect, it } from 'vitest';
import {
  CONFIG,
  INTERACTABLES,
  PIECES,
  PIECE_KINDS,
  PieceIndex,
  SPAWN_POINTS,
  BUILDINGS,
  clearableNature,
  doorPosition,
  pieceColliders,
  refusalText,
  seasonalGate,
  validatePlacement,
  type PieceKind,
  type PieceLike,
  type PlaceRequest,
  type PlacementContext,
  type SeasonalGate,
} from '../src/index.js';

/** The kind list as cycle 07 shipped it (0deacf8), index for index. Never edit: append new kinds after it. */
const CYCLE_07_KINDS = [
  'floor', 'wall', 'wall_window', 'doorway', 'half_wall', 'pillar', 'roof_flat', 'roof_slope', 'roof_peak', 'gable',
  'steps', 'fence', 'gate', 'table', 'bench', 'chair', 'lamp', 'planter', 'crate', 'rug', 'sign',
  'house_roof', 'chimney', 'name_board', 'name_hanging', 'name_plaque', 'bed', 'sofa', 'armchair', 'stool', 'desk',
  'dining_table', 'bookshelf', 'dresser', 'kitchen_counter', 'stove', 'sink', 'fireplace', 'bathtub', 'chest',
  'barrel', 'floor_lamp', 'table_lamp', 'plant_tall', 'plant_small', 'wall_shelf', 'picture', 'wall_clock', 'mirror',
  'curtains', 'rug_round', 'shop_counter', 'record_player', 'stairs', 'menu_board', 'menu_aframe', 'ladder',
] as const;
const CYCLE_08W_KINDS = ['string_lights', 'wall_lantern', 'wreath', 'holiday_tree', 'snowman'] as const;
/** Brief SG (cycle 11, R3): appended after the 62 kinds above, in this order. */
const CYCLE_11_KINDS = ['flower_bed', 'window_box'] as const;

/** Open meadow west of the Town Square (scripts/lib/plans2.mjs HOUSE; shared/test/building2.test.ts). */
const ME = 'me';
const ALL = new Set(clearableNature().keys());
let seq = 0;
function ctx(index: PieceIndex, extra: Partial<PlacementContext> = {}): PlacementContext {
  return { index, builderId: ME, builderPos: null, players: [], cleared: ALL, ...extra };
}
function req(kind: string, x: number, z: number, rot = 0, level = 0, variant?: string): PlaceRequest {
  const k = kind as PieceKind;
  return { kind, variant: variant ?? PIECES[k]?.variants[0]!.id ?? 'x', x, z, rot, level };
}
function put(ix: PieceIndex, r: PlaceRequest): PieceLike {
  const v = validatePlacement(r, ctx(ix));
  if (!v.ok) throw new Error(`refused ${v.reason} ${v.label ?? ''} for ${JSON.stringify(r)}`);
  const p: PieceLike = { id: `s${++seq}`, kind: v.kind, x: v.x, z: v.z, rot: v.rot, level: v.level, y: v.y, ownerId: ME };
  ix.add(p);
  return p;
}
const reason = (ix: PieceIndex, r: PlaceRequest, extra: Partial<PlacementContext> = {}) => {
  const v = validatePlacement(r, ctx(ix, extra));
  return v.ok ? 'ok' : v.reason;
};
const text = (ix: PieceIndex, r: PlaceRequest, extra: Partial<PlacementContext> = {}) => {
  const v = validatePlacement(r, ctx(ix, extra));
  return v.ok ? 'ok' : refusalText(v.reason, v.label);
};

const OPEN: SeasonalGate = { festive: true, snowOnGround: true, snowGone: false };

describe('kind order (R21)', () => {
  it('the first 57 kinds are the cycle-07 list exactly, in order (menus, ladder and stairs keep their places)', () => {
    expect(PIECE_KINDS.slice(0, 57)).toEqual([...CYCLE_07_KINDS]);
    expect(CYCLE_07_KINDS.length).toBe(57);
    for (const [i, k] of CYCLE_07_KINDS.entries()) expect(PIECE_KINDS.indexOf(k), k).toBe(i);
    expect(PIECE_KINDS.indexOf('stairs')).toBeLessThan(PIECE_KINDS.indexOf('menu_board'));
    expect(PIECE_KINDS.indexOf('menu_board')).toBeLessThan(PIECE_KINDS.indexOf('menu_aframe'));
    expect(PIECE_KINDS.indexOf('menu_aframe')).toBeLessThan(PIECE_KINDS.indexOf('ladder'));
  });
  it('every cycle-08w kind comes after them, in order; nothing else was added', () => {
    expect(PIECE_KINDS.slice(57, 62)).toEqual([...CYCLE_08W_KINDS]);
    for (const k of CYCLE_08W_KINDS) expect(PIECE_KINDS.indexOf(k)).toBeGreaterThan(PIECE_KINDS.indexOf('ladder'));
  });
  it('Brief SG (R3): the first 62 kinds keep their exact order and indices; the flower bed and the window box come after them', () => {
    const first62 = [...CYCLE_07_KINDS, ...CYCLE_08W_KINDS];
    expect(first62).toHaveLength(62);
    expect(PIECE_KINDS.slice(0, 62)).toEqual(first62);
    for (const [i, k] of first62.entries()) expect(PIECE_KINDS.indexOf(k), k).toBe(i);
    expect(PIECE_KINDS.slice(62)).toEqual(['flower_bed', 'window_box']);
    expect(PIECE_KINDS.indexOf('flower_bed')).toBe(62);
    expect(PIECE_KINDS.indexOf('window_box')).toBe(63);
  });
});

describe('catalog (Brief BL)', () => {
  it('categories: lights and the wreath in Walls & decor, the tree and the snowman in Garden; never structure', () => {
    expect(CYCLE_08W_KINDS.map((k) => PIECES[k].category)).toEqual(['decor', 'decor', 'decor', 'garden', 'garden']);
    for (const k of CYCLE_08W_KINDS) {
      expect(PIECES[k].category).not.toBe('structure');
      expect(PIECES[k].text).toBeUndefined(); // no player-written text: no moderation surface (R25)
      expect(PIECES[k].legacy).toBeUndefined();
    }
  });
  it('seasonal flags: string lights and the lantern all year; wreath and tree festive; snowman snow', () => {
    expect(PIECES.string_lights.seasonal).toBeUndefined();
    expect(PIECES.wall_lantern.seasonal).toBeUndefined();
    expect(PIECES.wreath.seasonal).toBe('festive');
    expect(PIECES.holiday_tree.seasonal).toBe('festive');
    expect(PIECES.snowman.seasonal).toBe('snow');
    // Only the new kinds are seasonal.
    expect(PIECE_KINDS.filter((k) => PIECES[k].seasonal)).toEqual(['wreath', 'holiday_tree', 'snowman']);
  });
  it('mount bands (2.6 m storey), the lantern is a light, the others never join the lamp halos', () => {
    expect(PIECES.string_lights.mount).toEqual({ y0: 2.4, y1: 2.58, depth: 0.08 });
    expect(PIECES.wall_lantern.mount).toEqual({ y0: 2.1, y1: 2.38, depth: 0.3 });
    expect(PIECES.wreath.mount).toEqual({ y0: 1.4, y1: 2.0, depth: 0.1 });
    for (const k of ['string_lights', 'wall_lantern', 'wreath'] as const) {
      expect(PIECES[k].layer).toBe('mount');
      expect(PIECES[k].mount!.y1).toBeLessThanOrEqual(CONFIG.building.storeyHeight);
    }
    expect(PIECES.wall_lantern.light).toBe(true);
    for (const k of ['string_lights', 'wreath', 'holiday_tree', 'snowman'] as const) expect(PIECES[k].light).toBeFalsy();
    expect(PIECES.string_lights.variants.map((v) => v.id)).toEqual(['warm', 'festive', 'amber', 'icy']);
  });
  it('holiday tree: ground or upstairs floor, 0.8 x 0.8 m, 1.6 m, solid, snap 0.5', () => {
    expect(PIECES.holiday_tree).toMatchObject({ w: 0.8, d: 0.8, h: 1.6, solid: true, layer: 'solid', snap: 0.5, minLevel: 0, maxLevel: CONFIG.building.maxLevel - 1 });
  });
  it('snowman: level 0 only, 0.7 x 0.7 m, 1.35 m, solid with one small collider, three looks', () => {
    expect(PIECES.snowman).toMatchObject({ w: 0.7, d: 0.7, h: 1.35, solid: true, layer: 'solid', snap: 0.5, minLevel: 0, maxLevel: 0 });
    expect(PIECES.snowman.colliders).toEqual([{ x: 0, z: 0, hw: 0.3, hd: 0.3 }]);
    const cols = pieceColliders({ id: 'x', kind: 'snowman', x: 4, z: 5, rot: 1, level: 0, y: 0, ownerId: ME });
    expect(cols).toHaveLength(1);
    expect(cols[0]).toMatchObject({ x: 4, z: 5, halfWidth: 0.3, halfDepth: 0.3 });
    expect(PIECES.snowman.variants.map((v) => v.id)).toEqual(['tophat', 'woolly', 'bucket']);
    expect(reason(new PieceIndex(), req('snowman', -18, 1, 0, 1))).toBe('bad_level');
  });
});

describe('mount bands against the door / window rule', () => {
  it('string lights and the lantern hang on a doorway and a window (and share a face); the wreath only on a plain wall', () => {
    const ix = new PieceIndex();
    put(ix, req('wall', -19, -1, 0));
    put(ix, req('wall_window', -17, -1, 0));
    put(ix, req('doorway', -19, 3, 0));
    for (const at of [
      [-19, -1],
      [-17, -1],
      [-19, 3],
    ] as const) {
      expect(reason(ix, req('string_lights', at[0], at[1], 0)), `string lights @${at}`).toBe('ok');
      expect(reason(ix, req('wall_lantern', at[0], at[1], 0)), `lantern @${at}`).toBe('ok');
    }
    expect(reason(ix, req('wreath', -19, -1, 0))).toBe('ok');
    expect(reason(ix, req('wreath', -19, 3, 0))).toBe('mount_blocked'); // a doorway
    expect(reason(ix, req('wreath', -17, -1, 0))).toBe('mount_blocked'); // a window
    // String lights and a lantern on one doorway face: different bands.
    put(ix, req('string_lights', -19, 3, 0));
    expect(reason(ix, req('wall_lantern', -19, 3, 0))).toBe('ok');
    put(ix, req('wall_lantern', -19, 3, 0));
    expect(reason(ix, req('string_lights', -19, 3, 0))).toBe('overlap');
    // Hangs on your wall: no wall, no lights.
    expect(reason(ix, req('string_lights', -15, -1, 0))).toBe('unsupported');
    // The wreath and a picture share a band: one per face.
    put(ix, req('wreath', -19, -1, 2));
    expect(reason(ix, req('picture', -19, -1, 2))).toBe('overlap');
  });
});

describe('Brief SG: the flower bed and the window box', () => {
  it('catalog: both Garden, all year, no text, not legacy; the bed 1 x 2 m on the ground, solid; the box a window-only mount', () => {
    for (const k of CYCLE_11_KINDS) {
      expect(PIECES[k].category).toBe('garden');
      expect(PIECES[k].seasonal).toBeUndefined();
      expect(PIECES[k].text).toBeUndefined();
      expect(PIECES[k].legacy).toBeUndefined();
      expect(PIECES[k].variants.length).toBeGreaterThanOrEqual(3);
      for (const v of PIECES[k].variants) for (const c of ['main', 'trim', 'accent']) expect(v.colors[c], `${k}:${v.id}:${c}`).toMatch(/^#[0-9a-f]{6}$/);
    }
    const bed = PIECES.flower_bed;
    expect([bed.w, bed.d, bed.layer, bed.solid, bed.minLevel, bed.maxLevel]).toEqual([1, 2, 'solid', true, 0, 0]);
    const box = PIECES.window_box;
    expect(box.layer).toBe('mount');
    expect(box.mount?.windowOnly).toBe(true);
    expect(box.d).toBe(box.mount!.depth);
    // Under the sill, and clear of curtains' band (the same-face clash rule never refuses a box under curtains).
    const cur = PIECES.curtains.mount!;
    expect(box.mount!.y1).toBeLessThanOrEqual(cur.y0);
    expect(box.mount!.y0).toBeGreaterThan(0.2);
  });
  it('the window box is refused on a plain wall and a doorway, accepted under a window with or without curtains (either face)', () => {
    const ix = new PieceIndex();
    put(ix, req('wall', -19, -1, 0));
    put(ix, req('wall_window', -17, -1, 0));
    put(ix, req('doorway', -19, 3, 0));
    put(ix, req('wall_window', -21, -1, 0));
    expect(reason(ix, req('window_box', -19, -1, 0))).toBe('mount_blocked'); // a plain wall
    expect(reason(ix, req('window_box', -19, -1, 2))).toBe('mount_blocked');
    expect(reason(ix, req('window_box', -19, 3, 0))).toBe('mount_blocked'); // a doorway
    expect(reason(ix, req('window_box', -19, 3, 2))).toBe('mount_blocked');
    expect(reason(ix, req('window_box', -15, -1, 0))).toBe('unsupported'); // no wall
    // Without curtains, either face.
    expect(reason(ix, req('window_box', -17, -1, 0))).toBe('ok');
    expect(reason(ix, req('window_box', -17, -1, 2))).toBe('ok');
    // With curtains on the same face (and the box placed first, then curtains): never an overlap.
    put(ix, req('curtains', -21, -1, 0));
    expect(reason(ix, req('window_box', -21, -1, 0))).toBe('ok');
    put(ix, req('window_box', -21, -1, 0));
    put(ix, req('window_box', -17, -1, 2));
    expect(reason(ix, req('curtains', -17, -1, 2))).toBe('ok');
    // One box per face.
    expect(reason(ix, req('window_box', -21, -1, 0))).toBe('overlap');
  });
  it('mount_blocked names what the piece needs (QA F2): a window, for the window box and curtains; "a plain wall" only for the rest', () => {
    const ix = new PieceIndex();
    put(ix, req('wall', -19, -1, 0));
    put(ix, req('wall_window', -17, -1, 0));
    put(ix, req('doorway', -19, 3, 0));
    for (const [x, z] of [[-19, -1], [-19, 3]] as const) {
      expect(text(ix, req('window_box', x, z, 0))).toBe('Window box needs a wall with a window');
      expect(text(ix, req('curtains', x, z, 0))).toBe('Curtains need a wall with a window');
    }
    // A picture on a window wall, a plaque at door height: the wall is not plain, so the old advice stands.
    expect(text(ix, req('picture', -17, -1, 0))).toBe('Not on that wall — try a plain wall');
    expect(text(ix, req('name_plaque', -19, 3, 0))).toBe('Not on that wall — try a plain wall');
    expect(refusalText('mount_blocked')).toBe('Not on that wall — try a plain wall');
  });
  it('the flower bed stands where a planter stands (open meadow), and not overlapping a wall', () => {
    const ix = new PieceIndex();
    expect(reason(ix, req('flower_bed', -18, 1, 0))).toBe(reason(ix, req('planter', -18, 1, 0)));
    expect(reason(ix, req('flower_bed', -18, 1, 0))).toBe('ok');
    expect(reason(ix, req('flower_bed', -18, 1, 1))).toBe('ok');
    put(ix, req('wall', -18, 1, 0));
    expect(reason(ix, req('flower_bed', -18, 1, 0))).toBe('overlap');
    expect(reason(ix, req('flower_bed', -18, 1, 0, 1))).not.toBe('ok'); // level 0 only
  });
});

describe('the seasonal gate in validatePlacement', () => {
  const ix = new PieceIndex();
  const site = { x: -18, z: 1 };
  it('absent gate: not enforced (old tests and tools judge exactly as before)', () => {
    expect(reason(ix, req('holiday_tree', site.x, site.z))).toBe('ok');
    expect(reason(ix, req('snowman', site.x, site.z))).toBe('ok');
  });
  it('festive false: wreath and holiday tree refused holiday_only, with their text; lights unaffected', () => {
    const gate = seasonalGate(0.6, false);
    expect(reason(ix, req('holiday_tree', site.x, site.z), { seasonal: gate })).toBe('holiday_only');
    expect(text(ix, req('holiday_tree', site.x, site.z), { seasonal: gate })).toBe('Holiday pieces come out from 1 December to 6 January.');
    const walls = new PieceIndex();
    put(walls, req('wall', -19, -1, 0));
    expect(reason(walls, req('wreath', -19, -1, 0), { seasonal: gate })).toBe('holiday_only');
    expect(reason(walls, req('string_lights', -19, -1, 0), { seasonal: gate })).toBe('ok');
    expect(reason(walls, req('wall_lantern', -19, -1, 0), { seasonal: gate })).toBe('ok');
    expect(reason(ix, req('snowman', site.x, site.z), { seasonal: gate })).toBe('ok'); // snow lies; festive is not its rule
    // The gate runs before any geometry: even on the Town Square the words are the season's.
    expect(reason(ix, req('holiday_tree', 0, 2), { seasonal: gate })).toBe('holiday_only');
  });
  it('snowOnGround false: the snowman refused needs_snow with its text; the holiday pieces unaffected', () => {
    for (const cover of [0, 0.1, CONFIG.weather.snowmanMinCover - 0.001]) {
      const gate = seasonalGate(cover, true);
      expect(gate.snowOnGround).toBe(false);
      expect(reason(ix, req('snowman', site.x, site.z), { seasonal: gate })).toBe('needs_snow');
      expect(text(ix, req('snowman', site.x, site.z), { seasonal: gate })).toBe('A snowman needs snow on the ground.');
      expect(reason(ix, req('holiday_tree', site.x, site.z), { seasonal: gate })).toBe('ok');
    }
    expect(reason(ix, req('snowman', site.x, site.z), { seasonal: seasonalGate(CONFIG.weather.snowmanMinCover, false) })).toBe('ok');
  });
  it('an open gate changes no verdict of any kind (every kind, a few spots, both rotations)', () => {
    const walls = new PieceIndex();
    put(walls, req('wall', -19, -1, 0));
    for (const kind of PIECE_KINDS)
      for (const ix2 of [ix, walls])
        for (const s of [site, { x: -19, z: -1 }, { x: 0, z: 2 }])
          for (const rot of [0, 1]) {
            const r = req(kind, s.x, s.z, rot);
            expect(validatePlacement(r, ctx(ix2, { seasonal: OPEN })), `${kind} ${JSON.stringify(s)}`).toEqual(validatePlacement(r, ctx(ix2)));
          }
  });
  it('refusal texts of the snowman caps (the server checks the caps)', () => {
    expect(refusalText('snowman_cap')).toBe('You have three snowmen already.');
    expect(refusalText('snowman_cap', 'The island has all the snowmen it can hold.')).toBe('The island has all the snowmen it can hold.');
  });
});

describe('a snowman is refused wherever a crate is', () => {
  const ix = new PieceIndex();
  const both = (x: number, z: number) => {
    const s = validatePlacement(req('snowman', x, z), ctx(ix, { seasonal: OPEN }));
    const c = validatePlacement(req('crate', x, z), ctx(ix));
    return { s: s.ok ? 'ok' : `${s.reason}:${s.label ?? ''}`, c: c.ok ? 'ok' : `${c.reason}:${c.label ?? ''}` };
  };
  it('the Town Square, a path, door aprons, spawn points, interactables: the same refusal as a crate', () => {
    const spots: { x: number; z: number; what: string }[] = [
      { x: 0, z: 2, what: 'Town Square centre' },
      { x: 6, z: 7, what: 'Town Square' },
      { x: 3, z: -13.5, what: 'Bell Walk' },
      ...BUILDINGS.slice(0, 6).map((b) => ({ ...doorPosition(b), what: `${b.id} door` })),
      ...SPAWN_POINTS.map((p) => ({ x: p.position.x, z: p.position.z, what: 'spawn' })),
      ...INTERACTABLES.slice(0, 12).map((it) => ({ x: it.position.x, z: it.position.z, what: it.id })),
    ];
    for (const sp of spots) {
      const x = Math.round(sp.x * 2) / 2;
      const z = Math.round(sp.z * 2) / 2;
      const r = both(x, z);
      expect(r.c, `${sp.what}: crate`).not.toBe('ok');
      expect(r.s, `${sp.what}: snowman`).toBe(r.c);
    }
  });
  it('not on top of anyone (player_in_way), and not overlapping a wall, as a crate', () => {
    const walls = new PieceIndex();
    put(walls, req('wall', -19, -1, 0));
    expect(reason(walls, req('snowman', -19, -1), { seasonal: OPEN })).toBe('overlap');
    expect(reason(walls, req('snowman', -18, 1), { seasonal: OPEN, players: [{ x: -18, z: 1.2 }] })).toBe('player_in_way');
    expect(reason(walls, req('crate', -18, 1), { players: [{ x: -18, z: 1.2 }] })).toBe('player_in_way');
  });
});
