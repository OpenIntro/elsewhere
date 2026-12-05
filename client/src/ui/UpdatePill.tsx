/**
 * Brief VR: "Elsewhere was updated · Reload" in the top bar's status group, and the "please reload" screen.
 *
 *  - <UpdatePill shown>: shows when the server runs a different client build than this page (net/buildInfo.ts) and
 *    the player is not busy: no panel, no player menu, chat closed and nothing typed into, not building,
 *    connected. It never reloads by itself: Reload is a tap (a second tap, "Reload anyway", when the chat
 *    still holds an unsent message). ✕ hides it for this server build (memory only).
 *  - <ProtocolStaleScreen>: the server refused this tab's protocol version. One Reload button; never automatic.
 *
 * Both ignore a click that arrives within FOLLOW_UP_CLICK_MS of appearing, so a touch that happened to land
 * where they appear (a panel's close, a world tap) does not reload the page.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import { useBuildStore } from '../build/index.js';
import { installDraftTracking, unsentChatText, updatePillVisible, useUpdateStore } from '../net/buildInfo.js';
import { FOLLOW_UP_CLICK_MS } from '../player/followUpClick.js';
import { useGameStore } from '../state/gameStore.js';
import { useUiStore } from '../state/uiStore.js';
import { Icon } from './icons.js';

/** performance.now() when the element first rendered; clicks before FOLLOW_UP_CLICK_MS later are ignored. */
function useShownAt(): RefObject<number> {
  return useRef(performance.now());
}

/** Is the update pill on screen? (TopBar uses it to make room: see ui.css "Brief VR: top bar".) */
export function useUpdatePillShown(): boolean {
  const serverBuildId = useUpdateStore((s) => s.serverBuildId);
  const dismissedId = useUpdateStore((s) => s.dismissedId);
  const protocolStale = useUpdateStore((s) => s.protocolStale);
  const connected = useGameStore((s) => s.connection === 'connected');
  const panelOpen = useUiStore((s) => s.panel !== null);
  const playerMenuOpen = useUiStore((s) => s.playerMenu !== null);
  const typing = useUiStore((s) => s.chatOpen || s.textInputFocused);
  const building = useBuildStore((s) => s.mode !== 'off');
  return updatePillVisible({ serverBuildId, dismissedId, protocolStale, connected, panelOpen, playerMenuOpen, typing, building });
}

export function UpdatePill({ shown }: { shown: boolean }) {
  const serverBuildId = useUpdateStore((s) => s.serverBuildId);
  useEffect(() => installDraftTracking(), []);
  return shown ? <UpdatePillShown key={serverBuildId} /> : null;
}

/** A circular "refresh" mark (two arrows), distinct from the camera's single-arrow rotate buttons. */
function RefreshMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" />
      <path d="M4 3.5V8h4.5" />
      <path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" />
      <path d="M20 20.5V16h-4.5" />
    </svg>
  );
}

/**
 * Full form on desktops and tablets ("Elsewhere was updated · Reload", ✕). On phones (portrait up to 720 px
 * wide, landscape up to 500 px tall) both buttons are square icon buttons the height of the other pills, with
 * the words as their accessible names; in portrait the top bar hides the wordmark and the count's "here" while
 * it shows, so everything stays on one row. While asking "Unsent message · Reload anyway" the words show and
 * the clock and count step aside until the answer.
 */
function UpdatePillShown() {
  const shownAt = useShownAt();
  const confirm = useUpdateStore((s) => s.confirming);
  const setConfirm = useUpdateStore((s) => s.setConfirming);
  useEffect(() => () => useUpdateStore.getState().setConfirming(false), []);
  const early = () => performance.now() - shownAt.current < FOLLOW_UP_CLICK_MS;
  return (
    <div className="topbar__update" role="status" data-testid="update-pill" data-label-shield="" data-confirm={confirm ? '' : undefined}>
      <button
        type="button"
        className="pill pill--action update-pill__reload"
        data-testid="update-reload"
        aria-label={confirm ? 'Unsent message: reload anyway' : 'Elsewhere was updated: reload'}
        title="A new version of Elsewhere is ready. Reload when you like."
        onClick={() => {
          if (early()) return;
          // Never lose unsent chat text silently: say so first, reload on the second tap.
          if (!confirm && unsentChatText()) return setConfirm(true);
          location.reload();
        }}
      >
        {confirm ? (
          <strong className="update-pill__words">Unsent message · Reload anyway</strong>
        ) : (
          <>
            <span className="update-pill__words">
              <span className="pill__label">Elsewhere was updated · </span>
              <strong>Reload</strong>
            </span>
            <span className="update-pill__mark">
              <RefreshMark />
            </span>
          </>
        )}
      </button>
      <button
        type="button"
        className="pill pill--action update-pill__x"
        aria-label={confirm ? 'Keep playing' : 'Hide until the next update'}
        data-testid="update-dismiss"
        onClick={() => {
          if (early()) return;
          if (confirm) return setConfirm(false);
          useUpdateStore.getState().dismiss();
        }}
      >
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}

/** The server no longer accepts this tab (protocol bump): an ErrorScreen-style card with one Reload button. */
export function ProtocolStaleScreen() {
  const shownAt = useShownAt();
  // Read once when the screen appears: the chat's unsent text, so it can be copied before reloading.
  const [draft] = useState(() => unsentChatText());
  return (
    <div className="error-screen" role="alertdialog" aria-labelledby="stale-title" data-testid="update-stale" style={{ zIndex: 1000 }}>
      <div className="error-screen__card">
        <h2 id="stale-title" className="error-screen__title">
          Elsewhere was updated.
        </h2>
        <p className="error-screen__lede">Please reload to keep playing.</p>
        {draft ? (
          <p className="error-screen__advice" data-testid="update-stale-draft">
            Your unsent message, to copy before reloading: <q style={{ userSelect: 'text' }}>{draft}</q>
          </p>
        ) : null}
        <div className="error-screen__actions">
          <button
            type="button"
            className="error-screen__btn error-screen__btn--primary"
            data-testid="update-stale-reload"
            onClick={() => {
              if (performance.now() - shownAt.current < FOLLOW_UP_CLICK_MS) return;
              location.reload();
            }}
          >
            Reload
          </button>
        </div>
      </div>
    </div>
  );
}
