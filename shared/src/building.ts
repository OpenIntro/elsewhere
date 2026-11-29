/**
 * Player building: the catalog (pure data) and the placement rulebook shared by
 * the server (authoritative validation) and the client (ghost preview), so the
 * two always agree.
 *
 *  - Grid: piece centres are multiples of CONFIG.building.grid (0.5 m);
 *    rotation is quarter turns (0..3). The UI snaps structural pieces to 1 m.
 *  - Levels: 0 = ground. Walls/pillars/doorways are one storey tall
 *    (CONFIG.building.storeyHeight). Floors and roofs at level L sit on top of
 *    structural pieces of level L-1; walls at L sit on walls of L-1 or on a
 *    floor at L; furniture at L >= 1 needs a floor at L. Pieces above ground
 *    may only rest on the builder's OWN pieces (nobody can build on, and so
 *    pin, someone else's house).
 *  - Overlap: pieces on the same level conflict when their footprints overlap
 *    and their layers clash (see LAYER_CLASH): a rug may lie on a floor, a
 *    table on a rug, but two walls may not cross.
 *  - Where: `buildableAt()` / `isBuildable()` — the ONE function that knows
 *    the protected zones: building footprints + door aprons (the official
 *    PROTECTED_ZONES / protectedZoneAt from world/interiors.ts, grown by
 *    PROTECTED_MARGINS.building), paths, the Town Square, a radius around
 *    every interactable (seats included; per kind: INTERACTABLE_MARGINS) and
 *    spawn point, landmarks, decks, water and off-island. What may be cleared
 *    is decided on the frozen NATURE_MARGINS (`buildableAtWith`).
 *  - Collision: only ground-level (level 0) solid pieces block movement; their
 *    colliders (`pieceColliders`) go into the shared dynamic collider layer
 *    (collision.ts) on both server and client. Doorways and gates are two
 *    posts with a walkable gap.
 *
 * This file is the public API: explicit named re-exports of the submodules in
 * ./building/ (catalog, geometry, roofs, pieceIndex, protected, support,
 * foundation, walk, validate, helperRules, clearing, seats, run). Import from here,
 * never from a submodule; names a submodule exports for its siblings stay internal.
 */
export {
  PIECE_KINDS,
  PIECES,
  PIECE_CATEGORIES,
  PALETTE_ORDER,
  isPieceKind,
  pieceDef,
  variantIndex,
} from './building/catalog.js';
export type {
  PieceKind,
  PieceLayer,
  PieceCategory,
  MountSpec,
  PieceSeatSpec,
  PieceVariant,
  PieceDef,
} from './building/catalog.js';
export {
  yawOfRot,
  footprint,
  pieceSize,
  WALL_HALF,
  mountCentre,
  footprintOf,
  mountWall,
  pieceTop,
  pieceColliders,
  footprintSamples,
  snapToGrid,
} from './building/geometry.js';
export type {
  PieceLike,
  Rect,
  PieceRecord,
} from './building/geometry.js';
export {
  ROOF_STYLES,
  ROOF_OVERHANG,
  ROOF_OVERHANGS,
  ROOF_PITCH_SLOPE,
  roofRise,
  parseRoofParams,
  roofParamsString,
  roofEdgesSupported,
  ROOF_EDGE_MIN,
  ROOF_SIDES,
  roofEdgeCoverage,
  roofParamsFor,
  findRoofSpan,
  roofSpanAt,
  fitRoof,
  roofSpanFromCorners,
  L_ROOF_MIN_SIDES,
  parseRoofOutline,
  roofOutlineRects,
  roofOutlineCorners,
  footprintPartsOf,
  roofOutlineEdges,
  roofOutlineCoverage,
  detectRoofOutline,
  roofTargetAt,
} from './building/roofs.js';
export type {
  RoofStyle,
  RoofParams,
  RoofSide,
  RoofSpan,
  RoofOutline,
  OutlineEdge,
} from './building/roofs.js';
export {
  PieceIndex,
} from './building/pieceIndex.js';
export {
  PROTECTED_MARGINS,
  MARGIN_USE_CLEARANCE,
  INTERACTABLE_MARGINS,
  BUILD_MARGINS,
  NATURE_MARGINS,
  interactableMargin,
  buildableAt,
  buildableAtWith,
  isBuildable,
} from './building/protected.js';
export type {
  BuildableCode,
  BuildableResult,
  MarginSet,
} from './building/protected.js';
export {
  supportsOf,
  directDependents,
  cascadeRemoval,
} from './building/support.js';
export {
  FOUNDATION_KINDS,
  groundRange,
  foundationBase,
  foundationOf,
  DOOR_STAIRS_WIDTH,
  doorStairsOf,
} from './building/foundation.js';
export type {
  FoundationResult,
  DoorStairs,
} from './building/foundation.js';
export {
  walkSurfaceAt,
  STEP_LOWER,
  STEP_UPPER,
} from './building/walk.js';
export {
  refusalText,
  staticObstacleAt,
  baseHeightFor,
  validatePlacement,
  autoLevel,
  variantLock,
} from './building/validate.js';
export type {
  BuildRefusal,
  PlaceRequest,
  PlacementContext,
  PlacementResult,
} from './building/validate.js';
export {
  homePropped,
  removalPlan,
} from './building/helperRules.js';
export type {
  RemovalPlan,
} from './building/helperRules.js';
export {
  BUSH_RADIUS,
  treeKeptFor,
  clearCost,
  clearableNature,
  natureItem,
  natureBlocking,
  validateClear,
  canRegrow,
} from './building/clearing.js';
export type {
  NatureItem,
  ClearResult,
} from './building/clearing.js';
export {
  pieceSeat,
  PIECE_INTERACT_PREFIX,
  pieceInteractId,
  pieceIdOfInteract,
  pieceSeatInteractable,
  // Brief LU (cycle 07): seats upstairs
  SEAT_TEXT,
  upstairsSeatExit,
} from './building/seats.js';
export {
  WALL_KINDS,
  isWallKind,
  stackOnto,
  nextInRun,
} from './building/run.js';
// Brief ST (cycle 06): the Stairs piece's rules (shared/src/building/stairs.ts), imported then
// re-exported by name (the module list in shared/test/buildingApi.test.ts records S0's split).
import {
  STAIRS_TEXT,
  STAIRS_ENTRY,
  STAIRS_LANDING_CLEAR,
  HOUSE_REACH,
  setStairsEnabled,
  stairsEnabled,
  landingStrip,
  entryStrip,
  stairsFoot,
  stairsRule,
  stairsOf,
  routeDownExists,
  safeDropFor,
  // Brief LD (cycle 07): the Loft ladder
  LADDER_TEXT,
  LADDER_OPENING_MARGIN,
  LADDER_MAX_GAP,
  LADDER_USE_RADIUS,
  ladderOpening,
  ladderFootStrip,
  ladderLanding,
  landingEdge,
  laddersOf,
  ladderOfPiece,
  levelLinks,
  ladderRule,
  ladderSpotOn,
  ladderInteractable,
} from './building/stairs.js';
import type { LevelLink } from './building/stairs.js';
export type { LevelLink };
export {
  STAIRS_TEXT,
  STAIRS_ENTRY,
  STAIRS_LANDING_CLEAR,
  HOUSE_REACH,
  setStairsEnabled,
  stairsEnabled,
  landingStrip,
  entryStrip,
  stairsFoot,
  stairsRule,
  stairsOf,
  routeDownExists,
  safeDropFor,
  LADDER_TEXT,
  LADDER_OPENING_MARGIN,
  LADDER_MAX_GAP,
  LADDER_USE_RADIUS,
  ladderOpening,
  ladderFootStrip,
  ladderLanding,
  landingEdge,
  laddersOf,
  ladderOfPiece,
  levelLinks,
  ladderRule,
  ladderSpotOn,
  ladderInteractable,
};
