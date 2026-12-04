/**
 * Cycle 09, Brief TD: the one-time "take down your holiday pieces" note. From the end of the festive period
 * (the server's weather payload says `festive: false`), once per profile on this device, 20 s after the
 * page's first join and not while the first-visit controls hint shows or the player builds:
 * "Your wreath and holiday tree are still up. The holidays are over — take them down?" — Take down asks once
 * more ("Take down 3 holiday pieces? This can't be undone." Yes / Cancel); Keep them closes it for good.
 * One custom prompt at a time through promptSlot (priority 3, the lowest). The rule is in build/takeDown.ts.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useBuildStore, pieces } from '../build/store.js';
import { TAKE_DOWN_NOTE_DELAY_MS, TAKE_DOWN_NOTE_SHOW_MS, closeTakeDownNote, confirmText, myHolidayPieces, openTakeDownNote, takeDownNoteShows, takeDownNoteText, takeDownSeasonal, useTakeDown } from '../build/takeDown.js';
import { useWeatherStore } from '../net/weather.js';
import { useGameStore } from '../state/gameStore.js';
import { useHelpersStore } from './panels/HomeHelpers.js';
import { useLetterNote } from './letterNotice.js';
import { slotTurn, usePromptSlot } from './promptSlot.js';
import { useUiPrefs } from './localState.js';
import { useHintShowing } from './Hud.js';
import { Icon } from './icons.js';

/** On narrow phones the camera column can stand level with the toast stack: keep the note left of it (as KeepPlaceToast does). */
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

export function TakeDownToast() {
  const me = useGameStore((s) => s.profile?.profileId);
  useBuildStore((s) => s.version);
  const building = useBuildStore((s) => s.mode !== 'off');
  const payload = useWeatherStore((s) => s.payload);
  const { joinedAt, noteOpen, noteConfirm, pending } = useTakeDown();
  const hintShowing = useHintShowing((s) => s.on);
  const shown = useUiPrefs((s) => s.takeDownShown);
  const wanting = usePromptSlot((s) => s.wanting);
  const want = usePromptSlot((s) => s.want);
  const inviteShowing = useHelpersStore((s) => s.invites.some((i) => !s.dismissed.includes(i.ownerId)));
  const letterShowing = useLetterNote((s) => !!s.note);
  const [, rerender] = useState(0);

  const mine = myHolidayPieces(pieces.index.all(), me);
  const count = mine.length;
  const wreaths = mine.filter((p) => p.kind === 'wreath').length;
  const shownList = Array.isArray(shown) ? shown : [];
  const eligible = !!payload && payload.festive === false && count >= 1 && !!me && !shownList.includes(me);
  const sinceJoinMs = joinedAt === null ? null : Date.now() - joinedAt;
  const opens =
    !noteOpen &&
    takeDownNoteShows({ weatherKnown: !!payload, festive: !!payload?.festive, count, sinceJoinMs, hintShowing, building, profileId: me, shown: shownList, turn: slotTurn(wanting, 'takeDown'), inviteShowing, letterShowing });

  useEffect(() => {
    want('takeDown', eligible || noteOpen);
  }, [eligible, noteOpen, want]);
  useEffect(() => () => want('takeDown', false), [want]);
  // Look again when the 20 s have passed.
  useEffect(() => {
    if (!eligible || sinceJoinMs === null || sinceJoinMs >= TAKE_DOWN_NOTE_DELAY_MS) return;
    const t = window.setTimeout(() => rerender((n) => n + 1), TAKE_DOWN_NOTE_DELAY_MS - sinceJoinMs + 50);
    return () => window.clearTimeout(t);
  }, [eligible, sinceJoinMs]);
  // "At most once": written when it first shows, not when it is answered.
  useEffect(() => {
    if (opens && me) openTakeDownNote(me);
  }, [opens, me]);
  // Nothing left to take down (the build tool's button, another device): the note goes.
  useEffect(() => {
    if (noteOpen && count === 0 && !pending) closeTakeDownNote();
  }, [noteOpen, count, pending]);
  // Unanswered, it goes by itself (as Keep them would); not while it asks Yes / Cancel.
  useEffect(() => {
    if (!noteOpen || noteConfirm) return;
    const t = window.setTimeout(closeTakeDownNote, TAKE_DOWN_NOTE_SHOW_MS);
    return () => window.clearTimeout(t);
  }, [noteOpen, noteConfirm]);

  const show = noteOpen && count > 0 && !building && slotTurn(wanting, 'takeDown') && !inviteShowing && !letterShowing;
  const { ref, maxW } = useClearOfCamera(show);
  if (!show) return null;
  const yes = () => {
    if (takeDownSeasonal()) closeTakeDownNote();
  };
  return (
    <div
      ref={ref}
      className="toast toast--info toast--takedown"
      role="status"
      data-testid="take-down-note"
      data-step={noteConfirm ? 'confirm' : 'ask'}
      style={{ pointerEvents: 'auto', alignItems: 'center', flexWrap: 'wrap', ...(maxW !== null ? { alignSelf: 'flex-start', maxWidth: maxW } : {}) }}
    >
      <Icon name="sparkle" size={18} className="toast__icon" />
      <div className="toast__body" style={{ flex: '1 1 160px' }}>
        <p className="toast__text" data-testid="take-down-note-text">
          {noteConfirm ? confirmText(count) : takeDownNoteText(wreaths, count - wreaths)}
        </p>
      </div>
      {noteConfirm ? (
        <>
          <button type="button" className="btn btn--primary btn--xs toast__action" onClick={yes} disabled={pending} data-testid="take-down-note-yes">
            Yes
          </button>
          <button type="button" className="btn btn--ghost btn--xs toast__action" onClick={closeTakeDownNote} data-testid="take-down-note-cancel">
            Cancel
          </button>
        </>
      ) : (
        <>
          <button type="button" className="btn btn--primary btn--xs toast__action" onClick={() => useTakeDown.getState().set({ noteConfirm: true })} disabled={pending} data-testid="take-down-note-take">
            Take down
          </button>
          <button type="button" className="btn btn--ghost btn--xs toast__action" onClick={closeTakeDownNote} data-testid="take-down-note-keep">
            Keep them
          </button>
        </>
      )}
    </div>
  );
}
