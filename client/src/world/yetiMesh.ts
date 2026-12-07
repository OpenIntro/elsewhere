/**
 * Brief YT: the snow yeti's low-poly model, built once from soft primitives with vertex colours (the
 * EXISTING `solidMaterial`: no new material, no new shader program).
 *
 * Local frame: feet on y = 0, facing +Z (the world's yaw convention), about 2.5 m tall — a head taller than
 * a person, broad, shaggy and white, with a blue-grey face, hands and feet.
 *
 *  - `high`: ≤ 900 triangles in two meshes — the body (left arm included) and the right arm, built around
 *    its shoulder pivot so it can swing up for a wave (2 draw calls).
 *  - `phone` / `safe`: ≤ 500 triangles, one mesh. For a wave the mesh swaps to `wave`: the same parts (the
 *    same triangle count, still one draw call) with the right arm raised overhead.
 *  - Footprints (high only): one small flat oval, drawn instanced (≤ YETI_FOOTPRINTS).
 */
import type { BufferGeometry } from 'three';
import { GeoBuilder, T, box, cone, cyl, ico, sphere } from './geom.js';

export const YETI_HEIGHT = 2.5;
/** The right shoulder (the arm mesh's pivot), in the model's frame. */
export const YETI_SHOULDER: readonly [number, number, number] = [0.56, 1.72, 0.02];
/** Triangle budgets per tier (Brief YT). */
export const YETI_TRIANGLES = { high: 900, phone: 500 } as const;
/** The last footprints kept and drawn (high tier). */
export const YETI_FOOTPRINTS = 24;

const FUR = '#f2f5f8';
const FUR_SHADE = '#dfe6ee';
const SKIN = '#7d93ab';
const DARK = '#1c2330';
const MOUTH = '#3b4658';

export interface YetiGeometry {
  body: BufferGeometry;
  /** High tier only: the right arm, built around YETI_SHOULDER (the mesh is placed there). */
  arm: BufferGeometry | null;
  /** Phone tier only: the body with its right arm raised (the wave pose), the same triangles as `body`. */
  wave: BufferGeometry | null;
}
/** The phone wave pose's right-arm lift (rad about the shoulder): nearly straight up, so it reads at phone size. */
export const YETI_PHONE_WAVE_LIFT = 2.75;

/** Triangles in a geometry (non-indexed or indexed). */
export function triangleCount(g: BufferGeometry): number {
  return (g.index ? g.index.count : g.attributes.position!.count) / 3;
}

type Tier = 'high' | 'phone';

/** The arm hanging from its shoulder (origin), slightly out from the body: upper arm, forearm fur, hand. */
function addArm(B: GeoBuilder, side: 1 | -1, hi: boolean): void {
  const seg = hi ? 7 : 6;
  // Out and down: the long arm of an ape, hanging to just above the knee.
  B.add('b', cyl(0.13, 0.17, 0.95, seg), FUR, T(side * 0.08, -0.46, 0.02, 0, 0, side * 0.16), { ao: false, jitter: 0.02, grad: 0.08 });
  if (hi) B.add('b', cone(0.15, 0.3, 5), FUR, T(side * 0.12, -0.6, -0.08, 0, 2.6, side * 0.3), { ao: false, jitter: 0.03 }); // elbow tuft
  B.add('b', sphere(0.15, hi ? 7 : 5, hi ? 5 : 4), SKIN, T(side * 0.17, -0.98, 0.05, 0, 0, 0, 1, 1.15, 0.9), { ao: false, jitter: 0.02 });
}

/** Build the yeti for a tier. Pure (no scene access); the same geometry for every yeti draw. */
export function buildYetiGeometry(tier: Tier): YetiGeometry {
  const hi = tier === 'high';
  const body = buildBody(hi, 0);
  let arm: BufferGeometry | null = null;
  if (hi) {
    const A = new GeoBuilder(0x7e72);
    addArm(A, 1, true);
    arm = A.build().get('b')!;
  }
  return { body, arm, wave: hi ? null : buildBody(false, YETI_PHONE_WAVE_LIFT) };
}

/** The body (with the right arm in it on phones, lifted by `lift` rad about its shoulder). */
function buildBody(hi: boolean, lift: number): BufferGeometry {
  const B = new GeoBuilder(0x7e71);
  const o = { ao: false, jitter: 0.02 };
  // Legs (short, thick) and wide blue-grey feet.
  for (const s of [-1, 1] as const) {
    B.add('b', cyl(0.2, 0.25, 0.62, hi ? 7 : 6), FUR, T(s * 0.25, 0.4, 0), { ...o, grad: 0.1 });
    B.add('b', box(0.34, 0.14, 0.52), SKIN, T(s * 0.26, 0.07, 0.08), o);
  }
  // A big, round, slightly hunched body.
  B.add('b', sphere(0.56, hi ? 10 : 8, hi ? 8 : 6), FUR, T(0, 1.28, 0, 0, 0.1, 0, 1.08, 1.22, 0.92), { ...o, grad: 0.12 });
  if (hi) B.add('b', sphere(0.42, 7, 5), FUR_SHADE, T(0, 1.16, 0.26, 0, 0.08, 0, 1, 1.1, 0.62), o); // the belly
  // A shaggy fringe round the hips, hiding the tops of the legs.
  const fringe = hi ? 7 : 5;
  for (let i = 0; i < fringe; i++) {
    const a = (i / fringe) * Math.PI * 2 + 0.2;
    B.add('b', cone(0.14, 0.34, hi ? 5 : 4), FUR, T(Math.sin(a) * 0.5, 0.72, Math.cos(a) * 0.42, a, Math.PI - 0.35, 0), { ...o, jitter: 0.05 });
  }
  // Shoulder fur.
  if (hi) for (const s of [-1, 1] as const) B.add('b', ico(0.2, 0), FUR, T(s * 0.5, 1.78, 0, 0, 0, s * 0.4, 1.1, 0.8, 1), o);
  // The head, sunk into the shoulders and pushed forward.
  B.add('b', sphere(0.36, hi ? 9 : 7, hi ? 7 : 5), FUR, T(0, 2.08, 0.14), o);
  // A tuft of fur on top, swept back.
  B.add('b', cone(0.2, 0.34, hi ? 6 : 5), FUR, T(0, 2.42, 0.06, 0, -0.5, 0), { ...o, jitter: 0.04 });
  if (hi) for (const s of [-1, 1] as const) B.add('b', cone(0.12, 0.26, 5), FUR, T(s * 0.3, 2.24, 0.06, 0, 0, s * -1.1), o);
  // The face: a blue-grey mask with a heavy white brow, small dark eyes, a nose and a wide mouth.
  B.add('b', sphere(0.25, hi ? 7 : 6, hi ? 5 : 4), SKIN, T(0, 2.0, 0.42, 0, 0, 0, 1, 0.92, 0.5), o);
  B.add('b', sphere(0.2, 6, 4), FUR, T(0, 2.17, 0.45, 0, 0, 0, 1.45, 0.42, 0.62), o);
  for (const s of [-1, 1] as const) B.add('b', ico(0.05, 0), DARK, T(s * 0.09, 2.06, 0.55), { ao: false, jitter: 0 });
  if (hi) B.add('b', ico(0.045, 0), '#4b586c', T(0, 1.98, 0.57, 0, 0, 0, 1.3, 1, 1), { ao: false, jitter: 0 });
  B.add('b', ico(0.06, 0), MOUTH, T(0, 1.89, 0.53, 0, 0, 0, 1.7, 0.5, 0.6), { ao: false, jitter: 0 });
  // Arms: the left in the body; the right in the body too on phones, else its own mesh.
  B.at(T(-YETI_SHOULDER[0], YETI_SHOULDER[1], YETI_SHOULDER[2]), () => addArm(B, -1, hi));
  if (!hi) B.at(T(YETI_SHOULDER[0], YETI_SHOULDER[1], YETI_SHOULDER[2], 0, 0, lift), () => addArm(B, 1, hi));
  return B.build().get('b')!;
}

/** One footprint: a flat, slightly darker oval pressed into the snow (unit length along +Z). */
export function buildFootprintGeometry(): BufferGeometry {
  const B = new GeoBuilder(0x7e73);
  B.add('f', cyl(0.15, 0.15, 0.02, 7), '#b5c3d3', T(0, 0.01, 0, 0, 0, 0, 1, 1, 1.55), { ao: false, jitter: 0 });
  return B.build().get('f')!;
}
