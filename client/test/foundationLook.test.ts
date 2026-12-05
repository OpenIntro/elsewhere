/**
 * Foundations (client/src/build/Foundations.tsx), cycle 5 finishing pass: the plinth reads as coursed
 * fieldstone under a bevelled capstone, and the door steps as stone with a worn nose — all visual.
 *  - plinth extents (body and capstone boxes) are exactly cycle 04's (frozen formula below);
 *  - the step count is `doorStairsOf`'s, and every rendered tread top equals the shared stair height
 *    and `walkSurfaceAt` at that tread within 0.01 m (the walking surface is not moved);
 *  - triangles per foundation stay within 1.5 x cycle 04's (two 12-triangle boxes per plinth, one per tread).
 */
import { describe, expect, it } from 'vitest';
import { BufferGeometry } from 'three';
import { CONFIG, FOUNDATION_KINDS, PIECES, PieceIndex, clearableNature, doorStairsOf, footprintOf, foundationOf, validatePlacement, walkSurfaceAt, type PieceLike, type PlaceRequest } from '@elsewhere/shared';
import { FOUNDATION_TRIANGLES, STONE_GEOMETRY, foundationParts } from '../src/build/Foundations.js';

const CLEARED = new Set(clearableNature().keys());
const v = (k: string) => PIECES[k as keyof typeof PIECES].variants[0]!.id;
let seq = 0;
function place(ix: PieceIndex, r: Omit<PlaceRequest, 'variant'>) {
  const res = validatePlacement({ ...r, variant: v(r.kind as string) }, { index: ix, builderId: 'me', builderPos: null, players: [], cleared: CLEARED });
  if (res.ok) ix.add({ id: `t${++seq}`, kind: res.kind, x: res.x, z: res.z, rot: res.rot, level: res.level, y: res.y, ownerId: 'me' } as PieceLike);
  return res;
}
/** A 4 x 4 hut (floors, walls, a doorway at +z) — the same as shared/test/terrain.test.ts. */
function hut(cx: number, cz: number): PieceIndex {
  const ix = new PieceIndex();
  const reqs = [
    ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z]) => ({ kind: 'floor', x: cx + x!, z: cz + z!, rot: 0, level: 0 })),
    ...[-1, 1].map((x) => ({ kind: 'wall', x: cx + x, z: cz - 2, rot: 0, level: 0 })),
    ...[-1, 1].map((x) => ({ kind: x < 0 ? 'doorway' : 'wall_window', x: cx + x, z: cz + 2, rot: 0, level: 0 })),
    ...[-1, 1].map((z) => ({ kind: 'wall', x: cx - 2, z: cz + z, rot: 1, level: 0 })),
    ...[-1, 1].map((z) => ({ kind: 'wall', x: cx + 2, z: cz + z, rot: 1, level: 0 })),
  ] as Omit<PlaceRequest, 'variant'>[];
  for (const r of reqs) place(ix, r);
  return ix;
}
/** Sloped hut sites (shared/test/terrain.test.ts SLOPE / SLOPE2) and the showcase house of the screenshots. */
const SITES = [
  { x: -52, z: 4 },
  { x: -49, z: 7 },
];

// --- cycle 04's plinth, frozen (client/src/build/Foundations.tsx before cycle 5) ---
const MIN_PROP = 0.05;
const BURY = 0.25;
function cycle4Plinth(p: PieceLike) {
  if (p.level !== 0 || !FOUNDATION_KINDS.has(p.kind)) return null;
  const f = footprintOf(p);
  const grow = PIECES[p.kind].structural || p.kind === 'half_wall' ? 0.06 : -0.02;
  const b = { cx: (f.minX + f.maxX) / 2, cz: (f.minZ + f.maxZ) / 2, sx: f.maxX - f.minX + grow * 2, sz: f.maxZ - f.minZ + grow * 2 };
  const o = foundationOf(p);
  if (o.height <= MIN_PROP) return null;
  const h = o.height + BURY;
  const cap = Math.min(0.12, h * 0.25);
  return {
    body: { x: b.cx, y: o.bottom - BURY, z: b.cz, sx: b.sx, sy: h - cap, sz: b.sz },
    cap: { x: b.cx, y: p.y - cap, z: b.cz, sx: b.sx + 0.04, sy: cap, sz: b.sz + 0.04 },
  };
}
const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps;
const tris = (g: BufferGeometry) => (g.index ? g.index.count : g.getAttribute('position').count) / 3;

describe('foundation look', () => {
  it('geometry budget: body 12, capstone 20 (bevelled top edges), tread 16 (worn nose) triangles', () => {
    expect(tris(STONE_GEOMETRY.body)).toBe(FOUNDATION_TRIANGLES.body);
    expect(tris(STONE_GEOMETRY.cap)).toBe(FOUNDATION_TRIANGLES.cap);
    expect(tris(STONE_GEOMETRY.tread)).toBe(FOUNDATION_TRIANGLES.tread);
    expect(FOUNDATION_TRIANGLES).toEqual({ body: 12, cap: 20, tread: 16 });
    // Unit boxes from y 0 to 1, x and z in ±0.5: the instance matrix sets the real extents, so a tread's
    // top is exactly its box top. The tread's top face stays at y = 1 (the bevel only lowers the nose's front face).
    for (const g of Object.values(STONE_GEOMETRY)) {
      // every triangle faces outwards (counter-clockwise seen along its normal) and has area, once the
      // metre insets are applied to a real-sized box (here 1.6 x 0.3 x 0.4 m, bevel 4 cm)
      const pos = g.getAttribute('position');
      const nor = g.getAttribute('normal');
      const ins = g.getAttribute('aInset');
      const S = [1.6, 0.3, 0.4];
      const at = (k: number) => [0, 1, 2].map((d) => (pos.getComponent(k, d) + (ins.getComponent(k, d) * 0.04) / S[d]!) * S[d]!);
      for (let t = 0; t < pos.count; t += 3) {
        const [a, b, c] = [at(t), at(t + 1), at(t + 2)] as [number[], number[], number[]];
        const u = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!];
        const w = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
        const cr = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
        const n = [0, 1, 2].map((d) => nor.getComponent(t, d)); // metre-space normals
        const dot = cr[0]! * n[0]! + cr[1]! * n[1]! + cr[2]! * n[2]!;
        expect(dot, `triangle ${t / 3}`).toBeGreaterThan(1e-7);
      }
      g.computeBoundingBox();
      expect(g.boundingBox!.min.toArray()).toEqual([-0.5, 0, -0.5]);
      expect(g.boundingBox!.max.toArray()).toEqual([0.5, 1, 0.5]);
    }
  });

  for (const site of SITES)
    it(`a propped hut at (${site.x}, ${site.z}): plinths as before, steps where the feet stand, triangles within 1.5 x`, () => {
      const ix = hut(site.x, site.z);
      const all = [...ix.all()];
      expect(all.length).toBe(12);
      const parts = foundationParts(ix);
      // Plinth extents: the same boxes as cycle 04, piece by piece, in the same order.
      const want = all.map(cycle4Plinth).filter((x) => x !== null);
      expect(want.length).toBeGreaterThan(4);
      expect(parts.bodies.length).toBe(want.length);
      expect(parts.caps.length).toBe(want.length);
      want.forEach((w, i) => {
        for (const k of ['x', 'y', 'z', 'sx', 'sy', 'sz'] as const) {
          expect(near(parts.bodies[i]![k], w!.body[k]), `body ${i} ${k}`).toBe(true);
          expect(near(parts.caps[i]![k], w!.cap[k]), `cap ${i} ${k}`).toBe(true);
        }
        // the capstone's top is the piece's level (the floor sits on it)
        expect(near(parts.caps[i]!.y + parts.caps[i]!.sy, all.filter((p) => cycle4Plinth(p))[i]!.y, 1e-9)).toBe(true);
      });
      // Steps: doorStairsOf's count, and each tread top where the shared walking surface is.
      const door = all.find((p) => p.kind === 'doorway')!;
      const stairs = doorStairsOf(ix, door);
      const treads = stairs.reduce((n, s) => n + s.treads, 0);
      expect(treads, 'this site needs door steps').toBeGreaterThanOrEqual(2);
      expect(parts.treads.length).toBe(treads);
      let k = 0;
      for (const s of stairs)
        for (let i = 0; i < s.treads; i++) {
          const t = parts.treads[k++]!;
          const top = t.y + t.sy;
          const shared = s.top - ((i + 1) * (s.top - s.foot)) / (s.treads + 1);
          expect(Math.abs(top - shared), `tread ${i} vs doorStairsOf`).toBeLessThanOrEqual(0.01);
          // walkSurfaceAt at the tread's centre and across its width
          const run = s.length / s.treads;
          for (const across of [-0.6, 0, 0.6]) {
            const p = { x: s.from.x + s.dir.x * (i + 0.5) * run - s.dir.z * across, z: s.from.z + s.dir.z * (i + 0.5) * run + s.dir.x * across };
            const w = walkSurfaceAt(ix, p);
            expect(w, `walk surface at tread ${i}`).not.toBeNull();
            expect(Math.abs(top - w!), `tread ${i} vs walkSurfaceAt (across ${across})`).toBeLessThanOrEqual(0.01);
          }
          // the tread box runs along the stairs: centred on the tread, yawed to the stairs' direction
          expect(Math.abs(t.yaw - Math.atan2(s.dir.x, s.dir.z))).toBeLessThan(1e-9);
          expect(t.sx).toBeCloseTo(1.5, 9);
        }
      // Triangles for this foundation: cycle 04 drew two 12-triangle boxes per plinth and one per tread.
      const before = want.length * 24 + treads * 12;
      const after = parts.bodies.length * FOUNDATION_TRIANGLES.body + parts.caps.length * FOUNDATION_TRIANGLES.cap + parts.treads.length * FOUNDATION_TRIANGLES.tread;
      expect(after / before).toBeLessThanOrEqual(1.5);
    });

  it('a piece standing at its own lowest ground draws no plinth and no steps (the walls keep their own footing)', () => {
    const ix = new PieceIndex();
    const p = { id: 'flat', kind: 'floor', x: 0.5, z: 0.5, rot: 0, level: 0, y: 0, ownerId: 'me' } as PieceLike;
    ix.add({ ...p, y: foundationOf(p).bottom });
    const parts = foundationParts(ix);
    expect(parts.bodies.length + parts.caps.length + parts.treads.length).toBe(0);
    expect(CONFIG.building.prop.maxProp).toBeGreaterThan(MIN_PROP);
  });
});
