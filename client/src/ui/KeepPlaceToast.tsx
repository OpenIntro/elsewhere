/**
 * Brief AR (cycle 08): the one-time "Keep your place" note for guests (rule in keepPlace.ts).
 * "Make an account" opens Settings → You at the existing Create account control (no second account
 * form); "Not now" closes it for good. One custom prompt at a time through promptSlot (priority 1).
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { S2C } from '@elsewhere/shared';
import { net, registerDebugSection } from '../net/index.js';
import { useGameStore } from '../state/gameStore.js';
import { useBuildStore } from '../build/store.js';
import { useUiStore } from '../state/uiStore.js';
import { useHelpersStore } from './panels/HomeHelpers.js';
import { useLetterNote } from './letterNotice.js';
import { slotTurn, usePromptSlot } from './promptSlot.js';
import { useUiPrefs } from './localState.js';
import { useMediaQuery } from './hooks.js';
import { Icon } from './icons.js';
import { PHONE_LAYOUT_QUERY } from './primitives.js';
import { KEEP_PLACE_SHOW_MS, keepPlaceShows, shouldOfferKeepPlace, triggerOf, useKeepPlace, type KeepPlaceEvent } from './keepPlace.js';

export const KEEP_PLACE_TEXT = 'Keep your place: make an account (your character and builds come with you)';

registerDebugSection('keepPlace', () => {
  const k = useKeepPlace.getState();
  return { pending: k.pending, trigger: k.trigger, shown: useUiPrefs.getState().keepPlaceShown };
});

function consider(e: KeepPlaceEvent): void {
  const k = useKeepPlace.getState();
  const trigger = triggerOf(e);
  if (shouldOfferKeepPlace({ kind: useGameStore.getState().profile?.kind, shown: useUiPrefs.getState().keepPlaceShown, pending: k.pending, trigger })) k.ask(trigger!);
}

/** Opens Settings → You and brings the existing Create account button into view. */
export function openCreateAccount(narrow: boolean): void {
  const ui = useUiStore.getState();
  if (narrow) ui.setChatOpen(false);
  ui.openPanel({ kind: 'settings' });
  let tries = 0;
  const find = () => {
    const el = document.querySelector<HTMLElement>('[data-testid="create-account"]');
    if (el) {
      el.scrollIntoView({ block: 'center' });
      el.focus({ preventScroll: true });
    } else if (++tries < 20) setTimeout(find, 50);
  };
  setTimeout(find, 60);
}

/** On narrow phones the camera column stands level with the toast stack: keep the note left of it (as PerfPrompt does). */
function useClearOfCamera(visible: boolean) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [maxW, setMaxW] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!visible) return;
    const fit = () => {
      const el = ref.current;
      const cam = document.querySelector('[data-testid=camera-buttons]');
      const stack = el?.parentElement;
      if (!el || !stack) return;
      const s = stack.getBoundingClientRect();
      const c = cam?.getBoundingClientRect();
      const clash = c && c.width > 0 && c.left < s.right && c.right > s.left && c.top < s.top + 220 && c.bottom > s.top;
      setMaxW(clash ? Math.max(180, Math.floor(c.left - 8 - s.left)) : null);
    };
    fit();
    window.addEventListener('resize', fit);
    const t = window.setInterval(fit, 1000);
    return () => {
      window.removeEventListener('resize', fit);
      window.clearInterval(t);
    };
  }, [visible]);
  return { ref, maxW };
}

export function KeepPlaceToast() {
  const pending = useKeepPlace((s) => s.pending);
  const close = useKeepPlace((s) => s.close);
  const kind = useGameStore((s) => s.profile?.kind);
  const wanting = usePromptSlot((s) => s.wanting);
  const want = usePromptSlot((s) => s.want);
  const inviteShowing = useHelpersStore((s) => s.invites.some((i) => !s.dismissed.includes(i.ownerId)));
  const letterShowing = useLetterNote((s) => !!s.note);
  const building = useBuildStore((s) => s.mode !== 'off');
  const shown = useUiPrefs((s) => s.keepPlaceShown);
  const setPrefs = useUiPrefs((s) => s.set);
  const narrow = useMediaQuery(PHONE_LAYOUT_QUERY);

  useEffect(() => {
    const offs = [
      net.on(S2C.buildResult, (r) => consider({ type: 'build', action: r.action, ok: r.ok })),
      net.on(S2C.homeResult, (r) => consider({ type: 'home', action: r.action, ok: r.ok })),
      net.on(S2C.letterResult, (r) => consider({ type: 'letter', action: r.action, ok: r.ok })),
    ];
    return () => offs.forEach((off) => off());
  }, []);

  // An account never sees it (the guest may have just made one).
  useEffect(() => {
    if (pending && kind === 'registered') close();
  }, [pending, kind, close]);
  useEffect(() => {
    want('keepPlace', pending && kind === 'guest');
  }, [pending, kind, want]);
  useEffect(() => () => want('keepPlace', false), [want]);

  const show = keepPlaceShows({ pending, kind, turn: slotTurn(wanting, 'keepPlace'), inviteShowing, letterShowing, building });
  // "Once per browser" is written when it is shown, not when it is answered.
  useEffect(() => {
    if (show && !shown) setPrefs({ keepPlaceShown: true });
  }, [show, shown, setPrefs]);
  // It never sits over the world for long: unanswered, it goes by itself (as Not now would).
  useEffect(() => {
    if (!show) return;
    const t = window.setTimeout(close, KEEP_PLACE_SHOW_MS);
    return () => window.clearTimeout(t);
  }, [show, close]);
  const { ref, maxW } = useClearOfCamera(show);
  if (!show) return null;
  const make = () => {
    close();
    openCreateAccount(narrow);
  };
  return (
    <div ref={ref} className="toast toast--info" role="status" data-testid="keep-place-toast" style={{ pointerEvents: 'auto', alignItems: 'center', flexWrap: 'wrap', ...(maxW !== null ? { alignSelf: 'flex-start', maxWidth: maxW } : {}) }}>
      <Icon name="user" size={18} className="toast__icon" />
      <div className="toast__body" style={{ flex: '1 1 160px' }}>
        <p className="toast__text">{KEEP_PLACE_TEXT}</p>
      </div>
      <button type="button" className="btn btn--primary btn--xs toast__action" onClick={make} data-testid="keep-place-make">
        Make an account
      </button>
      <button type="button" className="btn btn--ghost btn--xs toast__action" onClick={close} data-testid="keep-place-later">
        Not now
      </button>
    </div>
  );
}
