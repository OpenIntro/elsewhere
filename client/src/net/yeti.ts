/**
 * Brief YT: the wild snow yeti on the client. The server decides where it is and what it does
 * (server/src/yeti); this holds its latest S2C.yeti payload (one leg, its facing, mood and phase) and
 * computes the pose from it with `yetiPoseAt(payload, serverNow())`, so every client shows it in the same
 * place at the same server time — including a client that joins or resyncs mid-walk.
 *
 * It is a creature of the world, never a player: it is never in `players`, any count, any list or the
 * player card; the only things a player can do towards it are wave (C2S.yeti {action:'wave'}) and, with
 * Snow play, throw a snowball (Brief SF).
 *
 * Read-only `snapshot().yeti` for the e2e suite.
 */
import { create } from 'zustand';
import {
  C2S,
  S2C,
  yetiEmergence,
  yetiPoseAt,
  yetiWaveGateAnswered,
  yetiWaveGateNew,
  yetiWaveGateSent,
  yetiWaveWaitMs,
  type YetiMood,
  type YetiPayload,
  type YetiPhase,
  type YetiResultPayload,
  type YetiWaveGate,
} from '@elsewhere/shared';
import { serverNow } from '../state/gameStore.js';
import { useUiStore } from '../state/uiStore.js';
import { net } from './connection.js';
import { registerDebugQuery, registerDebugSection } from './debug.js';
import { setYetiSnowSource } from './snowplay.js';

export interface YetiState {
  payload: YetiPayload | null;
  /** Client ms the payload arrived. */
  receivedAt: number;
  result: (YetiResultPayload & { at: number }) | null;
  set(patch: Partial<Omit<YetiState, 'set'>>): void;
}

export const useYetiStore = create<YetiState>((set) => ({
  payload: null,
  receivedAt: 0,
  result: null,
  set: (patch) => set(patch),
}));
const st = () => useYetiStore.getState();

export interface YetiNow {
  present: boolean;
  x: number;
  z: number;
  yaw: number;
  moving: boolean;
  mood: YetiMood;
  moodSeq: number;
  phase: YetiPhase;
  /** 0..1 out of the snow (rising / sinking); 1 = fully up. */
  emergence: number;
}

/** Pure: the pose a payload gives at a server time (null while absent). */
export function yetiNowFrom(p: YetiPayload | null, serverMs: number): YetiNow | null {
  if (!p || p.phase === 'absent') return null;
  const pose = yetiPoseAt(p, serverMs);
  return { present: true, x: pose.x, z: pose.z, yaw: pose.yaw, moving: pose.moving, mood: p.mood, moodSeq: p.moodSeq, phase: p.phase, emergence: yetiEmergence(p, serverMs) };
}

/** Where the yeti is now on this client (from the server's leg and the server clock), or null while absent. */
export function yetiNow(): YetiNow | null {
  return yetiNowFrom(st().payload, serverNow());
}

/** Visible and up (not absent, not sunk into the snow): the only time it can be waved at or targeted. */
export function yetiTargetable(): YetiNow | null {
  const y = yetiNow();
  return y && y.emergence > 0.5 && !(y.phase === 'leaving') ? y : null;
}

// Brief SF's snowball target selection reads where the yeti stands from here.
setYetiSnowSource(() => {
  const y = yetiNow();
  return y && y.emergence > 0.5 ? { x: y.x, z: y.z } : null;
});

/** Mood listeners (the model restarts its gesture, the sound plays). */
const moodListeners = new Set<(p: YetiPayload, prev: YetiPayload | null) => void>();
export function onYetiPayload(fn: (p: YetiPayload, prev: YetiPayload | null) => void): () => void {
  moodListeners.add(fn);
  return () => void moodListeners.delete(fn);
}

function valid(p: unknown): p is YetiPayload {
  if (!p || typeof p !== 'object') return false;
  const o = p as Record<string, unknown>;
  return ['fromX', 'fromZ', 'toX', 'toZ', 'startAt', 'endAt', 'yaw', 'moodSeq', 'moodUntil', 'serverTime'].every((k) => typeof o[k] === 'number' && Number.isFinite(o[k])) && typeof o.phase === 'string' && typeof o.mood === 'string';
}

/** Payloads received (the e2e suite reads the count). */
let received = 0;
net.on(S2C.yeti, (p) => {
  if (!valid(p)) return;
  received++;
  const prev = st().payload;
  st().set({ payload: p, receivedAt: Date.now() });
  for (const l of moodListeners) {
    try {
      l(p, prev);
    } catch (err) {
      console.error('[yeti] listener failed', err);
    }
  }
});

const recentResults: (YetiResultPayload & { n: number })[] = [];
let resultN = 0;
net.on(S2C.yetiResult, (r) => {
  if (r.action === 'wave') gate = yetiWaveGateAnswered(gate, performance.now(), serverNow(), r);
  st().set({ result: { ...r, at: Date.now() } });
  recentResults.push({ action: r.action, ok: r.ok, ...(r.reason ? { reason: r.reason } : {}), text: r.text, ...(r.keepsake ? { keepsake: true } : {}), n: ++resultN });
  if (recentResults.length > 16) recentResults.shift();
  // Everything the toast says is the server's answer (rule N5).
  if (r.text && r.reason !== 'bad_request') useUiStore.getState().notify('info', r.text, r.keepsake ? 5000 : 3000);
});

/**
 * The server's wave limits, mirrored (shared `yetiWaveWaitMs`): no wave while the last one is unanswered,
 * while the yeti is busy or in its gaps, or faster than the server's bucket refills — so pressing E or the
 * action button again and again never earns a real player a rate-limit strike (or, at eight, a chat mute).
 */
let gate: YetiWaveGate = yetiWaveGateNew(performance.now());
let held = 0;

/** Ms until a wave may go out from this client (0: now). The prompt reads "Not yet" while it is above 0. */
export function yetiWaveWait(): number {
  return yetiWaveWaitMs(gate, performance.now(), serverNow(), st().payload);
}

export const yetiActions = {
  /** Wave at the yeti (the server decides whether it waves back). False when nothing was sent (not yet, or offline). */
  wave(): boolean {
    if (yetiWaveWait() > 0) {
      held++;
      return false;
    }
    if (!net.send(C2S.yeti, { action: 'wave' })) return false;
    gate = yetiWaveGateSent(gate, performance.now());
    return true;
  },
};

registerDebugSection('yeti', () => {
  const p = st().payload;
  const now = serverNow();
  const y = yetiNowFrom(p, now);
  return {
    payload: p,
    serverNow: now,
    pose: y,
    received,
    result: st().result,
    results: recentResults.slice(),
    resultN,
    /** The wave gate: ms until a wave may go out, and presses it held back. */
    waveWaitMs: yetiWaveWait(),
    held,
  };
});

/** e2e: the pose at a given server time (two clients compare at the same instant); a raw forged message. */
registerDebugQuery('yetiPoseAt', (serverMs: number) => yetiNowFrom(st().payload, serverMs));
registerDebugQuery('yetiWave', () => yetiActions.wave());
registerDebugQuery('yetiForge', (payload: unknown) => net.send(C2S.yeti, payload as never));
