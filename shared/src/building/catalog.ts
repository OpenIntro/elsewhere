/**
 * Building catalog: piece kinds, layers, categories, variants and the PIECES table (pure data).
 * Part of the building rulebook; import it through the barrel `../building.js`, never directly.
 */
import { CONFIG } from '../config.js';

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

export const PIECE_KINDS = [
  'floor',
  'wall',
  'wall_window',
  'doorway',
  'half_wall',
  'pillar',
  'roof_flat',
  'roof_slope',
  'roof_peak',
  'gable',
  'steps',
  'fence',
  'gate',
  'table',
  'bench',
  'chair',
  'lamp',
  'planter',
  'crate',
  'rug',
  'sign',
  // Round 2: the house-roof tool, chimney, facade name signs, furnishings.
  'house_roof',
  'chimney',
  'name_board',
  'name_hanging',
  'name_plaque',
  'bed',
  'sofa',
  'armchair',
  'stool',
  'desk',
  'dining_table',
  'bookshelf',
  'dresser',
  'kitchen_counter',
  'stove',
  'sink',
  'fireplace',
  'bathtub',
  'chest',
  'barrel',
  'floor_lamp',
  'table_lamp',
  'plant_tall',
  'plant_small',
  'wall_shelf',
  'picture',
  'wall_clock',
  'mirror',
  'curtains',
  'rug_round',
  'shop_counter',
  'record_player',
  // Brief ST (cycle 06): a flight of stairs climbing one storey (shared/src/building/stairs.ts).
  'stairs',
  // Brief MN (cycle 07): menu boards (a chalkboard on a wall, a standing A-frame) — shared/src/building/menu.ts.
  // New kinds, after every kind before them; they stand before 'ladder' only because the LD suite pins the
  // ladder as the last kind (shared/test/ladderRule.test.ts). Saved pieces store the kind's name, not its index.
  'menu_board',
  'menu_aframe',
  // Brief LD (cycle 07): a loft ladder up through a gap in your upper floor (shared/src/building/stairs.ts).
  'ladder',
  // Cycle 08w (Brief BL): lights to build, holiday pieces and snowmen. APPENDED after every cycle-07 kind:
  // the wire sends kind indices (PIECE_KINDS.indexOf) and a stale tab skips unknown indices but would misdraw
  // shifted ones, so the first 57 kinds keep their exact order forever (shared/test/seasonalPieces.test.ts).
  'string_lights',
  'wall_lantern',
  'wreath',
  'holiday_tree',
  'snowman',
  // Cycle 11 (Brief SG, R3): garden pieces for spring, APPENDED after every cycle-08w kind (the first 62 kinds
  // keep their exact order and indices forever: shared/test/seasonalPieces.test.ts). No migration: saved pieces
  // store the kind's name; the wire sends the index, and a stale tab skips the indices it does not know.
  'flower_bed',
  'window_box',
] as const;
export type PieceKind = (typeof PIECE_KINDS)[number];

/**
 * Occupancy layer. base = floor slabs/steps, surface = rugs, solid = walls and
 * furniture, roof = roof slabs, gable = triangular end walls under a roof
 * (and chimneys), mount = hung on a wall face, top = small things that stand
 * on a table / counter (or on the floor).
 */
export type PieceLayer = 'base' | 'surface' | 'solid' | 'roof' | 'gable' | 'mount' | 'top';
export type PieceCategory = 'structure' | 'roof' | 'garden' | 'living' | 'bedbath' | 'kitchen' | 'decor' | 'sign';

/** Hung on a wall face: stored at the wall's centre (x, z, level) with rot = the face's outward direction. */
export interface MountSpec {
  /** Vertical band above the wall's base (metres): two mounts on one face may not share height. */
  y0: number;
  y1: number;
  /** How far it stands out from the wall face. */
  depth: number;
  /** Only on a wall with a window (curtains). */
  windowOnly?: boolean;
}

/** A seat on a piece, in its local frame (facing = local yaw, +Z forward). */
export interface PieceSeatSpec {
  x: number;
  z: number;
  /** Seat surface above the piece's base. */
  h: number;
  /** Extra local yaw (0 = facing local +Z). */
  yaw: number;
}

export interface PieceVariant {
  id: string;
  name: string;
  /** Named colours the renderer reads (main, trim, accent…), CSS hex, warm and muted. */
  colors: Readonly<Record<string, string>>;
  /**
   * Made at the Workshop (Brief GZ): the id of the town project whose completion unlocks this style for
   * every builder (shared/src/activities.ts PROJECTS `unlocks`). Absent = always available.
   */
  unlockedBy?: string;
}

export interface PieceDef {
  kind: PieceKind;
  name: string;
  category: PieceCategory;
  /** Footprint along local X (width) and local Z (depth), metres, before rotation. */
  w: number;
  d: number;
  /** Visual height above the base (metres). */
  h: number;
  layer: PieceLayer;
  /** Blocks movement at ground level. */
  solid: boolean;
  /** Can hold floors/roofs/walls above it (one full storey tall). */
  structural: boolean;
  /** Local collision boxes (default: the whole footprint when solid). */
  colliders?: readonly { x: number; z: number; hw: number; hd: number }[];
  minLevel: number;
  maxLevel: number;
  /** UI snap step for the piece centre (server only requires CONFIG.building.grid). */
  snap: number;
  /** Carries player-written text (signs). */
  text?: boolean;
  /** Lights up at night. */
  light?: boolean;
  /** Longest text (characters) for text pieces (default CONFIG.building.signMaxLength). */
  textMax?: number;
  /**
   * Brief MN: the text is not free words but a structured format the server parses, checks and
   * re-encodes ('menu': shared/src/building/menu.ts). Absent = plain sign words.
   */
  textFormat?: 'menu';
  /** Wall-mounted (see MountSpec). */
  mount?: MountSpec;
  /** Can stand on top of a `surface` piece (table lamp, small plant). */
  top?: boolean;
  /** Offers its top (at height h) to `top` pieces. */
  surface?: boolean;
  /**
   * Brief JP: a player can jump onto its top (at height h) and stand there (shared/src/jump.ts). Only
   * low, sturdy ground pieces; never a boundary (walls, fences, gates, pillars) or a seat.
   */
  standTop?: boolean;
  /** Seats (sit interaction). */
  seats?: readonly PieceSeatSpec[];
  /** Parametric piece (house roof): size/style come with the piece (PieceLike.params). */
  param?: 'roof';
  /** Not offered in the palette any more (kept so existing worlds still load and render). */
  legacy?: boolean;
  /**
   * Brief BL (cycle 08w): placeable only while the world's seasonal gate allows it (validatePlacement
   * `PlacementContext.seasonal`): 'festive' = the winter-lights period (1 Dec – 6 Jan UTC), 'snow' = snow
   * lying on the ground. Absent = all year. Placed pieces are never removed by the season (snowmen melt).
   */
  seasonal?: 'festive' | 'snow';
  variants: readonly PieceVariant[];
  /** One-line description for the palette. */
  hint: string;
}

const H = CONFIG.building.storeyHeight;
const ML = CONFIG.building.maxLevel;

const WOOD: readonly PieceVariant[] = [
  { id: 'oak', name: 'Oak', colors: { main: '#b48a63', trim: '#8a6648', accent: '#d9c3a2' } },
  { id: 'walnut', name: 'Walnut', colors: { main: '#7d5a43', trim: '#5c4233', accent: '#c9ab86' } },
  { id: 'driftwood', name: 'Driftwood', colors: { main: '#b7ab98', trim: '#8f8574', accent: '#e3dccd' } },
];
const PLASTER: readonly PieceVariant[] = [
  { id: 'cream', name: 'Cream plaster', colors: { main: '#e9dcc4', trim: '#9a7656', accent: '#c9b48e', shutter: '#6f8a7a' } },
  { id: 'rose', name: 'Rose plaster', colors: { main: '#e2c4b6', trim: '#8a6450', accent: '#c99f8c', shutter: '#5f7082' } },
  { id: 'sage', name: 'Sage plaster', colors: { main: '#c9d2bd', trim: '#6e6a52', accent: '#a9b596', shutter: '#9a6a52' } },
  { id: 'stone', name: 'Fieldstone', colors: { main: '#c8bfae', trim: '#857b6b', accent: '#a79d8b', shutter: '#5f6f6a' } },
];
const ROOF: readonly PieceVariant[] = [
  { id: 'terracotta', name: 'Terracotta', colors: { main: '#b0634a', trim: '#7e4636', accent: '#cf8a6c' } },
  { id: 'slate', name: 'Slate', colors: { main: '#66707a', trim: '#474e56', accent: '#8a939b' } },
  { id: 'moss', name: 'Moss', colors: { main: '#6f7f58', trim: '#4f5a40', accent: '#93a274' } },
  { id: 'thatch', name: 'Thatch', colors: { main: '#c4a46a', trim: '#93784a', accent: '#dcc390' } },
];
const FLOOR: readonly PieceVariant[] = [
  { id: 'planks', name: 'Planks', colors: { main: '#b08860', trim: '#8a6a4c', accent: '#c9a67e' } },
  { id: 'flagstone', name: 'Flagstone', colors: { main: '#bdb3a2', trim: '#958b7a', accent: '#d3cabb' } },
  { id: 'terracotta', name: 'Tiles', colors: { main: '#c48a6a', trim: '#9a6a52', accent: '#dcae90' } },
];
const RUG: readonly PieceVariant[] = [
  { id: 'madder', name: 'Madder red', colors: { main: '#a9564a', trim: '#e8cfa8', accent: '#6f3a34' } },
  { id: 'indigo', name: 'Indigo', colors: { main: '#55627e', trim: '#e2d6bb', accent: '#39425a' } },
  { id: 'ochre', name: 'Ochre', colors: { main: '#c79a4f', trim: '#f0e2c2', accent: '#8a6634' } },
];
const FLOWERS: readonly PieceVariant[] = [
  { id: 'rose', name: 'Roses', colors: { main: '#9a7656', trim: '#6f8f52', accent: '#e7a0a6' } },
  { id: 'marigold', name: 'Marigolds', colors: { main: '#8a6a4c', trim: '#6f8f52', accent: '#f1c46a' } },
  { id: 'lavender', name: 'Lavender', colors: { main: '#b7ab98', trim: '#7d9a63', accent: '#b9a2d8' } },
];
const IRON: readonly PieceVariant[] = [
  { id: 'iron', name: 'Black iron', colors: { main: '#4a4a4c', trim: '#2f2f31', accent: '#ffcf8a' } },
  { id: 'brass', name: 'Brass', colors: { main: '#a88550', trim: '#6e5634', accent: '#ffd59a' } },
  { id: 'green', name: 'Garden green', colors: { main: '#4e6150', trim: '#34423a', accent: '#ffcf8a' } },
];

const ROOF_HOUSE: readonly PieceVariant[] = [
  { id: 'clay', name: 'Clay tiles', colors: { main: '#b4644c', trim: '#7e4636', accent: '#cf8a6c' } },
  { id: 'slate', name: 'Slate', colors: { main: '#66707a', trim: '#474e56', accent: '#8a939b' } },
  { id: 'moss', name: 'Moss', colors: { main: '#6f7f58', trim: '#4f5a40', accent: '#93a274' } },
  { id: 'thatch', name: 'Thatch', colors: { main: '#c4a46a', trim: '#93784a', accent: '#dcc390' } },
  // Brief GZ: glazed roof tiles from the Workshop's last project (appended: the wire sends variant indices).
  { id: 'seagreen', name: 'Sea-green glaze', unlockedBy: 'glazes', colors: { main: '#5b8a7c', trim: '#3c6158', accent: '#86b0a1' } },
  { id: 'honey', name: 'Honey glaze', unlockedBy: 'glazes', colors: { main: '#c98a3f', trim: '#8c5f2a', accent: '#e3b46e' } },
];
/** Wall kinds (wall, window, doorway, half wall): the plasters, then the Workshop's two painted colours (Brief GZ). */
const WALL_PAINT: readonly PieceVariant[] = [
  ...PLASTER,
  { id: 'painted_sage', name: 'Painted sage', unlockedBy: 'glazes', colors: { main: '#9cab8b', trim: '#5d5e47', accent: '#bfc9ad', shutter: '#7d5a43' } },
  { id: 'oxblood', name: 'Oxblood', unlockedBy: 'glazes', colors: { main: '#86423a', trim: '#552c26', accent: '#a65f52', shutter: '#d8c7a5' } },
];
const BRICK: readonly PieceVariant[] = [
  { id: 'brick', name: 'Brick', colors: { main: '#a8705a', trim: '#7e5242', accent: '#c4917a' } },
  { id: 'stone', name: 'Fieldstone', colors: { main: '#a59a89', trim: '#7d7364', accent: '#c2b8a6' } },
  { id: 'plaster', name: 'Plaster', colors: { main: '#e3d6bd', trim: '#9a7656', accent: '#c9b48e' } },
];
const BOARD: readonly PieceVariant[] = [
  { id: 'oak', name: 'Oak & cream', colors: { main: '#b48a63', trim: '#6f5038', accent: '#f1e6cf', ink: '#4a3627' } },
  { id: 'green', name: 'Garden green', colors: { main: '#5f7a66', trim: '#3f5246', accent: '#e9e0c6', ink: '#f3ead2' } },
  { id: 'navy', name: 'Harbour blue', colors: { main: '#55627e', trim: '#39425a', accent: '#e2d6bb', ink: '#f1e8d2' } },
  { id: 'red', name: 'Madder', colors: { main: '#9a5448', trim: '#6f3a34', accent: '#ecd9b8', ink: '#f6ead0' } },
];
/** Brief MN: chalkboards (main = frame, trim = frame shadow, accent = chalk, board = the slate). */
const CHALKBOARD: readonly PieceVariant[] = [
  { id: 'oak', name: 'Oak frame', colors: { main: '#b48a63', trim: '#7d5a43', accent: '#f1ead8', board: '#2f3a34' } },
  { id: 'walnut', name: 'Walnut frame', colors: { main: '#7d5a43', trim: '#5c4233', accent: '#f1ead8', board: '#2b302e' } },
  { id: 'green', name: 'Painted green', colors: { main: '#5f7a66', trim: '#3f5246', accent: '#f3ecd6', board: '#2d3631' } },
];
/**
 * Brief BL: string lights. main = cord, trim = bulb caps, accent = the bulbs' colour (`festive` mixes warm,
 * red, green and gold: client/src/build/bulbLayout.ts).
 */
const STRING_LIGHTS: readonly PieceVariant[] = [
  { id: 'warm', name: 'Warm white', colors: { main: '#3b3a35', trim: '#6e6a5e', accent: '#ffd9a0' } },
  { id: 'festive', name: 'Festive colours', colors: { main: '#2f3b30', trim: '#6e6a5e', accent: '#e0574a' } },
  { id: 'amber', name: 'Amber', colors: { main: '#3b3a35', trim: '#7a6a4e', accent: '#ffb35c' } },
  { id: 'icy', name: 'Icy blue', colors: { main: '#cfd6da', trim: '#9aa6ad', accent: '#bfe2ff' } },
];
/** Brief BL: wreaths. main = evergreen, trim = the bow, accent = the bulbs. */
const WREATH: readonly PieceVariant[] = [
  { id: 'red', name: 'Red bow', colors: { main: '#3f6a45', trim: '#b8383a', accent: '#ffd9a0' } },
  { id: 'gold', name: 'Gold bow', colors: { main: '#3f6a45', trim: '#c9a046', accent: '#ffd9a0' } },
  { id: 'plaid', name: 'Berries & plaid', colors: { main: '#476f4a', trim: '#7d3a3a', accent: '#ff6a5a' } },
];
/** Brief BL: holiday trees. main = the pot, trim = the fir, accent = the bulbs (`festive`: mixed). */
const HOLIDAY_TREE: readonly PieceVariant[] = [
  { id: 'warm', name: 'Warm lights', colors: { main: '#b8735a', trim: '#3f6a45', accent: '#ffd9a0' } },
  { id: 'festive', name: 'Coloured lights', colors: { main: '#a8433a', trim: '#3f6a45', accent: '#e0574a' } },
  { id: 'gold', name: 'Gold lights', colors: { main: '#e2d6bd', trim: '#456f4c', accent: '#ffc56a' } },
];
/** Brief BL: the three snowman looks. main = the hat, trim = the scarf, accent = the hat band. Carrot nose always. */
const SNOWMAN: readonly PieceVariant[] = [
  { id: 'tophat', name: 'Top hat & red scarf', colors: { main: '#2b2a2c', trim: '#b8383a', accent: '#8a2f30' } },
  { id: 'woolly', name: 'Woolly hat & green scarf', colors: { main: '#c94f44', trim: '#4f7a4a', accent: '#f1ead8' } },
  { id: 'bucket', name: 'Bucket hat & blue scarf', colors: { main: '#8a7a5a', trim: '#4f6f9a', accent: '#6b5d43' } },
];
/**
 * Brief SG (cycle 11): flower beds. main = the edging boards, trim = the leaves, accent = the summer flowers
 * (the flowers follow the town's seasonal palette: client/src/build/bloomPieces.ts).
 */
const FLOWER_BED: readonly PieceVariant[] = [
  { id: 'oak', name: 'Oak edging & roses', colors: { main: '#a07a56', trim: '#6f8f52', accent: '#e7a0a6' } },
  { id: 'stone', name: 'Stone edging & marigolds', colors: { main: '#b9ae9b', trim: '#6f8f52', accent: '#f1c46a' } },
  { id: 'brick', name: 'Brick edging & lavender', colors: { main: '#a8705a', trim: '#7d9a63', accent: '#b9a2d8' } },
];
/** Brief SG: window boxes. main = the box, trim = the leaves, accent = the summer flowers. */
const WINDOW_BOX: readonly PieceVariant[] = [
  { id: 'green', name: 'Garden green & geraniums', colors: { main: '#5f7a66', trim: '#6f8f52', accent: '#d8504a' } },
  { id: 'oak', name: 'Oak & daisies', colors: { main: '#b48a63', trim: '#6f8f52', accent: '#f4efe6' } },
  { id: 'blue', name: 'Harbour blue & marigolds', colors: { main: '#55627e', trim: '#7d9a63', accent: '#f1c46a' } },
];
const FABRIC: readonly PieceVariant[] = [
  { id: 'sage', name: 'Sage', colors: { main: '#8d9c7e', trim: '#7d5a43', accent: '#e6dcc6' } },
  { id: 'rose', name: 'Dusty rose', colors: { main: '#c49a8f', trim: '#6f5038', accent: '#efe2cf' } },
  { id: 'ochre', name: 'Ochre', colors: { main: '#c4a061', trim: '#5c4233', accent: '#efe4cc' } },
  { id: 'blue', name: 'Cornflower', colors: { main: '#7d8fa8', trim: '#5c4233', accent: '#e8e0cf' } },
];
const KITCHEN: readonly PieceVariant[] = [
  { id: 'cream', name: 'Cream', colors: { main: '#e6dac2', trim: '#8a6648', accent: '#b9ae9b' } },
  { id: 'sage', name: 'Sage', colors: { main: '#a7b39a', trim: '#6e6a52', accent: '#c8bfae' } },
  { id: 'blue', name: 'Duck egg', colors: { main: '#a9bcc0', trim: '#5f6f6a', accent: '#d3cabb' } },
];
const IRONWARE: readonly PieceVariant[] = [
  { id: 'iron', name: 'Black iron', colors: { main: '#4a4a4c', trim: '#2f2f31', accent: '#c87c4a' } },
  { id: 'enamel', name: 'Cream enamel', colors: { main: '#e2d6bd', trim: '#5c4233', accent: '#c87c4a' } },
  { id: 'green', name: 'Bottle green', colors: { main: '#55705e', trim: '#2f3d35', accent: '#c87c4a' } },
];
const POTS: readonly PieceVariant[] = [
  { id: 'terracotta', name: 'Terracotta pot', colors: { main: '#b8735a', trim: '#6f8f52', accent: '#8fac62' } },
  { id: 'glazed', name: 'Glazed pot', colors: { main: '#6f8a8a', trim: '#6f8f52', accent: '#a6bd74' } },
  { id: 'cream', name: 'Cream pot', colors: { main: '#e2d6bd', trim: '#5d7d4a', accent: '#8fac62' } },
];
const PICTURES: readonly PieceVariant[] = [
  { id: 'meadow', name: 'Meadow', colors: { main: '#8a6648', trim: '#a8b97f', accent: '#cfe0e6' } },
  { id: 'harbour', name: 'Harbour', colors: { main: '#5c4233', trim: '#7d93a8', accent: '#e6d6b4' } },
  { id: 'flowers', name: 'Flowers', colors: { main: '#b48a63', trim: '#e7a0a6', accent: '#efe6d2' } },
];
const BRASS_WOOD: readonly PieceVariant[] = [
  { id: 'oak', name: 'Oak', colors: { main: '#b48a63', trim: '#8a6648', accent: '#e9dcc0' } },
  { id: 'walnut', name: 'Walnut', colors: { main: '#7d5a43', trim: '#5c4233', accent: '#d9c3a2' } },
  { id: 'painted', name: 'Painted', colors: { main: '#8d9c7e', trim: '#5c4233', accent: '#efe4cc' } },
];
const RUGS2: readonly PieceVariant[] = [
  { id: 'wool', name: 'Undyed wool', colors: { main: '#d9cdb4', trim: '#9a8468', accent: '#b9a586' } },
  { id: 'indigo', name: 'Indigo', colors: { main: '#55627e', trim: '#e2d6bb', accent: '#39425a' } },
  { id: 'rose', name: 'Rose', colors: { main: '#b77e74', trim: '#efdfc6', accent: '#8a5a50' } },
];

/**
 * Posts at both ends of a 2 m span, leaving a 1.64 m walkable gap: wide enough that the
 * click-to-move nav grid (0.5 m cells, radius + 0.1 m clearance) always has a cell row through it.
 */
const POSTS_2M = [
  { x: -0.91, z: 0, hw: 0.09, hd: 0.12 },
  { x: 0.91, z: 0, hw: 0.09, hd: 0.12 },
] as const;

const def = (d: Omit<PieceDef, 'minLevel' | 'maxLevel' | 'snap'> & Partial<Pick<PieceDef, 'minLevel' | 'maxLevel' | 'snap'>>): PieceDef => ({
  minLevel: 0,
  maxLevel: ML - 1,
  snap: 1,
  ...d,
});

export const PIECES: Readonly<Record<PieceKind, PieceDef>> = {
  floor: def({ kind: 'floor', name: 'Floor', category: 'structure', w: 2, d: 2, h: 0.18, layer: 'base', solid: false, structural: false, variants: FLOOR, hint: 'A 2 m tile. Upstairs it rests on walls below.' }),
  wall: def({ kind: 'wall', name: 'Wall', category: 'structure', w: 2, d: 0.24, h: H, layer: 'solid', solid: true, structural: true, variants: WALL_PAINT, hint: 'One storey, 2 m long.' }),
  wall_window: def({ kind: 'wall_window', name: 'Window', category: 'structure', w: 2, d: 0.24, h: H, layer: 'solid', solid: true, structural: true, variants: WALL_PAINT, hint: 'A wall with a window that glows at night.' }),
  doorway: def({ kind: 'doorway', name: 'Doorway', category: 'structure', w: 2, d: 0.24, h: H, layer: 'solid', solid: true, structural: true, colliders: POSTS_2M, variants: WALL_PAINT, hint: 'A wall you can walk through.' }),
  half_wall: def({ kind: 'half_wall', name: 'Half wall', category: 'structure', w: 2, d: 0.24, h: 1.05, layer: 'solid', solid: true, structural: false, variants: WALL_PAINT, hint: 'Waist-high; good for porches.' }),
  pillar: def({ kind: 'pillar', name: 'Pillar', category: 'structure', w: 0.4, d: 0.4, h: H, layer: 'solid', solid: true, structural: true, variants: WOOD, hint: 'Holds up a roof or a floor.' }),
  roof_flat: def({ kind: 'roof_flat', name: 'Flat roof tile', category: 'roof', w: 2, d: 2, h: 0.3, layer: 'roof', solid: false, structural: false, minLevel: 1, maxLevel: ML, variants: ROOF, hint: 'Sits on top of walls.' }),
  roof_slope: def({ kind: 'roof_slope', legacy: true, name: 'Roof slope tile', category: 'roof', w: 2, d: 2, h: 1.25, layer: 'roof', solid: false, structural: false, minLevel: 1, maxLevel: ML, variants: ROOF, hint: 'Two facing each other make a gable roof.' }),
  roof_peak: def({ kind: 'roof_peak', legacy: true, name: 'Peaked roof tile', category: 'roof', w: 2, d: 2, h: 1.0, layer: 'roof', solid: false, structural: false, minLevel: 1, maxLevel: ML, variants: ROOF, hint: 'A small pitched roof with closed ends.' }),
  gable: def({ kind: 'gable', legacy: true, name: 'Gable', category: 'roof', w: 2, d: 0.24, h: 1.25, layer: 'gable', solid: false, structural: false, minLevel: 1, maxLevel: ML, variants: PLASTER, hint: 'Closes the end under a roof slope.' }),
  steps: def({ kind: 'steps', name: 'Steps', category: 'structure', w: 2, d: 1, h: 0.36, layer: 'base', solid: false, structural: false, maxLevel: 0, variants: FLOOR, hint: 'A low stone step up to a door.' }),
  fence: def({ kind: 'fence', name: 'Fence', category: 'garden', w: 2, d: 0.16, h: 0.95, layer: 'solid', solid: true, structural: false, maxLevel: 0, variants: WOOD, hint: 'A picket fence, 2 m.' }),
  gate: def({ kind: 'gate', name: 'Gate', category: 'garden', w: 2, d: 0.16, h: 0.95, layer: 'solid', solid: true, structural: false, maxLevel: 0, colliders: POSTS_2M, variants: WOOD, hint: 'An open garden gate.' }),
  table: def({ kind: 'table', standTop: true, name: 'Table', category: 'kitchen', surface: true, w: 1.4, d: 0.9, h: 0.78, layer: 'solid', solid: true, structural: false, snap: 0.5, variants: WOOD, hint: 'A sturdy farmhouse table.' }),
  bench: def({ kind: 'bench', name: 'Bench', category: 'garden', seats: [{ x: -0.4, z: 0.04, h: 0.48, yaw: 0 }, { x: 0.4, z: 0.04, h: 0.48, yaw: 0 }], w: 1.6, d: 0.5, h: 0.85, layer: 'solid', solid: true, structural: false, snap: 0.5, variants: WOOD, hint: 'A garden bench.' }),
  chair: def({ kind: 'chair', name: 'Chair', category: 'kitchen', seats: [{ x: 0, z: 0.04, h: 0.5, yaw: 0 }], w: 0.6, d: 0.6, h: 0.95, layer: 'solid', solid: true, structural: false, snap: 0.5, variants: WOOD, hint: 'A ladder-back chair.' }),
  lamp: def({ kind: 'lamp', name: 'Lamp', category: 'garden', w: 0.4, d: 0.4, h: 2.1, layer: 'solid', solid: true, structural: false, snap: 0.5, light: true, variants: IRON, hint: 'Lights itself at dusk.' }),
  planter: def({ kind: 'planter', name: 'Planter', category: 'garden', w: 1, d: 0.5, h: 0.75, layer: 'solid', solid: true, structural: false, snap: 0.5, variants: FLOWERS, hint: 'A box of flowers.' }),
  crate: def({ kind: 'crate', standTop: true, name: 'Crate', category: 'garden', surface: true, w: 0.8, d: 0.8, h: 0.72, layer: 'solid', solid: true, structural: false, snap: 0.5, variants: WOOD, hint: 'For keeping things in.' }),
  rug: def({ kind: 'rug', name: 'Rug', category: 'living', w: 2, d: 1.4, h: 0.03, layer: 'surface', solid: false, structural: false, snap: 0.5, variants: RUG, hint: 'Woven, soft underfoot.' }),
  sign: def({ kind: 'sign', name: 'Signpost', category: 'sign', w: 0.8, d: 0.3, h: 1.35, layer: 'solid', solid: true, structural: false, snap: 0.5, text: true, maxLevel: 0, variants: WOOD, hint: 'A little signpost with your words.' }),
  // --- Round 2 -----------------------------------------------------------------
  house_roof: def({ kind: 'house_roof', name: 'House roof', category: 'roof', w: 4, d: 4, h: 1.6, layer: 'roof', solid: false, structural: false, minLevel: 1, maxLevel: ML, snap: 0.5, param: 'roof', variants: ROOF_HOUSE, hint: 'One whole roof over your walls. Rotate turns the ridge.' }),
  chimney: def({ kind: 'chimney', name: 'Chimney', category: 'roof', w: 0.7, d: 0.7, h: 2.6, layer: 'gable', solid: false, structural: false, minLevel: 1, maxLevel: ML, snap: 0.5, variants: BRICK, hint: 'Stands on a wall top and rises through the roof.' }),
  name_board: def({ kind: 'name_board', name: 'Name board', category: 'sign', w: 1.76, d: 0.08, h: 0.5, layer: 'mount', solid: false, structural: false, snap: 1, text: true, textMax: 24, light: true, mount: { y0: 2.1, y1: 2.58, depth: 0.08 }, variants: BOARD, hint: 'Your building’s name, above the door.' }),
  name_hanging: def({ kind: 'name_hanging', name: 'Hanging sign', category: 'sign', w: 0.9, d: 0.75, h: 0.9, layer: 'mount', solid: false, structural: false, snap: 1, text: true, textMax: 18, light: true, mount: { y0: 1.62, y1: 2.5, depth: 0.75 }, variants: BOARD, hint: 'A sign on an iron bracket.' }),
  name_plaque: def({ kind: 'name_plaque', name: 'Plaque', category: 'sign', w: 0.62, d: 0.05, h: 0.34, layer: 'mount', solid: false, structural: false, snap: 1, text: true, textMax: 18, light: true, mount: { y0: 1.45, y1: 1.8, depth: 0.05 }, variants: BOARD, hint: 'A small plaque by the door.' }),
  bed: def({ kind: 'bed', name: 'Bed', category: 'bedbath', w: 1.3, d: 2.1, h: 1.0, layer: 'solid', solid: true, structural: false, snap: 0.5, seats: [{ x: -0.5, z: 0.5, h: 0.5, yaw: -Math.PI / 2 }, { x: 0.5, z: 0.5, h: 0.5, yaw: Math.PI / 2 }], variants: FABRIC, hint: 'A quilted bed. Sit on its edge.' }),
  sofa: def({ kind: 'sofa', name: 'Sofa', category: 'living', w: 1.8, d: 0.85, h: 0.85, layer: 'solid', solid: true, structural: false, snap: 0.5, seats: [{ x: -0.42, z: 0.05, h: 0.44, yaw: 0 }, { x: 0.42, z: 0.05, h: 0.44, yaw: 0 }], variants: FABRIC, hint: 'Two seats, soft cushions.' }),
  armchair: def({ kind: 'armchair', name: 'Armchair', category: 'living', w: 0.9, d: 0.85, h: 0.9, layer: 'solid', solid: true, structural: false, snap: 0.5, seats: [{ x: 0, z: 0.05, h: 0.44, yaw: 0 }], variants: FABRIC, hint: 'A deep armchair.' }),
  stool: def({ kind: 'stool', name: 'Stool', category: 'kitchen', w: 0.45, d: 0.45, h: 0.62, layer: 'solid', solid: true, structural: false, snap: 0.5, seats: [{ x: 0, z: 0, h: 0.62, yaw: 0 }], variants: WOOD, hint: 'For counters and corners.' }),
  desk: def({ kind: 'desk', standTop: true, name: 'Desk', category: 'living', w: 1.3, d: 0.65, h: 0.76, layer: 'solid', solid: true, structural: false, snap: 0.5, surface: true, variants: WOOD, hint: 'A writing desk with a drawer.' }),
  dining_table: def({ kind: 'dining_table', standTop: true, name: 'Dining table', category: 'kitchen', w: 1.8, d: 1.0, h: 0.76, layer: 'solid', solid: true, structural: false, snap: 0.5, surface: true, variants: WOOD, hint: 'Long enough for friends.' }),
  bookshelf: def({ kind: 'bookshelf', name: 'Bookshelf', category: 'living', w: 1.2, d: 0.4, h: 1.9, layer: 'solid', solid: true, structural: false, snap: 0.5, variants: WOOD, hint: 'Full of well-read books.' }),
  dresser: def({ kind: 'dresser', standTop: true, name: 'Dresser', category: 'bedbath', w: 1.1, d: 0.5, h: 0.95, layer: 'solid', solid: true, structural: false, snap: 0.5, surface: true, variants: BRASS_WOOD, hint: 'Drawers; things can stand on top.' }),
  kitchen_counter: def({ kind: 'kitchen_counter', standTop: true, name: 'Counter', category: 'kitchen', w: 1.2, d: 0.65, h: 0.92, layer: 'solid', solid: true, structural: false, snap: 0.5, surface: true, variants: KITCHEN, hint: 'A kitchen counter with cupboards.' }),
  stove: def({ kind: 'stove', name: 'Stove', category: 'kitchen', w: 0.8, d: 0.65, h: 0.95, layer: 'solid', solid: true, structural: false, snap: 0.5, light: true, variants: IRONWARE, hint: 'A wood stove; it glows in the evening.' }),
  sink: def({ kind: 'sink', name: 'Sink', category: 'kitchen', w: 0.9, d: 0.6, h: 0.92, layer: 'solid', solid: true, structural: false, snap: 0.5, variants: KITCHEN, hint: 'A deep stone sink.' }),
  fireplace: def({ kind: 'fireplace', name: 'Fireplace', category: 'living', w: 1.4, d: 0.6, h: 1.45, layer: 'solid', solid: true, structural: false, snap: 0.5, light: true, variants: BRICK, hint: 'A hearth that glows from dusk.' }),
  bathtub: def({ kind: 'bathtub', name: 'Bathtub', category: 'bedbath', w: 1.7, d: 0.8, h: 0.62, layer: 'solid', solid: true, structural: false, snap: 0.5, variants: IRONWARE, hint: 'A roll-top tub on little feet.' }),
  chest: def({ kind: 'chest', standTop: true, name: 'Chest', category: 'bedbath', w: 0.9, d: 0.55, h: 0.58, layer: 'solid', solid: true, structural: false, snap: 0.5, surface: true, variants: WOOD, hint: 'A blanket chest.' }),
  barrel: def({ kind: 'barrel', standTop: true, name: 'Barrel', category: 'garden', w: 0.62, d: 0.62, h: 0.9, layer: 'solid', solid: true, structural: false, snap: 0.5, surface: true, variants: WOOD, hint: 'A stout barrel.' }),
  floor_lamp: def({ kind: 'floor_lamp', name: 'Floor lamp', category: 'living', w: 0.42, d: 0.42, h: 1.6, layer: 'solid', solid: true, structural: false, snap: 0.5, light: true, variants: FABRIC, hint: 'A standing lamp, lit at dusk.' }),
  table_lamp: def({ kind: 'table_lamp', name: 'Table lamp', category: 'living', w: 0.32, d: 0.32, h: 0.46, layer: 'top', solid: false, structural: false, snap: 0.5, top: true, light: true, variants: FABRIC, hint: 'Stands on a table, desk or counter.' }),
  plant_tall: def({ kind: 'plant_tall', name: 'Tall plant', category: 'decor', w: 0.6, d: 0.6, h: 1.35, layer: 'solid', solid: true, structural: false, snap: 0.5, variants: POTS, hint: 'A leafy plant in a big pot.' }),
  plant_small: def({ kind: 'plant_small', name: 'Small plant', category: 'decor', w: 0.34, d: 0.34, h: 0.45, layer: 'top', solid: false, structural: false, snap: 0.5, top: true, variants: POTS, hint: 'A pot for a table or a sill.' }),
  wall_shelf: def({ kind: 'wall_shelf', name: 'Wall shelf', category: 'decor', w: 1.0, d: 0.24, h: 0.4, layer: 'mount', solid: false, structural: false, snap: 1, mount: { y0: 1.05, y1: 1.45, depth: 0.24 }, variants: WOOD, hint: 'A shelf with jars and books.' }),
  picture: def({ kind: 'picture', name: 'Picture', category: 'decor', w: 0.8, d: 0.05, h: 0.6, layer: 'mount', solid: false, structural: false, snap: 1, mount: { y0: 1.5, y1: 2.1, depth: 0.05 }, variants: PICTURES, hint: 'A framed painting.' }),
  wall_clock: def({ kind: 'wall_clock', name: 'Wall clock', category: 'decor', w: 0.44, d: 0.07, h: 0.44, layer: 'mount', solid: false, structural: false, snap: 1, mount: { y0: 2.12, y1: 2.56, depth: 0.07 }, variants: BRASS_WOOD, hint: 'Keeps the island’s time.' }),
  mirror: def({ kind: 'mirror', name: 'Mirror', category: 'decor', w: 0.6, d: 0.05, h: 1.0, layer: 'mount', solid: false, structural: false, snap: 1, mount: { y0: 0.9, y1: 1.9, depth: 0.05 }, variants: BRASS_WOOD, hint: 'A tall mirror.' }),
  curtains: def({ kind: 'curtains', name: 'Curtains', category: 'decor', w: 1.3, d: 0.08, h: 1.3, layer: 'mount', solid: false, structural: false, snap: 1, mount: { y0: 0.85, y1: 2.15, depth: 0.08, windowOnly: true }, variants: FABRIC, hint: 'For a wall with a window.' }),
  rug_round: def({ kind: 'rug_round', name: 'Round rug', category: 'living', w: 1.6, d: 1.6, h: 0.03, layer: 'surface', solid: false, structural: false, snap: 0.5, variants: RUGS2, hint: 'A braided round rug.' }),
  shop_counter: def({ kind: 'shop_counter', standTop: true, name: 'Shop counter', category: 'kitchen', w: 1.6, d: 0.6, h: 1.0, layer: 'solid', solid: true, structural: false, snap: 0.5, surface: true, variants: WOOD, hint: 'A counter with shelves behind.' }),
  record_player: def({ kind: 'record_player', name: 'Record player', category: 'living', w: 0.42, d: 0.36, h: 0.3, layer: 'top', solid: false, structural: false, snap: 0.5, top: true, variants: BRASS_WOOD, hint: 'Stands on a table or a chest.' }),
  // Brief ST: 2 x 3 m, climbing along local +Z to a landing on your floor above. Ground colliders: a rail
  // along each side and the space under the upper two thirds, so it is entered only from the bottom end
  // (shared/src/levels.ts moves a climber on the flight itself). Rules: shared/src/building/stairs.ts.
  stairs: def({
    kind: 'stairs',
    name: 'Stairs',
    category: 'structure',
    w: 2,
    d: 3,
    h: H,
    layer: 'solid',
    solid: true,
    structural: false,
    colliders: [
      { x: -0.94, z: 0, hw: 0.06, hd: 1.5 },
      { x: 0.94, z: 0, hw: 0.06, hd: 1.5 },
      { x: 0, z: 0.5, hw: 0.88, hd: 1 },
    ],
    variants: WOOD,
    hint: 'A flight up one storey to your floor above.',
  }),
  // Brief LD: 1 x 0.4 m, its back (local -Z) against your wall under a gap in your floor above; you climb
  // from the metre in front of it (local +Z). Solid on its own level (its footprint). Rules and spots:
  // shared/src/building/stairs.ts `ladderRule` / `laddersOf`, shared/src/levels.ts `ladderSpots`.
  ladder: def({
    kind: 'ladder',
    name: 'Loft ladder',
    category: 'structure',
    w: 1,
    d: 0.4,
    h: H,
    layer: 'solid',
    solid: true,
    structural: false,
    snap: 0.5,
    variants: WOOD,
    hint: 'Up through a gap in your floor above. Fits a small room.',
  }),
  // Brief MN: one menu format on two pieces (shared/src/building/menu.ts). The text is the menu's compact JSON,
  // parsed, checked and re-encoded by the server; inside a room of your own it takes orders (free: no money).
  menu_board: def({ kind: 'menu_board', name: 'Menu board', category: 'sign', w: 0.9, d: 0.06, h: 1.0, layer: 'mount', solid: false, structural: false, snap: 1, text: true, textFormat: 'menu', textMax: CONFIG.building.menu.textMax, mount: { y0: 1.1, y1: 2.1, depth: 0.06 }, variants: CHALKBOARD, hint: 'A chalkboard menu for your wall: items and prices.' }),
  menu_aframe: def({ kind: 'menu_aframe', name: 'A-frame menu', category: 'sign', w: 0.7, d: 0.6, h: 1.1, layer: 'solid', solid: true, structural: false, snap: 0.5, text: true, textFormat: 'menu', textMax: CONFIG.building.menu.textMax, variants: CHALKBOARD, hint: 'A standing chalkboard menu.' }),
  // Brief BL (cycle 08w). Mount bands on the 2.6 m storey (the existing mountWall door/window rule decides):
  // string lights under the wall top (doorways and windows too), the lantern just below them (shares a face
  // with string lights), the wreath at eye height on plain walls only. Never `structure` (helpers' rules).
  string_lights: def({ kind: 'string_lights', name: 'String lights', category: 'decor', w: 2, d: 0.08, h: 0.18, layer: 'mount', solid: false, structural: false, snap: 1, mount: { y0: 2.4, y1: 2.58, depth: 0.08 }, variants: STRING_LIGHTS, hint: 'A 2 m string of bulbs under the eaves. Lit from dusk.' }),
  wall_lantern: def({ kind: 'wall_lantern', name: 'Wall lantern', category: 'decor', w: 0.3, d: 0.3, h: 0.28, layer: 'mount', solid: false, structural: false, snap: 1, light: true, mount: { y0: 2.1, y1: 2.38, depth: 0.3 }, variants: IRON, hint: 'A glass lantern on a bracket, above a door or by a window.' }),
  wreath: def({ kind: 'wreath', name: 'Wreath', category: 'decor', w: 0.6, d: 0.1, h: 0.6, layer: 'mount', solid: false, structural: false, snap: 1, seasonal: 'festive', mount: { y0: 1.4, y1: 2.0, depth: 0.1 }, variants: WREATH, hint: 'A lit evergreen wreath for a plain wall. 1 December to 6 January.' }),
  holiday_tree: def({ kind: 'holiday_tree', name: 'Holiday tree', category: 'garden', w: 0.8, d: 0.8, h: 1.6, layer: 'solid', solid: true, structural: false, snap: 0.5, seasonal: 'festive', variants: HOLIDAY_TREE, hint: 'A potted fir with lights and a star. 1 December to 6 January.' }),
  // Level 0 only; one small collider (a crate's rules stop it blocking a door). Melts when the snow goes.
  snowman: def({ kind: 'snowman', name: 'Snowman', category: 'garden', w: 0.7, d: 0.7, h: 1.35, layer: 'solid', solid: true, structural: false, maxLevel: 0, snap: 0.5, seasonal: 'snow', colliders: [{ x: 0, z: 0, hw: 0.3, hd: 0.3 }], variants: SNOWMAN, hint: 'Only while snow lies on the ground; it melts with the snow. Up to 3 each.' }),
  // Brief SG (cycle 11). The flower bed is a low raised bed on the ground, `solid` (you walk round it, like the
  // planter). The window box hangs on a window wall only (`windowOnly`: the existing mountWall rule refuses it on
  // plain and door walls) in a band under the sill and below curtains' 0.85-2.15 m, so the same-face mount
  // clash never refuses a box under curtains. Placeable all year (no seasonal flag).
  flower_bed: def({ kind: 'flower_bed', name: 'Flower bed', category: 'garden', w: 1, d: 2, h: 0.42, layer: 'solid', solid: true, structural: false, maxLevel: 0, snap: 0.5, variants: FLOWER_BED, hint: 'A 1 × 2 m bed; its flowers follow the seasons.' }),
  window_box: def({ kind: 'window_box', name: 'Window box', category: 'garden', w: 0.9, d: 0.34, h: 0.36, layer: 'mount', solid: false, structural: false, snap: 1, mount: { y0: 0.34, y1: 0.7, depth: 0.34, windowOnly: true }, variants: WINDOW_BOX, hint: 'Hangs under a window; its flowers follow the seasons.' }),
};

export const PIECE_CATEGORIES: readonly { id: PieceCategory; name: string }[] = [
  { id: 'structure', name: 'Build' },
  { id: 'roof', name: 'Roofs' },
  { id: 'sign', name: 'Signs' },
  { id: 'living', name: 'Living' },
  { id: 'kitchen', name: 'Kitchen' },
  { id: 'bedbath', name: 'Bed & bath' },
  { id: 'decor', name: 'Walls & decor' },
  { id: 'garden', name: 'Garden' },
];

/** Palette order inside each tab (the house roof first in Roofs; legacy roof tiles after it). */
export const PALETTE_ORDER: readonly PieceKind[] = (() => {
  const first: PieceKind[] = ['house_roof', 'chimney'];
  const rest = PIECE_KINDS.filter((k) => !first.includes(k));
  return [...first, ...rest];
})();

export function isPieceKind(v: unknown): v is PieceKind {
  return typeof v === 'string' && (PIECE_KINDS as readonly string[]).includes(v);
}
export function pieceDef(kind: PieceKind): PieceDef {
  return PIECES[kind];
}
export function variantIndex(kind: PieceKind, variant: string): number {
  return PIECES[kind].variants.findIndex((v) => v.id === variant);
}
