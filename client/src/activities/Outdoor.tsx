/**
 * What the building activities change OUTSIDE:
 *  - finished Workshop projects (permanent, persisted, the same for everyone):
 *    lanterns strung across the Town Square, a weather vane on the General
 *    Store, bunting along the dock, window boxes on the Town Hall, a fire
 *    ring with lantern posts on the waterfront, lanterns on the Mossy Bridge
 *    (their lanterns and the fire are lit by lightsShouldBeOn);
 *  - homes: chimney smoke and a warm window glow at night while the hearth
 *    inside burns (lit by a real player, burns down by itself);
 *  - public buildings: an OPEN / CLOSED sign by the door (shared clock).
 */
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { AdditiveBlending, CanvasTexture, Color, DoubleSide, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace, Vector3, type BufferGeometry, type Group } from 'three';
import { ACTIVITY_KEYS, DECKS, OPENING_HOURS, getBuilding, getInteractable, groundHeight, terrainHeight, type Vec2 } from '@elsewhere/shared';
import { serverNow, useGameStore } from '../state/gameStore.js';
import { anchors, mix, onFace, P, shade } from '../world/arch/kit.js';
import { makeBillboards } from '../world/billboard.js';
import { slotFade } from '../world/cutawayRuntime.js';
import { env } from '../world/env.js';
import { box, cone, cyl, GeoBuilder, ico, rbox, sphere, T, torus } from '../world/geom.js';
import { additiveMaterial, blobTexture, solidMaterial, staticPlantMaterial } from '../world/materials.js';
import { projectData, useActivity } from './model.js';

const _m = new Matrix4();
const _c = new Color();

/** Which finished projects are drawn right now (debug snapshot / e2e). */
export const outdoorRendered = new Set<string>();

function buildingMatrix(id: string): Matrix4 {
  const b = getBuilding(id);
  return T(b.position.x, terrainHeight(b.position.x, b.position.z), b.position.z, b.yaw);
}

/** Sagging string between two points: n+1 points. */
function catenary(a: Vector3, b: Vector3, sag: number, n: number): Vector3[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    return new Vector3().lerpVectors(a, b, t).add(new Vector3(0, -sag * 4 * t * (1 - t), 0));
  });
}
function stringAlong(B: GeoBuilder, pts: Vector3[], r: number, color: string): void {
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1]!;
    const q = pts[i]!;
    const d = q.clone().sub(p);
    const len = d.length();
    const mid = p.clone().add(q).multiplyScalar(0.5);
    const m = new Matrix4().lookAt(p, q, new Vector3(0, 1, 0));
    m.multiply(new Matrix4().makeRotationX(Math.PI / 2));
    m.setPosition(mid);
    B.add('solid', cyl(r, r, len, 4), color, m, { ao: false });
  }
}

// ---------------------------------------------------------------------------
// Finished projects
// ---------------------------------------------------------------------------

function SquareLanterns() {
  const { geo, bulbs, bulbMat } = useMemo(() => {
    const lights = ['light_square_1', 'light_square_2', 'light_square_3', 'light_square_4', 'light_square_5'].map((id) => getInteractable(id)!.position);
    const centre = { x: 0, z: 2 };
    const ring = [...lights].sort((a, b) => Math.atan2(a.z - centre.z, a.x - centre.x) - Math.atan2(b.z - centre.z, b.x - centre.x));
    const top = (p: Vec2) => new Vector3(p.x, groundHeight(p.x, p.z) + 3.05, p.z);
    const B = new GeoBuilder(21);
    const spots: Vector3[] = [];
    // each lamp post → the next one round the square, and each lamp post → the fountain's crown
    const crown = new Vector3(centre.x, groundHeight(centre.x, centre.z) + 4.4, centre.z);
    for (let i = 0; i < ring.length; i++) {
      const a = top(ring[i]!);
      const b = top(ring[(i + 1) % ring.length]!);
      const pts = catenary(a, b, 0.9, 14);
      stringAlong(B, pts, 0.012, '#3e3b3a');
      for (let k = 2; k < pts.length - 1; k += 2) spots.push(pts[k]!.clone());
      const spoke = catenary(a, crown, 0.5, 10);
      stringAlong(B, spoke, 0.012, '#3e3b3a');
      for (let k = 3; k < spoke.length - 1; k += 3) spots.push(spoke[k]!.clone());
    }
    B.add('solid', cyl(0.05, 0.05, 0.25, 8), '#3e3b3a', T(crown.x, crown.y + 0.1, crown.z), { ao: false });
    for (const s of spots) {
      B.add('solid', cyl(0.006, 0.006, 0.12, 4), '#3e3b3a', T(s.x, s.y - 0.06, s.z), { ao: false });
      B.add('solid', cyl(0.07, 0.07, 0.03, 8), '#5a3f30', T(s.x, s.y - 0.12, s.z), { ao: false });
      B.add('solid', cyl(0.06, 0.06, 0.03, 8), '#5a3f30', T(s.x, s.y - 0.33, s.z), { ao: false });
    }
    const bulbMat = new MeshBasicMaterial({ color: '#f0c48a', toneMapped: false });
    return { geo: B.build().get('solid')!, bulbs: makeBulbs(spots.map((s) => new Vector3(s.x, s.y - 0.225, s.z)), bulbMat), bulbMat };
  }, []);
  useFrame(() => {
    // Paper lanterns: warm by night, pale paper by day.
    _c.set('#e9cfa6').lerp(new Color('#ffc480'), env.glow).multiplyScalar(1 + env.glow * 1.4 * (0.95 + 0.05 * Math.sin(env.time * 3)));
    bulbMat.color.copy(_c);
  });
  useEffect(() => {
    outdoorRendered.add('square_lanterns');
    return () => void outdoorRendered.delete('square_lanterns');
  }, []);
  return (
    <group name="project-square-lanterns">
      <mesh geometry={geo} material={solidMaterial} castShadow />
      <primitive object={bulbs} />
    </group>
  );
}

function makeBulbs(points: Vector3[], mat: MeshBasicMaterial): InstancedMesh {
  const m = new InstancedMesh(rbox(0.13, 0.2, 0.13, 0.05), mat, Math.max(1, points.length));
  points.forEach((p, i) => m.setMatrixAt(i, _m.makeTranslation(p.x, p.y, p.z)));
  m.instanceMatrix.needsUpdate = true;
  return m;
}

function StoreVane() {
  const spin = useRef<Group>(null);
  const { base, arrow, matrix } = useMemo(() => {
    const b = getBuilding('general_store');
    const matrix = buildingMatrix('general_store').multiply(T(0, b.height + 1.85, -b.depth * 0.18));
    const B = new GeoBuilder(4);
    B.add('solid', cyl(0.035, 0.05, 1.1, 8), '#4a3a30', T(0, 0.55, 0));
    for (const [x, z, r] of [[0.32, 0, 0], [-0.32, 0, 0], [0, 0.32, Math.PI / 2], [0, -0.32, Math.PI / 2]] as const) B.add('solid', rbox(0.06, 0.06, 0.02, 0.01), '#a2512f', T(x, 0.85, z, r), { ao: false });
    B.add('solid', rbox(0.66, 0.02, 0.02, 0.01), '#4a3a30', T(0, 0.85, 0), { ao: false });
    B.add('solid', rbox(0.02, 0.02, 0.66, 0.01), '#4a3a30', T(0, 0.85, 0), { ao: false });
    const A = new GeoBuilder(5);
    A.add('solid', rbox(0.9, 0.04, 0.04, 0.01), '#b57a4a', T(0, 0, 0));
    A.add('solid', cone(0.09, 0.22, 4), '#b57a4a', T(0.52, 0, 0, 0, 0, -Math.PI / 2));
    A.add('solid', rbox(0.02, 0.26, 0.3, 0.01), '#b57a4a', T(-0.42, 0.04, 0, Math.PI / 2));
    A.add('solid', sphere(0.06, 8, 6), '#c9a23f', T(0, 0.05, 0));
    // a little copper cockerel on top
    A.add('solid', sphere(0.09, 10, 8), '#b57a4a', T(0, 0.2, 0, 0, 0, 0, 1.3, 1, 0.5));
    A.add('solid', cone(0.06, 0.14, 4), '#b57a4a', T(-0.16, 0.3, 0, 0, 0, 0.9));
    return { base: B.build().get('solid')!, arrow: A.build().get('solid')!, matrix };
  }, []);
  const root = useRef<Group>(null);
  useEffect(() => {
    if (root.current) matrix.decompose(root.current.position, root.current.quaternion, root.current.scale);
    outdoorRendered.add('store_vane');
    return () => void outdoorRendered.delete('store_vane');
  }, [matrix]);
  useFrame(() => {
    if (spin.current) spin.current.rotation.y = 0.6 + Math.sin(env.time * 0.11) * 0.9 + Math.sin(env.time * 0.53) * 0.12;
  });
  return (
    <group ref={root} name="project-store-vane">
      <mesh geometry={base} material={solidMaterial} castShadow />
      <group ref={spin} position={[0, 1.12, 0]}>
        <mesh geometry={arrow} material={solidMaterial} castShadow />
      </group>
    </group>
  );
}

function DockBunting() {
  const group = useRef<Group>(null);
  const { line, flags } = useMemo(() => {
    const ids = ['lantern_dock_1', 'lantern_dock_2', 'lantern_dock_3'];
    const tops = ids.map((id) => {
      const p = getInteractable(id)!.position;
      return new Vector3(p.x, groundHeight(p.x, p.z) + 2.05, p.z);
    });
    const B = new GeoBuilder(8);
    const F = new GeoBuilder(9);
    const cols = ['#c46f4f', '#d1a23f', '#4f7f7a', '#efe4cf', '#7a4e64', '#9fae8c'];
    let k = 0;
    for (let i = 0; i < tops.length - 1; i++) {
      const pts = catenary(tops[i]!, tops[i + 1]!, 0.45, 16);
      stringAlong(B, pts, 0.01, '#efe4cf');
      for (let j = 1; j < pts.length - 1; j++) {
        const p = pts[j]!;
        const d = pts[j + 1]!.clone().sub(pts[j - 1]!);
        const yaw = Math.atan2(d.x, d.z) + Math.PI / 2;
        F.add('solid', cone(0.11, 0.24, 3), cols[k++ % cols.length]!, T(p.x, p.y - 0.13, p.z, yaw, 0, Math.PI).multiply(T(0, 0, 0, 0, 0, 0, 1, 1, 0.12)), { ao: false });
      }
    }
    return { line: B.build().get('solid')!, flags: F.build().get('solid')! };
  }, []);
  useEffect(() => {
    outdoorRendered.add('dock_bunting');
    return () => void outdoorRendered.delete('dock_bunting');
  }, []);
  useFrame(() => {
    if (group.current) group.current.position.y = Math.sin(env.time * 1.3) * 0.015;
  });
  return (
    <group name="project-dock-bunting">
      <mesh geometry={line} material={solidMaterial} />
      <group ref={group}>
        <mesh geometry={flags} material={solidMaterial} castShadow />
      </group>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Projects 4-6: window boxes on the Town Hall, a fire ring on the waterfront,
// lanterns on the Mossy Bridge. No colliders: everything sits on a facade,
// the shore sand in front of the east shore bench (off every path and walk
// line, in view from the Waterfront) or the bridge rails, where building is
// refused; nothing
// seat-shaped and nothing knee-high in the walking line (the planters hang).
// The same numbers are frozen in shared/test/workshopProjects.test.ts, which
// checks each footprint against buildableAt and the interactables.
// ---------------------------------------------------------------------------

export const PROJECT_SITES = {
  /** Under the two front windows of the Town Hall (walk-in hall: `win(… 'front', u, y0 + 0.9 …)`). */
  hallWindowBoxes: { buildingId: 'town_hall', u: [-5.6, -4.3] as const, width: 1.12, sill: 0.9 },
  /**
   * On the shore sand east of the dock, in front of the east shore bench (inside its kept-clear margin)
   * with the sea beyond: in view from the Waterfront at the default camera (cycle 5; it used to stand
   * behind the Boathouse, hidden by it), off every path and off every straight walk between doors,
   * spawns and things to use. The two posts flank it, one each side on screen. All checked in the
   * shared test (shared/test/workshopProjects.test.ts, a frozen copy of these numbers).
   */
  fireRing: {
    centre: { x: 19.1, z: 47.35 },
    /** Outer radius of the stones (the sand apron reaches 0.06 m further). */
    radius: 0.62,
    posts: [
      { x: 20.59, z: 47.55 },
      { x: 17.99, z: 47.81 },
    ] as const,
  },
  /** On top of the inner rail posts (k = 1..3 of 0..4) on both sides of the Mossy Bridge. */
  bridgeLanterns: { deckId: 'deck_mossy_bridge', posts: [1, 2, 3] as const },
} as const;

const LANTERN_OFF = new Color('#d8cfb8');
const LANTERN_ON = new Color('#ffc27a');

/** Smoothed 0..1 "lamps on" level (follows lightsShouldBeOn via env.lightsOn). */
function useLampLevel() {
  const lv = useRef(env.lightsOn ? 1 : 0);
  return (dt: number) => {
    lv.current += ((env.lightsOn ? 1 : 0) - lv.current) * Math.min(1, dt * 1.5);
    return lv.current;
  };
}

/** Lantern panes (instanced), halos and warm pools on the ground, lit at night. */
function LanternGlows({ name, points, pools, pane = [0.13, 0.2, 0.13], poolStrength = 0.4 }: { name: string; points: Vector3[]; pools: { p: Vector3; r: number }[]; pane?: [number, number, number]; poolStrength?: number }) {
  const { bulbs, mat, halos, poolMesh } = useMemo(() => {
    const mat = new MeshBasicMaterial({ color: LANTERN_OFF, toneMapped: false });
    const bulbs = new InstancedMesh(rbox(pane[0], pane[1], pane[2], 0.03), mat, Math.max(1, points.length));
    points.forEach((p, i) => bulbs.setMatrixAt(i, _m.makeTranslation(p.x, p.y, p.z)));
    bulbs.instanceMatrix.needsUpdate = true;
    const halos = makeBillboards(Math.max(1, points.length), 'glow', true, false);
    points.forEach((p, i) => halos.setMatrixAt(i, _m.makeScale(1.9, 1.9, 1.9).setPosition(p)));
    halos.instanceMatrix.needsUpdate = true;
    const poolMat = new MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false, blending: AdditiveBlending, toneMapped: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 });
    const g = new PlaneGeometry(1, 1);
    g.rotateX(-Math.PI / 2);
    const poolMesh = new InstancedMesh(g, poolMat, Math.max(1, pools.length));
    pools.forEach((q, i) => poolMesh.setMatrixAt(i, _m.makeScale(q.r, 1, q.r).setPosition(q.p.x, q.p.y, q.p.z)));
    poolMesh.instanceMatrix.needsUpdate = true;
    poolMesh.renderOrder = 3;
    return { bulbs, mat, halos, poolMesh };
  }, []);
  const level = useLampLevel();
  useFrame((_, dt) => {
    const lv = level(dt);
    const t = env.time;
    mat.color.copy(LANTERN_OFF).lerp(LANTERN_ON, lv).multiplyScalar(1 + lv * 1.5);
    const glow = 0.25 + 0.75 * env.glow;
    points.forEach((_, i) => {
      const flick = 0.92 + 0.08 * Math.sin(t * 6.3 + i * 1.9) * Math.sin(t * 2.7 + i);
      halos.setColorAt(i, _c.copy(LANTERN_ON).multiplyScalar(lv * glow * 0.85 * flick));
    });
    if (halos.instanceColor) halos.instanceColor.needsUpdate = true;
    pools.forEach((_, i) => poolMesh.setColorAt(i, _c.setRGB(1, 0.58, 0.28).multiplyScalar(lv * env.glow * poolStrength)));
    if (poolMesh.instanceColor) poolMesh.instanceColor.needsUpdate = true;
  });
  return (
    <group name={name}>
      <primitive object={bulbs} />
      <primitive object={halos} />
      <primitive object={poolMesh} />
    </group>
  );
}

/** A small iron lantern cage around a pane centred at the origin (pane drawn by LanternGlows). */
function lanternCage(B: GeoBuilder, scale = 1): void {
  const s = scale;
  B.add('solid', rbox(0.2 * s, 0.035 * s, 0.2 * s, 0.01), P.iron, T(0, -0.12 * s, 0), { ao: false });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.add('solid', box(0.022 * s, 0.24 * s, 0.022 * s), P.iron, T(sx * 0.082 * s, 0, sz * 0.082 * s), { ao: false });
  B.add('solid', cone(0.165 * s, 0.13 * s, 4), P.iron, T(0, 0.185 * s, 0, Math.PI / 4), { ao: false });
  B.add('solid', rbox(0.19 * s, 0.03 * s, 0.19 * s, 0.01), shade(P.iron, 1.2), T(0, 0.125 * s, 0), { ao: false });
  B.add('solid', torus(0.035 * s, 0.01 * s, 4, 8), P.iron, T(0, 0.28 * s, 0), { ao: false });
}

/** Leafy mound + flowers + trailing strands (window boxes and hanging baskets). */
function planting(B: GeoBuilder, w: number, d: number, palette: readonly string[], trail: number, trailLen: number, front: number): void {
  const n = Math.max(3, Math.round(w * 6));
  for (let i = 0; i < n; i++) {
    const x = -w / 2 + ((i + 0.5) / n) * w;
    const z = (B.random() - 0.5) * d * 0.5;
    B.add('plant', sphere(0.075 + B.random() * 0.035, 7, 5), mix(P.leaf, P.leafLight, B.random() * 0.6), T(x, 0.02 + B.random() * 0.03, z, 0, 0, 0, 1, 0.8, 1), { ao: false });
  }
  const f = Math.round(w * 13);
  for (let i = 0; i < f; i++) {
    const x = -w / 2 + 0.04 + B.random() * (w - 0.08);
    const z = (B.random() - 0.5) * d * 0.7;
    B.add('solid', sphere(0.04 + B.random() * 0.015, 6, 4), palette[i % palette.length]!, T(x, 0.08 + B.random() * 0.06, z), { ao: false, jitter: 0.08 });
  }
  // a few spires (lavender / snapdragon) for height
  for (let i = 0; i < Math.round(w * 3); i++) {
    const x = -w / 2 + 0.08 + B.random() * (w - 0.16);
    const h = 0.16 + B.random() * 0.08;
    B.add('plant', cyl(0.008, 0.01, h, 3), '#6f8f4d', T(x, 0.05 + h / 2, (B.random() - 0.5) * d * 0.3), { ao: false });
    B.add('solid', cone(0.03, 0.1, 5), '#9d84c8', T(x, 0.05 + h + 0.02, 0), { ao: false, jitter: 0.1 });
  }
  // trailing ivy / lobelia over the front edge
  for (let k = 0; k < trail; k++) {
    let x = -w / 2 + ((k + 0.5) / trail) * w;
    const len = trailLen * (0.6 + B.random() * 0.4);
    const leaves = Math.max(3, Math.round(len / 0.07));
    for (let j = 0; j < leaves; j++) {
      x += (B.random() - 0.5) * 0.04;
      const y = -0.02 - (j / leaves) * len;
      B.add('plant', sphere(0.038, 5, 4), j % 3 === 2 ? '#7c9bd8' : mix('#57773f', P.leafLight, B.random() * 0.5), T(x, y, front + 0.02 + Math.sin(j * 0.9) * 0.015, 0, 0, 0, 1, 0.75, 0.6), { ao: false });
    }
  }
}

export function hallWindowBoxesGeometry(): Map<string, BufferGeometry> {
  const site = PROJECT_SITES.hallWindowBoxes;
  const b = getBuilding(site.buildingId);
  const B = new GeoBuilder(41);
  const body = '#6a5a6e';
  for (const u of site.u) {
    B.at(buildingMatrix(site.buildingId).multiply(onFace('front', b.width, b.depth, u, b.floorLift + site.sill)), () => {
      const w = site.width;
      // two wrought brackets under the box
      for (const sx of [-1, 1]) {
        B.add('solid', rbox(0.05, 0.05, 0.3, 0.015), P.iron, T(sx * (w / 2 - 0.16), -0.43, 0.17), { ao: false });
        B.add('solid', rbox(0.04, 0.34, 0.04, 0.012), P.iron, T(sx * (w / 2 - 0.16), -0.5, 0.21, 0, 0.72), { ao: false });
        B.add('solid', torus(0.05, 0.012, 4, 10), P.iron, T(sx * (w / 2 - 0.16), -0.52, 0.06, Math.PI / 2), { ao: false });
      }
      // the box: painted boards, a lighter rim, a raised panel on the front
      B.add('solid', rbox(w, 0.26, 0.3, 0.035), body, T(0, -0.27, 0.27), { grad: 0.25 });
      B.add('solid', rbox(w + 0.06, 0.045, 0.34, 0.015), mix(body, '#efe7d6', 0.45), T(0, -0.14, 0.27));
      B.add('solid', rbox(w - 0.2, 0.13, 0.02, 0.01), shade(body, 1.18), T(0, -0.28, 0.425));
      for (const sx of [-1, 1]) B.add('solid', sphere(0.022, 6, 4), P.brass, T(sx * (w / 2 - 0.06), -0.28, 0.43), { ao: false });
      B.add('solid', rbox(w - 0.08, 0.03, 0.24, 0.01), P.soil, T(0, -0.13, 0.27), { ao: false });
      B.at(T(0, -0.12, 0.27), () => planting(B, w - 0.1, 0.24, ['#d2574e', '#e7a0a6', '#f4efe6', '#d2574e', '#f1d27a'], 5, 0.5, 0.13));
    });
  }
  return B.build();
}

function HallWindowBoxes() {
  const geo = useMemo(() => hallWindowBoxesGeometry(), []);
  const group = useRef<Group>(null);
  useEffect(() => {
    outdoorRendered.add('hall_windowboxes');
    return () => void outdoorRendered.delete('hall_windowboxes');
  }, []);
  useFrame(() => {
    // the front wall fades in the cutaway: the boxes go with it (like the open sign)
    if (group.current) group.current.visible = slotFade(PROJECT_SITES.hallWindowBoxes.buildingId, 'front') < 0.5;
  });
  return (
    <group ref={group} name="project-hall-windowboxes">
      <mesh geometry={geo.get('solid')} material={solidMaterial} castShadow receiveShadow />
      {geo.get('plant') ? <mesh geometry={geo.get('plant')} material={staticPlantMaterial} castShadow /> : null}
    </group>
  );
}

/** Where each fire-ring post hangs its lantern (towards the ring) and its basket (away). */
function fireRingArms() {
  const s = PROJECT_SITES.fireRing;
  return s.posts.map((p) => {
    const dx = s.centre.x - p.x;
    const dz = s.centre.z - p.z;
    const l = Math.hypot(dx, dz);
    const yaw = Math.atan2(dx, dz);
    return { p, yaw, lantern: { x: p.x + (dx / l) * 0.5, z: p.z + (dz / l) * 0.5 }, basket: { x: p.x - (dx / l) * 0.38, z: p.z - (dz / l) * 0.38 } };
  });
}
const POST_H = 2.45;

export function fireRingGeometry(): Map<string, BufferGeometry> {
  const s = PROJECT_SITES.fireRing;
  const B = new GeoBuilder(43);
  const c = s.centre;
  const gy = groundHeight(c.x, c.z);
  // On a gently sloping shore the sand apron is a low packed pad reaching down to the lowest ground under it,
  // so the stones (which sit on it) never float on the downhill side.
  let drop = 0;
  for (let a = 0; a < 24; a++) drop = Math.max(drop, gy - groundHeight(c.x + Math.sin((a / 24) * Math.PI * 2) * (s.radius + 0.06), c.z + Math.cos((a / 24) * Math.PI * 2) * (s.radius + 0.06)));
  const padH = 0.03 + drop;
  B.at(T(c.x, gy, c.z), () => {
    // a shallow hearth of packed ash and sand, then a ring of dressed stones
    B.add('solid', cyl(s.radius - 0.12, s.radius - 0.08, 0.05, 18), '#4b4440', T(0, 0.0, 0), { ao: false });
    B.add('solid', cyl(s.radius + 0.03, s.radius + 0.06, padH, 20), '#c9b998', T(0, 0.01 - padH / 2, 0), { ao: false });
    const n = 10;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + B.random() * 0.08;
      const r = s.radius - 0.13;
      const tone = mix(P.stoneMid, P.stoneDark, B.random() * 0.7);
      B.add('solid', rbox(0.26 + B.random() * 0.05, 0.15 + B.random() * 0.05, 0.2, 0.07, 1), tone, T(Math.sin(a) * r, 0.07, Math.cos(a) * r, a, (B.random() - 0.5) * 0.12, (B.random() - 0.5) * 0.1), { jitter: 0.06 });
    }
    // charred logs in a teepee + two laid across, embers at the foot
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.3;
      B.add('solid', cyl(0.03, 0.045, 0.42, 6), i % 2 ? '#6b4a35' : '#5a3d2c', T(Math.sin(a) * 0.2, 0.17, Math.cos(a) * 0.2, a, -0.62), { ao: false });
      B.add('solid', cyl(0.031, 0.031, 0.07, 6), '#2a2220', T(Math.sin(a) * 0.08, 0.34, Math.cos(a) * 0.08, a, -0.62), { ao: false });
    }
    for (const a of [0.5, 2.1]) B.add('solid', cyl(0.05, 0.055, 0.64, 7), '#6f5240', T(0, 0.06, 0, a, 0, Math.PI / 2), { ao: false });
    for (let i = 0; i < 9; i++) {
      const a = B.random() * Math.PI * 2;
      const r = 0.1 + B.random() * 0.3;
      B.add('solid', ico(0.035 + B.random() * 0.02, 0), '#2e2724', T(Math.sin(a) * r, 0.04, Math.cos(a) * r), { ao: false });
    }
  });
  for (const arm of fireRingArms()) {
    const py = groundHeight(arm.p.x, arm.p.z);
    B.at(T(arm.p.x, py, arm.p.z, arm.yaw), () => {
      // stone footing, a turned post, a crossarm: lantern towards the fire, basket away from it
      B.add('solid', rbox(0.32, 0.14, 0.32, 0.05), P.stoneMid, T(0, 0.05, 0));
      B.add('solid', cyl(0.06, 0.075, POST_H, 8), '#5e4636', T(0, POST_H / 2 + 0.1, 0), { grad: 0.2 });
      for (const y of [0.55, POST_H - 0.25]) B.add('solid', cyl(0.08, 0.08, 0.06, 8), shade('#5e4636', 0.8), T(0, y, 0), { ao: false });
      B.add('solid', sphere(0.08, 8, 5), '#5e4636', T(0, POST_H + 0.13, 0), { ao: false });
      B.add('solid', rbox(0.06, 0.06, 1.05, 0.02), '#5e4636', T(0, POST_H - 0.1, 0.06), { ao: false });
      for (const sz of [1, -1]) B.add('solid', rbox(0.04, 0.04, 0.36, 0.01), '#5e4636', T(0, POST_H - 0.25, sz * 0.15, 0, sz * 0.75), { ao: false });
      // lantern: chain + cage
      B.add('solid', cyl(0.008, 0.008, 0.16, 3), P.iron, T(0, POST_H - 0.21, 0.5), { ao: false });
      B.at(T(0, POST_H - 0.5, 0.5), () => lanternCage(B, 1));
      // hanging basket: three chains, moss-lined bowl, planting spilling over
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2;
        B.add('solid', cyl(0.006, 0.006, 0.34, 3), P.iron, T(Math.sin(a) * 0.07, POST_H - 0.3, -0.38 + Math.cos(a) * 0.07, 0, Math.cos(a) * 0.35, -Math.sin(a) * 0.35), { ao: false });
      }
      B.add('solid', sphere(0.17, 10, 5), '#6b5a3c', T(0, POST_H - 0.55, -0.38, 0, 0, 0, 1, 0.62, 1), { ao: false });
      B.add('solid', torus(0.165, 0.018, 4, 14), P.iron, T(0, POST_H - 0.5, -0.38, 0, Math.PI / 2), { ao: false });
      B.at(T(0, POST_H - 0.52, -0.38), () => planting(B, 0.3, 0.26, ['#e98a6b', '#f4efe6', '#f1d27a'], 3, 0.32, 0.14));
    });
  }
  return B.build();
}

/** Fire-ring lanterns: pane centres in world space. */
function fireRingPanes(): Vector3[] {
  return fireRingArms().map((a) => new Vector3(a.lantern.x, groundHeight(a.p.x, a.p.z) + POST_H - 0.5, a.lantern.z));
}

const FLAME_GEO = cone(0.16, 0.8, 7).translate(0, 0.4, 0);
const FLAME_SMALL_GEO = cone(0.1, 0.5, 7).translate(0, 0.25, 0);

function FireRing() {
  const geo = useMemo(() => fireRingGeometry(), []);
  const c = PROJECT_SITES.fireRing.centre;
  const gy = groundHeight(c.x, c.z);
  const panes = useMemo(() => fireRingPanes(), []);
  const flames = useRef<Mesh[]>([]);
  const { outer, inner, embers, halo, pool, smoke } = useMemo(() => {
    const smoke = makeBillboards(6, 'puff', false, true);
    return {
      outer: new MeshBasicMaterial({ color: '#f08a3a', toneMapped: false, transparent: true, opacity: 0.9 }),
      inner: new MeshBasicMaterial({ color: '#ffd27a', toneMapped: false }),
      embers: new MeshBasicMaterial({ color: '#7a2e18', toneMapped: false }),
      halo: additiveMaterial(),
      pool: additiveMaterial(),
      smoke,
    };
  }, []);
  const level = useLampLevel();
  useEffect(() => {
    outdoorRendered.add('waterfront_firering');
    return () => void outdoorRendered.delete('waterfront_firering');
  }, []);
  useFrame((_, dt) => {
    const f = level(dt);
    const t = env.time;
    flames.current.forEach((fl, i) => {
      if (!fl) return;
      const k = 0.82 + 0.18 * Math.sin(t * (6.5 + i * 2.1) + i) * Math.sin(t * (2.9 + i) + i * 2);
      fl.scale.set(f * (0.9 + 0.1 * k), Math.max(0.001, f * k * (1 - i * 0.12)), f * (0.9 + 0.1 * k));
      fl.visible = f > 0.02;
    });
    const flick = 0.85 + 0.15 * Math.sin(t * 9.1) * Math.sin(t * 4.7);
    halo.color.setRGB(1, 0.55, 0.22).multiplyScalar(0.9 * f * flick);
    pool.color.setRGB(1, 0.45, 0.16).multiplyScalar(0.3 * f * flick * (0.3 + 0.7 * env.glow));
    // by day the fire is banked: dull embers and a thin thread of smoke
    embers.color.setRGB(0.35 + 0.5 * f, 0.12 + 0.12 * f, 0.07);
    const alpha = smoke.geometry.getAttribute('aAlpha');
    const sc = _c.copy(env.hemiSky).lerp(new Color('#e6e0d8'), 0.6).multiplyScalar(0.75 + 0.25 * (1 - env.night));
    for (let i = 0; i < 6; i++) {
      const life = (t * 0.16 + i / 6) % 1;
      const sz = 0.25 + life * 0.9;
      _m.makeScale(sz, sz, sz).setPosition(c.x + life * life * 0.9 + Math.sin(t * 0.6 + i) * 0.08 * life, gy + 0.5 + life * 2.6, c.z - life * life * 0.3);
      smoke.setMatrixAt(i, _m);
      smoke.setColorAt(i, sc);
      alpha.setX(i, Math.sin(Math.min(1, life * 1.4) * Math.PI) * (0.14 + 0.16 * f));
    }
    smoke.instanceMatrix.needsUpdate = true;
    if (smoke.instanceColor) smoke.instanceColor.needsUpdate = true;
    alpha.needsUpdate = true;
  });
  return (
    <group name="project-waterfront-firering">
      <mesh geometry={geo.get('solid')} material={solidMaterial} castShadow receiveShadow />
      {geo.get('plant') ? <mesh geometry={geo.get('plant')} material={staticPlantMaterial} castShadow /> : null}
      <group name="firering-fire" position={[c.x, gy, c.z]}>
        {[0, 1, 2, 3].map((i) => (
          <mesh key={i} ref={(r) => void (r && (flames.current[i] = r))} geometry={i >= 2 ? FLAME_SMALL_GEO : FLAME_GEO} material={i === 1 ? inner : outer} position={[i === 0 ? 0 : Math.sin(i * 2.1) * 0.1, 0.08, i === 0 ? 0 : Math.cos(i * 2.1) * 0.1]} rotation={[0, i, 0]} />
        ))}
        <mesh geometry={EMBER_GEO} material={embers} position={[0, 0.06, 0]} />
        <mesh geometry={HALO_GEO} material={halo} position={[0, 0.55, 0]} renderOrder={5} />
        <mesh geometry={POOL_GEO} material={pool} position={[0, 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={4} />
      </group>
      <primitive object={smoke} />
      <LanternGlows name="firering-lanterns" points={panes} pools={panes.map((p) => ({ p: new Vector3(p.x, groundHeight(p.x, p.z) + 0.04, p.z), r: 2.2 }))} pane={[0.12, 0.19, 0.12]} poolStrength={0.22} />
    </group>
  );
}
const EMBER_GEO = cyl(0.22, 0.26, 0.05, 10);
const HALO_GEO = new PlaneGeometry(2.4, 2.4);
const POOL_GEO = new PlaneGeometry(6.5, 6.5);

function bridgeDeck() {
  const d = DECKS.find((x) => x.id === PROJECT_SITES.bridgeLanterns.deckId)!;
  const W = d.halfWidth * 2;
  const L = d.halfLength * 2;
  const m = T(d.center.x, d.y, d.center.z, d.yaw);
  // rail posts as drawn in world/arch/props.ts buildDeck: x = ±(W/2 + 0.05), z = -L/2 + k/4·L, ball at 0.9
  const posts = PROJECT_SITES.bridgeLanterns.posts.flatMap((k) => [-1, 1].map((s) => ({ s, x: s * (W / 2 + 0.05), z: -L / 2 + (k / 4) * L })));
  return { d, m, posts };
}

export function bridgeLanternsGeometry(): Map<string, BufferGeometry> {
  const { m, posts } = bridgeDeck();
  const B = new GeoBuilder(47);
  B.at(m, () => {
    for (const p of posts) {
      B.at(T(p.x, 0, p.z), () => {
        // an iron collar over the rail post's ball, a short stem, the lantern on top
        B.add('solid', cyl(0.07, 0.09, 0.08, 8), P.iron, T(0, 0.99, 0), { ao: false });
        B.add('solid', cyl(0.025, 0.03, 0.26, 6), P.iron, T(0, 1.15, 0), { ao: false });
        for (const r of [0, Math.PI / 2]) B.add('solid', torus(0.07, 0.012, 4, 8, Math.PI), P.iron, T(0, 1.08, 0, r, 0, 0), { ao: false });
        B.at(T(0, 1.42, 0), () => lanternCage(B, 1.15));
        // a moss cushion where the collar meets the old wood
        B.add('plant', sphere(0.09, 6, 4), '#6f8a4c', T(p.s * 0.03, 0.93, 0.04, 0, 0, 0, 1.3, 0.45, 1), { ao: false });
      });
    }
  });
  return B.build();
}

function BridgeLanterns() {
  const geo = useMemo(() => bridgeLanternsGeometry(), []);
  const { panes, pools } = useMemo(() => {
    const { m, posts } = bridgeDeck();
    const panes = posts.map((p) => new Vector3(p.x, 1.42, p.z).applyMatrix4(m));
    const pools = posts.map((p) => ({ p: new Vector3(p.x * 0.6, 0.02, p.z).applyMatrix4(m), r: 2.2 }));
    return { panes, pools };
  }, []);
  useEffect(() => {
    outdoorRendered.add('bridge_lanterns');
    return () => void outdoorRendered.delete('bridge_lanterns');
  }, []);
  return (
    <group name="project-bridge-lanterns">
      <mesh geometry={geo.get('solid')} material={solidMaterial} castShadow />
      {geo.get('plant') ? <mesh geometry={geo.get('plant')} material={staticPlantMaterial} /> : null}
      <LanternGlows name="bridge-lantern-panes" points={panes} pools={pools} pane={[0.15, 0.23, 0.15]} />
    </group>
  );
}

function FinishedProjects() {
  const a = useActivity(ACTIVITY_KEYS.project);
  const done = new Set(projectData(a).completed);
  return (
    <group name="finished-projects">
      {done.has('square_lanterns') ? <SquareLanterns /> : null}
      {done.has('store_vane') ? <StoreVane /> : null}
      {done.has('dock_bunting') ? <DockBunting /> : null}
      {done.has('hall_windowboxes') ? <HallWindowBoxes /> : null}
      {done.has('waterfront_firering') ? <FireRing /> : null}
      {done.has('bridge_lanterns') ? <BridgeLanterns /> : null}
    </group>
  );
}

// ---------------------------------------------------------------------------
// Homes: chimney smoke + window glow while the hearth burns
// ---------------------------------------------------------------------------

const HOME_WINDOWS: { face: 'front' | 'left' | 'right' | 'back'; u: number; y: number }[] = [
  { face: 'front', u: -2.35, y: 1.5 },
  { face: 'front', u: 2.35, y: 1.5 },
  { face: 'left', u: 0.6, y: 1.55 },
  { face: 'right', u: 0.6, y: 1.55 },
  { face: 'back', u: -1.6, y: 1.7 },
];
const HOUSES = ['house_1', 'house_2'];

function HearthsOutside() {
  const chimneys = anchors.hearthChimneys;
  const PER = 8;
  const smoke = useMemo(() => makeBillboards(Math.max(1, chimneys.length * PER), 'puff', false, true), [chimneys.length]);
  const glow = useMemo(() => makeBillboards(HOUSES.length * HOME_WINDOWS.length, 'glow', true, true), []);
  const windows = useMemo(
    () =>
      HOUSES.flatMap((h) => {
        const b = getBuilding(h);
        return HOME_WINDOWS.map((w) => ({ h, p: new Vector3().setFromMatrixPosition(buildingMatrix(h).multiply(onFace(w.face, b.width, b.depth, w.u, b.floorLift + w.y, 0.12))) }));
      }),
    [],
  );
  const lit = useRef(new Map<string, number>());
  useFrame((_, dt) => {
    const acts = useGameStore.getState().activities;
    const now = serverNow();
    for (const h of HOUSES) {
      const a = acts[ACTIVITY_KEYS.hearth(h)];
      const on = !!a?.active && a.value > now ? 1 : 0;
      const cur = lit.current.get(h) ?? on;
      lit.current.set(h, cur + (on - cur) * Math.min(1, dt * 0.7));
    }
    const t = env.time;
    const alpha = smoke.geometry.getAttribute('aAlpha');
    const smokeC = _c.copy(env.hemiSky).lerp(new Color('#ece6de'), 0.6).multiplyScalar(0.8 + 0.25 * (1 - env.night));
    chimneys.forEach((src, si) => {
      const lv = lit.current.get(src.buildingId) ?? 0;
      for (let k = 0; k < PER; k++) {
        const i = si * PER + k;
        const life = (t * 0.17 + k / PER + si * 0.41) % 1;
        const drift = life * life * 2.0;
        const s = 0.3 + life * 1.2;
        _m.makeScale(s, s, s).setPosition(src.position.x + drift * 0.8 + Math.sin(t * 0.7 + i) * 0.12 * life, src.position.y + life * 3, src.position.z - drift * 0.3);
        smoke.setMatrixAt(i, _m);
        smoke.setColorAt(i, smokeC);
        alpha.setX(i, Math.sin(Math.min(1, life * 1.4) * Math.PI) * 0.42 * lv);
      }
    });
    smoke.instanceMatrix.needsUpdate = true;
    if (smoke.instanceColor) smoke.instanceColor.needsUpdate = true;
    alpha.needsUpdate = true;
    windows.forEach((w, i) => {
      const lv = lit.current.get(w.h) ?? 0;
      const flick = 0.85 + 0.15 * Math.sin(t * 8.3 + i) * Math.sin(t * 3.9 + i * 2);
      glow.setMatrixAt(i, _m.makeScale(2.1, 2.1, 2.1).setPosition(w.p));
      glow.setColorAt(i, _c.setRGB(1, 0.55, 0.25).multiplyScalar(lv * env.glow * 1.0 * flick));
    });
    glow.instanceMatrix.needsUpdate = true;
    if (glow.instanceColor) glow.instanceColor.needsUpdate = true;
  });
  return (
    <group name="hearths-outside">
      <primitive object={smoke} />
      <primitive object={glow} />
    </group>
  );
}

// ---------------------------------------------------------------------------
// OPEN / CLOSED signs (shared clock)
// ---------------------------------------------------------------------------

function signTexture(text: string, bg: string, fg: string): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 96;
  const g = c.getContext('2d')!;
  g.fillStyle = bg;
  g.fillRect(0, 0, 256, 96);
  g.strokeStyle = fg;
  g.globalAlpha = 0.5;
  g.lineWidth = 4;
  g.strokeRect(8, 8, 240, 80);
  g.globalAlpha = 1;
  g.fillStyle = fg;
  g.font = '600 46px "Fraunces", Georgia, serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 128, 52);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

function OpenSign({ id }: { id: string }) {
  const open = useActivity(ACTIVITY_KEYS.building(id))?.active ?? false;
  const mesh = useRef<Mesh>(null);
  const { mats, geo, frame, matrix } = useMemo(() => {
    const b = getBuilding(id);
    const mats = {
      open: new MeshStandardMaterial({ map: signTexture('OPEN', '#efe4cf', '#4f6f66'), roughness: 0.9 }),
      closed: new MeshStandardMaterial({ map: signTexture('CLOSED', '#5e4636', '#efe4cf'), roughness: 0.9 }),
    };
    const matrix = buildingMatrix(id).multiply(T(b.doorWidth / 2 + 0.62, b.floorLift + 1.65, b.depth / 2 + 0.1));
    const B = new GeoBuilder(2);
    B.at(matrix, () => {
      B.add('solid', rbox(0.62, 0.26, 0.04, 0.015), '#5e4636', T(0, 0, -0.01), { ao: false });
      for (const s of [-1, 1]) B.add('solid', cyl(0.006, 0.006, 0.22, 4), '#3e3b3a', T(s * 0.2, 0.22, -0.01, 0, 0, s * 0.45), { ao: false });
    });
    return { mats, geo: new PlaneGeometry(0.56, 0.21), frame: B.build().get('solid')!, matrix };
  }, [id]);
  useEffect(() => {
    if (mesh.current) {
      matrix.decompose(mesh.current.position, mesh.current.quaternion, mesh.current.scale);
      mesh.current.translateZ(0.016);
    }
  }, [matrix]);
  const group = useRef<Group>(null);
  useFrame(() => {
    if (group.current) group.current.visible = slotFade(id, 'front') < 0.5;
  });
  return (
    <group ref={group} name={`open-sign-${id}`}>
      <mesh geometry={frame} material={solidMaterial} />
      <mesh ref={mesh} geometry={geo} material={open ? mats.open : mats.closed} />
    </group>
  );
}

export function OutdoorActivities() {
  return (
    <group name="activities-outdoor">
      <FinishedProjects />
      <HearthsOutside />
      {Object.keys(OPENING_HOURS).map((id) => (
        <OpenSign key={id} id={id} />
      ))}
    </group>
  );
}
