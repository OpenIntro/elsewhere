/**
 * Cycle 11, Brief GT: a garden you can read.
 *  - budgets: ≤ 4 instanced meshes on the existing bark material, ≤ 2,000 triangles at a full garden;
 *  - the drawn beds (BED_OFFSET behind each station along the plot's yaw) keep ≥ 0.3 m from the garden fences,
 *    every DECOR piece, every path edge, the seed box and each other;
 *  - a tap-walk's end point (radius − 0.35 = 0.75 m from the station, on the side the player comes from) is off
 *    the plot's own drawn bed, by a player's radius, for every approach from the garden's open front and sides;
 *  - the phone scale (×1.25) applies on tier `phone` only;
 *  - at 390×844 on tier `phone` and the default zoom, at each of the four camera turns, the tallest plant of a
 *    plot projects ≥ 8 px (seed), ≥ 14 px (sprout), ≥ 18 px (bud) for every kind (vertical extent of the bounds
 *    above the soil × cos(elevation) × px per metre: the camera is orthographic); and on desktop no stage is
 *    drawn more than 1.6× its cycle 10 size, except the floored winter sprouts (crocus, snowdrop: ≤ 1.9×, so a
 *    winter sprout still reads ≥ 14 px).
 */
import { describe, expect, it } from 'vitest';
import { Box3, InstancedMesh, Matrix4 } from 'three';
import { CONFIG, DECOR, FENCES, FENCE_HALF_THICKNESS, PATHS, STATIONS, getInteractable, groundHeight, type GardenFlowerKind, type GardenPlotView, type Vec2 } from '@elsewhere/shared';
import {
  BED_HALF,
  BED_OFFSET,
  DRAWN_BEDS,
  GARDEN_CAPACITY,
  PHONE_PLANT_SCALE,
  SEED_SCALE,
  SPROUT_KIND_FLOOR,
  STAGE_SCALE,
  buildGardenMeshes,
  drawnBed,
  gardenStaticGeometry,
  plantInstances,
  plantScaleFor,
  plantTemplates,
  plotBounds,
  triangles,
  updateGardenMeshes,
} from '../src/world/Garden.js';
import { barkMaterial } from '../src/world/materials.js';
import { BASE_YAW, ELEVATION, ZOOM_DEFAULT, viewportScaleFor } from '../src/player/camera.js';

const KINDS: readonly GardenFlowerKind[] = ['snowdrop', 'crocus', 'daffodil', 'tulip', 'sunflower', 'aster'];
const PLOT_IDS = STATIONS.filter((s) => s.kind === 'garden_plot').map((s) => s.id);
const view = (id: string, patch: Partial<GardenPlotView> = {}): GardenPlotView => ({ id, stage: null, kind: null, mine: false, wateredByMe: false, ...patch });

// --- 2D helpers (x, z) -------------------------------------------------------------------------------------
type P = Vec2;
function rect(c: P, yaw: number, hw: number, hd: number): P[] {
  const s = Math.sin(yaw);
  const co = Math.cos(yaw);
  return ([[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]] as const).map(([u, v]) => ({ x: c.x + u * co + v * s, z: c.z - u * s + v * co }));
}
function segDist(p: P, a: P, b: P): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const L = dx * dx + dz * dz;
  const t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / L)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz);
}
function inside(p: P, poly: readonly P[]): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const c = Math.sign((b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x));
    if (c === 0) continue;
    if (sign === 0) sign = c;
    else if (c !== sign) return false;
  }
  return true;
}
const edges = (poly: readonly P[]): [P, P][] => poly.map((a, i) => [a, poly[(i + 1) % poly.length]!]);
function segSeg(a: P, b: P, c: P, d: P): number {
  const cross = (o: P, p: P, q: P) => (p.x - o.x) * (q.z - o.z) - (p.z - o.z) * (q.x - o.x);
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  if (d1 * d2 < 0 && d3 * d4 < 0) return 0;
  return Math.min(segDist(a, c, d), segDist(b, c, d), segDist(c, a, b), segDist(d, a, b));
}
/** Distance between a convex polygon and a segment (0 when they touch or overlap). */
function polySeg(poly: readonly P[], a: P, b: P): number {
  if (inside(a, poly) || inside(b, poly)) return 0;
  return Math.min(...edges(poly).map(([p, q]) => segSeg(p, q, a, b)));
}
function polyPoly(A: readonly P[], B: readonly P[]): number {
  if (A.some((p) => inside(p, B)) || B.some((p) => inside(p, A))) return 0;
  return Math.min(...edges(B).map(([a, b]) => polySeg(A, a, b)));
}
/** Distance from a point to a convex polygon (0 inside). */
function pointPoly(p: P, poly: readonly P[]): number {
  if (inside(p, poly)) return 0;
  return Math.min(...edges(poly).map(([a, b]) => segDist(p, a, b)));
}
const bedPoly = (id: string) => {
  const b = drawnBed(id)!;
  return rect(b.center, b.yaw, b.half, b.half);
};

// --- the camera (orthographic; client/src/player/camera.ts, CameraRig.tsx) ----------------------------------
const TURNS = [0, 1, 2, 3].map((k) => BASE_YAW + (k * Math.PI) / 2);
const pxPerMetre = (w: number, h: number) => ZOOM_DEFAULT * viewportScaleFor(w, h);
/** Projected height (px) of a plot's plants: the vertical extent of its bounds above the soil (the same at every turn). */
const verticalPx = (min: readonly number[], max: readonly number[], w: number, h: number) => (max[1]! - min[1]!) * Math.cos(ELEVATION) * pxPerMetre(w, h);
/** Projected height (px) of the whole box (its depth included) at a camera turn — reported only. */
function boxPx(min: readonly number[], max: readonly number[], yaw: number, w: number, h: number): number {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  let lo = Infinity;
  let hi = -Infinity;
  for (const x of [min[0]!, max[0]!]) for (const y of [min[1]!, max[1]!]) for (const z of [min[2]!, max[2]!]) {
    const u = y * Math.cos(ELEVATION) + (x * fx + z * fz) * Math.sin(ELEVATION);
    lo = Math.min(lo, u);
    hi = Math.max(hi, u);
  }
  return (hi - lo) * pxPerMetre(w, h);
}
const TPL = plantTemplates();
const boundsOf = (stage: GardenPlotView['stage'], kind: GardenFlowerKind, tier: 'high' | 'phone' | 'safe', id = 'garden_plot_1') => plotBounds(plantInstances([view(id, { stage, kind })], tier), TPL)[0]!;

describe('Brief GT: budgets', () => {
  it('≤ 4 instanced meshes on the bark material; ≤ 2,000 triangles at a full garden (every template at capacity)', () => {
    const set = buildGardenMeshes();
    const list = [set.base, set.leaves, set.buds, set.heads].filter((m): m is InstancedMesh => !!m);
    expect(list.length).toBeLessThanOrEqual(4);
    for (const m of list) expect(m.material).toBe(barkMaterial);
    const full = triangles(gardenStaticGeometry()) + GARDEN_CAPACITY * (triangles(TPL.leaves) + triangles(TPL.bud) + triangles(TPL.head));
    expect(full).toBeLessThanOrEqual(2000);
    // Every stage everywhere, on tier phone: still ≤ capacity per mesh, ≤ 4 visible meshes.
    for (const stage of ['seed', 'sprout', 'bud', 'flower'] as const) {
      const inst = updateGardenMeshes(set, PLOT_IDS.map((id) => view(id, { stage, kind: 'sunflower' })), 'phone');
      expect(Math.max(inst.leaves.length, inst.buds.length, inst.heads.length)).toBeLessThanOrEqual(GARDEN_CAPACITY);
      expect(list.filter((m) => m.visible).length).toBeLessThanOrEqual(4);
    }
  });
});

describe('Brief GT: beds you stand in front of', () => {
  it('each bed is drawn BED_OFFSET (≤ 0.5 m) behind its station along the plot’s yaw; the stations do not move', () => {
    expect(BED_OFFSET).toBeGreaterThan(0);
    expect(BED_OFFSET).toBeLessThanOrEqual(0.5);
    expect(DRAWN_BEDS.map((b) => b.id)).toEqual(PLOT_IDS);
    for (const b of DRAWN_BEDS) {
      const st = STATIONS.find((s) => s.id === b.id)!;
      const it = getInteractable(b.id)!;
      expect(it.position).toEqual(st.outdoor!.position);
      expect(it.radius).toBe(1.1);
      // Behind = against the plot's facing (sin yaw, cos yaw).
      const dx = b.center.x - st.outdoor!.position.x;
      const dz = b.center.z - st.outdoor!.position.z;
      expect(Math.hypot(dx, dz)).toBeCloseTo(BED_OFFSET, 9);
      expect(dx * Math.sin(st.outdoor!.yaw) + dz * Math.cos(st.outdoor!.yaw)).toBeCloseTo(-BED_OFFSET, 9);
    }
  });

  it('the static bed geometry and the plants sit on the drawn beds', () => {
    const g = gardenStaticGeometry()!;
    g.computeBoundingBox();
    const inst = plantInstances(PLOT_IDS.map((id) => view(id, { stage: 'flower', kind: 'tulip' })));
    for (const it of inst.leaves) {
      const p = { x: it.m.elements[12]!, z: it.m.elements[14]! };
      expect(pointPoly(p, bedPoly(it.plot!)), it.plot).toBe(0);
    }
    // Every bed's footprint is inside the merged static geometry's bounds.
    for (const b of DRAWN_BEDS) for (const c of bedPoly(b.id)) {
      expect(c.x).toBeGreaterThanOrEqual(g.boundingBox!.min.x - 1e-4);
      expect(c.x).toBeLessThanOrEqual(g.boundingBox!.max.x + 1e-4);
    }
  });

  it('every drawn bed keeps ≥ 0.3 m from the garden fences, DECOR, path edges, the seed box and the other beds', () => {
    const box = STATIONS.find((s) => s.id === 'station_garden_box')!.outdoor!;
    const boxPoly = rect(box.position, box.yaw, 0.32, 0.23); // the box's roof (0.64 × 0.46), its widest part
    const min = { fence: Infinity, decor: Infinity, path: Infinity, box: Infinity, bed: Infinity };
    DRAWN_BEDS.forEach((b, i) => {
      const poly = bedPoly(b.id);
      for (const f of FENCES) min.fence = Math.min(min.fence, polySeg(poly, f.a, f.b) - FENCE_HALF_THICKNESS);
      for (const d of DECOR) {
        const dist = d.shape.type === 'circle' ? pointPoly(d.position, poly) - d.shape.radius : polyPoly(poly, rect(d.position, d.yaw, d.shape.halfWidth, d.shape.halfDepth));
        min.decor = Math.min(min.decor, dist);
      }
      for (const p of PATHS) for (let k = 0; k + 1 < p.points.length; k++) min.path = Math.min(min.path, polySeg(poly, p.points[k]!, p.points[k + 1]!) - p.width / 2);
      min.box = Math.min(min.box, polyPoly(poly, boxPoly));
      DRAWN_BEDS.forEach((o, j) => {
        if (j > i) min.bed = Math.min(min.bed, polyPoly(poly, bedPoly(o.id)));
      });
    });
    for (const [k, v] of Object.entries(min)) expect(v, k).toBeGreaterThanOrEqual(0.3);
  });

  it('a tap-walk’s end point (0.75 m from the station, toward the player) is off the plot’s own bed by a player’s radius, from the front and both sides', () => {
    const stop = 1.1 - 0.35; // walkToInteract: radius − 0.35
    expect(getInteractable('garden_plot_1')!.radius! - 0.35).toBeCloseTo(stop, 9);
    const box = STATIONS.find((s) => s.id === 'station_garden_box')!.outdoor!.position;
    const pathStart = PATHS.find((p) => p.id === 'path_house_4')!.points[0]!;
    for (const id of PLOT_IDS) {
      const st = getInteractable(id)!;
      const fwd = st.yaw;
      // The open front and sides: every approach within ±90° of the plot's facing, plus the seed box and the gate path.
      const dirs: P[] = [];
      for (let a = -90; a <= 90; a += 5) dirs.push({ x: Math.sin(fwd + (a * Math.PI) / 180), z: Math.cos(fwd + (a * Math.PI) / 180) });
      for (const from of [box, pathStart]) {
        const L = Math.hypot(from.x - st.position.x, from.z - st.position.z);
        dirs.push({ x: (from.x - st.position.x) / L, z: (from.z - st.position.z) / L });
      }
      for (const d of dirs) {
        const end = { x: st.position.x + d.x * stop, z: st.position.z + d.z * stop };
        expect(pointPoly(end, bedPoly(id)), `${id} from ${d.x.toFixed(2)},${d.z.toFixed(2)}`).toBeGreaterThanOrEqual(CONFIG.movement.playerRadius);
      }
    }
  });

  it('front row (plots 1-3): the end point from the front is off EVERY drawn bed; back row: recorded (the rows are 1 m apart)', () => {
    const stop = 0.75;
    const rows: string[] = [];
    for (const id of PLOT_IDS) {
      const st = getInteractable(id)!;
      let worst = Infinity;
      for (let a = -60; a <= 60; a += 5) {
        const t = st.yaw + (a * Math.PI) / 180;
        const end = { x: st.position.x + Math.sin(t) * stop, z: st.position.z + Math.cos(t) * stop };
        for (const b of DRAWN_BEDS) worst = Math.min(worst, pointPoly(end, bedPoly(b.id)));
      }
      rows.push(`${id} ${worst.toFixed(2)}`);
      if (['garden_plot_1', 'garden_plot_2', 'garden_plot_3'].includes(id)) expect(worst, id).toBeGreaterThan(0);
    }
    // A back-row plot (4-6) stands 1 m behind a front-row station, so a walker coming from the front stops 0.25 m
    // behind that station: on the front bed's front strip, 0.09 m in, whatever the offset (≤ 0.5 m) — reported.
    console.log(`[GT] front-approach end point vs every drawn bed (m outside; 0 = on a bed): ${rows.join(', ')}`);
  });
});

describe('Brief GT: readable plants', () => {
  it('the phone scale applies on tier phone only', () => {
    expect(plantScaleFor('phone')).toBe(PHONE_PLANT_SCALE);
    expect(plantScaleFor('high')).toBe(1);
    expect(plantScaleFor('safe')).toBe(1);
    const plots = PLOT_IDS.map((id, i) => view(id, { stage: (['seed', 'sprout', 'bud', 'flower'] as const)[i % 4], kind: KINDS[i]! }));
    const hi = plantInstances(plots, 'high');
    const ph = plantInstances(plots, 'phone');
    expect(plantInstances(plots, 'safe')).toEqual(hi);
    expect(plantInstances(plots)).toEqual(hi);
    const sc = (m: Matrix4) => {
      const e = m.elements;
      return [Math.hypot(e[0]!, e[1]!, e[2]!), Math.hypot(e[4]!, e[5]!, e[6]!)];
    };
    for (const k of ['leaves', 'buds', 'heads'] as const) {
      expect(ph[k].length).toBe(hi[k].length);
      ph[k].forEach((it, i) => {
        const [ax, ay] = sc(it.m);
        const [bx, by] = sc(hi[k][i]!.m);
        expect(ax / bx).toBeCloseTo(PHONE_PLANT_SCALE, 9);
        expect(ay / by).toBeCloseTo(PHONE_PLANT_SCALE, 9);
        expect(it.c.equals(hi[k][i]!.c)).toBe(true);
      });
    }
  });

  it('a seed is a mound with a marker peg in the packet’s head colour, standing on the soil', () => {
    const inst = plantInstances([view('garden_plot_1', { stage: 'seed', kind: 'crocus' })]);
    expect([inst.leaves.length, inst.buds.length, inst.heads.length]).toEqual([0, 3, 0]);
    expect(`#${inst.buds[0]!.c.getHexString()}`).toBe('#9a6ad2');
    const b = boundsOf('seed', 'crocus', 'high');
    const bed = drawnBed('garden_plot_1')!;
    const soil = groundHeight(bed.center.x, bed.center.z) + 0.12;
    // The mound's foot is on the soil (raised out of the template's buried part), the tag a peg's height above.
    const tb = new Box3().copy(TPL.bud.boundingBox ?? (TPL.bud.computeBoundingBox(), TPL.bud.boundingBox!)).applyMatrix4(inst.buds[0]!.m);
    expect(tb.min.y).toBeCloseTo(soil, 6);
    expect(b.max[1] - b.min[1]).toBeGreaterThan(0.15);
    expect(SEED_SCALE.y).toBeLessThan(1);
  });

  it('a bud hides the seed’s mound below the soil and its peg inside the stem', () => {
    const inst = plantInstances([view('garden_plot_1', { stage: 'bud', kind: 'tulip' })], 'phone');
    const bed = drawnBed('garden_plot_1')!;
    const soil = groundHeight(bed.center.x, bed.center.z) + 0.12;
    // The mound (the template's lowest 9 cm, its top at −0.05 m) stays under the soil at every bud size.
    for (const it of inst.buds) {
      const sy = Math.hypot(it.m.elements[4]!, it.m.elements[5]!, it.m.elements[6]!);
      expect(it.m.elements[13]! - 0.05 * sy).toBeLessThan(soil);
    }
    // Leaves and bud share the matrix, so the 9 mm peg is inside the 12-16 mm stem.
    inst.buds.forEach((b, i) => expect(b.m.equals(inst.leaves[i]!.m)).toBe(true));
  });

  it('390×844 phone, default zoom, every turn and kind: seed ≥ 8 px, sprout ≥ 14 px, bud ≥ 18 px (tallest plant of the plot)', () => {
    const rows: string[] = [];
    const need = { seed: 8, sprout: 14, bud: 18, flower: 0 } as const;
    for (const stage of ['seed', 'sprout', 'bud', 'flower'] as const) {
      const px = KINDS.map((kind) => {
        const b = boundsOf(stage, kind, 'phone');
        const v = verticalPx(b.min, b.max, 390, 844);
        const boxMin = Math.min(...TURNS.map((y) => boxPx(b.min, b.max, y, 390, 844)));
        expect(v, `${stage} ${kind}`).toBeGreaterThanOrEqual(need[stage]);
        return `${kind} ${v.toFixed(1)} (box ${boxMin.toFixed(1)})`;
      });
      rows.push(`${stage}: ${px.join(', ')}`);
    }
    console.log(`[GT] 390x844 phone tier, px (vertical; whole box at the worst turn): ${rows.join(' | ')}`);
  });

  it('desktop: no stage more than 1.6× its cycle 10 size, except the floored winter sprouts (≤ 1.9×); flowers as before', () => {
    // Cycle 10 (a1cde42): a sprout drew the leaves at 0.45 × the plant size, a bud and a flower at 1.
    expect(STAGE_SCALE.flower).toBe(1);
    expect(STAGE_SCALE.bud).toBeGreaterThan(1);
    expect(STAGE_SCALE.bud).toBeLessThanOrEqual(1.6);
    expect(STAGE_SCALE.sprout / 0.45).toBeLessThanOrEqual(1.6 + 1e-9);
    const KIND: Record<GardenFlowerKind, number> = { snowdrop: 0.8, crocus: 0.75, daffodil: 1.05, tulip: 1.0, sunflower: 1.9, aster: 1.0 };
    const rows: string[] = [];
    for (const kind of KINDS) {
      const r = (STAGE_SCALE.sprout * Math.max(KIND[kind], SPROUT_KIND_FLOOR)) / (0.45 * KIND[kind]);
      rows.push(`${kind} ${r.toFixed(2)}`);
      expect(r, kind).toBeLessThanOrEqual(KIND[kind] < SPROUT_KIND_FLOOR ? 1.9 : 1.6 + 1e-9);
    }
    console.log(`[GT] desktop sprout size vs cycle 10: ${rows.join(', ')}; bud ${STAGE_SCALE.bud}×; flower 1×`);
  });
});
