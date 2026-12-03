/**
 * Graphics tier: how much the world canvas asks of the GPU, chosen on this device at startup
 * (client only; the server never sees it).
 *
 *   high   what desktops have always had: the graphics-quality setting alone decides (pixel ratio
 *          cap, shadow map size, MSAA, vignette). Unchanged.
 *   phone  the default on phones (device.ts `isPhone`): the quality setting, but the canvas pixel
 *          ratio at most 2 and at most PHONE_MAX_PIXELS canvas pixels, a shadow map at most
 *          PHONE_SHADOW_MAP, no MSAA, no vignette, powerPreference 'default'.
 *   safe   the minimum: pixel ratio 1, no shadows, no MSAA, no vignette, the `low` scene profile
 *          (fewest shader variants: no lamp point lights, low-detail characters), powerPreference
 *          'default', failIfMajorPerformanceCaveat false, and no second WebGL context for avatar
 *          previews in the world (the flat preview instead).
 *
 * Step-down (owner report, Pixel 10 Pro XL: the world context was lost while its first frame's
 * shaders compiled and Chrome then refused a new context):
 *   - a real fault (context lost and not back, WebGL creation failed, a render error) at a tier caps
 *     the tier one step lower (high → phone → safe) for "Try again" and later visits. The cap expires
 *     after CAP_EXPIRY_MS (7 days) or sessionsToRetry healthy sessions at it (5); the next visit then
 *     retries one tier higher, once. A retry that faults (or whose tab never reached a healthy
 *     session) lowers again and doubles the expiry (14, 28, 56 days at most; 10, 20, 40 sessions).
 *     A retry that stays healthy lifts the cap one step.
 *   - trouble the page survives (a loss that was restored, a shader error) is `pending`: it lowers
 *     only the next mount (a tab killed by it starts lower) and is forgotten after GOOD_SESSION_MS of
 *     healthy rendering, so the visit after that tries the detected tier again.
 *   - picking any mode in Settings (the selected one too) clears the memory and remounts.
 * Memory lives in localStorage (failures ignored: then every visit starts from detection).
 *
 * Pure core (resolveTier, tierSettings, effectiveDpr, tierReducer) + a small store for this page.
 */
import { create } from 'zustand';
import { safeStorage } from '../state/storage.js';
import { isPhone } from './device.js';

export type GfxTier = 'high' | 'phone' | 'safe';
export type GfxTierChoice = 'auto' | GfxTier;

const RANK: Record<GfxTier, number> = { safe: 0, phone: 1, high: 2 };
export const TIERS: readonly GfxTier[] = ['high', 'phone', 'safe'];

export function isTier(v: unknown): v is GfxTier {
  return v === 'high' || v === 'phone' || v === 'safe';
}
export function isTierChoice(v: unknown): v is GfxTierChoice {
  return v === 'auto' || isTier(v);
}

/** The next tier down (safe stays safe). */
export function lowerTier(t: GfxTier): GfxTier {
  return t === 'high' ? 'phone' : 'safe';
}

/** The lower of two tiers (null = no limit). */
export function minTier(a: GfxTier, b: GfxTier | null | undefined): GfxTier {
  if (!b) return a;
  return RANK[a] <= RANK[b] ? a : b;
}

/** The tier a device starts at when nothing is remembered. */
export function detectTier(phone: boolean): GfxTier {
  return phone ? 'phone' : 'high';
}

// ---------------------------------------------------------------------------
// What each tier sets
// ---------------------------------------------------------------------------

/** Phone tier: canvas pixel ratio ceiling. */
export const PHONE_MAX_DPR = 2;
/** Phone tier: canvas pixel budget (width × height in device pixels). */
export const PHONE_MAX_PIXELS = 2_500_000;
/** Phone tier: shadow map ceiling (texels per side). */
export const PHONE_SHADOW_MAP = 512;

export interface TierSettings {
  tier: GfxTier;
  /** Pixel ratio ceiling on top of the quality level's (Infinity = the level's own). */
  maxDpr: number;
  /** Canvas pixel budget (Infinity = none). */
  maxPixels: number;
  /** Force the `low` scene profile (shadows off, no point lights, low detail). */
  forceLowQuality: boolean;
  /** Shadow map ceiling (Infinity = the level's own). */
  maxShadowMap: number;
  shadows: boolean;
  antialias: boolean;
  /** The vignette overlay. */
  post: boolean;
  powerPreference: WebGLPowerPreference;
  /** Only set (false) in safe; otherwise three's default (false) applies. */
  failIfMajorPerformanceCaveat?: boolean;
  /** Avatar previews may open their own WebGL context while the world runs. */
  previewCanvasInWorld: boolean;
}

export function tierSettings(tier: GfxTier): TierSettings {
  switch (tier) {
    case 'high':
      return { tier, maxDpr: Infinity, maxPixels: Infinity, forceLowQuality: false, maxShadowMap: Infinity, shadows: true, antialias: true, post: true, powerPreference: 'high-performance', previewCanvasInWorld: true };
    case 'phone':
      return { tier, maxDpr: PHONE_MAX_DPR, maxPixels: PHONE_MAX_PIXELS, forceLowQuality: false, maxShadowMap: PHONE_SHADOW_MAP, shadows: true, antialias: false, post: false, powerPreference: 'default', previewCanvasInWorld: false };
    case 'safe':
      return { tier, maxDpr: 1, maxPixels: Infinity, forceLowQuality: true, maxShadowMap: 0, shadows: false, antialias: false, post: false, powerPreference: 'default', failIfMajorPerformanceCaveat: false, previewCanvasInWorld: false };
  }
}

interface QualityLike {
  shadows: boolean;
  shadowMapSize: number;
  pixelRatioCap: number;
  post: boolean;
}

/**
 * The world's quality profile at a tier: `high` is the level's own profile (unchanged), `phone` the
 * level's with the tier's ceilings, `safe` the `low` profile with no shadows and pixel ratio 1.
 */
export function tierQuality<Q extends QualityLike>(level: Q, low: Q, tier: GfxTier): Q {
  const t = tierSettings(tier);
  if (tier === 'high') return level;
  const base = t.forceLowQuality ? low : level;
  return {
    ...base,
    shadows: base.shadows && t.shadows,
    shadowMapSize: Math.min(base.shadowMapSize, t.maxShadowMap) || base.shadowMapSize,
    pixelRatioCap: Math.min(base.pixelRatioCap, t.maxDpr),
    post: base.post && t.post,
  };
}

/** The graphics-quality level the scene is built at (safe: always `low`). */
export function effectiveQualityLevel<L extends string>(level: L, tier: GfxTier): L | 'low' {
  return tierSettings(tier).forceLowQuality ? 'low' : level;
}

/**
 * The canvas pixel ratio: the device's, capped by the quality level and the tier, then lowered so
 * the canvas (cssW × cssH × dpr²) stays within the tier's pixel budget. Never above the device's
 * ratio, never below 0.5 (a sane floor for absurd budgets). Rounded down to 1/100.
 */
export function effectiveDpr(deviceDpr: number, qualityCap: number, maxDpr: number, maxPixels: number, cssW: number, cssH: number): number {
  const device = Number.isFinite(deviceDpr) && deviceDpr > 0 ? deviceDpr : 1;
  let dpr = Math.min(device, qualityCap, maxDpr);
  const area = Math.max(1, cssW) * Math.max(1, cssH);
  if (Number.isFinite(maxPixels) && area * dpr * dpr > maxPixels) dpr = Math.sqrt(maxPixels / area);
  dpr = Math.max(Math.min(0.5, device), dpr);
  return Math.floor(dpr * 100 + 1e-6) / 100;
}

/** Canvas size in device pixels for a CSS size and a pixel ratio (as R3F / three size it). */
export function canvasPixels(cssW: number, cssH: number, dpr: number): { width: number; height: number } {
  return { width: Math.floor(cssW * dpr), height: Math.floor(cssH * dpr) };
}

// ---------------------------------------------------------------------------
// Step-down memory (pure state machine)
// ---------------------------------------------------------------------------

/** Healthy world rendering for this long marks the tier good and forgets a pending fault. */
export const GOOD_SESSION_MS = 45_000;
/** Never create a new world context sooner than this after the last one was lost / failed. */
export const MIN_RECREATE_MS = 1500;

const DAY_MS = 24 * 60 * 60 * 1000;
/** A step-down after a real fault lasts this long at first; then the next visit retries one tier higher once. */
export const CAP_EXPIRY_MS = 7 * DAY_MS;
/** A retry that faults again doubles the expiry, up to this. */
export const MAX_CAP_EXPIRY_MS = 56 * DAY_MS;
/** Or: this many healthy sessions at the lowered tier (× the back-off factor) also lead to the retry. */
export const HEALTHY_SESSIONS_TO_RETRY = 5;

export type TierFaultKind = 'context-lost' | 'shader' | 'webgl' | 'render' | 'unfinished-retry';
const FAULT_KINDS: readonly TierFaultKind[] = ['context-lost', 'shader', 'webgl', 'render', 'unfinished-retry'];

export interface TierMemory {
  /** The highest tier allowed after a real fault (null = no limit). Expires: see capExpired. */
  cap: GfxTier | null;
  /** When the cap expires (epoch ms; null without a cap). */
  capUntil: number | null;
  /** The cap's current lifetime (CAP_EXPIRY_MS, doubled after each failed retry up to MAX_CAP_EXPIRY_MS; 0 without a cap). */
  backoffMs: number;
  /** Healthy sessions at the capped tier since the cap was set. */
  healthyAtCap: number;
  /** A retry one tier above the cap is running (set at its mount; settled by healthy or fault). */
  retry: GfxTier | null;
  /** A loss / shader error the page survived: lowers only the NEXT mount, until a healthy session. */
  pending: { tier: GfxTier; kind: TierFaultKind } | null;
  /** The last tier that rendered healthily for GOOD_SESSION_MS. */
  good: GfxTier | null;
  /** World faults so far. */
  faults: number;
  /** The last fault: tier, kind, when. */
  last: { tier: GfxTier; kind: TierFaultKind; at: number } | null;
  /** A fault happened at `safe`: nothing lower to try (the error screen says reload / close tabs). */
  exhausted: boolean;
}

export const EMPTY_MEMORY: TierMemory = { cap: null, capUntil: null, backoffMs: 0, healthyAtCap: 0, retry: null, pending: null, good: null, faults: 0, last: null, exhausted: false };

export type TierEvent =
  /** The context was lost, or a shader failed to compile / link, and the page is still going. */
  | { type: 'trouble'; tier: GfxTier; kind: TierFaultKind }
  /** The world canvas failed (the error screen shows): step down. */
  | { type: 'fault'; tier: GfxTier; kind: TierFaultKind; at: number }
  /** GOOD_SESSION_MS of healthy rendering at `tier`. */
  | { type: 'healthy'; tier: GfxTier; at: number }
  /** The world mounted at `tier`, above the cap (the cap had expired): the one retry. */
  | { type: 'retry'; tier: GfxTier }
  /** A new visit: a retry the last visit never settled (the tab died or closed early) counts as a fault. */
  | { type: 'visit'; at: number }
  /** The player picked a mode in Settings: start over. */
  | { type: 'reset' };

/** The next tier up (null above high: no limit). */
export function raiseTier(t: GfxTier): GfxTier | null {
  return t === 'safe' ? 'phone' : t === 'phone' ? 'high' : null;
}

/** Healthy sessions at the cap that lead to the retry, for the cap's back-off (5, 10, 20, 40). */
export function sessionsToRetry(backoffMs: number): number {
  return HEALTHY_SESSIONS_TO_RETRY * Math.max(1, Math.round(backoffMs / CAP_EXPIRY_MS));
}

/** Has the fault cap run out (its time is up, or enough healthy sessions at it)? */
export function capExpired(m: TierMemory, now: number): boolean {
  if (!m.cap) return false;
  if (m.capUntil !== null && now >= m.capUntil) return true;
  return m.healthyAtCap >= sessionsToRetry(m.backoffMs);
}

function stepDown(m: TierMemory, tier: GfxTier, kind: TierFaultKind, at: number): TierMemory {
  let cap: GfxTier;
  let backoffMs: number;
  if (m.retry && m.retry === tier) {
    // The retry one tier up failed: back down, and wait twice as long before the next retry.
    cap = lowerTier(tier);
    backoffMs = Math.min(MAX_CAP_EXPIRY_MS, Math.max(CAP_EXPIRY_MS, m.backoffMs) * 2);
  } else {
    cap = minTier(lowerTier(tier), m.cap);
    backoffMs = m.cap ? Math.max(CAP_EXPIRY_MS, m.backoffMs) : CAP_EXPIRY_MS;
  }
  return {
    ...m,
    cap,
    capUntil: at + backoffMs,
    backoffMs,
    healthyAtCap: 0,
    retry: null,
    pending: null,
    faults: m.faults + 1,
    last: { tier, kind, at },
    exhausted: m.exhausted || tier === 'safe',
  };
}

export function tierReducer(m: TierMemory, e: TierEvent): TierMemory {
  switch (e.type) {
    case 'trouble':
      return { ...m, pending: { tier: e.tier, kind: e.kind } };
    case 'fault':
      return stepDown(m, e.tier, e.kind, e.at);
    case 'retry':
      return { ...m, retry: e.tier };
    case 'visit':
      return m.retry ? stepDown(m, m.retry, 'unfinished-retry', e.at) : m;
    case 'healthy': {
      // A pending lowering is settled here: the next visit tries the detected tier again (never made permanent).
      const base = { ...m, pending: null, good: e.tier, exhausted: false };
      if (m.retry && e.tier === m.retry) {
        // The retry worked: the cap goes up one step (gone at high), with a fresh period for what is left.
        const cap = m.cap ? raiseTier(m.cap) : null;
        if (!cap || cap === 'high') return { ...base, cap: null, capUntil: null, backoffMs: 0, healthyAtCap: 0, retry: null };
        return { ...base, cap, capUntil: e.at + m.backoffMs, healthyAtCap: 0, retry: null };
      }
      if (m.cap && e.tier === m.cap) return { ...base, healthyAtCap: m.healthyAtCap + 1 };
      return base;
    }
    case 'reset':
      return EMPTY_MEMORY;
  }
}

/** The ceiling the memory puts on a mount at `now` (an expired cap allows one tier more; pending trouble lowers). */
export function memoryCap(m: TierMemory, now: number): GfxTier | null {
  let cap = m.cap;
  if (cap && capExpired(m, now)) cap = raiseTier(cap);
  return m.pending ? minTier(lowerTier(m.pending.tier), cap) : cap;
}

export interface ResolvedTier {
  tier: GfxTier;
  choice: GfxTierChoice;
  /** Why this tier: picked by detection, chosen in Settings, or lowered after a fault / trouble. */
  reason: 'auto' | 'chosen' | 'stepped-down';
  /** This mount is the one retry above an expired cap. */
  retry: boolean;
}

/** The tier to mount the world canvas at. */
export function resolveTier(choice: GfxTierChoice, phone: boolean, memory: TierMemory, now: number): ResolvedTier {
  const base = choice === 'auto' ? detectTier(phone) : choice;
  const tier = minTier(base, memoryCap(memory, now));
  const retry = !!memory.cap && RANK[tier] > RANK[memory.cap];
  return { tier, choice, reason: tier !== base ? 'stepped-down' : choice === 'auto' ? 'auto' : 'chosen', retry };
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

export const TIER_STORAGE_KEY = 'elsewhere.gfxTier.v1';

interface Stored {
  choice: GfxTierChoice;
  memory: TierMemory;
}

/** Parse what was stored (anything malformed → the defaults; fields an older version lacks → defaults). */
export function parseStored(raw: string | null): Stored {
  const out: Stored = { choice: 'auto', memory: EMPTY_MEMORY };
  if (!raw) return out;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return out;
  }
  if (!v || typeof v !== 'object') return out;
  const o = v as Record<string, unknown>;
  if (isTierChoice(o.choice)) out.choice = o.choice;
  const m = o.memory as Record<string, unknown> | undefined;
  if (m && typeof m === 'object') {
    const pending = m.pending as { tier?: unknown; kind?: unknown } | null | undefined;
    const last = m.last as { tier?: unknown; kind?: unknown; at?: unknown } | null | undefined;
    const kind = (k: unknown): k is TierFaultKind => FAULT_KINDS.includes(k as TierFaultKind);
    const count = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0);
    const cap = isTier(m.cap) ? m.cap : null;
    out.memory = {
      cap,
      // A cap stored without an end (older version, broken value) gets one at the next visit (createGfxTierStore).
      capUntil: cap && typeof m.capUntil === 'number' && Number.isFinite(m.capUntil) ? m.capUntil : null,
      backoffMs: cap ? Math.min(MAX_CAP_EXPIRY_MS, Math.max(CAP_EXPIRY_MS, count(m.backoffMs))) : 0,
      healthyAtCap: cap ? count(m.healthyAtCap) : 0,
      retry: cap && isTier(m.retry) ? m.retry : null,
      pending: pending && isTier(pending.tier) && kind(pending.kind) ? { tier: pending.tier, kind: pending.kind } : null,
      good: isTier(m.good) ? m.good : null,
      faults: count(m.faults),
      last: last && isTier(last.tier) && kind(last.kind) && typeof last.at === 'number' ? { tier: last.tier, kind: last.kind, at: last.at } : null,
      exhausted: m.exhausted === true,
    };
  }
  return out;
}

export interface TierStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

// ---------------------------------------------------------------------------
// This page
// ---------------------------------------------------------------------------

interface GfxTierState extends Stored {
  /** The tier the world canvas was last mounted at (null before the first mount). */
  current: ResolvedTier | null;
  /** Bumped by every Settings pick (the world remounts at the newly resolved tier). */
  resetSeq: number;
  /** The world canvas is showing its error screen (the stepped-down notice hides). */
  worldFailed: boolean;
  /** The stepped-down notice was shown and closed in this page (once per session). */
  noticeDone: boolean;
  /** Resolve the tier for a (re)mount and remember it as current (a retry above an expired cap is recorded). */
  mount(): ResolvedTier;
  dispatch(e: TierEvent): void;
  /** Settings: pick a mode, the selected one included (clears the step-down memory). */
  setChoice(c: GfxTierChoice): void;
  setWorldFailed(v: boolean): void;
  finishNotice(): void;
}

export function createGfxTierStore(storage: TierStorage = safeStorage, phone = isPhone, now: () => number = Date.now) {
  const stored = parseStored(storage.get(TIER_STORAGE_KEY));
  let memory = tierReducer(stored.memory, { type: 'visit', at: now() });
  if (memory.cap && memory.capUntil === null) memory = { ...memory, capUntil: now() + memory.backoffMs };
  const initial: Stored = { choice: stored.choice, memory };
  return create<GfxTierState>()((set, get) => {
    const save = () => {
      const { choice, memory } = get();
      storage.set(TIER_STORAGE_KEY, JSON.stringify({ choice, memory }));
    };
    queueMicrotask(() => {
      if (memory !== stored.memory) save();
    });
    return {
      ...initial,
      current: null,
      resetSeq: 0,
      worldFailed: false,
      noticeDone: false,
      mount: () => {
        const r = resolveTier(get().choice, phone, get().memory, now());
        set({ current: r });
        if (r.retry && get().memory.retry !== r.tier) get().dispatch({ type: 'retry', tier: r.tier });
        return r;
      },
      dispatch: (e) => {
        set({ memory: tierReducer(get().memory, e) });
        save();
      },
      setChoice: (choice) => {
        const memory = tierReducer(get().memory, { type: 'reset' });
        set({ choice, memory, resetSeq: get().resetSeq + 1, current: resolveTier(choice, phone, memory, now()) });
        save();
      },
      setWorldFailed: (worldFailed) => {
        if (get().worldFailed !== worldFailed) set({ worldFailed });
      },
      finishNotice: () => set({ noticeDone: true }),
    };
  });
}

export const useGfxTier = createGfxTierStore();

/** The tier the world runs at now (before the first mount: what it would resolve to). */
export function currentTier(): GfxTier {
  const s = useGfxTier.getState();
  return s.current?.tier ?? resolveTier(s.choice, isPhone, s.memory, Date.now()).tier;
}

/** React: the tier the world runs at now. */
export function useCurrentTier(): GfxTier {
  return useGfxTier((s) => s.current?.tier ?? resolveTier(s.choice, isPhone, s.memory, Date.now()).tier);
}
