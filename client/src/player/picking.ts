/**
 * Screen ↔ world helpers that do not raycast the scene graph:
 *  - groundFromScreen: camera ray marched against the shared groundHeight
 *    (exactly the surface collision uses), refined by bisection.
 *  - worldToScreen: projection to client pixels.
 *  - pickAt: nearest interactable / remote player under a screen point
 *    (projected anchors within a touch-friendly pixel radius).
 * The active camera + canvas are registered by PlayerSystems.
 */
import { Raycaster, Vector2, Vector3, type Camera } from 'three';
import { CONFIG, INTERACTABLES, PIECES, PIECE_INTERACT_PREFIX, pieceIdOfInteract, footprintOf, groundHeight, mountCentre, pieceTop, standTopOf, type Interactable, type PieceIndex, type PieceLike, type Vec2 } from '@elsewhere/shared';
import { cutawayView } from '../build/builtCutaway.js';
import { pieces } from '../build/store.js';
import { useGameStore } from '../state/gameStore.js';
import { isHiddenIndoors } from '../world/cutawayRuntime.js';
import { runtime } from '../state/runtime.js';
import { extraInteractables } from './extraInteractables.js';
import { interactableAnchorY, interactableLevel } from './interaction.js';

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

export type Pick = { kind: 'interactable'; target: Interactable; px: number } | { kind: 'player'; sessionId: string; at: Vec2; px: number } | null;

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
