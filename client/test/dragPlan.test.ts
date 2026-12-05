/**
 * Drag to build — the plan (client/src/build/dragPlan.ts): runs of walls / fences snapped to the grid
 * and the dominant axis (at every camera yaw), rectangles of floors at footprint spacing, the 16-piece
 * cap, identical pieces skipped, and every planned request equal to what the single ghost requests at
 * that cell (snap + locked / lowest storey, the shared predicate).
 */
import { describe, expect, it } from 'vitest';
import { PIECES, PieceIndex, autoLevel, groundHeight, snapToGrid, validatePlacement, type PieceKind, type PieceRecord } from '@elsewhere/shared';
import { DRAG_MAX, aimRequest, dragCountLabel, dragShape, planDrag, planRect, planRun } from '../src/build/dragPlan.js';
import { screenToWorldDir, yawOfRotation } from '../src/player/camera.js';

/** Open, buildable land (scripts/e2e-drag.mjs uses the same site): two walls, then a 2 x 2 floor. */
const SITE = { x: 18, z: -28 };
const ctxOf = (index = new PieceIndex<PieceRecord>()) => ({ index, builderId: 'me', builderPos: null, players: [] });
const variant = (k: PieceKind) => PIECES[k].variants[0]!.id;
let seq = 0;
function piece(kind: PieceKind, x: number, z: number, rot = 0, level = 0, v = variant(kind), owner = 'me'): PieceRecord {
  return { id: `t${seq++}`, kind, variant: v, x, z, rot, level, y: groundHeight(x, z), ownerId: owner, ownerName: '' };
}

describe('dragShape: what drags', () => {
  it('walls, window walls, half walls and fences run; floors and rugs make rectangles; the rest stays single', () => {
    for (const k of ['wall', 'wall_window', 'half_wall', 'fence'] as const) expect(dragShape(k)).toBe('run');
    for (const k of ['floor', 'rug'] as const) expect(dragShape(k)).toBe('rect');
    for (const k of ['house_roof', 'roof_flat', 'name_board', 'picture', 'table_lamp', 'plant_small', 'steps', 'doorway', 'pillar', 'gate', 'table', 'chair'] as const) expect(dragShape(k)).toBeNull();
  });
});

describe('planRun', () => {
  it('runs along x and along z at all four camera yaws (a screen drag mapped to the ground the way the camera maps it)', () => {
    for (let r = 0; r < 4; r++) {
      const yaw = yawOfRotation(r);
      // The screen drags that land on world +x / -x / +z / -z at this yaw (inverting the camera's
      // screen → ground mapping), each with a little sideways wobble on screen.
      const right = screenToWorldDir(1, 0, yaw, { x: 0, z: 0 });
      const down = screenToWorldDir(0, 1, yaw, { x: 0, z: 0 });
      const det = right.x * down.z - down.x * right.z;
      const screenFor = (wx: number, wz: number) => ({ mx: (wx * down.z - down.x * wz) / det, my: (right.x * wz - wx * right.z) / det });
      for (const [wx, wz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const s = screenFor(wx, wz);
        const d0 = screenToWorldDir(s.mx + 0.15 * s.my, s.my - 0.15 * s.mx, yaw, { x: 0, z: 0 });
        const d = { x: d0.x, z: d0.z };
        expect(Math.abs(d.x * wx + d.z * wz)).toBeGreaterThan(0.9);
        const end = { x: SITE.x + d.x * 4.2, z: SITE.z + d.z * 4.2 };
        const cells = planRun(SITE, end, 'wall', 0);
        expect(cells.length).toBe(3);
        const alongX = Math.abs(d.x) > Math.abs(d.z);
        expect(cells[0]).toEqual({ x: SITE.x, z: SITE.z, rot: alongX ? 0 : 1 });
        for (let i = 1; i < cells.length; i++) {
          const step = { x: cells[i]!.x - cells[i - 1]!.x, z: cells[i]!.z - cells[i - 1]!.z };
          // One wall length (2 m) further along the dragged world axis, in the dragged direction.
          if (alongX) expect(step).toEqual({ x: Math.sign(d.x) * 2, z: 0 });
          else expect(step).toEqual({ x: 0, z: Math.sign(d.z) * 2 });
          expect(cells[i]!.rot % 2).toBe(alongX ? 0 : 1);
        }
      }
    }
  });

  it('snaps to the 1 m grid; a chosen rotation along the run is kept, across the run it turns a quarter', () => {
    const c = planRun({ x: 18.3, z: -27.8 }, { x: 22.4, z: -27.1 }, 'fence', 2);
    expect(c.map((p) => [p.x, p.z, p.rot])).toEqual([
      [18, -28, 2],
      [20, -28, 2],
      [22, -28, 2],
    ]);
    expect(planRun(SITE, { x: SITE.x + 4, z: SITE.z }, 'wall', 1).every((p) => p.rot === 2)).toBe(true);
    expect(planRun(SITE, { x: SITE.x, z: SITE.z + 4 }, 'wall', 0).every((p) => p.rot === 1)).toBe(true);
  });

  it('a diagonal drag snaps to its dominant axis', () => {
    const a = planRun(SITE, { x: SITE.x + 6.1, z: SITE.z + 3.9 }, 'wall', 0);
    expect(a.every((p) => p.z === SITE.z && p.rot % 2 === 0)).toBe(true);
    expect(a.map((p) => p.x)).toEqual([18, 20, 22, 24]);
    const b = planRun(SITE, { x: SITE.x - 2.9, z: SITE.z - 4.4 }, 'half_wall', 0);
    expect(b.every((p) => p.x === SITE.x && p.rot % 2 === 1)).toBe(true);
    expect(b.map((p) => p.z)).toEqual([-28, -30, -32]);
  });

  it('a press without a drag is one piece, turned as chosen', () => {
    expect(planRun({ x: 18.2, z: -28.1 }, { x: 18.4, z: -27.9 }, 'wall', 3)).toEqual([{ x: 18, z: -28, rot: 3 }]);
  });

  it(`never more than ${DRAG_MAX} pieces`, () => {
    expect(planRun(SITE, { x: SITE.x + 90, z: SITE.z }, 'wall', 0).length).toBe(DRAG_MAX);
    expect(DRAG_MAX).toBe(16);
  });
});

describe('planRect', () => {
  it('a 3 x 3 floor rectangle gives 9 tiles at 2 m', () => {
    const c = planRect({ x: SITE.x + 0.2, z: SITE.z - 0.3 }, { x: SITE.x + 4.3, z: SITE.z + 3.8 }, 'floor');
    expect(c.length).toBe(9);
    const xs = [...new Set(c.map((p) => p.x))].sort((a, b) => a - b);
    const zs = [...new Set(c.map((p) => p.z))].sort((a, b) => a - b);
    expect(xs).toEqual([18, 20, 22]);
    expect(zs).toEqual([-28, -26, -24]);
    expect(new Set(c.map((p) => `${p.x},${p.z}`)).size).toBe(9);
  });

  it('drags the other way too; rugs at their footprint spacing rounded to the grid; at most 16', () => {
    const c = planRect(SITE, { x: SITE.x - 2, z: SITE.z - 2 }, 'floor');
    expect(c.map((p) => `${p.x},${p.z}`).sort()).toEqual(['16,-28', '16,-30', '18,-28', '18,-30'].sort());
    const rugs = planRect({ x: 0, z: 0 }, { x: 2, z: 3 }, 'rug');
    // A rug is 2 x 1.4 m: columns 2 m apart, rows 1.5 m (the next 0.5 m grid line).
    expect(rugs.map((p) => `${p.x},${p.z}`)).toEqual(['0,0', '2,0', '0,1.5', '2,1.5', '0,3', '2,3']);
    expect(planRect(SITE, { x: SITE.x + 40, z: SITE.z + 40 }, 'floor').length).toBeLessThanOrEqual(DRAG_MAX);
    expect(planRect(SITE, { x: SITE.x + 6, z: SITE.z + 6 }, 'floor').length).toBe(16);
  });
});

describe('planDrag', () => {
  it('every planned request at a cell equals what the single ghost would request there', () => {
    const index = new PieceIndex<PieceRecord>();
    // Something to climb onto (a wall of yours: walls stack) and something in the way (another's floor).
    index.add(piece('wall', 20, -28));
    index.add(piece('floor', 22, -26, 0, 0, variant('floor'), 'someone'));
    const ctx = ctxOf(index);
    for (const [mode, kind, end, lock] of [
      ['line', 'wall', { x: 25, z: -28 }, null],
      ['line', 'wall', { x: 25, z: -28 }, 0],
      ['line', 'fence', { x: 18, z: -21 }, null],
      ['area', 'floor', { x: 22, z: -24 }, null],
      ['line', 'floor', { x: 24, z: -27 }, null],
    ] as const) {
      const plan = planDrag(mode, SITE, end, kind, variant(kind), 0, lock, ctx, groundHeight)!;
      expect(plan.cells.length).toBeGreaterThan(1);
      for (const c of plan.cells) {
        // The ghost's own code path…
        const ghost = aimRequest(kind, variant(kind), { x: c.req.x, z: c.req.z }, c.req.rot, lock, undefined, ctx);
        expect(c.req).toEqual(ghost.req);
        // …and spelled out: snapped to the grid, the locked storey or the lowest valid one.
        const s = snapToGrid(kind, c.req, c.req.rot);
        const base = { kind, variant: variant(kind), x: s.x, z: s.z, rot: c.req.rot };
        const res = lock !== null ? validatePlacement({ ...base, level: lock }, ctx) : autoLevel(base, ctx);
        expect(c.req).toEqual({ ...base, level: res.ok ? res.level : (lock ?? 0) });
        expect(c.ok).toBe(res.ok);
        if (res.ok) expect(c.y).toBe(res.y);
        else expect(c.message.length).toBeGreaterThan(0);
        // Only kind / variant / x / z / rot / level: no y, no params, no text.
        expect(Object.keys(c.req).sort()).toEqual(['kind', 'level', 'rot', 'variant', 'x', 'z']);
      }
    }
  });

  it('skips a cell that already holds an identical wall (not a different one)', () => {
    const index = new PieceIndex<PieceRecord>();
    index.add(piece('wall', 20, -28));
    index.add(piece('wall', 22, -28, 0, 0, 'rose'));
    const plan = planDrag('line', SITE, { x: 24, z: -28 }, 'wall', variant('wall'), 0, 0, ctxOf(index), groundHeight)!;
    expect(plan.skipped).toEqual([{ x: 20, z: -28, rot: 0 }]);
    expect(plan.cells.map((c) => c.req.x)).toEqual([18, 22, 24]);
    // The rose wall is not identical: planned, red (something is there).
    expect(plan.cells[1]!.ok).toBe(false);
    expect(plan.cells[1]!.reason).toBe('overlap');
    // Automatic storey: the ghost would climb onto the identical wall; the drag leaves that cell out instead.
    const auto = planDrag('line', SITE, { x: 24, z: -28 }, 'wall', variant('wall'), 0, null, ctxOf(index), groundHeight)!;
    expect(auto.skipped.map((p) => p.x)).toEqual([20]);
    // A wall turned the other way round (rot 2) on the same line is the same wall.
    const flipped = planDrag('line', SITE, { x: 24, z: -28 }, 'wall', variant('wall'), 2, 0, ctxOf(index), groundHeight)!;
    expect(flipped.skipped.map((p) => p.x)).toEqual([20]);
  });

  it('roofs, mounts and furniture make no drag plan', () => {
    for (const k of ['house_roof', 'picture', 'table_lamp', 'chair'] as const) expect(planDrag('line', SITE, { x: 24, z: -28 }, k, variant(k), 0, null, ctxOf(), groundHeight)).toBeNull();
  });

  it('a fence run on a slope plans all five on the ground storey, each green', () => {
    // 0.8 m of fall along the run (the e2e slope).
    const plan = planDrag('line', { x: 14, z: 4 }, { x: 22, z: 4 }, 'fence', variant('fence'), 0, null, ctxOf(), groundHeight)!;
    expect(plan.cells.length).toBe(5);
    expect(plan.cells.every((c) => c.ok && c.req.level === 0)).toBe(true);
    const ys = plan.cells.map((c) => c.y);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.5);
  });

  it('counts for the status line', () => {
    expect(dragCountLabel('wall', 6)).toBe('6 walls');
    expect(dragCountLabel('floor', 9)).toBe('9 floor tiles');
    expect(dragCountLabel('fence', 1)).toBe('1 fence');
  });
});
