/**
 * Cycle 09 (Brief RA): rain in the model — showers inside rain fronts (weatherAt with `showers`), wet ground
 * (wetnessAt), winter byte-identical with rain on and off, the snow cover unchanged by rain, and rain staying
 * visual only (no movement / building / world code reads it). The cycle 08w tests in weather.test.ts stay
 * unchanged (kept in their own file on purpose).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CONFIG, SEASONS, parseWeatherForce, seasonalGate, snowCoverAt, weatherAt, wetnessAt, type Season, type WeatherParams } from '../src/index.js';

const W = CONFIG.weather;
const SLOT = W.slotMinutes * 60_000;
const PER = W.slotsPerFront;
const FRONT = PER * SLOT;
const HOUR = 3_600_000;
const forced = (s: Season) => () => s;
const params = (patch: Partial<WeatherParams> = {}): WeatherParams => ({ seed: 'rain-world', slotMs: SLOT, slotsPerFront: PER, rain: true, showers: true, ...patch });
const utc = (y: number, mo: number, d: number, h = 0) => Date.UTC(y, mo - 1, d, h);

describe('config (4.3)', () => {
  it('rain is built; shower and wet numbers as ruled', () => {
    expect(W.rainEnabled).toBe(true);
    expect(W.showerDryChance).toBe(0.35);
    expect(W.wet).toEqual({ lookbackHours: 6, wetPerHour: 2, dryPerHour: 0.67, quantum: 0.05 });
  });
});

describe('hard constraint 1: winter is byte-identical with rain on and off', () => {
  it('10,000 winter slots across 50 seeds: weatherAt equal (rain off / rain on / rain on with showers)', () => {
    let n = 0;
    for (let s = 0; s < 50; s++) {
      const seed = `winter-${s}`;
      for (let i = 0; i < 200; i++) {
        // Real winter dates (Dec–Feb, by the calendar) and a forced winter.
        const t = utc(2026, 12, 1) + ((s * 7_919 + i * 1_013) % 128_000) * 60_000; // 1 Dec – 28 Feb
        for (const seasonOf of [undefined, forced('winter')]) {
          const off = weatherAt(t, { seed, slotMs: SLOT, slotsPerFront: PER, rain: false, ...(seasonOf ? { seasonOf } : {}) });
          const on = weatherAt(t, { seed, slotMs: SLOT, slotsPerFront: PER, rain: true, ...(seasonOf ? { seasonOf } : {}) });
          const showers = weatherAt(t, { seed, slotMs: SLOT, slotsPerFront: PER, rain: true, showers: true, ...(seasonOf ? { seasonOf } : {}) });
          expect(JSON.stringify(on)).toBe(JSON.stringify(off));
          expect(JSON.stringify(showers)).toBe(JSON.stringify(off));
        }
        n++;
      }
    }
    expect(n).toBe(10_000);
  });

  it('snowCoverAt is identical with rain on and off, in every season', () => {
    for (const season of SEASONS)
      for (let s = 0; s < 10; s++) {
        const t = utc(2027, 3, 10) + s * 37 * 60_000 * 13;
        const base = { seed: `cover-${s}`, slotMs: SLOT, slotsPerFront: PER, seasonOf: forced(season) };
        const off = snowCoverAt(t, { ...base, rain: false });
        expect(snowCoverAt(t, { ...base, rain: true }), `${season} ${s}`).toBe(off);
        expect(snowCoverAt(t, { ...base, rain: true, showers: true }), `${season} ${s} showers`).toBe(off);
      }
  });

  it('snowmen (seasonalGate) read only the cover', () => {
    expect(seasonalGate.length).toBe(2);
  });
});

describe('showers (R15)', () => {
  it('over 20,000 spring rain fronts: k = 0 always rains; later slots are dry within ±2 % of showerDryChance', () => {
    const p = params({ seasonOf: forced('spring') });
    const plain = params({ seasonOf: forced('spring'), showers: false });
    let fronts = 0;
    let later = 0;
    let dry = 0;
    for (let f = 0; fronts < 20_000; f++) {
      const start = f * FRONT;
      if (weatherAt(start, plain).kind !== 'rain') continue;
      fronts++;
      const first = weatherAt(start, p);
      expect(first.kind).toBe('rain');
      for (let k = 1; k < PER; k++) {
        const w = weatherAt(start + k * SLOT, p);
        later++;
        if (w.kind === 'overcast') {
          dry++;
          // The dry gap's intensity comes from the overcast range.
          expect(w.intensity).toBeGreaterThanOrEqual(W.intensity.overcast.min);
          expect(w.intensity).toBeLessThanOrEqual(W.intensity.overcast.max);
        } else expect(w.kind).toBe('rain');
      }
    }
    expect(Math.abs(dry / later - W.showerDryChance)).toBeLessThanOrEqual(0.02);
  });

  it('only rain fronts change; other fronts are exactly the plain model', () => {
    for (let f = 0; f < 3_000; f++)
      for (let k = 0; k < PER; k++) {
        const t = f * FRONT + k * SLOT;
        const plain = weatherAt(t, params({ seasonOf: forced('spring'), showers: false }));
        const sh = weatherAt(t, params({ seasonOf: forced('spring') }));
        if (plain.kind !== 'rain') expect(sh).toEqual(plain);
        else if (sh.kind === 'rain') expect(sh).toEqual(plain);
      }
  });

  it('the existing rain share still holds at each front’s first slot (> 400 of 2,000 spring fronts)', () => {
    const p = params({ seasonOf: forced('spring') });
    let rain = 0;
    for (let f = 0; f < 2_000; f++) if (weatherAt(f * FRONT, p).kind === 'rain') rain++;
    expect(rain).toBeGreaterThan(400);
  });

  it('with rain off there are no showers and no rain', () => {
    for (let f = 0; f < 2_000; f++) expect(weatherAt(f * FRONT + SLOT, params({ rain: false, seasonOf: forced('spring') })).kind).not.toBe('rain');
  });
});

describe('wetnessAt', () => {
  it('is 0 when rain is off, in every season', () => {
    for (const season of SEASONS) for (let i = 0; i < 50; i++) expect(wetnessAt(utc(2027, 4, 1) + i * 5_000_000, params({ rain: false, seasonOf: forced(season) }))).toBe(0);
  });

  it('stays within 0..1, is deterministic, and is 0 through a winter', () => {
    const p = params({ seasonOf: forced('spring') });
    for (let i = 0; i < 300; i++) {
      const t = utc(2027, 4, 1) + i * 1_234_567;
      const w = wetnessAt(t, p);
      expect(w).toBeGreaterThanOrEqual(0);
      expect(w).toBeLessThanOrEqual(1);
      expect(wetnessAt(t, p)).toBe(w);
    }
    for (let i = 0; i < 100; i++) expect(wetnessAt(utc(2027, 1, 5) + i * 3_333_333, params())).toBe(0);
  });

  it('rises while it rains and falls while it does not', () => {
    const p = params({ seasonOf: forced('spring') });
    let t = utc(2027, 4, 1);
    let prev = wetnessAt(t, p);
    let rose = 0;
    let fell = 0;
    for (let i = 0; i < 2_000; i++) {
      t += 5 * 60_000;
      const w = wetnessAt(t, p);
      const k = weatherAt(t - 1, p).kind;
      if (k === 'rain') expect(w).toBeGreaterThanOrEqual(prev);
      else expect(w).toBeLessThanOrEqual(prev);
      if (w > prev) rose++;
      if (w < prev) fell++;
      prev = w;
    }
    expect(rose).toBeGreaterThan(20);
    expect(fell).toBeGreaterThan(20);
  });

  it('dries from fully wet to 0 within 90 min ± 10 min of the last rain slot', () => {
    const p = params({ seasonOf: forced('spring') });
    // Find a rain slot that ends with the ground fully wet and is followed by at least 2 h without rain.
    let found = 0;
    for (let slot = Math.floor(utc(2027, 4, 1) / SLOT); found < 3 && slot < Math.floor(utc(2028, 4, 1) / SLOT); slot++) {
      const end = (slot + 1) * SLOT;
      if (weatherAt(end - 1, p).kind !== 'rain') continue;
      if (wetnessAt(end, p) < 0.999) continue;
      let dryAfter = true;
      for (let k = 0; k < 4; k++) if (weatherAt(end + k * SLOT, p).kind === 'rain') dryAfter = false;
      if (!dryAfter) continue;
      let t = end;
      while (wetnessAt(t, p) > 0) t += 60_000;
      const minutes = (t - end) / 60_000;
      expect(minutes).toBeGreaterThanOrEqual(80);
      expect(minutes).toBeLessThanOrEqual(100);
      found++;
    }
    expect(found).toBe(3);
  });

  it('runs in under 1 ms (median of 100)', () => {
    const p = params({ seasonOf: forced('spring') });
    const times: number[] = [];
    for (let i = 0; i < 100; i++) {
      const t0 = performance.now();
      wetnessAt(utc(2027, 4, 3) + i * 61_000, p);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    expect(times[50]!).toBeLessThan(1);
  });

  it('lookback bounds the replay: 6 h of rain at intensity 1 saturates', () => {
    expect(W.wet.wetPerHour * W.wet.lookbackHours).toBeGreaterThan(1);
    expect(1 / W.wet.dryPerHour).toBeLessThan(W.wet.lookbackHours);
  });
});

describe('rain forces', () => {
  it('parse while rain is on; refused while off', () => {
    expect(parseWeatherForce('rain:0.8', W.rainEnabled)).toEqual({ kind: 'rain', intensity: 0.8 });
    expect(parseWeatherForce('rain', false)).toBeNull();
  });
});

describe('hard constraint 5: rain is visual and audible only', () => {
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = path.join(dir, n);
      return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
    });
  it('movement, collision, building, snowmen and jumping code never reads rain or wetness', () => {
    const scan = [
      'shared/src/collision.ts',
      'shared/src/jump.ts',
      'shared/src/levels.ts',
      ...files(path.join(ROOT, 'shared/src/building')).map((f) => path.relative(ROOT, f)),
      ...files(path.join(ROOT, 'shared/src/world')).map((f) => path.relative(ROOT, f)),
      ...files(path.join(ROOT, 'server/src/building')).map((f) => path.relative(ROOT, f)),
      ...files(path.join(ROOT, 'client/src/player')).map((f) => path.relative(ROOT, f)),
    ];
    expect(scan.length).toBeGreaterThan(10);
    for (const rel of scan) {
      const src = readFileSync(path.join(ROOT, rel), 'utf8');
      expect(/wetness|rainfall|wetnessAt|showers|'rain'/.test(src), rel).toBe(false);
    }
  });

  it('hours of rain do not move the snow-cover gate', () => {
    const p = params({ seasonOf: forced('spring') });
    for (let i = 0; i < 50; i++) {
      const t = utc(2027, 4, 2) + i * HOUR;
      const c = snowCoverAt(t, p);
      expect(seasonalGate(c, false)).toEqual(seasonalGate(snowCoverAt(t, params({ rain: false, seasonOf: forced('spring') })), false));
    }
  });
});
