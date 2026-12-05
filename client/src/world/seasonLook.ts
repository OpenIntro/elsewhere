/**
 * Cycle 09 (Brief TW): the thaw — how the land looks in each season phase. Pure rules, no three.js, no DOM
 * (client/test/seasonLook.test.ts). The phase comes from the server (S2C.weather `phase`, `phaseProgress`;
 * shared/src/weather.ts `seasonPhaseAt`), so every client draws the same land on the same day.
 *
 * Nature.tsx and MeadowDecor.tsx apply it to the existing instanced meshes (instance colours, zero-scale
 * matrices for out-of-season wildflowers, extra render-only instances of the existing flower and shrub
 * templates: snowdrops, crocuses, daffodils, blossom); Terrain.tsx feeds `grassTint` to the ground's colour
 * function (snowCover.ts). Recomputed only when the phase or its 0.05 progress step changes, never per frame,
 * never in the world's first frame. No phase (no payload yet, or a server that sends none): the summer look,
 * exactly as the land was drawn before.
 */
import type { SeasonPhase } from '@elsewhere/shared';
import type { GfxTier } from '../game/gfxTier.js';

/** Progress is applied in steps of this (the server's change key uses the same step). */
export const PHASE_STEP = 0.05;

/** Extra render-only instances per tier (binding caps: +3,000 high, +1,500 phone, +0 safe). */
export const EXTRA_CAPS: Readonly<Record<GfxTier, number>> = { high: 3000, phone: 1500, safe: 0 };

export type ExtraKind = 'snowdrop' | 'crocus' | 'daffodil' | 'blossom';
export const EXTRA_KINDS: readonly ExtraKind[] = ['snowdrop', 'crocus', 'daffodil', 'blossom'];
/** Each kind's share of the tier's cap (sums to 1). */
export const EXTRA_SHARE: Readonly<Record<ExtraKind, number>> = { snowdrop: 0.3, crocus: 0.2, daffodil: 0.2, blossom: 0.3 };

/** How many extra instances of each kind a tier may place (their sum never exceeds EXTRA_CAPS[tier]). */
export function extraBudget(tier: GfxTier): Record<ExtraKind, number> {
  const cap = EXTRA_CAPS[tier];
  const out = { snowdrop: 0, crocus: 0, daffodil: 0, blossom: 0 };
  for (const k of EXTRA_KINDS) out[k] = Math.floor(cap * EXTRA_SHARE[k]);
  return out;
}

export type Rgb = readonly [number, number, number];

const clamp01 = (v: number): number => (v > 0 ? (v < 1 ? v : 1) : 0);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** The 0.05 step of a progress value (0..20). */
export function phaseStep(progress: number): number {
  return Math.round(clamp01(progress) / PHASE_STEP);
}
/** What decides a recompute: the phase and its progress step ('none' without a phase). */
export function seasonStepKey(phase: SeasonPhase | null | undefined, progress: number): string {
  return phase ? `${phase}:${phaseStep(progress)}` : 'none';
}

/** Instance-colour multipliers (linear RGB; × the instance's own colour). */
export const ONE: Rgb = [1, 1, 1];
/** Deciduous canopies in winter: bare-ish, brown-grey. */
export const BARE: Rgb = [0.86, 0.72, 0.6];
/** First leaves: light, yellow-green. */
export const FRESH: Rgb = [1.05, 1.14, 0.84];
export const GOLD: Rgb = [1.38, 1.02, 0.42];
export const RUST: Rgb = [1.42, 0.7, 0.38];
/** Ferns as dead bracken. */
export const BRACKEN: Rgb = [1.2, 0.86, 0.55];
/** Shrubs in winter: a little duller. */
export const DULL: Rgb = [0.92, 0.88, 0.8];
/** Extra instances' colours (× the template's own vertex colours). */
export const EXTRA_TINT: Readonly<Record<ExtraKind, Rgb>> = {
  snowdrop: [1.08, 1.12, 1.18],
  crocus: [1.1, 0.92, 1.18],
  daffodil: [1.12, 1.08, 0.7],
  // the shrub template (green, linear ≈ 0.2 / 0.28 / 0.1) made pink-white
  blossom: [4.3, 2.2, 6.2],
};

export interface SeasonLook {
  phase: SeasonPhase | null;
  /** Progress on the PHASE_STEP grid. */
  progress: number;
  /** 0 straw … 1 green (summer; the baked ground and tuft colours). */
  grassTint: number;
  /** The existing wildflowers (data flower bushes, ground-cover flowers, the meadow's drifts) are shown. */
  wildflowers: boolean;
  /** Which extra kinds are shown. */
  extras: Record<ExtraKind, boolean>;
  /** Deciduous trees (oak, birch, fruit): × colour; `canopyAlt` for every other tree (autumn: rust). */
  canopy: Rgb;
  canopyAlt: Rgb;
  fern: Rgb;
  shrub: Rgb;
}

/** 0 straw … 1 green: continuous through the year (autumn's end meets deep winter's start). */
export function grassTintFor(phase: SeasonPhase | null | undefined, progress: number): number {
  const p = clamp01(progress);
  switch (phase) {
    case 'deep_winter':
      return lerp(0.35, 0.2, Math.min(1, p * 2));
    case 'late_winter':
      return lerp(0.2, 0.35, p);
    case 'early_spring':
      return lerp(0.35, 0.7, p);
    case 'spring':
      return lerp(0.7, 1, p);
    case 'summer':
      return lerp(1, 0.92, p);
    case 'autumn':
      return lerp(0.92, 0.35, p);
    default:
      return 1;
  }
}

/** The whole look of one phase step (pure; `progress` is quantised to PHASE_STEP first). */
export function seasonLookFor(phase: SeasonPhase | null | undefined, progress: number): SeasonLook {
  const p = phaseStep(progress) * PHASE_STEP;
  const look: SeasonLook = {
    phase: phase ?? null,
    progress: p,
    grassTint: grassTintFor(phase, p),
    wildflowers: true,
    extras: { snowdrop: false, crocus: false, daffodil: false, blossom: false },
    canopy: ONE,
    canopyAlt: ONE,
    fern: ONE,
    shrub: ONE,
  };
  switch (phase) {
    case 'deep_winter':
      look.wildflowers = false;
      look.canopy = look.canopyAlt = BARE;
      look.fern = BRACKEN;
      look.shrub = DULL;
      break;
    case 'late_winter':
      look.wildflowers = false;
      look.extras.snowdrop = true;
      look.canopy = look.canopyAlt = BARE;
      look.fern = BRACKEN;
      look.shrub = DULL;
      break;
    case 'early_spring':
      look.wildflowers = false;
      look.extras.snowdrop = p < 0.5;
      look.extras.crocus = true;
      look.extras.daffodil = p >= 0.3;
      look.canopy = look.canopyAlt = mixRgb(BARE, FRESH, p);
      look.fern = mixRgb(BRACKEN, ONE, p);
      look.shrub = mixRgb(DULL, ONE, p);
      break;
    case 'spring':
      look.wildflowers = p >= 0.25;
      look.extras.daffodil = p < 0.25;
      look.extras.blossom = true;
      look.canopy = look.canopyAlt = mixRgb(FRESH, ONE, p);
      break;
    case 'summer':
      break;
    case 'autumn': {
      look.wildflowers = p < 0.35;
      const turn = Math.min(1, p / 0.4);
      const fall = clamp01((p - 0.75) / 0.25) * 0.6;
      look.canopy = mixRgb(mixRgb(ONE, GOLD, turn), BARE, fall);
      look.canopyAlt = mixRgb(mixRgb(ONE, RUST, turn), BARE, fall);
      look.fern = mixRgb(ONE, BRACKEN, p);
      break;
    }
    default:
      break;
  }
  return look;
}

/** Does a look show any extra instance? */
export function anyExtras(look: SeasonLook): boolean {
  return EXTRA_KINDS.some((k) => look.extras[k]);
}

// ---------------------------------------------------------------------------
// Straw: the ground's (and the grass tufts') dry-grass colour, shared by Terrain (snowCover.ts) and Nature
// ---------------------------------------------------------------------------

/** Dry grass (linear RGB of '#b9a46e'), for a vertex as bright as STRAW_REF_LUM. */
export const STRAW_RGB: Rgb = [0.485, 0.371, 0.159];
/** Luminance of the island's mid grass ('#959d69', linear): straw keeps each vertex's own brightness relative to it. */
export const STRAW_REF_LUM = 0.305;
/** At grassTint 0 an open grass vertex is this close to straw. */
export const STRAW_MAX = 0.8;

/** Straw share of one grass vertex / tuft at a tint: (1 − tint) × STRAW_MAX × its grass weight. */
export function strawAmount(grassTint: number, grassWeight = 1): number {
  return (1 - clamp01(grassTint)) * STRAW_MAX * clamp01(grassWeight);
}

/**
 * One colour blended towards straw by `a` (0..1), in place on (r, g, b) at `o[j..j+2]` from `b0, b1, b2`.
 * The straw is scaled by the colour's own luminance, so shading (AO, zones) still reads through it.
 */
export function strawInto(o: Float32Array | number[], j: number, b0: number, b1: number, b2: number, a: number): void {
  if (!(a > 0)) {
    o[j] = b0;
    o[j + 1] = b1;
    o[j + 2] = b2;
    return;
  }
  const k = (0.3 * b0 + 0.59 * b1 + 0.11 * b2) / STRAW_REF_LUM;
  o[j] = b0 + (STRAW_RGB[0] * k - b0) * a;
  o[j + 1] = b1 + (STRAW_RGB[1] * k - b1) * a;
  o[j + 2] = b2 + (STRAW_RGB[2] * k - b2) * a;
}
