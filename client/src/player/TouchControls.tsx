/**
 * Touch controls (DOM, rendered next to the Canvas by game/GameCanvas):
 *  - Virtual joystick (bottom-left): analog walk, near-full deflection runs.
 *  - Contextual action button (bottom-right, near the thumb): shown while an
 *    interaction prompt / player prompt is active, or "Stand" while seated.
 *  - Jump button (cycle 08, Brief JB): a 56 px round button in a fixed slot just above where the action
 *    button sits (whether or not it is showing; on a landscape phone 12 px left of it, top-aligned, clear of the
 *    camera buttons and the bottom nav); a tap asks for a jump the way you face, as Space does
 *    (`requestJump(null)`; the server's C2S.jump rules decide). Hidden per `jumpButtonVisible`.
 *  - Snowball button (cycle 09, Brief SF): 56 px round, the jump button's look, in its own FIXED slot 12 px
 *    left of the jump button's slot (portrait: bottoms level; landscape phone: tops level), whether or not the
 *    jump or action button shows; a tap throws at the best target (as F). Hidden per `snowballButtonVisible`.
 * Shown per settings.controls.showTouchControls ('auto' = touch devices only).
 * Layout hooks for the UI worker (CSS custom properties on :root):
 *   --ew-touch-bottom (default 92px)  distance from the bottom edge (clear a bottom nav)
 *   --ew-touch-side   (default 22px)  distance from the side edges
 * Elements: [data-testid=joystick], [data-testid=joystick-knob], [data-testid=touch-action], [data-testid=touch-jump],
 * [data-testid=touch-snowball].
 */
import { S2C } from '@elsewhere/shared';
import { useEffect, useReducer, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { useGameStore } from '../state/gameStore.js';
import { useSettingsStore } from '../state/settingsStore.js';
import { useUiStore } from '../state/uiStore.js';
import { swallowFollowUpClick } from './followUpClick.js';
import { pressContextual, pressInteract, setTouchMove } from './input.js';
import { jumpEnabled, requestJump } from './jumpState.js';
import { useBuildStore } from '../build/store.js';
import { net } from '../net/index.js';
import { snowActions, snowPlayPossible, snowTargets, useSnowStore } from '../net/snowplay.js';
import { useWeatherStore } from '../net/weather.js';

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
      <SnowballButton />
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

// The touch controls act on pointer DOWN (responsive: sit, use, a door at once); their follow-up click is
// swallowed (see followUpClick.ts). Re-exported for the tests.
export { FOLLOW_UP_CLICK_MS, FOLLOW_UP_HOLD_MAX_MS, swallowClickAfterLift, swallowFollowUpClick, swallowWorldTapClick } from './followUpClick.js';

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

/** Brief SF: everything the snowball button's visibility depends on. */
export interface SnowballButtonInputs {
  touchControls: boolean;
  phase: string;
  connected: boolean;
  /** This player's Snow play switch. */
  snowPlay: boolean;
  /** Snow lies on the ground (the server's gate) and the server has snow play on. */
  snowLies: boolean;
  building: boolean;
  seated: boolean;
  panelOpen: boolean;
  playerMenuOpen: boolean;
  /** `snowTargets()` is non-empty. */
  hasTargets: boolean;
}

/** Brief SF: the snowball button shows only when all of these hold. */
export function snowballButtonVisible(s: SnowballButtonInputs): boolean {
  return s.touchControls && s.phase === 'playing' && s.connected && s.snowPlay && s.snowLies && !s.building && !s.seated && !s.panelOpen && !s.playerMenuOpen && s.hasTargets;
}

/** Re-evaluate the eligible targets a few times a second (they move; nothing per frame in React). */
function useHasSnowTargets(active: boolean): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => {
    if (!active) {
      setHas(false);
      return;
    }
    const tick = () => setHas(snowTargets().length > 0);
    tick();
    const t = window.setInterval(tick, 250);
    return () => window.clearInterval(t);
  }, [active]);
  return has;
}

/** True while the client's pacer is holding a throw back (net/snowplay `notYetUntil`): the brief "not yet" look. */
export function useNotYet(): boolean {
  const until = useSnowStore((s) => s.notYetUntil);
  const [, bump] = useState(0);
  const waiting = until > Date.now();
  useEffect(() => {
    const left = until - Date.now();
    if (left <= 0) return;
    const t = window.setTimeout(() => bump((x) => x + 1), left + 20);
    return () => window.clearTimeout(t);
  }, [until]);
  return waiting;
}

function SnowballButton() {
  const landscape = useMedia(LANDSCAPE_PHONE);
  const panel = useUiStore((s) => s.panel);
  const menu = useUiStore((s) => s.playerMenu);
  const seated = useGameStore((s) => !!(s.sessionId && s.players[s.sessionId]?.seat));
  const building = useBuildStore((s) => s.mode !== 'off');
  const on = useSnowStore((s) => s.on);
  useSnowStore((s) => s.paused);
  useWeatherStore((s) => s.payload);
  const lies = snowPlayPossible();
  const base = { touchControls: true, phase: 'playing', connected: true, snowPlay: on, snowLies: lies, building, seated, panelOpen: !!panel, playerMenuOpen: !!menu };
  const hasTargets = useHasSnowTargets(snowballButtonVisible({ ...base, hasTargets: true }));
  const notYet = useNotYet();
  if (!snowballButtonVisible({ ...base, hasTargets })) return null;
  return (
    <button
      type="button"
      data-testid="touch-snowball"
      className="ew-touch-snowball"
      data-slot={landscape ? 'beside' : 'above'}
      data-state={notYet ? 'wait' : 'ready'}
      aria-label={notYet ? 'Throw a snowball (not yet: catch your breath)' : 'Throw a snowball'}
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        swallowFollowUpClick(e.pointerId);
        snowActions.throwAt();
      }}
      onContextMenu={(e) => e.preventDefault()}
      style={{ ...jumpBtn, ...(landscape ? snowBeside : snowAbove), ...(notYet ? { opacity: 0.45 } : null) }}
    >
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="6.5" />
        <path d="M9 9.6c.9-.8 2.2-1 3.3-.6M8.4 13.2c.6.4 1.4.5 2.1.3" />
        <path d="M3 6.5 5 7.5M2.5 11l2 .3M3.5 16l1.8-1" />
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
 * sits 12 px to the LEFT of the action button, its top level with the action button's top (one fixed slot per
 * orientation). Top-aligned rather than centred: on a narrow landscape phone (800x360) the centred button
 * reached the bottom nav; level with the action button's top it ends 10 px above the nav's top.
 */
const JUMP = 56;
const LANDSCAPE_PHONE = '(max-height: 500px) and (orientation: landscape)';
const jumpAbove: CSSProperties = {
  right: `calc(var(--ew-touch-side, 22px) + ${(96 - JUMP) / 2}px + env(safe-area-inset-right, 0px))`,
  bottom: 'calc(var(--ew-touch-bottom, 92px) + 14px + 96px + 12px + env(safe-area-inset-bottom, 0px))',
};
const jumpBeside: CSSProperties = {
  right: 'calc(var(--ew-touch-side, 22px) + 96px + 12px + env(safe-area-inset-right, 0px))',
  bottom: `calc(var(--ew-touch-bottom, 92px) + 14px + ${96 - JUMP}px + env(safe-area-inset-bottom, 0px))`,
};
/**
 * Brief SF: the snowball button's fixed slot, 12 px left of the jump button's slot (portrait: bottoms level;
 * landscape phone: tops level, i.e. the jump slot's bottom), whether or not the jump or action button shows.
 */
export const TOUCH_SLOT = { action: 96, actionLift: 14, jump: JUMP, gap: 12 } as const;
const SNOW_RIGHT_ABOVE = (96 - JUMP) / 2 + JUMP + 12;
const SNOW_RIGHT_BESIDE = 96 + 12 + JUMP + 12;
const snowAbove: CSSProperties = {
  right: `calc(var(--ew-touch-side, 22px) + ${SNOW_RIGHT_ABOVE}px + env(safe-area-inset-right, 0px))`,
  bottom: 'calc(var(--ew-touch-bottom, 92px) + 14px + 96px + 12px + env(safe-area-inset-bottom, 0px))',
};
const snowBeside: CSSProperties = {
  right: `calc(var(--ew-touch-side, 22px) + ${SNOW_RIGHT_BESIDE}px + env(safe-area-inset-right, 0px))`,
  bottom: `calc(var(--ew-touch-bottom, 92px) + 14px + ${96 - JUMP}px + env(safe-area-inset-bottom, 0px))`,
};

export interface SlotRect {
  x: number;
  y: number;
  r: number;
  b: number;
}
/**
 * Pure: the action, jump and snowball slots (viewport px, top-left origin) from the same constants the styles
 * above use, for a `w` × `h` viewport; `landscape` = the LANDSCAPE_PHONE query; `side` / `bottom` = the
 * --ew-touch-side / --ew-touch-bottom values in force (no safe-area insets).
 */
export function touchSlots(o: { w: number; h: number; landscape: boolean; side?: number; bottom: number }): { action: SlotRect; jump: SlotRect; snowball: SlotRect } {
  const side = o.side ?? 22;
  const rect = (right: number, bottom: number, size: number): SlotRect => ({ x: o.w - right - size, y: o.h - bottom - size, r: o.w - right, b: o.h - bottom });
  const action = rect(side, o.bottom + 14, 96);
  const jump = o.landscape ? rect(side + 96 + 12, o.bottom + 14 + 96 - JUMP, JUMP) : rect(side + (96 - JUMP) / 2, o.bottom + 14 + 96 + 12, JUMP);
  const snowball = o.landscape ? rect(side + SNOW_RIGHT_BESIDE, o.bottom + 14 + 96 - JUMP, JUMP) : rect(side + SNOW_RIGHT_ABOVE, o.bottom + 14 + 96 + 12, JUMP);
  return { action, jump, snowball };
}
/** The joystick's rectangle (bottom-left), as styled above. */
export function joystickSlot(o: { w: number; h: number; side?: number; bottom: number }): SlotRect {
  const side = o.side ?? 22;
  return { x: side, y: o.h - o.bottom - BASE, r: side + BASE, b: o.h - o.bottom };
}
/** Pure: export for the tests — the LANDSCAPE_PHONE media query as a predicate. */
export function isLandscapePhone(w: number, h: number): boolean {
  return h <= 500 && w > h;
}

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
