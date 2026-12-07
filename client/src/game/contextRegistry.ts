/**
 * The page's live WebGL contexts (every SafeCanvas registers its renderer), so the world canvas on a
 * phone is only created once every earlier context (the avatar maker's preview) is released and the
 * browser had a moment to free its memory. A context whose canvas has unmounted but is still not
 * lost after a grace period (react-three-fiber releases it asynchronously) is released here with
 * forceContextLoss().
 */

export interface ContextLike {
  getContext(): { isContextLost(): boolean };
  forceContextLoss(): void;
}

interface Entry {
  where: string;
  gl: ContextLike;
  unmountedAt: number | null;
}

const entries = new Set<Entry>();
let lastReleaseAt = Number.NEGATIVE_INFINITY;

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function isLost(e: Entry): boolean {
  try {
    return e.gl.getContext().isContextLost();
  } catch {
    return true;
  }
}

/** Drop entries whose context is gone (noting when the last one went). */
function prune(t: number): void {
  for (const e of entries) {
    if (isLost(e)) {
      entries.delete(e);
      lastReleaseAt = t;
    }
  }
}

export function registerContext(where: string, gl: ContextLike): () => void {
  const e: Entry = { where, gl, unmountedAt: null };
  entries.add(e);
  return () => {
    if (entries.has(e)) e.unmountedAt = now();
  };
}

/** Release unmounted contexts that are still alive after `graceMs`. Returns how many were released. */
export function releaseStale(graceMs = 250, t = now()): number {
  let n = 0;
  for (const e of entries) {
    if (e.unmountedAt !== null && t - e.unmountedAt >= graceMs && !isLost(e)) {
      try {
        e.gl.forceContextLoss();
        n++;
      } catch {
        /* already gone */
      }
    }
  }
  prune(t);
  return n;
}

/** Live contexts other than a mounted `exceptWhere` canvas's (an unmounted one of the same name counts). */
export function liveContexts(exceptWhere?: string, t = now()): string[] {
  prune(t);
  return [...entries].filter((e) => e.where !== exceptWhere || e.unmountedAt !== null).map((e) => e.where);
}

export function msSinceLastRelease(t = now()): number {
  return t - lastReleaseAt;
}

/**
 * How long to wait before creating a context (pure): 0 = now, null = still waiting for others to go.
 * `others` live contexts; `sinceRelease` ms since one was released; `gapMs` the pause wanted after a release;
 * `waitedMs` how long we have waited already; `maxWaitMs` give up waiting for others after this.
 */
export function mountDelay(others: number, sinceRelease: number, gapMs: number, waitedMs: number, maxWaitMs: number): number | null {
  if (others > 0 && waitedMs < maxWaitMs) return null;
  return Math.max(0, gapMs - sinceRelease);
}

/** Tests only. */
export function _resetRegistry(): void {
  entries.clear();
  lastReleaseAt = Number.NEGATIVE_INFINITY;
}
