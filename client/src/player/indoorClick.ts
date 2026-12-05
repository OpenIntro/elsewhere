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
 * A click that leaves through the doorway is left as it was. A thing hung on a built wall (a menu
 * board) is clicked by its own board: the ray meeting it uses it.
 */
import { Raycaster, Vector2 } from 'three';
import {
  CONFIG,
  INTERACTABLES,
  PIECES,
  WALL_HALF,
  WALL_KINDS,
  enclosureAt,
  interiorAt,
  isSeatInteractable,
  isWalkable,
  mountCentre,
  pieceIdOfInteract,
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
import { levelStandHeight } from '../build/stairsState.js';
import { pieces } from '../build/store.js';
import { runtime } from '../state/runtime.js';
import { extraInteractables } from './extraInteractables.js';
import { interactableLevel } from './interaction.js';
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
  /** An interactable whose own body is here (a board hung on a built wall): the ray meeting it uses it. */
  usedAt?(p: Vec2, y: number): string | null;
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
    // A wall-mounted thing met before anything else is what was clicked (checked before the wall it hangs on).
    if (!hit) {
      const own = room.usedAt?.(p, y);
      if (own) return { kind: 'interact', id: own };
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

/** How far in front of a wall-mounted board its clickable body reaches (the ray samples every 4 cm). */
const MOUNT_PAD = 0.06;

/**
 * A built room as a room: the enclosure's parts, its storey's solid pieces (walls the cutaway cuts
 * count up to their stub), leaving it anywhere but through a solid being an opening (a doorway). A
 * bare wall hit is never a thing clicked (`wallReach` 0: the letterbox and the book stand on the floor,
 * not on a wall); a thing hung on a wall (cycle 07 QA, D2: a menu board, any `mount` piece among
 * `things`) is clicked by its own board (`usedAt`), unless the cutaway has cut its wall away.
 */
export function builtRoom<P extends PieceLike>(index: PieceIndex<P>, e: Enclosure, floorY: number, yaw: number, player: Vec2, things: readonly Interactable[] = []): IndoorRoom {
  const cut = new Set(cameraFacingWalls(e, yaw, index as unknown as PieceIndex<PieceLike>, player));
  const mounts: { id: string; x: number; z: number; hw: number; hd: number; yaw: number; y0: number; y1: number }[] = [];
  for (const it of things) {
    const q = index.get(pieceIdOfInteract(it.id) ?? '');
    const m = q ? PIECES[q.kind].mount : undefined;
    if (!q || !m || q.level !== e.storey) continue;
    // Its wall: the structural piece it hangs on (stored at the wall's centre). Cut away, the board goes with it.
    const wall = index.query({ minX: q.x, maxX: q.x, minZ: q.z, maxZ: q.z }, 0.01).find((w) => w.level === q.level && PIECES[w.kind].structural && Math.abs(w.x - q.x) < 1e-6 && Math.abs(w.z - q.z) < 1e-6);
    if (wall && cut.has(wall.id)) continue;
    const qy = yawOfRot(q.rot);
    const c = mountCentre(q.kind, q.x, q.z, q.rot);
    // From the wall's centre line out to a little in front of the board's face.
    const hd = (WALL_HALF + m.depth + MOUNT_PAD) / 2;
    const off = hd - (WALL_HALF + m.depth / 2);
    mounts.push({ id: it.id, x: c.x + Math.sin(qy) * off, z: c.z + Math.cos(qy) * off, hw: PIECES[q.kind].w / 2, hd, yaw: qy, y0: q.y + m.y0, y1: q.y + m.y1 });
  }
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
    usedAt(p, y) {
      for (const b of mounts) {
        if (y < b.y0 || y > b.y1) continue;
        const l = zoneLocal({ center: { x: b.x, z: b.z }, halfWidth: b.hw, halfDepth: b.hd, yaw: b.yaw }, p);
        if (Math.abs(l.x) <= b.hw && Math.abs(l.z) <= b.hd) return b.id;
      }
      return null;
    },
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

/**
 * The room a player at `lp` is in and what can be used in it (null outdoors). Its floor is the storey's
 * floor under the player (cycle 07 QA, D4: not the player's own height — perched on a table, a tap on the
 * floor in front of it is measured from the floor, not from the tabletop). What can be used: the walk-in's
 * things, or in a built room the extra interactables on the player's storey (a home's letterbox and guest
 * book on the ground floor, menu boards; built seats are not clicked by body).
 */
export function roomOf(lp: Vec2 & { y: number; level?: number }, yaw: number): { room: IndoorRoom; candidates: readonly Interactable[] } | null {
  const level = lp.level ?? 0;
  const me = { x: lp.x, z: lp.z };
  const town = level === 0 ? interiorAt(me) : null;
  if (town) return { room: townRoom(town), candidates: INTERACTABLES };
  if (!pieces.index.size) return null;
  const e = enclosureAt(pieces.index, { x: lp.x, z: lp.z, y: storeyProbeY(pieces.index, lp, level) });
  if (!e || e.storey !== level || !inParts(e.parts, me)) return null;
  const candidates = extraInteractables(lp.x, lp.z, 30).filter((it) => interactableLevel(it.id) === level);
  return { room: builtRoom(pieces.index, e, levelStandHeight(lp.x, lp.z, level), yaw, me, candidates), candidates };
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
  const here = roomOf(lp, runtime.view.yaw);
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
