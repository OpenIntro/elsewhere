/**
 * Touch controls (DOM, rendered next to the Canvas by game/GameCanvas):
 *  - Virtual joystick (bottom-left): analog walk, near-full deflection runs.
 *  - Contextual action button (bottom-right, near the thumb): shown while an
 *    interaction prompt / player prompt is active, or "Stand" while seated.
 *  - Jump button (cycle 08, Brief JB): a 56 px round button in a fixed slot just above where the action
 *    button sits (whether or not it is showing; on a landscape phone 12 px left of it, clear of the camera
 *    buttons); a tap asks for a jump the way you face, as Space does
 *    (`requestJump(null)`; the server's C2S.jump rules decide). Hidden per `jumpButtonVisible`.
 * Shown per settings.controls.showTouchControls ('auto' = touch devices only).
 * Layout hooks for the UI worker (CSS custom properties on :root):
 *   --ew-touch-bottom (default 92px)  distance from the bottom edge (clear a bottom nav)
 *   --ew-touch-side   (default 22px)  distance from the side edges
 * Elements: [data-testid=joystick], [data-testid=joystick-knob], [data-testid=touch-action], [data-testid=touch-jump].
 */
import { S2C } from '@elsewhere/shared';
import { useEffect, useReducer, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { useGameStore } from '../state/gameStore.js';
import { useSettingsStore } from '../state/settingsStore.js';
import { useUiStore } from '../state/uiStore.js';
import { pressContextual, pressInteract, setTouchMove } from './input.js';
import { jumpEnabled, requestJump } from './jumpState.js';
import { useBuildStore } from '../build/store.js';
import { net } from '../net/index.js';

const BASE = 124;
const KNOB = 52;
const RANGE = (BASE - KNOB) / 2 + 6;

export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia?.('(pointer: coarse)').matches) return true;
  } catch {
    /* ignore */
  }
  return (navigator.maxTouchPoints ?? 0) > 0 || 'ontouchstart' in window;
}

export function useTouchControlsVisible(): boolean {
  const pref = useSettingsStore((s) => s.controls.showTouchControls);
  const [touch, setTouch] = useState(isTouchDevice);
  useEffect(() => {
    // A first touch on a hybrid device switches to touch mode.
    const on = (e: PointerEvent) => {
      if (e.pointerType === 'touch') setTouch(true);
    };
    window.addEventListener('pointerdown', on, { passive: true });
    return () => window.removeEventListener('pointerdown', on);
  }, []);
  return pref === 'always' || (pref === 'auto' && touch);
}

export function TouchControls() {
  const visible = useTouchControlsVisible();
  const phase = useUiStore((s) => s.phase);
  const connected = useGameStore((s) => s.sessionId !== null);
  if (!visible || phase !== 'playing' || !connected) return null;
  return (
    <>
      <Joystick />
      <ActionButton />
      <JumpButton />
    </>
  );
}

function Joystick() {
  const base = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLDivElement>(null);
  const active = useRef<number | null>(null);
  const center = useRef({ x: 0, y: 0 });

  const update = (clientX: number, clientY: number) => {
    let dx = clientX - center.current.x;
    let dy = clientY - center.current.y;
    const d = Math.hypot(dx, dy);
    if (d > RANGE) {
      dx = (dx / d) * RANGE;
      dy = (dy / d) * RANGE;
    }
    if (knob.current) knob.current.style.transform = `translate(${dx}px, ${dy}px)`;
    const mx = dx / RANGE;
    const my = -dy / RANGE;
    const m = Math.hypot(mx, my);
    // Small dead zone so resting a thumb doesn't drift.
    if (m < 0.12) setTouchMove(0, 0, true, false);
    else setTouchMove(mx, my, true, m > 0.92);
  };
  const release = () => {
    active.current = null;
    setTouchMove(0, 0, false);
    if (knob.current) knob.current.style.transform = 'translate(0px, 0px)';
    base.current?.classList.remove('ew-joy-active');
  };
  useEffect(() => release, []);

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (active.current !== null) return;
    active.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    const r = e.currentTarget.getBoundingClientRect();
    center.current = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    base.current?.classList.add('ew-joy-active');
    update(e.clientX, e.clientY);
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (active.current !== e.pointerId) return;
    e.preventDefault();
    update(e.clientX, e.clientY);
  };
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (active.current !== e.pointerId) return;
    release();
  };

  return (
    <div
      ref={base}
      data-testid="joystick"
      aria-label="Move"
      role="application"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onContextMenu={(e) => e.preventDefault()}
      style={joyBase}
    >
      <div ref={knob} data-testid="joystick-knob" style={joyKnob} />
    </div>
  );
}

/** How long after the pointer lifts its follow-up `click` may still arrive (browsers send it right after the lift). */
export const FOLLOW_UP_CLICK_MS = 600;
/** Give up waiting for a lift after this long (a lost pointerup must not leave a click trap behind). */
export const FOLLOW_UP_HOLD_MAX_MS = 10_000;

/**
 * The touch controls act on pointer DOWN (responsive: sit, use, a door at once). `preventDefault` there stops
 * the touch's compatibility mouse events but NOT its `click`, which the browser sends after the lift to whatever
 * is under the finger THEN: often UI the press itself just opened (a player card's Whisper button, a menu
 * sheet's line). One press, two actions. So when a control acts on pointer down, the same pointer's
 * follow-up click (from the down until FOLLOW_UP_CLICK_MS after its lift) is swallowed in the capture phase
 * before any page handler sees it. A click from another pointer passes.
 */
export function swallowFollowUpClick(pointerId: number, target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> = window, now: () => number = () => performance.now()): () => void {
  const opts = { capture: true } as const;
  let liftedAt: number | null = null;
  const startedAt = now();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const done = () => {
    target.removeEventListener('click', onClick, opts);
    target.removeEventListener('pointerup', onLift, opts);
    target.removeEventListener('pointercancel', onLift, opts);
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const onLift = (e: Event) => {
    if ((e as PointerEvent).pointerId !== pointerId) return;
    liftedAt = now();
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(done, FOLLOW_UP_CLICK_MS);
  };
  const onClick = (e: Event) => {
    const id = (e as PointerEvent).pointerId;
    // `click` is a PointerEvent in current browsers (with the pointer's id); older ones give none or -1.
    if (typeof id === 'number' && id >= 0 && id !== pointerId) return;
    if (liftedAt !== null && now() - liftedAt > FOLLOW_UP_CLICK_MS) return done();
    if (now() - startedAt > FOLLOW_UP_HOLD_MAX_MS) return done();
    e.preventDefault();
    e.stopImmediatePropagation();
    done();
  };
  target.addEventListener('click', onClick, opts);
  target.addEventListener('pointerup', onLift, opts);
  target.addEventListener('pointercancel', onLift, opts);
  timer = setTimeout(done, FOLLOW_UP_HOLD_MAX_MS);
  return done;
}

function ActionButton() {
  const prompt = useUiStore((s) => s.prompt);
  const playerPrompt = useUiStore((s) => s.playerPrompt);
  const panel = useUiStore((s) => s.panel);
  const menu = useUiStore((s) => s.playerMenu);
  const seated = useGameStore((s) => !!(s.sessionId && s.players[s.sessionId]?.seat));
  // No interacting while building (desktop: E is swallowed by build/input.ts); the joystick still walks.
  const building = useBuildStore((s) => s.mode !== 'off');
  if (panel || menu || building) return null;
  let label: string | null = null;
  let sub = '';
  let onPress = pressInteract;
  if (prompt) {
    label = prompt.label;
    sub = prompt.name;
  } else if (playerPrompt) {
    label = playerPrompt.label;
    sub = playerPrompt.name;
  } else if (seated) {
    label = 'Stand';
    onPress = pressContextual;
  }
  if (!label) return null;
  return (
    <button
      type="button"
      data-testid="touch-action"
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        swallowFollowUpClick(e.pointerId);
        onPress();
      }}
      onContextMenu={(e) => e.preventDefault()}
      style={actionBtn}
    >
      <span style={{ fontSize: 15, fontWeight: 600, lineHeight: 1.1 }}>{label}</span>
      {sub && <span style={{ fontSize: 11, opacity: 0.75, marginTop: 2, maxWidth: 92, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sub}</span>}
    </button>
  );
}

/** Brief JB: everything the jump button's visibility depends on. */
export interface JumpButtonInputs {
  /** `useTouchControlsVisible()`: a touch screen (setting Auto) or the setting Always. */
  touchControls: boolean;
  phase: string;
  connected: boolean;
  /** `jumpEnabled()`: the server's PLAYER_JUMP switch (welcome.jump). */
  jumpEnabled: boolean;
  building: boolean;
  seated: boolean;
  panelOpen: boolean;
  playerMenuOpen: boolean;
  /** `controls.showJumpButton` (an old stored settings object has none: reads as on). */
  showJumpButton: boolean | undefined;
}

/** Brief JB: the jump button shows only when all of these hold. */
export function jumpButtonVisible(s: JumpButtonInputs): boolean {
  return s.touchControls && s.phase === 'playing' && s.connected && s.jumpEnabled && !s.building && !s.seated && !s.panelOpen && !s.playerMenuOpen && s.showJumpButton !== false;
}

function useMedia(query: string): boolean {
  const get = () => {
    try {
      return window.matchMedia?.(query).matches ?? false;
    } catch {
      return false;
    }
  };
  const [on, setOn] = useState(get);
  useEffect(() => {
    let mq: MediaQueryList | undefined;
    try {
      mq = window.matchMedia?.(query);
    } catch {
      return;
    }
    if (!mq) return;
    const list = mq;
    const update = () => setOn(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return on;
}

function JumpButton() {
  const landscape = useMedia(LANDSCAPE_PHONE);
  const panel = useUiStore((s) => s.panel);
  const menu = useUiStore((s) => s.playerMenu);
  const seated = useGameStore((s) => !!(s.sessionId && s.players[s.sessionId]?.seat));
  const building = useBuildStore((s) => s.mode !== 'off');
  const show = useSettingsStore((s) => s.controls.showJumpButton);
  // jumpEnabled() is a plain flag that jumpState.ts sets from `welcome` (its handler is registered first,
  // at import): re-render on every welcome so a server with PLAYER_JUMP=0 hides the button.
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => net.on(S2C.welcome, () => bump()), []);
  // TouchControls only renders this while touch controls show, playing and connected.
  const visible = jumpButtonVisible({
    touchControls: true,
    phase: 'playing',
    connected: true,
    jumpEnabled: jumpEnabled(),
    building,
    seated,
    panelOpen: !!panel,
    playerMenuOpen: !!menu,
    showJumpButton: show,
  });
  if (!visible) return null;
  return (
    <button
      type="button"
      data-testid="touch-jump"
      className="ew-touch-jump"
      data-slot={landscape ? 'beside' : 'above'}
      aria-label="Jump"
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        swallowFollowUpClick(e.pointerId);
        requestJump(null);
      }}
      onContextMenu={(e) => e.preventDefault()}
      style={{ ...jumpBtn, ...(landscape ? jumpBeside : jumpAbove) }}
    >
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 19V6" />
        <path d="M6 11.5 12 5.5l6 6" />
      </svg>
    </button>
  );
}

const joyBase: CSSProperties = {
  position: 'fixed',
  left: 'calc(var(--ew-touch-side, 22px) + env(safe-area-inset-left, 0px))',
  bottom: 'calc(var(--ew-touch-bottom, 92px) + env(safe-area-inset-bottom, 0px))',
  width: BASE,
  height: BASE,
  borderRadius: '50%',
  background: 'radial-gradient(circle, rgba(42,38,34,0.28) 0%, rgba(42,38,34,0.42) 100%)',
  border: '1.5px solid rgba(239,228,207,0.35)',
  boxShadow: '0 4px 18px rgba(0,0,0,0.18)',
  touchAction: 'none',
  userSelect: 'none',
  WebkitUserSelect: 'none',
  WebkitTapHighlightColor: 'transparent',
  zIndex: 20,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
};

const joyKnob: CSSProperties = {
  width: KNOB,
  height: KNOB,
  borderRadius: '50%',
  background: 'rgba(239,228,207,0.82)',
  boxShadow: '0 2px 8px rgba(0,0,0,0.25)',
  pointerEvents: 'none',
  transition: 'transform 60ms linear',
};

const actionBtn: CSSProperties = {
  position: 'fixed',
  right: 'calc(var(--ew-touch-side, 22px) + env(safe-area-inset-right, 0px))',
  bottom: 'calc(var(--ew-touch-bottom, 92px) + 14px + env(safe-area-inset-bottom, 0px))',
  width: 96,
  height: 96,
  borderRadius: '50%',
  border: '1.5px solid rgba(239,228,207,0.45)',
  background: 'rgba(42,38,34,0.78)',
  color: '#efe4cf',
  font: '14px/1.2 system-ui, sans-serif',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 8,
  touchAction: 'none',
  userSelect: 'none',
  WebkitTapHighlightColor: 'transparent',
  boxShadow: '0 4px 18px rgba(0,0,0,0.22)',
  zIndex: 20,
  cursor: 'pointer',
};

/**
 * Brief JB: 56 px, centred on the action button's column (96 px wide), its bottom 12 px above the action
 * button's top. Landscape phones (styles.css's `(max-height: 500px) and (orientation: landscape)`): the
 * touch camera buttons' column comes down the right edge to the action button's top, so there the button
 * sits 12 px to the LEFT of the action button, centred on it vertically (one fixed slot per orientation).
 */
const JUMP = 56;
const LANDSCAPE_PHONE = '(max-height: 500px) and (orientation: landscape)';
const jumpAbove: CSSProperties = {
  right: `calc(var(--ew-touch-side, 22px) + ${(96 - JUMP) / 2}px + env(safe-area-inset-right, 0px))`,
  bottom: 'calc(var(--ew-touch-bottom, 92px) + 14px + 96px + 12px + env(safe-area-inset-bottom, 0px))',
};
const jumpBeside: CSSProperties = {
  right: 'calc(var(--ew-touch-side, 22px) + 96px + 12px + env(safe-area-inset-right, 0px))',
  bottom: `calc(var(--ew-touch-bottom, 92px) + 14px + ${(96 - JUMP) / 2}px + env(safe-area-inset-bottom, 0px))`,
};
const jumpBtn: CSSProperties = {
  position: 'fixed',
  width: JUMP,
  height: JUMP,
  borderRadius: '50%',
  border: '1.5px solid rgba(239,228,207,0.45)',
  background: 'rgba(42,38,34,0.72)',
  color: '#efe4cf',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 0,
  touchAction: 'none',
  userSelect: 'none',
  WebkitTapHighlightColor: 'transparent',
  boxShadow: '0 4px 14px rgba(0,0,0,0.2)',
  zIndex: 20,
  cursor: 'pointer',
};
