/**
 * Scene composition (integration-owned): World + players + camera + in-world
 * overlay, plus the DOM touch controls next to the canvas.
 * Each subsystem plugs in here through its public component.
 *
 * The canvas is a SafeCanvas: if WebGL cannot start, the context is lost for good or the scene
 * throws, the player gets the error screen with "Try again" (a fresh context) while in the world;
 * during onboarding the failure is only recorded (the onboarding UI stays usable on its dark veil).
 */
import { PCFShadowMap } from 'three';
import { ActivityLayer } from '../activities/index.js';
import { BuildLayer } from '../build/index.js';
import { BuildFoundations } from '../build/Foundations.js';
import { HomeDoor } from '../build/HomeDoor.js';
import { World } from '../world/index.js';
import { CameraRig, LocalPlayer, PlayerSystems, TouchControls } from '../player/index.js';
import { useSettingsStore } from '../state/settingsStore.js';
import { useUiStore } from '../state/uiStore.js';
import { ErrorScreen } from '../ui/ErrorScreen.js';
import { RemotePlayers } from './RemotePlayers.js';
import { SafeCanvas } from './SafeCanvas.js';
import { WorldOverlay } from './WorldOverlay.js';
import { gfxProfile } from './gfxProfile.js';

export function GameCanvas() {
  const quality = useSettingsStore((s) => s.graphics);
  const playing = useUiStore((s) => s.phase === 'playing');
  return (
    <>
      <SafeCanvas
        where="world"
        renderFault={(fault, retry) => (playing ? <ErrorScreen kind={fault.kind} message={fault.message} onRetry={retry} testId="world-error" /> : null)}
        shadows={quality === 'low' || gfxProfile ? false : { type: PCFShadowMap }}
        dpr={gfxProfile ? gfxProfile.pixelRatio : quality === 'high' ? [1, 2] : [1, 1.5]}
        gl={{ antialias: quality !== 'low' && !gfxProfile, powerPreference: 'high-performance' }}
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
      <TouchControls />
    </>
  );
}
