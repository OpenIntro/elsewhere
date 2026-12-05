/**
 * Brief AR (cycle 08): "On the island today" — the aggregates GET API.today returns (session required).
 * Real stored data only: no names, ids or positions; the only player text is the next gathering's title,
 * already public in What's on.
 */
import type { GatheringPlace } from './gatherings.js';

export interface TodayResponse {
  /** Profiles whose last_seen_at is within the last 24 h (the viewer included). */
  visitors24h: number;
  /** Players connected now, summed over rooms (as /api/health). */
  onlineNow: number;
  /** The latest Gazette issue's own headline (server-written), or null. */
  latestGazette: { id: string; title: string } | null;
  /** Distinct people the fountain still needs for its next stage (null at the last stage). */
  fountainNeeds: number | null;
  /** GA's next upcoming gathering this viewer may see, or null. */
  nextGathering: { title: string; place: GatheringPlace; startsAt: number } | null;
}

/** The exact keys of TodayResponse (tests and the server's shape check). */
export const TODAY_KEYS = ['visitors24h', 'onlineNow', 'latestGazette', 'fountainNeeds', 'nextGathering'] as const;
