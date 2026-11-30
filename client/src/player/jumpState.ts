/**
 * Brief JP: the client's jump switch and jump requests.
 *  - `jumpEnabled()`: PLAYER_JUMP as the server said in `welcome.jump` (absent: on). Off: Space and a
 *    double-tap do nothing (Space still stands you up from a seat).
 *  - `requestJump(yaw?)`: Space (interaction.ts) and a double-tap (PlayerSystems) ask for a jump; the
 *    local player takes the request on its next frame (LocalPlayer), predicts the hop with the shared
 *    `planJump` and sends `C2S.jump`. The server decides where the jump really lands.
 */
import { S2C, jumpArcY } from '@elsewhere/shared';
import { net } from '../net/index.js';

let enabled = true;
net.on(S2C.welcome, (w) => {
  enabled = w.jump !== false;
});

export function jumpEnabled(): boolean {
  return enabled;
}
export function setJumpEnabled(on: boolean): void {
  enabled = on;
}

/** Brief JP (debug hook): the last few world taps that walked or jumped, and whether each one took. */
export const tapLog: { route: 'walk' | 'jump'; ok: boolean; at: number }[] = [];
export function noteTap(route: 'walk' | 'jump', ok: boolean): void {
  tapLog.push({ route, ok, at: Math.round(performance.now()) });
  if (tapLog.length > 8) tapLog.shift();
}

/** A request older than this when the local player looks at it is dropped (a hidden tab, a long frame). */
const STALE_MS = 400;
let pending: { yaw: number | null; at: number } | null = null;

/** Ask for a jump along `yaw` (default: the way you face). Ignored with jumping switched off. */
export function requestJump(yaw: number | null = null, now = performance.now()): boolean {
  if (!enabled) return false;
  pending = { yaw: yaw !== null && Number.isFinite(yaw) ? yaw : null, at: now };
  return true;
}

/** The pending request (taken once), or null. */
export function takeJumpRequest(now = performance.now()): { yaw: number | null } | null {
  const p = pending;
  pending = null;
  if (!p || !enabled || now - p.at > STALE_MS) return null;
  return { yaw: p.yaw };
}

/** Brief JP: a hop from (x0, y0, z0) to (x1, y1, z1), `apex` above the takeoff, drawn from `start` for `dur` ms. */
export interface Hop {
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
  apex: number;
  start: number;
  dur: number;
}

/** Brief JP: the hop's pose at `now` (null once it has landed). */
export function hopPose(h: Hop, now: number): { x: number; y: number; z: number } | null {
  const u = (now - h.start) / h.dur;
  if (!(u < 1)) return null;
  const k = Math.max(0, u);
  return { x: h.x0 + (h.x1 - h.x0) * k, y: jumpArcY(k, h.y0, h.y1, h.apex), z: h.z0 + (h.z1 - h.z0) * k };
}
