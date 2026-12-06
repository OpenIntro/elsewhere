/**
 * Cycle 11 (Brief JR): joining from a shared address. A matchmake 429 ("busy": the per-address seat-burst guard
 * said wait) is not a failure: the page keeps waiting, spread out with jitter, for up to JOIN_429_BUDGET_MS.
 * The server alone decides who gets a seat; these helpers only decide when to ask again. Pure (no DOM / Node).
 * scripts/qa-probes-10.mjs (`sj`) imports them too, so its 30-pupil probe waits exactly as the page does.
 */

/** Lower bound of one wait after a 429 (the seat-burst bucket refills one token every 2 s). */
const JOIN_429_MIN_WAIT_MS = 2_000;
/** Upper bound of one wait after a 429. */
const JOIN_429_MAX_WAIT_MS = 15_000;
/** Jitter: a wait is the base × (1 + rand × JITTER), so ×1 to ×2.5. */
const JOIN_429_JITTER = 1.5;

/** Total time a page keeps trying after 429s before it shows the error with "Try again". */
export const JOIN_429_BUDGET_MS = 90_000;

const NAMED_WAIT = /too many join attempts\b[^]*?\btry again in (\d+(?:\.\d+)?) s\b/;

/** The wait the server named in a matchmake 429 ("…; try again in N s"), in ms, else null. */
export function joinRetryAfterMs(message: string): number | null {
  const m = NAMED_WAIT.exec(String(message ?? ''));
  if (!m) return null;
  const s = Number(m[1]);
  return Number.isFinite(s) && s >= 0 ? Math.round(s * 1000) : null;
}

/**
 * Client wait before join attempt `attempt` (0-based) after a 429: max(named wait, 2 s) × (1 + rand × 1.5),
 * capped at 15 s; pure, `rand` injected (Math.random() on the page). The wait does not grow with `attempt`: the
 * server's named wait already tracks the bucket, and the jitter spreads a group's retries over the refill.
 */
export function joinRetryDelayMs(attempt: number, namedMs: number | null, rand: number): number {
  const named = namedMs !== null && Number.isFinite(namedMs) && namedMs > 0 ? namedMs : 0;
  const r = Number.isFinite(rand) ? Math.min(1, Math.max(0, rand)) : 0;
  const base = Math.max(named, JOIN_429_MIN_WAIT_MS);
  return Math.min(JOIN_429_MAX_WAIT_MS, Math.round(base * (1 + r * JOIN_429_JITTER)));
}
