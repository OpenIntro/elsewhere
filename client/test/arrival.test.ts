/**
 * Brief AR: the touch hint's lines, the "On the island today" card's lines from real-shaped responses
 * (including the quiet day), the first-walk rule, and the "Keep your place" rule.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { TodayResponse } from '@elsewhere/shared';
import { FIRST_WALK_M, isQuietDay, todayLines, touchHintLines, walkedAway } from '../src/ui/TodayCard.js';
import { keepPlaceShows, shouldOfferKeepPlace, triggerOf, useKeepPlace } from '../src/ui/keepPlace.js';
import { slotTurn, usePromptSlot } from '../src/ui/promptSlot.js';
import { ENTERING_BUSY_TEXT, ENTERING_TEXT, enteringText } from '../src/ui/Onboarding.js';

const MIN = 60_000;
// Thursday 3 Dec 2026, 18:00 UTC.
const NOW = Date.UTC(2026, 11, 3, 18, 0, 0);
const UTC = { timeZone: 'UTC', locale: 'en-GB' };

function today(patch: Partial<TodayResponse> = {}): TodayResponse {
  return { visitors24h: 12, onlineNow: 2, latestGazette: null, fountainNeeds: null, nextGathering: null, ...patch };
}

afterEach(() => {
  useKeepPlace.setState({ pending: false, trigger: null });
  usePromptSlot.setState({ wanting: [] });
});

describe('touch hint', () => {
  it('the four lines, with ⤒ only while the jump button shows', () => {
    expect(touchHintLines('button')).toEqual(['Tap the ground to walk', 'Tap a thing or a person to use it', 'Double-tap or tap ⤒ to jump', 'Pinch to zoom']);
    expect(touchHintLines('doubleTap')).toEqual(['Tap the ground to walk', 'Tap a thing or a person to use it', 'Double-tap to jump', 'Pinch to zoom']);
  });
  it('no jump line when the server has jumping off', () => {
    expect(touchHintLines('off')).toEqual(['Tap the ground to walk', 'Tap a thing or a person to use it', 'Pinch to zoom']);
  });
  it('the hint goes with the first walk (≥ 1.5 m from where you stood)', () => {
    expect(walkedAway({ x: 0, z: 0 }, { x: 1, z: 1 })).toBe(false);
    expect(walkedAway({ x: 0, z: 0 }, { x: FIRST_WALK_M, z: 0 })).toBe(true);
    expect(walkedAway({ x: 3, z: 3 }, { x: 3, z: 1.4 })).toBe(true);
  });
});

describe('today card', () => {
  it('every line from the real numbers', () => {
    const r = today({
      latestGazette: { id: 'iss_3', title: 'Vol. 1, No. 3 — A misty morning, world-day 12' },
      fountainNeeds: 3,
      nextGathering: { title: 'Piano night', place: 'cafe', startsAt: NOW + 2 * 60 * MIN },
    });
    expect(todayLines(r, NOW, UTC)).toEqual([
      { key: 'people', text: '12 visitors in the last day · 2 here now' },
      { key: 'gathering', text: 'Next gathering: Piano night, the Café, Today, 20:00 your time' },
      { key: 'gazette', text: 'In the Gazette: Vol. 1, No. 3 — A misty morning, world-day 12' },
      { key: 'fountain', text: 'The fountain is waiting for at least 3 more people' },
    ]);
  });
  it('the gathering time is in the viewer’s own zone', () => {
    const r = today({ nextGathering: { title: 'Swim', place: 'waterfront', startsAt: NOW + 7 * 60 * MIN } });
    expect(todayLines(r, NOW, { timeZone: 'Asia/Tokyo', locale: 'en-GB' })[1]!.text).toBe('Next gathering: Swim, the Waterfront, Today, 10:00 your time');
    expect(todayLines(r, NOW, { timeZone: 'America/New_York', locale: 'en-GB' })[1]!.text).toBe('Next gathering: Swim, the Waterfront, Today, 20:00 your time');
  });
  it('singulars; no fountain line at 0 or at the last stage', () => {
    expect(todayLines(today({ visitors24h: 1, onlineNow: 2, fountainNeeds: 1 }), NOW, UTC).map((l) => l.text)).toEqual(['1 visitor in the last day · 2 here now', 'The fountain is waiting for at least 1 more person']);
    expect(todayLines(today({ fountainNeeds: 0 }), NOW, UTC).map((l) => l.key)).toEqual(['people']);
    expect(todayLines(today({ fountainNeeds: null }), NOW, UTC).map((l) => l.key)).toEqual(['people']);
  });
  it('a quiet day says so, and never makes up a number', () => {
    const quiet = today({ visitors24h: 1, onlineNow: 1, fountainNeeds: 3 });
    expect(isQuietDay(quiet)).toBe(true);
    const lines = todayLines(quiet, NOW, UTC);
    expect(lines.map((l) => l.text)).toEqual(['Quiet today. You might be the first.', 'The fountain is waiting for at least 3 more people']);
    expect(isQuietDay(today({ visitors24h: 0, onlineNow: 0 }))).toBe(true);
    // Not quiet: someone else came today, someone else is here, or something is planned.
    expect(isQuietDay(today({ visitors24h: 2, onlineNow: 1 }))).toBe(false);
    expect(isQuietDay(today({ visitors24h: 1, onlineNow: 2 }))).toBe(false);
    expect(isQuietDay(today({ visitors24h: 1, onlineNow: 1, nextGathering: { title: 'x', place: 'cafe', startsAt: NOW + MIN } }))).toBe(false);
  });
});

describe('keep your place', () => {
  it('only a placed piece, a home made or a letter sent counts, and only when it worked', () => {
    expect(triggerOf({ type: 'build', action: 'place', ok: true })).toBe('piece');
    expect(triggerOf({ type: 'build', action: 'place', ok: false })).toBeNull();
    expect(triggerOf({ type: 'build', action: 'remove', ok: true })).toBeNull();
    expect(triggerOf({ type: 'home', action: 'set', ok: true })).toBe('home');
    expect(triggerOf({ type: 'home', action: 'pin', ok: true })).toBeNull();
    expect(triggerOf({ type: 'letter', action: 'send', ok: true })).toBe('letter');
    expect(triggerOf({ type: 'letter', action: 'receive', ok: true })).toBeNull();
  });
  it('guests only, once per browser, the first trigger only', () => {
    expect(shouldOfferKeepPlace({ kind: 'guest', shown: false, pending: false, trigger: 'piece' })).toBe(true);
    expect(shouldOfferKeepPlace({ kind: 'registered', shown: false, pending: false, trigger: 'piece' })).toBe(false);
    expect(shouldOfferKeepPlace({ kind: undefined, shown: false, pending: false, trigger: 'piece' })).toBe(false);
    expect(shouldOfferKeepPlace({ kind: 'guest', shown: true, pending: false, trigger: 'letter' })).toBe(false);
    expect(shouldOfferKeepPlace({ kind: 'guest', shown: false, pending: true, trigger: 'home' })).toBe(false);
    expect(shouldOfferKeepPlace({ kind: 'guest', shown: false, pending: false, trigger: null })).toBe(false);
  });
  it('shows in its turn of the prompt slot (after a gathering note, before a reading), never over the invite or letter notes, never to an account', () => {
    const base = { pending: true, kind: 'guest' as const, inviteShowing: false, letterShowing: false, building: false };
    expect(keepPlaceShows({ ...base, turn: slotTurn(['keepPlace', 'perfReading'], 'keepPlace') })).toBe(true);
    expect(keepPlaceShows({ ...base, turn: slotTurn(['keepPlace', 'gathering'], 'keepPlace') })).toBe(false);
    expect(keepPlaceShows({ ...base, turn: true, inviteShowing: true })).toBe(false);
    expect(keepPlaceShows({ ...base, turn: true, letterShowing: true })).toBe(false);
    expect(keepPlaceShows({ ...base, turn: true, kind: 'registered' })).toBe(false);
    expect(keepPlaceShows({ ...base, turn: true, pending: false })).toBe(false);
    // Not over the world while building: it waits for Done.
    expect(keepPlaceShows({ ...base, turn: true, building: true })).toBe(false);
  });
  it('the store: asked once, closed for good', () => {
    useKeepPlace.getState().ask('piece');
    expect(useKeepPlace.getState()).toMatchObject({ pending: true, trigger: 'piece' });
    useKeepPlace.getState().close();
    expect(useKeepPlace.getState().pending).toBe(false);
  });
});

describe('the entering step (Brief PL: an honest wait)', () => {
  it('busy: says why while the connection waits behind the network limit', () => {
    expect(enteringText('connecting', 'busy')).toBe(ENTERING_BUSY_TEXT);
    expect(ENTERING_BUSY_TEXT).toBe('Lots of people are arriving from your network — you’ll be in shortly.');
  });
  it('not busy: the usual line (connecting, or in)', () => {
    expect(ENTERING_TEXT).toBe('Stepping into the Town Square…');
    expect(enteringText('idle', null)).toBe(ENTERING_TEXT);
    expect(enteringText('connecting', null)).toBe(ENTERING_TEXT);
    expect(enteringText('connected', null)).toBe(ENTERING_TEXT);
  });
  it('an error, or a busy that is not this first connection, keeps the usual line', () => {
    expect(enteringText('connecting', 'Server unreachable')).toBe(ENTERING_TEXT);
    expect(enteringText('error', 'busy')).toBe(ENTERING_TEXT);
    expect(enteringText('error', 'Too many requests')).toBe(ENTERING_TEXT);
    expect(enteringText('reconnecting', 'busy')).toBe(ENTERING_TEXT);
    expect(enteringText('disconnected', 'kicked')).toBe(ENTERING_TEXT);
  });
});
