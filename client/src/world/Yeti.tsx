/**
 * Brief YT: the wild snow yeti, drawn where the server's leg puts it (net/yeti.ts `yetiNow()`), its
 * footprints, its creature label and its "hrrm". A creature of the world, never a player.
 *
 * Mounted lazily: nothing until the first payload with `phase !== 'absent'`, never in the world's first
 * frame, and on phones not before PHONE_DELAY_MS after it. One merged low-poly geometry on the EXISTING
 * `solidMaterial` (no new program). Body and arm are one-instance InstancedMeshes, because the world draws
 * solidMaterial instanced (birds, snowballs, footprints) but not always as a plain mesh, and a plain Mesh
 * would compile the material's non-instanced variant on the yeti's first draw:
 *  - high: body + right arm (2 draw calls, ≤ 900 triangles), casting a shadow; footprints in one
 *    InstancedMesh (+1 call while snow lies; ≤ YETI_FOOTPRINTS).
 *  - phone / safe: one mesh (1 draw call, ≤ 500 triangles), no shadow, no footprints.
 * Gestures are transforms only: a waddling walk (bob, roll, lean), breathing at rest, a head-tilt lean when
 * curious, the right arm waving (on phones the one mesh swaps to its arm-raised pose, with a sway), a shake
 * when startled, sinking / rising.
 */
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { Group, InstancedMesh, Matrix4, Quaternion, Vector3, type BufferGeometry } from 'three';
import { CONFIG, YETI_LABEL, groundHeight, spaceAt, type YetiPayload } from '@elsewhere/shared';
import { audio } from '../audio/index.js';
import { useCurrentTier, type GfxTier } from '../game/gfxTier.js';
import { registerOverlayActor } from '../game/WorldOverlay.js';
import { registerDebugQuery, registerDebugSection } from '../net/index.js';
import { useWeatherStore } from '../net/weather.js';
import { onYetiPayload, useYetiStore, yetiNow } from '../net/yeti.js';
import { runtime } from '../state/runtime.js';
import { PHONE_DELAY_MS } from './Snowfall.js';
import { solidMaterial } from './materials.js';
import { YETI_FOOTPRINTS, YETI_HEIGHT, YETI_SHOULDER, buildFootprintGeometry, buildYetiGeometry, triangleCount } from './yetiMesh.js';

/** Footprint spacing along its walk (m), and the sideways offset of each foot. */
export const FOOTPRINT_STEP_M = 0.9;
const FOOT_SIDE = 0.26;
/** One stride (two footprints) per this many metres: the waddle's rhythm. */
const STRIDE_M = FOOTPRINT_STEP_M * 2;

/** Pure: whether the model may be created now (the lazy-mount gate). */
export function yetiMountGate(i: { tier: GfxTier; present: boolean; msSinceFirstFrame: number | null }): 'open' | 'absent' | 'first-frame' | 'too-soon' {
  if (i.msSinceFirstFrame === null || i.msSinceFirstFrame <= 0) return 'first-frame';
  if (!i.present) return 'absent';
  if (i.tier !== 'high' && i.msSinceFirstFrame < PHONE_DELAY_MS) return 'too-soon';
  return 'open';
}

interface Built {
  tier: GfxTier;
  root: Group;
  body: InstancedMesh;
  arm: InstancedMesh | null;
  prints: InstancedMesh | null;
  triangles: number;
  /** Phones: the body at rest and its arm-raised wave pose (the same triangles; one of them is drawn). */
  poses: { rest: BufferGeometry; wave: BufferGeometry } | null;
}

const stats = {
  created: false,
  createdAtMs: null as number | null,
  createdAfterFirstFrameMs: null as number | null,
  /** Ms after the first frame that the yeti was first present (up) on this page: from then on the gate decides. */
  firstPresentAfterFirstFrameMs: null as number | null,
  tier: null as GfxTier | null,
  gate: 'first-frame' as ReturnType<typeof yetiMountGate>,
  triangles: 0,
  meshes: 0,
  visible: false,
  drawsThisFrame: 0,
  drawsLastFrame: 0,
  prints: 0,
  gesture: '' as string,
  /** The renderer's program count before and after the one render that first drew the yeti (e2e: it adds none). */
  programsBeforeFirstDraw: null as number | null,
  programsAfterFirstDraw: null as number | null,
  /** The programs that same render added, each by its difference from the closest older one (diagnosis). */
  programsAddedAtFirstDraw: [] as string[],
};

/** e2e measurement only (`query('yetiMeasureHidden', on)`): draw the frame without the yeti, to compare. */
let measureHidden = false;
registerDebugQuery('yetiMeasureHidden', (on: boolean) => {
  measureHidden = !!on;
  return measureHidden;
});

const _m = new Matrix4();
const _q = new Quaternion();
const _v = new Vector3();
const _s = new Vector3();
const _up = new Vector3(0, 1, 0);

function wrap(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

interface Print {
  x: number;
  z: number;
  yaw: number;
  /** Leg key + step index (no duplicates when a leg is re-read). */
  key: string;
}

export function Yeti() {
  const group = useRef<Group>(null);
  const built = useRef<Built | null>(null);
  const tier = useCurrentTier();
  const gl = useThree((s) => s.gl);
  const programsPrevFrame = useRef(0);
  const firstFrameAt = useRef<number | null>(null);
  const anim = useRef({ yaw: 0, yawInit: false, walked: 0, lastX: 0, lastZ: 0, moodStart: 0, moodSeq: -1, mood: 'rest' as string, swing: 0 });
  const prints = useRef<Print[]>([]);
  const legKey = useRef('');

  // Sound and gesture restarts on mood changes (the server's moodSeq).
  useEffect(
    () =>
      onYetiPayload((p: YetiPayload, prev: YetiPayload | null) => {
        if (p.phase === 'absent') return;
        const changed = !prev || prev.moodSeq !== p.moodSeq;
        if (changed && (p.mood === 'wave' || p.mood === 'startled') && built.current) {
          const lp = runtime.localPlayer;
          const y = yetiNow();
          if (y && lp.ready && Math.hypot(y.x - lp.x, y.z - lp.z) < 30) {
            const muffle = spaceAt({ x: lp.x, z: lp.z }) === spaceAt({ x: y.x, z: y.z }) ? 0 : 1;
            audio.playSfx('yeti', { x: y.x, y: groundHeight(y.x, y.z) + 2, z: y.z }, { muffle });
          }
        }
      }),
    [],
  );

  // The creature label (WorldOverlay: data-kind="creature", within labelRange, players' labels win).
  useEffect(
    () =>
      registerOverlayActor('yeti', {
        kind: 'creature',
        name: YETI_LABEL.name,
        head: YETI_HEIGHT + 0.25,
        range: CONFIG.yeti.labelRange,
        pose(out) {
          if (!built.current || !built.current.root.visible) return false;
          const y = yetiNow();
          if (!y || y.emergence < 0.6) return false;
          out.x = y.x;
          out.z = y.z;
          out.y = groundHeight(y.x, y.z);
          return true;
        },
      }),
    [],
  );

  useEffect(() => {
    registerDebugSection('yetiModel', () => ({
      ...stats,
      programs: gl.info.programs?.length ?? 0,
    }));
  }, [gl]);

  // Tier changes rebuild (rare: the tier memory lowering after a context loss).
  useEffect(() => {
    return () => {
      const b = built.current;
      if (b) {
        b.root.removeFromParent();
        if (b.poses) {
          b.poses.rest.dispose();
          b.poses.wave.dispose();
        } else b.body.geometry.dispose();
        b.arm?.geometry.dispose();
        b.prints?.geometry.dispose();
        built.current = null;
        stats.created = false;
      }
    };
  }, [tier]);

  function create(t: GfxTier): Built {
    const hi = t === 'high';
    const geo = buildYetiGeometry(hi ? 'high' : 'phone');
    const root = new Group();
    root.name = 'yeti';
    const count = () => {
      stats.drawsThisFrame++;
    };
    // One instance at the identity: the instanced program the world already has (see the header).
    const body = new InstancedMesh(geo.body, solidMaterial, 1);
    body.name = 'yeti-body';
    body.castShadow = hi;
    body.receiveShadow = true;
    body.onBeforeRender = count;
    root.add(body);
    let arm: InstancedMesh | null = null;
    if (geo.arm) {
      arm = new InstancedMesh(geo.arm, solidMaterial, 1);
      arm.name = 'yeti-arm';
      arm.position.set(YETI_SHOULDER[0], YETI_SHOULDER[1], YETI_SHOULDER[2]);
      arm.castShadow = hi;
      arm.receiveShadow = true;
      arm.onBeforeRender = count;
      body.add(arm);
    }
    let printsMesh: InstancedMesh | null = null;
    if (hi) {
      printsMesh = new InstancedMesh(buildFootprintGeometry(), solidMaterial, YETI_FOOTPRINTS);
      printsMesh.name = 'yeti-footprints';
      printsMesh.frustumCulled = false;
      printsMesh.castShadow = false;
      printsMesh.receiveShadow = false;
      printsMesh.count = 0;
      printsMesh.visible = false;
      printsMesh.onBeforeRender = count;
    }
    const tris = triangleCount(geo.body) + (geo.arm ? triangleCount(geo.arm) : 0);
    return { tier: t, root, body, arm, prints: printsMesh, triangles: tris, poses: geo.wave ? { rest: geo.body, wave: geo.wave } : null };
  }

  useFrame(({ clock }) => {
    stats.drawsLastFrame = stats.drawsThisFrame;
    stats.drawsThisFrame = 0;
    if (stats.programsAfterFirstDraw === null) {
      const n = gl.info.programs?.length ?? 0;
      if (stats.drawsLastFrame > 0 && built.current) {
        stats.programsBeforeFirstDraw = programsPrevFrame.current;
        stats.programsAfterFirstDraw = n;
        // Which programs that frame added (any object's, not only the yeti's): names the culprit in a report.
        // Each is told by how its cache key differs from the closest older program of the same name.
        type P = { name?: string; cacheKey?: string };
        const all = (gl.info.programs ?? []) as P[];
        const older = all.slice(0, programsPrevFrame.current);
        stats.programsAddedAtFirstDraw = all.slice(programsPrevFrame.current).map((p) => {
          const toks = (p.cacheKey ?? '').split(',');
          let best: string[] | null = null;
          for (const o of older) {
            if (o.name !== p.name) continue;
            const ot = (o.cacheKey ?? '').split(',');
            const diff = toks.flatMap((t, i) => (t === ot[i] ? [] : [`#${i}:${ot[i] ?? '∅'}→${t}`]));
            if (ot.length !== toks.length) diff.push(`len ${ot.length}→${toks.length}`);
            if (!best || diff.length < best.length) best = diff;
          }
          return `${p.name ?? '?'} ${best ? (best.slice(0, 8).join(' ') || 'same key') : 'no older program of that name'}`;
        });
      } else programsPrevFrame.current = n;
    }
    const nowPerf = performance.now();
    if (firstFrameAt.current === null) firstFrameAt.current = nowPerf;
    const since = nowPerf - firstFrameAt.current;
    const y = yetiNow();
    if (y && stats.firstPresentAfterFirstFrameMs === null) stats.firstPresentAfterFirstFrameMs = Math.round(since);
    if (!built.current) {
      const gate = yetiMountGate({ tier, present: !!y, msSinceFirstFrame: since });
      stats.gate = gate;
      if (gate !== 'open' || !group.current) return;
      const b = create(tier);
      stats.programsBeforeFirstDraw = null;
      stats.programsAfterFirstDraw = null;
      built.current = b;
      group.current.add(b.root);
      if (b.prints) group.current.add(b.prints);
      stats.created = true;
      stats.createdAtMs = Math.round(nowPerf);
      stats.createdAfterFirstFrameMs = Math.round(since);
      stats.tier = tier;
      stats.triangles = b.triangles;
      stats.meshes = b.arm ? 2 : 1;
      anim.current.yawInit = false;
    }
    stats.gate = 'open';
    const b = built.current;
    const a = anim.current;
    if (!y) {
      b.root.visible = false;
      stats.visible = false;
      if (b.prints) b.prints.visible = false;
      prints.current.length = 0;
      return;
    }
    const t = clock.elapsedTime;
    const g = groundHeight(y.x, y.z);
    // Facing: turn smoothly towards the server's yaw (fast enough to read as a turn, never a snap).
    if (!a.yawInit) {
      a.yaw = y.yaw;
      a.yawInit = true;
      a.lastX = y.x;
      a.lastZ = y.z;
    }
    a.yaw = wrap(a.yaw + wrap(y.yaw - a.yaw) * 0.12);
    // Distance actually walked on this screen drives the waddle (so it never slides without stepping).
    const step = Math.hypot(y.x - a.lastX, y.z - a.lastZ);
    if (step < 2) a.walked += step;
    a.lastX = y.x;
    a.lastZ = y.z;
    const payload = useYetiStore.getState().payload;
    if (payload && payload.moodSeq !== a.moodSeq) {
      a.moodSeq = payload.moodSeq;
      a.mood = payload.mood;
      a.moodStart = t;
    }
    const mt = t - a.moodStart;
    let bob = 0;
    let roll = 0;
    let lean = 0;
    let yawJitter = 0;
    let breathe = 1;
    let armLift = 0;
    let armSwing = 0;
    let gesture: string = y.moving ? 'walk' : a.mood;
    if (y.moving) {
      const ph = (a.walked / STRIDE_M) * Math.PI * 2;
      bob = Math.abs(Math.sin(ph)) * 0.08;
      roll = Math.sin(ph) * 0.09;
      lean = 0.1;
      armSwing = Math.sin(ph) * 0.35;
    } else if (a.mood === 'wave') {
      if (b.arm) armLift = 2.45 + Math.sin(mt * 9) * 0.32;
      else roll = Math.sin(mt * 8) * 0.07; // phones: the arm-raised pose, swaying
      lean = -0.04;
      bob = Math.abs(Math.sin(mt * 4)) * 0.03;
    } else if (a.mood === 'curious') {
      roll = Math.min(1, mt * 3) * 0.14;
      lean = Math.min(1, mt * 3) * 0.12;
    } else if (a.mood === 'startled') {
      const k = Math.max(0, 1 - mt / 1.2);
      yawJitter = Math.sin(mt * 46) * 0.2 * k;
      roll = Math.sin(mt * 38) * 0.08 * k;
      bob = Math.max(0, Math.sin(Math.min(mt, 0.35) * Math.PI / 0.35)) * 0.16;
      armLift = 0.5 * k;
    } else {
      breathe = 1 + Math.sin(t * 1.5) * 0.015;
      gesture = 'rest';
    }
    stats.gesture = gesture;
    const sink = (1 - y.emergence) * (YETI_HEIGHT + 0.2);
    const root = b.root;
    root.visible = y.emergence > 0.02 && !measureHidden;
    stats.visible = root.visible;
    root.position.set(y.x, g + bob - sink, y.z);
    root.rotation.set(lean, a.yaw + yawJitter, roll, 'YXZ');
    root.scale.set(1, breathe, 1);
    if (b.poses) {
      const pose = gesture === 'wave' ? b.poses.wave : b.poses.rest;
      if (b.body.geometry !== pose) {
        b.body.geometry = pose;
        b.body.boundingSphere = null; // an InstancedMesh caches its bounds; the raised arm reaches higher
      }
    }
    if (b.arm) {
      // Positive z-rotation lifts the right arm out to the side and up.
      a.swing += (armLift - a.swing) * 0.25;
      b.arm.rotation.set(armSwing, 0, a.swing, 'XYZ');
    }
    // Footprints (high only; while snow lies): along the walked part of its legs, every FOOTPRINT_STEP_M.
    const pm = b.prints;
    if (pm) {
      const cover = useWeatherStore.getState().payload?.snowCover ?? 0;
      const show = cover >= CONFIG.weather.snowmanMinCover;
      if (payload && y.moving) {
        const key = `${payload.startAt}:${payload.fromX}:${payload.fromZ}`;
        if (legKey.current !== key) legKey.current = key;
        const dx = payload.toX - payload.fromX;
        const dz = payload.toZ - payload.fromZ;
        const len = Math.hypot(dx, dz) || 1;
        const walkedLeg = Math.hypot(y.x - payload.fromX, y.z - payload.fromZ);
        const ux = dx / len;
        const uz = dz / len;
        const yaw = Math.atan2(ux, uz);
        const n = Math.floor(walkedLeg / FOOTPRINT_STEP_M);
        const list = prints.current;
        for (let i = Math.max(1, n - YETI_FOOTPRINTS + 1); i <= n; i++) {
          const k = `${key}#${i}`;
          if (list.some((p) => p.key === k)) continue;
          const side = i % 2 ? 1 : -1;
          const d = i * FOOTPRINT_STEP_M;
          list.push({ x: payload.fromX + ux * d + uz * FOOT_SIDE * side, z: payload.fromZ + uz * d - ux * FOOT_SIDE * side, yaw, key: k });
        }
        if (list.length > YETI_FOOTPRINTS) list.splice(0, list.length - YETI_FOOTPRINTS);
      }
      const list = prints.current;
      let c = 0;
      if (show) {
        for (let i = 0; i < list.length; i++) {
          const p = list[i]!;
          const age = (list.length - 1 - i) / YETI_FOOTPRINTS;
          const s = 1 - age * 0.6;
          _q.setFromAxisAngle(_up, p.yaw);
          _m.compose(_v.set(p.x, groundHeight(p.x, p.z) + 0.015, p.z), _q, _s.set(s, 1, s));
          pm.setMatrixAt(c++, _m);
        }
      }
      pm.count = c;
      pm.instanceMatrix.needsUpdate = c > 0;
      pm.visible = c > 0 && !measureHidden;
      stats.prints = c;
    }
  });

  return <group ref={group} name="yeti-layer" />;
}
