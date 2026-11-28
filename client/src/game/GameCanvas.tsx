/**
 * Scene composition (integration-owned): World + players + camera + in-world
 * overlay, plus the DOM touch controls next to the canvas.
 * Each subsystem plugs in here through its public component.
 */
import { Canvas } from '@react-three/fiber';
import { PCFShadowMap } from 'three';
import { ActivityLayer } from '../activities/index.js';
import { BuildLayer } from '../build/index.js';
import { BuildFoundations } from '../build/Foundations.js';
import { HomeDoor } from '../build/HomeDoor.js';
import { World } from '../world/index.js';
import { CameraRig, LocalPlayer, PlayerSystems, TouchControls } from '../player/index.js';
import { useSettingsStore } from '../state/settingsStore.js';
import { RemotePlayers } from './RemotePlayers.js';
import { WorldOverlay } from './WorldOverlay.js';
import { gfxProfile } from './gfxProfile.js';

export function GameCanvas() {
  const quality = useSettingsStore((s) => s.graphics);
  return (
    <>
      <Canvas
        shadows={quality === 'low' || gfxProfile ? false : { type: PCFShadowMap }}
        dpr={gfxProfile ? gfxProfile.pixelRatio : quality === 'high' ? [1, 2] : [1, 1.5]}
        gl={{ antialias: quality !== 'low' && !gfxProfile, powerPreference: 'high-performance' }}
        style={{ position: 'fixed', inset: 0, touchAction: 'none' }}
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
      </Canvas>
      <TouchControls />
    </>
  );
}
