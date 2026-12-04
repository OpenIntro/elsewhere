/**
 * Cycle 09 (Brief TW): how the land looks in each season phase (client/src/net/weather.ts `phase`,
 * decided by the server). CPU recolouring only: zero programs, draw calls, instances or triangles.
 *
 * - The ground: `groundTint(phase, progress)` → the SW-0 painter (snowCover.ts) blends a straw multiplier
 *   into open, flat, unpaved ground.
 * - Tree templates (Nature.tsx): the canopy (and fruit) vertices of the deciduous templates are recoloured
 *   from their baked colours by `templateLook`; pines and trunks never.
 * - Wildflowers: the flower template meshes are hidden or drawn as a prefix (`InstancedMesh.count`) by
 *   `flowerShare`, and their petals recoloured (snowdrops, crocuses, asters).
 * - Grass tufts: multiplied by the ground's straw tint (same amount), so tufts and ground agree.
 *
 * Quantised: a look **step** = phase + floor(progress × 8); each consumer recolours only when it changes.
 * At `summer` every template is its baked array exactly and every flower mesh is drawn at full count.
 * Brief RA never edits this file.
 */
import { Color } from 'three';
import type { SeasonPhase } from '@elsewhere/shared';
import { NO_TINT, type GroundLook } from './snowCover.js';

/** Steps per phase. */
export const LOOK_STEPS = 8;

/** The look step of a phase and progress ('-' until the phase is known). */
export function lookStep(phase: SeasonPhase | null, progress: number): string {
  return phase ? `${phase}:${stepIndex(progress)}` : '-';
}
function stepIndex(progress: number): number {
  const p = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  return Math.min(LOOK_STEPS - 1, Math.floor(p * LOOK_STEPS));
}
/** 0..1 quantised progress the tables are read at (step 0 → 0, the last step → 1). */
function q(progress: number): number {
  return stepIndex(progress) / (LOOK_STEPS - 1);
}

const lin = (hex: string): [number, number, number] => {
  const c = new Color(hex);
  return [c.r, c.g, c.b];
};

// ---------------------------------------------------------------------------
// Ground
// ---------------------------------------------------------------------------

/** Straw: the multiplier dry winter grass is tinted with. */
export const STRAW = { r: 1.12, g: 0.98, b: 0.66 } as const;

/** The ground's straw amount for a phase (0..1), read at the quantised progress. */
export function strawAmount(phase: SeasonPhase | null, progress: number): number {
  switch (phase) {
    case 'deep_winter':
      return 0.45;
    case 'late_winter':
      return 0.4;
    case 'early_spring':
      return 0.4 * (1 - q(progress));
    case 'autumn':
      return 0.25 * q(progress);
    default:
      return 0; // spring, summer, unknown
  }
}

/** The ground's season tint for a phase and its 0..1 progress (null = phase not known yet: none). */
export function groundTint(phase: SeasonPhase | null, progress: number): GroundLook['tint'] {
  const amount = strawAmount(phase, progress);
  return amount > 0 ? { ...STRAW, amount } : NO_TINT;
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

/**
 * How one class of vertices is drawn: `abs` false → a multiplier (c + (c × rgb − c) × amount);
 * `abs` true → a colour (linear), scaled by the vertex's own shade (c + (rgb × shade − c) × amount).
 * amount 0 = the baked colour.
 */
export interface PartLook {
  r: number;
  g: number;
  b: number;
  amount: number;
  abs: boolean;
}
export const NO_LOOK: PartLook = Object.freeze({ r: 1, g: 1, b: 1, amount: 0, abs: false });

/** Vertex classes in a template's mask. */
export const MASK = { none: 0, canopy: 1, fruit: 2, petalA: 3, petalB: 4 } as const;

/** Every template that may be recoloured (pines are registered but never change). */
export type TemplateKind = 'oak' | 'birch' | 'fruit' | 'flowers' | 'tuft';

export interface TemplateLook {
  /** Canopy blobs, by tree kind. */
  canopy: Record<'oak' | 'birch' | 'fruit', PartLook>;
  /** The fruit trees' fruit dots. */
  fruitDots: PartLook;
  /** Petals of flowers0..3: [colour A, colour B] per template. */
  petals: readonly (readonly [PartLook, PartLook])[];
  /** Grass tufts: the ground's straw multiplier and amount. */
  tuft: PartLook;
}

const mul = (r: number, g: number, b: number, amount: number): PartLook => ({ r, g, b, amount, abs: false });
const abs = (hex: string, amount: number): PartLook => {
  const [r, g, b] = lin(hex);
  return { r, g, b, amount, abs: true };
};

const DULL = [0.72, 0.62, 0.5] as const;
const FRESH = [1.05, 1.15, 0.85] as const;
const BLOSSOM_PINK = '#f2d6dc';
const BLOSSOM_WHITE = '#f7f1ea';
const AUTUMN = { oak: '#c98a3a', birch: '#d8b74a', fruit: '#d9822b' } as const;
const SNOWDROP = '#f4f2ea';
const SNOWDROP_TIP = '#dfead2';
const DAFFODIL = ['#f1cf3c', '#e9b82c'] as const;
const CROCUS = ['#9a6fd0', '#b48be0'] as const;
const ASTER = '#8f6cc0';
const RUST = '#b8612f';

/** Blossom on the fruit trees in spring: 0.75 while progress < 0.5, fading to 0 by 0.8. */
export function blossomAmount(progress: number): number {
  const p = q(progress);
  if (p < 0.5) return 0.75;
  if (p >= 0.8) return 0;
  return (0.75 * (0.8 - p)) / 0.3;
}

const allPetals = (a: PartLook, b: PartLook) => [0, 1, 2, 3].map(() => [a, b] as const);

/** What every recolourable template shows at a phase and progress (pure; summer = all NO_LOOK). */
export function templateLook(phase: SeasonPhase | null, progress: number): TemplateLook {
  const straw = strawAmount(phase, progress);
  const tuft = straw > 0 ? mul(STRAW.r, STRAW.g, STRAW.b, straw) : NO_LOOK;
  const none = { canopy: { oak: NO_LOOK, birch: NO_LOOK, fruit: NO_LOOK }, fruitDots: NO_LOOK, petals: allPetals(NO_LOOK, NO_LOOK), tuft };
  switch (phase) {
    case 'deep_winter':
    case 'late_winter': {
      const a = phase === 'deep_winter' ? 0.7 : 0.6;
      const dull = mul(DULL[0], DULL[1], DULL[2], a);
      // Deep winter: no flowers are drawn at all (their petals stay baked); late winter: snowdrops.
      const petals = phase === 'late_winter' ? allPetals(abs(SNOWDROP, 1), abs(SNOWDROP_TIP, 1)) : none.petals;
      return { canopy: { oak: dull, birch: dull, fruit: dull }, fruitDots: dull, petals, tuft };
    }
    case 'early_spring': {
      const a = 0.4 * q(progress);
      const fresh = a > 0 ? mul(FRESH[0], FRESH[1], FRESH[2], a) : NO_LOOK;
      const yellow = [abs(DAFFODIL[0], 1), abs(DAFFODIL[1], 1)] as const;
      const purple = [abs(CROCUS[0], 1), abs(CROCUS[1], 1)] as const;
      return { canopy: { oak: fresh, birch: fresh, fruit: fresh }, fruitDots: NO_LOOK, petals: [yellow, yellow, purple, purple], tuft };
    }
    case 'spring': {
      const a = blossomAmount(progress);
      return {
        canopy: { oak: NO_LOOK, birch: NO_LOOK, fruit: a > 0 ? abs(BLOSSOM_PINK, a) : NO_LOOK },
        fruitDots: a > 0 ? abs(BLOSSOM_WHITE, a) : NO_LOOK,
        petals: none.petals,
        tuft,
      };
    }
    case 'autumn': {
      const a = 0.2 + 0.55 * q(progress);
      return {
        canopy: { oak: abs(AUTUMN.oak, a), birch: abs(AUTUMN.birch, a), fruit: abs(AUTUMN.fruit, a) },
        fruitDots: NO_LOOK,
        petals: allPetals(abs(ASTER, 1), abs(RUST, 1)),
        tuft,
      };
    }
    default:
      return none; // summer and unknown: the baked colours
  }
}

/** Share of the wildflowers drawn (0 = flower meshes hidden; 1 = full count). */
export function flowerShare(phase: SeasonPhase | null): number {
  switch (phase) {
    case 'deep_winter':
      return 0;
    case 'late_winter':
      return 0.25;
    case 'early_spring':
      return 0.6;
    case 'autumn':
      return 0.5;
    default:
      return 1; // spring, summer, unknown
  }
}

/** Instances drawn of a flower mesh with `capacity` instances at a share (the prefix; ids never move). */
export function flowerCount(share: number, capacity: number): number {
  return share >= 1 ? capacity : Math.ceil(Math.max(0, share) * capacity);
}

/** The look of one vertex class of one template kind. */
function partFor(look: TemplateLook, kind: TemplateKind, variant: number, cls: number): PartLook {
  if (kind === 'tuft') return look.tuft;
  if (cls === MASK.none) return NO_LOOK;
  if (kind === 'flowers') {
    const p = look.petals[variant % look.petals.length]!;
    return cls === MASK.petalA ? p[0] : cls === MASK.petalB ? p[1] : NO_LOOK;
  }
  if (cls === MASK.canopy) return look.canopy[kind];
  if (cls === MASK.fruit) return look.fruitDots;
  return NO_LOOK;
}

/**
 * One template's colours: baked → out, every vertex by its class's PartLook (tufts: every vertex).
 * `shade` = each masked vertex's brightness relative to its part's base colour (for `abs` looks).
 * Returns whether any vertex differs from baked (false: out is a plain copy of baked).
 */
export function recolourTemplate(
  kind: TemplateKind,
  variant: number,
  baked: Float32Array,
  mask: Uint8Array,
  shade: Float32Array,
  look: TemplateLook,
  out: Float32Array,
): boolean {
  const parts: PartLook[] = [];
  let any = false;
  for (let c = 0; c <= MASK.petalB; c++) {
    parts[c] = partFor(look, kind, variant, c);
    if (parts[c]!.amount > 0) any = true;
  }
  if (!any) {
    out.set(baked);
    return false;
  }
  const n = mask.length;
  for (let i = 0; i < n; i++) {
    const pl = parts[mask[i]!] ?? NO_LOOK;
    const j = i * 3;
    const r = baked[j]!;
    const g = baked[j + 1]!;
    const b = baked[j + 2]!;
    if (pl.amount <= 0) {
      out[j] = r;
      out[j + 1] = g;
      out[j + 2] = b;
    } else if (pl.abs) {
      const s = shade[i]!;
      out[j] = r + (pl.r * s - r) * pl.amount;
      out[j + 1] = g + (pl.g * s - g) * pl.amount;
      out[j + 2] = b + (pl.b * s - b) * pl.amount;
    } else {
      out[j] = r + (r * pl.r - r) * pl.amount;
      out[j + 1] = g + (g * pl.g - g) * pl.amount;
      out[j + 2] = b + (b * pl.b - b) * pl.amount;
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// The registry Nature.tsx fills, and the per-frame applier
// ---------------------------------------------------------------------------

export interface SeasonTemplate {
  /** e.g. 'oak0', 'flowers2', 'tuft1', 'pine1' (pines: registered for the snapshot, never recoloured). */
  key: string;
  kind: TemplateKind | 'pine';
  variant: number;
  /** The template geometry's `color` attribute array (what the GPU reads). */
  colour: Float32Array;
  /** Marks the attribute for one upload. */
  upload(): void;
  baked: Float32Array;
  mask: Uint8Array;
  shade: Float32Array;
}
/** The bits of an InstancedMesh the flower share needs. */
export interface FlowerMeshLike {
  visible: boolean;
  count: number;
}
interface FlowerSlot {
  mesh: FlowerMeshLike;
  capacity: number;
}

const templates: SeasonTemplate[] = [];
const flowerMeshes: FlowerSlot[] = [];
const state = {
  phase: null as SeasonPhase | null,
  progress: 0,
  step: '-',
  share: 1,
  templatesRecoloured: 0,
  lastMs: 0,
  steps: 0,
};

/** Nature.tsx: a new set of templates and flower meshes (on every rebuild): the next frame re-applies the look. */
export function resetSeasonTemplates(): void {
  templates.length = 0;
  flowerMeshes.length = 0;
  state.step = '-';
  state.share = 1;
  job = null;
}
export function registerSeasonTemplate(t: SeasonTemplate): void {
  templates.push(t);
}
export function registerFlowerMesh(mesh: FlowerMeshLike, capacity: number): void {
  flowerMeshes.push({ mesh, capacity });
}

const perfNow = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** CPU time one frame may spend recolouring templates (a step is spread over frames past it). */
export const SEASON_CHUNK_MS = 2;

/** The look parts one template reads (a template whose parts did not change between steps is not rewritten). */
function partsSig(look: TemplateLook, t: SeasonTemplate): string {
  if (t.kind === 'pine') return '';
  if (t.kind === 'tuft') return JSON.stringify(look.tuft);
  if (t.kind === 'flowers') return JSON.stringify(look.petals[t.variant % look.petals.length]);
  return JSON.stringify([look.canopy[t.kind], look.fruitDots]);
}
const applied = new WeakMap<SeasonTemplate, string>();
/** Templates whose colours differ from their baked array now. */
const differs = new WeakSet<SeasonTemplate>();
let job: { step: string; phase: SeasonPhase; look: TemplateLook; next: number; ms: number } | null = null;

/**
 * One frame (Nature.tsx useFrame, never the world's first frame): when the look step changed, recolour the
 * templates whose look changed (one upload each), at most SEASON_CHUNK_MS per frame, then set the flower meshes'
 * visibility and count. Nothing at all before the first payload with a phase (`phase` null). Returns true when
 * a step was completed in this frame.
 */
export function seasonLookFrame(phase: SeasonPhase | null, progress: number, clock: () => number = perfNow): boolean {
  if (!phase) return false;
  const step = lookStep(phase, progress);
  state.phase = phase;
  state.progress = progress;
  if (!job || job.step !== step) {
    if (step === state.step) {
      job = null;
      return false;
    }
    job = { step, phase, look: templateLook(phase, progress), next: 0, ms: 0 };
  }
  const t0 = clock();
  while (job.next < templates.length) {
    const t = templates[job.next++]!;
    if (t.kind === 'pine') continue;
    const sig = partsSig(job.look, t);
    if (applied.get(t) !== sig) {
      if (recolourTemplate(t.kind, t.variant, t.baked, t.mask, t.shade, job.look, t.colour)) differs.add(t);
      else differs.delete(t);
      t.upload();
      const info = infoCache.get(t);
      if (info) info.now = null;
      applied.set(t, sig);
    }
    if (clock() - t0 >= SEASON_CHUNK_MS) break;
  }
  job.ms += clock() - t0;
  if (job.next < templates.length) return false;
  const share = flowerShare(job.phase);
  for (const f of flowerMeshes) {
    f.mesh.visible = share > 0;
    f.mesh.count = share > 0 ? flowerCount(share, f.capacity) : f.capacity;
  }
  state.step = job.step;
  state.share = share;
  state.templatesRecoloured = templates.filter((t) => differs.has(t)).length;
  state.lastMs = job.ms;
  state.steps++;
  job = null;
  return true;
}

/** A short stable hash of a colour array (FNV-1a over its bytes): tests compare arrays without shipping them. */
export function colourHash(a: Float32Array): string {
  const u = new Uint32Array(a.buffer, a.byteOffset, a.length);
  let h = 0x811c9dc5;
  for (let i = 0; i < u.length; i++) {
    h ^= u[i]!;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** Per-template snapshot detail, hashed once (the current colours again only after the template is rewritten). */
const infoCache = new WeakMap<SeasonTemplate, { kind: SeasonTemplate['kind']; vertices: number; masked: number; baked: string; now: string | null }>();
function templateInfo(t: SeasonTemplate) {
  let c = infoCache.get(t);
  if (!c) {
    c = { kind: t.kind, vertices: t.mask.length, masked: t.mask.reduce((s, m) => s + (m ? 1 : 0), 0), baked: colourHash(t.baked), now: null };
    infoCache.set(t, c);
  }
  if (c.now === null) c.now = colourHash(t.colour);
  return { ...c };
}

/** snapshot().seasonLook */
export function seasonLookSnapshot() {
  const capacity = flowerMeshes.reduce((s, f) => s + f.capacity, 0);
  return {
    phase: state.phase,
    progress: state.progress,
    step: state.step,
    flowerShare: state.share,
    /** Flower meshes drawn now (0 in deep winter). */
    flowersVisible: flowerMeshes.filter((f) => f.mesh.visible).length,
    templatesRecoloured: state.templatesRecoloured,
    lastMs: Math.round(state.lastMs * 100) / 100,
    // Extra detail for the suite:
    steps: state.steps,
    flowerMeshes: flowerMeshes.length,
    flowerInstances: { drawn: flowerMeshes.reduce((s, f) => s + (f.mesh.visible ? f.mesh.count : 0), 0), total: capacity },
    templates: Object.fromEntries(templates.map((t) => [t.key, templateInfo(t)])),
  };
}
