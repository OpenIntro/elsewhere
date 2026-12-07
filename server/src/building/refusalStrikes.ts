/**
 * Cycle 12 (Brief BM): build floods reach the automatic mute.
 *
 * Every other room message hands each rate-limit refusal to `moderation.noteRateLimited` (8 strikes in
 * `CONFIG.moderation.abuseWindowMs` = one automatic chat mute). The four build messages (place, remove,
 * clear, edit text) share the `build` bucket, and the real client can meet an occasional refusal in an
 * honest drag (it stops after its second one), so they count more slowly: one strike per
 * `BUILD_REFUSALS_PER_STRIKE` `rate_limited` refusals of one profile within the same window. 32 refusals
 * in a minute (8 strikes) are only reached by a client ignoring every refusal.
 *
 * Pure: no I/O, no moderation import; the building service calls `noteRateLimited` when `note` says so.
 */

/** `rate_limited` build refusals per strike. 0 = build refusals never count (the owner's revert). */
export const BUILD_REFUSALS_PER_STRIKE = 4;

/** Profiles remembered at most (the oldest is dropped past this). */
export const MAX_TRACKED_PROFILES = 5_000;

export interface RefusalCounterOptions {
  /** Refusals per strike; 0 (or less) = never a strike. */
  perStrike: number;
  /** Refusals older than this (ms) drop out (CONFIG.moderation.abuseWindowMs). */
  windowMs: number;
  now: () => number;
  /** Bound on remembered profiles (default MAX_TRACKED_PROFILES). */
  maxProfiles?: number;
}

export interface RefusalCounter {
  /**
   * Note one `rate_limited` build refusal of `profileId`; true on every `perStrike`-th refusal in the window
   * (the refusals behind a strike are used up by it, so the next strike needs `perStrike` new ones).
   */
  note(profileId: string): boolean;
  /** Profiles currently remembered (tests). */
  size(): number;
}

export function createRefusalCounter(opts: RefusalCounterOptions): RefusalCounter {
  const maxProfiles = opts.maxProfiles ?? MAX_TRACKED_PROFILES;
  /** Per profile: the times of its refusals within the window (oldest first). Map order = least recently noted first. */
  const times = new Map<string, number[]>();

  return {
    note(profileId) {
      if (!(opts.perStrike > 0)) return false;
      const t = opts.now();
      const kept = (times.get(profileId) ?? []).filter((x) => t - x < opts.windowMs);
      kept.push(t);
      // Re-insert so the map's first key is always the profile noted longest ago.
      times.delete(profileId);
      times.set(profileId, kept);
      while (times.size > maxProfiles) {
        const oldest = times.keys().next().value;
        if (oldest === undefined) break;
        times.delete(oldest);
      }
      // Prune other profiles whose refusals have all aged out (bounded work: stop at the first live one).
      for (const [id, arr] of times) {
        if (id === profileId) break;
        if (arr.length && t - arr[arr.length - 1]! < opts.windowMs) break;
        times.delete(id);
      }
      if (kept.length < opts.perStrike) return false;
      // A strike uses up the refusals that made it (a steady flood keeps earning one strike per `perStrike`).
      times.delete(profileId);
      return true;
    },
    size: () => times.size,
  };
}
