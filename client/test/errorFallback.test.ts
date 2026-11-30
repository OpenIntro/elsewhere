/**
 * No blank page (phone report: "the screen just goes blank" after "Enter as a guest"):
 * the client error report, the guarded-canvas state machine, the root / canvas error boundaries,
 * the error screen, the flat avatar preview and the phone single-context rule.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE, randomAppearance } from '@elsewhere/shared';
import {
  errorTitle,
  installClientErrorReporting,
  isBenignError,
  isWebGLCreationError,
  lastClientError,
  reportClientError,
  shortError,
  useClientErrors,
} from '../src/game/clientErrors.js';
import { CANVAS_INITIAL, MAX_LOSSES, canvasReducer, faultOf, type CanvasState } from '../src/game/canvasFault.js';
import { phoneLike } from '../src/game/device.js';
import { CanvasBoundary } from '../src/game/SafeCanvas.js';
import { ErrorScreen, RootErrorBoundary } from '../src/ui/ErrorScreen.js';
import { FlatPreview, flatColors } from '../src/characters/FlatPreview.js';
import { worldDeferred } from '../src/App.js';

afterEach(() => useClientErrors.getState().clear());

describe('client error report', () => {
  it('shortError: one trimmed line for errors, strings, objects and nothing', () => {
    expect(shortError(new Error('THREE.WebGLRenderer: Error creating WebGL context.'))).toBe('THREE.WebGLRenderer: Error creating WebGL context.');
    expect(shortError(new TypeError('x is not a function'))).toBe('TypeError: x is not a function');
    expect(shortError('  two\n  lines ')).toBe('two lines');
    expect(shortError({ message: 'from an object' })).toBe('from an object');
    expect(shortError(undefined)).toBe('Unknown error');
    expect(shortError({ a: 1 })).toBe('{"a":1}');
    const long = shortError(new Error('x'.repeat(500)));
    expect(long.length).toBe(180);
    expect(long.endsWith('…')).toBe(true);
  });

  it('classifies WebGL creation failures, benign noise and titles', () => {
    expect(isWebGLCreationError('THREE.WebGLRenderer: Error creating WebGL context.')).toBe(true);
    expect(isWebGLCreationError('TypeError: x is undefined')).toBe(false);
    expect(isBenignError('ResizeObserver loop completed with undelivered notifications.')).toBe(true);
    expect(isBenignError('NotAllowedError: play() failed because the user didn’t interact')).toBe(true);
    expect(isBenignError('TypeError: boom')).toBe(false);
    expect(errorTitle('render', 'THREE.WebGLRenderer: Error creating WebGL context.')).toMatch(/couldn’t start the 3D view/);
    expect(errorTitle('context-lost')).toMatch(/stopped/);
    expect(errorTitle('shader')).toMatch(/draw/);
    expect(errorTitle('uncaught', 'TypeError: boom')).toBe('Something went wrong');
  });

  it('records errors (deduplicated, newest last), ignores benign uncaught noise, dismiss clears the chip only', () => {
    reportClientError('render', new Error('a'), 'preview');
    reportClientError('render', new Error('a'), 'preview');
    expect(reportClientError('uncaught', 'ResizeObserver loop limit exceeded')).toBeNull();
    reportClientError('rejection', new Error('b'));
    const s = useClientErrors.getState();
    expect(s.errors.map((e) => e.message)).toEqual(['a', 'b']);
    expect(s.unseen?.message).toBe('b');
    expect(lastClientError()?.kind).toBe('rejection');
    s.dismiss();
    expect(useClientErrors.getState().unseen).toBeNull();
    expect(useClientErrors.getState().errors).toHaveLength(2);
  });

  it('uncaught errors and unhandled rejections on the window are recorded', () => {
    const target = new EventTarget() as unknown as Window;
    const off = installClientErrorReporting(target);
    const err = Object.assign(new Event('error'), { error: new Error('uncaught boom'), message: 'uncaught boom' });
    target.dispatchEvent(err);
    const rej = Object.assign(new Event('unhandledrejection'), { reason: new Error('rejected boom') });
    target.dispatchEvent(rej);
    off();
    expect(useClientErrors.getState().errors.map((e) => `${e.kind}:${e.message}`)).toEqual(['uncaught:uncaught boom', 'rejection:rejected boom']);
  });
});

describe('guarded canvas state machine', () => {
  const run = (...events: Parameters<typeof canvasReducer>[1][]): CanvasState => events.reduce(canvasReducer, CANVAS_INITIAL);

  it('a WebGL creation failure is a "webgl" fault; any other throw a "render" fault', () => {
    expect(run({ type: 'error', error: new Error('THREE.WebGLRenderer: Error creating WebGL context.') }).fault).toEqual({ kind: 'webgl', message: 'THREE.WebGLRenderer: Error creating WebGL context.' });
    expect(run({ type: 'error', error: new TypeError('nope') }).fault?.kind).toBe('render');
    expect(faultOf('Shader error (fragment: bad)', 'shader').kind).toBe('shader');
  });

  it('a lost context that comes back is fine; one that does not falls back', () => {
    expect(run({ type: 'lost' }).status).toBe('lost');
    expect(run({ type: 'lost' }, { type: 'restored' }).status).toBe('ok');
    const s = run({ type: 'lost' }, { type: 'restore-timeout' });
    expect(s.status).toBe('failed');
    expect(s.fault?.kind).toBe('context-lost');
    // a late restore does not undo the fallback (the player chooses Try again)
    expect(canvasReducer(s, { type: 'restored' }).status).toBe('failed');
  });

  it('repeated losses give up; retry remounts with a fresh attempt and a clean slate', () => {
    let s = CANVAS_INITIAL;
    for (let i = 0; i < MAX_LOSSES; i++) s = canvasReducer(canvasReducer(s, { type: 'lost' }), { type: 'restored' });
    expect(s.status).toBe('failed');
    const r = canvasReducer(s, { type: 'retry' });
    expect(r).toEqual({ status: 'ok', fault: null, attempt: 1, losses: 0 });
    // a timeout that fires after a retry is ignored
    expect(canvasReducer(r, { type: 'restore-timeout' })).toBe(r);
  });
});

describe('error boundaries', () => {
  it('CanvasBoundary: catches, reports through onError, renders nothing in place of the canvas', () => {
    const seen: unknown[] = [];
    const b = new CanvasBoundary({ onError: (e) => seen.push(e), children: 'canvas' });
    expect(b.render()).toBe('canvas');
    Object.assign(b.state, CanvasBoundary.getDerivedStateFromError());
    b.componentDidCatch(new Error('Error creating WebGL context.'), { componentStack: '' });
    expect(b.render()).toBeNull();
    expect(seen).toHaveLength(1);
  });

  it('RootErrorBoundary: a render error becomes the error screen with the message and Try again', () => {
    const b = new RootErrorBoundary({ children: 'app' });
    expect(b.render()).toBe('app');
    b.state = RootErrorBoundary.getDerivedStateFromError(new TypeError('Cannot read properties of null'));
    const html = renderToStaticMarkup(b.render() as never);
    expect(html).toContain('data-testid="error-screen"');
    expect(html).toContain('TypeError: Cannot read properties of null');
    expect(html).toContain('Try again');
  });

  it('ErrorScreen: WebGL failure title, the short message, Try again and the secondary action', () => {
    const html = renderToStaticMarkup(
      createElement(ErrorScreen, { kind: 'webgl', message: 'THREE.WebGLRenderer: Error creating WebGL context.', onRetry: () => undefined, secondary: { label: 'Continue without 3D', onClick: () => undefined } }),
    );
    expect(html).toContain('couldn’t start the 3D view');
    expect(html).toContain('Error creating WebGL context.');
    expect(html).toContain('data-testid="error-retry"');
    expect(html).toContain('Continue without 3D');
  });
});

describe('avatar maker without WebGL', () => {
  it('flatColors: catalog colours of the appearance, shape proportions, bald styles', () => {
    const c = flatColors(DEFAULT_APPEARANCE);
    expect(c.skin).toMatch(/^#[0-9a-f]{6}$/i);
    expect(c.width).toBeGreaterThan(1); // round
    expect(flatColors({ ...DEFAULT_APPEARANCE, body: 'tall' }).height).toBeGreaterThan(1);
    expect(flatColors({ ...DEFAULT_APPEARANCE, hairStyle: 'none' }).bald).toBe(true);
    for (let i = 0; i < 20; i++) {
      const r = flatColors(randomAppearance());
      for (const k of ['skin', 'hair', 'shirt', 'pants', 'shoes'] as const) expect(r[k]).toMatch(/^#[0-9a-f]{3,8}$/i);
    }
  });

  it('FlatPreview renders the figure, the reason and "Try 3D again"', () => {
    const html = renderToStaticMarkup(createElement(FlatPreview, { appearance: DEFAULT_APPEARANCE, reason: 'THREE.WebGLRenderer: Error creating WebGL context.', onRetry: () => undefined }));
    expect(html).toContain('data-testid="flat-preview"');
    expect(html).toContain('<svg');
    expect(html).toContain(flatColors(DEFAULT_APPEARANCE).shirt);
    expect(html).toContain('Error creating WebGL context.');
    expect(html).toContain('Try 3D again');
  });
});

describe('phones: one live WebGL context during onboarding', () => {
  it('phoneLike: touch-first with a short side ≤ 600 px', () => {
    expect(phoneLike({ coarse: true, width: 412, height: 915 })).toBe(true); // Pixel 10 Pro XL class, portrait
    expect(phoneLike({ coarse: true, width: 915, height: 412 })).toBe(true);
    expect(phoneLike({ coarse: true, width: 820, height: 1180 })).toBe(false); // tablet
    expect(phoneLike({ coarse: false, width: 412, height: 915 })).toBe(false); // narrow desktop window
  });

  it('the world canvas waits for onboarding to finish on a phone only', () => {
    expect(worldDeferred('onboarding', true)).toBe(true);
    expect(worldDeferred('playing', true)).toBe(false);
    expect(worldDeferred('loading', true)).toBe(false);
    expect(worldDeferred('onboarding', false)).toBe(false);
  });
});
