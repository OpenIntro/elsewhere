/**
 * Brief GA: gatherings on the client (server/src/gatherings decides everything). The list this player may
 * see (S2C.gatherings: on join, whenever it changes, on list), the answer to their own request
 * (S2C.gatheringResult) and the "starting now" note (S2C.gatheringStarting, only to those who said
 * they'd come). Read-only `snapshot().gatherings` (ids, going counts, starting) for tests.
 *
 * Also the pure helpers the What's on tab, the toast and the map use: times in the player's own time zone
 * (never the world clock), the posting form's local date / time ⇄ UTC, the live markers.
 */
import { create } from 'zustand';
import {
  C2S,
  CONFIG,
  GATHERING_PLACE_NAMES,
  LOCATIONS,
  S2C,
  gatheringWindow,
  type GatheringPayload,
  type GatheringPlace,
  type GatheringResultPayload,
  type GatheringRules,
  type GatheringStartingPayload,
  type GatheringWire,
  type ReportReason,
} from '@elsewhere/shared';
import { net } from './connection.js';
import { registerDebugSection } from './debug.js';

export interface GatheringsState {
  list: GatheringWire[];
  /** The server said gatherings are paused (GATHERINGS_ENABLED off). */
  paused: boolean;
  /** The server's numbers (lead, horizon, step, duration); CONFIG until the first list. */
  rules: GatheringRules;
  /** Set once the first S2C.gatherings arrived. */
  synced: boolean;
  result: (GatheringResultPayload & { at: number }) | null;
  starting: GatheringStartingPayload | null;
  pending: number;
  set(patch: Partial<GatheringsState>): void;
}

const DEFAULT_RULES: GatheringRules = {
  leadMinutes: CONFIG.gatherings.leadMinutes,
  horizonDays: CONFIG.gatherings.horizonDays,
  stepMinutes: CONFIG.gatherings.stepMinutes,
  durationMinutes: CONFIG.gatherings.durationMinutes,
  titleMax: CONFIG.gatherings.titleMax,
};

export const useGatheringsStore = create<GatheringsState>((set) => ({
  list: [],
  paused: false,
  rules: DEFAULT_RULES,
  synced: false,
  result: null,
  starting: null,
  pending: 0,
  set: (patch) => set(patch),
}));

const st = () => useGatheringsStore.getState();

net.on(S2C.gatherings, (p) => {
  const list = Array.isArray(p.gatherings) ? p.gatherings : [];
  const starting = st().starting;
  // A start note for a gathering that is gone (cancelled, removed) is dropped.
  st().set({ list, paused: !!p.paused, rules: p.rules ?? st().rules, synced: true, ...(starting && !list.some((g) => g.id === starting.id) ? { starting: null } : {}) });
});
net.on(S2C.gatheringResult, (r) => {
  const s = st();
  s.set({ result: { ...r, at: Date.now() }, pending: Math.max(0, s.pending - 1) });
});
net.on(S2C.gatheringStarting, (n) => st().set({ starting: n }));
// Blocking or unblocking someone changes which gatherings this player may see: ask again.
net.on(S2C.moderation, (a) => {
  if (a.action === 'blocked' || a.action === 'unblocked') net.send(C2S.gathering, { action: 'list' });
});
net.onLifecycle((e) => {
  if (e === 'joined') st().set({ list: [], paused: false, synced: false, result: null, starting: null, pending: 0 });
  if (e === 'resumed') net.send(C2S.gathering, { action: 'list' });
});

function send(payload: GatheringPayload): boolean {
  const ok = net.send(C2S.gathering, payload);
  if (ok) st().set({ pending: st().pending + 1, result: null });
  return ok;
}

export const gatheringActions = {
  post(title: string, place: GatheringPlace, startsAt: number): boolean {
    const t = title.trim();
    if (!t || [...t].length > st().rules.titleMax) return false;
    return send({ action: 'post', title: t, place, startsAt });
  },
  rsvp: (id: string) => send({ action: 'rsvp', id }),
  unrsvp: (id: string) => send({ action: 'unrsvp', id }),
  cancel: (id: string) => send({ action: 'cancel', id }),
  report: (id: string, reason: ReportReason = 'inappropriate_content') => send({ action: 'report', id, reason }),
  list: () => net.send(C2S.gathering, { action: 'list' }),
  dismissStarting: () => st().set({ starting: null }),
};

registerDebugSection('gatherings', () => {
  const s = st();
  return {
    synced: s.synced,
    paused: s.paused,
    ids: s.list.map((g) => g.id),
    list: s.list.map((g) => ({ id: g.id, title: g.title, place: g.place, startsAt: g.startsAt, endsAt: g.endsAt, going: g.going, iAmGoing: g.iAmGoing, mine: g.mine, ...(g.goingNames ? { goingNames: [...g.goingNames] } : {}) })),
    starting: s.starting ? s.starting.id : null,
    result: s.result,
    pending: s.pending,
  };
});

// --- pure helpers (unit tested) ------------------------------------------------------------------------------

const MIN = 60_000;

/** Where a gathering is, as a sentence reads it: "the Café", "Ash’s home". */
export function placeLabel(g: { place: GatheringPlace; homeOwnerId?: string }, homeOwnerName?: string): string {
  if (g.place === 'home') return homeOwnerName ? `${homeOwnerName}’s home` : 'a home';
  return GATHERING_PLACE_NAMES[g.place];
}
/** Sentence start ("The Café"). */
export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The local calendar day of `ms` in `timeZone` (undefined = this browser's), as YYYY-MM-DD. */
function dayKey(ms: number, timeZone?: string): string {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return f.format(new Date(ms));
}

/**
 * A start time in the viewer's own time zone: "Today, 19:30", "Tomorrow, 08:00", "Sat 6 Dec, 19:30".
 * The caller adds "your time" (the panel labels every time as such).
 */
export function formatWhen(ms: number, nowMs: number, opts: { timeZone?: string; locale?: string } = {}): string {
  const { timeZone, locale } = opts;
  const time = new Intl.DateTimeFormat(locale, { timeZone, hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
  const day = dayKey(ms, timeZone);
  if (day === dayKey(nowMs, timeZone)) return `Today, ${time}`;
  if (day === dayKey(nowMs + 24 * 60 * MIN, timeZone)) return `Tomorrow, ${time}`;
  const date = new Intl.DateTimeFormat(locale, { timeZone, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(ms));
  return `${date}, ${time}`;
}

/** "in 12 min", "in 3 h", "now". */
export function startsIn(ms: number, nowMs: number): string {
  const d = ms - nowMs;
  if (d <= 0) return 'now';
  if (d < 60 * MIN) return `in ${Math.max(1, Math.ceil(d / MIN))} min`;
  if (d < 48 * 60 * MIN) return `in ${Math.round(d / (60 * MIN))} h`;
  return `in ${Math.round(d / (24 * 60 * MIN))} days`;
}

export type GatheringPhase = 'upcoming' | 'live' | 'over';
export function phaseOf(g: { startsAt: number; endsAt: number }, nowMs: number): GatheringPhase {
  if (nowMs >= g.endsAt) return 'over';
  return nowMs >= g.startsAt ? 'live' : 'upcoming';
}

const pad = (n: number) => String(n).padStart(2, '0');
/** UTC ms → the browser's local date and time inputs ("YYYY-MM-DD", "HH:MM"). */
export function toLocalInputs(ms: number): { date: string; time: string } {
  const d = new Date(ms);
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}
/** The browser's local date and time inputs → UTC ms (NaN when incomplete). The server re-validates. */
export function fromLocalInputs(date: string, time: string): number {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const tm = /^(\d{2}):(\d{2})/.exec(time);
  if (!dm || !tm) return Number.NaN;
  return new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), Number(tm[1]), Number(tm[2]), 0, 0).getTime();
}
/** The form's first suggestion: the earliest start the server's window allows, rounded up to a step. */
export function defaultStart(nowMs: number, rules: GatheringRules): number {
  return gatheringWindow(nowMs, { ...CONFIG.gatherings, ...rules }).earliest;
}

export interface LiveMarker {
  id: string;
  title: string;
  x: number;
  z: number;
}
/** The map's marks: gatherings happening now (at most 5), at the place's centre or on the home's pin. */
export function liveMarkers(list: readonly GatheringWire[], nowMs: number, homeCentre: (ownerId: string) => { x: number; z: number } | null, max = 5): LiveMarker[] {
  const out: LiveMarker[] = [];
  for (const g of list) {
    if (out.length >= max) break;
    if (phaseOf(g, nowMs) !== 'live') continue;
    let at: { x: number; z: number } | null = null;
    if (g.place === 'home') at = g.homeOwnerId ? homeCentre(g.homeOwnerId) : null;
    else {
      const l = LOCATIONS.find((x) => x.id === g.place);
      at = l ? { x: l.center.x, z: l.center.z } : null;
    }
    if (at) out.push({ id: g.id, title: g.title, x: at.x, z: at.z });
  }
  return out;
}
