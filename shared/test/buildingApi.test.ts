/**
 * Cycle 06, Brief S0 — `shared/src/building.ts` split into `shared/src/building/*` with no
 * behaviour change.
 *
 *  - the public API recorded before the move is kept: every runtime export (by kind) and type
 *    export of the building barrel, and every runtime export (by kind) of `@elsewhere/shared`;
 *  - the barrel re-exports by name (no `export *`, so names a submodule exports for its siblings
 *    stay internal);
 *  - every submodule loads first in a fresh module graph (no temporal-dead-zone error from an
 *    import cycle);
 *  - the protected-zone cache keeps its key: repeated `buildableAt` calls reuse one zones object.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** Runtime exports of shared/src/building.ts before the split, by kind. */
const BUILDING_VALUES: Record<string, string[]> = {
  class: [
    'PieceIndex',
  ],
  const: [
    'BUILD_MARGINS', 'BUSH_RADIUS', 'DOOR_STAIRS_WIDTH', 'FOUNDATION_KINDS', 'INTERACTABLE_MARGINS',
    'L_ROOF_MIN_SIDES', 'MARGIN_USE_CLEARANCE', 'NATURE_MARGINS', 'PALETTE_ORDER', 'PIECES',
    'PIECE_CATEGORIES', 'PIECE_INTERACT_PREFIX', 'PIECE_KINDS', 'PROTECTED_MARGINS', 'ROOF_EDGE_MIN',
    'ROOF_OVERHANG', 'ROOF_OVERHANGS', 'ROOF_PITCH_SLOPE', 'ROOF_SIDES', 'ROOF_STYLES', 'STEP_LOWER',
    'STEP_UPPER', 'WALL_HALF', 'WALL_KINDS',
  ],
  function: [
    'autoLevel', 'baseHeightFor', 'buildableAt', 'buildableAtWith', 'canRegrow', 'cascadeRemoval',
    'clearCost', 'clearableNature', 'detectRoofOutline', 'directDependents', 'doorStairsOf', 'findRoofSpan',
    'fitRoof', 'footprint', 'footprintOf', 'footprintPartsOf', 'footprintSamples', 'foundationBase',
    'foundationOf', 'groundRange', 'homePropped', 'interactableMargin', 'isBuildable', 'isPieceKind',
    'isWallKind', 'mountCentre', 'mountWall', 'natureBlocking', 'natureItem', 'nextInRun',
    'parseRoofOutline', 'parseRoofParams', 'pieceColliders', 'pieceDef', 'pieceIdOfInteract',
    'pieceInteractId', 'pieceSeat', 'pieceSeatInteractable', 'pieceSize', 'pieceTop', 'refusalText',
    'removalPlan', 'roofEdgeCoverage', 'roofEdgesSupported', 'roofOutlineCorners', 'roofOutlineCoverage',
    'roofOutlineEdges', 'roofOutlineRects', 'roofParamsFor', 'roofParamsString', 'roofRise', 'roofSpanAt',
    'roofSpanFromCorners', 'roofTargetAt', 'snapToGrid', 'stackOnto', 'staticObstacleAt', 'supportsOf',
    'treeKeptFor', 'validateClear', 'validatePlacement', 'variantIndex', 'walkSurfaceAt', 'yawOfRot',
  ],
};

/** Type-only exports of shared/src/building.ts before the split (types and interfaces). */
const BUILDING_TYPES = [
  'BuildRefusal', 'BuildableCode', 'BuildableResult', 'ClearResult', 'DoorStairs', 'FoundationResult',
  'MarginSet', 'MountSpec', 'NatureItem', 'OutlineEdge', 'PieceCategory', 'PieceDef', 'PieceKind',
  'PieceLayer', 'PieceLike', 'PieceRecord', 'PieceSeatSpec', 'PieceVariant', 'PlaceRequest',
  'PlacementContext', 'PlacementResult', 'Rect', 'RemovalPlan', 'RoofOutline', 'RoofParams', 'RoofSide',
  'RoofSpan', 'RoofStyle',
];

/** Runtime exports of @elsewhere/shared (shared/src/index.ts) before the split, by kind. */
const SHARED_VALUES: Record<string, string[]> = {
  class: [
    'DynamicColliderLayer', 'PieceIndex',
  ],
  const: [
    'ACCESSORY_CATALOG', 'ACTIVITY_KEYS', 'ANIM_STATES', 'API', 'APPEARANCE_CATALOG', 'BACK_OPTIONS',
    'BODY_OPTIONS', 'BUILDINGS', 'BUILD_MARGINS', 'BUSHES', 'BUSH_RADIUS', 'C2S', 'CAFE_STAGE',
    'CAFE_TABLES', 'CLOTHING_COLORS', 'COLLIDERS', 'CONFIG', 'CREEK_BANK_HALF_WIDTH',
    'CREEK_CORE_HALF_WIDTH', 'CREEK_POINTS', 'CURIOSITIES', 'DECKS', 'DECOR', 'DECOR_OBSTACLES',
    'DEFAULT_APPEARANCE', 'DEFAULT_PORT', 'DISCOVERIES', 'DOOR_APRON_DEPTH', 'DOOR_APRON_SIDE',
    'DOOR_OPENING_HALF', 'DOOR_SPOT_CLEARANCE', 'DOOR_SPOT_DEPTH', 'DOOR_SPOT_LATERALS', 'DOOR_STAIRS_WIDTH',
    'DRINKS', 'DRINK_ITEMS', 'EMOTES', 'ENCLOSURE_ENTER', 'ENCLOSURE_LEAVE', 'ENCLOSURE_MAX_SPAN',
    'EYEWEAR_OPTIONS', 'FACE_OPTIONS', 'FENCES', 'FENCE_HALF_THICKNESS', 'FOUNDATION_KINDS', 'FOUNTAIN',
    'FURNITURE', 'HAIR_COLORS', 'HAIR_STYLES', 'HALL_LECTERN', 'HALL_TOWER_X', 'HAT_OPTIONS',
    'HELPER_GROUND_STRUCTURE', 'HELPER_REFUSAL_TEXT', 'HELPER_ROOF_KINDS', 'HELPER_ROOM_MARGIN',
    'HOME_BOOK_MAX_LENGTH', 'HOME_BOOK_PREFIX', 'HOME_BOOK_REFUSED_TEXT', 'HOME_DOOR_RADIUS',
    'HOME_LETTERBOX_PREFIX', 'HOME_PROBE_STEP', 'HOME_REFUSAL_TEXT', 'INTERACTABLES', 'INTERACTABLE_MARGINS',
    'INTERIORS', 'INTERIOR_SEATS', 'ITEMS', 'KEEPERS', 'KEEPER_WALK_SPEED', 'LETTER_MAX_LENGTH',
    'LETTER_POSTED_TEXT', 'LETTER_UNDELIVERABLE_TEXT', 'LOCATIONS', 'LOCOMOTION_ANIMS', 'L_ROOF_MIN_SIDES',
    'MARGIN_USE_CLEARANCE', 'MEADOW', 'MEADOW_MAX_HOLLOW', 'NATURE_MARGINS', 'NECK_OPTIONS', 'NO_ENCLOSURE',
    'OPENING_HOURS', 'OWNER_ON_HELPER_TEXT', 'OWNER_ROOF_ON_HELPER_TEXT', 'PALETTE_ORDER', 'PANTS_STYLES',
    'PATHS', 'PHASE_HOURS', 'PHASE_ORDER', 'PIANO_NOTES', 'PIECES', 'PIECE_CATEGORIES',
    'PIECE_INTERACT_PREFIX', 'PIECE_KINDS', 'POLLS', 'PORTAL_ARCH', 'PROJECTS', 'PROPS', 'PROTECTED_MARGINS',
    'PROTECTED_ZONES', 'RAMP_SIDE_BLEND', 'REACTIONS', 'ROCKS', 'ROOF_EDGE_MIN', 'ROOF_OVERHANG',
    'ROOF_OVERHANGS', 'ROOF_PITCH_SLOPE', 'ROOF_SIDES', 'ROOF_STYLES', 'ROOM_NAME', 'S2C', 'SHIRT_STYLES',
    'SHOE_STYLES', 'SKIN_TONES', 'SPAWN_POINTS', 'STANDING_STONES', 'STATIONS', 'STEP_LOWER', 'STEP_UPPER',
    'SYNCED_INTERACTABLES', 'TAU', 'TREES', 'WALKABLE_MIN_HEIGHT', 'WALL_HALF', 'WALL_KINDS',
    'WALL_THICKNESS', 'WATER_LEVEL', 'WORLD_BOUNDS',
  ],
  function: [
    'addInteractableResolver', 'angleDelta', 'appearanceEquals', 'archPillars', 'atHomeDoor', 'autoLevel',
    'baseHeightFor', 'buildableAt', 'buildableAtWith', 'buildingBaseY', 'buildingLocal', 'canRegrow',
    'cascadeRemoval', 'checkHouse', 'clamp', 'clampToWorld', 'clearCost', 'clearableNature',
    'closestPointOnSegment', 'colliderBoundingRadius', 'collidesAt', 'colorHex', 'createCollisionWorld',
    'curiositiesForDay', 'daylight', 'deckAt', 'defaultCollisionWorld', 'defaultDayLengthMs',
    'detectRoofOutline', 'directDependents', 'dist', 'dist2', 'distanceToPolyline', 'doorFrame', 'doorLocal',
    'doorPathClear', 'doorPoint', 'doorPosition', 'doorSpots', 'doorStairsOf', 'enclosureAt',
    'enclosureDepth', 'enclosureHysteresis', 'extractMentions', 'findNearestWalkable', 'findRoofSpan',
    'fitRoof', 'floorHeightAt', 'footprint', 'footprintOf', 'footprintPartsOf', 'footprintSamples',
    'formatClock', 'formatHour', 'forwardFromYaw', 'foundationBase', 'foundationOf', 'getBuilding',
    'getInteractable', 'getInterior', 'getKeeper', 'getLocation', 'getProject', 'getSeat', 'getStation',
    'groundHeight', 'groundRange', 'hashString', 'helperHomeAt', 'helperMayPlace', 'homeBookId',
    'homeDoorIdParts', 'homeDoorInteractable', 'homeLabel', 'homeLetterboxId', 'homePropped', 'houseFor',
    'inlandDistance', 'insideHome', 'interactableMargin', 'interiorAnchor', 'interiorAt', 'isAnimState',
    'isBuildable', 'isDrinkItem', 'isEmote', 'isFiniteNumber', 'isGroundWalkable', 'isLocomotionAnim',
    'isOnIsland', 'isOnLand', 'isOpenAt', 'isPieceKind', 'isReaction', 'isSeatInteractable', 'isWalkable',
    'isWallKind', 'islandOutline', 'keeperForInterior', 'keeperLine', 'landDistance', 'landOutline',
    'length', 'lerp', 'lightsShouldBeOn', 'locationAt', 'mayRemove', 'meadowDistance', 'meadowDistanceAt',
    'meadowFrame', 'meadowReach', 'mountCentre', 'mountWall', 'mulberry32', 'natureBlocking', 'natureItem',
    'nextInRun', 'parseActivityData', 'parseAppearanceJson', 'parseRoofOutline', 'parseRoofParams',
    'parseSeatRef', 'penetration', 'phaseForHours', 'pianoFrequency', 'pickSpawnPoint', 'pieceClearanceAt',
    'pieceColliders', 'pieceDef', 'pieceIdOfInteract', 'pieceInteractId', 'pieceSeat',
    'pieceSeatInteractable', 'pieceSize', 'pieceTop', 'pollForDay', 'protectedZoneAt', 'pushOut',
    'rampHalfWidth', 'rampLength', 'randomAppearance', 'randomDisplayName', 'refusalText',
    'registerInteractableResolver', 'removalPlan', 'resolveMovement', 'roofEdgeCoverage',
    'roofEdgesSupported', 'roofOutlineCorners', 'roofOutlineCoverage', 'roofOutlineEdges',
    'roofOutlineRects', 'roofParamsFor', 'roofParamsString', 'roofRise', 'roofSpanAt', 'roofSpanFromCorners',
    'roofTargetAt', 'rotateOffset', 'sameSpace', 'sanitizeAppearance', 'seatRef', 'setInteriorLocator',
    'shoreRadius', 'smoothstep', 'snapToGrid', 'spaceAt', 'specialForDay', 'stackOnto', 'staticObstacleAt',
    'storeyAt', 'sunAngles', 'supportsOf', 'terrainHeight', 'terrainHeightWithoutPads', 'terrainNormal',
    'timeOfDayAt', 'trackEnclosure', 'treeKeptFor', 'validateClear', 'validateDisplayName',
    'validatePlacement', 'variantIndex', 'vec2', 'walkSurfaceAt', 'wallSegments', 'worldTimeAt', 'wrapAngle',
    'yawFromDirection', 'yawOfRot', 'zoneContains', 'zoneCorners', 'zoneLocal',
  ],
};

const SUBMODULES = ['catalog', 'geometry', 'roofs', 'pieceIndex', 'protected', 'support', 'foundation', 'walk', 'validate', 'helperRules', 'clearing', 'seats', 'run'] as const;

function kindOf(v: unknown): string {
  if (typeof v !== 'function') return 'const';
  return /^class[\s{]/.test(Function.prototype.toString.call(v)) ? 'class' : 'function';
}

const barrelSource = readFileSync(fileURLToPath(new URL('../src/building.ts', import.meta.url)), 'utf8');

afterEach(() => {
  vi.restoreAllMocks();
});

/** Every recorded name is still exported with the same kind (additions allowed: removals and kind changes fail). */
function expectKept(mod: Record<string, unknown>, recorded: Record<string, string[]>): void {
  const now = Object.fromEntries(Object.keys(mod).map((n) => [n, kindOf(mod[n])]));
  const lost = Object.entries(recorded).flatMap(([kind, names]) => names.filter((n) => now[n] !== kind).map((n) => `${n} (${kind} → ${now[n] ?? 'missing'})`));
  expect(lost).toEqual([]);
}

// Superset, not equality: later briefs (SE, H2, GZ, ST) add exports on parallel branches, and an exact snapshot would conflict on every merge.
describe('building API snapshot (kept by the split)', () => {
  it('the building barrel still exports every recorded runtime name, with the same kind', async () => {
    const b = (await import('../src/building.js')) as Record<string, unknown>;
    expectKept(b, BUILDING_VALUES);
  });

  it('the building barrel re-exports by name every recorded value and type (no export *)', () => {
    expect(barrelSource).not.toMatch(/export\s*\*/);
    const types: string[] = [];
    const values: string[] = [];
    for (const m of barrelSource.matchAll(/export (type )?\{([^}]*)\} from '\.\/building\/(\w+)\.js'/g)) {
      expect(SUBMODULES as readonly string[]).toContain(m[3]);
      for (const n of m[2]!.split(',').map((x) => x.trim()).filter(Boolean)) (m[1] ? types : values).push(n);
    }
    expect(BUILDING_TYPES.filter((n) => !types.includes(n))).toEqual([]);
    expect(Object.values(BUILDING_VALUES).flat().filter((n) => !values.includes(n))).toEqual([]);
  });

  it('@elsewhere/shared still exports every recorded runtime name, with the same kind', async () => {
    const s = (await import('../src/index.js')) as Record<string, unknown>;
    expectKept(s, SHARED_VALUES);
  });
});

describe('building submodules load first in a fresh module graph', () => {
  for (const name of SUBMODULES) {
    it(`${name} first`, async () => {
      vi.resetModules();
      const mod = (await import(`../src/building/${name}.ts`)) as Record<string, unknown>;
      expect(Object.keys(mod).length).toBeGreaterThan(0);
      // The whole rulebook is usable afterwards (every binding initialised).
      const b = await import('../src/building.js');
      expect(b.PIECES.wall.structural).toBe(true);
      expect(b.validatePlacement({ kind: 'floor', variant: 'planks', x: 0.5, z: 0.5, rot: 0, level: 9 }, { index: new b.PieceIndex(), builderId: 'u', builderPos: null, players: [] })).toEqual({ ok: false, reason: 'bad_level' });
    });
  }
});

describe('the protected-zone cache keeps its key', () => {
  it('repeated buildableAt calls reuse one zones object for BUILD_MARGINS', async () => {
    vi.resetModules();
    const b = await import('../src/building.js');
    const { WORLD_BOUNDS } = await import('../src/index.js');
    const get = vi.spyOn(Map.prototype, 'get');
    const set = vi.spyOn(Map.prototype, 'set');
    for (let pass = 0; pass < 2; pass++)
      for (let x = WORLD_BOUNDS.minX; x <= WORLD_BOUNDS.maxX; x += 8) for (let z = WORLD_BOUNDS.minZ; z <= WORLD_BOUNDS.maxZ; z += 8) b.buildableAt({ x, z });
    const sets = set.mock.calls.filter((c) => c[0] === b.BUILD_MARGINS);
    const hits = get.mock.calls.map((c, i) => ({ key: c[0] as unknown, value: get.mock.results[i]?.value as unknown })).filter((c) => c.key === b.BUILD_MARGINS);
    // Built once (on the first miss), then the same object on every later call.
    expect(sets.length).toBe(1);
    expect(hits.length).toBeGreaterThan(2);
    const zones = sets[0]![1] as unknown;
    expect(zones).toBeTypeOf('object');
    expect(hits[0]!.value).toBeUndefined();
    for (const h of hits.slice(1)) expect(h.value).toBe(zones);
  });
});
