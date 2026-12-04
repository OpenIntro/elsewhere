/**
 * Cycle 09 (Brief RA): rain on screen — the sky mapping (env.ts weatherLook / applyWeather with rain), the
 * snowfall layer's rain uniform (easing, target, mode) and the phone reading's `precip` field and preview row.
 */
import { describe, expect, it } from 'vitest';
import { cleanPerfReading } from '@elsewhere/shared';
import { EMPTY_DIAGNOSTICS, type GfxDiagnostics } from '../src/game/gfxDiagnostics.js';
import { readingFrom, readingRows, type ReadingInputs } from '../src/ui/perfReport.js';
import { applyWeather, env, weatherLook } from '../src/world/env.js';
import { RAIN_EASE_S, easeRain, precipMode, precipNow, rainTarget } from '../src/world/Snowfall.js';

describe('the sky in rain (CPU only)', () => {
  it('server rain: dims like overcast (rain is in overcast) and adds rain; no rain field when dry', () => {
    const look = weatherLook(null, { overcast: 0.8, snowfall: 0, rainfall: 0.8 });
    expect(look.haze).toBeCloseTo(0.45 * 0.6 * 0.8, 9);
    expect(look.rain).toBe(0.8);
    expect(look.snow).toBe(0);
    expect(weatherLook(null, { overcast: 0.5, snowfall: 0, rainfall: 0 })).not.toHaveProperty('rain');
    expect(weatherLook(null, { overcast: 0.5, snowfall: 0 })).not.toHaveProperty('rain');
    expect(weatherLook(null, { overcast: 1, snowfall: 0, rainfall: 3 }).rain).toBe(1);
  });
  it('the dev ?weather=rain override maps to the same look', () => {
    expect(weatherLook({ kind: 'rain', intensity: 0.8 }, { overcast: 0, snowfall: 0 })).toEqual(weatherLook(null, { overcast: 0.8, snowfall: 0, rainfall: 0.8 }));
    expect(weatherLook({ kind: 'rain', intensity: 0 }, { overcast: 0, snowfall: 0 })).toEqual({ haze: 0, snow: 0 });
  });
  it('rain: a cooler, darker sky, denser haze, dimmer sun and sky light than the same overcast without rain', () => {
    const set = () => {
      env.night = 0;
      env.sunIntensity = 2;
      env.hemiIntensity = 1;
      env.fogColor.set('#c0c8d0');
      env.bgTop.set('#6a9ad8');
      env.bgBottom.set('#a8c8e8');
    };
    const overcast = { haze: 0.45 * 0.6 * 0.8, snow: 0 };
    set();
    applyWeather(overcast);
    const dry = { fog: env.fogDensity, sun: env.sunIntensity, hemi: env.hemiIntensity, top: env.bgTop.clone(), fogC: env.fogColor.clone() };
    set();
    applyWeather({ ...overcast, rain: 0.8 });
    expect(env.fogDensity).toBeGreaterThan(dry.fog);
    expect(env.sunIntensity).toBeLessThan(dry.sun);
    expect(env.hemiIntensity).toBeLessThan(dry.hemi);
    const lum = (c: { r: number; g: number; b: number }) => c.r + c.g + c.b;
    expect(lum(env.bgTop)).toBeLessThan(lum(dry.top) + 1e-9);
    expect(lum(env.fogColor)).toBeLessThan(lum(dry.fogC));
    // Cooler: blue keeps a larger share than red.
    expect(env.fogColor.b - env.fogColor.r).toBeGreaterThan(0);
    // rain 0 / absent changes nothing beyond the overcast look.
    set();
    applyWeather({ ...overcast, rain: 0 });
    expect(env.fogDensity).toBe(dry.fog);
    expect(env.sunIntensity).toBe(dry.sun);
  });
});

describe('the rain uniform', () => {
  it('heads to 1 only while rain is the larger share', () => {
    expect(rainTarget(0, 0.8)).toBe(1);
    expect(rainTarget(0.8, 0)).toBe(0);
    expect(rainTarget(0.4, 0.4)).toBe(0);
    expect(rainTarget(0, 0)).toBe(0);
  });
  it('eases over RAIN_EASE_S (2 s) each way, never overshooting', () => {
    expect(RAIN_EASE_S).toBe(2);
    let u = 0;
    for (let i = 0; i < 60; i++) u = easeRain(u, 1, 1 / 60);
    expect(u).toBeCloseTo(0.5, 9);
    for (let i = 0; i < 100; i++) u = easeRain(u, 1, 1 / 60);
    expect(u).toBe(1);
    u = easeRain(u, 0, 1);
    expect(u).toBeCloseTo(0.5, 9);
    expect(easeRain(0.5, 0, 10)).toBe(0);
    expect(easeRain(0.3, 1, -1)).toBe(0.3);
  });
  it('mode: none unless particles are drawn; rain from uRain ½', () => {
    expect(precipMode(0, 1)).toBe('none');
    expect(precipMode(600, 0)).toBe('snow');
    expect(precipMode(600, 0.49)).toBe('snow');
    expect(precipMode(600, 0.5)).toBe('rain');
    expect(precipNow()).toBe('none'); // no layer in a unit test
  });
});

describe('the phone reading: precip', () => {
  const diag: GfxDiagnostics = { ...EMPTY_DIAGNOSTICS, tier: 'phone', tierReason: 'auto', deviceDpr: 2.625, dpr: 2, canvas: { width: 824, height: 1828 }, shadowMap: 512, antialias: false, webgl: 2, renderer: 'x', maxTexture: 4096 };
  const inputs = (over: Partial<ReadingInputs> = {}): ReadingInputs => ({
    frame: { n: 300, fps: 57.43, p50Ms: 16.66, p95Ms: 24.12, calls: 142, triangles: 81234 },
    tier: { tier: 'phone', reason: 'auto' },
    diag,
    quality: 'medium',
    phone: true,
    ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    view: { w: 412, h: 915 },
    ...over,
  });
  it('is filled from the layer and accepted by the server unchanged', () => {
    for (const precip of ['none', 'snow', 'rain'] as const) {
      const r = readingFrom(inputs({ precip }), false)!;
      expect(r.precip).toBe(precip);
      expect(cleanPerfReading(JSON.parse(JSON.stringify(r)))).toEqual(r);
    }
    expect(readingFrom(inputs(), false)).not.toHaveProperty('precip');
  });
  it('the preview row: "Snow or rain falling: No / Snow / Rain", before the format row', () => {
    const word = { none: 'No', snow: 'Snow', rain: 'Rain' } as const;
    for (const precip of ['none', 'snow', 'rain'] as const) {
      const r = readingFrom(inputs({ precip }), true)!;
      const rows = readingRows(r);
      expect(rows.map((x) => x.key).sort()).toEqual(Object.keys(r).sort());
      const row = rows.find((x) => x.key === 'precip')!;
      expect(row).toEqual({ key: 'precip', label: 'Snow or rain falling', value: word[precip] });
      expect(rows.findIndex((x) => x.key === 'precip')).toBeLessThan(rows.findIndex((x) => x.key === 'v'));
    }
  });
});
