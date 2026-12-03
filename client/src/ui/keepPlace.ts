/**
 * Brief AR (cycle 08): "Keep your place" — the pure "when to offer" rule and its tiny store.
 *
 * Guests only (`profile.kind !== 'registered'`). The first of: a placed piece (S2C.buildResult place ok),
 * a home made (S2C.homeResult set ok), a letter sent (S2C.letterResult send ok) asks for the note, once
 * per browser (`useUiPrefs.keepPlaceShown`, written when the note is first shown, so a reload or a crash
 * cannot show it twice). The note itself (KeepPlaceToast.tsx) takes the prompt slot at priority 1 and
 * waits while the helper invite or the letter note shows, and while building (it shows after Done). It
 * never blocks play: it goes by itself after `KEEP_PLACE_SHOW_MS` on screen (like Not now).
 */
import { create } from 'zustand';

/** How long the note stays on screen unanswered before it goes by itself (once per browser still holds). */
export const KEEP_PLACE_SHOW_MS = 15_000;

export type KeepPlaceTrigger = 'piece' | 'home' | 'letter';

/** The three results that count, as the client receives them (only the fields the rule reads). */
export type KeepPlaceEvent =
  | { type: 'build'; action: string; ok: boolean }
  | { type: 'home'; action: string; ok: boolean }
  | { type: 'letter'; action: string; ok: boolean };

/** Pure: which trigger (if any) one server result is. */
export function triggerOf(e: KeepPlaceEvent): KeepPlaceTrigger | null {
  if (!e.ok) return null;
  if (e.type === 'build' && e.action === 'place') return 'piece';
  if (e.type === 'home' && e.action === 'set') return 'home';
  if (e.type === 'letter' && e.action === 'send') return 'letter';
  return null;
}

/** Pure: offer the note now? Guests only, once per browser, and only when nothing has asked yet. */
export function shouldOfferKeepPlace(s: { kind: 'guest' | 'registered' | undefined; shown: boolean; pending: boolean; trigger: KeepPlaceTrigger | null }): boolean {
  return s.trigger !== null && s.kind === 'guest' && !s.shown && !s.pending;
}

/**
 * Pure: does the note show now (it wants the slot, its turn, nothing older on screen, still a guest, not
 * building: the toast stack would sit over the world the builder is tapping, so it waits for Done)?
 */
export function keepPlaceShows(s: { pending: boolean; kind: 'guest' | 'registered' | undefined; turn: boolean; inviteShowing: boolean; letterShowing: boolean; building: boolean }): boolean {
  return s.pending && s.kind === 'guest' && s.turn && !s.inviteShowing && !s.letterShowing && !s.building;
}

interface KeepPlaceState {
  /** The note is asked for (until Make an account / Not now / the profile becomes an account). */
  pending: boolean;
  /** What asked for it (debug and tests only; never sent anywhere). */
  trigger: KeepPlaceTrigger | null;
  ask(trigger: KeepPlaceTrigger): void;
  close(): void;
}

export const useKeepPlace = create<KeepPlaceState>()((set) => ({
  pending: false,
  trigger: null,
  ask: (trigger) => set({ pending: true, trigger }),
  close: () => set({ pending: false }),
}));
