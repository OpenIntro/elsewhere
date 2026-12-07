/**
 * Cycle 08w (Brief SN): falling snow — ONE `Points` draw call with its own small ShaderMaterial, the only
 * new program of the cycle's snow. The flakes move in the vertex shader (uTime / uWind, wrapped in a box
 * around the camera focus, anchored to the world so they do not slide with the camera); nothing writes
 * a buffer per frame; how hard it snows is the geometry's draw range.
 *
 * Created lazily, never in the world's first frame (the owner's phone lost its WebGL context while the
 * first frame's shaders compiled):
 *   high   once snowfall > 0.01;
 *   phone  once snowfall > 0.01 AND ≥ 8 s after the first rendered frame AND no GPU trouble pending in the
 *          tier memory AND the server allows phone particles (WEATHER_PHONE_PARTICLES);
 *   safe   never.
 * Once created it stays (hidden while it does not snow), so it never recompiles. "Falling snow" off in
 * Settings: no Points in the scene (none created, or the created one taken out). Reduce motion: half the
 * flakes, no sway. Caps (at intensity 1): high 2,400, phone 600, safe 0.
 *
 * Cycle 09 (Brief RA) — rain falls in the same layer: the same `Points`, the same ShaderMaterial and program
 * (its source changed once), a `uRain` uniform (0 snow, 1 rain) turning flakes into fast thin streaks. Same
 * gate, same caps (one mode at a time: whichever falls harder). Phones draw rain streaks only when the server
 * allows both phone particles and phone rain (`particlesOnPhones && rainParticlesOnPhones`; RAIN_PHONE_PARTICLES
 * is off by default: phones then show rain by the sky, the wet ground, the sound and the HUD's weather words).
 * With uRain 0 the snow path is the pre-rain shader's arithmetic, statement for statement.
 *
 * Read-only `snapshot().snow` for tests (Brief RA: + `precip`, what is drawn now, and `precipReading`, what was
 * drawn over the frame meter's window, which a phone reading reports); query `snowfallShader` (the sources).
 */
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { BufferAttribute, BufferGeometry, Color, Points, ShaderMaterial, Vector3, type Group, type OrthographicCamera } from 'three';
import { useGfxTier, useCurrentTier, type GfxTier } from '../game/gfxTier.js';
import { METER_FRAMES } from '../game/perf.js';
import { registerDebugQuery, registerDebugSection } from '../net/index.js';
import { useSettingsStore } from '../state/settingsStore.js';
import { env, uniforms } from './env.js';
import { coverSnapshot } from './snowCover.js';

/** Flakes at intensity 1, per tier (binding budget). */
export const SNOW_CAPS: Readonly<Record<GfxTier, number>> = { high: 2400, phone: 600, safe: 0 };
/** Phones: not before this long after the world's first rendered frame. */
export const PHONE_DELAY_MS = 8000;
/** Snowfall above this creates the layer. */
export const SNOW_MIN = 0.01;

const clamp01 = (v: number): number => (v > 0 ? (v < 1 ? v : 1) : 0);

/** Flakes drawn now: the tier's cap × snowfall (× ½ with reduced motion); 0 with the setting off. */
export function snowParticleCount(tier: GfxTier, snowfall: number, reducedMotion: boolean, enabled: boolean): number {
  if (!enabled) return 0;
  return Math.floor(SNOW_CAPS[tier] * clamp01(snowfall) * (reducedMotion ? 0.5 : 1));
}

export type SnowGateReason = 'open' | 'setting-off' | 'safe-tier' | 'first-frame' | 'no-snow' | 'phone-particles-off' | 'gpu-trouble' | 'too-soon' | 'phone-rain-off';

export interface SnowGateInput {
  tier: GfxTier;
  /** Settings → Display "Falling snow". */
  enabled: boolean;
  snowfall: number;
  /** ms since the world's first rendered frame (null: no frame yet; 0: this is the first frame). */
  msSinceFirstFrame: number | null;
  /** The tier memory has a loss / shader error pending (gfxTier.ts). */
  pendingTrouble: boolean;
  /** The server lets phones draw falling snow. */
  particlesOnPhones: boolean;
}

/** Whether the snowfall layer may be created now ('open'), else why not. Pure. */
export function snowGate(i: SnowGateInput): SnowGateReason {
  if (!i.enabled) return 'setting-off';
  if (i.tier === 'safe') return 'safe-tier';
  if (i.msSinceFirstFrame === null || i.msSinceFirstFrame <= 0) return 'first-frame';
  if (!(i.snowfall > SNOW_MIN)) return 'no-snow';
  if (i.tier === 'phone') {
    if (!i.particlesOnPhones) return 'phone-particles-off';
    if (i.pendingTrouble) return 'gpu-trouble';
    if (i.msSinceFirstFrame < PHONE_DELAY_MS) return 'too-soon';
  }
  return 'open';
}

/** The created layer may show: not on safe, and on phones only while the server allows phone particles. */
export function snowMayShow(tier: GfxTier, particlesOnPhones: boolean): boolean {
  return tier === 'high' || (tier === 'phone' && particlesOnPhones);
}

/** Brief RA: what the layer draws — one mode at a time (whichever falls harder), and how much (0..1). */
export interface Precipitation {
  mode: 'snow' | 'rain';
  amount: number;
  /** Rain falls but this phone may not draw it (RAIN_PHONE_PARTICLES off) and no snow falls. */
  rainHeld: boolean;
}

/**
 * Brief RA (pure): the layer's mode and amount. Rain counts on `high`, and on `phone` only when the server
 * allows phone rain (`rainParticlesOnPhones`; phone particles as a whole are the gate's / snowMayShow's).
 */
export function precipitation(tier: GfxTier, snowfall: number, rainfall: number, rainParticlesOnPhones: boolean): Precipitation {
  const rainOk = tier !== 'phone' || rainParticlesOnPhones;
  const r = rainOk ? clamp01(rainfall) : 0;
  const sn = clamp01(snowfall);
  return r > sn ? { mode: 'rain', amount: r, rainHeld: false } : { mode: 'snow', amount: sn, rainHeld: !rainOk && rainfall > SNOW_MIN && !(sn > SNOW_MIN) };
}

/** Brief RA: what a reading reports was falling: the mode drawn in most of the frames counted (ties: none). */
export type PrecipDrawn = 'none' | 'snow' | 'rain';
export function precipMajority(counts: { none: number; snow: number; rain: number }): PrecipDrawn {
  if (counts.rain > counts.snow && counts.rain > counts.none) return 'rain';
  if (counts.snow > counts.rain && counts.snow > counts.none) return 'snow';
  return 'none';
}

/** The last METER_FRAMES frames' drawn mode (0 none, 1 snow, 2 rain): the frames a reading measures. */
const precipRing = new Uint8Array(METER_FRAMES);
let precipN = 0;
let precipAt = 0;
function notePrecip(v: 0 | 1 | 2): void {
  precipRing[precipAt] = v;
  precipAt = (precipAt + 1) % precipRing.length;
  if (precipN < precipRing.length) precipN++;
}
/** Brief RA: what was falling on screen over the frame meter's window (client/src/ui/perfReport.ts `precip`). */
export function precipDrawn(): PrecipDrawn {
  const c = { none: 0, snow: 0, rain: 0 };
  for (let i = 0; i < precipN; i++) {
    const v = precipRing[i]!;
    if (v === 2) c.rain++;
    else if (v === 1) c.snow++;
    else c.none++;
  }
  return precipMajority(c);
}

// Brief RA: `uRain` 0 = snow (exactly the pre-rain statements), 1 = rain (fast straight fall, a thin streak).
export const VERT = /* glsl */ `
uniform float uTime; uniform float uWind; uniform vec3 uCenter; uniform vec3 uBox; uniform float uSway; uniform float uSize; uniform float uRain;
attribute float aRand;
varying float vA;
void main() {
  float sp = 0.55 + 0.5 * aRand;
  vec3 p = position * uBox;
  if (uRain > 0.5) {
    p.y -= uTime * (9.0 + 4.0 * aRand);
    p.x += uTime * (0.6 + 1.2 * uWind);
  } else {
    p.y -= uTime * sp;
    p.x += uTime * (0.2 + 0.45 * uWind) + uSway * 0.32 * sin(uTime * (0.6 + aRand) + aRand * 41.0);
    p.z += uSway * 0.32 * cos(uTime * (0.45 + 0.7 * aRand) + position.x * 29.0);
  }
  vec3 lo = uCenter - 0.5 * uBox;
  vec3 q = mod(p - lo, uBox);
  float fy = q.y / uBox.y;
  vA = smoothstep(0.0, 0.08, fy) * (1.0 - smoothstep(0.85, 1.0, fy));
  gl_Position = projectionMatrix * viewMatrix * vec4(lo + q, 1.0);
  if (uRain > 0.5) gl_PointSize = uSize * (0.8 + 0.4 * fract(aRand * 7.31));
  else gl_PointSize = uSize * (0.65 + 0.7 * fract(aRand * 7.31));
}`;
export const FRAG = /* glsl */ `
uniform vec3 uColor; uniform float uOpacity; uniform float uRain;
varying float vA;
void main() {
  float a;
  if (uRain > 0.5) {
    vec2 c = gl_PointCoord - 0.5;
    float w = abs(c.x + 0.12 * c.y);
    a = (1.0 - smoothstep(0.03, 0.07, w)) * (1.0 - smoothstep(0.25, 0.5, abs(c.y))) * vA * uOpacity;
  } else {
    float d = length(gl_PointCoord - 0.5);
    a = (1.0 - smoothstep(0.22, 0.5, d)) * vA * uOpacity;
  }
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
}`;

/** Flake colour by day and after dark (never brighter than the scene around it at night). */
const DAY = new Color(0.95, 0.97, 1.0);
const NIGHT = new Color(0.4, 0.44, 0.58);
/** Flake diameter in metres (drawn in screen pixels: × camera zoom × pixel ratio). */
const FLAKE_M = 0.12;
/** Brief RA: streak colour by day / after dark, its opacity, and its length in metres (the sprite's side). */
const RAIN_DAY = new Color(0.74, 0.8, 0.88);
const RAIN_NIGHT = new Color(0.3, 0.34, 0.45);
const RAIN_OPACITY = 0.55;
const STREAK_M = 0.6;

interface Layer {
  points: Points;
  geometry: BufferGeometry;
  material: ShaderMaterial;
  cap: number;
}

/** A fixed pseudo-random sequence (same flakes every time). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0;
    s ^= s + Math.imul(s ^ (s >>> 7), 61 | s);
    return ((s ^ (s >>> 14)) >>> 0) / 4294967296;
  };
}

function createLayer(cap: number): Layer {
  const pos = new Float32Array(cap * 3);
  const rand = new Float32Array(cap);
  const r = rng(0x5eed);
  for (let i = 0; i < cap; i++) {
    pos[i * 3] = r();
    pos[i * 3 + 1] = r();
    pos[i * 3 + 2] = r();
    rand[i] = r();
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(pos, 3));
  geometry.setAttribute('aRand', new BufferAttribute(rand, 1));
  geometry.setDrawRange(0, 0);
  const material = new ShaderMaterial({
    name: 'snowfall',
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uTime: uniforms.uTime,
      uWind: uniforms.uWind,
      uCenter: { value: new Vector3() },
      uBox: { value: new Vector3(40, 18, 40) },
      uSway: { value: 1 },
      uSize: { value: 3 },
      uColor: { value: DAY.clone() },
      uOpacity: { value: 0.9 },
      uRain: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    fog: false,
  });
  const points = new Points(geometry, material);
  points.name = 'snowfall';
  points.frustumCulled = false; // positions are made in the shader
  points.castShadow = false;
  points.receiveShadow = false;
  points.renderOrder = 10;
  points.raycast = () => undefined; // never picked: taps go to the world as before
  return { points, geometry, material, cap };
}

interface SnowStats {
  firstFrameAt: number | null;
  reason: SnowGateReason | 'created';
  createdAfterMs: number | null;
  drawRange: number;
  drawsThisFrame: number;
  drawsLastFrame: number;
  /** Brief RA: the mode and amount of the last frame, and what was drawn. */
  mode: 'snow' | 'rain';
  amount: number;
  drawn: PrecipDrawn;
}

export function Snowfall() {
  const tier = useCurrentTier();
  const enabled = useSettingsStore((s) => s.snowfall);
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera) as OrthographicCamera;
  const group = useRef<Group>(null);
  const layer = useRef<Layer | null>(null);
  const stats = useRef<SnowStats>({ firstFrameAt: null, reason: 'first-frame', createdAfterMs: null, drawRange: 0, drawsThisFrame: 0, drawsLastFrame: 0, mode: 'snow', amount: 0, drawn: 'none' });

  // "Falling snow" off: the created layer leaves the scene (its program stays compiled); on: it comes back.
  useEffect(() => {
    const l = layer.current;
    const g = group.current;
    if (!l || !g) return;
    if (enabled && !l.points.parent) g.add(l.points);
    if (!enabled && l.points.parent) l.points.removeFromParent();
  }, [enabled]);

  useEffect(
    () => () => {
      const l = layer.current;
      if (!l) return;
      l.points.removeFromParent();
      l.geometry.dispose();
      l.material.dispose();
      layer.current = null;
    },
    [],
  );

  useEffect(() => {
    registerDebugSection('snow', () => {
      const s = stats.current;
      const l = layer.current;
      return {
        mounted: !!l?.points.parent,
        created: !!l,
        visible: !!l?.points.parent && l.points.visible,
        count: l ? l.cap : 0,
        drawRange: s.drawRange,
        drawCalls: s.drawsLastFrame,
        tier,
        gateReason: s.reason,
        createdAfterMs: s.createdAfterMs === null ? null : Math.round(s.createdAfterMs),
        sinceFirstFrameMs: s.firstFrameAt === null ? null : Math.round(performance.now() - s.firstFrameAt),
        snowfall: Math.round(env.snowfall * 1000) / 1000,
        // Brief RA: rain in the same layer.
        rainfall: Math.round(env.rainfall * 1000) / 1000,
        mode: s.mode,
        amount: Math.round(s.amount * 1000) / 1000,
        precip: s.drawn,
        precipReading: precipDrawn(),
        rainParticlesOnPhones: env.rainParticlesOnPhones,
        wetness: Math.round(env.wetness * 1000) / 1000,
        // The sky as drawn (applyWeather): fog density and sun intensity after the weather look.
        sky: { fog: Math.round(env.fogDensity * 100) / 100, sun: Math.round(env.sunIntensity * 100) / 100 },
        hours: Math.round(env.hours * 100) / 100,
        night: Math.round(env.night * 100) / 100,
        enabled: useSettingsStore.getState().snowfall,
        programs: gl.info.programs?.length ?? 0,
        // Programs that exist because of snow: the snowfall layer's, and (high) the patched materials' tops.
        snowPrograms: (gl.info.programs ?? []).filter((p) => /snowfall/.test(p.name ?? '') || String((p as { cacheKey?: string }).cacheKey ?? '').includes('|snow')).length,
        programNames: (gl.info.programs ?? []).map((p) => p.name ?? ''),
        cover: coverSnapshot(),
      };
    });
  }, [gl, tier]);
  useEffect(() => {
    registerDebugQuery('snowfallShader', () => ({ vertexShader: VERT, fragmentShader: FRAG }));
  }, []);

  useFrame(() => {
    const s = stats.current;
    const now = performance.now();
    if (s.firstFrameAt === null) s.firstFrameAt = now;
    s.drawsLastFrame = s.drawsThisFrame;
    s.drawsThisFrame = 0;
    const settings = useSettingsStore.getState();
    // Brief RA: snow or rain, whichever falls harder (rain only where this tier may draw it).
    const pr = precipitation(tier, env.snowfall, env.rainfall, env.rainParticlesOnPhones);
    s.mode = pr.mode;
    s.amount = pr.amount;
    let l = layer.current;
    if (!l) {
      s.drawn = 'none';
      notePrecip(0);
      s.reason = snowGate({
        tier,
        enabled: settings.snowfall,
        snowfall: pr.amount,
        msSinceFirstFrame: now - s.firstFrameAt,
        pendingTrouble: !!useGfxTier.getState().memory.pending,
        particlesOnPhones: env.particlesOnPhones,
      });
      if (s.reason === 'no-snow' && pr.rainHeld) s.reason = 'phone-rain-off';
      if (s.reason !== 'open' || !group.current) return;
      l = layer.current = createLayer(SNOW_CAPS[tier]);
      l.points.onAfterRender = () => {
        stats.current.drawsThisFrame++;
      };
      s.createdAfterMs = now - s.firstFrameAt;
      group.current.add(l.points);
    }
    s.reason = 'created';
    const n = Math.min(l.cap, snowParticleCount(tier, pr.amount, settings.reducedMotion, settings.snowfall));
    const show = n > 0 && snowMayShow(tier, env.particlesOnPhones);
    s.drawRange = show ? n : 0;
    l.points.visible = show;
    l.geometry.setDrawRange(0, s.drawRange);
    s.drawn = show && l.points.parent ? pr.mode : 'none';
    notePrecip(s.drawn === 'rain' ? 2 : s.drawn === 'snow' ? 1 : 0);
    if (!show) return;
    const u = l.material.uniforms;
    const rain = pr.mode === 'rain';
    u.uRain!.value = rain ? 1 : 0;
    // A box around the camera focus, a little wider than the view, from just under the ground to 16 m up.
    const side = Math.max(16, Math.min(90, env.viewRadius * 2.3));
    (u.uBox!.value as Vector3).set(side, 18, side);
    (u.uCenter!.value as Vector3).set(env.focus.x, env.focus.y + 7, env.focus.z);
    u.uSway!.value = settings.reducedMotion ? 0 : 1;
    if (rain) {
      u.uSize!.value = Math.max(6, Math.min(48, STREAK_M * (camera.zoom || 30) * gl.getPixelRatio()));
      u.uOpacity!.value = RAIN_OPACITY;
      (u.uColor!.value as Color).copy(RAIN_DAY).lerp(RAIN_NIGHT, env.night);
    } else {
      u.uSize!.value = Math.max(1.5, Math.min(9, FLAKE_M * (camera.zoom || 30) * gl.getPixelRatio()));
      u.uOpacity!.value = 0.9;
      (u.uColor!.value as Color).copy(DAY).lerp(NIGHT, env.night);
    }
  });

  return <group name="snowfall-layer" ref={group} />;
}
