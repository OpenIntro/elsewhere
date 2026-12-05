/**
 * Cycle 08w (Brief SN): snow lying on the ground, drawn without touching any shader.
 *
 * The terrain keeps a copy of its baked vertex colours; when the snow cover (client/src/net/weather.ts
 * `weatherNow().snowCover`, the server's value eased over ~30 s) moves to another 1/32 step, its colours
 * are blended towards snow on the CPU, per vertex by
 *     cover × slope factor (normal.y) × (1 − 0.65 × paved) × a fixed noise,
 * at most once every RECOLOUR_MIN_MS, chunked to ≤ CHUNK_BUDGET_MS of work per frame, and uploaded once
 * when the whole pass is done. Zero programs, zero draw calls, one colour-buffer upload per step.
 *
 * Pure core (snowAmountAt, quantiseCover, coverStep) + the chunked scheduler (no three.js / DOM needed:
 * it writes into a plain Float32Array and calls `upload()`). Read-only stats for snapshot().snow.cover.
 *
 * Cycle 09 (Brief TW) — the combined ground colour: the same pass also takes the season's grass tint
 * (`seasonTint`, 0 straw … 1 green, from the server's season phase: seasonLook.ts `grassTintFor`), applied
 * per vertex by its grass weight (open grass 1, paving / sand / under water 0) BEFORE the snow:
 *     colour = snow( straw(base, (1 − seasonTint) × 0.8 × grass), cover × weight )
 * `groundColourInto` is that function (TW owns it; Brief RA adds its `wetness` input here). A pass starts
 * when either quantised input changes (cover on 1/32, tint on 1/20), on the same scheduler and budget.
 *
 * Cycle 09 (Brief RA) — wet ground: the third input `wetness` (0..1, the server's, eased; on a 1/20 grid),
 * applied per vertex by its wet weight (paths and plaza most, open grass less, nothing under water) between
 * the straw and the snow: darker and slightly bluer (WET_DARKEN). Same pass, same budget, one upload.
 *     colour = snow( wet( straw(base, …), wetness × wetWeight ), cover × weight )
 */
import { STRAW_MAX, strawInto } from './seasonLook.js';

/** Cover is applied in steps of 1/COVER_STEPS. */
export const COVER_STEPS = 32;
/** A new step is started at most this often. */
export const RECOLOUR_MIN_MS = 2000;
/** CPU time one frame may spend recolouring. */
export const CHUNK_BUDGET_MS = 3;
/** Vertices between two looks at the clock. */
const CHUNK_VERTICES = 1024;
/** How much lighter a paved vertex stays (trodden plaza and paths). */
export const PAVED_KEEP = 0.65;
/** Brief TW: the season tint is applied in steps of 1/TINT_STEPS. */
export const TINT_STEPS = 20;
/** Brief RA: wetness is applied in steps of 1/WET_STEPS (the payload's 0.05 grid). */
export const WET_STEPS = 20;
/** Brief RA: how much darker each channel of a fully wet vertex is (r, g, b: darker, slightly bluer). */
export const WET_DARKEN: readonly [number, number, number] = [0.42, 0.38, 0.28];
/** Snow colour (linear RGB of the vertex colour buffer; lit by the scene like the grass). */
export const SNOW_RGB: readonly [number, number, number] = [0.72, 0.76, 0.82];
/** At full cover a flat, open vertex is this close to the snow colour (a hint of the ground shows through). */
export const MAX_BLEND = 0.9;

const clamp01 = (v: number): number => (v > 0 ? (v < 1 ? v : 1) : 0);
const smooth = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/**
 * 0..1 snow on one ground vertex: `cover` × slope factor (flat ground 1, slopes steeper than ~55° none)
 * × (1 − 0.65 × paved) × noise (0..1, fixed per vertex). Linear in `cover`, never above it.
 */
export function snowAmountAt(normalY: number, paved: number, noise: number, cover: number): number {
  const slope = smooth(0.55, 0.92, normalY);
  return clamp01(cover) * slope * (1 - PAVED_KEEP * clamp01(paved)) * clamp01(noise);
}

/** The 1/32 step a cover value is drawn at (0..COVER_STEPS). */
export function coverStep(cover: number): number {
  return Math.round(clamp01(cover) * COVER_STEPS);
}
/** The cover value of a step. */
export function quantiseCover(cover: number): number {
  return coverStep(cover) / COVER_STEPS;
}

/** Brief TW: the 1/20 step a season tint is drawn at (0..TINT_STEPS; 1 = green, as baked). */
export function tintStep(tint: number): number {
  return Math.round(clamp01(tint) * TINT_STEPS);
}

/** Brief RA: the 1/20 step a wetness is drawn at (0..WET_STEPS). */
export function wetStep(wetness: number): number {
  return Math.round(clamp01(wetness) * WET_STEPS);
}

/**
 * Brief TW: the combined ground colour of one vertex, written to o[j..j+2] from its baked colour b0..b2:
 * towards straw by `strawA` (seasonLook.ts strawInto), then (Brief RA) darker and slightly bluer by `wetA`
 * (0 = untouched), then towards SNOW_RGB by `snowA`. Pure.
 */
export function groundColourInto(o: Float32Array | number[], j: number, b0: number, b1: number, b2: number, snowA: number, strawA: number, wetA = 0): void {
  strawInto(o, j, b0, b1, b2, strawA);
  let r = o[j]!;
  let g = o[j + 1]!;
  let b = o[j + 2]!;
  if (wetA > 0) {
    const w = clamp01(wetA);
    r *= 1 - WET_DARKEN[0] * w;
    g *= 1 - WET_DARKEN[1] * w;
    b *= 1 - WET_DARKEN[2] * w;
  }
  o[j] = r + (SNOW_RGB[0] - r) * snowA;
  o[j + 1] = g + (SNOW_RGB[1] - g) * snowA;
  o[j + 2] = b + (SNOW_RGB[2] - b) * snowA;
}

/** snapshot().snow.cover */
export interface CoverStats {
  /** The cover (quantised) the uploaded colours show. */
  applied: number;
  /** Passes completed (each one buffer upload). */
  steps: number;
  /** CPU ms the last pass took in all (over its frames). */
  lastMs: number;
  /** A pass is in progress. */
  busy: boolean;
  /** Vertices recoloured per pass. */
  vertices: number;
  /** Brief TW: the season tint (quantised) the uploaded colours show (1 = green, as baked). */
  tint: number;
  /** Brief RA: the wetness (quantised) the uploaded colours show (0 = dry, as baked). */
  wet: number;
}
let active: SnowCoverPainter | null = null;
/** The terrain's painter (the one mounted now), for snapshot().snow.cover. */
export function setActivePainter(p: SnowCoverPainter | null): void {
  active = p;
}
export function coverSnapshot(): CoverStats {
  return active ? active.stats() : { applied: 0, steps: 0, lastMs: 0, busy: false, vertices: 0, tint: 1, wet: 0 };
}

type Clock = () => number;
const perfNow: Clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Recolours one colour buffer towards snow in chunks. `base` = the baked colours (rgb per vertex, kept
 * up to date by the owner), `weight` = snowAmountAt(…, cover 1) per vertex, `out` = the buffer the GPU
 * reads; `upload()` marks it for one upload. Call `frame(now, cover)` once per frame.
 */
export class SnowCoverPainter {
  /** The step the uploaded colours show. */
  appliedStep = 0;
  /** Brief TW: the tint step the uploaded colours show (TINT_STEPS = green, the baked colours). */
  appliedTint = TINT_STEPS;
  /** Brief TW: each vertex's grass weight (0..1), or null (no season tint: the painter is snow only). */
  grass: Float32Array | null = null;
  /** Brief RA: the wet step the uploaded colours show (0 = dry, the baked colours). */
  appliedWet = 0;
  /** Brief RA: each vertex's wet weight (0..1), or null (no wet ground). */
  wet: Float32Array | null = null;
  /** Passes completed. */
  steps = 0;
  lastMs = 0;
  private job: { step: number; tint: number; wet: number; next: number; ms: number } | null = null;
  private lastStart = -Infinity;
  constructor(
    readonly base: Float32Array,
    readonly weight: Float32Array,
    readonly out: Float32Array,
    private readonly upload: () => void,
    private readonly clock: Clock = perfNow,
    private readonly budgetMs = CHUNK_BUDGET_MS,
  ) {}

  get busy(): boolean {
    return this.job !== null;
  }

  /**
   * One frame: start a pass if the cover step or (Brief TW) the season tint step changed (and
   * RECOLOUR_MIN_MS has passed), continue one in progress. `seasonTint` 1 (default) = the baked colours.
   */
  frame(now: number, cover: number, seasonTint = 1, wetness = 0): void {
    if (!this.job) {
      const step = coverStep(cover);
      const tint = this.grass ? tintStep(seasonTint) : TINT_STEPS;
      const wet = this.wet ? wetStep(wetness) : 0;
      if ((step === this.appliedStep && tint === this.appliedTint && wet === this.appliedWet) || now - this.lastStart < RECOLOUR_MIN_MS) return;
      this.job = { step, tint, wet, next: 0, ms: 0 };
      this.lastStart = now;
    }
    this.work();
  }

  private work(): void {
    const job = this.job!;
    const t0 = this.clock();
    const n = this.weight.length;
    const k = (job.step / COVER_STEPS) * MAX_BLEND;
    const straw = (1 - job.tint / TINT_STEPS) * STRAW_MAX;
    const wet = job.wet / WET_STEPS;
    while (job.next < n) {
      const end = Math.min(n, job.next + CHUNK_VERTICES);
      for (let i = job.next; i < end; i++) this.paint(i, k, straw, wet);
      job.next = end;
      if (this.clock() - t0 >= this.budgetMs) break;
    }
    job.ms += this.clock() - t0;
    if (job.next >= n) {
      this.appliedStep = job.step;
      this.appliedTint = job.tint;
      this.appliedWet = job.wet;
      this.steps++;
      this.lastMs = job.ms;
      this.job = null;
      this.upload();
    }
  }

  private paint(i: number, k: number, straw: number, wet: number): void {
    const j = i * 3;
    const b = this.base;
    groundColourInto(this.out, j, b[j]!, b[j + 1]!, b[j + 2]!, this.weight[i]! * k, straw > 0 && this.grass ? straw * this.grass[i]! : 0, wet > 0 && this.wet ? wet * this.wet[i]! : 0);
  }

  /** The owner changed `base` at vertex i (a tree cleared): repaint it at the applied step (caller uploads). */
  repaint(i: number): void {
    this.paint(i, (this.appliedStep / COVER_STEPS) * MAX_BLEND, (1 - this.appliedTint / TINT_STEPS) * STRAW_MAX, this.appliedWet / WET_STEPS);
  }

  stats(): CoverStats {
    return { applied: this.appliedStep / COVER_STEPS, steps: this.steps, lastMs: Math.round(this.lastMs * 100) / 100, busy: this.busy, vertices: this.weight.length, tint: this.appliedTint / TINT_STEPS, wet: this.appliedWet / WET_STEPS };
  }
}
