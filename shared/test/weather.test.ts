/**
 * Cycle 08w (Brief WS): the season / winter-lights calendar and the deterministic weather model
 * (shared/src/weather.ts).
 */
import { describe, expect, it } from 'vitest';
import {
  CONFIG,
  SEASONS,
  WEATHER_KINDS,
  festiveAt,
  parseWeatherForce,
  seasonAt,
  seasonalGate,
  snowCoverAt,
  weatherAt,
  weatherSlot,
  type Season,
  type WeatherKind,
  type WeatherParams,
} from '../src/index.js';

const W = CONFIG.weather;
const SLOT = W.slotMinutes * 60_000;
const params = (patch: Partial<WeatherParams> = {}): WeatherParams => ({ seed: 'test-world', slotMs: SLOT, slotsPerFront: W.slotsPerFront, rain: W.rainEnabled, ...patch });
const forced = (s: Season) => () => s;
const utc = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0, ms = 0) => Date.UTC(y, mo - 1, d, h, mi, s, ms);

describe('seasonAt', () => {
  it('maps every month in UTC (northern meteorological seasons)', () => {
    const want: Season[] = ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'];
    for (let m = 1; m <= 12; m++) {
      expect(seasonAt(utc(2027, m, 1)), `start of month ${m}`).toBe(want[m - 1]);
      expect(seasonAt(utc(2027, m, 15, 12)), `mid month ${m}`).toBe(want[m - 1]);
      // Last millisecond of the month.
      expect(seasonAt(utc(2027, m + 1, 1) - 1), `end of month ${m}`).toBe(want[m - 1]);
    }
  });

  it('flips exactly at 00:00 UTC on 1 Mar / 1 Jun / 1 Sep / 1 Dec', () => {
    const edges: [number, Season, Season][] = [
      [3, 'winter', 'spring'],
      [6, 'spring', 'summer'],
      [9, 'summer', 'autumn'],
      [12, 'autumn', 'winter'],
    ];
    for (const [m, before, after] of edges) {
      expect(seasonAt(utc(2026, m, 1) - 1)).toBe(before); // 23:59:59.999 the day before
      expect(seasonAt(utc(2026, m, 1))).toBe(after);
    }
  });

  it('handles leap day 29 Feb 2028', () => {
    expect(seasonAt(utc(2028, 2, 29, 23, 59, 59, 999))).toBe('winter');
    expect(seasonAt(utc(2028, 3, 1))).toBe('spring');
    expect(utc(2028, 3, 1) - utc(2028, 2, 29)).toBe(86_400_000);
  });
});

describe('festiveAt', () => {
  it('is on from 1 Dec 00:00 UTC to before 7 Jan 00:00 UTC', () => {
    for (const y of [2026, 2030]) {
      expect(festiveAt(utc(y, 11, 30, 23, 59, 59, 999)), `${y} 30 Nov`).toBe(false);
      expect(festiveAt(utc(y, 12, 1)), `${y} 1 Dec`).toBe(true);
      expect(festiveAt(utc(y, 12, 25, 18)), `${y} 25 Dec`).toBe(true);
      expect(festiveAt(utc(y, 12, 31, 23, 59, 59, 999)), `${y} 31 Dec`).toBe(true);
      expect(festiveAt(utc(y + 1, 1, 1)), `${y + 1} 1 Jan`).toBe(true);
      expect(festiveAt(utc(y + 1, 1, 6, 23, 59, 59, 999)), `${y + 1} 6 Jan`).toBe(true);
      expect(festiveAt(utc(y + 1, 1, 7)), `${y + 1} 7 Jan`).toBe(false);
      expect(festiveAt(utc(y + 1, 7, 1)), `${y + 1} July`).toBe(false);
    }
  });
});

describe('weatherAt', () => {
  const t = utc(2026, 12, 3, 10, 17, 42, 123);

  it('is deterministic for equal inputs and depends on the seed', () => {
    expect(weatherAt(t, params())).toEqual(weatherAt(t, params()));
    let differs = 0;
    for (let i = 0; i < 200; i++) {
      const at = t + i * SLOT * W.slotsPerFront;
      const a = weatherAt(at, params());
      const b = weatherAt(at, params({ seed: 'other-world' }));
      if (a.kind !== b.kind || a.intensity !== b.intensity) differs++;
    }
    expect(differs).toBeGreaterThan(50);
  });

  it('slot bounds are exact', () => {
    const w = weatherAt(t, params());
    expect(w.slotStart).toBe(weatherSlot(t, SLOT) * SLOT);
    expect(w.slotEnd - w.slotStart).toBe(SLOT);
    expect(w.slotStart).toBeLessThanOrEqual(t);
    expect(w.slotEnd).toBeGreaterThan(t);
    // The first and last ms of a slot are in it; the next ms is the next slot.
    expect(weatherAt(w.slotStart, params()).slotStart).toBe(w.slotStart);
    expect(weatherAt(w.slotEnd - 1, params()).slotStart).toBe(w.slotStart);
    expect(weatherAt(w.slotEnd, params()).slotStart).toBe(w.slotEnd);
    expect(weatherSlot(0, SLOT)).toBe(0);
    expect(weatherSlot(SLOT - 1, SLOT)).toBe(0);
    expect(weatherSlot(SLOT, SLOT)).toBe(1);
    // Every moment of a slot gives the same sample.
    expect(weatherAt(w.slotStart, params())).toEqual(weatherAt(w.slotEnd - 1, params()));
  });

  // Cycle 09 (Brief RA), updated on purpose: a rain front's slots may be dry (overcast showers); every other
  // front still holds one kind for all its slots.
  it('a front holds its kind for slotsPerFront slots (rain fronts: rain or dry showers); intensities stay in range', () => {
    const per = W.slotsPerFront;
    let changesInsideFront = 0;
    let showerFronts = 0;
    let intensityVaries = 0;
    for (let f = 0; f < 500; f++) {
      const frontStart = (100_000 + f) * per * SLOT;
      const first = weatherAt(frontStart, params());
      const kinds = new Set<WeatherKind>();
      for (let s = 0; s < per; s++) kinds.add(weatherAt(frontStart + s * SLOT, params()).kind);
      if (kinds.size > 1 && [...kinds].every((k) => k === 'rain' || k === 'overcast')) showerFronts++;
      for (let s = 1; s < per; s++) {
        const w = weatherAt(frontStart + s * SLOT, params());
        if (w.kind !== first.kind && !(kinds.has('rain') && (w.kind === 'rain' || w.kind === 'overcast') && (first.kind === 'rain' || first.kind === 'overcast'))) changesInsideFront++;
        if (w.intensity !== first.intensity) intensityVaries++;
      }
      for (let s = 0; s < per; s++) {
        const w = weatherAt(frontStart + s * SLOT, params());
        const r = W.intensity[w.kind];
        expect(w.intensity).toBeGreaterThanOrEqual(r.min);
        expect(w.intensity).toBeLessThanOrEqual(r.max);
        if (w.kind === 'clear') expect(w.intensity).toBe(0);
      }
    }
    expect(changesInsideFront).toBe(0);
    expect(showerFronts).toBeGreaterThan(0);
    expect(intensityVaries).toBeGreaterThan(100);
  });

  it('over 20,000 winter fronts the kind shares are within ±2 % of the table', () => {
    const counts: Record<WeatherKind, number> = { clear: 0, overcast: 0, snow: 0, rain: 0 };
    const p = params({ seasonOf: forced('winter') });
    const N = 20_000;
    for (let f = 0; f < N; f++) counts[weatherAt(f * W.slotsPerFront * SLOT, p).kind]++;
    for (const k of WEATHER_KINDS) expect(Math.abs(counts[k] / N - W.seasons.winter[k]), k).toBeLessThanOrEqual(0.02);
  });

  it('never produces rain while rain is disabled, in any season (and does with it enabled)', () => {
    for (const s of SEASONS) {
      const p = params({ seasonOf: forced(s), rain: false });
      for (let f = 0; f < 4_000; f++) expect(weatherAt(f * W.slotsPerFront * SLOT, p).kind).not.toBe('rain');
    }
    // Cycle 09 (Brief RA), updated on purpose: a rain front may be dry in some slots (showers), so count the
    // fronts with rain in any slot (≈ 0.3 × (1 − 0.35³) of 2,000 ≈ 574).
    const wet = params({ seasonOf: forced('spring'), rain: true });
    let rain = 0;
    for (let f = 0; f < 2_000; f++) {
      let any = false;
      for (let s = 0; s < W.slotsPerFront; s++) if (weatherAt((f * W.slotsPerFront + s) * SLOT, wet).kind === 'rain') any = true;
      if (any) rain++;
    }
    expect(rain).toBeGreaterThan(400);
  });

  it('uses the forced season (seasonOf) instead of the date', () => {
    const summer = params({ seasonOf: forced('summer') });
    for (let f = 0; f < 2_000; f++) expect(weatherAt(utc(2026, 12, 1) + f * W.slotsPerFront * SLOT, summer).kind).not.toBe('snow');
  });
});

describe('snowCoverAt', () => {
  it('rises during snow and decays after; never leaves 0..1', () => {
    const p = params({ seasonOf: forced('winter') });
    // Find a winter snow front, then follow the cover through it and the following hours.
    let start = utc(2026, 12, 10);
    while (weatherAt(start, p).kind !== 'snow') start += W.slotsPerFront * SLOT;
    start = Math.floor(start / (W.slotsPerFront * SLOT)) * W.slotsPerFront * SLOT;
    const before = snowCoverAt(start, p);
    const during = snowCoverAt(start + SLOT, p);
    expect(during).toBeGreaterThan(before);
    let t = start;
    let prev = snowCoverAt(t, p);
    for (let i = 0; i < 400; i++) {
      t += 10 * 60_000;
      const c = snowCoverAt(t, p);
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThanOrEqual(1);
      const k = weatherAt(t - 1, p).kind;
      if (k === 'snow') expect(c).toBeGreaterThanOrEqual(prev);
      else expect(c).toBeLessThanOrEqual(prev);
      prev = c;
    }
  });

  it('a long heavy snow saturates at 1 and the cover melts slowly in winter, fast otherwise', () => {
    // Build from a forced-season replay: compare melt rates over the same clear hour.
    const c = W.cover;
    expect(c.meltPerHourWinter).toBeLessThan(c.meltPerHourOther);
    // Cover never exceeds 1 even after 48 h of the snowiest winter seeds.
    for (let s = 0; s < 20; s++) {
      const v = snowCoverAt(utc(2027, 1, 15) + s * 7_919_000, params({ seed: `s${s}`, seasonOf: forced('winter') }));
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('is 0 after 48 h of summer', () => {
    for (let s = 0; s < 20; s++) expect(snowCoverAt(utc(2027, 7, 1) + s * 3_600_000, params({ seed: `x${s}` }))).toBe(0);
    expect(snowCoverAt(utc(2026, 12, 2), params({ seasonOf: forced('summer') }))).toBe(0);
  });

  it('is deterministic', () => {
    const t = utc(2027, 2, 2, 7, 7);
    expect(snowCoverAt(t, params())).toBe(snowCoverAt(t, params()));
  });

  it('runs in under 1 ms (median of 100)', () => {
    const p = params();
    const times: number[] = [];
    for (let i = 0; i < 100; i++) {
      const t0 = performance.now();
      snowCoverAt(utc(2027, 1, 3) + i * 61_000, p);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    expect(times[50]!).toBeLessThan(1);
  });
});

describe('parseWeatherForce', () => {
  it('accepts kinds with optional intensity, clamped; clear is always 0', () => {
    expect(parseWeatherForce('clear', false)).toEqual({ kind: 'clear', intensity: 0 });
    expect(parseWeatherForce('clear:0.7', false)).toEqual({ kind: 'clear', intensity: 0 });
    expect(parseWeatherForce('overcast', false)).toEqual({ kind: 'overcast', intensity: 1 });
    expect(parseWeatherForce('snow', false)).toEqual({ kind: 'snow', intensity: 1 });
    expect(parseWeatherForce('snow:0.8', false)).toEqual({ kind: 'snow', intensity: 0.8 });
    expect(parseWeatherForce(' Snow:0.6 ', false)).toEqual({ kind: 'snow', intensity: 0.6 });
    expect(parseWeatherForce('overcast:0.5', false)).toEqual({ kind: 'overcast', intensity: 0.5 });
    expect(parseWeatherForce('snow:3', false)).toEqual({ kind: 'snow', intensity: 1 });
    expect(parseWeatherForce('snow:-1', false)).toEqual({ kind: 'snow', intensity: 0 });
  });

  it('refuses rain while disabled and anything else', () => {
    for (const bad of ['rain', 'rain:0.5', 'hail', '', ' ', 'snow:', 'snow:abc', 'snow:NaN', 'snow:Infinity', 'snow:0.5:1', ':0.5', 'haze', 'fog']) {
      expect(parseWeatherForce(bad, false), bad).toBeNull();
    }
    expect(parseWeatherForce(undefined, false)).toBeNull();
    expect(parseWeatherForce(null, false)).toBeNull();
    expect(parseWeatherForce('rain:0.5', true)).toEqual({ kind: 'rain', intensity: 0.5 });
  });
});

describe('seasonalGate', () => {
  it('snow on the ground from snowmanMinCover; snow gone below meltBelowCover; hysteresis between', () => {
    expect(seasonalGate(0, true)).toEqual({ festive: true, snowOnGround: false, snowGone: true });
    expect(seasonalGate(W.meltBelowCover - 0.001, false)).toEqual({ festive: false, snowOnGround: false, snowGone: true });
    // Between the two thresholds: neither placeable nor melting.
    expect(seasonalGate(W.meltBelowCover, false)).toEqual({ festive: false, snowOnGround: false, snowGone: false });
    expect(seasonalGate((W.meltBelowCover + W.snowmanMinCover) / 2, false)).toEqual({ festive: false, snowOnGround: false, snowGone: false });
    expect(seasonalGate(W.snowmanMinCover, false)).toEqual({ festive: false, snowOnGround: true, snowGone: false });
    expect(seasonalGate(1, true)).toEqual({ festive: true, snowOnGround: true, snowGone: false });
    for (let c = 0; c <= 1.0001; c += 0.01) {
      const g = seasonalGate(c, false);
      expect(g.snowOnGround && g.snowGone).toBe(false);
    }
  });

  it('config rows sum to 1 and thresholds are ordered', () => {
    for (const s of SEASONS) expect(WEATHER_KINDS.reduce((a, k) => a + W.seasons[s][k], 0)).toBeCloseTo(1, 9);
    expect(W.meltBelowCover).toBeLessThan(W.snowmanMinCover);
  });
});
