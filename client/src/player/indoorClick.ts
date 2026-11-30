/**
 * Clicks / taps from inside a room (a walk-in interior or a built room) that the
 * anchor pick (`pickAt`) missed. The fallback ground point marches the camera
 * ray against the floor only, so a click on something tall against a far wall
 * (the Post House pigeonholes, a shelf, a hearth) passes through it and the
 * wall and lands on the ground behind the building: the walk there went out of
 * the door and round the back. Here the ray is followed through the room from
 * the top of its walls: the first thing it meets (a piece of furniture, a far
 * wall) is what was clicked. Something to use by that spot is used (the usual
 * walk-and-interact, server reach checks unchanged). Otherwise a click whose bare
 * ray ends on a reachable spot of the room's own floor walks there as before,
 * and any other walks to the last reachable spot inside the room along the ray.
 * A click that leaves through the doorway is left as it was.
 */
import { Raycaster, Vector2 } from 'three';
import {
  CONFIG,
  INTERACTABLES,
  PIECES,
  WALL_KINDS,
  enclosureAt,
  interiorAt,
  isSeatInteractable,
  isWalkable,
  rotateOffset,
  yawOfRot,
  zoneContains,
  zoneLocal,
  type Enclosure,
  type Interactable,
  type Interior,
  type PieceIndex,
  type PieceLike,
  type Rect,
  type Vec2,
} from '@elsewhere/shared';
import { CUT_STUB, cameraFacingWalls, storeyProbeY } from '../build/builtCutaway.js';
import { pieces } from '../build/store.js';
import { runtime } from '../state/runtime.js';
import { extraInteractables } from './extraInteractables.js';
import { navGrid, storeyGrid } from './navigation.js';
import type { NavGrid } from './pathfinding.js';
import { view3d } from './picking.js';

export type V3 = { x: number; y: number; z: number };

export interface IndoorRoom {
  /** Inside the room's walls (horizontally). */
  contains(p: Vec2): boolean;
  floorY: number;
  /** Top of the room's walls. */
  top: number;
  /** Something solid in the room at this point and height: furniture ('thing') or a built wall. */
  solidAt(p: Vec2, y: number): 'thing' | 'wall' | null;
  /** How near a wall hit a thing counts as clicked (hung on / standing against that wall). */
  wallReach: number;
  /** Leaving the room here goes out through an opening (its door), not into a wall. */
  opening(p: Vec2, y: number): boolean;
}

export type IndoorClick = { kind: 'interact'; id: string } | { kind: 'walk'; at: Vec2 } | { kind: 'stay' } | null;

/** A thing within this distance (horizontal) of where the ray met furniture is what was clicked. */
export const INDOOR_ASSOCIATE = 1.5;
/** The same for a walk-in's bare wall: things hung on / standing against it (a notice board, a mirror, nets). */
export const INDOOR_ASSOCIATE_WALL = 0.9;
const STEP = 0.04;

/**
 * What can be clicked by its body here: not seats (their anchor is the seat), keepers (their
 * character), doors, secrets or ladders (a way to another storey: its own pick and route).
 */
export function clickableIndoors(it: Interactable): boolean {
  return it.kind !== 'door' && it.kind !== 'hidden' && it.kind !== 'keeper' && it.kind !== 'ladder' && !isSeatInteractable(it);
}

/**
 * The pure part. `o`/`d`: the camera ray (d unit, pointing down), `tEnd`: where it meets the ground the
 * old fallback would walk to; `crossStorey`: that spot is on another storey (seen down a stairwell, a
 * ladder hatch or past a cut floor) — the storey route's to make unless the ray meets something on
 * this storey first. Null = leave the click to the ground fallback (the ray never went through the
 * room, left through its door, reached a walkable spot on its floor, or goes on to another storey).
 */
export function resolveIndoorClick(o: V3, d: V3, tEnd: number, room: IndoorRoom, candidates: readonly Interactable[], walkable: (p: Vec2) => boolean, crossStorey = false): IndoorClick {
  if (!(d.y < 0)) return null;
  let entered = false;
  /** Last walkable spot under the ray before it meets anything. */
  let lastFree: Vec2 | null = null;
  /** The first furniture / wall the ray meets, and whether it is a wall. */
  let hit: Vec2 | null = null;
  let wall = false;
  /** Where the bare ray (through furniture) ends: on this room's floor, or out through a wall / the door. */
  let out = false;
  let viaOpening = false;
  /** The bare ray went through a built wall (it is solid in the room's own solids). */
  let throughWall = false;
  let end: Vec2 | null = null;
  const t0 = Math.max(0, (o.y - room.top) / -d.y);
  for (let t = t0; t <= tEnd + STEP; t += STEP) {
    const y = o.y + d.y * t;
    if (y < room.floorY - 0.02) break;
    const p = { x: o.x + d.x * t, z: o.z + d.z * t };
    const inRoom = room.contains(p);
    if (!entered) {
      if (!inRoom) continue;
      entered = true;
    }
    const s = room.solidAt(p, y);
    if (s === 'wall') throughWall = true;
    if (!inRoom) {
      out = true;
      if (room.opening(p, y) && !throughWall) {
        if (!hit) return null; // out through the door: the ground outside, as before
        viaOpening = true;
      } else if (!hit) {
        hit = p;
        wall = true;
      }
      break;
    }
    if (!hit && s) {
      hit = p;
      wall = s === 'wall';
    }
    if (!hit && walkable(p)) lastFree = p;
    end = p;
  }
  if (!entered) return null;
  // The old walk is right when the bare ray ends on a walkable spot of this room's floor, or leaves it
  // through an opening (not through a wall). One by a wall / behind furniture (whose nearest walkable
  // cell can be the far side of the wall) or out through a wall is not.
  const floorOk = !out && !!end && walkable(end);
  if (!hit) return floorOk || crossStorey ? null : lastFree ? { kind: 'walk', at: lastFree } : null;
  let best: Interactable | null = null;
  let bestD = wall ? room.wallReach : INDOOR_ASSOCIATE;
  for (const it of candidates) {
    if (!clickableIndoors(it) || !room.contains(it.position)) continue;
    const dd = Math.hypot(it.position.x - hit.x, it.position.z - hit.z);
    if (dd <= bestD) {
      bestD = dd;
      best = it;
    }
  }
  if (best) return { kind: 'interact', id: best.id };
  if (floorOk || viaOpening) return null;
  return lastFree ? { kind: 'walk', at: lastFree } : { kind: 'stay' };
}

/** Clearance a ray sample keeps from a doorway's jambs to count as going out through it. */
const DOOR_SIDE = 0.1;
/** Top of a walk-in building's door opening above its floor. */
const DOOR_TOP = 2.2;

/** A walk-in interior as a room: its inner walls, furniture with a footprint, its door. */
export function townRoom(room: Interior): IndoorRoom {
  const solids = room.furniture.filter((f) => f.shape);
  const door = room.doors[0];
  return {
    contains: (p) => zoneContains(room.inner, p),
    floorY: room.floorY,
    top: room.floorY + room.wallHeight,
    wallReach: INDOOR_ASSOCIATE_WALL,
    solidAt(p, y) {
      for (const f of solids) {
        if (y > room.floorY + f.height) continue;
        const s = f.shape!;
        if (s.type === 'circle') {
          if (Math.hypot(p.x - f.position.x, p.z - f.position.z) <= s.radius) return 'thing';
        } else {
          const l = zoneLocal({ center: f.position, halfWidth: s.halfWidth, halfDepth: s.halfDepth, yaw: f.yaw }, p);
          if (Math.abs(l.x) <= s.halfWidth && Math.abs(l.z) <= s.halfDepth) return 'thing';
        }
      }
      return null;
    },
    opening(p, y) {
      if (!door || y > room.floorY + DOOR_TOP) return false;
      const l = zoneLocal(room.footprint, p);
      return l.z > 0 && Math.abs(l.x) <= door.width / 2 - DOOR_SIDE;
    },
  };
}

const inParts = (parts: readonly Rect[], p: Vec2) => parts.some((r) => p.x >= r.minX && p.x <= r.maxX && p.z >= r.minZ && p.z <= r.maxZ);

/**
 * A built room as a room: the enclosure's parts, its storey's solid pieces (walls the cutaway cuts
 * count up to their stub), leaving it anywhere but through a solid being an opening (a doorway). No
 * interactable hangs on a built wall (the letterbox and the book stand on the floor): a wall hit is
 * never a thing clicked.
 */
export function builtRoom<P extends PieceLike>(index: PieceIndex<P>, e: Enclosure, floorY: number, yaw: number, player: Vec2): IndoorRoom {
  const cut = new Set(cameraFacingWalls(e, yaw, index as unknown as PieceIndex<PieceLike>, player));
  const boxes: { x: number; z: number; hw: number; hd: number; yaw: number; y0: number; y1: number; wall: boolean }[] = [];
  let top = floorY;
  for (const q of index.query({ minX: e.rect.minX - 0.5, maxX: e.rect.maxX + 0.5, minZ: e.rect.minZ - 0.5, maxZ: e.rect.maxZ + 0.5 })) {
    const def = PIECES[q.kind];
    // Stairs and ladders lead to another storey: a tap on them is the storey route's, not a wall here.
    if (q.level !== e.storey || !def.solid || def.layer === 'roof' || q.kind === 'floor' || q.kind === 'stairs' || q.kind === 'ladder') continue;
    const y1 = q.y + (cut.has(q.id) ? CUT_STUB : def.h);
    if (def.structural) top = Math.max(top, q.y + def.h);
    const qy = yawOfRot(q.rot);
    for (const b of def.colliders ?? [{ x: 0, z: 0, hw: def.w / 2, hd: def.d / 2 }]) {
      const o = rotateOffset({ x: b.x, z: b.z }, qy);
      boxes.push({ x: q.x + o.x, z: q.z + o.z, hw: b.hw, hd: b.hd, yaw: qy, y0: q.y, y1, wall: WALL_KINDS.includes(q.kind) });
    }
  }
  return {
    contains: (p) => inParts(e.parts, p),
    floorY,
    top: Math.max(top, floorY + 2.4),
    wallReach: 0,
    solidAt(p, y) {
      for (const b of boxes) {
        if (y < b.y0 || y > b.y1) continue;
        const l = zoneLocal({ center: { x: b.x, z: b.z }, halfWidth: b.hw, halfDepth: b.hd, yaw: b.yaw }, p);
        if (Math.abs(l.x) <= b.hw && Math.abs(l.z) <= b.hd) return b.wall ? 'wall' : 'thing';
      }
      return null;
    },
    opening: () => true,
  };
}

/**
 * Walkable cells joined to `from`'s (a spot in a pocket behind a counter is not: the walk there would
 * end at the nearest cell that is, which can be outside the wall).
 */
export function reachableOn(grid: NavGrid, from: Vec2): (p: Vec2) => boolean {
  const start = grid.nearestCell(from.x, from.z, 0, 8);
  const comp = start >= 0 ? grid.comp[start]! : -1;
  return (p) => {
    const c = grid.colOf(p.x);
    const r = grid.rowOf(p.z);
    return grid.walkableCell(c, r) && grid.comp[grid.index(c, r)] === comp;
  };
}

/**
 * Brief JP interplay: an indoor "use" from a touch tap that may be the first of a jump double-tap waits
 * out the double-tap window, so a panel it opens never lands under the second tap; the jump (or any
 * newer tap) cancels it. A single tap still uses the thing, just that much later.
 */
export class DeferredIndoorUse {
  private timer: ReturnType<typeof setTimeout> | null = null;
  schedule(use: () => void, ms: number): void {
    this.cancel();
    this.timer = setTimeout(() => {
      this.timer = null;
      use();
    }, ms);
  }
  /** Drop a waiting use; true when there was one. */
  cancel(): boolean {
    if (!this.timer) return false;
    clearTimeout(this.timer);
    this.timer = null;
    return true;
  }
}

const ray = new Raycaster();
const ndc = new Vector2();

/** The local player's room and what can be used in it (null outdoors). */
function currentRoom(): { room: IndoorRoom; candidates: readonly Interactable[] } | null {
  const lp = runtime.localPlayer;
  const level = lp.level ?? 0;
  const me = { x: lp.x, z: lp.z };
  const town = level === 0 ? interiorAt(me) : null;
  if (town) return { room: townRoom(town), candidates: INTERACTABLES };
  if (!pieces.index.size) return null;
  const e = enclosureAt(pieces.index, { x: lp.x, z: lp.z, y: storeyProbeY(pieces.index, lp, level) });
  if (!e || e.storey !== level || !inParts(e.parts, me)) return null;
  // A home's letterbox and guest book stand on the ground floor (built seats are not clicked by body).
  return { room: builtRoom(pieces.index, e, lp.y, runtime.view.yaw, me), candidates: level === 0 ? extraInteractables(lp.x, lp.z, 30) : [] };
}

/**
 * A click at client (x, y) from inside a room that `pickAt` missed, given the spot the ground fallback
 * found (`storeyFromScreen`). Null: use that spot as before.
 */
export function indoorClick(clientX: number, clientY: number, ground: (Vec2 & { level: number }) | null): IndoorClick {
  const cam = view3d.camera;
  const el = view3d.canvas;
  const lp = runtime.localPlayer;
  if (!cam || !el || !lp.ready) return null;
  const here = currentRoom();
  if (!here) return null;
  const r = el.getBoundingClientRect();
  ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, cam);
  const o = ray.ray.origin;
  const d = ray.ray.direction;
  const level = lp.level ?? 0;
  const h = Math.hypot(d.x, d.z);
  const tEnd = ground && h > 1e-6 ? Math.hypot(ground.x - o.x, ground.z - o.z) / h : 1000;
  const me = { x: lp.x, z: lp.z };
  const grid = level > 0 ? storeyGrid(level, me) : navGrid();
  const walkable = grid?.ready ? reachableOn(grid, me) : level > 0 ? () => false : (p: Vec2) => isWalkable(p, CONFIG.movement.playerRadius);
  return resolveIndoorClick({ x: o.x, y: o.y, z: o.z }, { x: d.x, y: d.y, z: d.z }, tEnd, here.room, here.candidates, walkable, !!ground && ground.level !== level);
}
