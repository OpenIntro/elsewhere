/**
 * Brief SF: snowballs in flight, their white puff and a light dusting on whoever was hit (2 s), drawn from
 * the server's S2C.snowball events (net/snowplay.ts). The hit was decided on the server at the throw; this
 * only draws it (a soft arc from the thrower's position at the throw to the target's) and plays the "pff".
 *
 * Phones: one InstancedMesh (≤ 16 instances) with the EXISTING `solidMaterial` (the birds already draw it
 * instanced, so no new program), created at the first S2C.snowball — never in the world's first frame —
 * and hidden whenever nothing flies: +1 draw call while anything flies, 0 otherwise, no shadow caster.
 *
 * Also owns the desktop F key (`'throw'`, player/input.ts): the same target selection as the touch button.
 */
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { Group, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three';
import { groundHeight, type SnowballEvent } from '@elsewhere/shared';
import { audio } from '../audio/index.js';
import { useBuildStore } from '../build/store.js';
import { onAction } from '../player/input.js';
import { registerDebugSection } from '../net/index.js';
import { onSnowball, snowActions, snowPlayPossible, snowTargets, useSnowStore } from '../net/snowplay.js';
import { serverNow, useGameStore } from '../state/gameStore.js';
import { runtime } from '../state/runtime.js';
import { useUiStore } from '../state/uiStore.js';
import { GeoBuilder, sphere } from './geom.js';
import { solidMaterial } from './materials.js';

/** Instances in the one mesh (flights first, then puffs, then dusting flakes). */
export const SNOWBALL_INSTANCES = 16;
const BALL_R = 0.11;
const PUFF_MS = 450;
const DUST_MS = 2000;
const HAND_Y = 1.35;
const HIT_Y = 1.2;

interface Live {
  e: SnowballEvent;
  /** Server ms when received (late events still puff). */
  landed: boolean;
}

let lastNotYetNote = 0;
const stats = { created: false, createdAtMs: null as number | null, visible: false, instances: 0, drawsLastFrame: 0, drawsThisFrame: 0, maxDrawsPerFrame: 0, events: 0, landed: 0 };

function makeMesh(): InstancedMesh {
  const B = new GeoBuilder(7);
  B.add('s', sphere(BALL_R, 8, 6), '#f6f8fb', undefined, { ao: false });
  const geo = B.build().get('s')!;
  const mesh = new InstancedMesh(geo, solidMaterial, SNOWBALL_INSTANCES);
  mesh.name = 'snowballs';
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.count = 0;
  mesh.visible = false;
  mesh.onBeforeRender = () => {
    stats.drawsThisFrame++;
  };
  return mesh;
}

const _m = new Matrix4();
const _q = new Quaternion();
const _v = new Vector3();
const _s = new Vector3();

/** Where `id` (a session or 'yeti') stands now on this screen, if drawn; else null. */
function liveSpot(id: string): { x: number; y: number; z: number } | null {
  const sid = useGameStore.getState().sessionId;
  if (id === sid) {
    const lp = runtime.localPlayer;
    return lp.ready ? { x: lp.x, y: lp.y, z: lp.z } : null;
  }
  const r = runtime.remotes.get(id)?.render;
  return r && r.visible ? { x: r.x, y: r.y, z: r.z } : null;
}

export function Snowballs() {
  const group = useRef<Group>(null);
  const mesh = useRef<InstancedMesh | null>(null);
  const live = useRef<Live[]>([]);
  const gl = useThree((s) => s.gl);

  useEffect(() => {
    const off = onSnowball((e) => {
      stats.events++;
      if (!mesh.current && group.current) {
        mesh.current = makeMesh();
        group.current.add(mesh.current);
        stats.created = true;
        stats.createdAtMs = Math.round(performance.now());
      }
      live.current.push({ e, landed: false });
      if (live.current.length > SNOWBALL_INSTANCES) live.current.splice(0, live.current.length - SNOWBALL_INSTANCES);
    });
    return () => {
      off();
      const m = mesh.current;
      if (m) {
        m.removeFromParent();
        m.geometry.dispose();
        mesh.current = null;
      }
    };
  }, []);

  // Desktop F: throw at the best target (as the touch button does).
  useEffect(
    () =>
      onAction('throw', () => {
        const ui = useUiStore.getState();
        if (useBuildStore.getState().mode !== 'off' || ui.panel || ui.playerMenu) return;
        if (!snowPlayPossible()) return;
        if (!useSnowStore.getState().on) {
          ui.notify('info', 'Switch Snow play on (the snowflake in the top bar) to throw snowballs.', 3500);
          return;
        }
        if (!snowTargets().length) {
          ui.notify('info', 'Nobody playing in the snow is in reach.', 2500);
          return;
        }
        // Held back by the client's pace mirror (the server's own limits): a brief "not yet", never a refusal.
        if (!snowActions.throwAt() && Date.now() < useSnowStore.getState().notYetUntil && Date.now() - lastNotYetNote > 2500) {
          lastNotYetNote = Date.now();
          ui.notify('info', 'Not yet — catch your breath.', 1200);
        }
      }),
    [],
  );

  useEffect(() => {
    registerDebugSection('snowballs', () => ({
      created: stats.created,
      createdAtMs: stats.createdAtMs,
      visible: stats.visible,
      instances: stats.instances,
      drawCalls: stats.drawsLastFrame,
      maxDrawsPerFrame: stats.maxDrawsPerFrame,
      events: stats.events,
      landed: stats.landed,
      live: live.current.length,
      programs: gl.info.programs?.length ?? 0,
    }));
  }, [gl]);

  useFrame(() => {
    stats.drawsLastFrame = stats.drawsThisFrame;
    stats.maxDrawsPerFrame = Math.max(stats.maxDrawsPerFrame, stats.drawsThisFrame);
    stats.drawsThisFrame = 0;
    const m = mesh.current;
    if (!m) return;
    const now = serverNow();
    const list = live.current;
    let n = 0;
    const put = (x: number, y: number, z: number, s: number) => {
      if (n >= SNOWBALL_INSTANCES) return;
      _m.compose(_v.set(x, y, z), _q, _s.set(s, s, s));
      m.setMatrixAt(n++, _m);
    };
    for (let i = list.length - 1; i >= 0; i--) {
      const L = list[i]!;
      const e = L.e;
      if (now > e.landsAt + DUST_MS) list.splice(i, 1);
    }
    for (const L of list) {
      const e = L.e;
      const y0 = groundHeight(e.fx, e.fz) + HAND_Y;
      const y1 = groundHeight(e.tx, e.tz) + HIT_Y;
      if (now < e.landsAt) {
        const span = Math.max(1, e.landsAt - e.at);
        const k = Math.min(1, Math.max(0, (now - e.at) / span));
        const d = Math.hypot(e.tx - e.fx, e.tz - e.fz);
        const h = 0.5 + d * 0.07;
        const x = e.fx + (e.tx - e.fx) * k;
        const z = e.fz + (e.tz - e.fz) * k;
        const y = y0 + (y1 - y0) * k + 4 * h * k * (1 - k);
        if (e.flurry) {
          // The yeti's spray: three smaller balls fanned across the path.
          const px = -(e.tz - e.fz) / (d || 1);
          const pz = (e.tx - e.fx) / (d || 1);
          for (const o of [-0.35, 0, 0.35]) put(x + px * o * k, y + Math.abs(o) * 0.2, z + pz * o * k, 0.7);
        } else put(x, y, z, 1);
        continue;
      }
      if (!L.landed) {
        L.landed = true;
        stats.landed++;
        audio.playSfx('snowball', { x: e.tx, y: y1, z: e.tz });
      }
      const since = now - e.landsAt;
      if (since < PUFF_MS) {
        const k = since / PUFF_MS;
        const s = (1 + 2.6 * k) * (1 - k * 0.85);
        put(e.tx, y1, e.tz, s);
        put(e.tx + 0.12 * k * 3, y1 + 0.1 * k * 3, e.tz - 0.08 * k * 3, s * 0.6);
        put(e.tx - 0.1 * k * 3, y1 + 0.05 * k * 3, e.tz + 0.1 * k * 3, s * 0.5);
      }
      // A light dusting on whoever was hit (players: follows them for 2 s).
      if (e.to !== 'yeti' && since < DUST_MS) {
        const at = liveSpot(e.to);
        if (at) {
          const fade = 1 - since / DUST_MS;
          put(at.x + 0.12, at.y + 1.62, at.z + 0.05, 0.45 * fade);
          put(at.x - 0.14, at.y + 1.5, at.z - 0.06, 0.4 * fade);
        }
      }
    }
    m.count = n;
    m.instanceMatrix.needsUpdate = n > 0;
    m.visible = n > 0;
    stats.visible = m.visible;
    stats.instances = n;
  });

  return <group ref={group} name="snowballs-layer" />;
}
