/**
 * Cycle 08w (Brief WS): the client weather store (client/src/net/weather.ts) — the fade maths of
 * renderWeather, clock skew through serverNow, the defaults before a payload, the selectors and the
 * S2C.weather / fresh-join wiring.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONFIG, S2C, type WeatherPayload } from '@elsewhere/shared';
import { net } from '../src/net/connection.js';
import { useGameStore } from '../src/state/gameStore.js';
import {
  clientSeasonalGate,
  renderWeather,
  useFestive,
  usePhase,
  useSeason,
  useSnowOnGround,
  useWeatherKind,
  useWeatherStore,
  weatherNow,
  weatherLabel,
  weatherSelectors,
  useWeatherLabel,
} from '../src/net/weather.js';

const T0 = Date.UTC(2026, 11, 1, 12, 0, 0);
const RAMP = CONFIG.weather.rampMs;

function payload(patch: Partial<WeatherPayload> = {}): WeatherPayload {
  return {
    season: 'winter',
    festive: true,
    kind: 'snow',
    intensity: 0.8,
    from: { kind: 'clear', intensity: 0 },
    since: T0,
    rampMs: RAMP,
    snowCover: 0.5,
    nextChangeAt: T0 + 30 * 60_000,
    forced: false,
    particlesOnPhones: true,
    ...patch,
  };
}

function emit(p: WeatherPayload): void {
  (net as unknown as { events: { emit(t: string, p: unknown): void } }).events.emit(S2C.weather, p);
}

afterEach(() => {
  useWeatherStore.getState().set(null);
  useGameStore.setState((s) => ({ clock: { ...s.clock, offsetMs: 0 } }));
});

describe('renderWeather', () => {
  it('before a payload: known false, everything off', () => {
    const r = renderWeather(null, T0);
    expect(r).toEqual({
      known: false,
      season: 'winter',
      festive: false,
      kind: 'clear',
      intensity: 0,
      mix: 1,
      snowfall: 0,
      overcast: 0,
      snowCover: 0,
      particlesOnPhones: false,
      // Cycle 09 (SW-0, 4.1.3): blankRendered() sets the four new members to null, 0, 0, 0.
      phase: null,
      phaseProgress: 0,
      rainfall: 0,
      wetness: 0,
    });
  });

  it('fades from `from` to the current state over rampMs (0 → 1, clamped)', () => {
    const p = payload();
    expect(renderWeather(p, T0 - 5_000).mix).toBe(0);
    const start = renderWeather(p, T0);
    expect(start.mix).toBe(0);
    expect(start.snowfall).toBe(0);
    expect(start.overcast).toBe(0);
    const half = renderWeather(p, T0 + RAMP / 2);
    expect(half.mix).toBeCloseTo(0.5, 9);
    expect(half.snowfall).toBeCloseTo(0.4, 9);
    expect(half.overcast).toBeCloseTo(0.4, 9);
    const end = renderWeather(p, T0 + RAMP);
    expect(end.mix).toBe(1);
    expect(end.snowfall).toBeCloseTo(0.8, 9);
    expect(renderWeather(p, T0 + 10 * RAMP).mix).toBe(1);
    expect(end.known).toBe(true);
    expect(end.kind).toBe('snow');
    expect(end.intensity).toBe(0.8);
    expect(end.festive).toBe(true);
    expect(end.snowCover).toBe(0.5);
    expect(end.particlesOnPhones).toBe(true);
  });

  it('snow stopping fades snowfall out while the sky stays overcast', () => {
    const p = payload({ kind: 'overcast', intensity: 0.5, from: { kind: 'snow', intensity: 1 } });
    const q = renderWeather(p, T0 + RAMP / 4);
    expect(q.snowfall).toBeCloseTo(0.75, 9);
    expect(q.overcast).toBeCloseTo(0.875, 9);
    const done = renderWeather(p, T0 + RAMP);
    expect(done.snowfall).toBe(0);
    expect(done.overcast).toBeCloseTo(0.5, 9);
  });

  it('rampMs 0 means no fade; the first send (from = current) shows the state at once', () => {
    expect(renderWeather(payload({ rampMs: 0 }), T0).mix).toBe(1);
    const first = renderWeather(payload({ from: { kind: 'snow', intensity: 0.8 } }), T0);
    expect(first.snowfall).toBeCloseTo(0.8, 9);
  });

  it('reuses the out object and resets it for a null payload', () => {
    const out = renderWeather(payload(), T0 + RAMP);
    expect(renderWeather(payload({ kind: 'clear', intensity: 0, from: { kind: 'clear', intensity: 0 } }), T0, out)).toBe(out);
    expect(out.snowfall).toBe(0);
    renderWeather(null, T0, out);
    expect(out.known).toBe(false);
    expect(out.festive).toBe(false);
  });
});

describe('weatherNow and the store', () => {
  it('uses the server clock (offset) for the fade', () => {
    // This client's clock runs 60 s behind the server: serverNow() = Date.now() + 60 s.
    const offsetMs = 60_000;
    useGameStore.setState((s) => ({ clock: { ...s.clock, offsetMs } }));
    useWeatherStore.getState().set(payload({ since: Date.now() + offsetMs - RAMP / 2 }));
    const r = weatherNow();
    expect(r.mix).toBeGreaterThan(0.45);
    expect(r.mix).toBeLessThan(0.55);
    // Without the offset the same payload has not started yet (its `since` is 15 s in this clock's future).
    useGameStore.setState((s) => ({ clock: { ...s.clock, offsetMs: 0 } }));
    expect(weatherNow().mix).toBe(0);
  });

  it('weatherNow before a payload is all off and reuses one object', () => {
    const a = weatherNow();
    expect(a.known).toBe(false);
    expect(a.snowfall).toBe(0);
    expect(a.snowCover).toBe(0);
    expect(weatherNow()).toBe(a);
  });

  it('S2C.weather sets the payload; a fresh join resets it', () => {
    const p = payload({ forced: true });
    emit(p);
    expect(useWeatherStore.getState().payload).toEqual(p);
    expect(useWeatherStore.getState().receivedAt).toBeGreaterThan(0);
    (net as unknown as { emitLifecycle(e: string): void }).emitLifecycle('joined');
    expect(useWeatherStore.getState().payload).toBeNull();
  });

  it('clientSeasonalGate: undefined before a payload, then the gate of the payload', () => {
    expect(clientSeasonalGate()).toBeUndefined();
    useWeatherStore.getState().set(payload({ snowCover: 0.3, festive: false }));
    expect(clientSeasonalGate()).toEqual({ festive: false, snowOnGround: true, snowGone: false });
    useWeatherStore.getState().set(payload({ snowCover: 0.05, festive: true }));
    expect(clientSeasonalGate()).toEqual({ festive: true, snowOnGround: false, snowGone: true });
  });
});

describe('selectors', () => {
  const read = () => {
    const st = useWeatherStore.getState();
    return { season: weatherSelectors.season(st), festive: weatherSelectors.festive(st), kind: weatherSelectors.kind(st), snow: weatherSelectors.snowOnGround(st) };
  };

  it('defaults before a payload (also through the hooks)', () => {
    expect(read()).toEqual({ season: 'winter', festive: false, kind: 'clear', snow: false });
    let hooked: Record<string, unknown> = {};
    function Probe(): null {
      hooked = { season: useSeason(), festive: useFestive(), kind: useWeatherKind(), snow: useSnowOnGround() };
      return null;
    }
    renderToStaticMarkup(createElement(Probe));
    expect(hooked).toEqual({ season: 'winter', festive: false, kind: 'clear', snow: false });
  });

  it('follow the payload', () => {
    useWeatherStore.getState().set(payload({ season: 'spring', festive: false, kind: 'overcast', snowCover: 0 }));
    expect(read()).toEqual({ season: 'spring', festive: false, kind: 'overcast', snow: false });
    useWeatherStore.getState().set(payload({ snowCover: CONFIG.weather.snowmanMinCover }));
    expect(read()).toEqual({ season: 'winter', festive: true, kind: 'snow', snow: true });
    useWeatherStore.getState().set(payload({ snowCover: CONFIG.weather.snowmanMinCover - 0.01 }));
    expect(read().snow).toBe(false);
  });
});

describe('HUD weather label', () => {
  it('names the server weather; Clear before a payload and when the server sends clear (weather off)', () => {
    expect(weatherLabel('clear', 0)).toBe('Clear');
    expect(weatherLabel('overcast', 0.5)).toBe('Overcast');
    expect(weatherLabel('snow', 0.25)).toBe('Light snow');
    expect(weatherLabel('snow', 0.6)).toBe('Snow');
    expect(weatherLabel('snow', 1)).toBe('Heavy snow');
    let label = '';
    function Probe(): null {
      label = useWeatherLabel();
      return null;
    }
    renderToStaticMarkup(createElement(Probe));
    expect(label).toBe('Clear');
    // The hook reads the store through the same function (the SSR probe only sees the initial state).
    useWeatherStore.getState().set(payload({ kind: 'snow', intensity: 0.8 }));
    const p = useWeatherStore.getState().payload!;
    expect(weatherLabel(p.kind, p.intensity)).toBe('Heavy snow');
  });
});

// ---------------------------------------------------------------------------
// Cycle 09 (interface commit SW-0, 4.1.3): phase, phaseProgress, rainfall, wetness
// ---------------------------------------------------------------------------

describe('SW-0: the season phase and the rain fields', () => {
  it('a payload without the new fields (an old server) leaves them off', () => {
    const r = renderWeather(payload(), T0 + RAMP);
    expect(r.phase).toBeNull();
    expect(r.phaseProgress).toBe(0);
    expect(r.rainfall).toBe(0);
    expect(r.wetness).toBe(0);
  });

  it('copies the phase, clamps the progress and the wetness', () => {
    const r = renderWeather(payload({ phase: 'early_spring', phaseProgress: 0.4375, wetness: 0.25 }), T0 + RAMP);
    expect(r.phase).toBe('early_spring');
    expect(r.phaseProgress).toBe(0.4375);
    expect(r.wetness).toBe(0.25);
    expect(renderWeather(payload({ phase: 'autumn', phaseProgress: 7, wetness: 3 }), T0).phaseProgress).toBe(1);
    expect(renderWeather(payload({ phase: 'autumn', phaseProgress: -1, wetness: -3 }), T0).wetness).toBe(0);
    expect(renderWeather(payload({ phase: 'autumn', phaseProgress: -1 }), T0).phaseProgress).toBe(0);
    // A null payload resets them (the out object is reused).
    const out = renderWeather(payload({ phase: 'summer', phaseProgress: 0.5, wetness: 1 }), T0);
    renderWeather(null, T0, out);
    expect([out.phase, out.phaseProgress, out.rainfall, out.wetness]).toEqual([null, 0, 0, 0]);
  });

  it('rainfall fades exactly as snowfall, for kind rain', () => {
    const p = payload({ kind: 'rain', intensity: 0.8, from: { kind: 'clear', intensity: 0 } });
    expect(renderWeather(p, T0).rainfall).toBe(0);
    const half = renderWeather(p, T0 + RAMP / 2);
    expect(half.rainfall).toBeCloseTo(0.4, 9);
    expect(half.snowfall).toBe(0);
    expect(renderWeather(p, T0 + RAMP).rainfall).toBeCloseTo(0.8, 9);
    const stop = payload({ kind: 'overcast', intensity: 0.5, from: { kind: 'rain', intensity: 1 } });
    expect(renderWeather(stop, T0 + RAMP / 4).rainfall).toBeCloseTo(0.75, 9);
    expect(renderWeather(stop, T0 + RAMP).rainfall).toBe(0);
    // Snow never counts as rain.
    expect(renderWeather(payload(), T0 + RAMP).rainfall).toBe(0);
  });

  it('weatherNow eases the wetness at most 1/60 000 per ms; snowCover easing is unchanged', () => {
    let t = 1_000;
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => t);
    try {
      (net as unknown as { emitLifecycle(e: string): void }).emitLifecycle('joined');
      useWeatherStore.getState().set(payload({ wetness: 0, snowCover: 0 }));
      expect(weatherNow().wetness).toBe(0);
      useWeatherStore.getState().set(payload({ wetness: 1, snowCover: 1 }));
      t += 30_000;
      const r = weatherNow();
      expect(r.wetness).toBeCloseTo(0.5, 9);
      expect(r.snowCover).toBeCloseTo(1, 9); // ~30 s for the cover's full range
      t += 30_000;
      expect(weatherNow().wetness).toBeCloseTo(1, 9);
      t += 60_000;
      expect(weatherNow().wetness).toBe(1);
      useWeatherStore.getState().set(payload({ wetness: 0.2, snowCover: 1 }));
      t += 6_000;
      expect(weatherNow().wetness).toBeCloseTo(0.9, 9);
      // A fresh join snaps to the next payload.
      (net as unknown as { emitLifecycle(e: string): void }).emitLifecycle('joined');
      useWeatherStore.getState().set(payload({ wetness: 0 }));
      t += 16;
      expect(weatherNow().wetness).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });

  it('usePhase / weatherSelectors.phase: null before a payload or without a phase, then the phase', () => {
    let hooked: unknown = 'unset';
    function Probe(): null {
      hooked = usePhase();
      return null;
    }
    renderToStaticMarkup(createElement(Probe));
    expect(hooked).toBeNull();
    expect(weatherSelectors.phase(useWeatherStore.getState())).toBeNull();
    useWeatherStore.getState().set(payload());
    expect(weatherSelectors.phase(useWeatherStore.getState())).toBeNull();
    useWeatherStore.getState().set(payload({ phase: 'late_winter', phaseProgress: 0.5 }));
    expect(weatherSelectors.phase(useWeatherStore.getState())).toBe('late_winter');
  });
});
