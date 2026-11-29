/**
 * "You have a letter" (cycle 07, Brief ML): the note rule, its wait behind the
 * helpers invite, the Home badge count and the map's envelope markers — all
 * derived from the recipient's own lettersWaiting.
 */
import { describe, expect, it } from 'vitest';
import { create } from 'zustand';
import { LETTER_NOTICE_TEXT, LETTER_NOTICE_TEXT_HOME, LetterNoticer, badgeCount, badgeLabel, installLetterNotice, letterMarkers, noticeFor, noticeText, useLetterNote, type WaitingState } from '../src/ui/letterNotice.js';

const at = (waiting: number, receiving = true, synced = true): WaitingState => ({ waiting, receiving, synced });
const ctx = { hasHome: false, inviteShowing: false };

describe('noticeFor', () => {
  it('toasts on 0 → 1 and 1 → 2, never on 2 → 1 or 1 → 0', () => {
    expect(noticeFor(at(0), at(1), ctx)).toEqual({ text: LETTER_NOTICE_TEXT, defer: false });
    expect(noticeFor(at(1), at(2), ctx)).not.toBeNull();
    expect(noticeFor(at(2), at(1), ctx)).toBeNull();
    expect(noticeFor(at(1), at(0), ctx)).toBeNull();
    expect(noticeFor(at(1), at(1), ctx)).toBeNull();
  });

  it('toasts on the first sync with count > 0, not with 0', () => {
    expect(noticeFor(null, at(2), ctx)).not.toBeNull();
    expect(noticeFor(at(0, true, false), at(1), ctx)).not.toBeNull();
    expect(noticeFor(null, at(0), ctx)).toBeNull();
    expect(noticeFor(null, at(3, true, false), ctx)).toBeNull();
  });

  it('stays quiet while "Receive letters" is off', () => {
    expect(noticeFor(at(0, false), at(1, false), ctx)).toBeNull();
    expect(noticeFor(null, at(4, false), ctx)).toBeNull();
    // Switching it back on with letters already there is not an arrival.
    expect(noticeFor(at(2, false), at(2, true), ctx)).toBeNull();
  });

  it('says where to read it, with and without a home', () => {
    expect(noticeText(false)).toBe('You have a letter waiting at the Post House');
    expect(noticeText(true)).toBe('You have a letter waiting at the Post House or your letterbox');
    expect(noticeFor(at(0), at(1), { hasHome: true, inviteShowing: false })?.text).toBe(LETTER_NOTICE_TEXT_HOME);
    expect(noticeFor(at(0), at(1), { hasHome: false, inviteShowing: false })?.text).toBe(LETTER_NOTICE_TEXT);
  });

  it('marks a note due while the invite shows as deferred', () => {
    expect(noticeFor(at(0), at(1), { hasHome: false, inviteShowing: true })).toEqual({ text: LETTER_NOTICE_TEXT, defer: true });
  });
});

describe('LetterNoticer over time', () => {
  it('fires once per increase', () => {
    const r = new LetterNoticer();
    const posted = [at(0), at(1), at(1), at(2), at(1), at(0), at(1)].map((s) => r.letters(s, ctx));
    expect(posted.filter(Boolean)).toHaveLength(3);
    expect(posted[0]).toBeNull();
    expect(posted[1]).toBe(LETTER_NOTICE_TEXT);
  });

  it('waits behind the invite, then posts once', () => {
    const r = new LetterNoticer();
    r.letters(at(0), ctx);
    expect(r.letters(at(1), { hasHome: true, inviteShowing: true })).toBeNull();
    expect(r.waitingForInvite).toBe(true);
    expect(r.invite({ hasHome: true, inviteShowing: true })).toBeNull();
    expect(r.invite({ hasHome: true, inviteShowing: false })).toBe(LETTER_NOTICE_TEXT_HOME);
    expect(r.invite({ hasHome: true, inviteShowing: false })).toBeNull();
    expect(r.waitingForInvite).toBe(false);
  });

  it('drops a waiting note once the letters were read', () => {
    const r = new LetterNoticer();
    r.letters(at(0), ctx);
    r.letters(at(1), { hasHome: false, inviteShowing: true });
    r.letters(at(0), { hasHome: false, inviteShowing: true });
    expect(r.invite(ctx)).toBeNull();
  });

  it('posts through the store once, and clears it when read', () => {
    type L = WaitingState & { set(p: Partial<WaitingState>): void };
    const letters = create<L>((set) => ({ waiting: 0, receiving: true, synced: false, set: (p) => set(p) }));
    const helpers = create<{ showing: boolean; set(v: boolean): void }>((set) => ({ showing: true, set: (v) => set({ showing: v }) }));
    const off = installLetterNotice({ letters, helpers, inviteShowing: (h) => h.showing, hasHome: () => false });
    try {
      const before = useLetterNote.getState().posted;
      letters.getState().set({ synced: true, waiting: 1 });
      expect(useLetterNote.getState().note).toBeNull();
      expect(useLetterNote.getState().deferred).toBe(true);
      helpers.getState().set(false);
      expect(useLetterNote.getState().note?.text).toBe(LETTER_NOTICE_TEXT);
      expect(useLetterNote.getState().posted).toBe(before + 1);
      helpers.getState().set(true);
      helpers.getState().set(false);
      expect(useLetterNote.getState().posted).toBe(before + 1);
      letters.getState().set({ waiting: 0 });
      expect(useLetterNote.getState().note).toBeNull();
    } finally {
      off();
      useLetterNote.getState().dismiss();
    }
  });
});

describe('badge and map markers', () => {
  it('the badge count equals waiting', () => {
    for (const n of [0, 1, 2, 7, 12]) expect(badgeCount({ waiting: n })).toBe(n);
    expect(badgeLabel(3)).toBe('3');
    expect(badgeLabel(12)).toBe('9+');
  });

  const post = { x: -48, z: 15 };
  const mine = { rect: { minX: -21, maxX: -17, minZ: 0, maxZ: 4 } };
  it('markers only while letters wait, on the Post House and your own home only', () => {
    expect(letterMarkers(0, post, mine)).toEqual([]);
    expect(letterMarkers(1, post, mine)).toEqual([
      { id: 'post_house', x: -48, z: 15 },
      { id: 'my_home', x: -19, z: 2 },
    ]);
    expect(letterMarkers(2, post, null).map((m) => m.id)).toEqual(['post_house']);
  });
});
