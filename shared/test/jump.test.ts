/**
 * Brief JP (cycle 07): the pure jump rule (`planJump`) and perched moves (`perchMove`), at four
 * facings, on real pieces in a fresh collision world (shared/test/jumpYard.ts): landing on every
 * standable kind, never on a top too high, covered, or not standable; no crossing (walls, fences, half
 * walls, gates, the shore: a hop ends where a walk would); moves on a top; hops upstairs.
 */
import { describe, expect, it } from 'vitest';
import {
  CONFIG,
  PIECES,
  cachedLevelWorlds,
  footprintOf,
  groundHeight,
  isWalkable,
  isWalkableUpper,
  jumpArc,
  jumpArcY,
  levelMove,
  levelWorld,
  moveBounds,
  overTop,
  perchMove,
  planJump,
  resolveMovement,
  stairsOf,
  standTopAt,
  standTopOf,
  topCovered,
  type PieceKind,
  type PieceRecord,
  type Vec2,
} from '@elsewhere/shared';
import { YARD, jp, world } from './jumpYard.js';
import { indexOf, stairsHouse } from './stairsFixture.js';
import { LADDER, loftRoom } from './ladderFixture.js';

const R = CONFIG.movement.playerRadius;
const FACINGS = [0, Math.PI / 2, Math.PI, -Math.PI / 2] as const;
const dir = (yaw: number): Vec2 => ({ x: Math.sin(yaw), z: Math.cos(yaw) });
const STANDABLE: readonly PieceKind[] = ['crate', 'chest', 'barrel', 'table', 'dining_table', 'desk', 'kitchen_counter', 'shop_counter', 'dresser'];
const TOPS: Record<string, number> = { crate: 0.72, chest: 0.58, barrel: 0.9, table: 0.78, dining_table: 0.76, desk: 0.76, kitchen_counter: 0.92, shop_counter: 1.0, dresser: 0.95 };
const NOT_STANDABLE: readonly PieceKind[] = ['wall', 'half_wall', 'fence', 'gate', 'pillar', 'bench', 'sofa', 'bed', 'planter', 'stool', 'armchair', 'chair', 'lamp'];

/** Half the piece's extent along a facing (rot 0 pieces: w along x, d along z). */
const halfAlong = (kind: PieceKind, yaw: number) => (Math.abs(Math.sin(yaw)) > 0.5 ? PIECES[kind].w / 2 : PIECES[kind].d / 2);
/** A takeoff spot facing `yaw`, just clear of a piece at C (its near face 0.05 m beyond the player's radius). */
const before = (c: Vec2, kind: PieceKind, yaw: number, gap = 0.05): Vec2 => {
  const d = dir(yaw);
  const k = halfAlong(kind, yaw) + R + gap;
  return { x: c.x - d.x * k, z: c.z - d.z * k };
};
const side = (from: Vec2, wallC: Vec2, yaw: number) => {
  const d = dir(yaw);
  return (from.x - wallC.x) * d.x + (from.z - wallC.z) * d.z;
};

describe('the catalog: standable tops', () => {
  it('the nine kinds carry standTop with the brief’s heights; nothing else does', () => {
    for (const k of STANDABLE) {
      expect(PIECES[k].standTop, k).toBe(true);
      expect(PIECES[k].h, k).toBeCloseTo(TOPS[k]!, 6);
    }
    const flagged = Object.values(PIECES).filter((d) => d.standTop).map((d) => d.kind).sort();
    expect(flagged).toEqual([...STANDABLE].sort());
    for (const k of NOT_STANDABLE) expect(standTopOf(jp(k, 0, 0)), k).toBeNull();
  });
});

describe('planJump: landing on a top', () => {
  for (const kind of STANDABLE) {
    it(`lands on a ${kind} (top ${TOPS[kind]} m) at four facings`, () => {
      for (const yaw of FACINGS) {
        const c = { x: YARD.x, z: YARD.z };
        const from = before(c, kind, yaw);
        // The piece stands on the ground where you take off (so the rise is exactly its height).
        const p = jp(kind, c.x, c.z, 0, groundHeight(from.x, from.z));
        const { world: w, index } = world([p]);
        expect(isWalkable(from, R, w)).toBe(true);
        const plan = planJump({ index, from, level: 0, yaw, world: w });
        expect(plan.kind, `${kind} yaw ${yaw}`).toBe('top');
        expect(plan.piece?.id).toBe(p.id);
        expect(plan.toY).toBeCloseTo(p.y + TOPS[kind]!, 6);
        expect(overTop(p, plan.at)).toBe(true);
        expect(plan.dist).toBeGreaterThanOrEqual(CONFIG.jump.topMinDistance - 1e-9);
        expect(plan.dist).toBeLessThanOrEqual(CONFIG.jump.distance + 1e-9);
        // The arc clears the top by the brief's margin and lasts 0.5-0.65 s.
        expect(plan.apex).toBeGreaterThanOrEqual(Math.max(0.5, plan.toY - plan.fromY + 0.25) - 1e-9);
        expect(plan.durationMs).toBeGreaterThanOrEqual(500);
        expect(plan.durationMs).toBeLessThanOrEqual(650);
        expect(standTopAt(index, plan.at)?.id).toBe(p.id);
      }
    });
  }

  it('not onto a top more than 1.0 m above the takeoff (a crate raised 0.35 m: 1.07 m)', () => {
    for (const yaw of FACINGS) {
      const c = { x: YARD.x, z: YARD.z };
      const from = before(c, 'crate', yaw);
      const p = jp('crate', c.x, c.z, 0, groundHeight(from.x, from.z) + 0.35);
      const { world: w, index } = world([p]);
      const plan = planJump({ index, from, level: 0, yaw, world: w });
      expect(plan.kind).toBe('ground');
      expect(plan.at).toEqual(resolveMovement(from, { x: from.x + dir(yaw).x * 1.6, z: from.z + dir(yaw).z * 1.6 }, R, w));
    }
  });

  it('not onto a spot covered by a table lamp (across the table: nowhere left; along it: only past the lamp)', () => {
    for (const yaw of FACINGS) {
      const c = { x: YARD.x, z: YARD.z };
      const from = before(c, 'table', yaw);
      const table = jp('table', c.x, c.z, 0, groundHeight(from.x, from.z));
      const lamp = jp('table_lamp', c.x, c.z, 0, table.y + PIECES.table.h);
      const { world: w, index } = world([table, lamp]);
      const plan = planJump({ index, from, level: 0, yaw, world: w });
      const across = Math.abs(Math.cos(yaw)) > 0.5; // the table's 0.9 m depth: the lamp covers all of it
      if (across) {
        expect(plan.kind, `yaw ${yaw}`).toBe('ground');
        expect(overTop(table, plan.at)).toBe(false);
      } else {
        // Along the 1.4 m table the near end is free: it lands there, never on the lamp's spot.
        expect(plan.kind).toBe('top');
      }
      expect(topCovered(index, plan.at)).toBe(false);
      const lampFp = footprintOf(lamp);
      const gap = Math.max(lampFp.minX - plan.at.x, plan.at.x - lampFp.maxX, lampFp.minZ - plan.at.z, plan.at.z - lampFp.maxZ);
      if (plan.kind === 'top') expect(gap).toBeGreaterThan(0.2);
      // Without the lamp, the same hop lands on the table.
      const bare = world([table]);
      expect(planJump({ index: bare.index, from, level: 0, yaw, world: bare.world }).kind).toBe('top');
    }
  });

  for (const kind of ['wall', 'half_wall', 'fence', 'gate', 'pillar', 'bench', 'sofa', 'bed', 'planter'] as const) {
    it(`never onto a ${kind} (at four facings, aimed at its solid part)`, () => {
      for (const yaw of FACINGS) {
        // Turned so its long side faces the jumper; a gate is aimed at its post.
        const rot = Math.abs(Math.sin(yaw)) > 0.5 ? 1 : 0;
        const c = { x: YARD.x, z: YARD.z };
        const p = jp(kind, c.x, c.z, rot);
        const { world: w, index } = world([p]);
        const fp = footprintOf(p);
        const d = dir(yaw);
        const across = { x: d.z, z: d.x }; // along the piece's long side
        const off = kind === 'gate' ? 0.91 : 0;
        const halfDepth = Math.abs(d.x) > 0.5 ? (fp.maxX - fp.minX) / 2 : (fp.maxZ - fp.minZ) / 2;
        const k = halfDepth + R + 0.05;
        const from = { x: c.x - d.x * k + across.x * off, z: c.z - d.z * k + across.z * off };
        expect(isWalkable(from, R, w), `${kind} takeoff`).toBe(true);
        const plan = planJump({ index, from, level: 0, yaw, world: w });
        expect(plan.kind, `${kind} yaw ${yaw}`).toBe('ground');
        expect(plan.piece).toBeNull();
      }
    });
  }
});

describe('planJump: no crossing', () => {
  for (const kind of ['wall', 'fence', 'half_wall', 'gate'] as const) {
    it(`a jump at a ${kind} 0.5 m away ends this side of it, exactly where a walk would`, () => {
      for (const yaw of FACINGS) {
        const rot = Math.abs(Math.sin(yaw)) > 0.5 ? 1 : 0;
        const c = { x: YARD.x, z: YARD.z };
        const p = jp(kind, c.x, c.z, rot);
        const { world: w, index } = world([p]);
        const d = dir(yaw);
        const across = { x: d.z, z: d.x };
        const off = kind === 'gate' ? 0.91 : 0; // the gate's post, not its open gap
        const half = PIECES[kind].d / 2;
        const from = { x: c.x - d.x * (half + R + 0.5) + across.x * off, z: c.z - d.z * (half + R + 0.5) + across.z * off };
        const plan = planJump({ index, from, level: 0, yaw, world: w });
        const walk = resolveMovement(from, { x: from.x + d.x * 1.6, z: from.z + d.z * 1.6 }, R, w);
        expect(plan.at).toEqual(walk);
        expect(side(plan.at, c, yaw)).toBeLessThan(0);
        expect(isWalkable(plan.at, R, w)).toBe(true);
      }
    });
  }

  it('a jump toward a crate behind a fence does not land on it', () => {
    for (const yaw of FACINGS) {
      const rot = Math.abs(Math.sin(yaw)) > 0.5 ? 1 : 0;
      const c = { x: YARD.x, z: YARD.z };
      const d = dir(yaw);
      const fence = jp('fence', c.x, c.z, rot);
      const crate = jp('crate', c.x + d.x * 0.6, c.z + d.z * 0.6);
      const { world: w, index } = world([fence, crate]);
      const from = { x: c.x - d.x * (0.08 + R + 0.05), z: c.z - d.z * (0.08 + R + 0.05) };
      const plan = planJump({ index, from, level: 0, yaw, world: w });
      expect(plan.kind).toBe('ground');
      expect(side(plan.at, c, yaw)).toBeLessThan(0);
      // Control: with the fence gone, the same jump lands on the crate.
      const open = world([crate]);
      expect(planJump({ index: open.index, from, level: 0, yaw, world: open.world }).kind).toBe('top');
    }
  });

  it('at the shore it ends where walking would (on land)', () => {
    const w = world([]).world;
    const index = world([]).index;
    let tested = 0;
    for (let a = 0; a < Math.PI * 2 && tested < 8; a += Math.PI / 7) {
      // March out from the Town Square to the first spot that is not walkable: the shore (or something on it).
      let last: Vec2 | null = null;
      for (let r = 20; r < 140; r += 0.25) {
        const q = { x: Math.cos(a) * r, z: Math.sin(a) * r + 2 };
        if (!isWalkable(q, R, w)) break;
        last = q;
      }
      if (!last) continue;
      const yaw = Math.atan2(Math.cos(a), Math.sin(a));
      const plan = planJump({ index, from: last, level: 0, yaw, world: w });
      const walk = resolveMovement(last, { x: last.x + Math.sin(yaw) * 1.6, z: last.z + Math.cos(yaw) * 1.6 }, R, w);
      expect(plan.at).toEqual(walk);
      expect(w.groundWalkable(plan.at)).toBe(true);
      tested++;
    }
    expect(tested).toBeGreaterThanOrEqual(6);
  });
});

describe('perchMove: moves on a top', () => {
  it('a move within the top stays perched; off the edge lands outside the collider on walkable ground (four facings)', () => {
    for (const yaw of FACINGS) {
      const table = jp('dining_table', YARD.x, YARD.z);
      const { world: w } = world([table]);
      const d = dir(yaw);
      const on = { x: YARD.x, z: YARD.z };
      const within = perchMove(table, on, { x: on.x + d.x * 0.2, z: on.z + d.z * 0.2 }, w);
      expect(within.perched).toBe(true);
      expect(within.at.x).toBeCloseTo(on.x + d.x * 0.2, 6);
      expect(within.at.z).toBeCloseTo(on.z + d.z * 0.2, 6);
      // Walk to the edge in small steps (as moves arrive): the step that leaves lands beside the table.
      let at = on;
      let left = null as { at: Vec2; perched: boolean } | null;
      for (let i = 0; i < 40 && !left; i++) {
        const m = perchMove(table, at, { x: at.x + d.x * 0.2, z: at.z + d.z * 0.2 }, w);
        if (!m.perched) left = m;
        else at = m.at;
      }
      expect(left, `yaw ${yaw}`).not.toBeNull();
      expect(overTop(table, left!.at)).toBe(false);
      expect(isWalkable(left!.at, R, w)).toBe(true);
    }
  });

  it('off an edge against a wall it stays perched', () => {
    for (const yaw of FACINGS) {
      const rot = Math.abs(Math.sin(yaw)) > 0.5 ? 1 : 0;
      const d = dir(yaw);
      const table = jp('table', YARD.x, YARD.z, 0);
      const half = halfAlong('table', yaw);
      // A wall right behind the table's far edge (0.1 m gap: too narrow to stand in).
      const wall = jp('wall', YARD.x + d.x * (half + 0.1 + 0.12), YARD.z + d.z * (half + 0.1 + 0.12), rot);
      const { world: w } = world([table, wall]);
      let at = { x: YARD.x, z: YARD.z };
      for (let i = 0; i < 20; i++) {
        const m = perchMove(table, at, { x: at.x + d.x * 0.2, z: at.z + d.z * 0.2 }, w);
        expect(m.perched, `yaw ${yaw} step ${i}`).toBe(true);
        expect(overTop(table, m.at)).toBe(true);
        at = m.at;
      }
    }
  });

  it('a jump off a top lands on the ground beside it (or on the next top)', () => {
    for (const yaw of FACINGS) {
      const d = dir(yaw);
      const crate = jp('crate', YARD.x, YARD.z);
      const { world: w, index } = world([crate]);
      const plan = planJump({ index, from: { x: YARD.x, z: YARD.z }, level: 0, yaw, perchedOn: crate, world: w });
      expect(plan.kind).toBe('ground');
      expect(isWalkable(plan.at, R, w)).toBe(true);
      expect(Math.hypot(plan.at.x - YARD.x, plan.at.z - YARD.z)).toBeLessThanOrEqual(1.6 + 1e-6);
      // Two crates 1.2 m apart: from one, the hop lands on the other.
      const next = jp('crate', YARD.x + d.x * 1.2, YARD.z + d.z * 1.2);
      const two = world([crate, next]);
      const hop = planJump({ index: two.index, from: { x: YARD.x, z: YARD.z }, level: 0, yaw, perchedOn: crate, world: two.world });
      expect(hop.kind).toBe('top');
      expect(hop.piece?.id).toBe(next.id);
    }
  });
});

describe('planJump upstairs (level >= 1): a hop is a level move', () => {
  const r = CONFIG.movement.playerRadius;
  const check = (pieces: PieceRecord[], from: Vec2, yaw: number) => {
    const index = indexOf(pieces);
    const stairs = stairsOf(index);
    const worlds = cachedLevelWorlds(index, stairs);
    const upper = levelWorld(index, 1, stairs, moveBounds(from, from, r + 2));
    expect(isWalkableUpper(from, r, upper)).toBe(true);
    const plan = planJump({ index, from, level: 1, yaw, upper: { worlds, stairs } });
    const d = dir(yaw);
    const walk = levelMove(worlds, stairs, 1, from, { x: from.x + d.x * 1.6, z: from.z + d.z * 1.6 }, r);
    expect(plan.at).toEqual(walk.at);
    expect(plan.level).toBe(1);
    expect(plan.kind).toBe('ground');
    expect(isWalkableUpper(plan.at, r, levelWorld(index, 1, stairs, moveBounds(plan.at, plan.at, r + 2)))).toBe(true);
    return plan;
  };

  it('at a floor edge it stops like a walk (the house without level-1 walls)', () => {
    const plan = check(stairsHouse({ attic: false }), { x: -14.8, z: 1 }, Math.PI / 2);
    expect(plan.at.x).toBeLessThanOrEqual(-14 - r + 1e-6);
  });

  it('at a stairwell it stops like a walk', () => {
    const plan = check(stairsHouse(), { x: -17.2, z: 1 }, -Math.PI / 2);
    expect(plan.at.x).toBeGreaterThanOrEqual(-18 + r - 1e-6);
  });

  it('at a ladder opening it stops like a walk', () => {
    const plan = check([...loftRoom({ rot: 0 }), jp('ladder', LADDER[0]!.x, LADDER[0]!.z, 0, groundHeight(-19, -0.5))], { x: -17.2, z: 0 }, -Math.PI / 2);
    expect(plan.at.x).toBeGreaterThanOrEqual(-18 + r - 1e-6);
  });
});

describe('the arc', () => {
  it('jumpArc: apex at least 0.5 m and 0.25 m above the landing; 500-650 ms', () => {
    expect(jumpArc(0)).toEqual({ apex: 0.5, durationMs: 500 });
    expect(jumpArc(1).apex).toBeCloseTo(1.25, 9);
    expect(jumpArc(1).durationMs).toBe(650);
    expect(jumpArc(0.72).apex).toBeCloseTo(0.97, 9);
    expect(jumpArc(-0.72).apex).toBe(0.5);
  });
  it('jumpArcY starts at the takeoff, ends at the landing and peaks at the apex', () => {
    for (const dy of [0, 0.58, 1, -0.72]) {
      const { apex } = jumpArc(dy);
      expect(jumpArcY(0, 2, 2 + dy, apex)).toBeCloseTo(2, 9);
      expect(jumpArcY(1, 2, 2 + dy, apex)).toBeCloseTo(2 + dy, 9);
      let max = -Infinity;
      for (let u = 0; u <= 1; u += 0.001) max = Math.max(max, jumpArcY(u, 2, 2 + dy, apex));
      expect(max).toBeCloseTo(2 + apex, 3);
    }
  });
});
