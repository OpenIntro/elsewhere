/**
 * Cycle 09 (Brief TW): how the land looks in each season phase (client/src/world/seasonLook.ts), the ground's
 * combined colour function with the season tint (client/src/world/snowCover.ts) and the phase carried by
 * renderWeather (client/src/net/weather.ts).
 */
import { describe, expect, it } from 'vitest';
import { SEASON_PHASES, type SeasonPhase, type WeatherPayload } from '@elsewhere/shared';
import {
  BARE,
  EXTRA_CAPS,
  EXTRA_KINDS,
  EXTRA_SHARE,
  FRESH,
  GOLD,
  ONE,
  PHASE_STEP,
  RUST,
  STRAW_MAX,
  STRAW_RGB,
  anyExtras,
  extraBudget,
  grassTintFor,
  phaseStep,
  seasonLookFor,
  seasonStepKey,
  strawAmount,
  strawInto,
  type ExtraKind,
} from '../src/world/seasonLook.js';
import { MAX_BLEND, SNOW_RGB, SnowCoverPainter, TINT_STEPS, groundColourInto, tintStep } from '../src/world/snowCover.js';
import { renderWeather } from '../src/net/weather.js';

const shown = (phase: SeasonPhase | null, p: number): ExtraKind[] => EXTRA_KINDS.filter((k) => seasonLookFor(phase, p).extras[k]);

describe('the look per phase: visibility', () => {
  it('no phase (no payload, or a server that sends none): the summer look, exactly as before', () => {
    const l = seasonLookFor(null, 0);
    expect(l).toMatchObject({ phase: null, grassTint: 1, wildflowers: true, canopy: ONE, canopyAlt: ONE, fern: ONE, shrub: ONE });
    expect(anyExtras(l)).toBe(false);
    expect(seasonLookFor('summer', 0.5)).toMatchObject({ wildflowers: true, canopy: ONE, canopyAlt: ONE, fern: ONE, shrub: ONE });
    expect(anyExtras(seasonLookFor('summer', 0.5))).toBe(false);
  });

  it('deep winter: no flowers in the snow (wildflowers hidden, no extras), bare-ish canopies', () => {
    for (let p = 0; p <= 1; p += PHASE_STEP) {
      const l = seasonLookFor('deep_winter', p);
      expect(l.wildflowers).toBe(false);
      expect(anyExtras(l)).toBe(false);
      expect(l.canopy).toEqual(BARE);
    }
  });

  it('snowdrops from mid-February, crocuses and daffodils in March, blossom in April-May', () => {
    expect(shown('late_winter', 0)).toEqual(['snowdrop']);
    expect(shown('late_winter', 0.9)).toEqual(['snowdrop']);
    expect(shown('early_spring', 0)).toEqual(['snowdrop', 'crocus']);
    expect(shown('early_spring', 0.5)).toEqual(['crocus', 'daffodil']);
    expect(shown('early_spring', 0.95)).toEqual(['crocus', 'daffodil']);
    expect(shown('spring', 0)).toEqual(['daffodil', 'blossom']);
    expect(shown('spring', 0.5)).toEqual(['blossom']);
    expect(shown('spring', 1)).toEqual(['blossom']);
    expect(shown('summer', 0)).toEqual([]);
    expect(shown('autumn', 0.5)).toEqual([]);
    for (const ph of ['late_winter', 'early_spring'] as const) for (let p = 0; p <= 1; p += PHASE_STEP) expect(seasonLookFor(ph, p).wildflowers).toBe(false);
    expect(seasonLookFor('spring', 0.2).wildflowers).toBe(false);
    expect(seasonLookFor('spring', 0.25).wildflowers).toBe(true);
    expect(seasonLookFor('autumn', 0.3).wildflowers).toBe(true);
    expect(seasonLookFor('autumn', 0.35).wildflowers).toBe(false);
  });
});

describe('the look per phase: colours', () => {
  it('autumn canopies turn gold and rust, then fade towards bare by the end of November', () => {
    expect(seasonLookFor('autumn', 0).canopy).toEqual(ONE);
    const mid = seasonLookFor('autumn', 0.5);
    for (let i = 0; i < 3; i++) {
      expect(mid.canopy[i]).toBeCloseTo(GOLD[i]!, 9);
      expect(mid.canopyAlt[i]).toBeCloseTo(RUST[i]!, 9);
    }
    const late = seasonLookFor('autumn', 1);
    expect(late.canopy[0]).toBeLessThan(GOLD[0]);
    expect(late.canopy[2]).toBeGreaterThan(GOLD[2]);
  });

  it('spring greens: bare → fresh through March, fresh → summer through April and May', () => {
    expect(seasonLookFor('early_spring', 0).canopy).toEqual(BARE);
    expect(seasonLookFor('spring', 0).canopy).toEqual(FRESH);
    expect(seasonLookFor('spring', 1).canopy).toEqual(ONE);
    expect(seasonLookFor('late_winter', 0.5).fern).not.toEqual(ONE);
  });

  it('grass tint: straw in deep winter, green by June, continuous across every phase boundary', () => {
    expect(grassTintFor('deep_winter', 0.5)).toBeCloseTo(0.2, 9);
    expect(grassTintFor('summer', 0)).toBe(1);
    expect(grassTintFor(null, 0)).toBe(1);
    const order = SEASON_PHASES;
    for (let i = 0; i < order.length; i++) {
      const a = order[i]!;
      const b = order[(i + 1) % order.length]!;
      expect(grassTintFor(a, 1), `${a} → ${b}`).toBeCloseTo(grassTintFor(b, 0), 9);
    }
    for (const ph of order) for (let p = 0; p <= 1; p += PHASE_STEP) {
      const t = grassTintFor(ph, p);
      expect(t).toBeGreaterThanOrEqual(0.2);
      expect(t).toBeLessThanOrEqual(1);
    }
  });

  it('a recompute only when the phase or its 0.05 step changes', () => {
    expect(phaseStep(0.5)).toBe(10);
    expect(phaseStep(0.51)).toBe(10);
    expect(phaseStep(0.53)).toBe(11);
    expect(seasonStepKey('spring', 0.5)).toBe(seasonStepKey('spring', 0.52));
    expect(seasonStepKey('spring', 0.5)).not.toBe(seasonStepKey('spring', 0.55));
    expect(seasonStepKey('spring', 0.5)).not.toBe(seasonStepKey('autumn', 0.5));
    expect(seasonStepKey(null, 0.5)).toBe('none');
    // looks are pure functions of the step
    expect(seasonLookFor('autumn', 0.51)).toEqual(seasonLookFor('autumn', 0.5));
  });

  it('straw keeps each colour brightness, and amount 0 returns the colour exactly', () => {
    const o = [0, 0, 0];
    strawInto(o, 0, 0.3, 0.338, 0.141, 0);
    expect(o).toEqual([0.3, 0.338, 0.141]);
    strawInto(o, 0, 0.3, 0.338, 0.141, 1);
    const k = (0.3 * 0.3 + 0.59 * 0.338 + 0.11 * 0.141) / 0.305;
    expect(o[0]).toBeCloseTo(STRAW_RGB[0] * k, 6);
    expect(o[2]).toBeCloseTo(STRAW_RGB[2] * k, 6);
    expect(strawAmount(1)).toBe(0);
    expect(strawAmount(0)).toBe(STRAW_MAX);
    expect(strawAmount(0.5, 0.5)).toBeCloseTo(0.5 * STRAW_MAX * 0.5, 9);
  });
});

describe('extra instances: caps per tier', () => {
  it('+3,000 on high, +1,500 on phone, none on safe; the shares never exceed the cap', () => {
    expect(EXTRA_CAPS).toEqual({ high: 3000, phone: 1500, safe: 0 });
    expect(EXTRA_KINDS.reduce((n, k) => n + EXTRA_SHARE[k], 0)).toBeCloseTo(1, 9);
    for (const tier of ['high', 'phone', 'safe'] as const) {
      const b = extraBudget(tier);
      const sum = EXTRA_KINDS.reduce((n, k) => n + b[k], 0);
      expect(sum).toBeLessThanOrEqual(EXTRA_CAPS[tier]);
      if (tier === 'safe') expect(sum).toBe(0);
      else expect(sum).toBeGreaterThan(EXTRA_CAPS[tier] * 0.99);
    }
  });
});

describe('the ground: one combined colour function (season tint, then snow)', () => {
  function rig(n: number) {
    const base = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) base.set([0.3, 0.338, 0.141], i * 3);
    const weight = new Float32Array(n).fill(1);
    const grass = new Float32Array(n).fill(1);
    grass[0] = 0; // a paved vertex
    const out = base.slice();
    let uploads = 0;
    const p = new SnowCoverPainter(base, weight, out, () => uploads++, () => 0, 3);
    p.grass = grass;
    return { p, out, base, uploads: () => uploads };
  }

  it('tint 1 (summer, or before the first payload) changes nothing and uploads nothing', () => {
    const r = rig(16);
    r.p.frame(5000, 0, 1);
    r.p.frame(9000, 0);
    expect(r.uploads()).toBe(0);
    expect(Array.from(r.out)).toEqual(Array.from(r.base));
  });

  it('a tint step change starts one pass (one upload); paving keeps its colour; same step: nothing', () => {
    const r = rig(16);
    r.p.frame(5000, 0, 0.2);
    expect(r.uploads()).toBe(1);
    expect(r.p.appliedTint).toBe(tintStep(0.2));
    expect(r.p.stats().tint).toBeCloseTo(0.2, 9);
    // vertex 0 is paved (grass 0): unchanged; vertex 1 is open grass: towards straw
    expect(Array.from(r.out.slice(0, 3))).toEqual(Array.from(r.base.slice(0, 3)));
    const want = [0, 0, 0];
    strawInto(want, 0, r.base[3]!, r.base[4]!, r.base[5]!, (1 - 4 / TINT_STEPS) * STRAW_MAX);
    expect(r.out[3]).toBeCloseTo(want[0]!, 6);
    expect(r.out[5]).toBeCloseTo(want[2]!, 6);
    for (let t = 7000; t < 20_000; t += 500) r.p.frame(t, 0, 0.2 + 0.01);
    expect(r.uploads()).toBe(1);
    // back to green: the baked colours exactly
    r.p.frame(30_000, 0, 1);
    expect(r.uploads()).toBe(2);
    expect(Array.from(r.out)).toEqual(Array.from(r.base));
  });

  it('QA rework: the straw never makes snowy ground look less snowy (as light, about as grey as green ground under the same cover)', () => {
    const lum = (c: number[]) => 0.3 * c[0]! + 0.59 * c[1]! + 0.11 * c[2]!;
    const chroma = (c: number[]) => Math.max(...c) - Math.min(...c);
    for (const cover of [0.3, 0.6, 1]) {
      const snowA = cover * MAX_BLEND;
      const green = [0, 0, 0];
      const straw = [0, 0, 0];
      groundColourInto(green, 0, 0.3, 0.338, 0.141, snowA, 0);
      groundColourInto(straw, 0, 0.3, 0.338, 0.141, snowA, strawAmount(0.2));
      expect(lum(straw), `cover ${cover}`).toBeGreaterThanOrEqual(lum(green) - 1e-9);
      // from cover 0.6 the straw shows only as a slight warmth (a thin cover, 0.3, lets the straw show: intended)
      if (cover >= 0.6) expect(chroma(straw) - chroma(green), `cover ${cover}`).toBeLessThan(0.015);
      // the order is straw first, then the snow at the cover's full amount (the straw never reduces the snow)
      const s0 = [0, 0, 0];
      strawInto(s0, 0, 0.3, 0.338, 0.141, strawAmount(0.2));
      for (let i = 0; i < 3; i++) expect(straw[i]).toBeCloseTo(s0[i]! + (SNOW_RGB[i]! - s0[i]!) * snowA, 9);
    }
  });

  it('snow lies on top of the straw (cover and tint in one pass); cover alone matches the snow-only painter', () => {
    const r = rig(4);
    r.p.frame(5000, 1, 0);
    const o = [0, 0, 0];
    groundColourInto(o, 0, 0.3, 0.338, 0.141, MAX_BLEND, STRAW_MAX);
    expect(r.out[3]).toBeCloseTo(o[0]!, 6);
    expect(r.uploads()).toBe(1);
    // without grass weights the painter is the snow-only painter of cycle 08w
    const base = new Float32Array(3).fill(0.3);
    const out = base.slice();
    const plain = new SnowCoverPainter(base, new Float32Array(1).fill(1), out, () => undefined, () => 0);
    plain.frame(5000, 1, 0);
    expect(out[0]).toBeCloseTo(0.3 + (SNOW_RGB[0] - 0.3) * MAX_BLEND, 6);
    expect(plain.appliedTint).toBe(TINT_STEPS);
  });
});

describe('renderWeather carries the phase', () => {
  const p = (patch: Partial<WeatherPayload>): WeatherPayload => ({
    season: 'winter', festive: false, kind: 'clear', intensity: 0, from: { kind: 'clear', intensity: 0 }, since: 0, rampMs: 1000, snowCover: 0, nextChangeAt: 1, forced: false, particlesOnPhones: true, ...patch,
  });
  it('phase and progress from the payload; null and 0 without', () => {
    expect(renderWeather(p({ phase: 'early_spring', phaseProgress: 0.35 }), 10)).toMatchObject({ phase: 'early_spring', phaseProgress: 0.35 });
    expect(renderWeather(p({}), 10)).toMatchObject({ phase: null, phaseProgress: 0 });
    expect(renderWeather(null, 10)).toMatchObject({ phase: null, phaseProgress: 0 });
  });
});
