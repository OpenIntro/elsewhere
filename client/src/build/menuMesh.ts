/**
 * Brief MN: the menu pieces' meshes and where their chalk lettering goes.
 *  - Menu board: a chalkboard in a painted frame on a wall face (mount frame: origin at the wall's
 *    centre line, the face at +Z = WALL_HALF), with a little chalk ledge.
 *  - A-frame menu: two chalkboards leaning together on a small hinge, standing on the ground or a floor.
 * The lettering itself is a canvas texture (BuildLayer `menuTexture`) on the planes `MENU_FACES` names.
 * A few dozen triangles each: plain boxes.
 */
import { Color } from 'three';
import { PIECES, WALL_HALF, type PieceKind } from '@elsewhere/shared';
import { T, box, type AddOpts, type ColorLike, type GeoBuilder } from '../world/geom.js';

type C = Readonly<Record<string, string>>;
const FLAT: AddOpts = { ao: false, jitter: 0.02 };
const SOFT: AddOpts = { ao: false, jitter: 0.04, grad: 0.1 };
const shade = (c: ColorLike, k: number) => new Color(c as Color).multiplyScalar(k);

/** The A-frame's lean (radians from upright) and its boards' size. */
const AF_LEAN = Math.atan2(0.26, 1.05);
const AF_LEN = Math.hypot(0.26, 1.05);
const AF_W = 0.62;

/** A face for lettering, in the piece's local frame: centre, size, and its tilt (rx) and turn (ry, Euler XYZ). */
export interface MenuFace {
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  rx: number;
  ry: number;
}

const BOARD = PIECES.menu_board.mount!;
/** Where the chalk lettering is drawn on each menu piece. */
export const MENU_FACES: Readonly<Partial<Record<PieceKind, readonly MenuFace[]>>> = {
  menu_board: [{ x: 0, y: (BOARD.y0 + BOARD.y1) / 2, z: WALL_HALF + BOARD.depth + 0.004, width: 0.76, height: 0.86, rx: 0, ry: 0 }],
  menu_aframe: [
    // The board's centre half-way up, just out from its slate, tilted back like it.
    { x: 0, y: 0.58, z: 0.28 - 0.26 * (0.58 / 1.05) + 0.026, width: 0.5, height: 0.66, rx: -AF_LEAN, ry: 0 },
    { x: 0, y: 0.58, z: -(0.28 - 0.26 * (0.58 / 1.05) + 0.026), width: 0.5, height: 0.66, rx: AF_LEAN, ry: Math.PI },
  ],
};

export function menuBoardMesh(B: GeoBuilder, c: C): void {
  const m = BOARD;
  const z = WALL_HALF + m.depth / 2;
  const cy = (m.y0 + m.y1) / 2;
  const h = m.y1 - m.y0;
  // Frame, then the slate set just proud of it, then a chalk ledge along the bottom.
  B.add('solid', box(PIECES.menu_board.w, h, m.depth), c.main!, T(0, cy, z), SOFT);
  B.add('solid', box(PIECES.menu_board.w - 0.1, h - 0.1, m.depth + 0.006), c.board ?? '#2f3a34', T(0, cy, z), FLAT);
  B.add('solid', box(PIECES.menu_board.w - 0.08, 0.025, 0.05), shade(c.trim!, 1), T(0, m.y0 + 0.02, WALL_HALF + m.depth + 0.02), FLAT);
  B.add('solid', box(0.07, 0.016, 0.016), c.accent ?? '#f1ead8', T(0.24, m.y0 + 0.04, WALL_HALF + m.depth + 0.02), FLAT);
}

export function menuAframeMesh(B: GeoBuilder, c: C): void {
  const zAt = (y: number) => 0.28 - 0.26 * (y / 1.05);
  for (const side of [1, -1]) {
    const yc = 1.05 / 2;
    const zc = side * zAt(yc);
    const rx = -side * AF_LEAN;
    // A board: the frame, the slate on its outer face.
    B.add('solid', box(AF_W, AF_LEN, 0.04), c.main!, T(0, yc, zc, 0, rx), SOFT);
    B.add('solid', box(AF_W - 0.1, AF_LEN - 0.22, 0.046), c.board ?? '#2f3a34', T(0, yc + 0.04, zc + side * 0.004, 0, rx), FLAT);
  }
  // The hinge across the top and a spreader bar between the legs.
  B.add('solid', box(AF_W + 0.02, 0.05, 0.08), shade(c.trim!, 1), T(0, 1.07, 0), FLAT);
  B.add('solid', box(0.03, 0.03, 0.42), shade(c.trim!, 0.9), T(-AF_W / 2 + 0.04, 0.32, 0), FLAT);
  B.add('solid', box(0.03, 0.03, 0.42), shade(c.trim!, 0.9), T(AF_W / 2 - 0.04, 0.32, 0), FLAT);
}
