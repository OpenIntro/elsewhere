/**
 * Local player controller.
 *  - Camera-relative input → desired velocity; exponential acceleration /
 *    deceleration; smooth turning toward travel direction.
 *  - Walk by default; run with Shift (inverted by settings.runByDefault),
 *    near-full joystick deflection, or automatically for long click paths.
 *  - Click/tap paths (navigation.ts) are followed when no direct input;
 *    any keyboard/joystick input cancels the path and recentres a free camera.
 *  - Prediction uses the SAME shared resolveMovement the server validates
 *    with (slides along obstacles, follows groundHeight).
 *  - Server corrections are re-based onto the predicted position using the
 *    sent-move history, then blended visually (snap only when far off).
 *  - Seats: smooth blend into the seat pose (seat yaw, seat height) while
 *    the synced `seat` is set; moving / Space asks the server to stand. A seat
 *    that arrives after we already walked off it is never entered (no snap back).
 * Sends C2S.move at CONFIG.movement.sendRateHz while the pose changes.
 * Brief LD: a `climb` correction (the server moved us up or down a ladder) plays a 0.6 s climb along the
 * ladder (vertical first, then over onto the landing); input, paths and moves wait until it ends.
 */
import { useFrame } from '@react-three/fiber';
import { useEffect, useRef, useState } from 'react';
import type { Group } from 'three';
import { C2S, CONFIG, S2C, angleDelta, getSeat, groundHeight, isWalkable, yawOfRot, type AnimState, type LocomotionAnim } from '@elsewhere/shared';
import { clientStairs, levelStandHeight, predictMove } from '../build/stairsState.js';
import { climbBetween, climbPose, type Climb } from '../build/ladderClimb.js';
import { Character } from '../characters/index.js';
import { perfAdd } from '../game/perf.js';
import { net, registerDebugSection } from '../net/index.js';
import { useGameStore } from '../state/gameStore.js';
import { runtime } from '../state/runtime.js';
import { useSettingsStore } from '../state/settingsStore.js';
import { useUiStore } from '../state/uiStore.js';
import { cameraControls, useCameraStore } from './camera.js';
import { sampleInput, screenToWorld } from './input.js';
import { interactNow, requestStand } from './interaction.js';
import { cancelPath, nav, walkTo, withinUseRange } from './navigation.js';

const SEND_INTERVAL = 1 / CONFIG.movement.sendRateHz;
const WALK = CONFIG.movement.walkSpeed;
const RUN = CONFIG.movement.runSpeed;
/** Acceleration / deceleration rates (1/s, exponential approach). */
const ACCEL = 9;
const DECEL = 11;
/** Rotation smoothing rate (1/s). */
const TURN = CONFIG.movement.turnSpeed;
/** Corrections bigger than this snap instead of blending. */
const SNAP_DISTANCE = 4;
/** Visual correction blend rate (1/s). */
const BLEND = 9;
const RUN_THRESHOLD = (WALK + RUN) / 2;

/** Controller internals (module-level, allocation-free per frame). */
const motion = {
  vx: 0,
  vz: 0,
  /** Visual offset from the logical position (decays to 0). */
  ox: 0,
  oz: 0,
  /** Rendered root height (smoothed: seats, steps). */
  ry: 0,
  ryInit: false,
  sendAcc: 0,
  forceSend: false,
  lastSentX: NaN,
  lastSentZ: NaN,
  lastSentAnim: 'idle' as LocomotionAnim,
  lastSentRot: 0,
  /** Seat we are blending into ('' = none). */
  seatRef: '',
  /** A seat the server put us on after we had already walked off (we never enter it; '' = none). */
  leaving: '',
  /** While leaving: the stand's exit teleport (seq <= leaveSeq, before leaveUntil) is not applied. */
  leaveSeq: -1,
  leaveUntil: 0,
  /** Stuck detection for path following. */
  stuckT: 0,
  stuckX: 0,
  stuckZ: 0,
  replans: 0,
  pathVersion: -1,
  frozen: false,
  /** Brief LD: the ladder climb being drawn (null: none). */
  climb: null as Climb | null,
};

/** Recent sent moves (seq → predicted position) for correction re-basing. */
const HISTORY = 64;
const histSeq = new Int32Array(HISTORY).fill(-1);
const histX = new Float32Array(HISTORY);
const histZ = new Float32Array(HISTORY);

function resetMotion(): void {
  motion.vx = motion.vz = motion.ox = motion.oz = 0;
  motion.ryInit = false;
  motion.sendAcc = 0;
  motion.forceSend = true;
  motion.lastSentX = motion.lastSentZ = NaN;
  motion.seatRef = '';
  motion.leaving = '';
  motion.leaveSeq = -1;
  motion.leaveUntil = 0;
  motion.climb = null;
  histSeq.fill(-1);
  cancelPath();
}

/** How far from the seat the player must be, when the seat reaches us, to count as having walked off. */
export const SEAT_LEAVE_DISTANCE = 0.15;

/**
 * The server seated us (synced `seat` just appeared) while we are steering away from it (keys,
 * joystick or a new path) and are no longer at it: we walked off before we knew we sat. We then
 * never enter that seat; we ask to stand and keep walking (see `motion.leaving`).
 */
export function walksOffSeat(seat: { x: number; z: number }, at: { x: number; z: number }, steering: boolean): boolean {
  return steering && Math.hypot(at.x - seat.x, at.z - seat.z) > SEAT_LEAVE_DISTANCE;
}

/** Start (or keep) walking off `seatRef`: the stand sent so far was sent at or before `seq`. */
export function leaveSeat(seatRef: string, seq: number, nowMs: number): void {
  motion.leaving = seatRef;
  motion.leaveSeq = seq;
  motion.leaveUntil = nowMs + 2000;
}

export function applyCorrection(c: { x: number; z: number; y: number; seq: number; reason: string; level?: number }, nowMs = performance.now()): void {
  const lp = runtime.localPlayer;
  if (!lp.ready) return;
  if (c.reason === 'seated') return; // pose is driven by the seat while seated
  if (c.reason === 'teleport' && c.seq <= motion.leaveSeq && nowMs < motion.leaveUntil) {
    // The exit of a seat we walked off before we knew we sat: snapping there is the pull-back.
    // The server validates our next move from that exit, so just tell it where we are now.
    motion.forceSend = true;
    return;
  }
  if (c.reason === 'climb') {
    // Brief LD: up or down a ladder — the server has us at the other end already; draw the climb there.
    const from = { x: lp.x, z: lp.z };
    lp.x = c.x;
    lp.z = c.z;
    lp.level = c.level ?? 0;
    lp.y = levelStandHeight(c.x, c.z, lp.level);
    motion.ox = motion.oz = 0;
    motion.vx = motion.vz = 0;
    motion.climb = climbBetween(from, lp, nowMs);
    if (motion.climb) lp.rot = yawOfRot(motion.climb.ladder.rot) + Math.PI; // facing the rungs
    else motion.ryInit = false;
    cancelPath();
    motion.forceSend = true;
    return;
  }
  let tx = c.x;
  let tz = c.z;
  // Brief ST: the server's level comes with the correction (absent: the ground).
  let level = c.level ?? 0;
  const slot = c.seq % HISTORY;
  if (c.reason !== 'teleport' && histSeq[slot] === c.seq) {
    // Re-base: keep the movement predicted since that seq, shifted by the server's delta,
    // and re-run it through collision from the authoritative point.
    const rebased = predictMove({ x: c.x, z: c.z }, { x: lp.x + (c.x - histX[slot]!), z: lp.z + (c.z - histZ[slot]!) }, level);
    tx = rebased.at.x;
    tz = rebased.at.z;
    level = rebased.level;
  }
  const err = Math.hypot(tx - lp.x, tz - lp.z);
  if (err > SNAP_DISTANCE) {
    motion.ox = motion.oz = 0;
    motion.ryInit = false;
  } else {
    motion.ox += lp.x - tx;
    motion.oz += lp.z - tz;
  }
  lp.x = tx;
  lp.z = tz;
  lp.level = level;
  lp.y = level || clientStairs().length ? levelStandHeight(tx, tz, level) : groundHeight(tx, tz);
  if (c.reason === 'teleport' || err > SNAP_DISTANCE) {
    motion.vx = motion.vz = 0;
    if (err > SNAP_DISTANCE) cancelPath();
  }
  // Make sure the server hears our (re-based) position promptly.
  motion.forceSend = true;
}

function locomotionFor(speed: number, prev: LocomotionAnim): LocomotionAnim {
  // Hysteresis so the anim doesn't flicker at thresholds.
  if (prev === 'idle') return speed > 0.35 ? (speed > RUN_THRESHOLD ? 'run' : 'walk') : 'idle';
  if (speed < 0.2) return 'idle';
  if (prev === 'run') return speed < RUN_THRESHOLD - 0.4 ? 'walk' : 'run';
  return speed > RUN_THRESHOLD + 0.2 ? 'run' : 'walk';
}

const ONE_SHOTS: readonly AnimState[] = ['wave', 'dance', 'interact'];
/** One-shots that layer over the seated pose (the Character keeps the sit base for these). */
const SEATED_ONE_SHOTS: readonly AnimState[] = ['wave', 'interact'];

export function LocalPlayer() {
  const sessionId = useGameStore((s) => s.sessionId);
  const me = useGameStore((s) => (s.sessionId ? s.players[s.sessionId] : undefined));
  const group = useRef<Group>(null);
  const [anim, setAnim] = useState<AnimState>('idle');
  const animRef = useRef<AnimState>('idle');

  useEffect(() => {
    const offs = [
      net.on(S2C.correction, applyCorrection),
      net.onLifecycle((e) => {
        if (e === 'joined') resetMotion();
        if (e === 'resumed') motion.forceSend = true;
      }),
    ];
    const vis = () => {
      if (document.visibilityState === 'visible') {
        // Resync once on return instead of replaying anything.
        motion.sendAcc = 0;
        motion.forceSend = true;
      } else {
        motion.vx = motion.vz = 0;
      }
    };
    document.addEventListener('visibilitychange', vis);
    registerDebugSection('motion', () => ({
      vx: motion.vx,
      vz: motion.vz,
      offset: Math.hypot(motion.ox, motion.oz),
      seat: motion.seatRef,
      level: runtime.localPlayer.level ?? 0, // Brief ST
      climbing: !!motion.climb, // Brief LD
      y: runtime.localPlayer.y,
      path: nav.goal
        ? {
            goal: nav.goal,
            exact: nav.exact,
            remaining: nav.points.length - nav.index,
            run: nav.run,
            points: nav.points.slice(nav.index),
          }
        : null,
    }));
    return () => {
      for (const o of offs) o();
      document.removeEventListener('visibilitychange', vis);
    };
  }, []);

  useFrame((_, rawDt) => {
    const tPerf = performance.now();
    try {
      localFrame(rawDt);
    } finally {
      perfAdd('local', performance.now() - tPerf);
    }
  });

  function localFrame(rawDt: number): void {
    const lp = runtime.localPlayer;
    const g = group.current;
    if (!lp.ready || !sessionId) {
      if (g) g.visible = lp.ready;
      return;
    }
    // Simulate the real elapsed time (sub-stepped) so a slow device still moves at true speed;
    // a gap > 2 s (tab was hidden, debugger, GC storm) is treated as a pause, not a teleport.
    const frameDt = rawDt > 2 ? 1 / 60 : rawDt;
    const steps = Math.max(1, Math.ceil(frameDt / 0.05));
    const dt = frameDt / steps;
    const game = useGameStore.getState();
    const info = game.players[sessionId];
    const live = game.connection === 'connected';
    const input = sampleInput();
    const mag = Math.hypot(input.moveX, input.moveY);
    const manual = mag > 0.08;
    // Seated by the server after we already walked off (moves sent before we knew): never enter it.
    const syncedSeat = info?.seat ?? '';
    if (motion.leaving && motion.leaving !== syncedSeat) motion.leaving = '';
    if (syncedSeat && syncedSeat !== motion.seatRef && !motion.leaving) {
      const s = getSeat(syncedSeat);
      if (s && walksOffSeat(s.position, lp, manual || !!nav.goal)) leaveSeat(syncedSeat, lp.seq, performance.now());
    }
    if (motion.leaving) {
      requestStand(); // throttled; retried until the seat clears
      leaveSeat(motion.leaving, lp.seq, performance.now());
    }
    const seatRef = motion.leaving ? '' : syncedSeat;
    const seat = seatRef ? getSeat(seatRef) : null;

    // --- Brief LD: a ladder climb plays out before anything else moves us ------------------------
    if (motion.climb) {
      const pose = climbPose(motion.climb, performance.now());
      if (pose) {
        if (nav.goal) cancelPath();
        lp.vx = lp.vz = lp.speed = 0;
        motion.ry = pose.y;
        motion.ryInit = true;
        if (g) {
          g.visible = true;
          g.position.set(pose.x, pose.y, pose.z);
          g.rotation.y = lp.rot;
        }
        if (animRef.current !== 'walk') {
          animRef.current = 'walk';
          setAnim('walk');
        }
        return;
      }
      motion.climb = null;
      motion.ry = levelStandHeight(lp.x, lp.z, lp.level ?? 0);
    }

    if (manual) {
      if (nav.goal) cancelPath();
      if (useCameraStore.getState().free) cameraControls.recenter();
      if (useUiStore.getState().playerMenu) useUiStore.getState().closePlayerMenu();
    }

    // --- Seat handling -----------------------------------------------------
    if (seatRef !== motion.seatRef) {
      const prevSeat = motion.seatRef ? getSeat(motion.seatRef) : null;
      motion.seatRef = seatRef;
      if (seat) {
        // Blend from where we are into the seat (server teleported us there).
        motion.ox += lp.x - seat.position.x;
        motion.oz += lp.z - seat.position.z;
        lp.x = seat.position.x;
        lp.z = seat.position.z;
        motion.vx = motion.vz = 0;
        cancelPath();
      } else if (prevSeat && isWalkable(prevSeat.exit)) {
        // Stood up: step out to the seat's exit point (server teleports there too).
        motion.ox += lp.x - prevSeat.exit.x;
        motion.oz += lp.z - prevSeat.exit.z;
        lp.x = prevSeat.exit.x;
        lp.z = prevSeat.exit.z;
        motion.forceSend = true;
      }
    }

    let speed = 0;
    let ground = lp.y;
    for (let step = 0; step < steps; step++) {
      let desiredX = 0;
      let desiredZ = 0;
      let running = false;
      if (seat) {
        if (manual || nav.goal) requestStand();
        lp.x = seat.position.x;
        lp.z = seat.position.z;
      } else if (!live) {
        // Reconnecting: hold still (no stale moves).
      } else if (manual) {
        const dir = screenToWorld(input.moveX / mag, input.moveY / mag);
        const runDefault = useSettingsStore.getState().controls.runByDefault;
        running = input.source === 'touch' ? mag > 0.92 || (runDefault && mag > 0.6) : runDefault ? !input.run : input.run;
        const analog = input.source === 'touch' ? Math.min(1, mag / 0.85) : 1;
        const speed = running ? RUN : WALK * Math.max(0.35, analog);
        desiredX = dir.x * speed;
        desiredZ = dir.z * speed;
      } else if (nav.goal) {
        // Follow the path.
        if (nav.version !== motion.pathVersion) {
          motion.pathVersion = nav.version;
          motion.stuckT = 0;
          motion.stuckX = lp.x;
          motion.stuckZ = lp.z;
          motion.replans = 0;
        }
        const near = nav.arriveNear;
        if (near && Math.hypot(near.x - lp.x, near.z - lp.z) <= nav.arriveRadius) {
          arrive();
        } else {
          let wp = nav.points[nav.index];
          while (wp) {
            const last = nav.index === nav.points.length - 1;
            const d = Math.hypot(wp.x - lp.x, wp.z - lp.z);
            if (d > (last ? 0.12 : 0.45)) break;
            nav.index++;
            wp = nav.points[nav.index];
          }
          if (!wp) {
            arrive();
          } else {
            const dx = wp.x - lp.x;
            const dz = wp.z - lp.z;
            const d = Math.hypot(dx, dz);
            running = nav.run;
            let speed = running ? RUN : WALK;
            // Ease into the final point.
            const toGoal = Math.hypot(nav.goal.x - lp.x, nav.goal.z - lp.z);
            if (nav.index === nav.points.length - 1) speed *= Math.min(1, Math.max(0.3, toGoal / (running ? 2.2 : 1.2)));
            desiredX = (dx / d) * speed;
            desiredZ = (dz / d) * speed;
            // Stuck detection: replan once, then give up.
            motion.stuckT += dt;
            if (motion.stuckT > 0.7) {
              const moved = Math.hypot(lp.x - motion.stuckX, lp.z - motion.stuckZ);
              motion.stuckT = 0;
              motion.stuckX = lp.x;
              motion.stuckZ = lp.z;
              if (moved < 0.25) {
                if (motion.replans++ < 1 && nav.goal) {
                  const goal = nav.goal;
                  const opts = {
                    onArrive: nav.onArrive,
                    run: nav.run,
                    arriveRadius: nav.arriveRadius,
                    level: nav.goalLevel,
                    ...(nav.arriveNear ? { arriveNear: nav.arriveNear } : {}),
                  };
                  if (!walkTo(goal, opts)) cancelPath();
                  motion.pathVersion = nav.version;
                } else if (nav.onArrive?.kind === 'interact' && withinUseRange(nav.onArrive.id, lp)) {
                  // Stuck against a wall short of the target but where the interact key works: use it.
                  arrive();
                } else {
                  cancelPath();
                }
              }
            }
          }
        }
      }

      // --- Integrate ----------------------------------------------------------
      if (!seat) {
        const wantFaster = desiredX * desiredX + desiredZ * desiredZ > motion.vx * motion.vx + motion.vz * motion.vz;
        const k = 1 - Math.exp(-dt * (wantFaster ? ACCEL : DECEL));
        motion.vx += (desiredX - motion.vx) * k;
        motion.vz += (desiredZ - motion.vz) * k;
        if (desiredX === 0 && desiredZ === 0 && motion.vx * motion.vx + motion.vz * motion.vz < 0.0025) motion.vx = motion.vz = 0;
        if (motion.vx !== 0 || motion.vz !== 0) {
          const step = predictMove({ x: lp.x, z: lp.z }, { x: lp.x + motion.vx * dt, z: lp.z + motion.vz * dt }, lp.level ?? 0);
          const next = step.at;
          lp.level = step.level;
          // Velocity becomes what actually happened (sliding along walls loses the blocked component).
          if (dt > 0) {
            motion.vx = (next.x - lp.x) / dt;
            motion.vz = (next.z - lp.z) / dt;
          }
          lp.x = next.x;
          lp.z = next.z;
        }
      } else {
        motion.vx = motion.vz = 0;
      }
      speed = Math.hypot(motion.vx, motion.vz);
      lp.vx = motion.vx;
      lp.vz = motion.vz;
      lp.speed = speed;

      // Facing.
      if (seat) {
        lp.rot += angleDelta(lp.rot, seat.yaw) * (1 - Math.exp(-dt * 8));
      } else if (speed > 0.15) {
        const targetYaw = Math.atan2(motion.vx, motion.vz);
        lp.rot += angleDelta(lp.rot, targetYaw) * (1 - Math.exp(-dt * TURN));
      }
      lp.anim = seat ? 'idle' : locomotionFor(speed, lp.anim);
      ground = groundHeight(lp.x, lp.z);
      lp.y = levelStandHeight(lp.x, lp.z, lp.level ?? 0);
      void running;
      maybeSend(lp, live, !!seat, dt);
    }

    // --- Render -------------------------------------------------------------
    const bk = Math.exp(-frameDt * BLEND);
    motion.ox *= bk;
    motion.oz *= bk;
    if (Math.abs(motion.ox) < 1e-4) motion.ox = 0;
    if (Math.abs(motion.oz) < 1e-4) motion.oz = 0;
    const targetY = seat ? ground + seat.height : levelStandHeight(lp.x, lp.z, lp.level ?? 0);
    if (!motion.ryInit) {
      motion.ry = targetY;
      motion.ryInit = true;
    }
    // Follow the terrain tightly while walking, ease into / out of seats.
    motion.ry += (targetY - motion.ry) * (1 - Math.exp(-frameDt * (seat || Math.abs(targetY - motion.ry) > 0.25 ? 10 : 30)));
    if (g) {
      g.visible = true;
      g.position.set(lp.x + motion.ox, motion.ry, lp.z + motion.oz);
      g.rotation.y = lp.rot;
    }

    // Display anim: seat (a seated wave/interact plays as the upper-body one-shot over the sit base,
    // see characters/animation.ts) › moving › server one-shot (wave/dance) › idle.
    const serverAnim = info?.anim ?? 'idle';
    const display: AnimState = seat ? (SEATED_ONE_SHOTS.includes(serverAnim) ? serverAnim : 'sit') : speed > 0.3 ? lp.anim : ONE_SHOTS.includes(serverAnim) ? serverAnim : lp.anim;
    if (display !== animRef.current) {
      animRef.current = display;
      setAnim(display);
    }
  }

  if (!me) return null;
  return (
    <group ref={group} name="local-player">
      <Character appearance={me.appearance} anim={anim} animSeq={me.animSeq} held={me.held} />
    </group>
  );
}

/** Send C2S.move at CONFIG.movement.sendRateHz of SIMULATED time (called per sub-step). */
function maybeSend(lp: typeof runtime.localPlayer, live: boolean, seated: boolean, dt: number): void {
  motion.sendAcc += dt;
  if (live && !seated) {
    const changed = lp.x !== motion.lastSentX || lp.z !== motion.lastSentZ || lp.anim !== motion.lastSentAnim || Math.abs(angleDelta(lp.rot, motion.lastSentRot)) > 0.15;
    if ((changed && motion.sendAcc >= SEND_INTERVAL) || motion.forceSend) {
      motion.sendAcc = 0;
      lp.seq += 1;
      if (
        net.send(C2S.move, {
          x: lp.x,
          z: lp.z,
          rot: lp.rot,
          anim: lp.anim,
          seq: lp.seq,
          level: lp.level ?? 0, // Brief ST: never trusted; a different server level answers with a correction
        })
      ) {
        const slot = lp.seq % HISTORY;
        histSeq[slot] = lp.seq;
        histX[slot] = lp.x;
        histZ[slot] = lp.z;
        motion.lastSentX = lp.x;
        motion.lastSentZ = lp.z;
        motion.lastSentAnim = lp.anim;
        motion.lastSentRot = lp.rot;
        motion.forceSend = false;
      }
    }
  }
}

function arrive(): void {
  const action = nav.onArrive;
  cancelPath();
  if (!action) return;
  if (action.kind === 'interact') interactNow(action.id);
  else useUiStore.getState().openPlayerMenu(action.sessionId, 'pointer');
}
