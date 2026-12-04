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
 * Cycle 09 (interface commit SW-0): the painter draws a whole ground look (GroundLook: snow cover, a
 * season tint (Brief TW) and wet ground (Brief RA)) in the same single pass. With NO_TINT and wetness 0
 * every vertex is exactly what the cover-only painter drew (unit tested bit for bit).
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
/** Cycle 09: everything the ground's vertex colours show besides the baked colour. */
export interface GroundLook {
  /** 0..1 snow cover (as today). */
  cover: number;
  /** Brief TW: a colour multiplier blended in by `amount` × the vertex's tint weight. NO_TINT = none. */
  tint: { r: number; g: number; b: number; amount: number };
  /** Brief RA: 0..1 wet ground. */
  wetness: number;
}
export const NO_TINT: GroundLook['tint'] = { r: 1, g: 1, b: 1, amount: 0 };
export const TINT_STEPS = 16; // tint.amount is applied in 1/16 steps (and r,g,b rounded to 1/64)
export const WET_STEPS = 16; // wetness is applied in 1/16 steps
export const WET_DARKEN = 0.38; // a fully wet, fully paved vertex keeps 62 % of its brightness…
export const WET_COOL = 0.04; // …and moves this far towards blue (b += WET_COOL × wet × weight, r −= half of it)
/** Tint colour channels are rounded to 1/TINT_RGB_STEPS. */
const TINT_RGB_STEPS = 64;

/** A look reduced to the steps it is drawn at (integers; equal steps = equal colours). */
interface LookSteps {
  cover: number; // 0..COVER_STEPS
  tintAmount: number; // 0..TINT_STEPS
  tintR: number; // × 1/64 (1 when tintAmount is 0)
  tintG: number;
  tintB: number;
  wet: number; // 0..WET_STEPS
}
const finiteOr = (v: number, d: number): number => (Number.isFinite(v) ? v : d);
function lookSteps(l: GroundLook, out: LookSteps): LookSteps {
  out.cover = coverStep(l.cover);
  out.tintAmount = Math.round(clamp01(finiteOr(l.tint.amount, 0)) * TINT_STEPS);
  const none = out.tintAmount === 0;
  out.tintR = none ? TINT_RGB_STEPS : Math.max(0, Math.round(finiteOr(l.tint.r, 1) * TINT_RGB_STEPS));
  out.tintG = none ? TINT_RGB_STEPS : Math.max(0, Math.round(finiteOr(l.tint.g, 1) * TINT_RGB_STEPS));
  out.tintB = none ? TINT_RGB_STEPS : Math.max(0, Math.round(finiteOr(l.tint.b, 1) * TINT_RGB_STEPS));
  out.wet = Math.round(clamp01(finiteOr(l.wetness, 0)) * WET_STEPS);
  return out;
}
const blankSteps = (): LookSteps => ({ cover: 0, tintAmount: 0, tintR: TINT_RGB_STEPS, tintG: TINT_RGB_STEPS, tintB: TINT_RGB_STEPS, wet: 0 });
const sameSteps = (a: LookSteps, b: LookSteps): boolean =>
  a.cover === b.cover && a.tintAmount === b.tintAmount && a.tintR === b.tintR && a.tintG === b.tintG && a.tintB === b.tintB && a.wet === b.wet;
const tintKeyOf = (q: LookSteps): string => (q.tintAmount === 0 ? 'none' : `${q.tintR},${q.tintG},${q.tintB}@${q.tintAmount}`);
const keyOf = (q: LookSteps): string => `c${q.cover}|t${tintKeyOf(q)}|w${q.wet}`;

/** The quantised key of a look; a new pass starts only when it changes (and RECOLOUR_MIN_MS has passed). */
export function groundLookKey(l: GroundLook): string {
  return keyOf(lookSteps(l, blankSteps()));
}

/**
 * The shared arithmetic of groundColour and the painter: one vertex from its baked rgb, weights and look
 * steps, written to o[j..j+2]. Each stage is skipped at 0, so NO_TINT + dry is exactly the old snow blend.
 */
function paintVertex(r: number, g: number, b: number, snowWeight: number, wetWeight: number, q: LookSteps, o: { [i: number]: number }, j: number): void {
  if (q.tintAmount > 0) {
    const t = (q.tintAmount / TINT_STEPS) * snowWeight;
    r = r + (r * (q.tintR / TINT_RGB_STEPS) - r) * t;
    g = g + (g * (q.tintG / TINT_RGB_STEPS) - g) * t;
    b = b + (b * (q.tintB / TINT_RGB_STEPS) - b) * t;
  }
  if (q.wet > 0 && wetWeight > 0) {
    const w = (q.wet / WET_STEPS) * wetWeight;
    const keep = 1 - WET_DARKEN * w;
    r = r * keep - (WET_COOL / 2) * w;
    g = g * keep;
    b = b * keep + WET_COOL * w;
  }
  // Exactly today's snow blend (same operand order as the cover-only painter).
  const a = snowWeight * ((q.cover / COVER_STEPS) * MAX_BLEND);
  o[j] = r + (SNOW_RGB[0] - r) * a;
  o[j + 1] = g + (SNOW_RGB[1] - g) * a;
  o[j + 2] = b + (SNOW_RGB[2] - b) * a;
}

/** Pure: one vertex's drawn colour (rgb, linear) from its baked colour, its snow weight, its wet weight and a look. */
export function groundColour(base: readonly [number, number, number], snowWeight: number, wetWeight: number, l: GroundLook, out: [number, number, number]): void {
  paintVertex(base[0], base[1], base[2], snowWeight, wetWeight, lookSteps(l, scratchSteps), out, 0);
}
const scratchSteps = blankSteps();

let active: SnowCoverPainter | null = null;
/** The terrain's painter (the one mounted now), for snapshot().snow.cover. */
export function setActivePainter(p: SnowCoverPainter | null): void {
  active = p;
}
export function coverSnapshot(): CoverStats & { tintKey: string; wetStep: number } {
  return active ? active.stats() : { applied: 0, steps: 0, lastMs: 0, busy: false, vertices: 0, tintKey: 'none', wetStep: 0 };
}

type Clock = () => number;
const perfNow: Clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Recolours one colour buffer to a ground look in chunks. `base` = the baked colours (rgb per vertex, kept
 * up to date by the owner), `weight` = snowAmountAt(…, cover 1) per vertex (also the tint weight),
 * `wetWeight` = each vertex's share of the wetness (default: none), `out` = the buffer the GPU reads;
 * `upload()` marks it for one upload. Call `frame(now, look)` once per frame.
 */
export class SnowCoverPainter {
  /** The cover step the uploaded colours show. */
  appliedStep = 0;
  /** Passes completed. */
  steps = 0;
  lastMs = 0;
  readonly wetWeight: Float32Array;
  /** The look steps the uploaded colours show (initially: the baked colours). */
  private applied: LookSteps = blankSteps();
  private readonly wanted: LookSteps = blankSteps();
  private readonly numberLook: GroundLook = { cover: 0, tint: NO_TINT, wetness: 0 };
  private job: { look: LookSteps; next: number; ms: number } | null = null;
  private lastStart = -Infinity;
  constructor(
    readonly base: Float32Array,
    readonly weight: Float32Array,
    readonly out: Float32Array,
    private readonly upload: () => void,
    private readonly clock: Clock = perfNow,
    private readonly budgetMs = CHUNK_BUDGET_MS,
    wetWeight?: Float32Array,
  ) {
    this.wetWeight = wetWeight ?? new Float32Array(weight.length);
  }

  get busy(): boolean {
    return this.job !== null;
  }

  /**
   * One frame: start a pass if the look's steps changed (and RECOLOUR_MIN_MS has passed), continue one in
   * progress. `look` may be a number (cover only, NO_TINT, wetness 0): the existing callers keep working.
   */
  frame(now: number, look: GroundLook | number): void {
    if (!this.job) {
      let l: GroundLook;
      if (typeof look === 'number') {
        this.numberLook.cover = look;
        l = this.numberLook;
      } else l = look;
      lookSteps(l, this.wanted);
      if (sameSteps(this.wanted, this.applied) || now - this.lastStart < RECOLOUR_MIN_MS) return;
      this.job = { look: { ...this.wanted }, next: 0, ms: 0 };
      this.lastStart = now;
    }
    this.work();
  }

  private work(): void {
    const job = this.job!;
    const t0 = this.clock();
    const n = this.weight.length;
    while (job.next < n) {
      const end = Math.min(n, job.next + CHUNK_VERTICES);
      for (let i = job.next; i < end; i++) this.paint(i, job.look);
      job.next = end;
      if (this.clock() - t0 >= this.budgetMs) break;
    }
    job.ms += this.clock() - t0;
    if (job.next >= n) {
      this.applied = job.look;
      this.appliedStep = job.look.cover;
      this.steps++;
      this.lastMs = job.ms;
      this.job = null;
      this.upload();
    }
  }

  private paint(i: number, q: LookSteps): void {
    const j = i * 3;
    const b = this.base;
    paintVertex(b[j]!, b[j + 1]!, b[j + 2]!, this.weight[i]!, this.wetWeight[i] ?? 0, q, this.out, j);
  }

  /** The owner changed `base` at vertex i (a tree cleared): repaint it at the applied look (caller uploads). */
  repaint(i: number): void {
    this.paint(i, this.applied);
  }

  stats(): CoverStats & { tintKey: string; wetStep: number } {
    return {
      applied: this.appliedStep / COVER_STEPS,
      steps: this.steps,
      lastMs: Math.round(this.lastMs * 100) / 100,
      busy: this.busy,
      vertices: this.weight.length,
      tintKey: tintKeyOf(this.applied),
      wetStep: this.applied.wet,
    };
  }
}
