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
 */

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
}
let active: SnowCoverPainter | null = null;
/** The terrain's painter (the one mounted now), for snapshot().snow.cover. */
export function setActivePainter(p: SnowCoverPainter | null): void {
  active = p;
}
export function coverSnapshot(): CoverStats {
  return active ? active.stats() : { applied: 0, steps: 0, lastMs: 0, busy: false, vertices: 0 };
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
  /** Passes completed. */
  steps = 0;
  lastMs = 0;
  private job: { step: number; next: number; ms: number } | null = null;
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

  /** One frame: start a pass if the step changed (and RECOLOUR_MIN_MS has passed), continue one in progress. */
  frame(now: number, cover: number): void {
    if (!this.job) {
      const step = coverStep(cover);
      if (step === this.appliedStep || now - this.lastStart < RECOLOUR_MIN_MS) return;
      this.job = { step, next: 0, ms: 0 };
      this.lastStart = now;
    }
    this.work();
  }

  private work(): void {
    const job = this.job!;
    const t0 = this.clock();
    const n = this.weight.length;
    const k = (job.step / COVER_STEPS) * MAX_BLEND;
    while (job.next < n) {
      const end = Math.min(n, job.next + CHUNK_VERTICES);
      for (let i = job.next; i < end; i++) this.paint(i, k);
      job.next = end;
      if (this.clock() - t0 >= this.budgetMs) break;
    }
    job.ms += this.clock() - t0;
    if (job.next >= n) {
      this.appliedStep = job.step;
      this.steps++;
      this.lastMs = job.ms;
      this.job = null;
      this.upload();
    }
  }

  private paint(i: number, k: number): void {
    const a = this.weight[i]! * k;
    const j = i * 3;
    const b = this.base;
    const o = this.out;
    o[j] = b[j]! + (SNOW_RGB[0] - b[j]!) * a;
    o[j + 1] = b[j + 1]! + (SNOW_RGB[1] - b[j + 1]!) * a;
    o[j + 2] = b[j + 2]! + (SNOW_RGB[2] - b[j + 2]!) * a;
  }

  /** The owner changed `base` at vertex i (a tree cleared): repaint it at the applied step (caller uploads). */
  repaint(i: number): void {
    this.paint(i, (this.appliedStep / COVER_STEPS) * MAX_BLEND);
  }

  stats(): CoverStats {
    return { applied: this.appliedStep / COVER_STEPS, steps: this.steps, lastMs: Math.round(this.lastMs * 100) / 100, busy: this.busy, vertices: this.weight.length };
  }
}
