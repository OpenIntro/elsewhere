/**
 * Brief VR: "Elsewhere was updated · Reload" (with ✕), in the top bar right after the connection pill.
 * Shown after a fresh rejoin when the server serves another client build (net/update.ts `updateDecision`). It
 * never reloads by itself; it waits while the player is in build mode or typing in a text field and appears
 * when they finish. ✕ hides it for that server build (memory only).
 */
import { useEffect, useState } from 'react';
import { useBuildStore } from '../build/store.js';
import { CLIENT_BUILD, updateDecision, useUpdateStore } from '../net/update.js';
import { Icon } from './icons.js';

function typingNow(): boolean {
  const el = typeof document === 'undefined' ? null : document.activeElement;
  if (!el) return false;
  return (
    el.tagName === 'TEXTAREA' ||
    (el.tagName === 'INPUT' && !['button', 'checkbox', 'radio', 'range', 'submit', 'reset'].includes((el as HTMLInputElement).type))
  );
}

/** True while a text field has focus (re-read after every focus change). */
function useTyping(): boolean {
  const [typing, setTyping] = useState(typingNow);
  useEffect(() => {
    let raf = 0;
    const update = () => {
      cancelAnimationFrame(raf);
      // After focusout, activeElement is only settled once the event is over.
      raf = requestAnimationFrame(() => setTyping(typingNow()));
      setTyping(typingNow());
    };
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', update);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', update);
    };
  }, []);
  return typing;
}

/** Whether the pill is on screen now (the top bar hides the clock at ≤ 480 px wide while it is). */
export function useUpdatePillShown(): boolean {
  const serverBuild = useUpdateStore((s) => s.serverBuild);
  const joins = useUpdateStore((s) => s.joins);
  const dismissedFor = useUpdateStore((s) => s.dismissedFor);
  const outdated = useUpdateStore((s) => s.outdated);
  const building = useBuildStore((s) => s.mode !== 'off');
  const typing = useTyping();
  if (outdated) return false;
  return updateDecision({ clientBuild: CLIENT_BUILD, serverBuild, firstJoin: joins <= 1, dismissedFor, busy: building || typing });
}

export function UpdatePill({ shown }: { shown: boolean }) {
  const dismiss = useUpdateStore((s) => s.dismiss);
  if (!shown) return null;
  return (
    <div className="pill pill--update" role="status" data-testid="update-pill">
      <span className="pill__label update-pill__text" aria-label="Elsewhere was updated">
        <span className="update-pill__full">Elsewhere was updated</span>
        <span className="update-pill__short" aria-hidden="true">
          Updated
        </span>
      </span>
      <button type="button" className="btn btn--primary btn--xs update-pill__reload" onClick={() => location.reload()} data-testid="update-reload">
        Reload
      </button>
      <button type="button" className="update-pill__x" aria-label="Dismiss" onClick={dismiss} data-testid="update-dismiss">
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
