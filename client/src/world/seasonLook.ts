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
 *
 * Cycle 10 (Brief SL): seasons you can read. Behind ONE switch, `WINTER_LOOK` (R3):
 * - 'cool' (default): winter ground and tufts frosted (`FROST`: pale grey-olive, never straw), oak / birch /
 *   fruit canopies a bare-looking cool grey-brown (pines and bushes are not in the canopy mask: they stay
 *   green), a lower, cooler winter light (`seasonLight`, applied by env.ts), snowdrops at half the wildflowers
 *   with petals 1.8 × their size (`petalScale`: petal vertices rewritten about each head's centre, positions
 *   restored exactly in every other phase), and a fresh yellow-green spring: canopies and ground over early
 *   spring and the first half of spring, gone by progress 0.8.
 * - 'warm': every table here is the cycle 09 table bit for bit (straw ground, warm dull canopies, snowdrops at
 *   a quarter at summer size, the early-spring canopy fresh at ≤ 0.4, no seasonal light): unit-tested against
 *   recorded cycle 09 outputs. Overturning the owner's taste call is this one line.
 * Summer and autumn are identical under both. Still CPU only: no program, light, instance or draw call.
 *
 * Cycle 11 (Brief TQ): the town through the seasons. Outdoor architecture chunks whose builder tagged parts
 * (window-box, cart and shrub petals, bed petals, their leaves; see `AddOpts.tag` in geom.ts) are registered as
 * `'town'` templates (Architecture.tsx); `seasonLookFrame` recolours only their tagged ranges from a baked copy
 * by `bloomPalette(bloomStage(phase, progress))` (bloomLook.ts), uploads only those ranges
 * (`addUpdateRange`), inside the same SEASON_CHUNK_MS budget. `TOWN_BLOOMS = 'summer'`: nothing registered.
 */
import { Color } from 'three';
import type { SeasonPhase } from '@elsewhere/shared';
import { NO_TINT, type GroundLook } from './snowCover.js';
import { TOWN_BLOOMS, WINTER_BEDS, bloomPalette, bloomStage, winterBedsFrom, type BloomPalette, type BloomStage, type BloomTag, type WinterBeds } from './bloomLook.js';

/**
 * Cycle 12 (Brief WB): the winter-beds look of this page, read once at boot (`?winterBeds=frost|mulch`, else
 * WINTER_BEDS). The town (below) and the garden pieces (client/src/build/bloomPieces.ts) both pass it to
 * `bloomPalette`, so they always agree. Nothing stored, nothing sent.
 */
export const PAGE_WINTER_BEDS: WinterBeds = (typeof window === 'undefined' ? null : winterBedsFrom(window.location.search)) ?? WINTER_BEDS;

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
// The switch (R3)
// ---------------------------------------------------------------------------

export type WinterLook = 'cool' | 'warm';
/**
 * Brief SL, R3 (reversible committee call; the owner keeps a taste veto): 'cool' = the cool winter, green
 * spring and visible snowdrops; 'warm' = the cycle 09 look exactly. Every table below takes it as its last
 * argument (defaulting to this constant) so the tests can read both.
 */
export const WINTER_LOOK: WinterLook = 'cool';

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

/** Brief SL: frost, the multiplier the cool winter's grass is tinted with (pale grey-olive; multiply-only). */
export const FROST = { r: 1, g: 1.2, b: 2.7 } as const;
/** Brief SL: the fresh yellow-green of the young grass over early spring and the first half of spring. */
export const FRESH_GROUND = { r: 0.88, g: 1.24, b: 0.2 } as const;
/**
 * Brief SL: the ground's fresh amount at full share. The brief's ≤ 0.35 at ≈ (1.02, 1.1, 0.86) did not read on a
 * phone; tuned by screenshots (cycle 10 SL rework): at full share grass is drawn ≈ (0.94, 1.12, 0.6) × baked.
 */
export const FRESH_GROUND_MAX = 0.5;

/** Brief SL (cool): the ground's frost amount (0..1): deep 0.8, late 0.7, fading to 0 over early spring. */
export function frostAmount(phase: SeasonPhase | null, progress: number): number {
  switch (phase) {
    case 'deep_winter':
      return 0.8;
    case 'late_winter':
      return 0.7;
    case 'early_spring':
      return 0.7 * (1 - q(progress));
    default:
      return 0;
  }
}

/**
 * Brief SL (cool): how far into the fresh green of spring (0..1): rising over early spring, full through the
 * first half of spring (the admin's forced spring, progress 0.5, reads step 4 of 8 = 0.57: full), then fading to
 * 0 by progress 0.8 (cycle 10 SL rework; cycle 09 pinned that midpoint to summer's look).
 */
export function freshShare(phase: SeasonPhase | null, progress: number): number {
  if (phase === 'early_spring') return q(progress);
  if (phase === 'spring') {
    const p = q(progress);
    if (p < 0.6) return 1;
    if (p >= 0.8) return 0;
    return (0.8 - p) / 0.2;
  }
  return 0;
}

/**
 * Two multipliers blended by their amounts, as one multiplier at amount 1 (or the single one as it is): what
 * the painter / recolour compute for c × (1 + (m1 − 1) a1) × (1 + (m2 − 1) a2) on a fully weighted vertex.
 */
function combine(m1: { r: number; g: number; b: number }, a1: number, m2: { r: number; g: number; b: number }, a2: number): { r: number; g: number; b: number; amount: number } {
  if (!(a2 > 0)) return { r: m1.r, g: m1.g, b: m1.b, amount: Math.max(0, a1) };
  if (!(a1 > 0)) return { r: m2.r, g: m2.g, b: m2.b, amount: a2 };
  const f = (x: number, y: number) => (1 + (x - 1) * a1) * (1 + (y - 1) * a2);
  return { r: f(m1.r, m2.r), g: f(m1.g, m2.g), b: f(m1.b, m2.b), amount: 1 };
}

/** The ground's season tint for a phase and its 0..1 progress (null = phase not known yet: none). */
export function groundTint(phase: SeasonPhase | null, progress: number, look: WinterLook = WINTER_LOOK): GroundLook['tint'] {
  if (look === 'warm' || phase === 'autumn' || phase === 'summer' || phase === null) {
    const amount = strawAmount(phase, progress);
    return amount > 0 ? { ...STRAW, amount } : NO_TINT;
  }
  // The ground's fresh green follows the canopies: rising over early spring, held through the first half of
  // spring, gone by progress 0.8 (Cycle 10 SL rework; client/test/groundLook.test.ts re-pinned for 'cool').
  const fresh = FRESH_GROUND_MAX * freshShare(phase, progress);
  const t = combine(FROST, frostAmount(phase, progress), FRESH_GROUND, fresh);
  return t.amount > 0 ? t : NO_TINT;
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
export type TemplateKind = 'oak' | 'birch' | 'fruit' | 'flowers' | 'tuft' | 'town';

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
/**
 * Brief SL (cool): the bare-looking cool grey-brown of oak, birch and fruit canopies in winter (multiply-only), one
 * per kind so each baked green lands on a neutral grey-brown at the deep-winter amount (birch a little lighter).
 */
export const BARE = {
  oak: { r: 1, g: 0.43, b: 1.76 },
  birch: { r: 0.71, g: 0.49, b: 1.77 },
  fruit: { r: 0.86, g: 0.34, b: 1.63 },
} as const;
/** Brief SL (cool): the canopies' fresh yellow-green in early spring and the first half of spring. */
export const FRESH_CANOPY = { r: 1.2, g: 1.45, b: 0.6 } as const;
/** Brief SL (cool): the canopies' bare amount (deep, late; fading over early spring) and fresh amount at full share. */
const BARE_DEEP = 0.7;
const BARE_LATE = 0.6;
const FRESH_MAX = 0.6;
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
export function templateLook(phase: SeasonPhase | null, progress: number, look: WinterLook = WINTER_LOOK): TemplateLook {
  if (look === 'cool') {
    const cool = coolTemplateLook(phase, progress);
    if (cool) return cool;
  }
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

/**
 * Brief SL (cool): winter, early spring and spring; null = the cycle 09 look (summer, autumn, unknown).
 * Tufts carry the ground's tint; fruit trees blossom in spring as before; petals as in cycle 09.
 */
function coolTemplateLook(phase: SeasonPhase | null, progress: number): TemplateLook | null {
  if (phase !== 'deep_winter' && phase !== 'late_winter' && phase !== 'early_spring' && phase !== 'spring') return null;
  const g = groundTint(phase, progress, 'cool');
  const tuft = g.amount > 0 ? mul(g.r, g.g, g.b, g.amount) : NO_LOOK;
  const fresh = FRESH_MAX * freshShare(phase, progress);
  const bare = phase === 'deep_winter' ? BARE_DEEP : phase === 'late_winter' ? BARE_LATE : phase === 'early_spring' ? BARE_LATE * (1 - q(progress)) : 0;
  const part = (kind: 'oak' | 'birch' | 'fruit'): PartLook => {
    const c = combine(BARE[kind], bare, FRESH_CANOPY, fresh);
    return c.amount > 0 ? mul(c.r, c.g, c.b, c.amount) : NO_LOOK;
  };
  const canopy = { oak: part('oak'), birch: part('birch'), fruit: part('fruit') };
  switch (phase) {
    case 'deep_winter':
      return { canopy, fruitDots: canopy.fruit, petals: allPetals(NO_LOOK, NO_LOOK), tuft };
    case 'late_winter':
      return { canopy, fruitDots: canopy.fruit, petals: allPetals(abs(SNOWDROP, 1), abs(SNOWDROP_TIP, 1)), tuft };
    case 'early_spring': {
      const yellow = [abs(DAFFODIL[0], 1), abs(DAFFODIL[1], 1)] as const;
      const purple = [abs(CROCUS[0], 1), abs(CROCUS[1], 1)] as const;
      return { canopy, fruitDots: NO_LOOK, petals: [yellow, yellow, purple, purple], tuft };
    }
    default: {
      const a = blossomAmount(progress);
      return {
        canopy: { oak: canopy.oak, birch: canopy.birch, fruit: a > 0 ? abs(BLOSSOM_PINK, a) : canopy.fruit },
        fruitDots: a > 0 ? abs(BLOSSOM_WHITE, a) : NO_LOOK,
        petals: allPetals(NO_LOOK, NO_LOOK),
        tuft,
      };
    }
  }
}

/** Share of the wildflowers drawn (0 = flower meshes hidden; 1 = full count). Cool: snowdrops at half. */
export function flowerShare(phase: SeasonPhase | null, look: WinterLook = WINTER_LOOK): number {
  switch (phase) {
    case 'deep_winter':
      return 0;
    case 'late_winter':
      return look === 'cool' ? 0.5 : 0.25;
    case 'early_spring':
      return 0.6;
    case 'autumn':
      return 0.5;
    default:
      return 1; // spring, summer, unknown
  }
}

// ---------------------------------------------------------------------------
// Brief SL: seasonal light and the snowdrops' size
// ---------------------------------------------------------------------------

export interface Rgb {
  r: number;
  g: number;
  b: number;
}
/** Multipliers on the time-of-day palette: sun intensity and colour, sky (hemisphere) intensity and sky colour. */
export interface SeasonLight {
  sun: number;
  sky: number;
  sunTint: Rgb;
  skyTint: Rgb;
}
export const NO_LIGHT: SeasonLight = Object.freeze({ sun: 1, sky: 1, sunTint: Object.freeze({ r: 1, g: 1, b: 1 }), skyTint: Object.freeze({ r: 1, g: 1, b: 1 }) });
/** The full winter light: a lower, cooler sun and a slightly bluer sky light (shadows read a little blue). */
export const WINTER_LIGHT: SeasonLight = Object.freeze({
  sun: 0.85,
  sky: 1,
  sunTint: Object.freeze({ r: 0.93, g: 0.97, b: 1.06 }),
  skyTint: Object.freeze({ r: 0.9, g: 0.97, b: 1.1 }),
});

/** How much of the winter light (0..1): 1 in deep and late winter, fading out across early spring, else 0. */
export function winterLightAmount(phase: SeasonPhase | null, progress: number, look: WinterLook = WINTER_LOOK): number {
  if (look === 'warm') return 0;
  if (phase === 'deep_winter' || phase === 'late_winter') return 1;
  if (phase === 'early_spring') return 1 - (Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0);
  return 0;
}

/** Brief SL: the season's light (pure; NO_LIGHT outside winter / early spring and whenever the look is 'warm'). */
export function seasonLight(phase: SeasonPhase | null, progress: number, look: WinterLook = WINTER_LOOK): SeasonLight {
  const a = winterLightAmount(phase, progress, look);
  if (!(a > 0)) return NO_LIGHT;
  if (a >= 1) return WINTER_LIGHT;
  const l = (x: number, y: number) => x + (y - x) * a;
  const t = (x: Rgb, y: Rgb): Rgb => ({ r: l(x.r, y.r), g: l(x.g, y.g), b: l(x.b, y.b) });
  return { sun: l(1, WINTER_LIGHT.sun), sky: l(1, WINTER_LIGHT.sky), sunTint: t(NO_LIGHT.sunTint, WINTER_LIGHT.sunTint), skyTint: t(NO_LIGHT.skyTint, WINTER_LIGHT.skyTint) };
}

/** Snowdrop petals at late winter (× their size, about each head's centre). */
export const SNOWDROP_SCALE = 1.8;
/** Brief SL: the wildflower petals' scale (1 everywhere but late winter, and always 1 with the 'warm' look). */
export function petalScale(phase: SeasonPhase | null, _progress: number, look: WinterLook = WINTER_LOOK): number {
  return look === 'cool' && phase === 'late_winter' ? SNOWDROP_SCALE : 1;
}

/**
 * One flower template's positions: baked → out, petal vertices (MASK.petalA / petalB) scaled by `scale` about
 * their head's centre (`centre`, 3 per vertex), every other vertex copied. Scale 1 = the baked array exactly.
 */
export function scalePetals(baked: Float32Array, mask: Uint8Array, centre: Float32Array, scale: number, out: Float32Array): void {
  if (scale === 1) {
    out.set(baked);
    return;
  }
  for (let i = 0; i < mask.length; i++) {
    const j = i * 3;
    if (mask[i] === MASK.petalA || mask[i] === MASK.petalB) {
      out[j] = centre[j]! + (baked[j]! - centre[j]!) * scale;
      out[j + 1] = centre[j + 1]! + (baked[j + 1]! - centre[j + 1]!) * scale;
      out[j + 2] = centre[j + 2]! + (baked[j + 2]! - centre[j + 2]!) * scale;
    } else {
      out[j] = baked[j]!;
      out[j + 1] = baked[j + 1]!;
      out[j + 2] = baked[j + 2]!;
    }
  }
}

/** Instances drawn of a flower mesh with `capacity` instances at a share (the prefix; ids never move). */
export function flowerCount(share: number, capacity: number): number {
  return share >= 1 ? capacity : Math.ceil(Math.max(0, share) * capacity);
}

/** The look of one vertex class of one template kind. */
function partFor(look: TemplateLook, kind: TemplateKind, variant: number, cls: number): PartLook {
  if (kind === 'tuft') return look.tuft;
  if (cls === MASK.none || kind === 'town') return NO_LOOK;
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
  /**
   * Brief SL, flower templates only: the geometry's `position` array, its baked copy, each vertex's petal-head
   * centre (3 per vertex; Nature.tsx records them with the mask), one upload of the positions, and the
   * template's bounding sphere recomputed (once per scale change).
   */
  petals?: { position: Float32Array; baked: Float32Array; centre: Float32Array; upload(): void; bounds(): void };
}
/** The bits of an InstancedMesh the flower share needs. */
export interface FlowerMeshLike {
  visible: boolean;
  count: number;
  /** Brief SL: recompute the mesh's bounds after its template's petals changed size. */
  computeBoundingSphere?(): void;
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
  /** Brief SL: the petal scale applied to the flower templates now. */
  petalScale: 1,
  /** Brief SL: the season light env.ts applied in its last frame (`noteSeasonLight`). */
  light: NO_LIGHT as SeasonLight,
};

/** What the key and sky lights were given in env.ts's last frame (Brief SL; for the snapshot and the suite). */
export interface SkyReading {
  /** The time-of-day palette's sun intensity before the season and the weather (the clear value). */
  sunBase: number;
  /** The sun intensity after the season light and the weather (what Lighting.tsx gives the key light by day). */
  sun: number;
  /** The sky (hemisphere) light's intensity. */
  sky: number;
  /** The key light's shadow strength (Lighting.tsx: light.shadow.intensity). */
  shadow: number;
}
let sky: SkyReading = { sunBase: 0, sun: 0, sky: 0, shadow: 1 };
/** Brief SL: env.ts reports the season light it applied and the resulting light values (for the snapshot). */
export function noteSeasonLight(l: SeasonLight, reading?: SkyReading): void {
  state.light = l;
  if (reading) sky = reading;
}

/** Nature.tsx: a new set of templates and flower meshes (on every rebuild): the next frame re-applies the look. */
export function resetSeasonTemplates(): void {
  templates.length = 0;
  flowerMeshes.length = 0;
  state.step = '-';
  state.share = 1;
  state.petalScale = 1;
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
  if (t.kind === 'pine' || t.kind === 'town') return '';
  if (t.kind === 'tuft') return JSON.stringify(look.tuft);
  if (t.kind === 'flowers') return JSON.stringify(look.petals[t.variant % look.petals.length]);
  return JSON.stringify([look.canopy[t.kind], look.fruitDots]);
}
const applied = new WeakMap<SeasonTemplate, string>();
/** Templates whose colours differ from their baked array now. */
const differs = new WeakSet<SeasonTemplate>();
/** Brief SL: the petal scale each flower template's positions hold (absent = baked, 1). */
const appliedScale = new WeakMap<SeasonTemplate, number>();
let job: { step: string; phase: SeasonPhase; look: TemplateLook; scale: number; next: number; ms: number; resized?: boolean } | null = null;

/**
 * One frame (Nature.tsx useFrame, never the world's first frame): when the look step changed, recolour the
 * templates whose look changed (one upload each), at most SEASON_CHUNK_MS per frame, then set the flower meshes'
 * visibility and count. Nothing at all before the first payload with a phase (`phase` null). Returns true when
 * a step was completed in this frame.
 */
export function seasonLookFrame(phase: SeasonPhase | null, progress: number, clock: () => number = perfNow): boolean {
  townState.calls++;
  if (!phase) return false;
  const frameStart = clock();
  const done = natureLookFrame(phase, progress, clock);
  // Brief TQ: the town's blooms, in what is left of this frame's budget.
  townLookFrame(bloomStage(phase, progress), clock, frameStart);
  return done;
}

function natureLookFrame(phase: SeasonPhase, progress: number, clock: () => number): boolean {
  const step = lookStep(phase, progress);
  state.phase = phase;
  state.progress = progress;
  if (!job || job.step !== step) {
    if (step === state.step) {
      job = null;
      return false;
    }
    job = { step, phase, look: templateLook(phase, progress), scale: petalScale(phase, progress), next: 0, ms: 0 };
  }
  const t0 = clock();
  let resized = false;
  while (job.next < templates.length) {
    const t = templates[job.next++]!;
    if (t.kind === 'pine' || t.kind === 'town') continue;
    const sig = partsSig(job.look, t);
    if (applied.get(t) !== sig) {
      if (recolourTemplate(t.kind, t.variant, t.baked, t.mask, t.shade, job.look, t.colour)) differs.add(t);
      else differs.delete(t);
      t.upload();
      const info = infoCache.get(t);
      if (info) info.now = null;
      applied.set(t, sig);
    }
    // Brief SL: the snowdrops' size (flower templates only; one position upload and one bounds pass per change).
    if (t.petals && (appliedScale.get(t) ?? 1) !== job.scale) {
      scalePetals(t.petals.baked, t.mask, t.petals.centre, job.scale, t.petals.position);
      t.petals.upload();
      t.petals.bounds();
      appliedScale.set(t, job.scale);
      const info = infoCache.get(t);
      if (info) info.posNow = null;
      resized = true;
    }
    if (clock() - t0 >= SEASON_CHUNK_MS) break;
  }
  job.ms += clock() - t0;
  if (resized) job.resized = true;
  if (job.next < templates.length) return false;
  const share = flowerShare(job.phase);
  for (const f of flowerMeshes) {
    f.mesh.visible = share > 0;
    f.mesh.count = share > 0 ? flowerCount(share, f.capacity) : f.capacity;
    if (job.resized) f.mesh.computeBoundingSphere?.();
  }
  state.step = job.step;
  state.share = share;
  state.petalScale = job.scale;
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
const infoCache = new WeakMap<
  SeasonTemplate,
  {
    kind: SeasonTemplate['kind'];
    vertices: number;
    masked: number;
    baked: string;
    now: string | null;
    posBaked?: string;
    posNow?: string | null;
    /** Brief SL: the first canopy vertex's colour now (linear rgb, 4 decimals): a canopy sample for the suite. */
    canopy?: number[];
  }
>();
function templateInfo(t: SeasonTemplate) {
  let c = infoCache.get(t);
  if (!c) {
    c = { kind: t.kind, vertices: t.mask.length, masked: t.mask.reduce((s, m) => s + (m ? 1 : 0), 0), baked: colourHash(t.baked), now: null };
    // Brief SL: flower templates also report their positions (baked and now), hashed the same way.
    if (t.petals) {
      c.posBaked = colourHash(t.petals.baked);
      c.posNow = null;
    }
    infoCache.set(t, c);
  }
  if (c.now === null) {
    c.now = colourHash(t.colour);
    const i = t.mask.indexOf(MASK.canopy);
    if (i >= 0) c.canopy = [0, 1, 2].map((k) => Math.round(t.colour[i * 3 + k]! * 1e4) / 1e4);
  }
  if (t.petals && !c.posNow) c.posNow = colourHash(t.petals.position);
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
    // Brief SL:
    winterLook: WINTER_LOOK,
    /** The petal scale the flower templates hold now (1.8 at late winter with the cool look, else 1). */
    petalScale: state.petalScale,
    /** The season light env.ts applied in its last frame (multipliers; NO_LIGHT = none). */
    light: { ...state.light, sunTint: { ...state.light.sunTint }, skyTint: { ...state.light.skyTint }, applied: state.light !== NO_LIGHT },
    /** The light values env.ts produced in its last frame (sun before / after season and weather, sky, shadow). */
    sky: { ...sky },
    /** Brief TQ: the town's blooms. */
    town: townLookSnapshot(),
  };
}

// ---------------------------------------------------------------------------
// Brief TQ: the town through the seasons (tagged ranges of outdoor architecture chunks)
// ---------------------------------------------------------------------------

/** One tagged vertex range of a merged chunk (GeoBuilder.tagged). */
export interface TownRange {
  tag: BloomTag;
  start: number;
  count: number;
}
/** The bits of a BufferAttribute the applier needs (three 0.187: `addUpdateRange` in array elements). */
export interface ColourAttributeLike {
  array: Float32Array;
  addUpdateRange(start: number, count: number): void;
  needsUpdate: boolean;
}
export interface TownTemplate {
  /** `chunkKey:bucket`, e.g. 'res_house_2:plant'. */
  key: string;
  kind: 'town';
  /** The chunk geometry's colour attribute. */
  attribute: ColourAttributeLike;
  /** Tagged ranges, in insertion order. */
  ranges: readonly TownRange[];
  /** The baked colours of the tagged ranges only, concatenated in range order (3 per vertex). */
  baked: Float32Array;
  /** Where each range's colours start in `baked` (floats). */
  offsets: Uint32Array;
  /** The geometry's positions, for the snapshot's positions hash (rehashed after each completed step). */
  positions?: () => Float32Array;
}

/** A town template over a chunk's colour attribute; copies the baked colours of its tagged ranges (call once, at build). */
export function townTemplate(key: string, attribute: ColourAttributeLike, ranges: readonly TownRange[], positions?: () => Float32Array): TownTemplate {
  const offsets = new Uint32Array(ranges.length);
  let n = 0;
  ranges.forEach((r, i) => {
    offsets[i] = n;
    n += r.count * 3;
  });
  const baked = new Float32Array(n);
  ranges.forEach((r, i) => baked.set(attribute.array.subarray(r.start * 3, (r.start + r.count) * 3), offsets[i]!));
  return { key, kind: 'town', attribute, ranges, baked, offsets, positions };
}

/** A small deterministic integer hash (no Math.random): berries, petal colours and shades by range index. */
function rangeHash(i: number, salt: number): number {
  let h = Math.imul(i ^ salt, 0x9e3779b1) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  return h >>> 0;
}
/** 0..1 from a range index (deterministic). */
const rangeUnit = (i: number, salt: number) => (rangeHash(i, salt) % 10007) / 10007;

const linCache = new Map<string, [number, number, number]>();
function linHex(hex: string): [number, number, number] {
  let c = linCache.get(hex);
  if (!c) linCache.set(hex, (c = lin(hex)));
  return c;
}

/**
 * The colour (linear rgb, before the per-range shade) range `index` of a template draws at a stage, or null for
 * its baked colours. Leaves are multiplied instead (`bloomLeaf`; see recolourTownRange).
 */
export function townPetalColour(tag: BloomTag, index: number, palette: BloomPalette): [number, number, number] | null {
  if (tag === 'bloomLeaf' || !palette.petals) return null;
  if (tag === 'bedBloom' && palette.bedPetal) return linHex(palette.bedPetal);
  if (palette.berry && rangeUnit(index, 0x5eed) < palette.berry.share) return linHex(palette.berry.colour);
  return linHex(palette.petals[rangeHash(index, 0xc010) % palette.petals.length]!);
}

/** Recolour one tagged range from its baked copy (writes only that range of the attribute array). */
export function recolourTownRange(t: TownTemplate, index: number, palette: BloomPalette): void {
  const r = t.ranges[index]!;
  const out = t.attribute.array;
  const base = t.offsets[index]!;
  const o0 = r.start * 3;
  const n = r.count * 3;
  if (r.tag === 'bloomLeaf') {
    const { r: lr, g: lg, b: lb } = palette.leaf;
    for (let k = 0; k < n; k += 3) {
      out[o0 + k] = t.baked[base + k]! * lr;
      out[o0 + k + 1] = t.baked[base + k + 1]! * lg;
      out[o0 + k + 2] = t.baked[base + k + 2]! * lb;
    }
    return;
  }
  const c = townPetalColour(r.tag, index, palette);
  if (!c) {
    out.set(t.baked.subarray(base, base + n), o0);
    return;
  }
  // A small per-flower brightness spread, as the baked jitter gave each petal.
  const shade = 0.9 + 0.2 * rangeUnit(index, 0x5ade);
  for (let k = 0; k < n; k += 3) {
    out[o0 + k] = c[0] * shade;
    out[o0 + k + 1] = c[1] * shade;
    out[o0 + k + 2] = c[2] * shade;
  }
}

let townTemplates: TownTemplate[] = [];
const townState = {
  stage: null as BloomStage | null,
  lastMs: 0,
  steps: 0,
  /** Ranges written in the last completed step. */
  rangesWritten: 0,
  /** seasonLookFrame calls so far (Nature.tsx: one per frame from the world's third frame). */
  calls: 0,
  /** The call in which the first town range was written (0 = none yet): never the world's first frame. */
  firstWriteCall: 0,
};
/** The stage each town template's colours hold (absent = baked, i.e. summer). */
const townApplied = new WeakMap<TownTemplate, BloomStage>();
let townJob: { stage: BloomStage; palette: BloomPalette; t: number; r: number; ms: number; written: number } | null = null;

/** Architecture.tsx: the town templates (replaces the set; [] unregisters). The next frame re-applies the stage. */
export function setTownTemplates(list: readonly TownTemplate[]): void {
  townTemplates = [...list];
  townState.stage = null;
  townJob = null;
}
export function townTemplateList(): readonly TownTemplate[] {
  return townTemplates;
}

/**
 * Brief TQ: the town's part of one frame. Walks only the tagged ranges of templates whose stage differs, until
 * SEASON_CHUNK_MS since `frameStart` (checked before every group of adjacent ranges but the call's first, so a
 * step always progresses), and uploads just the written ranges.
 */
function townLookFrame(stage: BloomStage, clock: () => number, frameStart: number): void {
  if (!townJob || townJob.stage !== stage) {
    if (stage === townState.stage) {
      townJob = null;
      return;
    }
    townJob = { stage, palette: bloomPalette(stage, PAGE_WINTER_BEDS), t: 0, r: 0, ms: 0, written: 0 };
  }
  const job = townJob;
  const t0 = clock();
  let first = true;
  while (job.t < townTemplates.length) {
    const t = townTemplates[job.t]!;
    if ((townApplied.get(t) ?? 'summer') === stage) {
      job.t++;
      job.r = 0;
      continue;
    }
    let touched = false;
    let over = false;
    while (job.r < t.ranges.length) {
      if (!first && clock() - frameStart >= SEASON_CHUNK_MS) {
        over = true;
        break;
      }
      first = false;
      // Adjacent tagged ranges go up as one update range.
      let end = t.ranges[job.r]!.start;
      const start = end;
      while (job.r < t.ranges.length && t.ranges[job.r]!.start === end) {
        recolourTownRange(t, job.r, job.palette);
        end += t.ranges[job.r]!.count;
        job.r++;
        job.written++;
      }
      t.attribute.addUpdateRange(start * 3, (end - start) * 3);
      touched = true;
      if (!townState.firstWriteCall) townState.firstWriteCall = townState.calls;
    }
    if (touched) {
      t.attribute.needsUpdate = true;
      const info = townInfo.get(t);
      if (info) info.now = null;
    }
    if (over) break;
    townApplied.set(t, stage);
    job.t++;
    job.r = 0;
  }
  job.ms += clock() - t0;
  if (job.t < townTemplates.length) return;
  townState.stage = stage;
  townState.lastMs = job.ms;
  townState.rangesWritten = job.written;
  townState.steps++;
  townJob = null;
}

/** Hash of a colour array with the tagged ranges read from the baked copy (= the array as built). */
function bakedHash(t: TownTemplate): string {
  const full = t.attribute.array.slice();
  t.ranges.forEach((r, i) => full.set(t.baked.subarray(t.offsets[i]!, t.offsets[i]! + r.count * 3), r.start * 3));
  return colourHash(full);
}
const townInfo = new WeakMap<TownTemplate, { baked: string; now: string | null; positions?: string; positionsAt?: number }>();

/** snapshot().seasonLook.town: hashes cached (colours rehashed after a write; positions after each completed step). */
function townLookSnapshot() {
  const chunks: Record<string, { ranges: number; vertices: number; stage: BloomStage; baked: string; colour: string; positions?: string }> = {};
  let ranges = 0;
  let vertices = 0;
  for (const t of townTemplates) {
    let info = townInfo.get(t);
    if (!info) townInfo.set(t, (info = { baked: bakedHash(t), now: null }));
    if (info.now === null) info.now = colourHash(t.attribute.array);
    if (t.positions && info.positionsAt !== townState.steps) {
      info.positions = colourHash(t.positions());
      info.positionsAt = townState.steps;
    }
    const v = t.ranges.reduce((s, r) => s + r.count, 0);
    ranges += t.ranges.length;
    vertices += v;
    chunks[t.key] = { ranges: t.ranges.length, vertices: v, stage: townApplied.get(t) ?? 'summer', baked: info.baked, colour: info.now, positions: info.positions };
  }
  return {
    mode: TOWN_BLOOMS,
    /** The stage every town template holds ('summer' before the first payload: the baked colours). */
    stage: townState.stage,
    pending: townJob ? townJob.stage : null,
    registered: townTemplates.length,
    ranges,
    vertices,
    rangesWritten: townState.rangesWritten,
    lastMs: Math.round(townState.lastMs * 100) / 100,
    steps: townState.steps,
    calls: townState.calls,
    firstWriteCall: townState.firstWriteCall,
    chunks,
  };
}
