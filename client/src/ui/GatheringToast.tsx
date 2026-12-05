/**
 * Brief GA: "Piano night is starting at the Café — Show me". Sent by the server only to players who said
 * they'd come (S2C.gatheringStarting). One custom prompt at a time through promptSlot (gathering first),
 * and it waits while the helper invite or the letter note is showing. "Show me" opens the map, which marks
 * the place for the hour. No browser notification, no sound, nothing outside the game.
 */
import { useEffect } from 'react';
import type { GatheringStartingPayload } from '@elsewhere/shared';
import { cap, gatheringActions, placeLabel, useGatheringsStore } from '../net/gatherings.js';
import { useUiStore } from '../state/uiStore.js';
import { useHelpersStore } from './panels/HomeHelpers.js';
import { useLetterNote } from './letterNotice.js';
import { slotTurn, usePromptSlot, type PromptId } from './promptSlot.js';
import { useMediaQuery } from './hooks.js';
import { Icon } from './icons.js';
import { PHONE_LAYOUT_QUERY } from './primitives.js';
import './panels/gatherings.css';

/** Pure (unit tested): whether the start note shows now. */
export function gatheringToastShows(s: { starting: GatheringStartingPayload | null; wanting: readonly PromptId[]; inviteShowing: boolean; letterShowing: boolean; nowMs: number }): boolean {
  if (!s.starting || s.nowMs >= s.starting.endsAt) return false;
  if (s.inviteShowing || s.letterShowing) return false;
  return slotTurn(s.wanting, 'gathering');
}

/** The note's text: "Piano night is starting at the Café". */
export function startingText(n: GatheringStartingPayload, hostName?: string): string {
  return `${n.title} is starting at ${placeLabel(n, hostName)}`;
}

export function GatheringToast() {
  const starting = useGatheringsStore((s) => s.starting);
  const hostName = useGatheringsStore((s) => (s.starting ? s.list.find((g) => g.id === s.starting!.id)?.postedBy : undefined));
  const wanting = usePromptSlot((s) => s.wanting);
  const want = usePromptSlot((s) => s.want);
  const inviteShowing = useHelpersStore((s) => s.invites.some((i) => !s.dismissed.includes(i.ownerId)));
  const letterShowing = useLetterNote((s) => !!s.note);
  const narrow = useMediaQuery(PHONE_LAYOUT_QUERY);
  useEffect(() => {
    want('gathering', !!starting);
    if (!starting) return;
    // The note goes by itself when the gathering is over.
    const t = setTimeout(() => gatheringActions.dismissStarting(), Math.max(0, starting.endsAt - Date.now()));
    return () => clearTimeout(t);
  }, [starting, want]);
  useEffect(() => () => want('gathering', false), [want]);
  if (!starting || !gatheringToastShows({ starting, wanting, inviteShowing, letterShowing, nowMs: Date.now() })) return null;
  const showMe = () => {
    gatheringActions.dismissStarting();
    const ui = useUiStore.getState();
    if (narrow) ui.setChatOpen(false);
    ui.openPanel({ kind: 'map' });
  };
  return (
    <div className="toast toast--info toast--gathering" role="status" data-testid="gathering-toast" data-id={starting.id}>
      <Icon name="people" size={18} className="toast__icon" />
      <div className="toast__body">
        <p className="toast__text">{cap(startingText(starting, hostName))}</p>
      </div>
      <button type="button" className="btn btn--primary btn--xs toast__action" onClick={showMe} data-testid="gathering-toast-show">
        Show me
      </button>
      <button type="button" className="toast__x" aria-label="Dismiss" onClick={() => gatheringActions.dismissStarting()}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
