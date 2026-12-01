/**
 * <SafeCanvas>: a react-three-fiber <Canvas> that can never take the page down with it.
 *
 * Without it, a WebGL context that cannot be created (three throws "Error creating WebGL context"),
 * or any error thrown while rendering the scene, is rethrown by <Canvas> into React; with no error
 * boundary above, React unmounts the WHOLE app and the page goes blank (the phone report). Here:
 *
 *  - an error boundary around the canvas catches creation and render errors and shows `fallback`;
 *  - `webglcontextlost` is preventDefault()ed (so the browser may restore the context), shows a small
 *    "restoring" note and asks the context back (WEBGL_lose_context restoreContext, for losses the
 *    page itself caused; the browser restores real GPU resets itself); if it is not back within
 *    RESTORE_TIMEOUT_MS, the fallback shows;
 *  - shader compile / link failures are recorded (and logged) with the driver's own message, and
 *    whether the context was already lost (a lost context reports "no info log");
 *  - "Try again" in the fallback remounts the canvas: a new WebGL context, but never sooner than
 *    MIN_RECREATE_MS after the last loss / failure (Chrome may refuse contexts created in a hurry);
 *  - graphics diagnostics (game/gfxDiagnostics.ts) are kept per canvas for the error screen;
 *  - every renderer is registered (game/contextRegistry.ts) so the world canvas on a phone can wait
 *    for earlier contexts to be released.
 *
 * Every fault is recorded in the client error report (game/clientErrors.ts), with the diagnostics.
 */
import { Component, useCallback, useEffect, useReducer, useRef, type ErrorInfo, type ReactNode } from 'react';
import { Canvas, type CanvasProps, type RootState } from '@react-three/fiber';
import { CANVAS_INITIAL, RESTORE_TIMEOUT_MS, canvasReducer, faultOf, type CanvasFault } from './canvasFault.js';
import { reportClientError } from './clientErrors.js';
import { registerContext } from './contextRegistry.js';
import { diagnosticLines, diagnosticsOf, hookCreationErrors, readContextFacts, recentCreationStatus, useGfxDiagnostics } from './gfxDiagnostics.js';
import { MIN_RECREATE_MS } from './gfxTier.js';
import '../ui/errors.css';

interface BoundaryProps {
  onError(error: unknown): void;
  children: ReactNode;
}

/** Catches anything thrown by the canvas subtree (creation, scene components, R3F rethrows). */
export class CanvasBoundary extends Component<BoundaryProps, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override componentDidCatch(error: unknown, _info: ErrorInfo): void {
    this.props.onError(error);
  }
  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

/** The message three passes to onShaderError, reduced to the driver's info logs. */
export function shaderErrorText(ctx: WebGL2RenderingContext | WebGLRenderingContext, program: WebGLProgram, vs: WebGLShader, fs: WebGLShader): string {
  const parts: string[] = [];
  let lost = false;
  try {
    lost = ctx.isContextLost();
    const p = ctx.getProgramInfoLog(program)?.trim();
    const v = ctx.getShaderParameter(vs, ctx.COMPILE_STATUS) ? '' : ctx.getShaderInfoLog(vs)?.trim();
    const f = ctx.getShaderParameter(fs, ctx.COMPILE_STATUS) ? '' : ctx.getShaderInfoLog(fs)?.trim();
    if (v) parts.push(`vertex: ${v}`);
    if (f) parts.push(`fragment: ${f}`);
    if (p && !parts.length) parts.push(`link: ${p}`);
  } catch {
    /* context gone */
  }
  return `Shader error (${parts.join(' | ') || (lost ? 'no info log: context lost' : 'no info log')})`;
}

/** What happened to the canvas, for the owner of the canvas (the world's graphics tier). */
export type CanvasEventInfo =
  | { type: 'created' }
  | { type: 'lost' }
  | { type: 'restored' }
  | { type: 'shader'; text: string }
  | { type: 'fault'; fault: CanvasFault };

export interface SafeCanvasProps extends CanvasProps {
  /** Where this canvas is, for the error report ('world', 'preview'). */
  where: string;
  /** What to show instead of the canvas once it has failed. `retry` remounts it (after the cooldown). */
  renderFault(fault: CanvasFault, retry: () => void): ReactNode;
  /** Treat a shader compile / link failure as a fault (show the fallback). Default: record only. */
  faultOnShaderError?: boolean;
  /** Called on every canvas event (created, lost, restored, shader error, fault). */
  onCanvasEvent?(e: CanvasEventInfo): void;
  /** Called just before "Try again" remounts the canvas (the owner may change props for the new mount). */
  onBeforeRetry?(): void;
}

const now = () => performance.now();

export function SafeCanvas({ where, renderFault, faultOnShaderError = false, onCanvasEvent, onBeforeRetry, onCreated, children, ...props }: SafeCanvasProps) {
  const [state, dispatch] = useReducer(canvasReducer, CANVAS_INITIAL);
  const detach = useRef<(() => void) | null>(null);
  const unregister = useRef<(() => void) | null>(null);
  /** When the context was last lost / the canvas last failed (for the recreate cooldown). */
  const troubleAt = useRef(Number.NEGATIVE_INFINITY);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const eventRef = useRef(onCanvasEvent);
  eventRef.current = onCanvasEvent;
  const failedRef = useRef(false);
  failedRef.current = state.status === 'failed';

  useEffect(() => hookCreationErrors(), []);

  const fail = useCallback(
    (error: unknown, kind?: CanvasFault['kind']) => {
      if (failedRef.current) return;
      failedRef.current = true;
      troubleAt.current = now();
      const fault = faultOf(error, kind);
      if (fault.kind === 'webgl') useGfxDiagnostics.getState().patch(where, { webgl: null, creationStatus: recentCreationStatus() ?? '' });
      dispatch({ type: 'error', error, kind });
      reportClientError(fault.kind, error, where, diagnosticLines(diagnosticsOf(where)));
      eventRef.current?.({ type: 'fault', fault });
    },
    [where],
  );

  // Lost → wait for the restore, else fall back.
  useEffect(() => {
    if (state.status !== 'lost') return;
    const t = setTimeout(() => {
      troubleAt.current = now();
      dispatch({ type: 'restore-timeout' });
      const message = 'The graphics context was lost and did not come back.';
      reportClientError('context-lost', message, where, diagnosticLines(diagnosticsOf(where)));
      eventRef.current?.({ type: 'fault', fault: { kind: 'context-lost', message } });
    }, RESTORE_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [state.status, where]);

  // Lost repeatedly (the reducer fails the canvas on its own): tell the owner too.
  const reported = useRef<CanvasFault | null>(null);
  useEffect(() => {
    if (state.status === 'failed' && state.fault && state.fault !== reported.current && state.fault.message === 'The graphics context was lost repeatedly.') {
      reported.current = state.fault;
      troubleAt.current = now();
      eventRef.current?.({ type: 'fault', fault: state.fault });
    }
  }, [state.status, state.fault]);

  useEffect(
    () => () => {
      detach.current?.();
      unregister.current?.();
      if (retryTimer.current) clearTimeout(retryTimer.current);
    },
    [],
  );

  const created = useCallback(
    (root: RootState) => {
      detach.current?.();
      unregister.current?.();
      const gl = root.gl;
      const canvas = gl.domElement;
      const ctx = gl.getContext();
      unregister.current = registerContext(where, gl);
      const diag = useGfxDiagnostics.getState();
      diag.patch(where, { ...readContextFacts(ctx), canvas: { width: canvas.width, height: canvas.height }, antialias: !!ctx.getContextAttributes()?.antialias, shaderErrors: 0, lostBeforeShader: null, lostStatus: null, creationStatus: null });
      const loseExt = ctx.getExtension('WEBGL_lose_context');
      let restoreTimer: ReturnType<typeof setTimeout> | null = null;
      let lostEventSeen = false;
      const onLost = (ev: Event) => {
        ev.preventDefault(); // allow the restore (three does this too)
        lostEventSeen = true;
        troubleAt.current = now();
        useGfxDiagnostics.getState().patch(where, { lostStatus: String((ev as WebGLContextEvent).statusMessage ?? '') });
        dispatch({ type: 'lost' });
        reportClientError('context-lost', 'The graphics context was lost.', where);
        eventRef.current?.({ type: 'lost' });
        // A loss the page caused (or a driver that waits to be asked) only comes back on request.
        restoreTimer = setTimeout(() => {
          try {
            if (ctx.isContextLost()) loseExt?.restoreContext();
          } catch {
            /* the browser restores it itself (or never) */
          }
        }, 600);
      };
      const onRestored = () => {
        if (restoreTimer) clearTimeout(restoreTimer);
        dispatch({ type: 'restored' });
        eventRef.current?.({ type: 'restored' });
      };
      canvas.addEventListener('webglcontextlost', onLost);
      canvas.addEventListener('webglcontextrestored', onRestored);
      gl.debug.onShaderError = (c, program, vs, fs) => {
        const text = shaderErrorText(c, program, vs, fs);
        let lostNow = false;
        try {
          lostNow = c.isContextLost();
        } catch {
          /* gone */
        }
        const d = diagnosticsOf(where);
        useGfxDiagnostics.getState().patch(where, { shaderErrors: d.shaderErrors + 1, lostBeforeShader: d.lostBeforeShader ?? { event: lostEventSeen, lostNow } });
        console.error(`[${where}] ${text}`);
        eventRef.current?.({ type: 'shader', text });
        if (faultOnShaderError) fail(text, 'shader');
        else reportClientError('shader', text, where);
      };
      detach.current = () => {
        if (restoreTimer) clearTimeout(restoreTimer);
        canvas.removeEventListener('webglcontextlost', onLost);
        canvas.removeEventListener('webglcontextrestored', onRestored);
      };
      eventRef.current?.({ type: 'created' });
      onCreated?.(root);
    },
    [where, onCreated, fail, faultOnShaderError],
  );

  // The failed canvas is gone (unmounted): stop listening, and let the registry see it released.
  useEffect(() => {
    if (state.status !== 'failed') return;
    detach.current?.();
    detach.current = null;
    unregister.current?.();
    unregister.current = null;
  }, [state.status]);

  const retry = useCallback(() => {
    if (retryTimer.current) return; // already scheduled
    const wait = Math.max(0, troubleAt.current + MIN_RECREATE_MS - now());
    const go = () => {
      retryTimer.current = null;
      detach.current?.();
      detach.current = null;
      onBeforeRetry?.();
      dispatch({ type: 'retry' });
    };
    if (wait <= 0) go();
    else retryTimer.current = setTimeout(go, wait);
  }, [onBeforeRetry]);

  if (state.status === 'failed' && state.fault) return <>{renderFault(state.fault, retry)}</>;
  return (
    <>
      <CanvasBoundary key={state.attempt} onError={(e) => fail(e)}>
        <Canvas {...props} onCreated={created}>
          {children}
        </Canvas>
      </CanvasBoundary>
      {state.status === 'lost' ? (
        <div className="canvas-restoring" role="status" data-testid={`${where}-restoring`}>
          Graphics paused — restoring…
        </div>
      ) : null}
    </>
  );
}
