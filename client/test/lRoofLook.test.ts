/**
 * The L roof's look (client/src/build/meshes2.ts, cycle 06 LL): every slope bows like the rectangle roofs'
 * (+0.1 m curve: no bow at the eave or the ridge, the most mid-slope, steeper at the eave than at the ridge),
 * and the L reads as the classic one — a hip down to the outer corner, a valley down to the inner corner, the
 * two meeting where the ridges meet (on unequal wings joined by a short hip from the narrower ridge up to
 * the wider), a gable only at each wing's free end, and no valley anywhere but from the inner corner. All in
 * four orientations, both chiralities and on unequal wings; facets still meet within 1 mm and cover the eave
 * outline once; the eave line, corner and ridge heights are cycle 05's (stored L roofs: a snapshot); never
 * more triangles than two separate rectangle roofs of the same wings.
 */
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { ROOF_OVERHANGS, ROOF_PITCH_SLOPE, parseRoofParams, roofOutlineRects, roofParamsString, roofRise, type RoofOutline, type RoofParams } from '@elsewhere/shared';
import { templateFor, templateTriangles } from '../src/build/meshes.js';
import { HIP_EAVE_Y, lGableLift, lRoofCreases, lRoofFrame, lRoofPieces, lRoofSurface, lRoofTiles } from '../src/build/meshes2.js';

type LParams = RoofParams & { outline: RoofOutline };
/** [w, d, notch a, notch b]: equal wings and unequal ones (either wing the wider), each in both chiralities. */
const SHAPES: [number, number, number, number][] = [
  [8, 6, 4, 2],
  [6, 8, 2, 4],
  [6, 6, 2, 2],
  [12, 7, 9, 3],
  [7, 12, 3, 9],
  [5, 7, 3, 3],
  [7, 5, 3, 3],
  [10, 6, 7, 2],
  [6, 10, 2, 7],
];
const CASES: LParams[] = [];
for (const [w, d, a, b] of SHAPES)
  for (const corner of [0, 1, 2, 3] as const)
    for (const style of ['gable', 'hip'] as const)
      for (const pitch of [0, 1] as const) {
        const o = ROOF_OVERHANGS[(w + d + corner + pitch) % ROOF_OVERHANGS.length]!;
        const p = parseRoofParams({ w, d, style, pitch, overhang: o, outline: [corner, a, b] });
        if (!p) throw new Error(`invalid L ${w}x${d} ${a}x${b}`);
        CASES.push(p as LParams);
      }
const label = (r: LParams) => `${r.style} ${r.w}x${r.d} notch ${r.outline.join(',')} pitch ${r.pitch} eaves ${r.overhang}`;
const SLOW = 120_000;

/** The L's key points (local frame) and heights as cycle 05 defined them. */
function expected(r: LParams) {
  const l = roofOutlineRects(r);
  const o = r.overhang;
  const sx = l.notch.maxX === r.w / 2 ? 1 : -1;
  const sz = l.notch.maxZ === r.d / 2 ? 1 : -1;
  const spanA = l.a.maxZ - l.a.minZ;
  const spanB = l.b.maxX - l.b.minX;
  const wide = Math.max(spanA, spanB);
  const rise = roofRise(r);
  const slope = r.style === 'hip' ? rise / (wide / 2 + o) : ROOF_PITCH_SLOPE[r.pitch];
  const eave = r.style === 'hip' ? HIP_EAVE_Y : -(o / (wide / 2)) * rise + lGableLift(ROOF_PITCH_SLOPE[r.pitch]);
  const topA = eave + slope * (spanA / 2 + o);
  const topB = eave + slope * (spanB / 2 + o);
  // Eave outline corners (round the L), the outer corner (opposite the notch) and the inner one.
  const X = r.w / 2 + o;
  const Z = r.d / 2 + o;
  const xi = sx * (r.w / 2 - (l.notch.maxX - l.notch.minX) + o);
  const zi = sz * (r.d / 2 - (l.notch.maxZ - l.notch.minZ) + o);
  const corners = [
    { x: -sx * X, z: -sz * Z },
    { x: sx * X, z: -sz * Z },
    { x: sx * X, z: zi },
    { x: xi, z: zi },
    { x: xi, z: sz * Z },
    { x: -sx * X, z: sz * Z },
  ];
  return { l, o, sx, sz, slope, eave, topA, topB, spanA, spanB, corners, outer: corners[0]!, inner: corners[3]! };
}
const near = (p: { x: number; z: number }, q: { x: number; z: number }, e = 0.002) => Math.hypot(p.x - q.x, p.z - q.z) < e;

describe('L roof look', () => {
  it(`facets meet within 1 mm, every vertex on one height, the eave outline covered once (${CASES.length} roofs)`, () => {
    const q = (n: number) => Math.round(n * 1000);
    for (const r of CASES) {
      const e = expected(r);
      const g = lRoofSurface(r);
      const p = g.getAttribute('position');
      const heights = new Map<string, number[]>();
      const edges = new Map<string, number>();
      let plan = 0;
      for (let t = 0; t < p.count; t += 3) {
        const ax = p.getX(t);
        const az = p.getZ(t);
        const cross = (p.getZ(t + 1) - az) * (p.getX(t + 2) - ax) - (p.getX(t + 1) - ax) * (p.getZ(t + 2) - az);
        expect(cross, `${label(r)}: a triangle faces down or is degenerate`).toBeGreaterThan(1e-7);
        plan += cross / 2;
        for (let i = t; i < t + 3; i++) {
          const k = `${q(p.getX(i))},${q(p.getZ(i))}`;
          heights.set(k, [...(heights.get(k) ?? []), p.getY(i)]);
        }
        for (const [i, j] of [[t, t + 1], [t + 1, t + 2], [t + 2, t]] as const) {
          const ka = `${q(p.getX(i))},${q(p.getY(i))},${q(p.getZ(i))}`;
          const kb = `${q(p.getX(j))},${q(p.getY(j))},${q(p.getZ(j))}`;
          const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
          edges.set(k, (edges.get(k) ?? 0) + 1);
        }
      }
      // One height per plan point: no step anywhere (all the more no gap between facets).
      for (const [k, ys] of heights) expect(Math.max(...ys) - Math.min(...ys), `${label(r)}: heights at ${k}`).toBeLessThan(0.001);
      for (const [k, n] of edges) expect(n, `${label(r)}: edge ${k}`).toBeLessThanOrEqual(2);
      const [a, b] = [e.l.a, e.l.b].map((m) => ({ minX: m.minX - e.o, maxX: m.maxX + e.o, minZ: m.minZ - e.o, maxZ: m.maxZ + e.o })) as [{ minX: number; maxX: number; minZ: number; maxZ: number }, { minX: number; maxX: number; minZ: number; maxZ: number }];
      const ov = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)) * Math.max(0, Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ));
      const union = (a.maxX - a.minX) * (a.maxZ - a.minZ) + (b.maxX - b.minX) * (b.maxZ - b.minZ) - ov;
      expect(Math.abs(plan - union), `${label(r)}: plan area ${plan} vs ${union}`).toBeLessThan(1e-3);
    }
  }, SLOW);

  it('every slope bows like the rectangle roofs’ (none at the eave or the ridge, ~0.05 m mid-slope, steeper at the eave)', () => {
    for (const r of CASES) {
      const e = expected(r);
      const f = lRoofFrame(r);
      const pieces = lRoofPieces(f);
      const g = lRoofSurface(r, f, pieces);
      const p = g.getAttribute('position');
      const n = g.getAttribute('normal');
      // Per slope (plane): the most a vertex stands above it, and the normals' tilt at the eave vs at the top.
      const byPlane = new Map<string, { bow: number; eaveTilt: number; topTilt: number; run: number }>();
      for (const pc of pieces) {
        const run = f.wings[pc.facet.wing]!.run;
        const pk = [pc.facet.plane.a, pc.facet.plane.b, pc.facet.plane.c].map((v) => v.toFixed(5)).join();
        const st = byPlane.get(pk) ?? { bow: 0, eaveTilt: 0, topTilt: Infinity, run };
        st.run = Math.max(st.run, run);
        for (const v of pc.poly) {
          const planar = pc.facet.plane.a * v.x + pc.facet.plane.b * v.z + pc.facet.plane.c;
          // The surface vertex at this plan point.
          for (let i = 0; i < p.count; i++)
            if (Math.abs(p.getX(i) - v.x) < 1e-4 && Math.abs(p.getZ(i) - v.z) < 1e-4) {
              const y = p.getY(i);
              expect(y, `${label(r)}: a vertex under its facet`).toBeGreaterThan(planar - 1e-4);
              expect(y - planar, `${label(r)}: bow over 0.05 m`).toBeLessThan(0.0505);
              st.bow = Math.max(st.bow, y - planar);
              const tilt = Math.hypot(n.getX(i), n.getZ(i)) / n.getY(i);
              const s = (planar - f.eaveY) / f.slope;
              if (s < 1e-3) {
                st.eaveTilt = Math.max(st.eaveTilt, tilt);
                expect(Math.abs(y - e.eave), `${label(r)}: the eave not at the datum`).toBeLessThan(0.001);
              }
              if (s > run - 1e-3) st.topTilt = Math.min(st.topTilt, tilt);
              break;
            }
        }
        byPlane.set(pk, st);
      }
      for (const st of byPlane.values()) {
        expect(st.bow, `${label(r)}: a straight slope (bow ${st.bow})`).toBeGreaterThan(0.035);
        expect(st.eaveTilt, `${label(r)}: no eave kick`).toBeGreaterThan(f.slope + 0.1 / st.run);
        if (Number.isFinite(st.topTilt)) expect(st.topTilt, `${label(r)}: not flatter at the ridge`).toBeLessThan(f.slope - 0.1 / st.run);
      }
      // The tiles sit on the bowed surface.
      for (const t of lRoofTiles(f, pieces)) expect(t.y, `${label(r)}: a tile below the eave`).toBeGreaterThanOrEqual(e.eave - 1e-6);
    }
  });

  it('eave line and corner heights equal cycle 05’s; a gable only at each wing’s free end', () => {
    for (const r of CASES) {
      const e = expected(r);
      const f = lRoofFrame(r);
      const g = lRoofSurface(r, f);
      const p = g.getAttribute('position');
      g.computeBoundingBox();
      expect(Math.abs(g.boundingBox!.min.y - e.eave), `${label(r)} eave datum`).toBeLessThan(0.001);
      expect(Math.abs(g.boundingBox!.max.y - Math.max(e.topA, e.topB)), `${label(r)} top`).toBeLessThan(0.001);
      const at = (c: { x: number; z: number }) => {
        let y = -Infinity;
        for (let i = 0; i < p.count; i++) if (near({ x: p.getX(i), z: p.getZ(i) }, c)) y = Math.max(y, p.getY(i));
        return y;
      };
      for (const c of e.corners) expect(Math.abs(at(c) - e.eave), `${label(r)}: corner (${c.x}, ${c.z}) at ${at(c)}`).toBeLessThan(0.001);
      if (r.style === 'gable') {
        // Free gable ends (beyond the other wing): the ridge at its own height right out to the eave edge.
        const endA = { x: e.sx * (r.w / 2 + e.o), z: (e.l.a.minZ + e.l.a.maxZ) / 2 };
        const endB = { x: (e.l.b.minX + e.l.b.maxX) / 2, z: e.sz * (r.d / 2 + e.o) };
        expect(Math.abs(at(endA) - e.topA), `${label(r)}: wing A's gable top`).toBeLessThan(0.001);
        expect(Math.abs(at(endB) - e.topB), `${label(r)}: wing B's gable top`).toBeLessThan(0.001);
        expect(f.gables.length).toBe(2);
        expect(f.gables.map((q) => `${q.normal.x},${q.normal.z}`).sort()).toEqual([`${e.sx},0`, `0,${e.sz}`].sort());
        // The outer ends are hips: the L's two outer sides are eaves all along (no gable standing on them).
        for (let i = 0; i < p.count; i++)
          if (Math.abs(p.getX(i) + e.sx * (r.w / 2 + e.o)) < 1e-4 || Math.abs(p.getZ(i) + e.sz * (r.d / 2 + e.o)) < 1e-4) expect(Math.abs(p.getY(i) - e.eave), `${label(r)}: outer side at ${p.getY(i)}`).toBeLessThan(0.001);
      }
    }
  });

  it('the outer corner has a hip and the inner corner a valley, meeting at ridge height; no other valley', () => {
    for (const r of CASES) {
      const e = expected(r);
      const f = lRoofFrame(r);
      const creases = lRoofCreases(f, lRoofPieces(f));
      const key = (v: Vector3) => `${Math.round(v.x * 1000)},${Math.round(v.z * 1000)}`;
      // Follow a chain of creases of one kind upward from a corner; returns the visited points.
      const climb = (from: { x: number; z: number }, valley: boolean): Vector3[] => {
        const path: Vector3[] = [];
        let at: Vector3 | null = null;
        for (const c of creases) if (c.valley === valley) for (const [lo, hi] of [[c.a, c.b], [c.b, c.a]] as const) if (near(lo, from) && hi.y > lo.y + 0.01) [at, path[0]] = [hi, lo];
        while (at) {
          path.push(at);
          const cur: Vector3 = at;
          at = null;
          for (const c of creases)
            if (c.valley === valley && Math.abs(c.a.y - c.b.y) > 1e-3)
              for (const [lo, hi] of [[c.a, c.b], [c.b, c.a]] as const) if (key(lo) === key(cur) && hi.y > lo.y + 1e-4) at = hi;
        }
        return path;
      };
      const hip = climb(e.outer, false);
      const valley = climb(e.inner, true);
      expect(hip.length, `${label(r)}: no hip from the outer corner`).toBeGreaterThan(1);
      expect(valley.length, `${label(r)}: no valley from the inner corner`).toBeGreaterThan(1);
      const hipTop = hip[hip.length - 1]!;
      const valleyTop = valley[valley.length - 1]!;
      const hi = Math.max(e.topA, e.topB);
      const lo = Math.min(e.topA, e.topB);
      expect(Math.abs(hipTop.y - hi), `${label(r)}: the hip tops out at ${hipTop.y}, the ridge at ${hi}`).toBeLessThan(0.001);
      if (Math.abs(e.topA - e.topB) < 1e-6) {
        expect(Math.abs(valleyTop.y - lo), `${label(r)}: the valley tops out at ${valleyTop.y}, the ridge at ${lo}`).toBeLessThan(0.001);
        expect(key(hipTop), `${label(r)}: hip and valley meet`).toBe(key(valleyTop));
      } else {
        // Unequal wings: the valley tops out where the narrower ridge meets the wider wing's slope — at that ridge's
        // height plus at most the wider slope's bow there — and a hip runs on from there to the hip's top.
        expect(valleyTop.y - lo, `${label(r)}: the valley tops out at ${valleyTop.y}, the ridge at ${lo}`).toBeGreaterThan(-0.001);
        expect(valleyTop.y - lo, `${label(r)}: the valley tops out at ${valleyTop.y}, the ridge at ${lo}`).toBeLessThan(0.0505);
        const on = climb(valleyTop, false);
        expect(on.length, `${label(r)}: nothing from the valley's top`).toBeGreaterThan(1);
        expect(key(on[on.length - 1]!), `${label(r)}: the short hip ends elsewhere`).toBe(key(hipTop));
        // The narrower ridge stays level (its cap straight) to within 0.15 m of that junction.
        const ridge = creases.filter((c) => !c.valley && Math.abs(c.a.y - lo) < 1e-4 && Math.abs(c.b.y - lo) < 1e-4);
        expect(ridge.some((c) => [c.a, c.b].some((v) => Math.hypot(v.x - valleyTop.x, v.z - valleyTop.z) < 0.15)), `${label(r)}: the narrower ridge stops short`).toBe(true);
      }
      // Every valley comes down to the inner corner only (no odd valley on an outer side).
      for (const c of creases) {
        if (!c.valley) continue;
        for (const v of [c.a, c.b]) if (Math.abs(v.y - e.eave) < 1e-3) expect(near(v, e.inner), `${label(r)}: a valley reaches the eave at (${v.x}, ${v.z})`).toBe(true);
      }
    }
  });

  it('never more triangles than two separate rectangle roofs of the same wings', () => {
    const rows: string[] = [];
    for (const r of CASES) {
      const l = roofOutlineRects(r);
      const base = { style: r.style, pitch: r.pitch, overhang: r.overhang };
      const wings: RoofParams[] = [
        { ...base, w: l.a.maxZ - l.a.minZ, d: l.a.maxX - l.a.minX },
        { ...base, w: l.b.maxX - l.b.minX, d: l.b.maxZ - l.b.minZ },
      ];
      const n = templateTriangles(templateFor('house_roof', 'clay', false, roofParamsString(r)));
      const two = wings.reduce((s, w) => s + templateTriangles(templateFor('house_roof', 'clay', false, roofParamsString(w))), 0);
      expect(n, `${label(r)}: L ${n} vs two roofs ${two}`).toBeLessThanOrEqual(two);
      if (r.outline[0] === 0 && r.pitch === 0 && ['8x6', '12x7'].includes(`${r.w}x${r.d}`)) rows.push(`${label(r)}: L ${n}, two roofs ${two}`);
    }
    console.log(rows.join('\n'));
  }, SLOW);

  /** Stored L params (as roofParamsString writes them) with cycle 05's eave datum, top and each wing's ridge height. */
  const CYCLE05: [string, number, number, number, number][] = [
    ['{"w":6,"d":6,"s":"gable","p":0,"l":[0,2,2]}', -0.1746, 1.3444, 1.3444, 1.3444],
    ['{"w":6,"d":6,"s":"gable","p":1,"o":0.25,"l":[1,4,4]}', -0.087, 1.038, 1.038, 1.038],
    ['{"w":8,"d":6,"s":"gable","p":0,"l":[2,4,2]}', -0.1746, 1.3444, 1.3444, 1.3444],
    ['{"w":6,"d":8,"s":"gable","p":1,"o":0,"l":[3,2,4]}', 0.138, 1.938, 1.938, 1.938],
    ['{"w":12,"d":7,"s":"gable","p":0,"l":[0,9,3]}', -0.1746, 1.3444, 1.3444, 1.0344],
    ['{"w":5,"d":7,"s":"gable","p":1,"l":[1,3,3]}', -0.267, 1.938, 1.938, 1.038],
    ['{"w":6,"d":6,"s":"hip","p":0,"l":[0,2,2]}', 0.05, 1.29, 1.29, 1.29],
    ['{"w":8,"d":6,"s":"hip","p":1,"o":0.25,"l":[1,4,2]}', 0.05, 1.85, 1.85, 1.85],
    ['{"w":12,"d":7,"s":"hip","p":0,"l":[2,9,3]}', 0.05, 1.29, 1.29, 1.0369],
    ['{"w":5,"d":7,"s":"hip","p":1,"o":0,"l":[3,3,3]}', 0.05, 1.85, 1.85, 0.95],
  ];
  it('stored L roofs render with cycle 05’s eave datum and ridge heights (no migration)', () => {
    for (const [stored, eave, top, ridgeA, ridgeB] of CYCLE05) {
      const r = parseRoofParams(stored) as LParams;
      expect(r?.outline, stored).toBeDefined();
      expect(roofParamsString(r)).toBe(stored);
      const f = lRoofFrame(r);
      const pieces = lRoofPieces(f);
      const g = lRoofSurface(r, f, pieces);
      g.computeBoundingBox();
      expect(g.boundingBox!.min.y, `${stored} eave`).toBeCloseTo(eave, 3);
      expect(g.boundingBox!.max.y, `${stored} top`).toBeCloseTo(top, 3);
      // Each wing's ridge: the highest point of its own slopes.
      for (const [wi, want] of [[0, ridgeA], [1, ridgeB]] as const) {
        let best = -Infinity;
        for (const pc of pieces) if (pc.facet.wing === wi) for (const v of pc.poly) best = Math.max(best, pc.facet.plane.a * v.x + pc.facet.plane.b * v.z + pc.facet.plane.c);
        expect(best, `${stored} wing ${wi} ridge`).toBeCloseTo(want, 3);
      }
      expect(templateTriangles(templateFor('house_roof', 'clay', false, stored))).toBeGreaterThan(0);
    }
  });
});
