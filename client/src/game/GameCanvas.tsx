/**
 * Scene composition (integration-owned): World + players + camera + in-world
 * overlay, plus the DOM touch controls next to the canvas.
 * Each subsystem plugs in here through its public component.
 *
 * The canvas is a SafeCanvas: if WebGL cannot start, the context is lost for good or the scene
 * throws, the player gets the error screen with "Try again" (a fresh context) while in the world;
 * during onboarding the failure is only recorded (the onboarding UI stays usable on its dark veil).
 *
 * Graphics tier (game/gfxTier.ts): resolved when the canvas mounts. `high` (desktops) creates the
 * canvas exactly as before; `phone` / `safe` ask for less (pixel ratio, MSAA, shadows, power
 * preference) and wait until every earlier WebGL context (the avatar maker's) is released. A world
 * fault steps the tier down; "Try again" remounts at the lower tier. The error screen lists the
 * graphics diagnostics (game/gfxDiagnostics.ts).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { PCFShadowMap } from 'three';
import { ActivityLayer } from '../activities/index.js';
import { BuildLayer } from '../build/index.js';
import { BuildFoundations } from '../build/Foundations.js';
import { HomeDoor } from '../build/HomeDoor.js';
import { World } from '../world/index.js';
import { QUALITY } from '../world/env.js';
import { CameraRig, LocalPlayer, PlayerSystems, TouchControls } from '../player/index.js';
import { useSettingsStore, type GraphicsQuality } from '../state/settingsStore.js';
import { useUiStore } from '../state/uiStore.js';
import { ErrorScreen } from '../ui/ErrorScreen.js';
import { registerDebugSection } from '../net/index.js';
import { liveContexts, mountDelay, msSinceLastRelease, releaseStale } from './contextRegistry.js';
import { RemotePlayers } from './RemotePlayers.js';
import { SafeCanvas, type CanvasEventInfo } from './SafeCanvas.js';
import { WorldOverlay } from './WorldOverlay.js';
import { gfxProfile } from './gfxProfile.js';
import { useGfxDiagnostics } from './gfxDiagnostics.js';
import { GOOD_SESSION_MS, canvasPixels, effectiveDpr, tierQuality, tierSettings, useGfxTier, type GfxTier, type ResolvedTier } from './gfxTier.js';
import type { CanvasFault } from './canvasFault.js';

// Brief QL: the page's live WebGL contexts (`snapshot().contexts`; on phone / safe in the world: only 'world').
registerDebugSection('contexts', () => liveContexts());

/** Phone / safe: pause after an earlier context was released before creating the world's. */
const CONTEXT_GAP_MS = 400;
/** Stop waiting for an earlier context to go after this (it is force-released first). */
const CONTEXT_WAIT_MAX_MS = 3000;

/** The canvas props for a tier. `high` returns exactly what the world canvas always used. */
export function canvasConfig(tier: GfxTier, quality: GraphicsQuality, deviceDpr: number, cssW: number, cssH: number) {
  const t = tierSettings(tier);
  if (tier === 'high') {
    return {
      shadows: quality === 'low' || gfxProfile ? (false as const) : { type: PCFShadowMap },
      dpr: (gfxProfile ? gfxProfile.pixelRatio : quality === 'high' ? [1, 2] : [1, 1.5]) as number | [number, number],
      gl: { antialias: quality !== 'low' && !gfxProfile, powerPreference: 'high-performance' as WebGLPowerPreference },
      plannedDpr: gfxProfile ? gfxProfile.pixelRatio : Math.min(deviceDpr, QUALITY[quality].pixelRatioCap),
    };
  }
  const q = tierQuality(QUALITY[quality], QUALITY.low, tier);
  const dpr = gfxProfile ? gfxProfile.pixelRatio : effectiveDpr(deviceDpr, q.pixelRatioCap, t.maxDpr, t.maxPixels, cssW, cssH);
  return {
    shadows: !q.shadows || gfxProfile ? (false as const) : { type: PCFShadowMap },
    dpr: dpr as number | [number, number],
    gl: {
      antialias: false,
      powerPreference: t.powerPreference,
      ...(t.failIfMajorPerformanceCaveat !== undefined ? { failIfMajorPerformanceCaveat: t.failIfMajorPerformanceCaveat } : {}),
    },
    plannedDpr: dpr,
  };
}

/** Phone / safe: wait for earlier WebGL contexts to be released (force them after a grace period). */
function useContextGate(active: boolean, epoch: number): boolean {
  // `high` (desktops) mounts at once, as it always did.
  const [ready, setReady] = useState(!active);
  useEffect(() => {
    if (!active) {
      setReady(true);
      return;
    }
    setReady(false);
    const t0 = performance.now();
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      releaseStale(250);
      const wait = mountDelay(liveContexts('world').length, msSinceLastRelease(), CONTEXT_GAP_MS, performance.now() - t0, CONTEXT_WAIT_MAX_MS);
      if (wait === 0) setReady(true);
      else timer = setTimeout(tick, wait === null ? 100 : wait);
    };
    tick();
    return () => clearTimeout(timer);
  }, [active, epoch]);
  return ready;
}

export function GameCanvas() {
  const quality = useSettingsStore((s) => s.graphics);
  const playing = useUiStore((s) => s.phase === 'playing');
  const resetSeq = useGfxTier((s) => s.resetSeq);
  const exhausted = useGfxTier((s) => s.memory.exhausted);
  // The tier this mount runs at: resolved now, again on "Try again" and when the player picks a mode.
  const [mounted, setMounted] = useState<ResolvedTier>(() => useGfxTier.getState().mount());
  const [epoch, setEpoch] = useState(0);
  const tierRef = useRef(mounted.tier);
  tierRef.current = mounted.tier;

  const cfg = canvasConfig(mounted.tier, quality, window.devicePixelRatio || 1, window.innerWidth, window.innerHeight);
  const ready = useContextGate(mounted.tier !== 'high', epoch);

  // What the error screen will list (planned values; SafeCanvas adds the GPU's once the context exists).
  const shadowsOn = cfg.shadows !== false;
  useEffect(() => {
    if (!ready) return;
    const q = tierQuality(QUALITY[quality], QUALITY.low, mounted.tier);
    useGfxDiagnostics.getState().patch('world', {
      tier: mounted.tier,
      tierReason: mounted.reason,
      deviceDpr: window.devicePixelRatio || 1,
      dpr: cfg.plannedDpr,
      canvas: canvasPixels(window.innerWidth, window.innerHeight, cfg.plannedDpr),
      shadowMap: shadowsOn ? q.shadowMapSize : 0,
    });
  }, [ready, mounted, quality, cfg.plannedDpr, shadowsOn]);

  // Healthy for GOOD_SESSION_MS → keep this tier; trouble → remembered; fault → step down.
  // `healthyGen` invalidates a timer started for an earlier mount / before a Settings pick.
  const healthyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const healthyGen = useRef(0);
  const stopHealthy = () => {
    healthyGen.current++;
    if (healthyTimer.current) clearTimeout(healthyTimer.current);
    healthyTimer.current = null;
  };
  const startHealthy = () => {
    stopHealthy();
    const gen = healthyGen.current;
    const tier = tierRef.current;
    healthyTimer.current = setTimeout(() => {
      healthyTimer.current = null;
      if (gen !== healthyGen.current) return;
      useGfxTier.getState().dispatch({ type: 'healthy', tier, at: Date.now() });
    }, GOOD_SESSION_MS);
  };
  useEffect(() => stopHealthy, []);

  // A mode picked in Settings (the selected one too): the memory is cleared (setChoice); forget the old
  // tier's healthy timer and remount at the newly resolved tier (a new context if the tier changed).
  const firstReset = useRef(true);
  useEffect(() => {
    if (firstReset.current) {
      firstReset.current = false;
      return;
    }
    stopHealthy();
    const next = useGfxTier.getState().mount();
    if (next.tier !== tierRef.current) setEpoch((e) => e + 1);
    else if (!useGfxTier.getState().worldFailed) startHealthy(); // same tier, same context: a fresh healthy period
    tierRef.current = next.tier;
    setMounted(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetSeq]);

  const onCanvasEvent = useCallback((e: CanvasEventInfo) => {
    const store = useGfxTier.getState();
    const tier = tierRef.current;
    switch (e.type) {
      case 'created':
        store.setWorldFailed(false);
        startHealthy();
        break;
      case 'restored':
        startHealthy();
        break;
      case 'lost':
        stopHealthy();
        store.dispatch({ type: 'trouble', tier, kind: 'context-lost' });
        break;
      case 'shader':
        store.dispatch({ type: 'trouble', tier, kind: 'shader' });
        startHealthy();
        break;
      case 'fault':
        stopHealthy();
        store.setWorldFailed(true);
        store.dispatch({ type: 'fault', tier, kind: e.fault.kind, at: Date.now() });
        break;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // "Try again": the next mount resolves the (now lower) tier.
  const onBeforeRetry = useCallback(() => {
    setMounted(useGfxTier.getState().mount());
  }, []);

  const renderFault = (fault: CanvasFault, retry: () => void) => {
    if (!playing) return null;
    const lastResort = exhausted && mounted.tier === 'safe';
    return (
      <ErrorScreen
        kind={fault.kind}
        message={fault.message}
        onRetry={retry}
        testId="world-error"
        diagnosticsFor="world"
        advice={
          lastResort
            ? 'The 3D view could not start even in Safe graphics mode. Reload the page. If it still fails, close other browser tabs and apps, then reload.'
            : 'Try again starts the 3D view in a lighter graphics mode.'
        }
      />
    );
  };

  return (
    <>
      {ready ? (
        <SafeCanvas
          key={epoch}
          where="world"
          renderFault={renderFault}
          onCanvasEvent={onCanvasEvent}
          onBeforeRetry={onBeforeRetry}
          shadows={cfg.shadows}
          dpr={cfg.dpr}
          gl={cfg.gl}
          style={{ position: 'fixed', top: 0, right: 0, bottom: 0, left: 0, touchAction: 'none' }}
        >
          <CameraRig />
          <World terrainResolution={quality === 'low' ? 2 : 1} />
          <LocalPlayer />
          <RemotePlayers />
          <ActivityLayer />
          <BuildLayer />
          <BuildFoundations />
          <HomeDoor />
          <PlayerSystems />
          <WorldOverlay />
        </SafeCanvas>
      ) : null}
      <TouchControls />
    </>
  );
}
