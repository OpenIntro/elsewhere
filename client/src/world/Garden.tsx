/**
 * Brief SD: the Seed House garden in front of House 4 — the seed box on its post, six soil beds and what
 * grows in them (as the server says: S2C.garden → useGardenStore). Drawn with at most FOUR instanced meshes:
 * the box and the soil merged into one (a single instance), then the plants' leaves, their buds (or a seed
 * mound) and their open heads, coloured per flower kind by instance colour.
 *
 * Phones and the perf baseline (cycle 10 rule 8): every mesh is an InstancedMesh with instance colours drawn
 * with `barkMaterial` — exactly the program the island's instanced rocks already compile on every tier — so
 * `info().programs` does not change; no light; nothing casts a shadow (no depth program); nothing is built
 * before the first S2C.garden (never in the world's first frame); ≤ 4 draw calls, ≤ 2,000 triangles.
 *
 * Cycle 11, Brief GT (a garden you can read): a seed is a soil mound with a short marker peg in the packet's
 * head colour (both inside the bud template, hidden below the soil and inside the stem when it draws a bud);
 * sprouts and buds are drawn larger by a per-stage scale table (flowers as before); on tier `phone` every plant
 * is ×1.25 on top (a CPU matrix change: same meshes, same program, same calls). Each bed and its plants are
 * drawn BED_OFFSET behind the plot's station along its yaw, so a tap-walk (which stops radius − 0.35 = 0.75 m
 * from the station) ends in front of the bed instead of on its soil; the station, its radius and the server's
 * reach check do not move.
 */
import { useEffect, useMemo, useRef } from 'react';
import { Box3, Color, InstancedMesh, Matrix4, Quaternion, Vector3, type BufferGeometry, type Group } from 'three';
import { STATIONS, groundHeight, type GardenFlowerKind, type GardenPlotView, type Vec2 } from '@elsewhere/shared';
import { useCurrentTier, type GfxTier } from '../game/gfxTier.js';
import { registerDebugQuery, registerDebugSection } from '../net/debug.js';
import { useGardenStore } from '../net/garden.js';
import { GeoBuilder, T, box, cone, cyl, ico } from './geom.js';
import { barkMaterial } from './materials.js';

/** Plants per plot (a small clump). */
export const PLANTS_PER_PLOT = 3;
/** Instances per plant mesh (every plot full). */
export const GARDEN_CAPACITY = 6 * PLANTS_PER_PLOT;
/** Height of the soil bed's top above the ground. */
const BED_TOP = 0.12;
/** The soil's side (Brief GT: 0.74 → 0.60, so beds drawn one metre apart keep ≥ 0.3 m between them). */
const BED = 0.6;
/** The rim's outer half-width (the drawn bed's footprint is a square of this half-size). */
export const BED_HALF = (BED + 0.08) / 2;
/** Brief GT: how far behind its station (along the plot's yaw, away from House 4) each bed is drawn. */
export const BED_OFFSET = 0.5;

interface Spot {
  id: string;
  position: Vec2;
  yaw: number;
}
const outdoorSpot = (id: string): Spot | null => {
  const s = STATIONS.find((x) => x.id === id);
  return s?.outdoor ? { id, position: s.outdoor.position, yaw: s.outdoor.yaw } : null;
};
const BOX = outdoorSpot('station_garden_box');
const PLOTS: Spot[] = STATIONS.filter((s) => s.kind === 'garden_plot')
  .map((s) => outdoorSpot(s.id))
  .filter((s): s is Spot => !!s);

/** Brief GT: where a plot's bed is drawn — its station moved BED_OFFSET backwards along the plot's yaw. */
export interface DrawnBed {
  id: string;
  center: Vec2;
  yaw: number;
  half: number;
}
export function drawnBed(id: string): DrawnBed | null {
  const p = PLOTS.find((s) => s.id === id);
  if (!p) return null;
  return { id, center: { x: p.position.x - Math.sin(p.yaw) * BED_OFFSET, z: p.position.z - Math.cos(p.yaw) * BED_OFFSET }, yaw: p.yaw, half: BED_HALF };
}
/** Every plot's drawn bed, in station order. */
export const DRAWN_BEDS: readonly DrawnBed[] = PLOTS.map((p) => drawnBed(p.id)!);

/** Head colours per kind (instance colour × the template's near-white head). */
export const HEAD_COLOR: Readonly<Record<GardenFlowerKind, string>> = {
  snowdrop: '#f6f7f2',
  crocus: '#9a6ad2',
  daffodil: '#f4cf32',
  tulip: '#e04656',
  sunflower: '#f2b21c',
  aster: '#8b78e2',
};
/** Overall plant size per kind (sunflowers stand tall, snowdrops low). */
const KIND_SCALE: Readonly<Record<GardenFlowerKind, number>> = { snowdrop: 0.8, crocus: 0.75, daffodil: 1.05, tulip: 1.0, sunflower: 1.9, aster: 1.0 };
/** Everything a little larger than life, so a bed reads at the game's camera distance on a phone (cycle 10 SD). */
const PLANT_SCALE = 1.45;
/**
 * Brief GT: size per stage, on top of PLANT_SCALE × the kind's size (flower as before; cycle 10 drew a sprout at
 * 0.45 and a bud at 1). A sprout's kind size is floored at SPROUT_KIND_FLOOR so the smallest kinds' sprouts
 * (crocus, snowdrop: the winter packets) read as well as a tulip's. The seed is its own shape (SEED_SCALE).
 */
export const STAGE_SCALE: Readonly<Record<'sprout' | 'bud' | 'flower', number>> = { sprout: 0.72, bud: 1.15, flower: 1 };
export const SPROUT_KIND_FLOOR = 0.87;
/** The seed's mound-and-peg (bud template) scale: wide and low; never scaled by kind. */
export const SEED_SCALE = { xz: 1.5, y: 0.42 } as const;
/** Brief GT: every plant on tier `phone` is this much larger again (a matrix change only). */
export const PHONE_PLANT_SCALE = 1.25;
export const plantScaleFor = (tier: GfxTier): number => (tier === 'phone' ? PHONE_PLANT_SCALE : 1);
/** Head size on top of that. */
const HEAD_SCALE: Readonly<Record<GardenFlowerKind, number>> = { snowdrop: 0.75, crocus: 0.95, daffodil: 1.15, tulip: 1.0, sunflower: 1.35, aster: 1.0 };

/** The box on its post and the six beds, in world space (one merged geometry). */
export function gardenStaticGeometry(): BufferGeometry | null {
  const B = new GeoBuilder(4242);
  if (BOX) {
    const y = groundHeight(BOX.position.x, BOX.position.z);
    B.at(T(BOX.position.x, y, BOX.position.z, BOX.yaw), () => {
      B.add('s', box(0.1, 0.95, 0.1), '#7a5c46', T(0, 0.475, 0));
      B.add('s', box(0.56, 0.3, 0.38), '#a8794e', T(0, 1.05, 0));
      B.add('s', box(0.64, 0.05, 0.46), '#6f8a5a', T(0, 1.22, -0.02, 0, -0.18), { ao: false });
      B.add('s', box(0.42, 0.14, 0.02), '#efe3c4', T(0, 1.05, 0.2), { ao: false });
    });
  }
  for (const p of DRAWN_BEDS) {
    const y = groundHeight(p.center.x, p.center.z);
    B.at(T(p.center.x, y, p.center.z, p.yaw), () => {
      B.add('s', box(BED + 0.08, BED_TOP, BED + 0.08), '#8a6a4c', T(0, BED_TOP / 2 - 0.02, 0));
      B.add('s', box(BED, 0.02, BED), '#5a3f2c', T(0, BED_TOP, 0), { ao: false });
    });
  }
  return B.build().get('s') ?? null;
}

/** Brief GT: the seed's mound and peg sit this far below the bud template's foot (hidden under the soil in a bud). */
const SEED_SINK = 0.14;

/** Plant templates (local; origin at the plant's foot): leaves, a bud (with the seed's mound and peg), an open head. */
export function plantTemplates(): { leaves: BufferGeometry; bud: BufferGeometry; head: BufferGeometry } {
  const L = new GeoBuilder(7);
  L.add('g', cyl(0.012, 0.016, 0.3, 5, true), '#5d8a3e', T(0, 0.15, 0), { ao: false, jitter: 0 });
  L.add('g', cone(0.035, 0.24, 4), '#6d9c48', T(0.03, 0.1, 0, 0, 0, -0.5), { ao: false, jitter: 0 });
  L.add('g', cone(0.035, 0.2, 4), '#6d9c48', T(-0.03, 0.09, 0.01, 1.3, 0, 0.5), { ao: false, jitter: 0 });
  const U = new GeoBuilder(8);
  U.add('g', ico(0.04, 0), '#ffffff', T(0, 0.31, 0, 0, 0, 0, 1, 1.4, 1), { ao: false, jitter: 0 });
  // Brief GT: the seed's marker peg (inside the stem when this draws a bud) and its soil mound (below the bed's
  // top in a bud; a seed instance is raised by SEED_SINK so the mound sits on the soil and the bud is the tag).
  U.add('g', cyl(0.009, 0.009, 0.3 + SEED_SINK - 0.01, 3, true), '#ffffff', T(0, (0.3 - SEED_SINK + 0.01) / 2, 0), { ao: false, jitter: 0 });
  U.add('g', cone(0.05, 0.09, 5), '#a07a58', T(0, -SEED_SINK + 0.045, 0), { ao: false, jitter: 0 });
  const H = new GeoBuilder(9);
  H.add('g', cone(0.085, 0.05, 6), '#ffffff', T(0, 0.315, 0, 0, Math.PI), { ao: false, jitter: 0 });
  H.add('g', ico(0.028, 0), '#b08a40', T(0, 0.33, 0), { ao: false, jitter: 0 });
  return { leaves: L.build().get('g')!, bud: U.build().get('g')!, head: H.build().get('g')! };
}

export function triangles(g: BufferGeometry | null): number {
  if (!g) return 0;
  return (g.index ? g.index.count : g.attributes.position!.count) / 3;
}

export interface PlantInstance {
  m: Matrix4;
  c: Color;
  /** Brief GT: which plot it belongs to (snapshot bounds). */
  plot?: string;
}
export interface PlantInstances {
  leaves: PlantInstance[];
  buds: PlantInstance[];
  heads: PlantInstance[];
}

const BUD_GREEN = new Color('#7fa356');
const LEAF = new Color('#ffffff');
const _q = new Quaternion();
const _up = new Vector3(0, 1, 0);

/** Where each plant of a plot stands (plot-local offsets) — a small clump, fixed. */
const CLUMP: readonly [number, number][] = [
  [-0.16, -0.12],
  [0.17, -0.08],
  [0.0, 0.17],
];

/** The instances for what the plots hold (pure; unit tested). `tier` `phone` draws every plant ×1.25. */
export function plantInstances(plots: readonly Pick<GardenPlotView, 'id' | 'stage' | 'kind'>[], tier: GfxTier = 'high'): PlantInstances {
  const out: PlantInstances = { leaves: [], buds: [], heads: [] };
  const tierScale = plantScaleFor(tier);
  for (const v of plots) {
    if (!v.stage || !v.kind) continue;
    const bed = drawnBed(v.id);
    if (!bed) continue;
    const plot = v.id;
    const y = groundHeight(bed.center.x, bed.center.z) + BED_TOP;
    const cs = Math.cos(bed.yaw);
    const sn = Math.sin(bed.yaw);
    CLUMP.forEach(([lx, lz], k) => {
      const x = bed.center.x + lx * cs + lz * sn;
      const z = bed.center.z - lx * sn + lz * cs;
      const turn = bed.yaw + k * 2.1;
      _q.setFromAxisAngle(_up, turn);
      const jitter = 0.92 + 0.08 * k;
      const size = PLANT_SCALE * KIND_SCALE[v.kind!] * jitter * tierScale;
      const at = (s: number, sy = s) => new Matrix4().compose(new Vector3(x, y, z), _q, new Vector3(s, sy, s));
      if (v.stage === 'seed') {
        // A mound of fresh earth with a marker peg in the packet's colour (the bud template, raised so its mound
        // sits on the soil; the bud on top is the peg's tag).
        const sxz = SEED_SCALE.xz * tierScale;
        const sy = SEED_SCALE.y * tierScale;
        out.buds.push({ m: new Matrix4().compose(new Vector3(x, y + SEED_SINK * sy, z), _q, new Vector3(sxz, sy, sxz)), c: new Color(HEAD_COLOR[v.kind!]), plot });
        return;
      }
      if (v.stage === 'sprout') {
        const s = PLANT_SCALE * Math.max(KIND_SCALE[v.kind!], SPROUT_KIND_FLOOR) * jitter * tierScale * STAGE_SCALE.sprout;
        out.leaves.push({ m: at(s), c: LEAF.clone(), plot });
        return;
      }
      if (v.stage === 'bud') {
        const s = size * STAGE_SCALE.bud;
        out.leaves.push({ m: at(s), c: LEAF.clone(), plot });
        out.buds.push({ m: at(s), c: BUD_GREEN.clone().lerp(new Color(HEAD_COLOR[v.kind!]), 0.35), plot });
        return;
      }
      const s = size * STAGE_SCALE.flower;
      out.leaves.push({ m: at(s), c: LEAF.clone(), plot });
      const h = HEAD_SCALE[v.kind!];
      out.heads.push({ m: new Matrix4().compose(new Vector3(x, y, z), _q, new Vector3(s * h, s, s * h)), c: new Color(HEAD_COLOR[v.kind!]), plot });
    });
  }
  return out;
}

/** Brief GT: a plot's plants' world bounds (what shows above its soil; the snapshot's sizes, no pixel reading). */
export interface PlotBounds {
  id: string;
  min: [number, number, number];
  max: [number, number, number];
}
const _box = new Box3();
export function plotBounds(inst: PlantInstances, tpl: { leaves: BufferGeometry; bud: BufferGeometry; head: BufferGeometry }): PlotBounds[] {
  const by = new Map<string, Box3>();
  const add = (list: readonly PlantInstance[], g: BufferGeometry) => {
    if (!g.boundingBox) g.computeBoundingBox();
    for (const it of list) {
      if (!it.plot) continue;
      const b = by.get(it.plot) ?? new Box3();
      b.union(_box.copy(g.boundingBox!).applyMatrix4(it.m));
      by.set(it.plot, b);
    }
  };
  add(inst.leaves, tpl.leaves);
  add(inst.buds, tpl.bud);
  add(inst.heads, tpl.head);
  const out: PlotBounds[] = [];
  for (const [id, b] of by) {
    const bed = drawnBed(id)!;
    // Anything below the soil's top is hidden by the bed (a bud's buried mound and peg).
    const soil = groundHeight(bed.center.x, bed.center.z) + BED_TOP;
    out.push({ id, min: [b.min.x, Math.max(b.min.y, soil), b.min.z], max: [b.max.x, b.max.y, b.max.z] });
  }
  return out;
}

function makeMesh(geo: BufferGeometry, capacity: number): InstancedMesh {
  const mesh = new InstancedMesh(geo, barkMaterial, capacity);
  const white = new Color('#ffffff');
  const id = new Matrix4();
  // Instance colours exist from the start (the same program as the island's instanced rocks).
  for (let i = 0; i < capacity; i++) {
    mesh.setMatrixAt(i, id);
    mesh.setColorAt(i, white);
  }
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.count = 0;
  mesh.visible = false;
  mesh.name = 'garden';
  return mesh;
}

function fill(mesh: InstancedMesh, list: readonly PlantInstance[]): void {
  const n = Math.min(list.length, mesh.instanceMatrix.count);
  for (let i = 0; i < n; i++) {
    mesh.setMatrixAt(i, list[i]!.m);
    mesh.setColorAt(i, list[i]!.c);
  }
  mesh.count = n;
  mesh.visible = n > 0;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
}

export interface GardenMeshSet {
  base: InstancedMesh | null;
  leaves: InstancedMesh;
  buds: InstancedMesh;
  heads: InstancedMesh;
}

/** The garden's (at most four) meshes, empty plants (unit tested: count, material, shadows). */
export function buildGardenMeshes(): GardenMeshSet {
  const tpl = plantTemplates();
  const stat = gardenStaticGeometry();
  const base = stat ? makeMesh(stat, 1) : null;
  if (base) fill(base, [{ m: new Matrix4(), c: new Color('#ffffff') }]);
  return { base, leaves: makeMesh(tpl.leaves, GARDEN_CAPACITY), buds: makeMesh(tpl.bud, GARDEN_CAPACITY), heads: makeMesh(tpl.head, GARDEN_CAPACITY) };
}

/** Show what the plots hold (`tier` `phone`: every plant ×1.25). */
export function updateGardenMeshes(meshes: GardenMeshSet, plots: readonly Pick<GardenPlotView, 'id' | 'stage' | 'kind'>[], tier: GfxTier = 'high'): PlantInstances {
  const inst = plantInstances(plots, tier);
  fill(meshes.leaves, inst.leaves);
  fill(meshes.buds, inst.buds);
  fill(meshes.heads, inst.heads);
  return inst;
}

/** Mounted from World.tsx; draws nothing until the first S2C.garden. */
export function Garden() {
  const synced = useGardenStore((s) => s.synced);
  return synced ? <GardenMeshes /> : null;
}

/** What is mounted (snapshot().gardenMeshes; browser suites: no mesh before the first S2C.garden, the budget). */
const live: { set: GardenMeshSet | null; group: Group | null; mountedAt: number | null; hidden: boolean; inst: PlantInstances | null; plantScale: number } = {
  set: null,
  group: null,
  mountedAt: null,
  inst: null,
  plantScale: 1,
  // Test tooling: a page that sets window.__ELSEWHERE_GARDEN_HIDDEN__ before load draws the garden hidden until
  // gardenHide(false) (the perf check: programs / calls of one view without and then with the garden).
  hidden: typeof window !== 'undefined' && (window as unknown as { __ELSEWHERE_GARDEN_HIDDEN__?: boolean }).__ELSEWHERE_GARDEN_HIDDEN__ === true,
};
registerDebugSection('gardenMeshes', () => {
  const list = live.set ? [live.set.base, live.set.leaves, live.set.buds, live.set.heads].filter((m): m is InstancedMesh => !!m) : [];
  const shown = list.filter((m) => m.visible && m.count > 0);
  return {
    mounted: !!live.set,
    mountedAt: live.mountedAt,
    meshes: list.length,
    drawn: live.hidden ? 0 : shown.length,
    instances: shown.reduce((n, m) => n + m.count, 0),
    triangles: Math.round(shown.reduce((n, m) => n + triangles(m.geometry) * m.count, 0)),
    sameMaterial: list.every((m) => m.material === barkMaterial),
    castShadow: list.some((m) => m.castShadow),
    hidden: live.hidden,
    // Brief GT: the plants' scale on this tier, each planted plot's bounds above its soil, and the drawn beds.
    plantScale: live.plantScale,
    plots: live.set && live.inst ? plotBounds(live.inst, { leaves: live.set.leaves.geometry, bud: live.set.buds.geometry, head: live.set.heads.geometry }) : [],
    beds: DRAWN_BEDS,
  };
});
/** Test tooling (perf: the same view with and without the garden). */
registerDebugQuery('gardenHide', (hide: boolean) => {
  live.hidden = !!hide;
  if (live.group) live.group.visible = !live.hidden;
  return live.hidden;
});

function GardenMeshes() {
  const plots = useGardenStore((s) => s.plots);
  const tier = useCurrentTier();
  const meshes = useMemo(buildGardenMeshes, []);
  const group = useRef<Group>(null);
  useEffect(() => {
    live.inst = updateGardenMeshes(meshes, plots, tier);
    live.plantScale = plantScaleFor(tier);
  }, [plots, meshes, tier]);
  useEffect(() => {
    live.set = meshes;
    live.group = group.current;
    live.mountedAt = performance.now();
    if (group.current) group.current.visible = !live.hidden;
    return () => {
      live.set = null;
      live.group = null;
      live.inst = null;
    };
  }, [meshes]);
  useEffect(
    () => () => {
      for (const m of [meshes.base, meshes.leaves, meshes.buds, meshes.heads]) {
        if (!m) continue;
        m.geometry.dispose();
        m.dispose();
      }
    },
    [meshes],
  );
  return (
    <group name="garden" ref={group}>
      {meshes.base ? <primitive object={meshes.base} /> : null}
      <primitive object={meshes.leaves} />
      <primitive object={meshes.buds} />
      <primitive object={meshes.heads} />
    </group>
  );
}
