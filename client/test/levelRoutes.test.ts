/**
 * Brief LU (cycle 07): tap-to-move routes across storeys — a small graph over the shared `levelLinks`
 * (flights and ladders), at most 3 links, each storey walked on its own NavGrid. Every route here is
 * also followed with the shared `levelMove` (what LocalPlayer predicts and the server's `upstairsMove`
 * runs), a ladder crossed as the server's climb would (to its other spot, on the other level).
 * Fixtures: shared/test/stairsFixture.ts (the house with an attic), shared/test/ladderFixture.ts.
 */
import { afterAll, describe, expect, it } from 'vitest';
import {
  CONFIG,
  PIECES,
  cachedLevelWorlds,
  createCollisionWorld,
  footprintOf,
  isWalkable,
  levelLinks,
  levelMove,
  pieceColliders,
  stairsOf,
  type CollisionWorld,
  type PieceRecord,
  type Vec2,
} from '@elsewhere/shared';
import { CLIMB_TIMEOUT_MS, MAX_ROUTE_LINKS, ROUTE_FAILED_TEXT, cancelPath, nav, planLevelRoute, planRoute, routeClimbPending, setStoreySource, walkTo, type LevelRoute, type StoreySource } from '../src/player/navigation.js';
import { runtime } from '../src/state/runtime.js';
import { useUiStore } from '../src/state/uiStore.js';
import { NavGrid } from '../src/player/pathfinding.js';
import { BASE, FLIGHT_A, FLIGHT_B, H, indexOf, piece, stairsHouse } from '../../shared/test/stairsFixture.js';
import { LADDER, loftRoom } from '../../shared/test/ladderFixture.js';

const R = CONFIG.movement.playerRadius;
let version = 1_000_000;

interface Site {
  src: StoreySource;
  ground: NavGrid;
  groundWorld: CollisionWorld;
}

/** A source over `pieces` (its own index, flights, ladders and level worlds) and a ground grid with only the pieces' colliders. */
function site(pieces: PieceRecord[]): Site {
  const ix = indexOf(pieces);
  const stairs = stairsOf(ix);
  const worlds = cachedLevelWorlds(ix, stairs);
  const groundWorld = createCollisionWorld(pieces.filter((p) => p.level === 0).flatMap((p) => pieceColliders(p)), () => true);
  const xs = pieces.map((p) => p.x);
  const zs = pieces.map((p) => p.z);
  const ground = new NavGrid({ bounds: { minX: Math.min(...xs) - 8, maxX: Math.max(...xs) + 8, minZ: Math.min(...zs) - 8, maxZ: Math.max(...zs) + 8 }, world: groundWorld }).build();
  const src: StoreySource = {
    worlds,
    stairs,
    version: version++,
    floorsNear: (level, p, reach) => ix.query({ minX: p.x - reach, maxX: p.x + reach, minZ: p.z - reach, maxZ: p.z + reach }, 0.01).filter((q) => q.level === level && q.kind === 'floor').map(footprintOf),
    links: levelLinks(ix),
  };
  return { src, ground, groundWorld };
}

/** The fixture house with both flights: 0 → 1 (west) and 1 → 2 (east). */
const twoFlights = () => [...stairsHouse(), piece('stairs', FLIGHT_A.x, FLIGHT_A.z, 0, 0, BASE + PIECES.floor.h), piece('stairs', FLIGHT_B.x, FLIGHT_B.z, 0, 1, BASE + H)];
/** The house with flight A only, and a loft ladder from level 1 to the attic against the east wall. */
function flightAndLadder(): PieceRecord[] {
  const out = [...stairsHouse(), piece('stairs', FLIGHT_A.x, FLIGHT_A.z, 0, 0, BASE + PIECES.floor.h)];
  // Close the attic's gap to one column (x -16..-14), so the ladder's landing is the tiles at x -18..-16.
  out.push(piece('floor', -17, 0, 0, 2, BASE + 2 * H), piece('floor', -17, 2, 0, 2, BASE + 2 * H));
  out.push(piece('ladder', -14.5, 1, 3, 1, BASE + H + PIECES.floor.h));
  return out;
}

/** Follow a route with the shared prediction; a ladder is crossed as the server's climb does. */
function follow(s: Site, from: Vec2, fromLevel: number, route: LevelRoute): { at: Vec2; level: number } {
  const worlds = s.src.worlds;
  let cur = { at: { ...from }, level: fromLevel };
  for (const step of route.steps) {
    expect(cur.level, `${step.kind} starts on its level`).toBe(step.level);
    if (step.kind === 'ladder') {
      const link = s.src.links!.find((l) => l.id === step.linkId)!;
      const spot = step.toLevel > step.level ? link.bottom : link.top;
      expect(Math.hypot(cur.at.x - spot.x, cur.at.z - spot.z), 'at the ladder’s spot').toBeLessThan(0.2);
      cur = { at: { ...step.points[0]! }, level: step.toLevel };
      continue;
    }
    for (const wp of step.points) {
      if (step.kind === 'walk') {
        // Each walking point is walkable in its storey's world (the ground's for level 0).
        const w = step.level === 0 ? s.groundWorld : worlds(step.level, { minX: wp.x - 1, maxX: wp.x + 1, minZ: wp.z - 1, maxZ: wp.z + 1 })!;
        expect(isWalkable(wp, R, w), `walk point ${wp.x.toFixed(2)},${wp.z.toFixed(2)} on level ${step.level}`).toBe(true);
      }
      for (let i = 0; i < 400 && Math.hypot(wp.x - cur.at.x, wp.z - cur.at.z) > 0.02; i++) {
        const d = Math.hypot(wp.x - cur.at.x, wp.z - cur.at.z);
        const k = Math.min(1, 0.2 / d);
        cur = levelMove(worlds, s.src.stairs, cur.level, cur.at, { x: cur.at.x + (wp.x - cur.at.x) * k, z: cur.at.z + (wp.z - cur.at.z) * k }, R, s.groundWorld);
      }
      expect(Math.hypot(wp.x - cur.at.x, wp.z - cur.at.z), `reached ${wp.x.toFixed(2)},${wp.z.toFixed(2)} (${step.kind})`).toBeLessThan(0.05);
    }
    expect(cur.level, `${step.kind} ends on its level`).toBe(step.toLevel);
  }
  return cur;
}
const kinds = (r: LevelRoute) => r.steps.filter((s) => s.kind !== 'walk').map((s) => s.kind);

describe('LU: routes across storeys', () => {
  it('0 → 2 and 2 → 0 via two flights', () => {
    const s = site(twoFlights());
    const outside = { x: -17, z: -5.5 }; // south of the house, through its doorway
    const attic = { x: -20, z: -1.5 };
    const up = planLevelRoute(outside, 0, attic, 2, s.ground, s.src)!;
    expect(up).toBeTruthy();
    expect(up.exact).toBe(true);
    expect(up.links).toBe(2);
    expect(kinds(up)).toEqual(['stairs', 'stairs']);
    const end = follow(s, outside, 0, up);
    expect(end.level).toBe(2);
    expect(Math.hypot(end.at.x - attic.x, end.at.z - attic.z)).toBeLessThan(0.05);
    const down = planLevelRoute(attic, 2, outside, 0, s.ground, s.src)!;
    expect(down.links).toBe(2);
    expect(kinds(down)).toEqual(['stairs', 'stairs']);
    const back = follow(s, attic, 2, down);
    expect(back.level).toBe(0);
    expect(Math.hypot(back.at.x - outside.x, back.at.z - outside.z)).toBeLessThan(0.05);
    // The one-polyline form (ST's planRoute) now spans both flights too.
    expect(planRoute(outside, 0, attic, 2, s.ground, s.src)).toBeTruthy();
  });

  it('0 → 1 via a ladder', () => {
    const l = LADDER[0]!;
    const s = site([...loftRoom({ rot: 0 }), piece('ladder', l.x, l.z, l.rot, 0, BASE + PIECES.floor.h)]);
    expect(s.src.links!.map((k) => k.kind)).toEqual(['ladder']);
    const from = { x: -17, z: 0.5 };
    const to = { x: -17, z: 2.2 };
    const r = planLevelRoute(from, 0, to, 1, s.ground, s.src)!;
    expect(r.links).toBe(1);
    expect(kinds(r)).toEqual(['ladder']);
    const ladder = r.steps.find((k) => k.kind === 'ladder')!;
    expect(ladder).toMatchObject({ level: 0, toLevel: 1, linkId: s.src.links![0]!.id });
    const end = follow(s, from, 0, r);
    expect(end.level).toBe(1);
    expect(Math.hypot(end.at.x - to.x, end.at.z - to.z)).toBeLessThan(0.05);
    // And back down by the same ladder.
    const down = planLevelRoute(to, 1, from, 0, s.ground, s.src)!;
    expect(kinds(down)).toEqual(['ladder']);
    expect(follow(s, to, 1, down).level).toBe(0);
  });

  it('0 → 2 via a flight then a ladder (and back)', () => {
    const s = site(flightAndLadder());
    expect(s.src.links!.map((k) => k.kind).sort()).toEqual(['ladder', 'stairs']);
    const from = { x: -17, z: -1.5 };
    const to = { x: -20.5, z: -1.5 };
    const r = planLevelRoute(from, 0, to, 2, s.ground, s.src)!;
    expect(r).toBeTruthy();
    expect(kinds(r)).toEqual(['stairs', 'ladder']);
    const end = follow(s, from, 0, r);
    expect(end.level).toBe(2);
    expect(Math.hypot(end.at.x - to.x, end.at.z - to.z)).toBeLessThan(0.05);
    const down = planLevelRoute(to, 2, from, 0, s.ground, s.src)!;
    expect(kinds(down)).toEqual(['ladder', 'stairs']);
    expect(follow(s, to, 2, down).level).toBe(0);
  });

  it('3 links are fine, a 4th is refused (two three-storey houses side by side)', () => {
    const shift = (ps: PieceRecord[], dx: number) => ps.map((p) => ({ ...p, x: p.x + dx }));
    const s = site([...twoFlights(), ...shift(twoFlights(), 12)]);
    expect(s.src.links).toHaveLength(4);
    expect(MAX_ROUTE_LINKS).toBe(3);
    const atticA = { x: -20, z: -1.5 };
    const storey1B = { x: -20 + 12 + 3, z: -1.5 };
    const atticB = { x: -20 + 12, z: -1.5 };
    // Attic of house A → storey 1 of house B: down two flights, up one (3 links).
    const three = planLevelRoute(atticA, 2, storey1B, 1, s.ground, s.src)!;
    expect(three).toBeTruthy();
    expect(three.links).toBe(3);
    const end = follow(s, atticA, 2, three);
    expect(end.level).toBe(1);
    expect(Math.hypot(end.at.x - storey1B.x, end.at.z - storey1B.z)).toBeLessThan(0.05);
    // Attic to attic needs 4: refused — only the same-storey walk to the nearest reachable point remains
    // (as on one storey before), with no link crossed; with a 4-link allowance the route exists, so it is
    // the cap that refuses it.
    const four = planLevelRoute(atticA, 2, atticB, 2, s.ground, s.src)!;
    expect(four.links).toBe(0);
    expect(four.exact).toBe(false);
    expect(Math.hypot(four.goal.x - atticB.x, four.goal.z - atticB.z)).toBeGreaterThan(3);
    expect(planLevelRoute(atticA, 2, atticB, 2, s.ground, s.src, 4)!.links).toBe(4);
  });

  it('unreachable targets give no route', () => {
    // Flight A only: the attic (level 2) cannot be reached from the ground.
    const s = site([...stairsHouse(), piece('stairs', FLIGHT_A.x, FLIGHT_A.z, 0, 0, BASE + PIECES.floor.h)]);
    expect(planLevelRoute({ x: -17, z: -5.5 }, 0, { x: -20, z: -1.5 }, 2, s.ground, s.src)).toBeNull();
    expect(planRoute({ x: -17, z: -5.5 }, 0, { x: -20, z: -1.5 }, 2, s.ground, s.src)).toBeNull();
    // A storey-1 point where no house is.
    expect(planLevelRoute({ x: -17, z: -5.5 }, 0, { x: 30, z: 30 }, 1, s.ground, s.src)).toBeNull();
    // A house with no way up at all.
    const t = site(stairsHouse());
    expect(planLevelRoute({ x: -17, z: -5.5 }, 0, { x: -17, z: 2 }, 1, t.ground, t.src)).toBeNull();
  });

  it('from part-way up a flight (a re-plan on the run): on over its top, or back off its foot', () => {
    const s = site(twoFlights());
    const mid = { x: FLIGHT_A.x, z: FLIGHT_A.z + 0.3 }; // on flight A, its own level 0
    const up = planLevelRoute(mid, 0, { x: -15, z: 4 }, 1, s.ground, s.src)!;
    expect(up).toBeTruthy();
    expect(up.steps[0]).toMatchObject({ kind: 'stairs', level: 0, toLevel: 1 });
    expect(follow(s, mid, 0, up).level).toBe(1);
    const down = planLevelRoute(mid, 0, { x: -17, z: -5.5 }, 0, s.ground, s.src)!;
    expect(down).toBeTruthy();
    expect(down.steps[0]).toMatchObject({ kind: 'walk', level: 0 });
    const end = follow(s, mid, 0, down);
    expect(end.level).toBe(0);
    expect(Math.hypot(end.at.x + 17, end.at.z + 5.5)).toBeLessThan(0.05);
  });

  it('the same storey: a direct path when it reaches the point (no links)', () => {
    const s = site(twoFlights());
    const r = planLevelRoute({ x: -17, z: -1.5 }, 1, { x: -15, z: 4 }, 1, s.ground, s.src)!;
    expect(r.links).toBe(0);
    expect(r.exact).toBe(true);
    expect(r.steps.map((k) => k.kind)).toEqual(['walk']);
  });
});

describe('LU: following a route across a ladder (the climb is the server’s)', { timeout: 30_000 }, () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  afterAll(() => {
    setStoreySource(null);
    Object.assign(runtime.localPlayer, { ready: false, level: 0 });
  });
  /** The loft room's source registered as the client's, and the local player upstairs on it. */
  function upstairsInLoft() {
    const l = LADDER[0]!;
    const s = site([...loftRoom({ rot: 0 }), piece('ladder', l.x, l.z, l.rot, 0, BASE + PIECES.floor.h)]);
    setStoreySource(s.src);
    const link = s.src.links![0]!;
    Object.assign(runtime.localPlayer, { ready: true, x: -17, z: 2.2, level: 1 });
    return { s, link };
  }

  it('the walk ends at the ladder with its climb interact; after the server’s climb the route goes on', async () => {
    const { link } = upstairsInLoft();
    const goal = { x: -17, z: 0.5 };
    expect(walkTo(goal, { level: 0 })).toBe(true);
    // This leg: to the ladder's top spot, then the ordinary interact on the ladder (nothing else is sent).
    expect(nav.onArrive).toEqual({ kind: 'interact', id: `bp:${link.id}` });
    expect(nav.arriveNear).toEqual(link.top);
    expect(nav.goal).toEqual(goal);
    expect(nav.goalLevel).toBe(0);
    // Arrived (LocalPlayer's arrive(): cancelPath, then the interact): the route waits for the climb.
    Object.assign(runtime.localPlayer, { x: link.top.x, z: link.top.z });
    cancelPath();
    expect(routeClimbPending()).toBe(true);
    expect(nav.goal).toBeNull();
    // The server's climb: we are at the foot, on level 0. After the climb is drawn the route goes on.
    await sleep(100);
    Object.assign(runtime.localPlayer, { x: link.bottom.x, z: link.bottom.z, level: 0 });
    await sleep(900);
    expect(routeClimbPending()).toBe(false);
    expect(nav.goal).toEqual(goal);
    expect(nav.onArrive).toBeNull();
    cancelPath();
  });

  it('no climb from the server within 3 s: the route ends with the notice', async () => {
    const { link } = upstairsInLoft();
    expect(walkTo({ x: -17, z: 0.5 }, { level: 0 })).toBe(true);
    Object.assign(runtime.localPlayer, { x: link.top.x, z: link.top.z });
    cancelPath();
    expect(routeClimbPending()).toBe(true);
    const before = useUiStore.getState().notifications.length;
    await sleep(CLIMB_TIMEOUT_MS + 300);
    expect(routeClimbPending()).toBe(false);
    expect(nav.goal).toBeNull();
    expect(useUiStore.getState().notifications.slice(before).map((n) => n.text)).toContain(ROUTE_FAILED_TEXT);
  });

  it('a manual stop on the way to the ladder ends the route (no climb is awaited)', () => {
    upstairsInLoft();
    expect(walkTo({ x: -17, z: 0.5 }, { level: 0 })).toBe(true);
    cancelPath(); // a key press far from the ladder's spot
    expect(routeClimbPending()).toBe(false);
  });
});
