/**
 * "You have a letter" (cycle 07, Brief ML): the recipient-only signals that
 * come from the existing S2C.lettersWaiting (own sessions only; the server is
 * unchanged). Pure rules (no DOM, no React, no net) plus the store and the
 * subscription that posts the one-time note; Hud draws the note and the Home
 * badge, MapPanel the markers, HomeDoor the raised flag.
 *
 *  - A note when the unread count goes UP, or is above 0 on the first sync
 *    after joining; never when it goes down, never while "Receive letters" is
 *    off. While the helpers invite toast is showing it waits, then shows once.
 *  - The badge shows the count; the map marks the Post House and the viewer's
 *    own home while the count is above 0. Nothing here is sent anywhere.
 */
import { create } from 'zustand';

export interface WaitingState {
  waiting: number;
  receiving: boolean;
  /** The first S2C.lettersWaiting arrived. */
  synced: boolean;
}

export interface NoticeContext {
  hasHome: boolean;
  inviteShowing: boolean;
}

export type Notice = { text: string; defer: boolean } | null;

export const LETTER_NOTICE_TEXT = 'You have a letter waiting at the Post House';
export const LETTER_NOTICE_TEXT_HOME = 'You have a letter waiting at the Post House or your letterbox';
/** How long the note stays (ms) unless dismissed or followed. */
export const LETTER_NOTICE_TTL_MS = 20_000;

export function noticeText(hasHome: boolean): string {
  return hasHome ? LETTER_NOTICE_TEXT_HOME : LETTER_NOTICE_TEXT;
}

/** Toast or none for one change of the letters state. */
export function noticeFor(prev: WaitingState | null, next: WaitingState, ctx: NoticeContext): Notice {
  if (!next.synced || !next.receiving) return null;
  const first = !prev || !prev.synced;
  const up = first ? next.waiting > 0 : next.waiting > prev.waiting;
  if (!up) return null;
  return { text: noticeText(ctx.hasHome), defer: ctx.inviteShowing };
}

/** The Home badge's number (0 = no badge). */
export function badgeCount(s: { waiting: number }): number {
  return Math.max(0, Math.floor(s.waiting));
}
export const badgeLabel = (n: number): string => (n > 9 ? '9+' : String(n));

export interface LetterMarker {
  id: 'post_house' | 'my_home';
  x: number;
  z: number;
}

/** Envelope markers for the viewer's own map: the Post House and their own home only, only while letters wait. */
export function letterMarkers(waiting: number, postHouse: { x: number; z: number } | null, myHome: { rect: { minX: number; maxX: number; minZ: number; maxZ: number } } | null): LetterMarker[] {
  if (!(waiting > 0)) return [];
  const out: LetterMarker[] = [];
  if (postHouse) out.push({ id: 'post_house', x: postHouse.x, z: postHouse.z });
  if (myHome) out.push({ id: 'my_home', x: (myHome.rect.minX + myHome.rect.maxX) / 2, z: (myHome.rect.minZ + myHome.rect.maxZ) / 2 });
  return out;
}

/**
 * The note's rule over time: feed every letters change (`letters`) and every
 * invite-toast change (`invite`); each returns the text to post now, or null.
 * A deferred note is posted once, when the invite is gone; it is dropped if
 * the letters were read meanwhile.
 */
export class LetterNoticer {
  private prev: WaitingState | null = null;
  private deferred: string | null = null;

  letters(next: WaitingState, ctx: NoticeContext): string | null {
    const prev = this.prev;
    this.prev = { ...next };
    if (next.waiting <= 0) this.deferred = null;
    const n = noticeFor(prev, next, ctx);
    if (!n) return null;
    if (n.defer) {
      this.deferred = n.text;
      return null;
    }
    this.deferred = null;
    return n.text;
  }

  invite(ctx: NoticeContext): string | null {
    if (!this.deferred || ctx.inviteShowing) return null;
    const t = this.prev && this.prev.receiving ? noticeText(ctx.hasHome) : null;
    this.deferred = null;
    return t;
  }

  get waitingForInvite(): boolean {
    return this.deferred !== null;
  }
}

// ---------------------------------------------------------------------------
// The note on screen (one at a time) and the subscription that posts it
// ---------------------------------------------------------------------------

export interface LetterNoteState {
  note: { id: number; text: string } | null;
  /** Notes posted since the page loaded (tests). */
  posted: number;
  deferred: boolean;
  dismiss(): void;
}

let timer: ReturnType<typeof setTimeout> | null = null;
export const useLetterNote = create<LetterNoteState>((set) => ({
  note: null,
  posted: 0,
  deferred: false,
  dismiss: () => {
    if (timer) clearTimeout(timer);
    timer = null;
    set({ note: null });
  },
}));

function post(text: string): void {
  const s = useLetterNote.getState();
  if (timer) clearTimeout(timer);
  useLetterNote.setState({ note: { id: s.posted + 1, text }, posted: s.posted + 1, deferred: false });
  timer = setTimeout(() => useLetterNote.getState().dismiss(), LETTER_NOTICE_TTL_MS);
}

interface Subscribable<T> {
  getState(): T;
  subscribe(listener: (state: T, prev: T) => void): () => void;
}

export interface LetterNoticeSources<L extends WaitingState, H> {
  letters: Subscribable<L>;
  helpers: Subscribable<H>;
  inviteShowing(h: H): boolean;
  hasHome(): boolean;
}

let installed: (() => void) | null = null;
/** Subscribe once (idempotent); returns an uninstall. */
export function installLetterNotice<L extends WaitingState, H>(src: LetterNoticeSources<L, H>): () => void {
  if (installed) return installed;
  const rule = new LetterNoticer();
  const ctx = (): NoticeContext => ({ hasHome: src.hasHome(), inviteShowing: src.inviteShowing(src.helpers.getState()) });
  const onLetters = (l: L) => {
    const t = rule.letters({ waiting: l.waiting, receiving: l.receiving, synced: l.synced }, ctx());
    if (t) post(t);
    else if (useLetterNote.getState().deferred !== rule.waitingForInvite) useLetterNote.setState({ deferred: rule.waitingForInvite });
    // Read meanwhile: the note goes too.
    if (l.waiting <= 0 && useLetterNote.getState().note) useLetterNote.getState().dismiss();
  };
  const offs = [
    src.letters.subscribe((l, p) => {
      if (l.waiting !== p.waiting || l.receiving !== p.receiving || l.synced !== p.synced) onLetters(l);
    }),
    src.helpers.subscribe(() => {
      const t = rule.invite(ctx());
      if (t) post(t);
      else if (useLetterNote.getState().deferred !== rule.waitingForInvite) useLetterNote.setState({ deferred: rule.waitingForInvite });
    }),
  ];
  const cur = src.letters.getState();
  if (cur.synced) onLetters(cur);
  installed = () => {
    for (const off of offs) off();
    installed = null;
  };
  return installed;
}
