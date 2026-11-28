/**
 * Buildings: footprints (become box colliders), style hints for the procedural
 * renderer, and their front door. A building's "front" is its local +Z
 * (forward(yaw)); the door sits centred on the front face.
 */
import { rotateOffset, yawFromDirection, type Vec2 } from '../math.js';
import type { LocationId } from './locations.js';

export type BuildingStyle = 'cafe' | 'store' | 'hall' | 'workshop' | 'cottage' | 'boathouse';

export interface Building {
  id: string;
  name: string;
  locationId: LocationId;
  style: BuildingStyle;
  position: Vec2;
  yaw: number;
  /** Local X extent. */
  width: number;
  /** Local Z extent. */
  depth: number;
  /** Wall height (roof sits above). */
  height: number;
  /** Palette hints (CSS hex) — the renderer may tune. */
  wallColor: string;
  roofColor: string;
  /** Id of the door interactable on the front face. */
  doorId: string;
  /** Optional tower (Town Hall bell tower). */
  tower?: { height: number; size: number };
  /**
   * Enterable buildings have a furnished interior (see ./interiors.ts): hollow
   * walls with a real door opening instead of one solid box collider.
   */
  enterable: boolean;
  /** Clear width of the front door opening (collider gap for enterable buildings). */
  doorWidth: number;
  /** Plinth height: the interior floor sits this far above the building's base terrain. */
  floorLift: number;
  /** Closed (not enterable) homes waiting for a resident: shown as "a future home". */
  futureHome?: boolean;
  /**
   * Terrain pad override for walk-in buildings (terrain.ts). Default: flat over
   * the footprint + 0.9 m, blended back over 3.5 m. `front` adds a flat strip
   * in front of the door (centred on it, `depth` out from the front face).
   */
  pad?: { margin: number; blend: number; front?: { halfWidth: number; depth: number } };
}

const facing = (from: Vec2, to: Vec2): number => yawFromDirection(to.x - from.x, to.z - from.z);

const RES_CENTER: Vec2 = { x: -36, z: 18 };

/**
 * Grow a footprint while keeping its FRONT face where it was (the façade, door,
 * porch props and paths stay put; the building extends backwards and sideways).
 */
function grown(b: Building, width: number, depth: number): Building {
  const back = rotateOffset({ x: 0, z: -(depth - b.depth) / 2 }, b.yaw);
  return { ...b, width, depth, position: { x: b.position.x + back.x, z: b.position.z + back.z } };
}

function cottage(n: number, position: Vec2, wallColor: string, roofColor: string, faceTo: Vec2 = RES_CENTER): Building {
  return {
    id: `house_${n}`,
    name: `House ${n}`,
    locationId: 'residential',
    style: 'cottage',
    position,
    yaw: facing(position, faceTo),
    width: 6,
    depth: 5.5,
    height: 3.4,
    wallColor,
    roofColor,
    doorId: `door_house_${n}`,
    enterable: false,
    doorWidth: 1.05,
    floorLift: 0.32,
    futureHome: true,
  };
}

/** Lived-in cottage with an interior (wider/deeper than the closed ones, same façade line). */
function home(b: Building): Building {
  return { ...grown(b, 7.6, 6.8), enterable: true, doorWidth: 1.9, futureHome: false, height: 3.5 };
}

/**
 * House 3 opens as the Post House: walk-in, but the cottage footprint is kept
 * (6 x 5.5 m, same position and yaw) so nothing around it moves. Only the door
 * widens, to 1.8 m, so click/tap-to-move paths through it comfortably.
 */
function postHouse(b: Building): Building {
  // Its terrain pad stays inside the ground where building was already refused
  // (footprint and the old door apron, + 1 m): see shared/test/postHouse.test.ts.
  return { ...b, name: 'The Post House', enterable: true, futureHome: false, doorWidth: 1.8, pad: { margin: 0.25, blend: 0.7, front: { halfWidth: 1.55, depth: 2.2 } } };
}

export const BUILDINGS: readonly Building[] = [
  grown({
    id: 'cafe',
    name: 'The Café',
    locationId: 'cafe',
    style: 'cafe',
    position: { x: 23, z: -13.5 },
    // Faces south-south-west (door, awning and terrace visible from the isometric camera), towards Café Walk.
    yaw: facing({ x: 23, z: -13.5 }, { x: 19.5, z: -3.5 }),
    width: 8,
    depth: 6,
    height: 4,
    wallColor: '#e8d8bd',
    roofColor: '#b0563d',
    doorId: 'door_cafe',
    enterable: true,
    doorWidth: 2.0,
    floorLift: 0.35,
  }, 11, 8.5),
  grown({
    id: 'general_store',
    name: 'General Store',
    locationId: 'general_store',
    style: 'store',
    position: { x: -22.5, z: -10 },
    yaw: facing({ x: -22.5, z: -10 }, { x: 0, z: 2 }),
    width: 8,
    depth: 6.5,
    height: 4,
    wallColor: '#c9b48e',
    roofColor: '#5f6f5a',
    doorId: 'door_store',
    enterable: true,
    doorWidth: 2.0,
    floorLift: 0.3,
  }, 10.2, 8.4),
  grown({
    id: 'town_hall',
    name: 'Town Hall',
    locationId: 'town_hall',
    style: 'hall',
    position: { x: 2, z: -27.5 },
    yaw: 0,
    width: 13,
    depth: 9,
    height: 5.5,
    wallColor: '#ddd2c0',
    roofColor: '#6a5a6e',
    doorId: 'door_hall',
    tower: { height: 10, size: 3.2 },
    enterable: true,
    doorWidth: 2.3,
    floorLift: 0.55,
  }, 15, 12),
  grown({
    id: 'workshop',
    name: 'The Workshop',
    locationId: 'workshop',
    style: 'workshop',
    position: { x: 34.5, z: 11 },
    // Faces south-south-west so its big doors read from the isometric camera.
    yaw: facing({ x: 34.5, z: 11 }, { x: 31, z: 22 }),
    width: 9,
    depth: 7,
    height: 4.2,
    wallColor: '#a7856a',
    roofColor: '#4d4a47',
    doorId: 'door_workshop',
    enterable: true,
    doorWidth: 2.8,
    floorLift: 0.25,
  }, 11.5, 9),
  home(cottage(1, { x: -29, z: 5.5 }, '#e9d6c4', '#a65e4b')),
  home(cottage(2, { x: -40.5, z: 6 }, '#d7dccb', '#5f7c74')),
  postHouse(cottage(3, { x: -48, z: 15 }, '#efe0b9', '#8a6a4a')),
  // Houses 4 and 5 turn their fronts towards the south/east so doors read from the isometric camera.
  cottage(4, { x: -46.5, z: 26 }, '#d9c6d0', '#6b5568', { x: -36, z: 30 }),
  cottage(5, { x: -35.5, z: 30.5 }, '#cfd8dd', '#58697a', { x: -28, z: 38 }),
  grown({
    id: 'boathouse',
    name: 'Boathouse',
    locationId: 'waterfront',
    style: 'boathouse',
    position: { x: 4, z: 45 },
    yaw: Math.PI / 2,
    width: 6,
    depth: 5,
    height: 3.2,
    wallColor: '#8fa3a8',
    roofColor: '#3f4e57',
    doorId: 'door_boathouse',
    enterable: true,
    doorWidth: 2.2,
    floorLift: 0.25,
  }, 6.0, 6.4),
];

/** World position of a point given in a building's local frame (+Z = out of the front face). */
export function buildingLocal(b: Building, lx: number, lz: number): Vec2 {
  const o = rotateOffset({ x: lx, z: lz }, b.yaw);
  return { x: b.position.x + o.x, z: b.position.z + o.z };
}

/** Door position: just outside the front face. */
export function doorPosition(b: Building): Vec2 {
  return buildingLocal(b, 0, b.depth / 2 + 0.05);
}

export function getBuilding(id: string): Building {
  const b = BUILDINGS.find((x) => x.id === id);
  if (!b) throw new Error(`Unknown building ${id}`);
  return b;
}
