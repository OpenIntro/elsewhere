/**
 * Screen ↔ world helpers that do not raycast the scene graph:
 *  - groundFromScreen: camera ray marched against the shared groundHeight
 *    (exactly the surface collision uses), refined by bisection.
 *  - worldToScreen: projection to client pixels.
 *  - pickAt: nearest interactable / remote player under a screen point
 *    (projected anchors within a touch-friendly pixel radius). Brief YT: also the snow yeti (a creature,
 *    never a player) at its render pose, anchors at 1.0 m and 1.9 m; players win close ties.
 * The active camera + canvas are registered by PlayerSystems.
 */
import { Raycaster, Vector2, Vector3, type Camera } from 'three';
import { BUILDINGS, CONFIG, INTERACTABLES, INTERIORS, PIECES, PIECE_INTERACT_PREFIX, enclosureAt, footprintPartsOf, getInteractable, isWalkable, parseRoofParams, pieceIdOfInteract, footprintOf, groundHeight, mountCentre, pieceTop, roofRise, standTopOf, terrainHeight, zoneLocal, type Building, type Interactable, type PieceIndex, type PieceLike, type Vec2 } from '@elsewhere/shared';
import { cutawayView } from '../build/builtCutaway.js';
import { pieces } from '../build/store.js';
import { useGameStore } from '../state/gameStore.js';
import { isHiddenIndoors, roofFade } from '../world/cutawayRuntime.js';
import { runtime } from '../state/runtime.js';
import { extraInteractables } from './extraInteractables.js';
import { interactableAnchorY, interactableLevel } from './interaction.js';
import { yetiTargetable } from '../net/yeti.js';

export const view3d: { camera: Camera | null; canvas: HTMLElement | null } = { camera: null, canvas: null };

const ray = new Raycaster();
const ndc = new Vector2();
const tmp = new Vector3();

/** Ground point under client (x, y), or null if the ray misses (it never should on the island). */
export function groundFromScreen(clientX: number, clientY: number, out: Vec2 = { x: 0, z: 0 }): Vec2 | null {
  const cam = view3d.camera;
  const el = view3d.canvas;
  if (!cam || !el) return null;
  const r = el.getBoundingClientRect();
  ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, cam);
  const o = ray.ray.origin;
  const d = ray.ray.direction;
  const above = (t: number) => o.y + d.y * t - groundHeight(o.x + d.x * t, o.z + d.z * t);
  let t0 = 0;
  if (above(0) <= 0) return null;
  const step = 0.5;
  for (let t = step; t < 400; t += step) {
    if (above(t) <= 0) {
      let lo = t0;
      let hi = t;
      for (let i = 0; i < 10; i++) {
        const m = (lo + hi) / 2;
        if (above(m) > 0) lo = m;
        else hi = m;
      }
      out.x = o.x + d.x * hi;
      out.z = o.z + d.z * hi;
      return out;
    }
    t0 = t;
  }
  return null;
}

/**
 * Brief ST: the walkable spot under a screen point on the storey it hits. The camera ray is tested
 * against the tops of the built floors (every storey, the analytic equivalent of raycasting the
 * floor instances) and the ground; the nearest visible hit wins. A floor counts when the cutaway
 * does not hide it, it is no higher than one storey above you, and (above your storey) nothing
 * built covers it. Ground-storey floors count too (cycle 07 QA, D1): in a house on a stone
 * foundation the boards stand well above the slope, and the ground under them is not the spot the
 * tap shows (it can lie under the far wall or outside it). Without built floors this is
 * `groundFromScreen` at level 0.
 */
export function storeyFromScreen(clientX: number, clientY: number): (Vec2 & { level: number }) | null {
  const g = groundFromScreen(clientX, clientY);
  const index = pieces.index;
  if (!index.size) return g ? { x: g.x, z: g.z, level: 0 } : null;
  const o = ray.ray.origin;
  const d = ray.ray.direction;
  const lp = runtime.localPlayer;
  return pickStorey({ x: o.x, y: o.y, z: o.z }, { x: d.x, y: d.y, z: d.z }, index, lp.level ?? 0, g, cutawayView.hidden, lp.ready ? { x: lp.x, z: lp.z } : g);
}

/**
 * Brief JP: the point on a standable top (crate, table, counter…) under a screen point, within `reach`
 * of you on the ground storey, or null. A double-tap on a top aims the jump at it (the camera ray is
 * tested against each nearby top's plane; the nearest hit in front of the ground wins).
 */
export function standTopFromScreen(clientX: number, clientY: number, reach = CONFIG.jump.distance + 1.5): Vec2 | null {
  const g = groundFromScreen(clientX, clientY);
  const lp = runtime.localPlayer;
  if (!lp.ready || (lp.level ?? 0) !== 0 || !pieces.index.size) return null;
  const o = ray.ray.origin;
  const d = ray.ray.direction;
  if (d.y >= 0) return null;
  let bestT = g ? (g.x - o.x) * d.x + (groundHeight(g.x, g.z) - o.y) * d.y + (g.z - o.z) * d.z : Infinity;
  let best: Vec2 | null = null;
  for (const q of pieces.index.query({ minX: lp.x - reach, maxX: lp.x + reach, minZ: lp.z - reach, maxZ: lp.z + reach })) {
    const h = standTopOf(q);
    if (h === null) continue;
    const t = (h - o.y) / d.y;
    if (!(t > 0) || t >= bestT) continue;
    const p = { x: o.x + d.x * t, z: o.z + d.z * t };
    if (!inRect(footprintOf(q), p)) continue;
    best = p;
    bestT = t;
  }
  return best;
}

/** The pure part of `storeyFromScreen` (tests): ray origin / direction, your level, the ground hit, ids the cutaway hides. */
export function pickStorey<P extends PieceLike>(o: { x: number; y: number; z: number }, d: { x: number; y: number; z: number }, index: PieceIndex<P>, myLevel: number, ground: Vec2 | null, hidden: ReadonlySet<string>, near: Vec2 | null): (Vec2 & { level: number }) | null {
  let best: (Vec2 & { level: number }) | null = ground ? { x: ground.x, z: ground.z, level: 0 } : null;
  let bestT = ground ? (ground.x - o.x) * d.x + (groundHeight(ground.x, ground.z) - o.y) * d.y + (ground.z - o.z) * d.z : Infinity;
  if (!near || d.y >= 0) return best;
  const top = Math.min(CONFIG.building.maxLevel, myLevel + 1);
  const heights = new Map<string, { level: number; h: number }>();
  for (const q of index.query({ minX: near.x - 30, maxX: near.x + 30, minZ: near.z - 30, maxZ: near.z + 30 })) {
    if (q.kind !== 'floor' || q.level > top) continue;
    const h = pieceTop(q);
    heights.set(`${q.level}:${h}`, { level: q.level, h });
  }
  for (const { level, h } of heights.values()) {
    const t = (h - o.y) / d.y;
    if (!(t > 0) || t >= bestT) continue;
    const p = { x: o.x + d.x * t, z: o.z + d.z * t };
    const tile = index.query({ minX: p.x, maxX: p.x, minZ: p.z, maxZ: p.z }, 0.01).find((q) => q.kind === 'floor' && q.level === level && Math.abs(pieceTop(q) - h) < 1e-6 && inRect(footprintOf(q), p));
    if (!tile || hidden.has(tile.id)) continue;
    if (level > myLevel && index.query({ minX: p.x, maxX: p.x, minZ: p.z, maxZ: p.z }, 0.01).some((q) => q.level > level && (q.kind === 'floor' || PIECES[q.kind].layer === 'roof') && !hidden.has(q.id) && inRect(footprintOf(q), p))) continue;
    best = { x: p.x, z: p.z, level };
    bestT = t;
  }
  return best;
}
const inRect = (r: { minX: number; maxX: number; minZ: number; maxZ: number }, p: Vec2) => p.x >= r.minX && p.x <= r.maxX && p.z >= r.minZ && p.z <= r.maxZ;

// ---------------------------------------------------------------------------
// Brief QL: a tap on a closed roof is a tap on the building (walk to its door, stop outside)
// ---------------------------------------------------------------------------

/**
 * The roof each town building is drawn with (client/src/world/arch/{walkin,buildings}.ts): its rise above
 * the wall top, which way the ridge runs in the building's frame (`x` = along local X, the slopes face
 * front and back; `z` = along local Z; `hip` = a pavilion roof; `gambrel` = House 4's, a steep skirt to
 * 1.2 m then a shallow cap), the eave overhang, and how far above the wall top it starts.
 */
export interface TownRoof {
  rise: number;
  ridge: 'x' | 'z' | 'hip' | 'gambrel';
  overhang: number;
  lift: number;
}
export const TOWN_ROOFS: Readonly<Record<string, TownRoof>> = {
  cafe: { rise: 2.4, ridge: 'x', overhang: 0.55, lift: 0 },
  general_store: { rise: 1.9, ridge: 'z', overhang: 0.4, lift: 0 },
  town_hall: { rise: 4.0, ridge: 'hip', overhang: 0.45, lift: 0.15 },
  workshop: { rise: 2.9, ridge: 'z', overhang: 0.5, lift: 0 },
  house_1: { rise: 2.8, ridge: 'x', overhang: 0.5, lift: 0 },
  house_2: { rise: 2.4, ridge: 'hip', overhang: 0.45, lift: 0 },
  house_3: { rise: 2.3, ridge: 'z', overhang: 0.7, lift: -0.1 },
  house_4: { rise: 2.35, ridge: 'gambrel', overhang: 0.35, lift: 0 },
  house_5: { rise: 2.0, ridge: 'x', overhang: 0.45, lift: 0 },
  boathouse: { rise: 1.9, ridge: 'z', overhang: 0.45, lift: 0 },
};
const DEFAULT_ROOF: TownRoof = { rise: 2, ridge: 'x', overhang: 0.4, lift: 0 };

/** Height of a town roof above its eave line at local (lx, lz) — 0 at the eaves, `rise` on the ridge; null outside it. */
export function townRoofHeight(b: { width: number; depth: number }, s: TownRoof, lx: number, lz: number): number | null {
  const hw = b.width / 2 + s.overhang;
  const hd = b.depth / 2 + s.overhang;
  const ax = Math.abs(lx);
  const az = Math.abs(lz);
  if (ax > hw || az > hd) return null;
  switch (s.ridge) {
    case 'x':
      return s.rise * (1 - az / hd);
    case 'z':
      return s.rise * (1 - ax / hw);
    case 'hip': {
      const run = Math.min(hw, hd);
      return s.rise * Math.min(1, (hw - ax) / run, (hd - az) / run);
    }
    case 'gambrel':
      return Math.min(s.rise, 1.2 + (s.rise - 1.2) * (1 - az / hd));
  }
}

export interface RoofTarget {
  kind: 'town' | 'built';
  /** The building id (town) or the roof piece id (built). */
  id: string;
  /** Where to walk: outside the door / doorway. */
  approach: Vec2;
  /** Ray parameter of the roof hit. */
  t: number;
}

export interface RoofWorld<P extends PieceLike> {
  /** Town buildings (default BUILDINGS). */
  buildings?: readonly Building[];
  /** True when that building's roof is open for this viewer (you are inside it). */
  isOpen(buildingId: string): boolean;
  /** Player-built pieces and the ids the built cutaway hides right now. */
  index?: PieceIndex<P> | null;
  hidden?: ReadonlySet<string>;
  /** Where you stand (the nearest door / the wall facing you). */
  player?: Vec2 | null;
  /** Walkability of an approach point (default: the shared collision at the player radius). */
  walkable?(p: Vec2): boolean;
}

const MARCH = 0.05;
/** How far below the wall top a roof's eaves still count as roof. */
const EAVE_DROP = 0.3;
/** A built room's approach: this far out from the doorway's centre line along its normal. */
export const DOORWAY_OUT = 0.8;

/** The first hit of the ray (o + t·d, d pointing down) on a closed town roof before `maxT`. */
function townRoofHit(o: { x: number; y: number; z: number }, d: { x: number; y: number; z: number }, maxT: number, b: Building): number | null {
  const s = TOWN_ROOFS[b.id] ?? DEFAULT_ROOF;
  const y0 = terrainHeight(b.position.x, b.position.z) + b.height + s.lift;
  const t0 = Math.max(0, (y0 + s.rise - o.y) / d.y);
  const t1 = Math.min(maxT, (y0 - EAVE_DROP - o.y) / d.y);
  if (!(t1 > t0)) return null;
  // Quick reject: the ray's span over the roof's height band misses the building's circle.
  const reach = Math.hypot(b.width / 2, b.depth / 2) + s.overhang;
  const ax = o.x + d.x * t0 - b.position.x;
  const az = o.z + d.z * t0 - b.position.z;
  const bx = o.x + d.x * t1 - b.position.x;
  const bz = o.z + d.z * t1 - b.position.z;
  const sx = bx - ax;
  const sz = bz - az;
  const l2 = sx * sx + sz * sz;
  const k = l2 > 1e-9 ? Math.max(0, Math.min(1, -(ax * sx + az * sz) / l2)) : 0;
  if (Math.hypot(ax + sx * k, az + sz * k) > reach) return null;
  const zone = { center: b.position, halfWidth: b.width / 2, halfDepth: b.depth / 2, yaw: b.yaw };
  for (let t = t0; t <= t1; t += MARCH) {
    const l = zoneLocal(zone, { x: o.x + d.x * t, z: o.z + d.z * t });
    const h = townRoofHeight(b, s, l.x, l.z);
    if (h !== null && o.y + d.y * t <= y0 + h) return t;
  }
  return null;
}

/** Where a tap on a town building's roof walks: outside its door (enterable: the interior's `outside` point; else the door's spot). */
export function townApproach(b: Building, player: Vec2 | null): Vec2 | null {
  const it = INTERIORS.find((i) => i.buildingId === b.id);
  if (it && it.doors.length) {
    let best = it.doors[0]!;
    if (player) for (const dr of it.doors) if (Math.hypot(dr.outside.x - player.x, dr.outside.z - player.z) < Math.hypot(best.outside.x - player.x, best.outside.z - player.z)) best = dr;
    return { x: best.outside.x, z: best.outside.z };
  }
  const door = getInteractable(b.doorId);
  return door ? { x: door.position.x, z: door.position.z } : null;
}

/** Ray parameter where the ray enters an axis-aligned box, or null. */
function boxHit(o: { x: number; y: number; z: number }, d: { x: number; y: number; z: number }, min: [number, number, number], max: [number, number, number]): number | null {
  let t0 = 0;
  let t1 = Infinity;
  const os = [o.x, o.y, o.z];
  const ds = [d.x, d.y, d.z];
  for (let i = 0; i < 3; i++) {
    const oi = os[i]!;
    const di = ds[i]!;
    if (Math.abs(di) < 1e-12) {
      if (oi < min[i]! || oi > max[i]!) return null;
      continue;
    }
    let a = (min[i]! - oi) / di;
    let b = (max[i]! - oi) / di;
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, b);
    if (t0 > t1) return null;
  }
  return t0;
}

/** Height of a built roof piece above its base (a house roof: its rise plus the fascia; a roof tile: its catalog height). */
function builtRoofHeight(q: PieceLike): { h: number; overhang: number } {
  if (PIECES[q.kind].param === 'roof') {
    const r = parseRoofParams(q.params);
    if (r) return { h: roofRise(r) + 0.2, overhang: r.overhang };
  }
  return { h: PIECES[q.kind].h, overhang: 0 };
}

/**
 * Where a tap on a built roof walks: outside the doorway of the room under it (0.8 m out along its normal;
 * the one nearest you), else the nearest walkable point outside the wall facing you. The room is the
 * ground-storey room under the roof (you arrive from the ground), else the storey right under it. Null
 * when the roof covers no room (a roof on pillars: the tap walks under it as before).
 */
export function builtApproach<P extends PieceLike>(index: PieceIndex<P>, roof: PieceLike, player: Vec2 | null, walkable: (p: Vec2) => boolean): Vec2 | null {
  const f = footprintPartsOf(roof)[0]!;
  const c = { x: (f.minX + f.maxX) / 2, z: (f.minZ + f.maxZ) / 2 };
  const e = enclosureAt(index, c) ?? (roof.level > 1 ? enclosureAt(index, { ...c, y: roof.y - CONFIG.building.storeyHeight + 0.05 }) : null);
  if (!e) return null;
  const from = player ?? c;
  const near = (a: Vec2 | null, b: Vec2) => !a || Math.hypot(b.x - from.x, b.z - from.z) < Math.hypot(a.x - from.x, a.z - from.z);
  let best: Vec2 | null = null;
  for (const w of e.walls) {
    if (w.kind !== 'doorway') continue;
    const q = index.get(w.id);
    const n = w.normals[0];
    if (!q || !n) continue;
    const p = { x: q.x + n.x * DOORWAY_OUT, z: q.z + n.z * DOORWAY_OUT };
    if (near(best, p)) best = p;
  }
  if (best) return best;
  // No doorway: the walls whose outside faces you, the nearest walkable point out from one of them.
  for (const w of e.walls) {
    const q = index.get(w.id);
    if (!q) continue;
    for (const n of w.normals) {
      if ((from.x - q.x) * n.x + (from.z - q.z) * n.z <= 0) continue;
      for (let out = DOORWAY_OUT; out <= 2.4; out += 0.4) {
        const p = { x: q.x + n.x * out, z: q.z + n.z * out };
        if (!walkable(p)) continue;
        if (near(best, p)) best = p;
        break;
      }
    }
  }
  return best;
}

/**
 * Brief QL, the pure part of `roofFromScreen` (tests): the closed roof a camera ray (origin `o`, unit
 * direction `d`) meets before `groundT`, as the building and where to walk for it, or null. Town
 * buildings count unless their roof is open for you (`isOpen`: you are inside); built roofs count unless
 * the built cutaway hides them (the room you are in). The nearest hit wins.
 */
export function pickRoof<P extends PieceLike>(o: { x: number; y: number; z: number }, d: { x: number; y: number; z: number }, groundT: number, world: RoofWorld<P>): RoofTarget | null {
  if (d.y >= 0) return null;
  const player = world.player ?? null;
  let best: { kind: 'town'; b: Building; t: number } | { kind: 'built'; q: P; t: number } | null = null;
  let bestT = groundT;
  for (const b of world.buildings ?? BUILDINGS) {
    if (world.isOpen(b.id)) continue;
    const t = townRoofHit(o, d, bestT, b);
    if (t !== null && t < bestT) {
      best = { kind: 'town', b, t };
      bestT = t;
    }
  }
  const index = world.index;
  if (index && index.size) {
    const hidden = world.hidden ?? new Set<string>();
    // The ray between the highest built roof (a few storeys up) and the ground / the hit so far.
    const top = (CONFIG.building.maxLevel + 1) * CONFIG.building.storeyHeight + 4;
    const tTop = Math.max(0, (top - o.y) / d.y);
    const tEnd = Number.isFinite(bestT) ? bestT : tTop + 200;
    const xs = [o.x + d.x * tTop, o.x + d.x * tEnd];
    const zs = [o.z + d.z * tTop, o.z + d.z * tEnd];
    for (const q of index.query({ minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) }, 4)) {
      if (PIECES[q.kind].layer !== 'roof' || hidden.has(q.id)) continue;
      const { h, overhang } = builtRoofHeight(q);
      for (const r of footprintPartsOf(q)) {
        const t = boxHit(o, d, [r.minX - overhang, q.y - 0.1, r.minZ - overhang], [r.maxX + overhang, q.y + h, r.maxZ + overhang]);
        if (t !== null && t < bestT) {
          best = { kind: 'built', q, t };
          bestT = t;
        }
      }
    }
  }
  if (!best) return null;
  // The ray's ground point inside another built room (one this roof is not over: a hut behind the roof,
  // entered through its doorway) is a tap into that room, as before (hard constraint 2: clicks through a
  // doorway unchanged); the storey / ground pick takes it.
  if (index && index.size && Number.isFinite(groundT)) {
    const room = enclosureAt(index, { x: o.x + d.x * groundT, z: o.z + d.z * groundT });
    if (room && (best.kind === 'town' || !room.above.includes(best.q.id))) return null;
  }
  if (best.kind === 'town') {
    const approach = townApproach(best.b, player);
    return approach ? { kind: 'town', id: best.b.id, approach, t: best.t } : null;
  }
  const walkable = world.walkable ?? ((p: Vec2) => isWalkable(p));
  const approach = builtApproach(index!, best.q, player, walkable);
  return approach ? { kind: 'built', id: best.q.id, approach, t: best.t } : null;
}

/**
 * Brief QL: the closed roof under a screen point (town buildings you are not inside; built roofs the
 * cutaway does not hide), when the camera ray meets it before the ground, with the point outside its
 * door to walk to. Null otherwise (the tap goes on to the storey / ground pick as before).
 */
export function roofFromScreen(clientX: number, clientY: number): RoofTarget | null {
  const g = groundFromScreen(clientX, clientY);
  if (!view3d.camera || !view3d.canvas) return null;
  const o = ray.ray.origin;
  const d = ray.ray.direction;
  const groundT = g ? (g.x - o.x) * d.x + (groundHeight(g.x, g.z) - o.y) * d.y + (g.z - o.z) * d.z : Infinity;
  const lp = runtime.localPlayer;
  return pickRoof({ x: o.x, y: o.y, z: o.z }, { x: d.x, y: d.y, z: d.z }, groundT, {
    isOpen: (id) => roofFade(id) >= 0.5,
    index: pieces.index,
    hidden: cutawayView.hidden,
    player: lp.ready ? { x: lp.x, z: lp.z } : null,
  });
}

/** Project a world point to client pixels. Returns null when behind the camera / no camera. */
export function worldToScreen(x: number, y: number, z: number, out: { x: number; y: number } = { x: 0, y: 0 }): { x: number; y: number } | null {
  const cam = view3d.camera;
  const el = view3d.canvas;
  if (!cam || !el) return null;
  const r = el.getBoundingClientRect();
  tmp.set(x, y, z).project(cam);
  if (tmp.z > 1 || tmp.z < -1) return null;
  out.x = r.left + ((tmp.x + 1) / 2) * r.width;
  out.y = r.top + ((1 - tmp.y) / 2) * r.height;
  return out;
}

/**
 * Cycle 07 QA, D2: where a thing hung on a built wall (a menu board) is drawn — the middle of its board
 * on the wall face — as a second pick anchor next to the usual one in front of it. Null for anything
 * else, or when the cutaway has taken the board away with its wall.
 */
export function mountedAnchor(it: Interactable): { x: number; y: number; z: number } | null {
  if (!it.id.startsWith(PIECE_INTERACT_PREFIX)) return null;
  const q = pieces.index.get(pieceIdOfInteract(it.id) ?? '');
  const m = q ? PIECES[q.kind].mount : undefined;
  if (!q || !m || cutawayView.hidden.has(q.id)) return null;
  const c = mountCentre(q.kind, q.x, q.z, q.rot);
  return { x: c.x, y: q.y + (m.y0 + m.y1) / 2, z: c.z };
}

export type Pick = { kind: 'interactable'; target: Interactable; px: number } | { kind: 'player'; sessionId: string; at: Vec2; px: number } | { kind: 'yeti'; at: Vec2; px: number } | null;

const scr = { x: 0, y: 0 };
/** What is under a screen point (projected anchors). Players win close ties. */
export function pickAt(clientX: number, clientY: number, pointerType: string): Pick {
  const radius = pointerType === 'touch' ? 40 : 28;
  let best: Pick = null;
  let bestD = radius;
  const lp = runtime.localPlayer;
  const extra = lp.ready ? extraInteractables(lp.x, lp.z, 30) : [];
  for (const it of extra.length ? [...INTERACTABLES, ...extra] : INTERACTABLES) {
    if (it.kind === 'hidden') continue; // secrets are found by walking up to them, not by clicking
    if (interactableLevel(it.id) !== (lp.level ?? 0)) continue; // Brief ST: only things on your own level (LD: a ladder is on two)
    if (it.kind !== 'door' && isHiddenIndoors(it.position.x, it.position.z)) continue; // under a closed roof
    const y = interactableAnchorY(it) + 0.7;
    if (worldToScreen(it.position.x, y, it.position.z, scr)) {
      const d = Math.hypot(scr.x - clientX, scr.y - clientY);
      if (d < bestD) {
        bestD = d;
        best = { kind: 'interactable', target: it, px: d };
      }
    }
    // A board on a wall is also picked on the board itself (its face centre).
    const m = mountedAnchor(it);
    if (m && worldToScreen(m.x, m.y, m.z, scr)) {
      const d = Math.hypot(scr.x - clientX, scr.y - clientY);
      if (d < bestD) {
        bestD = d;
        best = { kind: 'interactable', target: it, px: d };
      }
    }
  }
  // Keepers (world characters): clicking one targets its talk spot across the counter.
  for (const it of INTERACTABLES) {
    if (it.kind !== 'keeper') continue;
    const p = runtime.keepers.get(it.keeperId)?.render;
    if (!p || !p.visible || isHiddenIndoors(p.x, p.z)) continue;
    for (const h of [0.9, 1.5]) {
      if (!worldToScreen(p.x, p.y + h, p.z, scr)) continue;
      const d = Math.hypot(scr.x - clientX, scr.y - clientY) - 6;
      if (d < bestD) {
        bestD = d;
        best = { kind: 'interactable', target: it, px: d };
      }
    }
  }
  // Brief YT: the snow yeti (from the ground storey only; never under a closed roof).
  const yeti = (lp.level ?? 0) === 0 ? yetiTargetable() : null;
  if (yeti && !isHiddenIndoors(yeti.x, yeti.z)) {
    const gy = groundHeight(yeti.x, yeti.z);
    for (const h of [1.0, 1.9]) {
      if (!worldToScreen(yeti.x, gy + h, yeti.z, scr)) continue;
      const d = Math.hypot(scr.x - clientX, scr.y - clientY);
      if (d < bestD) {
        bestD = d;
        best = { kind: 'yeti', at: { x: yeti.x, z: yeti.z }, px: d };
      }
    }
  }
  const local = useGameStore.getState().sessionId;
  for (const [id, r] of runtime.remotes) {
    if (id === local) continue;
    const p = r.render;
    if (!p || !p.visible) continue;
    if (isHiddenIndoors(p.x, p.z)) continue; // inside a building whose roof is closed for us
    // Character body spans ~0..1.8 m: test the torso and the head.
    for (const h of [0.9, 1.5]) {
      if (!worldToScreen(p.x, p.y + h, p.z, scr)) continue;
      const d = Math.hypot(scr.x - clientX, scr.y - clientY) - 6;
      if (d < bestD) {
        bestD = d;
        best = { kind: 'player', sessionId: id, at: { x: p.x, z: p.z }, px: d };
      }
    }
  }
  return best;
}
