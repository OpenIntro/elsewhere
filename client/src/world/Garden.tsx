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
 */
import { useEffect, useMemo, useRef } from 'react';
import { Color, InstancedMesh, Matrix4, Quaternion, Vector3, type BufferGeometry, type Group } from 'three';
import { STATIONS, groundHeight, type GardenFlowerKind, type GardenPlotView, type Vec2 } from '@elsewhere/shared';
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
const BED = 0.74;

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
  for (const p of PLOTS) {
    const y = groundHeight(p.position.x, p.position.z);
    B.at(T(p.position.x, y, p.position.z, p.yaw), () => {
      B.add('s', box(BED + 0.08, BED_TOP, BED + 0.08), '#8a6a4c', T(0, BED_TOP / 2 - 0.02, 0));
      B.add('s', box(BED, 0.02, BED), '#5a3f2c', T(0, BED_TOP, 0), { ao: false });
    });
  }
  return B.build().get('s') ?? null;
}

/** Plant templates (local; origin at the plant's foot): leaves, a bud / seed mound, an open head. */
export function plantTemplates(): { leaves: BufferGeometry; bud: BufferGeometry; head: BufferGeometry } {
  const L = new GeoBuilder(7);
  L.add('g', cyl(0.012, 0.016, 0.3, 5, true), '#5d8a3e', T(0, 0.15, 0), { ao: false, jitter: 0 });
  L.add('g', cone(0.035, 0.24, 4), '#6d9c48', T(0.03, 0.1, 0, 0, 0, -0.5), { ao: false, jitter: 0 });
  L.add('g', cone(0.035, 0.2, 4), '#6d9c48', T(-0.03, 0.09, 0.01, 1.3, 0, 0.5), { ao: false, jitter: 0 });
  const U = new GeoBuilder(8);
  U.add('g', ico(0.04, 0), '#ffffff', T(0, 0.31, 0, 0, 0, 0, 1, 1.4, 1), { ao: false, jitter: 0 });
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
}
export interface PlantInstances {
  leaves: PlantInstance[];
  buds: PlantInstance[];
  heads: PlantInstance[];
}

const SEED_COLOR = new Color('#6b4b33');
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

/** The instances for what the plots hold (pure; unit tested). */
export function plantInstances(plots: readonly Pick<GardenPlotView, 'id' | 'stage' | 'kind'>[]): PlantInstances {
  const out: PlantInstances = { leaves: [], buds: [], heads: [] };
  for (const v of plots) {
    if (!v.stage || !v.kind) continue;
    const spot = PLOTS.find((p) => p.id === v.id);
    if (!spot) continue;
    const y = groundHeight(spot.position.x, spot.position.z) + BED_TOP;
    const cs = Math.cos(spot.yaw);
    const sn = Math.sin(spot.yaw);
    CLUMP.forEach(([lx, lz], k) => {
      const x = spot.position.x + lx * cs + lz * sn;
      const z = spot.position.z - lx * sn + lz * cs;
      const turn = spot.yaw + k * 2.1;
      _q.setFromAxisAngle(_up, turn);
      const size = PLANT_SCALE * KIND_SCALE[v.kind!] * (0.92 + 0.08 * k);
      const at = (s: number, sy = s) => new Matrix4().compose(new Vector3(x, y, z), _q, new Vector3(s, sy, s));
      if (v.stage === 'seed') {
        // A little mound of fresh earth.
        out.buds.push({ m: new Matrix4().compose(new Vector3(x, y - 0.145, z), _q, new Vector3(1.4, 0.5, 1.4)), c: SEED_COLOR.clone() });
        return;
      }
      if (v.stage === 'sprout') {
        out.leaves.push({ m: at(size * 0.45), c: LEAF.clone() });
        return;
      }
      out.leaves.push({ m: at(size), c: LEAF.clone() });
      if (v.stage === 'bud') out.buds.push({ m: at(size), c: BUD_GREEN.clone().lerp(new Color(HEAD_COLOR[v.kind!]), 0.35) });
      else {
        const h = HEAD_SCALE[v.kind!];
        out.heads.push({ m: new Matrix4().compose(new Vector3(x, y, z), _q, new Vector3(size * h, size, size * h)), c: new Color(HEAD_COLOR[v.kind!]) });
      }
    });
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

/** Show what the plots hold. */
export function updateGardenMeshes(meshes: GardenMeshSet, plots: readonly Pick<GardenPlotView, 'id' | 'stage' | 'kind'>[]): void {
  const inst = plantInstances(plots);
  fill(meshes.leaves, inst.leaves);
  fill(meshes.buds, inst.buds);
  fill(meshes.heads, inst.heads);
}

/** Mounted from World.tsx; draws nothing until the first S2C.garden. */
export function Garden() {
  const synced = useGardenStore((s) => s.synced);
  return synced ? <GardenMeshes /> : null;
}

/** What is mounted (snapshot().gardenMeshes; browser suites: no mesh before the first S2C.garden, the budget). */
const live: { set: GardenMeshSet | null; group: Group | null; mountedAt: number | null; hidden: boolean } = {
  set: null,
  group: null,
  mountedAt: null,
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
  const meshes = useMemo(buildGardenMeshes, []);
  const group = useRef<Group>(null);
  useEffect(() => updateGardenMeshes(meshes, plots), [plots, meshes]);
  useEffect(() => {
    live.set = meshes;
    live.group = group.current;
    live.mountedAt = performance.now();
    if (group.current) group.current.visible = !live.hidden;
    return () => {
      live.set = null;
      live.group = null;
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
