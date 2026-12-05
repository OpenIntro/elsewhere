/**
 * Trees, rocks and bushes from shared data (TREES/ROCKS/BUSHES — positions
 * match collision), plus non-solid ground cover (grass tufts, wildflowers,
 * extra ferns). Everything is instanced: one InstancedMesh per template.
 *
 * Cycle 09 (Brief TW) — the land follows the seasons (seasonLook.ts rules, the server's phase): when the
 * phase or its 0.05 progress step changes (never per frame, never in the world's first frame) deciduous
 * canopies, ferns, shrubs and grass tufts get new instance colours (one colour upload per mesh), the
 * wildflowers are zero-scaled out of season (one matrix upload per mesh; the meadow's drifts through
 * MeadowDecor.tsx), and snowdrops, crocuses, daffodils and blossom show: extra render-only instances of the
 * existing flower and shrub templates, appended at the END of existing meshes (instance order and ids of
 * everything else unchanged), only inside each mesh's own bounding sphere (so frustum culling, and with it
 * the draw calls of any view, are unchanged), drawn only while in season (`mesh.count` covers them only
 * then). Caps: +3,000 on `high`, +1,500 on `phone`, none on `safe` (EXTRA_CAPS). No new mesh, material,
 * program or draw call. Read-only snapshot().seasonLook.
 */
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { BufferAttribute, Color, InstancedMesh, LatheGeometry, Matrix4, Sphere, SphereGeometry, Vector2, Vector3, type BufferGeometry, type Material } from 'three';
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
import { MEADOW_DRIFTS, MeadowDecor, driftSeasonStats, registerDriftSlot, resetDriftSlots, setDriftSeasonOff } from './MeadowDecor.js';
import { natureHiddenId, onNatureHiddenChange, registerNatureSlot, resetNatureSlots } from './natureMask.js';
import { useCurrentTier, type GfxTier } from '../game/gfxTier.js';
import { registerDebugSection } from '../net/index.js';
import { seasonPhaseNow } from '../net/weather.js';
import { EXTRA_KINDS, EXTRA_TINT, extraBudget, seasonLookFor, seasonStepKey, strawAmount, strawInto, type ExtraKind, type Rgb, type SeasonLook } from './seasonLook.js';
import { barkMaterial, foliageMaterial, plantMaterial } from './materials.js';
import { fbm, groundColor, vnoise } from './Terrain.js';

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

function buildTree(kind: TreeKind, variant: number): BufferGeometry {
  const B = new GeoBuilder(77 + variant * 13);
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
      B.add('t', blob(r, k + variant * 7, 0.1, 12, 8), col, T(x, y, z, k), { ...no, jitter: 0, radialFrom: [0, 3.0, 0], radialBlend: 0.78, underside: 0.34 });
    });
  } else if (kind === 'birch') {
    B.add('t', cyl(0.1, 0.15, 3.4, 8), '#e9e4d8', T(0, 1.7, 0, 0, 0.03, 0.02), no);
    for (let k = 0; k < 4; k++) B.add('t', cyl(0.12, 0.13, 0.07, 6, true), '#4a4440', T(0, 0.5 + k * 0.65, 0, k, 0, 0, 1, 1, 0.6 + (k % 3) * 0.2), no);
    const blobs: [number, number, number, number][] = [[0, 3.6, 0, 0.95], [0.45, 3.1, 0.2, 0.75], [-0.4, 3.2, -0.15, 0.78], [0.05, 4.25, 0.05, 0.7]];
    const bcol = new Color('#a6ab6c');
    blobs.forEach(([x, y, z, r], k) => {
      B.add('t', blob(r, 20 + k + variant * 5, 0.1, 11, 8), bcol, T(x, y, z, k, 0, 0, 1, 1.25, 1), { ...no, jitter: 0, radialFrom: [0, 3.5, 0], radialBlend: 0.78, underside: 0.32 });
    });
  } else {
    B.add('t', cyl(0.14, 0.24, 1.5, 8), bark, T(0, 0.75, 0, 0, 0.05, 0), { ...no, grad: 0.3 });
    const fr = { ...no, jitter: 0, radialFrom: [0, 2.2, 0] as [number, number, number], radialBlend: 0.78, underside: 0.32 };
    B.add('t', blob(1.3, 40 + variant, 0.1, 12, 8), '#83995b', T(0, 2.3, 0), fr);
    B.add('t', blob(0.8, 41 + variant, 0.1, 10, 7), '#83995b', T(0.7, 2.0, 0.3), fr);
    B.add('t', blob(0.75, 42 + variant, 0.1, 10, 7), '#83995b', T(-0.6, 2.1, -0.4), fr);
    const rnd = mulberry32(99 + variant);
    for (let k = 0; k < 8; k++) {
      const a = rnd() * Math.PI * 2;
      const y = 1.7 + rnd() * 1.4;
      const rr = Math.sqrt(Math.max(0, 1.3 * 1.3 - (y - 2.3) ** 2)) * 0.98;
      B.add('t', cyl(0.12, 0.12, 0.2, 5), k % 4 ? '#c0473a' : '#d9a03f', T(Math.cos(a) * rr, y, Math.sin(a) * rr, 0, 0, 0, 1, 0.9, 1), no);
    }
  }
  return B.build().get('t')!;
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

function bushGeometry(kind: 'shrub' | 'fern' | 'flowers' | 'reeds' | 'tuft', variant = 0): BufferGeometry {
  const B = new GeoBuilder(200 + variant);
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
      B.add('t', blob(0.08, 110 + k, 0.1, 5, 4), pal[k % 2]!, T(Math.cos(a) * r, h, Math.sin(a) * r, 0, 0, 0, 1, 0.6, 1), no);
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
  return B.build().get('t')!;
}

// ---------------------------------------------------------------------------
// Instancing helper
// ---------------------------------------------------------------------------

/** Brief TW: how an instance's colour follows the season (absent: never changes). */
type TintClass = 'canopy' | 'canopyAlt' | 'fern' | 'shrub' | 'tuft';
const TINT_CLASSES: readonly TintClass[] = ['canopy', 'canopyAlt', 'fern', 'shrub', 'tuft'];

interface Inst {
  m: Matrix4;
  c: Color;
  /** Brief TW: season colour class. */
  tint?: TintClass;
  /** Brief TW: an existing wildflower (zero-scaled out of season). Drift flowers are MeadowDecor's. */
  wild?: boolean;
  /** Brief TW: an extra seasonal instance (appended after every existing one). */
  extra?: ExtraKind;
  /** Brief TW: the tree an extra (blossom) belongs to: hidden while that tree is cleared. */
  owner?: string;
  /** Tree / bush / rock id (players can clear them: see natureMask). */
  id?: string;
  /** A Cove Meadow wildflower drift's flower (index into MEADOW_DRIFTS): hidden under pieces (MeadowDecor.tsx). */
  drift?: number;
  /** Spatial cell to draw it in (default: the cell it stands in). */
  cell?: string;
}

/** Instanced meshes split into spatial cells so frustum culling (main + shadow pass) works. */
const CELL = 36;

// ---------------------------------------------------------------------------
// Brief TW: the season registry (what Nature's meshes hold that the season changes)
// ---------------------------------------------------------------------------

interface SeasonSlot {
  index: number;
  matrix: Matrix4;
  /** Cleared-with id (a flower bush's own id, a blossom's tree). */
  id?: string;
  /** Extra kind (absent: an existing wildflower). */
  kind?: ExtraKind;
  shown: boolean;
}
interface SeasonMesh {
  mesh: InstancedMesh;
  /** Existing instances (drawn always); `cap` = base + extras (drawn while any extra is in season). */
  base: number;
  cap: number;
  /** Tinted instances: index, class (TINT_CLASSES index) and own colour (rgb). */
  tint: { index: Uint32Array; cls: Uint8Array; rgb: Float32Array } | null;
  wild: SeasonSlot[];
  extras: SeasonSlot[];
}
interface SeasonState {
  meshes: SeasonMesh[];
  byId: Map<string, { sm: SeasonMesh; slot: SeasonSlot }[]>;
  tier: GfxTier;
  budget: Record<ExtraKind, number>;
  placed: Record<ExtraKind, number>;
  /** ms the extras' placement took at build. */
  buildMs: number;
  look: SeasonLook | null;
  key: string | null;
  appliedAt: number | null;
  /** The world frame (0 = the first) the current look was applied in. */
  appliedFrame: number | null;
  changes: number;
  colourUploads: number;
  matrixUploads: number;
  lastApplyMs: number;
}
const emptyKinds = (): Record<ExtraKind, number> => ({ snowdrop: 0, crocus: 0, daffodil: 0, blossom: 0 });
function newSeasonState(tier: GfxTier): SeasonState {
  return { meshes: [], byId: new Map(), tier, budget: extraBudget(tier), placed: emptyKinds(), buildMs: 0, look: null, key: null, appliedAt: null, appliedFrame: null, changes: 0, colourUploads: 0, matrixUploads: 0, lastApplyMs: 0 };
}
let season: SeasonState = newSeasonState('high');

const ZERO = new Matrix4().makeScale(0, 0, 0);
const _sp = new Sphere();
/** The bounding sphere three's InstancedMesh.computeBoundingSphere gives these instances (same computation). */
function sphereOf(geo: BufferGeometry, items: readonly Inst[]): Sphere {
  if (!geo.boundingSphere) geo.computeBoundingSphere();
  const out = new Sphere();
  out.makeEmpty();
  for (const it of items) {
    _sp.copy(geo.boundingSphere!).applyMatrix4(it.m);
    out.union(_sp);
  }
  return out;
}

/**
 * Brief TW: `extras` = candidate extra instances for this template; each cell's mesh takes (and removes from
 * the pool) the ones that lie wholly inside its own bounding sphere, appended after its existing instances.
 */
function makeInstanced(geo: BufferGeometry, mat: Material, list: Inst[], shadows: boolean, receive = true, extras: Inst[] = []): InstancedMesh[] {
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
    const sphere = sphereOf(geo, items);
    const mine: Inst[] = [];
    for (let i = 0; i < extras.length; i++) {
      const e = extras[i]!;
      if (season.placed[e.extra!] >= season.budget[e.extra!]) continue;
      _sp.copy(geo.boundingSphere!).applyMatrix4(e.m);
      if (_sp.center.distanceTo(sphere.center) + _sp.radius <= sphere.radius) {
        mine.push(e);
        season.placed[e.extra!]++;
        extras.splice(i--, 1);
      }
    }
    const all = mine.length ? [...items, ...mine] : items;
    const mesh = new InstancedMesh(geo, mat, all.length);
    const sm: SeasonMesh = { mesh, base: items.length, cap: all.length, tint: null, wild: [], extras: [] };
    const tinted: number[] = [];
    all.forEach((it, i) => {
      mesh.setColorAt(i, it.c);
      if (it.extra) {
        mesh.setMatrixAt(i, ZERO);
        const slot: SeasonSlot = { index: i, matrix: it.m.clone(), kind: it.extra, shown: false, ...(it.owner ? { id: it.owner } : {}) };
        sm.extras.push(slot);
        if (it.owner) addById(it.owner, sm, slot);
        return;
      }
      mesh.setMatrixAt(i, it.m);
      if (it.id) registerNatureSlot(it.id, mesh, i, it.m);
      if (it.drift !== undefined) {
        p.setFromMatrixPosition(it.m);
        registerDriftSlot(mesh, i, it.m, p.x, p.z, it.drift);
      }
      if (it.wild) {
        const slot: SeasonSlot = { index: i, matrix: it.m.clone(), shown: true, ...(it.id ? { id: it.id } : {}) };
        sm.wild.push(slot);
        if (it.id) addById(it.id, sm, slot);
      }
      if (it.tint) tinted.push(i);
    });
    if (tinted.length) {
      const t = { index: new Uint32Array(tinted), cls: new Uint8Array(tinted.length), rgb: new Float32Array(tinted.length * 3) };
      tinted.forEach((i, k) => {
        const it = all[i]!;
        t.cls[k] = TINT_CLASSES.indexOf(it.tint!);
        t.rgb[k * 3] = it.c.r;
        t.rgb[k * 3 + 1] = it.c.g;
        t.rgb[k * 3 + 2] = it.c.b;
      });
      sm.tint = t;
    }
    // Only the existing instances are drawn until an extra is in season.
    mesh.count = sm.base;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = shadows;
    mesh.receiveShadow = receive;
    // The existing instances' sphere (what computeBoundingSphere gave before): every extra lies inside it.
    mesh.boundingSphere = sphere;
    if (sm.tint || sm.wild.length || sm.extras.length) season.meshes.push(sm);
    out.push(mesh);
  }
  return out;
}

function addById(id: string, sm: SeasonMesh, slot: SeasonSlot): void {
  let l = season.byId.get(id);
  if (!l) season.byId.set(id, (l = []));
  l.push({ sm, slot });
}

/** Should this slot be drawn under this look (and the cleared set)? */
function slotShown(slot: SeasonSlot, look: SeasonLook): boolean {
  if (slot.id && natureHiddenId(slot.id)) return false;
  return slot.kind ? look.extras[slot.kind] : look.wildflowers;
}

const _tc = new Float32Array(3);
/** Apply one look to every registered mesh: one colour and at most one matrix upload per mesh. */
function applySeason(look: SeasonLook): void {
  const t0 = performance.now();
  const mult: Record<Exclude<TintClass, 'tuft'>, Rgb> = { canopy: look.canopy, canopyAlt: look.canopyAlt, fern: look.fern, shrub: look.shrub };
  const straw = strawAmount(look.grassTint);
  for (const sm of season.meshes) {
    const mesh = sm.mesh;
    if (sm.tint && mesh.instanceColor) {
      const arr = mesh.instanceColor.array as Float32Array;
      const { index, cls, rgb } = sm.tint;
      for (let k = 0; k < index.length; k++) {
        const j = index[k]! * 3;
        const c = TINT_CLASSES[cls[k]!]!;
        if (c === 'tuft') {
          strawInto(_tc, 0, rgb[k * 3]!, rgb[k * 3 + 1]!, rgb[k * 3 + 2]!, straw);
          arr[j] = _tc[0]!;
          arr[j + 1] = _tc[1]!;
          arr[j + 2] = _tc[2]!;
        } else {
          const m = mult[c];
          arr[j] = rgb[k * 3]! * m[0];
          arr[j + 1] = rgb[k * 3 + 1]! * m[1];
          arr[j + 2] = rgb[k * 3 + 2]! * m[2];
        }
      }
      mesh.instanceColor.needsUpdate = true;
      season.colourUploads++;
    }
    let dirty = false;
    let anyExtra = false;
    for (const list of [sm.wild, sm.extras]) {
      for (const slot of list) {
        const show = slotShown(slot, look);
        if (show && slot.kind) anyExtra = true;
        if (show === slot.shown) continue;
        slot.shown = show;
        mesh.setMatrixAt(slot.index, show ? slot.matrix : ZERO);
        dirty = true;
      }
    }
    mesh.count = anyExtra ? sm.cap : sm.base;
    if (dirty) {
      mesh.instanceMatrix.needsUpdate = true;
      season.matrixUploads++;
    }
  }
  setDriftSeasonOff(!look.wildflowers);
  season.lastApplyMs = Math.round((performance.now() - t0) * 100) / 100;
}

/** A flower bush or a tree was cleared / grew back (natureMask wrote its matrix): keep the season's rule. */
function reapplyIds(ids: readonly string[]): void {
  const look = season.look;
  if (!look) return;
  for (const id of ids) {
    for (const { sm, slot } of season.byId.get(id) ?? []) {
      const show = slotShown(slot, look);
      slot.shown = show;
      sm.mesh.setMatrixAt(slot.index, show ? slot.matrix : ZERO);
      sm.mesh.instanceMatrix.needsUpdate = true;
      if (show && slot.kind) sm.mesh.count = sm.cap;
    }
  }
}

registerDebugSection('seasonLook', () => {
  const shown = emptyKinds();
  let wildTotal = 0;
  let wildShown = 0;
  let drawnExtras = 0;
  for (const sm of season.meshes) {
    for (const s of sm.extras) if (s.shown) shown[s.kind!]++;
    if (sm.mesh.count > sm.base) drawnExtras += sm.mesh.count - sm.base;
    wildTotal += sm.wild.length;
    wildShown += sm.wild.filter((s) => s.shown).length;
  }
  const look = season.look;
  return {
    /** The phase the land shows (null: none applied yet, or the server sends none: the summer look). */
    phase: look?.phase ?? null,
    progress: look?.progress ?? null,
    key: season.key,
    applied: season.appliedAt !== null,
    appliedAtFrame: season.appliedFrame,
    grassTint: look?.grassTint ?? 1,
    wildflowers: look?.wildflowers ?? true,
    canopy: look?.canopy ?? [1, 1, 1],
    wild: { total: wildTotal, shown: wildShown },
    drifts: driftSeasonStats(),
    tier: season.tier,
    budget: season.budget,
    /** Extra instances placed in existing meshes (capacity), shown now, and drawn now (incl. zero-scaled ones in drawn meshes). */
    placed: season.placed,
    extrasPlaced: EXTRA_KINDS.reduce((n, k) => n + season.placed[k], 0),
    shown,
    extrasShown: EXTRA_KINDS.reduce((n, k) => n + shown[k], 0),
    extrasDrawn: drawnExtras,
    meshes: season.meshes.length,
    changes: season.changes,
    colourUploads: season.colourUploads,
    matrixUploads: season.matrixUploads,
    lastApplyMs: season.lastApplyMs,
    buildMs: season.buildMs,
    /** Where each extra kind is densest (8 m cells: centroid and count, top 3), for screenshots and QA. */
    hot: extraHotspots(),
  };
});

const hotPos = new Vector3();
function extraHotspots(): Record<ExtraKind, { x: number; z: number; n: number }[]> {
  const cells = new Map<string, { kind: ExtraKind; x: number; z: number; n: number }>();
  for (const sm of season.meshes)
    for (const s of sm.extras) {
      hotPos.setFromMatrixPosition(s.matrix);
      const key = `${s.kind}:${Math.floor(hotPos.x / 8)}:${Math.floor(hotPos.z / 8)}`;
      const c = cells.get(key) ?? { kind: s.kind!, x: 0, z: 0, n: 0 };
      c.x += hotPos.x;
      c.z += hotPos.z;
      c.n++;
      cells.set(key, c);
    }
  const out = { snowdrop: [], crocus: [], daffodil: [], blossom: [] } as Record<ExtraKind, { x: number; z: number; n: number }[]>;
  for (const c of cells.values()) out[c.kind].push({ x: Math.round((c.x / c.n) * 10) / 10, z: Math.round((c.z / c.n) * 10) / 10, n: c.n });
  for (const k of EXTRA_KINDS) out[k] = out[k].sort((a, b) => b.n - a.n).slice(0, 3);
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

/** Brief TW: ground flowers as extra instances of the existing flower templates (by palette). */
const EXTRA_FLOWER: Readonly<Record<Exclude<ExtraKind, 'blossom'>, { key: string; size: readonly [number, number]; per: readonly [number, number]; spread: number; woods: boolean }>> = {
  // white heads (the white / pink palette), small, in tight clumps, woods too
  // (QA rework: larger and fuller than first built, so late winter reads apart from deep winter at a glance)
  snowdrop: { key: 'flowers3', size: [0.44, 0.6], per: [9, 15], spread: 1.4, woods: true },
  // lilac / blue
  crocus: { key: 'flowers2', size: [0.32, 0.46], per: [7, 13], spread: 1.4, woods: false },
  // yellow / orange, taller
  daffodil: { key: 'flowers1', size: [0.5, 0.72], per: [5, 9], spread: 1.0, woods: false },
};
/** Pool size × the kind's budget (the meshes take those inside their own bounding spheres, up to the budget). */
const EXTRA_POOL = 1.25;

/**
 * Brief TW: candidate extra instances by template key — clumps of snowdrops, crocuses and daffodils around
 * existing wildflowers of the same template (so they fall inside that flower mesh's bounding sphere), on
 * open ground by the ground cover's own rules (no path, plaza, deck, collider or interior); blossom clumps
 * in the canopies of the deciduous trees. Their own seed, render-only, never solid.
 */
function seasonExtras(budget: Record<ExtraKind, number>, existing: ReadonlyMap<string, readonly Inst[]>): Map<string, Inst[]> {
  const out = new Map<string, Inst[]>();
  const push = (key: string, it: Inst) => {
    let l = out.get(key);
    if (!l) out.set(key, (l = []));
    l.push(it);
  };
  const rnd = mulberry32(0xa11ce ^ 0x5ea50);
  const woods = getLocation('woods');
  const square = getLocation('town_square');
  const unknown = getLocation('the_unknown');
  const pave = { cell: 0, grain: 0, scale: 1 };
  const inWoods = (x: number, z: number) => Math.hypot(x - woods.center.x, z - woods.center.z) < woods.radius + 3;
  const ok = (x: number, z: number, h: number): boolean => {
    if (h < 0.3 || landDistance(x, z) < 2.2) return false;
    if (Math.hypot(x - square.center.x, z - square.center.z) < 12.8) return false;
    if (Math.hypot(x - unknown.center.x, z - unknown.center.z) < 6.2) return false;
    if (deckAt({ x, z }, -0.3)) return false;
    if (pathDist(x, z) < 0.3) return false;
    groundColor(x, z, h, tmpC, pave);
    if (pave.cell > 0.2 || pave.grain > 0.5) return false;
    if (collidesAt({ x, z }, 0.25)) return false;
    return !interiorAt({ x, z }, 0.4);
  };
  const tinted = (k: ExtraKind, r: () => number) => {
    const t = EXTRA_TINT[k];
    const j = 0.94 + r() * 0.12;
    return new Color(t[0] * j, t[1] * j, t[2] * j);
  };
  for (const kind of ['snowdrop', 'crocus', 'daffodil'] as const) {
    const f = EXTRA_FLOWER[kind];
    const want = Math.ceil(budget[kind] * EXTRA_POOL);
    // Clump centres: the template's own wildflowers (not the drifts: those sit in another cell's mesh).
    const centres = (existing.get(f.key) ?? []).filter((it) => it.drift === undefined && !it.extra).map((it) => new Vector3().setFromMatrixPosition(it.m));
    if (!centres.length || want <= 0) continue;
    let n = 0;
    for (let attempt = 0; attempt < 2000 && n < want; attempt++) {
      const c = centres[Math.floor(rnd() * centres.length)]!;
      const cx = c.x + (rnd() - 0.5) * 3;
      const cz = c.z + (rnd() - 0.5) * 3;
      const per = f.per[0] + Math.floor(rnd() * (f.per[1] - f.per[0] + 1));
      if (!f.woods && inWoods(cx, cz)) continue;
      let placed = 0;
      for (let j = 0; j < per * 2 && placed < per && n < want; j++) {
        const a = rnd() * Math.PI * 2;
        const r = Math.sqrt(rnd()) * f.spread;
        const x = cx + Math.cos(a) * r;
        const z = cz + Math.sin(a) * r;
        const yaw = rnd() * 6.28;
        const s = f.size[0] + rnd() * (f.size[1] - f.size[0]);
        const h = terrainHeight(x, z);
        if (!ok(x, z, h)) continue;
        placed++;
        n++;
        push(f.key, { m: T(x, h - 0.02, z, yaw, 0, 0, s), c: tinted(kind, rnd), extra: kind });
      }
    }
  }
  // Blossom: clumps of the shrub template, pink-white, on the canopy's upper surface.
  const CANOPY: Partial<Record<TreeKind, { y: number; r: number }>> = { oak: { y: 3.05, r: 1.55 }, birch: { y: 3.7, r: 1.0 }, fruit: { y: 2.3, r: 1.3 } };
  const want = Math.ceil(budget.blossom * EXTRA_POOL);
  let n = 0;
  TREES.forEach((t, idx) => {
    const c = CANOPY[t.kind];
    if (!c || n >= want) return;
    const y0 = terrainHeight(t.position.x, t.position.z) - 0.05;
    const clumps = (t.kind === 'fruit' ? 6 : 3) + Math.floor(rnd() * 4) + (idx % 2);
    for (let k = 0; k < clumps && n < want; k++) {
      const a = rnd() * Math.PI * 2;
      const el = 0.15 + rnd() * 0.6;
      const r = c.r * t.scale * 0.85;
      const s = (0.42 + rnd() * 0.22) * t.scale * (t.kind === 'birch' ? 0.8 : 1);
      const x = t.position.x + Math.cos(a) * Math.cos(el) * r;
      const z = t.position.z + Math.sin(a) * Math.cos(el) * r;
      const y = y0 + c.y * t.scale + Math.sin(el) * r * 0.7 - 0.25 * s;
      n++;
      push(`shrub${n % 2}`, { m: T(x, y, z, rnd() * 6.28, 0, 0, s, s * 0.8, s), c: tinted('blossom', rnd), extra: 'blossom', owner: t.id });
    }
  });
  return out;
}

export function Nature({ shadows, density }: { shadows: boolean; density: number }) {
  const tier = useCurrentTier();
  const meshes = useMemo(() => {
    resetNatureSlots();
    resetDriftSlots();
    // Brief TW: a fresh season registry (the next frame applies the current phase to the new meshes).
    season = newSeasonState(tier);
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
          // Brief TW: deciduous canopies follow the season (a third of them rust rather than gold in autumn).
          const tint: TintClass | undefined = kind === 'pine' ? undefined : idx % 3 === 1 ? 'canopyAlt' : 'canopy';
          list.push({ m, c: jitterColor(rnd, 0.09, 0.03), id: t.id, ...(tint ? { tint } : {}) });
        });
        // Canopies cast but do not receive shadow-map shadows: low-poly self-shadowing
        // shows up as faceted dark patches; sculpted normals + baked AO give the form.
        out.push(...makeInstanced(buildTree(kind, v), foliageMaterial, list, shadows, false));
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
      const st: Partial<Inst> = b.kind === 'flowers' ? { wild: true } : b.kind === 'shrub' ? { tint: 'shrub' } : b.kind === 'fern' ? { tint: 'fern' } : {};
      pushB(key, { m, c: jitterColor(rnd, 0.1, 0.03), id: b.id, ...st });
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
        pushB(`fern${ferns % 2}`, { m: T(x, h - 0.03, z, rnd() * 6.28, 0, 0, s), c: jitterColor(rnd, 0.1, 0.03), tint: 'fern' });
      } else if (!inWoods && flowers < flowerTarget && roll < 0.1 && clump > 0.55) {
        flowers++;
        const s = 0.5 + rnd() * 0.45;
        pushB(`flowers${flowers % 4}`, { m: T(x, h - 0.02, z, rnd() * 6.28, 0, 0, s), c: jitterColor(rnd, 0.1, 0.02), wild: true });
      } else if (tufts < tuftTarget && (clump > 0.48 || rnd() < 0.15)) {
        tufts++;
        const s = 0.8 + rnd() * 0.9;
        const c = tmpC.clone().multiplyScalar(1.06 + rnd() * 0.12);
        pushB(`tuft${tufts % 3}`, { m: T(x, h - 0.02, z, rnd() * 6.28, 0, 0, s * 1.2, s * (0.55 + rnd() * 0.4), s * 1.2), c, tint: 'tuft' });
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
          pushB(`flowers${n % 4}`, { m: T(x, h - 0.02, z, yaw, 0, 0, s * 0.6), c: jitterColor(mr, 0.1, 0.02), wild: true });
        } else {
          const c = tmpC.clone().multiplyScalar(1.06 + k * 0.12);
          pushB(`tuft${n % 3}`, { m: T(x, h - 0.02, z, yaw, 0, 0, s * 1.2, s * (0.55 + k * 0.4), s * 1.2), c, tint: 'tuft' });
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

    // Brief TW: the season's extra instances (their own seed, after everything above: nothing drawn moves).
    const te = performance.now();
    const extras = seasonExtras(season.budget, bushLists);
    for (const l of extras.values()) for (let i = l.length - 1; i >= 0; i--) if (inPost(l[i]!.m)) l.splice(i, 1);
    season.buildMs = Math.round((performance.now() - te) * 10) / 10;

    for (const [key, list] of bushLists) {
      const kind = key.replace(/\d+$/, '') as 'shrub' | 'fern' | 'flowers' | 'reeds' | 'tuft';
      const variant = Number(key.match(/\d+$/)?.[0] ?? 0);
      const mat = kind === 'shrub' ? foliageMaterial : plantMaterial;
      out.push(...makeInstanced(bushGeometry(kind, variant), mat, list, shadows && kind === 'shrub', kind !== 'shrub' && kind !== 'fern', extras.get(key) ?? []));
    }
    void DECKS;
    return out;
  }, [shadows, density, tier]);

  // Brief TW: follow the server's phase. A cheap key compare per frame; the work only when the phase or its
  // 0.05 step changes (or the meshes were rebuilt); never in the world's first frame.
  const frames = useRef(0);
  useFrame(() => {
    if (frames.current++ === 0) return;
    const ph = seasonPhaseNow();
    const key = seasonStepKey(ph.phase, ph.progress);
    if (key === season.key) return;
    const look = seasonLookFor(ph.phase, ph.progress);
    applySeason(look);
    season.look = look;
    season.key = key;
    season.appliedAt = performance.now();
    season.appliedFrame = frames.current - 1;
    season.changes++;
  });
  useEffect(() => onNatureHiddenChange(reapplyIds), []);

  return (
    <group name="nature">
      {meshes.map((m, i) => (
        <primitive key={i} object={m} />
      ))}
      <MeadowDecor shadows={shadows} />
    </group>
  );
}
