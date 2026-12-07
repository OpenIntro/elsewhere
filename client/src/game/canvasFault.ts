/**
 * The state of one guarded WebGL canvas (SafeCanvas), as a pure reducer so it can be unit tested.
 *
 *   ok      ── lost ──▶ lost ── restored ──▶ ok
 *                        └──── restore-timeout ──▶ failed (context-lost)
 *   ok/lost ── error ──▶ failed (webgl / render / shader)
 *   failed  ── retry ──▶ ok (attempt + 1: a fresh <Canvas>, so a fresh WebGL context)
 */
import { isWebGLCreationError, shortError, type ClientErrorKind } from './clientErrors.js';

export interface CanvasFault {
  kind: Extract<ClientErrorKind, 'webgl' | 'context-lost' | 'render' | 'shader'>;
  message: string;
}

export interface CanvasState {
  status: 'ok' | 'lost' | 'failed';
  fault: CanvasFault | null;
  /** Remount counter: the <Canvas> key. */
  attempt: number;
  /** Context losses seen since the last retry (restored or not). */
  losses: number;
}

export type CanvasEvent =
  | { type: 'lost' }
  | { type: 'restored' }
  | { type: 'restore-timeout' }
  | { type: 'error'; error: unknown; kind?: CanvasFault['kind'] }
  | { type: 'retry' };

export const CANVAS_INITIAL: CanvasState = { status: 'ok', fault: null, attempt: 0, losses: 0 };

/** How long a lost context may take to come back before the fallback shows (ms). */
export const RESTORE_TIMEOUT_MS = 5000;

/** A context lost this many times without a retry is given up on even if it comes back. */
export const MAX_LOSSES = 3;

/** Classify an error thrown while creating / rendering a canvas. */
export function faultOf(error: unknown, kind?: CanvasFault['kind']): CanvasFault {
  const message = shortError(error);
  return { kind: kind ?? (isWebGLCreationError(message) ? 'webgl' : 'render'), message };
}

export function canvasReducer(s: CanvasState, e: CanvasEvent): CanvasState {
  switch (e.type) {
    case 'lost':
      if (s.status === 'failed') return s;
      if (s.losses + 1 >= MAX_LOSSES) return { ...s, status: 'failed', losses: s.losses + 1, fault: { kind: 'context-lost', message: 'The graphics context was lost repeatedly.' } };
      return { ...s, status: 'lost', losses: s.losses + 1 };
    case 'restored':
      return s.status === 'lost' ? { ...s, status: 'ok' } : s;
    case 'restore-timeout':
      return s.status === 'lost' ? { ...s, status: 'failed', fault: { kind: 'context-lost', message: 'The graphics context was lost and did not come back.' } } : s;
    case 'error':
      if (s.status === 'failed') return s;
      return { ...s, status: 'failed', fault: faultOf(e.error, e.kind) };
    case 'retry':
      return { status: 'ok', fault: null, attempt: s.attempt + 1, losses: 0 };
  }
}
