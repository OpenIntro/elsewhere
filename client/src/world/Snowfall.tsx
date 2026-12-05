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
 * Cycle 09 (Brief RA): rain falls in the SAME layer (same Points, same ShaderMaterial, same gate and caps):
 * the gate's density is max(snowfall, rainfall), and a uniform `uRain` (0..1, eased over 2 s towards 1 while
 * rainfall > snowfall) turns flakes into fast, thin, grey-blue streaks. Switching snow ↔ rain changes uniforms
 * only: it never compiles anything. With `uRain` = 0 the shader computes exactly what it did for snow alone.
 * "Falling snow and rain" off in Settings hides both; WEATHER_PHONE_PARTICLES=0 removes both from phones.
 *
 * Read-only `snapshot().snow` for tests (Brief RA: + `mode` 'snow' | 'rain' | 'none' and `rain`, the uniform).
 */
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { BufferAttribute, BufferGeometry, Color, Points, ShaderMaterial, Vector3, type Group, type OrthographicCamera } from 'three';
import { useGfxTier, useCurrentTier, type GfxTier } from '../game/gfxTier.js';
import { registerDebugSection } from '../net/index.js';
import { useSettingsStore } from '../state/settingsStore.js';
import { env, uniforms } from './env.js';
import { coverSnapshot } from './snowCover.js';

/** Flakes at intensity 1, per tier (binding budget). */
export const SNOW_CAPS: Readonly<Record<GfxTier, number>> = { high: 2400, phone: 600, safe: 0 };
/** Phones: not before this long after the world's first rendered frame. */
export const PHONE_DELAY_MS = 8000;
/** Snowfall (or rainfall, Brief RA) above this creates the layer. */
export const SNOW_MIN = 0.01;
/** Brief RA: seconds for `uRain` to go from snow (0) to rain (1) or back. */
export const RAIN_EASE_S = 2;

const clamp01 = (v: number): number => (v > 0 ? (v < 1 ? v : 1) : 0);

/** Flakes drawn now: the tier's cap × snowfall (× ½ with reduced motion); 0 with the setting off. */
export function snowParticleCount(tier: GfxTier, snowfall: number, reducedMotion: boolean, enabled: boolean): number {
  if (!enabled) return 0;
  return Math.floor(SNOW_CAPS[tier] * clamp01(snowfall) * (reducedMotion ? 0.5 : 1));
}

export type SnowGateReason = 'open' | 'setting-off' | 'safe-tier' | 'first-frame' | 'no-snow' | 'phone-particles-off' | 'gpu-trouble' | 'too-soon';

export interface SnowGateInput {
  tier: GfxTier;
  /** Settings → Display "Falling snow". */
  enabled: boolean;
  snowfall: number;
  /** Brief RA: 0..1 rain falling (the gate's density is max(snowfall, rainfall)). Absent = 0. */
  rainfall?: number;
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
  if (!(Math.max(i.snowfall, i.rainfall ?? 0) > SNOW_MIN)) return 'no-snow';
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

/** Brief RA: where `uRain` heads: 1 while rain is the larger share, else 0 (snow). */
export function rainTarget(snowfall: number, rainfall: number): 0 | 1 {
  return rainfall > snowfall ? 1 : 0;
}

/** Brief RA: one easing step of `uRain` towards `target` (full range in RAIN_EASE_S seconds). Pure. */
export function easeRain(current: number, target: number, dtS: number): number {
  const step = Math.max(0, dtS) / RAIN_EASE_S;
  return current < target ? Math.min(target, current + step) : Math.max(target, current - step);
}

export type PrecipMode = 'snow' | 'rain' | 'none';
/** Brief RA: what the layer shows: 'none' unless it is drawn with particles; else rain once `uRain` ≥ ½. Pure. */
export function precipMode(drawn: number, uRain: number): PrecipMode {
  if (!(drawn > 0)) return 'none';
  return uRain >= 0.5 ? 'rain' : 'snow';
}

/** Brief RA: the layer's mode in this page, as last drawn (read by the phone reading's `precip`). */
let pageMode: PrecipMode = 'none';
export function precipNow(): PrecipMode {
  return pageMode;
}

const VERT = /* glsl */ `
uniform float uTime; uniform float uWind; uniform vec3 uCenter; uniform vec3 uBox; uniform float uSway; uniform float uSize;
uniform float uRain;
attribute float aRand;
varying float vA;
void main() {
  float sp = (0.55 + 0.5 * aRand) * (1.0 + 6.0 * uRain);
  float sw = uSway * (1.0 - uRain);
  vec3 p = position * uBox;
  p.y -= uTime * sp;
  p.x += uTime * (0.2 + 0.45 * uWind) + sw * 0.32 * sin(uTime * (0.6 + aRand) + aRand * 41.0);
  p.z += sw * 0.32 * cos(uTime * (0.45 + 0.7 * aRand) + position.x * 29.0);
  vec3 lo = uCenter - 0.5 * uBox;
  vec3 q = mod(p - lo, uBox);
  float fy = q.y / uBox.y;
  vA = smoothstep(0.0, 0.08, fy) * (1.0 - smoothstep(0.85, 1.0, fy));
  gl_Position = projectionMatrix * viewMatrix * vec4(lo + q, 1.0);
  gl_PointSize = uSize * (0.65 + 0.7 * fract(aRand * 7.31)) * (1.0 + 1.6 * uRain);
}`;
const FRAG = /* glsl */ `
uniform vec3 uColor; uniform float uOpacity; uniform float uRain;
varying float vA;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float flake = 1.0 - smoothstep(0.22, 0.5, d);
  float streak = (1.0 - smoothstep(0.035, 0.07, abs(gl_PointCoord.x - 0.5))) * gl_PointCoord.y * (1.0 - smoothstep(0.9, 1.0, gl_PointCoord.y));
  float a = mix(flake, streak, uRain) * vA * uOpacity;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
}`;

/** Brief SL: the layer's shader sources, exported for the unit test that hashes them (they never change). */
export const SNOWFALL_SHADER: Readonly<{ vertex: string; fragment: string }> = Object.freeze({ vertex: VERT, fragment: FRAG });

/** Flake colour by day and after dark (never brighter than the scene around it at night). */
const DAY = new Color(0.95, 0.97, 1.0);
const NIGHT = new Color(0.4, 0.44, 0.58);
/**
 * Brief RA: rain streaks, grey-blue by day and after dark (blended in by `uRain`). Brief SL: the day colour is
 * darker and bluer so the streaks read against a sunlit ground (was 0.7, 0.76, 0.86).
 */
export const RAIN_DAY = new Color(0.45, 0.52, 0.62);
const RAIN_NIGHT = new Color(0.3, 0.34, 0.44);
/** Snow's opacity; rain's is × RAIN_OPACITY (Brief SL: 0.9, was 0.6). */
const OPACITY = 0.9;
export const RAIN_OPACITY = 0.9;
/** Brief SL: on tier `phone` only, rain streaks are drawn this much larger (blended in by `uRain`; snow unchanged). */
export const RAIN_PHONE_SIZE = 1.4;
const tmpRain = new Color();
/** Flake diameter in metres (drawn in screen pixels: × camera zoom × pixel ratio). */
const FLAKE_M = 0.12;

/**
 * The layer's colour (written into `colour`), opacity and point size for a tier, the eased `uRain`, the night
 * share and the snow's point size. Pure but for `colour`. With uRain 0 it is exactly the snow look (cycle 08w).
 * Brief SL: rain streaks darker and bluer by day (RAIN_DAY), opacity × RAIN_OPACITY, and on tier `phone` only
 * a point size × RAIN_PHONE_SIZE, each blended in by uRain.
 */
export function layerLook(tier: GfxTier, uRain: number, night: number, snowSize: number, colour: Color): { opacity: number; size: number } {
  colour.copy(DAY).lerp(NIGHT, night);
  if (!(uRain > 0)) return { opacity: OPACITY, size: snowSize };
  colour.lerp(tmpRain.copy(RAIN_DAY).lerp(RAIN_NIGHT, night), uRain);
  return { opacity: OPACITY * (1 - (1 - RAIN_OPACITY) * uRain), size: tier === 'phone' ? snowSize * (1 + (RAIN_PHONE_SIZE - 1) * uRain) : snowSize };
}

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
      uOpacity: { value: OPACITY },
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
  /** Brief RA: the `uRain` value (eased). */
  rain: number;
  mode: PrecipMode;
}

export function Snowfall() {
  const tier = useCurrentTier();
  const enabled = useSettingsStore((s) => s.snowfall);
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera) as OrthographicCamera;
  const group = useRef<Group>(null);
  const layer = useRef<Layer | null>(null);
  const stats = useRef<SnowStats>({ firstFrameAt: null, reason: 'first-frame', createdAfterMs: null, drawRange: 0, drawsThisFrame: 0, drawsLastFrame: 0, rain: 0, mode: 'none' });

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
      pageMode = 'none';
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
        rainfall: Math.round(env.rainfall * 1000) / 1000,
        mode: s.mode,
        rain: Math.round(s.rain * 1000) / 1000,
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

  useFrame((_, delta) => {
    const s = stats.current;
    const now = performance.now();
    if (s.firstFrameAt === null) s.firstFrameAt = now;
    s.drawsLastFrame = s.drawsThisFrame;
    s.drawsThisFrame = 0;
    const settings = useSettingsStore.getState();
    let l = layer.current;
    if (!l) {
      s.reason = snowGate({
        tier,
        enabled: settings.snowfall,
        snowfall: env.snowfall,
        rainfall: env.rainfall,
        msSinceFirstFrame: now - s.firstFrameAt,
        pendingTrouble: !!useGfxTier.getState().memory.pending,
        particlesOnPhones: env.particlesOnPhones,
      });
      if (s.reason !== 'open' || !group.current) return;
      l = layer.current = createLayer(SNOW_CAPS[tier]);
      l.points.onAfterRender = () => {
        stats.current.drawsThisFrame++;
      };
      s.createdAfterMs = now - s.firstFrameAt;
      group.current.add(l.points);
      // Created in rain: streaks from the start (no flakes turning into rain).
      s.rain = rainTarget(env.snowfall, env.rainfall);
    }
    s.reason = 'created';
    // Brief RA: how hard it falls is the larger of snow and rain (they never fall together on the server).
    const n = Math.min(l.cap, snowParticleCount(tier, Math.max(env.snowfall, env.rainfall), settings.reducedMotion, settings.snowfall));
    const show = n > 0 && snowMayShow(tier, env.particlesOnPhones);
    s.drawRange = show ? n : 0;
    l.points.visible = show;
    l.geometry.setDrawRange(0, s.drawRange);
    s.rain = easeRain(s.rain, rainTarget(env.snowfall, env.rainfall), Math.min(delta, 0.25));
    s.mode = pageMode = precipMode(s.drawRange, s.rain);
    const u = l.material.uniforms;
    u.uRain!.value = s.rain;
    if (!show) return;
    // A box around the camera focus, a little wider than the view, from just under the ground to 16 m up.
    const side = Math.max(16, Math.min(90, env.viewRadius * 2.3));
    (u.uBox!.value as Vector3).set(side, 18, side);
    (u.uCenter!.value as Vector3).set(env.focus.x, env.focus.y + 7, env.focus.z);
    u.uSway!.value = settings.reducedMotion ? 0 : 1;
    const size = Math.max(1.5, Math.min(9, FLAKE_M * (camera.zoom || 30) * gl.getPixelRatio()));
    const look = layerLook(tier, s.rain, env.night, size, u.uColor!.value as Color);
    u.uSize!.value = look.size;
    u.uOpacity!.value = look.opacity;
  });

  return <group name="snowfall-layer" ref={group} />;
}
