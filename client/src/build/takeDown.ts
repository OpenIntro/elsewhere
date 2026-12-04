/**
 * Cycle 09, Brief TD: taking down the holiday pieces (wreaths, holiday trees) after the holidays.
 *  - `myHolidayPieces`: my own festive pieces as this client sees them (the button's and the note's count;
 *    the server's index decides what actually goes: it takes only the sender's own pieces);
 *  - `takeDownNoteShows` (pure): whether the one-time note may open now;
 *  - `takeDownSeasonal()`: sends C2S.buildTakeDownSeasonal (the `build` bucket) and waits for the answer;
 *  - the answer (S2C.buildResult action 'takeDown', routed here from sync.ts) becomes an outcome toast;
 *  - `snapshot().takeDown = { mine, noteShown, pending, last }`.
 * Nothing is ever removed without the player pressing Yes.
 */
import { create } from 'zustand';
import { C2S, PIECES, S2C, type BuildResultPayload, type PieceLike } from '@elsewhere/shared';
import { net, registerDebugSection } from '../net/index.js';
import { useGameStore } from '../state/gameStore.js';
import { toasts } from '../ui/toasts.js';
import { useUiPrefs } from '../ui/localState.js';
import { pieces } from './store.js';

/** The note waits this long after the page's first join. */
export const TAKE_DOWN_NOTE_DELAY_MS = 20_000;
/** Unanswered, the note goes by itself after this long (it never sits over the world for long). */
export const TAKE_DOWN_NOTE_SHOW_MS = 60_000;
/** Profile ids remembered in UiPrefs.takeDownShown (newest kept). */
export const TAKE_DOWN_SHOWN_MAX = 20;
/** No answer within this long: the request is given up (the button works again). */
const ANSWER_TIMEOUT_MS = 10_000;

/** My own festive pieces (wreaths, holiday trees) in a piece list. */
export function myHolidayPieces<P extends Pick<PieceLike, 'kind' | 'ownerId'>>(list: Iterable<P>, profileId: string | null | undefined): P[] {
  if (!profileId) return [];
  const out: P[] = [];
  for (const p of list) if (p.ownerId === profileId && PIECES[p.kind]?.seasonal === 'festive') out.push(p);
  return out;
}

export interface TakeDownNoteInput {
  /** A weather payload has arrived (festive is known). */
  weatherKnown: boolean;
  festive: boolean;
  /** myHolidayPieces(...).length */
  count: number;
  /** ms since this page's first 'joined' (null: not joined yet). */
  sinceJoinMs: number | null;
  hintShowing: boolean;
  building: boolean;
  profileId: string | null | undefined;
  shown: readonly string[];
  /** slotTurn(wanting, 'takeDown') */
  turn: boolean;
  inviteShowing: boolean;
  letterShowing: boolean;
}

/** Pure: may the one-time note open now? */
export function takeDownNoteShows(s: TakeDownNoteInput): boolean {
  return (
    s.weatherKnown &&
    s.festive === false &&
    s.count >= 1 &&
    s.sinceJoinMs !== null &&
    s.sinceJoinMs >= TAKE_DOWN_NOTE_DELAY_MS &&
    !s.hintShowing &&
    !s.building &&
    !!s.profileId &&
    !s.shown.includes(s.profileId) &&
    s.turn &&
    !s.inviteShowing &&
    !s.letterShowing
  );
}

/** `takeDownShown` with this profile added (newest last, at most TAKE_DOWN_SHOWN_MAX). */
export function withShown(shown: readonly string[] | undefined, profileId: string): string[] {
  const list = (Array.isArray(shown) ? shown : []).filter((id) => typeof id === 'string' && id !== profileId);
  list.push(profileId);
  return list.slice(-TAKE_DOWN_SHOWN_MAX);
}

const plural = (n: number) => `${n} holiday ${n === 1 ? 'piece' : 'pieces'}`;

/** The note's words for my wreaths and holiday trees (pure). */
export function takeDownNoteText(wreaths: number, trees: number): string {
  const parts: string[] = [];
  if (wreaths) parts.push(wreaths === 1 ? 'wreath' : `${wreaths} wreaths`);
  if (trees) parts.push(trees === 1 ? 'holiday tree' : `${trees} holiday trees`);
  const many = wreaths + trees > 1;
  return `Your ${parts.join(' and ')} ${many ? 'are' : 'is'} still up. The holidays are over — take ${many ? 'them' : 'it'} down?`;
}

/** The confirmation question ("Take down 3 holiday pieces? This can't be undone."). */
export function confirmText(n: number): string {
  return `Take down ${plural(n)}? This can't be undone.`;
}

/** The outcome toast's text for a take-down answer. */
export function outcomeText(r: Pick<BuildResultPayload, 'ok' | 'removed' | 'skipped' | 'message'>): string {
  if (!r.ok) return r.message ?? 'Could not take them down.';
  const removed = r.removed ?? 0;
  const skipped = r.skipped ?? 0;
  if (!skipped) return removed ? `Took down ${plural(removed)}.` : 'Nothing to take down.';
  return `Took down ${removed}. ${skipped} ${skipped === 1 ? 'holds something up or is in use; remove that first.' : 'hold something up or are in use; remove those first.'}`;
}

interface TakeDownState {
  /** A request is out (button and note disabled). */
  pending: boolean;
  /** The last answer (removed / skipped), null before the first. */
  last: { removed: number; skipped: number } | null;
  /** The note is open (it opened once this page; written to takeDownShown when it opened). */
  noteOpen: boolean;
  /** The note is asking "Take down N…? Yes / Cancel". */
  noteConfirm: boolean;
  /** This page's first 'joined' (Date.now()). */
  joinedAt: number | null;
  set(p: Partial<Omit<TakeDownState, 'set'>>): void;
}

export const useTakeDown = create<TakeDownState>()((set) => ({
  pending: false,
  last: null,
  noteOpen: false,
  noteConfirm: false,
  joinedAt: null,
  set: (p) => set(p),
}));

/** Opens the note and remembers (at once, crash-safe) that it was shown to this profile on this device. */
export function openTakeDownNote(profileId: string): void {
  useUiPrefs.getState().set({ takeDownShown: withShown(useUiPrefs.getState().takeDownShown, profileId) });
  useTakeDown.getState().set({ noteOpen: true, noteConfirm: false });
}
export function closeTakeDownNote(): void {
  useTakeDown.getState().set({ noteOpen: false, noteConfirm: false });
}

/**
 * Request ids for take-downs are negative: the build tools' own ids count up from 1 (actions.ts), so a
 * take-down answer can never be mistaken for a placement or a drag-queue item.
 */
let reqSeq = 0;
let waiting: number | null = null;
let answerTimer: ReturnType<typeof setTimeout> | null = null;
function settle(): void {
  waiting = null;
  if (answerTimer) clearTimeout(answerTimer);
  answerTimer = null;
  useTakeDown.getState().set({ pending: false });
}

/** Sends the take-down (the server takes only my own festive pieces). False when it could not be sent. */
export function takeDownSeasonal(): boolean {
  if (useTakeDown.getState().pending) return false;
  const reqId = -++reqSeq;
  if (!net.send(C2S.buildTakeDownSeasonal, { reqId })) return false;
  waiting = reqId;
  useTakeDown.getState().set({ pending: true });
  answerTimer = setTimeout(settle, ANSWER_TIMEOUT_MS);
  return true;
}

/** S2C.buildResult with action 'takeDown' (sync.ts routes it here). */
export function onTakeDownResult(r: BuildResultPayload): void {
  if (r.action !== 'takeDown') return;
  if (waiting !== null && r.reqId !== waiting) return;
  settle();
  if (r.ok) useTakeDown.getState().set({ last: { removed: r.removed ?? 0, skipped: r.skipped ?? 0 } });
  toasts.push({ level: r.ok ? (r.skipped ? 'info' : 'success') : 'warning', text: outcomeText(r), ttlMs: 5000 });
}

net.on(S2C.error, (e) => {
  if (e.inResponseTo === C2S.buildTakeDownSeasonal && waiting !== null) settle(); // bridge.ts shows the error toast
});
net.onLifecycle((e) => {
  if (e === 'joined' && useTakeDown.getState().joinedAt === null) useTakeDown.getState().set({ joinedAt: Date.now() });
  if ((e === 'dropped' || e === 'left') && waiting !== null) settle();
});

/** My holiday pieces right now (the client's copy of the world). */
export function myHolidayCount(): number {
  return myHolidayPieces(pieces.index.all(), useGameStore.getState().profile?.profileId).length;
}

registerDebugSection('takeDown', () => {
  const s = useTakeDown.getState();
  const me = useGameStore.getState().profile?.profileId;
  return {
    me: me ?? null,
    mine: myHolidayCount(),
    noteShown: s.noteOpen,
    noteConfirm: s.noteConfirm,
    shownHere: !!me && (useUiPrefs.getState().takeDownShown ?? []).includes(me),
    pending: s.pending,
    last: s.last,
    joinedAt: s.joinedAt,
  };
});
