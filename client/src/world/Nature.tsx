/**
 * Trees, rocks and bushes from shared data (TREES/ROCKS/BUSHES — positions
 * match collision), plus non-solid ground cover (grass tufts, wildflowers,
 * extra ferns). Everything is instanced: one InstancedMesh per template.
 */
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import { BufferAttribute, Color, InstancedMesh, LatheGeometry, Matrix4, SphereGeometry, Vector2, Vector3, type BufferGeometry, type Material } from 'three';
import {
  BUSHES,
  DECKS,
  MEADOW_DECOR,
  PATHS,
  ROCKS,
  TREES,
  collidesAt,
  interiorAt,
  deckAt,
  distanceToPolyline,
  getLocation,
  inlandDistance,
  landDistance,
  mulberry32,
  terrainHeight,
  type TreeKind,
} from '@elsewhere/shared';
import { cone, cyl, GeoBuilder, lathe, T } from './geom.js';
import { MEADOW_DRIFTS, MeadowDecor, registerDriftSlot, resetDriftSlots } from './MeadowDecor.js';
import { registerNatureSlot, resetNatureSlots } from './natureMask.js';
import { barkMaterial, foliageMaterial, plantMaterial } from './materials.js';
import { fbm, groundColor, vnoise } from './Terrain.js';
import { env } from './env.js';
import { registerDebugSection } from '../net/index.js';
import { MASK, registerFlowerMesh, registerSeasonTemplate, resetSeasonTemplates, seasonLookFrame, seasonLookSnapshot, type TemplateKind } from './seasonLook.js';

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

const blobCache = new Map<string, BufferGeometry>();
/** Lumpy soft sphere (smooth normals) for canopies and bushes. */
function blob(r: number, seed: number, amp = 0.12, ws = 10, hs = 7): BufferGeometry {
  const key = `${r},${seed},${amp},${ws}`;
  let g = blobCache.get(key);
  if (g) return g;
  const s = new SphereGeometry(r, ws, hs);
  const pos = s.attributes.position as BufferAttribute;
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n = vnoise(v.x * 2.1 / r + seed * 3.1, v.z * 2.1 / r + v.y * 1.3 / r) - 0.5;
    v.multiplyScalar(1 + n * amp * 2);
    if (v.y < -r * 0.35) v.y = -r * 0.35 + (v.y + r * 0.35) * 0.4; // flattened underside
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  s.computeVertexNormals();
  g = s.toNonIndexed();
  blobCache.set(key, g);
  return g;
}

function tierProfile(r: number, h: number): [number, number][] {
  return [
    [0.001, h],
    [r * 0.4, h * 0.62],
    [r * 0.85, h * 0.16],
    [r, 0.0],
    [r * 0.75, -0.12],
    [0.001, -0.1],
  ];
}

/** A soft, rounded pine tier: a lathe with a pillowy profile and lumpy rim. */
function softTier(key: string, r: number, h: number, seed: number): BufferGeometry {
  let g = blobCache.get(key);
  if (g) return g;
  const prof: [number, number][] = [[0.001, h], [r * 0.32, h * 0.8], [r * 0.7, h * 0.45], [r * 0.95, h * 0.15], [r * 0.92, -0.04], [r * 0.6, -0.14], [0.001, -0.1]];
  const lat = new LatheGeometry(prof.map(([x, y]) => new Vector2(x, y)), 11);
  const pos = lat.attributes.position as BufferAttribute;
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const a = Math.atan2(v.z, v.x);
    const k = 1 + 0.07 * Math.sin(a * 5 + seed) + 0.04 * (vnoise(v.x * 2 + seed, v.z * 2) - 0.5);
    pos.setXYZ(i, v.x * k, v.y, v.z * k);
  }
  lat.computeVertexNormals();
  g = lat.toNonIndexed();
  blobCache.set(key, g);
  return g;
}

// ---------------------------------------------------------------------------
// Cycle 09 (Brief TW): season masks. While a template is built, each part's vertex count, class (canopy,
// fruit, petal) and base colour are recorded; after the merge (parts are concatenated in order) this gives
// each vertex's class and its shade (brightness relative to its part's base colour). Colours are never
// changed here: seasonLook.ts recolours from the baked array.
// ---------------------------------------------------------------------------

interface PartMarks {
  parts: { n: number; cls: number; base: Color }[];
}
/** A template geometry and its season mask. */
export interface MarkedTemplate {
  geo: BufferGeometry;
  mask: Uint8Array;
  shade: Float32Array;
  /**
   * Brief SL: each petal vertex's head centre (3 per vertex: the centroid of its part's vertices in the merged
   * template; 0 for every other vertex), for the snowdrops' size (seasonLook.ts `scalePetals`).
   */
  centre: Float32Array;
}
const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
/** Record one part about to be added (its vertex count, class and base colour). */
function mark(m: PartMarks, geo: BufferGeometry, cls: number, color: Color | string): BufferGeometry {
  m.parts.push({ n: (geo.attributes.position as BufferAttribute).count, cls, base: new Color(color) });
  return geo;
}
/** The mask and shades of a merged template; an empty mask if the parts do not add up (nothing recoloured). */
export function templateMask(geo: BufferGeometry, m: PartMarks): MarkedTemplate {
  const n = (geo.attributes.position as BufferAttribute).count;
  const mask = new Uint8Array(n);
  const shade = new Float32Array(n);
  const centre = new Float32Array(n * 3);
  const total = m.parts.reduce((s, p) => s + p.n, 0);
  if (total !== n) {
    if (import.meta.env?.DEV) console.warn(`[seasonLook] template parts ${total} ≠ vertices ${n}: not recoloured`);
    return { geo, mask, shade, centre };
  }
  const col = (geo.attributes.color as BufferAttribute).array as Float32Array;
  const pos = (geo.attributes.position as BufferAttribute).array as Float32Array;
  let i = 0;
  for (const p of m.parts) {
    const bl = Math.max(1e-6, lum(p.base.r, p.base.g, p.base.b));
    const petal = p.cls === MASK.petalA || p.cls === MASK.petalB;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    if (petal) {
      for (let k = 0; k < p.n; k++) {
        cx += pos[(i + k) * 3]!;
        cy += pos[(i + k) * 3 + 1]!;
        cz += pos[(i + k) * 3 + 2]!;
      }
      cx /= Math.max(1, p.n);
      cy /= Math.max(1, p.n);
      cz /= Math.max(1, p.n);
    }
    for (let k = 0; k < p.n; k++, i++) {
      mask[i] = p.cls;
      if (p.cls !== MASK.none) shade[i] = lum(col[i * 3]!, col[i * 3 + 1]!, col[i * 3 + 2]!) / bl;
      if (petal) {
        centre[i * 3] = cx;
        centre[i * 3 + 1] = cy;
        centre[i * 3 + 2] = cz;
      }
    }
  }
  return { geo, mask, shade, centre };
}

export function buildTree(kind: TreeKind, variant: number): MarkedTemplate {
  const m: PartMarks = { parts: [] };
  const N = MASK.none;
  const C = MASK.canopy;
  const B = {
    g: new GeoBuilder(77 + variant * 13),
    add(bucket: string, geo: BufferGeometry, color: Color | string, local?: Matrix4, opts?: Parameters<GeoBuilder['add']>[4], cls: number = N) {
      this.g.add(bucket, mark(m, geo, cls, color), color, local, opts);
    },
  };
  const no = { ao: false };
  const bark = '#6e5242';
  if (kind === 'pine') {
    B.add('t', cyl(0.15, 0.27, 1.5, 8), bark, T(0, 0.75, 0), { ...no, grad: 0.3 });
    const tiers = 3;
    for (let i = 0; i < tiers; i++) {
      const r = 1.75 - i * 0.45 + variant * 0.06;
      const h = 1.9 - i * 0.2;
      const y = 1.0 + i * 1.15;
      const col = new Color('#62795a').lerp(new Color('#6f875d'), i / tiers);
      B.add('t', softTier(`pine${i},${variant}`, r, h, i * 7 + variant), col, T(0, y, 0, i * 0.6 + variant), { ...no, radialFrom: [0, y + h * 0.25, 0], radialBlend: 0.6, underside: 0.16 });
    }
    B.add('t', blob(0.32, 33 + variant, 0.08, 8, 6), '#7a955e', T(0, 1.0 + tiers * 1.15 + 0.25, 0, 0, 0, 0, 1, 1.5, 1), { ...no, radialFrom: [0, 1.0 + tiers * 1.15 + 0.2, 0], radialBlend: 0.6 });
  } else if (kind === 'oak') {
    B.add('t', cyl(0.2, 0.34, 2.1, 9), bark, T(0, 1.05, 0), { ...no, grad: 0.3 });
    B.add('t', cyl(0.07, 0.12, 1.1, 6), bark, T(0.4, 2.1, 0.1, 0, 0.2, -0.75), no);
    B.add('t', cyl(0.07, 0.11, 1.0, 6), bark, T(-0.35, 2.15, -0.1, 0, -0.2, 0.7), no);
    const blobs: [number, number, number, number][] = [
      [0, 3.05, 0, 1.55], [0.95, 2.65, 0.35, 1.08], [-0.85, 2.75, -0.2, 1.12], [0.1, 3.72, -0.25, 1.02],
    ];
    const col = new Color('#7d9258');
    blobs.forEach(([x, y, z, r], k) => {
      B.add('t', blob(r, k + variant * 7, 0.1, 12, 8), col, T(x, y, z, k), { ...no, jitter: 0, radialFrom: [0, 3.0, 0], radialBlend: 0.78, underside: 0.34 }, C);
    });
  } else if (kind === 'birch') {
    B.add('t', cyl(0.1, 0.15, 3.4, 8), '#e9e4d8', T(0, 1.7, 0, 0, 0.03, 0.02), no);
    for (let k = 0; k < 4; k++) B.add('t', cyl(0.12, 0.13, 0.07, 6, true), '#4a4440', T(0, 0.5 + k * 0.65, 0, k, 0, 0, 1, 1, 0.6 + (k % 3) * 0.2), no);
    const blobs: [number, number, number, number][] = [[0, 3.6, 0, 0.95], [0.45, 3.1, 0.2, 0.75], [-0.4, 3.2, -0.15, 0.78], [0.05, 4.25, 0.05, 0.7]];
    const bcol = new Color('#a6ab6c');
    blobs.forEach(([x, y, z, r], k) => {
      B.add('t', blob(r, 20 + k + variant * 5, 0.1, 11, 8), bcol, T(x, y, z, k, 0, 0, 1, 1.25, 1), { ...no, jitter: 0, radialFrom: [0, 3.5, 0], radialBlend: 0.78, underside: 0.32 }, C);
    });
  } else {
    B.add('t', cyl(0.14, 0.24, 1.5, 8), bark, T(0, 0.75, 0, 0, 0.05, 0), { ...no, grad: 0.3 });
    const fr = { ...no, jitter: 0, radialFrom: [0, 2.2, 0] as [number, number, number], radialBlend: 0.78, underside: 0.32 };
    B.add('t', blob(1.3, 40 + variant, 0.1, 12, 8), '#83995b', T(0, 2.3, 0), fr, C);
    B.add('t', blob(0.8, 41 + variant, 0.1, 10, 7), '#83995b', T(0.7, 2.0, 0.3), fr, C);
    B.add('t', blob(0.75, 42 + variant, 0.1, 10, 7), '#83995b', T(-0.6, 2.1, -0.4), fr, C);
    const rnd = mulberry32(99 + variant);
    for (let k = 0; k < 8; k++) {
      const a = rnd() * Math.PI * 2;
      const y = 1.7 + rnd() * 1.4;
      const rr = Math.sqrt(Math.max(0, 1.3 * 1.3 - (y - 2.3) ** 2)) * 0.98;
      B.add('t', cyl(0.12, 0.12, 0.2, 5), k % 4 ? '#c0473a' : '#d9a03f', T(Math.cos(a) * rr, y, Math.sin(a) * rr, 0, 0, 0, 1, 0.9, 1), no, MASK.fruit);
    }
  }
  return templateMask(B.g.build().get('t')!, m);
}

function rockGeometry(seed: number): BufferGeometry {
  const s = new SphereGeometry(1, 14, 10);
  const pos = s.attributes.position as BufferAttribute;
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n = fbm(v.x * 1.3 + seed, v.z * 1.3 + v.y * 1.1 - seed) - 0.5;
    v.multiplyScalar(1 + n * 0.55);
    v.y = v.y > 0 ? v.y * 0.62 : v.y * 0.35;
    pos.setXYZ(i, v.x, v.y + 0.12, v.z);
  }
  s.computeVertexNormals();
  const g = s.toNonIndexed();
  const nrm = g.attributes.normal as BufferAttribute;
  const p2 = g.attributes.position as BufferAttribute;
  const col = new Float32Array(nrm.count * 3);
  const base = new Color('#a39d90');
  const moss = new Color('#7a9852');
  const c = new Color();
  for (let i = 0; i < nrm.count; i++) {
    const ny = nrm.getY(i);
    const y = p2.getY(i);
    c.copy(base).multiplyScalar(0.85 + 0.25 * vnoise(p2.getX(i) * 3 + seed, p2.getZ(i) * 3));
    c.lerp(moss, Math.max(0, Math.min(1, (ny - 0.45) * 2.2)) * 0.85);
    c.multiplyScalar(0.7 + 0.3 * Math.min(1, (y + 0.1) / 0.6));
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new BufferAttribute(col, 3));
  return g;
}

/** A bush template and its season mask (flowers: petals A / B; other kinds: unmasked). */
export function bushTemplate(kind: 'shrub' | 'fern' | 'flowers' | 'reeds' | 'tuft', variant = 0): MarkedTemplate {
  const m: PartMarks = { parts: [] };
  const N = MASK.none;
  const B = {
    g: new GeoBuilder(200 + variant),
    add(bucket: string, geo: BufferGeometry, color: Color | string, local?: Matrix4, opts?: Parameters<GeoBuilder['add']>[4], cls: number = N) {
      this.g.add(bucket, mark(m, geo, cls, color), color, local, opts);
    },
  };
  const no = { ao: false };
  if (kind === 'shrub') {
    const pts: [number, number, number, number][] = [[0, 0.45, 0, 0.6], [0.45, 0.35, 0.15, 0.42], [-0.4, 0.33, -0.1, 0.45], [0.1, 0.32, -0.45, 0.4]];
    pts.forEach(([x, y, z, r], k) => B.add('t', blob(r, 60 + k + variant * 4, 0.1, 10, 7), new Color('#7a9058'), T(x, y, z), { jitter: 0, ...no, radialFrom: [0, 0.3, 0], radialBlend: 0.75, underside: 0.32 }));
  } else if (kind === 'fern') {
    const n = 7;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + variant;
      B.add('t', blob(0.5, 80 + k, 0.08, 6, 4), new Color('#5f8a4a').lerp(new Color('#7fa65a'), (k % 3) / 3), T(Math.cos(a) * 0.38, 0.22, Math.sin(a) * 0.38, -a + Math.PI / 2, 0, 0.5, 1.0, 0.12, 0.28), no);
    }
    B.add('t', blob(0.2, 90, 0.1, 8, 6), '#5f7a4b', T(0, 0.1, 0), no);
  } else if (kind === 'flowers') {
    const palettes = [['#e7a0a6', '#f4efe6'], ['#f1d27a', '#e98a3b'], ['#b9a2d8', '#9fc0e8'], ['#f4efe6', '#e7a0a6']];
    const pal = palettes[variant % palettes.length]!;
    B.add('t', blob(0.28, 100 + variant, 0.12, 8, 6), '#75904f', T(0, 0.16, 0, 0, 0, 0, 1.2, 0.7, 1.2), { ...no, radialFrom: [0, 0.05, 0], radialBlend: 0.8, underside: 0.3 });
    const rnd = mulberry32(300 + variant);
    for (let k = 0; k < 6; k++) {
      const a = rnd() * Math.PI * 2;
      const r = rnd() * 0.32;
      const h = 0.25 + rnd() * 0.25;
      B.add('t', cyl(0.014, 0.016, h, 3, true), '#6f8f4d', T(Math.cos(a) * r, h / 2, Math.sin(a) * r), no);
      B.add('t', blob(0.08, 110 + k, 0.1, 5, 4), pal[k % 2]!, T(Math.cos(a) * r, h, Math.sin(a) * r, 0, 0, 0, 1, 0.6, 1), no, k % 2 ? MASK.petalB : MASK.petalA);
    }
  } else if (kind === 'reeds') {
    const rnd = mulberry32(400 + variant);
    for (let k = 0; k < 9; k++) {
      const a = rnd() * Math.PI * 2;
      const r = rnd() * 0.3;
      const h = 0.8 + rnd() * 0.7;
      B.add('t', cone(0.035, h, 4), new Color('#7f9a5c').lerp(new Color('#a3a86a'), rnd()), T(Math.cos(a) * r, h / 2, Math.sin(a) * r, 0, (rnd() - 0.5) * 0.25, (rnd() - 0.5) * 0.25), no);
      if (k % 3 === 0) B.add('t', cyl(0.035, 0.035, 0.22, 6), '#6e5242', T(Math.cos(a) * r, h * 0.85, Math.sin(a) * r), no);
    }
  } else {
    // grass tuft: a soft clump of short, broad blades (tinted per instance to the ground colour)
    const rnd = mulberry32(500 + variant);
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + rnd();
      const h = 0.16 + rnd() * 0.16;
      B.add('t', cone(0.08, h, 3), new Color(1, 1, 1).multiplyScalar(0.92 + 0.2 * (h / 0.32)), T(Math.cos(a) * 0.07, h / 2 - 0.02, Math.sin(a) * 0.07, a, Math.sin(a) * 0.3, Math.cos(a) * 0.3, 1, 1, 0.55), { ...no, jitter: 0, radialFrom: [0, -0.4, 0], radialBlend: 0.85 });
    }
  }
  return templateMask(B.g.build().get('t')!, m);
}

// ---------------------------------------------------------------------------
// Instancing helper
// ---------------------------------------------------------------------------

interface Inst {
  m: Matrix4;
  c: Color;
  /** Tree / bush / rock id (players can clear them: see natureMask). */
  id?: string;
  /** A Cove Meadow wildflower drift's flower (index into MEADOW_DRIFTS): hidden under pieces (MeadowDecor.tsx). */
  drift?: number;
  /** Spatial cell to draw it in (default: the cell it stands in). */
  cell?: string;
}

/** Instanced meshes split into spatial cells so frustum culling (main + shadow pass) works. */
const CELL = 36;
function makeInstanced(geo: BufferGeometry, mat: Material, list: Inst[], shadows: boolean, receive = true): InstancedMesh[] {
  const cells = new Map<string, Inst[]>();
  const p = new Vector3();
  for (const it of list) {
    p.setFromMatrixPosition(it.m);
    const k = it.cell ?? `${Math.floor(p.x / CELL)},${Math.floor(p.z / CELL)}`;
    let l = cells.get(k);
    if (!l) cells.set(k, (l = []));
    l.push(it);
  }
  const out: InstancedMesh[] = [];
  for (const items of cells.values()) {
    const mesh = new InstancedMesh(geo, mat, items.length);
    items.forEach((it, i) => {
      mesh.setMatrixAt(i, it.m);
      mesh.setColorAt(i, it.c);
      if (it.id) registerNatureSlot(it.id, mesh, i, it.m);
      if (it.drift !== undefined) {
        p.setFromMatrixPosition(it.m);
        registerDriftSlot(mesh, i, it.m, p.x, p.z, it.drift);
      }
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = shadows;
    mesh.receiveShadow = receive;
    mesh.computeBoundingSphere();
    out.push(mesh);
  }
  return out;
}

const tmpC = new Color();
function jitterColor(rnd: () => number, amt = 0.08, hue = 0.02): Color {
  return new Color().setHSL(0, 0, 1).offsetHSL(0, 0, 0).multiplyScalar(1 - amt + rnd() * amt * 2).offsetHSL((rnd() - 0.5) * hue, 0, 0);
}

function pathDist(x: number, z: number): number {
  let d = Infinity;
  for (const p of PATHS) d = Math.min(d, distanceToPolyline({ x, z }, p.points) - p.width / 2);
  return d;
}

/** Register a template for the season looks (one per template geometry; shared by its cell meshes). */
function seasonTemplate(key: string, kind: TemplateKind | 'pine', variant: number, t: MarkedTemplate): void {
  const attr = t.geo.attributes.color as BufferAttribute;
  const colour = attr.array as Float32Array;
  // Brief SL: flower templates also hand over their positions (the snowdrops' petal size).
  const posAttr = t.geo.attributes.position as BufferAttribute;
  const position = posAttr.array as Float32Array;
  const petals =
    kind === 'flowers'
      ? { position, baked: position.slice(), centre: t.centre, upload: () => void (posAttr.needsUpdate = true), bounds: () => t.geo.computeBoundingSphere() }
      : undefined;
  registerSeasonTemplate({ key, kind, variant, colour, baked: colour.slice(), mask: t.mask, shade: t.shade, upload: () => void (attr.needsUpdate = true), ...(petals ? { petals } : {}) });
}

registerDebugSection('seasonLook', seasonLookSnapshot);

export function Nature({ shadows, density }: { shadows: boolean; density: number }) {
  const meshes = useMemo(() => {
    resetNatureSlots();
    resetDriftSlots();
    resetSeasonTemplates();
    const out: InstancedMesh[] = [];
    const rnd = mulberry32(0xa11ce);
    // Trees: 2 variants per kind.
    const kinds: TreeKind[] = ['pine', 'oak', 'birch', 'fruit'];
    for (const kind of kinds) {
      for (let v = 0; v < 2; v++) {
        const list: Inst[] = [];
        TREES.forEach((t, idx) => {
          if (t.kind !== kind || idx % 2 !== v) return;
          const y = terrainHeight(t.position.x, t.position.z) - 0.05;
          const s = t.scale;
          const m = T(t.position.x, y, t.position.z, t.yaw, (rnd() - 0.5) * 0.06, (rnd() - 0.5) * 0.06, s * (0.95 + rnd() * 0.1), s * (0.92 + rnd() * 0.16), s * (0.95 + rnd() * 0.1));
          // The id lets a cleared tree hide (trunk, canopy and its shadow are this one instance).
          list.push({ m, c: jitterColor(rnd, 0.09, 0.03), id: t.id });
        });
        // Canopies cast but do not receive shadow-map shadows: low-poly self-shadowing
        // shows up as faceted dark patches; sculpted normals + baked AO give the form.
        const tpl = buildTree(kind, v);
        seasonTemplate(`${kind}${v}`, kind, v, tpl);
        out.push(...makeInstanced(tpl.geo, foliageMaterial, list, shadows, false));
      }
    }
    // Rocks.
    for (let v = 0; v < 3; v++) {
      const list: Inst[] = [];
      ROCKS.forEach((r, idx) => {
        if (idx % 3 !== v) return;
        const y = terrainHeight(r.position.x, r.position.z) - 0.1 * r.scale;
        list.push({ m: T(r.position.x, y, r.position.z, r.yaw, 0, 0, r.scale * 0.62, r.scale * 0.62, r.scale * 0.55), c: jitterColor(rnd, 0.08, 0.01), id: r.id });
      });
      out.push(...makeInstanced(rockGeometry(v * 7.3 + 1), barkMaterial, list, shadows));
    }
    const pave0 = { cell: 0, grain: 0, scale: 1 };
    // Bushes from data.
    const bushLists = new Map<string, Inst[]>();
    const pushB = (key: string, it: Inst) => {
      let l = bushLists.get(key);
      if (!l) bushLists.set(key, (l = []));
      l.push(it);
    };
    const sqC = getLocation('town_square').center;
    BUSHES.forEach((b, idx) => {
      const y = terrainHeight(b.position.x, b.position.z);
      if (y < 0.05 && b.kind !== 'reeds') return;
      // Decorative only: keep plazas, paths and terraces clear.
      if (Math.hypot(b.position.x - sqC.x, b.position.z - sqC.z) < 13.2) return;
      groundColor(b.position.x, b.position.z, y, tmpC, pave0);
      if (pave0.cell > 0.25 || pathDist(b.position.x, b.position.z) < 0.4) return;
      const s = b.scale;
      const m = T(b.position.x, Math.max(y, -0.2) - 0.03, b.position.z, rnd() * 6.28, 0, 0, s, s * (0.85 + rnd() * 0.3), s);
      const key = b.kind === 'flowers' ? `flowers${idx % 4}` : `${b.kind}${idx % 2}`;
      pushB(key, { m, c: jitterColor(rnd, 0.1, 0.03), id: b.id });
    });

    // Ground cover (non-solid): grass tufts tinted by the ground, wildflowers, woodland ferns.
    const woods = getLocation('woods');
    const square = getLocation('town_square');
    const unknown = getLocation('the_unknown');
    const pave = { cell: 0, grain: 0, scale: 1 };
    const tuftTarget = Math.round(1300 * density);
    const flowerTarget = Math.round(300 * density);
    const fernTarget = Math.round(160 * density);
    let tufts = 0;
    let flowers = 0;
    let ferns = 0;
    for (let attempt = 0; attempt < 40000 && (tufts < tuftTarget || flowers < flowerTarget || ferns < fernTarget); attempt++) {
      const x = -62 + rnd() * 126;
      const z = -78 + rnd() * 136;
      const inl = inlandDistance(x, z);
      if (inl < 2.2) continue;
      const h = terrainHeight(x, z);
      if (h < 0.3) continue;
      if (deckAt({ x, z }, -0.3)) continue;
      if (Math.hypot(x - square.center.x, z - square.center.z) < 12.8) continue;
      if (Math.hypot(x - unknown.center.x, z - unknown.center.z) < 6.2) continue;
      const pd = pathDist(x, z);
      if (pd < 0.15) continue;
      groundColor(x, z, h, tmpC, pave);
      if (pave.cell > 0.2 || pave.grain > 0.5) continue;
      if (collidesAt({ x, z }, 0.25)) continue;
      if (interiorAt({ x, z }, 0.4)) continue; // no grass on floorboards
      const inWoods = Math.hypot(x - woods.center.x, z - woods.center.z) < woods.radius + 3;
      const clump = fbm(x * 0.12 + 5, z * 0.12 - 3);
      const roll = rnd();
      if (inWoods && ferns < fernTarget && roll < 0.12) {
        ferns++;
        const s = 0.7 + rnd() * 0.6;
        pushB(`fern${ferns % 2}`, { m: T(x, h - 0.03, z, rnd() * 6.28, 0, 0, s), c: jitterColor(rnd, 0.1, 0.03) });
      } else if (!inWoods && flowers < flowerTarget && roll < 0.1 && clump > 0.55) {
        flowers++;
        const s = 0.5 + rnd() * 0.45;
        pushB(`flowers${flowers % 4}`, { m: T(x, h - 0.02, z, rnd() * 6.28, 0, 0, s), c: jitterColor(rnd, 0.1, 0.02) });
      } else if (tufts < tuftTarget && (clump > 0.48 || rnd() < 0.15)) {
        tufts++;
        const s = 0.8 + rnd() * 0.9;
        const c = tmpC.clone().multiplyScalar(1.06 + rnd() * 0.12);
        pushB(`tuft${tufts % 3}`, { m: T(x, h - 0.02, z, rnd() * 6.28, 0, 0, s * 1.2, s * (0.55 + rnd() * 0.4), s * 1.2), c });
      }
    }

    // Cove Meadow (cycle 05): grass tufts and a few wildflowers on the new land, by `landDistance`. Its
    // own seeded pass over the meadow's box (old-land points the pass above already covers are
    // skipped), so every tuft and flower on the old island stays exactly where it was.
    {
      const mr = mulberry32(0xc0de5);
      const target = Math.round(150 * density);
      let n = 0;
      for (let attempt = 0; attempt < 6000 && n < target; attempt++) {
        const x = -72 + mr() * 46;
        const z = 14 + mr() * 52;
        const roll = mr();
        const s = 0.8 + mr() * 0.9;
        const yaw = mr() * 6.28;
        const k = mr();
        if (inlandDistance(x, z) >= 2.2 || landDistance(x, z) < 2.2) continue;
        const h = terrainHeight(x, z);
        if (h < 0.3) continue;
        if (pathDist(x, z) < 0.15) continue;
        groundColor(x, z, h, tmpC, pave);
        if (pave.cell > 0.2 || pave.grain > 0.5) continue;
        if (collidesAt({ x, z }, 0.25)) continue;
        n++;
        const clump = fbm(x * 0.12 + 5, z * 0.12 - 3);
        if (roll < 0.1 && clump > 0.5) {
          pushB(`flowers${n % 4}`, { m: T(x, h - 0.02, z, yaw, 0, 0, s * 0.6), c: jitterColor(mr, 0.1, 0.02) });
        } else {
          const c = tmpC.clone().multiplyScalar(1.06 + k * 0.12);
          pushB(`tuft${n % 3}`, { m: T(x, h - 0.02, z, yaw, 0, 0, s * 1.2, s * (0.55 + k * 0.4), s * 1.2), c });
        }
      }
    }

    // Cove Meadow wildflower drifts (cycle 06): dense patches in the meadow's own colours, render-only, in
    // the existing flower meshes: a whole drift goes into one flower mesh that already exists (its own 36 m
    // cell's, else the nearest cell's that has one), so no mesh and no draw call is added. Their own seed,
    // after every pass above: nothing drawn before moves.
    {
      const cellOf = (x: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
      const keysIn = new Map<string, Set<string>>();
      const at = new Vector3();
      for (const [key, list] of bushLists) {
        if (!key.startsWith('flowers')) continue;
        for (const it of list) {
          at.setFromMatrixPosition(it.m);
          const c = cellOf(at.x, at.z);
          let k = keysIn.get(c);
          if (!k) keysIn.set(c, (k = new Set()));
          k.add(key);
        }
      }
      // sea-pink (pink + white), buttercup (yellow + orange), clover (white + pink, then lilac)
      const PREFER = [['flowers0', 'flowers3'], ['flowers1'], ['flowers3', 'flowers2', 'flowers0']] as const;
      const dr = mulberry32(0xd71f7);
      const per = Math.max(4, Math.round(7 * density));
      const cells = [...keysIn.keys()].map((k) => ({ k, i: Number(k.split(',')[0]), j: Number(k.split(',')[1]) }));
      MEADOW_DRIFTS.forEach(([cx, cz, palette], di) => {
        const ci = Math.floor(cx / CELL);
        const cj = Math.floor(cz / CELL);
        // Nearest cell with a flower mesh (its own first), and the best palette that mesh has.
        const near = cells.map((c) => ({ ...c, d: Math.hypot(c.i - ci, c.j - cj) })).sort((p, q) => p.d - q.d);
        const pick = near.find((c) => PREFER[palette]!.some((k) => keysIn.get(c.k)!.has(k))) ?? near[0];
        const have = pick ? keysIn.get(pick.k)! : new Set<string>();
        const key = PREFER[palette]!.find((k) => have.has(k)) ?? [...have][0] ?? PREFER[palette]![0]!;
        const cell = pick?.k;
        const tilt = dr() * Math.PI;
        let n = 0;
        for (let attempt = 0; attempt < per * 6 && n < per; attempt++) {
          const a = dr() * Math.PI * 2;
          const r = Math.sqrt(dr()) * 0.9;
          const ox = Math.cos(a) * r * 1.9;
          const oz = Math.sin(a) * r * 1.25;
          const x = cx + ox * Math.cos(tilt) - oz * Math.sin(tilt);
          const z = cz + ox * Math.sin(tilt) + oz * Math.cos(tilt);
          const yaw = dr() * 6.28;
          const s = 0.5 + dr() * 0.4;
          const h = terrainHeight(x, z);
          if (h < 0.3 || landDistance(x, z) < 1.2 || pathDist(x, z) < 0.3) continue;
          n++;
          pushB(key, { m: T(x, h - 0.02, z, yaw, 0, 0, s), c: jitterColor(dr, 0.08, 0.015), drift: di, ...(cell ? { cell } : {}) });
        }
      });
    }

    // No tuft or flower stands inside a gatepost or lantern post (render-only: removing one moves no other).
    const inPost = (m: Matrix4) => {
      const q = new Vector3().setFromMatrixPosition(m);
      return MEADOW_DECOR.some((d) => Math.hypot(q.x - d.position.x, q.z - d.position.z) < (d.kind === 'gatepost' ? 0.38 : 0.16));
    };
    for (const [key, list] of bushLists) bushLists.set(key, list.filter((it) => it.id !== undefined || !inPost(it.m)));

    for (const [key, list] of bushLists) {
      const kind = key.replace(/\d+$/, '') as 'shrub' | 'fern' | 'flowers' | 'reeds' | 'tuft';
      const variant = Number(key.match(/\d+$/)?.[0] ?? 0);
      const mat = kind === 'shrub' ? foliageMaterial : plantMaterial;
      const tpl = bushTemplate(kind, variant);
      // Brief TW: wildflowers (petals, share) and grass tufts (straw) follow the season; other bushes never.
      if (kind === 'flowers' || kind === 'tuft') seasonTemplate(key, kind, variant, tpl);
      const made = makeInstanced(tpl.geo, mat, list, shadows && kind === 'shrub', kind !== 'shrub' && kind !== 'fern');
      if (kind === 'flowers') for (const mesh of made) registerFlowerMesh(mesh, mesh.count);
      out.push(...made);
    }
    void DECKS;
    return out;
  }, [shadows, density]);

  // Brief TW: the season look (seasonLook.ts), after the first payload with a phase and never in the world's
  // first frame; a rebuilt set of templates (resetSeasonTemplates) is re-applied on the next frame.
  const frames = useRef(0);
  useFrame(() => {
    if (frames.current < 2) {
      frames.current++;
      return;
    }
    seasonLookFrame(env.seasonPhase, env.seasonPhaseProgress);
  });

  return (
    <group name="nature">
      {meshes.map((m, i) => (
        <primitive key={i} object={m} />
      ))}
      <MeadowDecor shadows={shadows} />
    </group>
  );
}
