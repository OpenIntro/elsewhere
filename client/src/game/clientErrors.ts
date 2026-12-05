/**
 * Client error report (local only: nothing is sent anywhere).
 *
 * Every render error an error boundary catches, every WebGL context failure / loss, every shader
 * compile or link failure and every uncaught error or unhandled promise rejection is recorded here
 * as a short, human-readable line. The error screen and the small error chip show the latest one, so
 * a player can read it off the phone and tell us what went wrong.
 */
import { create } from 'zustand';

export type ClientErrorKind = 'render' | 'webgl' | 'context-lost' | 'shader' | 'uncaught' | 'rejection';

export interface ClientError {
  kind: ClientErrorKind;
  /** Where it happened ('world', 'preview', 'app', …). */
  where: string;
  /** One short line (see shortError). */
  message: string;
  at: number;
  /** Device diagnostics at the time (world canvas faults: graphics tier, pixel ratio, GPU; game/gfxDiagnostics.ts). */
  details?: string[];
}

const MAX_LEN = 180;
const KEEP = 8;

/** A short single-line description of anything thrown / rejected / dispatched. */
export function shortError(err: unknown, max = MAX_LEN): string {
  let s: string;
  if (err instanceof Error) {
    const name = err.name && err.name !== 'Error' ? `${err.name}: ` : '';
    s = `${name}${err.message || '(no message)'}`;
  } else if (typeof err === 'string') {
    s = err;
  } else if (err && typeof err === 'object' && 'message' in err && typeof (err as { message: unknown }).message === 'string') {
    s = (err as { message: string }).message;
  } else if (err === undefined || err === null) {
    s = 'Unknown error';
  } else {
    try {
      s = JSON.stringify(err) ?? String(err);
    } catch {
      s = String(err);
    }
  }
  s = s.replace(/\s+/g, ' ').trim() || 'Unknown error';
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** Is this a failure to get a WebGL context at all (as opposed to an error while drawing)? */
export function isWebGLCreationError(message: string): boolean {
  return /Error creating WebGL context|WebGL2? (is )?not (supported|available)|getContext.*(null|failed)|WebGL context could not be created/i.test(message);
}

/**
 * Errors that are not faults of ours and must not alarm the player (the browser blocking autoplay,
 * an aborted fetch, the ResizeObserver loop notice Chrome dispatches as an error event).
 */
export function isBenignError(message: string): boolean {
  return /ResizeObserver loop|NotAllowedError|AbortError|The play\(\) request was interrupted|^Script error\.?$/i.test(message);
}

/** The player-facing title for an error screen. */
export function errorTitle(kind: ClientErrorKind, message = ''): string {
  if (kind === 'webgl' || isWebGLCreationError(message)) return 'This device couldn’t start the 3D view';
  if (kind === 'context-lost') return 'The 3D view stopped';
  if (kind === 'shader') return 'The 3D view couldn’t draw something';
  return 'Something went wrong';
}

interface ClientErrorState {
  errors: ClientError[];
  /** The newest error not yet dismissed by the player (shown by the error chip). */
  unseen: ClientError | null;
  push(e: ClientError): void;
  dismiss(): void;
  clear(): void;
}

export const useClientErrors = create<ClientErrorState>()((set) => ({
  errors: [],
  unseen: null,
  push: (e) =>
    set((s) => {
      const prev = s.errors[s.errors.length - 1];
      // The same message again (an error thrown every frame) is one entry.
      if (prev && prev.message === e.message && prev.kind === e.kind) return { unseen: e };
      return { errors: [...s.errors, e].slice(-KEEP), unseen: e };
    }),
  dismiss: () => set({ unseen: null }),
  clear: () => set({ errors: [], unseen: null }),
}));

/** Record an error (returns the entry, or null when it was benign and ignored). */
export function reportClientError(kind: ClientErrorKind, err: unknown, where = 'app', details?: string[]): ClientError | null {
  const message = shortError(err);
  if ((kind === 'uncaught' || kind === 'rejection') && isBenignError(message)) return null;
  const e: ClientError = { kind, where, message, at: Date.now() };
  if (details?.length) e.details = details.map((d) => shortError(d, 200));
  useClientErrors.getState().push(e);
  return e;
}

/** The newest recorded error (or null). */
export function lastClientError(): ClientError | null {
  const list = useClientErrors.getState().errors;
  return list[list.length - 1] ?? null;
}

let installed = false;

/** Listen for uncaught errors and unhandled rejections (idempotent). Returns an uninstaller. */
export function installClientErrorReporting(target: Window = window): () => void {
  if (installed) return () => undefined;
  installed = true;
  const onError = (ev: ErrorEvent) => {
    reportClientError('uncaught', ev.error ?? ev.message, 'page');
  };
  const onRejection = (ev: PromiseRejectionEvent) => {
    reportClientError('rejection', ev.reason, 'page');
  };
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  return () => {
    installed = false;
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
  };
}
