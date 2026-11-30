/**
 * Clicking things inside a walk-in interior (owner report: in the Post House a click on the
 * pigeonholes walked out of the door and round to the back). The anchor pick only covers a small
 * spot at chest height; a click elsewhere on a tall piece fell back to the ground under the ray,
 * which (the ray ignoring walls and furniture) lies outside, behind the building. `resolveIndoorClick`
 * follows the ray through the room instead. For the camera's four turns:
 *  - every click on the pigeonholes is the pigeonholes, and its approach spot is reached from the
 *    door, the desk and mid-room by a path that never leaves the Post House, ending in reach;
 *  - every walk-in interior interactable's approach spot is inside its interior and reached from the
 *    door and the room's centre without leaving it;
 *  - a click through any interior interactable's body (or its furniture) never ends outside;
 *  - in a built room, a click on its far wall or its furniture stays inside, while a click out
 *    through its doorway is still the ground outside.
 */
import { describe, expect, it, vi } from 'vitest';
import { CONFIG, FURNITURE, PieceIndex, doorSpots, enclosureAt, homeDoorInteractable, type PieceKind, type PieceLike, INTERACTABLES, INTERIORS, getInteractable, getInterior, groundHeight, interiorAnchor, interiorAt, rotateOffset, sameSpace, zoneLocal, type Interactable, type Interior, type Vec2 } from '@elsewhere/shared';
import { NavGrid, findPath } from '../src/player/pathfinding.js';
import { approachPoint } from '../src/player/navigation.js';
import { BASE_YAW, ELEVATION } from '../src/player/camera.js';
import { DOUBLE_TAP_MS } from '../src/player/input.js';
import { ladderPiece, loftRoom } from '../../shared/test/ladderFixture.js';
import { BASE, H as STOREY, SITE, indexOf, stairsHouse } from '../../shared/test/stairsFixture.js';
import { DeferredIndoorUse, builtRoom, clickableIndoors, reachableOn, resolveIndoorClick, townRoom, type IndoorClick, type V3 } from '../src/player/indoorClick.js';

const YAWS = [0, 1, 2, 3].map((k) => BASE_YAW + (k * Math.PI) / 2);
const grids = new Map<string, NavGrid>();
function gridFor(room: Interior): NavGrid {
  let g = grids.get(room.id);
  if (!g) {
    const c = room.footprint.center;
    g = new NavGrid({ bounds: { minX: c.x - 14, maxX: c.x + 14, minZ: c.z - 14, maxZ: c.z + 14 } }).build();
    grids.set(room.id, g);
  }
  return g;
}
const inRoom = (room: Interior, p: Vec2) => interiorAt(p)?.id === room.id;

/** The camera ray (orthographic, as the rig) at `yaw` through world point P. */
function rayThrough(p: V3, yaw: number): { o: V3; d: V3 } {
  const ce = Math.cos(ELEVATION);
  const d = { x: -Math.sin(yaw) * ce, y: -Math.sin(ELEVATION), z: -Math.cos(yaw) * ce };
  return { o: { x: p.x - d.x * 40, y: p.y - d.y * 40, z: p.z - d.z * 40 }, d };
}
/** The old fallback: the ray marched against groundHeight only (picking.groundFromScreen). */
function groundHit(o: V3, d: V3): { p: Vec2; t: number } {
  let lo = 0;
  let hi = 0;
  const above = (t: number) => o.y + d.y * t - groundHeight(o.x + d.x * t, o.z + d.z * t);
  for (let t = 0.25; t < 400; t += 0.25) if (above(t) <= 0) {
    lo = t - 0.25;
    hi = t;
    break;
  }
  for (let i = 0; i < 30; i++) {
    const m = (lo + hi) / 2;
    if (above(m) > 0) lo = m;
    else hi = m;
  }
  return { p: { x: o.x + d.x * hi, z: o.z + d.z * hi }, t: hi };
}
function click(room: Interior, p: V3, yaw: number): { res: IndoorClick; ground: Vec2 } {
  const { o, d } = rayThrough(p, yaw);
  const g = groundHit(o, d);
  const grid = gridFor(room);
  const res = resolveIndoorClick(o, d, g.t, townRoom(room), INTERACTABLES, reachableOn(grid, room.inner.center));
  return { res, ground: g.p };
}
/** Where the click sends you: an interactable's approach spot, the walk target, or the ground point. */
function destination(room: Interior, c: { res: IndoorClick; ground: Vec2 }, from: Vec2): Vec2 | null {
  if (!c.res) return c.ground;
  if (c.res.kind === 'stay') return null;
  if (c.res.kind === 'walk') return c.res.at;
  return approachPoint(getInteractable(c.res.id)!, from);
}
/** A path from `from` to `to` in the room that never leaves it; returns where it ends. */
function pathInside(room: Interior, from: Vec2, to: Vec2, label: string): Vec2 {
  const res = findPath(gridFor(room), from, to);
  expect(res, `${label}: a path`).not.toBeNull();
  let prev = from;
  for (const q of res!.points) {
    for (let t = 0; t <= 1; t += 0.05) {
      const s = { x: prev.x + (q.x - prev.x) * t, z: prev.z + (q.z - prev.z) * t };
      expect(inRoom(room, s), `${label}: path point (${s.x.toFixed(2)}, ${s.z.toFixed(2)}) is inside`).toBe(true);
    }
    prev = q;
  }
  return res!.goal;
}
/** Arrives where walkToInteract stops (radius − 0.35) in the same space: the server accepts it there. */
function expectInReach(it: Interactable, at: Vec2, label: string): void {
  const r = it.radius ?? CONFIG.interaction.radius;
  expect(Math.hypot(at.x - it.position.x, at.z - it.position.z), `${label}: in reach`).toBeLessThanOrEqual(r - 0.35 + 1e-6);
  expect(sameSpace(at, it.position), `${label}: same space`).toBe(true);
}
const roomPoint = (room: Interior, lx: number, lz: number, y: number): V3 => {
  const o = rotateOffset({ x: lx, z: lz }, room.footprint.yaw);
  return { x: room.footprint.center.x + o.x, y, z: room.footprint.center.z + o.z };
};

/** Whether the ray through P leaves the room through its door opening (the old ground walk is right then). */
function exitsByDoor(room: Interior, p: V3, yaw: number): boolean {
  const { o, d } = rayThrough(p, yaw);
  const r = townRoom(room);
  let entered = false;
  for (let t = Math.max(0, (o.y - r.top) / -d.y); t < 200; t += 0.04) {
    const y = o.y + d.y * t;
    if (y < r.floorY - 0.02) return false;
    const q = { x: o.x + d.x * t, z: o.z + d.z * t };
    if (r.contains(q)) entered = true;
    else if (entered) return r.opening(q, y);
  }
  return false;
}

describe('clicking the Post House pigeonholes from inside', () => {
  const room = getInterior('house_3')!;
  const slots = getInteractable('station_post_pigeonholes')!;
  const pig = room.furniture.find((f) => f.kind === 'pigeonholes')!;
  const box = pig.shape!.type === 'box' ? pig.shape! : null;
  const spots: Record<string, Vec2> = { door: room.doors[0]!.inside, desk: interiorAnchor('house_3', 'desk').position, mid: room.inner.center };

  it('the anchor-less fallback really did land outside (the reported fault)', () => {
    const l = zoneLocal(room.footprint, pig.position);
    let outside = 0;
    for (const yaw of YAWS) for (const h of [1.2, 1.6, 2.0]) {
      const { o, d } = rayThrough(roomPoint(room, l.x, l.z + box!.halfDepth - 0.01, room.floorY + h), yaw);
      if (!inRoom(room, groundHit(o, d).p)) outside++;
    }
    expect(outside).toBeGreaterThan(0);
  });

  it('every click on them, from every camera turn, is the pigeonholes, reached without leaving', () => {
    const l = zoneLocal(room.footprint, pig.position);
    for (const yaw of YAWS) {
      for (const lx of [-box!.halfWidth + 0.08, 0, box!.halfWidth - 0.08]) {
        for (const h of [0.3, 0.8, 1.3, 1.8, pig.height - 0.05]) {
          // a point on the face towards the camera (front or back) and one in the middle of the piece
          for (const dz of [box!.halfDepth - 0.01, 0, -box!.halfDepth + 0.01]) {
            const label = `yaw ${yaw.toFixed(2)} lx ${lx.toFixed(2)} h ${h} dz ${dz}`;
            const c = click(room, roomPoint(room, l.x + lx, l.z + dz, room.floorY + h), yaw);
            expect(c.res, label).toEqual({ kind: 'interact', id: slots.id });
            for (const [name, from] of Object.entries(spots)) {
              const end = pathInside(room, from, approachPoint(slots, from), `${label} from ${name}`);
              expectInReach(slots, end, `${label} from ${name}`);
            }
          }
        }
      }
    }
  });

  it('a click on the floor in front of them (seen from the front) is still a walk to that floor spot', () => {
    const l = zoneLocal(room.footprint, pig.position);
    const front = rotateOffset({ x: 0, z: 1 }, pig.yaw);
    for (const yaw of YAWS.filter((y) => Math.sin(y) * front.x + Math.cos(y) * front.z > 0)) {
      const c = click(room, roomPoint(room, l.x, l.z + 1.1, room.floorY), yaw);
      expect(c.res, `yaw ${yaw}`).toBeNull();
      expect(inRoom(room, c.ground)).toBe(true);
    }
  });
});

describe('every walk-in interior', () => {
  for (const room of INTERIORS) {
    const things = INTERACTABLES.filter((it) => it.kind !== 'door' && inRoom(room, it.position));
    const froms: Record<string, Vec2> = { door: room.doors[0]!.inside, centre: room.inner.center };

    it(`${room.id}: every interactable's approach spot is inside and reached without leaving`, () => {
      expect(things.length).toBeGreaterThan(0);
      for (const it of things) {
        for (const [name, from] of Object.entries(froms)) {
          const ap = approachPoint(it, from);
          expect(inRoom(room, ap), `${it.id} approach spot inside`).toBe(true);
          const end = pathInside(room, from, ap, `${it.id} from ${name}`);
          expectInReach(it, end, `${it.id} from ${name}`);
        }
      }
    });

    it(`${room.id}: a click through any interactable's body or its furniture never sends you outside`, () => {
      const targets: { label: string; p: V3 }[] = [];
      for (const it of things.filter(clickableIndoors)) {
        for (const h of [0.5, 1.0, 1.5, 2.0]) targets.push({ label: `${it.id} h${h}`, p: { x: it.position.x, y: room.floorY + h, z: it.position.z } });
      }
      for (const f of FURNITURE.filter((x) => x.interiorId === room.id && x.shape)) {
        for (const k of [0.5, 0.95]) targets.push({ label: `${f.id} ${k}`, p: { x: f.position.x, y: room.floorY + f.height * k, z: f.position.z } });
      }
      let used = 0;
      for (const yaw of YAWS) {
        for (const tg of targets) {
          const label = `${tg.label} yaw ${yaw.toFixed(2)}`;
          const c = click(room, tg.p, yaw);
          if (c.res?.kind === 'interact') {
            used++;
            const it = getInteractable(c.res.id)!;
            expect(inRoom(room, it.position), `${label}: ${it.id} is in the room`).toBe(true);
          }
          const dest = destination(room, c, froms.centre!);
          if (!dest) continue;
          // Out of the room only when what the ray shows there is the doorway (outside through the door).
          if (!c.res && !inRoom(room, dest)) {
            expect(exitsByDoor(room, tg.p, yaw), `${label}: ground (${dest.x.toFixed(2)}, ${dest.z.toFixed(2)}) outside, not seen through the door`).toBe(true);
            continue;
          }
          expect(inRoom(room, dest), `${label}: destination (${dest.x.toFixed(2)}, ${dest.z.toFixed(2)}) ${JSON.stringify(c.res)}`).toBe(true);
          pathInside(room, froms.centre!, dest, label);
        }
      }
      if (things.some(clickableIndoors)) expect(used).toBeGreaterThan(0);
    });
  }
});

describe('a built room (the 4 x 4 hut: doorway south, window wall, a bed and a table)', () => {
  const piece = (kind: PieceKind, x: number, z: number, rot = 0): PieceLike => ({ id: `${kind}@${x},${z}`, kind, x, z, rot, level: 0, y: 0, ownerId: 'ivy' });
  const list = [piece('wall', 1, 0), piece('wall', 3, 0), piece('doorway', 1, 4), piece('wall_window', 3, 4), piece('wall', 0, 1, 1), piece('wall', 0, 3, 1), piece('wall', 4, 1, 1), piece('wall', 4, 3, 1), piece('bed', 2.5, 1, 1), piece('table', 1.5, 2.5)];
  const index = new PieceIndex();
  for (const p of list) index.add(p);
  const e = enclosureAt(index, { x: 2, z: 2, y: 0.05 })!;
  const me = { x: 2, z: 2.2 };
  const spots = doorSpots({ doorPieceId: 'doorway@1,4', rect: e.rect, parts: e.parts }, index)!;
  const things = [homeDoorInteractable('book', { profileId: 'ivy', ownerName: 'Ivy', doorPieceId: 'doorway@1,4' }, spots), homeDoorInteractable('letterbox', { profileId: 'ivy', ownerName: 'Ivy', doorPieceId: 'doorway@1,4' }, spots)];
  const inside = (p: Vec2) => p.x > 0.12 && p.x < 3.88 && p.z > 0.12 && p.z < 3.88;
  const walkable = (p: Vec2) => p.x > 0.55 && p.x < 3.45 && p.z > 0.55 && p.z < 3.45 && !builtRoom(index, e, 0, 0, me).solidAt(p, 0.1);
  /** The resolution, and where the old fallback walk (the bare ray on the ground) would go. */
  const run = (p: V3, yaw: number) => {
    const { o, d } = rayThrough(p, yaw);
    const t = o.y / -d.y;
    return { r: resolveIndoorClick(o, d, t, builtRoom(index, e, 0, yaw, me), things, walkable), ground: { x: o.x + d.x * t, z: o.z + d.z * t } };
  };
  const expectInside = ({ r, ground }: { r: IndoorClick; ground: Vec2 }, label: string) => {
    // Null keeps the old walk: only right when that lands on walkable floor in the room.
    if (!r) expect(walkable(ground), `${label}: old walk to (${ground.x.toFixed(2)}, ${ground.z.toFixed(2)})`).toBe(true);
    if (r?.kind === 'walk') expect(inside(r.at), `${label}: walk to (${r.at.x.toFixed(2)}, ${r.at.z.toFixed(2)})`).toBe(true);
    if (r?.kind === 'interact') expect(things.map((t) => t.id)).toContain(r.id);
  };

  it('a click on the far (north) wall, seen from the south, stays in the room', () => {
    for (const yaw of YAWS.filter((y) => Math.cos(y) > 0)) for (const x of [0.6, 2, 3.4]) for (const h of [0.6, 1.4, 2.2]) expectInside(run({ x, y: h, z: 0.13 }, yaw), `yaw ${yaw.toFixed(2)} x ${x} h ${h}`);
  });
  it('a click on the bed stays in the room, from every camera turn', () => {
    for (const yaw of YAWS) for (const h of [0.5, 0.95]) expectInside(run({ x: 2.5, y: h, z: 1 }, yaw), `yaw ${yaw.toFixed(2)} h ${h}`);
  });
  it('a click out through the doorway is still the ground outside', () => {
    for (const yaw of YAWS.filter((y) => Math.cos(y) < 0)) {
      const { d } = rayThrough({ x: 0, y: 0, z: 0 }, yaw);
      const t = 1.0 / -d.y; // from 1 m up in the doorway down to the ground outside
      const ground = { x: 1 + d.x * t, y: 0, z: 4 + d.z * t };
      expect(ground.z).toBeGreaterThan(4.2);
      expect(run(ground, yaw).r, `yaw ${yaw.toFixed(2)}`).toBeNull();
    }
  });
});

describe('another storey (a two-storey house with a stairwell; the Loft ladder)', () => {
  it('upstairs: a tap down the stairwell to the floor below is left to the storey route', () => {
    const index = indexOf(stairsHouse());
    const me = { x: SITE.x + 2, z: SITE.z + 2 };
    const e = enclosureAt(index, { ...me, y: BASE + STOREY + 0.05 })!;
    expect(e.storey).toBe(1);
    // The stairwell: west two columns, middle two rows (x -22..-18, z -1..3).
    const inWell = (p: Vec2) => p.x > SITE.x - 4 && p.x < SITE.x && p.z > SITE.z - 2 && p.z < SITE.z + 2;
    const walkable = (p: Vec2) => p.x > SITE.x - 3.5 && p.x < SITE.x + 3.5 && p.z > SITE.z - 3.5 && p.z < SITE.z + 3.5 && !inWell(p);
    let swallowed = 0;
    for (const yaw of YAWS) {
      // A ray that crosses this storey's floor plane inside the well, on down to the floor below.
      const c = { x: SITE.x - 2, y: BASE + STOREY, z: SITE.z };
      const { o, d } = rayThrough(c, yaw);
      const t = (o.y - BASE) / -d.y;
      const room = builtRoom(index, e, BASE + STOREY, yaw, me);
      expect(resolveIndoorClick(o, d, t, room, [], walkable, true), `yaw ${yaw.toFixed(2)}`).toBeNull();
      if (resolveIndoorClick(o, d, t, room, [], walkable, false)) swallowed++;
    }
    // Unflagged, such rays would have become a walk on this storey (what the flag prevents).
    expect(swallowed).toBeGreaterThan(0);
  });

  it('downstairs: the ladder is never a wall or a thing here (its own pick and climb)', () => {
    const ladder = ladderPiece(0);
    const index = new PieceIndex();
    for (const p of [...loftRoom(), ladder]) index.add(p);
    const me = { x: -17, z: 2 };
    const e = enclosureAt(index, { ...me, y: ladder.y + 0.05 })!;
    expect(e).not.toBeNull();
    const room = builtRoom(index, e, ladder.y, BASE_YAW, me);
    for (const h of [0.4, 1.2, 2.0]) expect(room.solidAt({ x: ladder.x, z: ladder.z }, ladder.y + h)).toBeNull();
    expect(clickableIndoors({ id: 'bp:x', kind: 'ladder' } as unknown as Interactable)).toBe(false);
  });
});

describe('an indoor use from a touch tap and a jump double-tap (Brief JP)', () => {
  // The call site: a touch tap whose indoor resolution is a use schedules it for DOUBLE_TAP_MS; every
  // newer tap (the second tap of a double-tap, which jumps) cancels it first.
  it('a single tap still uses the thing, after the double-tap window', () => {
    vi.useFakeTimers();
    try {
      const use = vi.fn();
      const gate = new DeferredIndoorUse();
      gate.schedule(use, DOUBLE_TAP_MS);
      vi.advanceTimersByTime(DOUBLE_TAP_MS - 1);
      expect(use).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(use).toHaveBeenCalledTimes(1);
      expect(gate.cancel()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
  it('the second tap of a double-tap cancels it: the jump happens, no panel under it', () => {
    vi.useFakeTimers();
    try {
      const use = vi.fn();
      const gate = new DeferredIndoorUse();
      gate.schedule(use, DOUBLE_TAP_MS);
      vi.advanceTimersByTime(DOUBLE_TAP_MS / 2);
      expect(gate.cancel()).toBe(true); // the second tap
      vi.advanceTimersByTime(DOUBLE_TAP_MS * 2);
      expect(use).not.toHaveBeenCalled();
      // A newer use replaces an older one (only the latest tap counts).
      const a = vi.fn();
      const b = vi.fn();
      gate.schedule(a, DOUBLE_TAP_MS);
      gate.schedule(b, DOUBLE_TAP_MS);
      vi.advanceTimersByTime(DOUBLE_TAP_MS);
      expect(a).not.toHaveBeenCalled();
      expect(b).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a ray that grazes furniture and goes on out of the room', () => {
  // A 4 x 4 room (x, z in 0..4, floor at 0, walls 2.6 high); a 0.8 m block of furniture 1 m high at
  // (3, 2); the camera looking along +x and down. Leaving the room: through an opening (built rooms:
  // any gap that is not a solid wall) or through a wall slab at x 3.9..4.24.
  const box = (p: Vec2, y: number) => p.x >= 2.6 && p.x <= 3.4 && p.z >= 1.6 && p.z <= 2.4 && y <= 1;
  const room = (wallAtExit: boolean) => ({
    contains: (p: Vec2) => p.x >= 0 && p.x <= 4 && p.z >= 0 && p.z <= 4,
    floorY: 0,
    top: 2.6,
    wallReach: 0,
    solidAt: (p: Vec2, y: number) => (box(p, y) ? ('thing' as const) : wallAtExit && p.x >= 3.9 && p.x <= 4.24 && y <= 2.6 ? ('wall' as const) : null),
    opening: () => true,
  });
  const walkable = (p: Vec2) => p.x > 0.5 && p.x < 3.5 && p.z > 0.5 && p.z < 3.5 && !box(p, 0);
  const d = { x: Math.cos(ELEVATION), y: -Math.sin(ELEVATION), z: 0 };
  // Just under the block's far top edge (x 3.39, y 0.99), on down to the ground beyond x 4.
  const through = { x: 3.39, y: 0.99, z: 2 };
  const o = { x: through.x - d.x * 10, y: through.y - d.y * 10, z: through.z };
  const tEnd = o.y / -d.y;

  it('out through an opening: the old walk (no "stay" on an open floor tap upstairs)', () => {
    expect(o.x + d.x * tEnd).toBeGreaterThan(4);
    expect(resolveIndoorClick(o, d, tEnd, room(false), [], walkable)).toBeNull();
  });
  it('out through a wall: stays inside (walks to the last free spot before the furniture)', () => {
    const r = resolveIndoorClick(o, d, tEnd, room(true), [], walkable);
    expect(r?.kind).toBe('walk');
    if (r?.kind === 'walk') expect(r.at.x).toBeLessThan(2.6);
  });
});
