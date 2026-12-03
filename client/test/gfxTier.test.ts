/**
 * Graphics tiers (phone GPU report: the world context was lost during the first frame on a
 * Pixel 10 Pro XL and Chrome then refused a new one): tier selection, the pixel-ratio / pixel-budget
 * maths, the step-down state machine and its persistence, the context gate and the diagnostics lines.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  CAP_EXPIRY_MS,
  EMPTY_MEMORY,
  HEALTHY_SESSIONS_TO_RETRY,
  MAX_CAP_EXPIRY_MS,
  capExpired,
  raiseTier,
  sessionsToRetry,
  type GfxTier,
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
import { safeStorage } from '../src/state/storage.js';

const T0 = Date.UTC(2026, 11, 1);
const DAY = 24 * 60 * 60 * 1000;

describe('tier selection', () => {
  it('detects phone on phones and high elsewhere', () => {
    expect(detectTier(true)).toBe('phone');
    expect(detectTier(false)).toBe('high');
  });
  it('orders tiers high > phone > safe', () => {
    expect(lowerTier('high')).toBe('phone');
    expect(lowerTier('phone')).toBe('safe');
    expect(lowerTier('safe')).toBe('safe');
    expect(raiseTier('safe')).toBe('phone');
    expect(raiseTier('phone')).toBe('high');
    expect(raiseTier('high')).toBeNull();
    expect(minTier('high', 'phone')).toBe('phone');
    expect(minTier('safe', 'high')).toBe('safe');
    expect(minTier('phone', null)).toBe('phone');
  });
  it('auto follows the device; a choice wins; the memory caps both', () => {
    expect(resolveTier('auto', true, EMPTY_MEMORY, T0)).toEqual({ tier: 'phone', choice: 'auto', reason: 'auto', retry: false });
    expect(resolveTier('auto', false, EMPTY_MEMORY, T0)).toEqual({ tier: 'high', choice: 'auto', reason: 'auto', retry: false });
    expect(resolveTier('high', true, EMPTY_MEMORY, T0)).toEqual({ tier: 'high', choice: 'high', reason: 'chosen', retry: false });
    expect(resolveTier('safe', false, EMPTY_MEMORY, T0).tier).toBe('safe');
    const capped: TierMemory = { ...EMPTY_MEMORY, cap: 'safe', capUntil: T0 + DAY, backoffMs: CAP_EXPIRY_MS };
    expect(resolveTier('auto', true, capped, T0)).toEqual({ tier: 'safe', choice: 'auto', reason: 'stepped-down', retry: false });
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
    expect(t).toMatchObject({ maxDpr: PHONE_MAX_DPR, maxPixels: PHONE_MAX_PIXELS, antialias: false, post: false, powerPreference: 'default', shadows: true, previewCanvasInWorld: false });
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
  const fault = (m: TierMemory, tier: GfxTier, at = T0, kind: 'context-lost' | 'webgl' = 'context-lost') => tierReducer(m, { type: 'fault', tier, kind, at });
  const healthy = (m: TierMemory, tier: GfxTier, at = T0) => tierReducer(m, { type: 'healthy', tier, at });

  it('a fault steps down one tier at a time and stops at safe (exhausted)', () => {
    let m = fault(EMPTY_MEMORY, 'high', 1);
    expect(m.cap).toBe('phone');
    expect(m.capUntil).toBe(1 + CAP_EXPIRY_MS);
    expect(resolveTier('auto', false, m, 2).tier).toBe('phone');
    m = fault(m, 'phone', 2, 'webgl');
    expect(m.cap).toBe('safe');
    expect(m.exhausted).toBe(false);
    m = fault(m, 'safe', 3, 'webgl');
    expect(m.cap).toBe('safe');
    expect(m.exhausted).toBe(true);
    expect(m.faults).toBe(3);
    expect(m.last).toEqual({ tier: 'safe', kind: 'webgl', at: 3 });
  });

  it('the owner sequence (shader error, lost, not back): Try again remounts at safe', () => {
    let m = tierReducer(EMPTY_MEMORY, { type: 'trouble', tier: 'phone', kind: 'shader' });
    m = tierReducer(m, { type: 'trouble', tier: 'phone', kind: 'context-lost' });
    expect(memoryCap(m, T0)).toBe('safe'); // a page killed now starts at safe next time
    m = fault(m, 'phone');
    expect(resolveTier('auto', true, m, T0 + 1)).toMatchObject({ tier: 'safe', reason: 'stepped-down', retry: false });
  });

  it('D1a: a lowering from pending trouble only is not permanent', () => {
    // Desktop: lost + restored, tab closed within 45 s.
    let m = tierReducer(EMPTY_MEMORY, { type: 'trouble', tier: 'high', kind: 'context-lost' });
    // Next visit: lowered once.
    expect(resolveTier('auto', false, m, T0 + DAY)).toMatchObject({ tier: 'phone', reason: 'stepped-down' });
    m = healthy(m, 'phone', T0 + DAY);
    expect(m.pending).toBeNull();
    expect(m.cap).toBeNull();
    // The visit after: the detected tier again, for good.
    expect(resolveTier('auto', false, m, T0 + DAY + 1)).toMatchObject({ tier: 'high', reason: 'auto', retry: false });
    expect(resolveTier('auto', false, m, T0 + 300 * DAY).tier).toBe('high');
  });

  it('a restored loss that then stays healthy keeps the detected tier', () => {
    let m = tierReducer(EMPTY_MEMORY, { type: 'trouble', tier: 'phone', kind: 'context-lost' });
    m = healthy(m, 'phone');
    expect(resolveTier('auto', true, m, T0).tier).toBe('phone');
    expect(resolveTier('auto', false, m, T0).tier).toBe('high');
  });

  it('D1b: a fault lowering expires after 7 days; the next visit retries one tier higher once; healthy lifts it', () => {
    let m = fault(EMPTY_MEMORY, 'high', T0);
    expect(resolveTier('auto', false, m, T0 + 6 * DAY)).toMatchObject({ tier: 'phone', retry: false });
    expect(capExpired(m, T0 + 7 * DAY)).toBe(true);
    const r = resolveTier('auto', false, m, T0 + 7 * DAY);
    expect(r).toMatchObject({ tier: 'high', reason: 'auto', retry: true });
    m = tierReducer(m, { type: 'retry', tier: 'high' });
    m = healthy(m, 'high', T0 + 7 * DAY + 45_000);
    expect(m).toMatchObject({ cap: null, capUntil: null, backoffMs: 0, retry: null });
    expect(resolveTier('auto', false, m, T0 + 8 * DAY)).toMatchObject({ tier: 'high', retry: false });
  });

  it('D1b: or after 5 healthy sessions at the lowered tier', () => {
    let m = fault(EMPTY_MEMORY, 'phone', T0);
    for (let i = 0; i < 4; i++) m = healthy(m, 'safe', T0 + i);
    expect(m.healthyAtCap).toBe(4);
    expect(resolveTier('auto', true, m, T0 + DAY).tier).toBe('safe');
    m = healthy(m, 'safe', T0 + 5);
    expect(sessionsToRetry(m.backoffMs)).toBe(HEALTHY_SESSIONS_TO_RETRY);
    expect(resolveTier('auto', true, m, T0 + DAY)).toMatchObject({ tier: 'phone', retry: true });
  });

  it('D1b: a two-step lowering is lifted one step per successful retry', () => {
    let m = fault(fault(EMPTY_MEMORY, 'high', T0), 'phone', T0); // desktop now at safe
    expect(resolveTier('auto', false, m, T0 + 7 * DAY)).toMatchObject({ tier: 'phone', retry: true });
    m = tierReducer(m, { type: 'retry', tier: 'phone' });
    m = healthy(m, 'phone', T0 + 7 * DAY);
    expect(m.cap).toBe('phone');
    expect(m.capUntil).toBe(T0 + 14 * DAY);
    expect(resolveTier('auto', false, m, T0 + 8 * DAY).tier).toBe('phone');
    expect(resolveTier('auto', false, m, T0 + 14 * DAY)).toMatchObject({ tier: 'high', retry: true });
  });

  it('D1b: a retry that faults lowers again and backs off longer (14, 28, 56, 56 days)', () => {
    let m = fault(EMPTY_MEMORY, 'phone', T0);
    let at = T0;
    for (const days of [14, 28, 56, 56]) {
      at = m.capUntil!;
      expect(resolveTier('auto', true, m, at)).toMatchObject({ tier: 'phone', retry: true });
      m = tierReducer(m, { type: 'retry', tier: 'phone' });
      m = fault(m, 'phone', at);
      expect(m.cap).toBe('safe');
      expect(m.backoffMs).toBe(days * DAY);
      expect(m.capUntil).toBe(at + days * DAY);
      expect(resolveTier('auto', true, m, at + 1).tier).toBe('safe');
    }
    expect(MAX_CAP_EXPIRY_MS).toBe(56 * DAY);
    expect(sessionsToRetry(m.backoffMs)).toBe(40);
  });

  it('D1b: a retry whose tab never reached a healthy session counts as a failed retry at the next visit', () => {
    let m = fault(EMPTY_MEMORY, 'phone', T0);
    m = tierReducer(m, { type: 'retry', tier: 'phone' });
    m = tierReducer(m, { type: 'visit', at: T0 + 8 * DAY });
    expect(m).toMatchObject({ cap: 'safe', retry: null, backoffMs: 14 * DAY, capUntil: T0 + 22 * DAY });
    expect(m.last?.kind).toBe('unfinished-retry');
    // A visit with no retry running changes nothing.
    expect(tierReducer(m, { type: 'visit', at: T0 + 9 * DAY })).toBe(m);
  });

  it('reset (a mode picked in Settings) forgets everything', () => {
    const m = tierReducer({ ...fault(EMPTY_MEMORY, 'phone'), exhausted: true }, { type: 'reset' });
    expect(m).toEqual(EMPTY_MEMORY);
  });

  it('timing constants are sane', () => {
    expect(GOOD_SESSION_MS).toBeGreaterThanOrEqual(30_000);
    expect(MIN_RECREATE_MS).toBeGreaterThanOrEqual(1000);
    expect(CAP_EXPIRY_MS).toBe(7 * DAY);
  });
});

describe('persistence and the page store', () => {
  const mem = () => {
    const data = new Map<string, string>();
    return { data, get: (k: string) => data.get(k) ?? null, set: (k: string, v: string) => void data.set(k, v) };
  };
  const clock = (t: number) => {
    const c = { t, now: () => c.t };
    return c;
  };
  it('parses what it stores and ignores junk; older records get defaults', () => {
    expect(parseStored(null)).toEqual({ choice: 'auto', memory: EMPTY_MEMORY });
    expect(parseStored('{nope')).toEqual({ choice: 'auto', memory: EMPTY_MEMORY });
    expect(parseStored('{"choice":"ultra","memory":{"cap":"x","faults":-3}}')).toEqual({ choice: 'auto', memory: EMPTY_MEMORY });
    const m: TierMemory = { cap: 'safe', capUntil: T0, backoffMs: 14 * DAY, healthyAtCap: 2, retry: 'phone', pending: { tier: 'phone', kind: 'shader' }, good: 'phone', faults: 1, last: { tier: 'phone', kind: 'context-lost', at: 9 }, exhausted: false };
    expect(parseStored(JSON.stringify({ choice: 'phone', memory: m }))).toEqual({ choice: 'phone', memory: m });
    // The first version stored no expiry.
    const old = parseStored(JSON.stringify({ choice: 'auto', memory: { cap: 'safe', faults: 1 } }));
    expect(old.memory).toMatchObject({ cap: 'safe', capUntil: null, backoffMs: CAP_EXPIRY_MS });
  });
  it('the store steps down, survives a reload, expires with the clock, and a Settings pick clears it', async () => {
    const s = mem();
    const c = clock(T0);
    const a = createGfxTierStore(s, true, c.now);
    expect(a.getState().mount().tier).toBe('phone');
    a.getState().dispatch({ type: 'fault', tier: 'phone', kind: 'context-lost', at: c.t });
    expect(a.getState().mount()).toMatchObject({ tier: 'safe', reason: 'stepped-down' });
    const b = createGfxTierStore(s, true, c.now); // next visit
    expect(b.getState().mount().tier).toBe('safe');
    c.t += 7 * DAY;
    const r = b.getState().mount();
    expect(r).toMatchObject({ tier: 'phone', retry: true });
    expect(b.getState().memory.retry).toBe('phone');
    b.getState().setChoice('auto');
    expect(b.getState().current).toMatchObject({ tier: 'phone', reason: 'auto' });
    expect(JSON.parse(s.data.get(TIER_STORAGE_KEY)!).memory.cap).toBeNull();
  });
  it('an old record without an expiry gets one from the first visit', async () => {
    const s = mem();
    s.set(TIER_STORAGE_KEY, JSON.stringify({ choice: 'auto', memory: { cap: 'safe', faults: 1 } }));
    const c = clock(T0);
    const st = createGfxTierStore(s, true, c.now);
    expect(st.getState().memory.capUntil).toBe(T0 + CAP_EXPIRY_MS);
    await Promise.resolve();
    expect(JSON.parse(s.data.get(TIER_STORAGE_KEY)!).memory.capUntil).toBe(T0 + CAP_EXPIRY_MS);
  });
  it('D2: picking the mode already selected (Auto on Auto) clears the memory and bumps the remount counter', () => {
    const s = mem();
    const st = createGfxTierStore(s, false, () => T0);
    st.getState().dispatch({ type: 'fault', tier: 'high', kind: 'context-lost', at: T0 });
    expect(st.getState().mount()).toMatchObject({ tier: 'phone', reason: 'stepped-down' });
    const seq = st.getState().resetSeq;
    st.getState().setChoice('auto');
    expect(st.getState().choice).toBe('auto');
    expect(st.getState().resetSeq).toBe(seq + 1);
    expect(st.getState().memory).toEqual(EMPTY_MEMORY);
    expect(st.getState().current).toMatchObject({ tier: 'high', reason: 'auto' });
    // A healthy timer from the old phone mount that fired anyway would no longer cap anything.
    st.getState().dispatch({ type: 'healthy', tier: 'phone', at: T0 });
    expect(st.getState().mount().tier).toBe('high');
  });
  it('the notice and failure flags', () => {
    const st = createGfxTierStore({ get: () => null, set: () => undefined }, true, () => T0);
    expect(st.getState().noticeDone).toBe(false);
    st.getState().finishNotice();
    expect(st.getState().noticeDone).toBe(true);
    st.getState().setWorldFailed(true);
    expect(st.getState().worldFailed).toBe(true);
  });
  it('localStorage that throws (safeStorage): detection, step-down and expiry still work within the page', () => {
    const throwing = {
      getItem: () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
      setItem: () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
      removeItem: () => undefined,
    };
    const g = globalThis as { localStorage?: unknown };
    const prev = g.localStorage;
    g.localStorage = throwing;
    try {
      const st = createGfxTierStore(safeStorage, false, () => T0);
      expect(st.getState().mount().tier).toBe('high');
      st.getState().dispatch({ type: 'fault', tier: 'high', kind: 'webgl', at: T0 });
      expect(st.getState().mount().tier).toBe('phone');
      st.getState().setChoice('auto');
      expect(st.getState().mount().tier).toBe('high');
    } finally {
      g.localStorage = prev;
    }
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
