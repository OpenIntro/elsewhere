/**
 * Brief JP (cycle 07): the jump's input logic (player/input.ts, player/interaction.ts, player/jumpState.ts).
 *  - double-tap windows: the second tap starts within 300 ms of the first ending and within 40 px;
 *  - what never counts: taps on an interactable or a player, build mode, mouse clicks, two pointers on
 *    the canvas (a pinch / twist is never a tap) — but the joystick (its own element) plus a canvas
 *    double-tap jumps;
 *  - keys: Space while typing does nothing; Space seated stands up, standing jumps (not while
 *    building, not with jumping off); E interacts; G waves.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DOUBLE_TAP_MS, DOUBLE_TAP_PX, DoubleTapDetector, installInput, installPointer, keyAction, onAction, routeWorldTap, type TapTiming, type WorldTap } from '../src/player/input.js';
import { contextualAction } from '../src/player/interaction.js';
import { requestJump, setJumpEnabled, takeJumpRequest } from '../src/player/jumpState.js';
import { useUiStore } from '../src/state/uiStore.js';

const tap = (x: number, y: number, downAt: number, upAt = downAt + 80): WorldTap => ({ x, y, downAt, upAt });

describe('double-tap windows', () => {
  it('300 ms / 40 px: yes; 350 ms: no; 60 px: no', () => {
    expect(DOUBLE_TAP_MS).toBe(300);
    expect(DOUBLE_TAP_PX).toBe(40);
    const d = new DoubleTapDetector();
    expect(d.tap(tap(100, 100, 1000, 1080))).toBe(false);
    expect(d.tap(tap(140, 100, 1380))).toBe(true); // starts 300 ms after the first ended, 40 px away
    const late = new DoubleTapDetector();
    late.tap(tap(100, 100, 1000, 1080));
    expect(late.tap(tap(100, 100, 1430))).toBe(false); // 350 ms
    const far = new DoubleTapDetector();
    far.tap(tap(100, 100, 1000, 1080));
    expect(far.tap(tap(160, 100, 1200))).toBe(false); // 60 px
  });

  it('a pair is used up: a third quick tap starts a new pair (it walks)', () => {
    const d = new DoubleTapDetector();
    expect(d.tap(tap(100, 100, 1000, 1080))).toBe(false);
    expect(d.tap(tap(100, 100, 1200, 1280))).toBe(true);
    expect(d.tap(tap(100, 100, 1400, 1480))).toBe(false);
    expect(d.tap(tap(100, 100, 1600, 1680))).toBe(true);
  });
});

describe('what counts toward a double-tap (routeWorldTap)', () => {
  const route = (d: DoubleTapDetector, o: Partial<Parameters<typeof routeWorldTap>[0]>, t: WorldTap) => routeWorldTap({ building: false, pick: null, pointerType: 'touch', jump: true, ...o }, t, d);

  it('two world taps: the first walks at once, the second jumps', () => {
    const d = new DoubleTapDetector();
    expect(route(d, {}, tap(200, 300, 1000))).toBe('walk');
    expect(route(d, {}, tap(205, 302, 1200))).toBe('jump');
    expect(route(d, {}, tap(205, 302, 2000))).toBe('walk');
  });

  it('a tap on an interactable or a player is never part of one (it interacts / opens the card, as before)', () => {
    for (const pick of ['interactable', 'player'] as const) {
      const d = new DoubleTapDetector();
      expect(route(d, { pick }, tap(200, 300, 1000))).toBe(pick);
      expect(route(d, {}, tap(200, 300, 1200))).toBe('walk'); // the bench tap did not count as a first tap
      const e = new DoubleTapDetector();
      expect(route(e, {}, tap(200, 300, 1000))).toBe('walk');
      expect(route(e, { pick }, tap(200, 300, 1200))).toBe(pick); // a second tap on it still sits / opens
      expect(route(e, {}, tap(200, 300, 1400))).toBe('walk');
    }
  });

  it('build mode: never (taps aim the ghost); mouse clicks: never; jumping off: never', () => {
    const d = new DoubleTapDetector();
    expect(route(d, { building: true }, tap(200, 300, 1000))).toBe('build');
    expect(route(d, { building: true }, tap(200, 300, 1200))).toBe('build');
    const m = new DoubleTapDetector();
    expect(route(m, { pointerType: 'mouse' }, tap(200, 300, 1000))).toBe('walk');
    expect(route(m, { pointerType: 'mouse' }, tap(200, 300, 1200))).toBe('walk');
    const off = new DoubleTapDetector();
    expect(route(off, { jump: false }, tap(200, 300, 1000))).toBe('walk');
    expect(route(off, { jump: false }, tap(200, 300, 1200))).toBe('walk');
  });
});

// --- installPointer with a stand-in canvas: real pointer handlers, synthetic events -------------------
interface FakeEl extends EventTarget {
  style: { touchAction?: string };
  setPointerCapture(id: number): void;
  releasePointerCapture(id: number): void;
}
function fakeEl(): FakeEl {
  return Object.assign(new EventTarget(), { style: {}, setPointerCapture() {}, releasePointerCapture() {} }) as FakeEl;
}
function pointer(el: EventTarget, type: string, id: number, x: number, y: number, t: number): void {
  const e = new Event(type);
  Object.assign(e, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, button: 0 });
  Object.defineProperty(e, 'timeStamp', { value: t });
  el.dispatchEvent(e);
}
const g = globalThis as unknown as Record<string, unknown>;
let saved: Record<string, unknown> = {};
beforeEach(() => {
  saved = { requestAnimationFrame: g.requestAnimationFrame, cancelAnimationFrame: g.cancelAnimationFrame, window: g.window, document: g.document };
  g.requestAnimationFrame = () => 0;
  g.cancelAnimationFrame = () => undefined;
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) g[k] = v;
});

describe('installPointer: the taps a double-tap is made of', () => {
  function canvas() {
    const el = fakeEl();
    const taps: { x: number; y: number; timing?: TapTiming }[] = [];
    const off = installPointer(el as unknown as HTMLElement, { tap: (x, y, _type, timing) => taps.push({ x, y, ...(timing ? { timing } : {}) }), pan: () => undefined });
    return { el, taps, off };
  }
  /** A base time a little in the past (event times must not be in the future, see pointerEventTime). */
  const now = () => {
    while (performance.now() < 1100) {
      /* a fresh worker: wait until there is a past to put the events in */
    }
    return performance.now();
  };

  it('two quick taps on the canvas reach the tap handler with their down / up times (a double-tap)', () => {
    const { el, taps, off } = canvas();
    const t0 = now() - 1000;
    pointer(el, 'pointerdown', 1, 200, 300, t0);
    pointer(el, 'pointerup', 1, 200, 300, t0 + 80);
    pointer(el, 'pointerdown', 2, 204, 301, t0 + 250);
    pointer(el, 'pointerup', 2, 204, 301, t0 + 320);
    off();
    expect(taps.length).toBe(2);
    const d = new DoubleTapDetector();
    expect(d.tap({ x: taps[0]!.x, y: taps[0]!.y, ...taps[0]!.timing! })).toBe(false);
    expect(d.tap({ x: taps[1]!.x, y: taps[1]!.y, ...taps[1]!.timing! })).toBe(true);
    expect(taps[1]!.timing).toEqual({ downAt: t0 + 250, upAt: t0 + 320 });
  });

  it('two pointers on the canvas (pinch / twist) are never taps', () => {
    const { el, taps, off } = canvas();
    const t0 = now() - 1000;
    for (const k of [0, 300]) {
      pointer(el, 'pointerdown', 1 + k, 200, 300, t0 + k);
      pointer(el, 'pointerdown', 2 + k, 260, 300, t0 + k + 10);
      pointer(el, 'pointerup', 1 + k, 200, 300, t0 + k + 60);
      pointer(el, 'pointerup', 2 + k, 260, 300, t0 + k + 70);
    }
    off();
    expect(taps.length).toBe(0);
  });

  it('a thumb on the joystick (its own element) plus a canvas double-tap: both taps count', () => {
    const { el, taps, off } = canvas();
    const joystick = fakeEl();
    const t0 = now() - 1000;
    pointer(joystick, 'pointerdown', 9, 60, 700, t0 - 200); // held throughout, on another element
    pointer(el, 'pointerdown', 1, 300, 300, t0);
    pointer(el, 'pointerup', 1, 300, 300, t0 + 80);
    pointer(el, 'pointerdown', 2, 302, 300, t0 + 200);
    pointer(el, 'pointerup', 2, 302, 300, t0 + 260);
    off();
    expect(taps.length).toBe(2);
    const d = new DoubleTapDetector();
    expect(d.tap({ x: taps[0]!.x, y: taps[0]!.y, ...taps[0]!.timing! })).toBe(false);
    expect(d.tap({ x: taps[1]!.x, y: taps[1]!.y, ...taps[1]!.timing! })).toBe(true);
  });

  it('a drag is never a tap (pan, as before)', () => {
    const { el, taps, off } = canvas();
    const t0 = now() - 1000;
    pointer(el, 'pointerdown', 1, 200, 300, t0);
    pointer(el, 'pointermove', 1, 230, 300, t0 + 30);
    pointer(el, 'pointerup', 1, 230, 300, t0 + 60);
    off();
    expect(taps.length).toBe(0);
  });
});

describe('keys: Space, E, G', () => {
  function keyboard() {
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), { activeElement: null, visibilityState: 'visible' });
    g.window = win;
    g.document = doc;
    const fired: string[] = [];
    const offs = (['interact', 'contextual', 'wave', 'chat', 'escape'] as const).map((a) => onAction(a, () => fired.push(a)));
    const off = installInput();
    const press = (code: string) => {
      const e = new Event('keydown', { cancelable: true });
      Object.assign(e, { code, repeat: false, ctrlKey: false, metaKey: false, altKey: false });
      win.dispatchEvent(e);
      const u = new Event('keyup');
      Object.assign(u, { code });
      win.dispatchEvent(u);
    };
    return {
      fired,
      press,
      done() {
        off();
        for (const o of offs) o();
      },
    };
  }

  it('the key map: E interacts, Space is contextual (stand up › jump), G waves', () => {
    expect(keyAction('KeyE')).toBe('interact');
    expect(keyAction('Space')).toBe('contextual');
    expect(keyAction('KeyG')).toBe('wave');
    const k = keyboard();
    try {
      k.press('KeyE');
      k.press('Space');
      k.press('KeyG');
      expect(k.fired).toEqual(['interact', 'contextual', 'wave']);
    } finally {
      k.done();
    }
  });

  it('nothing fires while typing (chat, signs, letters)', () => {
    const k = keyboard();
    useUiStore.setState({ textInputFocused: true });
    try {
      k.press('Space');
      k.press('KeyG');
      k.press('KeyE');
      expect(k.fired).toEqual([]);
    } finally {
      useUiStore.setState({ textInputFocused: false });
      k.done();
    }
  });

  it('Space: seated stands up (never jumps out of a seat); standing jumps; not while building or with jumping off', () => {
    expect(contextualAction({ seated: true, building: false, jump: true })).toBe('stand');
    expect(contextualAction({ seated: true, building: true, jump: false })).toBe('stand');
    expect(contextualAction({ seated: false, building: false, jump: true })).toBe('jump');
    expect(contextualAction({ seated: false, building: true, jump: true })).toBe('none');
    expect(contextualAction({ seated: false, building: false, jump: false })).toBe('none');
  });

  it('a jump request is taken once, goes stale, and is ignored with jumping off (welcome.jump false)', () => {
    expect(requestJump(0.5, 1000)).toBe(true);
    expect(takeJumpRequest(1100)).toEqual({ yaw: 0.5 });
    expect(takeJumpRequest(1100)).toBeNull();
    requestJump(null, 1000);
    expect(takeJumpRequest(2000)).toBeNull(); // stale
    setJumpEnabled(false);
    try {
      expect(requestJump(0, 1000)).toBe(false);
      expect(takeJumpRequest(1001)).toBeNull();
    } finally {
      setJumpEnabled(true);
    }
  });
});
