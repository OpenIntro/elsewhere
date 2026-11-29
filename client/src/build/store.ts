/**
 * Build-mode UI state (low frequency → zustand) and the client's copy of the
 * world's pieces (module-level index, NOT React state: thousands of pieces
 * are read by the renderer through `pieces.version`).
 */
import { create } from 'zustand';
import { PIECES, PieceIndex, type PieceKind, type PieceRecord, type RoofStyle } from '@elsewhere/shared';
import type { DragMode } from './dragPlan.js';

/** place = build; remove = pick your pieces to remove (others' to report); clear = bushes / small rocks. */
export type BuildMode = 'off' | 'place' | 'remove' | 'clear';

export interface GhostState {
  x: number;
  z: number;
  level: number;
  /** The piece's own rotation (stacking and wall mounts pick it; usually the chosen one). */
  rot: number;
  y: number;
  ok: boolean;
  message: string;
  /** House roof: the parametric size/style (RoofParams JSON). */
  params?: string;
  /** Refused only because of a clearable bush / rock: which one (the UI offers "Clear"). */
  natureId?: string;
  /** The wall this placement extends upward (highlighted). */
  extend?: string;
  /** House roof tool: a two-corner span is being drawn from this corner. */
  anchor?: { x: number; z: number };
}

/** One cell of a drag on screen (ghost + state). */
export interface DragCellView {
  x: number;
  z: number;
  rot: number;
  level: number;
  /** Where its ghost stands. */
  y: number;
  /** The shared predicate's verdict when planned (green / red). */
  ok: boolean;
  /** Why it is red ('' when green). */
  message: string;
  /** plan = not sent yet; then the queue's state of that cell. */
  state: 'plan' | 'waiting' | 'sending' | 'placed' | 'removed' | 'refused' | 'dropped';
  /** A room drag mixes pieces (walls, the doorway, floors): this cell's own piece (else the drag's). */
  kind?: PieceKind;
  variant?: string;
}

/** "Floor this room" on offer: the room of yours the player stands in has `missing` of `total` floor tiles to go. */
export interface RoomFloorView {
  missing: number;
  total: number;
}

/**
 * A drag (Line / Area) being planned, waiting for Place (touch), being built, or just built (refused
 * cells stay red with their reason). Undo of a drag shows here too (no cells).
 */
export interface DragView {
  kind: PieceKind;
  variant: string;
  cells: DragCellView[];
  phase: 'planning' | 'pending' | 'building' | 'done';
  /** Status line text ("6 walls · release to build", "placing 4 of 9…", "7 placed, 2 refused"). */
  text: string;
  tone: 'ok' | 'bad' | 'soft';
  /** When the phase last changed (ms, Date.now). */
  at: number;
  /** Cells left out because an identical piece is already there. */
  skipped: number;
}

export interface BuildUiState {
  mode: BuildMode;
  kind: PieceKind;
  /** Chosen variant per kind. */
  variants: Partial<Record<PieceKind, string>>;
  rot: number;
  signText: string;
  ghost: GhostState | null;
  /** Piece selected with the remove tool (own → Remove / Edit, others → Report). */
  selected: string | null;
  /** Bush / rock selected with the clear (or remove) tool. */
  selectedNature: string | null;
  /** Last server refusal (shown for a moment). */
  refusal: { text: string; at: number } | null;
  /** Ids this player placed this session, newest last (undo). */
  undo: string[];
  /** Waiting for a server answer. */
  pending: number;
  /** True once the join snapshot has fully arrived. */
  synced: boolean;
  /** Bumped when pieces change (UI counters). */
  version: number;
  /** Palette thumbnails (data URLs) rendered from the real templates. */
  thumbs: Record<string, string>;
  /** Palette tab. */
  category: string;
  /** Palette search ("" = show the tab). */
  query: string;
  /** Storey control: null = automatic (build on what you point at), else the ghost stays on this storey. */
  lockLevel: number | null;
  /** House roof options. */
  roofStyle: RoofStyle;
  roofPitch: 0 | 1;
  /** Text piece being edited (own sign / name board). */
  editing: string | null;
  /** Cleared bushes / rocks (ids), mirrored from the server. */
  cleared: ReadonlySet<string>;
  /** Brief GZ: unlock ids the town has earned at the Workshop (catalog `unlockedBy`), mirrored from the server. */
  unlocked: ReadonlySet<string>;
  /** Landscape phone strip: the palette is open over the strip (see dockReducer). */
  paletteOpen: boolean;
  /** Drag to build: Single (one piece, as always), Line (a run of walls / fences), Area (a rectangle of floors / rugs), Room (walls round a rectangle). */
  dragMode: DragMode;
  /** The current drag (see DragView), or null. */
  drag: DragView | null;
  /** Refusal text of the drag cell under the pointer / last tapped ('' = none). */
  dragHover: string;
  /** Room mode: the Floors checkbox (floors inside the room even on flat ground). */
  roomFloors: boolean;
  /** "Floor this room" offer for the room the player stands in (null = not offered). */
  roomFloor: RoomFloorView | null;
  set(p: Partial<BuildUiState>): void;
}

/**
 * Build dock layout. Desktop and portrait phones: the full dock. Landscape phones
 * (`STRIP_QUERY`): a slim strip (chosen-piece chip, Rotate, Undo, ···, Place, Done)
 * with the palette opened over it from the chip.
 */
export const STRIP_QUERY = '(max-height: 500px) and (orientation: landscape)';
export type DockLayout = 'closed' | 'dock' | 'strip' | 'strip-palette';
export interface DockState {
  open: boolean;
  palette: boolean;
  kind: PieceKind;
}
export type DockEvent =
  | { type: 'enter' }
  | { type: 'chip' }
  | { type: 'pick'; kind: PieceKind }
  | { type: 'collapse' }
  | { type: 'orient' }
  | { type: 'done' };

/** Pure dock state machine (the strip's palette overlay; the chosen piece survives everything but a new pick). */
export function dockReducer(s: DockState, e: DockEvent): DockState {
  switch (e.type) {
    case 'enter':
      return { ...s, open: true, palette: false };
    case 'chip':
      return s.open ? { ...s, palette: !s.palette } : s;
    case 'pick':
      return { ...s, kind: e.kind, palette: false };
    case 'collapse':
    case 'orient':
      return { ...s, palette: false };
    case 'done':
      return { ...s, open: false, palette: false };
  }
}

export function dockLayout(s: DockState, landscapePhone: boolean): DockLayout {
  if (!s.open) return 'closed';
  if (!landscapePhone) return 'dock';
  return s.palette ? 'strip-palette' : 'strip';
}

/** Apply a dock event to the store (BuildUi). */
export function dockEvent(e: DockEvent): void {
  const st = useBuildStore.getState();
  const next = dockReducer({ open: st.mode !== 'off', palette: st.paletteOpen, kind: st.kind }, e);
  if (next.palette !== st.paletteOpen) st.set({ paletteOpen: next.palette });
}

export const useBuildStore = create<BuildUiState>()((set) => ({
  mode: 'off',
  kind: 'floor',
  variants: {},
  rot: 0,
  signText: '',
  ghost: null,
  selected: null,
  selectedNature: null,
  refusal: null,
  undo: [],
  pending: 0,
  synced: false,
  version: 0,
  thumbs: {},
  category: 'structure',
  query: '',
  lockLevel: null,
  roofStyle: 'gable',
  roofPitch: 1,
  editing: null,
  cleared: new Set<string>(),
  unlocked: new Set<string>(),
  paletteOpen: false,
  dragMode: 'single',
  drag: null,
  dragHover: '',
  roomFloors: false,
  roomFloor: null,
  set: (p) => set(p),
}));

export function variantFor(kind: PieceKind): string {
  return useBuildStore.getState().variants[kind] ?? PIECES[kind].variants[0]!.id;
}

/** The client's copy of every piece in the world (authoritative data from the server). */
export const pieces = {
  index: new PieceIndex<PieceRecord>(),
  /** Increments on every change; renderers compare against their last seen value. */
  version: 0,
  /** Kinds touched since the renderer last rebuilt (null = everything). */
  dirtyKinds: new Set<PieceKind>() as Set<PieceKind> | null,
};

export function markDirty(kind: PieceKind | null): void {
  if (kind === null) pieces.dirtyKinds = null;
  else pieces.dirtyKinds?.add(kind);
  pieces.version++;
}
