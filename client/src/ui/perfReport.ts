/**
 * Brief PR (cycle 08) — phone readings: what one opt-in performance reading contains, the one-time
 * phone prompt rule, and the send itself.
 *
 * Nothing is sent without the player pressing Send in the preview (PerfPrompt.tsx), and the graphics
 * chip name only when its box is ticked. Values are READ from the existing collectors, never measured
 * again here: `frameReadout()` (game/perf.ts), the mounted tier (game/gfxTier.ts `useGfxTier`) and the
 * world canvas's diagnostics (game/gfxDiagnostics.ts `diagnosticsOf('world')`, which already holds the
 * renderer string). The user-agent string is parsed here into a browser family and major version; the
 * string itself is never sent. The request goes to the game's own server only (same-origin path).
 */
import { API, type BrowserFamily, type PerfReadingPayload } from '@elsewhere/shared';
import { create } from 'zustand';
import { diagnosticsOf, type GfxDiagnostics } from '../game/gfxDiagnostics.js';
import { useGfxTier, type ResolvedTier } from '../game/gfxTier.js';
import { isPhone } from '../game/device.js';
import { frameReadout, type FrameReadout } from '../game/perf.js';
import { gfxProfile } from '../game/gfxProfile.js';
import { useSettingsStore, type GraphicsQuality } from '../state/settingsStore.js';
import { STORAGE_KEYS, safeStorage } from '../state/storage.js';

// ---------------------------------------------------------------------------
// Browser family (pure)
// ---------------------------------------------------------------------------

/** Browser family and major version from a user-agent string (the string itself is never sent). */
export function browserOf(ua: string): { browser: BrowserFamily; browserMajor: number } {
  const m = (re: RegExp) => {
    const r = re.exec(ua);
    return r ? Math.min(999, Number.parseInt(r[1]!, 10) || 0) : null;
  };
  let v: number | null;
  if ((v = m(/SamsungBrowser\/(\d+)/)) !== null) return { browser: 'samsung', browserMajor: v };
  if ((v = m(/\bEdg(?:e|A|iOS)?\/(\d+)/)) !== null) return { browser: 'edge', browserMajor: v };
  if (/\bOPR\/|\bOPT\/|Opera/.test(ua)) return { browser: 'other', browserMajor: 0 };
  if ((v = m(/\b(?:Firefox|FxiOS)\/(\d+)/)) !== null) return { browser: 'firefox', browserMajor: v };
  if ((v = m(/(?:\bChrome|\bCriOS|\bChromium|HeadlessChrome)\/(\d+)/)) !== null) return { browser: 'chrome', browserMajor: v };
  if (/Safari\//.test(ua) && (v = m(/\bVersion\/(\d+)/)) !== null) return { browser: 'safari', browserMajor: v };
  return { browser: 'other', browserMajor: 0 };
}

// ---------------------------------------------------------------------------
// The reading (pure core + this page's collectors)
// ---------------------------------------------------------------------------

export interface ReadingInputs {
  frame: FrameReadout;
  tier: Pick<ResolvedTier, 'tier' | 'reason'> | null;
  diag: GfxDiagnostics;
  quality: GraphicsQuality;
  phone: boolean;
  ua: string;
  /** CSS px. */
  view: { w: number; h: number };
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const round10 = (n: number) => Math.round(n / 10) * 10;

/** The graphics chip name the browser gives (null: none, or nothing usable). */
export function gpuNameOf(d: GfxDiagnostics): string | null {
  const s = d.renderer?.replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, 120) : null;
}

/** The reading from these inputs; null while something is not known yet (nothing measured, no context). */
export function readingFrom(i: ReadingInputs, includeGpu: boolean): PerfReadingPayload | null {
  const d = i.diag;
  const tier = i.tier ?? (d.tier && (d.tierReason === 'auto' || d.tierReason === 'chosen' || d.tierReason === 'stepped-down') ? { tier: d.tier, reason: d.tierReason } : null);
  if (!i.frame.n || !tier || !d.webgl || !d.canvas || d.dpr === null || d.deviceDpr === null || d.shadowMap === null || d.antialias === null) return null;
  const out: PerfReadingPayload = {
    v: 1,
    fps: r1(i.frame.fps),
    p50Ms: r1(i.frame.p50Ms),
    p95Ms: r1(i.frame.p95Ms),
    frames: i.frame.n,
    calls: i.frame.calls,
    triangles: i.frame.triangles,
    tier: tier.tier,
    tierReason: tier.reason,
    quality: i.quality,
    dpr: r2(d.dpr),
    deviceDpr: r2(d.deviceDpr),
    canvasW: d.canvas.width,
    canvasH: d.canvas.height,
    viewW: round10(i.view.w),
    viewH: round10(i.view.h),
    device: i.phone ? 'phone' : 'desktop',
    ...browserOf(i.ua),
    webgl: d.webgl,
    msaa: d.antialias,
    shadowMap: d.shadowMap,
  };
  const gpu = includeGpu ? gpuNameOf(d) : null;
  if (gpu) out.gpu = gpu;
  return out;
}

function inputs(): ReadingInputs {
  return {
    frame: frameReadout(),
    tier: useGfxTier.getState().current,
    diag: diagnosticsOf('world'),
    quality: useSettingsStore.getState().graphics,
    phone: isPhone,
    ua: typeof navigator === 'undefined' ? '' : navigator.userAgent,
    view: { w: typeof window === 'undefined' ? 0 : window.innerWidth, h: typeof window === 'undefined' ? 0 : window.innerHeight },
  };
}

/** Can a reading be built now (frames measured, the world context known)? */
export function readingAvailable(): boolean {
  return readingFrom(inputs(), false) !== null;
}

/** This page's reading now. Throws while not available (check `readingAvailable()` first). */
export function buildReading(includeGpu: boolean): PerfReadingPayload {
  const r = readingFrom(inputs(), includeGpu);
  if (!r) throw new Error('No reading yet');
  return r;
}

/** This page's graphics chip name (for the tick box label; null hides the box). */
export function pageGpuName(): string | null {
  return gpuNameOf(diagnosticsOf('world'));
}

const TIER_WORD: Record<PerfReadingPayload['tier'], string> = { high: 'High', phone: 'Phone', safe: 'Safe' };
const REASON_WORD: Record<PerfReadingPayload['tierReason'], string> = { auto: 'picked automatically', chosen: 'chosen in Settings', 'stepped-down': 'lowered after a problem' };
const BROWSER_WORD: Record<BrowserFamily, string> = { chrome: 'Chrome', safari: 'Safari', firefox: 'Firefox', samsung: 'Samsung Internet', edge: 'Edge', other: 'Other' };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The preview's rows: every field that will be sent, with its value (gpu only when present). */
export function readingRows(r: PerfReadingPayload): { key: keyof PerfReadingPayload; label: string; value: string }[] {
  const n = (x: number) => x.toLocaleString('en-US');
  const rows: { key: keyof PerfReadingPayload; label: string; value: string }[] = [
    { key: 'fps', label: 'Frames per second', value: String(r.fps) },
    { key: 'p50Ms', label: 'Typical frame time', value: `${r.p50Ms} ms` },
    { key: 'p95Ms', label: 'Slow frame time', value: `${r.p95Ms} ms` },
    { key: 'frames', label: 'Frames measured', value: n(r.frames) },
    { key: 'calls', label: 'Draw calls', value: n(r.calls) },
    { key: 'triangles', label: 'Triangles', value: n(r.triangles) },
    { key: 'tier', label: 'Graphics mode', value: TIER_WORD[r.tier] },
    { key: 'tierReason', label: 'Why this mode', value: REASON_WORD[r.tierReason] },
    { key: 'quality', label: 'Quality', value: cap(r.quality) },
    { key: 'dpr', label: 'Pixel ratio used', value: String(r.dpr) },
    { key: 'deviceDpr', label: "Device's pixel ratio", value: String(r.deviceDpr) },
    { key: 'canvasW', label: 'Drawing width', value: `${r.canvasW} device px` },
    { key: 'canvasH', label: 'Drawing height', value: `${r.canvasH} device px` },
    { key: 'viewW', label: 'Screen width', value: `${r.viewW} px (rounded to 10)` },
    { key: 'viewH', label: 'Screen height', value: `${r.viewH} px (rounded to 10)` },
    { key: 'device', label: 'Device', value: r.device === 'phone' ? 'Phone' : 'Desktop' },
    { key: 'browser', label: 'Browser', value: BROWSER_WORD[r.browser] },
    { key: 'browserMajor', label: 'Browser version', value: String(r.browserMajor) },
    { key: 'webgl', label: 'WebGL', value: String(r.webgl) },
    { key: 'msaa', label: 'MSAA', value: r.msaa ? 'On' : 'Off' },
    { key: 'shadowMap', label: 'Shadow map', value: r.shadowMap ? `${r.shadowMap} px` : 'Off' },
    { key: 'v', label: 'Reading format', value: String(r.v) },
  ];
  if (r.gpu) rows.push({ key: 'gpu', label: 'Graphics chip', value: r.gpu });
  return rows;
}

// ---------------------------------------------------------------------------
// The one-time phone prompt (pure rule)
// ---------------------------------------------------------------------------

export const PERF_PROMPT_KEY = 'elsewhere.perfPrompt.v1';
/** Play in this page before the prompt may show. */
export const PERF_PROMPT_PLAY_MS = 5 * 60_000;
/** Frames the meter must hold (its full window). */
export const PERF_PROMPT_MIN_FRAMES = 300;

export interface PromptFacts {
  /** This device is a phone (device.ts isPhone). */
  phone: boolean;
  /** Ms played in this page (phase 'playing', tab visible). */
  playedMs: number;
  /** The play needed (PERF_PROMPT_PLAY_MS, or the test override). */
  needMs: number;
  /** Frames the meter holds. */
  frames: number;
  /** The prompt key is already stored (asked before in this browser). */
  asked: boolean;
  /** Building, or a panel is open. */
  busy: boolean;
}

/** May the prompt show now? Phones only (never on desktop), once per browser, after enough play and frames. */
export function promptDue(f: PromptFacts): boolean {
  return f.phone && !f.asked && !f.busy && f.playedMs >= f.needMs && f.frames >= PERF_PROMPT_MIN_FRAMES;
}

/**
 * The play needed. Production: 5 minutes. Only headless suites (`?gfx=test`, the existing test profile) may
 * shorten it with `&perfPromptMs=<ms>` (at least 1 s).
 */
export function promptPlayMs(search: string, testProfile: boolean): number {
  if (!testProfile) return PERF_PROMPT_PLAY_MS;
  const raw = new URLSearchParams(search).get('perfPromptMs');
  const n = raw === null || raw.trim() === '' ? NaN : Number(raw);
  return Number.isFinite(n) ? Math.min(PERF_PROMPT_PLAY_MS, Math.max(1000, n)) : PERF_PROMPT_PLAY_MS;
}

export interface PromptStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

/** Has this browser been asked already? A storage that throws counts as asked (never prompt). */
export function promptAsked(storage: PromptStorage): boolean {
  try {
    return storage.get(PERF_PROMPT_KEY) !== null;
  } catch {
    return true;
  }
}

/**
 * Claim the one prompt: write the key (when SHOWN, so a crash or a reload cannot make it ask twice) and
 * read it back. False — do not show — when it was there already or the storage did not keep it.
 */
export function claimPrompt(storage: PromptStorage, now = Date.now()): boolean {
  try {
    if (storage.get(PERF_PROMPT_KEY) !== null) return false;
    const stamp = `shown:${now}`;
    storage.set(PERF_PROMPT_KEY, stamp);
    return storage.get(PERF_PROMPT_KEY) === stamp;
  } catch {
    return false;
  }
}

/** Ms of play in this page: advanced by PerfPrompt once a second while playing in a visible tab. */
export const playClock = {
  ms: 0,
  tick(dtMs: number, playing: boolean, visible: boolean): number {
    if (playing && visible && dtMs > 0) this.ms += Math.min(dtMs, 5000);
    return this.ms;
  },
};

export const pagePromptPlayMs = (): number => promptPlayMs(typeof window === 'undefined' ? '' : window.location.search, !!gfxProfile);

// ---------------------------------------------------------------------------
// The preview's state and the send
// ---------------------------------------------------------------------------

export type SendStatus = 'idle' | 'sending' | 'sent' | 'error';

interface PerfReportState {
  /** The preview is open (Settings → Display). */
  previewOpen: boolean;
  includeGpu: boolean;
  status: SendStatus;
  message: string;
  /** Readings this page sent (for the suite's snapshot). */
  sent: number;
  /** The prompt was shown in this page / answered how. */
  prompt: 'none' | 'shown' | 'showMe' | 'noThanks';
  openPreview(): void;
  closePreview(): void;
  setIncludeGpu(v: boolean): void;
}

export const usePerfReport = create<PerfReportState>()((set) => ({
  previewOpen: false,
  includeGpu: false,
  status: 'idle',
  message: '',
  sent: 0,
  prompt: 'none',
  openPreview: () => set({ previewOpen: true, includeGpu: false, status: 'idle', message: '' }),
  closePreview: () => set({ previewOpen: false, includeGpu: false }),
  setIncludeGpu: (v) => set({ includeGpu: v }),
}));

export const SENT_TEXT = 'Thank you — reading sent.';

function authHeaders(): Record<string, string> | null {
  const token = safeStorage.get(STORAGE_KEYS.session);
  return token ? { Accept: 'application/json', Authorization: `Bearer ${token}` } : null;
}

let enabledAnswer: boolean | null = null;
let enabledAsk: Promise<boolean> | null = null;
/** Are readings switched on on this server (PERF_READINGS_ENABLED)? Asked once per page (a definite answer is kept). */
export function readingsEnabled(): Promise<boolean> {
  if (enabledAnswer !== null) return Promise.resolve(enabledAnswer);
  if (enabledAsk) return enabledAsk;
  const headers = authHeaders();
  if (!headers) return Promise.resolve(false);
  enabledAsk = fetch(API.perfReading, { method: 'GET', headers })
    .then((res) => {
      if (res.ok) enabledAnswer = true;
      else if (res.status === 404) enabledAnswer = false;
      return res.ok;
    })
    .catch(() => false)
    .finally(() => {
      enabledAsk = null;
    });
  return enabledAsk;
}

/** Send the reading the preview showed (only ever called by its Send button). */
export async function sendReading(reading: PerfReadingPayload): Promise<void> {
  const st = usePerfReport.getState();
  if (st.status === 'sending') return;
  const headers = authHeaders();
  if (!headers) {
    usePerfReport.setState({ status: 'error', message: 'Not connected to the island. Try again in a moment.' });
    return;
  }
  usePerfReport.setState({ status: 'sending', message: '' });
  try {
    const res = await fetch(API.perfReading, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(reading) });
    if (res.ok) {
      usePerfReport.setState((s) => ({ status: 'sent', message: SENT_TEXT, sent: s.sent + 1, previewOpen: false, includeGpu: false }));
      return;
    }
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    const msg = res.status === 429 && body?.error?.message ? body.error.message : res.status === 404 ? 'Readings are switched off on this server.' : 'The reading was not sent. Try again later.';
    usePerfReport.setState({ status: 'error', message: msg });
  } catch {
    usePerfReport.setState({ status: 'error', message: 'Couldn’t reach the island. The reading was not sent.' });
  }
}
