/** Brief PR: the server's authority over a performance reading (shared/src/perfReading.ts). */
import { describe, expect, it } from 'vitest';
import { PERF_GPU_MAX, PERF_READING_KEYS, cleanGpuName, cleanPerfReading, type PerfReadingPayload } from '../src/perfReading.js';

const good: PerfReadingPayload = {
  v: 1,
  fps: 57.4,
  p50Ms: 16.7,
  p95Ms: 24.1,
  frames: 300,
  calls: 142,
  triangles: 81234,
  tier: 'phone',
  tierReason: 'auto',
  quality: 'medium',
  dpr: 2,
  deviceDpr: 2.63,
  canvasW: 824,
  canvasH: 1828,
  viewW: 410,
  viewH: 910,
  device: 'phone',
  browser: 'chrome',
  browserMajor: 131,
  webgl: 2,
  msaa: false,
  shadowMap: 512,
};

describe('cleanPerfReading', () => {
  it('accepts a good reading unchanged, with and without the chip name', () => {
    expect(cleanPerfReading(good)).toEqual(good);
    expect(cleanPerfReading({ ...good, gpu: 'Adreno (TM) 740' })).toEqual({ ...good, gpu: 'Adreno (TM) 740' });
  });

  it('lists every payload key once', () => {
    expect(new Set(PERF_READING_KEYS).size).toBe(PERF_READING_KEYS.length);
    for (const k of Object.keys(good)) expect(PERF_READING_KEYS).toContain(k);
  });

  it('refuses non-objects, arrays and a wrong version', () => {
    for (const raw of [null, undefined, 1, 'x', [], [good], true]) expect(cleanPerfReading(raw)).toBeNull();
    expect(cleanPerfReading({ ...good, v: 2 })).toBeNull();
    expect(cleanPerfReading({ ...good, v: '1' })).toBeNull();
  });

  it('refuses a reading with any field missing', () => {
    for (const k of Object.keys(good)) {
      const r: Record<string, unknown> = { ...good };
      delete r[k];
      expect(cleanPerfReading(r), k).toBeNull();
    }
  });

  it('drops unknown keys (never echoed)', () => {
    const r = cleanPerfReading({ ...good, profileId: 'p_123', ua: 'Mozilla/5.0', ip: '1.2.3.4', nested: { a: { b: 1 } } });
    expect(r).toEqual(good);
    expect(Object.keys(r!).sort()).toEqual(Object.keys(good).sort());
  });

  it('refuses wrong types, NaN and Infinity', () => {
    const cases: [keyof PerfReadingPayload, unknown][] = [
      ['fps', '57'], ['fps', NaN], ['fps', Infinity], ['p95Ms', -Infinity], ['calls', null], ['triangles', {}],
      ['tier', 'ultra'], ['tierReason', 'whim'], ['quality', 'max'], ['device', 'tablet'], ['browser', 'netscape'],
      ['webgl', 3], ['webgl', '2'], ['msaa', 1], ['msaa', 'true'], ['shadowMap', true], ['dpr', NaN], ['gpu', 42], ['gpu', ['a']],
    ];
    for (const [k, v] of cases) expect(cleanPerfReading({ ...good, [k]: v }), `${k}=${String(v)}`).toBeNull();
  });

  it('clamps numbers to sane ranges and rounds counts and screen sizes', () => {
    const r = cleanPerfReading({ ...good, fps: 5000, p50Ms: -3, p95Ms: 1e9, frames: 3.6, calls: -1, triangles: 1e12, dpr: 50, deviceDpr: 0, canvasW: 99999, canvasH: 12.4, viewW: 414, viewH: 99999, browserMajor: 12345, shadowMap: 1e6 })!;
    expect(r.fps).toBe(1000);
    expect(r.p50Ms).toBe(0);
    expect(r.p95Ms).toBe(10000);
    expect(r.frames).toBe(4);
    expect(r.calls).toBe(0);
    expect(r.triangles).toBe(1e9);
    expect(r.dpr).toBe(8);
    expect(r.deviceDpr).toBe(0.1);
    expect(r.canvasW).toBe(16384);
    expect(r.canvasH).toBe(12);
    expect(r.viewW).toBe(410);
    expect(r.viewH).toBe(10000);
    expect(r.browserMajor).toBe(999);
    expect(r.shadowMap).toBe(16384);
  });

  it('cleans the chip name: control characters out, capped, empty dropped', () => {
    expect(cleanPerfReading({ ...good, gpu: 'Mali\u0000-G710\n​ MC10\u0007' })!.gpu).toBe('Mali -G710 MC10');
    const long = cleanPerfReading({ ...good, gpu: 'x'.repeat(10_000) })!;
    expect(long.gpu!.length).toBe(PERF_GPU_MAX);
    expect('gpu' in cleanPerfReading({ ...good, gpu: '\u0001\u0002  ' })!).toBe(false);
    expect(cleanGpuName('  ANGLE (Google,   Vulkan) ')).toBe('ANGLE (Google, Vulkan)');
  });
});

describe('Brief RA: precip (what was falling while the frames were measured)', () => {
  it('accepts none / snow / rain and lists the key once', () => {
    for (const precip of ['none', 'snow', 'rain'] as const) expect(cleanPerfReading({ ...good, precip })).toEqual({ ...good, precip });
    expect(PERF_READING_KEYS).toContain('precip');
    expect(PERF_READING_KEYS.filter((k) => k === 'precip')).toHaveLength(1);
  });

  it('is optional: a reading without it is unchanged', () => {
    expect(cleanPerfReading(good)).toEqual(good);
    expect('precip' in cleanPerfReading(good)!).toBe(false);
  });

  it('unknown values are dropped (never refused, never echoed)', () => {
    for (const precip of ['hail', 'RAIN', 'snow ', '', 1, true, null, ['rain'], { kind: 'rain' }, 'rain'.repeat(500)]) {
      const r = cleanPerfReading({ ...good, precip });
      expect(r, JSON.stringify(precip)).toEqual(good);
      expect('precip' in r!).toBe(false);
    }
  });

  it('still strips everything not on the allow-list, next to precip and the chip name', () => {
    const r = cleanPerfReading({ ...good, precip: 'rain', gpu: 'Adreno (TM) 740', profileId: 'p_1', sessionId: 's_1', name: 'Ann', ip: '10.0.0.1', ua: 'Mozilla/5.0', at: Date.now(), weather: { kind: 'rain' }, place: 'town_square' });
    expect(r).toEqual({ ...good, precip: 'rain', gpu: 'Adreno (TM) 740' });
    for (const k of Object.keys(r!)) expect(PERF_READING_KEYS as readonly string[]).toContain(k);
  });
});
