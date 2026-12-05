/**
 * Cycle 09 (Brief RA): rain on screen — the sky mapping (env.ts weatherLook / applyWeather with rain), the
 * snowfall layer's rain uniform (easing, target, mode) and the phone reading's `precip` field and preview row.
 */
import { describe, expect, it, vi } from 'vitest';
import { cleanPerfReading, type WeatherPayload } from '@elsewhere/shared';
import { net } from '../src/net/connection.js';
import { useWeatherStore, weatherNow } from '../src/net/weather.js';
import { EMPTY_DIAGNOSTICS, type GfxDiagnostics } from '../src/game/gfxDiagnostics.js';
import { readingFrom, readingRows, type ReadingInputs } from '../src/ui/perfReport.js';
import { applyWeather, env, rainLight, weatherLook } from '../src/world/env.js';
import { NO_TINT, WET_COOL, WET_DARKEN, groundColour, groundLookKey } from '../src/world/snowCover.js';
import { groundTint } from '../src/world/seasonLook.js';
import { RAIN_DAY, RAIN_EASE_S, RAIN_OPACITY, RAIN_PHONE_SIZE, easeRain, precipMode, precipNow, rainTarget } from '../src/world/Snowfall.js';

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
  it('rain: a cooler, darker sky, denser haze and a dimmer sun than the same overcast without rain; a little more sky light (Brief SL)', () => {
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
    // Brief SL (rain by day): the sky's flat light rises a little (× (1 + 0.1 r); cycle 09 had × (1 − 0.12 r)).
    expect(env.hemiIntensity).toBeGreaterThan(dry.hemi);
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

describe('wet ground across a reconnect', () => {
  it('a rejoin (a deploy, a dropped connection) shows the ground as wet as the payload says at once, then eases', () => {
    const p = (wetness: number): WeatherPayload => ({ season: 'spring', festive: false, kind: 'rain', intensity: 0.8, from: { kind: 'rain', intensity: 0.8 }, since: 0, rampMs: 90_000, snowCover: 0, nextChangeAt: 1e15, forced: true, particlesOnPhones: true, wetness });
    let t = 5_000;
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => t);
    const joined = () => (net as unknown as { emitLifecycle(e: string): void }).emitLifecycle('joined');
    try {
      joined();
      useWeatherStore.getState().set(p(0.8));
      expect(weatherNow().wetness).toBe(0.8);
      // The server restarts: rejoined, and frames are drawn before its first payload arrives: the ground stays wet.
      joined();
      for (let i = 0; i < 30; i++) {
        t += 16;
        expect(weatherNow().wetness).toBe(0.8);
      }
      // The new server's first payload is shown at once (drier here: no minute-long ease after a rejoin).
      useWeatherStore.getState().set(p(0.5));
      t += 16;
      expect(weatherNow().wetness).toBe(0.5);
      useWeatherStore.getState().set(p(0.8));
      t += 16;
      expect(weatherNow().wetness).toBeCloseTo(0.5 + 16 / 60_000, 9);
      t += 60_000;
      expect(weatherNow().wetness).toBe(0.8);
      // Later changes still ease (at most 1/60 000 per ms).
      useWeatherStore.getState().set(p(0.2));
      t += 6_000;
      expect(weatherNow().wetness).toBeCloseTo(0.7, 9);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('wet ground on a season-tinted ground (Brief TW tints × Brief RA wetness)', () => {
  it('in every phase rain can fall, wetness darkens and cools the tinted colour, the tint unchanged underneath', () => {
    const base: [number, number, number] = [0.42, 0.55, 0.21];
    const tintOnly: [number, number, number] = [0, 0, 0];
    const both: [number, number, number] = [0, 0, 0];
    let tinted = 0;
    for (const phase of ['late_winter', 'early_spring', 'spring', 'summer', 'autumn'] as const)
      for (const progress of [0, 0.3, 0.5, 0.9])
        for (const [tw, ww, wet] of [[1, 1, 1], [1, 0.6, 0.5], [0.4, 1, 0.75], [0, 1, 1]] as const) {
          const tint = groundTint(phase, progress);
          if (tint !== NO_TINT && tw > 0) tinted++;
          groundColour(base, tw, ww, { cover: 0, tint, wetness: 0 }, tintOnly);
          groundColour(base, tw, ww, { cover: 0, tint, wetness: wet }, both);
          const w = (Math.round(wet * 16) / 16) * ww;
          expect(both[0], `${phase} ${progress}`).toBeCloseTo(tintOnly[0] * (1 - WET_DARKEN * w) - (WET_COOL / 2) * w, 12);
          expect(both[1], `${phase} ${progress}`).toBeCloseTo(tintOnly[1] * (1 - WET_DARKEN * w), 12);
          expect(both[2], `${phase} ${progress}`).toBeCloseTo(tintOnly[2] * (1 - WET_DARKEN * w) + WET_COOL * w, 12);
          expect(both[0] + both[1] + both[2]).toBeLessThan(tintOnly[0] + tintOnly[1] + tintOnly[2]);
          // Both steps are in the painter's key: a tinted dry ground and a tinted wet one repaint.
          if (tint !== NO_TINT) expect(groundLookKey({ cover: 0, tint, wetness: wet })).not.toBe(groundLookKey({ cover: 0, tint, wetness: 0 }));
        }
    expect(tinted).toBeGreaterThan(10); // late winter, early spring and autumn really tint
  });
});

describe('Brief SL: rain by day', () => {
  const set = () => {
    env.night = 0;
    env.sunIntensity = 2;
    env.hemiIntensity = 1;
    env.fogColor.set('#c0c8d0');
    env.bgTop.set('#6a9ad8');
    env.bgBottom.set('#a8c8e8');
  };
  it('sun × (1 − 0.7 r), sky light × (1 + 0.1 r), shadow strength 1 − 0.7 r at r = 0, 0.5, 1', () => {
    expect(rainLight(0)).toEqual({ sun: 1, sky: 1, shadow: 1 });
    const h = rainLight(0.5);
    expect(h.sun).toBeCloseTo(0.65, 12);
    expect(h.sky).toBeCloseTo(1.05, 12);
    expect(h.shadow).toBeCloseTo(0.65, 12);
    const f = rainLight(1);
    expect(f.sun).toBeCloseTo(0.3, 12);
    expect(f.sky).toBeCloseTo(1.1, 12);
    expect(f.shadow).toBeCloseTo(0.3, 12);
    expect(rainLight(3)).toEqual(rainLight(1));
    expect(rainLight(-1)).toEqual(rainLight(0));
  });
  it('applyWeather: the rain block uses those factors on top of the overcast haze; dry weather leaves the shadows at 1', () => {
    for (const r of [0.5, 0.8, 1]) {
      const haze = 0.45 * 0.6 * r;
      set();
      applyWeather({ haze, snow: 0 });
      const dry = { sun: env.sunIntensity, hemi: env.hemiIntensity };
      expect(env.shadowIntensity).toBe(1);
      set();
      applyWeather({ haze, snow: 0, rain: r });
      expect(env.sunIntensity).toBeCloseTo(dry.sun * (1 - 0.7 * r), 12);
      expect(env.hemiIntensity).toBeCloseTo(dry.hemi * (1 + 0.1 * r), 12);
      expect(env.shadowIntensity).toBeCloseTo(1 - 0.7 * r, 12);
    }
    // r = 0.8 at noon (sun 2.9 × haze): ≤ 40 % of the clear sun, shadows ≤ 0.5 (the suite's numbers).
    set();
    env.sunIntensity = 2.9;
    applyWeather({ haze: 0.45 * 0.6 * 0.8, snow: 0, rain: 0.8 });
    expect(env.sunIntensity / 2.9).toBeLessThanOrEqual(0.4);
    expect(env.shadowIntensity).toBeLessThanOrEqual(0.5);
    // Snow and clear never touch the shadows.
    set();
    applyWeather({ haze: 0, snow: 1 });
    expect(env.shadowIntensity).toBe(1);
    set();
    applyWeather({ haze: 0, snow: 0 });
    expect(env.shadowIntensity).toBe(1);
  });
  it('streaks: darker and bluer by day, more opaque, larger on phones only', () => {
    expect([RAIN_DAY.r, RAIN_DAY.g, RAIN_DAY.b]).toEqual([0.45, 0.52, 0.62]);
    expect(RAIN_DAY.b).toBeGreaterThan(RAIN_DAY.r);
    expect(RAIN_OPACITY).toBe(0.9);
    expect(RAIN_PHONE_SIZE).toBeGreaterThan(1);
  });
});
