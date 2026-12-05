/**
 * Cycle 10 (Brief SL): the season's light (client/src/world/seasonLook.ts `seasonLight`, applied by env.ts
 * `applySeasonLight` after the time-of-day palette and before the weather). Multipliers on existing values only:
 * no light, program or draw call is added.
 */
import { describe, expect, it } from 'vitest';
import { SEASON_PHASES } from '@elsewhere/shared';
import { applySeasonLight, applyWeather, env } from '../src/world/env.js';
import { NO_LIGHT, WINTER_LIGHT, seasonLight, winterLightAmount } from '../src/world/seasonLook.js';

const PROGRESS = [0, 1 / 16, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 0.9375, 1];

describe('seasonLight (pure)', () => {
  it('is the identity outside winter and early spring, and in every phase with the warm look', () => {
    for (const p of PROGRESS) {
      for (const ph of ['spring', 'summer', 'autumn'] as const) expect(seasonLight(ph, p)).toBe(NO_LIGHT);
      expect(seasonLight(null, p)).toBe(NO_LIGHT);
      for (const ph of SEASON_PHASES) expect(seasonLight(ph, p, 'warm')).toBe(NO_LIGHT);
    }
    expect(NO_LIGHT).toEqual({ sun: 1, sky: 1, sunTint: { r: 1, g: 1, b: 1 }, skyTint: { r: 1, g: 1, b: 1 } });
  });

  it('deep and late winter: a lower, cooler sun (× ≈ 0.85) and a bluer sky light', () => {
    for (const ph of ['deep_winter', 'late_winter'] as const)
      for (const p of PROGRESS) {
        const l = seasonLight(ph, p);
        expect(l).toBe(WINTER_LIGHT);
      }
    expect(WINTER_LIGHT.sun).toBeCloseTo(0.85, 9);
    expect(WINTER_LIGHT.sunTint.b).toBeGreaterThan(WINTER_LIGHT.sunTint.r);
    expect(WINTER_LIGHT.skyTint.b).toBeGreaterThan(WINTER_LIGHT.skyTint.r);
  });

  it('fades out across early spring, monotone over progress', () => {
    const s = PROGRESS.map((p) => seasonLight('early_spring', p));
    for (let i = 1; i < s.length; i++) {
      expect(s[i]!.sun).toBeGreaterThanOrEqual(s[i - 1]!.sun - 1e-12);
      expect(s[i]!.sunTint.b).toBeLessThanOrEqual(s[i - 1]!.sunTint.b + 1e-12);
      expect(s[i]!.skyTint.b).toBeLessThanOrEqual(s[i - 1]!.skyTint.b + 1e-12);
      expect(s[i]!.skyTint.r).toBeGreaterThanOrEqual(s[i - 1]!.skyTint.r - 1e-12);
    }
    expect(s[0]).toBe(WINTER_LIGHT);
    expect(s.at(-1)).toBe(NO_LIGHT);
    expect(s[5]!.sun).toBeCloseTo((1 + 0.85) / 2, 9);
    expect(winterLightAmount('early_spring', Number.NaN)).toBe(1);
    expect(winterLightAmount('early_spring', 2)).toBe(0);
  });
});

describe('applySeasonLight (env.ts)', () => {
  const set = () => {
    env.night = 0;
    env.sunIntensity = 2.9;
    env.hemiIntensity = 1;
    env.sunColor.set('#fff5e6');
    env.hemiSky.set('#d9e8f2');
  };
  it('NO_LIGHT leaves the palette untouched (bit for bit)', () => {
    set();
    const before = [env.sunIntensity, env.hemiIntensity, env.sunColor.getHex(), env.sunColor.r, env.hemiSky.b];
    applySeasonLight(NO_LIGHT);
    expect([env.sunIntensity, env.hemiIntensity, env.sunColor.getHex(), env.sunColor.r, env.hemiSky.b]).toEqual(before);
  });
  it('winter multiplies sun and sky light and their colours; the weather then applies on top as before', () => {
    set();
    const sun0 = env.sunColor.clone();
    const sky0 = env.hemiSky.clone();
    applySeasonLight(WINTER_LIGHT);
    expect(env.sunIntensity).toBeCloseTo(2.9 * 0.85, 9);
    expect(env.sunColor.r).toBeCloseTo(sun0.r * WINTER_LIGHT.sunTint.r, 9);
    expect(env.sunColor.b).toBeCloseTo(sun0.b * WINTER_LIGHT.sunTint.b, 9);
    expect(env.hemiSky.b).toBeCloseTo(sky0.b * WINTER_LIGHT.skyTint.b, 9);
    expect(env.hemiSky.b / env.hemiSky.r).toBeGreaterThan(sky0.b / sky0.r);
    const winter = env.sunIntensity;
    applyWeather({ haze: 0, snow: 1 });
    expect(env.sunIntensity).toBeCloseTo(winter * 0.65, 9);
    expect(env.shadowIntensity).toBe(1);
  });
});
