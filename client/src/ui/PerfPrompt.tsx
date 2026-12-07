/**
 * Brief PR (cycle 08) — phone readings UI.
 *
 *   PerfPreview   Settings → Display, under the Performance line: "Send this reading" opens a preview
 *                 listing exactly what will be sent with the real values, the unticked graphics-chip box
 *                 (hidden when the browser gives no name) and Send / Cancel. Only Send sends.
 *   PerfPrompt    phones only, after about five minutes of play: "Help make Elsewhere smoother on phones
 *                 like yours? Send one reading." — Show me (opens the preview) / No thanks. Either answer
 *                 is final. Unanswered it closes by itself after 30 s and may be offered once more in a
 *                 later visit, never a third time. A compact card at the top-left (clear of the screen
 *                 centre in landscape, where the player stands, and of every control); presses in its
 *                 first 600 ms, or from a touch that began before it appeared, are ignored. It takes the
 *                 prompt slot (promptSlot.ts) at the lowest priority and waits while the helper invite,
 *                 the letter note, a chat peek or the first-visit controls hint shows (Brief PL, cycle 12:
 *                 one corner at a time), while building or with a panel open.
 *
 * The rule, the payload and the send live in perfReport.ts.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PerfReadingPayload } from '@elsewhere/shared';
import { registerDebugSection } from '../net/index.js';
import { useBuildStore } from '../build/index.js';
import { isPhone } from '../game/device.js';
import { frameReadout } from '../game/perf.js';
import { useUiStore } from '../state/uiStore.js';
import { safeStorage } from '../state/storage.js';
import { useHelpersStore } from './panels/HomeHelpers.js';
import { useHintShowing } from './Hud.js';
import { useLetterNote } from './letterNotice.js';
import { slotTurn, usePromptSlot } from './promptSlot.js';
import {
  PromptSession,
  buildReading,
  pageGpuName,
  pagePromptCloseMs,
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

/** The phone prompt (mounted in the HUD's toast stack, drawn at the HUD's top-left). Desktop: renders nothing, ever. */
export function PerfPrompt() {
  return isPhone ? <PhonePrompt /> : null;
}

/** This page's prompt (module-level: it survives a remount of the HUD). */
let session: PromptSession | null = null;
function pageSession(): PromptSession {
  session ??= new PromptSession(safeStorage, pagePromptCloseMs(), (phase) => {
    if (phase === 'shown') usePerfReport.setState({ prompt: 'shown' });
    else if (phase === 'expired') usePerfReport.setState({ prompt: 'expired' });
  });
  return session;
}

/** Left / top inset of the prompt from the HUD's edges (px; the safe areas are added in CSS). */
const PROMPT_LEFT = 12;
/** Room kept between the prompt and the screen's centre column (the player stands there) in landscape. */
const CENTRE_GAP = 64;

/**
 * Where the prompt may stand: top-left, under the brand. In landscape it ends well left of the screen centre
 * (the player's own character is drawn there); everywhere it ends before the camera buttons' column when
 * that column reaches its height. Returns the max width (px).
 */
export function promptMaxWidth(view: { w: number; h: number }, left: number, cam: { left: number; top: number } | null, top: number): number {
  let w = 340;
  if (view.w > view.h) w = Math.min(w, view.w / 2 - CENTRE_GAP - left);
  if (cam && cam.top < top + 140) w = Math.min(w, cam.left - 8 - left);
  return Math.max(200, Math.floor(w));
}

/** What the prompt waits for (all must be clear before it is its turn). */
export interface PromptTurnState {
  slotTurn: boolean;
  invite: boolean;
  letter: boolean;
  playing: boolean;
  busy: boolean;
  peek: boolean;
  /** Brief PL (cycle 12): the first-visit controls hint (with the "On the island today" card) is on screen. */
  hintShowing: boolean;
}

/**
 * Is it the prompt's turn to show? Its own slot turn, nothing else in its corner (the helper invite, the letter
 * note, a chat peek, the first-visit hint), playing, not building and no panel open.
 */
export function promptTurn(s: PromptTurnState): boolean {
  return s.slotTurn && !s.invite && !s.letter && s.playing && !s.busy && !s.peek && !s.hintShowing;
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
  const hintShowing = useHintShowing((s) => s.on);
  const [due, setDue] = useState(false);
  const [asked] = useState(() => promptAsked(safeStorage));
  const [peek, setPeek] = useState(false);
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
  // Want the slot while due (or showing); give it back once answered or closed by itself.
  useEffect(() => {
    want('perfReading', (due && prompt === 'none') || shown);
    return () => want('perfReading', false);
  }, [due, prompt, shown, want]);

  // A chat line peeking at the top-left (landscape) has the same corner: the prompt waits while it shows.
  useEffect(() => {
    if (!due && !shown) return;
    const t = window.setInterval(() => setPeek(!!document.querySelector('[data-testid=chat-peek]')), 300);
    return () => window.clearInterval(t);
  }, [due, shown]);

  const myTurn = promptTurn({ slotTurn: slotTurn(wanting, 'perfReading'), invite, letter, playing: phase === 'playing', busy, peek, hintShowing });
  // Show it: the offer is written NOW (a crash or reload counts); a storage that does not keep it: never.
  useEffect(() => {
    if (!due || prompt !== 'none' || !myTurn) return;
    if (!pageSession().show()) setDue(false);
  }, [due, prompt, myTurn]);

  const visible = shown && myTurn;
  // Each time it comes on screen the press guard starts again.
  useEffect(() => {
    if (visible) pageSession().appeared();
  }, [visible]);

  // Top-left, clear of the screen centre (landscape) and of the camera buttons.
  const ref = useRef<HTMLDivElement | null>(null);
  const [maxW, setMaxW] = useState(280);
  useLayoutEffect(() => {
    if (!visible) return;
    const fit = () => {
      const el = ref.current;
      if (!el) return;
      const b = el.getBoundingClientRect();
      const c = document.querySelector('[data-testid=camera-buttons]')?.getBoundingClientRect();
      setMaxW(promptMaxWidth({ w: window.innerWidth, h: window.innerHeight }, b.left, c && c.width > 0 ? c : null, b.top));
    };
    fit();
    window.addEventListener('resize', fit);
    const t = window.setInterval(fit, 1000);
    return () => {
      window.removeEventListener('resize', fit);
      window.clearInterval(t);
    };
  }, [visible]);

  const host = typeof document === 'undefined' ? null : (document.querySelector('[data-testid=hud]') ?? document.body);
  if (!visible || !host) return null;
  const press = (e: React.MouseEvent, then: () => void) => {
    if (!pageSession().answer(e.detail === 0)) return;
    then();
  };
  const showMe = () => {
    usePerfReport.setState({ prompt: 'showMe' });
    const ui = useUiStore.getState();
    ui.setChatOpen(false);
    ui.openPanel({ kind: 'settings' });
    usePerfReport.getState().openPreview();
    setTimeout(() => document.querySelector('[data-testid=perf-preview]')?.scrollIntoView({ block: 'center' }), 120);
  };
  const noThanks = () => usePerfReport.setState({ prompt: 'noThanks' });
  const down = () => pageSession().pointerDown();
  // Rendered into the HUD, not the centred toast column: a compact card at the top-left corner.
  return createPortal(
    <div
      ref={ref}
      className="toast toast--info"
      role="status"
      data-testid="perf-prompt"
      style={{
        position: 'absolute',
        top: 'calc(var(--hud-top) + 4px)',
        left: `calc(var(--safe-l) + ${PROMPT_LEFT}px)`,
        maxWidth: maxW,
        pointerEvents: 'auto',
        alignItems: 'center',
        gap: 8,
        padding: '8px 8px 8px 12px',
        borderRadius: 14,
      }}
    >
      <p className="toast__text" style={{ flex: '1 1 auto', fontSize: 13, lineHeight: 1.3, minWidth: 0 }}>
        {PROMPT_TEXT}
      </p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: '0 0 auto' }}>
        <button type="button" className="btn btn--primary btn--xs" onPointerDown={down} onClick={(e) => press(e, showMe)} data-testid="perf-prompt-show">
          Show me
        </button>
        <button type="button" className="btn btn--ghost btn--xs" onPointerDown={down} onClick={(e) => press(e, noThanks)} data-testid="perf-prompt-no">
          No thanks
        </button>
      </div>
    </div>,
    host,
  );
}
