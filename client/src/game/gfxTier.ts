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
 * shaders compiled and Chrome then refused a new context): a world fault (context lost and not
 * back, WebGL creation failed, a render error) at a tier lowers the tier for "Try again" and for the
 * next visit (high → phone → safe). A loss or shader error that the page survives is remembered as
 * `pending` (so a tab killed by it starts lower next time) and forgotten after GOOD_SESSION_MS of
 * healthy rendering, which also keeps the tier that worked for the next visit (the cap never rises by
 * itself). Picking a mode in Settings clears the memory. Memory lives in localStorage (failures ignored: then every visit starts from detection).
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
      return { tier, maxDpr: PHONE_MAX_DPR, maxPixels: PHONE_MAX_PIXELS, forceLowQuality: false, maxShadowMap: PHONE_SHADOW_MAP, shadows: true, antialias: false, post: false, powerPreference: 'default', previewCanvasInWorld: true };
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

export type TierFaultKind = 'context-lost' | 'shader' | 'webgl' | 'render';

export interface TierMemory {
  /** The highest tier allowed (stepped down to after a fault); null = no limit. */
  cap: GfxTier | null;
  /** A loss / shader error the page has not (yet) shown to be harmless: limits the NEXT visit. */
  pending: { tier: GfxTier; kind: TierFaultKind } | null;
  /** The last tier that rendered healthily for GOOD_SESSION_MS. */
  good: GfxTier | null;
  /** World faults so far (step-downs). */
  faults: number;
  /** The last fault: tier, kind, when. */
  last: { tier: GfxTier; kind: TierFaultKind; at: number } | null;
  /** A fault happened at `safe`: nothing lower to try (the error screen says reload / close tabs). */
  exhausted: boolean;
}

export const EMPTY_MEMORY: TierMemory = { cap: null, pending: null, good: null, faults: 0, last: null, exhausted: false };

export type TierEvent =
  /** The context was lost, or a shader failed to compile / link, and the page is still going. */
  | { type: 'trouble'; tier: GfxTier; kind: TierFaultKind }
  /** The world canvas failed (the error screen shows): step down. */
  | { type: 'fault'; tier: GfxTier; kind: TierFaultKind; at: number }
  /** GOOD_SESSION_MS of healthy rendering at `tier`. */
  | { type: 'healthy'; tier: GfxTier }
  /** The player picked a mode in Settings: start over. */
  | { type: 'reset' };

export function tierReducer(m: TierMemory, e: TierEvent): TierMemory {
  switch (e.type) {
    case 'trouble':
      return { ...m, pending: { tier: e.tier, kind: e.kind } };
    case 'fault':
      return { ...m, cap: minTier(lowerTier(e.tier), m.cap), pending: null, faults: m.faults + 1, last: { tier: e.tier, kind: e.kind, at: e.at }, exhausted: m.exhausted || e.tier === 'safe' };
    case 'healthy':
      // The tier that worked is kept for the next visit (a pending fault that lowered this mount is settled here).
      return { ...m, cap: minTier(e.tier, m.cap), pending: null, good: e.tier, exhausted: false };
    case 'reset':
      return EMPTY_MEMORY;
  }
}

/** The ceiling the memory puts on the next mount (a pending fault counts as a fault). */
export function memoryCap(m: TierMemory): GfxTier | null {
  return m.pending ? minTier(lowerTier(m.pending.tier), m.cap) : m.cap;
}

export interface ResolvedTier {
  tier: GfxTier;
  choice: GfxTierChoice;
  /** Why this tier: picked by detection, chosen in Settings, or lowered after a fault. */
  reason: 'auto' | 'chosen' | 'stepped-down';
}

/** The tier to mount the world canvas at. */
export function resolveTier(choice: GfxTierChoice, phone: boolean, memory: TierMemory): ResolvedTier {
  const base = choice === 'auto' ? detectTier(phone) : choice;
  const tier = minTier(base, memoryCap(memory));
  return { tier, choice, reason: tier !== base ? 'stepped-down' : choice === 'auto' ? 'auto' : 'chosen' };
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

export const TIER_STORAGE_KEY = 'elsewhere.gfxTier.v1';

interface Stored {
  choice: GfxTierChoice;
  memory: TierMemory;
}

/** Parse what was stored (anything malformed → the defaults). */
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
    const kind = (k: unknown): k is TierFaultKind => k === 'context-lost' || k === 'shader' || k === 'webgl' || k === 'render';
    out.memory = {
      cap: isTier(m.cap) ? m.cap : null,
      pending: pending && isTier(pending.tier) && kind(pending.kind) ? { tier: pending.tier, kind: pending.kind } : null,
      good: isTier(m.good) ? m.good : null,
      faults: typeof m.faults === 'number' && Number.isFinite(m.faults) ? Math.max(0, Math.floor(m.faults)) : 0,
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
  /** Resolve the tier for a (re)mount and remember it as current. */
  mount(): ResolvedTier;
  dispatch(e: TierEvent): void;
  /** Settings: pick a mode (clears the step-down memory). */
  setChoice(c: GfxTierChoice): void;
}

export function createGfxTierStore(storage: TierStorage = safeStorage, phone = isPhone) {
  const initial = parseStored(storage.get(TIER_STORAGE_KEY));
  return create<GfxTierState>()((set, get) => {
    const save = () => {
      const { choice, memory } = get();
      storage.set(TIER_STORAGE_KEY, JSON.stringify({ choice, memory }));
    };
    return {
      ...initial,
      current: null,
      mount: () => {
        const r = resolveTier(get().choice, phone, get().memory);
        set({ current: r });
        return r;
      },
      dispatch: (e) => {
        set({ memory: tierReducer(get().memory, e) });
        save();
      },
      setChoice: (choice) => {
        set({ choice, memory: tierReducer(get().memory, { type: 'reset' }) });
        save();
      },
    };
  });
}

export const useGfxTier = createGfxTierStore();

/** The tier the world runs at now (before the first mount: what it would resolve to). */
export function currentTier(): GfxTier {
  const s = useGfxTier.getState();
  return s.current?.tier ?? resolveTier(s.choice, isPhone, s.memory).tier;
}

/** React: the tier the world runs at now. */
export function useCurrentTier(): GfxTier {
  return useGfxTier((s) => s.current?.tier ?? resolveTier(s.choice, isPhone, s.memory).tier);
}
