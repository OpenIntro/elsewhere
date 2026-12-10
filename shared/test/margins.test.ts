/**
 * Cycle 04, Brief G — more room to build: margins that fit the thing.
 *
 *  - per-kind interactable margins (INTERACTABLE_MARGINS): mailboxes, signs, inspect points and the
 *    newsstand 1.6 m, streetlights and lanterns 1.0 m; everything else (seats, doors, pickups,
 *    hidden discoveries…) keeps 2.2 m; each reduced value obeys margin + 0.72 ≤ interaction radius;
 *  - path margin 0.7 → 0.5 m;
 *  - usability: a ring of walls at the new margin never makes a reduced-kind thing unusable;
 *  - doors and routes: walls filling every buildable cell near the paths seal no door and cut no
 *    spawn point off the Town Square;
 *  - clearing unchanged (decided on the frozen NATURE_MARGINS);
 *  - measured gain in buildable land.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  BUILD_MARGINS,
  CONFIG,
  INTERACTABLES,
  INTERACTABLE_MARGINS,
  INTERIORS,
  LOCATIONS,
  MARGIN_USE_CLEARANCE,
  NATURE_MARGINS,
  PATHS,
  PIECES,
  PROTECTED_MARGINS,
  SPAWN_POINTS,
  TREES,
  WORLD_BOUNDS,
  buildableAt,
  buildableAtWith,
  clearableNature,
  createCollisionWorld,
  distanceToPolyline,
  interactableMargin,
  interiorAt,
  isOnIsland,
  isWalkable,
  natureItem,
  sameSpace,
  treeKeptFor,
  type BoxCollider,
  type Interactable,
  type InteractableKind,
  type Vec2,
} from '../src/index.js';

const R_DEFAULT = CONFIG.interaction.radius;
const PLAYER_R = CONFIG.movement.playerRadius;
const WALL_HALF = PIECES.wall.d / 2;
const radiusOf = (i: Interactable) => i.radius ?? R_DEFAULT;
const at = (c: Vec2, ang: number, d: number): Vec2 => ({ x: c.x + Math.cos(ang) * d, z: c.z + Math.sin(ang) * d });
const ok = (p: Vec2) => buildableAt(p).code === 'ok';

const REDUCED: Record<string, number> = { mailbox: 1.6, sign: 1.6, inspect: 1.6, newsstand: 1.6, streetlight: 1.0, lantern: 1.0 };
const KEPT: InteractableKind[] = ['bench', 'chair', 'door', 'station', 'keeper', 'bell', 'archive', 'fountain', 'portal', 'rune', 'pickup', 'hidden'];

describe('the margins table', () => {
  it('reduced kinds as briefed; every other kind keeps 2.2 m; path 0.5 m; the rest unchanged', () => {
    expect({ ...INTERACTABLE_MARGINS }).toEqual(REDUCED);
    for (const k of KEPT) expect(interactableMargin(k), k).toBe(2.2);
    expect(PROTECTED_MARGINS).toEqual({ building: 1.0, path: 0.5, interactable: 2.2, spawn: 3, landmark: 2.5, deck: 1 });
    expect(BUILD_MARGINS.perKind).toBe(INTERACTABLE_MARGINS);
    // The frozen copy that decides clearing is the pre-cycle-04 table.
    expect({ ...NATURE_MARGINS, perKind: { ...NATURE_MARGINS.perKind } }).toEqual({ building: 1.0, path: 0.7, interactable: 2.2, spawn: 3, landmark: 2.5, deck: 1, perKind: {} });
    expect(Object.isFrozen(NATURE_MARGINS)).toBe(true);
  });
  it('each reduced value derives from margin + half wall + player radius + 0.2 slack ≤ interaction radius, for every interactable of the kind', () => {
    expect(MARGIN_USE_CLEARANCE).toBeCloseTo(WALL_HALF + PLAYER_R + 0.2, 9);
    expect(MARGIN_USE_CLEARANCE).toBeCloseTo(0.72, 9);
    for (const [kind, m] of Object.entries(INTERACTABLE_MARGINS)) {
      const of = INTERACTABLES.filter((i) => i.kind === kind);
      expect(of.length, kind).toBeGreaterThan(0);
      expect(m!, kind).toBeLessThan(PROTECTED_MARGINS.interactable);
      for (const i of of) expect(m! + MARGIN_USE_CLEARANCE, `${i.id} (radius ${radiusOf(i)})`).toBeLessThanOrEqual(radiusOf(i) + 1e-9);
    }
    // Pickups (1.8) and hidden discoveries (1.6) have no room to reduce at all: radius − 0.72 is below even a 1.1 m margin.
    for (const i of INTERACTABLES.filter((i) => i.kind === 'pickup' || i.kind === 'hidden')) expect(radiusOf(i) - MARGIN_USE_CLEARANCE, i.id).toBeLessThan(1.3);
  });
});

/** A direction from `i` where nothing else protects the ground from `inner` to `outer`. */
function clearDirection(i: Interactable, inner: number, outer: number): number | null {
  for (let deg = 0; deg < 360; deg += 3) {
    const a = (deg * Math.PI) / 180;
    const out = buildableAt(at(i.position, a, outer));
    const inn = buildableAt(at(i.position, a, inner));
    if (out.code === 'ok' && inn.code === 'protected' && inn.label === i.name) return a;
  }
  return null;
}

describe('AC1: the new margins, at real interactables', () => {
  for (const kind of Object.keys(REDUCED)) {
    it(`a ${kind}: buildable at margin + 0.05, refused at margin − 0.05 (and refused there before)`, () => {
      const m = REDUCED[kind]!;
      let found: { i: Interactable; a: number } | null = null;
      for (const i of INTERACTABLES.filter((i) => i.kind === kind)) {
        const a = clearDirection(i, m - 0.05, m + 0.05);
        if (a !== null) {
          found = { i, a };
          break;
        }
      }
      if (!found && kind === 'newsstand') {
        // The one Gazette Stand stands inside the Town Square, which protects all of its surroundings
        // anyway: its smaller margin changes nothing on the ground (honest no-op, pinned here).
        const i = INTERACTABLES.find((i) => i.kind === 'newsstand')!;
        for (let deg = 0; deg < 360; deg += 10) {
          const b = buildableAt(at(i.position, (deg * Math.PI) / 180, m + 0.05));
          expect(b.code).toBe('protected');
          expect(b.label).not.toBe(i.name);
        }
        return;
      }
      expect(found, `no ${kind} with open ground around its new margin`).not.toBeNull();
      const { i, a } = found!;
      expect(buildableAt(at(i.position, a, m + 0.05)).code, i.id).toBe('ok');
      expect(buildableAt(at(i.position, a, m - 0.05)), i.id).toEqual({ code: 'protected', label: i.name });
      // The old rule refused this ground (2.2 m around everything).
      expect(buildableAtWith(at(i.position, a, m + 0.05), NATURE_MARGINS).code, i.id).toBe('protected');
    });
  }
  it('a bench keeps 2.2 m: refused at 2.1 m, buildable at 2.3 m', () => {
    let hit: string | null = null;
    for (const i of INTERACTABLES.filter((i) => i.kind === 'bench')) {
      const a = clearDirection(i, 2.1, 2.3);
      if (a === null) continue;
      expect(buildableAt(at(i.position, a, 2.1))).toEqual({ code: 'protected', label: i.name });
      expect(ok(at(i.position, a, 2.3))).toBe(true);
      hit = i.id;
      break;
    }
    expect(hit, 'a bench with open ground around it').not.toBeNull();
  });
  it('a path: buildable at its edge + 0.55, refused at + 0.45 (refused at + 0.55 before)', () => {
    let hits = 0;
    for (const path of PATHS) {
      const label = path.name ? path.name : 'the path';
      const half = path.width / 2;
      for (let s = 0; s + 1 < path.points.length && hits < 3; s++) {
        const p0 = path.points[s]!;
        const p1 = path.points[s + 1]!;
        const len = Math.hypot(p1.x - p0.x, p1.z - p0.z);
        if (len < 2) continue;
        const mid = { x: (p0.x + p1.x) / 2, z: (p0.z + p1.z) / 2 };
        for (const side of [1, -1]) {
          const n = { x: (-(p1.z - p0.z) / len) * side, z: ((p1.x - p0.x) / len) * side };
          const pt = (d: number) => ({ x: mid.x + n.x * (half + d), z: mid.z + n.z * (half + d) });
          // Only a clean perpendicular: the point's nearest path distance is exactly edge + d.
          if (Math.abs(distanceToPolyline(pt(0.55), path.points) - (half + 0.55)) > 1e-6) continue;
          const inner = buildableAt(pt(0.45));
          if (!ok(pt(0.55)) || inner.code !== 'protected' || inner.label !== label) continue;
          expect(buildableAtWith(pt(0.55), NATURE_MARGINS).code).toBe('protected');
          hits++;
          break;
        }
      }
    }
    expect(hits).toBeGreaterThanOrEqual(3);
  });
});

/** Ring of N wall boxes (0.24 deep) whose inner faces touch a circle of radius `margin`. */
function wallRing(c: Vec2, margin: number, n = 32): { walls: BoxCollider[]; outer: number } {
  const apothem = margin + WALL_HALF;
  const half = apothem * Math.tan(Math.PI / n) + 0.01;
  const walls: BoxCollider[] = [];
  for (let k = 0; k < n; k++) {
    const th = (2 * Math.PI * k) / n;
    const ctr = at(c, th, apothem);
    // Local Z (depth) along the radial direction: world local-Z axis is (sin yaw, cos yaw).
    const yaw = Math.PI / 2 - th;
    const box: BoxCollider = { id: `ring_${k}`, shape: 'box', source: 'wall', x: ctr.x, z: ctr.z, halfWidth: half, halfDepth: WALL_HALF, yaw };
    // Where the ground is buildable: any sample of the wall's footprint (a superset of legal walls).
    const tan = { x: Math.sin(th), z: -Math.cos(th) };
    let buildable = false;
    for (let u = -half; u <= half + 1e-9 && !buildable; u += 0.25)
      for (const v of [-WALL_HALF, 0, WALL_HALF]) {
        const p = { x: ctr.x + tan.x * u + Math.cos(th) * v, z: ctr.z + tan.z * u + Math.sin(th) * v };
        if (ok(p)) {
          buildable = true;
          break;
        }
      }
    if (buildable) walls.push(box);
  }
  return { walls, outer: apothem / Math.cos(Math.PI / n) + WALL_HALF };
}

describe('AC2: usable from outside a ring of walls at the new margin', () => {
  it('every interactable of a reduced kind keeps a walkable standing point outside the ring, in its radius, in the same space', () => {
    const lines: string[] = [];
    let ringed = 0;
    for (const i of INTERACTABLES.filter((i) => INTERACTABLE_MARGINS[i.kind] !== undefined)) {
      const m = interactableMargin(i.kind);
      const r = radiusOf(i);
      const { walls, outer } = wallRing(i.position, m);
      const w = createCollisionWorld();
      w.dynamic.set('ring', walls);
      // With walls: stand beyond the ring's outer face. With none (indoors, or nothing buildable around): anywhere in range.
      const from = walls.length ? outer + PLAYER_R + 0.005 : 0;
      let stand: Vec2 | null = null;
      for (let d = from; d <= r + 1e-9 && !stand; d += 0.02)
        for (let deg = 0; deg < 360; deg += 2) {
          const p = at(i.position, (deg * Math.PI) / 180, d);
          if (isWalkable(p, PLAYER_R, w) && sameSpace(p, i.position)) {
            stand = p;
            break;
          }
        }
      if (walls.length) ringed++;
      lines.push(`${i.id}: ${walls.length}/32 walls, stand ${stand ? Math.hypot(stand.x - i.position.x, stand.z - i.position.z).toFixed(2) : 'none'} ≤ ${r}`);
      expect(stand, `${i.id} (${i.kind}, margin ${m}, ${walls.length} walls) has no standing point within ${r} m`).not.toBeNull();
    }
    console.log(`[margins] ring check: ${lines.length} interactables, ${ringed} with walls\n  ${lines.join('\n  ')}`);
    expect(ringed).toBeGreaterThanOrEqual(10);
  });
});

// --- AC3: doors and routes under a worst-case wall fill near the paths ------------------------------

const G = 0.25;
const FILL_BAND = 3;
const nearPath = (p: Vec2) => PATHS.some((path) => distanceToPolyline(p, path.points) < path.width / 2 + FILL_BAND);
const solidCache = new Map<number, boolean>();
/** Filled with walls: buildable ground within 3 m of a path corridor. Keys are grid points (offsets are whole cells). */
function solid(i: number, j: number): boolean {
  const k = (i + 4096) * 8192 + (j + 4096);
  let s = solidCache.get(k);
  if (s === undefined) {
    const p = { x: i * G, z: j * G };
    s = nearPath(p) && ok(p);
    solidCache.set(k, s);
  }
  return s;
}
const OFF = Math.round(0.5 / G); // the player's radius (0.4) plus margin, in cells: 2 cells = 0.5 m
const world = createCollisionWorld();
/** A player (radius 0.4 + 0.1) at this cell would touch the wall fill. */
function touchesFill(i: number, j: number): boolean {
  for (const [di, dj] of [[0, 0], [OFF, 0], [-OFF, 0], [0, OFF], [0, -OFF]] as const) if (solid(i + di, j + dj)) return true;
  return false;
}
function free(i: number, j: number): boolean {
  return !touchesFill(i, j) && isWalkable({ x: i * G, z: j * G }, PLAYER_R + 0.06, world);
}
/** Breadth-first walk (player-sized) from `s` until `goal`; at most `maxDist` m away. */
function reaches(s: Vec2, goal: (p: Vec2) => boolean, maxDist: number): boolean {
  const si = Math.round(s.x / G);
  const sj = Math.round(s.z / G);
  const seen = new Set<number>([si * 100000 + sj]);
  const q: [number, number][] = [[si, sj]];
  for (let h = 0; h < q.length; h++) {
    const [i, j] = q[h]!;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const ni = i + di;
      const nj = j + dj;
      const key = ni * 100000 + nj;
      if (seen.has(key)) continue;
      seen.add(key);
      const p = { x: ni * G, z: nj * G };
      if (Math.hypot(p.x - s.x, p.z - s.z) > maxDist) continue;
      if (interiorAt(p)) continue;
      if (!free(ni, nj)) continue;
      if (goal(p)) return true;
      q.push([ni, nj]);
    }
  }
  return false;
}

describe('AC3: doors and routes when every buildable cell within 3 m of the paths is walls', () => {
  it('every walk-in door is reached from its nearest path', () => {
    const doors = INTERIORS.flatMap((it) => it.doors.map((d) => ({ id: d.id, outside: d.outside })));
    expect(doors.length).toBeGreaterThan(5);
    const sealed: string[] = [];
    for (const d of doors) {
      const path = [...PATHS].sort((a, b) => distanceToPolyline(d.outside, a.points) - a.width / 2 - (distanceToPolyline(d.outside, b.points) - b.width / 2))[0]!;
      const onPath = (p: Vec2) => distanceToPolyline(p, path.points) < path.width / 2;
      if (!reaches(d.outside, onPath, 40)) sealed.push(`${d.id} (from ${path.name ?? 'path'})`);
    }
    console.log(`[margins] door sweep: ${doors.length} walk-in doors, sealed: ${sealed.length ? sealed.join(', ') : 'none'}`);
    expect(sealed).toEqual([]);
  });
  it('every spawn point reaches the Town Square — and, under the same fill, every walk-in door (one connected walk)', () => {
    const sq = LOCATIONS.find((l) => l.id === 'town_square')!;
    // The spawn points stand on the (unbuildable) Town Square itself, so "reaches the square" is
    // checked with a real walk out of it: one flood from the first spawn point must take in every
    // other spawn point and every walk-in door's outside point.
    const cell = (p: Vec2) => Math.round(p.x / G) * 100000 + Math.round(p.z / G);
    const seen = new Set<number>();
    const walked = new Set<number>();
    const start = SPAWN_POINTS[0]!.position;
    expect(Math.hypot(start.x - sq.center.x, start.z - sq.center.z)).toBeLessThan(sq.radius);
    const si = Math.round(start.x / G);
    const sj = Math.round(start.z / G);
    expect(free(si, sj)).toBe(true);
    const q: [number, number][] = [[si, sj]];
    seen.add(si * 100000 + sj);
    walked.add(si * 100000 + sj);
    let blocked = 0;
    for (let h = 0; h < q.length; h++) {
      const [i, j] = q[h]!;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const ni = i + di;
        const nj = j + dj;
        const key = ni * 100000 + nj;
        if (seen.has(key)) continue;
        seen.add(key);
        const p = { x: ni * G, z: nj * G };
        if (Math.hypot(p.x - sq.center.x, p.z - sq.center.z) > 75 || interiorAt(p)) continue;
        if (!free(ni, nj)) {
          if (touchesFill(ni, nj)) blocked++;
          continue;
        }
        walked.add(key);
        q.push([ni, nj]);
      }
    }
    const reached = (p: Vec2) => walked.has(cell(p));
    const cut = SPAWN_POINTS.filter((s) => !reached(s.position)).map((s) => s.id);
    const doors = INTERIORS.flatMap((it) => it.doors).filter((d) => !reached(d.outside)).map((d) => d.id);
    console.log(`[margins] route sweep: flood of ${q.length} cells from ${SPAWN_POINTS[0]!.id}; stopped by the wall fill at ${blocked} cells; cut off: spawns ${cut.length}, doors ${doors.length}`);
    expect(blocked, 'the fill must actually stand in the way somewhere').toBeGreaterThan(100);
    expect(cut).toEqual([]);
    expect(doors).toEqual([]);
  }, 15_000); // Cycle 13 VT: 1.08 s CPU alone (median of 3, one worker); 10 x that, rounded up to 5 s (min 15 s)
});

describe('AC4: clearing unchanged', () => {
  const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);
  it('clearableNature(): the same ids as before (per kind: 120 of 175 trees, 18 rocks, 125 bushes)', () => {
    const c = [...clearableNature().values()];
    const by: Record<string, number> = {};
    for (const n of c) by[n.kind] = (by[n.kind] ?? 0) + 1;
    expect(TREES.length).toBe(175);
    expect(by).toEqual({ tree: 120, rock: 18, bush: 125 });
    // Recorded at 374abaf (before this change): sha256 of the sorted ids, comma-joined.
    expect(sha(c.map((n) => n.id).sort().join(','))).toBe('80f9123164426e75');
  });
  it('treeKeptFor answers unchanged for every tree', () => {
    const answers = TREES.map((t) => `${t.id}=${treeKeptFor(natureItem(t.id)!) ?? ''}`).join('\n');
    // Recorded at 374abaf (before this change): sha256 of "id=reason" lines in TREES order.
    expect(sha(answers)).toBe('c08d62426c1394ff');
  });
});

describe('AC5: buildable land, measured', () => {
  it('share of a 0.5 m grid over the island that is buildable: after ≥ before; nothing buildable before is refused now', () => {
    let land = 0;
    let before = 0;
    let after = 0;
    let lost = 0;
    for (let x = Math.ceil(WORLD_BOUNDS.minX / 0.5) * 0.5; x <= WORLD_BOUNDS.maxX; x += 0.5)
      for (let z = Math.ceil(WORLD_BOUNDS.minZ / 0.5) * 0.5; z <= WORLD_BOUNDS.maxZ; z += 0.5) {
        if (!isOnIsland(x, z, 0)) continue;
        land++;
        const b = buildableAtWith({ x, z }, NATURE_MARGINS).code === 'ok';
        const a = ok({ x, z });
        if (b) before++;
        if (a) after++;
        if (b && !a) lost++;
      }
    const pct = (n: number) => ((100 * n) / land).toFixed(2);
    console.log(`[margins] buildable land (0.5 m grid, ${land} island points): before ${before} (${pct(before)} %), after ${after} (${pct(after)} %), +${after - before} points ≈ +${((after - before) * 0.25).toFixed(0)} m² (+${((100 * (after - before)) / before).toFixed(1)} % relative)`);
    expect(lost).toBe(0);
    expect(after).toBeGreaterThanOrEqual(before);
  });
});
