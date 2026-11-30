/**
 * <SafeCanvas>: a react-three-fiber <Canvas> that can never take the page down with it.
 *
 * Without it, a WebGL context that cannot be created (three throws "Error creating WebGL context"),
 * or any error thrown while rendering the scene, is rethrown by <Canvas> into React; with no error
 * boundary above, React unmounts the WHOLE app and the page goes blank (the phone report). Here:
 *
 *  - an error boundary around the canvas catches creation and render errors and shows `fallback`;
 *  - `webglcontextlost` shows a small "restoring" note and asks the context back (WEBGL_lose_context
 *    restoreContext, for losses the page itself caused; the browser restores real GPU resets itself);
 *    if it is not back within RESTORE_TIMEOUT_MS, the fallback shows;
 *  - shader compile / link failures are recorded (and logged) with the driver's own message;
 *  - "Try again" in the fallback remounts the canvas: a new WebGL context.
 *
 * Every fault is recorded in the client error report (game/clientErrors.ts).
 */
import { Component, useCallback, useEffect, useReducer, useRef, type ErrorInfo, type ReactNode } from 'react';
import { Canvas, type CanvasProps, type RootState } from '@react-three/fiber';
import { CANVAS_INITIAL, RESTORE_TIMEOUT_MS, canvasReducer, type CanvasFault } from './canvasFault.js';
import { reportClientError } from './clientErrors.js';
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
  try {
    const p = ctx.getProgramInfoLog(program)?.trim();
    const v = ctx.getShaderParameter(vs, ctx.COMPILE_STATUS) ? '' : ctx.getShaderInfoLog(vs)?.trim();
    const f = ctx.getShaderParameter(fs, ctx.COMPILE_STATUS) ? '' : ctx.getShaderInfoLog(fs)?.trim();
    if (v) parts.push(`vertex: ${v}`);
    if (f) parts.push(`fragment: ${f}`);
    if (p && !parts.length) parts.push(`link: ${p}`);
  } catch {
    /* context gone */
  }
  return `Shader error (${parts.join(' | ') || 'no info log'})`;
}

export interface SafeCanvasProps extends CanvasProps {
  /** Where this canvas is, for the error report ('world', 'preview'). */
  where: string;
  /** What to show instead of the canvas once it has failed. `retry` remounts it. */
  renderFault(fault: CanvasFault, retry: () => void): ReactNode;
  /** Treat a shader compile / link failure as a fault (show the fallback). Default: record only. */
  faultOnShaderError?: boolean;
}

export function SafeCanvas({ where, renderFault, faultOnShaderError = false, onCreated, children, ...props }: SafeCanvasProps) {
  const [state, dispatch] = useReducer(canvasReducer, CANVAS_INITIAL);
  const detach = useRef<(() => void) | null>(null);

  const fail = useCallback(
    (error: unknown, kind?: CanvasFault['kind']) => {
      dispatch({ type: 'error', error, kind });
      reportClientError(kind ?? 'render', error, where);
    },
    [where],
  );

  // Lost → wait for the restore, else fall back.
  useEffect(() => {
    if (state.status !== 'lost') return;
    const t = setTimeout(() => {
      dispatch({ type: 'restore-timeout' });
      reportClientError('context-lost', 'The graphics context was lost and did not come back.', where);
    }, RESTORE_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [state.status, where]);

  useEffect(() => () => detach.current?.(), []);

  const created = useCallback(
    (root: RootState) => {
      detach.current?.();
      const gl = root.gl;
      const canvas = gl.domElement;
      const ctx = gl.getContext();
      const loseExt = ctx.getExtension('WEBGL_lose_context');
      let restoreTimer: ReturnType<typeof setTimeout> | null = null;
      const onLost = (ev: Event) => {
        ev.preventDefault(); // allow the restore (three does this too)
        dispatch({ type: 'lost' });
        reportClientError('context-lost', 'The graphics context was lost.', where);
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
      };
      canvas.addEventListener('webglcontextlost', onLost);
      canvas.addEventListener('webglcontextrestored', onRestored);
      gl.debug.onShaderError = (c, program, vs, fs) => {
        const text = shaderErrorText(c, program, vs, fs);
        console.error(`[${where}] ${text}`);
        if (faultOnShaderError) fail(text, 'shader');
        else reportClientError('shader', text, where);
      };
      detach.current = () => {
        if (restoreTimer) clearTimeout(restoreTimer);
        canvas.removeEventListener('webglcontextlost', onLost);
        canvas.removeEventListener('webglcontextrestored', onRestored);
      };
      onCreated?.(root);
    },
    [where, onCreated, fail, faultOnShaderError],
  );

  const retry = useCallback(() => {
    detach.current?.();
    detach.current = null;
    dispatch({ type: 'retry' });
  }, []);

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

