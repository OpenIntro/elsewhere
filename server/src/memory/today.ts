/**
 * Brief AR (cycle 08): "On the island today" — the real aggregates behind GET API.today.
 *
 *  - visitors24h: profiles whose last_seen_at is within the last 24 h (one SQL COUNT; keepers are not
 *    profiles; three guest tabs of one person are three profiles, hence "visitors").
 *  - onlineNow: the players joined in the world rooms now (the route reads the room registry, as the admin
 *    players route does).
 *  - latestGazette: the latest issue's own server-written title.
 *  - fountainNeeds: the next fountain stage's distinct-people requirement minus the fountain's current
 *    distinct count (null at the last stage; never negative).
 *  - nextGathering: per request, through the gatherings service (respects the viewer's blocks).
 *
 * The aggregate part is cached for `cacheMs` (60 s); nextGathering is never cached. No names, ids or
 * positions are returned: the response has exactly the five TodayResponse keys.
 */
import type { GatheringPlace, TodayResponse } from '@elsewhere/shared';

export const TODAY_CACHE_MS = 60_000;
export const DAY_MS = 24 * 60 * 60 * 1000;

export interface TodaySources {
  /** Read-only SQL (persistence.sql.query). */
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** persistence.gazette.latest(). */
  latestGazette(): Promise<{ id: string; title: string } | null>;
  /** Connected players over all world rooms right now. */
  onlineNow(): Promise<number>;
  /** The fountain's current stage and distinct contributors (collective facts). */
  fountain(): { stage: number; distinct: number };
  /** The fountain rule's stages (distinct-people requirement of each). */
  fountainStages(): readonly { distinct: number }[];
  /** The next upcoming gathering this viewer may see (gatherings.nextFor), or null. */
  nextGathering?(viewerProfileId: string): { title: string; place: GatheringPlace; startsAt: number } | null;
  now?: () => number;
  cacheMs?: number;
}

/** Pure: distinct people the fountain still needs for its next stage; null at the last stage. */
export function fountainNeeds(stage: number, distinct: number, stages: readonly { distinct: number }[]): number | null {
  const next = stages[Math.max(0, Math.floor(stage))];
  if (!next) return null;
  return Math.max(0, next.distinct - Math.max(0, distinct));
}

const int = (v: unknown): number => {
  const n = typeof v === 'bigint' ? Number(v) : Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
};

export interface TodayService {
  get(viewerProfileId: string): Promise<TodayResponse>;
  /** Drop the cached aggregates (tests). */
  invalidate(): void;
}

type Aggregates = Omit<TodayResponse, 'nextGathering'>;

export function createToday(src: TodaySources): TodayService {
  const now = src.now ?? Date.now;
  const cacheMs = src.cacheMs ?? TODAY_CACHE_MS;
  let cached: { at: number; value: Aggregates } | null = null;
  let pending: Promise<Aggregates> | null = null;

  async function compute(): Promise<Aggregates> {
    const t = now();
    const rows = await src.query<{ n: unknown }>('SELECT COUNT(*) AS n FROM profiles WHERE last_seen_at >= $1', [t - DAY_MS]);
    const g = await src.latestGazette();
    const f = src.fountain();
    return {
      visitors24h: int(rows[0]?.n),
      onlineNow: int(await src.onlineNow()),
      latestGazette: g && typeof g.id === 'string' && typeof g.title === 'string' ? { id: g.id, title: g.title } : null,
      fountainNeeds: fountainNeeds(f.stage, f.distinct, src.fountainStages()),
    };
  }

  async function aggregates(): Promise<Aggregates> {
    const t = now();
    if (cached && t - cached.at < cacheMs) return cached.value;
    if (!pending) {
      pending = compute().then(
        (value) => {
          cached = { at: t, value };
          pending = null;
          return value;
        },
        (err: unknown) => {
          pending = null;
          throw err;
        },
      );
    }
    return pending;
  }

  return {
    async get(viewer) {
      const a = await aggregates();
      const n = src.nextGathering?.(viewer) ?? null;
      // Exactly the five keys, built field by field (nothing from a source object leaks through).
      return {
        visitors24h: a.visitors24h,
        onlineNow: a.onlineNow,
        latestGazette: a.latestGazette ? { id: a.latestGazette.id, title: a.latestGazette.title } : null,
        fountainNeeds: a.fountainNeeds,
        nextGathering: n ? { title: n.title, place: n.place, startsAt: n.startsAt } : null,
      };
    },
    invalidate() {
      cached = null;
    },
  };
}
