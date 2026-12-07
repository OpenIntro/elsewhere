/**
 * Brief SG (cycle 11): garden pieces follow the town's seasons. The planter, the flower bed and the window box
 * carry TQ-0 bloom tags on their flower heads (`bloom`, the bed's `bedBloom`) and leaves (`bloomLeaf`)
 * (client/src/build/meshes.ts); when the bloom stage changes (TQ-0 `bloomStage` of the land's phase in
 * client/src/net/weather.ts, read only), the tagged vertex ranges of their cached templates are recoloured from
 * a baked copy with TQ-0's `bloomPalette`, and the instanced groups drawing them get the new colours (one colour
 * upload each). Colours only: no re-group, no new mesh, material, program, light or draw call.
 *
 * - Never in the world's first frame; nothing at all before a payload with a phase.
 * - At most BLOOM_CHUNK_MS of CPU per frame (the SEASON_CHUNK_MS rule of client/src/world/seasonLook.ts); a step
 *   is spread over frames past it.
 * - `summer` (and TOWN_BLOOMS = 'summer') restores the baked arrays exactly.
 * - Palette thumbnails are always the summer look (`withSummerColours`, client/src/build/thumbnails.ts).
 */
import { useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import { Color, type BufferAttribute, type BufferGeometry } from 'three';
import type { PieceKind, SeasonPhase } from '@elsewhere/shared';
import { bloomPalette, bloomStage, type BloomStage, type WinterBeds } from '../world/bloomLook.js';
import { PAGE_WINTER_BEDS } from '../world/seasonLook.js';
import { registerDebugSection } from '../net/index.js';
import { useWeatherStore } from '../net/weather.js';
import { bloomTemplateCount, bloomTemplates, type BloomTemplateRef, type Template, type TaggedRange } from './meshes.js';
import { pieces } from './store.js';

/** The kinds whose templates carry bloom tags (SG-2: the window wall's own built-in flower box too). */
export const BLOOM_PIECE_KINDS: readonly PieceKind[] = ['planter', 'flower_bed', 'window_box', 'wall_window'];
/** CPU time one frame may spend recolouring (equal to seasonLook.ts's SEASON_CHUNK_MS; pinned by a test). */
export const BLOOM_CHUNK_MS = 2;

// ---------------------------------------------------------------------------
// Pure recolouring
// ---------------------------------------------------------------------------

const linCache = new Map<string, [number, number, number]>();
/** Linear rgb of an sRGB hex, as GeoBuilder bakes it (three's Color, colour management on). */
function lin(hex: string): [number, number, number] {
  let v = linCache.get(hex);
  if (!v) {
    const c = new Color(hex);
    linCache.set(hex, (v = [c.r, c.g, c.b]));
  }
  return v;
}
/** Deterministic 0..1 from an index (golden-ratio sequence). */
const frac = (i: number, k = 0.6180339887): number => {
  const x = (i + 1) * k;
  return x - Math.floor(x);
};
/** Whether the i-th flower head is a berry in a stage that has berries (deterministic by index). */
export function isBerry(i: number, share: number): boolean {
  return frac(i, 0.7548776662) < share;
}

/**
 * Recolour the tagged ranges of one bucket's colour array from its baked copy for a stage. Untagged vertices are
 * never written. `summer` (petals null) writes the baked colours back. The flower index runs over the `bloom` and
 * `bedBloom` ranges in insertion order (the palette cycles by it; berries and the shade are picked by it).
 * Returns true when the array now differs from the baked one. `winter` (cycle 12, Brief WB): the page's winter-beds
 * look, read once at boot in seasonLook.ts (the town reads the same value).
 */
export function recolourRanges(colour: Float32Array, baked: Float32Array, ranges: readonly TaggedRange[], stage: BloomStage, winter: WinterBeds = PAGE_WINTER_BEDS): boolean {
  const pal = bloomPalette(stage, winter);
  let differs = false;
  let flower = 0;
  for (const r of ranges) {
    const a = r.start * 3;
    const b = (r.start + r.count) * 3;
    if (r.tag === 'bloomLeaf') {
      const { r: lr, g: lg, b: lb } = pal.leaf;
      for (let i = a; i < b; i += 3) {
        colour[i] = baked[i]! * lr;
        colour[i + 1] = baked[i + 1]! * lg;
        colour[i + 2] = baked[i + 2]! * lb;
      }
      if (lr !== 1 || lg !== 1 || lb !== 1) differs = true;
      continue;
    }
    const idx = flower++;
    if (!pal.petals) {
      colour.set(baked.subarray(a, b), a);
      continue;
    }
    let hex: string;
    if (r.tag === 'bedBloom' && pal.bedPetal) hex = pal.bedPetal;
    else if (pal.berry && isBerry(idx, pal.berry.share)) hex = pal.berry.colour;
    else hex = pal.petals[idx % pal.petals.length]!;
    const [cr, cg, cb] = lin(hex);
    const k = 0.92 + frac(idx) * 0.16;
    for (let i = a; i < b; i += 3) {
      colour[i] = cr * k;
      colour[i + 1] = cg * k;
      colour[i + 2] = cb * k;
    }
    differs = true;
  }
  return differs;
}

/** A short stable hash of a colour array (FNV-1a over its bytes; the same as seasonLook.ts's `colourHash`). */
export function bloomHash(a: Float32Array): string {
  const u = new Uint32Array(a.buffer, a.byteOffset, a.length);
  let h = 0x811c9dc5;
  for (let i = 0; i < u.length; i++) {
    h ^= u[i]!;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

// ---------------------------------------------------------------------------
// Templates: baked copies, the applied stage
// ---------------------------------------------------------------------------

const colourOf = (g: BufferGeometry): BufferAttribute => g.getAttribute('color') as BufferAttribute;
/** The baked colours of each tagged template bucket (copied before the first recolour). */
const bakedOf = new WeakMap<BufferGeometry, Float32Array>();
function baked(g: BufferGeometry): Float32Array {
  let b = bakedOf.get(g);
  if (!b) bakedOf.set(g, (b = (colourOf(g).array as Float32Array).slice()));
  return b;
}
/** The stage each template's colours hold (absent = baked = summer). */
const templateStage = new WeakMap<Template, BloomStage>();
/** Templates whose colours differ from their baked arrays now. */
const differsSet = new WeakSet<Template>();
/** Each template's colour version (bumped on every rewrite); groups copy when theirs is behind. */
const templateVersion = new WeakMap<Template, number>();

/** Recolour one template for a stage (one upload per bucket written). Returns true if it was rewritten. */
export function recolourTemplate(ref: BloomTemplateRef, stage: BloomStage): boolean {
  if ((templateStage.get(ref.template) ?? 'summer') === stage) return false;
  let differs = false;
  for (const [bucket, ranges] of ref.tagged) {
    const g = ref.template.get(bucket);
    if (!g) continue;
    const attr = colourOf(g);
    if (recolourRanges(attr.array as Float32Array, baked(g), ranges, stage)) differs = true;
    attr.needsUpdate = true;
  }
  templateStage.set(ref.template, stage);
  templateVersion.set(ref.template, (templateVersion.get(ref.template) ?? 0) + 1);
  if (differs) differsSet.add(ref.template);
  else differsSet.delete(ref.template);
  return true;
}

/**
 * Palette thumbnails: run `fn` with the template's tagged buckets holding their baked (summer) colours, then put
 * the current look back. A template never recoloured is already baked (nothing is touched).
 */
export function withSummerColours(t: Template, fn: () => void): void {
  const saved: [BufferAttribute, Float32Array][] = [];
  if ((templateStage.get(t) ?? 'summer') !== 'summer') {
    for (const g of t.values()) {
      const b = bakedOf.get(g);
      if (!b) continue;
      const attr = colourOf(g);
      saved.push([attr, (attr.array as Float32Array).slice()]);
      (attr.array as Float32Array).set(b);
      attr.needsUpdate = true;
    }
  }
  try {
    fn();
  } finally {
    for (const [attr, now] of saved) {
      (attr.array as Float32Array).set(now);
      attr.needsUpdate = true;
    }
  }
}

// ---------------------------------------------------------------------------
// Groups (BuildLayer's instanced meshes: each holds a clone of its template)
// ---------------------------------------------------------------------------

/** What the hook needs of a BuildLayer group (structural: GroupEntry). */
export interface BloomGroupLike {
  key: string;
  kind: PieceKind;
  meshes: ReadonlyMap<string, { geometry: BufferGeometry }>;
}
/** The template version each group geometry's colours were copied from. */
const geoVersion = new WeakMap<BufferGeometry, { t: Template; v: number }>();

/** Copy a template's current colours into a group's clone (an upload only if they differ). Returns true if uploaded. */
export function syncGroup(group: BloomGroupLike, ref: BloomTemplateRef): boolean {
  const v = templateVersion.get(ref.template) ?? 0;
  let uploaded = false;
  for (const [bucket, mesh] of group.meshes) {
    const src = ref.template.get(bucket as never);
    if (!src || !ref.tagged.has(bucket as never)) continue;
    const seen = geoVersion.get(mesh.geometry);
    if (seen && seen.t === ref.template && seen.v === v) continue;
    const dst = colourOf(mesh.geometry);
    const a = dst.array as Float32Array;
    const b = colourOf(src).array as Float32Array;
    if (a.length === b.length) {
      let same = true;
      for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) {
          same = false;
          break;
        }
      }
      if (!same) {
        a.set(b);
        dst.needsUpdate = true;
        uploaded = true;
      }
    }
    geoVersion.set(mesh.geometry, { t: ref.template, v });
  }
  return uploaded;
}

/** The template ref of a group (kind|variant|… key, as BuildLayer's baseKey). */
function refOfGroup(g: BloomGroupLike, refs: ReadonlyMap<string, BloomTemplateRef>): BloomTemplateRef | undefined {
  const [kind, variant] = g.key.split('|');
  return refs.get(`${kind}|${variant}`);
}

// ---------------------------------------------------------------------------
// The frame step
// ---------------------------------------------------------------------------

interface BloomState {
  frames: number;
  phase: SeasonPhase | null;
  progress: number;
  /** The stage the pieces show (null until the first phase). */
  stage: BloomStage | null;
  steps: number;
  lastMs: number;
  templatesRecoloured: number;
  groupUploads: number;
  /** What the last scan saw (a new template or group set is rescanned at the same stage). */
  seenTemplates: number;
  seenVersion: number;
}
const state: BloomState = { frames: 0, phase: null, progress: 0, stage: null, steps: 0, lastMs: 0, templatesRecoloured: 0, groupUploads: 0, seenTemplates: 0, seenVersion: -1 };
interface BloomJob {
  stage: BloomStage;
  refs: readonly BloomTemplateRef[];
  groups: BloomGroupLike[];
  nextRef: number;
  nextGroup: number;
  ms: number;
  uploads: number;
}
let job: BloomJob | null = null;

const perfNow = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Tests: forget the frame count and the applied stage (templates keep their colours). */
export function resetBloomPieces(): void {
  Object.assign(state, { frames: 0, phase: null, progress: 0, stage: null, steps: 0, lastMs: 0, templatesRecoloured: 0, groupUploads: 0, seenTemplates: 0, seenVersion: -1 });
  job = null;
}

/**
 * One frame: when the bloom stage changed (or new tagged templates / groups appeared since the last scan), recolour
 * the templates and copy their colours into the groups drawing them, at most BLOOM_CHUNK_MS per frame. Nothing in
 * the first frame, nothing before a phase. Returns true when a step completed in this frame.
 */
export function bloomPiecesFrame(
  phase: SeasonPhase | null,
  progress: number,
  groups: Iterable<BloomGroupLike>,
  version: number,
  clock: () => number = perfNow,
  mode?: 'seasonal' | 'summer',
): boolean {
  state.frames++;
  if (state.frames <= 1 || !phase) return false;
  state.phase = phase;
  state.progress = progress;
  const stage = bloomStage(phase, progress, mode);
  if (!job || job.stage !== stage) {
    const count = bloomTemplateCount();
    if (stage === state.stage && count === state.seenTemplates && version === state.seenVersion) {
      job = null;
      return false;
    }
    const refs = bloomTemplates();
    const byKey = new Map<string, BloomTemplateRef>();
    for (const r of refs) byKey.set(`${r.kind}|${r.variant}`, r);
    const gs: BloomGroupLike[] = [];
    for (const g of groups) if (BLOOM_PIECE_KINDS.includes(g.kind) && refOfGroup(g, byKey)) gs.push(g);
    job = { stage, refs, groups: gs, nextRef: 0, nextGroup: 0, ms: 0, uploads: 0 };
    state.seenTemplates = count;
    state.seenVersion = version;
  }
  const t0 = clock();
  const j: BloomJob = job;
  let out = false;
  while (j.nextRef < j.refs.length) {
    recolourTemplate(j.refs[j.nextRef++]!, j.stage);
    if (clock() - t0 >= BLOOM_CHUNK_MS) break;
  }
  if (j.nextRef >= j.refs.length && clock() - t0 < BLOOM_CHUNK_MS) {
    const byKey = new Map<string, BloomTemplateRef>();
    for (const r of j.refs) byKey.set(`${r.kind}|${r.variant}`, r);
    while (j.nextGroup < j.groups.length) {
      const g = j.groups[j.nextGroup++]!;
      const ref = refOfGroup(g, byKey);
      if (ref && syncGroup(g, ref)) j.uploads++;
      if (clock() - t0 >= BLOOM_CHUNK_MS) break;
    }
  }
  j.ms += clock() - t0;
  if (j.nextRef >= j.refs.length && j.nextGroup >= j.groups.length) {
    state.stage = j.stage;
    state.steps++;
    state.lastMs = j.ms;
    state.groupUploads = j.uploads;
    state.templatesRecoloured = j.refs.filter((r) => differsSet.has(r.template)).length;
    job = null;
    out = true;
  }
  return out;
}

/** snapshot().bloomPieces: the stage, the last step's time, and each tagged template's colour hashes. */
export function bloomPiecesSnapshot() {
  return {
    phase: state.phase,
    progress: state.progress,
    stage: state.stage,
    steps: state.steps,
    lastMs: Math.round(state.lastMs * 1000) / 1000,
    pending: job !== null,
    templatesRecoloured: state.templatesRecoloured,
    groupUploads: state.groupUploads,
    templates: bloomTemplates().map((r) => {
      const g = r.template.get('solid');
      const now = g ? (colourOf(g).array as Float32Array) : null;
      const b = g ? (bakedOf.get(g) ?? now) : null;
      return { kind: r.kind, variant: r.variant, stage: templateStage.get(r.template) ?? 'summer', baked: b ? bloomHash(b) : null, now: now ? bloomHash(now) : null };
    }),
  };
}

/** BuildLayer.tsx: the one hook (a frame step after the layer's own, and the debug section). */
export function useBloomPieces(groups: { readonly current: ReadonlyMap<string, BloomGroupLike> }): void {
  useEffect(() => {
    registerDebugSection('bloomPieces', bloomPiecesSnapshot);
  }, []);
  useFrame(() => {
    const p = useWeatherStore.getState().payload;
    const progress = Math.min(1, Math.max(0, p?.phaseProgress ?? 0));
    bloomPiecesFrame(p?.phase ?? null, Number.isFinite(progress) ? progress : 0, groups.current.values(), pieces.version);
  });
}
