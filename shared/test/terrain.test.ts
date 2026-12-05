/**
 * Building on slopes: ground-storey house pieces stand level on a stone
 * foundation (shared `foundationBase`). Before, any piece with more than
 * CONFIG.building.maxSlope (0.5 m) of rise under it was refused ("The ground
 * is too steep here") — 27.6 % of the buildable land in 2 m cells.
 *
 *  - flat ground: the answers recorded before the change (fixtures) stand —
 *    same accepted / refused for every placement; heights only move to share
 *    one level, by no more than the ground's own unevenness;
 *  - gentle, steep, across the slope, too steep, ground higher than the house;
 *  - the pieces of one house share one level whatever order they go in;
 *  - a propped hut: its roof (roof tool), it counts as a home, its room is
 *    found for the cut-away, its door gets stairs, people stand on its floor.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CONFIG,
  FOUNDATION_KINDS,
  PIECES,
  PieceIndex,
  NATURE_MARGINS,
  buildableAt,
  buildableAtWith,
  checkHouse,
  clearableNature,
  doorStairsOf,
  enclosureAt,
  fitRoof,
  footprintOf,
  footprintSamples,
  foundationBase,
  foundationOf,
  groundRange,
  isOnIsland,
  isOnLand,
  refusalText,
  roofSpanAt,
  terrainHeight,
  validatePlacement,
  walkSurfaceAt,
  WORLD_BOUNDS,
  type PieceLike,
  type PlaceRequest,
} from '../src/index.js';

const ME = 'me';
const CLEARED = new Set(clearableNature().keys());
const v = (k: string) => PIECES[k as keyof typeof PIECES].variants[0]!.id;
let seq = 0;
const ctx = (index: PieceIndex, builderId = ME) => ({ index, builderId, builderPos: null, players: [], cleared: CLEARED });
function place(ix: PieceIndex, r: Omit<PlaceRequest, 'variant'>, owner = ME, text?: string) {
  const res = validatePlacement({ ...r, variant: v(r.kind as string) }, ctx(ix, owner));
  if (res.ok) ix.add({ id: `t${++seq}`, kind: res.kind, x: res.x, z: res.z, rot: res.rot, level: res.level, y: res.y, ownerId: owner, ...(res.params ? { params: res.params } : {}), ...(text ? { text } : {}) } as PieceLike);
  return res;
}
/** A 4x4 hut around (cx, cz): 4 floors, north wall, south doorway + window, west + east walls. */
function hut(cx: number, cz: number) {
  const floors = [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ].map(([x, z]) => ({ kind: 'floor', x: cx + x!, z: cz + z!, rot: 0, level: 0 }));
  const walls = [
    ...[-1, 1].map((x) => ({ kind: 'wall', x: cx + x, z: cz - 2, rot: 0, level: 0 })),
    ...[-1, 1].map((x) => ({ kind: x < 0 ? 'doorway' : 'wall_window', x: cx + x, z: cz + 2, rot: 0, level: 0 })),
    ...[-1, 1].map((z) => ({ kind: 'wall', x: cx - 2, z: cz + z, rot: 1, level: 0 })),
    ...[-1, 1].map((z) => ({ kind: 'wall', x: cx + 2, z: cz + z, rot: 1, level: 0 })),
  ];
  return { floors, walls };
}
/** A sloped hut site (found by scanning the island: 0.87 m of rise across the hut, open land). */
const SLOPE = { x: -52, z: 4 };
const SLOPE2 = { x: -49, z: 7 };

describe('flat ground: the answers recorded before props stand', () => {
  const fx = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/placements-before-props.json', import.meta.url)), 'utf8')) as {
    out: { site: string; req: PlaceRequest & { kind: string }; res: { ok: boolean; reason?: string; y?: number } }[];
  };
  it(`flat huts (${fx.out.filter((o) => o.site.startsWith('flat')).length} placements on the flattest sites): same accepted / refused; heights within the ground's unevenness`, () => {
    const bySite = new Map<string, typeof fx.out>();
    for (const o of fx.out.filter((o) => o.site.startsWith('flat'))) bySite.set(o.site, [...(bySite.get(o.site) ?? []), o]);
    expect(bySite.size).toBeGreaterThanOrEqual(3);
    for (const [site, list] of bySite) {
      const rise = Number(site.split('rise ')[1]);
      const ix = new PieceIndex();
      const ys = new Set<number>();
      for (const o of list) {
        const now = place(ix, o.req);
        expect(now.ok, `${site} ${o.req.kind}@${o.req.x},${o.req.z}`).toBe(o.res.ok);
        if (!now.ok) expect(now.reason).toBe(o.res.reason);
        else {
          expect(Math.abs(now.y - o.res.y!), `${site} ${o.req.kind} y ${now.y} vs ${o.res.y}`).toBeLessThanOrEqual(rise + 0.01);
          if (FOUNDATION_KINDS.has(now.kind)) ys.add(now.y);
        }
      }
      // …and the house now shares one level.
      expect([...ys].length, site).toBe(1);
    }
  });
  it(`lone non-house pieces (${fx.out.filter((o) => o.site === 'lone').length}: benches, lamps, crates, fences…) answer exactly as before, anywhere`, () => {
    const released: string[] = [];
    const onNewLand: string[] = [];
    for (const o of fx.out.filter((o) => o.site === 'lone')) {
      const now = validatePlacement(o.req, ctx(new PieceIndex()));
      const what = `${o.req.kind}@${o.req.x},${o.req.z}`;
      const recordedLabel = (o.res as { label?: string }).label;
      if (!o.res.ok && o.res.reason === 'out_of_bounds' && now.ok) {
        // Cycle 05 (Cove Meadow) added land: an off-island refusal recorded then may now be allowed, but
        // only where the piece stands off the old island's 0.5 m margin and wholly on the new land.
        const at = footprintSamples(footprintOf({ kind: o.req.kind as PieceLike['kind'], x: o.req.x as number, z: o.req.z as number, rot: o.req.rot as number }));
        expect(at.some((q) => !isOnIsland(q.x, q.z, 0.5)) && at.every((q) => isOnLand(q.x, q.z, 0.5)), what).toBe(true);
        onNewLand.push(what);
        continue;
      }
      if (!o.res.ok && o.res.reason === 'protected' && (now.ok || (now.reason === 'protected' && now.label !== recordedLabel))) {
        // Cycle 04 (more room to build) shrank some margins: a refusal recorded then may now be allowed
        // (or refused by the next protected thing along), but only where the pre-cycle-04 margins
        // (NATURE_MARGINS) still refuse it, with the recorded label.
        const old = footprintSamples(footprintOf({ kind: o.req.kind as PieceLike['kind'], x: o.req.x as number, z: o.req.z as number, rot: o.req.rot as number })).map((s) => buildableAtWith(s, NATURE_MARGINS));
        expect(old.some((b) => b.code === 'protected' && b.label === recordedLabel), what).toBe(true);
        if (now.ok) released.push(what);
        continue;
      }
      expect(now, what).toEqual(o.res);
    }
    // Only a handful of the 120 move (pieces right at a path verge or a small thing).
    expect(released.length, released.join(' ')).toBeLessThanOrEqual(6);
    // The one recorded spot out at sea that Cove Meadow now covers.
    expect(onNewLand.sort()).toEqual(['fence@-32,50']);
  });
});

describe('placing on slopes', () => {
  it('a gentle slope: the piece stands level at the highest ground nearby, propped above the lowest', () => {
    const ix = new PieceIndex();
    const r = place(ix, { kind: 'floor', x: SLOPE.x - 1, z: SLOPE.z - 1, rot: 0, level: 0 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const g = groundRange(footprintOf({ kind: 'floor', x: r.x, z: r.z, rot: 0 }));
    expect(r.y).toBeGreaterThanOrEqual(g.max - 1e-6);
    const f = foundationOf({ ...r, level: 0 });
    expect(f.height).toBeGreaterThan(0.2);
    expect(f.height).toBeLessThanOrEqual(CONFIG.building.prop.maxProp + 1e-6);
  });
  it('steep (refused before, 0.5 m+ under one piece) is now built; too steep says how high it would be', () => {
    let steep: { x: number; z: number; rise: number } | null = null;
    let tooSteep: { x: number; z: number } | null = null;
    for (let x = Math.ceil(WORLD_BOUNDS.minX) + 2; x < WORLD_BOUNDS.maxX - 2 && (!steep || !tooSteep); x += 2)
      for (let z = Math.ceil(WORLD_BOUNDS.minZ) + 2; z < WORLD_BOUNDS.maxZ - 2 && (!steep || !tooSteep); z += 2) {
        const fp = footprintOf({ kind: 'floor', x, z, rot: 0 });
        let ok = true;
        for (let a = fp.minX; a <= fp.maxX; a += 0.5) for (let b = fp.minZ; b <= fp.maxZ; b += 0.5) if (buildableAt({ x: a, z: b }).code !== 'ok') ok = false;
        if (!ok) continue;
        const g = groundRange(fp);
        const rise = g.max - g.min;
        const r = validatePlacement({ kind: 'floor', variant: v('floor'), x, z, rot: 0, level: 0 }, ctx(new PieceIndex()));
        if (!steep && rise > 0.7 && rise < 1.2 && r.ok) steep = { x, z, rise };
        if (!tooSteep && rise > CONFIG.building.prop.maxProp + 0.1 && !r.ok && r.reason === 'too_steep') tooSteep = { x, z };
      }
    expect(steep, 'a 0.7–1.2 m slope under one floor tile').not.toBeNull();
    expect(tooSteep, 'a slope beyond the prop limit').not.toBeNull();
    const r = validatePlacement({ kind: 'floor', variant: v('floor'), x: tooSteep!.x, z: tooSteep!.z, rot: 0, level: 0 }, ctx(new PieceIndex()));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(refusalText(r.reason, r.label)).toMatch(/^Too steep here — its foundation would be \d+\.\d m high \(1\.5 m at most\)$/);
  });
  it('across the slope and along it: walls of both orientations take the house level', () => {
    for (const site of [SLOPE, SLOPE2]) {
      const ix = new PieceIndex();
      const { walls } = hut(site.x, site.z);
      const ys = walls.map((w) => place(ix, w)).map((r) => (r.ok ? r.y : NaN));
      expect(new Set(ys).size, `${site.x},${site.z}: ${ys.join(' ')}`).toBe(1);
    }
  });
  it('furniture and fences keep the old rule on bare ground, but stand on a propped floor whatever the slope', () => {
    const ix = new PieceIndex();
    for (const f of hut(SLOPE.x, SLOPE.z).floors) expect(place(ix, f).ok).toBe(true);
    const floorY = [...ix.all()][0]!.y;
    const t = place(ix, { kind: 'table', x: SLOPE.x - 1, z: SLOPE.z - 1, rot: 0, level: 0 });
    expect(t.ok).toBe(true);
    if (t.ok) expect(t.y).toBeCloseTo(floorY + PIECES.floor.h, 2);
  });
});

describe('one house, one level', () => {
  for (const order of ['floors first', 'walls first', 'reverse'] as const)
    it(`a hut on a 0.87 m slope, ${order}: every piece on the same level, foundations within the limit`, () => {
      const ix = new PieceIndex();
      const { floors, walls } = hut(SLOPE.x, SLOPE.z);
      const plan = order === 'floors first' ? [...floors, ...walls] : order === 'walls first' ? [...walls, ...floors] : [...floors, ...walls].reverse();
      for (const p of plan) expect(place(ix, p).ok, `${p.kind}@${p.x},${p.z}`).toBe(true);
      const all = [...ix.all()];
      expect(new Set(all.map((p) => p.y)).size).toBe(1);
      for (const p of all) expect(foundationOf(p).height).toBeLessThanOrEqual(CONFIG.building.prop.maxProp + 1e-6);
    });
  it('the ground rising steeply above the house level next to it is refused with what to do', () => {
    // A floor at (-24, -58), then one uphill touching it (found by scanning: more than 0.5 m of rise under
    // it and its ground well above the first floor's level — the old rule refused it too).
    const ix = new PieceIndex();
    expect(place(ix, { kind: 'floor', x: -24, z: -58, rot: 0, level: 0 }).ok).toBe(true);
    const b = validatePlacement({ kind: 'floor', variant: v('floor'), x: -22, z: -58, rot: 0, level: 0 }, ctx(ix));
    expect(b).toMatchObject({ ok: false, reason: 'ground_high' });
    if (!b.ok) expect(refusalText(b.reason)).toBe('The ground here is higher than this house’s floor — start a house on sloping ground from its uphill side');
    // Built from the uphill side first, the downhill floor would need a 1.9 m foundation here: refused, saying so.
    const ix2 = new PieceIndex();
    expect(place(ix2, { kind: 'floor', x: -22, z: -58, rot: 0, level: 0 }).ok).toBe(true);
    const down = place(ix2, { kind: 'floor', x: -24, z: -58, rot: 0, level: 0 });
    expect(down).toMatchObject({ ok: false, reason: 'too_steep', label: '1.9' });
  });
  it('on gentle ground (the old rule’s limit) a piece never gets refused for the house level: it stands on its own ground as before', () => {
    // The old roof-test houses at the open site north-west of the square were built in any order; they still are.
    const ix = new PieceIndex();
    for (const x of [-21, -19, -17, -15]) {
      expect(place(ix, { kind: 'wall', x, z: 17, rot: 0, level: 0 }).ok).toBe(true);
      expect(place(ix, { kind: 'wall', x, z: 23, rot: 0, level: 0 }).ok).toBe(true);
    }
    for (const z of [18, 20, 22]) {
      expect(place(ix, { kind: 'wall', x: -22, z, rot: 1, level: 0 }).ok).toBe(true);
      expect(place(ix, { kind: 'wall', x: -14, z, rot: 1, level: 0 }).ok).toBe(true);
    }
  });
  it('someone else’s house next door does not set your level', () => {
    const ix = new PieceIndex();
    expect(place(ix, { kind: 'floor', x: SLOPE.x - 1, z: SLOPE.z - 1, rot: 0, level: 0 }, 'them').ok).toBe(true);
    const mine = foundationBase(ix, ME, 'floor', footprintOf({ kind: 'floor', x: SLOPE.x + 1, z: SLOPE.z - 1, rot: 0 }));
    const alone = foundationBase(new PieceIndex(), ME, 'floor', footprintOf({ kind: 'floor', x: SLOPE.x + 1, z: SLOPE.z - 1, rot: 0 }));
    expect(mine).toEqual(alone);
  });
});

describe('a propped hut works like any other', () => {
  function proppedHut() {
    const ix = new PieceIndex();
    const { floors, walls } = hut(SLOPE.x, SLOPE.z);
    for (const p of [...floors, ...walls]) expect(place(ix, p).ok).toBe(true);
    return ix;
  }
  it('the roof tool roofs it level on its walls; a second storey sits on them', () => {
    const ix = proppedHut();
    const level = [...ix.all()][0]!.y;
    const span = roofSpanAt(ix, ME, [{ x: SLOPE.x, z: SLOPE.z }])!;
    expect(span).toMatchObject({ x: SLOPE.x, z: SLOPE.z, sx: 4, sz: 4, level: 1 });
    const roof = fitRoof(span, 0, 'gable', 1, v('house_roof'), ctx(ix));
    expect(roof.ok).toBe(true);
    if (roof.ok) expect(roof.y).toBeCloseTo(level + CONFIG.building.storeyHeight, 2);
    const up = place(ix, { kind: 'wall', x: SLOPE.x - 1, z: SLOPE.z - 2, rot: 0, level: 1 });
    expect(up.ok && up.y).toBeCloseTo(level + CONFIG.building.storeyHeight, 2);
  });
  it('with a roof it is a home; inside, the room is found for the cut-away', () => {
    const ix = proppedHut();
    const span = roofSpanAt(ix, ME, [{ x: SLOPE.x, z: SLOPE.z }])!;
    const r = fitRoof(span, 0, 'gable', 1, v('house_roof'), ctx(ix));
    if (r.ok) ix.add({ id: 'roof', kind: r.kind, x: r.x, z: r.z, rot: r.rot, level: r.level, y: r.y, ownerId: ME, ...(r.params ? { params: r.params } : {}) } as PieceLike);
    const door = [...ix.all()].find((p) => p.kind === 'doorway')!;
    const h = checkHouse(ix.all(), door.id);
    expect(h.ok, JSON.stringify(h)).toBe(true);
    // A player inside stands on the floor's boards (walkSurfaceAt) — the room is found at that height.
    const p = { x: SLOPE.x + 0.5, z: SLOPE.z + 0.5 };
    const y = walkSurfaceAt(ix, p)!;
    expect(y).toBeCloseTo(door.y + PIECES.floor.h, 2);
    expect(enclosureAt(ix, { ...p, y })?.rect).toEqual({ minX: SLOPE.x - 2, maxX: SLOPE.x + 2, minZ: SLOPE.z - 2, maxZ: SLOPE.z + 2 });
  });
  it('its doorway gets stone stairs down to the ground outside (not inside, where the floor is); people walk up them', () => {
    const ix = proppedHut();
    const door = [...ix.all()].find((p) => p.kind === 'doorway')!;
    const stairs = doorStairsOf(ix, door);
    const outside = stairs.filter((s) => s.dir.z > 0);
    expect(outside.length).toBe(stairs.length);
    if (!stairs.length) {
      // This door stands within 0.3 m of the ground: no stairs needed.
      expect(door.y + PIECES.floor.h - terrainHeight(door.x, door.z + 0.4)).toBeLessThan(0.3);
      return;
    }
    const s = stairs[0]!;
    // Going out: each tread lower than the last, the last within a step of the ground.
    let prev = s.top;
    for (let d = 0.1; d < s.length; d += 0.32) {
      const h = walkSurfaceAt(ix, { x: s.from.x, z: s.from.z + d })!;
      expect(h).toBeLessThanOrEqual(prev + 1e-6);
      expect(prev - h).toBeLessThanOrEqual(0.36);
      prev = h;
    }
    expect(prev - terrainHeight(s.from.x, s.from.z + s.length)).toBeLessThanOrEqual(0.36);
  });
  it('stored pieces keep their stored height (nothing is re-levelled)', () => {
    // A piece stored before props (y = highest ground under it) is read back as stored; only NEW placements level.
    const ix = new PieceIndex();
    const fp = footprintOf({ kind: 'wall', x: SLOPE.x - 1, z: SLOPE.z - 2, rot: 0 });
    const old = { id: 'old', kind: 'wall' as const, x: SLOPE.x - 1, z: SLOPE.z - 2, rot: 0, level: 0, y: Math.round(groundRange(fp).max * 100) / 100, ownerId: ME };
    ix.add(old);
    expect(ix.get('old')!.y).toBe(old.y);
    expect(foundationOf(old).height).toBeCloseTo(old.y - groundRange(fp).min, 5);
  });
});
