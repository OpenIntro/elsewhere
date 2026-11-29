/**
 * Clicks / taps from inside a room (a walk-in interior or a built room) that the
 * anchor pick (`pickAt`) missed. The fallback ground point marches the camera
 * ray against the floor only, so a click on something tall against a far wall
 * (the Post House pigeonholes, a shelf, a hearth) passes through it and the
 * wall and lands on the ground behind the building: the walk there went out of
 * the door and round the back. Here the ray is followed through the room from
 * the top of its walls: the first thing it meets (a piece of furniture, a far
 * wall) is what was clicked. Something to use by that spot is used (the usual
 * walk-and-interact, server reach checks unchanged); otherwise the walk ends at
 * the last walkable spot inside the room along the ray. A click that leaves
 * through a doorway, or lands on the room's own floor, is left as it was.
 */
import { Raycaster, Vector2 } from 'three';
import {
  CONFIG,
  INTERACTABLES,
  PIECES,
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
import { view3d } from './picking.js';

export type V3 = { x: number; y: number; z: number };

export interface IndoorRoom {
  /** Inside the room's walls (horizontally). */
  contains(p: Vec2): boolean;
  floorY: number;
  /** Top of the room's walls. */
  top: number;
  /** Something solid in the room at this point and height (furniture, a built wall). */
  solidAt(p: Vec2, y: number): boolean;
  /** Leaving the room here goes out through an opening (its door), not into a wall. */
  opening(p: Vec2, y: number): boolean;
}

export type IndoorClick = { kind: 'interact'; id: string } | { kind: 'walk'; at: Vec2 } | { kind: 'stay' } | null;

/** A thing within this distance (horizontal) of where the ray met furniture / a wall is what was clicked. */
export const INDOOR_ASSOCIATE = 1.5;
const STEP = 0.04;

/** What can be clicked by its body here: not seats (their anchor is the seat), keepers (their character), doors or secrets. */
export function clickableIndoors(it: Interactable): boolean {
  return it.kind !== 'door' && it.kind !== 'hidden' && it.kind !== 'keeper' && !isSeatInteractable(it);
}

/**
 * The pure part. `o`/`d`: the camera ray (d unit, pointing down), `tEnd`: where it meets the ground the
 * old fallback would walk to. Null = leave the click to the ground fallback (the ray never went
 * through the room, left through its door, or reached a walkable spot on its floor).
 */
export function resolveIndoorClick(o: V3, d: V3, tEnd: number, room: IndoorRoom, candidates: readonly Interactable[], walkable: (p: Vec2) => boolean): IndoorClick {
  if (!(d.y < 0)) return null;
  let entered = false;
  let lastFree: Vec2 | null = null;
  let last: Vec2 | null = null;
  let hit: Vec2 | null = null;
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
    if (!inRoom) {
      if (room.opening(p, y)) return null;
      hit = p;
      break;
    }
    if (room.solidAt(p, y)) {
      hit = p;
      break;
    }
    last = p;
    if (walkable(p)) lastFree = p;
  }
  if (!entered) return null;
  // Reached the room's floor: a walkable spot is the old walk; one by a wall / behind furniture (whose
  // nearest walkable cell can be the far side of the wall) walks to the last walkable spot before it.
  if (!hit) return !last || lastFree === last ? null : lastFree ? { kind: 'walk', at: lastFree } : null;
  let best: Interactable | null = null;
  let bestD = INDOOR_ASSOCIATE;
  for (const it of candidates) {
    if (!clickableIndoors(it) || !room.contains(it.position)) continue;
    const dd = Math.hypot(it.position.x - hit.x, it.position.z - hit.z);
    if (dd <= bestD) {
      bestD = dd;
      best = it;
    }
  }
  if (best) return { kind: 'interact', id: best.id };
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
    solidAt(p, y) {
      for (const f of solids) {
        if (y > room.floorY + f.height) continue;
        const s = f.shape!;
        if (s.type === 'circle') {
          if (Math.hypot(p.x - f.position.x, p.z - f.position.z) <= s.radius) return true;
        } else {
          const l = zoneLocal({ center: f.position, halfWidth: s.halfWidth, halfDepth: s.halfDepth, yaw: f.yaw }, p);
          if (Math.abs(l.x) <= s.halfWidth && Math.abs(l.z) <= s.halfDepth) return true;
        }
      }
      return false;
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
 * count up to their stub), leaving it anywhere but through a solid being an opening (a doorway).
 */
export function builtRoom<P extends PieceLike>(index: PieceIndex<P>, e: Enclosure, floorY: number, yaw: number, player: Vec2): IndoorRoom {
  const cut = new Set(cameraFacingWalls(e, yaw, index as unknown as PieceIndex<PieceLike>, player));
  const boxes: { x: number; z: number; hw: number; hd: number; yaw: number; y0: number; y1: number }[] = [];
  let top = floorY;
  for (const q of index.query({ minX: e.rect.minX - 0.5, maxX: e.rect.maxX + 0.5, minZ: e.rect.minZ - 0.5, maxZ: e.rect.maxZ + 0.5 })) {
    const def = PIECES[q.kind];
    if (q.level !== e.storey || !def.solid || def.layer === 'roof' || q.kind === 'floor') continue;
    const y1 = q.y + (cut.has(q.id) ? CUT_STUB : def.h);
    if (def.structural) top = Math.max(top, q.y + def.h);
    const qy = yawOfRot(q.rot);
    for (const b of def.colliders ?? [{ x: 0, z: 0, hw: def.w / 2, hd: def.d / 2 }]) {
      const o = rotateOffset({ x: b.x, z: b.z }, qy);
      boxes.push({ x: q.x + o.x, z: q.z + o.z, hw: b.hw, hd: b.hd, yaw: qy, y0: q.y, y1 });
    }
  }
  return {
    contains: (p) => inParts(e.parts, p),
    floorY,
    top: Math.max(top, floorY + 2.4),
    solidAt(p, y) {
      for (const b of boxes) {
        if (y < b.y0 || y > b.y1) continue;
        const l = zoneLocal({ center: { x: b.x, z: b.z }, halfWidth: b.hw, halfDepth: b.hd, yaw: b.yaw }, p);
        if (Math.abs(l.x) <= b.hw && Math.abs(l.z) <= b.hd) return true;
      }
      return false;
    },
    opening: () => true,
  };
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
  const walkable = (p: Vec2): boolean => {
    if (level > 0) return storeyGrid(level, p)?.walkableAt(p.x, p.z) ?? false;
    const g = navGrid();
    return g.ready ? g.walkableAt(p.x, p.z) : isWalkable(p, CONFIG.movement.playerRadius);
  };
  return resolveIndoorClick({ x: o.x, y: o.y, z: o.z }, { x: d.x, y: d.y, z: d.z }, tEnd, here.room, here.candidates, walkable);
}
