/**
 * Cycle 08w (Brief SN): snow on screen — the falling-snow layer's counts and phone gate
 * (client/src/world/Snowfall.tsx), the ground cover's per-vertex amount, quantisation and chunked
 * recolour (client/src/world/snowCover.ts), the sky mapping (env.ts weatherLook / applyWeather), and
 * hard constraint 2: on `phone` and `safe` every patch() material's program source is byte-identical to
 * the base commit's (hashes taken at 8aaa901, before the snow tops existed).
 */
import { createHash } from 'node:crypto';
import { Color, MeshStandardMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { pieceGlassMaterial, pieceMaterial } from '../src/build/materials.js';
import { currentTier, useGfxTier } from '../src/game/gfxTier.js';
import { applyWeather, env, uniforms, weatherLook } from '../src/world/env.js';
import * as W from '../src/world/materials.js';
import { PHONE_DELAY_MS, SNOWFALL_SHADER, SNOW_CAPS, layerLook, snowGate, snowMayShow, snowParticleCount, type SnowGateInput } from '../src/world/Snowfall.js';
import { COVER_STEPS, MAX_BLEND, RECOLOUR_MIN_MS, SNOW_RGB, SnowCoverPainter, coverStep, quantiseCover, snowAmountAt } from '../src/world/snowCover.js';

describe('falling snow: particle counts', () => {
  it('caps by tier at intensity 1: high 2400, phone 600, safe 0', () => {
    expect(snowParticleCount('high', 1, false, true)).toBe(2400);
    expect(snowParticleCount('phone', 1, false, true)).toBe(600);
    expect(snowParticleCount('safe', 1, false, true)).toBe(0);
    expect(SNOW_CAPS).toEqual({ high: 2400, phone: 600, safe: 0 });
  });
  it('scales with intensity, never above the cap, 0 without snow', () => {
    expect(snowParticleCount('high', 0.5, false, true)).toBe(1200);
    expect(snowParticleCount('phone', 0.25, false, true)).toBe(150);
    expect(snowParticleCount('high', 0, false, true)).toBe(0);
    expect(snowParticleCount('high', 7, false, true)).toBe(2400);
    expect(snowParticleCount('phone', -1, false, true)).toBe(0);
    for (let i = 0; i <= 20; i++) for (const t of ['high', 'phone', 'safe'] as const) expect(snowParticleCount(t, i / 20, false, true)).toBeLessThanOrEqual(SNOW_CAPS[t]);
  });
  it('reduced motion halves the flakes; the setting off draws none', () => {
    expect(snowParticleCount('high', 1, true, true)).toBe(1200);
    expect(snowParticleCount('phone', 1, true, true)).toBe(300);
    expect(snowParticleCount('high', 1, false, false)).toBe(0);
    expect(snowParticleCount('phone', 1, true, false)).toBe(0);
  });
});

describe('falling snow: the creation gate', () => {
  const base: SnowGateInput = { tier: 'high', enabled: true, snowfall: 1, msSinceFirstFrame: 100, pendingTrouble: false, particlesOnPhones: true };
  const g = (p: Partial<SnowGateInput>) => snowGate({ ...base, ...p });
  it('never in the first frame, on any tier', () => {
    for (const tier of ['high', 'phone', 'safe'] as const) {
      expect(g({ tier, msSinceFirstFrame: null })).not.toBe('open');
      expect(g({ tier, msSinceFirstFrame: 0 })).not.toBe('open');
    }
  });
  it('high: as soon as snowfall > 0.01 after the first frame', () => {
    expect(g({})).toBe('open');
    expect(g({ msSinceFirstFrame: 16 })).toBe('open');
    expect(g({ snowfall: 0.01 })).toBe('no-snow');
    expect(g({ snowfall: 0.011 })).toBe('open');
    // GPU trouble and the phone switch are phone rules
    expect(g({ pendingTrouble: true, particlesOnPhones: false })).toBe('open');
  });
  it('phone: snowfall, ≥ 8 s after the first frame, no pending trouble, particlesOnPhones', () => {
    const p = (q: Partial<SnowGateInput>) => g({ tier: 'phone', msSinceFirstFrame: PHONE_DELAY_MS, ...q });
    expect(PHONE_DELAY_MS).toBe(8000);
    expect(p({})).toBe('open');
    expect(p({ msSinceFirstFrame: 7999 })).toBe('too-soon');
    expect(p({ msSinceFirstFrame: 1 })).toBe('too-soon');
    expect(p({ pendingTrouble: true })).toBe('gpu-trouble');
    expect(p({ particlesOnPhones: false })).toBe('phone-particles-off');
    expect(p({ snowfall: 0 })).toBe('no-snow');
    expect(p({ msSinceFirstFrame: 60_000 })).toBe('open');
  });
  it('safe: never; the setting off: never', () => {
    for (const ms of [1, 8000, 600_000]) expect(g({ tier: 'safe', msSinceFirstFrame: ms })).toBe('safe-tier');
    for (const tier of ['high', 'phone', 'safe'] as const) expect(g({ tier, enabled: false, msSinceFirstFrame: 60_000 })).toBe('setting-off');
  });
  it('a created layer shows on phones only while the server allows it, never on safe', () => {
    expect(snowMayShow('high', false)).toBe(true);
    expect(snowMayShow('phone', true)).toBe(true);
    expect(snowMayShow('phone', false)).toBe(false);
    expect(snowMayShow('safe', true)).toBe(false);
  });
});

describe('snow on the ground: amount per vertex', () => {
  it('flat grass > plaza > steep slope; 0 at cover 0; never above the cover', () => {
    const grass = snowAmountAt(1, 0, 1, 0.8);
    const plaza = snowAmountAt(1, 1, 1, 0.8);
    const steep = snowAmountAt(0.45, 0, 1, 0.8);
    expect(grass).toBeGreaterThan(plaza);
    expect(plaza).toBeGreaterThan(steep);
    expect(steep).toBe(0);
    expect(plaza).toBeCloseTo(0.8 * 0.35, 6);
    for (const ny of [0, 0.5, 0.7, 0.9, 1]) for (const pv of [0, 0.5, 1]) for (const nz of [0, 0.5, 1]) {
      expect(snowAmountAt(ny, pv, nz, 0)).toBe(0);
      for (const c of [0.1, 0.5, 1]) {
        const a = snowAmountAt(ny, pv, nz, c);
        expect(a).toBeGreaterThanOrEqual(0);
        expect(a).toBeLessThanOrEqual(c);
      }
    }
    // linear in the cover (the terrain precomputes the weight at cover 1)
    expect(snowAmountAt(0.9, 0.3, 0.7, 0.5)).toBeCloseTo(snowAmountAt(0.9, 0.3, 0.7, 1) * 0.5, 9);
  });
  it('quantises the cover to 1/32 steps', () => {
    expect(COVER_STEPS).toBe(32);
    expect(coverStep(0)).toBe(0);
    expect(coverStep(1)).toBe(32);
    expect(coverStep(0.7)).toBe(22);
    expect(quantiseCover(0.7)).toBe(22 / 32);
    expect(coverStep(0.5 + 0.4 / 32)).toBe(16);
    expect(coverStep(-1)).toBe(0);
    expect(coverStep(3)).toBe(32);
  });
});

describe('snow on the ground: the chunked recolour', () => {
  function rig(n: number, budgetMs = 3, msPerCall = 0) {
    const base = new Float32Array(n * 3).fill(0.3);
    const weight = new Float32Array(n).fill(1);
    const out = base.slice();
    let t = 0;
    let uploads = 0;
    const clock = () => (t += msPerCall);
    const p = new SnowCoverPainter(base, weight, out, () => uploads++, clock, budgetMs);
    return { p, out, base, uploads: () => uploads };
  }
  it('uploads once per step change, at most every 2 s, never when the step is unchanged', () => {
    const r = rig(1000);
    r.p.frame(0, 0);
    expect(r.uploads()).toBe(0); // step 0 is what the baked colours show
    r.p.frame(10_000, 0.5);
    expect(r.uploads()).toBe(1);
    expect(r.p.appliedStep).toBe(16);
    for (let t = 10_100; t < 30_000; t += 100) r.p.frame(t, 0.5 + 0.3 / 32); // same quantised step
    expect(r.uploads()).toBe(1);
    r.p.frame(30_000, 0.75);
    expect(r.uploads()).toBe(2);
    r.p.frame(30_500, 0.25); // too soon after the last start
    r.p.frame(31_999, 0.25);
    expect(r.uploads()).toBe(2);
    r.p.frame(32_000, 0.25);
    expect(r.uploads()).toBe(3);
    expect(RECOLOUR_MIN_MS).toBe(2000);
    expect(r.p.steps).toBe(3);
  });
  it('blends towards snow by step × weight; cover 0 gives the baked colours back', () => {
    const r = rig(10);
    r.p.frame(5000, 1);
    expect(r.out[0]).toBeCloseTo(0.3 + (SNOW_RGB[0] - 0.3) * MAX_BLEND, 5);
    r.p.frame(9000, 0);
    expect(Array.from(r.out)).toEqual(Array.from(r.base));
  });
  it('spreads a pass over frames within the CPU budget and uploads only at its end', () => {
    // every clock read advances 1 ms: a 3 ms budget allows a few 1,024-vertex chunks per frame
    const r = rig(50_000, 3, 1);
    r.p.frame(5000, 1);
    expect(r.uploads()).toBe(0);
    expect(r.p.busy).toBe(true);
    let frames = 1;
    while (r.p.busy && frames < 200) {
      r.p.frame(5000 + frames * 16, 1);
      frames++;
    }
    expect(r.p.busy).toBe(false);
    expect(frames).toBeGreaterThan(5);
    expect(r.uploads()).toBe(1);
    expect(r.p.stats().applied).toBe(1);
  });
});

describe('the sky while it snows (applyWeather mapping, CPU only)', () => {
  it('maps the dev override and the server weather', () => {
    const none = { overcast: 0, snowfall: 0 };
    expect(weatherLook(null, none)).toEqual({ haze: 0, snow: 0 });
    expect(weatherLook({ kind: 'haze', intensity: 1 }, none)).toEqual({ haze: 0.45, snow: 0 });
    expect(weatherLook({ kind: 'fog', intensity: 0.5 }, none)).toEqual({ haze: 0.5, snow: 0 });
    expect(weatherLook({ kind: 'snow', intensity: 0.7 }, { overcast: 0, snowfall: 0 })).toEqual({ haze: 0, snow: 0.7 });
    expect(weatherLook({ kind: 'clear', intensity: 1 }, { overcast: 1, snowfall: 1 })).toEqual({ haze: 0, snow: 0 }); // the override wins
    // overcast = haze at 0.6 × intensity
    expect(weatherLook(null, { overcast: 0.5, snowfall: 0 }).haze).toBeCloseTo(0.45 * 0.6 * 0.5, 9);
    expect(weatherLook({ kind: 'overcast', intensity: 0.5 }, none).haze).toBeCloseTo(0.45 * 0.6 * 0.5, 9);
    // snowing: the snow part is not counted twice as overcast
    expect(weatherLook(null, { overcast: 0.8, snowfall: 0.8 })).toEqual({ haze: 0, snow: 0.8 });
    const mid = weatherLook(null, { overcast: 0.7, snowfall: 0.4 });
    expect(mid.snow).toBe(0.4);
    expect(mid.haze).toBeCloseTo(0.45 * 0.6 * 0.3, 9);
  });
  it('snow: paler fog, sun × (1 − 0.35 s), hemisphere + 10 %', () => {
    const set = () => {
      env.night = 0;
      env.sunIntensity = 2;
      env.hemiIntensity = 1;
      env.fogColor.set('#808080');
      env.bgTop.set('#4060a0');
      env.bgBottom.set('#6080c0');
    };
    set();
    applyWeather({ haze: 0, snow: 0 });
    expect(env.sunIntensity).toBe(2);
    expect(env.fogDensity).toBe(1);
    set();
    const fog0 = env.fogColor.r;
    applyWeather({ haze: 0, snow: 1 });
    expect(env.sunIntensity).toBeCloseTo(2 * 0.65, 9);
    expect(env.hemiIntensity).toBeCloseTo(1.1, 9);
    expect(env.fogColor.r).toBeGreaterThan(fog0);
    expect(env.fogDensity).toBeGreaterThan(1);
  });
});

/**
 * Program source hashes (sha256 of vertex + "\n/*frag*\/\n" + fragment, first 16 hex) of every patch()
 * material, built from three's standard shader at the base commit 8aaa901, before this brief.
 */
const BASE_HASHES: Record<string, string> = {
  solidMaterial: '0746f48969864e39',
  glazedMaterial: '91bac38d13a571f5',
  foliageMaterial: '736349db4340d440',
  plantMaterial: 'a83d409942cc89ae',
  staticPlantMaterial: 'cd999842776d9e74',
  barkMaterial: '22df5a56cf56a7fe',
  windowMaterial: 'a4693732131a2e5a',
  solidCutMaterial: '322438948587aa7b',
  glazedCutMaterial: '5445c318172c6476',
  staticPlantCutMaterial: '80b4fd7a7f9dec8d',
  windowCutMaterial: 'c1b3424f871345c3',
  pieceMaterial: 'd1beb2de8ed28c7a',
  pieceGlassMaterial: '2f1048367ca605a6',
  signPaint: 'b5fce5aeba7d09fe',
  signCutPaint: 'f566210d6209dae2',
  waterBase: 'f7f730426f5d9bd5',
};
const BASE_KEYS: Record<string, string> = {
  solidMaterial: '{"paint":1,"rim":0.22}',
  foliageMaterial: '{"paint":1.2,"wind":0.006,"rim":0.35,"occlude":true}',
  solidCutMaterial: '{"paint":1,"rim":0.22,"cut":true}',
  windowCutMaterial: '{"extraFrag":"window","cut":true}',
  pieceMaterial: 'build-fade-cut-clay',
};

function materials(): Record<string, MeshStandardMaterial> {
  return {
    solidMaterial: W.solidMaterial,
    glazedMaterial: W.glazedMaterial,
    foliageMaterial: W.foliageMaterial,
    plantMaterial: W.plantMaterial,
    staticPlantMaterial: W.staticPlantMaterial,
    barkMaterial: W.barkMaterial,
    windowMaterial: W.windowMaterial,
    solidCutMaterial: W.solidCutMaterial,
    glazedCutMaterial: W.glazedCutMaterial,
    staticPlantCutMaterial: W.staticPlantCutMaterial,
    windowCutMaterial: W.windowCutMaterial,
    pieceMaterial,
    pieceGlassMaterial,
    // the patch() calls of signs.ts and Water.tsx (made inside functions there)
    signPaint: W.patch(new MeshStandardMaterial(), { paint: 0.5 }),
    signCutPaint: W.patch(new MeshStandardMaterial(), { paint: 0.5, cut: true }),
    waterBase: W.patch(new MeshStandardMaterial(), { paint: 1.4, rim: 0.2 }),
  };
}
const hash = (s: { vertexShader: string; fragmentShader: string }) => createHash('sha256').update(`${s.vertexShader}\n/*frag*/\n${s.fragmentShader}`).digest('hex').slice(0, 16);
const lines = (s: { vertexShader: string; fragmentShader: string }) => s.vertexShader.split('\n').length + s.fragmentShader.split('\n').length;

describe('hard constraint 2: phone / safe shaders byte-identical to the base commit', () => {
  it('every patch() material on phone and safe: same source, same cache key, no snow uniform', () => {
    const m = materials();
    expect(Object.keys(m).sort()).toEqual(Object.keys(BASE_HASHES).sort());
    for (const tier of ['phone', 'safe'] as const) {
      for (const [name, mat] of Object.entries(m)) {
        const src = W.programSource(mat, tier);
        expect(hash(src), `${name} on ${tier}`).toBe(BASE_HASHES[name]);
        expect(src.uniforms).not.toContain('uSnowCover');
        expect(src.vertexShader + src.fragmentShader).not.toContain('Snow');
        if (BASE_KEYS[name]) expect(src.key, `${name} key on ${tier}`).toBe(BASE_KEYS[name]);
      }
    }
  });
  it('high: the tops snippet (≤ 8 GLSL lines) on every non-glass material, keyed in the program cache key', () => {
    for (const [name, mat] of Object.entries(materials())) {
      const hi = W.programSource(mat, 'high');
      const lo = W.programSource(mat, 'phone');
      const glass = name.startsWith('window') || name === 'pieceGlassMaterial';
      if (glass) {
        expect(hash(hi), name).toBe(hash(lo));
        continue;
      }
      expect(hi.uniforms, name).toContain('uSnowCover');
      expect(hi.fragmentShader, name).toContain('uSnowCover');
      expect(lines(hi) - lines(lo), name).toBeLessThanOrEqual(8);
      if (!name.startsWith('piece')) expect(hi.key, name).toBe(`${lo.key}|snow`);
    }
  });
  it('snow starting or stopping never changes a program (no recompile): only the uniform moves', () => {
    const before = Object.values(materials()).map((m) => W.programSource(m, 'high'));
    uniforms.uSnowCover.value = 0.9;
    const after = Object.values(materials()).map((m) => W.programSource(m, 'high'));
    uniforms.uSnowCover.value = 0;
    expect(after.map(hash)).toEqual(before.map(hash));
    expect(after.map((s) => s.key)).toEqual(before.map((s) => s.key));
  });
});

describe('deviation fix: a session stepped down from high gets the base shaders on its new context', () => {
  it('high at load → tops; a fault steps the next mount down to phone → base sources and keys, and they stay off', () => {
    const store = useGfxTier.getState();
    store.setChoice('auto');
    expect(useGfxTier.getState().mount().tier).toBe('high'); // node: not a phone
    const live = () => Object.entries(materials()).map(([n, m]) => [n, W.programSource(m)] as const);
    for (const [n, src] of live()) if (!n.startsWith('window') && n !== 'pieceGlassMaterial') expect(src.uniforms, n).toContain('uSnowCover');
    // A world fault at high: "Try again" remounts (a new WebGL context, programs compiled afresh) at phone.
    useGfxTier.getState().dispatch({ type: 'fault', tier: 'high', kind: 'context-lost', at: Date.now() });
    expect(useGfxTier.getState().mount().tier).toBe('phone');
    expect(currentTier()).toBe('phone');
    for (const [n, src] of live()) {
      expect(hash(src), n).toBe(BASE_HASHES[n]);
      if (BASE_KEYS[n]) expect(src.key, n).toBe(BASE_KEYS[n]);
    }
    // Back to high in the same page (a mode picked in Settings): the tops stay off until the next load.
    useGfxTier.getState().setChoice('high');
    expect(useGfxTier.getState().mount().tier).toBe('high');
    for (const [n, src] of live()) expect(hash(src), n).toBe(BASE_HASHES[n]);
    useGfxTier.getState().setChoice('auto');
  });
});

describe('Brief RA: the creation gate with rain (same rules, density = max(snowfall, rainfall))', () => {
  const base: SnowGateInput = { tier: 'high', enabled: true, snowfall: 0, rainfall: 0.8, msSinceFirstFrame: 100, pendingTrouble: false, particlesOnPhones: true };
  it('rain alone opens the gate on high; nothing falling keeps it shut', () => {
    expect(snowGate(base)).toBe('open');
    expect(snowGate({ ...base, rainfall: 0 })).toBe('no-snow');
    expect(snowGate({ ...base, rainfall: undefined })).toBe('no-snow');
    expect(snowGate({ ...base, rainfall: 0.005 })).toBe('no-snow');
    expect(snowGate({ ...base, snowfall: 0.5, rainfall: 0 })).toBe('open');
  });
  it('hard constraint 4: phone rules unchanged in rain (8 s, no GPU trouble, server switch); never on safe; never the first frame', () => {
    const phone = { ...base, tier: 'phone' as const };
    expect(snowGate({ ...phone, msSinceFirstFrame: PHONE_DELAY_MS - 1 })).toBe('too-soon');
    expect(snowGate({ ...phone, msSinceFirstFrame: PHONE_DELAY_MS })).toBe('open');
    expect(snowGate({ ...phone, msSinceFirstFrame: 60_000, particlesOnPhones: false })).toBe('phone-particles-off');
    expect(snowGate({ ...phone, msSinceFirstFrame: 60_000, pendingTrouble: true })).toBe('gpu-trouble');
    expect(snowGate({ ...base, tier: 'safe', msSinceFirstFrame: 60_000 })).toBe('safe-tier');
    expect(snowGate({ ...base, msSinceFirstFrame: 0 })).toBe('first-frame');
    expect(snowGate({ ...base, msSinceFirstFrame: null })).toBe('first-frame');
    expect(snowGate({ ...base, enabled: false })).toBe('setting-off');
    expect(snowMayShow('phone', false)).toBe(false);
    expect(snowMayShow('safe', true)).toBe(false);
  });
  it('rain uses the snow caps', () => {
    expect(snowParticleCount('high', Math.max(0, 1), false, true)).toBe(SNOW_CAPS.high);
    expect(snowParticleCount('phone', Math.max(0, 1), false, true)).toBe(600);
    expect(snowParticleCount('safe', 1, false, true)).toBe(0);
  });
});

describe('Brief SL: the snowfall shaders never change; snow looks exactly as before', () => {
  it('the layer shader sources hash to the cycle 09 value (uniform values and constants only)', () => {
    const h = createHash('sha256').update(`${SNOWFALL_SHADER.vertex}\n----\n${SNOWFALL_SHADER.fragment}`).digest('hex');
    expect(h).toBe('25a344448104b5f804d5a0e279824f49721434e0e3fd6fe9c573349fd6e113f1');
  });
  it('with uRain 0 every tier gets the snow uniforms (colour, opacity 0.9, size) as before; rain changes them', () => {
    const c = new Color();
    for (const tier of ['high', 'phone', 'safe'] as const) {
      for (const night of [0, 0.4, 1]) {
        expect(layerLook(tier, 0, night, 3.6, c)).toEqual({ opacity: 0.9, size: 3.6 });
        const snow = new Color(0.95, 0.97, 1.0).lerp(new Color(0.4, 0.44, 0.58), night);
        expect([c.r, c.g, c.b]).toEqual([snow.r, snow.g, snow.b]);
      }
    }
    // Rain by day: darker, bluer streaks, opacity 0.9 × 0.9, bigger on phones only.
    expect(layerLook('high', 1, 0, 3.6, c)).toEqual({ opacity: 0.9 * 0.9, size: 3.6 });
    expect([c.r, c.g, c.b]).toEqual([0.45, 0.52, 0.62]);
    expect(layerLook('phone', 1, 0, 3.6, c).size).toBeCloseTo(3.6 * 1.4, 9);
    expect(layerLook('phone', 0.5, 0, 3.6, c).size).toBeCloseTo(3.6 * 1.2, 9);
  });
});
