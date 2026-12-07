/**
 * Cove Meadow stage 2 (cycle 06): the entrance, drawn from shared `MEADOW_DECOR` — two low fieldstone
 * gateposts where the Meadow Trail leaves the Residential loop and five lantern posts along it — and the
 * bookkeeping of the meadow's wildflower drifts (drawn by Nature.tsx in the existing flower meshes).
 *
 *  - Posts: one merged static mesh (solidMaterial), cast + receive shadows when the quality has shadows
 *    (none under `?gfx=test`); its bounding sphere is the posts' own, so it is frustum-culled in the main
 *    and the shadow pass like every other static world mesh.
 *  - Lanterns: their panes are glows in Lamps.tsx (bulb + halo, lit by `lightsShouldBeOn` through
 *    objectState.lightOn — no synced object, so the shared clock decides); no ground pool, no point light.
 *  - Drifts: render-only flower instances; an instance is hidden (zero matrix) while a ground-level piece's
 *    footprint covers it, on every client, from the client's copy of the pieces.
 *  - Cycle 09 (Brief TW): the drifts follow the season phase like every wildflower (seasonLook.ts): out of
 *    season (Nature.tsx calls setDriftSeasonOff) every drift flower is zero-scaled in one matrix upload per
 *    mesh; `hidden` in snapshot().meadow stays "covered by a piece", `seasonOff` says whether the season
 *    hides them all.
 *
 * snapshot().meadow: { gateposts, lanterns, lanternGlow, clock, flowers, flowersHidden, drifts }.
 */
import { useFrame } from '@react-three/fiber';
import { useMemo } from 'react';
import { Matrix4, Vector3, type BufferGeometry, type InstancedMesh } from 'three';
import { MEADOW_DECOR, PATHS, footprintOf, groundHeight, type MeadowDecor as MeadowDecorItem, type Vec2 } from '@elsewhere/shared';
import { pieces } from '../build/store.js';
import { registerDebugSection } from '../net/index.js';
import { mix, P, shade } from './arch/kit.js';
import { box, cone, cyl, GeoBuilder, ico, rbox, sphere, T, torus } from './geom.js';
import { env } from './env.js';
import { solidMaterial } from './materials.js';

const TRAIL = PATHS.find((p) => p.id === 'trail_cove_meadow')!;

/** Height of the lantern pane's centre above the post's ground, and how far the crook arm reaches. */
const PANE_Y = 1.34;
const ARM = 0.36;

/** Unit vector from a post towards the nearest point of the trail's centreline. */
function towardTrail(p: Vec2): Vec2 {
  let best = { x: p.x, z: p.z + 1 };
  let bd = Infinity;
  for (let i = 1; i < TRAIL.points.length; i++) {
    const a = TRAIL.points[i - 1]!;
    const b = TRAIL.points[i]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz)));
    const q = { x: a.x + dx * t, z: a.z + dz * t };
    const d = Math.hypot(q.x - p.x, q.z - p.z);
    if (d < bd) {
      bd = d;
      best = q;
    }
  }
  const l = Math.hypot(best.x - p.x, best.z - p.z) || 1;
  return { x: (best.x - p.x) / l, z: (best.z - p.z) / l };
}

/** A post's frame: on the ground, local +z towards the trail. */
function postFrame(d: MeadowDecorItem): Matrix4 {
  const u = towardTrail(d.position);
  return T(d.position.x, groundHeight(d.position.x, d.position.z), d.position.z, Math.atan2(u.x, u.z));
}

/**
 * A low dry-stone gatepost: a slab-like pillar of flat fieldstones under a flat cap stone, a cushion of
 * moss on top. Sized from its collider (MF rework, cycle 07: 0.18 m across the trail x 0.4 m along it, so
 * the gate is 1.9 m wide and click-to-move fits through it): `across` and `along` are its half extents.
 * Local +z faces the trail (postFrame), so z is across the trail and x along it.
 */
function gatepost(B: GeoBuilder, h: number, across: number, along: number): void {
  const tone = () => mix(P.stoneMid, mix(P.stone, '#a9a08a', 0.5), B.random());
  // a broad footing stone half sunk in the turf, and a mortar-dark core so gaps read as depth
  B.add('solid', ico(1, 0), shade(P.stoneMid, 0.92), T(0, 0.02, 0, B.random() * 0.4, 0, 0, along + 0.08, 0.1, across + 0.07), { jitter: 0.05 });
  B.add('solid', box(along * 2 - 0.04, h - 0.14, across * 2 - 0.03), shade(P.stoneDark, 0.8), T(0, (h - 0.14) / 2, 0), { ao: true });
  // rounded fieldstones laid in courses, three to a course, the joints staggered course by course; they
  // stand ~2 cm proud of the collider on the trail side, as the cycle 06 pillar's did
  const courses = 4;
  const ch = (h - 0.16) / courses;
  for (let c = 0; c < courses; c++) {
    const y = 0.06 + ch * (c + 0.5);
    const shift = (c % 2 ? 1 : -1) * along * 0.14;
    for (const k of [-1, 0, 1]) {
      const x = Math.max(-along * 0.66, Math.min(along * 0.66, shift + k * along * 0.66));
      const len = along * 0.4 + B.random() * 0.03;
      B.add('solid', ico(1, 0), tone(), T(x, y + (B.random() - 0.5) * 0.03, (B.random() - 0.5) * 0.015, (B.random() - 0.5) * 0.5, (B.random() - 0.5) * 0.25, (B.random() - 0.5) * 0.25, len, ch * 0.64, across + 0.02 + B.random() * 0.012), { jitter: 0.06 });
    }
  }
  // cap stone, slightly proud of the pillar, and moss along its top
  B.add('solid', rbox(along * 2 + 0.08, 0.1, across * 2 + 0.06, 0.035), shade(P.stone, 0.97), T(0, h - 0.07, 0, (B.random() - 0.5) * 0.06), { jitter: 0.03 });
  B.add('solid', sphere(0.12, 6, 4), mix(P.leaf, '#7f9a52', 0.5), T(0.05, h - 0.01, 0, 0, 0, 0, 1.4, 0.36, across * 6), { ao: false });
  B.add('solid', sphere(0.07, 5, 3), mix(P.leafLight, '#e7a0a6', 0.12), T(-0.12, h - 0.02, 0.02, 0, 0, 0, 1, 0.45, 1), { ao: false });
}

/** A turned wooden post on a stone footing; a crook arm towards the trail; an iron lantern hung from it. */
function lanternPost(B: GeoBuilder, h: number): void {
  const wood = '#6b5240';
  B.add('solid', ico(1, 0), shade(P.stoneMid, 0.95), T(0, 0.04, 0, B.random() * 6, 0, 0, 0.17, 0.1, 0.16), { jitter: 0.05 });
  B.add('solid', cyl(0.045, 0.06, h, 6), wood, T(0, h / 2 + 0.04, 0), { grad: 0.25 });
  B.add('solid', cyl(0.065, 0.065, 0.05, 6), shade(wood, 0.8), T(0, 0.32, 0), { ao: false });
  B.add('solid', sphere(0.055, 6, 4), shade(wood, 1.1), T(0, h + 0.08, 0), { ao: false });
  // crook arm with a diagonal brace
  B.add('solid', box(0.045, 0.045, ARM + 0.06), wood, T(0, h - 0.08, ARM / 2), { ao: false });
  B.add('solid', box(0.03, 0.03, 0.26), wood, T(0, h - 0.18, 0.1, 0, Math.PI / 4), { ao: false });
  // chain + cage (the pane inside is Lamps.tsx's glow)
  B.add('solid', cyl(0.007, 0.007, 0.16, 3), P.iron, T(0, h - 0.18, ARM), { ao: false });
  B.at(T(0, PANE_Y, ARM), () => {
    B.add('solid', box(0.17, 0.03, 0.17), P.iron, T(0, -0.11, 0), { ao: false });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.add('solid', box(0.02, 0.2, 0.02), P.iron, T(sx * 0.07, 0, sz * 0.07), { ao: false });
    B.add('solid', cone(0.14, 0.11, 4), P.iron, T(0, 0.16, 0, Math.PI / 4), { ao: false });
    B.add('solid', torus(0.03, 0.009, 3, 6), P.iron, T(0, 0.24, 0), { ao: false });
  });
}

/** The posts' geometry (one bucket, 'solid'). */
export function meadowDecorGeometry(): Map<string, BufferGeometry> {
  const B = new GeoBuilder(606);
  for (const d of MEADOW_DECOR) B.at(postFrame(d), () => (d.kind === 'gatepost' && d.shape.type === 'box' ? gatepost(B, d.height, d.shape.halfWidth, d.shape.halfDepth) : lanternPost(B, d.height - 0.1)));
  return B.build();
}

/** Lantern panes (world space) for Lamps.tsx: bulb + halo, lit with the island's lamps. */
export function meadowLanternGlows(): { lightId: string; position: Vector3; size: number; halo: number }[] {
  return MEADOW_DECOR.filter((d) => d.kind === 'lantern').map((d) => ({ lightId: d.id, position: new Vector3(0, PANE_Y, ARM).applyMatrix4(postFrame(d)), size: 0.055, halo: 1.5 }));
}

// ---------------------------------------------------------------------------
// Wildflower drifts (instances are made by Nature.tsx; hidden here under pieces)
// ---------------------------------------------------------------------------

/** Drift centres on the meadow's open, buildable plateau; [x, z, palette: 0 sea-pink, 1 buttercup, 2 clover]. */
export const MEADOW_DRIFTS: readonly (readonly [number, number, number])[] = [
  [-60.5, 29.5, 0],
  [-65, 35, 1],
  [-57.5, 36, 2],
  [-59.5, 40, 0],
  [-62, 43, 1],
  [-55.5, 47.5, 2],
  [-60.5, 51, 0],
  [-53, 56, 1],
];

interface DriftSlot {
  mesh: InstancedMesh;
  index: number;
  matrix: Matrix4;
  x: number;
  z: number;
  drift: number;
  /** Covered by a piece. */
  hidden: boolean;
  /** What the matrix shows now (Brief TW: not covered and in season). */
  shown: boolean;
}
const driftSlots: DriftSlot[] = [];
const ZERO = new Matrix4().makeScale(0, 0, 0);

/** Nature.tsx: its meshes are being rebuilt. */
export function resetDriftSlots(): void {
  driftSlots.length = 0;
  driftVersion = -1;
  seasonOff = false;
}
/** Nature.tsx: one drawn drift flower. */
export function registerDriftSlot(mesh: InstancedMesh, index: number, matrix: Matrix4, x: number, z: number, drift: number): void {
  driftSlots.push({ mesh, index, matrix: matrix.clone(), x, z, drift, hidden: false, shown: true });
  driftVersion = -1;
}

let driftVersion = -1;
/** A flower is covered while a ground-level piece's footprint (grown by its own small spread) holds it. */
function covered(x: number, z: number): boolean {
  for (const q of pieces.index.query({ minX: x, maxX: x, minZ: z, maxZ: z }, 0.15)) {
    if (q.level !== 0) continue;
    const r = footprintOf(q);
    if (x > r.minX - 0.12 && x < r.maxX + 0.12 && z > r.minZ - 0.12 && z < r.maxZ + 0.12) return true;
  }
  return false;
}
/** Brief TW: the season hides every drift flower (out of the wildflowers' season). */
let seasonOff = false;
function syncDrifts(force = false): void {
  const piecesMoved = driftVersion !== pieces.version;
  if (!piecesMoved && !force) return;
  driftVersion = pieces.version;
  for (const s of driftSlots) {
    if (piecesMoved) s.hidden = covered(s.x, s.z);
    const show = !s.hidden && !seasonOff;
    if (show === s.shown) continue;
    s.shown = show;
    s.mesh.setMatrixAt(s.index, show ? s.matrix : ZERO);
    s.mesh.instanceMatrix.needsUpdate = true;
  }
}
/** Brief TW (Nature.tsx, on a phase step change): hide / show every drift flower for the season, now. */
export function setDriftSeasonOff(off: boolean): void {
  if (off === seasonOff) return;
  seasonOff = off;
  syncDrifts(true);
}
/** Brief TW: drift flowers drawn now and in all (snapshot().seasonLook). */
export function driftSeasonStats(): { total: number; shown: number; seasonOff: boolean } {
  return { total: driftSlots.length, shown: driftSlots.filter((s) => s.shown).length, seasonOff };
}

/** Lamps.tsx writes the lanterns' smoothed 0..1 level here. */
export const meadowLanternLevel = { value: 0 };

registerDebugSection('meadow', () => ({
  gateposts: MEADOW_DECOR.filter((d) => d.kind === 'gatepost').length,
  lanterns: MEADOW_DECOR.filter((d) => d.kind === 'lantern').length,
  lanternGlow: Math.round(meadowLanternLevel.value * 100) / 100,
  /** The clock the lanterns follow (the server's, unless a dev ?time= override). */
  clock: { hours: Math.round(env.hours * 100) / 100, phase: env.phase, lightsOn: env.lightsOn },
  flowers: driftSlots.length,
  flowersHidden: driftSlots.filter((s) => s.hidden).length,
  seasonOff,
  drifts: MEADOW_DRIFTS.map(([x, z], i) => ({
    x,
    z,
    flowers: driftSlots.filter((s) => s.drift === i).map((s) => ({ x: Math.round(s.x * 100) / 100, z: Math.round(s.z * 100) / 100, hidden: s.hidden })),
  })),
}));

/** The gateposts and lantern posts, and the drift mask (mounted by Nature.tsx). */
export function MeadowDecor({ shadows }: { shadows: boolean }) {
  const geo = useMemo(() => meadowDecorGeometry().get('solid')!, []);
  useFrame(() => syncDrifts());
  return (
    <group name="meadow-decor">
      <mesh name="meadow-posts" geometry={geo} material={solidMaterial} castShadow={shadows} receiveShadow />
    </group>
  );
}
