/**
 * Renders every non-local player at its interpolated pose (per-frame via refs).
 *  - Pose from net/ snapshot interpolation (render delay, capped
 *    extrapolation, teleport snap); smoothed rotation.
 *  - Locomotion anim derived from the interpolated speed (matches what you
 *    see, not the 120 ms-early synced anim); server one-shots (wave, dance,
 *    interact) and `sit` come from the synced anim / animSeq.
 *  - Seats: blend into seat pose (seat position at groundHeight + height,
 *    facing seat yaw) and back out.
 *  - Join: scale/rise in. Leave: kept for a moment and scaled/sunk out.
 *  - Publishes the drawn pose in runtime.remotes[id].render (labels,
 *    targeting, picking, audio read it).
 * Shadows only for players near the camera focus (cheap with 50 remotes).
 * Brief LD: a remote who climbs a ladder arrives at the other end in one patch (a storey up or down);
 * that patch starts the same 0.6 s climb the climber sees (up the rungs, then onto the landing), so
 * nobody is drawn passing through a floor.
 * Brief JP: a new `jump` (synced anim `jump` with a new animSeq; the synced position is already the
 * landing) draws the hop's arc from where they were drawn to the landing (on a top, or the ground),
 * with the jump pose and the jump / land sounds.
 */
import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useRef, useState } from 'react';
import type { Group } from 'three';
import { CONFIG, angleDelta, getSeat, groundHeight, jumpArc, yawOfRot, type AnimState } from '@elsewhere/shared';
import { audio } from '../audio/index.js';
import { hopPose, type Hop } from '../player/jumpState.js';
import { standHeight } from '../build/surface.js';
import { climbBetween, climbPose, type Climb } from '../build/ladderClimb.js';
import { Character } from '../characters/index.js';
import { sampleRemote } from '../net/index.js';
import { useGameStore, type PlayerInfo } from '../state/gameStore.js';
import { runtime, type Pose, type RemoteRenderState } from '../state/runtime.js';
import { useShallow } from 'zustand/react/shallow';
import { perfAdd } from './perf.js';

const APPEAR_MS = 380;
const LEAVE_MS = 450;
const SHADOW_RADIUS = 22;
const RUN_THRESHOLD = (CONFIG.movement.walkSpeed + CONFIG.movement.runSpeed) / 2;
const SERVER_ANIMS: readonly AnimState[] = ['sit', 'wave', 'dance', 'interact'];

function easeOutBack(t: number): number {
  const c1 = 1.4;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function locomotion(speed: number, prev: AnimState): AnimState {
  const p = prev === 'walk' || prev === 'run' ? prev : 'idle';
  if (p === 'idle') return speed > 0.45 ? (speed > RUN_THRESHOLD ? 'run' : 'walk') : 'idle';
  if (speed < 0.25) return 'idle';
  if (p === 'run') return speed < RUN_THRESHOLD - 0.5 ? 'walk' : 'run';
  return speed > RUN_THRESHOLD + 0.3 ? 'run' : 'walk';
}

const RemotePlayer = memo(function RemotePlayer({ id, cached, leavingAt }: { id: string; cached: PlayerInfo; leavingAt: number }) {
  const live = useGameStore((s) => s.players[id]) as PlayerInfo | undefined;
  const info = live ?? cached;
  const group = useRef<Group>(null);
  const inner = useRef<Group>(null);
  const sample = useRef<Pose>({ x: 0, y: 0, z: 0, rot: 0 });
  const rs = useRef<RemoteRenderState>({
    x: 0,
    y: 0,
    z: 0,
    rot: 0,
    speed: 0,
    visible: false,
  });
  const st = useRef({
    init: false,
    teleportSeq: -1,
    mountedAt: performance.now(),
    px: 0,
    pz: 0,
    seatBlend: 0,
    shadowCheck: 0,
    anim: 'idle' as AnimState,
    /** Brief LD: the newest snapshot seen (a climb is a storey's jump between two of them) and the climb drawn. */
    lastT: -1,
    lastX: 0,
    lastY: 0,
    lastZ: 0,
    climb: null as Climb | null,
    /** Brief JP: the jump (animSeq) last seen and the hop being drawn. */
    jumpSeq: info.animSeq,
    hop: null as Hop | null,
  });
  const infoRef = useRef(info);
  infoRef.current = info;
  const [anim, setAnim] = useState<AnimState>(info.anim === 'sit' ? 'sit' : 'idle');
  const [shadow, setShadow] = useState(true);

  useFrame((_, rawDt) => {
    const g = group.current;
    const ig = inner.current;
    if (!g || !ig) return;
    const t0 = performance.now();
    try {
      frameBody(g, ig, rawDt);
    } finally {
      perfAdd('remotes', performance.now() - t0);
    }
  });
  function frameBody(g: Group, ig: Group, rawDt: number): void {
    const dt = Math.min(rawDt, 0.1);
    const now = performance.now();
    const s = st.current;
    const r = runtime.remotes.get(id);
    const out = rs.current;
    const cur = infoRef.current;
    const seat = cur.seat ? getSeat(cur.seat) : null;

    const has = r ? sampleRemote(id, sample.current, now) : false;
    // Brief LD: a new snapshot a storey above or below the last one, between a ladder's two spots: a climb.
    const newest = r?.buffer[r.buffer.length - 1];
    if (newest && newest.t !== s.lastT) {
      if (s.lastT >= 0 && Math.abs(newest.y - s.lastY) > 1) {
        const c = climbBetween({ x: s.lastX, z: s.lastZ }, newest, now);
        if (c) s.climb = c;
      }
      s.lastT = newest.t;
      s.lastX = newest.x;
      s.lastY = newest.y;
      s.lastZ = newest.z;
    }
    const climbing = s.climb ? climbPose(s.climb, now) : null;
    if (s.climb && !climbing) s.climb = null;
    // Brief JP: a new jump starts the arc from where we draw them; it lands where the server has them.
    if (cur.animSeq !== s.jumpSeq) {
      s.jumpSeq = cur.animSeq;
      if (cur.anim === 'jump' && s.init && newest && !climbing && !seat) {
        const y1 = standHeight(newest.x, newest.z, newest.y);
        const arc = jumpArc(y1 - out.y);
        s.hop = { x0: out.x, y0: out.y, z0: out.z, x1: newest.x, y1, z1: newest.z, apex: arc.apex, start: now, dur: arc.durationMs };
        audio.playSfx('jump', { x: out.x, y: out.y, z: out.z }, { gain: 0.5 });
      }
    }
    if (s.hop && newest) {
      // The landing may reach us a patch after the anim: keep aiming at the newest synced position.
      s.hop.x1 = newest.x;
      s.hop.z1 = newest.z;
      s.hop.y1 = standHeight(newest.x, newest.z, newest.y);
      s.hop.apex = Math.max(s.hop.apex, jumpArc(s.hop.y1 - s.hop.y0).apex);
    }
    const hopping = s.hop && !climbing ? hopPose(s.hop, now) : null;
    if (s.hop && !hopping) {
      audio.playSfx('land', { x: s.hop.x1, y: s.hop.y1, z: s.hop.z1 }, { gain: 0.5 });
      s.hop = null;
    }
    if (has && hopping && s.init) {
      out.x = hopping.x;
      out.y = hopping.y;
      out.z = hopping.z;
      out.rot += angleDelta(out.rot, sample.current.rot) * (1 - Math.exp(-dt * CONFIG.movement.turnSpeed));
      out.speed = 0;
      s.px = out.x;
      s.pz = out.z;
      s.teleportSeq = r!.teleportSeq ?? 0;
    } else if (has && climbing && s.init) {
      out.x = climbing.x;
      out.y = climbing.y;
      out.z = climbing.z;
      out.rot += angleDelta(out.rot, yawOfRot(s.climb!.ladder.rot) + Math.PI) * (1 - Math.exp(-dt * CONFIG.movement.turnSpeed));
      out.speed = 1;
      s.px = out.x;
      s.pz = out.z;
      s.teleportSeq = r!.teleportSeq ?? 0;
    } else if (has) {
      const p = sample.current;
      const snap = !s.init || (r!.teleportSeq ?? 0) !== s.teleportSeq;
      s.teleportSeq = r!.teleportSeq ?? 0;
      // Seat blend factor (eases in/out so sitting down never pops).
      s.seatBlend += ((seat ? 1 : 0) - s.seatBlend) * (1 - Math.exp(-dt * 9));
      if (snap) s.seatBlend = seat ? 1 : 0;
      let tx = p.x;
      let ty = standHeight(p.x, p.z, p.y);
      let tz = p.z;
      let trot = p.rot;
      if (seat) {
        const sy = groundHeight(seat.position.x, seat.position.z) + seat.height;
        const b = s.seatBlend;
        tx = p.x + (seat.position.x - p.x) * b;
        tz = p.z + (seat.position.z - p.z) * b;
        ty = p.y + (sy - p.y) * b;
        trot = seat.yaw;
      } else if (s.seatBlend > 0.01) {
        // Standing up: the interpolated pose already moves to the exit point; just ease height.
        ty = standHeight(p.x, p.z, p.y);
      }
      if (snap) {
        out.x = tx;
        out.y = ty;
        out.z = tz;
        out.rot = trot;
        out.speed = 0;
        s.px = tx;
        s.pz = tz;
        s.init = true;
      } else {
        out.x = tx;
        out.z = tz;
        out.y += (ty - out.y) * (1 - Math.exp(-dt * 20));
        out.rot += angleDelta(out.rot, trot) * (1 - Math.exp(-dt * CONFIG.movement.turnSpeed));
        const inst = dt > 0 ? Math.hypot(tx - s.px, tz - s.pz) / dt : 0;
        out.speed += (Math.min(inst, 12) - out.speed) * (1 - Math.exp(-dt * 8));
        s.px = tx;
        s.pz = tz;
      }
    } else if (!s.init) {
      out.visible = false;
      g.visible = false;
      return;
    } else {
      // No data (removed / reconnecting): hold, settle to idle.
      out.speed *= Math.exp(-dt * 6);
    }

    // Join / leave transitions.
    const appear = Math.min(1, (now - s.mountedAt) / APPEAR_MS);
    const leave = leavingAt > 0 ? Math.min(1, (now - leavingAt) / LEAVE_MS) : 0;
    const scale = Math.max(0.001, easeOutBack(appear) * (1 - leave * leave));
    out.visible = leave < 1;
    g.visible = out.visible;
    g.position.set(out.x, out.y - 0.25 * (1 - appear) - 0.35 * leave, out.z);
    g.rotation.y = out.rot;
    ig.scale.setScalar(scale);
    if (r) r.render = out;

    // Anim: server one-shots / sit win unless clearly moving.
    const serverAnim = cur.anim;
    let next: AnimState;
    // Seated wave/interact: upper-body one-shot over the sit base (Character keeps sitting).
    if (seat && (serverAnim === 'wave' || serverAnim === 'interact')) next = serverAnim;
    else if (seat || serverAnim === 'sit') next = 'sit';
    else if (hopping) next = 'jump';
    else if (SERVER_ANIMS.includes(serverAnim) && out.speed < 0.8) next = serverAnim;
    else next = locomotion(out.speed, s.anim);
    if (next !== s.anim) {
      s.anim = next;
      setAnim(next);
    }
    out.anim = next;

    // Shadow budget: only players near the view focus cast shadows.
    if (now - s.shadowCheck > 500) {
      s.shadowCheck = now;
      const v = runtime.view;
      const near = Math.hypot(out.x - v.focusX, out.z - v.focusZ) < SHADOW_RADIUS;
      setShadow((prev) => (prev === near ? prev : near));
    }
  }

  return (
    <group ref={group} name={`remote-${id}`} visible={false}>
      <group ref={inner}>
        <Character appearance={info.appearance} anim={anim} animSeq={info.animSeq} held={info.held} castShadow={shadow} />
      </group>
    </group>
  );
});

interface Rendered {
  id: string;
  info: PlayerInfo;
  leavingAt: number;
}

export function RemotePlayers() {
  const players = useGameStore(useShallow((s) => Object.values(s.players).filter((p) => p.id !== s.sessionId)));
  const [rendered, setRendered] = useState<Rendered[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    setRendered((prev) => {
      const now = performance.now();
      const byId = new Map(players.map((p) => [p.id, p]));
      const next: Rendered[] = [];
      const seen = new Set<string>();
      for (const r of prev) {
        const p = byId.get(r.id);
        if (p) {
          // Still here (or came back within the leave animation).
          next.push(r.info === p && r.leavingAt === 0 ? r : { id: r.id, info: p, leavingAt: 0 });
          const t = timers.current.get(r.id);
          if (t) {
            clearTimeout(t);
            timers.current.delete(r.id);
          }
        } else if (r.leavingAt > 0) {
          next.push(r);
        } else {
          next.push({ ...r, leavingAt: now });
          const t = setTimeout(() => {
            timers.current.delete(r.id);
            setRendered((cur) => cur.filter((x) => !(x.id === r.id && x.leavingAt > 0)));
          }, LEAVE_MS + 50);
          timers.current.set(r.id, t);
        }
        seen.add(r.id);
      }
      for (const p of players) if (!seen.has(p.id)) next.push({ id: p.id, info: p, leavingAt: 0 });
      return next;
    });
  }, [players]);

  useEffect(() => {
    const t = timers.current;
    return () => {
      for (const x of t.values()) clearTimeout(x);
      t.clear();
    };
  }, []);

  return (
    <>
      {rendered.map((r) => (
        <RemotePlayer key={r.id} id={r.id} cached={r.info} leavingAt={r.leavingAt} />
      ))}
    </>
  );
}
