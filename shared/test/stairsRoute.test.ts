/**
 * Brief ST (cycle 06): the route-down rules — `routeDownExists` (is a flight down within walking reach
 * on a level?) and `safeDropFor` (where a stranded player is helped down to) — plus the stairs data
 * the engine gets from built pieces (`stairsOf`) and the cached level worlds.
 */
import { describe, expect, it } from 'vitest';
import {
  CONFIG,
  PIECES,
  SPAWN_POINTS,
  cachedLevelWorlds,
  createCollisionWorld,
  invalidateLevelWorlds,
  isWalkable,
  levelMove,
  levelWorld,
  pieceColliders,
  resolveMovement,
  routeDownExists,
  safeDropFor,
  stairsFoot,
  stairsOf,
  type PieceRecord,
  type Vec2,
} from '@elsewhere/shared';
import { BASE, COLS, DOOR, FLIGHT_A, H, ROWS, SITE, indexOf, piece, stairsHouse } from './stairsFixture.js';

const R = CONFIG.movement.playerRadius;
const flightA = () => piece('stairs', FLIGHT_A.x, FLIGHT_A.z, 0, 0, BASE + PIECES.floor.h);
/** A spot upstairs in the east of the house, well away from the stairwell. */
const UP: Vec2 = { x: SITE.x + 2, z: SITE.z + 3 };

/** A ground world holding the pieces' colliders (as the server's and the client's dynamic layer do). */
function groundOf(pieces: readonly PieceRecord[]) {
  const w = createCollisionWorld();
  for (const p of pieces) {
    const c = pieceColliders(p);
    if (c.length) w.dynamic.set(p.id, c);
  }
  return w;
}

describe('ST stairsOf: built flights as the engine’s data', () => {
  it('a flight rises from its boards to the top of its landing, with rails inside its footprint', () => {
    const ix = indexOf([...stairsHouse(), flightA()]);
    const [s] = stairsOf(ix);
    expect(s).toMatchObject({ x: FLIGHT_A.x, z: FLIGHT_A.z, rot: 0, level: 0, y: BASE + PIECES.floor.h, rail: 0.88 });
    expect(s!.y + s!.rise!).toBeCloseTo(BASE + H, 3);
  });
});

describe('ST routeDownExists', () => {
  it('true with the stairs; false once the stairs, or the floor under the player, are gone', () => {
    const house = [...stairsHouse(), flightA()];
    const ix = indexOf(house);
    expect(routeDownExists(ix, stairsOf(ix), UP, 1)).toBe(true);
    // The flight removed.
    const noStairs = indexOf(stairsHouse());
    expect(routeDownExists(noStairs, stairsOf(noStairs), UP, 1)).toBe(false);
    // The tile under the player removed (the stairs stay).
    const tile = house.find((p) => p.kind === 'floor' && p.level === 1 && p.x === COLS[2] && p.z === ROWS[3])!;
    const noFloor = indexOf(house.filter((p) => p !== tile));
    expect(routeDownExists(noFloor, stairsOf(noFloor), { x: tile.x, z: tile.z }, 1)).toBe(false);
    // Level 0 always has a way down (it is the ground).
    expect(routeDownExists(noStairs, [], { x: SITE.x, z: SITE.z }, 0)).toBe(true);
  });
  it('false when level-1 walls cut the player off from the top of the flight', () => {
    const walls = ROWS.map((r) => piece('wall', SITE.x, r, 1, 1, BASE + H));
    const ix = indexOf([...stairsHouse(), flightA(), ...walls]);
    expect(routeDownExists(ix, stairsOf(ix), UP, 1)).toBe(false);
    // On the flight's side of that wall the way down is still there.
    expect(routeDownExists(ix, stairsOf(ix), { x: SITE.x - 3, z: SITE.z + 3.2 }, 1)).toBe(true);
  });
});

describe('ST safeDropFor: the fallback order', () => {
  it('the foot of the stairs, then just outside the doorway, then a Town Square spawn', () => {
    const house = [...stairsHouse(), flightA()];
    const ix = indexOf(house);
    const g = groundOf(house);
    const a = safeDropFor(ix, stairsOf(ix), UP, 1, { ground: g });
    expect(a.via).toBe('stairs');
    expect(Math.hypot(a.x - stairsFoot(FLIGHT_A).x, a.z - stairsFoot(FLIGHT_A).z)).toBeLessThan(1);
    expect(isWalkable(a, R, g)).toBe(true);
    // A flight just removed still leaves its foot (the ground floor) to be helped down to.
    const bare = stairsHouse();
    const ixb = indexOf(bare);
    const gb = groundOf(bare);
    const removed = stairsOf(ix);
    expect(safeDropFor(ixb, [], UP, 1, { ground: gb, removed }).via).toBe('stairs');
    // No flight at all: outside the doorway (south of the south wall), on walkable ground.
    const b = safeDropFor(ixb, [], UP, 1, { ground: gb });
    expect(b.via).toBe('doorway');
    expect(b.z).toBeLessThan(DOOR.z - 0.5);
    expect(Math.abs(b.x - DOOR.x)).toBeLessThan(1);
    expect(isWalkable(b, R, gb)).toBe(true);
    // No doorway either: a Town Square spawn.
    const sealed = bare.map((p) => (p.kind === 'doorway' ? { ...p, kind: 'wall' as const } : p));
    const c = safeDropFor(indexOf(sealed), [], UP, 1, { ground: groundOf(sealed) });
    expect(c.via).toBe('square');
    expect(Math.min(...SPAWN_POINTS.map((s) => Math.hypot(s.position.x - c.x, s.position.z - c.z)))).toBeLessThan(2);
  });
});

describe('ST: climbing a built flight with the shared levelMove', () => {
  it('up from the ground floor to the landing and back down, between the rails; the ground under it stays solid', () => {
    const house = [...stairsHouse(), flightA()];
    const ix = indexOf(house);
    const g = groundOf(house);
    const stairs = stairsOf(ix);
    const worlds = cachedLevelWorlds(ix, stairs);
    const walk = (from: Vec2, to: Vec2, level: number) => {
      let at = from;
      let lv = level;
      for (let i = 0; i < 200 && Math.hypot(to.x - at.x, to.z - at.z) > 0.02; i++) {
        const d = Math.hypot(to.x - at.x, to.z - at.z);
        const k = Math.min(1, 0.2 / d);
        const m = levelMove(worlds, stairs, lv, at, { x: at.x + (to.x - at.x) * k, z: at.z + (to.z - at.z) * k }, R, g);
        if (Math.hypot(m.at.x - at.x, m.at.z - at.z) < 1e-6) break;
        at = m.at;
        lv = m.level;
      }
      return { at, level: lv };
    };
    const foot = stairsFoot(FLIGHT_A);
    const top = { x: FLIGHT_A.x, z: FLIGHT_A.z + 2.1 };
    const up = walk(foot, top, 0);
    expect(up.level).toBe(1);
    expect(Math.hypot(up.at.x - top.x, up.at.z - top.z)).toBeLessThan(0.05);
    const down = walk(top, foot, 1);
    expect(down.level).toBe(0);
    expect(Math.hypot(down.at.x - foot.x, down.at.z - foot.z)).toBeLessThan(0.05);
    // From the ground floor beside / beyond the flight, its rails and the space under it stop you.
    const beside = resolveMovement({ x: FLIGHT_A.x + 1.6, z: FLIGHT_A.z + 1 }, { x: FLIGHT_A.x, z: FLIGHT_A.z + 1 }, R, g);
    expect(beside.x).toBeGreaterThan(FLIGHT_A.x + 1 + R - 0.01);
    const under = resolveMovement({ x: FLIGHT_A.x, z: FLIGHT_A.z + 2.6 }, { x: FLIGHT_A.x, z: FLIGHT_A.z }, R, g);
    expect(under.z).toBeGreaterThan(FLIGHT_A.z + 1.5 + R - 0.01);
    // Walking up the flight's side on the ground never changes the level.
    const side = walk({ x: FLIGHT_A.x + 1.5, z: FLIGHT_A.z - 1.5 }, { x: FLIGHT_A.x + 1.5, z: FLIGHT_A.z + 2.5 }, 0);
    expect(side.level).toBe(0);
  });
});

describe('ST cached level worlds', () => {
  it('match the per-query worlds, and a piece change invalidates them', () => {
    const house = [...stairsHouse(), flightA()];
    const ix = indexOf(house);
    const stairs = stairsOf(ix);
    const cached = cachedLevelWorlds(ix, stairs);
    const w1 = cached(1, { minX: 0, maxX: 0, minZ: 0, maxZ: 0 })!;
    expect(cached(1, { minX: 0, maxX: 0, minZ: 0, maxZ: 0 })).toBe(w1); // memoised
    for (let i = 0; i < 200; i++) {
      const p = { x: SITE.x - 4 + (i % 20) * 0.4, z: SITE.z - 4 + Math.floor(i / 20) * 0.8 };
      const near = { minX: p.x - R, maxX: p.x + R, minZ: p.z - R, maxZ: p.z + R };
      expect(isWalkable(p, R, w1)).toBe(isWalkable(p, R, levelWorld(ix, 1, stairs, near)!));
    }
    // A piece change: same stairs list object, but the index changed → a fresh world.
    const extra = piece('chair', SITE.x + 1, SITE.z + 2, 0, 1, BASE + H);
    ix.add(extra);
    const w2 = cached(1, { minX: 0, maxX: 0, minZ: 0, maxZ: 0 })!;
    expect(w2).not.toBe(w1);
    expect(isWalkable({ x: extra.x, z: extra.z }, R, w2)).toBe(false);
    // An explicit invalidation (a remove + add keeps the size) also rebuilds.
    invalidateLevelWorlds(ix);
    expect(cached(1, { minX: 0, maxX: 0, minZ: 0, maxZ: 0 })).not.toBe(w2);
  });
  it('an upstairs move across 2,000 pieces costs at most 0.2 ms p95 (cached)', () => {
    // 2,000 pieces: the house plus a field of upper floors and walls around it.
    const pieces: PieceRecord[] = [...stairsHouse(), flightA()];
    for (let i = 0; pieces.length < 2000; i++) {
      const x = 10 + (i % 30) * 2;
      const z = 10 + Math.floor(i / 30) * 2;
      pieces.push(piece(i % 3 ? 'floor' : 'wall', x, z, i % 2, i % 3 ? 1 : 0, BASE));
    }
    const ix = indexOf(pieces);
    const stairs = stairsOf(ix);
    const worlds = cachedLevelWorlds(ix, stairs);
    levelMove(worlds, stairs, 1, UP, { x: UP.x + 0.2, z: UP.z }, R); // warm the cache
    const times: number[] = [];
    for (let i = 0; i < 400; i++) {
      const a = { x: UP.x + Math.sin(i) * 1.5, z: UP.z - 0.5 + Math.cos(i * 0.7) * 0.8 };
      const t0 = performance.now();
      levelMove(worlds, stairs, 1, a, { x: a.x + 0.2, z: a.z + 0.05 }, R);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.floor(times.length * 0.95)]!;
    console.log(`[ST] upstairs move over ${ix.size} pieces: p95 ${(p95 * 1000).toFixed(1)} µs`);
    expect(p95).toBeLessThanOrEqual(0.2);
  });
});

describe('ST level-0 micro-benchmark (the flag on, a built flight in the world; fails only beyond +10%)', { timeout: 120_000 }, () => {
  it('a ground move through levelMove costs what resolveMovement does', () => {
    const house = [...stairsHouse(), flightA()];
    const ix = indexOf(house);
    const ground = groundOf(house);
    const stairs = stairsOf(ix);
    const worlds = cachedLevelWorlds(ix, stairs);
    let seed = 0x57;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const moves: { from: Vec2; to: Vec2 }[] = [];
    while (moves.length < 1500) {
      const c = moves.length % 2 ? { x: SITE.x + 8, z: SITE.z } : { x: 0, z: 0 };
      const from = { x: c.x + (rnd() - 0.5) * 8, z: c.z + (rnd() - 0.5) * 8 };
      const a = rnd() * Math.PI * 2;
      const len = rnd() * 2;
      moves.push({ from, to: { x: from.x + Math.sin(a) * len, z: from.z + Math.cos(a) * len } });
    }
    for (const m of moves) expect(levelMove(worlds, stairs, 0, m.from, m.to, R, ground)).toEqual({ at: resolveMovement(m.from, m.to, R, ground), level: 0 });
    const time = (f: () => void) => {
      const t0 = performance.now();
      f();
      return performance.now() - t0;
    };
    let bl = Infinity;
    let bb = Infinity;
    // Interleaved (alternating order), best of 60: load on the machine slows both alike and the minimum filters it out.
    const base = () => moves.forEach((m) => resolveMovement(m.from, m.to, R, ground));
    const lv = () => moves.forEach((m) => levelMove(worlds, stairs, 0, m.from, m.to, R, ground));
    for (let k = 0; k < 60; k++) {
      if (k % 2) {
        bl = Math.min(bl, time(lv));
        bb = Math.min(bb, time(base));
      } else {
        bb = Math.min(bb, time(base));
        bl = Math.min(bl, time(lv));
      }
    }
    console.log(`[ST bench] resolveMovement ${((bb * 1000) / moves.length).toFixed(2)} us/move, levelMove at level 0 ${((bl * 1000) / moves.length).toFixed(2)} us/move (${((bl / bb - 1) * 100).toFixed(1)}%)`);
    expect(bl / bb).toBeLessThan(1.1);
  });
});
