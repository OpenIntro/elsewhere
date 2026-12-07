/**
 * Stone foundations under ground-storey house pieces built on sloping ground
 * (shared `foundationOf` / `doorStairsOf`): a coursed fieldstone plinth from below the
 * lowest ground under the piece up to its level, a lighter capstone course with bevelled
 * top edges, and stone steps with a worn nose down from a propped doorway on each side
 * without a floor. Also the ghost's plinth while placing, so the preview shows the
 * propped position.
 *
 * All of it is look only (cycle 5 finishing pass): the boxes — plinth extents, step count,
 * positions and tread tops — are cycle 04's (`foundationParts`, checked against
 * `doorStairsOf` / `walkSurfaceAt` in client/test/foundationLook.test.ts). The courses,
 * joints and stone-to-stone tone are drawn by the material in world space (no extra
 * triangles, and neighbouring plinths line up course for course); the bevels are a few
 * extra triangles whose inset is in metres whatever the box's size (the vertex shader
 * divides it by the instance's scale; three's instancing already handles the scaled normals). Triangles: body 12, capstone 20, tread 16 (cycle 04:
 * 12 each), so a foundation is at most 1.34 x its cycle 04 count.
 *
 * Three instanced meshes (bodies, capstones, steps) for all pieces; rebuilt only when
 * pieces change (heights cached per piece).
 */
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import { BoxGeometry, BufferAttribute, BufferGeometry, Color, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { FOUNDATION_KINDS, PIECES, doorStairsOf, footprintOf, foundationOf, groundRange, mulberry32, type PieceIndex, type PieceLike } from '@elsewhere/shared';
import { pieces, useBuildStore } from './store.js';

const MAX = 4096;
/** Below this the walls' own fieldstone footing is enough. */
const MIN_PROP = 0.05;
const BURY = 0.25;
const STONE = new Color('#b3a894');
const CAP = new Color('#c4baa8');
const STEP = new Color('#bdb3a2');
/** Bevel sizes (metres): the capstone's top edges, the tread's nose. */
const CAP_BEVEL = 0.035;
const NOSE_BEVEL = 0.04;

// ---------------------------------------------------------------------------
// Geometry: unit boxes (x, z in ±0.5, y 0..1) with optional bevels (pure, Node-testable)
// ---------------------------------------------------------------------------

type V3 = readonly [number, number, number];
/**
 * A non-indexed unit-box mesh from quads / triangles. Each corner is a unit-box position plus an inset
 * direction (`aInset`, applied in metres by the vertex shader); normals are per face (flat shading) and
 * given in metres (the shader scales them so a 45° bevel lights as 45° on any box).
 */
function stoneGeometry(faces: { n: V3; v: { p: V3; i?: V3 }[] }[]): BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const ins: number[] = [];
  for (const f of faces) {
    const tri = (a: number, b: number, c: number) => {
      for (const k of [a, b, c]) {
        const v = f.v[k]!;
        pos.push(...v.p);
        nor.push(...f.n);
        ins.push(...(v.i ?? [0, 0, 0]));
      }
    };
    for (let k = 1; k + 1 < f.v.length; k++) tri(0, k, k + 1);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute('aInset', new BufferAttribute(new Float32Array(ins), 3));
  return g;
}
const S2 = Math.SQRT1_2;
/** Capstone: a box whose four top edges are bevelled (mitred at the corners): 20 triangles. */
function capGeometry(): BufferGeometry {
  const h = 0.5;
  // Corner (sx, sz) of the top: the side-face top (inset down) and the top-face corner (inset inwards).
  const side = (sx: number, sz: number) => ({ p: [sx * h, 1, sz * h] as V3, i: [0, -1, 0] as V3 });
  const top = (sx: number, sz: number) => ({ p: [sx * h, 1, sz * h] as V3, i: [-sx, 0, -sz] as V3 });
  const bot = (sx: number, sz: number) => ({ p: [sx * h, 0, sz * h] as V3 });
  return stoneGeometry([
    { n: [0, -1, 0], v: [bot(-1, -1), bot(1, -1), bot(1, 1), bot(-1, 1)] },
    { n: [0, 1, 0], v: [top(-1, -1), top(-1, 1), top(1, 1), top(1, -1)] },
    { n: [1, 0, 0], v: [bot(1, -1), side(1, -1), side(1, 1), bot(1, 1)] },
    { n: [-1, 0, 0], v: [bot(-1, 1), side(-1, 1), side(-1, -1), bot(-1, -1)] },
    { n: [0, 0, 1], v: [bot(1, 1), side(1, 1), side(-1, 1), bot(-1, 1)] },
    { n: [0, 0, -1], v: [bot(-1, -1), side(-1, -1), side(1, -1), bot(1, -1)] },
    { n: [S2, S2, 0], v: [side(1, -1), top(1, -1), top(1, 1), side(1, 1)] },
    { n: [-S2, S2, 0], v: [side(-1, 1), top(-1, 1), top(-1, -1), side(-1, -1)] },
    { n: [0, S2, S2], v: [side(1, 1), top(1, 1), top(-1, 1), side(-1, 1)] },
    { n: [0, S2, -S2], v: [side(-1, -1), top(-1, -1), top(1, -1), side(1, -1)] },
  ]);
}
/** Tread: a box whose top front edge (+z, the way down) is bevelled — the worn nose: 16 triangles. */
function treadGeometry(): BufferGeometry {
  const h = 0.5;
  const P = (x: number, y: number, z: number, i?: V3) => ({ p: [x * h, y, z * h] as V3, ...(i ? { i } : {}) });
  const noseF = (x: number) => P(x, 1, 1, [0, -1, 0]); // front face's top edge, lowered
  const noseT = (x: number) => P(x, 1, 1, [0, 0, -1]); // top face's front edge, set back
  return stoneGeometry([
    { n: [0, -1, 0], v: [P(-1, 0, -1), P(1, 0, -1), P(1, 0, 1), P(-1, 0, 1)] },
    { n: [0, 1, 0], v: [P(-1, 1, -1), noseT(-1), noseT(1), P(1, 1, -1)] },
    { n: [0, 0, -1], v: [P(-1, 0, -1), P(-1, 1, -1), P(1, 1, -1), P(1, 0, -1)] },
    { n: [0, 0, 1], v: [P(1, 0, 1), noseF(1), noseF(-1), P(-1, 0, 1)] },
    { n: [0, S2, S2], v: [noseF(1), noseT(1), noseT(-1), noseF(-1)] },
    // sides: pentagons (bottom back, top back, top front set back, front lowered, bottom front)
    { n: [1, 0, 0], v: [P(1, 0, -1), P(1, 1, -1), noseT(1), noseF(1), P(1, 0, 1)] },
    { n: [-1, 0, 0], v: [P(-1, 0, 1), noseF(-1), noseT(-1), P(-1, 1, -1), P(-1, 0, -1)] },
  ]);
}
function bodyGeometry(): BufferGeometry {
  const g = new BoxGeometry(1, 1, 1).translate(0, 0.5, 0).toNonIndexed();
  g.setAttribute('aInset', new BufferAttribute(new Float32Array(g.getAttribute('position').count * 3), 3));
  return g;
}
/** The three stone meshes' geometry (unit boxes; the instance matrix gives the real extents). */
export const STONE_GEOMETRY = { body: bodyGeometry(), cap: capGeometry(), tread: treadGeometry() };
/** Triangles per instance (cycle 04: 12 for every box). */
export const FOUNDATION_TRIANGLES = {
  body: STONE_GEOMETRY.body.getAttribute('position').count / 3,
  cap: STONE_GEOMETRY.cap.getAttribute('position').count / 3,
  tread: STONE_GEOMETRY.tread.getAttribute('position').count / 3,
};

// ---------------------------------------------------------------------------
// Parts (pure, Node-testable): the same boxes as cycle 04
// ---------------------------------------------------------------------------

/** One stone box: centre x/z, bottom y, size, yaw about +Y, tone (multiplier on the base colour). */
export interface StoneBox {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  yaw: number;
  tone: number;
}
export interface FoundationParts {
  bodies: StoneBox[];
  caps: StoneBox[];
  treads: StoneBox[];
}
type FoundationCache = Map<string, { y: number; bottom: number; height: number }>;

/** Plinth box (world) for a piece: its footprint, a little wider than a wall, from bottom to top. */
function plinthBox(p: Pick<PieceLike, 'kind' | 'x' | 'z' | 'rot'>): { cx: number; cz: number; sx: number; sz: number } {
  const f = footprintOf(p);
  const grow = PIECES[p.kind].structural || p.kind === 'half_wall' ? 0.06 : -0.02;
  return { cx: (f.minX + f.maxX) / 2, cz: (f.minZ + f.maxZ) / 2, sx: f.maxX - f.minX + grow * 2, sz: f.maxZ - f.minZ + grow * 2 };
}

/**
 * Every plinth (fieldstone body + capstone) and door-step tread for the pieces in `index`, in index order.
 * Extents are cycle 04's: the body from `bottom − 0.25` up to the capstone, the capstone (≤ 0.12 m, 2 cm
 * wider each side) ending at the piece's level; each tread a 1.5 m wide box down from its top — exactly
 * the shared stair height (`doorStairsOf`, which `walkSurfaceAt` reads) — to below the ground.
 * `cache` (optional) keeps `foundationOf` per piece id between rebuilds.
 */
export function foundationParts<P extends PieceLike>(index: PieceIndex<P>, cache?: FoundationCache, max = MAX): FoundationParts {
  const rnd = mulberry32(7);
  const out: FoundationParts = { bodies: [], caps: [], treads: [] };
  const live = cache ? new Set<string>() : null;
  for (const p of index.all()) {
    if (p.level !== 0 || !FOUNDATION_KINDS.has(p.kind)) continue;
    live?.add(p.id);
    let f = cache?.get(p.id);
    if (!f || f.y !== p.y) {
      const o = foundationOf(p);
      f = { y: p.y, bottom: o.bottom, height: o.height };
      cache?.set(p.id, f);
    }
    if (f.height > MIN_PROP && out.bodies.length < max / 2) {
      const b = plinthBox(p);
      const h = f.height + BURY;
      // Fieldstone body up to just under the level, then a lighter capstone course.
      const cap = Math.min(0.12, h * 0.25);
      out.bodies.push({ x: b.cx, y: f.bottom - BURY, z: b.cz, sx: b.sx, sy: h - cap, sz: b.sz, yaw: 0, tone: 0.92 + rnd() * 0.12 });
      out.caps.push({ x: b.cx, y: p.y - cap, z: b.cz, sx: b.sx + 0.04, sy: cap, sz: b.sz + 0.04, yaw: 0, tone: 1 });
    }
    if (p.kind === 'doorway') {
      for (const s of doorStairsOf(index, p)) {
        const yaw = Math.atan2(s.dir.x, s.dir.z);
        const run = s.length / s.treads;
        for (let i = 0; i < s.treads && out.treads.length < max; i++) {
          const top = s.top - ((i + 1) * (s.top - s.foot)) / (s.treads + 1);
          const along = (i + 0.5) * run;
          const bottom = Math.min(s.foot, top) - BURY;
          out.treads.push({ x: s.from.x + s.dir.x * along, y: bottom, z: s.from.z + s.dir.z * along, sx: 1.5, sy: top - bottom, sz: run + 0.01, yaw, tone: 0.94 + rnd() * 0.1 });
        }
      }
    }
  }
  if (cache && live) for (const id of cache.keys()) if (!live.has(id)) cache.delete(id);
  return out;
}

// ---------------------------------------------------------------------------
// Material: coursed fieldstone, worn edges (world-space, no textures)
// ---------------------------------------------------------------------------

/**
 * `kind` 0: plinth body — courses 0.16 m high, staggered stones 0.25–0.55 m long, thin pale lime pointing
 * with a shadowed rim round each stone, a tone per stone; 1: capstone — dressed slabs (joints every ~0.6 m), lighter worn arrises;
 * 2: steps — one stone per tread, lighter worn top edges, darker towards the ground.
 */
function stoneMaterial(kind: 0 | 1 | 2): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: '#ffffff', roughness: 0.95, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec3 aInset;
varying vec3 vStoneW;
varying vec3 vStoneN;
varying vec3 vStoneL;
varying vec3 vStoneS;`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
  vec3 stoneScale = vec3(1.0);
#ifdef USE_INSTANCING
  stoneScale = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
#endif
  // The normal attribute is the face's normal in metres (a bevel is 45° in metres whatever the box's size);
  // three's instancing turns objectNormal into R·objectNormal/S, so hand it n·S.
  objectNormal *= stoneScale;`,
      )
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed = vec3(position) + aInset * (${kind === 1 ? CAP_BEVEL.toFixed(3) : kind === 2 ? NOSE_BEVEL.toFixed(3) : '0.0'} / max(stoneScale, vec3(1e-4)));
  vStoneL = transformed;
  vStoneS = stoneScale;
  vec4 stoneW = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  stoneW = instanceMatrix * stoneW;
  // world normal of the face (as three computes it for lighting)
  vStoneN = normalize(mat3(instanceMatrix) * (objectNormal / max(stoneScale * stoneScale, vec3(1e-6))));
#else
  vStoneN = normal;
#endif
  vStoneW = (modelMatrix * stoneW).xyz;`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vStoneW;
varying vec3 vStoneN;
varying vec3 vStoneL;
varying vec3 vStoneS;
float stoneHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
  {
    vec3 n = normalize(vStoneN);
    float tone = 1.0;
    float joint = 0.0;
    // horizontal coordinate along the face: x on faces looking along z, z on faces looking along x
    float u = abs(n.x) > abs(n.z) ? vStoneW.z : vStoneW.x;
    float side = 1.0 - step(0.75, abs(n.y));
#if ${kind} == 0
    // coursed fieldstone: rows of 0.16 m, staggered stones 0.25-0.55 m long, thin pale lime pointing with a
    // shadowed rim round each stone, a tone (and a touch of hue) per stone
    float rowH = 0.16;
    float row = floor(vStoneW.y / rowH);
    float fy = fract(vStoneW.y / rowH);
    float len = 0.25 + 0.3 * stoneHash(vec2(row, 7.0));
    float uu = u / len + 0.5 * mod(row, 2.0) + stoneHash(vec2(row, 3.0));
    float col = floor(uu);
    float fx = fract(uu);
    vec2 fwj = fwidth(vec2(uu, vStoneW.y / rowH));
    // distance to the nearest joint, in metres
    float dx = min(fx, 1.0 - fx) * len;
    float dy = min(fy, 1.0 - fy) * rowH;
    float dj = min(dx, dy);
    float fwm = max(fwj.x * len, fwj.y * rowH);
    float core = side * (1.0 - smoothstep(0.008, 0.008 + fwm * 1.5, dj));
    float rim = side * (1.0 - smoothstep(0.008, 0.03 + fwm, dj));
    float hs = stoneHash(vec2(col, row));
    float hs2 = stoneHash(vec2(row, col + 17.0));
    tone = 0.86 + 0.24 * hs;
    vec3 hue = mix(vec3(1.0), mix(vec3(1.05, 1.0, 0.92), vec3(0.95, 0.98, 1.03), hs2), 0.8);
    vec3 stoneC = vec3(tone) * hue * (1.0 - 0.22 * rim);
    joint = core;
    diffuseColor.rgb *= mix(stoneC, vec3(1.06, 1.03, 0.95), core);
#elif ${kind} == 1
    // dressed capstone slabs: a joint every ~0.6 m, worn (lighter) top edges
    float uu = u / 0.6;
    float fx = fract(uu);
    float fwj = fwidth(uu);
    joint = side * (1.0 - smoothstep(0.015, 0.015 + fwj * 1.5, min(fx, 1.0 - fx)));
    float hs = stoneHash(vec2(floor(uu), 1.0));
    tone = 0.95 + 0.08 * hs;
    float bevel = step(0.2, n.y) * (1.0 - step(0.95, n.y));
    diffuseColor.rgb *= mix(vec3(tone + 0.06 * bevel), vec3(0.62, 0.6, 0.56), joint);
#else
    // steps: one stone per tread; worn lighter near the top edges and the nose, darker towards the ground
    float toTop = (1.0 - vStoneL.y) * vStoneS.y;
    float toSide = (0.5 - abs(vStoneL.x)) * vStoneS.x;
    float wear = (1.0 - smoothstep(0.0, 0.06, toTop)) * side + (1.0 - smoothstep(0.0, 0.05, toSide)) * step(0.75, n.y) * 0.6;
    float bevel = step(0.2, n.y) * (1.0 - step(0.95, n.y));
    float grime = side * smoothstep(0.1, 0.45, toTop);
    float speck = stoneHash(floor(vStoneW.xz * 23.0) + floor(vStoneW.y * 23.0));
    tone = 1.0 + 0.07 * min(1.0, wear + bevel) - 0.12 * grime + (speck - 0.5) * 0.05 * step(0.75, n.y);
    diffuseColor.rgb *= vec3(tone);
#endif
  }`,
      );
  };
  m.customProgramCacheKey = () => `elsewhere-stone-${kind}`;
  return m;
}

/** Drawn now (debug snapshot / tests). */
export const foundationStats = { plinths: 0, steps: 0, ghost: false };

const _m = new Matrix4();
const _q = new Quaternion();
const _p = new Vector3();
const _s = new Vector3();
const _up = new Vector3(0, 1, 0);
const _c = new Color();

function writeBoxes(mesh: InstancedMesh, boxes: readonly StoneBox[], base: Color): void {
  boxes.forEach((b, i) => {
    _q.setFromAxisAngle(_up, b.yaw);
    _m.compose(_p.set(b.x, b.y, b.z), _q, _s.set(b.sx, b.sy, b.sz));
    mesh.setMatrixAt(i, _m);
    mesh.setColorAt(i, _c.copy(base).multiplyScalar(b.tone));
  });
  mesh.count = boxes.length;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

const ghostGeometry = new BoxGeometry(1, 1, 1).translate(0, 0.5, 0);

export function BuildFoundations() {
  const { bodies, caps, steps, ghost } = useMemo(() => {
    const bodies = new InstancedMesh(STONE_GEOMETRY.body, stoneMaterial(0), MAX / 2);
    const caps = new InstancedMesh(STONE_GEOMETRY.cap, stoneMaterial(1), MAX / 2);
    const steps = new InstancedMesh(STONE_GEOMETRY.tread, stoneMaterial(2), MAX);
    for (const m of [bodies, caps, steps]) {
      m.count = 0;
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
    }
    const ghost = new Mesh(ghostGeometry, new MeshStandardMaterial({ color: '#8fd19e', transparent: true, opacity: 0.45, depthWrite: false }));
    ghost.visible = false;
    return { bodies, caps, steps, ghost };
  }, []);
  const seen = useRef(-1);
  const cache = useRef<FoundationCache>(new Map());

  useFrame(() => {
    // Ghost plinth: a ground-storey house piece whose preview stands above the ground.
    const st = useBuildStore.getState();
    const g = st.ghost;
    ghost.visible = false;
    if (st.mode === 'place' && g && g.level === 0 && FOUNDATION_KINDS.has(st.kind) && Number.isFinite(g.y)) {
      const probe = { kind: st.kind, x: g.x, z: g.z, rot: g.rot };
      const { min } = groundRange(footprintOf(probe));
      if (g.y - min > MIN_PROP) {
        const b = plinthBox(probe);
        ghost.position.set(b.cx, min - BURY, b.cz);
        ghost.scale.set(b.sx, g.y - min + BURY, b.sz);
        (ghost.material as MeshStandardMaterial).color.set(g.ok ? '#8fd19e' : '#e58a7a');
        ghost.visible = true;
      }
    }
    foundationStats.ghost = ghost.visible;
    if (seen.current === pieces.version) return;
    seen.current = pieces.version;
    const parts = foundationParts(pieces.index, cache.current);
    writeBoxes(bodies, parts.bodies, STONE);
    writeBoxes(caps, parts.caps, CAP);
    writeBoxes(steps, parts.treads, STEP);
    foundationStats.plinths = parts.bodies.length;
    foundationStats.steps = parts.treads.length;
  });

  return (
    <>
      <primitive object={bodies} />
      <primitive object={caps} />
      <primitive object={steps} />
      <primitive object={ghost} />
    </>
  );
}
