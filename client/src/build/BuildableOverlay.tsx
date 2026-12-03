/**
 * "Show where I can build": while building, the ground within build range is softly tinted —
 *  - a faint warm (straw) tint, no grid: you can build here;
 *  - a deeper muted brick fill, with sparse light dots along its edge only: protected (paths, the
 *    square, near benches and doors, water, the shore) — it reads by lightness (darker than the
 *    straw by day, lighter than the dark ground by night) and the dotted edge, not only by hue;
 *  - an ochre fill inside one amber outline: too steep for a foundation (the 2 x 2 m reference
 *    footprint's relief exceeds the foundation limit);
 *  - a soft diagonal hatch: you could build here after clearing a bush, rock or tree.
 * Marks per cell (`OverlayCells.mark`, cycle 5): bits 0-3 = the sides (−x, +x, −z, +z) where a steep cell
 * meets a drawn cell of another class (the outline is drawn there); `MARK_DOT` = a protected cell in
 * the edge band (an 8-neighbour of another class) on the even cells of the global 0.5 m lattice, so the
 * dots keep their place as the disc follows the player.
 *
 * Approximate on purpose: the class comes from the shared predicates at the cell's centre
 * (`buildableAt`, `natureBlocking` with the cleared set) plus the ground relief under a 2 x 2 m
 * reference footprint (`groundRange` ≤ the foundation limit). A real piece's foundation depends on
 * its own footprint and the owner's pieces, so the ghost stays the authority.
 *
 * Cost: one draw call (one merged mesh of 0.5 m ground-following quads, rebuilt on the CPU when the
 * player moves more than 1 m, when pieces or cleared plants change — at most every 250 ms). It never
 * casts or receives shadows, is not a pick target (picking uses `pickTargets`; raycast is a no-op),
 * is never part of a build group (shadow culling, cutaway) and is hidden outside build mode.
 * Cells under existing ground-storey pieces are left out, so pieces show as they are.
 *
 * Exports for the dock (Brief D mounts it in the ··· menu): `BuildOverlayToggle` and
 * `useBuildOverlay` ({on, setOn}, default on, remembered per viewer). Debug:
 * `snapshot().buildOverlay = {on, cells, calls, expectCalls, callsOk, …}`.
 */
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { BufferAttribute, BufferGeometry, Color, Mesh, ShaderMaterial, Vector3 } from 'three';
import { create } from 'zustand';
import { CONFIG, buildableAt, clearableNature, groundHeight, groundRange, natureBlocking, terrainHeight, type Rect, type Vec2 } from '@elsewhere/shared';
import { registerDebugSection } from '../net/debug.js';
import { runtime } from '../state/runtime.js';
import { safeStorage } from '../state/storage.js';
import { uniforms as envUniforms } from '../world/env.js';
import { pieces, useBuildStore } from './store.js';

// ---------------------------------------------------------------------------
// Classes (pure, Node-testable)
// ---------------------------------------------------------------------------

export type OverlayClass = 'buildable' | 'clear' | 'protected' | 'steep';
/** Cell size (metres): the build grid's fine step. Cell centres sit at (k + ½) · 0.5. */
export const OVERLAY_CELL = 0.5;
/** Side of the reference footprint whose ground relief stands in for "the foundation would fit". */
export const OVERLAY_REFERENCE = 2;
/** Rebuild when the player has moved this far (metres)… */
export const OVERLAY_MOVE = 1;
/** …but at most this often (ms). */
export const OVERLAY_MIN_INTERVAL = 250;
const CLASS_ID: Record<OverlayClass, number> = { buildable: 0, clear: 1, protected: 2, steep: 3 };
/**
 * Kept across rebuilds — the land never changes while the game runs (terrain, protected zones):
 *  - `terrain`: heights on the 0.25 m lattice;
 *  - `land`: per cell, 1 = `buildableAt` ok and the reference relief fits, 0 = protected, 2 = too steep.
 * The plant check (cleared set) and existing pieces are evaluated fresh on every rebuild.
 */
export interface OverlayCache {
  terrain: Map<number, number>;
  land: Map<number, number>;
  /** Optional work counters (tests): each rebuild that uses this cache adds its work here. No effect on the output. */
  stats?: OverlayStats;
}
/** The work one or more rebuilds did (Brief FT: the timing test's deterministic bound). */
export interface OverlayStats {
  /** Cells classified (drawn: inside the disc and not under a piece). */
  cells: number;
  /** Terrain heights sampled (`terrainHeight` calls: lattice points not already in the cache). */
  terrainSamples: number;
  /** Protected-zone tests (`buildableAt` calls: cells whose land answer was not in the cache). */
  zoneTests: number;
  /** Plant tests (`natureBlocking` calls: buildable cells a clearable plant could touch). */
  natureTests: number;
}
export const overlayCache: OverlayCache = { terrain: new Map(), land: new Map() };
const CACHE_MAX = 200_000;
/** A small integer (a fast Map key) for a lattice index pair, |index| < 16384. */
const latticeKey = (a: number, b: number): number => (a + 16384) * 32768 + (b + 16384);

/** The cell (0.5 m square) a ground point lies in: its centre. */
export function cellCentre(p: Vec2): Vec2 {
  const s = OVERLAY_CELL;
  return { x: (Math.floor(p.x / s) + 0.5) * s, z: (Math.floor(p.z / s) + 0.5) * s };
}
function cellRect(c: Vec2): Rect {
  const h = OVERLAY_CELL / 2;
  return { minX: c.x - h, maxX: c.x + h, minZ: c.z - h, maxZ: c.z + h };
}
function referenceRect(c: Vec2): Rect {
  const h = OVERLAY_REFERENCE / 2;
  return { minX: c.x - h, maxX: c.x + h, minZ: c.z - h, maxZ: c.z + h };
}

/**
 * The overlay class of the cell around `p`, straight from the shared predicates (the reference used by
 * the tests; `computeOverlay` gives the same answer faster for a whole disc):
 *  - `buildableAt(centre)` is ok, the 2 x 2 m reference footprint's relief ≤ maxProp and no clearable
 *    plant (not yet cleared) overlaps the cell → buildable;
 *  - the same, but a clearable plant overlaps the cell → clear first;
 *  - `buildableAt` ok but the relief exceeds maxProp → too steep;
 *  - else → protected.
 */
export function classifyCell(p: Vec2, cleared?: ReadonlySet<string>): OverlayClass {
  const c = cellCentre(p);
  if (buildableAt(c).code !== 'ok') return 'protected';
  const g = groundRange(referenceRect(c));
  if (g.max - g.min > CONFIG.building.prop.maxProp + 1e-6) return 'steep';
  return natureBlocking(cellRect(c), cleared) ? 'clear' : 'buildable';
}

export interface OverlayCells {
  /** Cell centres (x, z pairs) of the drawn cells. */
  xz: Float32Array;
  cls: Uint8Array;
  /** Per drawn cell: outline sides (bits 0-3, steep cells) and `MARK_DOT` (protected edge cells). */
  mark: Uint8Array;
  count: number;
  counts: Record<OverlayClass, number>;
  /** Cells left out because an existing ground-storey piece covers them. */
  covered: number;
}

/**
 * Classify every cell whose centre lies within `range` of `centre`. Exactly `classifyCell` per cell,
 * computed in bulk: terrain heights come from the 0.25 m lattice `groundRange` itself samples (the
 * reference footprint's edges fall on it), filled only where a cell needs it; the land answer per cell
 * is kept across rebuilds in `cache` (pass null for a cold rebuild); `natureBlocking` is asked only
 * where a clearable plant is close enough to touch the cell. `covered(rect)` (optional) leaves a cell
 * out (existing pieces).
 */
export function computeOverlay(centre: Vec2, range: number, cleared?: ReadonlySet<string>, covered?: (r: Rect) => boolean, cache: OverlayCache | null = overlayCache): OverlayCells {
  const s = OVERLAY_CELL;
  const i0 = Math.floor((centre.x - range) / s);
  const i1 = Math.floor((centre.x + range) / s);
  const j0 = Math.floor((centre.z - range) / s);
  const j1 = Math.floor((centre.z + range) / s);
  const ni = i1 - i0 + 1;
  const nj = j1 - j0 + 1;
  // Height lattice at 0.25 m: x = (a0 + a) · 0.25. Cell i's reference footprint (centre ± 1 m) starts at
  // lattice index 2i and spans 2·half + 1 samples — exactly the points groundRange samples.
  const L = 0.25;
  const half = Math.round(OVERLAY_REFERENCE / 2 / L); // 4 lattice steps each side
  const w = 2 * half + 1;
  const a0 = 2 * i0 + 1 - half;
  const b0 = 2 * j0 + 1 - half;
  const na = 2 * ni + 2 * half;
  const nb = 2 * nj + 2 * half;
  const h = new Float64Array(na * nb).fill(Number.NaN);
  const terrain = cache?.terrain;
  const land = cache?.land;
  if (terrain && terrain.size > CACHE_MAX) terrain.clear();
  if (land && land.size > CACHE_MAX) land.clear();
  let nTerrain = 0;
  let nZone = 0;
  let nNature = 0;
  const height = (a: number, b: number): number => {
    const o = b * na + a;
    let v = h[o]!;
    if (v === v) return v;
    const A = a0 + a;
    const B = b0 + b;
    const key = latticeKey(A, B);
    const c = terrain?.get(key);
    if (c === undefined) {
      v = terrainHeight(A * L, B * L);
      nTerrain++;
      terrain?.set(key, v);
    } else v = c;
    h[o] = v;
    return v;
  };
  const maxProp = CONFIG.building.prop.maxProp + 1e-6;
  /** 1: buildableAt ok and the reference relief within the foundation limit; 0: protected; 2: too steep. */
  const landAt = (i: number, j: number, c: Vec2): number => {
    const key = latticeKey(i0 + i, j0 + j);
    const known = land?.get(key);
    if (known !== undefined) return known;
    let v = buildableAt(c).code === 'ok' ? 1 : 0;
    nZone++;
    if (v === 1) {
      let mn = Infinity;
      let mx = -Infinity;
      for (let q = 0; q < w; q++)
        for (let k = 0; k < w; k++) {
          const hv = height(2 * i + k, 2 * j + q);
          if (hv < mn) mn = hv;
          if (hv > mx) mx = hv;
        }
      if (mx - mn > maxProp) v = 2;
    }
    land?.set(key, v);
    return v;
  };
  // Clearable plants near the disc (not yet cleared): mark the cells each one could touch.
  const near = new Uint8Array(ni * nj);
  for (const n of clearableNature().values()) {
    if (cleared?.has(n.id)) continue;
    const r = n.radius;
    if (n.position.x + r < i0 * s || n.position.x - r > (i1 + 1) * s || n.position.z + r < j0 * s || n.position.z - r > (j1 + 1) * s) continue;
    const ia = Math.max(0, Math.floor((n.position.x - r) / s) - i0);
    const ib = Math.min(ni - 1, Math.floor((n.position.x + r) / s) - i0);
    const ja = Math.max(0, Math.floor((n.position.z - r) / s) - j0);
    const jb = Math.min(nj - 1, Math.floor((n.position.z + r) / s) - j0);
    for (let j = ja; j <= jb; j++) for (let i = ia; i <= ib; i++) near[j * ni + i] = 1;
  }
  const max = ni * nj;
  const xz = new Float32Array(max * 2);
  const cls = new Uint8Array(max);
  // Drawn cell index per grid slot (-1: not drawn — outside the disc or under a piece), for the marks.
  const slot = new Int32Array(max).fill(-1);
  const counts: Record<OverlayClass, number> = { buildable: 0, clear: 0, protected: 0, steep: 0 };
  let count = 0;
  let cov = 0;
  const r2 = range * range;
  for (let j = 0; j < nj; j++) {
    const cz = (j0 + j + 0.5) * s;
    for (let i = 0; i < ni; i++) {
      const cx = (i0 + i + 0.5) * s;
      if ((cx - centre.x) ** 2 + (cz - centre.z) ** 2 > r2) continue;
      const c = { x: cx, z: cz };
      if (covered?.(cellRect(c))) {
        cov++;
        continue;
      }
      const l = landAt(i, j, c);
      const tested = l === 1 && near[j * ni + i] === 1;
      if (tested) nNature++;
      const k: OverlayClass = l === 0 ? 'protected' : l === 2 ? 'steep' : tested && natureBlocking(cellRect(c), cleared) ? 'clear' : 'buildable';
      xz[count * 2] = cx;
      xz[count * 2 + 1] = cz;
      cls[count] = CLASS_ID[k];
      slot[j * ni + i] = count;
      counts[k]++;
      count++;
    }
  }
  const mark = new Uint8Array(count);
  const clsAt = (i: number, j: number): number => {
    if (i < 0 || j < 0 || i >= ni || j >= nj) return -1;
    const c = slot[j * ni + i]!;
    return c < 0 ? -1 : cls[c]!;
  };
  const P = CLASS_ID.protected;
  const S = CLASS_ID.steep;
  for (let j = 0; j < nj; j++)
    for (let i = 0; i < ni; i++) {
      const c = slot[j * ni + i]!;
      if (c < 0) continue;
      const k = cls[c]!;
      if (k === S) {
        let m = 0;
        for (let s = 0; s < 4; s++) {
          const n = clsAt(i + SIDES[s]![0], j + SIDES[s]![1]);
          if (n >= 0 && n !== S) m |= 1 << s;
        }
        mark[c] = m;
      } else if (k === P && (((i0 + i + j0 + j) % 2) + 2) % 2 === 0) {
        let edge = false;
        for (let dj = -1; dj <= 1 && !edge; dj++)
          for (let di = -1; di <= 1; di++) {
            const n = di || dj ? clsAt(i + di, j + dj) : -1;
            if (n >= 0 && n !== P) {
              edge = true;
              break;
            }
          }
        if (edge) mark[c] = MARK_DOT;
      }
    }
  const st = cache?.stats;
  if (st) {
    st.cells += count;
    st.terrainSamples += nTerrain;
    st.zoneTests += nZone;
    st.natureTests += nNature;
  }
  return { xz, cls, mark, count, counts, covered: cov };
}
/** `OverlayCells.mark`: a protected edge cell that carries a dot. */
export const MARK_DOT = 16;
/** Outline side bits 0-3: the neighbour at −x, +x, −z, +z. */
const SIDES: readonly (readonly [number, number])[] = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];
/**
 * Cells that draw a mark (a pattern element over the plain tint): clear-first cells (hatch), protected edge
 * cells with a dot, steep cells with at least one outline side. Buildable cells draw none. (Cycle 04 drew a
 * pattern in every cell: the 1 m grid, a dot per protected cell, contours, the hatch.)
 */
export function overlayMarkCount(r: OverlayCells): { hatch: number; dot: number; outline: number; total: number } {
  let hatch = 0;
  let dot = 0;
  let outline = 0;
  for (let c = 0; c < r.count; c++) {
    const k = r.cls[c]!;
    const m = r.mark[c]!;
    if (k === CLASS_ID.clear) hatch++;
    else if (k === CLASS_ID.protected && m & MARK_DOT) dot++;
    else if (k === CLASS_ID.steep && m & 15) outline++;
  }
  return { hatch, dot, outline, total: hatch + dot + outline };
}
/** Class name of a `computeOverlay` class id. */
export const OVERLAY_CLASSES: readonly OverlayClass[] = ['buildable', 'clear', 'protected', 'steep'];

// ---------------------------------------------------------------------------
// Toggle (per viewer, remembered)
// ---------------------------------------------------------------------------

const STORAGE_KEY = 'elsewhere.buildOverlay.v1';
function readOn(): boolean {
  return safeStorage.get(STORAGE_KEY) !== 'off';
}
export interface BuildOverlayState {
  on: boolean;
  setOn(on: boolean): void;
}
/** Show buildable land: on by default, remembered in this browser (storage failures ignored). */
export const useBuildOverlay = create<BuildOverlayState>()((set) => ({
  on: readOn(),
  setOn: (on) => {
    safeStorage.set(STORAGE_KEY, on ? 'on' : 'off');
    set({ on });
  },
}));

/**
 * The ··· menu item (mounted by the dock, full dock and landscape strip). A checkbox menu item using the
 * menu's own item style; `onToggle` lets the menu close itself after a press.
 */
export function BuildOverlayToggle({ className = 'build-menu__item', onToggle }: { className?: string; onToggle?: (on: boolean) => void } = {}) {
  const on = useBuildOverlay((s) => s.on);
  const setOn = useBuildOverlay((s) => s.setOn);
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={on}
      className={className}
      onClick={() => {
        setOn(!on);
        onToggle?.(!on);
      }}
      data-testid="build-overlay-toggle"
      data-on={on ? 'yes' : 'no'}
      title="Roughly where you can build. The piece preview always has the final say."
      style={{ display: 'flex', alignItems: 'flex-start', gap: 8, textAlign: 'left' }}
    >
      <span aria-hidden="true" style={{ width: '1em', flex: 'none', fontWeight: 600 }}>
        {on ? '✓' : ''}
      </span>
      <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span>Show buildable land</span>
        <span style={{ fontSize: '0.8em', opacity: 0.72 }}>About: tinted builds · dotted edge: kept clear · hatched: clear first · amber outline: too steep</span>
      </span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** Most cells a disc of build range can hold (0.5 m cells, range ≤ 12 m). */
const MAX_CELLS = 2400;
/** Lift above the ground (metres), plus polygon offset, so the tint never fights the terrain. */
const LIFT = 0.05;

const srgb = (hex: string) => new Color(hex).convertSRGBToLinear();
const VERT = /* glsl */ `
attribute float aClass;
attribute float aMark;
varying vec3 vWorld;
varying float vClass;
varying float vMark;
void main() {
  vClass = aClass;
  vMark = aMark;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const FRAG = /* glsl */ `
uniform vec3 uCentre;
uniform float uRange;
uniform float uOpacity;
uniform float uDaylight;
uniform vec3 uWarm;
uniform vec3 uHatch;
uniform vec3 uBrick;
uniform vec3 uBrickNight;
uniform vec3 uDot;
uniform vec3 uOchre;
uniform vec3 uAmber;
varying vec3 vWorld;
varying float vClass;
varying float vMark;
// bit k (0..4) of the cell's mark (the four quad corners carry the same value: no interpolation drift)
float bit(float m, float k) { return mod(floor(m / exp2(k) + 0.001), 2.0); }
void main() {
  float d = distance(vWorld.xz, uCentre.xz);
  float fade = 1.0 - smoothstep(uRange * 0.62, uRange, d);
  float m = floor(vMark + 0.5);
  // Position inside the 0.5 m cell, 0..1 (cell edges lie on the 0.5 m lattice).
  vec2 q = fract(vWorld.xz * 2.0);
  vec2 fq = fwidth(vWorld.xz * 2.0);
  vec3 col;
  float a;
  // At night the ground goes dark: the tint follows (readable, never a glowing carpet). Refusals dim
  // less than the warm tint, so where you cannot build stays readable at night.
  float night = mix(0.42, 1.0, uDaylight);
  if (vClass < 0.5) {
    // Buildable: a faint warm tint, nothing drawn on it.
    col = uWarm * night;
    a = mix(0.2, 0.15, uDaylight);
  } else if (vClass < 1.5) {
    // Clear first: a soft diagonal hatch (two stripes per metre).
    float t = (vWorld.x + vWorld.z) * 2.0;
    float fw = fwidth(t);
    float s = abs(fract(t) - 0.5);
    float stripe = smoothstep(0.2 + fw, 0.2 - fw, s);
    col = uHatch * night;
    a = 0.07 + stripe * 0.24;
  } else if (vClass < 2.5) {
    // Protected: a firm muted-brick fill — darker than the straw by day, lighter than the dark ground at
    // night — and, on its edge band only, one small light dot per marked cell.
    vec2 c = q - 0.5;
    float r = length(c * vec2(1.0, 1.0));
    float fwd = max(fq.x, fq.y) * 0.75;
    float spot = bit(m, 4.0) * (1.0 - smoothstep(0.13 - fwd, 0.13 + fwd, r));
    col = mix(mix(uBrickNight, uBrick, uDaylight), uDot * mix(0.8, 1.0, uDaylight), spot);
    a = mix(mix(0.32, 0.44, uDaylight), 0.6, spot);
  } else {
    // Too steep for a foundation: an ochre fill, and one amber outline where the steep patch meets other land
    // (a 0.05 m line just inside each marked side).
    float w = 0.1;
    float e = 0.0;
    e = max(e, bit(m, 0.0) * (1.0 - smoothstep(w - fq.x, w + fq.x, q.x)));
    e = max(e, bit(m, 1.0) * (1.0 - smoothstep(w - fq.x, w + fq.x, 1.0 - q.x)));
    e = max(e, bit(m, 2.0) * (1.0 - smoothstep(w - fq.y, w + fq.y, q.y)));
    e = max(e, bit(m, 3.0) * (1.0 - smoothstep(w - fq.y, w + fq.y, 1.0 - q.y)));
    vec3 fill = uOchre * mix(0.62, 1.0, uDaylight);
    col = mix(fill, uAmber * mix(0.85, 1.0, uDaylight), e);
    a = mix(0.32, 0.8, e);
  }
  gl_FragColor = vec4(col, a * fade * uOpacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Live numbers for the debug section and tests. */
export const overlayStats = {
  cells: 0,
  calls: 0,
  drawn: 0,
  rebuilds: 0,
  ms: 0,
  counts: { buildable: 0, clear: 0, protected: 0, steep: 0 } as Record<OverlayClass, number>,
  visible: false,
};

function coveredByPiece(r: Rect): boolean {
  for (const q of pieces.index.query(r)) {
    if (q.level !== 0) continue;
    return true;
  }
  return false;
}

registerDebugSection('buildOverlay', () => {
  const st = useBuildStore.getState();
  const on = useBuildOverlay.getState().on;
  const expectCalls = st.mode !== 'off' && on && overlayStats.cells > 0 ? 1 : 0;
  return {
    on,
    building: st.mode !== 'off',
    cells: overlayStats.visible ? overlayStats.cells : 0,
    calls: overlayStats.calls,
    expectCalls,
    callsOk: overlayStats.calls === expectCalls,
    counts: { ...overlayStats.counts },
    rebuilds: overlayStats.rebuilds,
    rebuildMs: Math.round(overlayStats.ms * 100) / 100,
  };
});

/** The overlay (mounted once inside BuildLayer). */
export function BuildableOverlay() {
  const { mesh, geo, mat } = useMemo(() => {
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(MAX_CELLS * 4 * 3), 3));
    geo.setAttribute('aClass', new BufferAttribute(new Float32Array(MAX_CELLS * 4), 1));
    geo.setAttribute('aMark', new BufferAttribute(new Float32Array(MAX_CELLS * 4), 1));
    const idx = new Uint16Array(MAX_CELLS * 6);
    for (let c = 0; c < MAX_CELLS; c++) {
      const v = c * 4;
      idx.set([v, v + 2, v + 1, v + 1, v + 2, v + 3], c * 6);
    }
    geo.setIndex(new BufferAttribute(idx, 1));
    geo.setDrawRange(0, 0);
    const mat = new ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uCentre: { value: new Vector3() },
        uRange: { value: CONFIG.building.range },
        uOpacity: { value: 0 },
        uDaylight: envUniforms.uDaylight,
        uWarm: { value: srgb('#f6dfa8') },
        uHatch: { value: srgb('#f3ead2') },
        uBrick: { value: srgb('#76402f') },
        uBrickNight: { value: srgb('#a06a5b') },
        uDot: { value: srgb('#f0dccf') },
        uOchre: { value: srgb('#9c6a2c') },
        uAmber: { value: srgb('#f4bd4f') },
      },
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const mesh = new Mesh(geo, mat);
    mesh.name = 'buildable-overlay';
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = -1;
    mesh.visible = false;
    // Never a pick target (build picking uses pickTargets; this keeps any scene raycast off it too).
    mesh.raycast = () => {};
    mesh.onAfterRender = () => {
      overlayStats.drawn++;
    };
    return { mesh, geo, mat };
  }, []);

  useEffect(
    () => () => {
      geo.dispose();
      mat.dispose();
      overlayStats.visible = false;
      overlayStats.calls = 0;
    },
    [geo, mat],
  );

  const last = useMemo(() => ({ x: Infinity, z: Infinity, version: -1, cleared: null as ReadonlySet<string> | null, at: -Infinity, wasShown: false }), []);

  useFrame((_, dt) => {
    // Draws of the frame just rendered (the hook runs before this frame's render).
    overlayStats.calls = overlayStats.drawn;
    overlayStats.drawn = 0;
    const st = useBuildStore.getState();
    const lp = runtime.localPlayer;
    const show = st.mode !== 'off' && useBuildOverlay.getState().on && lp.ready;
    if (!show) {
      mesh.visible = false;
      overlayStats.visible = false;
      mat.uniforms.uOpacity!.value = 0;
      last.wasShown = false;
      return;
    }
    const now = performance.now();
    const moved = Math.hypot(lp.x - last.x, lp.z - last.z) > OVERLAY_MOVE;
    const changed = pieces.version !== last.version || st.cleared !== last.cleared;
    // Shown again (entering build mode, toggled on): rebuild at once, never show an old disc.
    if (!last.wasShown || ((moved || changed) && now - last.at >= OVERLAY_MIN_INTERVAL)) {
      const t0 = performance.now();
      const range = CONFIG.building.range;
      const r = computeOverlay({ x: lp.x, z: lp.z }, range, st.cleared, coveredByPiece);
      writeGeometry(geo, r);
      overlayStats.ms = performance.now() - t0;
      overlayStats.rebuilds++;
      overlayStats.cells = r.count;
      overlayStats.counts = { ...r.counts };
      (mat.uniforms.uCentre!.value as Vector3).set(lp.x, 0, lp.z);
      mat.uniforms.uRange!.value = range;
      last.x = lp.x;
      last.z = lp.z;
      last.version = pieces.version;
      last.cleared = st.cleared;
      last.at = now;
      last.wasShown = true;
    }
    mesh.visible = overlayStats.cells > 0;
    overlayStats.visible = mesh.visible;
    // A gentle fade in on entering build mode.
    const u = mat.uniforms.uOpacity!;
    u.value = Math.min(1, (u.value as number) + Math.min(dt, 0.1) * 4);
  });

  return <primitive object={mesh} />;
}

const cornerCache = new Map<number, number>();
/** Write the cells as ground-following quads (corner heights from the visible ground). */
function writeGeometry(geo: BufferGeometry, r: OverlayCells): void {
  const pos = geo.getAttribute('position') as BufferAttribute;
  const cls = geo.getAttribute('aClass') as BufferAttribute;
  const mk = geo.getAttribute('aMark') as BufferAttribute;
  const P = pos.array as Float32Array;
  const C = cls.array as Float32Array;
  const M = mk.array as Float32Array;
  const h = OVERLAY_CELL / 2;
  const n = Math.min(r.count, MAX_CELLS);
  // Corners lie on the 0.5 m lattice: keyed, so neighbouring quads share exact heights (no cracks), and
  // kept across rebuilds (the island's ground — terrain, decks, town floors — is static).
  if (cornerCache.size > CACHE_MAX) cornerCache.clear();
  const corner = (x: number, z: number): number => {
    const key = latticeKey(Math.round(x * 2), Math.round(z * 2));
    let y = cornerCache.get(key);
    if (y === undefined) {
      y = groundHeight(x, z) + LIFT;
      cornerCache.set(key, y);
    }
    return y;
  };
  for (let c = 0; c < n; c++) {
    const x = r.xz[c * 2]!;
    const z = r.xz[c * 2 + 1]!;
    const o = c * 12;
    const xs = [x - h, x + h, x - h, x + h];
    const zs = [z - h, z - h, z + h, z + h];
    for (let v = 0; v < 4; v++) {
      P[o + v * 3] = xs[v]!;
      P[o + v * 3 + 1] = corner(xs[v]!, zs[v]!);
      P[o + v * 3 + 2] = zs[v]!;
      C[c * 4 + v] = r.cls[c]!;
      M[c * 4 + v] = r.mark[c]!;
    }
  }
  pos.needsUpdate = true;
  cls.needsUpdate = true;
  mk.needsUpdate = true;
  geo.setDrawRange(0, n * 6);
}
