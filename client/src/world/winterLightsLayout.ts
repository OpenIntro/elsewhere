/**
 * Cycle 08w (Brief WL + amendment A1): where the Town Square's winter decorations go. Pure and
 * deterministic (no DOM, no React, no clock): from the shared world data (the five `light_square_*`
 * streetlights, FOUNTAIN, the `decor_flower_cart` piece, groundHeight / terrainHeight) it lays out
 *  - five warm-white strands between neighbouring streetlights (catenaries from the lantern tops);
 *  - the big holiday fir on a low wooden deck over the fountain basin (client/src/world/festiveTree.ts),
 *    with a garland and a gold star, and five canopy strands from just below the star to the
 *    streetlights (a mix of warm, red, green and gold) — the tree replaces the brief's mast;
 *  - a ring of bulbs on the fountain's rim; a wreath with a red bow on each streetlight post;
 *  - the flower cart's holiday dressing (two small firs, parcels).
 * Bulbs per tier (high / phone = every other bulb / safe), halos (high only), and the merged geometry of
 * everything that is not a bulb (one 'solid' mesh: cords, deck, tree, wreaths, cart dressing).
 *
 * Nothing here touches collision or world data: every strand point is ≥ 2.8 m above groundHeight, and
 * every part below that sits inside an existing collider's footprint (the fountain basin r 3.0, a
 * streetlight post r 0.22, the cart's 1.05 × 0.75 box), checked by client/test/winterLights.test.ts.
 */
import { BufferAttribute, BufferGeometry, Matrix4, Quaternion, Vector3 } from 'three';
import { DECOR, FOUNTAIN, INTERACTABLES, groundHeight, terrainHeight, type Vec2 } from '@elsewhere/shared';
import { addFestiveTree, festiveStarRays, festiveTreeBulbs, festiveTreeMaxRadius, festiveTreeRadiusAt, festiveTreeShape, FESTIVE_TREE, type FestiveTreeDetail } from './festiveTree.js';
import { box, cyl, GeoBuilder, rbox, T, torus } from './geom.js';

export type WlTier = 'high' | 'phone' | 'safe';

/** Budget caps (brief WL table): bulbs and halos per tier. */
export const WL_CAPS: Record<WlTier, { bulbs: number; halos: number; triangles: number; drawCalls: number }> = {
  high: { bulbs: 320, halos: 40, triangles: 10_000, drawCalls: 3 },
  phone: { bulbs: 160, halos: 0, triangles: 6_000, drawCalls: 2 },
  safe: { bulbs: 110, halos: 0, triangles: 4_000, drawCalls: 2 },
};
/** Triangles of one bulb (an icosahedron, detail 0). */
export const BULB_TRIANGLES = 20;
/** Minimum clearance of every strand above walkable ground. */
export const STRAND_CLEARANCE = 2.8;

/** The fountain tree (amendment A1): height (deck to star tip), the deck, the star's facing. */
export const SQUARE_TREE = { height: 6.0, deckTop: 0.95, deckRadius: 1.9, deckThickness: 0.14, starYaw: Math.PI / 4 } as const;

/**
 * Read by Fountain.tsx each frame: while the square's tree stands on its deck, the fountain hides its
 * water curtains / jets and the stage-3 crown effects (they would cut through the tree); the basin,
 * the rim, the pool and the stone tiers stay. Written by WinterLights.tsx on mount / unmount.
 */
export const fountainDressing = { treeUp: false };

export type WlGroup = 'posts' | 'canopy' | 'rim' | 'tree' | 'star';

export interface WlBulb {
  x: number;
  y: number;
  z: number;
  color: string;
  group: WlGroup;
  /** Unit-icosahedron scale and orientation (star rays are stretched; bulbs slightly tall). */
  sx: number;
  sy: number;
  sz: number;
  yaw: number;
  roll: number;
  /** Twinkle phase (high only). */
  phase: number;
}

export interface WlHalo {
  x: number;
  y: number;
  z: number;
  size: number;
  /** Index into `bulbs` (its colour drives the halo). */
  bulb: number;
}

export interface WlStrand {
  kind: 'posts' | 'canopy';
  a: Vector3;
  b: Vector3;
  sag: number;
}

/** A part below the strand clearance and the collider footprint it must stay inside. */
export interface WlPart {
  host: string;
  label: string;
  /** World centre (x, z) and horizontal reach from it. */
  x: number;
  z: number;
  r: number;
  /** Lowest and highest point (world y). */
  y0: number;
  y1: number;
}

export interface WinterLightsLayout {
  tier: WlTier;
  bulbs: WlBulb[];
  halos: WlHalo[];
  strands: WlStrand[];
  parts: WlPart[];
  /** Wreath centres (on the post's side facing the square's centre) and their facing. */
  wreaths: { post: string; x: number; y: number; z: number; yaw: number }[];
  tree: { x: number; z: number; baseY: number; height: number; detail: FestiveTreeDetail };
}

const SQ: Vec2 = FOUNTAIN.position;
const G = terrainHeight(SQ.x, SQ.z);
/** Streetlight lantern-cap height (props: lamp head at 3.4, cap from 3.61): strands attach just under it. */
const POST_ATTACH = 3.62;

export const SQUARE_LIGHT_IDS = INTERACTABLES.filter((i) => i.kind === 'streetlight' && i.id.startsWith('light_square_')).map((i) => i.id);

function squarePosts(): { id: string; p: Vec2; a: number }[] {
  return INTERACTABLES.filter((i) => i.kind === 'streetlight' && i.id.startsWith('light_square_'))
    .map((i) => ({ id: i.id, p: i.position, a: Math.atan2(i.position.z - SQ.z, i.position.x - SQ.x) }))
    .sort((u, v) => u.a - v.a);
}

/** Point at t (0..1) of a strand: straight line minus a parabolic sag. */
export function strandAt(s: WlStrand, t: number, out = new Vector3()): Vector3 {
  out.lerpVectors(s.a, s.b, t);
  out.y -= s.sag * 4 * t * (1 - t);
  return out;
}

/** Points every `step` metres (by arc length, approx.) along a strand, ends excluded by `margin`. */
function along(s: WlStrand, step: number, margin: number): Vector3[] {
  const N = 200;
  const pts: Vector3[] = [];
  const cum: number[] = [0];
  for (let i = 0; i <= N; i++) pts.push(strandAt(s, i / N));
  for (let i = 1; i <= N; i++) cum.push(cum[i - 1]! + pts[i]!.distanceTo(pts[i - 1]!));
  const L = cum[N]!;
  const n = Math.max(1, Math.floor((L - 2 * margin) / step));
  const out: Vector3[] = [];
  let j = 0;
  for (let k = 0; k <= n; k++) {
    const d = margin + ((L - 2 * margin) * k) / n;
    while (j < N - 1 && cum[j + 1]! < d) j++;
    const f = (d - cum[j]!) / Math.max(1e-6, cum[j + 1]! - cum[j]!);
    out.push(new Vector3().lerpVectors(pts[j]!, pts[j + 1]!, f));
  }
  return out;
}

const hash = (k: number) => {
  const s = Math.sin(k * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** Strands of the square (posts ring + canopy from the tree), tier independent. */
export function winterStrands(): WlStrand[] {
  const posts = squarePosts();
  const out: WlStrand[] = [];
  const top = (p: Vec2) => groundHeight(p.x, p.z) + POST_ATTACH;
  for (let i = 0; i < posts.length; i++) {
    const p = posts[i]!.p;
    const q = posts[(i + 1) % posts.length]!.p;
    const d = Math.hypot(q.x - p.x, q.z - p.z);
    const ux = (q.x - p.x) / d;
    const uz = (q.z - p.z) / d;
    const a = new Vector3(p.x + ux * 0.26, top(p), p.z + uz * 0.26);
    const b = new Vector3(q.x - ux * 0.26, top(q), q.z - uz * 0.26);
    out.push({ kind: 'posts', a, b, sag: Math.min(0.42, 0.03 * d) });
  }
  const shape = festiveTreeShape(SQUARE_TREE.height, 'high');
  const baseY = G + SQUARE_TREE.deckTop;
  const hookY = baseY + shape.apex - 0.6;
  const hookR = Math.max(0.25, festiveTreeRadiusAt(shape, hookY - baseY) + 0.05);
  for (const post of posts) {
    const p = post.p;
    const ang = post.a;
    const a = new Vector3(SQ.x + Math.cos(ang) * hookR, hookY, SQ.z + Math.sin(ang) * hookR);
    const b = new Vector3(p.x - Math.cos(ang) * 0.26, top(p), p.z - Math.sin(ang) * 0.26);
    out.push({ kind: 'canopy', a, b, sag: 0.35 });
  }
  // Where the plaza rises under a strand, pull it tighter: the hanging bulbs' bottoms keep ≥ 2.85 m.
  for (const s of out) while (s.sag > 0.05 && lowestBulbClearance(s) < STRAND_CLEARANCE + 0.05) s.sag -= 0.02;
  return out;
}
/** Lowest clearance above groundHeight of a bulb (hanging 6 cm, 7 cm tall half) anywhere on a strand. */
function lowestBulbClearance(s: WlStrand): number {
  let worst = Infinity;
  const p = new Vector3();
  for (let i = 0; i <= 100; i++) {
    strandAt(s, i / 100, p);
    worst = Math.min(worst, p.y - 0.06 - 0.072 - groundHeight(p.x, p.z));
  }
  return worst;
}

/** Angles (from the fountain centre) where the rim carries something: the deck's beams and stage 3's lanterns. */
const BEAM_ANGLES = [0, 1, 2, 3].map((k) => (k * Math.PI) / 2 + Math.PI / 8);
const LANTERN_ANGLES = [0, 1, 2, 3].map((k) => (k / 4) * Math.PI * 2 + Math.PI / 4);
const angDist = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** The cart's frame (decor_flower_cart): world matrix, half extents. */
function cartFrame(): { m: Matrix4; hw: number; hd: number; x: number; z: number; yaw: number; g: number } | null {
  const d = DECOR.find((x) => x.id === 'decor_flower_cart');
  if (!d || d.shape.type !== 'box') return null;
  const g = groundHeight(d.position.x, d.position.z);
  return { m: T(d.position.x, g, d.position.z, d.yaw), hw: d.shape.halfWidth, hd: d.shape.halfDepth, x: d.position.x, z: d.position.z, yaw: d.yaw, g };
}
/** The cart's two firs and three parcels, in the cart's frame: [x, y (base), z, size]. */
const CART_FIRS: readonly [number, number, number, number][] = [
  [-0.52, 0.98, -0.12, 0.78],
  [0.0, 1.1, -0.14, 0.62],
];
const CART_PARCELS: readonly [number, number, number, number, string, string][] = [
  [-0.62, 0, 0.5, 0.3, '#b8322e', '#f2d36b'],
  [-0.22, 0, 0.56, 0.22, '#2f6b48', '#f4efe6'],
  [0.5, 0.98, 0.18, 0.2, '#e9d9b8', '#b8322e'],
];
/** Parcels under the big tree, on the deck: [angle, radius, size, colour, ribbon]. */
const DECK_PARCELS: readonly [number, number, number, string, string][] = [
  [0.4, 1.25, 0.34, '#b8322e', '#f2d36b'],
  [1.9, 1.3, 0.28, '#2f6b48', '#f4efe6'],
  [3.3, 1.2, 0.36, '#e9d9b8', '#b8322e'],
  [4.6, 1.32, 0.26, '#3d5f9a', '#f2d36b'],
];
/** Wreath on a post: height above ground, distance from the post axis towards the square's centre. */
const WREATH = { y: 2.3, out: 0.1, r: 0.15, tube: 0.05 } as const;

const v3 = new Vector3();

/** The full layout for a tier. Deterministic: the same output for the same tier. */
export function winterLightsLayout(tier: WlTier): WinterLightsLayout {
  const strands = winterStrands();
  const posts = squarePosts();
  const all: WlBulb[] = [];
  const bulb = (p: Vector3, color: string, group: WlGroup, s = 0.055) =>
    all.push({ x: p.x, y: p.y, z: p.z, color, group, sx: s, sy: s * 1.3, sz: s, yaw: 0, roll: 0, phase: hash(all.length) * Math.PI * 2 });

  // Strands: bulbs hang 6 cm under the cord.
  let n = 0;
  for (const s of strands) {
    const step = s.kind === 'posts' ? 0.56 : 0.62;
    for (const p of along(s, step, 0.35)) {
      p.y -= 0.06;
      bulb(p, s.kind === 'posts' ? '#ffc77a' : FESTIVE_TREE.bulbs[n % FESTIVE_TREE.bulbs.length]!, s.kind);
      n++;
    }
  }
  // Rim ring (outer rim top, y ≈ 0.86): warm white and gold, gaps at the beams and stage 3's lanterns.
  const RIM_R = 2.92;
  for (let k = 0; k < 44; k++) {
    const a = (k / 44) * Math.PI * 2;
    if (BEAM_ANGLES.some((b) => angDist(a, b) < 0.1) || LANTERN_ANGLES.some((b) => angDist(a, b) < 0.1)) continue;
    bulb(v3.set(SQ.x + Math.cos(a) * RIM_R, G + 0.93, SQ.z + Math.sin(a) * RIM_R), k % 2 ? '#ffd34f' : '#ffc77a', 'rim', 0.05);
  }
  // The tree: garland and star.
  const baseY = G + SQUARE_TREE.deckTop;
  for (const b of festiveTreeBulbs(SQUARE_TREE.height, 56, { turns: 5.5 })) bulb(v3.set(SQ.x + b.x, baseY + b.y, SQ.z + b.z), b.color, 'tree', 0.06);
  for (const r of festiveStarRays(SQUARE_TREE.height, SQUARE_TREE.starYaw)) all.push({ x: SQ.x + r.x, y: baseY + r.y, z: SQ.z + r.z, color: FESTIVE_TREE.star, group: 'star', sx: r.sx, sy: r.sy, sz: r.sz, yaw: r.yaw, roll: r.roll, phase: 0 });

  // Per tier: the star always; every other bulb on phone; every third on safe (rim: every fourth).
  const keepEvery = (g: WlGroup): number => (tier === 'high' || g === 'star' ? 1 : tier === 'phone' ? 2 : g === 'rim' ? 4 : 3);
  const count = new Map<WlGroup, number>();
  const bulbs = all.filter((b) => {
    const i = count.get(b.group) ?? 0;
    count.set(b.group, i + 1);
    return i % keepEvery(b.group) === 0;
  });

  // Halos (high only): the star, and every k-th other bulb, at most WL_CAPS.high.halos.
  const halos: WlHalo[] = [];
  if (tier === 'high') {
    const core = bulbs.findIndex((b) => b.group === 'star');
    if (core >= 0) halos.push({ x: bulbs[core]!.x, y: bulbs[core]!.y, z: bulbs[core]!.z, size: 1.9, bulb: core });
    const others = bulbs.map((_, i) => i).filter((i) => bulbs[i]!.group !== 'star');
    const every = Math.ceil(others.length / (WL_CAPS.high.halos - halos.length));
    for (let k = 0; k < others.length && halos.length < WL_CAPS.high.halos; k += every) {
      const b = bulbs[others[k]!]!;
      halos.push({ x: b.x, y: b.y, z: b.z, size: b.group === 'tree' ? 0.55 : 0.8, bulb: others[k]! });
    }
  }

  // Parts below the strand clearance, with their hosts (constraint 2).
  const parts: WlPart[] = [];
  const shape = festiveTreeShape(SQUARE_TREE.height, tier === 'high' ? 'high' : 'low');
  parts.push({ host: 'fountain', label: 'deck', x: SQ.x, z: SQ.z, r: SQUARE_TREE.deckRadius, y0: G + SQUARE_TREE.deckTop - SQUARE_TREE.deckThickness, y1: G + SQUARE_TREE.deckTop });
  for (const a of BEAM_ANGLES) parts.push({ host: 'fountain', label: 'beam', x: SQ.x + Math.cos(a) * 2.32, z: SQ.z + Math.sin(a) * 2.32, r: 0.5, y0: G + 0.86, y1: G + 0.96 });
  parts.push({ host: 'fountain', label: 'tree', x: SQ.x, z: SQ.z, r: festiveTreeMaxRadius(shape), y0: baseY, y1: baseY + SQUARE_TREE.height });
  parts.push({ host: 'fountain', label: 'tub', x: SQ.x, z: SQ.z, r: 0.5, y0: baseY, y1: baseY + 0.36 });
  for (const [a, r, s] of DECK_PARCELS) parts.push({ host: 'fountain', label: 'parcel', x: SQ.x + Math.cos(a) * r, z: SQ.z + Math.sin(a) * r, r: s * 0.75, y0: baseY, y1: baseY + s });
  for (const b of bulbs) if (b.group === 'rim' || b.group === 'tree' || b.group === 'star') parts.push({ host: 'fountain', label: `bulb:${b.group}`, x: b.x, z: b.z, r: Math.max(b.sx, b.sy, b.sz), y0: b.y - b.sy, y1: b.y + b.sy });
  const wreaths: WinterLightsLayout['wreaths'] = [];
  for (const post of posts) {
    const toC = Math.atan2(SQ.z - post.p.z, SQ.x - post.p.x);
    const cx = post.p.x + Math.cos(toC) * WREATH.out;
    const cz = post.p.z + Math.sin(toC) * WREATH.out;
    const g = groundHeight(post.p.x, post.p.z);
    wreaths.push({ post: post.id, x: cx, y: g + WREATH.y, z: cz, yaw: Math.atan2(SQ.x - post.p.x, SQ.z - post.p.z) });
    // The ring stands in the plane facing the centre, `out` in front of the post's axis: its farthest
    // point from the axis is the ring's side (radius + tube sideways at depth `out`); the bow hangs inside that.
    parts.push({ host: post.id, label: 'wreath', x: post.p.x, z: post.p.z, r: Math.hypot(WREATH.out, WREATH.r + WREATH.tube), y0: g + WREATH.y - WREATH.r - WREATH.tube - 0.12, y1: g + WREATH.y + WREATH.r + WREATH.tube });
  }
  const cart = cartFrame();
  if (cart) {
    for (const [x, y, z, h] of CART_FIRS) {
      const p = new Vector3(x, 0, z).applyMatrix4(cart.m);
      parts.push({ host: 'decor_flower_cart', label: 'fir', x: p.x, z: p.z, r: festiveTreeMaxRadius(festiveTreeShape(h, 'mini')), y0: cart.g + y, y1: cart.g + y + h });
    }
    for (const [x, y, z, s] of CART_PARCELS) {
      const p = new Vector3(x, 0, z).applyMatrix4(cart.m);
      parts.push({ host: 'decor_flower_cart', label: 'parcel', x: p.x, z: p.z, r: s * 0.72, y0: cart.g + y, y1: cart.g + y + s });
    }
  }
  return { tier, bulbs, halos, strands, parts, wreaths, tree: { x: SQ.x, z: SQ.z, baseY, height: SQUARE_TREE.height, detail: tier === 'high' ? 'high' : 'low' } };
}

// ---------------------------------------------------------------------------
// Geometry (everything that is not a bulb), merged into one 'solid' bucket
// ---------------------------------------------------------------------------

const UP = new Vector3(0, 1, 0);
const _q = new Quaternion();
const _d = new Vector3();
const _mid = new Vector3();
const _s = new Vector3();

/** A cord from p to q: a thin open prism (`sides` faces, no caps). */
function cord(B: GeoBuilder, p: Vector3, q: Vector3, sides: number): void {
  _d.subVectors(q, p);
  const len = _d.length();
  _q.setFromUnitVectors(UP, _d.normalize());
  _mid.addVectors(p, q).multiplyScalar(0.5);
  B.add('solid', cyl(0.014, 0.014, 1, sides, true), '#2f2b28', new Matrix4().compose(_mid, _q, _s.set(1, len, 1)), { ao: false, jitter: 0 });
}

function parcel(B: GeoBuilder, m: Matrix4, size: number, color: string, ribbon: string, high: boolean): void {
  B.add('solid', high ? rbox(size, size * 0.85, size, 0.03) : box(size, size * 0.85, size), color, new Matrix4().multiplyMatrices(m, T(0, size * 0.425, 0)), { ao: false, jitter: 0.03 });
  B.add('solid', box(size * 1.02, size * 0.87, size * 0.16), ribbon, new Matrix4().multiplyMatrices(m, T(0, size * 0.425, 0)), { ao: false, jitter: 0 });
  if (high) B.add('solid', box(size * 0.16, size * 0.87, size * 1.02), ribbon, new Matrix4().multiplyMatrices(m, T(0, size * 0.425, 0)), { ao: false, jitter: 0 });
}

/** The merged geometry of the cords, the deck, the tree, the wreaths and the cart dressing. */
export function buildWinterLightsGeometry(layout: WinterLightsLayout): BufferGeometry {
  const high = layout.tier === 'high';
  const B = new GeoBuilder(808);
  // Cords: a few straight pieces per strand (the bulbs hang off the true curve, within a centimetre).
  const segs = high ? 10 : 6;
  for (const s of layout.strands) {
    let prev = strandAt(s, 0);
    for (let i = 1; i <= segs; i++) {
      const p = strandAt(s, i / segs);
      cord(B, prev, p, 3);
      prev = p;
    }
  }
  // The deck over the basin (on the rim, four beams), a red wrapped tub, parcels, the tree.
  const deckY = G + SQUARE_TREE.deckTop;
  B.add('solid', cyl(SQUARE_TREE.deckRadius, SQUARE_TREE.deckRadius, SQUARE_TREE.deckThickness, high ? 20 : 12), '#8a6446', T(SQ.x, deckY - SQUARE_TREE.deckThickness / 2, SQ.z), { ao: false, jitter: 0.02, grad: 0.3 });
  if (high) B.add('solid', torus(SQUARE_TREE.deckRadius, 0.035, 4, 28), '#6e4c34', T(SQ.x, deckY, SQ.z, 0, Math.PI / 2), { ao: false, jitter: 0 });
  for (const a of BEAM_ANGLES) B.add('solid', box(0.14, 0.1, 0.95), '#6e4c34', T(SQ.x + Math.cos(a) * 2.32, G + 0.91, SQ.z + Math.sin(a) * 2.32, Math.PI / 2 - a), { ao: false });
  B.add('solid', cyl(0.42, 0.5, 0.36, high ? 12 : 8, true), '#a8322d', T(SQ.x, deckY + 0.18, SQ.z), { ao: false, grad: 0.2 });
  for (const [a, r, s, c, rb] of DECK_PARCELS) parcel(B, T(SQ.x + Math.cos(a) * r, deckY, SQ.z + Math.sin(a) * r, a * 1.7), s, c, rb, high);
  B.at(T(SQ.x, deckY, SQ.z), () => addFestiveTree(B, SQUARE_TREE.height, { detail: layout.tree.detail }));
  // Wreaths on the posts, facing the centre, with a red bow below.
  for (const { x, y: cy, z, yaw } of layout.wreaths) {
    const p = { x, z };
    B.add('solid', torus(WREATH.r, WREATH.tube, high ? 5 : 3, high ? 14 : 8), '#2f6040', T(p.x, cy, p.z, yaw), { ao: false, jitter: 0.06 });
    B.add('solid', box(0.13, 0.07, 0.03), '#c22f2a', T(p.x, cy - WREATH.r, p.z, yaw, 0, 0.35), { ao: false });
    B.add('solid', box(0.13, 0.07, 0.03), '#c22f2a', T(p.x, cy - WREATH.r, p.z, yaw, 0, -0.35), { ao: false });
    if (high) B.add('solid', box(0.04, 0.14, 0.02), '#a8282a', T(p.x, cy - WREATH.r - 0.08, p.z, yaw), { ao: false });
  }
  // The holiday cart.
  const cart = cartFrame();
  if (cart) {
    for (const [x, y, z, h] of CART_FIRS) B.at(new Matrix4().multiplyMatrices(cart.m, T(x, y, z)), () => addFestiveTree(B, h, { detail: 'mini' }));
    for (const [x, y, z, s, c, rb] of CART_PARCELS) parcel(B, new Matrix4().multiplyMatrices(cart.m, T(x, y, z, 0.3)), s, c, rb, high);
  }
  const geo = B.build().get('solid')!;
  return geo;
}

/** Triangles of a geometry (indexed or not). */
export function triangleCount(g: BufferGeometry): number {
  return Math.round((g.index ? g.index.count : g.attributes.position!.count) / 3);
}

/**
 * The tree's night glow (owner review: unlit, the tree read as a black silhouette with dots). No new
 * program or light: while the lights are on, the needles' vertex colours are lifted (the clay material
 * multiplies its weak night lighting by them), most near the garland bulbs, so the tree reads as lit from
 * within. `treeGlowLift` maps the tree's needle vertices (indices into the merged geometry) to their lift
 * at full level: colour = base × (1 + level × lift). Pure; applied by WinterLights.tsx at most 10 Hz.
 */
export const TREE_GLOW = { all: 1.4, nearBulb: 4.5, radius: 0.55 } as const;
export function treeGlowLift(geo: BufferGeometry, layout: WinterLightsLayout): { index: Uint32Array; base: Float32Array; lift: Float32Array; start: number; end: number } {
  const pos = geo.attributes.position as BufferAttribute;
  const col = geo.attributes.color as BufferAttribute;
  const t = layout.tree;
  const shape = festiveTreeShape(t.height, t.detail);
  const reach = festiveTreeMaxRadius(shape) + 0.05;
  const y0 = t.baseY + shape.foliageY0 * 0.85;
  const y1 = t.baseY + shape.apex + 0.05;
  const bulbs = layout.bulbs.filter((b) => b.group === 'tree' || b.group === 'star');
  const idx: number[] = [];
  const lift: number[] = [];
  const r2 = TREE_GLOW.radius * TREE_GLOW.radius;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (y < y0 || y > y1 || Math.hypot(x - t.x, z - t.z) > reach) continue;
    // Only the needles (green): not the canopy cords that meet the tree near its top.
    if (col.getY(i) < col.getX(i) * 1.2) continue;
    let near = 0;
    for (const b of bulbs) {
      const d2 = (b.x - x) ** 2 + (b.y - y) ** 2 + (b.z - z) ** 2;
      if (d2 < r2 * 4) near = Math.max(near, Math.exp(-d2 / r2));
    }
    idx.push(i);
    lift.push(TREE_GLOW.all + TREE_GLOW.nearBulb * near);
  }
  const index = Uint32Array.from(idx);
  const base = new Float32Array(index.length * 3);
  index.forEach((v, k) => base.set([col.getX(v), col.getY(v), col.getZ(v)], k * 3));
  return { index, base, lift: Float32Array.from(lift), start: idx.length ? idx[0]! : 0, end: idx.length ? idx[idx.length - 1]! + 1 : 0 };
}
