/**
 * Brief PR (cycle 08) — phone readings: one opt-in performance reading a player chooses to send
 * (Settings → Display → "Send this reading", or the one-time phone prompt). The payload is exactly
 * these fields; the server adds only the arrival hour and the game version, and stores nothing that
 * identifies the player (no profile id, session, account name, IP, user agent or exact time).
 *
 * `cleanPerfReading` is the server's authority over what is stored: unknown keys are dropped (never
 * echoed), numbers must be finite and are clamped to sane ranges, enums are checked, and the optional
 * graphics chip name is stripped of control characters and capped at PERF_GPU_MAX chars.
 */

export const PERF_READING_VERSION = 1;
export type BrowserFamily = 'chrome' | 'safari' | 'firefox' | 'samsung' | 'edge' | 'other';
export const BROWSER_FAMILIES: readonly BrowserFamily[] = ['chrome', 'safari', 'firefox', 'samsung', 'edge', 'other'];

export interface PerfReadingPayload {
  v: 1;
  fps: number; p50Ms: number; p95Ms: number; frames: number;   // perf.ts frameReadout()
  calls: number; triangles: number;
  tier: 'high' | 'phone' | 'safe'; tierReason: 'auto' | 'chosen' | 'stepped-down';
  quality: 'low' | 'medium' | 'high';
  dpr: number; deviceDpr: number;
  canvasW: number; canvasH: number;            // device px
  viewW: number; viewH: number;                // CSS px, rounded to 10
  device: 'phone' | 'desktop';                 // device.ts isPhone
  browser: BrowserFamily; browserMajor: number;
  webgl: 1 | 2; msaa: boolean; shadowMap: number;
  /** Only when the player ticked "Include my graphics chip name". ≤ 120 chars. */
  gpu?: string;
  /**
   * Brief RA (cycle 09): what was falling on screen while the reading's frames were measured (the falling
   * snow / rain layer's own state, client/src/world/Snowfall.tsx). Nothing identifying: one of three words.
   */
  precip?: PerfPrecip;
}

/** Brief RA: what the falling-snow layer drew while a reading's frames were measured. */
export type PerfPrecip = 'none' | 'snow' | 'rain';
export const PERF_PRECIPS: readonly PerfPrecip[] = ['none', 'snow', 'rain'];

/** Largest accepted request body (bytes of JSON). */
export const PERF_READING_MAX_BYTES = 2048;
/** Longest graphics chip name kept (chars, after cleaning). */
export const PERF_GPU_MAX = 120;

/** The payload's keys, in the order the preview lists them (gpu last, only when ticked). */
export const PERF_READING_KEYS = [
  'v', 'fps', 'p50Ms', 'p95Ms', 'frames', 'calls', 'triangles', 'tier', 'tierReason', 'quality', 'dpr', 'deviceDpr',
  'canvasW', 'canvasH', 'viewW', 'viewH', 'device', 'browser', 'browserMajor', 'webgl', 'msaa', 'shadowMap', 'precip', 'gpu',
] as const satisfies readonly (keyof PerfReadingPayload)[];

const TIERS = ['high', 'phone', 'safe'] as const;
const REASONS = ['auto', 'chosen', 'stepped-down'] as const;
const QUALITIES = ['low', 'medium', 'high'] as const;
const DEVICES = ['phone', 'desktop'] as const;

/** Clean a graphics chip name: control / format characters out, whitespace collapsed, capped. '' = nothing left. */
export function cleanGpuName(s: string): string {
  // eslint-disable-next-line no-control-regex
  const noCtl = s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, ' ');
  return noCtl.replace(/\s+/g, ' ').trim().slice(0, PERF_GPU_MAX).trim();
}

/** Pure server-side validation/clamp: null = refuse. Never echoes unknown keys. */
export function cleanPerfReading(raw: unknown): PerfReadingPayload | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (o.v !== PERF_READING_VERSION) return null;
  let bad = false;
  /** A finite number clamped to [min, max]; `int` rounds. Anything else refuses the reading. */
  const num = (k: string, min: number, max: number, int = false, digits = 2): number => {
    const v = o[k];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      bad = true;
      return 0;
    }
    const c = Math.min(max, Math.max(min, v));
    if (int) return Math.round(c);
    const f = 10 ** digits;
    return Math.round(c * f) / f;
  };
  const pick = <T extends string>(k: string, allowed: readonly T[]): T => {
    const v = o[k];
    if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) {
      bad = true;
      return allowed[0]!;
    }
    return v as T;
  };
  const round10 = (n: number) => Math.round(n / 10) * 10;
  const out: PerfReadingPayload = {
    v: 1,
    fps: num('fps', 0, 1000, false, 1),
    p50Ms: num('p50Ms', 0, 10_000, false, 1),
    p95Ms: num('p95Ms', 0, 10_000, false, 1),
    frames: num('frames', 0, 100_000, true),
    calls: num('calls', 0, 1_000_000, true),
    triangles: num('triangles', 0, 1_000_000_000, true),
    tier: pick('tier', TIERS),
    tierReason: pick('tierReason', REASONS),
    quality: pick('quality', QUALITIES),
    dpr: num('dpr', 0.1, 8),
    deviceDpr: num('deviceDpr', 0.1, 8),
    canvasW: num('canvasW', 0, 16_384, true),
    canvasH: num('canvasH', 0, 16_384, true),
    viewW: round10(num('viewW', 0, 10_000, true)),
    viewH: round10(num('viewH', 0, 10_000, true)),
    device: pick('device', DEVICES),
    browser: pick('browser', BROWSER_FAMILIES),
    browserMajor: num('browserMajor', 0, 999, true),
    webgl: o.webgl === 1 || o.webgl === 2 ? o.webgl : ((bad = true), 1),
    msaa: typeof o.msaa === 'boolean' ? o.msaa : ((bad = true), false),
    shadowMap: num('shadowMap', 0, 16_384, true),
  };
  // Brief RA: one of the three words, else dropped (an unknown value never refuses the reading, never echoes).
  if (typeof o.precip === 'string' && (PERF_PRECIPS as readonly string[]).includes(o.precip)) out.precip = o.precip as PerfPrecip;
  if (o.gpu !== undefined) {
    if (typeof o.gpu !== 'string') return null;
    const g = cleanGpuName(o.gpu);
    if (g) out.gpu = g;
  }
  return bad ? null : out;
}
