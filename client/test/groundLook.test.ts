/**
 * Cycle 09 (interface commit SW-0, 4.1.5): the generalised ground painter. With NO_TINT and wetness 0 it is
 * the cycle 08w snow painter bit for bit; client/test/snow.test.ts keeps testing it with a number argument.
 */
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '@elsewhere/shared';
import {
  COVER_STEPS,
  MAX_BLEND,
  NO_TINT,
  RECOLOUR_MIN_MS,
  SNOW_RGB,
  SnowCoverPainter,
  TINT_STEPS,
  WET_COOL,
  WET_DARKEN,
  WET_STEPS,
  coverSnapshot,
  coverStep,
  groundColour,
  groundLookKey,
  setActivePainter,
  type GroundLook,
} from '../src/world/snowCover.js';
import { groundTint } from '../src/world/seasonLook.js';

/** The cycle 08w painter's per-vertex formula, verbatim (k = step/COVER_STEPS × MAX_BLEND; a = weight × k). */
function oldPaint(b: ArrayLike<number>, j: number, weight: number, step: number, o: { [i: number]: number }): void {
  const k = (step / COVER_STEPS) * MAX_BLEND;
  const a = weight * k;
  o[j] = b[j]! + (SNOW_RGB[0] - b[j]!) * a;
  o[j + 1] = b[j + 1]! + (SNOW_RGB[1] - b[j + 1]!) * a;
  o[j + 2] = b[j + 2]! + (SNOW_RGB[2] - b[j + 2]!) * a;
}

const look = (cover: number, tint = NO_TINT, wetness = 0): GroundLook => ({ cover, tint, wetness });

describe('groundColour', () => {
  it('NO_TINT, wetness 0: equals the old paint formula bit for bit over 10,000 random vertices', () => {
    const rnd = mulberry32(0x5eed);
    const out: [number, number, number] = [0, 0, 0];
    const ref = [0, 0, 0];
    let mismatches = 0;
    for (let n = 0; n < 10_000; n++) {
      // Base colours as the GPU buffer holds them (float32), weights as Float32Array entries.
      const base: [number, number, number] = [Math.fround(rnd()), Math.fround(rnd()), Math.fround(rnd())];
      const w = Math.fround(rnd() < 0.1 ? 0 : rnd());
      const wet = Math.fround(rnd()); // a wet weight with no wetness must change nothing
      const cover = rnd() < 0.05 ? 0 : rnd() * 1.2 - 0.1;
      groundColour(base, w, wet, look(cover), out);
      oldPaint(base, 0, w, coverStep(cover), ref);
      for (let c = 0; c < 3; c++) if (!Object.is(out[c], ref[c])) mismatches++;
    }
    expect(mismatches).toBe(0);
  });

  it('a tint blends the multiplier in by amount × snow weight; wetness darkens and cools by the wet weight', () => {
    const out: [number, number, number] = [0, 0, 0];
    const base: [number, number, number] = [0.4, 0.5, 0.2];
    const straw = { r: 1.125, g: 1, b: 0.625, amount: 0.5 };
    groundColour(base, 1, 0, look(0, straw), out);
    expect(out[0]).toBeCloseTo(0.4 + (0.4 * 1.125 - 0.4) * 0.5, 12);
    expect(out[1]).toBeCloseTo(0.5, 12);
    expect(out[2]).toBeCloseTo(0.2 + (0.2 * 0.625 - 0.2) * 0.5, 12);
    groundColour(base, 0, 0, look(0, straw), out); // no tint weight: unchanged
    expect(out).toEqual(base);
    groundColour(base, 0, 1, look(0, NO_TINT, 1), out);
    expect(out[0]).toBeCloseTo(0.4 * (1 - WET_DARKEN) - WET_COOL / 2, 12);
    expect(out[1]).toBeCloseTo(0.5 * (1 - WET_DARKEN), 12);
    expect(out[2]).toBeCloseTo(0.2 * (1 - WET_DARKEN) + WET_COOL, 12);
    groundColour(base, 0, 0.5, look(0, NO_TINT, 0.5), out); // 0.5 × 0.5
    expect(out[1]).toBeCloseTo(0.5 * (1 - WET_DARKEN * 0.25), 12);
    // Snow goes on top of both (same blend as today).
    groundColour(base, 1, 1, look(1, straw, 1), out);
    const tinted = 0.5;
    const wet = tinted * (1 - WET_DARKEN);
    expect(out[1]).toBeCloseTo(wet + (SNOW_RGB[1] - wet) * MAX_BLEND, 12);
  });

  it('quantises: tint amount in 1/16, tint rgb in 1/64, wetness in 1/16 (the drawn colour equals its step)', () => {
    const a: [number, number, number] = [0, 0, 0];
    const b: [number, number, number] = [0, 0, 0];
    const base: [number, number, number] = [0.3, 0.6, 0.4];
    groundColour(base, 0.8, 0.7, look(0.5, { r: 1.1, g: 0.97, b: 0.66, amount: 0.41 }, 0.33), a);
    groundColour(base, 0.8, 0.7, look(0.5, { r: 70 / 64, g: 62 / 64, b: 42 / 64, amount: 7 / TINT_STEPS }, 5 / WET_STEPS), b);
    expect(a).toEqual(b);
  });
});

describe('groundLookKey', () => {
  it('changes only when a step changes', () => {
    const k = groundLookKey(look(0.5));
    expect(groundLookKey(look(0.5 + 0.3 / COVER_STEPS))).toBe(k);
    expect(groundLookKey(look(0.5 + 1 / COVER_STEPS))).not.toBe(k);
    // The tint colour does not matter while its amount is 0.
    expect(groundLookKey(look(0.5, { r: 1.2, g: 0.9, b: 0.6, amount: 0 }))).toBe(k);
    expect(groundLookKey(look(0.5, { r: 1.2, g: 0.9, b: 0.6, amount: 0.01 }))).toBe(k);
    const t = groundLookKey(look(0.5, { r: 1.12, g: 0.98, b: 0.66, amount: 0.45 }));
    expect(t).not.toBe(k);
    expect(groundLookKey(look(0.5, { r: 1.121, g: 0.981, b: 0.661, amount: 0.451 }))).toBe(t);
    expect(groundLookKey(look(0.5, { r: 1.12, g: 0.98, b: 0.66, amount: 0.45 + 1 / TINT_STEPS }))).not.toBe(t);
    expect(groundLookKey(look(0.5, { r: 1.12 + 1 / 64, g: 0.98, b: 0.66, amount: 0.45 }))).not.toBe(t);
    expect(groundLookKey(look(0.5, NO_TINT, 0.01))).toBe(k);
    expect(groundLookKey(look(0.5, NO_TINT, 1 / WET_STEPS))).not.toBe(k);
    expect(groundLookKey(look(0.5, NO_TINT, 0.5))).toBe(groundLookKey(look(0.5, NO_TINT, 0.5 + 0.2 / WET_STEPS)));
  });
});

describe('the painter with a look', () => {
  function rig(n: number, seed: number, wetWeight?: Float32Array) {
    const rnd = mulberry32(seed);
    const base = new Float32Array(n * 3).map(() => rnd());
    const weight = new Float32Array(n).map(() => rnd());
    const out = base.slice();
    let uploads = 0;
    const p = new SnowCoverPainter(base, weight, out, () => uploads++, () => 0, 3, wetWeight);
    return { p, base, weight, out, uploads: () => uploads };
  }

  it('a number argument and a NO_TINT dry look draw exactly what the cycle 08w painter drew', () => {
    const n = 5000;
    const a = rig(n, 7);
    const b = rig(n, 7, new Float32Array(n).fill(1));
    const ref = new Float32Array(n * 3);
    for (const [t, cover] of [
      [10_000, 0.5],
      [20_000, 1],
      [30_000, 0.2],
    ] as const) {
      a.p.frame(t, cover);
      b.p.frame(t, look(cover));
      for (let i = 0; i < n; i++) oldPaint(a.base, i * 3, a.weight[i]!, coverStep(cover), ref);
      expect(Array.from(a.out)).toEqual(Array.from(ref));
      expect(Array.from(b.out)).toEqual(Array.from(ref));
    }
    expect(a.uploads()).toBe(3);
    expect(b.uploads()).toBe(3);
    expect(a.p.stats()).toEqual({ applied: 0.1875, steps: 3, lastMs: 0, busy: false, vertices: n, tintKey: 'none', wetStep: 0 });
  });

  it('a tint or wetness step change starts a pass (after RECOLOUR_MIN_MS); the same steps never do', () => {
    const n = 100;
    const r = rig(n, 3, new Float32Array(n).fill(1));
    const straw = { r: 1.12, g: 0.98, b: 0.66, amount: 0.45 };
    r.p.frame(0, look(0, NO_TINT, 0));
    expect(r.uploads()).toBe(0); // the baked colours already show this look
    r.p.frame(5000, look(0, straw, 0));
    expect(r.uploads()).toBe(1);
    expect(r.p.stats().tintKey).not.toBe('none');
    r.p.frame(5000 + RECOLOUR_MIN_MS, look(0, { ...straw, amount: 0.46 }, 0.01));
    expect(r.uploads()).toBe(1);
    r.p.frame(5000 + RECOLOUR_MIN_MS, look(0, straw, 0.5)); // the step changed: a pass starts
    expect(r.uploads()).toBe(2);
    expect(r.p.stats().wetStep).toBe(8);
    expect(r.p.appliedStep).toBe(0);
    // Back to nothing: the baked colours exactly.
    r.p.frame(20_000, 0);
    expect(r.uploads()).toBe(3);
    expect(Array.from(r.out)).toEqual(Array.from(r.base));
    expect(r.p.stats()).toMatchObject({ tintKey: 'none', wetStep: 0 });
  });

  it('wetWeight defaults to none (a wet look leaves the colours alone); repaint uses the applied look', () => {
    const r = rig(50, 11);
    r.p.frame(5000, look(0, NO_TINT, 1));
    expect(Array.from(r.out)).toEqual(Array.from(r.base));
    expect(r.p.stats().wetStep).toBe(WET_STEPS);
    const w = rig(50, 11, new Float32Array(50).fill(1));
    const straw = { r: 1.12, g: 0.98, b: 0.66, amount: 0.45 };
    w.p.frame(5000, look(0.5, straw, 1));
    const drawn = Array.from(w.out.subarray(0, 3));
    w.out.fill(0, 0, 3);
    w.p.repaint(0);
    expect(Array.from(w.out.subarray(0, 3))).toEqual(drawn);
    const expectOut: [number, number, number] = [0, 0, 0];
    groundColour([w.base[0]!, w.base[1]!, w.base[2]!], w.weight[0]!, 1, look(0.5, straw, 1), expectOut);
    expect(drawn).toEqual(expectOut.map(Math.fround));
  });

  it('coverSnapshot shows tintKey and wetStep', () => {
    setActivePainter(null);
    expect(coverSnapshot()).toEqual({ applied: 0, steps: 0, lastMs: 0, busy: false, vertices: 0, tintKey: 'none', wetStep: 0 });
    const r = rig(10, 1, new Float32Array(10).fill(1));
    r.p.frame(5000, look(0.25, NO_TINT, 0.25));
    setActivePainter(r.p);
    expect(coverSnapshot()).toMatchObject({ applied: 0.25, steps: 1, tintKey: 'none', wetStep: 4 });
    setActivePainter(null);
  });
});

describe('seasonLook ground tint through the painter', () => {
  it('groundTint is NO_TINT before a phase and in summer; in spring only with the warm look (the table: client/test/seasonLook.test.ts)', () => {
    for (const p of [null, 'summer'] as const) {
      for (const progress of [0, 0.5, 1]) {
        expect(groundTint(p, progress)).toEqual(NO_TINT);
        expect(groundTint(p, progress, 'warm')).toEqual(NO_TINT);
      }
    }
    // Cycle 10 SL: with WINTER_LOOK 'cool' spring's ground carries the fresh green through its first half (the
    // forced midpoint, progress 0.5, included) and is untinted again from progress 0.8; 'warm' keeps cycle 09's
    // untinted spring exactly.
    for (const progress of [0, 0.5, 1]) expect(groundTint('spring', progress, 'warm')).toEqual(NO_TINT);
    for (const progress of [0, 0.5]) {
      expect(groundTint('spring', progress, 'cool')).not.toEqual(NO_TINT);
      expect(groundLookKey(look(0, groundTint('spring', progress, 'cool')))).not.toBe(groundLookKey(look(0)));
    }
    expect(groundTint('spring', 1, 'cool')).toEqual(NO_TINT);
    expect(groundLookKey(look(0.5, groundTint('deep_winter', 0.5)))).not.toBe(groundLookKey(look(0.5)));
  });
});
