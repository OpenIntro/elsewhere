/**
 * Self-contained preview canvas for the customization screen / profile cards.
 * Studio look: warm key + cool fill + rim light, soft contact shadow, gentle
 * turntable with drag-to-rotate (with inertia), responsive framing. Updates
 * live as the appearance changes and plays the requested animation.
 */
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { CanvasTexture, PCFSoftShadowMap, type Group, type OrthographicCamera, type PerspectiveCamera } from 'three';
import type { AnimState, Appearance, ItemId } from '@elsewhere/shared';
import { Character } from './Character.js';
import { getCharacter } from './cache.js';
import { FlatPreview } from './FlatPreview.js';
import { gfxProfile } from '../game/gfxProfile.js';
import { isPhone } from '../game/device.js';
import { SafeCanvas } from '../game/SafeCanvas.js';
import { tierSettings, useCurrentTier, type GfxTier } from '../game/gfxTier.js';
import { useUiStore } from '../state/uiStore.js';

/**
 * Phones get a lighter preview (in-game it shares the GPU with the world canvas): pixel ratio capped
 * at 1.5 instead of 2 (a 3.5x phone would otherwise draw at 2x) and a 512 shadow map.
 */
const PREVIEW_DPR: [number, number] = isPhone ? [1, 1.5] : [1, 2];
const PREVIEW_SHADOW_MAP = isPhone ? 512 : 1024;

/**
 * Brief QL (pure): may an avatar preview open its own WebGL context now? Only on a tier that allows a
 * second context while the world runs (desktop `high`), or while the world is not running (onboarding:
 * phones create the world's context only after the avatar maker released its own). On `phone` and `safe`
 * in the world the page keeps one context, the world's.
 */
export function previewCanvasAllowed(tier: GfxTier, worldRunning: boolean): boolean {
  return tierSettings(tier).previewCanvasInWorld || !worldRunning;
}

/** Brief QL: `previewCanvasAllowed` for the current tier and the app phase (the world runs while playing). */
export function usePreviewCanvas(): boolean {
  const tier = useCurrentTier();
  const playing = useUiStore((s) => s.phase === 'playing');
  return previewCanvasAllowed(tier, playing);
}

export interface CharacterPreviewProps {
  appearance: Appearance;
  anim?: AnimState;
  /** Increments to replay one-shots (wave / interact). */
  animSeq?: number;
  /** Auto-rotate speed in rad/s (0 = still; dragging always works). */
  spin?: number;
  held?: ItemId | '';
  variant?: 'player' | 'npc';
  /** Start yaw (radians); default turns slightly toward the viewer's left. */
  yaw?: number;
  className?: string;
  style?: React.CSSProperties;
}

interface Drag {
  active: boolean;
  lastX: number;
  vel: number;
  yaw: number;
  idle: number;
}

function blobTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grd.addColorStop(0, 'rgba(40,28,20,0.55)');
  grd.addColorStop(0.55, 'rgba(40,28,20,0.22)');
  grd.addColorStop(1, 'rgba(40,28,20,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  return new CanvasTexture(c);
}

function Framing({ height }: { height: number }) {
  const { camera, size } = useThree();
  useEffect(() => {
    const cam = camera as PerspectiveCamera | OrthographicCamera;
    if (!('fov' in cam)) return;
    const aspect = size.width / Math.max(1, size.height);
    const target = height * 0.5;
    const fitH = height * 1.18; // vertical extent incl. margins
    const fitW = 1.7; // arms out / dance
    const vfov = (cam.fov * Math.PI) / 180;
    const distH = fitH / 2 / Math.tan(vfov / 2);
    const distW = fitW / 2 / (Math.tan(vfov / 2) * aspect);
    const dist = Math.max(distH, distW);
    const pitch = 0.16;
    cam.position.set(0, target + Math.sin(pitch) * dist, Math.cos(pitch) * dist);
    cam.lookAt(0, target, 0);
    cam.updateProjectionMatrix();
  }, [camera, size, height]);
  return null;
}

function Turntable({ drag, spin, rootRef, children }: { drag: React.MutableRefObject<Drag>; spin: number; rootRef: React.RefObject<HTMLDivElement | null>; children: React.ReactNode }) {
  const ref = useRef<Group>(null);
  const shown = useRef(Number.NaN);
  useFrame((_, dt) => {
    const d = drag.current;
    if (!d.active) {
      d.idle += dt;
      d.vel *= Math.exp(-dt * 3.5);
      const auto = d.idle > 2.2 ? spin * Math.min(1, (d.idle - 2.2) / 1.5) : 0;
      d.yaw += (d.vel + auto) * dt;
    }
    if (ref.current) {
      ref.current.rotation.y = d.yaw;
      // Read-only test hook: the yaw actually applied to the rendered model (written only when it changes).
      const root = rootRef.current;
      if (root && (Number.isNaN(shown.current) || Math.abs(d.yaw - shown.current) > 0.005)) {
        shown.current = d.yaw;
        root.dataset.yaw = d.yaw.toFixed(3);
      }
    }
  });
  return <group ref={ref}>{children}</group>;
}

export function CharacterPreview({ appearance, anim = 'idle', animSeq = 0, spin = 0.45, held = '', variant = 'player', yaw = -0.45, className, style }: CharacterPreviewProps) {
  const drag = useRef<Drag>({ active: false, lastX: 0, vel: 0, yaw, idle: 10 });
  const rootRef = useRef<HTMLDivElement>(null);
  const blob = useMemo(() => (typeof document !== 'undefined' ? blobTexture() : null), []);
  useEffect(() => () => blob?.dispose(), [blob]);
  // Frame the actual silhouette (hair / hats included), with headroom for raised arms.
  const height = getCharacter(appearance).built.topY + 0.12;

  const onDown = (e: React.PointerEvent) => {
    drag.current.active = true;
    drag.current.lastX = e.clientX;
    drag.current.vel = 0;
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d.active) return;
    const dx = e.clientX - d.lastX;
    d.lastX = e.clientX;
    d.yaw += dx * 0.012;
    d.vel = dx * 0.012 * 60;
    d.idle = 0;
  };
  const onUp = () => {
    drag.current.active = false;
    drag.current.idle = 0;
  };

  // Brief QL: on the phone and safe graphics tiers the page keeps one WebGL context while the world runs
  // (the world's): the flat portrait instead, without a reason line or "Try 3D again".
  const tier = useCurrentTier();
  const canvas = usePreviewCanvas();
  if (!canvas) {
    return (
      <div ref={rootRef} className={className} data-testid="character-preview" data-flat={tier} style={{ position: 'relative', width: '100%', height: '100%', minHeight: 160, ...style }}>
        <FlatPreview appearance={appearance} small={!className} />
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      className={className}
      data-testid="character-preview"
      style={{ position: 'relative', width: '100%', height: '100%', minHeight: 160, touchAction: 'none', cursor: 'grab', ...style }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      {/* ?gfx=test (headless suites): no shadow map, no MSAA, low pixel ratio; the drag / yaw logic is the same. */}
      {/* SafeCanvas: no WebGL, a lost context or a shader failure shows the flat preview (with "Try 3D again"), never a blank page. */}
      <SafeCanvas
        where="preview"
        faultOnShaderError
        renderFault={(fault, retry) => <FlatPreview appearance={appearance} reason={fault.message} onRetry={retry} small={!className} />}
        shadows={gfxProfile ? false : { type: PCFSoftShadowMap }}
        camera={{ position: [0, 1.2, 4.2], fov: 30 }}
        dpr={gfxProfile ? gfxProfile.pixelRatio : PREVIEW_DPR}
        gl={{ alpha: true, antialias: !gfxProfile }}
        style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
      >
        <Framing height={height} />
        <hemisphereLight args={['#fff4e6', '#6b5a4c', 0.75]} />
        {/* key: warm, high, front-left */}
        <directionalLight
          position={[2.2, 3.6, 2.8]}
          intensity={2.2}
          color="#ffe9d2"
          castShadow
          shadow-mapSize={[PREVIEW_SHADOW_MAP, PREVIEW_SHADOW_MAP]}
          shadow-camera-left={-1.5}
          shadow-camera-right={1.5}
          shadow-camera-top={2.5}
          shadow-camera-bottom={-0.5}
          shadow-radius={6}
          shadow-bias={-0.0004}
        />
        {/* fill: cool, low, front-right */}
        <directionalLight position={[-3, 1.4, 2]} intensity={0.7} color="#d6e4ff" />
        {/* rim: behind */}
        <directionalLight position={[-1, 2.6, -3.5]} intensity={1.5} color="#fff0dc" />
        <Turntable drag={drag} spin={spin} rootRef={rootRef}>
          <Character appearance={appearance} anim={anim} animSeq={animSeq} held={held} variant={variant} castShadow seed={0.37} detail="high" groundShadow={false} />
        </Turntable>
        {/* soft contact blob + real shadow catcher */}
        {blob && (
          <mesh rotation-x={-Math.PI / 2} position={[0, 0.002, 0]}>
            <planeGeometry args={[1.5, 1.5]} />
            <meshBasicMaterial map={blob} transparent depthWrite={false} />
          </mesh>
        )}
        <mesh rotation-x={-Math.PI / 2} position={[0, 0.001, 0]} receiveShadow>
          <circleGeometry args={[1.6, 40]} />
          <shadowMaterial transparent opacity={0.18} />
        </mesh>
      </SafeCanvas>
    </div>
  );
}
