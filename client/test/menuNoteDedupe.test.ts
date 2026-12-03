/**
 * Brief RS: a resync after an automatic reconnect may send a menu's last order note again (with its original
 * `at`). client/src/net/menu.ts shows a note once: a (pieceId, at) it already showed is dropped (no toast, no
 * second entry in `notes`; the tally still updates); a note without `at` (an older server) is shown as before.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { S2C, type MenuTallyPayload } from '@elsewhere/shared';
import { net } from '../src/net/connection.js';
import { SHOWN_NOTES_MAX, noteIsNew, shownNotes, useMenuStore } from '../src/net/menu.js';
import { toasts } from '../src/ui/toasts.js';

function emit(p: MenuTallyPayload): void {
  (net as unknown as { events: { emit(t: string, p: unknown): void } }).events.emit(S2C.menuTally, p);
}
const tally = (pieceId: string, total: number, note?: MenuTallyPayload['note']): MenuTallyPayload => ({ pieceId, day: 3, counts: [total, 0], total, ...(note ? { note } : {}) });

afterEach(() => {
  shownNotes.length = 0;
  useMenuStore.setState({ tallies: {}, notes: [] });
  vi.restoreAllMocks();
});

describe('menu order notes: shown once', () => {
  it('a note resent with the same at is dropped: one toast, one notes entry; the tally still updates', () => {
    const push = vi.spyOn(toasts, 'push');
    const note = { orders: 1, text: 'One order from your menu', at: 1_000 };
    emit(tally('p1', 1, note));
    // The resync after a reconnect: today's counts (now 2) and the same note again.
    emit(tally('p1', 2, { ...note }));
    expect(push).toHaveBeenCalledTimes(1);
    expect(useMenuStore.getState().notes).toEqual(['One order from your menu']);
    expect(useMenuStore.getState().tallies.p1!.total).toBe(2);
  });

  it('a note missed in the drop window (first seen on the resync) is shown once', () => {
    const push = vi.spyOn(toasts, 'push');
    emit(tally('p1', 2, { orders: 1, text: 'One order from your menu', at: 5_000 }));
    emit(tally('p1', 2, { orders: 1, text: 'One order from your menu', at: 5_000 }));
    expect(push).toHaveBeenCalledTimes(1);
    expect(useMenuStore.getState().notes).toHaveLength(1);
  });

  it('a new note (another at, or another menu with the same at) is shown', () => {
    const push = vi.spyOn(toasts, 'push');
    emit(tally('p1', 1, { orders: 1, text: 'One order from your menu', at: 1_000 }));
    emit(tally('p1', 3, { orders: 2, text: '2 orders from your menu', at: 61_000 }));
    emit(tally('p2', 1, { orders: 1, text: 'One order from your menu', at: 1_000 }));
    expect(push).toHaveBeenCalledTimes(3);
    expect(useMenuStore.getState().notes).toEqual(['One order from your menu', '2 orders from your menu', 'One order from your menu']);
  });

  it('a note without at (an older server) is always shown, as before', () => {
    const push = vi.spyOn(toasts, 'push');
    emit(tally('p1', 1, { orders: 1, text: 'One order from your menu' }));
    emit(tally('p1', 1, { orders: 1, text: 'One order from your menu' }));
    expect(push).toHaveBeenCalledTimes(2);
    expect(useMenuStore.getState().notes).toHaveLength(2);
    expect(shownNotes).toEqual([]);
  });

  it('a tally without a note shows nothing and remembers nothing', () => {
    const push = vi.spyOn(toasts, 'push');
    emit(tally('p1', 4));
    expect(push).not.toHaveBeenCalled();
    expect(useMenuStore.getState().notes).toEqual([]);
    expect(useMenuStore.getState().tallies.p1!.total).toBe(4);
  });

  it('keeps the last 20 pairs only', () => {
    const seen: { pieceId: string; at: number }[] = [];
    for (let i = 0; i < SHOWN_NOTES_MAX + 5; i++) expect(noteIsNew('p', i, seen)).toBe(true);
    expect(seen).toHaveLength(SHOWN_NOTES_MAX);
    expect(seen[0]).toEqual({ pieceId: 'p', at: 5 });
    expect(noteIsNew('p', SHOWN_NOTES_MAX + 4, seen)).toBe(false);
    // The oldest fell out: it would show again (20 notes later; at most one note a minute per menu).
    expect(noteIsNew('p', 0, seen)).toBe(true);
  });
});
