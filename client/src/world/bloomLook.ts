/**
 * The town through the seasons (cycle 11, TQ-0): which flowers the town's beds, window boxes,
 * shrubs and the flower cart show in each season phase, as colours only. Pure; no three.js.
 *
 * Geometry is never touched: parts added with a `tag` (see `AddOpts.tag` in ./geom.ts) are
 * recoloured from their baked copy by the palette of the current bloom stage. `'summer'` keeps the
 * baked colours, so the town is today's bit for bit.
 */
import type { SeasonPhase } from '@elsewhere/shared';

export type BloomStage = 'bare' | 'snowdrop' | 'crocus' | 'daffodil' | 'tulip' | 'summer' | 'aster';

/** Reversible owner-taste default (section 10, D2): 'summer' restores today's town and pieces bit for bit. */
export const TOWN_BLOOMS: 'seasonal' | 'summer' = 'seasonal';

/** deep_winter → bare; late_winter → snowdrop; early_spring → crocus (progress < 0.5) / daffodil; spring → tulip;
 *  summer → summer; autumn → aster; null phase or TOWN_BLOOMS === 'summer' → summer. */
export function bloomStage(phase: SeasonPhase | null, progress: number, mode: 'seasonal' | 'summer' = TOWN_BLOOMS): BloomStage {
  if (mode === 'summer' || phase === null) return 'summer';
  switch (phase) {
    case 'deep_winter':
      return 'bare';
    case 'late_winter':
      return 'snowdrop';
    case 'early_spring':
      return progress < 0.5 ? 'crocus' : 'daffodil';
    case 'spring':
      return 'tulip';
    case 'summer':
      return 'summer';
    case 'autumn':
      return 'aster';
    default:
      return 'summer';
  }
}

export interface BloomPalette {
  /** Petal colours for this stage (linear-free sRGB hex); 'summer' → null (keep the baked colours). */
  petals: readonly string[] | null;
  /** The share of petals drawn as berries in 'bare' (deterministic by index), and their colour. */
  berry: { share: number; colour: string } | null;
  /** Petals of ground beds in 'bare' (mulch) — boxes and the cart keep evergreen sprigs instead. */
  bedPetal: string | null;
  /** Multiplier for tagged leaves (darker in winter); identity in summer. */
  leaf: { r: number; g: number; b: number };
}

const IDENTITY = Object.freeze({ r: 1, g: 1, b: 1 });

const PALETTES: Readonly<Record<BloomStage, BloomPalette>> = Object.freeze({
  // Deep winter: evergreen sprigs in boxes and the cart, a few red berries; beds are bare mulch.
  bare: Object.freeze({
    petals: Object.freeze(['#3f5f3c', '#4a6b42', '#365536']),
    berry: Object.freeze({ share: 0.3, colour: '#b3262e' }),
    bedPetal: '#5b4535',
    leaf: Object.freeze({ r: 0.68, g: 0.76, b: 0.74 }),
  }),
  snowdrop: Object.freeze({
    petals: Object.freeze(['#f4f6ef', '#e9efe4', '#f8f8f2']),
    berry: null,
    bedPetal: null,
    leaf: Object.freeze({ r: 0.78, g: 0.85, b: 0.82 }),
  }),
  crocus: Object.freeze({
    petals: Object.freeze(['#8a5cc4', '#b48ad8', '#f1ecf4', '#e9c23e']),
    berry: null,
    bedPetal: null,
    leaf: Object.freeze({ r: 0.88, g: 0.93, b: 0.9 }),
  }),
  daffodil: Object.freeze({
    petals: Object.freeze(['#f2cf3a', '#f6e27a', '#eaa83a', '#f7f0c8']),
    berry: null,
    bedPetal: null,
    leaf: Object.freeze({ r: 0.93, g: 0.97, b: 0.93 }),
  }),
  tulip: Object.freeze({
    petals: Object.freeze(['#d8323c', '#f08aa0', '#f2c24a', '#e8603a', '#b03a7a']),
    berry: null,
    bedPetal: null,
    leaf: IDENTITY,
  }),
  summer: Object.freeze({ petals: null, berry: null, bedPetal: null, leaf: IDENTITY }),
  aster: Object.freeze({
    petals: Object.freeze(['#8a6ac8', '#b08ad8', '#c45a92', '#d9913a', '#a85ab8']),
    berry: null,
    bedPetal: null,
    leaf: Object.freeze({ r: 0.97, g: 0.94, b: 0.82 }),
  }),
});

/** The palette of a stage; under `winter` 'frost' (cycle 12, Brief WB) only `bare` differs. */
export function bloomPalette(stage: BloomStage, winter: WinterBeds = WINTER_BEDS): BloomPalette {
  return stage === 'bare' && winter === 'frost' ? FROST_BARE : PALETTES[stage];
}

export type BloomTag = 'bloom' | 'bedBloom' | 'bloomLeaf';

/**
 * Cycle 12 (Brief WB): a second deep-winter look the owner can choose — beds of frosted straw, boxes and the cart
 * in dark holly green with only a few deep-red berries, leaves a cooler shade. Colour values only: it replaces the
 * `bare` palette and nothing else, through the same recolour of tagged ranges (no geometry, program or call).
 */
export type WinterBeds = 'mulch' | 'frost';

/** Reversible owner-taste default (cycle 12, D1): 'mulch' is today's look; 'frost' adopts the frost look for all. */
export const WINTER_BEDS: WinterBeds = 'mulch';

const FROST_BARE: BloomPalette = Object.freeze({
  petals: Object.freeze(['#2c4a33', '#34573b', '#27432e']),
  berry: Object.freeze({ share: 0.06, colour: '#8c1c26' }),
  bedPetal: '#cfc29c',
  leaf: Object.freeze({ r: 0.64, g: 0.74, b: 0.8 }),
});

/** `?winterBeds=frost|mulch` → that look for this page only (nothing stored or sent); anything else → null. */
export function winterBedsFrom(search: string): WinterBeds | null {
  const v = new URLSearchParams(search).get('winterBeds');
  return v === 'frost' || v === 'mulch' ? v : null;
}
