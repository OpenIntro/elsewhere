/**
 * The Post House (House 3, cycle 03 Brief PH): the cottage opens as a walk-in
 * room without moving anything around it.
 *  - anchors (the PH ↔ L interface) and the one seat are reachable from every
 *    spawn point, and only through the door;
 *  - walls block, the inside is its own space;
 *  - nothing else changed: Houses 4-5 still closed, every other building frozen;
 *  - protected zones: footprint unchanged, the wider door's apron inside the old
 *    apron + 1 m (so no previously legal piece is inside it);
 *  - terrain: the pad that levels the floor changes nothing outside the ground
 *    where building was already refused.
 */
import { describe, expect, it } from 'vitest';
import {
  BUILDINGS,
  CONFIG,
  FURNITURE,
  INTERIOR_SEATS,
  PROTECTED_MARGINS,
  PROTECTED_ZONES,
  SPAWN_POINTS,
  buildingLocal,
  getBuilding,
  getInteractable,
  getInterior,
  groundHeight,
  interiorAnchor,
  isSeatInteractable,
  isWalkable,
  resolveMovement,
  rotateOffset,
  sameSpace,
  spaceAt,
  terrainHeight,
  terrainHeightWithoutPads,
  zoneContains,
  zoneCorners,
  zoneLocal,
  type RectZone,
  type Vec2,
} from '../src/index.js';

const R = CONFIG.movement.playerRadius;
const ID = 'house_3';
const b = getBuilding(ID);
const room = getInterior(ID)!;
const L = (lx: number, lz: number): Vec2 => buildingLocal(b, lx, lz);
const dist = (p: Vec2, q: Vec2) => Math.hypot(p.x - q.x, p.z - q.z);

// --- Walkable grid + flood fill (the method of interiors.test.ts) ----------------------
const STEP = 0.25;
const B = { minX: -60, maxX: 50, minZ: -45, maxZ: 60 };
const nx = Math.ceil((B.maxX - B.minX) / STEP);
const nz = Math.ceil((B.maxZ - B.minZ) / STEP);
const idx = (i: number, j: number) => j * nx + i;
const toWorld = (i: number, j: number): Vec2 => ({ x: B.minX + i * STEP, z: B.minZ + j * STEP });
const cellOf = (p: Vec2) => idx(Math.round((p.x - B.minX) / STEP), Math.round((p.z - B.minZ) / STEP));
const walk = new Uint8Array(nx * nz);
for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) walk[idx(i, j)] = isWalkable(toWorld(i, j)) ? 1 : 0;

/** The door opening itself (the wall's thickness, the gap's width): blocked for the "only through the door" check. */
const doorGap: RectZone = { center: L(0, b.depth / 2 - 0.14), halfWidth: b.doorWidth / 2 + 0.05, halfDepth: 0.45, yaw: b.yaw };

function flood(from: Vec2, blockDoor = false): Uint8Array {
  const seen = new Uint8Array(nx * nz);
  const start = cellOf(from);
  expect(walk[start], 'spawn walkable').toBe(1);
  const queue = [start];
  seen[start] = 1;
  while (queue.length) {
    const k = queue.pop()!;
    const i = k % nx;
    const j = (k - i) / nx;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const a = i + di;
      const c = j + dj;
      if (a < 0 || c < 0 || a >= nx || c >= nz) continue;
      const n = idx(a, c);
      if (seen[n] || !walk[n]) continue;
      if (blockDoor && zoneContains(doorGap, toWorld(a, c))) continue;
      seen[n] = 1;
      queue.push(n);
    }
  }
  return seen;
}
function reachableNear(reached: Uint8Array, p: Vec2, r: number): boolean {
  for (let j = Math.floor((p.z - r - B.minZ) / STEP); j <= Math.ceil((p.z + r - B.minZ) / STEP); j++)
    for (let i = Math.floor((p.x - r - B.minX) / STEP); i <= Math.ceil((p.x + r - B.minX) / STEP); i++) {
      if (i < 0 || j < 0 || i >= nx || j >= nz) continue;
      if (dist(toWorld(i, j), p) <= r && reached[idx(i, j)]) return true;
    }
  return false;
}

describe('Post House: the room, its anchors and its seat (PH ↔ L interface)', () => {
  it('house_3 is the walk-in Post House with the agreed anchors, furniture and one seat', () => {
    expect(b.enterable).toBe(true);
    expect(b.futureHome).toBe(false);
    expect(b.name).toBe('The Post House');
    expect(room.purpose).toBe('post');
    expect(getInteractable(b.doorId)?.name).toBe('The Post House door');
    for (const a of ['entrance', 'desk', 'pigeonholes', 'counter']) expect(interiorAnchor(ID, a).name).toBe(a);
    const kinds = room.furniture.map((f) => f.kind);
    for (const k of ['pigeonholes', 'post_counter', 'writing_desk', 'parcel_shelf', 'plant', 'rug'] as const) expect(kinds, k).toContain(k);
    expect(FURNITURE.filter((f) => f.kind === 'pigeonholes' || f.kind === 'post_counter').every((f) => f.interiorId === ID)).toBe(true);
    expect(room.seatIds).toEqual(['chair_post_desk']);
    expect(INTERIOR_SEATS.filter((s) => s.interiorId === ID)).toHaveLength(1);
    expect(room.lights.length).toBeGreaterThanOrEqual(2);
    // The desk anchor stands at the desk, the pigeonholes anchor at the pigeonhole wall, each facing it.
    for (const [a, f] of [['desk', 'writing_desk'], ['pigeonholes', 'pigeonholes'], ['counter', 'post_counter']] as const) {
      const an = interiorAnchor(ID, a);
      const piece = room.furniture.find((x) => x.kind === f)!;
      expect(dist(an.position, piece.position), `${a} near ${f}`).toBeLessThan(1.4);
      const toPiece = Math.atan2(piece.position.x - an.position.x, piece.position.z - an.position.z);
      expect(Math.abs(Math.atan2(Math.sin(toPiece - an.yaw), Math.cos(toPiece - an.yaw))), `${a} faces ${f}`).toBeLessThan(0.7);
      expect(an.y).toBeCloseTo(room.floorY, 5);
    }
  });

  it('every anchor and the seat (and its stand-up spot) is reachable from each spawn point, and only through the door', () => {
    const seat = getInteractable('chair_post_desk')!;
    expect(isSeatInteractable(seat)).toBe(true);
    if (!isSeatInteractable(seat)) return;
    const targets: [string, Vec2][] = [
      ...Object.values(room.anchors).map((a): [string, Vec2] => [a.name, a.position]),
      ...seat.seats.map((s, k): [string, Vec2] => [`seat exit ${k}`, s.exit]),
    ];
    for (const [name, p] of targets) {
      expect(isWalkable(p), `${name} walkable`).toBe(true);
      expect(spaceAt(p), `${name} indoors`).toBe(ID);
    }
    const seatRange = (seat.radius ?? CONFIG.interaction.radius) - 0.3;
    for (const sp of SPAWN_POINTS) {
      const reached = flood(sp.position);
      for (const [name, p] of targets) expect(reachableNear(reached, p, 0.2), `${name} from ${sp.id}`).toBe(true);
      expect(reachableNear(reached, seat.position, seatRange), 'seat in reach').toBe(true);
    }
    // Block the door gap: none of them can be reached any more (the walls have no other way in).
    const closed = flood(SPAWN_POINTS[0]!.position, true);
    for (const [name, p] of targets) expect(reachableNear(closed, p, 0.3), `${name} only through the door`).toBe(false);
  });

  it('the walls block, the door is a real opening, and inside is its own space', () => {
    const { halfWidth: hw, halfDepth: hd } = room.footprint;
    const back = resolveMovement(L(0.3, -hd - 2.5), L(0.3, 0), R);
    expect(zoneLocal(room.footprint, back).z, 'back wall from outside').toBeLessThan(-hd);
    for (const side of [-1, 1]) {
      const e = resolveMovement(L(side * (hw + 2.5), 0.2), L(0, 0.2), R);
      expect(Math.abs(zoneLocal(room.footprint, e).x), `side wall ${side} from outside`).toBeGreaterThan(hw);
      const from = interiorAnchor(ID, 'entrance').position;
      const out = resolveMovement(from, L(side * (hw + 3), 1.6), R);
      expect(spaceAt(out), `side wall ${side} from inside`).toBe(ID);
      const fr = resolveMovement(L(side * (b.doorWidth / 2 + 0.95), hd + 2), L(side * (b.doorWidth / 2 + 0.95), 0), R);
      expect(zoneLocal(room.footprint, fr).z, `front wall beside the door (${side})`).toBeGreaterThan(hd);
    }
    const outBack = resolveMovement(interiorAnchor(ID, 'pigeonholes').position, L(-0.55, -hd - 3), R);
    expect(spaceAt(outBack), 'back wall from inside').toBe(ID);
    const d = room.doors[0]!;
    expect(dist(resolveMovement(d.outside, d.inside, R), d.inside), 'walk in').toBeLessThan(0.05);
    expect(dist(resolveMovement(d.inside, d.outside, R), d.outside), 'walk out').toBeLessThan(0.05);

    const desk = interiorAnchor(ID, 'desk').position;
    expect(spaceAt(desk)).toBe(ID);
    // Just outside the left wall, within reach of the desk: a different space.
    const outside = L(-(hw + 0.45), zoneLocal(room.footprint, desk).z);
    expect(dist(outside, desk)).toBeLessThan(CONFIG.interaction.radius);
    expect(spaceAt(outside)).toBe('outdoors');
    expect(sameSpace(desk, outside)).toBe(false);
    expect(sameSpace(desk, interiorAnchor(ID, 'pigeonholes').position)).toBe(true);
  });

  it('the floor is flat and the doorstep ramp is continuous', () => {
    for (const a of Object.values(room.anchors)) expect(groundHeight(a.position.x, a.position.z)).toBeCloseTo(room.floorY, 5);
    const d = room.doors[0]!;
    let prev = groundHeight(d.inside.x, d.inside.z);
    for (let t = 0.01; t <= 1.0001; t += 0.01) {
      const h = groundHeight(d.inside.x + (d.outside.x - d.inside.x) * t, d.inside.z + (d.outside.z - d.inside.z) * t);
      expect(Math.abs(h - prev)).toBeLessThan(0.06);
      prev = h;
    }
    expect(groundHeight(d.outside.x, d.outside.z)).toBeCloseTo(room.baseY, 2);
    // The levelled pad really is level under the plinth (no gap, nothing through the floor).
    for (let lx = -b.width / 2; lx <= b.width / 2 + 1e-9; lx += 0.5)
      for (let lz = -b.depth / 2; lz <= b.depth / 2 + 1e-9; lz += 0.5) {
        const p = L(lx, lz);
        expect(Math.abs(terrainHeight(p.x, p.z) - room.baseY), `pad at ${lx},${lz}`).toBeLessThan(0.01);
      }
  });
});

// --- Frozen copy of the world as it was before the Post House (commit 7ea9bbf) ----------
// [x, z, width, depth, height, yaw, doorWidth]
const FROZEN: Record<string, [number, number, number, number, number, number, number]> = {
  cafe: [23.412938030910134, -14.679822945457522, 11, 8.5, 4, -0.33667481938672716, 2],
  general_store: [-23.33823529411765, -10.447058823529412, 10.2, 8.4, 4, 1.0808390005411683, 2],
  town_hall: [2, -29, 15, 12, 5.5, 0, 2.3],
  workshop: [34.803203657276946, 10.047074219986738, 11.5, 9, 4.2, -0.3080527810237764, 2.8],
  house_1: [-28.682407810194302, 4.932871089632682, 7.6, 6.8, 3.5, -0.5104883219167758, 1.9],
  house_2: [-40.728230237032456, 5.391386034580121, 7.6, 6.8, 3.5, 0.3587706702705722, 1.9],
  house_3: [-48, 15, 6, 5.5, 3.4, 1.3258176636680326, 1.05],
  house_4: [-46.5, 26, 6, 5.5, 3.4, 1.2068173702852525, 1.05],
  house_5: [-35.5, 30.5, 6, 5.5, 3.4, 0.7853981633974483, 1.05],
  boathouse: [3.3, 45, 6, 6.4, 3.2, 1.5707963267948966, 2.2],
};
const [OX, OZ, OW, OD, , OYAW, ODOOR] = FROZEN.house_3!;
const OLD_FOOTPRINT: RectZone = { center: { x: OX, z: OZ }, halfWidth: OW / 2, halfDepth: OD / 2, yaw: OYAW };
// Door apron (interiors.ts): DOOR_APRON_DEPTH 3.2 deep, door width + 2 x DOOR_APRON_SIDE 1.1 wide.
const OLD_APRON: RectZone = { center: buildingLocal({ ...b, position: { x: OX, z: OZ }, yaw: OYAW }, 0, OD / 2 + 1.6), halfWidth: ODOOR / 2 + 1.1, halfDepth: 1.6, yaw: OYAW };

describe('Post House: nothing else changed', () => {
  it('Houses 4 and 5 are still closed future homes', () => {
    for (const id of ['house_4', 'house_5']) {
      const h = getBuilding(id);
      expect(h.enterable, id).toBe(false);
      expect(h.futureHome, id).toBe(true);
      expect(getInteractable(h.doorId)?.name, id).toMatch(/a future home/);
      expect(getInterior(id), id).toBeUndefined();
    }
  });

  it('every other building keeps its position, size, yaw and door width; house_3 keeps all but the door', () => {
    expect(BUILDINGS.map((x) => x.id).sort()).toEqual(Object.keys(FROZEN).sort());
    for (const x of BUILDINGS) {
      const [fx, fz, w, d, h, yaw, door] = FROZEN[x.id]!;
      expect([x.position.x, x.position.z, x.width, x.depth, x.height, x.yaw], x.id).toEqual([fx, fz, w, d, h, yaw]);
      if (x.id !== ID) {
        expect(x.doorWidth, x.id).toBe(door);
        expect(x.pad, x.id).toBeUndefined();
      }
    }
    // The wider door: 1.6-1.9 m (click/tap-to-move needs 2 x (radius + nav margin) = 1.0 m plus a grid cell of slack).
    expect(b.doorWidth).toBeGreaterThanOrEqual(1.6);
    expect(b.doorWidth).toBeLessThanOrEqual(1.9);
  });
});

describe('Post House: protected zones and terrain', () => {
  const zoneFor = (kind: 'building' | 'door_apron') => PROTECTED_ZONES.find((z) => z.buildingId === ID && z.kind === kind)!;

  it('the footprint zone is unchanged and the new door apron lies inside the old apron grown by 1 m', () => {
    const fp = zoneFor('building');
    expect([fp.center.x, fp.center.z, fp.halfWidth, fp.halfDepth, fp.yaw]).toEqual([OLD_FOOTPRINT.center.x, OLD_FOOTPRINT.center.z, OLD_FOOTPRINT.halfWidth, OLD_FOOTPRINT.halfDepth, OLD_FOOTPRINT.yaw]);
    const apron = zoneFor('door_apron');
    expect(apron.halfWidth).toBeGreaterThan(OLD_APRON.halfWidth); // it did grow with the door
    // Pieces were refused within PROTECTED_MARGINS.building (1 m) of the old apron, so none can be inside the new one.
    expect(PROTECTED_MARGINS.building).toBe(1);
    for (const c of zoneCorners(apron)) expect(zoneContains(OLD_APRON, c, PROTECTED_MARGINS.building - 1e-9), `apron corner ${c.x},${c.z}`).toBe(true);
    // And sampled through its area too (the zone is convex, but be explicit).
    for (let u = -1; u <= 1; u += 0.1)
      for (let v = -1; v <= 1; v += 0.1) {
        const o = rotateOffset({ x: u * apron.halfWidth, z: v * apron.halfDepth }, apron.yaw);
        expect(zoneContains(OLD_APRON, { x: apron.center.x + o.x, z: apron.center.z + o.z }, PROTECTED_MARGINS.building)).toBe(true);
      }
  });

  it('the terrain pad changes nothing (≤ 2 cm) outside the old no-build boundary', () => {
    // No-build boundary before the change: footprint and old apron, each grown by 1 m.
    const noBuild = (p: Vec2) => zoneContains(OLD_FOOTPRINT, p, PROTECTED_MARGINS.building) || zoneContains(OLD_APRON, p, PROTECTED_MARGINS.building);
    // Outer edge of the ring: footprint + 4.4 m (the reach of the default pad: margin 0.9 + blend 3.5).
    const reach = (p: Vec2) => {
      const l = zoneLocal(OLD_FOOTPRINT, p);
      return Math.hypot(Math.max(Math.abs(l.x) - OW / 2, 0), Math.max(Math.abs(l.z) - OD / 2, 0)) <= 4.4;
    };
    let worst = 0;
    let samples = 0;
    let insideWorst = 0;
    const span = Math.hypot(OW, OD) / 2 + 4.6;
    for (let x = OX - span; x <= OX + span; x += STEP)
      for (let z = OZ - span; z <= OZ + span; z += STEP) {
        const p = { x, z };
        if (!reach(p)) continue;
        const dh = Math.abs(terrainHeight(x, z) - terrainHeightWithoutPads(x, z, [ID]));
        if (noBuild(p)) {
          insideWorst = Math.max(insideWorst, dh);
          continue;
        }
        samples++;
        worst = Math.max(worst, dh);
      }
    // Measured (0.25 m grid, 1,892 samples in the ring): 0.000 m with the house_3 pad override
    // (margin 0.25 + blend 0.7, plus a flat strip 3.1 m wide x 2.2 m in front of the door).
    // Without the override (default pad: margin 0.9 + blend 3.5) the ring changed by up to 0.923 m.
    // terrainHeightWithoutPads(…, ['house_3']) equals the 7ea9bbf terrain exactly (checked on a 24 m grid).
    expect(samples).toBeGreaterThan(1000);
    expect(worst).toBeLessThanOrEqual(0.02);
    // The re-levelling did happen (inside the no-build ground): up to 0.62 m (the back of the plot).
    expect(insideWorst).toBeGreaterThan(0.1);
  });

  it('terrainHeightWithoutPads only drops the named pad', () => {
    for (const x of BUILDINGS.filter((y) => y.enterable && y.id !== ID)) {
      const p = x.position;
      expect(terrainHeightWithoutPads(p.x, p.z, [ID])).toBe(terrainHeight(p.x, p.z));
    }
    const far = L(0, 0);
    expect(terrainHeightWithoutPads(far.x, far.z, [])).toBe(terrainHeight(far.x, far.z));
  });
});
