/**
 * World environment state: time of day (from the synchronized shared clock),
 * weather, quality profile and dev overrides. Computed once per frame by
 * <EnvironmentController/> and read (never via React state) by every world
 * system through the mutable `env` object and the shared shader `uniforms`.
 */
import { Color, Vector3 } from 'three';
import { daylight, lightsShouldBeOn, phaseForHours, sunAngles, type DayPhase, type SeasonPhase } from '@elsewhere/shared';
import type { GraphicsQuality } from '../state/settingsStore.js';
import { weatherNow, type RenderedWeather } from '../net/weather.js';
import { NO_LIGHT, noteSeasonLight, seasonLight, type SeasonLight } from './seasonLook.js';

// ---------------------------------------------------------------------------
// Weather seam
// ---------------------------------------------------------------------------

/**
 * Weather the renderer understands: `clear`, the fog variants, `overcast` and `snow` (cycle 08w, Brief SN:
 * the server's weather, client/src/net/weather.ts, drives it; the dev `?weather=` override still wins).
 * `rain` is typed only (the server never sends it while rain is not built).
 */
export type WeatherKind = 'clear' | 'haze' | 'fog' | 'overcast' | 'rain' | 'snow';
export interface WeatherState {
  kind: WeatherKind;
  /** 0..1 strength. */
  intensity: number;
}
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

// ---------------------------------------------------------------------------
// Quality profile
// ---------------------------------------------------------------------------

export interface QualityProfile {
  level: GraphicsQuality;
  shadows: boolean;
  shadowMapSize: number;
  /** Max simultaneous (non-shadow) point lights for lamps at night. */
  pointLights: number;
  terrainResolution: number;
  /** Multiplier on particle/decoration counts. */
  density: number;
  pixelRatioCap: number;
  /** Screen-space vignette / grade overlay. */
  post: boolean;
  waterDetail: boolean;
}

export const QUALITY: Record<GraphicsQuality, QualityProfile> = {
  low: { level: 'low', shadows: false, shadowMapSize: 512, pointLights: 0, terrainResolution: 1.2, density: 0.3, pixelRatioCap: 1, post: false, waterDetail: false },
  medium: { level: 'medium', shadows: true, shadowMapSize: 1024, pointLights: 3, terrainResolution: 0.8, density: 0.6, pixelRatioCap: 1.5, post: true, waterDetail: true },
  high: { level: 'high', shadows: true, shadowMapSize: 2048, pointLights: 6, terrainResolution: 0.6, density: 1, pixelRatioCap: 2, post: true, waterDetail: true },
};

// ---------------------------------------------------------------------------
// Dev overrides (never affect the server; dev builds only)
// ---------------------------------------------------------------------------

export interface DevOverrides {
  /** Fixed time of day 0..1 (0 = midnight). */
  time: number | null;
  fountainStage: number | null;
  portalAwake: boolean | null;
  runesLit: boolean | null;
  doorsOpen: boolean | null;
  /** Camera focus + zoom: "x,z,zoom". */
  cam: { x: number; z: number; zoom: number; yaw?: number } | null;
  weather: WeatherState | null;
  quality: GraphicsQuality | null;
  /** Force a walk-in building's cutaway open (its id) — screenshots; null = follow the focus. */
  inside: string | null;
}

export const devOverrides: DevOverrides = {
  time: null,
  fountainStage: null,
  portalAwake: null,
  runesLit: null,
  doorsOpen: null,
  cam: null,
  weather: null,
  quality: null,
  inside: null,
};

const LOCATION_CAMS: Record<string, { x: number; z: number; zoom: number }> = {
  island: { x: -4, z: -9, zoom: 6.6 },
  town_square: { x: 0, z: 2, zoom: 34 },
  cafe: { x: 19, z: -9, zoom: 40 },
  general_store: { x: -19.5, z: -7, zoom: 40 },
  residential: { x: -36, z: 17, zoom: 22 },
  town_hall: { x: 2, z: -25, zoom: 30 },
  workshop: { x: 31, z: 12.5, zoom: 40 },
  woods: { x: -31, z: -34, zoom: 22 },
  the_unknown: { x: -10, z: -60, zoom: 34 },
  waterfront: { x: 11, z: 48, zoom: 24 },
};
export const DEV_CAMERA_PRESETS = LOCATION_CAMS;

function parseOverrides(): void {
  if (!import.meta.env.DEV || typeof window === 'undefined') return;
  const q = new URLSearchParams(window.location.search);
  const num = (k: string): number | null => {
    const v = q.get(k);
    if (v === null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const bool = (k: string): boolean | null => {
    const v = q.get(k);
    if (v === null) return null;
    return v === '1' || v === 'true' || v === 'on';
  };
  const t = num('time');
  if (t !== null) devOverrides.time = ((t % 1) + 1) % 1;
  devOverrides.fountainStage = num('fountain');
  devOverrides.portalAwake = bool('portal');
  devOverrides.runesLit = bool('runes');
  devOverrides.doorsOpen = bool('doors');
  const cam = q.get('cam');
  if (cam) {
    if (LOCATION_CAMS[cam]) devOverrides.cam = { ...LOCATION_CAMS[cam]! };
    const cy = num('camYaw');
    if (devOverrides.cam && cy !== null) devOverrides.cam.yaw = cy;
    else {
      const [x, z, zoom, yaw] = cam.split(',').map(Number);
      if (Number.isFinite(x) && Number.isFinite(z)) devOverrides.cam = { x: x!, z: z!, zoom: Number.isFinite(zoom) ? zoom! : 30, yaw: Number.isFinite(yaw) ? yaw : undefined };
    }
  }
  const w = q.get('weather');
  if (w && ['clear', 'haze', 'fog', 'overcast', 'rain', 'snow'].includes(w)) devOverrides.weather = { kind: w as WeatherKind, intensity: num('weatherIntensity') ?? 1 };
  const inside = q.get('inside');
  if (inside) devOverrides.inside = inside;
  const ql = q.get('quality');
  if (ql === 'low' || ql === 'medium' || ql === 'high') devOverrides.quality = ql;
}
parseOverrides();

// ---------------------------------------------------------------------------
// Palette keyframes over the day (hours)
// ---------------------------------------------------------------------------

interface Key {
  h: number;
  sun: string;
  sunI: number;
  moonI: number;
  hemiSky: string;
  hemiGround: string;
  hemiI: number;
  bgTop: string;
  bgBottom: string;
  fog: string;
  waterShallow: string;
  waterDeep: string;
  /** Warm lamp glow multiplier 0..1 (windows/lamps). */
  glow: number;
}

const NIGHT: Omit<Key, 'h'> = {
  sun: '#9db2e8', sunI: 0, moonI: 0.75, hemiSky: '#5a6aa8', hemiGround: '#2a2a40', hemiI: 1.05,
  bgTop: '#0f1630', bgBottom: '#2b3463', fog: '#222a4e', waterShallow: '#2f5470', waterDeep: '#13223f', glow: 1,
};

const KEYS: Key[] = [
  { h: 0, ...NIGHT },
  { h: 4.6, ...NIGHT, hemiSky: '#5c64a0', bgBottom: '#3a3c6e', fog: '#2c3058' },
  { h: 5.6, sun: '#ff9f7a', sunI: 0, moonI: 0.35, hemiSky: '#8d84b0', hemiGround: '#3c3440', hemiI: 0.95, bgTop: '#4a5590', bgBottom: '#e3a59a', fog: '#8a7b9a', waterShallow: '#5c7a96', waterDeep: '#263a5c', glow: 0.8 },
  { h: 6.6, sun: '#ffc39a', sunI: 1.8, moonI: 0, hemiSky: '#dcd0e2', hemiGround: '#7a7066', hemiI: 1.05, bgTop: '#a9bde0', bgBottom: '#f6d2b8', fog: '#ead4ca', waterShallow: '#8eacaa', waterDeep: '#425f76', glow: 0.25 },
  { h: 8.5, sun: '#fff0dc', sunI: 2.7, moonI: 0, hemiSky: '#d8e8f2', hemiGround: '#8c8a6c', hemiI: 1.05, bgTop: '#bcd8ec', bgBottom: '#f3eedf', fog: '#e4ece9', waterShallow: '#8fb2aa', waterDeep: '#41657a', glow: 0 },
  { h: 12, sun: '#fff5e6', sunI: 2.9, moonI: 0, hemiSky: '#d9e8f2', hemiGround: '#8f8a6a', hemiI: 1.0, bgTop: '#b4d3ea', bgBottom: '#eef2e8', fog: '#e3ecee', waterShallow: '#90b6ad', waterDeep: '#3f667c', glow: 0 },
  { h: 15.5, sun: '#ffecd2', sunI: 2.8, moonI: 0, hemiSky: '#dfe4ea', hemiGround: '#8f8466', hemiI: 0.95, bgTop: '#bcd3e6', bgBottom: '#f3ead8', fog: '#e8e6de', waterShallow: '#8fb2a9', waterDeep: '#416479', glow: 0 },
  { h: 17.4, sun: '#ffc27c', sunI: 2.8, moonI: 0, hemiSky: '#f2d6bc', hemiGround: '#8a7458', hemiI: 1.0, bgTop: '#e8c4a8', bgBottom: '#f8d29a', fog: '#f2cfa6', waterShallow: '#a2b2a0', waterDeep: '#4a6274', glow: 0.1 },
  { h: 18.6, sun: '#ff9a5e', sunI: 1.9, moonI: 0, hemiSky: '#dca8a8', hemiGround: '#63505a', hemiI: 0.95, bgTop: '#9c8fb8', bgBottom: '#f2a27e', fog: '#d9a092', waterShallow: '#8e96a0', waterDeep: '#3d4a66', glow: 0.45 },
  { h: 19.6, sun: '#ff8a6a', sunI: 0.15, moonI: 0.25, hemiSky: '#a08cc0', hemiGround: '#4a3c52', hemiI: 1.25, bgTop: '#4d4c86', bgBottom: '#c98a98', fog: '#6e6290', waterShallow: '#56688c', waterDeep: '#22304f', glow: 0.85 },
  { h: 21, ...NIGHT, moonI: 0.55, hemiSky: '#5f6aa4', bgTop: '#18204a', bgBottom: '#3c3f78', fog: '#2a3060' },
  { h: 24, ...NIGHT },
];

interface ParsedKey {
  h: number;
  sun: Color; sunI: number; moonI: number; hemiSky: Color; hemiGround: Color; hemiI: number;
  bgTop: Color; bgBottom: Color; fog: Color; waterShallow: Color; waterDeep: Color; glow: number;
}
const PARSED: ParsedKey[] = KEYS.map((k) => ({
  h: k.h, sunI: k.sunI, moonI: k.moonI, hemiI: k.hemiI, glow: k.glow,
  sun: new Color(k.sun), hemiSky: new Color(k.hemiSky), hemiGround: new Color(k.hemiGround),
  bgTop: new Color(k.bgTop), bgBottom: new Color(k.bgBottom), fog: new Color(k.fog),
  waterShallow: new Color(k.waterShallow), waterDeep: new Color(k.waterDeep),
}));

// ---------------------------------------------------------------------------
// Mutable environment (read per frame)
// ---------------------------------------------------------------------------

export const env = {
  timeOfDay: 0.4,
  hours: 9.6,
  phase: 'morning' as DayPhase,
  daylight: 1,
  /** 0 by day → 1 deep night (smooth). */
  night: 0,
  /** Warm lamp/window glow 0..1. */
  glow: 0,
  lightsOn: false,
  sunElevation: 0.5,
  /** Unit vector pointing from the ground TOWARDS the key light (sun or moon). */
  keyDir: new Vector3(-0.5, 0.8, 0.2),
  sunDir: new Vector3(-0.5, 0.8, 0.2),
  sunColor: new Color(),
  sunIntensity: 2.5,
  moonIntensity: 0,
  hemiSky: new Color(),
  hemiGround: new Color(),
  hemiIntensity: 1,
  bgTop: new Color(),
  bgBottom: new Color(),
  fogColor: new Color(),
  fogDensity: 1,
  waterShallow: new Color(),
  waterDeep: new Color(),
  weather: { kind: 'clear', intensity: 0 } as WeatherState,
  season: 'summer' as Season,
  /** 0..1 snow falling now (Brief SN: the Snowfall layer's density; fades with the server's ramp). */
  snowfall: 0,
  /** 0..1 snow lying on the ground (eased; the terrain recolour and, on `high`, the snow on tops). */
  snowCover: 0,
  /**
   * Brief TW: the land's phase (null until known) and its progress. Named `seasonPhase*` because `env.phase`
   * is already the time-of-day phase (SW-0 deviation from 4.1.4's `phase` / `phaseProgress`).
   */
  seasonPhase: null as SeasonPhase | null,
  seasonPhaseProgress: 0,
  /** Brief RA: 0..1 rain falling now (the Snowfall layer's rain share) and wet ground (eased). */
  rainfall: 0,
  wetness: 0,
  /**
   * Brief SL: the key light's shadow strength (1 dry; 1 − 0.7 r in rain), read once per frame by Lighting.tsx
   * into `light.shadow.intensity` (a uniform in three 0.187: no recompile).
   */
  shadowIntensity: 1,
  /** The server's weather has arrived (or a dev override is in force): phone particles may be allowed. */
  weatherKnown: false,
  /** The server lets phone / safe clients draw falling snow (WEATHER_PHONE_PARTICLES). */
  particlesOnPhones: false,
  /** Seconds since start (animation clock). */
  time: 0,
  /** Wind strength 0..1 (weather could raise it). */
  wind: 0.5,
  quality: QUALITY.medium,
  /** Camera focus on the ground + view half-extent in world units (for culling/shadows). */
  focus: new Vector3(),
  viewRadius: 30,
  cameraZoom: 38,
};

/** Uniforms shared by every custom shader in the world (same object references). */
export const uniforms = {
  uTime: { value: 0 },
  uWind: { value: 0.5 },
  uNight: { value: 0 },
  uGlow: { value: 0 },
  uDaylight: { value: 1 },
  uKeyDir: { value: env.keyDir },
  uSunColor: { value: env.sunColor },
  uSunIntensity: { value: 1 },
  uFogColor: { value: env.fogColor },
  uWaterShallow: { value: env.waterShallow },
  uWaterDeep: { value: env.waterDeep },
  uBgTop: { value: env.bgTop },
  uBgBottom: { value: env.bgBottom },
  /** 0..1 snow on up-facing faces (Brief SN; read only by the `high` tier's patched materials). */
  uSnowCover: { value: 0 },
};

let worldWeather: WeatherState = { kind: 'clear', intensity: 0 };
/**
 * The old local weather seam (kept; nothing calls it): while set to anything but `clear` it overrides the
 * server's weather like the dev `?weather=` override does. The server's weather arrives through
 * client/src/net/weather.ts (cycle 08w).
 */
export function setWeather(w: WeatherState): void {
  worldWeather = { kind: w.kind, intensity: Math.max(0, Math.min(1, w.intensity)) };
}
export function getWeather(): WeatherState {
  return devOverrides.weather ?? worldWeather;
}

const tmpC = new Color();
function sampleKeys(hours: number): void {
  let i = 0;
  while (i < PARSED.length - 2 && PARSED[i + 1]!.h <= hours) i++;
  const a = PARSED[i]!;
  const b = PARSED[i + 1]!;
  const raw = (hours - a.h) / Math.max(1e-6, b.h - a.h);
  const t = raw * raw * (3 - 2 * raw);
  env.sunColor.copy(a.sun).lerp(b.sun, t);
  env.sunIntensity = a.sunI + (b.sunI - a.sunI) * t;
  env.moonIntensity = a.moonI + (b.moonI - a.moonI) * t;
  env.hemiSky.copy(a.hemiSky).lerp(b.hemiSky, t);
  env.hemiGround.copy(a.hemiGround).lerp(b.hemiGround, t);
  env.hemiIntensity = a.hemiI + (b.hemiI - a.hemiI) * t;
  env.bgTop.copy(a.bgTop).lerp(b.bgTop, t);
  env.bgBottom.copy(a.bgBottom).lerp(b.bgBottom, t);
  env.fogColor.copy(a.fog).lerp(b.fog, t);
  env.waterShallow.copy(a.waterShallow).lerp(b.waterShallow, t);
  env.waterDeep.copy(a.waterDeep).lerp(b.waterDeep, t);
  env.glow = a.glow + (b.glow - a.glow) * t;
}

/** How the sky looks for a weather: the haze/fog strength of the existing path and the snow amount. */
export interface WeatherLook {
  /** Strength of the existing haze / fog path (0 = none). */
  haze: number;
  /** 0..1 snow falling (pale fog, dimmer sun, a little more sky light). */
  snow: number;
  /** Brief RA: 0..1 rain falling (a cooler, darker sky, slightly denser haze, a dimmer sun). Absent = none. */
  rain?: number;
}

/**
 * Pure mapping (unit tested). Dev override (`?weather=`): haze 0.45 × i, fog i, overcast = haze at 0.6 × i,
 * snow i. Server weather (`weatherNow()`): the overcast share that is not snow as haze at 0.6 ×, and the
 * snowfall (both already faded over the server's ramp). Brief RA: rain dims like overcast (it is in `overcast`)
 * and adds `rain` (rainfall; dev `?weather=rain` = overcast at i plus rain i); `rain` is present only when > 0.
 */
export function weatherLook(dev: WeatherState | null, rw: Pick<RenderedWeather, 'overcast' | 'snowfall'> & Partial<Pick<RenderedWeather, 'rainfall'>>): WeatherLook {
  const c = (v: number) => Math.max(0, Math.min(1, v));
  if (dev) {
    const i = c(dev.intensity);
    switch (dev.kind) {
      case 'haze':
        return { haze: i * 0.45, snow: 0 };
      case 'fog':
        return { haze: i, snow: 0 };
      case 'overcast':
        return { haze: 0.6 * i * 0.45, snow: 0 };
      case 'snow':
        return { haze: 0, snow: i };
      case 'rain':
        return i > 0 ? { haze: 0.6 * i * 0.45, snow: 0, rain: i } : { haze: 0, snow: 0 };
      default:
        return { haze: 0, snow: 0 };
    }
  }
  const snow = c(rw.snowfall);
  const rain = c(rw.rainfall ?? 0);
  const look: WeatherLook = { haze: 0.6 * c(rw.overcast - snow) * 0.45, snow };
  if (rain > 0) look.rain = rain;
  return look;
}

/**
 * Brief SL: the season's light on top of the time-of-day palette (before the weather): sun intensity and
 * colour, sky light intensity and colour, multiplied. NO_LIGHT changes nothing (not even by rounding).
 */
export function applySeasonLight(l: SeasonLight): void {
  if (l === NO_LIGHT) return;
  env.sunIntensity *= l.sun;
  env.sunColor.setRGB(env.sunColor.r * l.sunTint.r, env.sunColor.g * l.sunTint.g, env.sunColor.b * l.sunTint.b);
  env.hemiIntensity *= l.sky;
  env.hemiSky.setRGB(env.hemiSky.r * l.skyTint.r, env.hemiSky.g * l.skyTint.g, env.hemiSky.b * l.skyTint.b);
}

/** Brief SL: rain by day. The sun's factor, the sky light's factor and the shadow strength at rain r (0..1). */
export function rainLight(r: number): { sun: number; sky: number; shadow: number } {
  const x = Math.max(0, Math.min(1, r));
  // The sun's 0.7 (the brief's start was ≈ 0.65): at rain 0.8 under the overcast haze, 0.65 leaves the sun at
  // 42 % of the clear noon value; the acceptance asks ≤ 40 %.
  return { sun: 1 - 0.7 * x, sky: 1 + 0.1 * x, shadow: 1 - 0.7 * x };
}

/** Apply a look on top of the time-of-day palette (CPU only: fog colour, sun, sky, hemisphere light). */
export function applyWeather(look: WeatherLook): void {
  env.fogDensity = 1;
  env.wind = 0.5;
  env.shadowIntensity = 1;
  const s = look.haze;
  if (s > 0) {
    env.fogDensity = 1 + s * 5;
    tmpC.set('#c9cfd2').lerp(env.fogColor, 0.35 + env.night * 0.5);
    env.fogColor.lerp(tmpC, s * 0.8);
    env.sunIntensity *= 1 - s * 0.55;
    env.bgTop.lerp(env.fogColor, s * 0.7);
    env.bgBottom.lerp(env.fogColor, s * 0.8);
    env.hemiIntensity *= 1 + s * 0.15;
  }
  const n = look.snow;
  if (n > 0) {
    // Pale fog (towards the night palette after dark, so nothing glows), a dimmer sun, a little more sky light.
    tmpC.set('#e4e9ef').lerp(env.fogColor, 0.3 + env.night * 0.6);
    env.fogColor.lerp(tmpC, n * 0.75);
    env.fogDensity *= 1 + n * 2.2;
    env.sunIntensity *= 1 - 0.35 * n;
    env.bgTop.lerp(env.fogColor, n * 0.6);
    env.bgBottom.lerp(env.fogColor, n * 0.7);
    env.hemiIntensity *= 1 + 0.1 * n;
  }
  const r = look.rain ?? 0;
  if (r > 0) {
    // Brief RA: on top of the overcast haze, a cooler, darker grey-blue sky, a little denser haze, a dimmer sun
    // (towards the night palette after dark, so nothing glows). CPU only.
    // Brief SL (rain by day): the sun goes in (× (1 − 0.7 r), was 1 − 0.3 r), the sky's flat light rises a
    // little (× (1 + 0.1 r), was 1 − 0.12 r) and shadows soften almost away (env.shadowIntensity = 1 − 0.7 r).
    tmpC.set('#8d99a6').lerp(env.fogColor, 0.35 + env.night * 0.55);
    env.fogColor.lerp(tmpC, r * 0.6);
    env.fogDensity *= 1 + r * 0.8;
    const rl = rainLight(r);
    env.sunIntensity *= rl.sun;
    env.bgTop.lerp(env.fogColor, r * 0.55).multiplyScalar(1 - 0.25 * r);
    env.bgBottom.lerp(env.fogColor, r * 0.6).multiplyScalar(1 - 0.2 * r);
    env.hemiIntensity *= rl.sky;
    env.shadowIntensity = rl.shadow;
  }
}

/** Recompute the environment for a given time of day (0..1). */
export function updateEnvironment(timeOfDay: number, dt: number): void {
  env.time += dt;
  env.timeOfDay = timeOfDay;
  env.hours = timeOfDay * 24;
  env.phase = phaseForHours(env.hours).phase;
  env.daylight = daylight(timeOfDay);
  env.lightsOn = lightsShouldBeOn(env.phase);
  sampleKeys(env.hours);
  env.night = Math.max(0, Math.min(1, 1 - env.daylight * 1.6));

  // Sun path. Elevation comes from the shared sunAngles(); azimuth is mapped for the
  // isometric camera so morning light comes from the east (screen right), noon from
  // behind (north, screen up) and the evening sun from the west (screen upper-left).
  const { elevation } = sunAngles(timeOfDay);
  env.sunElevation = elevation;
  const a = (timeOfDay - 0.25) * Math.PI * 2; // 0 at sunrise, PI at sunset
  const yaw = Math.PI / 2 + Math.max(-0.3, Math.min(Math.PI + 0.3, a)) * 0.95;
  const el = Math.max(0.4, elevation);
  env.sunDir.set(Math.sin(yaw) * Math.cos(el), Math.sin(el), Math.cos(yaw) * Math.cos(el)).normalize();
  if (env.sunIntensity > 0.05 || elevation > 0) {
    env.keyDir.copy(env.sunDir);
  } else {
    // Moon: high in the north-west so night shadows still read.
    env.keyDir.set(-0.45, 0.78, -0.42).normalize();
  }

  // Cycle 08w (Brief SN): the server's weather (client/src/net/weather.ts), unless the dev override is set.
  const rw = weatherNow();
  // The old seam (setWeather) counts as an override too while it is set to anything but clear.
  const dev = devOverrides.weather ?? (worldWeather.kind === 'clear' ? null : worldWeather);
  env.weather = dev
    ? dev
    : rw.rainfall > 0.001 && rw.rainfall >= rw.snowfall
      ? { kind: 'rain', intensity: rw.rainfall }
      : { kind: rw.snowfall > 0.001 ? 'snow' : rw.overcast > 0.001 ? 'overcast' : 'clear', intensity: rw.snowfall > 0.001 ? rw.snowfall : rw.overcast };
  if (rw.known) env.season = rw.season;
  env.snowfall = dev ? (dev.kind === 'snow' ? Math.max(0, Math.min(1, dev.intensity)) : 0) : rw.snowfall;
  env.snowCover = rw.snowCover;
  env.seasonPhase = rw.phase;
  env.seasonPhaseProgress = rw.phaseProgress;
  // Brief RA: the dev `?weather=rain` override rains as the server's rain would.
  env.rainfall = dev ? (dev.kind === 'rain' ? Math.max(0, Math.min(1, dev.intensity)) : 0) : rw.rainfall;
  env.wetness = rw.wetness;
  env.weatherKnown = rw.known || !!dev;
  env.particlesOnPhones = dev ? true : rw.particlesOnPhones;
  // Brief SL: the season's light after the time-of-day palette and before the weather.
  const sunBase = env.sunIntensity;
  const light = seasonLight(env.seasonPhase, env.seasonPhaseProgress);
  applySeasonLight(light);
  applyWeather(weatherLook(dev, rw));
  noteSeasonLight(light, { sunBase, sun: env.sunIntensity, sky: env.hemiIntensity, shadow: env.shadowIntensity });
  uniforms.uSnowCover.value = env.snowCover;

  uniforms.uTime.value = env.time;
  uniforms.uWind.value = env.wind;
  uniforms.uNight.value = env.night;
  uniforms.uGlow.value = env.glow;
  uniforms.uDaylight.value = env.daylight;
  uniforms.uSunIntensity.value = env.sunIntensity;
}
