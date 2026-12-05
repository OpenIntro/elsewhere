/**
 * Brief SF: the one-time invitation note. The first time a real snowball lands within 8 m of you while your
 * own Snow play is off (net/snowplay.ts raises `invite`): "Someone's playing in the snow — join in?" with
 * **Snow play on**. Once per browser (`useUiPrefs.snowInviteShown`, written when it is shown). One custom
 * prompt at a time through promptSlot (lowest priority); it closes by itself after a while.
 */
import { useEffect, useRef } from 'react';
import { snowActions, useSnowStore } from '../net/snowplay.js';
import { useBuildStore } from '../build/store.js';
import { slotTurn, usePromptSlot } from './promptSlot.js';
import { useUiPrefs } from './localState.js';
import { Icon } from './icons.js';

export const SNOW_INVITE_TEXT = 'Someone’s playing in the snow — join in?';
const SHOW_MS = 20_000;

/** Pure: does the note show? (`shownBefore`: an earlier page in this browser showed it.) */
export function snowInviteShows(s: { invite: boolean; shownBefore: boolean; on: boolean; turn: boolean; building: boolean }): boolean {
  return s.invite && !s.shownBefore && !s.on && s.turn && !s.building;
}

export function SnowInviteToast() {
  const invite = useSnowStore((s) => s.invite);
  const on = useSnowStore((s) => s.on);
  const stored = useUiPrefs((s) => s.snowInviteShown);
  const setPrefs = useUiPrefs((s) => s.set);
  const wanting = usePromptSlot((s) => s.wanting);
  const want = usePromptSlot((s) => s.want);
  const building = useBuildStore((s) => s.mode !== 'off');
  /** Shown on this page (the stored flag is written as it shows; that must not hide it at once). */
  const mine = useRef(false);
  const shownBefore = stored && !mine.current;
  useEffect(() => {
    if (invite && (shownBefore || on)) snowActions.dismissInvite();
  }, [invite, shownBefore, on]);
  useEffect(() => {
    want('snowInvite', invite && !on && !shownBefore);
  }, [invite, on, shownBefore, want]);
  useEffect(() => () => want('snowInvite', false), [want]);
  const show = snowInviteShows({ invite, shownBefore, on, turn: slotTurn(wanting, 'snowInvite'), building });
  if (show) mine.current = true;
  useEffect(() => {
    if (show && !stored) setPrefs({ snowInviteShown: true });
  }, [show, stored, setPrefs]);
  useEffect(() => {
    if (!show) return;
    const t = window.setTimeout(() => snowActions.dismissInvite(), SHOW_MS);
    return () => window.clearTimeout(t);
  }, [show]);
  if (!show) return null;
  return (
    <div className="toast toast--info" role="status" data-testid="snow-invite-toast" style={{ pointerEvents: 'auto', alignItems: 'center', flexWrap: 'wrap' }}>
      <Icon name="sparkle" size={18} className="toast__icon" />
      <div className="toast__body" style={{ flex: '1 1 160px' }}>
        <p className="toast__text">{SNOW_INVITE_TEXT}</p>
      </div>
      <button type="button" className="btn btn--primary btn--xs toast__action" onClick={() => snowActions.setOn(true)} data-testid="snow-invite-on">
        Snow play on
      </button>
      <button type="button" className="btn btn--ghost btn--xs toast__action" onClick={() => snowActions.dismissInvite()} data-testid="snow-invite-later">
        Not now
      </button>
    </div>
  );
}
