/**
 * Brief QL: a tap on the roof of a closed building is a tap on the building. A camera ray that meets a
 * closed roof before the ground resolves to "walk to the door and stop outside" (town buildings: the
 * interior's `outside` point, or the door's spot for the closed cottages; a built roofed room: 0.8 m out
 * of its doorway along the doorway's normal). A ray past the far eave still lands on the ground; a roof
 * that is open for you (you are inside) or hidden by the built cutaway changes nothing.
 */
import { describe, expect, it } from 'vitest';
import { BUILDINGS, CONFIG, INTERIORS, PieceIndex, getInteractable, groundHeight, roofParamsString, terrainHeight, zoneContains, zoneLocal, type Building, type PieceKind, type PieceLike, type Vec2 } from '@elsewhere/shared';
import { BASE_YAW, ELEVATION } from '../src/player/camera.js';
import { DOORWAY_OUT, TOWN_ROOFS, builtApproach, pickRoof, townRoofHeight } from '../src/player/picking.js';

type V3 = { x: number; y: number; z: number };
const YAWS = [0, 1, 2, 3].map((k) => BASE_YAW + (k * Math.PI) / 2);

/** The camera ray (orthographic, as the rig) at `yaw` through world point P. */
function rayThrough(p: V3, yaw: number): { o: V3; d: V3 } {
  const ce = Math.cos(ELEVATION);
  const d = { x: -Math.sin(yaw) * ce, y: -Math.sin(ELEVATION), z: -Math.cos(yaw) * ce };
  return { o: { x: p.x - d.x * 60, y: p.y - d.y * 60, z: p.z - d.z * 60 }, d };
}
/** Where the ray meets the island's ground (as picking.groundFromScreen). */
function groundT(o: V3, d: V3): number {
  const above = (t: number) => o.y + d.y * t - groundHeight(o.x + d.x * t, o.z + d.z * t);
  let lo = 0;
  let hi = 0;
  for (let t = 0.25; t < 400; t += 0.25)
    if (above(t) <= 0) {
      lo = t - 0.25;
      hi = t;
      break;
    }
  for (let i = 0; i < 30; i++) {
    const m = (lo + hi) / 2;
    if (above(m) > 0) lo = m;
    else hi = m;
  }
  return hi;
}
const b = (id: string): Building => BUILDINGS.find((x) => x.id === id)!;
const closed = { isOpen: () => false };
/** A point on a town roof: local (lx, lz) of the building, at the roof's height there. */
function onRoof(bd: Building, lx: number, lz: number): V3 {
  const s = TOWN_ROOFS[bd.id]!;
  const h = townRoofHeight(bd, s, lx, lz)!;
  const c = Math.cos(bd.yaw);
  const sn = Math.sin(bd.yaw);
  return { x: bd.position.x + lx * c + lz * sn, y: terrainHeight(bd.position.x, bd.position.z) + bd.height + s.lift + h - 0.02, z: bd.position.z - lx * sn + lz * c };
}
const footprintOf = (bd: Building) => ({ center: bd.position, halfWidth: bd.width / 2, halfDepth: bd.depth / 2, yaw: bd.yaw });

describe('town roofs', () => {
  for (const id of ['cafe', 'town_hall', 'house_4']) {
    it(`a ray that meets the ${id} roof walks to its door, outside`, () => {
      const bd = b(id);
      const want = bd.enterable ? INTERIORS.find((i) => i.buildingId === id)!.doors[0]!.outside : getInteractable(bd.doorId)!.position;
      for (const yaw of YAWS) {
        for (const [lx, lz] of [[0, 0], [bd.width * 0.3, bd.depth * 0.2], [-bd.width * 0.35, -bd.depth * 0.3]] as const) {
          const p = onRoof(bd, lx, lz);
          const { o, d } = rayThrough(p, yaw);
          const r = pickRoof(o, d, groundT(o, d), closed);
          expect(r, `${id} yaw ${yaw.toFixed(2)} (${lx}, ${lz})`).not.toBeNull();
          expect(r!.kind).toBe('town');
          expect(r!.id).toBe(id);
          expect(r!.approach.x).toBeCloseTo(want.x, 6);
          expect(r!.approach.z).toBeCloseTo(want.z, 6);
          // Hard constraint 1: never a goal inside that building.
          expect(zoneContains(footprintOf(bd), r!.approach)).toBe(false);
          if (bd.enterable) expect(INTERIORS.some((i) => zoneContains(i.footprint, r!.approach))).toBe(false);
        }
      }
    });
  }

  it('the door stop of every enterable building is within its door’s use radius (the prompt shows there)', () => {
    for (const it of INTERIORS) {
      const door = getInteractable(b(it.buildingId).doorId)!;
      const o = it.doors[0]!.outside;
      expect(Math.hypot(o.x - door.position.x, o.z - door.position.z)).toBeLessThan((door.radius ?? CONFIG.interaction.radius) - 0.3);
    }
  });

  it('a ray past the far eave lands on the ground (the Café, every camera turn)', () => {
    const bd = b('cafe');
    const s = TOWN_ROOFS.cafe!;
    const top = terrainHeight(bd.position.x, bd.position.z) + bd.height + s.lift + s.rise;
    for (const yaw of YAWS) {
      // Ground points on the far side of the building, beyond where the ridge hides them, along the view.
      const away = { x: -Math.sin(yaw), z: -Math.cos(yaw) };
      const reach = Math.hypot(bd.width / 2, bd.depth / 2) + s.overhang;
      const shadow = (top - groundHeight(bd.position.x, bd.position.z) + 0.5) / Math.tan(ELEVATION);
      const g = { x: bd.position.x + away.x * (reach + shadow + 0.5), z: bd.position.z + away.z * (reach + shadow + 0.5) };
      const { o, d } = rayThrough({ x: g.x, y: groundHeight(g.x, g.z), z: g.z }, yaw);
      expect(pickRoof(o, d, groundT(o, d), closed), `yaw ${yaw.toFixed(2)}`).toBeNull();
      // …and the ground point just past the eave on the near side (in front of the façade) too.
      const n = { x: bd.position.x - away.x * (reach + 0.6), z: bd.position.z - away.z * (reach + 0.6) };
      const r2 = rayThrough({ x: n.x, y: groundHeight(n.x, n.z), z: n.z }, yaw);
      expect(pickRoof(r2.o, r2.d, groundT(r2.o, r2.d), closed)).toBeNull();
    }
  });

  it('just inside the far eave is still the roof; just over the ridge line is the ground behind', () => {
    const bd = b('cafe');
    const s = TOWN_ROOFS.cafe!;
    // Ridge along local X (front/back slopes): the back eave edge at local z = -(depth/2 + overhang).
    const yaw = bd.yaw; // camera in front of the façade
    const p = onRoof(bd, 0, -(bd.depth / 2 + s.overhang) + 0.15);
    const { o, d } = rayThrough(p, yaw);
    // The ray to a point on the back slope meets the front slope or ridge first: still this roof.
    expect(pickRoof(o, d, groundT(o, d), closed)?.id).toBe('cafe');
    const l = zoneLocal(footprintOf(bd), { x: o.x + d.x * 60, z: o.z + d.z * 60 });
    expect(l.z).toBeLessThan(0);
  });

  it('inside the building (its roof open for you) the tap is unchanged', () => {
    for (const id of ['cafe', 'town_hall']) {
      const p = onRoof(b(id), 0.5, 0.5);
      const { o, d } = rayThrough(p, BASE_YAW);
      expect(pickRoof(o, d, groundT(o, d), { isOpen: (x) => x === id })).toBeNull();
    }
  });
});

describe('a built roofed hut (4 x 4: doorway south, a house roof)', () => {
  const piece = (kind: PieceKind, x: number, z: number, rot = 0, level = 0, params?: string): PieceLike => ({ id: `${kind}@${x},${z},${level}`, kind, x, z, rot, level, y: level * CONFIG.building.storeyHeight, ownerId: 'ivy', ...(params ? { params } : {}) });
  const X = 100;
  const Z = 100;
  const roof = piece('house_roof', X + 2, Z + 2, 0, 1, roofParamsString({ w: 4, d: 4, style: 'gable', pitch: 1 }));
  const list = [piece('wall', X + 1, Z), piece('wall', X + 3, Z), piece('doorway', X + 1, Z + 4), piece('wall_window', X + 3, Z + 4), piece('wall', X, Z + 1, 1), piece('wall', X, Z + 3, 1), piece('wall', X + 4, Z + 1, 1), piece('wall', X + 4, Z + 3, 1), roof];
  const index = new PieceIndex<PieceLike>();
  for (const p of list) index.add(p);
  const flat = (o: V3, d: V3) => o.y / -d.y; // this staging stands on y = 0
  const world = (extra: { hidden?: Set<string>; player?: Vec2 } = {}) => ({ buildings: [] as Building[], isOpen: () => false, index, walkable: () => true, ...extra });
  const door = { x: X + 1, z: Z + 4 + DOORWAY_OUT };
  const inHut = (p: Vec2) => p.x > X && p.x < X + 4 && p.z > Z && p.z < Z + 4;

  it('a ray onto its roof walks to 0.8 m outside the doorway', () => {
    for (const yaw of YAWS) {
      for (const [x, z] of [[X + 2, Z + 2], [X + 0.5, Z + 3.5], [X + 3.6, Z + 0.4]] as const) {
        const { o, d } = rayThrough({ x, y: CONFIG.building.storeyHeight + 0.6, z }, yaw);
        const r = pickRoof(o, d, flat(o, d), world({ player: { x: X + 2, z: Z + 9 } }));
        expect(r, `yaw ${yaw.toFixed(2)} (${x}, ${z})`).not.toBeNull();
        expect(r!.kind).toBe('built');
        expect(r!.id).toBe(roof.id);
        expect(r!.approach.x).toBeCloseTo(door.x, 6);
        expect(r!.approach.z).toBeCloseTo(door.z, 6);
        expect(inHut(r!.approach)).toBe(false);
      }
    }
  });

  it('a ray past the eave lands on the ground', () => {
    for (const yaw of YAWS) {
      const away = { x: -Math.sin(yaw), z: -Math.cos(yaw) };
      const g = { x: X + 2 + away.x * 12, z: Z + 2 + away.z * 12 };
      const { o, d } = rayThrough({ x: g.x, y: 0, z: g.z }, yaw);
      expect(pickRoof(o, d, flat(o, d), world())).toBeNull();
    }
  });

  it('a ray through the doorway into the hut is not the roof', () => {
    // The floor just inside the doorway, seen from the south (the camera in front of the doorway).
    const { o, d } = rayThrough({ x: X + 1, y: 0, z: Z + 3.4 }, 0);
    expect(pickRoof(o, d, flat(o, d), world())).toBeNull();
  });

  it('a ray over this roof into another hut behind it, through that hut’s doorway, is a tap into that hut (unchanged)', () => {
    // A 2 x 4 roofed hut west of this one (as e2e:built-interiors stages): walls x X-3..X-1, z Z-1..Z+3, doorway south.
    const two = [piece('wall', X - 2, Z - 1), piece('doorway', X - 2, Z + 3), piece('wall', X - 3, Z, 1), piece('wall', X - 3, Z + 2, 1), piece('wall', X - 1, Z, 1), piece('wall', X - 1, Z + 2, 1), piece('house_roof', X - 2, Z + 1, 0, 1, roofParamsString({ w: 2, d: 4, style: 'gable', pitch: 1 }))];
    const both = new PieceIndex<PieceLike>();
    for (const p of [...list, ...two]) both.add(p);
    const { o, d } = rayThrough({ x: X - 2, y: 0, z: Z + 1.2 }, BASE_YAW);
    // The ray does cross this hut's roof first…
    const alone = pickRoof(o, d, flat(o, d), world());
    expect(alone?.id).toBe(roof.id);
    // …but its ground point is inside the other hut: the storey / ground pick takes it, as before.
    expect(pickRoof(o, d, flat(o, d), { ...world(), index: both })).toBeNull();
    // A ray onto this roof whose ground point is in this hut is still the roof.
    const own = rayThrough({ x: X + 2, y: 0, z: Z + 1 }, BASE_YAW);
    expect(pickRoof(own.o, own.d, flat(own.o, own.d), { ...world(), index: both })?.id).toBe(roof.id);
  });

  it('the roof hidden by the cutaway (you are inside) changes nothing', () => {
    const { o, d } = rayThrough({ x: X + 2, y: CONFIG.building.storeyHeight + 0.6, z: Z + 2 }, BASE_YAW);
    expect(pickRoof(o, d, flat(o, d), world({ hidden: new Set([roof.id]) }))).toBeNull();
  });

  it('a room without a doorway: the nearest walkable point outside the wall facing you', () => {
    const shut = new PieceIndex<PieceLike>();
    for (const p of list) shut.add(p.kind === 'doorway' ? { ...p, kind: 'wall' } : p);
    const at = builtApproach(shut, roof, { x: X + 9, z: Z + 2 }, () => true)!;
    expect(at.x).toBeCloseTo(X + 4 + DOORWAY_OUT, 6);
    expect(inHut(at)).toBe(false);
    // A walkability rule that refuses the first step out moves the point further out.
    const far = builtApproach(shut, roof, { x: X + 9, z: Z + 2 }, (p) => p.x > X + 5.5)!;
    expect(far.x).toBeGreaterThan(X + 5.5);
  });
});
