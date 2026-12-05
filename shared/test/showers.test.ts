/**
 * Cycle 09 (Brief RA): spring showers and wet ground (shared/src/weather.ts).
 *
 *  - winter is byte-identical to the weather model before rain was built (a frozen copy of the pre-change
 *    weatherAt below), for every 30-minute slot of 90 winter days, by the date and with the season forced;
 *    with rain switched off (RAIN_ENABLED=0) every season is byte-identical too;
 *  - inside spring rain fronts, the share of dry (overcast) slots is CONFIG.weather.showerDryChance ±5 %
 *    over a year of slots;
 *  - wetnessAt wets at wetPerHour × intensity while it rains and dries at dryPerHour otherwise, 0..1.
 */
import { describe, expect, it } from 'vitest';
import {
  CONFIG,
  WEATHER_KINDS,
  WETNESS_LOOKBACK_HOURS,
  hashString,
  mulberry32,
  quantizeWetness,
  seasonAt,
  snowCoverAt,
  weatherAt,
  wetnessAt,
  wetnessStep,
  type Season,
  type WeatherKind,
  type WeatherParams,
  type WeatherSample,
} from '../src/index.js';

const W = CONFIG.weather;
const SLOT = W.slotMinutes * 60_000;
const HOUR = 3_600_000;
const params = (patch: Partial<WeatherParams> = {}): WeatherParams => ({ seed: 'test-world', slotMs: SLOT, slotsPerFront: W.slotsPerFront, rain: true, ...patch });
const forced = (s: Season) => () => s;

// ---------------------------------------------------------------------------
// Frozen copy of weatherAt as it was before Brief RA (shared/src/weather.ts at e251223).
// ---------------------------------------------------------------------------
function legacyDraw(seed: string, label: string): number {
  return mulberry32(hashString(`${seed}|${label}`))();
}
function legacyFrontKind(seed: string, front: number, season: Season): WeatherKind {
  const table = W.seasons[season];
  const u = legacyDraw(seed, `front:${front}`);
  let acc = 0;
  for (const k of WEATHER_KINDS) {
    acc += table[k];
    if (u < acc) return k;
  }
  for (let i = WEATHER_KINDS.length - 1; i >= 0; i--) if (table[WEATHER_KINDS[i]!] > 0) return WEATHER_KINDS[i]!;
  return 'clear';
}
function legacyWeatherAt(nowMs: number, p: WeatherParams): WeatherSample & { slotStart: number; slotEnd: number } {
  const slot = Math.floor(nowMs / p.slotMs);
  const per = Math.max(1, Math.floor(p.slotsPerFront));
  const front = Math.floor(slot / per);
  const frontStart = front * per * p.slotMs;
  const season = (p.seasonOf ?? seasonAt)(frontStart);
  let kind = legacyFrontKind(p.seed, front, season);
  if (kind === 'rain' && !p.rain) kind = 'overcast';
  const range = W.intensity[kind];
  const u = legacyDraw(p.seed, `slot:${slot}`);
  const intensity = kind === 'clear' ? 0 : range.min + (range.max - range.min) * u * u;
  const slotStart = slot * p.slotMs;
  return { kind, intensity, slotStart, slotEnd: slotStart + p.slotMs };
}

/** Every slot start in [from, from + days). */
function slots(from: number, days: number): number[] {
  const out: number[] = [];
  const first = Math.ceil(from / SLOT) * SLOT;
  for (let t = first; t < from + days * 24 * HOUR; t += SLOT) out.push(t);
  return out;
}

describe('showers: winter is byte-identical', () => {
  it('90 days of winter slots (1 Dec – 28 Feb, by the date) equal the pre-change function, for three seeds', () => {
    const ts = slots(Date.UTC(2026, 11, 1), 90);
    expect(ts.length).toBe(90 * 48);
    for (const seed of ['test-world', 'e2e', 'w_8f2c1a']) {
      const p = params({ seed, rain: W.rainEnabled });
      let snow = 0;
      for (const t of ts) {
        expect(seasonAt(t)).toBe('winter');
        const now = weatherAt(t, p);
        const was = legacyWeatherAt(t, p);
        expect(JSON.stringify(now), new Date(t).toISOString()).toBe(JSON.stringify(was));
        if (now.kind === 'snow') snow++;
      }
      expect(snow).toBeGreaterThan(500);
    }
  });

  it('with the season forced to winter (SEASON_FORCE) any date is byte-identical too; snow cover and wetness follow', () => {
    const p = params({ seasonOf: forced('winter') });
    for (const t of slots(Date.UTC(2027, 3, 1), 90)) expect(JSON.stringify(weatherAt(t, p))).toBe(JSON.stringify(legacyWeatherAt(t, p)));
    // Snow cover replays the same slots: unchanged; winter never rains, so the ground never gets wet.
    for (let i = 0; i < 60; i++) {
      const t = Date.UTC(2026, 11, 2) + i * 37 * 60_000 * 13;
      expect(wetnessAt(t, params())).toBe(0);
      expect(snowCoverAt(t, params())).toBeGreaterThanOrEqual(0);
    }
  });

  it('rain switched off (RAIN_ENABLED=0): every season is byte-identical to the pre-change model', () => {
    for (const season of ['winter', 'spring', 'summer', 'autumn'] as const) {
      const p = params({ seasonOf: forced(season), rain: false });
      for (const t of slots(Date.UTC(2027, 2, 1), 30)) expect(JSON.stringify(weatherAt(t, p))).toBe(JSON.stringify(legacyWeatherAt(t, p)));
      expect(wetnessAt(Date.UTC(2027, 2, 20), p)).toBe(0);
    }
  });
});

describe('showers: dry slots inside rain fronts', () => {
  it('a year of spring slots: dry share inside rain fronts = showerDryChance ± 5 %; other fronts unchanged', () => {
    const p = params({ seasonOf: forced('spring') });
    let rainFrontSlots = 0;
    let dry = 0;
    let rainy = 0;
    for (const t of slots(Date.UTC(2027, 0, 1), 365)) {
      const was = legacyWeatherAt(t, p);
      const now = weatherAt(t, p);
      if (was.kind !== 'rain') {
        expect(JSON.stringify(now)).toBe(JSON.stringify(was));
        continue;
      }
      rainFrontSlots++;
      expect(['rain', 'overcast']).toContain(now.kind);
      if (now.kind === 'overcast') {
        dry++;
        expect(now.intensity).toBeGreaterThanOrEqual(W.intensity.overcast.min);
        expect(now.intensity).toBeLessThanOrEqual(W.intensity.overcast.max);
      } else {
        rainy++;
        expect(now.intensity).toBe(was.intensity);
      }
    }
    const share = dry / rainFrontSlots;
    expect(rainFrontSlots).toBeGreaterThan(3_000);
    expect(Math.abs(share - W.showerDryChance)).toBeLessThanOrEqual(0.05);
    // About a third of spring fronts bring rain, usually as showers.
    expect(rainy / slots(Date.UTC(2027, 0, 1), 365).length).toBeGreaterThan(0.15);
  });

  it('showers are deterministic: same seed and time, same slot; another seed, other showers', () => {
    const p = params({ seasonOf: forced('spring') });
    let differs = 0;
    for (const t of slots(Date.UTC(2027, 3, 1), 30)) {
      expect(weatherAt(t, p)).toEqual(weatherAt(t, p));
      const q = params({ seasonOf: forced('spring'), seed: 'other-world' });
      if (weatherAt(t, p).kind !== weatherAt(t, q).kind) differs++;
    }
    expect(differs).toBeGreaterThan(100);
  });
});

describe('wetnessAt: wets and dries at the configured rates', () => {
  const c = W.wetness;
  it('one step: + wetPerHour × intensity while it rains, − dryPerHour otherwise, clamped', () => {
    expect(wetnessStep(0, { kind: 'rain', intensity: 0.5 }, 0.25)).toBeCloseTo(c.wetPerHour * 0.5 * 0.25, 12);
    expect(wetnessStep(0.9, { kind: 'rain', intensity: 1 }, 1)).toBe(1);
    expect(wetnessStep(0.5, { kind: 'overcast', intensity: 0.8 }, 0.5)).toBeCloseTo(0.5 - c.dryPerHour * 0.5, 12);
    expect(wetnessStep(0.5, { kind: 'clear', intensity: 0 }, 3)).toBe(0);
    expect(wetnessStep(0.3, { kind: 'snow', intensity: 1 }, 0.1)).toBeCloseTo(0.3 - c.dryPerHour * 0.1, 12);
  });

  it('replays the lookback: rain, then dry, at exactly the rates', () => {
    const p = params();
    const T = Date.UTC(2027, 3, 10, 12);
    // Rain at 0.4 until T, clear after.
    const sample = (ms: number): WeatherSample => (ms < T ? { kind: 'rain', intensity: 0.4 } : { kind: 'clear', intensity: 0 });
    // 30 minutes of rain after dry hours; rain only before the lookback (12 h) is not counted.
    const half = (ms: number): WeatherSample => (ms >= T - 0.5 * HOUR ? { kind: 'rain', intensity: 0.4 } : { kind: 'clear', intensity: 0 });
    expect(wetnessAt(T, p, half)).toBeCloseTo(c.wetPerHour * 0.4 * 0.5, 9);
    const old = (ms: number): WeatherSample => (ms < T - (WETNESS_LOOKBACK_HOURS + 1) * HOUR ? { kind: 'rain', intensity: 1 } : { kind: 'clear', intensity: 0 });
    expect(wetnessAt(T, p, old)).toBe(0);
    // Long rain saturates at 1; then it dries at dryPerHour, exactly, to 0.
    expect(wetnessAt(T, p, sample)).toBe(1);
    expect(wetnessAt(T + 0.5 * HOUR, p, sample)).toBeCloseTo(1 - c.dryPerHour * 0.5, 9);
    expect(wetnessAt(T + HOUR, p, sample)).toBeCloseTo(1 - c.dryPerHour, 9);
    expect(wetnessAt(T + (1 / c.dryPerHour) * HOUR + 60_000, p, sample)).toBe(0);
    // Mid-slot: the current slot counts up to now.
    expect(wetnessAt(T + 0.25 * HOUR, p, sample)).toBeCloseTo(1 - c.dryPerHour * 0.25, 9);
  });

  it('the model: rises in spring rain slots and falls in the others, never outside 0..1; quantised to the grid', () => {
    const p = params({ seasonOf: forced('spring') });
    let rose = 0;
    let fell = 0;
    let prev = wetnessAt(Date.UTC(2027, 3, 1), p);
    for (const t of slots(Date.UTC(2027, 3, 1) + SLOT, 20)) {
      const w = wetnessAt(t, p);
      expect(w).toBeGreaterThanOrEqual(0);
      expect(w).toBeLessThanOrEqual(1);
      const last = weatherAt(t - 1, p);
      if (last.kind === 'rain') {
        expect(w).toBeCloseTo(Math.min(1, prev + c.wetPerHour * last.intensity * 0.5), 9);
        if (w > prev) rose++;
      } else {
        expect(w).toBeCloseTo(Math.max(0, prev - c.dryPerHour * 0.5), 9);
        if (w < prev) fell++;
      }
      const q = quantizeWetness(w);
      expect(Math.abs(q - w)).toBeLessThanOrEqual(c.quantum / 2 + 1e-9);
      expect(Math.round(q / c.quantum) * c.quantum).toBeCloseTo(q, 9);
      prev = w;
    }
    expect(rose).toBeGreaterThan(5);
    expect(fell).toBeGreaterThan(5);
  });
});
