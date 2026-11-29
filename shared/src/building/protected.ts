/**
 * Protected zones and margins: THE place that decides where building may happen (`buildableAt`).
 * Part of the building rulebook; import it through the barrel `../building.js`, never directly.
 */
import { distanceToPolyline, type Vec2 } from '../math.js';
import { BUILDINGS } from '../world/buildings.js';
import { INTERACTABLES, type InteractableKind } from '../world/interactables.js';
import { protectedZoneAt } from '../world/interiors.js';
import { LOCATIONS } from '../world/locations.js';
import { DECKS, PATHS, deckAt } from '../world/paths.js';
import { SPAWN_POINTS } from '../world/spawn.js';
import { FOUNTAIN, PORTAL_ARCH, STANDING_STONES } from '../world/structures.js';
import { WALKABLE_MIN_HEIGHT, WORLD_BOUNDS, isOnIsland, isOnLand, terrainHeight } from '../world/terrain.js';

// ---------------------------------------------------------------------------
// Protected zones — THE place to switch to an official footprint/apron export.
// ---------------------------------------------------------------------------

export type BuildableCode = 'ok' | 'out_of_bounds' | 'water' | 'protected';
export interface BuildableResult {
  code: BuildableCode;
  /** What protects it ("the Town Square", "the path", "the Café doorway"…). */
  label?: string;
}

interface CircleZone {
  x: number;
  z: number;
  r: number;
  label: string;
}
interface BoxZone {
  x: number;
  z: number;
  hw: number;
  hd: number;
  yaw: number;
  label: string;
}
interface Zones {
  circles: CircleZone[];
  boxes: BoxZone[];
  paths: { points: readonly Vec2[]; half: number; label: string }[];
}

/** Clearances (metres) around protected things (the current building rules). */
export const PROTECTED_MARGINS = {
  /** Around every building footprint and door apron (PROTECTED_ZONES from world/interiors.ts). */
  building: 1.0,
  /** Beyond each path's half width (cycle 04: 0.7 → 0.5). */
  path: 0.5,
  /** Around an interactable whose kind is not in INTERACTABLE_MARGINS (seats, doors, stations, pickups…). */
  interactable: 2.2,
  spawn: 3,
  landmark: 2.5,
  deck: 1,
} as const;

/**
 * What a ring of walls around an interactable takes from its interaction radius: half a wall
 * (0.12) + the player's radius (0.4) + 0.2 m slack. Outdoors the server checks only range and
 * `sameSpace` (which knows only the town's interiors), so a thing stays usable from outside any
 * ring of walls as long as `margin + MARGIN_USE_CLEARANCE ≤ its interaction radius`.
 */
export const MARGIN_USE_CLEARANCE = 0.12 + 0.4 + 0.2;

/**
 * Per-kind interactable clearances smaller than PROTECTED_MARGINS.interactable. Each obeys
 * `margin + MARGIN_USE_CLEARANCE ≤ radius` (default radius 2.4 → at most 1.68). Kinds not listed
 * keep 2.2 m: seats, doors, stations, keepers, the bell, archive, fountain, portal, runes, and
 * pickups (radius 1.8) and hidden discoveries (1.6), which cannot be reduced at all.
 */
export const INTERACTABLE_MARGINS: Readonly<Partial<Record<InteractableKind, number>>> = {
  mailbox: 1.6,
  sign: 1.6,
  inspect: 1.6,
  newsstand: 1.6,
  streetlight: 1.0,
  lantern: 1.0,
};

/** A full set of clearances: PROTECTED_MARGINS plus per-kind interactable overrides. */
export interface MarginSet {
  readonly building: number;
  readonly path: number;
  readonly interactable: number;
  readonly spawn: number;
  readonly landmark: number;
  readonly deck: number;
  readonly perKind: Readonly<Partial<Record<InteractableKind, number>>>;
}

/** The margins building uses (`buildableAt`). */
export const BUILD_MARGINS: MarginSet = Object.freeze({ ...PROTECTED_MARGINS, perKind: INTERACTABLE_MARGINS });

/**
 * A frozen copy of the margins before cycle 04 (path 0.7 m, every interactable 2.2 m). What may be
 * cleared (`clearableNature`, `treeKeptFor`) is decided on THESE, so making room to build never
 * changes which bushes, rocks and trees can be cleared (120 of 175 trees).
 */
export const NATURE_MARGINS: MarginSet = Object.freeze({
  building: 1.0,
  path: 0.7,
  interactable: 2.2,
  spawn: 3,
  landmark: 2.5,
  deck: 1,
  perKind: Object.freeze({}),
});

/** The clearance around an interactable of this kind under a margin set. */
export function interactableMargin(kind: InteractableKind, m: MarginSet = BUILD_MARGINS): number {
  return m.perKind[kind] ?? m.interactable;
}

const zonesFor = new Map<MarginSet, Zones>();
const buildingName = new Map(BUILDINGS.map((b) => [b.id, b.name]));
/**
 * Protected zones other than buildings: decks, the Town Square, The Unknown,
 * every interactable (incl. seats, signs, mailboxes), spawn points,
 * landmarks and paths. Buildings + door aprons come from the official
 * `protectedZoneAt` export (world/interiors.ts) in `buildableAt`.
 */
function protectedZones(M: MarginSet): Zones {
  const cached = zonesFor.get(M);
  if (cached) return cached;
  const circles: CircleZone[] = [];
  const boxes: BoxZone[] = [];
  for (const d of DECKS) boxes.push({ x: d.center.x, z: d.center.z, hw: d.halfWidth + M.deck, hd: d.halfLength + M.deck, yaw: d.yaw, label: d.name });
  const square = LOCATIONS.find((l) => l.id === 'town_square');
  if (square) circles.push({ x: square.center.x, z: square.center.z, r: square.radius, label: square.name });
  const unknown = LOCATIONS.find((l) => l.id === 'the_unknown');
  if (unknown) circles.push({ x: unknown.center.x, z: unknown.center.z, r: unknown.radius * 0.9, label: unknown.name });
  for (const i of INTERACTABLES) circles.push({ x: i.position.x, z: i.position.z, r: interactableMargin(i.kind, M), label: i.name });
  for (const s of SPAWN_POINTS) circles.push({ x: s.position.x, z: s.position.z, r: M.spawn, label: 'a spawn point' });
  circles.push({ x: FOUNTAIN.position.x, z: FOUNTAIN.position.z, r: FOUNTAIN.basinRadius + M.landmark, label: 'the fountain' });
  circles.push({ x: PORTAL_ARCH.position.x, z: PORTAL_ARCH.position.z, r: PORTAL_ARCH.span + M.landmark, label: 'the arch' });
  for (const s of STANDING_STONES) circles.push({ x: s.position.x, z: s.position.z, r: s.radius + M.landmark, label: 'the standing stones' });
  const paths = PATHS.map((p) => ({ points: p.points, half: p.width / 2 + M.path, label: p.name ? p.name : 'the path' }));
  const zones = { circles, boxes, paths };
  zonesFor.set(M, zones);
  return zones;
}

/**
 * Can something be built at this ground point? The one protected-zone
 * predicate used by both server validation and the client preview.
 */
export function buildableAt(p: Vec2): BuildableResult {
  return buildableAtWith(p, BUILD_MARGINS);
}

/** `buildableAt` under another margin set (NATURE_MARGINS decides clearing; tests measure with it). */
export function buildableAtWith(p: Vec2, margins: MarginSet): BuildableResult {
  // Build margins: the enlarged island (Cove Meadow included). NATURE_MARGINS keep the old island, so
  // what may be cleared never changes (beach rocks and reeds by the old coast stay where they are).
  const onLand = margins === NATURE_MARGINS ? isOnIsland(p.x, p.z, 0.5) : isOnLand(p.x, p.z, 0.5);
  if (p.x < WORLD_BOUNDS.minX || p.x > WORLD_BOUNDS.maxX || p.z < WORLD_BOUNDS.minZ || p.z > WORLD_BOUNDS.maxZ || !onLand) return { code: 'out_of_bounds' };
  if (deckAt(p)) return { code: 'protected', label: 'the dock' };
  if (terrainHeight(p.x, p.z) <= WALKABLE_MIN_HEIGHT + 0.08) return { code: 'water' };
  const pz = protectedZoneAt(p, margins.building);
  if (pz) {
    // Mid-sentence ("Too close to …"): "The Café" → "the Café", and never "the The Café doorway".
    const raw = buildingName.get(pz.buildingId) ?? 'a building';
    const name = raw.startsWith('The ') ? `the ${raw.slice(4)}` : raw;
    return { code: 'protected', label: pz.kind === 'door_apron' ? `${name.startsWith('the ') ? '' : 'the '}${name} doorway` : name };
  }
  const z = protectedZones(margins);
  for (const c of z.circles) {
    const dx = p.x - c.x;
    const dz = p.z - c.z;
    if (dx * dx + dz * dz < c.r * c.r) return { code: 'protected', label: c.label };
  }
  for (const b of z.boxes) {
    const cs = Math.cos(b.yaw);
    const sn = Math.sin(b.yaw);
    const wx = p.x - b.x;
    const wz = p.z - b.z;
    const lx = wx * cs - wz * sn;
    const lz = wx * sn + wz * cs;
    if (Math.abs(lx) < b.hw && Math.abs(lz) < b.hd) return { code: 'protected', label: b.label };
  }
  for (const path of z.paths) if (distanceToPolyline(p, path.points) < path.half) return { code: 'protected', label: path.label };
  return { code: 'ok' };
}

export function isBuildable(p: Vec2): boolean {
  return buildableAt(p).code === 'ok';
}
