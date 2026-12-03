/**
 * Brief PR (cycle 08) — phone readings UI.
 *
 *   PerfPreview   Settings → Display, under the Performance line: "Send this reading" opens a preview
 *                 listing exactly what will be sent with the real values, the unticked graphics-chip box
 *                 (hidden when the browser gives no name) and Send / Cancel. Only Send sends.
 *   PerfPrompt    phones only, once per browser, after about five minutes of play: "Help make Elsewhere
 *                 smoother on phones like yours? Send one reading." — Show me (opens the preview) / No
 *                 thanks. It takes the prompt slot (promptSlot.ts) at the lowest priority and waits while
 *                 the helper invite or the letter note shows, while building or with a panel open.
 *
 * The rule, the payload and the send live in perfReport.ts.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PerfReadingPayload } from '@elsewhere/shared';
import { registerDebugSection } from '../net/index.js';
import { useBuildStore } from '../build/index.js';
import { isPhone } from '../game/device.js';
import { frameReadout } from '../game/perf.js';
import { useUiStore } from '../state/uiStore.js';
import { safeStorage } from '../state/storage.js';
import { useHelpersStore } from './panels/HomeHelpers.js';
import { useLetterNote } from './letterNotice.js';
import { slotTurn, usePromptSlot } from './promptSlot.js';
import { Icon } from './icons.js';
import {
  buildReading,
  claimPrompt,
  pageGpuName,
  pagePromptPlayMs,
  playClock,
  promptAsked,
  promptDue,
  readingAvailable,
  readingRows,
  readingsEnabled,
  sendReading,
  usePerfReport,
} from './perfReport.js';

export const PREVIEW_TITLE = 'Send one performance reading?';
export const PREVIEW_BODY =
  'This helps make Elsewhere run better on devices like yours. It sends the numbers below once, with nothing that says who you are. It is kept on the game’s own server for up to 90 days and read only by the people who run Elsewhere. Nothing is sent to anyone else.';
export const PROMPT_TEXT = 'Help make Elsewhere smoother on phones like yours? Send one reading.';

let promptDueNow = false;
registerDebugSection('perfReading', () => {
  const s = usePerfReport.getState();
  return { previewOpen: s.previewOpen, includeGpu: s.includeGpu, status: s.status, sent: s.sent, prompt: s.prompt, playedMs: Math.round(playClock.ms), needMs: pagePromptPlayMs(), due: promptDueNow };
});

/** Is readings switched on here (null while asking)? */
function useReadingsEnabled(ask: boolean): boolean | null {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    if (!ask) return;
    let live = true;
    void readingsEnabled().then((v) => {
      if (live) setOn(v);
    });
    return () => {
      live = false;
    };
  }, [ask]);
  return on;
}

/** Settings → Display: the button (hidden when readings are off) and the preview. */
export function PerfSendControl() {
  const enabled = useReadingsEnabled(true);
  const open = usePerfReport((s) => s.previewOpen);
  const status = usePerfReport((s) => s.status);
  const message = usePerfReport((s) => s.message);
  const openPreview = usePerfReport((s) => s.openPreview);
  // Leaving Settings closes an open preview (it is built afresh, with fresh values, next time).
  useEffect(() => () => usePerfReport.getState().closePreview(), []);
  if (!enabled) return null;
  return (
    <div data-testid="perf-send" style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingBottom: 6 }}>
      {!open ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn--ghost btn--sm" onClick={openPreview} data-testid="perf-send-open">
            Send this reading
          </button>
          {message ? (
            <small role="status" data-testid="perf-send-status" style={{ color: 'var(--text-3)', fontSize: 12.5 }}>
              {message}
            </small>
          ) : null}
        </div>
      ) : (
        <PerfPreview />
      )}
      {open && status === 'error' && message ? (
        <small role="alert" data-testid="perf-send-status" style={{ color: 'var(--text-3)', fontSize: 12.5 }}>
          {message}
        </small>
      ) : null}
    </div>
  );
}

/** The preview: what will be sent, with the real values, then the chip-name box, then Send / Cancel. */
export function PerfPreview() {
  const includeGpu = usePerfReport((s) => s.includeGpu);
  const setIncludeGpu = usePerfReport((s) => s.setIncludeGpu);
  const close = usePerfReport((s) => s.closePreview);
  const status = usePerfReport((s) => s.status);
  // The values are taken when the preview opens and are exactly what Send sends (no re-measure in between).
  const [base] = useState<PerfReadingPayload | null>(() => (readingAvailable() ? buildReading(false) : null));
  const [gpu] = useState<string | null>(() => pageGpuName());
  if (!base) {
    return (
      <div data-testid="perf-preview" style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 12, borderRadius: 12, border: '1px solid var(--line, rgba(127,127,127,.3))' }}>
        <p style={{ margin: 0 }}>Still measuring. Play for a few seconds and try again.</p>
        <div>
          <button type="button" className="btn btn--ghost btn--sm" onClick={close} data-testid="perf-preview-cancel">
            Cancel
          </button>
        </div>
      </div>
    );
  }
  const reading: PerfReadingPayload = includeGpu && gpu ? { ...base, gpu } : base;
  const rows = readingRows(reading);
  return (
    <div data-testid="perf-preview" role="group" aria-labelledby="perf-preview-title" style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 12, borderRadius: 12, border: '1px solid var(--line, rgba(127,127,127,.3))' }}>
      <strong id="perf-preview-title" data-testid="perf-preview-title">
        {PREVIEW_TITLE}
      </strong>
      <p data-testid="perf-preview-body" style={{ margin: 0, fontSize: 13.5, lineHeight: 1.45 }}>
        {PREVIEW_BODY}
      </p>
      <dl data-testid="perf-preview-fields" style={{ margin: 0, display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto', columnGap: 12, rowGap: 3, fontSize: 12.5 }}>
        {rows.map((r) => (
          <div key={r.key} data-field={r.key} data-value={String(reading[r.key])} style={{ display: 'contents' }}>
            <dt style={{ color: 'var(--text-3)' }}>{r.label}</dt>
            <dd style={{ margin: 0, textAlign: 'right', overflowWrap: 'anywhere' }}>{r.value}</dd>
          </div>
        ))}
      </dl>
      {gpu ? (
        <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13, minHeight: 32 }}>
          <input type="checkbox" checked={includeGpu} onChange={(e) => setIncludeGpu(e.target.checked)} data-testid="perf-include-gpu" style={{ width: 20, height: 20, flex: '0 0 auto' }} />
          <span data-testid="perf-include-gpu-label">Include my graphics chip name ({gpu})</span>
        </label>
      ) : null}
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="btn btn--primary btn--sm" disabled={status === 'sending'} onClick={() => void sendReading(reading)} data-testid="perf-preview-send">
          Send
        </button>
        <button type="button" className="btn btn--ghost btn--sm" disabled={status === 'sending'} onClick={close} data-testid="perf-preview-cancel">
          Cancel
        </button>
      </div>
    </div>
  );
}

/** The one-time phone prompt (in the HUD's toast stack). Desktop: renders nothing, ever. */
export function PerfPrompt() {
  return isPhone ? <PhonePrompt /> : null;
}

function PhonePrompt() {
  const phase = useUiStore((s) => s.phase);
  const panel = useUiStore((s) => s.panel);
  const building = useBuildStore((s) => s.mode !== 'off');
  const invite = useHelpersStore((s) => s.invites.some((i) => !s.dismissed.includes(i.ownerId)));
  const letter = useLetterNote((s) => !!s.note);
  const wanting = usePromptSlot((s) => s.wanting);
  const want = usePromptSlot((s) => s.want);
  const prompt = usePerfReport((s) => s.prompt);
  const [due, setDue] = useState(false);
  const [asked] = useState(() => promptAsked(safeStorage));
  const busy = building || panel !== null;

  // Count play (phase 'playing', visible tab) and re-check the rule once a second.
  useEffect(() => {
    if (asked || prompt !== 'none') return;
    const need = pagePromptPlayMs();
    let last = performance.now();
    const t = window.setInterval(() => {
      const now = performance.now();
      const st = useUiStore.getState();
      const played = playClock.tick(now - last, st.phase === 'playing', document.visibilityState === 'visible');
      last = now;
      const ok = promptDue({ phone: isPhone, playedMs: played, needMs: need, frames: frameReadout().n, asked: false, busy: false });
      if (ok) {
        window.clearInterval(t);
        // Never prompt where readings are switched off.
        void readingsEnabled().then((on) => {
          if (on) setDue(true);
        });
      }
    }, 1000);
    return () => window.clearInterval(t);
  }, [asked, prompt]);
  promptDueNow = due;

  const shown = prompt === 'shown';
  // Want the slot while due (or showing); give it back once answered.
  useEffect(() => {
    want('perfReading', (due && prompt === 'none') || shown);
    return () => want('perfReading', false);
  }, [due, prompt, shown, want]);

  const myTurn = slotTurn(wanting, 'perfReading') && !invite && !letter && phase === 'playing' && !busy;
  // Show it: the key is written NOW (a crash or reload cannot make it ask twice); a storage that does not keep it: never.
  useEffect(() => {
    if (!due || prompt !== 'none' || !myTurn) return;
    if (claimPrompt(safeStorage)) usePerfReport.setState({ prompt: 'shown' });
    else setDue(false);
  }, [due, prompt, myTurn]);

  // Keep clear of the camera buttons (on narrow phones their column stands at the right edge, level with the toast stack).
  const ref = useRef<HTMLDivElement | null>(null);
  const [maxW, setMaxW] = useState<number | null>(null);
  const visible = shown && myTurn;
  useLayoutEffect(() => {
    if (!visible) return;
    const fit = () => {
      const el = ref.current;
      const cam = document.querySelector('[data-testid=camera-buttons]');
      const stack = el?.parentElement;
      if (!el || !stack) return;
      const s = stack.getBoundingClientRect();
      const c = cam?.getBoundingClientRect();
      // Only when the camera column overlaps the stack's height band and width.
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

  if (!visible) return null;
  const showMe = () => {
    usePerfReport.setState({ prompt: 'showMe' });
    const ui = useUiStore.getState();
    ui.setChatOpen(false);
    ui.openPanel({ kind: 'settings' });
    usePerfReport.getState().openPreview();
    setTimeout(() => document.querySelector('[data-testid=perf-preview]')?.scrollIntoView({ block: 'center' }), 120);
  };
  const noThanks = () => usePerfReport.setState({ prompt: 'noThanks' });
  return (
    <div ref={ref} className="toast toast--info" role="status" data-testid="perf-prompt" style={{ pointerEvents: 'auto', alignItems: 'center', flexWrap: 'wrap', ...(maxW !== null ? { alignSelf: 'flex-start', maxWidth: maxW } : {}) }}>
      <Icon name="sparkle" size={18} className="toast__icon" />
      <div className="toast__body" style={{ flex: '1 1 160px' }}>
        <p className="toast__text">{PROMPT_TEXT}</p>
      </div>
      <button type="button" className="btn btn--primary btn--xs toast__action" onClick={showMe} data-testid="perf-prompt-show">
        Show me
      </button>
      <button type="button" className="btn btn--ghost btn--xs toast__action" onClick={noThanks} data-testid="perf-prompt-no">
        No thanks
      </button>
    </div>
  );
}
