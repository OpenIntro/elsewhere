/**
 * Mounts input + interaction wiring inside the Canvas: keyboard, pointer
 * gestures on the canvas (tap-to-move / interact / player menu, drag-pan,
 * wheel + pinch zoom, twist-rotate), targeting at 10 Hz, background
 * NavGrid build, in-world markers, debug hook sections.
 */
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { Box3, Vector3 } from 'three';
import { BUILDINGS, CONFIG, INTERACTABLES, type AnimState, groundHeight, isGroundWalkable, isWalkable } from '@elsewhere/shared';
import { buildPointer } from '../build/input.js';
import { registerDebugQuery, registerDebugSection, sampleBuffer, sampleRemote } from '../net/index.js';
import { runtime, type PoseSnapshot, type RemoteRuntime } from '../state/runtime.js';
import { useUiStore } from '../state/uiStore.js';
import { ELEVATION, ZOOM_MAX, ZOOM_MIN, cameraControls, cameraRuntime, useCameraStore } from './camera.js';
import { DOUBLE_TAP_MS, DoubleTapDetector, UsedTapGuard, installInput, installPointer, routeWorldTap } from './input.js';
import { jumpEnabled, noteTap, requestJump, tapLog } from './jumpState.js';
import { YETI_TARGET_RADIUS, installInteraction, interactWith, target, updateTargeting, waveAtYeti } from './interaction.js';
import { DeferredIndoorUse, indoorClick } from './indoorClick.js';
import { swallowWorldTapClick } from './followUpClick.js';
import { DestinationMarker, TargetIndicator } from './Markers.js';
import { cancelPath, navGrid, prebuildNavGrid, walkTo, walkToPlayer } from './navigation.js';
import { groundFromScreen, pickAt, roofFromScreen, standTopFromScreen, storeyFromScreen, view3d, worldToScreen } from './picking.js';

/** Frame-time ring for the debug hook / load tests. */
const FRAMES = 600;
const frameMs = new Float32Array(FRAMES);
let frameCount = 0;

function frameStats() {
  const n = Math.min(frameCount, FRAMES);
  if (n === 0) return { n: 0, avg: 0, p95: 0, max: 0, over50: 0 };
  const arr = Array.from(frameMs.subarray(0, n)).sort((a, b) => a - b);
  let sum = 0;
  let over50 = 0;
  for (const v of arr) {
    sum += v;
    if (v > 50) over50++;
  }
  return { n, avg: sum / n, p95: arr[Math.floor(n * 0.95)]!, max: arr[n - 1]!, over50 };
}

export function PlayerSystems() {
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  const scene = useThree((s) => s.scene);
  view3d.camera = camera;

  useEffect(() => {
    view3d.canvas = gl.domElement;
    const el = gl.domElement;
    const offInput = installInput();
    const offInteraction = installInteraction();
    const offGrid = prebuildNavGrid();
    let lastHover = 0;
    let lastBuildHover = 0;
    // Brief JP: a touch double-tap on the world jumps toward it (the first tap still walks at once).
    const doubleTap = new DoubleTapDetector();
    const indoorUse = new DeferredIndoorUse();
    // Cycle 07 QA, D3: the second tap of a double-tap on something a tap just used is dropped.
    const usedTap = new UsedTapGuard();
    const offPointer = installPointer(el, {
      tap(x, y, type, timing, pointerId) {
        const now = performance.now();
        // A world tap acts on the lift and may open UI right under the finger (a player card, a panel, a build
        // piece's card): the same touch's follow-up click must not press it too. A mouse click is unchanged.
        swallowWorldTapClick(type, pointerId);
        indoorUse.cancel(); // a newer tap (the jump's second one included) replaces a waiting indoor use
        const worldTap = { x, y, downAt: timing?.downAt ?? now, upAt: timing?.upAt ?? now };
        // Build mode owns taps/clicks on the world (aim / place / select).
        if (buildPointer.tap(x, y, type)) {
          usedTap.reset();
          return void routeWorldTap({ building: true, pick: null, pointerType: type, jump: false }, worldTap, doubleTap);
        }
        if (type === 'touch' && usedTap.repeats(worldTap, cameraRuntime)) {
          doubleTap.reset();
          return;
        }
        const ui = useUiStore.getState();
        if (ui.playerMenu) ui.closePlayerMenu();
        if (useCameraStore.getState().free) cameraControls.recenter();
        const pick = pickAt(x, y, type);
        // Brief YT: a tap on the yeti routes like a tap on a thing.
        const route = routeWorldTap({ building: false, pick: pick ? (pick.kind === 'yeti' ? 'interactable' : pick.kind) : null, pointerType: type, jump: jumpEnabled() }, worldTap, doubleTap);
        if (route === 'jump') {
          // The second tap: stop the first tap's walk and hop toward the tapped point (onto a top there
          // if one is within reach; the server decides).
          cancelPath();
          const g = standTopFromScreen(x, y) ?? storeyFromScreen(x, y);
          const lp = runtime.localPlayer;
          const yaw = g && Math.hypot(g.x - lp.x, g.z - lp.z) > 0.05 ? Math.atan2(g.x - lp.x, g.z - lp.z) : null;
          noteTap('jump', requestJump(yaw));
          return;
        }
        if (pick?.kind === 'player') {
          if (walkToPlayer(pick.sessionId, pick.at) === 'now') ui.openPlayerMenu(pick.sessionId, type === 'touch' ? 'touch' : 'pointer');
          return;
        }
        if (pick?.kind === 'yeti') {
          // Brief YT: near enough → wave; farther → walk to a spot 6 m short of it, then nothing more (it may
          // have moved on; the prompt then offers Wave).
          const lp = runtime.localPlayer;
          const d = Math.hypot(pick.at.x - lp.x, pick.at.z - lp.z);
          if (d <= YETI_TARGET_RADIUS) waveAtYeti();
          else {
            const k = (d - 6) / d;
            noteTap('walk', walkTo({ x: lp.x + (pick.at.x - lp.x) * k, z: lp.z + (pick.at.z - lp.z) * k }, { level: 0 }));
          }
          if (type === 'touch') usedTap.used(worldTap, cameraRuntime);
          return;
        }
        if (pick?.kind === 'interactable') {
          interactWith(pick.target.id);
          if (type === 'touch') usedTap.used(worldTap, cameraRuntime);
          return;
        }
        // Brief QL: a closed roof in front of the ground is the building: walk to its door and stop outside.
        const roof = roofFromScreen(x, y);
        if (roof) return noteTap('walk', walkTo(roof.approach, { level: 0 }));
        // Brief ST: the spot on the storey the tap hits (a storey above or below walks via the stairs).
        const g = storeyFromScreen(x, y);
        // Inside a room, a click on its furniture / far walls stays inside (the ground ray goes through them).
        const inside = indoorClick(x, y, g);
        if (inside?.kind === 'interact') {
          const id = inside.id;
          // A touch tap may be the first of a jump double-tap: the use waits out the window (see DeferredIndoorUse).
          if (type === 'touch' && jumpEnabled()) indoorUse.schedule(() => interactWith(id), DOUBLE_TAP_MS);
          else {
            interactWith(id);
            if (type === 'touch') usedTap.used(worldTap, cameraRuntime);
          }
          noteTap('walk', true);
          return;
        }
        if (inside?.kind === 'walk') return noteTap('walk', walkTo(inside.at, { level: runtime.localPlayer.level ?? 0 }));
        if (inside?.kind === 'stay') return noteTap('walk', false);
        noteTap('walk', g ? walkTo({ x: g.x, z: g.z }, { level: g.level }) : false);
      },
      pan(dx, dy) {
        const zoom = cameraRuntime.zoom * cameraRuntime.viewportScale;
        const yaw = cameraRuntime.yaw;
        const s = Math.sin(yaw);
        const c = Math.cos(yaw);
        const wx = dx / zoom;
        const wy = dy / (zoom * Math.sin(ELEVATION));
        // Drag moves the world with the finger: focus moves the opposite way.
        cameraControls.panBy(-(c * wx + s * wy), -(-s * wx + c * wy));
      },
      hover(x, y) {
        const now = performance.now();
        if (now - lastBuildHover >= 33 && buildPointer.hover(x, y)) {
          lastBuildHover = now;
          el.style.cursor = 'crosshair';
          return;
        }
        if (now - lastHover < 80) return;
        lastHover = now;
        const pick = pickAt(x, y, 'mouse');
        el.style.cursor = pick ? 'pointer' : '';
      },
    });

    registerDebugSection('camera', () => {
      const s = useCameraStore.getState();
      return { yaw: cameraRuntime.yaw, rotation: s.rotation, zoomTarget: s.zoom, zoom: cameraRuntime.zoom, zoomMin: ZOOM_MIN, zoomMax: ZOOM_MAX, free: s.free, focus: { x: runtime.view.focusX, z: runtime.view.focusZ } };
    });
    registerDebugSection('target', () => ({ kind: target.kind, id: target.id }));
    registerDebugSection('frame', frameStats);
    registerDebugSection('remotes', () => {
      const out: { id: string; x: number; z: number; visible: boolean; speed: number }[] = [];
      for (const [id, r] of runtime.remotes) if (r.render) out.push({ id, x: r.render.x, z: r.render.z, visible: r.render.visible, speed: r.render.speed });
      return out;
    });
    registerDebugSection('navReady', () => navGrid().ready);
    registerDebugSection('taps', () => tapLog.slice()); // Brief JP: the last world taps (walk / jump) and whether each took
    registerDebugQuery('worldToScreen', (x: number, z: number, y?: number) => worldToScreen(x, y ?? groundHeight(x, z), z, { x: 0, y: 0 }));
    registerDebugQuery('groundFromScreen', (x: number, y: number) => groundFromScreen(x, y, { x: 0, z: 0 }));
    registerDebugQuery('storeyFromScreen', (x: number, y: number) => storeyFromScreen(x, y)); // Brief ST
    registerDebugQuery('roofFromScreen', (x: number, y: number) => roofFromScreen(x, y)); // Brief QL: the closed roof a tap there walks to the door of
    registerDebugQuery('indoorClick', (x: number, y: number) => indoorClick(x, y, storeyFromScreen(x, y))); // what a tap there does from inside a room
    registerDebugQuery('isWalkable', (x: number, z: number) => isWalkable({ x, z }));
    registerDebugQuery('interactable', (id: string) => INTERACTABLES.find((i) => i.id === id) ?? null);
    // On-screen height of the local character (px) vs the canvas height — used to tune default framing.
    registerDebugQuery('localScreenHeight', () => {
      const obj = scene.getObjectByName('local-player');
      if (!obj) return null;
      const box = new Box3().setFromObject(obj);
      const c = box.getCenter(new Vector3());
      const top = worldToScreen(c.x, box.max.y, c.z, { x: 0, y: 0 });
      const bottom = worldToScreen(c.x, box.min.y, c.z, { x: 0, y: 0 });
      if (!top || !bottom) return null;
      const h = el.clientHeight;
      return { px: bottom.y - top.y, worldHeight: box.max.y - box.min.y, viewport: { w: el.clientWidth, h }, fraction: (bottom.y - top.y) / h, zoom: cameraRuntime.zoom, viewportScale: cameraRuntime.viewportScale };
    });
    // Interpolated pose of a remote right now (what the renderer would draw this instant) — lets tests
    // sample motion smoothness on a fixed timer even when software rendering produces few frames.
    registerDebugQuery('sampleRemote', (id: string) => {
      const out = { x: 0, y: 0, z: 0, rot: 0 };
      return sampleRemote(id, out, performance.now()) ? out : null;
    });
    // Copy of a remote's received snapshot buffer (receive-time stamped) — lets tests rebuild the
    // received stream and evaluate the real interpolation at a virtual 60 Hz, independent of rendering.
    registerDebugQuery('remoteBuffer', (id: string) => {
      const r = runtime.remotes.get(id);
      return r ? { anim: r.anim, teleportSeq: r.teleportSeq ?? 0, buffer: r.buffer.map((p) => ({ ...p })) } : null;
    });
    registerDebugQuery('sampleSnapshots', (snaps: PoseSnapshot[], anim: AnimState, from: number, to: number, stepMs: number) => {
      const r: RemoteRuntime = { buffer: snaps, anim };
      const out: { t: number; x: number; z: number }[] = [];
      const pose = { x: 0, y: 0, z: 0, rot: 0 };
      for (let t = from; t <= to; t += stepMs) if (sampleBuffer(r, t - CONFIG.network.interpolationDelayMs, pose)) out.push({ t, x: pose.x, z: pose.z });
      return out;
    });
    registerDebugQuery('groundWalkable', (x: number, z: number) => isGroundWalkable({ x, z }));
    registerDebugQuery('buildings', () => BUILDINGS.map((b) => ({ id: b.id, x: b.position.x, z: b.position.z, yaw: b.yaw, width: b.width, depth: b.depth })));
    registerDebugQuery('pick', (x: number, y: number, type?: string) => {
      const p = pickAt(x, y, type ?? 'mouse');
      return p ? { kind: p.kind, id: p.kind === 'player' ? p.sessionId : p.kind === 'yeti' ? 'yeti' : p.target.id } : null;
    });

    return () => {
      offPointer();
      indoorUse.cancel();
      offInput();
      offInteraction();
      offGrid();
      if (view3d.canvas === el) view3d.canvas = null;
    };
  }, [gl, scene]);

  const acc = useRef(0);
  useFrame((_, dt) => {
    frameMs[frameCount % FRAMES] = dt * 1000;
    frameCount++;
    acc.current += dt;
    if (acc.current > 0.1) {
      acc.current = 0;
      updateTargeting();
    }
  });
  return (
    <>
      <TargetIndicator />
      <DestinationMarker />
    </>
  );
}
