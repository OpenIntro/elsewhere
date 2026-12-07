/**
 * Click/tap-to-move state: the island NavGrid (built incrementally in the
 * background after load), the active path, and an optional "interact on
 * arrival" target. Module-level, read by LocalPlayer every frame.
 */
import { CONFIG, LADDER_CLIMB_MS, flightAt, getInteractable, isSeatInteractable, isWalkable, pieceInteractId, rotateOffset, sameSpace, stairsFoot, yawOfRot, type Interactable, type LevelLink, type LevelWorlds, type StairsPlacement, type Vec2 } from '@elsewhere/shared';
import { runtime } from '../state/runtime.js';
import { useUiStore } from '../state/uiStore.js';
import { NavGrid, findPath, pathLength, segmentClear, type PathResult } from './pathfinding.js';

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
  /**
   * Brief LU: every flight and ladder between levels (shared `levelLinks` over the client's pieces).
   * Absent: the flights in `stairs` only.
   */
  links?: readonly LevelLink[];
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

// ---------------------------------------------------------------------------
// Brief LU: routes across any mix of flights and ladders (shared `levelLinks`), at most 3 links
// ---------------------------------------------------------------------------

/** The most links (flights or ladders) one route crosses. */
export const MAX_ROUTE_LINKS = 3;
/** Links considered for a route: those with an end this near the start or the goal. */
const LINK_REACH = 24;
/** The cost of crossing a link, in metres of walking (a flight's run; a ladder's climb). */
const LINK_COST = { stairs: 4.2, ladder: 5 } as const;
/** How long the server has to answer a route's climb with its `climb` move. */
export const CLIMB_TIMEOUT_MS = 3000;
export const ROUTE_FAILED_TEXT = 'Couldn’t get there';

/**
 * One part of a route. `walk`: on `level` through `points`; `stairs`: up or down a flight's centre line
 * (`points`, ending at its other spot, on `toLevel`); `ladder`: the climb interact for `linkId` (the
 * server moves you to its other spot, on `toLevel`; `points` holds that spot).
 */
export interface RouteStep {
  kind: 'walk' | 'stairs' | 'ladder';
  level: number;
  toLevel: number;
  points: Vec2[];
  linkId?: string;
}
export interface LevelRoute {
  steps: RouteStep[];
  goal: Vec2;
  exact: boolean;
  /** How many links (flights and ladders) it crosses. */
  links: number;
}

/** Just past a flight's top end, on its landing. */
export function stairsTop(s: StairsPlacement): Vec2 {
  const o = rotateOffset({ x: 0, z: 1.5 + 0.6 }, yawOfRot(s.rot));
  return { x: s.x + o.x, z: s.z + o.z };
}

/** Flights as links (for a source without `links`). */
function stairsLinks(stairs: readonly StairsPlacement[]): LevelLink[] {
  return stairs.map((s) => ({ kind: 'stairs' as const, id: s.id, fromLevel: s.level, toLevel: s.level + 1, bottom: stairsFoot(s), top: stairsTop(s) }));
}
const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
/** A flight's run between its spots (its foot is 2.1 m before its centre, its landing spot 2.1 m past). */
function flightRun(l: LevelLink, up: boolean): Vec2[] {
  const lo = lerp(l.bottom, l.top, 1 / 4.2);
  const hi = lerp(l.bottom, l.top, 3.2 / 4.2);
  return up ? [lo, hi, { ...l.top }] : [hi, lo, { ...l.bottom }];
}

interface RouteState {
  node: number;
  k: number;
  cost: number;
  prev: RouteState | null;
  /** How this state was reached: the walk on the storey (null: already at the link's spot) and the link crossed. */
  via: { walk: PathResult | null; link: LevelLink; up: boolean } | null;
}

/**
 * Brief LU: a route from `from` on `fromLevel` to `to` on `toLevel` over the links (flights and ladders)
 * of `src`, crossing at most `maxLinks`. A small graph: nodes are the start and each link's two spots;
 * edges are the walks between spots on one storey (that storey's NavGrid path, the ground's for level 0;
 * only paths that reach the spot) and the links themselves. The cheapest route by walking length wins
 * (Dijkstra), an exact arrival before any inexact one. On one storey a direct path that reaches the
 * point is taken as before, and with no exact route the direct path to the nearest reachable point.
 * Null when the goal's storey cannot be reached within `maxLinks`.
 */
export function planLevelRoute(from: Vec2, fromLevel: number, to: Vec2, toLevel: number, ground: NavGrid, src: StoreySource | null = storeySource, maxLinks = MAX_ROUTE_LINKS): LevelRoute | null {
  // Starting on a flight (a re-plan part-way up or down it): off its foot on this storey, or over its top
  // onto the storey above, whichever route is shorter (no storey grid covers the run itself).
  const onFlight = src ? flightAt(src.stairs, from, fromLevel) : undefined;
  if (onFlight) {
    const foot = stairsFoot(onFlight);
    const top = stairsTop(onFlight);
    const viaFoot = planLevelRoute(foot, fromLevel, to, toLevel, ground, src, maxLinks);
    const viaTop = maxLinks >= 1 ? planLevelRoute(top, fromLevel + 1, to, toLevel, ground, src, maxLinks - 1) : null;
    const len = (start: Vec2, r: LevelRoute | null) => (r ? Math.hypot(start.x - from.x, start.z - from.z) + pathLength(start, r.steps.flatMap((s) => s.points)) + (r.exact ? 0 : 1e6) : Infinity);
    const a = len(foot, viaFoot);
    const b = len(top, viaTop);
    if (a === Infinity && b === Infinity) return null;
    if (a <= b) return { ...viaFoot!, steps: [{ kind: 'walk', level: fromLevel, toLevel: fromLevel, points: [foot] }, ...viaFoot!.steps] };
    return { ...viaTop!, steps: [{ kind: 'stairs', level: fromLevel, toLevel: fromLevel + 1, points: [top], linkId: onFlight.id }, ...viaTop!.steps], links: viaTop!.links + 1 };
  }
  const gridOf = (level: number, near: Vec2) => (level === 0 ? ground : storeyGrid(level, near, src));
  const walks = new Map<string, PathResult | null>();
  const walk = (level: number, a: Vec2, b: Vec2): PathResult | null => {
    const key = `${level}:${a.x},${a.z}>${b.x},${b.z}`;
    if (walks.has(key)) return walks.get(key)!;
    const g = gridOf(level, a);
    const r = g ? findPath(g, a, b) : null;
    walks.set(key, r);
    return r;
  };
  const single = (r: PathResult): LevelRoute => ({ steps: [{ kind: 'walk', level: fromLevel, toLevel: fromLevel, points: r.points }], goal: r.goal, exact: r.exact, links: 0 });
  const direct = fromLevel === toLevel ? walk(fromLevel, from, to) : null;
  if (direct?.exact) return single(direct);
  if (!src) return direct ? single(direct) : null;
  const near = (p: Vec2) => Math.hypot(p.x - from.x, p.z - from.z) <= LINK_REACH || Math.hypot(p.x - to.x, p.z - to.z) <= LINK_REACH;
  const links = (src.links ?? stairsLinks(src.stairs)).filter((l) => near(l.bottom) || near(l.top));
  // Nodes: 0 = the start; 1 + 2i = link i's bottom spot, 2 + 2i = its top spot.
  const nodeAt = (n: number): { level: number; p: Vec2 } => {
    if (n === 0) return { level: fromLevel, p: from };
    const l = links[(n - 1) >> 1]!;
    return (n - 1) % 2 === 0 ? { level: l.fromLevel, p: l.bottom } : { level: l.toLevel, p: l.top };
  };
  const best = new Map<string, number>();
  const queue: RouteState[] = [{ node: 0, k: 0, cost: 0, prev: null, via: null }];
  let found: { s: RouteState; last: PathResult; cost: number } | null = null;
  while (queue.length) {
    queue.sort((a, b) => a.cost - b.cost);
    const s = queue.shift()!;
    if (found && s.cost >= found.cost) break;
    if ((best.get(`${s.node}:${s.k}`) ?? Infinity) < s.cost) continue;
    const here = nodeAt(s.node);
    if (s.node !== 0 && here.level === toLevel) {
      const last = walk(here.level, here.p, to);
      const c = last ? s.cost + pathLength(here.p, last.points) + (last.exact ? 0 : 1e6) : Infinity;
      if (last && (!found || c < found.cost)) found = { s, last, cost: c };
    }
    if (s.k >= maxLinks) continue;
    for (const [i, l] of links.entries()) {
      for (const up of [true, false]) {
        const entry = up ? { level: l.fromLevel, p: l.bottom, node: 1 + 2 * i } : { level: l.toLevel, p: l.top, node: 2 + 2 * i };
        if (entry.level !== here.level) continue;
        const exit = up ? 2 + 2 * i : 1 + 2 * i;
        let w: PathResult | null = null;
        let len = 0;
        if (entry.node !== s.node) {
          w = walk(here.level, here.p, entry.p);
          if (!w || !w.exact) continue;
          len = pathLength(here.p, w.points);
        }
        const cost = s.cost + len + LINK_COST[l.kind];
        const key = `${exit}:${s.k + 1}`;
        if ((best.get(key) ?? Infinity) <= cost) continue;
        best.set(key, cost);
        queue.push({ node: exit, k: s.k + 1, cost, prev: s, via: { walk: w, link: l, up } });
      }
    }
  }
  if (!found) return direct ? single(direct) : null;
  if (!found.last.exact && direct) return single(direct);
  const chain: RouteState[] = [];
  for (let s: RouteState | null = found.s; s && s.via; s = s.prev) chain.unshift(s);
  const steps: RouteStep[] = [];
  let level = fromLevel;
  for (const s of chain) {
    const { walk: w, link: l, up } = s.via!;
    if (w && w.points.length) steps.push({ kind: 'walk', level, toLevel: level, points: w.points });
    const next = up ? l.toLevel : l.fromLevel;
    if (l.kind === 'stairs') steps.push({ kind: 'stairs', level, toLevel: next, points: flightRun(l, up), linkId: l.id });
    else steps.push({ kind: 'ladder', level, toLevel: next, points: [{ ...(up ? l.top : l.bottom) }], linkId: l.id });
    level = next;
  }
  if (found.last.points.length) steps.push({ kind: 'walk', level, toLevel: level, points: found.last.points });
  return { steps, goal: found.last.goal, exact: found.last.exact, links: chain.length };
}

/**
 * Brief ST: a route from `from` on `fromLevel` to `to` on `toLevel`, as one polyline. Brief LU: through
 * `planLevelRoute` (any mix of flights and ladders, at most 3 links); a ladder's crossing appears as its
 * far spot (the climb itself is the server's). Null when the storeys differ and no route joins them.
 */
export function planRoute(from: Vec2, fromLevel: number, to: Vec2, toLevel: number, ground: NavGrid, src: StoreySource | null = storeySource): PathResult | null {
  const r = planLevelRoute(from, fromLevel, to, toLevel, ground, src);
  if (!r || (fromLevel !== toLevel && !r.links)) return null;
  return { points: r.steps.flatMap((s) => s.points), goal: r.goal, exact: r.exact };
}

/** The walking part of a route up to its first ladder, and that ladder's step (null: none). */
function firstLeg(r: LevelRoute): { points: Vec2[]; ladder: RouteStep | null } {
  const points: Vec2[] = [];
  for (const s of r.steps) {
    if (s.kind === 'ladder') return { points, ladder: s };
    points.push(...s.points);
  }
  return { points, ladder: null };
}

/** Brief LU: a route under way that goes on past a ladder (what follows is re-planned after the climb). */
interface RouteOn {
  goal: Vec2;
  level: number;
  opts: { onArrive?: ArrivalAction; arriveNear?: Vec2; arriveRadius?: number; run?: boolean };
  /** The ladder this leg ends at: its interact id, the level it takes you to and the spot you climb from. */
  ladder: { interactId: string; toLevel: number; from: Vec2 };
}
let routeOn: RouteOn | null = null;
/** A climb a route sent, waiting for the server's `climb` move. */
let climbWait: { route: RouteOn; sentAt: number; landedAt: number | null; timer: ReturnType<typeof setInterval> | null } | null = null;
/** How near its ladder's spot a route's walk ends before it climbs (the server allows 1.6 m plus its slack). */
const LADDER_ARRIVE = 0.5;

function stopClimbWait(): void {
  if (climbWait?.timer) clearInterval(climbWait.timer);
  climbWait = null;
}

/** Brief LU: is a route waiting for its climb (tests, the debug view)? */
export function routeClimbPending(): boolean {
  return climbWait !== null;
}

/**
 * The route's walk reached its ladder, and LocalPlayer's arrival sends the ordinary climb interact: wait
 * for the server's climb (our level changes with its `climb` correction), let the climb be drawn, then go
 * on, re-planned from the new storey. 3 s without the climb ends the route with "Couldn't get there".
 */
function awaitClimb(route: RouteOn): void {
  stopClimbWait();
  const w: NonNullable<typeof climbWait> = { route, sentAt: performance.now(), landedAt: null, timer: null };
  climbWait = w;
  w.timer = setInterval(() => {
    if (climbWait !== w) return;
    const lp = runtime.localPlayer;
    const t = performance.now();
    if ((lp.level ?? 0) === route.ladder.toLevel) {
      if (w.landedAt === null) w.landedAt = t;
      if (t - w.landedAt < LADDER_CLIMB_MS + 60) return; // the climb is still being drawn
      stopClimbWait();
      if (!walkTo(route.goal, { ...route.opts, level: route.level })) useUiStore.getState().notify('info', ROUTE_FAILED_TEXT, 2500);
      return;
    }
    if (Math.hypot(lp.x - route.ladder.from.x, lp.z - route.ladder.from.z) > 2) return stopClimbWait(); // walked away
    if (t - w.sentAt > CLIMB_TIMEOUT_MS) {
      stopClimbWait();
      useUiStore.getState().notify('info', ROUTE_FAILED_TEXT, 2500);
    }
  }, 50);
}

export function hasPath(): boolean {
  return nav.goal !== null;
}

export function cancelPath(): void {
  if (!nav.goal && !nav.onArrive) return;
  // Brief LU: the route's walk ended at its ladder (its climb interact is sent right after this): go on after the climb.
  const r = routeOn;
  routeOn = null;
  if (r?.ladder && nav.onArrive?.kind === 'interact' && nav.onArrive.id === r.ladder.interactId) {
    const lp = runtime.localPlayer;
    if (Math.hypot(lp.x - r.ladder.from.x, lp.z - r.ladder.from.z) <= LADDER_ARRIVE + 0.25) awaitClimb(r);
  }
  nav.points = [];
  nav.index = 0;
  nav.goal = null;
  nav.onArrive = null;
  nav.arriveNear = null;
  nav.version++;
}

// ---------------------------------------------------------------------------
// Brief QL: dead-end pockets of the grid (House 4's back garden)
// ---------------------------------------------------------------------------

/** A grid component this small (cells, within POCKET_WINDOW of you) that does not reach the window's edge is a pocket. */
export const POCKET_CELLS = 24;
/** Half size of the window a pocket is measured in (cells). */
const POCKET_WINDOW = 12;
/** How far (m) to look for the open ground a pocket really opens onto. */
const POCKET_EXIT_REACH = 3;

/** Is the grid component of `cell` a small closed pocket near it? */
function isPocket(grid: NavGrid, cell: number): boolean {
  const comp = grid.comp[cell]!;
  if (!comp) return false;
  const c0 = cell % grid.cols;
  const r0 = (cell - c0) / grid.cols;
  let n = 0;
  for (let r = r0 - POCKET_WINDOW; r <= r0 + POCKET_WINDOW; r++) {
    for (let c = c0 - POCKET_WINDOW; c <= c0 + POCKET_WINDOW; c++) {
      if (!grid.inside(c, r) || grid.comp[grid.index(c, r)] !== comp) continue;
      if (Math.abs(r - r0) === POCKET_WINDOW || Math.abs(c - c0) === POCKET_WINDOW) return false;
      if (++n > POCKET_CELLS) return false;
    }
  }
  return true;
}

/** Step of the fine lattice a pocket's way out is searched on (m). */
const POCKET_STEP = 0.1;

/**
 * Brief QL: when you stand in a pocket of the grid that the real collision does not close (House 4's back
 * garden: the 0.5 m grid never cuts a corner diagonally and keeps a 0.1 m margin, so a few cells between the
 * cottage, its fence and its mailbox are cut off from the garden they open onto), the way out onto the open
 * ground: waypoints (the last one a cell of a grid component that is not a pocket) walkable with the shared
 * collision, found on a fine lattice within POCKET_EXIT_REACH. Null when you are not in a pocket, or it is
 * a true dead end.
 */
export function pocketExit(grid: NavGrid, from: Vec2): Vec2[] | null {
  if (!grid.ready) grid.build();
  const start = grid.nearestCell(from.x, from.z, 0, 8);
  if (start < 0 || !isPocket(grid, start)) return null;
  const comp = grid.comp[start]!;
  const n = Math.ceil(POCKET_EXIT_REACH / POCKET_STEP);
  const side = 2 * n + 1;
  const at = (i: number): Vec2 => ({ x: from.x + ((i % side) - n) * POCKET_STEP, z: from.z + (Math.floor(i / side) - n) * POCKET_STEP });
  const open = new Map<number, boolean>();
  const walkable = (i: number) => {
    let v = open.get(i);
    if (v === undefined) {
      v = isWalkable(at(i), grid.radius, grid.world);
      open.set(i, v);
    }
    return v;
  };
  /** The open-ground cell centre a lattice point reaches in a straight line, if any. */
  const exitOf = (p: Vec2): Vec2 | null => {
    const c = grid.colOf(p.x);
    const r = grid.rowOf(p.z);
    for (let dr = -1; dr <= 1; dr++)
      for (let dc = -1; dc <= 1; dc++) {
        if (!grid.walkableCell(c + dc, r + dr)) continue;
        const i = grid.index(c + dc, r + dr);
        if (grid.comp[i] === comp || isPocket(grid, i)) continue;
        const q = { x: grid.centerX(c + dc), z: grid.centerZ(r + dr) };
        if (isWalkable(q, grid.radius, grid.world) && segmentClear(p, q, grid, 0.1)) return q;
      }
    return null;
  };
  // Breadth-first over the lattice (8-connected, no corner cutting) from where you stand.
  const s0 = n * side + n;
  const parent = new Map<number, number>([[s0, -1]]);
  const queue = [s0];
  for (let h = 0; h < queue.length; h++) {
    const cur = queue[h]!;
    const p = at(cur);
    const out = exitOf(p);
    if (out) {
      const chain: Vec2[] = [out];
      for (let i = cur; i !== -1; i = parent.get(i)!) chain.push(at(i));
      chain.reverse(); // from (you) … out
      // String-pull with the shared collision: from each anchor jump to the farthest point in a clear line.
      const pts: Vec2[] = [];
      let k = 0;
      while (k < chain.length - 1) {
        let j = chain.length - 1;
        while (j > k + 1 && !segmentClear(chain[k]!, chain[j]!, grid, 0.1)) j--;
        pts.push(chain[j]!);
        k = j;
      }
      return pts;
    }
    const c = cur % side;
    const r = Math.floor(cur / side);
    for (let dr = -1; dr <= 1; dr++)
      for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const nc = c + dc;
        const nr = r + dr;
        if (nc < 0 || nr < 0 || nc >= side || nr >= side) continue;
        const ni = nr * side + nc;
        if (parent.has(ni) || !walkable(ni)) continue;
        if (dr && dc && (!walkable(r * side + nc) || !walkable(nr * side + c))) continue;
        parent.set(ni, cur);
        queue.push(ni);
      }
  }
  return null;
}

/**
 * Brief QL: a ground walk. As `findPath`, except that from inside a pocket (see `pocketExit`) the route
 * first steps out onto the open ground it opens onto, instead of being swallowed by the pocket (every
 * target outside it used to resolve to a spot inside it). A target inside your own pocket stays as it was;
 * a route from outside never ends in a pocket (findPath keeps to your own component).
 */
export function findGroundPath(grid: NavGrid, from: Vec2, to: Vec2): PathResult | null {
  const exit = pocketExit(grid, from);
  if (exit && exit.length) {
    const start = grid.nearestCell(from.x, from.z, 0, 8);
    const tc = grid.colOf(to.x);
    const tr = grid.rowOf(to.z);
    const toOwn = grid.walkableCell(tc, tr) && grid.comp[grid.index(tc, tr)] === grid.comp[start];
    if (!toOwn) {
      const rest = findPath(grid, exit[exit.length - 1]!, to);
      if (rest) return { points: [...exit, ...rest.points], goal: rest.goal, exact: rest.exact };
    }
  }
  return findPath(grid, from, to);
}

/**
 * Walk to a point (pathfinding around obstacles). Returns false if no path at all. `level` (Brief ST):
 * the storey the point is on (default the ground); one storey away goes via a flight of stairs.
 */
export function walkTo(target: Vec2, opts: { onArrive?: ArrivalAction; arriveNear?: Vec2; arriveRadius?: number; run?: boolean; level?: number } = {}): boolean {
  const lp = runtime.localPlayer;
  if (!lp.ready) return false;
  // Brief LU: a re-plan of a route's leg (LocalPlayer, stuck) asks for the route's own goal and arrival again.
  if (routeOn?.ladder && opts.onArrive?.kind === 'interact' && opts.onArrive.id === routeOn.ladder.interactId) {
    target = routeOn.goal;
    opts = { ...routeOn.opts, level: routeOn.level };
  }
  stopClimbWait();
  routeOn = null;
  const from = { x: lp.x, z: lp.z };
  const fromLevel = lp.level ?? 0;
  const toLevel = opts.level ?? 0;
  let res: PathResult | null;
  let ladder: RouteStep | null = null;
  if (fromLevel === 0 && toLevel === 0) res = findGroundPath(navGrid(), from, target);
  else {
    // Brief LU: up and down flights and ladders (at most 3 links); this leg runs to the first ladder.
    const route = planLevelRoute(from, fromLevel, target, toLevel, navGrid());
    if (!route || (fromLevel !== toLevel && !route.links)) return false;
    const leg = firstLeg(route);
    ladder = leg.ladder;
    res = { points: leg.points, goal: route.goal, exact: route.exact };
  }
  if (!res) return false;
  let onArrive = opts.onArrive ?? null;
  let arriveNear = opts.arriveNear ?? null;
  let arriveRadius = opts.arriveRadius ?? 0;
  if (ladder) {
    // Walk to the ladder's spot; arriving sends the ordinary climb interact (the server decides).
    const spot = res.points.at(-1) ?? from;
    const interactId = pieceInteractId(ladder.linkId!);
    const keep: RouteOn['opts'] = {};
    if (opts.onArrive) keep.onArrive = opts.onArrive;
    if (opts.arriveNear) keep.arriveNear = opts.arriveNear;
    if (opts.arriveRadius !== undefined) keep.arriveRadius = opts.arriveRadius;
    if (opts.run !== undefined) keep.run = opts.run;
    routeOn = { goal: { x: target.x, z: target.z }, level: toLevel, opts: keep, ladder: { interactId, toLevel: ladder.toLevel, from: spot } };
    onArrive = { kind: 'interact', id: interactId };
    arriveNear = spot;
    arriveRadius = LADDER_ARRIVE;
  }
  nav.goalLevel = toLevel;
  nav.points = res.points;
  nav.index = 0;
  nav.goal = res.goal;
  nav.exact = res.exact;
  nav.onArrive = onArrive;
  nav.arriveNear = arriveNear;
  nav.arriveRadius = arriveRadius;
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

/** Brief LU: the storey an interactable is used from (a ladder: the level it is seen from; a seat: its storey; else the ground). */
function levelOf(it: Interactable): number {
  if ('level' in it && typeof it.level === 'number') return it.level;
  if (isSeatInteractable(it)) return it.seats[0]?.level ?? 0;
  return 0;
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
  const ok = walkTo(approachPoint(it, { x: lp.x, z: lp.z }), { onArrive: { kind: 'interact', id }, arriveNear: it.position, arriveRadius: radius, level: levelOf(it) });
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
