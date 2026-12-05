/**
 * Brief VR: "Elsewhere was updated · Reload" in the top bar's status group, and the "please reload" screen.
 *
 *  - <UpdatePill>: shows when the server runs a different client build than this page (net/buildInfo.ts) and
 *    the player is not busy: no panel, no player menu, chat closed and nothing typed into, not building,
 *    connected. It never reloads by itself: Reload is a tap (a second tap, "Reload anyway", when the chat
 *    still holds an unsent message). ✕ hides it for this server build (memory only).
 *  - <ProtocolStaleScreen>: the server refused this tab's protocol version. One Reload button; never automatic.
 *
 * Both ignore a click that arrives within FOLLOW_UP_CLICK_MS of appearing, so a touch that happened to land
 * where they appear (a panel's close, a world tap) does not reload the page.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { useBuildStore } from '../build/index.js';
import { installDraftTracking, unsentChatText, updatePillVisible, useUpdateStore } from '../net/buildInfo.js';
import { FOLLOW_UP_CLICK_MS } from '../player/followUpClick.js';
import { useGameStore } from '../state/gameStore.js';
import { useUiStore } from '../state/uiStore.js';
import { Icon } from './icons.js';

/** Width at or below which the pill says "Updated · Reload" (the 360 px phones). */
const NARROW_QUERY = '(max-width: 380px)';

function useNarrow(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(NARROW_QUERY) : null;
      mq?.addEventListener('change', cb);
      return () => mq?.removeEventListener('change', cb);
    },
    () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(NARROW_QUERY).matches : false),
  );
}

/** performance.now() when the element first rendered; clicks before FOLLOW_UP_CLICK_MS later are ignored. */
function useShownAt(): RefObject<number> {
  return useRef(performance.now());
}

export function UpdatePill() {
  const serverBuildId = useUpdateStore((s) => s.serverBuildId);
  const dismissedId = useUpdateStore((s) => s.dismissedId);
  const protocolStale = useUpdateStore((s) => s.protocolStale);
  const connected = useGameStore((s) => s.connection === 'connected');
  const panelOpen = useUiStore((s) => s.panel !== null);
  const playerMenuOpen = useUiStore((s) => s.playerMenu !== null);
  const typing = useUiStore((s) => s.chatOpen || s.textInputFocused);
  const building = useBuildStore((s) => s.mode !== 'off');
  useEffect(() => installDraftTracking(), []);
  const visible = updatePillVisible({ serverBuildId, dismissedId, protocolStale, connected, panelOpen, playerMenuOpen, typing, building });
  return visible ? <UpdatePillShown key={serverBuildId} /> : null;
}

function UpdatePillShown() {
  const narrow = useNarrow();
  const shownAt = useShownAt();
  const [confirm, setConfirm] = useState(false);
  const early = () => performance.now() - shownAt.current < FOLLOW_UP_CLICK_MS;
  const label = confirm ? 'Unsent message · Reload anyway' : narrow ? 'Updated · ' : 'Elsewhere was updated · ';
  return (
    <div className="topbar__update" role="status" data-testid="update-pill" style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
      <button
        type="button"
        className="pill pill--action"
        data-testid="update-reload"
        title="A new version of Elsewhere is ready. Reload when you like."
        onClick={() => {
          if (early()) return;
          // Never lose unsent chat text silently: say so first, reload on the second tap.
          if (!confirm && unsentChatText()) return setConfirm(true);
          location.reload();
        }}
      >
        {confirm ? (
          <strong>{label}</strong>
        ) : (
          <span>
            <span className="pill__label">{label}</span>
            <strong>Reload</strong>
          </span>
        )}
      </button>
      <button
        type="button"
        className="pill pill--action"
        aria-label={confirm ? 'Keep playing' : 'Hide until the next update'}
        data-testid="update-dismiss"
        style={{ padding: '0 10px' }}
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
