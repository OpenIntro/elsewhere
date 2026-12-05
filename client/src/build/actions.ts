/**
 * Build-mode actions: enter/leave, choose a piece, rotate, aim the ghost from
 * a screen point (shared validation → green/red + reason), place, remove,
 * undo, report, clear bushes / rocks, edit sign words, unstuck. The server
 * re-validates everything.
 *
 * Aiming ("you build on what you point at"):
 *  - a wall-type piece aimed at one of your walls (its face or its top) goes
 *    straight on top of it, same line and orientation (the wall is
 *    highlighted); the storey control can lock the ghost to one storey so a
 *    run of walls is placed without re-aiming, and after each placement the
 *    ghost moves on to the next segment of the run;
 *  - the house roof finds the walled rectangle under the cursor and spans it
 *    whole (fallback: two corners, click / tap twice);
 *  - wall mounts (name signs, pictures, shelves…) snap onto the face of the
 *    wall under the cursor; table-top things onto the table under it;
 *  - otherwise the ground under the cursor (lowest valid storey).
 */
import {
  C2S,
  CONFIG,
  PIECES,
  S2C,
  clearableNature,
  fitRoof,
  footprintOf,
  FOUNDATION_KINDS,
  groundHeight,
  isWallKind,
  nextInRun,
  pieceTop,
  refusalText,
  roofParamsFor,
  roofParamsString,
  roofSpanAt,
  roofTargetAt,
  roofSpanFromCorners,
  snapToGrid,
  terrainHeight,
  TREES,
  stackOnto,
  validatePlacement,
  yawOfRot,
  type BuildTakeDownResultPayload,
  type C2SPayloads,
  type PieceKind,
  type PieceRecord,
  type PlacementResult,
  type RoofSpan,
  type Vec2,
  isMenuKind,
  menuReportDetails,
} from '@elsewhere/shared';
import { net, registerDebugSection } from '../net/index.js';
import { cancelPath, groundFromScreen } from '../player/index.js';
import { useGameStore } from '../state/gameStore.js';
import { runtime } from '../state/runtime.js';
import { useUiStore } from '../state/uiStore.js';
import { toasts } from '../ui/toasts.js';
import { pickPiece, pickPieceHit, rayAtHeight, screenRay } from './picking.js';
import { lockPlaneHeight, type Ray, type WallTop } from './lockPlane.js';
// Help build my home (shared/src/helpers.ts): the homes you help with, and who may remove a piece.
import { mayRemove } from '@elsewhere/shared';
import { helpingRooms } from '../ui/panels/HomeHelpers.js';
import { pieces, useBuildStore, variantFor, type DragCellView, type DragView, type GhostState } from './store.js';
import { DRAG_MAX, aimRequest, dragCountLabel, dragShape, planDrag, type DragMode, type DragPlan } from './dragPlan.js';
import { floorThisRoom, nearestRoomSide, planFloorThisRoom, planRoomDrag, roomApplies, roomCountLabel, roomRect } from './dragPlan.js';
import { DragQueue, TokenBucket, topDown, type QueueItem, type QueueSnapshot } from './dragQueue.js';
import { clientSeasonalGate } from '../net/weather.js';

let reqSeq = 0;
/** Last aimed ground point (re-validated when the rotation/piece changes). */
let lastAim: (Vec2 & { level?: number; rot?: number }) | null = null;
/** The last two pieces this player placed (repeat along a run). */
let lastPlaced: { kind: PieceKind; x: number; z: number; rot: number; level: number } | null = null;
let prevPlaced: { x: number; z: number } | null = null;
/** Pending placement payloads by request id (to continue a run when the server confirms). */
const pendingPlaces = new Map<number, { kind: PieceKind; x: number; z: number; rot: number; level: number }>();

export function isBuilding(): boolean {
  return useBuildStore.getState().mode !== 'off';
}

export function enterBuild(mode: 'place' | 'remove' | 'clear' = 'place'): void {
  const ui = useUiStore.getState();
  ui.closePanel();
  if (ui.chatOpen && window.matchMedia('(max-width: 720px), (max-height: 500px)').matches) ui.setChatOpen(false);
  cancelPath();
  useBuildStore.getState().set({ mode, selected: null, selectedNature: null, refusal: null, editing: null });
  if (mode === 'place') reaim();
}

export function exitBuild(): void {
  queue.cancel('left build mode');
  useBuildStore.getState().set({ mode: 'off', ghost: null, selected: null, selectedNature: null, refusal: null, editing: null, drag: null, dragHover: '' });
  lastAim = null;
}

export function toggleBuild(): void {
  if (isBuilding()) exitBuild();
  else enterBuild('place');
}

export function setTool(mode: 'place' | 'remove' | 'clear'): void {
  clearDragView();
  useBuildStore.getState().set({ mode, selected: null, selectedNature: null, refusal: null, editing: null, ...(mode !== 'place' ? { ghost: null } : {}) });
  if (mode === 'place') reaim();
}

export function selectKind(kind: PieceKind): void {
  const st = useBuildStore.getState();
  // A house roof turns its ridge (two ways), everything else in quarter turns.
  clearDragView();
  st.set({ kind, mode: 'place', selected: null, selectedNature: null, refusal: null, ...(PIECES[kind].param === 'roof' ? { rot: st.rot % 2 } : {}) });
  if (st.ghost?.anchor) useBuildStore.getState().set({ ghost: null });
  reaim();
}

export function selectVariant(kind: PieceKind, variant: string): void {
  const st = useBuildStore.getState();
  st.set({ variants: { ...st.variants, [kind]: variant } });
  reaim();
}

export function rotate(dir = 1): void {
  const st = useBuildStore.getState();
  const steps = PIECES[st.kind].param === 'roof' ? 2 : 4;
  st.set({ rot: (((st.rot + dir) % steps) + steps) % steps });
  if (lastAim) lastAim.rot = undefined;
  if (replanRoom()) return;
  reaim();
}

export function setRoofOptions(o: { style?: 'gable' | 'hip'; pitch?: 0 | 1 }): void {
  useBuildStore.getState().set({ ...(o.style ? { roofStyle: o.style } : {}), ...(o.pitch !== undefined ? { roofPitch: o.pitch } : {}) });
  reaim();
}

/** Storey control: step the locked storey up / down (from automatic, start at the ghost's storey). */
export function stepStorey(dir: 1 | -1): void {
  const st = useBuildStore.getState();
  const def = PIECES[st.kind];
  const cur = st.lockLevel ?? st.ghost?.level ?? 0;
  const next = Math.max(def.minLevel, Math.min(Math.min(def.maxLevel, CONFIG.building.maxLevel), cur + dir));
  st.set({ lockLevel: next });
  reaim();
}
export function setAutoStorey(): void {
  useBuildStore.getState().set({ lockLevel: null });
  reaim();
}

export function setSignText(text: string): void {
  const st = useBuildStore.getState();
  const max = PIECES[st.kind].textMax ?? CONFIG.building.signMaxLength;
  st.set({ signText: text.slice(0, Math.max(max, CONFIG.building.signMaxLength)) });
}

/** Where the local player and everyone else stand (for the "someone is standing there" preview). */
function playerPositions(): Vec2[] {
  const out: Vec2[] = [];
  const lp = runtime.localPlayer;
  if (lp.ready) out.push({ x: lp.x, z: lp.z });
  for (const r of runtime.remotes.values()) if (r.render?.visible !== false && r.render) out.push({ x: r.render.x, z: r.render.z });
  return out;
}

function myId(): string {
  return useGameStore.getState().profile?.profileId ?? '';
}

function placementContext() {
  const lp = runtime.localPlayer;
  const helping = helpingRooms();
  // Brief BL: the ghost previews the seasonal gate as the server will judge it (absent before the first weather message).
  const seasonal = clientSeasonalGate();
  return { index: pieces.index, builderId: myId(), builderPos: lp.ready ? { x: lp.x, z: lp.z } : null, players: playerPositions(), cleared: useBuildStore.getState().cleared, ...(helping.length ? { helping } : {}), ...(seasonal ? { seasonal } : {}) };
}

function setGhost(res: PlacementResult, at: { x: number; z: number; level: number; rot: number }, extra: Partial<GhostState> = {}): void {
  const st = useBuildStore.getState();
  if (res.ok) {
    st.set({ ghost: { x: res.x, z: res.z, level: res.level, rot: res.rot, y: res.y, ok: true, message: '', ...(res.params ? { params: res.params } : {}), ...extra } });
  } else {
    st.set({
      ghost: { x: at.x, z: at.z, level: at.level, rot: at.rot, y: NaN, ok: false, message: refusalText(res.reason, res.label), ...(res.natureId ? { natureId: res.natureId } : {}), ...extra },
    });
  }
}

/** Validate the chosen piece at an exact spot (no snapping, no level search) and show the ghost. */
function aimExact(x: number, z: number, rot: number, level: number, extra: Partial<GhostState> = {}, params?: string): PlacementResult {
  const st = useBuildStore.getState();
  const res = validatePlacement({ kind: st.kind, variant: variantFor(st.kind), x, z, rot, level, ...(params ? { params: JSON.parse(params) } : {}) }, placementContext());
  setGhost(res, { x, z, level, rot }, { ...extra, ...(params && !res.ok ? { params } : {}) });
  return res;
}

/** Validate the current piece at a ground point (lowest valid storey, or the locked storey) and update the ghost. */
export function aimAt(p: Vec2, level?: number, rot?: number): void {
  lastAim = { x: p.x, z: p.z, ...(level !== undefined ? { level } : {}), ...(rot !== undefined ? { rot } : {}) };
  const st = useBuildStore.getState();
  if (st.mode !== 'place') return;
  const def = PIECES[st.kind];
  if (def.param === 'roof') return aimRoofAt(p);
  const r = rot ?? st.rot;
  // The same request every drag cell makes (dragPlan.ts aimRequest): snapped, locked / asked / lowest storey.
  const { req, res } = aimRequest(st.kind, variantFor(st.kind), p, r, st.lockLevel, level, placementContext());
  setGhost(res, { x: req.x, z: req.z, level: req.level, rot: r });
}

/** Re-run validation at the last aim point (piece/rotation changed, the world changed). */
export function reaim(): void {
  if (useBuildStore.getState().mode !== 'place') return;
  if (dragBusy()) return void useBuildStore.getState().set({ ghost: null });
  if (lastAim) return aimAt(lastAim, lastAim.level, lastAim.rot);
  // First aim: a couple of metres in front of the player.
  const lp = runtime.localPlayer;
  if (lp.ready) aimAt({ x: lp.x + Math.sin(lp.rot) * 2.5, z: lp.z + Math.cos(lp.rot) * 2.5 });
}

// ---------------------------------------------------------------------------
// House roof tool
// ---------------------------------------------------------------------------

/** Any of your walls / pillars near a ground point? */
function ownWallsNear(p: Vec2): boolean {
  const me = myId();
  return pieces.index.query({ minX: p.x - 7, maxX: p.x + 7, minZ: p.z - 7, maxZ: p.z + 7 }).some((q) => q.ownerId === me && PIECES[q.kind].structural);
}

/** Your walls / pillars near a ground point (where the cursor ray may meet a roof's base). */
function ownStructuralNear(g: Vec2): PieceRecord[] {
  const me = myId();
  return pieces.index.query({ minX: g.x - 14, maxX: g.x + 14, minZ: g.z - 14, maxZ: g.z + 14 }).filter((q) => q.ownerId === me && PIECES[q.kind].structural);
}

/** A probe point for the roof tool; `top`: the wall-top height it was taken at (the house it finds must have that top). */
interface RoofProbe extends Vec2 {
  top?: number;
}

/**
 * Probe points for the roof tool along the cursor ray: where it hits a piece first (what the player
 * points at), then — nearest the camera first — where it crosses the wall-top and mid-wall height of
 * each of your storeys nearby (pointing at a wall that is cut away or faded while you stand next to
 * it, or at the space above a house, lands on that house).
 */
function roofProbesFor(r: NonNullable<ReturnType<typeof screenRay>>, g: Vec2, hit: { point: { x: number; y: number; z: number } } | null): RoofProbe[] {
  const out: (RoofProbe & { y: number })[] = [];
  const tops = new Set<number>();
  for (const q of ownStructuralNear(g)) tops.add(Math.round(pieceTop(q) * 20) / 20);
  for (const top of tops)
    for (const h of [top, top - CONFIG.building.storeyHeight * 0.55]) {
      const at = rayAtHeight(r, h);
      if (at) out.push({ x: at.x, z: at.z, y: h, top });
    }
  out.sort((a, b) => b.y - a.y);
  return [...(hit ? [{ x: hit.point.x, z: hit.point.z }] : []), ...out.map(({ x, z, top }) => ({ x, z, top }))];
}

/** Wall-top height of the storey a roof span rests on (from a wall along its edge). */
function spanTop(span: RoofSpan): number | null {
  const me = myId();
  for (const q of pieces.index.query({ minX: span.x - span.sx / 2 - 0.3, maxX: span.x + span.sx / 2 + 0.3, minZ: span.z - span.sz / 2 - 0.3, maxZ: span.z + span.sz / 2 + 0.3 }))
    if (q.ownerId === me && q.level === span.level - 1 && PIECES[q.kind].structural) return pieceTop(q);
  return null;
}

/** The roof ghost for a span: the widest eaves that fit, validated exactly as the server will (fitRoof → validatePlacement). */
function roofGhostFor(span: RoofSpan, anchor?: { x: number; z: number }): void {
  const st = useBuildStore.getState();
  const res = fitRoof(span, st.rot, st.roofStyle, st.roofPitch, variantFor(st.kind), placementContext());
  const params = roofParamsString(roofParamsFor(span, st.rot, st.roofStyle, st.roofPitch));
  // An L roof goes on at rot 0 (its outline fixes both ridges).
  setGhost(res, { x: span.x, z: span.z, level: span.level, rot: span.outline ? 0 : st.rot % 2 }, { ...(anchor ? { anchor } : {}), ...(!res.ok ? { params } : {}) });
}

let roofAnchor: { x: number; z: number; level: number } | null = null;
/** Extra probe points from the last screen aim (wall hit, cursor ray at wall-top heights), reused by re-aims. */
let roofProbes: RoofProbe[] = [];
/** For the debug snapshot / tests: where the roof tool last looked. */
export function roofToolProbes(): readonly Vec2[] {
  return lastRoofProbes;
}
let lastRoofProbes: Vec2[] = [];
function aimRoofAt(p: Vec2, probes: readonly RoofProbe[] = roofProbes): void {
  const st = useBuildStore.getState();
  if (roofAnchor) {
    const span = roofSpanFromCorners(roofAnchor, p, roofAnchor.level);
    if (span) return roofGhostFor(span, { x: roofAnchor.x, z: roofAnchor.z });
    return void st.set({ ghost: { x: Math.round(p.x), z: Math.round(p.z), level: roofAnchor.level, rot: st.rot % 2, y: NaN, ok: false, message: 'Pick the opposite corner of the roof', anchor: { x: roofAnchor.x, z: roofAnchor.z } } });
  }
  // The storey lock does not apply: a roof always goes on the top storey of the house it covers.
  const all = [...probes, p];
  lastRoofProbes = all;
  // Nearest probe first: its house's roof — one roof over an L-shaped house, else the rectangle — or, half-built
  // (two sides), that rectangle in red with the open sides named.
  for (const q of all) {
    const span = roofTargetAt(pieces.index, myId(), [q]) ?? roofSpanAt(pieces.index, myId(), [q], 2);
    if (!span) continue;
    // A probe taken at a wall-top height only counts for a house with that top (not one it merely passes over).
    const top = (q as RoofProbe).top;
    if (top !== undefined) {
      const t = spanTop(span);
      if (t === null || Math.abs(t - top) > 0.15) continue;
    }
    return roofGhostFor(span);
  }
  st.set({
    ghost: {
      x: Math.round(p.x),
      z: Math.round(p.z),
      level: 1,
      rot: st.rot % 2,
      y: NaN,
      ok: false,
      message: ownWallsNear(p) ? 'One roof covers rectangles and L shapes — point inside the house, or click two opposite corners' : 'Point at a house you built (walls on at least three sides)',
    },
  });
}

// ---------------------------------------------------------------------------
// Aim from the screen
// ---------------------------------------------------------------------------

/** Which face of a wall a hit point is on: the mount's rotation facing out of that face. */
function faceRot(wall: PieceRecord, hit: { x: number; z: number }): number {
  const yaw = yawOfRot(wall.rot);
  const side = (hit.x - wall.x) * Math.sin(yaw) + (hit.z - wall.z) * Math.cos(yaw);
  return side >= 0 ? ((wall.rot % 4) + 4) % 4 : (wall.rot + 2) % 4;
}

const MOUNTABLE: readonly string[] = ['wall', 'wall_window', 'doorway'];
/** Pointing at a wall above this fraction of its height means "build on top of it". */
const STACK_FROM = 0.6;

/**
 * Aim from a screen point (mouse hover / tap): you build on what you point at
 * (see the header).
 */
export function aimFromScreen(clientX: number, clientY: number): void {
  const st = useBuildStore.getState();
  if (st.mode !== 'place') return;
  if (dragBusy()) return void st.set({ ghost: null });
  const g = groundFromScreen(clientX, clientY);
  const r = screenRay(clientX, clientY);
  const ctx = placementContext();
  const variant = variantFor(st.kind);
  const def = PIECES[st.kind];
  // Wall mounts look for a wall (past roofs and eaves in front of it); everything else takes the first visible piece.
  const accept = def.mount ? (id: string) => MOUNTABLE.includes(pieces.index.get(id)?.kind ?? '') : undefined;
  const hit = r ? pickPieceHit(clientX, clientY, accept) : null;
  const q = hit ? pieces.index.get(hit.id) : undefined;
  const valid = (p: Vec2, level: number) => {
    const s = snapToGrid(st.kind, p, st.rot);
    return validatePlacement({ kind: st.kind, variant, x: s.x, z: s.z, rot: st.rot, level }, ctx).ok;
  };

  // Wall mounts: onto the face of the wall under the cursor.
  if (def.mount) {
    if (q && hit && MOUNTABLE.includes(q.kind)) {
      lastAim = null;
      aimExact(q.x, q.z, faceRot(q, hit.point), q.level);
      return;
    }
    if (q && hit && PIECES[q.kind].mount) {
      lastAim = null;
      aimExact(q.x, q.z, q.rot, q.level);
      return;
    }
    const gp = g;
    if (gp) {
      // Nearest wall to the ground point (within a metre).
      let best: PieceRecord | null = null;
      let bd = 1.2;
      for (const w of pieces.index.query({ minX: gp.x - 1.5, maxX: gp.x + 1.5, minZ: gp.z - 1.5, maxZ: gp.z + 1.5 })) {
        if (!MOUNTABLE.includes(w.kind) || (st.lockLevel !== null && w.level !== st.lockLevel)) continue;
        const d = Math.hypot(w.x - gp.x, w.z - gp.z);
        if (d < bd) {
          bd = d;
          best = w;
        }
      }
      if (best) return void aimExact(best.x, best.z, faceRot(best, gp), best.level);
      st.set({ ghost: { x: Math.round(gp.x), z: Math.round(gp.z), level: 0, rot: st.rot, y: NaN, ok: false, message: 'Point at one of your walls' } });
    }
    return;
  }

  // House roof: the walled rectangle around where the cursor points (or a two-corner span).
  if (def.param === 'roof') {
    let p = g;
    if (roofAnchor && r) p = rayAtHeight(r, roofAnchorHeight()) ?? g;
    if (!p) return;
    lastAim = { x: p.x, z: p.z };
    // The cursor ray at each storey's wall-top and mid-wall height: pointing at a wall (even one cut away
    // or faded while you stand next to it) or at the roof ghost above the house lands on that house.
    const probes = r && !roofAnchor ? roofProbesFor(r, p, hit) : hit ? [{ x: hit.point.x, z: hit.point.z }] : [];
    roofProbes = probes;
    aimRoofAt(p, probes);
    return;
  }

  // Table-top things: onto the top of the table / counter under the cursor.
  if (def.top && q && hit && PIECES[q.kind].surface && hit.normalY > 0.6) {
    const s = snapToGrid(st.kind, hit.point, st.rot);
    const res = validatePlacement({ kind: st.kind, variant, x: s.x, z: s.z, rot: st.rot, level: q.level }, ctx);
    if (res.ok) return aimAt(hit.point, q.level);
  }

  // Walls upward: aimed at the upper part of one of your walls (its top or the top 40% of its face)
  // → straight on top of it, same line. Lower down, the cursor means the ground behind it.
  const upperPart = q && hit ? hit.normalY > 0.6 || hit.point.y - q.y >= STACK_FROM * CONFIG.building.storeyHeight : false;
  if (isWallKind(st.kind) && q && PIECES[q.kind].structural && upperPart && st.lockLevel === null) {
    let at = stackOnto(q, st.kind);
    // Climb past storeys that are already built.
    for (let i = 0; at && i < CONFIG.building.maxLevel; i++) {
      if (st.lockLevel !== null && at.level !== st.lockLevel) {
        if (at.level > st.lockLevel) break;
        at = { ...at, level: at.level + 1 };
        continue;
      }
      const res = validatePlacement({ kind: st.kind, variant, x: at.x, z: at.z, rot: at.rot, level: at.level }, ctx);
      if (res.ok || res.reason !== 'overlap') {
        lastAim = { x: at.x, z: at.z, level: at.level, rot: at.rot };
        setGhost(res, at, { extend: q.id });
        return;
      }
      at = { ...at, level: at.level + 1 };
    }
  }

  // Locked storey: the cursor ray at that storey's base height; a wall right below is highlighted.
  if (st.lockLevel !== null && r && g) {
    const h = storeyBaseHeight(g, st.lockLevel, r);
    const p = rayAtHeight(r, h) ?? g;
    aimAt(p, st.lockLevel);
    const gh = useBuildStore.getState().ghost;
    if (gh && isWallKind(st.kind)) {
      const below = pieces.index.query({ minX: gh.x - 0.05, maxX: gh.x + 0.05, minZ: gh.z - 0.05, maxZ: gh.z + 0.05 }).find((w) => w.level === gh.level - 1 && w.x === gh.x && w.z === gh.z && PIECES[w.kind].structural);
      if (below) useBuildStore.getState().set({ ghost: { ...gh, extend: below.id } });
    }
    return;
  }

  // 1. Pointing at a piece's top face.
  if (q && hit && hit.normalY > 0.6) {
    const qd = PIECES[q.kind];
    const level = qd.structural ? q.level + 1 : q.kind === 'floor' && q.level > 0 ? q.level : -1;
    if (level >= def.minLevel && level <= def.maxLevel && valid(hit.point, level)) return aimAt(hit.point, level);
  }
  // 2. Pieces that never stand on the ground (chimneys): the highest storey top under the cursor.
  if (r && g && def.minLevel >= 1) {
    const heights = new Map<string, { h: number; level: number }>();
    for (const p of pieces.index.query({ minX: g.x - 14, maxX: g.x + 14, minZ: g.z - 14, maxZ: g.z + 14 })) {
      if (!PIECES[p.kind].structural || p.level + 1 > CONFIG.building.maxLevel) continue;
      const h = pieceTop(p);
      heights.set(`${Math.round(h * 20)}|${p.level + 1}`, { h, level: p.level + 1 });
    }
    let best: { p: Vec2; level: number } | null = null;
    for (const { h, level } of heights.values()) {
      if (best && level <= best.level) continue;
      const p = rayAtHeight(r, h);
      if (p && valid(p, level)) best = { p, level };
    }
    if (best) return aimAt(best.p, best.level);
  }
  if (!g) return;
  // 3. The ground under the cursor (climbs onto your own pieces there). On a slope a house's ground storey
  // stands above the terrain: pointing at the top of one of its floors (or other ground pieces) means
  // that spot, not the terrain the cursor ray would reach behind it.
  if (q && hit && hit.normalY > 0.6 && q.level === 0 && FOUNDATION_KINDS.has(q.kind) && def.minLevel === 0) return aimAt(hit.point);
  aimAt(g);
  const gh = useBuildStore.getState().ghost;
  if (r && gh?.ok && gh.level > 0 && Number.isFinite(gh.y)) {
    const p = rayAtHeight(r, gh.y);
    if (p && valid(p, gh.level)) aimAt(p, gh.level);
  }
}

/** Base height of a storey near a ground point: the top of your walls of the storey below, else ground + storeys. */
function storeyBaseHeight(g: Vec2, level: number, ray: Ray | null = null): number {
  if (level <= 0) return groundAt(g);
  const walls: WallTop[] = [];
  for (const q of pieces.index.query({ minX: g.x - 8, maxX: g.x + 8, minZ: g.z - 8, maxZ: g.z + 8 })) if (q.level === level - 1 && PIECES[q.kind].structural) walls.push({ x: q.x, z: q.z, top: pieceTop(q) });
  return lockPlaneHeight(walls, ray, groundAt(g) + level * CONFIG.building.storeyHeight);
}
function groundAt(g: Vec2): number {
  return groundHeight(g.x, g.z);
}
function roofAnchorHeight(): number {
  if (!roofAnchor) return 0;
  return storeyBaseHeight(roofAnchor, roofAnchor.level);
}

/** Confirm the ghost (click / Place button). */
export function placeGhost(): boolean {
  const st = useBuildStore.getState();
  if (st.mode === 'place' && st.drag?.phase === 'pending') return commitDrag();
  const g = st.ghost;
  if (st.mode !== 'place' || !g) return false;
  const def = PIECES[st.kind];
  // House roof fallback: the first click sets the corner.
  if (def.param === 'roof' && !g.ok && !g.anchor && /corners/.test(g.message)) {
    roofAnchor = { x: Math.round(g.x), z: Math.round(g.z), level: g.level };
    st.set({ refusal: null });
    reaim();
    return false;
  }
  if (!g.ok) {
    st.set({ refusal: { text: g.message, at: Date.now() } });
    return false;
  }
  const text = st.signText.trim();
  if (def.text && !text) {
    st.set({ refusal: { text: refusalText('text_required'), at: Date.now() } });
    return false;
  }
  const params = g.params ? (JSON.parse(g.params) as { w: number; d: number; s: string; p: number; o?: number; l?: number[] }) : null;
  const payload = {
    reqId: ++reqSeq,
    kind: st.kind,
    variant: variantFor(st.kind),
    x: g.x,
    z: g.z,
    rot: g.rot,
    level: g.level,
    ...(def.text ? { text } : {}),
    ...(params ? { params: { w: params.w, d: params.d, style: params.s, pitch: params.p, ...(params.o !== undefined ? { overhang: params.o } : {}), ...(params.l ? { outline: params.l } : {}) } } : {}),
  };
  if (!sendBuild(C2S.buildPlace, payload)) return false;
  pendingPlaces.set(payload.reqId, { kind: st.kind, x: g.x, z: g.z, rot: g.rot, level: g.level });
  roofAnchor = null;
  st.set({ pending: st.pending + 1 });
  return true;
}

/** Server confirmed a placement: walls / fences continue along their run (the ghost moves on). */
export function afterPlaced(reqId: number): void {
  const p = pendingPlaces.get(reqId);
  pendingPlaces.delete(reqId);
  if (!p) return;
  prevPlaced = lastPlaced ? { x: lastPlaced.x, z: lastPlaced.z } : null;
  if (lastPlaced && Math.hypot(lastPlaced.x - p.x, lastPlaced.z - p.z) > PIECES[p.kind].w + 0.1) prevPlaced = null;
  lastPlaced = p;
  const st = useBuildStore.getState();
  if (st.mode !== 'place' || st.kind !== p.kind) return;
  const runs = isWallKind(p.kind) && p.kind !== 'pillar' ? true : p.kind === 'fence';
  if (!runs) return;
  const next = nextInRun(p, prevPlaced);
  lastAim = { x: next.x, z: next.z, level: p.level, rot: p.rot };
  aimExact(next.x, next.z, p.rot, p.level);
}

/** Repeat last: put the ghost on the next segment of the run (the "Next" button). */
export function nextSegment(): void {
  if (!lastPlaced) return;
  const next = nextInRun(lastPlaced, prevPlaced);
  lastAim = { x: next.x, z: next.z, level: lastPlaced.level, rot: lastPlaced.rot };
  aimExact(next.x, next.z, lastPlaced.rot, lastPlaced.level);
}

export function canRepeat(): boolean {
  return lastPlaced !== null;
}

// ---------------------------------------------------------------------------
// Remove / clear / edit
// ---------------------------------------------------------------------------

/** The nearest clearable bush / rock (and tree, unless `trees` is false) not cleared yet to a ground point. */
export function natureNear(p: Vec2, within = 1.4, trees = true): string | null {
  const cleared = useBuildStore.getState().cleared;
  let best: string | null = null;
  let bd = within;
  for (const n of clearableNature().values()) {
    if (cleared.has(n.id) || (!trees && n.kind === 'tree')) continue;
    const d = Math.hypot(n.position.x - p.x, n.position.z - p.z) - n.radius * 0.5;
    if (d < bd) {
      bd = d;
      best = n.id;
    }
  }
  return best;
}

/**
 * The tree under a screen point: the cursor ray passing through its trunk or canopy (the ground under
 * the cursor is far behind a tall tree). Any tree — protected ones too, so the card can say why it stays.
 */
export function treeAt(clientX: number, clientY: number): string | null {
  const r = screenRay(clientX, clientY);
  if (!r) return null;
  const cleared = useBuildStore.getState().cleared;
  let best: string | null = null;
  let bestT = Infinity;
  for (const t of TREES) {
    if (cleared.has(t.id)) continue;
    const s = t.scale;
    const g = terrainHeight(t.position.x, t.position.z);
    // Trunk + canopy as a vertical capsule: axis from the ground to the crown, radius ~ the canopy.
    const y0 = g + 0.3;
    const y1 = g + 4.2 * s;
    const rad = Math.max(0.6, 1.25 * s);
    // Closest approach between the ray and the vertical axis segment.
    const dx = r.o.x - t.position.x;
    const dz = r.o.z - t.position.z;
    const a = r.d.x * r.d.x + r.d.z * r.d.z;
    if (a < 1e-9) continue;
    const tt = -(dx * r.d.x + dz * r.d.z) / a;
    if (tt <= 0 || tt >= bestT) continue;
    const px = r.o.x + r.d.x * tt - t.position.x;
    const pz = r.o.z + r.d.z * tt - t.position.z;
    const py = r.o.y + r.d.y * tt;
    if (px * px + pz * pz > rad * rad || py < y0 || py > y1) continue;
    bestT = tt;
    best = t.id;
  }
  return best;
}

/** Remove / clear tool: select the piece (or bush / rock / tree) under a screen point. */
export function selectAt(clientX: number, clientY: number): void {
  const st = useBuildStore.getState();
  const id = st.mode === 'clear' ? null : pickPiece(clientX, clientY);
  let nature: string | null = null;
  if (!id) {
    const g = groundFromScreen(clientX, clientY);
    nature = (g ? natureNear(g, 1.4, false) : null) ?? treeAt(clientX, clientY);
  }
  st.set({ selected: id, selectedNature: nature, refusal: null, editing: null });
}

export function removePiece(id: string): boolean {
  const p = pieces.index.get(id);
  // Yours, or one a helper added for you (you host it): the server decides, this only avoids a pointless request.
  if (!p || !mayRemove(myId(), p)) return false;
  if (!sendBuild(C2S.buildRemove, { reqId: ++reqSeq, id })) return false;
  const st = useBuildStore.getState();
  st.set({ pending: st.pending + 1, selected: null });
  return true;
}

// ---------------------------------------------------------------------------
// Brief TD: take down my holiday pieces — only when the owner presses it (two taps in the remove panel).
// Nothing here reminds, asks or removes anything by itself.
// ---------------------------------------------------------------------------

/** Brief TD: how many festive pieces (wreaths, holiday trees) `profileId` itself placed and still has up. */
export function takeDownCount(index: { ownedBy(ownerId: string): readonly { kind: PieceKind }[] }, profileId: string | null | undefined): number {
  if (!profileId) return 0;
  let n = 0;
  for (const p of index.ownedBy(profileId)) if (PIECES[p.kind]?.seasonal === 'festive') n++;
  return n;
}

/** The last answer to a take-down this tab sent (for `snapshot().takeDown`). */
let lastTakeDown: BuildTakeDownResultPayload | null = null;
let takeDownSent = 0;
net.on(S2C.buildTakeDownResult, (r) => {
  lastTakeDown = r;
  // A rate-limit refusal is already told by the S2C.rateLimited toast (ui/bridge); everything else through the queue.
  if (r.reason === 'rate_limited') return;
  toasts.push({ level: 'info', text: r.text, ttlMs: 5000 });
});
registerDebugSection('takeDown', () => ({ count: takeDownCount(pieces.index, myId()), sent: takeDownSent, last: lastTakeDown ? { ...lastTakeDown } : null }));

/** Send C2S.buildTakeDown (the server lists your own festive pieces and removes each through the rules of `remove`). */
export function takeDown(): boolean {
  if (!takeDownCount(pieces.index, myId())) return false;
  if (!net.send(C2S.buildTakeDown, { reqId: ++reqSeq })) return false;
  bucket.take(); // one token of the build bucket, as the server takes
  takeDownSent++;
  useBuildStore.getState().set({ selected: null });
  return true;
}

/** Clear a bush / small rock / tree (server validates range, zones, protection and the daily cap). */
export function clearNature(id: string): boolean {
  if (!sendBuild(C2S.buildClear, { reqId: ++reqSeq, id })) return false;
  const st = useBuildStore.getState();
  st.set({ pending: st.pending + 1, selectedNature: null });
  return true;
}

/** Owner: new words for a sign / name board. */
export function editText(id: string, text: string): boolean {
  if (!text.trim()) return false;
  if (!sendBuild(C2S.buildEditText, { reqId: ++reqSeq, id, text: text.trim() })) return false;
  const st = useBuildStore.getState();
  st.set({ pending: st.pending + 1, editing: null });
  return true;
}

/**
 * Undo: remove the newest piece this player placed this session that still exists — or, when it came
 * from a drag, every piece of that drag still standing (one undo step), top storey first, through the
 * same paced queue (each one an ordinary remove).
 */
export function undo(): boolean {
  // Undo while a drag is still going in: stop it first (what is in so far is the drag to undo).
  if (queue.running) {
    if (queueOp === 'remove') return false;
    queue.cancel();
  }
  const st = useBuildStore.getState();
  const id = [...st.undo].reverse().find((x) => pieces.index.get(x));
  if (!id) return false;
  const g = groupOfPiece.get(id);
  if (g !== undefined) {
    const ids = (dragGroups.get(g) ?? []).filter((x) => pieces.index.get(x));
    dragGroups.delete(g);
    for (const x of ids) groupOfPiece.delete(x);
    st.set({ undo: st.undo.filter((x) => !ids.includes(x)), selected: null });
    const list = topDown(ids.map((x) => pieces.index.get(x)!));
    startQueue(
      'remove',
      list.map((p) => ({ op: 'remove' as const, id: p.id, level: p.level, y: p.y })),
      null,
    );
    return true;
  }
  st.set({ undo: st.undo.filter((x) => x !== id) });
  return removePiece(id);
}

/** Report a piece through the existing report flow (reports its owner, with the piece as details). */
export function reportPiece(id: string): void {
  const p = pieces.index.get(id);
  if (!p) return;
  // Brief MN: a menu's evidence is its decoded menu (not its JSON).
  const details = isMenuKind(p.kind) ? menuReportDetails(p) : `Built piece ${p.id} (${PIECES[p.kind].name}) at ${p.x},${p.z}${p.text ? `, sign text: "${p.text}"` : ''}`;
  if (net.send(C2S.report, { target: '', profileId: p.ownerId, reason: 'inappropriate_content', details })) {
    toasts.push({ level: 'info', text: `Thanks — ${p.ownerName || 'the builder'} has been reported to the moderators.`, ttlMs: 5000 });
  }
  useBuildStore.getState().set({ selected: null });
}

export function unstuck(): void {
  if (net.send(C2S.unstuck, {})) cancelPath();
}

// ---------------------------------------------------------------------------
// Drag to build (Line / Area): plan with the shared predicate, send through the paced queue
// ---------------------------------------------------------------------------

/**
 * The client's mirror of the build bucket (CONFIG.rateLimits.build, at the client limiter's 0.9 refill):
 * every build request this client sends (single place, remove, clear, edit, each drag piece) takes a
 * token, so the drag queue paces itself to what the limiter and the server will accept.
 */
const bucket = new TokenBucket(CONFIG.rateLimits.build.capacity, CONFIG.rateLimits.build.refillPerSecond * 0.9, () => performance.now());

type BuildSend = typeof C2S.buildPlace | typeof C2S.buildRemove | typeof C2S.buildClear | typeof C2S.buildEditText;
/** Send a build request (a token of the mirror bucket when it goes out). */
function sendBuild<T extends BuildSend>(type: T, payload: C2SPayloads[T]): boolean {
  if (!net.send(type, payload)) return false;
  bucket.take();
  return true;
}

/** Last local "too fast" for a build request (the limiter's retryInMs). */
let lastLimitWait = 0;
let queueOp: 'place' | 'remove' = 'place';
/** Drag groups for Undo: group id → piece ids, piece id → group id. */
const dragGroups = new Map<number, string[]>();
const groupOfPiece = new Map<string, number>();
let groupSeq = 0;
let currentGroup: number | null = null;
/** The drag being planned (press point, last point, current plan; `touch`: the plan waits for Place). */
let planning: { start: Vec2; end?: Vec2; touch?: boolean; plan: DragPlan | null } | null = null;
/** Cells of the drag the queue is building (index-aligned with the queue's items). */
let building: DragCellView[] = [];

const queue = new DragQueue({
  now: () => performance.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  bucket,
  nextReqId: () => ++reqSeq,
  check(item) {
    if (item.op === 'remove') return pieces.index.get(item.id) ? { ok: true } : { ok: false, reason: 'not_found', message: 'Already gone' };
    const res = validatePlacement(item.req, placementContext());
    return res.ok ? { ok: true } : { ok: false, reason: res.reason, message: refusalText(res.reason, res.label) };
  },
  send(item, reqId) {
    if (useGameStore.getState().connection !== 'connected') return { why: 'disconnected' };
    lastLimitWait = 0;
    const ok = item.op === 'place' ? net.send(C2S.buildPlace, { reqId, ...item.req }) : net.send(C2S.buildRemove, { reqId, id: item.id });
    if (!ok) return useGameStore.getState().connection === 'connected' ? { why: 'limited', retryInMs: lastLimitWait || 600 } : { why: 'disconnected' };
    const st = useBuildStore.getState();
    st.set({ pending: st.pending + 1 });
    return true;
  },
  onUpdate: (s) => applyQueue(s),
});

/** The queue changed: cell states and the status line. */
function applyQueue(s: QueueSnapshot): void {
  const st = useBuildStore.getState();
  const view = st.drag;
  if (!view || (view.phase !== 'building' && view.phase !== 'done')) return;
  const cells: DragCellView[] =
    s.op === 'place'
      ? building.map((c, i) => {
          const it = s.items[i];
          return { ...c, state: it?.state ?? c.state, message: it?.state === 'refused' ? (it.message ?? c.message) : c.message };
        })
      : [];
  const running = s.phase === 'running';
  const tone: DragView['tone'] = s.phase === 'stopped' || s.phase === 'cancelled' || (s.phase === 'done' && s.refused > 0) ? 'bad' : running ? 'soft' : 'ok';
  let text = s.text;
  if (s.phase === 'done' && s.op === 'remove') text = `undone: ${s.done} removed${s.refused ? `, ${s.refused} refused` : ''}`;
  st.set({ drag: { ...view, cells, phase: running ? 'building' : 'done', text: text.charAt(0).toUpperCase() + text.slice(1), tone, at: Date.now() } });
  if (!running) {
    currentGroup = null;
    // The world changed under the pointer: the single ghost shows again where it was aimed.
    reaimSoonAfterDrag();
  }
}

let reaimTimer: ReturnType<typeof setTimeout> | null = null;
function reaimSoonAfterDrag(): void {
  if (reaimTimer) clearTimeout(reaimTimer);
  reaimTimer = setTimeout(() => {
    reaimTimer = null;
    reaim();
  }, 30);
}

/** A drag is being planned, waits for Place, or is going in: the single ghost stays hidden. */
function dragBusy(): boolean {
  const ph = useBuildStore.getState().drag?.phase;
  return ph === 'planning' || ph === 'pending' || ph === 'building';
}

export function setDragMode(m: DragMode): void {
  const st = useBuildStore.getState();
  if (st.dragMode === m) return;
  if (!queue.running) clearDragView();
  st.set({ dragMode: m });
  reaim();
}

/** Line / Area applies now: placing, a drag mode on, a piece that drags (walls, fences, floors, rugs), no drag going in. */
export function dragApplies(): boolean {
  const st = useBuildStore.getState();
  return st.mode === 'place' && st.dragMode !== 'single' && (st.dragMode === 'room' ? roomApplies(st.kind) : dragShape(st.kind) !== null) && !queue.running;
}

/** Forget the drag on screen (not one going in). */
function clearDragView(): void {
  planning = null;
  const st = useBuildStore.getState();
  if (st.drag && st.drag.phase !== 'building') st.set({ drag: null, dragHover: '' });
}

/** Where a drag point is: the ground, the locked storey's base height, or the top of a propped floor of yours. */
function dragPoint(clientX: number, clientY: number): Vec2 | null {
  const g = groundFromScreen(clientX, clientY);
  if (!g) return null;
  const st = useBuildStore.getState();
  const r = screenRay(clientX, clientY);
  if (st.lockLevel !== null && st.lockLevel > 0 && r) return rayAtHeight(r, storeyBaseHeight(g, st.lockLevel, r)) ?? g;
  const hit = r ? pickPieceHit(clientX, clientY) : null;
  const q = hit ? pieces.index.get(hit.id) : undefined;
  if (q && hit && hit.normalY > 0.6 && q.level === 0 && FOUNDATION_KINDS.has(q.kind) && q.ownerId === myId()) return { x: hit.point.x, z: hit.point.z };
  return { x: g.x, z: g.z };
}

function planNow(start: Vec2, end: Vec2): DragPlan | null {
  const st = useBuildStore.getState();
  if (st.dragMode === 'single') return null;
  if (st.dragMode === 'room') return planRoomDrag(start, end, st.kind, variantFor(st.kind), variantFor('floor'), roomDoorSide(start, end), st.roomFloors, st.lockLevel, placementContext(), groundHeight);
  return planDrag(st.dragMode, start, end, st.kind, variantFor(st.kind), st.rot, st.lockLevel, placementContext(), groundHeight);
}

function planText(plan: DragPlan, touch: boolean): { text: string; tone: DragView['tone'] } {
  const n = plan.cells.length;
  const bad = plan.cells.filter((c) => !c.ok);
  if (n === 0 && plan.message) return { text: plan.message, tone: 'bad' };
  if (n === 0) return { text: plan.skipped.length ? 'Already built here' : 'Nothing to build here', tone: 'bad' };
  const what = plan.shape ? roomCountLabel(plan.cells) : dragCountLabel(plan.kind, n);
  const cap = n >= DRAG_MAX ? ` (${DRAG_MAX} at most)` : '';
  const act = touch ? 'tap Place to build' : 'release to build';
  if (bad.length === n) return { text: `${what}${cap} · ${bad[0]!.message}`, tone: 'bad' };
  if (bad.length) return { text: `${what}${cap} · ${bad.length} can’t go here (${bad[0]!.message}) · ${act}`, tone: 'bad' };
  return { text: `${what}${cap} · ${act}`, tone: 'ok' };
}

function showPlan(plan: DragPlan | null, phase: 'planning' | 'pending', touch: boolean): void {
  const st = useBuildStore.getState();
  if (!plan) return void st.set({ drag: null });
  const { text, tone } = planText(plan, touch);
  const cells: DragCellView[] = plan.cells.map((c) => ({ ...cellView(plan, c), state: 'plan' }));
  st.set({ ghost: null, refusal: null, dragHover: '', drag: { kind: plan.kind, variant: plan.variant, cells, phase, text, tone, at: Date.now(), skipped: plan.skipped.length } });
}

/** A press-drag on the ground began (Line / Area): plan from here. */
export function beginDrag(clientX: number, clientY: number, touch: boolean): boolean {
  if (!dragApplies()) return false;
  const p = dragPoint(clientX, clientY);
  if (!p) return false;
  planning = { start: p, end: p, touch, plan: planNow(p, p) };
  showPlan(planning.plan, 'planning', touch);
  return true;
}

/** The pointer moved while dragging: re-plan the run / rectangle (a ghost per cell, green / red). */
export function updateDrag(clientX: number, clientY: number, touch: boolean): void {
  if (!planning) return;
  const p = dragPoint(clientX, clientY);
  if (!p) return;
  planning.end = p;
  planning.plan = planNow(planning.start, p);
  showPlan(planning.plan, 'planning', touch);
}

/** Release: desktop builds at once; touch waits for Place (the plan stays on screen). */
export function endDrag(commit: boolean): void {
  if (!planning) return;
  const plan = planning.plan;
  if (!plan) return void clearDragView();
  if (commit) return void commitDrag();
  showPlan(plan, 'pending', true);
}

/** A drag gesture was interrupted (a second finger, the pointer cancelled): drop the plan. */
export function abortDrag(): void {
  if (planning && useBuildStore.getState().drag?.phase === 'planning') clearDragView();
  planning = null;
}

/** Build the planned drag: every cell an ordinary placement, re-validated as it is sent. */
export function commitDrag(): boolean {
  const plan = planning?.plan;
  const st = useBuildStore.getState();
  if (!plan || !plan.cells.length || st.mode !== 'place') {
    clearDragView();
    return false;
  }
  planning = null;
  currentGroup = ++groupSeq;
  dragGroups.set(currentGroup, []);
  building = plan.cells.map((c) => ({ ...cellView(plan, c), state: 'waiting' }));
  startQueue(
    'place',
    plan.cells.map((c) => ({ op: 'place' as const, req: c.req })),
    { kind: plan.kind, variant: plan.variant, cells: building, phase: 'building', text: '', tone: 'soft', at: Date.now(), skipped: plan.skipped.length },
  );
  return true;
}

function startQueue(op: 'place' | 'remove', items: QueueItem[], view: DragView | null): void {
  queueOp = op;
  const st = useBuildStore.getState();
  st.set({ ghost: null, dragHover: '', drag: view ?? { kind: st.kind, variant: variantFor(st.kind), cells: [], phase: 'building', text: '', tone: 'soft', at: Date.now(), skipped: 0 } });
  queue.start(items);
}

/** Esc: drop a drag being planned / waiting for Place, or stop one going in. True if there was one. */
export function cancelDrag(): boolean {
  if (queue.cancel()) return true;
  const st = useBuildStore.getState();
  if (planning || (st.drag && st.drag.phase !== 'done')) {
    clearDragView();
    return true;
  }
  return false;
}

/** The drag cell (of the drag on screen) under a screen point. */
function dragCellAt(clientX: number, clientY: number): DragCellView | null {
  const view = useBuildStore.getState().drag;
  if (!view || !view.cells.length) return null;
  const g = dragPoint(clientX, clientY);
  if (!g) return null;
  for (const c of view.cells) {
    if (c.state === 'placed' || c.state === 'removed' || c.state === 'dropped') continue;
    const f = footprintOf({ kind: c.kind ?? view.kind, x: c.x, z: c.z, rot: c.rot });
    const m = Math.min(f.maxX - f.minX, f.maxZ - f.minZ) < 0.5 ? 0.35 : 0.02;
    if (g.x >= f.minX - m && g.x <= f.maxX + m && g.z >= f.minZ - m && g.z <= f.maxZ + m) return c;
  }
  return null;
}

/**
 * Hover (mouse) or tap (touch) over the drag on screen: a red cell says why in the status line.
 * Returns true when the point is on one of its cells (the single ghost is then not re-aimed).
 */
export function pointAtDrag(clientX: number, clientY: number): boolean {
  const st = useBuildStore.getState();
  if (!st.drag || st.drag.phase === 'planning' || !st.drag.cells.length) return false;
  const c = dragCellAt(clientX, clientY);
  const text = c && (!c.ok || c.state === 'refused') ? c.message : '';
  if (text !== st.dragHover) st.set({ dragHover: text });
  return !!c;
}

/** Touch: a tap on the drag on screen shows that cell's reason; off it, the drag is put away (a new aim). */
export function tapDrag(clientX: number, clientY: number): boolean {
  const st = useBuildStore.getState();
  if (!st.drag || st.drag.phase === 'planning' || st.drag.phase === 'building') return false;
  if (pointAtDrag(clientX, clientY)) return true;
  clearDragView();
  return false;
}

let dragInstalled = false;
let ghosts: typeof import('./dragGhosts.js') | null = null;
/** Server answers / limiter refusals / disconnects for the drag queue, the drag ghosts and the `buildDrag` debug section. */
export function installDrag(): () => void {
  if (dragInstalled) return () => undefined;
  dragInstalled = true;
  const offs = [
    net.on(S2C.buildResult, (r) => {
      if (!queue.owns(r.reqId)) return;
      if (r.ok && r.action === 'place' && r.pieceId && currentGroup !== null) {
        dragGroups.get(currentGroup)?.push(r.pieceId);
        groupOfPiece.set(r.pieceId, currentGroup);
      }
      queue.result(r.reqId, { ok: r.ok, ...(r.reason ? { reason: r.reason } : {}), ...(r.message ? { message: r.message } : {}), ...(r.pieceId ? { pieceId: r.pieceId } : {}) });
    }),
    net.on(S2C.rateLimited, (r) => {
      if (r.action === C2S.buildPlace || r.action === C2S.buildRemove || r.action === C2S.buildClear || r.action === C2S.buildEditText) {
        lastLimitWait = r.retryInMs;
        bucket.drain();
      }
    }),
    net.onLifecycle((e) => {
      if (e === 'dropped' || e === 'left' || e === 'joined') queue.cancel('disconnected');
    }),
  ];
  registerDebugSection('buildDrag', () => {
    const st = useBuildStore.getState();
    const q = queue.snapshot();
    return {
      mode: st.dragMode,
      applies: dragApplies(),
      view: st.drag ? { ...st.drag, cells: st.drag.cells.map((c) => ({ ...c })) } : null,
      hover: st.dragHover,
      queue: { phase: q.phase, op: q.op, total: q.total, current: q.current, done: q.done, refused: q.refused, rateWaits: q.rateWaits, stopReason: q.stopReason ?? null, text: q.text, items: q.items },
      bucket: Math.round(bucket.level() * 100) / 100,
      groups: [...dragGroups.values()].map((g) => [...g]),
      ghosts: ghosts?.dragGhostStats() ?? null,
      roomFloors: st.roomFloors,
      roomFloor: st.roomFloor,
    };
  });
  // "Floor this room": is the player standing in a floorless room of their own? (cheap; only when they move or pieces change)
  const roomPoll = setInterval(refreshRoomFloor, 300);
  offs.push(() => clearInterval(roomPoll));
  // The instanced drag ghosts are mounted in the canvas (<DragGhosts /> in BuildLayer); their counts for the
  // debug section load on their own, off the import path of everything using actions.
  void import('./dragGhosts.js').then((m) => {
    ghosts = m;
  });
  return () => {
    for (const off of offs) off();
    dragInstalled = false;
  };
}

// ---------------------------------------------------------------------------
// Room drag and "Floor this room" (cycle 05 Brief RD): entry points into the same plan / queue
// ---------------------------------------------------------------------------

/** A plan cell as the store shows it (a room's cells carry their own piece). */
function cellView(plan: DragPlan, c: DragPlan['cells'][number]): Omit<DragCellView, 'state'> {
  const own = c.req.kind !== plan.kind || c.req.variant !== plan.variant;
  return { x: c.req.x, z: c.req.z, rot: c.req.rot, level: c.req.level, y: c.y, ok: c.ok, message: c.message, ...(own ? { kind: c.req.kind, variant: c.req.variant } : {}) };
}

/** Room mode: the doorway's side — the side nearest the player, stepped on by Rotate. */
function roomDoorSide(start: Vec2, end: Vec2): number {
  const lp = runtime.localPlayer;
  const near = nearestRoomSide(roomRect(start, end), lp.ready ? { x: lp.x, z: lp.z } : null);
  return (near + useBuildStore.getState().rot) % 4;
}

/** Rotate during a room drag (planning, or waiting for Place on touch): the doorway moves to the next side. */
function replanRoom(): boolean {
  const st = useBuildStore.getState();
  if (!planning || st.dragMode !== 'room' || !planning.end) return false;
  const ph = st.drag?.phase;
  if (ph !== 'planning' && ph !== 'pending') return false;
  planning.plan = planNow(planning.start, planning.end);
  showPlan(planning.plan, ph, !!planning.touch);
  return true;
}

/** The Floors checkbox (Room mode): floors inside the room even on flat ground. */
export function setRoomFloors(on: boolean): void {
  const st = useBuildStore.getState();
  if (st.roomFloors === on) return;
  st.set({ roomFloors: on });
  replanRoom();
}

let roomPollKey = '';
/** Re-check the "Floor this room" offer when the player moved or the pieces changed. */
function refreshRoomFloor(): void {
  const st = useBuildStore.getState();
  const lp = runtime.localPlayer;
  if (st.mode !== 'place' || !lp.ready || !st.synced) {
    roomPollKey = '';
    if (st.roomFloor) st.set({ roomFloor: null });
    return;
  }
  const key = `${Math.round(lp.x * 5)},${Math.round(lp.z * 5)},${Math.round(lp.y * 5)},${pieces.version},${myId()}`;
  if (key === roomPollKey) return;
  roomPollKey = key;
  const offer = floorThisRoom(pieces.index, myId(), { x: lp.x, z: lp.z, y: lp.y });
  const next = offer ? { missing: offer.missing.length, total: offer.total } : null;
  const cur = st.roomFloor;
  if (next?.missing !== cur?.missing || next?.total !== cur?.total) st.set({ roomFloor: next });
}

/** "Floor this room" (the status-strip action): the room's missing floor tiles, through the same queue (one undo step). */
export function floorRoomNow(): boolean {
  const st = useBuildStore.getState();
  const lp = runtime.localPlayer;
  if (st.mode !== 'place' || queue.running || !lp.ready) return false;
  const offer = floorThisRoom(pieces.index, myId(), { x: lp.x, z: lp.z, y: lp.y });
  if (!offer) return false;
  const plan = planFloorThisRoom(offer, variantFor('floor'), placementContext(), groundHeight);
  if (!plan.cells.some((c) => c.ok)) {
    st.set({ refusal: { text: plan.cells[0]?.message || 'Nothing to build here', at: Date.now() } });
    return false;
  }
  planning = { start: { x: lp.x, z: lp.z }, plan };
  return commitDrag();
}

/** Cancel a half-drawn two-corner roof (Esc / choosing another piece). */
export function cancelRoofSpan(): boolean {
  if (!roofAnchor) return false;
  roofAnchor = null;
  reaim();
  return true;
}
