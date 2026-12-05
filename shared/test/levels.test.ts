/**
 * Brief SE (cycle 06): the stairs engine's pure level data (shared/src/levels.ts) and the
 * level-aware entry points of collision.ts.
 *
 * Fixture: a 6 x 6 m built room at SITE with a second storey. A flight of stairs (data, not a
 * piece: stage 1 has no stairs piece) climbs along the inside of the west wall from the room's
 * ground floor to a landing tile on level 1; the level-1 floor has a stairwell where the flight
 * comes up. Level 1 also has an inner wall that exists only upstairs, and there is a lone level-1
 * tile with no walls at all (a balcony) to show that floor edges act as walls.
 */
import { describe, expect, it } from 'vitest';
import {
  CONFIG,
  PieceIndex,
  collidesAt,
  createCollisionWorld,
  groundHeight,
  isWalkable,
  levelColliders,
  levelSurfaceAt,
  levelWorld,
  levelWorlds,
  pieceColliders,
  pushOut,
  resolveMovement,
  resolveMovementUpper,
  rotateOffset,
  stairsTransition,
  yawOfRot,
  type CollisionWorld,
  type PieceKind,
  type PieceLike,
  type StairsPlacement,
  type Vec2,
} from '@elsewhere/shared';

const R = CONFIG.movement.playerRadius;
const H = CONFIG.building.storeyHeight;
const SITE = { x: -18, z: 1 };
const BASE = groundHeight(SITE.x, SITE.z);
const BALCONY = { x: SITE.x + 9, z: SITE.z };

function house(): PieceLike[] {
  const out: PieceLike[] = [];
  let n = 0;
  const add = (kind: PieceKind, x: number, z: number, rot: number, level = 0) => out.push({ id: `lv${n++}`, kind, x, z, rot, level, y: BASE + level * H, ownerId: 'fixture' });
  for (const level of [0, 1]) {
    for (const d of [-2, 0, 2]) {
      add(level === 0 && d === 0 ? 'doorway' : 'wall', SITE.x + d, SITE.z - 3, 0, level);
      add('wall', SITE.x + d, SITE.z + 3, 0, level);
      add('wall', SITE.x - 3, SITE.z + d, 1, level);
      add('wall', SITE.x + 3, SITE.z + d, 1, level);
    }
  }
  for (const dx of [-2, 0, 2])
    for (const dz of [-2, 0, 2]) {
      add('floor', SITE.x + dx, SITE.z + dz, 0, 0);
      // The stairwell: no level-1 tiles over the flight (west column, south and middle rows).
      if (!(dx === -2 && dz !== 2)) add('floor', SITE.x + dx, SITE.z + dz, 0, 1);
    }
  // An inner wall upstairs only (running north-south at x = SITE.x + 1.5, middle row).
  add('wall', SITE.x + 1.5, SITE.z, 1, 1);
  add('floor', BALCONY.x, BALCONY.z, 0, 1);
  return out;
}

/** The flight: bottom at the room's south-west, climbing north (local +Z = world +Z for rot 0). */
const FLIGHT: StairsPlacement = { id: 'st1', x: SITE.x - 2, z: SITE.z, rot: 0, level: 0, y: BASE };

function setup() {
  const index = new PieceIndex();
  for (const p of house()) index.add(p);
  const ground = createCollisionWorld();
  for (const p of index.all()) {
    const c = pieceColliders(p);
    if (c.length) ground.dynamic.set(p.id, c);
  }
  const cw: CollisionWorld = { ...ground, levels: levelWorlds(index, [FLIGHT]) };
  return { index, cw };
}

/** A point in a flight's local frame (x across, z along the run), in world space. */
const onFlight = (s: StairsPlacement, x: number, z: number): Vec2 => {
  const o = rotateOffset({ x, z }, yawOfRot(s.rot));
  return { x: s.x + o.x, z: s.z + o.z };
};

describe('levelSurfaceAt (two-storey fixture)', () => {
  const { index } = setup();
  it('level 1 stands on the upper tiles (their top), level 2 on nothing', () => {
    expect(levelSurfaceAt(index, { x: SITE.x + 2, z: SITE.z + 2 }, 1)).toBeCloseTo(BASE + H, 9);
    expect(levelSurfaceAt(index, BALCONY, 1)).toBeCloseTo(BASE + H, 9);
    expect(levelSurfaceAt(index, { x: SITE.x + 2, z: SITE.z + 2 }, 2)).toBeNull();
    // Off any upper tile (outside the house, and over the stairwell without stairs data).
    expect(levelSurfaceAt(index, { x: SITE.x + 5.5, z: SITE.z }, 1)).toBeNull();
    expect(levelSurfaceAt(index, { x: SITE.x - 2, z: SITE.z - 0.5 }, 1)).toBeNull();
  });
  it('the flight is a ramp on both its levels; level 0 reports only stairs', () => {
    const st = [FLIGHT];
    expect(levelSurfaceAt(index, onFlight(FLIGHT, 0, -1.5), 0, st)).toBeCloseTo(BASE, 9);
    expect(levelSurfaceAt(index, onFlight(FLIGHT, 0, 0), 0, st)).toBeCloseTo(BASE + H / 2, 9);
    expect(levelSurfaceAt(index, onFlight(FLIGHT, 0, 0), 1, st)).toBeCloseTo(BASE + H / 2, 9);
    expect(levelSurfaceAt(index, onFlight(FLIGHT, 0, 1.5), 1, st)).toBeCloseTo(BASE + H, 9);
    expect(levelSurfaceAt(index, { x: SITE.x + 2, z: SITE.z }, 0, st)).toBeNull();
  });
});

describe('upper-level colliders', () => {
  const { index, cw } = setup();
  it('upper floor edges act as walls (a lone tile holds you on it)', () => {
    const lw = levelWorld(index, 1, [], { minX: BALCONY.x - 6, maxX: BALCONY.x + 6, minZ: BALCONY.z - 6, maxZ: BALCONY.z + 6 });
    for (const dir of [{ x: 1, z: 0 }, { x: -1, z: 0 }, { x: 0, z: 1 }, { x: 0, z: -1 }, { x: 0.7, z: 0.7 }]) {
      const end = resolveMovementUpper(BALCONY, { x: BALCONY.x + dir.x * 5, z: BALCONY.z + dir.z * 5 }, R, lw);
      // The whole body stays on the 2 x 2 m tile.
      expect(Math.abs(end.x - BALCONY.x)).toBeLessThanOrEqual(1 - R + 1e-3);
      expect(Math.abs(end.z - BALCONY.z)).toBeLessThanOrEqual(1 - R + 1e-3);
      expect(isWalkable(end, R, cw, 1)).toBe(true);
      // Through the provider (resolveMovement with a level) it is the same move.
      expect(resolveMovement(BALCONY, { x: BALCONY.x + dir.x * 5, z: BALCONY.z + dir.z * 5 }, R, cw, 1)).toEqual(end);
    }
    expect(isWalkable({ x: BALCONY.x + 1.5, z: BALCONY.z }, R, cw, 1)).toBe(false);
  });
  it('a level-1 wall blocks at level 1 and not at level 0', () => {
    const west = { x: SITE.x + 0.5, z: SITE.z };
    const east = { x: SITE.x + 2.4, z: SITE.z };
    // Level 0: the room is open across x = SITE.x + 1.5.
    const g = resolveMovement(west, east, R, cw);
    expect(g.x).toBeCloseTo(east.x, 6);
    expect(isWalkable({ x: SITE.x + 1.5, z: SITE.z }, R, cw)).toBe(true);
    expect(isWalkable({ x: SITE.x + 1.5, z: SITE.z }, R, cw, 0)).toBe(true);
    // Level 1: the inner wall stops you before it.
    const u = resolveMovement(west, east, R, cw, 1);
    expect(u.x).toBeLessThan(SITE.x + 1.5 - 0.12 - R + 1e-2);
    expect(isWalkable({ x: SITE.x + 1.5, z: SITE.z }, R, cw, 1)).toBe(false);
    // The outer walls upstairs block too; pieceColliders stays level-0 only.
    expect(levelColliders(index, 1).some((c) => c.id.includes('_lv'))).toBe(true);
    expect([...index.all()].filter((p) => p.level === 1).every((p) => pieceColliders(p).length === 0)).toBe(true);
    expect(levelColliders(index, 0)).toEqual([]);
  });
  it('no provider, or a level with no floor: nowhere to stand, the move stays put', () => {
    const plain = createCollisionWorld();
    const p = { x: SITE.x + 2, z: SITE.z + 2 };
    expect(isWalkable(p, R, plain, 1)).toBe(false);
    expect(resolveMovement(p, { x: p.x + 1, z: p.z }, R, plain, 1)).toEqual(p);
    expect(resolveMovement(p, { x: p.x + 1, z: p.z }, R, cw, 2)).toEqual(p);
    expect(resolveMovement(p, { x: Number.NaN, z: p.z }, R, cw, 1)).toEqual(p);
  });
  it('the stairwell is railed on its sides; its top opens onto the landing', () => {
    // From the level-1 floor east of the flight, walking west into the stairwell side: blocked.
    const from = { x: SITE.x - 0.4, z: SITE.z - 0.5 };
    expect(isWalkable(from, R, cw, 1)).toBe(true);
    const end = resolveMovement(from, { x: SITE.x - 2.5, z: SITE.z - 0.5 }, R, cw, 1);
    expect(end.x).toBeGreaterThan(SITE.x - 1 + R - 1e-2);
    // From the landing, walking south down into the flight: open.
    const landing = onFlight(FLIGHT, 0, 2.2);
    const down = resolveMovement(landing, onFlight(FLIGHT, 0, 0.8), R, cw, 1);
    expect(down.z).toBeCloseTo(onFlight(FLIGHT, 0, 0.8).z, 6);
  });
});

describe('stairsTransition', () => {
  for (const rot of [0, 1, 2, 3]) {
    const s: StairsPlacement = { ...FLIGHT, rot, id: `r${rot}` };
    it(`rot ${rot}: up and down along the run, never across a side or the bottom`, () => {
      const st = [s];
      // Climbing out of the top end: level 0 -> 1; walking back down onto the flight: 1 -> 0.
      expect(stairsTransition(st, onFlight(s, 0, 1.2), onFlight(s, 0, 1.8), 0)).toBe(1);
      expect(stairsTransition(st, onFlight(s, 0.6, 1.4), onFlight(s, 0.7, 1.6), 0)).toBe(1);
      expect(stairsTransition(st, onFlight(s, 0, 1.8), onFlight(s, 0, 1.2), 1)).toBe(0);
      // Already on the level the crossing leads to: no change.
      expect(stairsTransition(st, onFlight(s, 0, 1.2), onFlight(s, 0, 1.8), 1)).toBe(1);
      expect(stairsTransition(st, onFlight(s, 0, 1.8), onFlight(s, 0, 1.2), 0)).toBe(0);
      // Along the run but not across the top: no change.
      expect(stairsTransition(st, onFlight(s, 0, -1.2), onFlight(s, 0, 1.2), 0)).toBe(0);
      // The bottom end.
      expect(stairsTransition(st, onFlight(s, 0, -1.8), onFlight(s, 0, -1.2), 0)).toBe(0);
      expect(stairsTransition(st, onFlight(s, 0, -1.2), onFlight(s, 0, -1.8), 0)).toBe(0);
      // The sides of the footprint, either way, on either level.
      for (const level of [0, 1]) {
        expect(stairsTransition(st, onFlight(s, 0.8, 0), onFlight(s, 1.4, 0), level)).toBe(level);
        expect(stairsTransition(st, onFlight(s, -1.4, 1.4), onFlight(s, -0.8, 1.4), level)).toBe(level);
      }
      // Crossing the top LINE outside the footprint's width: no change.
      expect(stairsTransition(st, onFlight(s, 1.2, 1.2), onFlight(s, 1.2, 1.8), 0)).toBe(0);
      expect(stairsTransition(st, onFlight(s, -1.3, 1.8), onFlight(s, -1.3, 1.2), 1)).toBe(1);
      // Other levels are untouched by a flight from 0 to 1.
      expect(stairsTransition(st, onFlight(s, 0, 1.2), onFlight(s, 0, 1.8), 2)).toBe(2);
      // No stairs: never.
      expect(stairsTransition([], onFlight(s, 0, 1.2), onFlight(s, 0, 1.8), 0)).toBe(0);
    });
  }
});

/** The base commit's (c7fe967) resolveMovement, frozen verbatim over the exported primitives: the benchmark baseline. */
function baseResolveMovement(from: Vec2, to: Vec2, radius: number, cw: CollisionWorld): Vec2 {
  const EPS = 1e-4;
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const len = Math.hypot(dx, dz);
  if (!Number.isFinite(len)) return { x: from.x, z: from.z };
  const maxStep = Math.max(0.05, radius * 0.5);
  const steps = Math.min(256, Math.max(1, Math.ceil(len / maxStep)));
  const sx = dx / steps;
  const sz = dz / steps;
  let pos: Vec2 = { x: from.x, z: from.z };
  const startGroundOk = cw.groundWalkable(pos);
  const tryStep = (ox: number, oz: number): Vec2 | null => {
    const cand = pushOut({ x: pos.x + ox, z: pos.z + oz }, radius, cw);
    if (collidesAt(cand, radius, cw)) return null;
    if (startGroundOk && !cw.groundWalkable(cand)) return null;
    return cand;
  };
  for (let i = 0; i < steps; i++) {
    const next = tryStep(sx, sz) ?? (Math.abs(sx) > EPS ? tryStep(sx, 0) : null) ?? (Math.abs(sz) > EPS ? tryStep(0, sz) : null);
    if (!next) continue;
    pos = next;
  }
  return pos;
}

describe('level-0 micro-benchmark (logged against the base commit; fails only beyond +10%)', { timeout: 120_000 }, () => {
  it('resolveMovement at level 0 costs what it did', () => {
    const { cw } = setup();
    // Seeded moves around the fixture house and the Town Square.
    let seed = 0x5e;
    const rnd = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const moves: { from: Vec2; to: Vec2 }[] = [];
    for (let i = 0; i < 1500; i++) {
      const c = i % 2 ? SITE : { x: 0, z: 0 };
      const from = { x: c.x + (rnd() - 0.5) * 8, z: c.z + (rnd() - 0.5) * 8 };
      const a = rnd() * Math.PI * 2;
      const len = rnd() * 2;
      moves.push({ from, to: { x: from.x + Math.sin(a) * len, z: from.z + Math.cos(a) * len } });
    }
    for (const m of moves) expect(resolveMovement(m.from, m.to, R, cw)).toEqual(baseResolveMovement(m.from, m.to, R, cw));
    const time = (f: () => void) => {
      const t0 = performance.now();
      f();
      return performance.now() - t0;
    };
    const cur = () => {
      for (const m of moves) resolveMovement(m.from, m.to, R, cw);
    };
    const curLevel0 = () => {
      for (const m of moves) resolveMovement(m.from, m.to, R, cw, 0);
    };
    const base = () => {
      for (const m of moves) baseResolveMovement(m.from, m.to, R, cw);
    };
    // Interleaved, best of N: load on the machine slows all three alike and the minimum filters it out.
    let bc = Infinity;
    let bl = Infinity;
    let bb = Infinity;
    for (let k = 0; k < 25; k++) {
      bb = Math.min(bb, time(base));
      bc = Math.min(bc, time(cur));
      bl = Math.min(bl, time(curLevel0));
    }
    const us = (ms: number) => ((ms * 1000) / moves.length).toFixed(2);
    console.log(`[levels bench] base ${us(bb)} us/move, now ${us(bc)} us/move (${((bc / bb - 1) * 100).toFixed(1)}%), explicit level 0 ${us(bl)} us/move (${((bl / bb - 1) * 100).toFixed(1)}%)`);
    expect(bc / bb).toBeLessThan(1.1);
    expect(bl / bb).toBeLessThan(1.1);
  });
});
