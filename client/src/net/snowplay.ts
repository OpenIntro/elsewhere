/**
 * Brief SF: snowball fights on the client (server/src/snowplay decides every throw). Holds this player's
 * Snow play switch (persisted as settings.snowPlay, re-sent as C2S.snowPlay after every join), the room's
 * roster of who is playing (S2C.snowPlayers), the answer to this player's own requests
 * (S2C.snowballResult; refusals become a toast) and the throws the server announced (S2C.snowball: the
 * world's Snowballs layer draws them). Also the pure target selection the F key, the player card and the
 * touch button share, and the one-time invitation note ("Someone's playing in the snow — join in?").
 *
 * Read-only `snapshot().snowplay` for the e2e suite (`snapshot().snow` is the snowfall layer's).
 */
import { create } from 'zustand';
import { C2S, CONFIG, S2C, createSnowballPacer, interiorAt, type SnowballEvent, type SnowballResultPayload, type SnowballTarget } from '@elsewhere/shared';
import { serverNow, useGameStore } from '../state/gameStore.js';
import { runtime } from '../state/runtime.js';
import { useSettingsStore } from '../state/settingsStore.js';
import { useUiStore } from '../state/uiStore.js';
import { net } from './connection.js';
import { registerDebugQuery, registerDebugSection } from './debug.js';
import { useWeatherStore, weatherSelectors } from './weather.js';

/** A snowball landing within this distance of you (while your Snow play is off) brings the invitation note. */
export const SNOW_INVITE_RANGE = 8;
/** Throws the layer keeps (newest last). */
const EVENTS_KEPT = 32;

export interface SnowState {
  /** This player's switch (mirrors settings.snowPlay). */
  on: boolean;
  /** Session ids in this room with Snow play on (the server's roster). */
  roster: Set<string>;
  /** The server has snow play switched off (SNOWPLAY_ENABLED=0). */
  paused: boolean;
  result: (SnowballResultPayload & { at: number }) | null;
  /** Recent throws, as the server announced them (newest last). */
  events: SnowballEvent[];
  /** The invitation note wants to show (once per browser; the UI writes the "shown" flag). */
  invite: boolean;
  /** Date.now() until which the throw controls show a brief "not yet" (the client's pacer held a throw back). */
  notYetUntil: number;
  set(patch: Partial<Omit<SnowState, 'set'>>): void;
}

export const useSnowStore = create<SnowState>((set) => ({
  on: useSettingsStore.getState().snowPlay,
  roster: new Set(),
  paused: false,
  result: null,
  events: [],
  invite: false,
  notYetUntil: 0,
  set: (patch) => set(patch),
}));
const st = () => useSnowStore.getState();

/** Throw listeners (the world's Snowballs layer); they hear every S2C.snowball once. */
const throwListeners = new Set<(e: SnowballEvent) => void>();
export function onSnowball(fn: (e: SnowballEvent) => void): () => void {
  throwListeners.add(fn);
  return () => void throwListeners.delete(fn);
}

// --- target selection (pure) ---------------------------------------------------------------------------------

export interface SnowCandidate {
  kind: 'player' | 'yeti';
  /** Session id (players) or 'yeti'. */
  id: string;
  x: number;
  z: number;
}
export interface SnowPick extends SnowCandidate {
  d: number;
  facing: boolean;
}
export interface SnowSelectInput {
  me: { x: number; z: number; rot: number; level: number; indoors: boolean };
  candidates: readonly (SnowCandidate & { indoors?: boolean })[];
  /** Session ids playing (players must be in it; the yeti needs none). */
  roster: ReadonlySet<string>;
  selfId: string | null;
  range?: number;
  /** R21: profile ids this player blocked (never offered; the server's per-viewer roster hides the other way). */
  blocked?: ReadonlySet<string>;
  /** Profile id of each candidate session (for `blocked` and `selfProfile`). */
  profileOf?: (id: string) => string | undefined;
  /** This player's own profile (another session of it — a second tab — is no target). */
  selfProfile?: string | null;
}

/**
 * Pure (Brief SF): the eligible targets, best first — opted-in remote players (and the yeti, Brief YT) within
 * range, outdoors like you, ground storey; the nearest in the facing half (dot > 0) first, then the nearest
 * of the rest. Empty when you are indoors or upstairs.
 */
export function selectSnowTargets(s: SnowSelectInput): SnowPick[] {
  const range = s.range ?? CONFIG.snowplay.range;
  if (s.me.indoors || s.me.level !== 0) return [];
  const fx = Math.sin(s.me.rot);
  const fz = Math.cos(s.me.rot);
  const out: SnowPick[] = [];
  for (const c of s.candidates) {
    if (c.indoors) continue;
    if (c.kind === 'player') {
      if (c.id === s.selfId || !s.roster.has(c.id)) continue;
      const pid = s.profileOf?.(c.id);
      if (pid && ((s.selfProfile && pid === s.selfProfile) || s.blocked?.has(pid))) continue;
    }
    const dx = c.x - s.me.x;
    const dz = c.z - s.me.z;
    const d = Math.hypot(dx, dz);
    if (!(d <= range)) continue;
    out.push({ ...c, d, facing: d < 1e-6 || dx * fx + dz * fz > 0 });
  }
  return out.sort((a, b) => (a.facing === b.facing ? a.d - b.d : a.facing ? -1 : 1));
}

/** Brief YT's seam: where the yeti stands now (null while absent). */
let yetiSource: (() => { x: number; z: number } | null) | null = null;
export function setYetiSnowSource(fn: (() => { x: number; z: number } | null) | null): void {
  yetiSource = fn;
}

/** The eligible targets now, best first (from the rendered positions this frame). */
export function snowTargets(): SnowPick[] {
  const lp = runtime.localPlayer;
  if (!lp.ready) return [];
  const game = useGameStore.getState();
  const candidates: (SnowCandidate & { indoors?: boolean })[] = [];
  for (const [id, r] of runtime.remotes) {
    const p = r.render;
    if (!p || !p.visible) continue;
    candidates.push({ kind: 'player', id, x: p.x, z: p.z, indoors: !!interiorAt(p) });
  }
  const y = yetiSource?.();
  if (y) candidates.push({ kind: 'yeti', id: 'yeti', x: y.x, z: y.z });
  return selectSnowTargets({
    me: { x: lp.x, z: lp.z, rot: lp.rot, level: lp.level ?? 0, indoors: !!interiorAt(lp) },
    candidates,
    roster: st().roster,
    selfId: game.sessionId,
    blocked: new Set(game.blocked),
    profileOf: (id) => game.players[id]?.profileId,
    selfProfile: game.profile?.profileId ?? null,
  });
}

/** Snow lies on the ground (the server's gate: cover ≥ snowmanMinCover) and the server has snow play on. */
export function snowPlayPossible(): boolean {
  return !st().paused && weatherSelectors.snowOnGround(useWeatherStore.getState());
}

// --- wire ------------------------------------------------------------------------------------------------------

net.on(S2C.snowPlayers, (p) => {
  const ids = Array.isArray(p.sessionIds) ? p.sessionIds.filter((x): x is string => typeof x === 'string') : [];
  st().set({ roster: new Set(ids), paused: !!p.paused });
});
/** The last answers to this player's own requests (newest last; the e2e suite reads them). */
const recentResults: (SnowballResultPayload & { n: number })[] = [];
let resultN = 0;
net.on(S2C.snowballResult, (r) => {
  st().set({ result: { ...r, at: Date.now() } });
  recentResults.push({ action: r.action, ok: r.ok, ...(r.reason ? { reason: r.reason } : {}), ...(typeof r.on === 'boolean' ? { on: r.on } : {}), text: r.text, n: ++resultN });
  if (recentResults.length > 16) recentResults.shift();
  if (!r.ok && r.text && r.reason !== 'bad_request') useUiStore.getState().notify('info', r.text, 3000);
  // The server refused the switch (it holds the session's flag): nothing to undo locally, it is re-sent on the next join.
});
net.on(S2C.snowball, (e) => {
  if (!e || typeof e.id !== 'number') return;
  const events = [...st().events, e].slice(-EVENTS_KEPT);
  st().set({ events });
  // The invitation: decided when the ball LANDS (not when the throw is announced), within 8 m of you while
  // your own Snow play is off. The note itself shows at most once per browser (ui/SnowInviteToast.tsx).
  if (!e.flurry) setTimeout(() => maybeInvite(e), Math.max(0, Math.min(5000, e.landsAt - serverNow())));
  for (const l of throwListeners) {
    try {
      l(e);
    } catch (err) {
      console.error('[snowplay] listener failed', err);
    }
  }
});
net.onLifecycle((e) => {
  if (e === 'joined') {
    // A fresh session: the roster is the new room's; the server knows nothing of our switch yet.
    st().set({ roster: new Set(), paused: false, result: null, events: [] });
    net.send(C2S.snowPlay, { on: st().on });
  }
});
useSettingsStore.subscribe((s, prev) => {
  if (s.snowPlay !== prev.snowPlay && s.snowPlay !== st().on) st().set({ on: s.snowPlay });
});

/** Pure: does a landed throw invite this player (a real player's throw, not theirs, within 8 m, Snow play off)? */
export function snowInviteDue(e: Pick<SnowballEvent, 'from' | 'tx' | 'tz' | 'flurry'>, me: { ready: boolean; x: number; z: number }, selfId: string | null, on: boolean): boolean {
  return !on && me.ready && !e.flurry && e.from !== 'yeti' && e.from !== selfId && Math.hypot(e.tx - me.x, e.tz - me.z) <= SNOW_INVITE_RANGE;
}
function maybeInvite(e: SnowballEvent): void {
  if (snowInviteDue(e, runtime.localPlayer, useGameStore.getState().sessionId, st().on)) st().set({ invite: true });
}

/** The client's mirror of the server's pace limits (shared): a real client is never refused for pace. */
const pacer = createSnowballPacer();
/** How long the "not yet" look lasts at most (ms). */
const NOT_YET_MS = 900;
const paceStats = { sent: 0, heldBack: 0 };
const targetKey = (t: SnowballTarget) => (t.kind === 'yeti' ? 'yeti' : t.sessionId);

export const snowActions = {
  /** Switch Snow play on / off (stored in this browser, sent to the server at once). */
  setOn(on: boolean): boolean {
    useSettingsStore.getState().setSnowPlay(on);
    st().set({ on, ...(on ? { invite: false } : {}) });
    return net.send(C2S.snowPlay, { on });
  },
  /**
   * Throw at `target` (default: the best eligible target the pace limits allow now). False when nothing was
   * sent: no target, or the pacer (the server's bucket, interval and per-target minute, mirrored) says not
   * yet — then `notYetUntil` gives the controls a brief "not yet" look instead of a refusal from the server.
   */
  throwAt(target?: SnowballTarget): boolean {
    const now = Date.now();
    let t = target;
    if (!t) {
      const all = snowTargets().map((b): SnowballTarget => (b.kind === 'yeti' ? { kind: 'yeti' } : { kind: 'player', sessionId: b.id }));
      if (!all.length) return false;
      t = all.find((x) => pacer.waitMs(targetKey(x), now) === 0) ?? all[0]!;
    }
    const wait = pacer.waitMs(targetKey(t), now);
    if (wait > 0) {
      paceStats.heldBack++;
      st().set({ notYetUntil: now + Math.min(wait, NOT_YET_MS) });
      return false;
    }
    if (!net.send(C2S.snowball, { target: t })) return false;
    pacer.note(targetKey(t), now);
    paceStats.sent++;
    return true;
  },
  /** Ms until a throw at `target` may be sent (0 = now; the card shows "not yet" while > 0). */
  waitMs: (target: SnowballTarget) => pacer.waitMs(targetKey(target), Date.now()),
  dismissInvite: () => st().set({ invite: false }),
};

registerDebugSection('snowplay', () => {
  const s = st();
  return {
    on: s.on,
    paused: s.paused,
    roster: [...s.roster],
    possible: snowPlayPossible(),
    targets: snowTargets().map((t) => ({ kind: t.kind, id: t.id, d: Math.round(t.d * 100) / 100, facing: t.facing })),
    result: s.result,
    results: recentResults.slice(),
    resultN,
    events: s.events.map((e) => ({ id: e.id, from: e.from, to: e.to, at: e.at, landsAt: e.landsAt, ...(e.flurry ? { flurry: true } : {}) })),
    invite: s.invite,
    notYet: Date.now() < s.notYetUntil,
    pace: { ...paceStats },
  };
});

/** e2e: a throw through the same client path as the card (no roster check), and a raw forged message. */
registerDebugQuery('snowballThrow', (target?: SnowballTarget) => snowActions.throwAt(target));
registerDebugQuery('snowballWait', (target: SnowballTarget) => snowActions.waitMs(target));
registerDebugQuery('snowballForge', (payload: unknown) => net.send(C2S.snowball, payload as never));
