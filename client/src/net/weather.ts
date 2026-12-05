/**
 * Cycle 08w (Brief WS): the world's season, winter-lights period, weather and snow cover on the client.
 * The server decides everything (server/src/weather) and sends S2C.weather after the welcome and on every
 * change; this module only keeps the last payload and turns it into what to draw this frame. No C2S.
 *
 * Dev builds only: `?snowCover=0..1` and `?festive=0|1` override what is drawn (never sent anywhere; the
 * existing `?weather=` override lives in client/src/world/env.ts and wins there). Production screenshots
 * use the server switches (WEATHER_FORCE, WEATHER_FORCE_COVER, FESTIVE_FORCE, the admin override).
 *
 * Read-only `snapshot().weather` for tests.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import {
  CONFIG,
  S2C,
  clamp,
  seasonalGate,
  type SeasonalGate,
  type Season,
  type SeasonPhase,
  type WeatherKind,
  type WeatherPayload,
  type WeatherSample,
} from '@elsewhere/shared';
import { serverNow } from '../state/gameStore.js';
import { net } from './connection.js';
import { registerDebugSection } from './debug.js';

export interface WeatherStoreState {
  /** The last S2C.weather (null until the first arrives; reset on a fresh join). */
  payload: WeatherPayload | null;
  /** performance.now() when it arrived. */
  receivedAt: number;
  set(p: WeatherPayload | null): void;
}

const nowPerf = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** S2C.weather messages received since the last fresh join (tests: the first one is the forced payload). */
let received = 0;

export const useWeatherStore: UseBoundStore<StoreApi<WeatherStoreState>> = create<WeatherStoreState>((set) => ({
  payload: null,
  receivedAt: 0,
  set: (p) => set({ payload: p, receivedAt: p ? nowPerf() : 0 }),
}));

/** Dev-only overrides of what is drawn (null = follow the server). */
export const weatherDevOverrides: { snowCover: number | null; festive: boolean | null } = { snowCover: null, festive: null };

function parseDevOverrides(): void {
  if (!import.meta.env?.DEV || typeof window === 'undefined') return;
  const q = new URLSearchParams(window.location.search);
  const c = q.get('snowCover');
  if (c !== null && c !== '' && Number.isFinite(Number(c))) weatherDevOverrides.snowCover = clamp(Number(c), 0, 1);
  const f = q.get('festive');
  if (f !== null) weatherDevOverrides.festive = f === '1' || f === 'true' || f === 'on';
}
parseDevOverrides();

/** What to draw this frame (non-React; reuses one object; dev overrides applied). */
export interface RenderedWeather {
  known: boolean; // a payload arrived (false: everything off, as today)
  season: Season; // 'winter' until known (only used for tinting; nothing seasonal is drawn until known)
  festive: boolean; // false until known
  kind: WeatherKind; // the current kind
  intensity: number; // current kind at full
  /** 0..1 progress of the fade from payload.from (by serverNow() − since over rampMs). */
  mix: number;
  /** 0..1 snow falling now, fade included: snow intensity blended from→to. */
  snowfall: number;
  /** 0..1 overcast-ness now (overcast or snow dims the sky), fade included. */
  overcast: number;
  /** 0..1 snow on the ground (eased towards the payload over ~30 s). */
  snowCover: number;
  particlesOnPhones: boolean;
  /**
   * Brief TW: the land's season phase from the server (null before a payload, or when the server sends none:
   * the land is drawn in its summer look, as before) and the 0..1 progress inside it.
   */
  phase: SeasonPhase | null;
  phaseProgress: number;
  /** Brief RA: 0..1 rain falling now, fade included: rain intensity blended from→to. */
  rainfall: number;
  /** Brief RA: 0..1 wet ground (the payload's; weatherNow() eases it over ~30 s). */
  wetness: number;
  /** Brief RA: the server lets phones draw rain streaks (RAIN_PHONE_PARTICLES; absent = true, as the brief's gate). */
  rainParticlesOnPhones: boolean;
}

function blankRendered(): RenderedWeather {
  return { known: false, season: 'winter', festive: false, kind: 'clear', intensity: 0, mix: 1, snowfall: 0, overcast: 0, snowCover: 0, particlesOnPhones: false, phase: null, phaseProgress: 0, rainfall: 0, wetness: 0, rainParticlesOnPhones: false };
}

const snowOf = (s: WeatherSample): number => (s.kind === 'snow' ? clamp(s.intensity, 0, 1) : 0);
const rainOf = (s: WeatherSample): number => (s.kind === 'rain' ? clamp(s.intensity, 0, 1) : 0);
/** Overcast, snow and rain all dim the sky by their intensity. */
const overcastOf = (s: WeatherSample): number => (s.kind === 'clear' ? 0 : clamp(s.intensity, 0, 1));

/** Pure core of weatherNow (unit tested): no store, no clock. */
export function renderWeather(p: WeatherPayload | null, serverNowMs: number, out: RenderedWeather = blankRendered()): RenderedWeather {
  if (!p) {
    Object.assign(out, blankRendered());
    return out;
  }
  const mix = p.rampMs > 0 ? clamp((serverNowMs - p.since) / p.rampMs, 0, 1) : 1;
  const to: WeatherSample = { kind: p.kind, intensity: p.intensity };
  out.known = true;
  out.season = p.season;
  out.festive = p.festive;
  out.kind = p.kind;
  out.intensity = clamp(p.intensity, 0, 1);
  out.mix = mix;
  out.snowfall = snowOf(p.from) + (snowOf(to) - snowOf(p.from)) * mix;
  out.overcast = overcastOf(p.from) + (overcastOf(to) - overcastOf(p.from)) * mix;
  out.snowCover = clamp(p.snowCover, 0, 1);
  out.particlesOnPhones = p.particlesOnPhones;
  out.phase = p.phase ?? null;
  out.phaseProgress = typeof p.phaseProgress === 'number' ? clamp(p.phaseProgress, 0, 1) : 0;
  out.rainfall = rainOf(p.from) + (rainOf(to) - rainOf(p.from)) * mix;
  out.wetness = typeof p.wetness === 'number' ? clamp(p.wetness, 0, 1) : 0;
  out.rainParticlesOnPhones = p.rainParticlesOnPhones !== false;
  return out;
}

/** Snow on the ground moves towards the payload at most this fast (full range in ~30 s). */
const COVER_EASE_PER_MS = 1 / 30_000;
const rendered = blankRendered();
let easedCover: number | null = null;
let easedAt = 0;
/** Brief RA: wet ground eases like the cover (full range in ~30 s; the ground paints it on a 0.05 grid). */
let easedWet: number | null = null;

/** What to draw this frame (non-React; reuses one object; dev overrides applied). */
export function weatherNow(): RenderedWeather {
  const s = useWeatherStore.getState();
  renderWeather(s.payload, serverNow(), rendered);
  const t = nowPerf();
  const target = weatherDevOverrides.snowCover ?? rendered.snowCover;
  if (easedCover === null || (!rendered.known && weatherDevOverrides.snowCover === null)) easedCover = target;
  else {
    const step = Math.max(0, t - easedAt) * COVER_EASE_PER_MS;
    easedCover = easedCover < target ? Math.min(target, easedCover + step) : Math.max(target, easedCover - step);
  }
  if (easedWet === null || !rendered.known) easedWet = rendered.wetness;
  else {
    const step = Math.max(0, t - easedAt) * COVER_EASE_PER_MS;
    easedWet = easedWet < rendered.wetness ? Math.min(rendered.wetness, easedWet + step) : Math.max(rendered.wetness, easedWet - step);
  }
  easedAt = t;
  rendered.snowCover = easedCover;
  rendered.wetness = easedWet;
  if (weatherDevOverrides.festive !== null) rendered.festive = weatherDevOverrides.festive;
  return rendered;
}

/**
 * Brief TW: the server's season phase now (non-React; reuses one object; null phase = no payload yet or
 * none sent). Nature.tsx and Terrain.tsx compare its quantised step once per frame and recompute only when
 * it changes.
 */
const phaseNow: { phase: SeasonPhase | null; progress: number } = { phase: null, progress: 0 };
export function seasonPhaseNow(): { readonly phase: SeasonPhase | null; readonly progress: number } {
  const p = useWeatherStore.getState().payload;
  phaseNow.phase = p?.phase ?? null;
  phaseNow.progress = typeof p?.phaseProgress === 'number' ? clamp(p.phaseProgress, 0, 1) : 0;
  return phaseNow;
}

/** The selectors behind the hooks below (pure; exported for tests). */
export const weatherSelectors = {
  season: (s: WeatherStoreState): Season => s.payload?.season ?? 'winter',
  /** Dev builds: `?festive=` wins (what is drawn), production follows the server. */
  festive: (s: WeatherStoreState): boolean => weatherDevOverrides.festive ?? s.payload?.festive ?? false,
  kind: (s: WeatherStoreState): WeatherKind => s.payload?.kind ?? 'clear',
  /** Server truth only (a rule, not a look): no dev override. */
  snowOnGround: (s: WeatherStoreState): boolean => (s.payload ? s.payload.snowCover >= CONFIG.weather.snowmanMinCover : false),
};

// React selectors (re-render only when the value changes):
export function useSeason(): Season {
  return useWeatherStore(weatherSelectors.season);
}
export function useFestive(): boolean {
  return useWeatherStore(weatherSelectors.festive);
}
export function useWeatherKind(): WeatherKind {
  return useWeatherStore(weatherSelectors.kind);
}
/** BL palette: payload.snowCover ≥ CONFIG.weather.snowmanMinCover. */
export function useSnowOnGround(): boolean {
  return useWeatherStore(weatherSelectors.snowOnGround);
}
/** BL ghost preview: seasonalGate(payload) or undefined before the first payload (= not enforced). */
export function clientSeasonalGate(): SeasonalGate | undefined {
  const p = useWeatherStore.getState().payload;
  return p ? seasonalGate(p.snowCover, p.festive) : undefined;
}

/**
 * The HUD's weather words (Hud.tsx `hud-weather`) for what the server says is falling now. Before the first
 * payload, and with the weather switched off on the server (WEATHER_ENABLED=0 sends `clear`): "Clear".
 */
export function weatherLabel(kind: WeatherKind, intensity: number): string {
  switch (kind) {
    case 'snow':
      return intensity < 0.4 ? 'Light snow' : intensity >= 0.75 ? 'Heavy snow' : 'Snow';
    case 'overcast':
      return 'Overcast';
    case 'rain':
      return intensity < 0.4 ? 'Light rain' : intensity >= 0.75 ? 'Heavy rain' : 'Rain';
    default:
      return 'Clear';
  }
}
/** React: the HUD's weather words (re-renders only when they change). */
export function useWeatherLabel(): string {
  return useWeatherStore((s) => weatherLabel(s.payload?.kind ?? 'clear', s.payload?.intensity ?? 0));
}

net.on(S2C.weather, (p) => {
  received++;
  useWeatherStore.getState().set(p);
});
net.onLifecycle((e) => {
  if (e === 'joined') {
    received = 0;
    easedCover = null;
    easedWet = null;
    useWeatherStore.getState().set(null);
  }
});

registerDebugSection('weather', () => {
  const s = useWeatherStore.getState();
  return { payload: s.payload, rendered: renderWeather(s.payload, serverNow()), received, receivedAt: s.receivedAt, devOverrides: { ...weatherDevOverrides } };
});
