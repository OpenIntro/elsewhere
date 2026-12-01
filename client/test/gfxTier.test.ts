/**
 * Graphics tiers (phone GPU report: the world context was lost during the first frame on a
 * Pixel 10 Pro XL and Chrome then refused a new one): tier selection, the pixel-ratio / pixel-budget
 * maths, the step-down state machine and its persistence, the context gate and the diagnostics lines.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  EMPTY_MEMORY,
  GOOD_SESSION_MS,
  MIN_RECREATE_MS,
  PHONE_MAX_DPR,
  PHONE_MAX_PIXELS,
  PHONE_SHADOW_MAP,
  TIER_STORAGE_KEY,
  canvasPixels,
  createGfxTierStore,
  detectTier,
  effectiveDpr,
  effectiveQualityLevel,
  lowerTier,
  memoryCap,
  minTier,
  parseStored,
  resolveTier,
  tierQuality,
  tierReducer,
  tierSettings,
  type TierMemory,
} from '../src/game/gfxTier.js';
import { _resetRegistry, liveContexts, mountDelay, registerContext, releaseStale } from '../src/game/contextRegistry.js';
import { EMPTY_DIAGNOSTICS, diagnosticLines } from '../src/game/gfxDiagnostics.js';
import { QUALITY } from '../src/world/env.js';
import { reportClientError, useClientErrors } from '../src/game/clientErrors.js';

describe('tier selection', () => {
  it('detects phone on phones and high elsewhere', () => {
    expect(detectTier(true)).toBe('phone');
    expect(detectTier(false)).toBe('high');
  });
  it('orders tiers high > phone > safe', () => {
    expect(lowerTier('high')).toBe('phone');
    expect(lowerTier('phone')).toBe('safe');
    expect(lowerTier('safe')).toBe('safe');
    expect(minTier('high', 'phone')).toBe('phone');
    expect(minTier('safe', 'high')).toBe('safe');
    expect(minTier('phone', null)).toBe('phone');
  });
  it('auto follows the device; a choice wins; the memory caps both', () => {
    expect(resolveTier('auto', true, EMPTY_MEMORY)).toEqual({ tier: 'phone', choice: 'auto', reason: 'auto' });
    expect(resolveTier('auto', false, EMPTY_MEMORY)).toEqual({ tier: 'high', choice: 'auto', reason: 'auto' });
    expect(resolveTier('high', true, EMPTY_MEMORY)).toEqual({ tier: 'high', choice: 'high', reason: 'chosen' });
    expect(resolveTier('safe', false, EMPTY_MEMORY).tier).toBe('safe');
    const capped: TierMemory = { ...EMPTY_MEMORY, cap: 'safe' };
    expect(resolveTier('auto', true, capped)).toEqual({ tier: 'safe', choice: 'auto', reason: 'stepped-down' });
    expect(resolveTier('high', false, { ...EMPTY_MEMORY, cap: 'phone' }).reason).toBe('stepped-down');
  });
});

describe('what each tier sets', () => {
  it('high is the quality level unchanged', () => {
    const t = tierSettings('high');
    expect(t).toMatchObject({ maxDpr: Infinity, maxPixels: Infinity, shadows: true, antialias: true, post: true, powerPreference: 'high-performance' });
    for (const q of ['low', 'medium', 'high'] as const) expect(tierQuality(QUALITY[q], QUALITY.low, 'high')).toBe(QUALITY[q]);
    expect(effectiveQualityLevel('high', 'high')).toBe('high');
  });
  it('phone: dpr ≤ 2, pixel budget, small shadow map, no MSAA, no vignette', () => {
    const t = tierSettings('phone');
    expect(t).toMatchObject({ maxDpr: PHONE_MAX_DPR, maxPixels: PHONE_MAX_PIXELS, antialias: false, post: false, powerPreference: 'default', shadows: true });
    const q = tierQuality(QUALITY.high, QUALITY.low, 'phone');
    expect(q.shadowMapSize).toBe(PHONE_SHADOW_MAP);
    expect(q.pixelRatioCap).toBe(2);
    expect(q.post).toBe(false);
    expect(q.density).toBe(QUALITY.high.density); // scene content unchanged
    expect(tierQuality(QUALITY.medium, QUALITY.low, 'phone').pixelRatioCap).toBe(1.5);
    expect(effectiveQualityLevel('medium', 'phone')).toBe('medium');
  });
  it('safe: dpr 1, no shadows, no MSAA, the low profile, default power, no caveat failure, no second context', () => {
    const t = tierSettings('safe');
    expect(t).toMatchObject({ maxDpr: 1, shadows: false, antialias: false, post: false, powerPreference: 'default', failIfMajorPerformanceCaveat: false, previewCanvasInWorld: false });
    const q = tierQuality(QUALITY.high, QUALITY.low, 'safe');
    expect(q.level).toBe('low');
    expect(q.shadows).toBe(false);
    expect(q.pointLights).toBe(0);
    expect(q.pixelRatioCap).toBe(1);
    expect(effectiveQualityLevel('high', 'safe')).toBe('low');
  });
});

describe('pixel ratio and pixel budget', () => {
  it('owner device (1344×2992 at ~3.5, i.e. 384×855 CSS px): phone tier caps the ratio', () => {
    // medium level caps at 1.5, high at 2: both well under the 2.5 MP budget on this screen
    expect(effectiveDpr(3.5, 1.5, 2, PHONE_MAX_PIXELS, 384, 855)).toBe(1.5);
    expect(effectiveDpr(3.5, 2, 2, PHONE_MAX_PIXELS, 384, 855)).toBe(2);
    expect(canvasPixels(384, 855, 2)).toEqual({ width: 768, height: 1710 });
    // uncapped (what the device would ask for): 4.0 MP
    const full = canvasPixels(384, 855, 3.5);
    expect(full.width * full.height).toBeGreaterThan(4e6);
  });
  it('the pixel budget lowers the ratio on a big viewport', () => {
    const dpr = effectiveDpr(3, 2, 2, PHONE_MAX_PIXELS, 1024, 1366); // a tablet-sized touch screen
    const { width, height } = canvasPixels(1024, 1366, dpr);
    expect(width * height).toBeLessThanOrEqual(PHONE_MAX_PIXELS);
    expect(dpr).toBeLessThan(2);
    expect(dpr).toBeGreaterThan(1);
  });
  it('never above the device ratio, never below 0.5, bad input is 1', () => {
    expect(effectiveDpr(1, 2, 2, PHONE_MAX_PIXELS, 400, 800)).toBe(1);
    expect(effectiveDpr(3, 2, 2, 1000, 400, 800)).toBe(0.5);
    expect(effectiveDpr(Number.NaN, 2, 2, Infinity, 400, 800)).toBe(1);
    expect(effectiveDpr(0, 2, 2, Infinity, 400, 800)).toBe(1);
    expect(effectiveDpr(3.5, 1, 1, Infinity, 384, 855)).toBe(1); // safe
  });
});

describe('step-down state machine', () => {
  it('a fault steps down one tier at a time and stops at safe (exhausted)', () => {
    let m = tierReducer(EMPTY_MEMORY, { type: 'fault', tier: 'high', kind: 'context-lost', at: 1 });
    expect(m.cap).toBe('phone');
    expect(resolveTier('auto', false, m).tier).toBe('phone');
    m = tierReducer(m, { type: 'fault', tier: 'phone', kind: 'webgl', at: 2 });
    expect(m.cap).toBe('safe');
    expect(m.exhausted).toBe(false);
    m = tierReducer(m, { type: 'fault', tier: 'safe', kind: 'webgl', at: 3 });
    expect(m.cap).toBe('safe');
    expect(m.exhausted).toBe(true);
    expect(m.faults).toBe(3);
    expect(m.last).toEqual({ tier: 'safe', kind: 'webgl', at: 3 });
  });
  it('the owner sequence (shader error, lost, not back): Try again remounts at safe', () => {
    let m = tierReducer(EMPTY_MEMORY, { type: 'trouble', tier: 'phone', kind: 'shader' });
    m = tierReducer(m, { type: 'trouble', tier: 'phone', kind: 'context-lost' });
    expect(memoryCap(m)).toBe('safe'); // a page killed now starts at safe next time
    m = tierReducer(m, { type: 'fault', tier: 'phone', kind: 'context-lost', at: 5 });
    expect(resolveTier('auto', true, m)).toEqual({ tier: 'safe', choice: 'auto', reason: 'stepped-down' });
  });
  it('a healthy session settles a pending fault and keeps that tier for the next visit', () => {
    let m = tierReducer(EMPTY_MEMORY, { type: 'trouble', tier: 'phone', kind: 'context-lost' });
    // next visit: the pending loss lowers this mount
    expect(resolveTier('auto', true, m).tier).toBe('safe');
    m = tierReducer(m, { type: 'healthy', tier: 'safe' });
    expect(m.pending).toBeNull();
    expect(m.good).toBe('safe');
    expect(resolveTier('auto', true, m).tier).toBe('safe');
  });
  it('a restored loss at a tier that then stays healthy keeps that tier', () => {
    let m = tierReducer(EMPTY_MEMORY, { type: 'trouble', tier: 'phone', kind: 'context-lost' });
    m = tierReducer(m, { type: 'healthy', tier: 'phone' });
    expect(resolveTier('auto', true, m).tier).toBe('phone');
    expect(resolveTier('auto', false, m).tier).toBe('phone'); // the cap never rises by itself
  });
  it('reset (a mode picked in Settings) forgets everything', () => {
    const m = tierReducer({ ...EMPTY_MEMORY, cap: 'safe', faults: 2, exhausted: true }, { type: 'reset' });
    expect(m).toEqual(EMPTY_MEMORY);
  });
  it('timing constants are sane', () => {
    expect(GOOD_SESSION_MS).toBeGreaterThanOrEqual(30_000);
    expect(MIN_RECREATE_MS).toBeGreaterThanOrEqual(1000);
  });
});

describe('persistence', () => {
  const mem = () => {
    const data = new Map<string, string>();
    return { data, get: (k: string) => data.get(k) ?? null, set: (k: string, v: string) => void data.set(k, v) };
  };
  it('parses what it stores and ignores junk', () => {
    expect(parseStored(null)).toEqual({ choice: 'auto', memory: EMPTY_MEMORY });
    expect(parseStored('{nope')).toEqual({ choice: 'auto', memory: EMPTY_MEMORY });
    expect(parseStored('{"choice":"ultra","memory":{"cap":"x","faults":-3}}')).toEqual({ choice: 'auto', memory: EMPTY_MEMORY });
    const m: TierMemory = { cap: 'safe', pending: { tier: 'phone', kind: 'shader' }, good: 'phone', faults: 1, last: { tier: 'phone', kind: 'context-lost', at: 9 }, exhausted: false };
    expect(parseStored(JSON.stringify({ choice: 'phone', memory: m }))).toEqual({ choice: 'phone', memory: m });
  });
  it('the store steps down, survives a reload and a Settings pick clears it', () => {
    const s = mem();
    const a = createGfxTierStore(s, true);
    expect(a.getState().mount().tier).toBe('phone');
    a.getState().dispatch({ type: 'fault', tier: 'phone', kind: 'context-lost', at: 1 });
    expect(a.getState().mount()).toMatchObject({ tier: 'safe', reason: 'stepped-down' });
    const b = createGfxTierStore(s, true); // next visit
    expect(b.getState().mount().tier).toBe('safe');
    b.getState().setChoice('auto');
    expect(b.getState().mount()).toMatchObject({ tier: 'phone', reason: 'auto' });
    expect(JSON.parse(s.data.get(TIER_STORAGE_KEY)!).memory.cap).toBeNull();
  });
  it('no storage (blocked: safeStorage reads null, drops writes): detection, and step-down within the page', () => {
    const st = createGfxTierStore({ get: () => null, set: () => undefined }, false);
    expect(st.getState().mount().tier).toBe('high');
    st.getState().dispatch({ type: 'fault', tier: 'high', kind: 'webgl', at: 1 });
    expect(st.getState().mount().tier).toBe('phone');
  });
});

describe('context gate', () => {
  afterEach(() => _resetRegistry());
  const fakeGl = () => {
    let lost = false;
    return { getContext: () => ({ isContextLost: () => lost }), forceContextLoss: () => void (lost = true), lose: () => (lost = true) };
  };
  it('waits for other contexts, then for the gap after their release', () => {
    expect(mountDelay(1, 0, 400, 100, 3000)).toBeNull();
    expect(mountDelay(1, 0, 400, 3000, 3000)).toBe(400); // gave up waiting
    expect(mountDelay(0, 100, 400, 200, 3000)).toBe(300);
    expect(mountDelay(0, Infinity, 400, 0, 3000)).toBe(0);
  });
  it('an unmounted preview still alive after the grace period is force-released', () => {
    const g = fakeGl();
    const unregister = registerContext('preview', g);
    expect(liveContexts('world', 0)).toEqual(['preview']);
    unregister();
    expect(releaseStale(250, -1e9)).toBe(0); // inside the grace period (time before the unmount)
    expect(releaseStale(250, performance.now() + 1000)).toBe(1);
    expect(liveContexts('world')).toEqual([]);
  });
  it('a mounted world context does not block itself; an unmounted one does', () => {
    const g = fakeGl();
    const unregister = registerContext('world', g);
    expect(liveContexts('world')).toEqual([]);
    unregister();
    expect(liveContexts('world')).toEqual(['world']);
    g.lose();
    expect(liveContexts('world')).toEqual([]);
  });
});

describe('diagnostics lines', () => {
  afterEach(() => useClientErrors.getState().clear());
  it('owner-like failure: tier, ratios, canvas, GPU, loss before shader error, status', () => {
    const lines = diagnosticLines({
      ...EMPTY_DIAGNOSTICS,
      tier: 'phone',
      tierReason: 'auto',
      deviceDpr: 3.5,
      dpr: 1.5,
      canvas: { width: 576, height: 1282 },
      shadowMap: 512,
      antialias: false,
      webgl: 2,
      renderer: 'ANGLE (Imagination Technologies, PowerVR D-Series DXT-48-1536, OpenGL ES 3.2)',
      maxTexture: 8192,
      shaderErrors: 1,
      lostBeforeShader: { event: false, lostNow: true },
      lostStatus: '',
    });
    expect(lines[0]).toBe('tier phone (auto) · dpr 3.5 → 1.5 · canvas 576×1282 (0.74 MP)');
    expect(lines[1]).toContain('WebGL2');
    expect(lines[1]).toContain('PowerVR');
    expect(lines[1]).toContain('max texture 8192');
    expect(lines[1]).toContain('shadows 512 · MSAA off');
    expect(lines[2]).toContain('context-lost event before: no; context lost then: yes');
    expect(lines[2]).toContain('lost status: (none given)');
  });
  it('creation failure without a context', () => {
    const lines = diagnosticLines({ ...EMPTY_DIAGNOSTICS, tier: 'safe', tierReason: 'stepped-down', deviceDpr: 3.5, dpr: 1, creationStatus: '' });
    expect(lines[0]).toContain('tier safe (stepped-down)');
    expect(lines[1]).toBe('no WebGL context');
    expect(lines[2]).toBe('creation status: (none given)');
  });
  it('the client error report carries the lines (and nothing personal)', () => {
    const e = reportClientError('context-lost', 'The graphics context was lost and did not come back.', 'world', ['tier phone (auto) · dpr 3.5 → 1.5']);
    expect(e?.details).toEqual(['tier phone (auto) · dpr 3.5 → 1.5']);
    expect(Object.keys(e!).sort()).toEqual(['at', 'details', 'kind', 'message', 'where']);
  });
});
