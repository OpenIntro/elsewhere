/**
 * Renders every player-built piece (inside the Canvas):
 *  - one InstancedMesh per (kind, variant, material bucket) → hundreds of
 *    pieces cost a few dozen draw calls; shadows like the rest of the world;
 *  - window glass glows at night via the world's window shader, lamp glass
 *    and halos follow the world clock (env.glow);
 *  - upper storeys and roofs near and above the local player fade out
 *    (dithered, per instance) so a roof never hides you;
 *  - built interiors: inside a room of built pieces (shared `trackEnclosure`,
 *    with doorway hysteresis) everything above your storey goes completely,
 *    the room's camera-facing walls drop to 0.95 m stubs (per-instance hard
 *    cut `aCut`, eased) and the mounts on them go too; far walls and the
 *    furniture stay whole. Per viewer, no extra draw calls;
 *  - sign boards get their text drawn on a small canvas texture;
 *  - the build ghost (green = valid / red = refused) and the selected piece
 *    highlight of the remove tool.
 */
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import {
  Box3,
  BoxGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  Frustum,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  PointLight,
  RingGeometry,
  SRGBColorSpace,
  Sphere,
  Vector3,
  type BufferGeometry,
  type Camera,
  type Material,
} from 'three';
import { CONFIG, NO_ENCLOSURE, PIECES, footprintOf, groundHeight, trackEnclosure, type EnclosureTrack, type PieceKind, type PieceRecord } from '@elsewhere/shared';
import { installFrameSection, meterFrame } from '../game/perf.js';
import { registerDebugQuery, registerDebugSection } from '../net/index.js';
import { runtime } from '../state/runtime.js';
import { makeBillboards } from '../world/billboard.js';
import { env } from '../world/env.js';
import { CUT_STUB, cutawayView, planCutaway, storeyProbeY } from './builtCutaway.js';
import { shadowBoxReachesView, shadowReachesView } from './shadowCull.js';
import { CUT_OFFSET, GHOST_BAD, GHOST_BAD_EMISSIVE, GHOST_OK, GHOST_OK_EMISSIVE, ghostMaterial, lampGlassMaterial, pieceDepthMaterial, pieceGlassMaterial, pieceMaterial } from './materials.js';
import { SIGN_FACE, templateFor, templateTriangles, type Bucket } from './meshes.js';
import { CLOCK_FACE, GLOW_AT, TEXT_FACES } from './meshes2.js';
import { MENU_FACES } from './menuMesh.js';
import { natureItem, parseMenu, rotateOffset, worldTimeAt } from '@elsewhere/shared';
import { serverNow, useGameStore } from '../state/gameStore.js';
import { pickPieceHit, pickTargets, rayPieces, type PickTarget } from './picking.js';
import { pieces, useBuildStore, variantFor } from './store.js';
import { renderThumbnails } from './thumbnails.js';
import { useBloomPieces } from './bloomPieces.js';
import { haloLamps } from './sync.js';
import { BuildableOverlay } from './BuildableOverlay.js';
import { DragGhosts } from './dragGhosts.js';
import { BuiltBulbs, NO_SHADOW_KINDS } from './BuiltBulbs.js';
import { stairsDrawScale } from './stairsState.js';
import { ladderDrawScale } from './ladderClimb.js';

const MAT: Record<Bucket, Material> = { solid: pieceMaterial, glass: pieceGlassMaterial, glow: lampGlassMaterial };
const _m = new Matrix4();
const _sy = new Vector3();
const _r = new Matrix4();
const WARM = new Color('#ffc77e');
const LAMP_OFF = new Color('#8a8070');
const _c = new Color();
const ZERO = new Matrix4().makeScale(0, 0, 0);
/** Draw calls the build layer's meshes issued: counted by the renderer's per-object hooks, per pass. */
const drawn = { main: 0, shadow: 0 };
const drawnLast = { main: 0, shadow: 0 };
function countMain(this: InstancedMesh): void {
  if (this.count > 0) drawn.main++;
}
function countShadow(this: InstancedMesh): void {
  if (this.count > 0) drawn.shadow++;
}
const _frustum = new Frustum();
const _vp = new Matrix4();
const _sph = new Sphere();
const _cullFrustum = new Frustum();
const _cullVp = new Matrix4();
const _cullSph = new Sphere();
const _cullBox = new Box3();
/** Shadow-pass culling counts of the last render (debug: `buildRender.shadowCull`). */
const shadowCullLast = { casting: 0, culled: 0, on: true };
/**
 * Dev only: `?shadowcull=0` lets every group cast, as before. Read at every render, so a screenshot tool can
 * flip it with history.replaceState and shoot the same scene before and after (scripts/shots-shadowcull.mjs).
 */
const shadowCullOn = (): boolean => !(import.meta.env.DEV && typeof window !== 'undefined' && /[?&]shadowcull=0(&|$)/.test(window.location.search));

/**
 * Right before a render of the scene (after three has updated the camera, before the shadow pass): each
 * build group casts only if its shadow can fall inside that camera's view (shadowCull.ts). Only the solid
 * bucket ever casts; receiving shadows and the fade/cut-aware depth material are untouched.
 */
function cullShadowCasters(groups: Iterable<{ kind: PieceKind; meshes: Map<Bucket, InstancedMesh> }>, camera: Camera): void {
  _cullVp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  _cullFrustum.setFromProjectionMatrix(_cullVp);
  let casting = 0;
  let culled = 0;
  const on = shadowCullOn();
  for (const g of groups) {
    const mesh = g.meshes.get('solid');
    if (!mesh) continue;
    if (NO_SHADOW_KINDS.has(g.kind)) {
      mesh.castShadow = false; // Brief BL: the cycle-08w pieces never cast
      continue;
    }
    if (!on || mesh.count === 0 || !mesh.boundingSphere) {
      mesh.castShadow = true;
      continue;
    }
    _cullSph.copy(mesh.boundingSphere).applyMatrix4(mesh.matrixWorld);
    const top = typeof mesh.userData.top === 'number' ? mesh.userData.top + mesh.matrixWorld.elements[13]! : Infinity;
    const box = mesh.userData.box as Box3 | null | undefined;
    const cast =
      shadowReachesView(_cullSph.center, _cullSph.radius, top, env.keyDir, _cullFrustum.planes) &&
      (!box || shadowBoxReachesView(_cullBox.copy(box).applyMatrix4(mesh.matrixWorld).min, _cullBox.max, env.keyDir, _cullFrustum.planes));
    mesh.castShadow = cast;
    if (cast) casting++;
    else culled++;
  }
  shadowCullLast.casting = casting;
  shadowCullLast.culled = culled;
  shadowCullLast.on = on;
}

const _gm = new Matrix4();
const _gbox = new Box3();
const _ibox = new Box3();
const _isph = new Sphere();
const _gsize = new Vector3();

/**
 * A group's bounding sphere (what three.js frustum-culls the instanced mesh by, for the camera and the
 * shadow pass). three's own InstancedMesh.computeBoundingSphere grows a sphere instance by instance, so
 * its size depends on the order the pieces arrived in and is often much larger than the group. This
 * one is centred on the instances' bounding box and just reaches the farthest instance's sphere (or the
 * box corners, if smaller): order-independent and tight. Raycasting uses it as an early-out only.
 */
export function fitGroupSphere(mesh: InstancedMesh): Sphere {
  const geo = mesh.geometry;
  if (!geo.boundingBox) geo.computeBoundingBox();
  if (!geo.boundingSphere) geo.computeBoundingSphere();
  const out = mesh.boundingSphere ?? (mesh.boundingSphere = new Sphere());
  _gbox.makeEmpty();
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, _gm);
    _gbox.union(_ibox.copy(geo.boundingBox!).applyMatrix4(_gm));
  }
  if (_gbox.isEmpty()) {
    mesh.userData.top = -Infinity;
    mesh.userData.box = null;
    return out.makeEmpty();
  }
  // The group's box and highest point (local space): where its shadow can reach (shadowCull.ts).
  mesh.userData.top = _gbox.max.y;
  mesh.userData.box = _gbox.clone();
  _gbox.getCenter(out.center);
  let r = 0;
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, _gm);
    _isph.copy(geo.boundingSphere!).applyMatrix4(_gm);
    r = Math.max(r, out.center.distanceTo(_isph.center) + _isph.radius);
  }
  out.radius = Math.min(r, _gbox.getSize(_gsize).length() / 2);
  return out;
}

/**
 * What the main camera can see of the build layer (debug / perf measurements): draw calls and
 * triangles of the instanced meshes whose bounding sphere meets the camera frustum (what three.js
 * culls by), and the pieces whose own bounding sphere is in view (independent of how they are batched).
 */
function visibleBuild(meshes: Iterable<{ mesh: InstancedMesh; solid: boolean }>, camera: Camera): { drawCalls: number; triangles: number; pieces: number } {
  camera.updateMatrixWorld();
  _vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  _frustum.setFromProjectionMatrix(_vp);
  let drawCalls = 0;
  let triangles = 0;
  let pieces = 0;
  for (const { mesh, solid } of meshes) {
    if (mesh.count === 0 || !mesh.visible) continue;
    if (!mesh.boundingSphere) fitGroupSphere(mesh);
    mesh.updateWorldMatrix(true, false);
    _sph.copy(mesh.boundingSphere!).applyMatrix4(mesh.matrixWorld);
    if (!_frustum.intersectsSphere(_sph)) continue;
    const geo = mesh.geometry;
    drawCalls++;
    triangles += ((geo.index ? geo.index.count : geo.attributes.position!.count) / 3) * mesh.count;
    if (!solid) continue;
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, _r);
      _sph.copy(geo.boundingSphere!).applyMatrix4(_r).applyMatrix4(mesh.matrixWorld);
      if (_frustum.intersectsSphere(_sph)) pieces++;
    }
  }
  return { drawCalls, triangles: Math.round(triangles), pieces };
}

/** The built-interior cutaway as the local player sees it this tick. */
interface CutawayState {
  cut: Set<string>;
  hidden: Set<string>;
  /** The room's own wall pieces (outline + partitions): never dithered while you are in it. */
  room: Set<string>;
  storey: number;
  toggles: number;
  hiddenKey: string;
}

interface GroupEntry {
  key: string;
  kind: PieceKind;
  meshes: Map<Bucket, InstancedMesh>;
  target: PickTarget[];
  list: PieceRecord[];
  capacity: number;
  /** Fade state per instance (upper pieces only). */
  fade: Float32Array;
  /** Cut amount per instance (0 = whole, 1 = cut down to its stub). */
  cut: Float32Array;
  /** Instance hidden by the built-interior cutaway (its glow bits / halo / text go too). */
  hid: Uint8Array;
  upper: boolean;
}

/**
 * Side of the square spatial cells the instanced groups are split by (m). Each cell's group has its own
 * bounding sphere, so three.js's frustum culling (main camera and shadow camera) skips the cells out of
 * view. Chosen from the measurements in docs/perf/ (README "Rendering cost").
 */
export const BUILD_CHUNK_M = 48;
/**
 * Only a group whose instances add up to at least this many triangles is split by cell: splitting a light
 * group saves little and costs a draw call per cell in view (and in the shadow pass).
 */
export const BUILD_SPLIT_MIN_TRIS = 8000;

/** The spatial cell of a piece: from its centre only, so a piece is in exactly one cell (a 12 m roof too). */
export function chunkOf(x: number, z: number, size = BUILD_CHUNK_M): string {
  return `${Math.floor(x / size)},${Math.floor(z / size)}`;
}

type KeyPiece = Pick<PieceRecord, 'kind' | 'variant' | 'level' | 'params' | 'x' | 'z'>;
/** Kind + style + upper-floor flag + roof params: pieces that share one template. */
export function baseKey(p: KeyPiece): string {
  return `${p.kind}|${p.variant}|${p.kind === 'floor' && p.level > 0 ? 'u' : ''}|${p.params ?? ''}`;
}
/** Instanced group of a piece: its template, plus its spatial cell when the group is split ('*' when not). */
export function groupKey(p: KeyPiece, size = BUILD_CHUNK_M, split = true): string {
  return `${baseKey(p)}|${split ? chunkOf(p.x, p.z, size) : '*'}`;
}

/** Triangles of one instance of a piece's template. */
function pieceTriangles(p: PieceRecord): number {
  return templateTriangles(templateFor(p.kind, p.variant, p.kind === 'floor' && p.level > 0, p.params));
}

/** What a group needs for regrouping: its kind and, per instance, the piece and its fade / cut. */
export interface GroupSlots {
  kind: PieceKind;
  list: readonly PieceRecord[];
  fade: ArrayLike<number>;
  cut: ArrayLike<number>;
}
export interface RegroupPlan {
  /** Groups to (re)fill: their pieces in instance order and each instance's fade / cut, carried over. */
  fill: Map<string, { list: PieceRecord[]; fade: Float32Array; cut: Float32Array }>;
  /** Groups of rebuilt kinds that have no pieces any more. */
  emptied: string[];
}
export interface RegroupOptions {
  size?: number;
  minTris?: number;
  /** Triangles per instance (default: the piece's template). */
  trisOf?: (p: PieceRecord) => number;
}

/**
 * Pure part of a rebuild: which group every piece of a rebuilt kind (`dirty`; all kinds when null)
 * goes to, in which instance slot, and the fade / cut it keeps from its old slot (placing a lamp must
 * not flash the room's walls back up). A template's pieces are split by spatial cell once they add up
 * to `minTris` triangles; a piece's group depends only on the current pieces, never on history.
 */
export function planRegroup(groups: ReadonlyMap<string, GroupSlots>, all: Iterable<PieceRecord>, dirty: ReadonlySet<PieceKind> | null | undefined, opts: RegroupOptions = {}): RegroupPlan {
  const { size = BUILD_CHUNK_M, minTris = BUILD_SPLIT_MIN_TRIS, trisOf = pieceTriangles } = opts;
  const byBase = new Map<string, PieceRecord[]>();
  for (const p of all) {
    if (dirty && !dirty.has(p.kind)) continue;
    const k = baseKey(p);
    let l = byBase.get(k);
    if (!l) byBase.set(k, (l = []));
    l.push(p);
  }
  const byKey = new Map<string, PieceRecord[]>();
  for (const list of byBase.values()) {
    const split = trisOf(list[0]!) * list.length >= minTris;
    for (const p of list) {
      const k = groupKey(p, size, split);
      let l = byKey.get(k);
      if (!l) byKey.set(k, (l = []));
      l.push(p);
    }
  }
  const emptied: string[] = [];
  for (const [key, g] of groups) if (!(dirty && !dirty.has(g.kind)) && !byKey.has(key) && g.list.length) emptied.push(key);
  // Old fade / cut by piece id, from every old group of a rebuilt kind (a piece changes group when its
  // template's group splits or joins).
  const kept = new Map<string, [number, number]>();
  for (const g of groups.values()) {
    if (dirty && !dirty.has(g.kind)) continue;
    g.list.forEach((p, i) => (g.fade[i]! > 0 || g.cut[i]! > 0) && kept.set(p.id, [g.fade[i]!, g.cut[i]!]));
  }
  const fill: RegroupPlan['fill'] = new Map();
  for (const [key, list] of byKey) {
    const fade = new Float32Array(list.length);
    const cut = new Float32Array(list.length);
    list.forEach((p, i) => {
      const k = kept.get(p.id);
      if (k) [fade[i], cut[i]] = k;
    });
    fill.set(key, { list, fade, cut });
  }
  return { fill, emptied };
}

/** Pieces that may hide the player (they fade): anything above the ground, and every roof. */
function fades(p: PieceRecord): boolean {
  return p.level > 0 || PIECES[p.kind].layer === 'roof' || PIECES[p.kind].layer === 'gable';
}
/** Storey-tall ground pieces (walls, doorways, pillars) that thin out when they stand between the camera and the player. */
function screens(p: PieceRecord): boolean {
  return p.level === 0 && (PIECES[p.kind].structural || !!PIECES[p.kind].mount);
}

function signTexture(text: string): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#d9c3a2';
  g.fillRect(0, 0, 256, 128);
  // Painted-on look: soft vignette, warm ink.
  const grd = g.createRadialGradient(128, 64, 20, 128, 64, 150);
  grd.addColorStop(0, 'rgba(255,248,230,0.35)');
  grd.addColorStop(1, 'rgba(120,90,60,0.25)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 256, 128);
  g.fillStyle = '#4a3627';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const words = text.split(' ');
  const lines: string[] = [];
  let cur = '';
  let size = 34;
  g.font = `600 ${size}px Fraunces, Georgia, serif`;
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w;
    if (g.measureText(t).width > 230 && cur) {
      lines.push(cur);
      cur = w;
    } else cur = t;
  }
  if (cur) lines.push(cur);
  if (lines.length > 2) {
    size = 24;
    g.font = `600 ${size}px Fraunces, Georgia, serif`;
  }
  const shown = lines.slice(0, 3);
  shown.forEach((l, i) => g.fillText(l, 128, 64 + (i - (shown.length - 1) / 2) * (size * 1.1), 240));
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Painted name board lettering: the board colour, ink letters, fitted to one line (two if long). */
function nameTexture(text: string, bg: string, ink: string, aspect: number, font: number): CanvasTexture {
  const W = 768;
  const Hh = Math.max(96, Math.round(W / aspect));
  const c = document.createElement('canvas');
  c.width = W;
  c.height = Hh;
  const g = c.getContext('2d')!;
  g.fillStyle = bg;
  g.fillRect(0, 0, W, Hh);
  const grd = g.createLinearGradient(0, 0, 0, Hh);
  grd.addColorStop(0, 'rgba(255,248,230,0.16)');
  grd.addColorStop(1, 'rgba(60,40,20,0.18)');
  g.fillStyle = grd;
  g.fillRect(0, 0, W, Hh);
  g.strokeStyle = ink;
  g.globalAlpha = 0.5;
  g.lineWidth = 4;
  g.strokeRect(10, 10, W - 20, Hh - 20);
  g.globalAlpha = 1;
  g.fillStyle = ink;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let size = Math.round(font * (Hh / 128) * 1.6);
  const fit = (t: string, s: number) => {
    g.font = `600 ${s}px Fraunces, Georgia, serif`;
    return g.measureText(t).width <= W - 60;
  };
  while (size > 26 && !fit(text, size)) size -= 2;
  if (fit(text, size)) g.fillText(text, W / 2, Hh / 2 + size * 0.04, W - 60);
  else {
    // Two lines.
    const words = text.split(' ');
    const half = Math.ceil(words.length / 2);
    const l1 = words.slice(0, half).join(' ');
    const l2 = words.slice(half).join(' ');
    size = Math.round(Hh * 0.34);
    while (size > 20 && !(fit(l1, size) && fit(l2, size))) size -= 2;
    g.fillText(l1, W / 2, Hh / 2 - size * 0.55, W - 60);
    g.fillText(l2, W / 2, Hh / 2 + size * 0.6, W - 60);
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Brief MN: chalk lettering for a menu: the title, then each line's item on the left and its price on the
 * right with a dotted leader, a small cup by cup lines. `aspect` = width / height of the face.
 */
function menuTexture(text: string, board: string, chalk: string, aspect: number): CanvasTexture {
  const W = 512;
  const Hh = Math.round(W / aspect);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = Hh;
  const g = c.getContext('2d')!;
  g.fillStyle = board;
  g.fillRect(0, 0, W, Hh);
  // Chalk dust: a soft smudge.
  const grd = g.createRadialGradient(W / 2, Hh / 2, 20, W / 2, Hh / 2, W * 0.8);
  grd.addColorStop(0, 'rgba(255,255,255,0.07)');
  grd.addColorStop(1, 'rgba(0,0,0,0.12)');
  g.fillStyle = grd;
  g.fillRect(0, 0, W, Hh);
  const m = parseMenu(text);
  g.fillStyle = chalk;
  g.strokeStyle = chalk;
  g.textBaseline = 'middle';
  if (m) {
    const pad = 34;
    let y = 40;
    if (m.title) {
      g.textAlign = 'center';
      let size = 46;
      g.font = `600 ${size}px Fraunces, Georgia, serif`;
      while (size > 26 && g.measureText(m.title).width > W - pad * 2) g.font = `600 ${(size -= 2)}px Fraunces, Georgia, serif`;
      g.fillText(m.title, W / 2, y + 6, W - pad * 2);
      g.globalAlpha = 0.6;
      g.fillRect(W / 2 - 70, y + 36, 140, 2);
      g.globalAlpha = 1;
      y += 70;
    }
    const n = m.lines.length;
    const step = Math.min(64, (Hh - y - 24) / Math.max(1, n));
    const size = Math.max(20, Math.min(34, Math.round(step * 0.56)));
    for (let i = 0; i < n; i++) {
      const l = m.lines[i]!;
      const ly = y + step * (i + 0.5);
      g.font = `500 ${size}px Fraunces, Georgia, serif`;
      g.textAlign = 'right';
      const priceW = l.price ? g.measureText(l.price).width : 0;
      if (l.price) g.fillText(l.price, W - pad, ly, 150);
      g.textAlign = 'left';
      let x = pad;
      if (l.serving === 'cup') {
        // A little chalk cup.
        g.lineWidth = 3;
        g.strokeRect(x, ly - size * 0.25, size * 0.42, size * 0.48);
        g.beginPath();
        g.arc(x + size * 0.5, ly, size * 0.13, -Math.PI / 2, Math.PI / 2);
        g.stroke();
        x += size * 0.75;
      }
      const maxItem = W - pad - x - (l.price ? Math.min(priceW, 150) + 18 : 0);
      g.fillText(l.item, x, ly, maxItem);
      const itemW = Math.min(g.measureText(l.item).width, maxItem);
      if (l.price) {
        g.globalAlpha = 0.45;
        for (let dx = x + itemW + 10; dx < W - pad - Math.min(priceW, 150) - 10; dx += 12) g.fillRect(dx, ly + size * 0.28, 3, 3);
        g.globalAlpha = 1;
      }
    }
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * `aCut` value of a piece at cut amount `c` (0 = whole → no cut): the clip
 * height sweeps from just over the piece's top down to its stub (walls:
 * CUT_STUB above the base; wall mounts: below their base, i.e. gone).
 */
function cutHeight(p: PieceRecord, c: number, cs: Pick<CutawayState, 'hidden'>): number {
  if (c < 0.002) return 0;
  const d = PIECES[p.kind];
  const top = (d.mount ? d.mount.y1 : d.h) + 0.05;
  const stub = d.mount || cs.hidden.has(p.id) ? -0.05 : CUT_STUB;
  return CUT_OFFSET + p.y + top + (stub - top) * Math.min(1, c);
}

export function BuildLayer() {
  const root = useRef<Group>(null);
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  const scene = useThree((s) => s.scene);
  const groups = useRef(new Map<string, GroupEntry>());
  const signs = useRef(new Map<string, { holder: Group; mat: MeshStandardMaterial; text: string }>());
  const seen = useRef(-1);
  const lastFade = useRef(0);
  const track = useRef<EnclosureTrack>(NO_ENCLOSURE);
  const cutaway = useRef<CutawayState>({ cut: new Set(), hidden: new Set(), room: new Set(), storey: 0, toggles: 0, hiddenKey: '' });

  const halos = useMemo(() => {
    const m = makeBillboards(256, 'glow', true);
    m.count = 0;
    m.name = 'build-lamp-halos';
    return m;
  }, []);
  const lights = useMemo(() => [new PointLight('#ffc480', 0, 9, 1.4), new PointLight('#ffc480', 0, 9, 1.4)], []);
  const signGeo = useMemo(() => new PlaneGeometry(SIGN_FACE.width, SIGN_FACE.height), []);

  // Ghost + selection meshes (imperative; updated from the store every frame).
  const ghost = useMemo(() => new Group(), []);
  const ghostKey = useRef('');
  const footprintMesh = useMemo(() => {
    const g = new PlaneGeometry(1, 1);
    g.rotateX(-Math.PI / 2);
    const m = new Mesh(g, new MeshBasicMaterial({ color: '#a6dcae', transparent: true, opacity: 0.32, depthWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 }));
    m.renderOrder = 6;
    return m;
  }, []);
  const selectMat = useMemo(() => new MeshStandardMaterial({ color: '#f0a48f', transparent: true, opacity: 0.5, depthWrite: false, emissive: new Color('#8a3322'), emissiveIntensity: 0.5 }), []);
  const extendMat = useMemo(() => new MeshStandardMaterial({ color: '#b6e0b4', transparent: true, opacity: 0.45, depthWrite: false, emissive: new Color('#2f6b3a'), emissiveIntensity: 0.6 }), []);
  // Clear tool: a soft ring around the selected (or hovered-for-clearing) bush / rock.
  const natureRing = useMemo(() => {
    const m = new Mesh(new RingGeometry(0.85, 1, 32), new MeshBasicMaterial({ color: '#f3d9a2', transparent: true, opacity: 0.8, depthWrite: false, side: DoubleSide }));
    m.rotation.x = -Math.PI / 2;
    m.renderOrder = 7;
    m.visible = false;
    return m;
  }, []);
  function updateNatureRing(): void {
    const st = useBuildStore.getState();
    const id = st.mode !== 'off' ? (st.selectedNature ?? (st.mode === 'place' ? st.ghost?.natureId : undefined)) : undefined;
    const n = id ? natureItem(id) : undefined;
    natureRing.visible = !!n;
    if (n) {
      const r = n.radius + 0.25;
      natureRing.scale.setScalar(r);
      natureRing.position.set(n.position.x, groundHeight(n.position.x, n.position.z) + 0.06, n.position.z);
    }
  }
  const selection = useMemo(() => new Group(), []);
  const selKey = useRef('');

  useEffect(() => {
    registerDebugSection('buildRender', () => {
      let drawCalls = 0;
      let triangles = 0;
      let instances = 0;
      for (const g of groups.current.values()) {
        for (const [bucket, mesh] of g.meshes) {
          if (mesh.count === 0) continue;
          drawCalls++;
          const geo = mesh.geometry;
          triangles += ((geo.index ? geo.index.count : geo.attributes.position!.count) / 3) * mesh.count;
          if (bucket === 'solid') instances += mesh.count;
        }
      }
      const info = gl.info.render;
      const all = (function* () {
        for (const g of groups.current.values()) for (const [bucket, mesh] of g.meshes) yield { mesh, solid: bucket === 'solid' };
      })();
      const visible = visibleBuild(all, camera);
      return { groups: groups.current.size, chunkSize: BUILD_CHUNK_M, drawCalls, triangles: Math.round(triangles), instances, visible, passes: { ...drawnLast }, shadowCull: { ...shadowCullLast }, signs: signs.current.size, halos: halos.count, frame: { calls: info.calls, triangles: info.triangles }, programs: gl.info.programs?.length ?? 0 };
    });
    // Read-only: the built-interior cutaway for the local player (tests).
    registerDebugSection('builtCutaway', () => {
      const t = track.current;
      const e = t.active ? t.enclosure : null;
      const cs = cutaway.current;
      const cut: Record<string, number> = {};
      const fade: Record<string, number> = {};
      for (const g of groups.current.values()) {
        g.list.forEach((p, i) => {
          if (g.cut[i]! > 0.001) cut[p.id] = Math.round(g.cut[i]! * 1000) / 1000;
          if (g.fade[i]! > 0.001) fade[p.id] = Math.round(g.fade[i]! * 1000) / 1000;
        });
      }
      const settled = [...cs.cut].every((id) => (cut[id] ?? 0) >= 0.999) && [...cs.hidden].every((id) => (cut[id] ?? 0) >= 0.999 || (fade[id] ?? 0) >= 0.999);
      return { active: !!e, kind: e?.kind ?? null, rect: e?.rect ?? null, storey: e ? e.storey : null, cutIds: [...cs.cut], hiddenIds: [...cs.hidden], toggles: cs.toggles, settled, cut, fade };
    });
    // What build picking sees under a screen point, and everything the ray passes through (tests: picking through a cut).
    registerDebugQuery('pickPiece', (x: number, y: number) => pickPieceHit(x, y));
    registerDebugQuery('rayPieces', (x: number, y: number) => rayPieces(x, y));
  }, [gl, camera, halos]);

  function ensureGroup(key: string, sample: PieceRecord, need: number): GroupEntry {
    let g = groups.current.get(key);
    if (g && g.capacity >= need) return g;
    const capacity = Math.max(8, Math.ceil(need * 1.5));
    const template = templateFor(sample.kind, sample.variant, sample.kind === 'floor' && sample.level > 0, sample.params);
    if (g) {
      for (const m of g.meshes.values()) {
        root.current?.remove(m);
        m.geometry.dispose();
        m.dispose();
      }
      for (const t of g.target) pickTargets.delete(t);
    }
    const meshes = new Map<Bucket, InstancedMesh>();
    const target: PickTarget[] = [];
    const fade = new Float32Array(capacity);
    for (const [bucket, geo] of template) {
      const cloned: BufferGeometry = geo.clone();
      if (bucket !== 'glow') {
        cloned.setAttribute('aFade', new InstancedBufferAttribute(new Float32Array(capacity), 1));
        cloned.setAttribute('aCut', new InstancedBufferAttribute(new Float32Array(capacity), 1));
      }
      const mesh = new InstancedMesh(cloned, MAT[bucket], capacity);
      mesh.count = 0;
      mesh.castShadow = bucket === 'solid' && !NO_SHADOW_KINDS.has(sample.kind); // Brief BL: the cycle-08w pieces cast none (phone rule)
      if (bucket === 'solid') mesh.customDepthMaterial = pieceDepthMaterial;
      mesh.receiveShadow = bucket !== 'glow';
      mesh.name = `build:${key}:${bucket}`;
      mesh.onBeforeRender = countMain;
      mesh.onBeforeShadow = countShadow;
      meshes.set(bucket, mesh);
      root.current?.add(mesh);
      if (bucket === 'solid') {
        const t: PickTarget = { mesh, ids: [] };
        target.push(t);
        pickTargets.add(t);
      }
    }
    g = { key, kind: sample.kind, meshes, target, list: [], capacity, fade, cut: new Float32Array(capacity), hid: new Uint8Array(capacity), upper: false };
    groups.current.set(key, g);
    return g;
  }

  function rebuild(): void {
    const dirty = pieces.dirtyKinds;
    pieces.dirtyKinds = new Set();
    // A flight's (and a ladder's) drawn height follows its landing (stairsDrawScale, ladderDrawScale): redraw them when floors change.
    if (dirty?.has('floor')) {
      dirty.add('stairs');
      dirty.add('ladder');
    }
    const plan = planRegroup(groups.current, pieces.index.all(), dirty);
    // Groups of rebuilt kinds that no longer have pieces.
    for (const key of plan.emptied) {
      const g = groups.current.get(key)!;
      g.list = [];
      for (const m of g.meshes.values()) m.count = 0;
      for (const t of g.target) t.ids = [];
    }
    for (const [key, { list, fade, cut }] of plan.fill) {
      const g = ensureGroup(key, list[0]!, list.length);
      g.list = list;
      g.upper = list.some((p) => fades(p) || screens(p));
      g.fade.fill(0);
      g.fade.set(fade);
      g.cut.fill(0);
      g.cut.set(cut);
      g.hid.fill(0);
      for (const [bucket, mesh] of g.meshes) {
        list.forEach((p, i) => {
          _m.makeRotationY((p.rot % 4) * (Math.PI / 2));
          if (p.kind === 'stairs') _m.scale(_sy.set(1, stairsDrawScale(p.id), 1)); // Cycle 6 QA: meet the landing
          else if (p.kind === 'ladder') _m.scale(_sy.set(1, ladderDrawScale(p.id), 1)); // Cycle 7 QA: the same for ladders
          _m.setPosition(p.x, p.y, p.z);
          mesh.setMatrixAt(i, _m);
        });
        mesh.count = list.length;
        mesh.instanceMatrix.needsUpdate = true;
        const fa = mesh.geometry.getAttribute('aFade') as InstancedBufferAttribute | undefined;
        if (fa) {
          (fa.array as Float32Array).fill(0);
          (fa.array as Float32Array).set(g.fade.subarray(0, list.length));
          fa.needsUpdate = true;
        }
        const ca = mesh.geometry.getAttribute('aCut') as InstancedBufferAttribute | undefined;
        if (ca) {
          (ca.array as Float32Array).fill(0);
          list.forEach((p, i) => ((ca.array as Float32Array)[i] = cutHeight(p, g.cut[i]!, cutaway.current)));
          ca.needsUpdate = true;
        }
        // Per group = per spatial cell: the sphere frustum culling tests (recomputed on every change).
        fitGroupSphere(mesh);
        void bucket;
      }
      for (const t of g.target) t.ids = list.map((p) => p.id);
    }
    syncSigns();
    syncHalos();
    syncClocks();
  }

  function syncSigns(): void {
    const want = new Map<string, PieceRecord>();
    for (const p of pieces.index.all()) if (p.text && (p.kind === 'sign' || TEXT_FACES[p.kind] || MENU_FACES[p.kind])) want.set(p.id, p);
    for (const [id, s] of signs.current) {
      const p = want.get(id);
      if (p && p.text === s.text) continue;
      root.current?.remove(s.holder);
      s.mat.map?.dispose();
      s.mat.dispose();
      if (s.holder.name.startsWith('menu:')) for (const ch of s.holder.children) (ch as Mesh).geometry.dispose(); // Brief MN: its own planes
      signs.current.delete(id);
    }
    for (const [id, p] of want) {
      if (signs.current.has(id)) continue;
      const menuFaces = MENU_FACES[p.kind];
      if (menuFaces) {
        // Brief MN: the chalk menu on the board's face (both faces of an A-frame).
        const colors = PIECES[p.kind].variants.find((v) => v.id === p.variant)?.colors ?? PIECES[p.kind].variants[0]!.colors;
        const f0 = menuFaces[0]!;
        const tex = menuTexture(p.text!, colors.board ?? '#2f3a34', colors.accent ?? '#f1ead8', f0.width / f0.height);
        const mat = new MeshStandardMaterial({ map: tex, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -2 });
        const holder = new Group();
        holder.position.set(p.x, p.y, p.z);
        holder.rotation.y = (p.rot % 4) * (Math.PI / 2);
        for (const f of menuFaces) {
          const mesh = new Mesh(new PlaneGeometry(f.width, f.height), mat);
          mesh.position.set(f.x, f.y, f.z);
          mesh.rotation.set(f.rx, f.ry, 0);
          holder.add(mesh);
        }
        holder.name = `menu:${id}`;
        holder.visible = !cutaway.current.hidden.has(id);
        root.current?.add(holder);
        signs.current.set(id, { holder, mat, text: p.text! });
        continue;
      }
      const face = TEXT_FACES[p.kind];
      const colors = PIECES[p.kind].variants.find((v) => v.id === p.variant)?.colors ?? PIECES[p.kind].variants[0]!.colors;
      // Dark ink reads on the light (accent) ground; light ink on the painted (main) colour.
      const ink = colors.ink ?? '#4a3627';
      const darkInk = new Color(ink).getHSL({ h: 0, s: 0, l: 0 }).l < 0.4;
      const tex = face ? nameTexture(p.text!, darkInk ? (colors.accent ?? '#f1e6cf') : (colors.main ?? '#b48a63'), ink, face.width / face.height, face.font) : signTexture(p.text!);
      // Name boards glow softly at night (their own little light): the lettering is also the emissive map.
      const mat = new MeshStandardMaterial({ map: tex, roughness: 0.9, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, ...(face ? { emissiveMap: tex, emissive: new Color('#000000') } : {}) });
      const geo = face ? new PlaneGeometry(face.width, face.height) : signGeo;
      const yaw = (p.rot % 4) * (Math.PI / 2);
      const holder = new Group();
      holder.position.set(p.x, p.y, p.z);
      holder.rotation.y = yaw;
      const mesh = new Mesh(geo, mat);
      mesh.position.set(0, face ? face.y : SIGN_FACE.y, face ? face.z + 0.004 : SIGN_FACE.z);
      holder.add(mesh);
      if (!face || face.back) {
        const back = new Mesh(geo, mat);
        back.position.set(0, face ? face.y : SIGN_FACE.y, face ? face.z - 0.075 : -SIGN_FACE.z);
        back.rotation.y = Math.PI;
        holder.add(back);
      }
      holder.name = `sign:${id}`;
      holder.visible = !cutaway.current.hidden.has(id);
      root.current?.add(holder);
      signs.current.set(id, { holder, mat, text: p.text! });
    }
  }

  // Clock hands: two little bars per wall clock, turned to the world time every frame.
  const clocks = useRef(new Map<string, { group: Group; hour: Mesh; minute: Mesh }>());
  const handGeo = useMemo(() => {
    const h = new BoxGeometry(0.018, 0.1, 0.006);
    h.translate(0, 0.05, 0);
    const m = new BoxGeometry(0.012, 0.15, 0.006);
    m.translate(0, 0.075, 0);
    return { h, m };
  }, []);
  const handMat = useMemo(() => new MeshBasicMaterial({ color: '#3a2a20' }), []);
  function syncClocks(): void {
    const want = new Set<string>();
    for (const p of pieces.index.all()) {
      if (p.kind !== 'wall_clock') continue;
      want.add(p.id);
      if (clocks.current.has(p.id)) continue;
      const group = new Group();
      group.position.set(p.x, p.y, p.z);
      group.rotation.y = (p.rot % 4) * (Math.PI / 2);
      group.visible = !cutaway.current.hidden.has(p.id);
      const hour = new Mesh(handGeo.h, handMat);
      const minute = new Mesh(handGeo.m, handMat);
      for (const m of [hour, minute]) {
        m.position.set(0, CLOCK_FACE.y, CLOCK_FACE.z + 0.012);
        group.add(m);
      }
      root.current?.add(group);
      clocks.current.set(p.id, { group, hour, minute });
    }
    for (const [id, c] of clocks.current) {
      if (want.has(id)) continue;
      root.current?.remove(c.group);
      clocks.current.delete(id);
    }
  }

  const lampList = useRef<PieceRecord[]>([]);
  const glowAt = (p: PieceRecord, out: { x: number; y: number; z: number }) => {
    const g = GLOW_AT[p.kind] ?? { y: 1.0, z: 0, size: 0.8 };
    const o = rotateOffset({ x: 0, z: g.z }, (p.rot % 4) * (Math.PI / 2));
    out.x = p.x + o.x;
    out.y = p.y + g.y;
    out.z = p.z + o.z;
    return g.size;
  };
  const _g = { x: 0, y: 0, z: 0 };
  function syncHalos(): void {
    const lamps = haloLamps(pieces.index.all());
    lampList.current = lamps;
    const n = Math.min(lamps.length, 256);
    const hidden = cutaway.current.hidden;
    for (let i = 0; i < n; i++) {
      const p = lamps[i]!;
      const size = hidden.has(p.id) ? 0 : glowAt(p, _g);
      halos.setMatrixAt(i, _m.makeScale(size, size, size).setPosition(_g.x, _g.y, _g.z));
    }
    halos.count = n;
    halos.instanceMatrix.needsUpdate = true;
  }

  function updateFade(dt: number): void {
    const lp = runtime.localPlayer;
    const k = 1 - Math.exp(-dt * 8);
    // Eased, but never slower than a straight 0.35 s ramp: a transition ends on time even at a few frames per second.
    const ease = (cur: number, target: number, snapAt: number) => {
      const d = target - cur;
      if (Math.abs(d) < snapAt) return target;
      const step = Math.max(Math.abs(d) * k, dt / 0.35);
      return Math.abs(d) <= step ? target : cur + Math.sign(d) * step;
    };
    // Horizontal direction from the focus towards the camera (camera.ts: camera sits at +(sin yaw, cos yaw)).
    const cx = Math.sin(runtime.view.yaw);
    const cz = Math.cos(runtime.view.yaw);
    // Built interior: the room of built pieces the local player stands in (doorway hysteresis in the tracker).
    const cs = cutaway.current;
    const was = track.current.active;
    // Brief ST: the room's storey is the local player's level (from that storey's wall base).
    track.current = lp.ready ? trackEnclosure(pieces.index, { x: lp.x, z: lp.z, y: storeyProbeY(pieces.index, lp, lp.level ?? 0) }, track.current) : NO_ENCLOSURE;
    // Brief LU: a room on a storey below yours is not yours (on an open roof floor above the walls, the
    // room found is the ground's, and its cutaway would hide the very floor you stand on).
    if (track.current.enclosure && track.current.enclosure.storey < (lp.level ?? 0)) track.current = NO_ENCLOSURE;
    if (track.current.active !== was) cs.toggles++;
    const enc = track.current.active ? track.current.enclosure : null;
    const plan = enc ? planCutaway(pieces.index, enc, runtime.view.yaw, { x: lp.x, z: lp.z }) : null;
    cs.cut = new Set(plan?.cut);
    cs.hidden = new Set(plan?.hidden);
    cs.room = new Set(enc ? [...enc.walls, ...enc.inner].map((w) => w.id) : []);
    cs.storey = enc?.storey ?? 0;
    cutawayView.hidden = cs.hidden;
    cutawayView.storey = cs.storey;
    const hiddenKey = plan ? plan.hidden.join(',') : '';
    const hiddenChanged = hiddenKey !== cs.hiddenKey;
    cs.hiddenKey = hiddenKey;
    // "Inside": the footprints of roofs / upper floors right over the player (their building dissolves).
    const cover: { minX: number; maxX: number; minZ: number; maxZ: number }[] = [];
    if (lp.ready) {
      for (const q of pieces.index.query({ minX: lp.x - 0.3, maxX: lp.x + 0.3, minZ: lp.z - 0.3, maxZ: lp.z + 0.3 })) {
        if (q.y <= lp.y + 1.2 || !(PIECES[q.kind].layer === 'roof' || (q.kind === 'floor' && q.level > 0))) continue;
        const f = footprintOf(q);
        if (lp.x > f.minX - 0.3 && lp.x < f.maxX + 0.3 && lp.z > f.minZ - 0.3 && lp.z < f.maxZ + 0.3) cover.push(f);
      }
    }
    for (const g of groups.current.values()) {
      if (!g.upper || !g.list.length) continue;
      let changed = false;
      let cutChanged = false;
      let hidChanged = false;
      g.list.forEach((p, i) => {
        let target = 0;
        let cutTarget = 0;
        const hide = cs.hidden.has(p.id);
        if (lp.ready && (hide || cs.cut.has(p.id))) {
          // The room you are in: mounts on a cut wall are cut away with it, everything above your storey goes.
          if (hide && PIECES[p.kind].mount && p.level === cs.storey) cutTarget = 1;
          else if (hide) target = 1;
          else cutTarget = 1;
        } else if (lp.ready && cs.room.has(p.id)) {
          // The room's own far walls stay whole (no veil over the room).
        } else if (lp.ready) {
          const f = footprintOf(p);
          if (fades(p)) {
            // Roofs and upper storeys of the building you are in step aside (a faint silhouette stays);
            // between the camera and a player standing close behind them they thin out (like the walls below).
            const qx = Math.max(f.minX, Math.min(f.maxX, lp.x));
            const qz = Math.max(f.minZ, Math.min(f.maxZ, lp.z));
            const along = ((f.minX + f.maxX) / 2 - lp.x) * cx + ((f.minZ + f.maxZ) / 2 - lp.z) * cz;
            const over = p.y > lp.y + 1.2;
            if (over && (Math.hypot(qx - lp.x, qz - lp.z) < 0.5 || cover.some((c) => f.minX < c.maxX + 0.6 && f.maxX > c.minX - 0.6 && f.minZ < c.maxZ + 0.6 && f.maxZ > c.minZ - 0.6))) target = 0.99;
            else if (over && along > 0.15 && Math.hypot(qx - lp.x, qz - lp.z) < 3.2) target = 0.85;
          } else if (screens(p)) {
            // Tall ground pieces between the camera and the player thin out (like the interiors' cutaway).
            const qx = Math.max(f.minX, Math.min(f.maxX, lp.x));
            const qz = Math.max(f.minZ, Math.min(f.maxZ, lp.z));
            const along = (p.x - lp.x) * cx + (p.z - lp.z) * cz;
            if (Math.hypot(qx - lp.x, qz - lp.z) < 2.6 && along > 0.15) target = 0.8;
          }
        }
        const cur = g.fade[i]!;
        const next = ease(cur, target, 0.01);
        if (next !== cur) {
          g.fade[i] = next;
          changed = true;
        }
        const cc = g.cut[i]!;
        const nc = ease(cc, cutTarget, 0.005);
        if (nc !== cc) {
          g.cut[i] = nc;
          cutChanged = true;
        }
        const h = hide ? 1 : 0;
        if (g.hid[i] !== h) {
          g.hid[i] = h;
          hidChanged = true;
        }
      });
      if (!changed && !cutChanged && !hidChanged) continue;
      for (const [bucket, mesh] of g.meshes) {
        if (bucket === 'glow') {
          // Lamp glass / fire has no fade: hidden lamps (upstairs) lose it outright.
          if (!hidChanged) continue;
          g.list.forEach((p, i) => {
            if (g.hid[i]) mesh.setMatrixAt(i, ZERO);
            else {
              _m.makeRotationY((p.rot % 4) * (Math.PI / 2));
              _m.setPosition(p.x, p.y, p.z);
              mesh.setMatrixAt(i, _m);
            }
          });
          mesh.instanceMatrix.needsUpdate = true;
          continue;
        }
        if (changed) {
          const fa = mesh.geometry.getAttribute('aFade') as InstancedBufferAttribute | undefined;
          if (fa) {
            (fa.array as Float32Array).set(g.fade.subarray(0, g.list.length));
            fa.needsUpdate = true;
          }
        }
        if (cutChanged) {
          const ca = mesh.geometry.getAttribute('aCut') as InstancedBufferAttribute | undefined;
          if (ca) {
            const arr = ca.array as Float32Array;
            g.list.forEach((p, i) => (arr[i] = cutHeight(p, g.cut[i]!, cs)));
            ca.needsUpdate = true;
          }
        }
      }
    }
    if (hiddenChanged) {
      for (const [id, sg] of signs.current) sg.holder.visible = !cs.hidden.has(id);
      for (const [id, c] of clocks.current) c.group.visible = !cs.hidden.has(id);
      syncHalos();
    }
  }

  function updateGhost(): void {
    const st = useBuildStore.getState();
    const g = st.ghost;
    const show = st.mode === 'place' && g !== null;
    ghost.visible = show;
    footprintMesh.visible = show;
    if (show && g) {
      const variant = variantFor(st.kind);
      const key = `${st.kind}|${variant}|${g.level}|${g.params ?? ''}`;
      if (ghostKey.current !== key) {
        ghostKey.current = key;
        ghost.clear();
        for (const [bucket, geo] of templateFor(st.kind, variant, st.kind === 'floor' && g.level > 0, g.params)) {
          if (bucket === 'glow') continue;
          const m = new Mesh(geo, ghostMaterial);
          m.renderOrder = 7;
          ghost.add(m);
        }
      }
      const y = Number.isFinite(g.y) ? g.y : groundHeight(g.x, g.z) + g.level * CONFIG.building.storeyHeight;
      ghost.position.set(g.x, y + 0.01, g.z);
      ghost.rotation.y = g.rot * (Math.PI / 2);
      // Upper storeys: draw the ghost over everything so it stays readable above the player.
      ghostMaterial.depthTest = g.level === 0;
      ghostMaterial.color.copy(g.ok ? GHOST_OK : GHOST_BAD);
      ghostMaterial.emissive.copy(g.ok ? GHOST_OK_EMISSIVE : GHOST_BAD_EMISSIVE);
      const f = footprintOf({ kind: st.kind, x: g.x, z: g.z, rot: g.rot, ...(g.params ? { params: g.params } : {}) });
      footprintMesh.scale.set(f.maxX - f.minX + 0.1, 1, f.maxZ - f.minZ + 0.1);
      footprintMesh.position.set((f.minX + f.maxX) / 2, (g.level > 0 ? y : groundHeight(g.x, g.z)) + 0.05, (f.minZ + f.maxZ) / 2);
      (footprintMesh.material as MeshBasicMaterial).color.copy(g.ok ? GHOST_OK : GHOST_BAD);
    }
    // Remove-tool selection highlight; in place mode, the wall being extended upward (green).
    const ext = st.mode === 'place' && g?.extend ? pieces.index.get(g.extend) : undefined;
    const sel = st.mode !== 'off' && st.selected ? pieces.index.get(st.selected) : ext;
    selection.visible = !!sel;
    if (sel) {
      const key = `${sel.id}|${sel === ext ? 'ext' : 'sel'}`;
      if (selKey.current !== key) {
        selKey.current = key;
        selection.clear();
        for (const [bucket, geo] of templateFor(sel.kind, sel.variant, sel.kind === 'floor' && sel.level > 0, sel.params)) {
          if (bucket === 'glow') continue;
          const m = new Mesh(geo, sel === ext ? extendMat : selectMat);
          m.renderOrder = 7;
          selection.add(m);
        }
        selection.position.set(sel.x, sel.y + 0.005, sel.z);
        selection.rotation.y = sel.rot * (Math.PI / 2);
        selection.scale.setScalar(1.015);
      }
    }
  }

  const thumbsTried = useRef(false);
  const meterOn = useRef(false);
  useFrame((_, dt) => {
    // The build layer's draw calls of the frame just rendered (main + shadow pass).
    Object.assign(drawnLast, drawn);
    drawn.main = drawn.shadow = 0;
    // Frame meter: this frame's interval and the renderer's counts of the frame just drawn.
    if (!meterOn.current) {
      meterOn.current = true;
      installFrameSection();
    } else meterFrame(dt * 1000, gl.info.render);
    if (!thumbsTried.current && useBuildStore.getState().mode !== 'off') {
      thumbsTried.current = true;
      try {
        useBuildStore.getState().set({ thumbs: renderThumbnails(gl, (k) => variantFor(k)) });
      } catch (err) {
        console.warn('[build] palette thumbnails unavailable', err);
      }
    }
    if (seen.current !== pieces.version) {
      seen.current = pieces.version;
      rebuild();
    }
    const now = performance.now();
    if (now - lastFade.current > 50) {
      // Eased by real time (≈ 0.35 s), also when frames are slow: a slow frame must not stretch the transition.
      updateFade(Math.min(0.5, (now - lastFade.current) / 1000));
      lastFade.current = now;
    }
    updateGhost();
    updateNatureRing();
    // Clock hands follow the island's clock.
    if (clocks.current.size) {
      const w = worldTimeAt(serverNow(), useGameStore.getState().clock);
      const hours = w.timeOfDay * 24;
      for (const c of clocks.current.values()) {
        c.hour.rotation.z = -((hours % 12) / 12) * Math.PI * 2;
        c.minute.rotation.z = -((hours % 1) * Math.PI * 2);
      }
    }
    // Name boards: soft light of their own after dusk.
    const nightGlow = env.glow > 0.04 ? Math.min(1, env.glow * 1.2) : 0;
    for (const s of signs.current.values()) if (s.mat.emissiveMap) s.mat.emissive.setScalar(nightGlow * 0.55);
    // Lamps follow the world's evening glow.
    const on = env.glow > 0.04 ? Math.min(1, env.glow * 1.25) : 0;
    _c.copy(LAMP_OFF).lerp(WARM, on).multiplyScalar(1 + on * 1.6);
    lampGlassMaterial.color.copy(_c);
    const flick = 0.93 + 0.07 * Math.sin(env.time * 6.3);
    for (let i = 0; i < halos.count; i++) halos.setColorAt(i, _c.copy(WARM).multiplyScalar(on * 0.55 * flick));
    if (halos.instanceColor) halos.instanceColor.needsUpdate = true;
    // Two point lights for the lamps nearest the camera focus (no shadows).
    const lamps = lampList.current;
    if (lamps.length && on > 0) {
      const f = env.focus;
      const near = lamps.filter((p) => !cutaway.current.hidden.has(p.id)).sort((a, b) => (a.x - f.x) ** 2 + (a.z - f.z) ** 2 - ((b.x - f.x) ** 2 + (b.z - f.z) ** 2)).slice(0, lights.length);
      lights.forEach((l, i) => {
        const p = near[i];
        l.intensity = p && env.quality.pointLights > 0 ? on * 5 : 0;
        if (p) {
          glowAt(p, _g);
          l.position.set(_g.x, _g.y, _g.z);
        }
      });
    } else for (const l of lights) l.intensity = 0;
  });

  // Brief SG: planters, flower beds and window boxes follow the town's bloom stage (colours only; after the
  // frame step above, so this frame's regroup is seen).
  useBloomPieces(groups);

  // Shadow casters culled to the view: hooked on the scene's own pre-render callback, so the camera of
  // the render being made (moved by the rig this frame, whatever order the frame callbacks ran in) decides.
  useEffect(() => {
    const prev = scene.onBeforeRender;
    const gs = groups.current;
    const hook: typeof scene.onBeforeRender = function (this: typeof scene, ...args) {
      prev.apply(this, args);
      const [renderer, , cam] = args;
      if (renderer.shadowMap.enabled) cullShadowCasters(gs.values(), cam);
    };
    scene.onBeforeRender = hook;
    return () => {
      if (scene.onBeforeRender === hook) scene.onBeforeRender = prev;
    };
  }, [scene]);

  useEffect(() => {
    const gs = groups.current;
    return () => {
      for (const g of gs.values()) for (const t of g.target) pickTargets.delete(t);
    };
  }, []);

  return (
    <group name="player-builds">
      <group ref={root} />
      <primitive object={halos} />
      <primitive object={ghost} />
      <primitive object={footprintMesh} />
      <primitive object={selection} />
      <primitive object={natureRing} />
      <BuildableOverlay />
      <DragGhosts />
      <BuiltBulbs cutaway={cutaway} />
      {lights.map((l, i) => (
        <primitive key={i} object={l} />
      ))}
    </group>
  );
}
