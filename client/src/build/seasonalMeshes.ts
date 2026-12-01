/**
 * Brief BL (cycle 08w): the meshes of the five new pieces, in the existing build buckets (zero new
 * programs): cords, frames, firs and snowmen in `solid` (pieceMaterial), the lantern's glass in `glow`
 * (lampGlassMaterial, lit by the clock like the garden lamp). The bulbs of the string lights, the wreath
 * and the holiday tree are NOT here: BuiltBulbs.tsx draws them as one instanced layer at the spots of
 * bulbLayout.ts (these meshes only carry the sockets and cords around them).
 *
 * Local frames as the catalog: wall mounts centred on the wall's centre line with the face at
 * +Z = WALL_HALF; ground pieces on their base. Triangle caps (client/test/builtBulbs.test.ts): string
 * lights ≤ 300, wall lantern ≤ 250, wreath ≤ 400, holiday tree ≤ 700, snowman ≤ 450.
 */
import { Color } from 'three';
import { PIECES, WALL_HALF } from '@elsewhere/shared';
import { T, box, cone, cyl, sphere, torus, type AddOpts, type ColorLike, type GeoBuilder } from '../world/geom.js';
import { STRING_CORD, TREE_FIR_H, TREE_POT_H, WREATH_RING, bulbSpots, stringCordY } from './bulbLayout.js';
import { festiveTreeMesh } from './festiveTreeLocal.js';

type C = Readonly<Record<string, string>>;
const FLAT: AddOpts = { ao: false, jitter: 0.02 };
const SOFT: AddOpts = { ao: false, jitter: 0.05, grad: 0.12 };
const shade = (c: ColorLike, k: number) => new Color(c as Color).multiplyScalar(k);
const IRON = '#3f3f42';
const SNOW = '#f2f5f8';
const COAL = '#2b2a2c';
const CARROT = '#e0782e';

/** String lights: a sagging cord under the wall top, a socket over each bulb, a hook at each end. */
export function stringLightsMesh(B: GeoBuilder, c: C, variant: string): void {
  const segs = 6;
  const z = STRING_CORD.z;
  for (let i = 0; i < segs; i++) {
    const xa = STRING_CORD.x0 + ((STRING_CORD.x1 - STRING_CORD.x0) * i) / segs;
    const xb = STRING_CORD.x0 + ((STRING_CORD.x1 - STRING_CORD.x0) * (i + 1)) / segs;
    const ya = stringCordY(xa);
    const yb = stringCordY(xb);
    const len = Math.hypot(xb - xa, yb - ya);
    B.add('solid', box(len + 0.01, 0.014, 0.014), c.main!, T((xa + xb) / 2, (ya + yb) / 2, z, 0, 0, Math.atan2(yb - ya, xb - xa)), FLAT);
  }
  for (const x of [STRING_CORD.x0, STRING_CORD.x1]) B.add('solid', box(0.03, 0.05, 0.05), IRON, T(x, STRING_CORD.top + 0.01, WALL_HALF + 0.02), FLAT);
  // Sockets in the bulbs' own colour (the palette thumbnail shows the colours by day).
  for (const b of bulbSpots('string_lights', variant)) B.add('solid', box(0.022, 0.03, 0.022), mixTo(c.trim!, b.color, 0.35), T(b.x, b.y + b.size + 0.012, b.z), FLAT);
}

/** Wall lantern: an iron bracket, a little glass lantern (glow bucket) with four posts, a cap and a finial. */
export function wallLanternMesh(B: GeoBuilder, c: C): void {
  const m = PIECES.wall_lantern.mount!;
  const face = WALL_HALF;
  const lz = face + LANTERN.z;
  B.add('solid', box(0.12, 0.16, 0.025), c.trim!, T(0, m.y1 - 0.06, face + 0.0125), FLAT); // wall plate
  B.add('solid', box(0.03, 0.03, LANTERN.z + 0.02), c.main!, T(0, m.y1 - 0.03, face + (LANTERN.z + 0.02) / 2), FLAT); // arm
  B.add('solid', box(0.02, 0.07, 0.02), c.main!, T(0, m.y1 - 0.07, lz), FLAT); // drop
  B.add('glow', box(0.11, 0.14, 0.11), new Color(1, 1, 1), T(0, LANTERN.y, lz), { ao: false, jitter: 0 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.add('solid', box(0.018, 0.17, 0.018), c.main!, T(sx * 0.062, LANTERN.y, lz + sz * 0.062), FLAT);
  B.add('solid', cone(0.1, 0.07, 4), c.main!, T(0, LANTERN.y + 0.115, lz, Math.PI / 4), FLAT);
  B.add('solid', box(0.13, 0.025, 0.13), shade(c.main!, 0.9), T(0, LANTERN.y - 0.085, lz), FLAT);
  B.add('solid', sphere(0.018, 6, 4), c.trim!, T(0, LANTERN.y + 0.16, lz), FLAT);
}
/** The lantern's glass centre (local y, and z out from the wall face): halos and point lights (GLOW_AT). */
export const LANTERN = { y: 2.2, z: 0.19 } as const;

/** Wreath: an evergreen ring with a few sprigs, a bow at the bottom and a little hook. */
export function wreathMesh(B: GeoBuilder, c: C): void {
  const { y, z, r } = WREATH_RING;
  B.add('solid', torus(r, 0.055, 6, 16), c.main!, T(0, y, z), SOFT);
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2 + 0.3;
    B.add('solid', box(0.09, 0.045, 0.05), shade(c.main!, k % 2 ? 1.12 : 0.86), T(Math.sin(a) * r, y + Math.cos(a) * r, z + 0.035, 0, 0, -a + 0.6), FLAT);
  }
  // The bow (bottom), its two tails and knot.
  const by = y - r - 0.01;
  for (const sx of [-1, 1]) {
    B.add('solid', box(0.1, 0.06, 0.03), c.trim!, T(sx * 0.055, by + 0.01, z + 0.07, 0, 0, sx * 0.35), FLAT);
    B.add('solid', box(0.035, 0.11, 0.02), shade(c.trim!, 0.88), T(sx * 0.035, by - 0.07, z + 0.065, 0, 0, sx * 0.25), FLAT);
  }
  B.add('solid', box(0.04, 0.04, 0.035), shade(c.trim!, 0.8), T(0, by + 0.01, z + 0.08), FLAT);
  B.add('solid', box(0.02, 0.05, 0.03), IRON, T(0, y + r + 0.06, WALL_HALF + 0.015), FLAT); // hook
}

/** Holiday tree: a pot with soil and a rim, the fir (festiveTreeLocal.ts) with its star; bulbs by BuiltBulbs. */
export function holidayTreeMesh(B: GeoBuilder, c: C): void {
  B.add('solid', cyl(0.2, 0.16, TREE_POT_H - 0.03, 10), c.main!, T(0, (TREE_POT_H - 0.03) / 2, 0), SOFT);
  B.add('solid', cyl(0.215, 0.215, 0.05, 10), shade(c.main!, 0.9), T(0, TREE_POT_H - 0.03, 0), FLAT);
  B.add('solid', cyl(0.19, 0.19, 0.02, 10), '#5a4535', T(0, TREE_POT_H - 0.01, 0), FLAT);
  festiveTreeMesh(B, TREE_FIR_H, TREE_POT_H, c.trim!);
}

/** Snowman: three snowballs, coal eyes and buttons, a carrot nose, a scarf and the look's hat. */
export function snowmanMesh(B: GeoBuilder, c: C, variant: string): void {
  const balls: [number, number][] = [
    [0.31, 0.27],
    [0.23, 0.7],
    [0.165, 1.03],
  ];
  balls.forEach(([r, y], i) => B.add('solid', sphere(r, 8, i === 0 ? 6 : 5), SNOW, T(0, y, 0, i * 0.7), { ao: false, jitter: 0.02, grad: 0.1 }));
  const [hr, hy] = balls[2]!;
  // Face (+Z): eyes, the carrot, a smile of coal (coal: tiny 8-triangle lumps).
  const coal = (r: number, x: number, y: number, z: number) => B.add('solid', sphere(r, 4, 2), COAL, T(x, y, z), FLAT);
  for (const sx of [-1, 1]) coal(0.022, sx * 0.055, hy + 0.04, hr * 0.92);
  B.add('solid', cone(0.03, 0.16, 6), CARROT, T(0, hy - 0.005, hr + 0.07, 0, Math.PI / 2), FLAT);
  for (let k = 0; k < 4; k++) {
    const a = (k - 1.5) * 0.32;
    coal(0.014, Math.sin(a) * hr * 0.55, hy - 0.075 + Math.abs(a) * 0.08, Math.cos(a) * hr * 0.86);
  }
  // Buttons down the middle ball.
  for (let k = 0; k < 3; k++) coal(0.024, 0, 0.62 + k * 0.1, Math.sqrt(Math.max(0, 0.23 ** 2 - (0.62 + k * 0.1 - 0.7) ** 2)) - 0.004);
  // Scarf: a band round the neck and a tail down the front-left.
  B.add('solid', cyl(0.165, 0.185, 0.07, 10, true), c.trim!, T(0, 0.9, 0), FLAT);
  B.add('solid', box(0.07, 0.2, 0.03), shade(c.trim!, 0.92), T(0.09, 0.78, 0.2, 0, -0.2, 0.15), FLAT);
  // Stick arms.
  for (const sx of [-1, 1]) B.add('solid', box(0.3, 0.025, 0.025), '#6b4e36', T(sx * 0.32, 0.8, 0, 0, 0, sx * 0.45), FLAT);
  // The hat.
  const top = hy + hr * 0.82;
  if (variant === 'woolly') {
    B.add('solid', sphere(0.15, 8, 4), c.main!, T(0, top, 0, 0, 0, 0, 1, 0.75, 1), SOFT);
    B.add('solid', cyl(0.155, 0.155, 0.045, 10, true), c.accent!, T(0, top - 0.01, 0), FLAT);
    B.add('solid', sphere(0.05, 5, 3), c.accent!, T(0, top + 0.12, 0), FLAT);
  } else if (variant === 'bucket') {
    B.add('solid', cyl(0.11, 0.15, 0.13, 10), c.main!, T(0, top + 0.05, 0, 0, -0.08), SOFT);
    B.add('solid', cyl(0.13, 0.13, 0.02, 10, true), c.accent!, T(0, top + 0.03, 0, 0, -0.08), FLAT);
  } else {
    B.add('solid', cyl(0.21, 0.21, 0.02, 9), c.main!, T(0, top, 0), FLAT);
    B.add('solid', cyl(0.12, 0.12, 0.17, 9), c.main!, T(0, top + 0.09, 0), SOFT);
    B.add('solid', cyl(0.123, 0.123, 0.035, 9, true), c.accent!, T(0, top + 0.03, 0), FLAT);
  }
}

function mixTo(a: ColorLike, b: ColorLike, t: number): Color {
  return new Color(a as Color).lerp(new Color(b as Color), t);
}
