/**
 * Brief SF: the one-time invitation note. The first time a real snowball LANDS within 8 m of you while your
 * own Snow play is off (net/snowplay.ts raises `invite` at the landing): "Someone's playing in the snow —
 * join in?" with **Snow play on**. At most once per browser, ever: the stored flag
 * (`useUiPrefs.snowInviteShown`) is written the moment it first shows, and a note only ever STARTS showing
 * while the flag is unset — so after "Not now", after it closes by itself, after switching Snow play on and
 * then off again, in this page or any later one, it never comes back. One custom prompt at a time through
 * promptSlot (lowest priority).
 *
 * Layout: in the toast stack; on phones (portrait, and short landscape) it keeps to the left of the stack and
 * its right edge clear of the camera buttons down the right edge (`.toast--snowinvite`, ui.css), like the
 * letter and gathering notes. It appears unasked (at a landing), so a button only answers a press that began
 * on it: a touch already down when the note appeared cannot press it.
 */
import { useEffect, useRef, type MouseEvent } from 'react';
import { snowActions, useSnowStore } from '../net/snowplay.js';
import { useBuildStore } from '../build/store.js';
import { slotTurn, usePromptSlot } from './promptSlot.js';
import { useUiPrefs } from './localState.js';
import { STORAGE_KEYS } from '../state/storage.js';
import { Icon } from './icons.js';

export const SNOW_INVITE_TEXT = 'Someone’s playing in the snow — join in?';
const SHOW_MS = 20_000;

/** The flag as stored right now (another tab of this browser may have shown the note since this page loaded). */
function storedElsewhere(): boolean {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEYS.uiPrefs) ?? 'null')?.state?.snowInviteShown === true;
  } catch {
    return false;
  }
}

export interface SnowInviteInput {
  /** net/snowplay raised the invitation (a landed throw nearby). */
  invite: boolean;
  /** The once-per-browser flag is already stored. */
  stored: boolean;
  /** This player's Snow play is on. */
  on: boolean;
  /** promptSlot gives this note its turn. */
  turn: boolean;
  building: boolean;
}
export interface SnowInviteStep {
  /** This page shows (or keeps showing) the note. */
  showing: boolean;
  /** Write the stored flag now (the note starts showing). */
  markShown: boolean;
  /** Drop the pending invitation (it can never show). */
  dismiss: boolean;
}
/**
 * Pure: the next state of the note. It only ever STARTS while the flag is unset (and writes it as it starts);
 * once showing it stays until the invitation is dismissed ("Not now", the timeout) or Snow play goes on.
 */
export function snowInviteNext(showing: boolean, i: SnowInviteInput): SnowInviteStep {
  if (showing) {
    if (!i.invite || i.on) return { showing: false, markShown: false, dismiss: i.invite };
    return { showing: true, markShown: false, dismiss: false };
  }
  if (!i.invite) return { showing: false, markShown: false, dismiss: false };
  if (i.stored || i.on) return { showing: false, markShown: false, dismiss: true };
  if (i.turn && !i.building) return { showing: true, markShown: true, dismiss: false };
  return { showing: false, markShown: false, dismiss: false };
}

export function SnowInviteToast() {
  const invite = useSnowStore((s) => s.invite);
  const on = useSnowStore((s) => s.on);
  const storedHere = useUiPrefs((s) => s.snowInviteShown);
  const setPrefs = useUiPrefs((s) => s.set);
  const wanting = usePromptSlot((s) => s.wanting);
  const want = usePromptSlot((s) => s.want);
  const building = useBuildStore((s) => s.mode !== 'off');
  // Whether this page shows the note, kept in a ref updated as it renders (the stored flag written as it
  // starts must never make a render see "flag stored, not showing" and drop it).
  const shown = useRef(false);
  const stored = storedHere || (invite && !shown.current && storedElsewhere());
  const step = snowInviteNext(shown.current, { invite, stored, on, turn: slotTurn(wanting, 'snowInvite'), building });
  shown.current = step.showing;
  useEffect(() => {
    if ((step.markShown || step.showing) && !stored) setPrefs({ snowInviteShown: true });
    if (step.dismiss) snowActions.dismissInvite();
  }, [step.markShown, step.showing, step.dismiss, stored, setPrefs]);
  useEffect(() => {
    want('snowInvite', step.showing || (invite && !on && !stored));
  }, [step.showing, invite, on, stored, want]);
  useEffect(() => () => want('snowInvite', false), [want]);
  useEffect(() => {
    if (!step.showing) return;
    const t = window.setTimeout(() => snowActions.dismissInvite(), SHOW_MS);
    return () => window.clearTimeout(t);
  }, [step.showing]);
  // The button a press began on (pointerdown inside the note); a click without one (a touch that was already
  // down when the note appeared) is ignored. Keyboard clicks (detail 0) always count.
  const downOn = useRef<string | null>(null);
  if (!step.showing || building) return null;
  const press = (e: MouseEvent, which: string, then: () => void) => {
    const began = downOn.current === which;
    downOn.current = null;
    if (e.detail !== 0 && !began) return;
    then();
  };
  return (
    <div className="toast toast--info toast--snowinvite" role="status" data-testid="snow-invite-toast" style={{ pointerEvents: 'auto' }}>
      <Icon name="sparkle" size={18} className="toast__icon" />
      <div className="toast__body">
        <p className="toast__text">{SNOW_INVITE_TEXT}</p>
      </div>
      <div className="toast__actions">
        <button type="button" className="btn btn--primary btn--xs toast__action" onPointerDown={() => (downOn.current = 'on')} onClick={(e) => press(e, 'on', () => snowActions.setOn(true))} data-testid="snow-invite-on">
          Snow play on
        </button>
        <button type="button" className="btn btn--ghost btn--xs toast__action" onPointerDown={() => (downOn.current = 'later')} onClick={(e) => press(e, 'later', () => snowActions.dismissInvite())} data-testid="snow-invite-later">
          Not now
        </button>
      </div>
    </div>
  );
}
