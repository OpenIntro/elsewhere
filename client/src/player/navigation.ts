/**
 * Click/tap-to-move state: the island NavGrid (built incrementally in the
 * background after load), the active path, and an optional "interact on
 * arrival" target. Module-level, read by LocalPlayer every frame.
 */
import { CONFIG, getInteractable, isSeatInteractable, rotateOffset, sameSpace, stairsFoot, yawOfRot, type Interactable, type LevelWorlds, type StairsPlacement, type Vec2 } from '@elsewhere/shared';
import { runtime } from '../state/runtime.js';
import { NavGrid, findPath, pathLength, type PathResult } from './pathfinding.js';

export type ArrivalAction = { kind: 'interact'; id: string } | { kind: 'player'; sessionId: string } | null;

export interface NavState {
  /** Remaining waypoints (consumed from the front by index). */
  points: Vec2[];
  index: number;
  /** Final destination (marker position). */
  goal: Vec2 | null;
  /** Whether the target was reached exactly (false → walked to nearest reachable point). */
  exact: boolean;
  /** Run along this path (long trips). */
  run: boolean;
  /** Arrival behaviour. */
  onArrive: ArrivalAction;
  /** Stop when within this distance of `arriveNear` (interactables / players). */
  arriveNear: Vec2 | null;
  arriveRadius: number;
  /** Bumped whenever the path changes (marker animation restarts). */
  version: number;
  /** performance.now() of the last request. */
  startedAt: number;
  /** Brief ST: the level the goal is on (0 = the ground). */
  goalLevel: number;
}

export const nav: NavState = {
  points: [],
  index: 0,
  goal: null,
  exact: true,
  run: false,
  onArrive: null,
  arriveNear: null,
  arriveRadius: 0,
  version: 0,
  startedAt: 0,
  goalLevel: 0,
};

/** Distance beyond which click-to-move automatically runs. */
export const AUTO_RUN_DISTANCE = 12;

let grid: NavGrid | null = null;
export function navGrid(): NavGrid {
  if (!grid) grid = new NavGrid();
  return grid;
}

/** Build the grid a few rows per tick so it is ready before the first click without a hitch. */
export function prebuildNavGrid(): () => void {
  const g = navGrid();
  let cancelled = false;
  const step = () => {
    if (cancelled || g.ready) return;
    const t0 = performance.now();
    while (!g.ready && performance.now() - t0 < 6) g.buildStep(8);
    if (!g.ready) setTimeout(step, 16);
  };
  setTimeout(step, 250);
  return () => {
    cancelled = true;
  };
}

let pendingRefresh: { minX: number; minZ: number; maxX: number; maxZ: number } | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
/**
 * Dynamic colliders changed inside this rectangle (player-built pieces):
 * re-sample the nav grid there. Batched (one relabel per burst of changes).
 */
export function refreshNavRect(minX: number, minZ: number, maxX: number, maxZ: number): void {
  const p = pendingRefresh;
  pendingRefresh = p ? { minX: Math.min(p.minX, minX), minZ: Math.min(p.minZ, minZ), maxX: Math.max(p.maxX, maxX), maxZ: Math.max(p.maxZ, maxZ) } : { minX, minZ, maxX, maxZ };
  if (refreshTimer) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    const r = pendingRefresh;
    pendingRefresh = null;
    if (r) navGrid().refreshRect(r.minX, r.minZ, r.maxX, r.maxZ);
    // Brief ST: storey grids over that rect are rebuilt on their next use.
    if (r) for (const [k, g] of storeyGrids) if (g.bounds.minX < r.maxX + 1 && r.minX - 1 < g.bounds.maxX && g.bounds.minZ < r.maxZ + 1 && r.minZ - 1 < g.bounds.maxZ) storeyGrids.delete(k);
  }, 30);
}

// ---------------------------------------------------------------------------
// Brief ST: one NavGrid per storey (over the house), joined at a flight of stairs
// ---------------------------------------------------------------------------

/** Where the level grids and flights come from (the client's pieces; tests pass their own). */
export interface StoreySource {
  worlds: LevelWorlds;
  stairs: readonly StairsPlacement[];
  /** Changes whenever the pieces do (grids are rebuilt on the next use after a change). */
  version: number;
  /** Floor tiles' rects on a level near a point (bounds of that storey's grid). */
  floorsNear: (level: number, p: Vec2, reach: number) => { minX: number; maxX: number; minZ: number; maxZ: number }[];
}
let storeySource: StoreySource | null = null;
/** The build layer registers the client's pieces as the storey source. */
export function setStoreySource(src: StoreySource | null): void {
  storeySource = src;
  storeyGrids.clear();
}

const storeyGrids = new Map<string, { version: number; bounds: { minX: number; maxX: number; minZ: number; maxZ: number }; grid: NavGrid }>();
/** How far around a point a storey's grid reaches (the largest house is 12 m across). */
const STOREY_REACH = 14;

/**
 * The NavGrid of storey `level` (>= 1) around p: the bounding box of that level's floors near p,
 * sampled from that level's collision world (its floors and flights to stand on, its walls, rails
 * and open floor edges to stop you). Null without floors there. Cached until the pieces change.
 */
export function storeyGrid(level: number, p: Vec2, src: StoreySource | null = storeySource): NavGrid | null {
  if (!src || level < 1) return null;
  const rects = src.floorsNear(level, p, STOREY_REACH);
  for (const s of src.stairs) if (s.level + 1 === level || s.level === level) rects.push(...src.floorsNear(level, { x: s.x, z: s.z }, 0));
  if (!rects.length) return null;
  const b = { minX: Math.min(...rects.map((r) => r.minX)) - 1, maxX: Math.max(...rects.map((r) => r.maxX)) + 1, minZ: Math.min(...rects.map((r) => r.minZ)) - 1, maxZ: Math.max(...rects.map((r) => r.maxZ)) + 1 };
  const key = `${level}:${b.minX},${b.maxX},${b.minZ},${b.maxZ}`;
  const hit = storeyGrids.get(key);
  if (hit && hit.version === src.version) return hit.grid;
  const world = src.worlds(level, b);
  if (!world) return null;
  const grid = new NavGrid({ bounds: b, world }).build();
  storeyGrids.set(key, { version: src.version, bounds: b, grid });
  return grid;
}

/** Flight-local point to world. */
function onFlight(s: StairsPlacement, lx: number, lz: number): Vec2 {
  const o = rotateOffset({ x: lx, z: lz }, yawOfRot(s.rot));
  return { x: s.x + o.x, z: s.z + o.z };
}
/** Just past a flight's top end, on its landing. */
export function stairsTop(s: StairsPlacement): Vec2 {
  return onFlight(s, 0, 1.5 + 0.6);
}

/**
 * Brief ST: a route from `from` on `fromLevel` to `to` on `toLevel`. The same level: a path on that
 * storey's grid (the ground's for 0). One storey apart: to the nearest flight joining them, up or
 * down its centre line, then on to the target on the other storey. Further apart (stage 2b): null.
 */
export function planRoute(from: Vec2, fromLevel: number, to: Vec2, toLevel: number, ground: NavGrid, src: StoreySource | null = storeySource): PathResult | null {
  const gridOf = (level: number, near: Vec2) => (level === 0 ? ground : storeyGrid(level, near, src));
  if (fromLevel === toLevel) {
    const g = gridOf(fromLevel, from);
    return g ? findPath(g, from, to) : null;
  }
  if (Math.abs(toLevel - fromLevel) !== 1 || !src) return null;
  const up = toLevel > fromLevel;
  const flights = src.stairs.filter((s) => s.level === (up ? fromLevel : toLevel));
  const entryOf = (s: StairsPlacement) => (up ? stairsFoot(s) : stairsTop(s));
  const exitOf = (s: StairsPlacement) => (up ? stairsTop(s) : stairsFoot(s));
  flights.sort((a, b) => Math.hypot(entryOf(a).x - from.x, entryOf(a).z - from.z) - Math.hypot(entryOf(b).x - from.x, entryOf(b).z - from.z));
  for (const s of flights) {
    const g1 = gridOf(fromLevel, from);
    const g2 = gridOf(toLevel, exitOf(s));
    if (!g1 || !g2) continue;
    const a = findPath(g1, from, entryOf(s));
    if (!a || !a.exact) continue;
    const b = findPath(g2, exitOf(s), to);
    if (!b) continue;
    const run = up ? [onFlight(s, 0, -1.1), onFlight(s, 0, 1.1)] : [onFlight(s, 0, 1.1), onFlight(s, 0, -1.1)];
    return { points: [...a.points, ...run, exitOf(s), ...b.points], goal: b.goal, exact: b.exact };
  }
  return null;
}

export function hasPath(): boolean {
  return nav.goal !== null;
}

export function cancelPath(): void {
  if (!nav.goal && !nav.onArrive) return;
  nav.points = [];
  nav.index = 0;
  nav.goal = null;
  nav.onArrive = null;
  nav.arriveNear = null;
  nav.version++;
}

/**
 * Walk to a point (pathfinding around obstacles). Returns false if no path at all. `level` (Brief ST):
 * the storey the point is on (default the ground); one storey away goes via a flight of stairs.
 */
export function walkTo(target: Vec2, opts: { onArrive?: ArrivalAction; arriveNear?: Vec2; arriveRadius?: number; run?: boolean; level?: number } = {}): boolean {
  const lp = runtime.localPlayer;
  if (!lp.ready) return false;
  const from = { x: lp.x, z: lp.z };
  const fromLevel = lp.level ?? 0;
  const toLevel = opts.level ?? 0;
  const res = fromLevel === 0 && toLevel === 0 ? findPath(navGrid(), from, target) : planRoute(from, fromLevel, target, toLevel, navGrid());
  if (!res) return false;
  nav.goalLevel = toLevel;
  nav.points = res.points;
  nav.index = 0;
  nav.goal = res.goal;
  nav.exact = res.exact;
  nav.onArrive = opts.onArrive ?? null;
  nav.arriveNear = opts.arriveNear ?? null;
  nav.arriveRadius = opts.arriveRadius ?? 0;
  nav.run = opts.run ?? pathLength({ x: lp.x, z: lp.z }, res.points) > AUTO_RUN_DISTANCE;
  nav.version++;
  nav.startedAt = performance.now();
  return true;
}

/** Where to stand to use an interactable (seat front for benches/chairs, else the object itself). */
export function approachPoint(it: Interactable, from: Vec2): Vec2 {
  if (isSeatInteractable(it) && it.seats.length > 0) {
    let best = it.seats[0]!.exit;
    let bestD = Infinity;
    for (const s of it.seats) {
      const d = Math.hypot(s.exit.x - from.x, s.exit.z - from.z);
      if (d < bestD) {
        bestD = d;
        best = s.exit;
      }
    }
    return best;
  }
  return it.position;
}

/**
 * Close enough that the interact key would use it (its radius: what the prompt uses; the server
 * allows `serverSlack` more). A tap-to-use walk that has to give up short of its target (stuck against
 * a wall ringing the thing) still uses it from here, as the key would.
 */
export function withinUseRange(id: string, at: Vec2): boolean {
  const it = getInteractable(id);
  return !!it && Math.hypot(at.x - it.position.x, at.z - it.position.z) <= (it.radius ?? CONFIG.interaction.radius) && sameSpace(at, it.position);
}

/** Walk to an interactable and interact on arrival (or immediately if already in range). */
export function walkToInteract(id: string): 'now' | 'walking' | 'failed' {
  const it = getInteractable(id);
  const lp = runtime.localPlayer;
  if (!it || !lp.ready) return 'failed';
  const radius = (it.radius ?? CONFIG.interaction.radius) - 0.35;
  if (Math.hypot(lp.x - it.position.x, lp.z - it.position.z) <= radius) {
    cancelPath();
    return 'now';
  }
  const ok = walkTo(approachPoint(it, { x: lp.x, z: lp.z }), { onArrive: { kind: 'interact', id }, arriveNear: it.position, arriveRadius: radius });
  return ok ? 'walking' : 'failed';
}

/** Walk up to another player and open their context menu on arrival. */
export function walkToPlayer(sessionId: string, at: Vec2): 'now' | 'walking' | 'failed' {
  const lp = runtime.localPlayer;
  if (!lp.ready) return 'failed';
  const radius = 1.8;
  if (Math.hypot(lp.x - at.x, lp.z - at.z) <= radius) {
    cancelPath();
    return 'now';
  }
  const ok = walkTo(at, { onArrive: { kind: 'player', sessionId }, arriveNear: at, arriveRadius: radius });
  return ok ? 'walking' : 'failed';
}
