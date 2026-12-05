/**
 * Cycle 09 (Brief RA): rain on screen and in the ears — the falling layer's mode and phone rule
 * (client/src/world/Snowfall.tsx), the shader's single program with the snow path unchanged, the wet
 * ground in the combined colour pass (client/src/world/snowCover.ts), the grey sky (env.ts weatherLook /
 * applyWeather), the rain bed's levels (client/src/audio/rain.ts) and what a phone reading reports.
 */
import { describe, expect, it } from 'vitest';
import { RAIN_BED_LEVEL, RAIN_INDOOR_HZ, RAIN_INDOOR_KEEP, RAIN_OPEN_HZ, rainBedLevels } from '../src/audio/rain.js';
import { applyWeather, env, weatherLook } from '../src/world/env.js';
import { FRAG, SNOW_CAPS, VERT, precipMajority, precipitation, snowGate, snowParticleCount } from '../src/world/Snowfall.js';
import { MAX_BLEND, SNOW_RGB, SnowCoverPainter, WET_DARKEN, WET_STEPS, groundColourInto, wetStep } from '../src/world/snowCover.js';

describe('falling rain: one layer, one mode at a time', () => {
  it('rain draws on high; on phones only with the server phone rain switch', () => {
    expect(precipitation('high', 0, 0.8, false)).toEqual({ mode: 'rain', amount: 0.8, rainHeld: false });
    expect(precipitation('phone', 0, 0.8, true)).toEqual({ mode: 'rain', amount: 0.8, rainHeld: false });
    expect(precipitation('phone', 0, 0.8, false)).toEqual({ mode: 'snow', amount: 0, rainHeld: true });
    expect(precipitation('safe', 0, 0.8, true).mode).toBe('rain'); // the gate keeps safe empty anyway
  });
  it('whichever falls harder (a snow → rain fade switches once); none falling: snow mode at 0', () => {
    expect(precipitation('high', 0.6, 0.2, true)).toMatchObject({ mode: 'snow', amount: 0.6 });
    expect(precipitation('high', 0.2, 0.6, true)).toMatchObject({ mode: 'rain', amount: 0.6 });
    expect(precipitation('high', 0, 0, true)).toEqual({ mode: 'snow', amount: 0, rainHeld: false });
    expect(precipitation('phone', 0.5, 0.9, false)).toEqual({ mode: 'snow', amount: 0.5, rainHeld: false });
  });
  it('the same caps as snow: 2,400 / 600 / 0 at intensity 1', () => {
    expect(snowParticleCount('high', precipitation('high', 0, 1, true).amount, false, true)).toBe(SNOW_CAPS.high);
    expect(snowParticleCount('phone', precipitation('phone', 0, 1, true).amount, false, true)).toBe(600);
    expect(snowParticleCount('safe', 1, false, true)).toBe(0);
  });
  it('the gate is the snow gate (never in the first frame; phones after 8 s; never on safe)', () => {
    const base = { tier: 'phone' as const, enabled: true, snowfall: precipitation('phone', 0, 0.8, true).amount, msSinceFirstFrame: 9000, pendingTrouble: false, particlesOnPhones: true };
    expect(snowGate(base)).toBe('open');
    expect(snowGate({ ...base, msSinceFirstFrame: 0 })).toBe('first-frame');
    expect(snowGate({ ...base, msSinceFirstFrame: 7999 })).toBe('too-soon');
    expect(snowGate({ ...base, particlesOnPhones: false })).toBe('phone-particles-off');
    expect(snowGate({ ...base, tier: 'safe' })).toBe('safe-tier');
    expect(snowGate({ ...base, snowfall: precipitation('phone', 0, 0.8, false).amount })).toBe('no-snow');
  });
  it('a reading reports the mode drawn in most of the measured frames', () => {
    expect(precipMajority({ none: 0, snow: 0, rain: 0 })).toBe('none');
    expect(precipMajority({ none: 10, snow: 0, rain: 290 })).toBe('rain');
    expect(precipMajority({ none: 200, snow: 0, rain: 100 })).toBe('none');
    expect(precipMajority({ none: 50, snow: 250, rain: 0 })).toBe('snow');
    expect(precipMajority({ none: 0, snow: 150, rain: 150 })).toBe('none');
  });
});

describe('the snowfall program: one source, uRain, the snow path unchanged', () => {
  // The pre-rain snow statements (Snowfall.tsx at e251223), each still present verbatim in the uRain 0 branch.
  const SNOW_VERT = [
    'float sp = 0.55 + 0.5 * aRand;',
    'vec3 p = position * uBox;',
    'p.y -= uTime * sp;',
    'p.x += uTime * (0.2 + 0.45 * uWind) + uSway * 0.32 * sin(uTime * (0.6 + aRand) + aRand * 41.0);',
    'p.z += uSway * 0.32 * cos(uTime * (0.45 + 0.7 * aRand) + position.x * 29.0);',
    'vec3 lo = uCenter - 0.5 * uBox;',
    'vec3 q = mod(p - lo, uBox);',
    'float fy = q.y / uBox.y;',
    'vA = smoothstep(0.0, 0.08, fy) * (1.0 - smoothstep(0.85, 1.0, fy));',
    'gl_Position = projectionMatrix * viewMatrix * vec4(lo + q, 1.0);',
    'gl_PointSize = uSize * (0.65 + 0.7 * fract(aRand * 7.31));',
  ];
  const SNOW_FRAG = ['float d = length(gl_PointCoord - 0.5);', '(1.0 - smoothstep(0.22, 0.5, d)) * vA * uOpacity;', 'if (a < 0.01) discard;', 'gl_FragColor = vec4(uColor, a);'];
  it('both stages declare uRain and keep every snow statement', () => {
    expect(VERT).toContain('uniform float uRain;');
    expect(FRAG).toContain('uniform float uRain;');
    for (const line of SNOW_VERT) expect(VERT, line).toContain(line);
    for (const line of SNOW_FRAG) expect(FRAG, line).toContain(line);
    // No new attribute, varying or texture: the same geometry and the same single program.
    expect(VERT.match(/attribute /g)).toHaveLength(1);
    expect(VERT.match(/varying /g)).toHaveLength(1);
    expect(FRAG).not.toMatch(/sampler2D|texture2D/);
  });
});

describe('wet ground: the third input of the combined colour pass', () => {
  it('wet = darker and slightly bluer; 0 leaves the colour exactly as before', () => {
    const o = [0, 0, 0];
    groundColourInto(o, 0, 0.4, 0.5, 0.3, 0, 0, 0);
    expect(o).toEqual([0.4, 0.5, 0.3]);
    const p = [0, 0, 0];
    groundColourInto(p, 0, 0.4, 0.5, 0.3, 0, 0);
    expect(p).toEqual(o);
    const w = [0, 0, 0];
    groundColourInto(w, 0, 0.4, 0.5, 0.3, 0, 0, 1);
    expect(w[0]).toBeCloseTo(0.4 * (1 - WET_DARKEN[0]), 6);
    expect(w[1]).toBeCloseTo(0.5 * (1 - WET_DARKEN[1]), 6);
    expect(w[2]).toBeCloseTo(0.3 * (1 - WET_DARKEN[2]), 6);
    // Bluer: blue keeps more than red and green.
    expect(w[2]! / 0.3).toBeGreaterThan(w[0]! / 0.4);
    expect(w[2]! / 0.3).toBeGreaterThan(w[1]! / 0.5);
    // Snow still lies on top of wet ground.
    const s = [0, 0, 0];
    groundColourInto(s, 0, 0.4, 0.5, 0.3, 1, 0, 1);
    expect(s[0]).toBeCloseTo(SNOW_RGB[0], 6);
  });
  it('the painter: one pass and one upload per wet step, ≤ every 2 s, by each vertex wet weight', () => {
    const n = 100;
    const base = new Float32Array(n * 3).fill(0.5);
    const weight = new Float32Array(n).fill(1);
    const out = base.slice();
    let uploads = 0;
    const p = new SnowCoverPainter(base, weight, out, () => uploads++, () => 0);
    p.wet = new Float32Array(n).fill(0.5);
    p.wet[0] = 1;
    p.frame(0, 0, 1, 0);
    expect(uploads).toBe(0); // dry: the baked colours
    p.frame(5000, 0, 1, 1);
    expect(uploads).toBe(1);
    expect(p.stats().wet).toBe(1);
    expect(out[0]).toBeCloseTo(0.5 * (1 - WET_DARKEN[0]), 6);
    expect(out[3]).toBeCloseTo(0.5 * (1 - WET_DARKEN[0] * 0.5), 6);
    for (let t = 5100; t < 9000; t += 100) p.frame(t, 0, 1, 1 - 0.4 / WET_STEPS); // same 1/20 step
    expect(uploads).toBe(1);
    p.frame(6000, 0, 1, 0.5);
    expect(uploads).toBe(1); // too soon after the last start
    p.frame(9000, 0, 1, 0.5);
    expect(uploads).toBe(2);
    p.frame(12_000, 0, 1, 0);
    expect(uploads).toBe(3);
    expect(Array.from(out)).toEqual(Array.from(base));
    expect(wetStep(0.05)).toBe(1);
    expect(wetStep(2)).toBe(WET_STEPS);
    // With snow cover too: the same single pass.
    p.frame(20_000, 1, 1, 1);
    expect(uploads).toBe(4);
    expect(out[0]).toBeCloseTo(0.5 * (1 - WET_DARKEN[0]) + (SNOW_RGB[0] - 0.5 * (1 - WET_DARKEN[0])) * MAX_BLEND, 5);
  });
  it('a painter without wet weights ignores wetness (no pass)', () => {
    let uploads = 0;
    const base = new Float32Array(30).fill(0.5);
    const p = new SnowCoverPainter(base, new Float32Array(10).fill(1), base.slice(), () => uploads++, () => 0);
    p.frame(5000, 0, 1, 1);
    expect(uploads).toBe(0);
  });
});

describe('the sky while it rains (CPU only)', () => {
  it('weatherLook: rain keeps the overcast haze and adds its own look; no rain, no key', () => {
    expect(weatherLook(null, { overcast: 0.8, snowfall: 0, rainfall: 0.8 })).toEqual({ haze: 0.6 * 0.8 * 0.45, snow: 0, rain: 0.8 });
    expect(weatherLook(null, { overcast: 0.5, snowfall: 0, rainfall: 0 })).toEqual({ haze: 0.6 * 0.5 * 0.45, snow: 0 });
    expect(weatherLook({ kind: 'rain', intensity: 0.5 }, { overcast: 0, snowfall: 0 })).toMatchObject({ rain: 0.5 });
  });
  it('applyWeather rain: greyer, denser fog, a dimmer sun', () => {
    const set = () => {
      env.night = 0;
      env.sunIntensity = 2;
      env.hemiIntensity = 1;
      env.fogColor.set('#e0d0a0');
      env.bgTop.set('#4060a0');
      env.bgBottom.set('#6080c0');
    };
    set();
    applyWeather({ haze: 0, snow: 0, rain: 1 });
    expect(env.sunIntensity).toBeCloseTo(1, 9);
    expect(env.fogDensity).toBeGreaterThan(2);
    // Greyer: the warm fog moved towards grey-blue (blue gains on red).
    expect(env.fogColor.b - env.fogColor.r).toBeGreaterThan(-0.2);
    set();
    applyWeather({ haze: 0, snow: 0 });
    expect(env.sunIntensity).toBe(2);
    expect(env.fogDensity).toBe(1);
  });
});

describe('the rain bed (audio)', () => {
  it('silent without rain; louder as it rains harder; muffled indoors (quieter, high end closed)', () => {
    expect(rainBedLevels(0, 0).gain).toBe(0);
    expect(rainBedLevels(1, 0)).toEqual({ gain: RAIN_BED_LEVEL, cutoffHz: RAIN_OPEN_HZ });
    expect(rainBedLevels(0.25, 0).gain).toBeCloseTo(RAIN_BED_LEVEL * 0.5, 9);
    expect(rainBedLevels(0.8, 0).gain).toBeGreaterThan(rainBedLevels(0.3, 0).gain);
    const inside = rainBedLevels(1, 1);
    expect(inside.gain).toBeCloseTo(RAIN_BED_LEVEL * RAIN_INDOOR_KEEP, 9);
    expect(inside.cutoffHz).toBeCloseTo(RAIN_INDOOR_HZ, 6);
    expect(rainBedLevels(1, 0.5).cutoffHz).toBeLessThan(RAIN_OPEN_HZ);
    expect(rainBedLevels(-1, 2)).toEqual({ gain: 0, cutoffHz: expect.closeTo(RAIN_INDOOR_HZ, 6) });
  });
});
