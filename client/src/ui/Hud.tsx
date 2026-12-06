/**
 * In-world HUD: top bar (wordmark, location, world time, weather, real online
 * count, connection), bottom navigation, contextual interaction prompt,
 * toasts, one-time controls hint, location title card, camera buttons and the
 * panel host.
 */
import { Suspense, lazy, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { create } from 'zustand';
import { LOCATIONS, OPENING_HOURS, S2C, getInteractable, worldTimeAt } from '@elsewhere/shared';
import { DrinkChip, insideCount, isOpen, liveStationLabel } from '../activities/index.js';
import { BuildNavButton, BuildUi, useBuildStore } from '../build/index.js';
import { cameraControls, pressInteract, useCameraStore, useTouchControlsVisible, worldToScreen } from '../player/index.js';
import { useWeatherKind, useWeatherLabel } from '../net/weather.js';
import { serverNow, useGameStore } from '../state/gameStore.js';
import { useUiStore, type Panel } from '../state/uiStore.js';
import { useChatUnread } from './Chat.js';
import { useIsTouch, useMediaQuery, useTicker } from './hooks.js';
import { Icon, phaseIcon, type IconName } from './icons.js';
import { formatWorldClock, phaseLabel } from './lib/format.js';
import { useChatUi, useUiPrefs } from './localState.js';
import { PlayerCard } from './panels/PlayerCard.js';
import { DiscoveryPanel, MailboxPanel, ReadingPanel } from './panels/ReadingPanels.js';
import { SettingsPanel } from './panels/SettingsPanel.js';
import { HomePanel, InventoryPanel } from './panels/SimplePanels.js';
import { InviteToast, useHelpersStore } from './panels/HomeHelpers.js';
import { GatheringToast } from './GatheringToast.js';
import { toasts, useToasts } from './toasts.js';
import { PHONE_LAYOUT_QUERY, Spinner } from './primitives.js';
import { useLettersStore } from '../net/letters.js';
import { net, registerDebugQuery, registerDebugSection } from '../net/index.js';
import { myHome } from '../build/homes.js';
import { useGfxTier } from '../game/gfxTier.js';
import { badgeCount, badgeLabel, installLetterNotice, useLetterNote } from './letterNotice.js';
import { PerfPrompt } from './PerfPrompt.js';
import { slotWanted, usePromptSlot } from './promptSlot.js';
import { KeepPlaceToast } from './KeepPlaceToast.js';
import { TakeDownToast } from './TakeDownToast.js';
import { UpdatePill, useUpdatePillShown } from './UpdatePill.js';
import { TodayCard, touchHintLines, walkedAway } from './TodayCard.js';
import { jumpButtonVisible } from '../player/TouchControls.js';
import { jumpEnabled } from '../player/jumpState.js';
import { runtime } from '../state/runtime.js';
import { useSettingsStore } from '../state/settingsStore.js';

// "You have a letter" (Brief ML): computed here, on the recipient's own client, from their own lettersWaiting.
installLetterNotice({
  letters: useLettersStore,
  helpers: useHelpersStore,
  inviteShowing: (h) => h.invites.some((i) => !h.dismissed.includes(i.ownerId)),
  hasHome: () => !!myHome(),
});
registerDebugSection('letterNotice', () => {
  const n = useLetterNote.getState();
  return { note: n.note ? { ...n.note } : null, posted: n.posted, deferred: n.deferred, badge: badgeCount(useLettersStore.getState()) };
});

// Heavier, rarely-opened panels are split out of the main bundle.
const GazettePanel = lazy(() => import('./panels/GazettePanel.js').then((m) => ({ default: m.GazettePanel })));
const MapPanel = lazy(() => import('./panels/MapPanel.js').then((m) => ({ default: m.MapPanel })));
const CustomizePanel = lazy(() => import('./panels/CustomizePanel.js').then((m) => ({ default: m.CustomizePanel })));
const ActivityPanel = lazy(() => import('../activities/Panels.js').then((m) => ({ default: m.ActivityPanel })));
const MenuPanel = lazy(() => import('./panels/MenuPanel.js').then((m) => ({ default: m.MenuPanel }))); // Brief MN

function PanelLoading() {
  return (
    <div className="sheet sheet--side sheet--loading" role="status" aria-label="Loading">
      <Spinner />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Top bar
// ---------------------------------------------------------------------------

function WorldClock() {
  useTicker(1000);
  const clock = useGameStore((s) => s.clock);
  const style = useUiPrefs((s) => s.clockStyle);
  const wt = worldTimeAt(serverNow(), { epochMs: clock.epochMs, dayLengthMs: clock.dayLengthMs });
  const night = wt.phase === 'night' || wt.phase === 'dusk';
  // Brief WS: the server's weather (S2C.weather); "Clear" before it arrives and while weather is off.
  const kind = useWeatherKind();
  const weather = useWeatherLabel();
  return (
    <div className="pill pill--clock" data-testid="hud-clock" data-phase={wt.phase}>
      <span className="pill__item" title={phaseLabel(wt.phase)}>
        <Icon name={phaseIcon(wt.phase)} size={18} className="pill__phase" />
        <span className="pill__time">{formatWorldClock(wt, style)}</span>
        <span className="pill__label hide-sm">{phaseLabel(wt.phase)}</span>
      </span>
      <span className="pill__sep hide-xs" aria-hidden="true" />
      <span className="pill__item hide-xs" title={`Weather: ${weather.toLowerCase()}.`} data-testid="hud-weather" data-weather={kind}>
        <Icon name={kind === 'clear' ? (night ? 'moon' : 'sun') : 'cloud'} size={16} className="pill__dim" />
        <span className="pill__label">{weather}</span>
      </span>
    </div>
  );
}

function OnlineCount() {
  const count = useGameStore((s) => Object.keys(s.players).length);
  const connected = useGameStore((s) => s.connection === 'connected');
  if (!connected) return null;
  return (
    <div className="pill" title="People in this world right now" data-testid="hud-online">
      <span className="pill__item">
        <Icon name="people" size={18} className="pill__dim" />
        <span className="pill__time" data-testid="player-count">
          {count}
        </span>
        <span className="pill__label">here</span>
      </span>
    </div>
  );
}

function ConnectionPill() {
  const connection = useGameStore((s) => s.connection);
  const attempt = useGameStore((s) => s.reconnectAttempt);
  const kicked = useGameStore((s) => s.kicked);
  if (connection === 'connected' || connection === 'idle' || kicked) return null;
  const lost = connection === 'disconnected' || connection === 'error';
  return (
    <div className={`pill pill--conn${lost ? ' is-lost' : ''}`} role="status" data-testid="hud-connection">
      <span className="conn-dot" aria-hidden="true" />
      <span className="pill__label">{lost ? 'Connection lost' : connection === 'connecting' ? 'Connecting…' : attempt > 1 ? `Reconnecting… (try ${attempt})` : 'Reconnecting…'}</span>
      {lost ? (
        <button type="button" className="btn btn--primary btn--xs" onClick={() => location.reload()}>
          Rejoin
        </button>
      ) : null}
    </div>
  );
}

function useMyLocation() {
  return useGameStore((s) => (s.sessionId ? (s.players[s.sessionId]?.location ?? '') : ''));
}

function TopBar() {
  const locId = useMyLocation();
  const loc = LOCATIONS.find((l) => l.id === locId);
  // Brief VR: "Elsewhere was updated · Reload" right after the connection pill; at <= 480 px the clock and the online count hide while it shows (ui.css).
  const updateShown = useUpdatePillShown();
  return (
    <header className="topbar" data-testid="hud-status">
      <div className="topbar__brand">
        <span className="topbar__mark">Elsewhere</span>
        <span className="topbar__place" aria-live="polite">
          {loc?.name ?? ''}
        </span>
      </div>
      <div className={`topbar__status${updateShown ? ' has-update' : ''}`}>
        <ConnectionPill />
        <UpdatePill shown={updateShown} />
        <WorldClock />
        <OnlineCount />
      </div>
    </header>
  );
}

// ---------------------------------------------------------------------------
// Bottom navigation
// ---------------------------------------------------------------------------

type NavId = 'map' | 'inventory' | 'chat' | 'home' | 'gazette' | 'settings';
const NAV: readonly { id: NavId; label: string; icon: IconName }[] = [
  { id: 'map', label: 'Map', icon: 'map' },
  { id: 'inventory', label: 'Things', icon: 'bag' },
  { id: 'chat', label: 'Chat', icon: 'chat' },
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'gazette', label: 'Gazette', icon: 'paper' },
  { id: 'settings', label: 'Settings', icon: 'gear' },
];

function navActive(id: NavId, panel: Panel | null, chatOpen: boolean): boolean {
  if (id === 'chat') return chatOpen;
  if (!panel) return false;
  if (id === 'gazette') return panel.kind === 'gazette' || panel.kind === 'memory';
  if (id === 'settings') return panel.kind === 'settings' || panel.kind === 'customize';
  return panel.kind === id;
}

function BottomNav() {
  const panel = useUiStore((s) => s.panel);
  const chatOpen = useUiStore((s) => s.chatOpen);
  const { count, mention } = useChatUnread();
  const letters = useLettersStore(badgeCount);
  const narrow = useIsNarrow();
  // While building, the build dock takes the nav's place.
  const building = useBuildStore((s) => s.mode !== 'off');
  const toggle = (id: NavId) => {
    const ui = useUiStore.getState();
    if (id === 'chat') {
      const next = !ui.chatOpen;
      ui.setChatOpen(next);
      if (next) {
        if (narrow) ui.closePanel();
        useChatUi.getState().requestFocus();
      }
      return;
    }
    if (navActive(id, ui.panel, false)) return ui.closePanel();
    if (narrow) ui.setChatOpen(false);
    ui.openPanel({ kind: id } as Panel);
  };
  if (building) return null;
  return (
    <nav className="nav" aria-label="Main">
      {NAV.map((n) => {
        const on = navActive(n.id, panel, chatOpen);
        return (
          <button key={n.id} type="button" className={`nav__btn${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => toggle(n.id)} data-testid={`nav-${n.id}`}>
            <span className="nav__icon">
              <Icon name={n.icon} size={22} />
              {n.id === 'chat' && count > 0 && !chatOpen ? (
                <span className={`nav__badge${mention ? ' is-mention' : ''}`} aria-label={`${count} unread`}>
                  {count > 9 ? '9+' : count}
                </span>
              ) : null}
              {n.id === 'home' && letters > 0 ? (
                <span className="nav__badge nav__badge--letters" aria-label={`${letters} unread ${letters === 1 ? 'letter' : 'letters'}`} data-testid="nav-home-badge">
                  {badgeLabel(letters)}
                </span>
              ) : null}
            </span>
            <span className="nav__label">{n.label}</span>
          </button>
        );
      })}
      <BuildNavButton />
    </nav>
  );
}

function useIsNarrow(): boolean {
  const [n, setN] = useState(() => window.matchMedia('(max-width: 720px), (max-height: 500px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 720px), (max-height: 500px)');
    const on = () => setN(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return n;
}

// ---------------------------------------------------------------------------
// Contextual: prompt, toasts, hint, location card, camera buttons
// ---------------------------------------------------------------------------

const READING_PANELS = new Set<Panel['kind']>(['sign', 'inspect', 'discovery', 'mailbox', 'customize', 'profile', 'report']);

function Prompt() {
  const prompt = useUiStore((s) => s.prompt);
  const playerPrompt = useUiStore((s) => s.playerPrompt);
  const panel = useUiStore((s) => s.panel);
  const typing = useUiStore((s) => s.textInputFocused);
  // The build dock sits where the prompt would: building owns the bottom of the screen.
  const building = useBuildStore((s) => s.mode !== 'off');
  const touch = useIsTouch();
  // On touch the player system's thumb action button carries the prompt; don't duplicate it.
  const touchControls = useTouchControlsVisible();
  const liveLabel = useGameStore((s) => (prompt ? liveStationLabel(s, prompt.interactableId, prompt.label) : ''));
  const p = prompt ? { label: liveLabel || prompt.label, name: prompt.name } : playerPrompt ? { label: playerPrompt.label, name: playerPrompt.name } : null;
  if (!p || building || touchControls || (panel && READING_PANELS.has(panel.kind))) return null;
  return (
    <button
      type="button"
      className={`prompt${touch ? ' prompt--touch' : ''}${typing ? ' is-dim' : ''}`}
      onClick={() => pressInteract()}
      aria-label={`${p.label} ${p.name}`}
      data-testid="interact-prompt"
      key={`${p.label}-${p.name}`}
    >
      {!touch ? <kbd className="prompt__key">E</kbd> : null}
      <span className="prompt__label">{p.label}</span>
      <span className="prompt__name">{p.name}</span>
      {prompt ? <DoorPresence interactableId={prompt.interactableId} /> : null}
    </button>
  );
}

/** On a walk-in door's prompt: open / closed and how many real players are inside right now (server count; 0 is honest). */
function DoorPresence({ interactableId }: { interactableId: string }) {
  const it = getInteractable(interactableId);
  const buildingId = it?.kind === 'door' ? it.buildingId : '';
  const n = useGameStore((s) => (buildingId ? insideCount(s, buildingId) : null));
  const open = useGameStore((s) => (buildingId ? isOpen(s, buildingId) : null));
  if (!buildingId || n === null) return null;
  const staffed = buildingId in OPENING_HOURS;
  return (
    <span className="prompt__presence" data-testid="door-presence">
      {staffed ? (open ? 'Open · ' : 'Closed · ') : ''}
      {n === 0 ? 'nobody inside' : `${n} inside`}
    </span>
  );
}

/** Landscape phones (touch): where the toast stack is anchored by the character's side (Brief PO, cycle 11). */
const LANDSCAPE_TOUCH_QUERY = '(max-height: 500px) and (orientation: landscape) and (pointer: coarse)';
const charScreen = { x: 0, y: 0 };
/**
 * Pure (unit tested): the toast stack's side from the character's projected x on a `width` px wide screen. The
 * left unless the character stands well left of the centre (< 40 %); back to the left past the centre (> 50 %).
 */
export function toastSideFor(cur: 'left' | 'right', x: number, width: number): 'left' | 'right' {
  if (cur === 'left') return x < width * 0.4 ? 'right' : 'left';
  return x > width * 0.5 ? 'left' : 'right';
}
/**
 * Brief PO (cycle 11): on a landscape phone the toast stack (the prompts with it) is anchored to the side of the
 * screen the character is not on — the left while it stands in the middle (the camera follows it there), the
 * right once its projected position is well left of the centre. Read twice a second; null elsewhere.
 */
function useToastSide(): 'left' | 'right' | null {
  const on = useMediaQuery(LANDSCAPE_TOUCH_QUERY);
  const [side, setSide] = useState<'left' | 'right'>('left');
  useEffect(() => {
    if (!on) return;
    const look = () => {
      const p = runtime.localPlayer;
      if (!p.ready) return;
      const s = worldToScreen(p.x, p.y + 0.9, p.z, charScreen);
      if (!s) return;
      setSide((cur) => toastSideFor(cur, s.x, window.innerWidth));
    };
    look();
    const t = window.setInterval(look, 500);
    return () => window.clearInterval(t);
  }, [on]);
  return on ? side : null;
}

function Toasts() {
  const list = useToasts();
  const side = useToastSide();
  const notifications = useUiStore((s) => s.notifications);
  const dismiss = useUiStore((s) => s.dismiss);
  // Drain other systems' ui.notify() into the shared queue.
  useEffect(() => {
    for (const n of notifications) {
      toasts.push({ id: `n${n.id}`, level: n.level, text: n.text, ttlMs: n.expiresAt ? Math.max(1800, n.expiresAt - Date.now()) : 0 });
      dismiss(n.id);
    }
  }, [notifications, dismiss]);
  return (
    <div className={`toasts${side ? ` toasts--${side}` : ''}`} aria-live="polite" aria-atomic="false" data-testid="toasts">
      <InviteToast />
      <LetterToast />
      <GfxNotice />
      <PerfPrompt />
      <GatheringToast />
      <KeepPlaceToast />
      <TakeDownToast />
      {list.map((t) => (
        <div key={t.id} className={`toast toast--${t.level}`} role={t.level === 'error' || t.level === 'warning' ? 'alert' : 'status'} data-testid="toast">
          {t.level === 'world' ? <Icon name="sparkle" size={18} className="toast__icon" /> : null}
          <div className="toast__body">
            <p className="toast__text">
              {t.text}
              {t.count > 1 ? <span className="toast__count"> ×{t.count}</span> : null}
            </p>
            {t.detail ? <p className="toast__detail">{t.detail}</p> : null}
          </div>
          <button type="button" className="toast__x" aria-label="Dismiss" onClick={() => toasts.dismiss(t.id)}>
            <Icon name="close" size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

/** How long the stepped-down graphics notice stays before it closes by itself (ms). */
const GFX_NOTICE_MS = 20_000;

/**
 * Once per page: the world runs in a lower graphics mode after a problem (game/gfxTier.ts). Small,
 * in the toast stack under the top bar (out of the way on phones), never while the error screen shows;
 * "Settings" opens Settings → Display.
 */
function GfxNotice() {
  const stepped = useGfxTier((s) => s.current?.reason === 'stepped-down');
  const done = useGfxTier((s) => s.noticeDone);
  const failed = useGfxTier((s) => s.worldFailed);
  const finish = useGfxTier((s) => s.finishNotice);
  const show = stepped && !done && !failed;
  useEffect(() => {
    if (!show) return;
    const t = setTimeout(finish, GFX_NOTICE_MS);
    return () => clearTimeout(t);
  }, [show, finish]);
  if (!show) return null;
  const open = () => {
    finish();
    useUiStore.getState().openPanel({ kind: 'settings' });
    setTimeout(() => document.getElementById('set-display')?.scrollIntoView({ block: 'start' }), 60);
  };
  return (
    <div className="toast toast--info" role="status" data-testid="gfx-notice">
      <div className="toast__body">
        <p className="toast__text">Running in simpler graphics after a problem. Change in Settings.</p>
      </div>
      <button type="button" className="btn btn--primary btn--xs toast__action" onClick={open} data-testid="gfx-notice-settings">
        Settings
      </button>
      <button type="button" className="toast__x" aria-label="Dismiss" onClick={finish} data-testid="gfx-notice-dismiss">
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

/** The one-time letter note (letterNotice.ts posts it; it waits while the helpers invite shows). No sender, no text. */
function LetterToast() {
  const note = useLetterNote((s) => s.note);
  const dismiss = useLetterNote((s) => s.dismiss);
  const narrow = useIsNarrow();
  if (!note) return null;
  const showMe = () => {
    dismiss();
    const ui = useUiStore.getState();
    if (narrow) ui.setChatOpen(false);
    ui.openPanel({ kind: 'map' });
  };
  return (
    <div className="toast toast--info toast--letter" role="status" data-testid="letter-toast" data-note={note.id}>
      <Icon name="mail" size={18} className="toast__icon" />
      <div className="toast__body">
        <p className="toast__text">{note.text}</p>
      </div>
      <button type="button" className="btn btn--primary btn--xs toast__action" onClick={showMe} data-testid="letter-toast-show">
        Show me
      </button>
      <button type="button" className="toast__x" aria-label="Dismiss" onClick={dismiss}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

/** Brief AR: which jump line the touch hint shows (the ⤒ part only while the jump button shows). */
function useJumpHint(): 'button' | 'doubleTap' | 'off' {
  const touchControls = useTouchControlsVisible();
  const phase = useUiStore((s) => s.phase);
  const connected = useGameStore((s) => s.sessionId !== null);
  const panel = useUiStore((s) => s.panel);
  const menu = useUiStore((s) => s.playerMenu);
  const seated = useGameStore((s) => !!(s.sessionId && s.players[s.sessionId]?.seat));
  const building = useBuildStore((s) => s.mode !== 'off');
  const show = useSettingsStore((s) => s.controls.showJumpButton);
  // jumpEnabled() is a plain flag set from `welcome`; re-read it on every welcome.
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => net.on(S2C.welcome, () => bump()), []);
  if (!jumpEnabled()) return 'off';
  const button = jumpButtonVisible({ touchControls, phase, connected, jumpEnabled: true, building, seated, panelOpen: !!panel, playerMenuOpen: !!menu, showJumpButton: show });
  return button ? 'button' : 'doubleTap';
}

let holdHint: (() => void) | null = null;
/** Debug only: how the hint went (tests tell a walk from the timer). */
const hintDebug: { shownAt: number | null; closedBy: 'walk' | 'timer' | 'close' | null; walked: number } = { shownAt: null, closedBy: null, walked: 0 };
registerDebugSection('controlsHint', () => ({ ...hintDebug }));
registerDebugQuery('holdControlsHint', () => {
  holdHint?.();
  return holdHint !== null;
});

/** Brief TD: whether the one-time controls hint is on screen (the take-down note waits until it is gone). */
export const useHintShowing = create<{ on: boolean }>()(() => ({ on: false }));

/**
 * The one-time controls hint (first visit in this browser, from 1.6 s) with, under it, Brief AR's
 * "On the island today" card. Both go together: on the first walk, the close button, or after 16 s.
 */
function ControlsHint() {
  const seen = useUiPrefs((s) => s.controlsHintSeen);
  const set = useUiPrefs((s) => s.set);
  const touch = useIsTouch();
  const jump = useJumpHint();
  // Hidden while building: the strip, ghost and taps on the world need that space (its timers still run).
  const building = useBuildStore((s) => s.mode !== 'off');
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (seen) return;
    let shown = false;
    const a = setTimeout(() => {
      shown = true;
      hintDebug.shownAt = Date.now();
      setShow(true);
    }, 1600);
    const b = setTimeout(() => {
      hintDebug.closedBy = 'timer';
      setShow(false);
      set({ controlsHintSeen: true });
    }, 16000);
    // The first walk (any way: joystick, tap, keys) closes it for good. Measured from where you stand
    // when the hint appears (the arrival's own placement and corrections are settled by then).
    let start: { x: number; z: number } | null = null;
    const w = setInterval(() => {
      const p = runtime.localPlayer;
      if (!p.ready || !shown) return;
      if (!start) start = { x: p.x, z: p.z };
      else if (walkedAway(start, p)) {
        hintDebug.closedBy = 'walk';
        hintDebug.walked = Math.round(Math.hypot(p.x - start.x, p.z - start.z) * 10) / 10;
        setShow(false);
        set({ controlsHintSeen: true });
      }
    }, 250);
    // Browser suites only (debug hook): keep the hint past its 16 s, so a slow emulated phone can measure
    // it; the first walk and the close button still end it.
    holdHint = () => clearTimeout(b);
    return () => {
      holdHint = null;
      clearTimeout(a);
      clearTimeout(b);
      clearInterval(w);
    };
  }, [seen, set]);
  useEffect(() => {
    useHintShowing.setState({ on: !seen && show }); // Brief TD
    return () => useHintShowing.setState({ on: false });
  }, [seen, show]);
  // Brief PO (cycle 11): on a phone the card steps aside while any sheet (or the chat sheet) is open, instead of
  // standing cut off beside it; it comes back when the sheet closes (its timers still run).
  const phone = useMediaQuery(PHONE_LAYOUT_QUERY);
  const sheetOpen = useUiStore((s) => s.panel !== null || (phone && s.chatOpen));
  const hidden = seen || !show || building || (phone && sheetOpen);
  // Brief PO: its height, for the toast stack that sits under it on a portrait phone (ui.css / today.css).
  const ref = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const root = document.documentElement;
    if (hidden || !el) return;
    const put = () => root.style.setProperty('--ew-hint-h', `${Math.ceil(el.getBoundingClientRect().height)}px`);
    put();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(put) : null;
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      root.style.removeProperty('--ew-hint-h');
    };
  }, [hidden]);
  if (hidden) return null;
  const close = () => {
    hintDebug.closedBy = 'close';
    setShow(false);
    set({ controlsHintSeen: true });
  };
  return (
    <aside ref={ref} className={`hint${touch ? ' hint--touch' : ''}`} aria-label="Controls" data-testid="controls-hint">
      <div className="hint__row">
        <ul className="hint__list">
          {touch ? (
            touchHintLines(jump).map((line) => (
              <li key={line} data-testid="hint-line">
                {line}
              </li>
            ))
          ) : (
            <>
              <li>
                <kbd>W</kbd>
                <kbd>A</kbd>
                <kbd>S</kbd>
                <kbd>D</kbd> walk, <kbd>Shift</kbd> run
              </li>
              <li>
                <kbd>E</kbd> interact
              </li>
              <li>
                <kbd>[</kbd>
                <kbd>]</kbd> or <kbd>Q</kbd>
                <kbd>R</kbd> turn view (or right-drag)
              </li>
              <li>
                <kbd>Enter</kbd> chat
              </li>
            </>
          )}
        </ul>
        <button type="button" className="icon-btn icon-btn--xs" aria-label="Got it" onClick={close} data-testid="hint-close">
          <Icon name="close" size={14} />
        </button>
      </div>
      <TodayCard />
    </aside>
  );
}

/**
 * The place-name banner. Brief PO (cycle 11): it never draws over a prompt toast — while any prompt wants the
 * slot (promptSlot.ts) a new banner waits (and one already up goes), then shows once the slot is free.
 */
function LocationCard() {
  const locId = useMyLocation();
  const promptWaiting = usePromptSlot((s) => slotWanted(s.wanting));
  const [due, setDue] = useState<{ name: string; ms: number } | null>(null);
  const [card, setCard] = useState<{ name: string; key: number; ms: number } | null>(null);
  const prev = useRef<string | null>(null);
  useEffect(() => {
    if (prev.current === locId) return;
    const first = prev.current === null;
    prev.current = locId;
    const loc = LOCATIONS.find((l) => l.id === locId);
    if (!loc) return;
    setDue({ name: loc.name, ms: first ? 3600 : 2800 });
  }, [locId]);
  useEffect(() => {
    if (promptWaiting) {
      setCard(null);
      return;
    }
    if (!due) return;
    setCard({ name: due.name, key: Date.now(), ms: due.ms });
    setDue(null);
  }, [due, promptWaiting]);
  useEffect(() => {
    if (!card) return;
    const t = setTimeout(() => setCard(null), card.ms);
    return () => clearTimeout(t);
  }, [card]);
  if (!card || promptWaiting) return null;
  return (
    <div className="placecard" key={card.key} aria-hidden="true">
      <span className="placecard__rule" />
      <span className="placecard__name">{card.name}</span>
      <span className="placecard__rule" />
    </div>
  );
}

function CameraButtons() {
  const pref = useUiPrefs((s) => s.cameraButtons);
  const touch = useIsTouch();
  const free = useCameraStore((s) => s.free);
  const panelOpen = useUiStore((s) => s.panel !== null);
  if (pref === 'off' || panelOpen) return null;
  // Desktop "auto": just the two turn buttons (zoom is the wheel); touch or "on": the full column.
  const full = pref === 'on' || touch;
  return (
    <div className={`camctl${full ? '' : ' camctl--turn'}`} role="group" aria-label="Camera" data-testid="camera-buttons">
      <button type="button" className="icon-btn icon-btn--glass" aria-label="Turn view left" title={touch ? 'Turn view left' : 'Turn view left ( [ or Q · or drag with the right mouse button)'} onClick={() => cameraControls.rotateLeft()} data-testid="cam-rotate-left">
        <Icon name="rotateL" size={20} />
      </button>
      <button type="button" className="icon-btn icon-btn--glass" aria-label="Turn view right" title={touch ? 'Turn view right' : 'Turn view right ( ] or R · or drag with the right mouse button)'} onClick={() => cameraControls.rotateRight()} data-testid="cam-rotate-right">
        <Icon name="rotateR" size={20} />
      </button>
      {full ? (
        <>
          <button type="button" className="icon-btn icon-btn--glass" aria-label="Zoom in" onClick={() => cameraControls.zoomIn()}>
            <Icon name="zoomIn" size={20} />
          </button>
          <button type="button" className="icon-btn icon-btn--glass" aria-label="Zoom out" onClick={() => cameraControls.zoomOut()}>
            <Icon name="zoomOut" size={20} />
          </button>
        </>
      ) : null}
      {free ? (
        <button type="button" className="icon-btn icon-btn--glass is-on" aria-label="Recenter on me" onClick={() => cameraControls.recenter()}>
          <Icon name="target" size={20} />
        </button>
      ) : null}
    </div>
  );
}

/** Free camera: a gentle pill to come back. */
function FreeCamPill() {
  const free = useCameraStore((s) => s.free);
  if (!free) return null;
  return (
    <button type="button" className="pill pill--action freecam" onClick={() => cameraControls.recenter()} data-testid="freecam">
      <Icon name="target" size={16} /> <span className="pill__label">Back to me</span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Panels
// ---------------------------------------------------------------------------

function PanelHost() {
  const panel = useUiStore((s) => s.panel);
  const closePanel = useUiStore((s) => s.closePanel);
  const playerMenu = useUiStore((s) => s.playerMenu);
  const narrow = useIsNarrow();

  // The player worker's context-menu request opens the player card.
  useEffect(() => {
    if (!playerMenu) return;
    const ui = useUiStore.getState();
    const cur = ui.panel;
    if (!(cur?.kind === 'profile' && cur.sessionId === playerMenu.sessionId)) ui.openPanel({ kind: 'profile', sessionId: playerMenu.sessionId });
  }, [playerMenu]);
  useEffect(() => {
    const ui = useUiStore.getState();
    if (ui.playerMenu && !(panel?.kind === 'profile' && panel.sessionId === ui.playerMenu.sessionId)) ui.closePlayerMenu();
    // Small screens show one surface at a time.
    if (panel && narrow && ui.chatOpen) ui.setChatOpen(false);
  }, [panel, narrow]);

  if (!panel) return null;
  return <Suspense fallback={<PanelLoading />}>{renderPanel(panel, closePanel)}</Suspense>;
}

function renderPanel(panel: Panel, close: () => void) {
  switch (panel.kind) {
    case 'sign':
    case 'inspect':
      return <ReadingPanel key={panel.title} kind={panel.kind} title={panel.title} text={panel.text} onClose={close} />;
    case 'discovery':
      return <DiscoveryPanel key={panel.discoveryId} name={panel.name} text={panel.text} firstTime={panel.firstTime} onClose={close} />;
    case 'mailbox':
      return <MailboxPanel key={panel.mailboxId} mailboxId={panel.mailboxId} canSend={panel.canSend} onClose={close} />;
    case 'gazette':
      return <GazettePanel initialTab="news" onClose={close} />;
    case 'memory':
      return <GazettePanel initialTab="history" onClose={close} />;
    case 'map':
      return <MapPanel onClose={close} />;
    case 'inventory':
      return <InventoryPanel onClose={close} />;
    case 'home':
      return <HomePanel onClose={close} />;
    case 'settings':
      return <SettingsPanel onClose={close} />;
    case 'customize':
      return <CustomizePanel onClose={close} />;
    case 'profile':
      return <PlayerCard key={panel.sessionId} sessionId={panel.sessionId} onClose={close} />;
    case 'report':
      return <PlayerCard key={`r-${panel.sessionId}`} sessionId={panel.sessionId} startWithReport onClose={close} />;
    case 'activity':
      return <ActivityPanel key={panel.station} station={panel.station} {...(panel.message ? { message: panel.message } : {})} onClose={close} />;
    case 'menu':
      return <MenuPanel key={panel.pieceId} pieceId={panel.pieceId} onClose={close} />;
  }
}

export function Hud() {
  const building = useBuildStore((s) => s.mode !== 'off');
  return (
    <div className="hud" data-testid="hud">
      <TopBar />
      <Toasts />
      <LocationCard />
      <FreeCamPill />
      <CameraButtons />
      <ControlsHint />
      <Prompt />
      {/* The build dock takes the bottom of the screen: the sip chip (positioned over the nav) waits until Done. */}
      {building ? null : <DrinkChip />}
      <BottomNav />
      <BuildUi />
      <PanelHost />
    </div>
  );
}
