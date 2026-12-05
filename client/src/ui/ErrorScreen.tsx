/**
 * What the player sees instead of a blank page.
 *
 *  - <ErrorScreen>: a readable full-screen card: what went wrong (short error text from the
 *    client error report), "Try again" and "Reload"; for the world canvas also the graphics
 *    diagnostics (tier, pixel ratio, canvas size, GPU; game/gfxDiagnostics.ts) and plain advice.
 *  - <RootErrorBoundary>: wraps the whole app (main.tsx). Any render error that nothing below
 *    caught lands here instead of unmounting the app (React's default: an empty #root).
 *  - <ErrorChip>: a small dismissable line at the bottom of the screen for an uncaught error or
 *    unhandled rejection while the app keeps running, so it can be read off a phone.
 *
 * Self-contained styles (errors.css, token fallbacks inline) so it renders even if the rest of the UI
 * failed to load. Nothing is sent anywhere.
 */
import { Component, useState, type ErrorInfo, type ReactNode } from 'react';
import { errorTitle, reportClientError, shortError, useClientErrors, type ClientError, type ClientErrorKind } from '../game/clientErrors.js';
import { diagnosticLines, useGfxDiagnostics } from '../game/gfxDiagnostics.js';
import './errors.css';

export interface ErrorScreenProps {
  kind: ClientErrorKind;
  message: string;
  onRetry(): void;
  /** Extra action (e.g. "Continue without 3D"). */
  secondary?: { label: string; onClick(): void };
  testId?: string;
  /** Show the graphics diagnostics of this canvas ('world') under the log lines. */
  diagnosticsFor?: string;
  /** One plain sentence on what to do next (e.g. reload / close other tabs). */
  advice?: string;
}

/** The graphics diagnostics lines of one canvas (game/gfxDiagnostics.ts), small, for a screenshot. */
function DiagnosticLines({ where }: { where: string }) {
  const d = useGfxDiagnostics((s) => s.byWhere[where]);
  const lines = d ? diagnosticLines(d) : [];
  if (!lines.length) return null;
  return (
    <ul className="error-screen__diag" data-testid="error-diagnostics">
      {lines.map((l) => (
        <li key={l}>{l}</li>
      ))}
    </ul>
  );
}

export function ErrorScreen({ kind, message, onRetry, secondary, testId = 'error-screen', diagnosticsFor, advice }: ErrorScreenProps) {
  const others = useClientErrors((s) => s.errors).filter((e) => e.message !== message).slice(-2);
  // "Try again" may wait a moment before the new attempt (SafeCanvas: no new context right after a loss).
  const [starting, setStarting] = useState(false);
  return (
    <div className="error-screen" role="alertdialog" aria-labelledby="error-screen-title" data-testid={testId}>
      <div className="error-screen__card">
        <h2 id="error-screen-title" className="error-screen__title">
          {errorTitle(kind, message)}
        </h2>
        <p className="error-screen__lede">If this keeps happening, tell us what the line below says.</p>
        <code className="error-screen__msg" data-testid="error-message">
          {message}
        </code>
        {others.length ? (
          <ul className="error-screen__more">
            {others.map((e) => (
              <li key={`${e.at}-${e.message}`}>
                {e.where}: {e.message}
              </li>
            ))}
          </ul>
        ) : null}
        {diagnosticsFor ? <DiagnosticLines where={diagnosticsFor} /> : null}
        {advice ? (
          <p className="error-screen__advice" data-testid="error-advice">
            {advice}
          </p>
        ) : null}
        <div className="error-screen__actions">
          {secondary ? (
            <button type="button" className="error-screen__btn" onClick={secondary.onClick} data-testid="error-secondary">
              {secondary.label}
            </button>
          ) : null}
          <button
            type="button"
            className="error-screen__btn error-screen__btn--primary"
            disabled={starting}
            onClick={() => {
              setStarting(true);
              onRetry();
            }}
            data-testid="error-retry"
          >
            {starting ? 'Starting…' : 'Try again'}
          </button>
        </div>
        <button type="button" className="error-screen__link" onClick={() => location.reload()}>
          Reload the page
        </button>
      </div>
    </div>
  );
}

interface RootState {
  error: ClientError | null;
}

/** The last line of defence: never leave #root empty. */
export class RootErrorBoundary extends Component<{ children: ReactNode }, RootState> {
  override state: RootState = { error: null };
  static getDerivedStateFromError(error: unknown): RootState {
    return { error: { kind: 'render', where: 'app', message: shortError(error), at: Date.now() } };
  }
  override componentDidCatch(error: unknown, _info: ErrorInfo): void {
    const e = reportClientError('render', error, 'app');
    if (e) this.setState({ error: e });
  }
  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return <ErrorScreen kind={error.kind} message={error.message} onRetry={() => this.setState({ error: null })} />;
  }
}

/** A small line for uncaught errors / rejections while the app is still up. */
export function ErrorChip() {
  const e = useClientErrors((s) => s.unseen);
  const dismiss = useClientErrors((s) => s.dismiss);
  if (!e || (e.kind !== 'uncaught' && e.kind !== 'rejection' && e.kind !== 'shader')) return null;
  return (
    <div className="error-chip" role="status" data-testid="error-chip">
      <span className="error-chip__text">Something went wrong: {e.message}</span>
      <button type="button" className="error-chip__x" aria-label="Dismiss" onClick={dismiss}>
        ×
      </button>
    </div>
  );
}
