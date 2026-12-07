/**
 * Brief GA: the client side of gatherings — times in the viewer's own zone (fixed offsets here), the posting
 * form's local inputs ⇄ UTC, the map's live marks, the start note's slot rule, and the store wiring.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { S2C, type GatheringStartingPayload, type GatheringWire, type GatheringsPayload } from '@elsewhere/shared';
import { net } from '../src/net/connection.js';
import { defaultStart, formatWhen, fromLocalInputs, liveMarkers, phaseOf, placeLabel, startsIn, toLocalInputs, useGatheringsStore } from '../src/net/gatherings.js';
import { gatheringToastShows, startingText } from '../src/ui/GatheringToast.js';
import { slotTurn, usePromptSlot } from '../src/ui/promptSlot.js';

const MIN = 60_000;
// Thursday 3 Dec 2026, 18:00 UTC.
const NOW = Date.UTC(2026, 11, 3, 18, 0, 0);

function g(patch: Partial<GatheringWire> = {}): GatheringWire {
  return { id: 'gat_1', title: 'Piano night', place: 'cafe', startsAt: NOW + 30 * MIN, endsAt: NOW + 90 * MIN, postedBy: 'Ash', mine: false, going: 0, iAmGoing: false, ...patch };
}
function emit(type: string, p: unknown): void {
  (net as unknown as { events: { emit(t: string, p: unknown): void } }).events.emit(type, p);
}
function lifecycle(e: string): void {
  (net as unknown as { emitLifecycle(e: string): void }).emitLifecycle(e);
}

afterEach(() => {
  lifecycle('joined');
  usePromptSlot.setState({ wanting: [] });
});

describe('times in the viewer’s own zone', () => {
  it('the same instant reads differently in New York, London and Tokyo; today / tomorrow by the viewer’s calendar', () => {
    const at = NOW + 90 * MIN; // 19:30 UTC
    expect(formatWhen(at, NOW, { timeZone: 'UTC', locale: 'en-GB' })).toBe('Today, 19:30');
    expect(formatWhen(at, NOW, { timeZone: 'America/New_York', locale: 'en-GB' })).toBe('Today, 14:30');
    // In Tokyo it is already Friday 03:00 at NOW; 19:30 UTC is Friday 04:30 there: still "today".
    expect(formatWhen(at, NOW, { timeZone: 'Asia/Tokyo', locale: 'en-GB' })).toBe('Today, 04:30');
    // 6 h later in UTC is past midnight in UTC: "tomorrow" there, still "today" in New York.
    const late = NOW + 6.5 * 60 * MIN; // 00:30 UTC Friday
    expect(formatWhen(late, NOW, { timeZone: 'UTC', locale: 'en-GB' })).toBe('Tomorrow, 00:30');
    expect(formatWhen(late, NOW, { timeZone: 'America/New_York', locale: 'en-GB' })).toBe('Today, 19:30');
    // Further ahead: weekday and date.
    expect(formatWhen(NOW + 3 * 24 * 60 * MIN, NOW, { timeZone: 'UTC', locale: 'en-GB' })).toBe('Sun 6 Dec, 18:00');
  });

  it('starts in / phase', () => {
    expect(startsIn(NOW + 30_000, NOW)).toBe('in 1 min');
    expect(startsIn(NOW + 12 * MIN, NOW)).toBe('in 12 min');
    expect(startsIn(NOW + 5 * 60 * MIN, NOW)).toBe('in 5 h');
    expect(startsIn(NOW + 4 * 24 * 60 * MIN, NOW)).toBe('in 4 days');
    expect(startsIn(NOW - 1, NOW)).toBe('now');
    expect(phaseOf(g(), NOW)).toBe('upcoming');
    expect(phaseOf(g(), NOW + 30 * MIN)).toBe('live');
    expect(phaseOf(g(), NOW + 90 * MIN)).toBe('over');
  });

  it('the form: local inputs ⇄ UTC round trip, and the first suggestion is the server’s earliest step', () => {
    const at = NOW + 95 * MIN;
    const { date, time } = toLocalInputs(at);
    expect(fromLocalInputs(date, time)).toBe(at);
    expect(Number.isNaN(fromLocalInputs('', '19:30'))).toBe(true);
    expect(Number.isNaN(fromLocalInputs('2026-12-03', 'x'))).toBe(true);
    const rules = { leadMinutes: 15, horizonDays: 7, stepMinutes: 5, durationMinutes: 60, titleMax: 48 };
    expect(defaultStart(NOW + 2 * MIN, rules)).toBe(NOW + 20 * MIN);
    expect(defaultStart(NOW, rules)).toBe(NOW + 15 * MIN);
    expect(defaultStart(NOW + 30_000, { ...rules, leadMinutes: 1 })).toBe(NOW + 5 * MIN);
  });

  it('place labels', () => {
    expect(placeLabel({ place: 'cafe' })).toBe('the Café');
    expect(placeLabel({ place: 'town_square' })).toBe('Town Square');
    expect(placeLabel({ place: 'home', homeOwnerId: 'g_a' }, 'Ash')).toBe('Ash’s home');
    expect(placeLabel({ place: 'home' })).toBe('a home');
    expect(startingText({ id: 'x', title: 'Piano night', place: 'cafe', endsAt: 0 })).toBe('Piano night is starting at the Café');
  });
});

describe('map marks', () => {
  it('only gatherings happening now, at most 5, on the place centre or the home pin (none for a hidden pin)', () => {
    const live = (i: number, patch: Partial<GatheringWire> = {}) => g({ id: `g${i}`, startsAt: NOW - MIN, endsAt: NOW + 59 * MIN, ...patch });
    const homes = (id: string) => (id === 'g_pinned' ? { x: -18, z: 1 } : null);
    expect(liveMarkers([g()], NOW, homes)).toEqual([]);
    expect(liveMarkers([live(1)], NOW, homes)).toEqual([{ id: 'g1', title: 'Piano night', x: 19, z: -9 }]);
    expect(liveMarkers([live(1, { place: 'home', homeOwnerId: 'g_pinned' }), live(2, { place: 'home', homeOwnerId: 'g_hidden' })], NOW, homes)).toEqual([{ id: 'g1', title: 'Piano night', x: -18, z: 1 }]);
    expect(liveMarkers(Array.from({ length: 8 }, (_, i) => live(i)), NOW, homes)).toHaveLength(5);
    expect(liveMarkers([live(1)], NOW + 60 * MIN, homes)).toEqual([]);
  });
});

describe('the start note', () => {
  const n: GatheringStartingPayload = { id: 'gat_1', title: 'Piano night', place: 'cafe', endsAt: NOW + 60 * MIN };
  it('shows only with the slot, never over the invite or the letter note, never after the end', () => {
    const base = { starting: n, wanting: ['gathering'] as const, inviteShowing: false, letterShowing: false, nowMs: NOW };
    expect(gatheringToastShows({ ...base, wanting: ['gathering'] })).toBe(true);
    expect(gatheringToastShows({ ...base, starting: null, wanting: ['gathering'] })).toBe(false);
    expect(gatheringToastShows({ ...base, wanting: ['gathering', 'keepPlace', 'perfReading'] })).toBe(true);
    expect(gatheringToastShows({ ...base, wanting: [] })).toBe(false);
    expect(gatheringToastShows({ ...base, wanting: ['gathering'], inviteShowing: true })).toBe(false);
    expect(gatheringToastShows({ ...base, wanting: ['gathering'], letterShowing: true })).toBe(false);
    expect(gatheringToastShows({ ...base, wanting: ['gathering'], nowMs: n.endsAt })).toBe(false);
    // The slot: gathering first, then keep-place, then a reading.
    expect(slotTurn(['perfReading', 'gathering'], 'perfReading')).toBe(false);
    expect(slotTurn(['perfReading', 'keepPlace'], 'keepPlace')).toBe(true);
  });

  it('never on screen together with the readings prompt (Brief PR): for every set of wanting prompts, at most one has the slot', () => {
    const ids = ['gathering', 'keepPlace', 'perfReading'] as const;
    for (let mask = 0; mask < 8; mask++) {
      const wanting = ids.filter((_, i) => mask & (1 << i));
      const note = gatheringToastShows({ starting: n, wanting, inviteShowing: false, letterShowing: false, nowMs: NOW });
      const readings = slotTurn(wanting, 'perfReading');
      expect(note && readings).toBe(false);
      expect(ids.filter((id) => slotTurn(wanting, id)).length).toBe(wanting.length ? 1 : 0);
      // The note goes first when both want it (a readings prompt already up yields until the note is gone).
      if (wanting.includes('gathering')) expect(note).toBe(true);
    }
  });
});

describe('store wiring', () => {
  it('S2C.gatherings fills the list (and the server’s rules); a start note for a gathering that is gone is dropped; joined resets', () => {
    const p: GatheringsPayload = { gatherings: [g()], rules: { leadMinutes: 1, horizonDays: 7, stepMinutes: 5, durationMinutes: 2, titleMax: 48 } };
    emit(S2C.gatherings, p);
    let s = useGatheringsStore.getState();
    expect(s.synced).toBe(true);
    expect(s.list.map((x) => x.id)).toEqual(['gat_1']);
    expect(s.rules.leadMinutes).toBe(1);
    emit(S2C.gatheringStarting, { id: 'gat_1', title: 'Piano night', place: 'cafe', endsAt: NOW });
    expect(useGatheringsStore.getState().starting?.id).toBe('gat_1');
    emit(S2C.gatherings, { gatherings: [g()] });
    expect(useGatheringsStore.getState().starting?.id).toBe('gat_1');
    emit(S2C.gatherings, { gatherings: [] });
    expect(useGatheringsStore.getState().starting).toBeNull();
    emit(S2C.gatherings, { gatherings: [], paused: true });
    expect(useGatheringsStore.getState().paused).toBe(true);
    emit(S2C.gatheringResult, { action: 'rsvp', ok: false, reason: 'not_found', text: 'That gathering is not on any more.' });
    expect(useGatheringsStore.getState().result).toMatchObject({ action: 'rsvp', ok: false, reason: 'not_found' });
    lifecycle('joined');
    s = useGatheringsStore.getState();
    expect(s).toMatchObject({ list: [], paused: false, synced: false, result: null, starting: null, pending: 0 });
  });
});
