/**
 * Joined L roofs (client/src/build/meshes2.ts, cycle 05 LR): one roof over an
 * L-shaped house. The facets meet exactly at the valleys, hips and ridges
 * (every inner edge is shared by exactly two triangles, and the triangles
 * cover the eave outline once — no gaps, no two over the same ground, so no
 * z-fighting); the eave line is the rectangle roofs'; the ridge heights are
 * roofRise's; never more triangles than two separate roofs over the same
 * wings.
 */
import { Box3, BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { ROOF_OVERHANGS, ROOF_PITCH_SLOPE, parseRoofParams, roofOutlineRects, roofParamsString, roofRise, type RoofOutline, type RoofParams } from '@elsewhere/shared';
import { templateFor, templateTriangles } from '../src/build/meshes.js';
import { HIP_EAVE_Y, lGableLift, lRoofCreases, lRoofFrame, lRoofPieces, lRoofSurface } from '../src/build/meshes2.js';

type LParams = RoofParams & { outline: RoofOutline };
/** L shapes: w x d with the notch a x b (all four corners), wings 2 m and up, both chiralities (w x d and d x w). */
const SHAPES: [number, number, number, number][] = [
  [6, 6, 2, 2],
  [6, 6, 4, 4],
  [8, 6, 4, 2],
  [6, 8, 2, 4],
  [10, 8, 6, 4],
  [8, 10, 4, 6],
  [12, 12, 8, 8],
  [12, 12, 4, 4],
  [5, 7, 3, 3],
  [4, 4, 2, 2],
  [12, 7, 9, 3],
];
const CASES: LParams[] = [];
for (const [w, d, a, b] of SHAPES)
  for (const corner of [0, 1, 2, 3] as const)
    for (const style of ['gable', 'hip'] as const)
      for (const pitch of [0, 1] as const) {
        const o = ROOF_OVERHANGS[(w + d + corner) % ROOF_OVERHANGS.length]!;
        const p = parseRoofParams({ w, d, style, pitch, overhang: o, outline: [corner, a, b] });
        if (p) CASES.push(p as LParams);
      }
const label = (r: LParams) => `${r.style} ${r.w}x${r.d} notch ${r.outline.join(',')} pitch ${r.pitch} eaves ${r.overhang}`;
const SLOW = 120_000;

function bounds(g: BufferGeometry): Box3 {
  g.computeBoundingBox();
  return g.boundingBox!.clone();
}
/** Eave outline: the union of the wings grown by the eaves (local frame). */
function eaveRects(r: LParams) {
  const l = roofOutlineRects(r);
  const o = r.overhang;
  return [l.a, l.b].map((q) => ({ minX: q.minX - o, maxX: q.maxX + o, minZ: q.minZ - o, maxZ: q.maxZ + o }));
}
const inside = (rs: ReturnType<typeof eaveRects>, x: number, z: number, m: number) => rs.some((q) => x > q.minX + m && x < q.maxX - m && z > q.minZ + m && z < q.maxZ - m);
const unionArea = (rs: ReturnType<typeof eaveRects>) => {
  const [a, b] = rs as [(typeof rs)[0], (typeof rs)[0]];
  const ov = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)) * Math.max(0, Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ));
  return (a.maxX - a.minX) * (a.maxZ - a.minZ) + (b.maxX - b.minX) * (b.maxZ - b.minZ) - ov;
};
/** The same wings as two separate rectangle roofs (ridge along the wing). */
function wingRoofs(r: LParams): RoofParams[] {
  const l = roofOutlineRects(r);
  const base = { style: r.style, pitch: r.pitch, overhang: r.overhang };
  return [
    { ...base, w: l.a.maxZ - l.a.minZ, d: l.a.maxX - l.a.minX },
    { ...base, w: l.b.maxX - l.b.minX, d: l.b.maxZ - l.b.minZ },
  ];
}

describe('L roofs', () => {
  it(`facets meet within 1 mm along valleys, hips and ridges, and cover the eave outline exactly once (${CASES.length} roofs)`, () => {
    const q = (n: number) => Math.round(n * 1000);
    for (const r of CASES) {
      const g = lRoofSurface(r);
      const p = g.getAttribute('position');
      const key = (i: number) => `${q(p.getX(i))},${q(p.getY(i))},${q(p.getZ(i))}`;
      const edges = new Map<string, { n: number; a: number; b: number }>();
      let plan = 0;
      for (let t = 0; t < p.count; t += 3) {
        const ax = p.getX(t);
        const az = p.getZ(t);
        const cross = (p.getZ(t + 1) - az) * (p.getX(t + 2) - ax) - (p.getX(t + 1) - ax) * (p.getZ(t + 2) - az);
        expect(cross, `${label(r)}: a triangle faces down`).toBeGreaterThan(0);
        plan += cross / 2;
        for (const [i, j] of [[t, t + 1], [t + 1, t + 2], [t + 2, t]] as const) {
          const ka = key(i);
          const kb = key(j);
          expect(ka, `${label(r)}: a degenerate triangle`).not.toBe(kb);
          const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
          const e = edges.get(k) ?? { n: 0, a: i, b: j };
          e.n++;
          edges.set(k, e);
        }
      }
      // The triangles' plan areas add up to the eave outline's area: no gap, no ground covered twice.
      const rs = eaveRects(r);
      expect(Math.abs(plan - unionArea(rs)), `${label(r)}: plan area ${plan} vs ${unionArea(rs)}`).toBeLessThan(1e-3);
      for (const e of edges.values()) {
        expect(e.n, `${label(r)}: an edge shared by ${e.n} triangles`).toBeLessThanOrEqual(2);
        if (e.n === 2) continue;
        // A free edge is on the eave outline (and, on a hip, at the eave datum; on a gable also up a gable end).
        for (const i of [e.a, e.b]) {
          expect(inside(rs, p.getX(i), p.getZ(i), 0.001), `${label(r)}: free edge inside the roof at (${p.getX(i)}, ${p.getZ(i)})`).toBe(false);
          if (r.style === 'hip') expect(Math.abs(p.getY(i) - HIP_EAVE_Y), `${label(r)}: free edge above the eave`).toBeLessThan(0.001);
        }
      }
    }
  }, SLOW);

  it('has valleys at the inner corner and caps on every crease', () => {
    for (const r of CASES) {
      const f = lRoofFrame(r);
      const creases = lRoofCreases(f, lRoofPieces(f));
      const valleys = creases.filter((c) => c.valley);
      expect(valleys.length, `${label(r)} valleys`).toBeGreaterThanOrEqual(1);
      // The valley reaches down to the eave at the notch's inner corner.
      const l = roofOutlineRects(r);
      const ic = { x: (l.notch.minX === l.b.maxX ? l.notch.minX : l.notch.maxX) + (l.notch.minX === l.b.maxX ? r.overhang : -r.overhang), z: (l.notch.minZ === l.a.maxZ ? l.notch.minZ : l.notch.maxZ) + (l.notch.minZ === l.a.maxZ ? r.overhang : -r.overhang) };
      expect(valleys.some((v) => [v.a, v.b].some((p) => Math.hypot(p.x - ic.x, p.z - ic.z) < 0.002)), `${label(r)}: no valley from the inner corner (${ic.x}, ${ic.z})`).toBe(true);
      expect(creases.filter((c) => !c.valley).length, `${label(r)} ridges`).toBeGreaterThanOrEqual(2);
    }
  });

  it('the eave line equals the rectangle roofs’, and the ridge heights match roofRise', () => {
    for (const r of CASES) {
      const s = bounds(lRoofSurface(r));
      const rise = roofRise(r);
      const l = roofOutlineRects(r);
      const wide = Math.max(l.a.maxZ - l.a.minZ, l.b.maxX - l.b.minX);
      // Rectangle roofs: the hip's eaves at HIP_EAVE_Y, the gable's at the slope carried on past the wall line
      // (the L gable lifted by lGableLift: the walls' outer faces stay under it, as under the rectangle's thick slab).
      const lift = r.style === 'hip' ? 0 : lGableLift(ROOF_PITCH_SLOPE[r.pitch]);
      const eave = r.style === 'hip' ? HIP_EAVE_Y : -(r.overhang / (wide / 2)) * rise + lift;
      expect(Math.abs(s.min.y - eave), `${label(r)} eave datum ${s.min.y} vs ${eave}`).toBeLessThan(0.001);
      expect(Math.abs(s.max.y - eave - (r.style === 'hip' ? rise : rise + r.overhang * ROOF_PITCH_SLOPE[r.pitch])), `${label(r)} ridge ${s.max.y}`).toBeLessThan(0.002);
      if (r.style === 'gable') expect(Math.abs(s.max.y - rise - lift), `${label(r)} gable ridge above the wall tops`).toBeLessThan(0.002);
      // The walls' outer faces (0.12 m out of the wall lines) stay under the surface.
      if (r.style === 'gable') expect(eave + ROOF_PITCH_SLOPE[r.pitch] * (r.overhang - 0.12)).toBeGreaterThan(0.02);
      // Footprint: the walls plus the eaves on every side, as every rectangle roof.
      expect(Math.abs(s.min.x + r.w / 2 + r.overhang)).toBeLessThan(0.001);
      expect(Math.abs(s.max.x - r.w / 2 - r.overhang)).toBeLessThan(0.001);
      expect(Math.abs(s.min.z + r.d / 2 + r.overhang)).toBeLessThan(0.001);
      expect(Math.abs(s.max.z - r.d / 2 - r.overhang)).toBeLessThan(0.002);
      // Each wing at the common pitch, no higher than its own ridge; a gable wing's ridge runs out to its gable end.
      const f = lRoofFrame(r);
      const pieces = lRoofPieces(f);
      const g = lRoofSurface(r, f, pieces);
      const pos = g.getAttribute('position');
      for (const wi of [0, 1]) {
        const span = wi === 0 ? l.a.maxZ - l.a.minZ : l.b.maxX - l.b.minX;
        const top = r.style === 'hip' ? HIP_EAVE_Y + f.slope * (span / 2 + r.overhang) : (span / 2) * ROOF_PITCH_SLOPE[r.pitch] + lift;
        let best = -Infinity;
        for (const pc of pieces) if (pc.facet.wing === wi) for (const v of pc.poly) best = Math.max(best, pc.facet.plane.a * v.x + pc.facet.plane.b * v.z + pc.facet.plane.c);
        expect(best, `${label(r)} wing ${wi} top`).toBeLessThanOrEqual(top + 0.002);
        if (r.style === 'gable') {
          // The far gable end of the wing's own part.
          const end = wi === 0 ? { x: l.notch.minX === l.b.maxX ? l.notch.maxX + r.overhang : l.notch.minX - r.overhang, z: (l.a.minZ + l.a.maxZ) / 2 } : { x: (l.b.minX + l.b.maxX) / 2, z: l.notch.minZ === l.a.maxZ ? l.notch.maxZ + r.overhang : l.notch.minZ - r.overhang };
          let at = -Infinity;
          for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getX(i) - end.x) < 0.002 && Math.abs(pos.getZ(i) - end.z) < 0.002) at = Math.max(at, pos.getY(i));
          expect(Math.abs(at - top), `${label(r)} wing ${wi} ridge at its gable end: ${at} vs ${top}`).toBeLessThan(0.002);
        }
      }
    }
  });

  it('never more triangles than two separate roofs over the same wings', () => {
    const rows: string[] = [];
    for (const r of CASES) {
      const l = templateTriangles(templateFor('house_roof', 'clay', false, roofParamsString(r)));
      const two = wingRoofs(r).reduce((s, w) => s + templateTriangles(templateFor('house_roof', 'clay', false, roofParamsString(w))), 0);
      expect(l, `${label(r)}: L ${l} vs two roofs ${two}`).toBeLessThanOrEqual(two);
      if (r.outline[0] === 0 && r.pitch === 0 && ((r.w === 8 && r.d === 6) || (r.w === 12 && r.d === 12 && r.outline[1] === 8))) rows.push(`${label(r)}: L ${l}, two roofs ${two}`);
    }
    expect(rows.length).toBe(4);
    console.log(rows.join('\n'));
  }, SLOW);

  it('rectangle roofs render exactly as before (no outline: the same template)', () => {
    for (const stored of ['{"w":4,"d":6,"s":"gable","p":1}', '{"w":4,"d":6,"s":"hip","p":0}', '{"w":2,"d":2,"s":"hip","p":1,"o":0.25}']) {
      expect(parseRoofParams(stored)!.outline).toBeUndefined();
      expect(roofParamsString(parseRoofParams(stored)!)).toBe(stored);
      expect(templateTriangles(templateFor('house_roof', 'clay', false, stored))).toBeGreaterThan(0);
    }
  });
});
