/**
 * Brief GA: gatherings — "I'll come". A player posts a short title, a place and a real time (UTC ms, shown
 * to every viewer in their own time zone); others say "I'll come" and may take it back. Every gathering,
 * every answer and every count comes from a real player's action; the server decides everything
 * (server/src/gatherings). This file holds the wire types and the pure form check the client (the form) and
 * the server (the authority) share.
 *
 * Pure, no DOM / Node APIs; imports only ./config.js (and types).
 */
import { CONFIG } from './config.js';
import type { ReportReason } from './protocol.js';

export type GatheringPlace = 'town_square' | 'cafe' | 'town_hall' | 'workshop' | 'waterfront' | 'cove_meadow' | 'home';
export const GATHERING_PLACES: readonly GatheringPlace[] = ['town_square', 'cafe', 'town_hall', 'workshop', 'waterfront', 'cove_meadow', 'home'];
export const GATHERING_TITLE_MAX = 48;

/** The places' names as players read them ("someone's home" for 'home'; the panel names the owner). */
export const GATHERING_PLACE_NAMES: Readonly<Record<GatheringPlace, string>> = {
  town_square: 'Town Square',
  cafe: 'the Café',
  town_hall: 'Town Hall',
  workshop: 'the Workshop',
  waterfront: 'the Waterfront',
  cove_meadow: 'Cove Meadow',
  home: 'a home',
};

export interface GatheringWire {
  id: string;
  /** The server's sanitized + filtered text. */
  title: string;
  place: GatheringPlace;
  /** For place 'home': whose home (its pin must be visible to this viewer). */
  homeOwnerId?: string;
  /** Server UTC ms (multiple of 5 min). */
  startsAt: number;
  /** startsAt + CONFIG.gatherings.durationMinutes. */
  endsAt: number;
  /** Poster's display name (as in chat). */
  postedBy: string;
  /** This viewer posted it. */
  mine: boolean;
  /** "I'll come" count (real profiles). */
  going: number;
  iAmGoing: boolean;
  /** Only when mine: the names of those who said they'd come. */
  goingNames?: string[];
}
/** The server's numbers the posting form needs (its env may differ from CONFIG, e.g. in tests). */
export interface GatheringRules {
  leadMinutes: number;
  horizonDays: number;
  stepMinutes: number;
  durationMinutes: number;
  titleMax: number;
}
/**
 * Upcoming + live, soonest first. Optional (GA): `paused` = GATHERINGS_ENABLED is off on this server;
 * `rules` = the numbers in force there.
 */
export interface GatheringsPayload {
  gatherings: GatheringWire[];
  paused?: boolean;
  rules?: GatheringRules;
}
export type GatheringPayload =
  | { action: 'post'; title: string; place: GatheringPlace; startsAt: number }
  | { action: 'rsvp' | 'unrsvp' | 'cancel'; id: string }
  | { action: 'list' }
  | { action: 'report'; id: string; reason: ReportReason };
export type GatheringRefusal = 'bad_request' | 'rate_limited' | 'too_new' | 'muted' | 'banned' | 'title' | 'place' | 'no_home' | 'time' | 'one_each' | 'full' | 'not_found' | 'blocked';
export interface GatheringResultPayload {
  action: GatheringPayload['action'];
  ok: boolean;
  reason?: GatheringRefusal;
  text: string;
  id?: string;
}
export interface GatheringStartingPayload {
  id: string;
  title: string;
  place: GatheringPlace;
  homeOwnerId?: string;
  endsAt: number;
}

/** The numbers validateGathering reads (CONFIG.gatherings, or the server's env-adjusted copy). */
export type GatheringsConfig = { readonly [K in keyof typeof CONFIG.gatherings]: number };

const MINUTE = 60_000;

/** A start time rounded to the nearest whole step (UTC). */
export function roundGatheringStart(ms: number, cfg: GatheringsConfig = CONFIG.gatherings): number {
  const step = cfg.stepMinutes * MINUTE;
  return Math.round(ms / step) * step;
}

/** The earliest and latest start times allowed at `nowMs` (both whole steps). */
export function gatheringWindow(nowMs: number, cfg: GatheringsConfig = CONFIG.gatherings): { earliest: number; latest: number } {
  const step = cfg.stepMinutes * MINUTE;
  return {
    earliest: Math.ceil((nowMs + cfg.leadMinutes * MINUTE) / step) * step,
    latest: Math.floor((nowMs + cfg.horizonDays * 24 * 60 * MINUTE) / step) * step,
  };
}

/**
 * Pure check used by client (form) and server (authority): title after trim (non-empty, at most
 * `titleMax` characters), place, time window (`lead ≤ startsAt − now ≤ horizon`, a whole multiple of
 * `stepMinutes`). Null = acceptable. The server also sanitizes, filters and moderates the title.
 */
export function validateGathering(p: { title: string; place: GatheringPlace; startsAt: number }, nowMs: number, cfg: GatheringsConfig = CONFIG.gatherings): GatheringRefusal | null {
  if (!p || typeof p !== 'object') return 'bad_request';
  if (typeof p.title !== 'string') return 'title';
  const title = p.title.trim();
  if (!title || [...title].length > cfg.titleMax) return 'title';
  if (typeof p.place !== 'string' || !GATHERING_PLACES.includes(p.place)) return 'place';
  const t = p.startsAt;
  if (typeof t !== 'number' || !Number.isFinite(t) || !Number.isInteger(t)) return 'time';
  if (t % (cfg.stepMinutes * MINUTE) !== 0) return 'time';
  const ahead = t - nowMs;
  if (ahead < cfg.leadMinutes * MINUTE || ahead > cfg.horizonDays * 24 * 60 * MINUTE) return 'time';
  return null;
}

/** What each refusal says (the server sends these; the client never makes up its own). */
export const GATHERING_REFUSAL_TEXT: Readonly<Record<GatheringRefusal, string>> = {
  bad_request: 'That did not work.',
  rate_limited: 'Give it a moment, then try again.',
  too_new: 'You can post a gathering once you have been on the island for half an hour.',
  muted: 'Writing is paused for you right now.',
  banned: 'You can’t post gatherings right now.',
  title: 'Give it a short title (up to 48 letters).',
  place: 'Pick one of the places.',
  no_home: 'Your home needs to be on the map to hold a gathering there.',
  time: 'Pick a time at least a little ahead and within the next seven days.',
  one_each: 'You already have a gathering planned. Cancel it first to post another.',
  full: 'That is full right now.',
  not_found: 'That gathering is not on any more.',
  blocked: 'That gathering is not on any more.',
};
