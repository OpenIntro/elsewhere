/**
 * Cycle 09, Brief TD: the take-down note's rule (`takeDownNoteShows`, one row per condition), my holiday
 * pieces (`myHolidayPieces`), the device memory (`withShown`, capped at 20), the texts, the prompt slot's
 * new lowest priority and the answer handling (`onTakeDownResult`).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { PIECE_KINDS, PIECES, type PieceKind } from '@elsewhere/shared';
import {
  TAKE_DOWN_NOTE_DELAY_MS,
  TAKE_DOWN_SHOWN_MAX,
  confirmText,
  myHolidayPieces,
  onTakeDownResult,
  outcomeText,
  takeDownNoteShows,
  takeDownNoteText,
  useTakeDown,
  withShown,
  type TakeDownNoteInput,
} from '../src/build/takeDown.js';
import { slotTurn, usePromptSlot } from '../src/ui/promptSlot.js';

afterEach(() => {
  usePromptSlot.setState({ wanting: [] });
  useTakeDown.getState().set({ pending: false, last: null, noteOpen: false, noteConfirm: false });
});

const ME = 'prof-me';
const base: TakeDownNoteInput = {
  weatherKnown: true,
  festive: false,
  count: 2,
  sinceJoinMs: TAKE_DOWN_NOTE_DELAY_MS,
  hintShowing: false,
  building: false,
  profileId: ME,
  shown: [],
  turn: true,
  inviteShowing: false,
  letterShowing: false,
};

describe('Brief TD: takeDownNoteShows', () => {
  it('shows when every condition holds (exactly 20 s after the first join)', () => {
    expect(takeDownNoteShows(base)).toBe(true);
    expect(takeDownNoteShows({ ...base, sinceJoinMs: 3_600_000, count: 40 })).toBe(true);
  });
  const rows: [string, Partial<TakeDownNoteInput>][] = [
    ['no weather payload yet', { weatherKnown: false }],
    ['still the festive period', { festive: true }],
    ['no holiday pieces of mine', { count: 0 }],
    ['not joined yet', { sinceJoinMs: null }],
    ['less than 20 s since the first join', { sinceJoinMs: TAKE_DOWN_NOTE_DELAY_MS - 1 }],
    ['the controls hint shows', { hintShowing: true }],
    ['in build mode', { building: true }],
    ['no profile', { profileId: undefined }],
    ['already shown to me on this device', { shown: ['someone', ME] }],
    ['another prompt has the slot', { turn: false }],
    ['a helper invite shows', { inviteShowing: true }],
    ['the letter note shows', { letterShowing: true }],
  ];
  for (const [name, patch] of rows) it(`does not show: ${name}`, () => expect(takeDownNoteShows({ ...base, ...patch })).toBe(false));
  it('shown to another profile on this device does not hide it from me', () => {
    expect(takeDownNoteShows({ ...base, shown: ['someone-else'] })).toBe(true);
  });
});

describe('Brief TD: myHolidayPieces', () => {
  const piece = (kind: PieceKind, ownerId: string) => ({ kind, ownerId });
  it('only my own festive kinds (wreath, holiday tree), never lights, lanterns, snowmen or others’ pieces', () => {
    const list = [piece('wreath', ME), piece('holiday_tree', ME), piece('string_lights', ME), piece('wall_lantern', ME), piece('snowman', ME), piece('wall', ME), piece('wreath', 'other'), piece('holiday_tree', 'other')];
    expect(myHolidayPieces(list, ME)).toEqual([list[0], list[1]]);
    expect(myHolidayPieces(list, 'other')).toEqual([list[6], list[7]]);
    expect(myHolidayPieces(list, undefined)).toEqual([]);
    expect(myHolidayPieces(list, null)).toEqual([]);
    expect(myHolidayPieces(list, '')).toEqual([]);
  });
  it('the festive kinds are exactly the wreath and the holiday tree', () => {
    expect(PIECE_KINDS.filter((k) => PIECES[k].seasonal === 'festive').sort()).toEqual(['holiday_tree', 'wreath']);
  });
});

describe('Brief TD: device memory and texts', () => {
  it('withShown adds once, keeps the newest 20, drops junk', () => {
    expect(withShown([], ME)).toEqual([ME]);
    expect(withShown([ME, 'a'], ME)).toEqual(['a', ME]);
    expect(withShown(undefined, ME)).toEqual([ME]);
    expect(withShown(['a', 7 as unknown as string, 'b'], ME)).toEqual(['a', 'b', ME]);
    const many = Array.from({ length: 30 }, (_, i) => `p${i}`);
    const out = withShown(many, ME);
    expect(out).toHaveLength(TAKE_DOWN_SHOWN_MAX);
    expect(TAKE_DOWN_SHOWN_MAX).toBe(20);
    expect(out[out.length - 1]).toBe(ME);
    expect(out[0]).toBe('p11');
  });
  it('the note, the question and the outcomes', () => {
    expect(takeDownNoteText(1, 1)).toBe('Your wreath and holiday tree are still up. The holidays are over — take them down?');
    expect(takeDownNoteText(1, 0)).toBe('Your wreath is still up. The holidays are over — take it down?');
    expect(takeDownNoteText(0, 3)).toBe('Your 3 holiday trees are still up. The holidays are over — take them down?');
    expect(confirmText(3)).toBe("Take down 3 holiday pieces? This can't be undone.");
    expect(confirmText(1)).toBe("Take down 1 holiday piece? This can't be undone.");
    expect(outcomeText({ ok: true, removed: 3, skipped: 0 })).toBe('Took down 3 holiday pieces.');
    expect(outcomeText({ ok: true, removed: 2, skipped: 1 })).toBe('Took down 2. 1 holds something up or is in use; remove that first.');
    expect(outcomeText({ ok: true, removed: 0, skipped: 0 })).toBe('Nothing to take down.');
    expect(outcomeText({ ok: false, message: 'Slow down a little.' })).toBe('Slow down a little.');
  });
});

describe('Brief TD: prompt slot and answers', () => {
  it('takeDown is the lowest priority: it waits for every other prompt, and blocks none', () => {
    expect(slotTurn(['takeDown'], 'takeDown')).toBe(true);
    for (const other of ['gathering', 'keepPlace', 'perfReading'] as const) {
      expect(slotTurn(['takeDown', other], 'takeDown')).toBe(false);
      expect(slotTurn(['takeDown', other], other)).toBe(true);
    }
  });
  it('an answer records removed / skipped and ends the wait; other actions are ignored', () => {
    useTakeDown.getState().set({ pending: true });
    onTakeDownResult({ reqId: 5, action: 'place', ok: true });
    expect(useTakeDown.getState().pending).toBe(true);
    onTakeDownResult({ reqId: 0, action: 'takeDown', ok: true, removed: 2, skipped: 1 });
    expect(useTakeDown.getState()).toMatchObject({ pending: false, last: { removed: 2, skipped: 1 } });
    onTakeDownResult({ reqId: 0, action: 'takeDown', ok: false, reason: 'rate_limited', message: 'x' });
    expect(useTakeDown.getState().last).toEqual({ removed: 2, skipped: 1 });
  });
});
