/**
 * Build-mode input: B toggles build mode (any time), and while building R
 * rotates the piece (instead of the camera; Q still turns the camera), E is
 * swallowed (no interacting while building), Esc drops a drag (then finishes), Enter places,
 * X/Delete switch to the remove tool, PgUp/PgDn lock the storey up/down,
 * N puts the ghost on the next segment of the run. Pointer: mouse hover aims, click places / selects; touch tap
 * aims (placing needs the explicit Place button) or selects.
 *
 * Drag to build (Line / Area mode, with a wall, window wall, half wall, fence, floor or rug): a
 * left-button / one-finger press-drag on the ground plans a run / rectangle instead of panning the
 * camera; release builds it (desktop), or Place does (touch). The camera still pans with a right or
 * middle drag (desktop) and two fingers (touch; spreading them zooms). These gestures are taken in the
 * capture phase before the canvas's own pointer handling sees them; in Single mode (and for every
 * other piece) nothing here touches the pointer: today's behaviour exactly.
 */
import { setKeyInterceptor } from '../player/index.js';
import { ELEVATION, cameraControls, cameraRuntime } from '../player/camera.js';
import { view3d } from '../player/picking.js';
import {
  abortDrag,
  aimFromScreen,
  beginDrag,
  cancelDrag,
  cancelRoofSpan,
  dragApplies,
  endDrag,
  exitBuild,
  installDrag,
  isBuilding,
  nextSegment,
  placeGhost,
  pointAtDrag,
  rotate,
  selectAt,
  setTool,
  stepStorey,
  tapDrag,
  toggleBuild,
  undo,
  updateDrag,
} from './actions.js';
import { useBuildStore } from './store.js';

export function installBuildInput(): () => void {
  setKeyInterceptor((code, e) => {
    if (code === 'KeyB') {
      toggleBuild();
      return true;
    }
    if (!isBuilding()) return false;
    switch (code) {
      case 'KeyR':
        rotate(e.shiftKey ? -1 : 1);
        return true;
      case 'Escape':
        if (!cancelDrag() && !cancelRoofSpan()) exitBuild();
        return true;
      case 'PageUp':
        e.preventDefault();
        stepStorey(1);
        return true;
      case 'PageDown':
        e.preventDefault();
        stepStorey(-1);
        return true;
      case 'KeyN':
        nextSegment();
        return true;
      case 'Enter':
      case 'NumpadEnter':
        e.preventDefault();
        if (useBuildStore.getState().mode === 'place') placeGhost();
        return true;
      case 'KeyX':
      case 'Delete':
        setTool(useBuildStore.getState().mode === 'remove' ? 'place' : 'remove');
        return true;
      case 'KeyZ':
        if (e.ctrlKey || e.metaKey) undo();
        return false;
      case 'KeyE':
        return true; // no interacting while building
      default:
        return false;
    }
  });
  const offDrag = installDrag();
  const offPointer = installDragPointer();
  return () => {
    setKeyInterceptor(null);
    offDrag();
    offPointer();
  };
}

/** Pointer routing while building. Returns true when the build system handled it. */
export const buildPointer = {
  tap(x: number, y: number, type: string): boolean {
    const st = useBuildStore.getState();
    if (st.mode === 'off') return false;
    if (st.mode === 'remove' || st.mode === 'clear') {
      selectAt(x, y);
      return true;
    }
    // A drag on screen (waiting for Place, or just built): a tap on it says why a red cell is red.
    if (tapDrag(x, y)) return true;
    aimFromScreen(x, y);
    // Mouse/pen: click places immediately; touch: tap only aims (explicit Place button).
    if (type !== 'touch') placeGhost();
    return true;
  },
  hover(x: number, y: number): boolean {
    const st = useBuildStore.getState();
    if (st.mode !== 'place') return st.mode !== 'off';
    if (pointAtDrag(x, y)) return true;
    aimFromScreen(x, y);
    return true;
  },
};

// ---------------------------------------------------------------------------
// Drag gestures (Line / Area)
// ---------------------------------------------------------------------------

const SLOP_MOUSE = 6;
const SLOP_TOUCH = 12;

/** Pan the camera by a screen drag (the same mapping as the canvas's own one-finger pan). */
function panBy(dx: number, dy: number): void {
  const zoom = cameraRuntime.zoom * cameraRuntime.viewportScale;
  const s = Math.sin(cameraRuntime.yaw);
  const c = Math.cos(cameraRuntime.yaw);
  const wx = dx / zoom;
  const wy = dy / (zoom * Math.sin(ELEVATION));
  cameraControls.panBy(-(c * wx + s * wy), -(-s * wx + c * wy));
}

interface Tracked {
  id: number;
  type: string;
  /** plan = left button / first finger on the ground; pan = right / middle button or a finger of a two-finger pan. */
  role: 'plan' | 'pan';
  sx: number;
  sy: number;
  x: number;
  y: number;
  moved: boolean;
}

/** Pure decision for a pointerdown on the canvas (exported for tests): take it, and as what? */
export function dragPointerRole(e: { pointerType: string; button: number; isPrimary: boolean }, applies: boolean, tracked: number): 'plan' | 'pan' | null {
  if (!applies && tracked === 0) return null;
  if (e.pointerType === 'mouse') {
    if (tracked > 0) return null;
    if (e.button === 0) return 'plan';
    if (e.button === 1 || e.button === 2) return 'pan';
    return null;
  }
  return tracked === 0 ? 'plan' : 'pan';
}

function installDragPointer(): () => void {
  const tracked = new Map<number, Tracked>();
  /** Two-finger pan: midpoint and spread of the last move. */
  let pair: { mx: number; my: number; d: number } | null = null;
  let panEndedAt = 0;

  const canvas = () => view3d.canvas;
  const swallow = (e: Event) => {
    e.stopImmediatePropagation();
    e.preventDefault();
  };
  const pairNow = () => {
    const [p, q] = [...tracked.values()];
    if (!p || !q) return null;
    return { mx: (p.x + q.x) / 2, my: (p.y + q.y) / 2, d: Math.hypot(p.x - q.x, p.y - q.y) };
  };

  const down = (e: PointerEvent) => {
    const el = canvas();
    if (!el || e.target !== el) return;
    const role = dragPointerRole(e, dragApplies(), tracked.size);
    if (!role) return;
    swallow(e);
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* not capturable (synthetic) */
    }
    tracked.set(e.pointerId, { id: e.pointerId, type: e.pointerType, role, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, moved: false });
    if (e.pointerType !== 'mouse' && tracked.size === 2) {
      // A second finger: no drag after all — both fingers pan (and spread to zoom).
      for (const t of tracked.values()) t.role = 'pan';
      abortDrag();
      pair = pairNow();
    }
  };

  const move = (e: PointerEvent) => {
    const t = tracked.get(e.pointerId);
    if (!t) return;
    swallow(e);
    const dx = e.clientX - t.x;
    const dy = e.clientY - t.y;
    t.x = e.clientX;
    t.y = e.clientY;
    if (tracked.size >= 2) {
      const now = pairNow();
      if (now && pair) {
        panBy(now.mx - pair.mx, now.my - pair.my);
        if (pair.d > 10 && now.d > 10) cameraControls.zoomBy(now.d / pair.d);
      }
      pair = now;
      return;
    }
    if (t.role === 'pan') {
      if (!t.moved && Math.hypot(t.x - t.sx, t.y - t.sy) <= SLOP_MOUSE) return;
      if (!t.moved) {
        t.moved = true;
        panBy(t.x - t.sx - dx, t.y - t.sy - dy);
      }
      panBy(dx, dy);
      return;
    }
    const slop = t.type === 'mouse' ? SLOP_MOUSE : SLOP_TOUCH;
    if (!t.moved && Math.hypot(t.x - t.sx, t.y - t.sy) > slop) {
      t.moved = true;
      if (!beginDrag(t.sx, t.sy, t.type !== 'mouse')) t.role = 'pan';
    }
    if (t.moved && t.role === 'plan') updateDrag(t.x, t.y, t.type !== 'mouse');
  };

  const up = (e: PointerEvent) => {
    const t = tracked.get(e.pointerId);
    if (!t) return;
    swallow(e);
    tracked.delete(e.pointerId);
    try {
      canvas()?.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    if (t.role === 'pan') panEndedAt = performance.now();
    if (tracked.size < 2) pair = null;
    if (t.role !== 'plan') return;
    if (e.type === 'pointercancel') return abortDrag();
    // A press without a drag is a click / tap, as in Single mode (a click places one piece, a tap aims).
    if (!t.moved) {
      buildPointer.tap(e.clientX, e.clientY, t.type);
      return;
    }
    endDrag(t.type === 'mouse');
  };

  // A right-button pan must not open the context menu on release.
  const contextMenu = (e: Event) => {
    if (e.target !== canvas()) return;
    if ([...tracked.values()].some((t) => t.role === 'pan' && t.type === 'mouse') || performance.now() - panEndedAt < 400) e.preventDefault();
  };

  const opts = { capture: true } as const;
  window.addEventListener('pointerdown', down, opts);
  window.addEventListener('pointermove', move, opts);
  window.addEventListener('pointerup', up, opts);
  window.addEventListener('pointercancel', up, opts);
  window.addEventListener('contextmenu', contextMenu, opts);
  return () => {
    window.removeEventListener('pointerdown', down, opts);
    window.removeEventListener('pointermove', move, opts);
    window.removeEventListener('pointerup', up, opts);
    window.removeEventListener('pointercancel', up, opts);
    window.removeEventListener('contextmenu', contextMenu, opts);
  };
}
