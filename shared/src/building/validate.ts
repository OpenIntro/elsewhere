/**
 * Placement validation: refusals, the placement context and `validatePlacement` / `autoLevel`.
 * Part of the building rulebook; import it through the barrel `../building.js`, never directly.
 */
import { CONFIG } from '../config.js';
import { defaultCollisionWorld, penetration, type CollisionWorld } from '../collision.js';
import type { Vec2 } from '../math.js';
import type { Collider } from '../world/colliders.js';
import { OWNER_ROOF_ON_HELPER_TEXT, helperHomeAt, helperMayPlace, type HelperHome } from '../helpers.js';
import { terrainHeight } from '../world/terrain.js';
import { type PieceKind, type PieceLayer, PIECES, isPieceKind } from './catalog.js';
import { type PieceLike, type Rect, footprintOf, mountWall, rectsOverlap, expand, rectContains, pieceTop, pieceColliders, footprintSamples } from './geometry.js';
import { parseRoofParams, roofParamsString, roofEdgesSupported, ROOF_EDGE_MIN, ROOF_SIDES, roofEdgeCoverage, footprintPartsOf, roofSupportedBy, lRoofSupportRefusal, partsOverlapArea, partsArea } from './roofs.js';
import type { PieceIndex } from './pieceIndex.js';
import { buildableAt } from './protected.js';
import { surfaceUnder, supportsOf } from './support.js';
import { FOUNDATION_KINDS, foundationBase, floorUnder } from './foundation.js';
import { restsOn, notYourSupport, helperRefusal, helperWorkUnder, homePropped, helperUnderOthers } from './helperRules.js';
import { natureBlocking } from './clearing.js';
import { getProject } from '../activities.js';
import { ladderRule, stairsRule } from './stairs.js';
import type { SeasonalGate } from '../weather.js';

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export type BuildRefusal =
  | 'disabled'
  | 'unknown_piece'
  | 'bad_variant'
  | 'off_grid'
  | 'bad_rotation'
  | 'bad_level'
  | 'out_of_bounds'
  | 'water'
  | 'protected'
  | 'too_steep'
  | 'ground_high'
  | 'obstructed'
  | 'overlap'
  | 'unsupported'
  | 'not_your_support'
  | 'player_in_way'
  | 'too_far'
  | 'rate_limited'
  | 'player_cap'
  | 'world_cap'
  | 'banned'
  | 'blocked'
  | 'text_required'
  | 'text_too_long'
  | 'muted'
  | 'not_found'
  | 'not_owner'
  | 'supports_others'
  // Round 2
  | 'bad_params'
  | 'nature'
  | 'not_clearable'
  | 'already_cleared'
  | 'clear_cap'
  | 'mount_blocked'
  | 'not_a_seat'
  | 'occupied'
  | 'not_text'
  // Brief GZ: a Workshop-made style the town has not unlocked yet
  | 'locked'
  // Brief BL (cycle 08w): the seasonal gate (holiday pieces, snowmen) and the snowman caps (server)
  | 'holiday_only'
  | 'needs_snow'
  | 'snowman_cap';

/** Short human text for a refusal (the client shows it next to the ghost). */
/**
 * `mount_blocked` names what the piece needs (cycle 11 SG-2, message only; the rule is `mountWall`'s): a
 * window-only mount (curtains, window box) on any other wall says it needs a window; anything else was
 * refused by a door or window in the way, where "try a plain wall" is the right advice.
 */
function mountBlocked(d: (typeof PIECES)[PieceKind]): PlacementResult {
  if (!d.mount?.windowOnly) return { ok: false, reason: 'mount_blocked' };
  return { ok: false, reason: 'mount_blocked', label: `${d.name} ${d.name.endsWith('s') ? 'need' : 'needs'} a wall with a window` };
}

export function refusalText(reason: BuildRefusal, label?: string): string {
  switch (reason) {
    case 'disabled':
      return 'Building is switched off on this island';
    case 'unknown_piece':
      return 'Unknown piece';
    case 'bad_variant':
      return 'Unknown style for that piece';
    case 'off_grid':
      return 'Not on the build grid';
    case 'bad_rotation':
      return 'Pieces turn in quarter turns';
    case 'bad_level':
      return 'That piece cannot go at this height';
    case 'out_of_bounds':
      return 'Too close to the edge of the island';
    case 'water':
      return 'Can’t build on water';
    case 'protected':
      return label ? `Too close to ${label}` : 'This spot is protected';
    case 'too_steep':
      return label ? `Too steep here — its foundation would be ${label} m high (${CONFIG.building.prop.maxProp} m at most)` : 'The ground is too steep here';
    case 'ground_high':
      return 'The ground here is higher than this house’s floor — start a house on sloping ground from its uphill side';
    case 'obstructed':
      return 'Something is in the way';
    case 'overlap':
      return 'Overlaps another piece';
    case 'unsupported':
      return label ?? 'Needs something underneath';
    case 'not_your_support':
      return label ?? 'You can only build on top of your own pieces';
    case 'player_in_way':
      return 'Someone is standing there';
    case 'too_far':
      return 'Too far away — walk closer';
    case 'rate_limited':
      return 'Slow down a little';
    case 'player_cap':
      return 'You’ve placed as many pieces as you can';
    case 'world_cap':
      return 'The island can’t hold any more pieces';
    case 'banned':
      return 'You can’t build right now';
    case 'blocked':
      return 'Too close to the build of someone you blocked (or who blocked you)';
    case 'text_required':
      return 'Write something for the sign';
    case 'text_too_long':
      return `Signs hold up to ${label ?? CONFIG.building.signMaxLength} characters`;
    case 'muted':
      return 'You can’t write signs while muted';
    case 'not_found':
      return 'That piece is already gone';
    case 'not_owner':
      return 'You can only remove your own pieces';
    case 'supports_others':
      return 'Remove what rests on it first';
    case 'bad_params':
      return `Roofs span ${CONFIG.building.roof.minSpan}–${CONFIG.building.roof.maxSpan} m between walls`;
    case 'nature':
      return label === 'a rock' ? 'A small rock is in the way — clear it first' : label === 'a tree' ? 'A tree is in the way — clear it first' : 'A bush is in the way — clear it first';
    case 'not_clearable':
      return label ? `${label.charAt(0).toUpperCase()}${label.slice(1)} can’t be cleared` : 'That can’t be cleared';
    case 'already_cleared':
      return 'Already cleared';
    case 'clear_cap':
      return label ?? 'You’ve cleared enough plants for today';
    case 'mount_blocked':
      return label ?? 'Not on that wall — try a plain wall';
    case 'not_a_seat':
      return 'You can’t sit on that';
    case 'occupied':
      return 'Someone is sitting there';
    case 'not_text':
      return 'That piece has no words';
    case 'locked':
      return label ? `Made at the Workshop — the town unlocks it by finishing “${label}”` : 'Made at the Workshop — not unlocked yet';
    case 'holiday_only':
      return 'Holiday pieces come out from 1 December to 6 January.';
    case 'needs_snow':
      return 'A snowman needs snow on the ground.';
    case 'snowman_cap':
      // The world cap passes its own words as the label.
      return label ?? 'You have three snowmen already.';
  }
}

export interface PlaceRequest {
  kind: unknown;
  variant: unknown;
  /** House roof: { w, d, style, pitch } (see RoofParams). */
  params?: unknown;
  x: unknown;
  z: unknown;
  rot: unknown;
  level: unknown;
}

export interface PlacementContext<P extends PieceLike = PieceLike> {
  index: PieceIndex<P>;
  builderId: string;
  /** Builder's position (null = skip the range check, e.g. tests of pure geometry). */
  builderPos: Vec2 | null;
  range?: number;
  /** Positions of every player in the world (overlap refusal). */
  players: readonly Vec2[];
  /** Static world colliders (defaults to the island's). */
  collision?: CollisionWorld;
  /** Bushes / rocks already cleared (they no longer block). */
  cleared?: ReadonlySet<string>;
  /** Homes the builder helps with as an accepted helper (shared/src/helpers.ts). Absent / empty: nobody's helper. */
  helping?: readonly HelperHome[];
  /**
   * Brief GZ: unlock ids the town has earned (finished Workshop projects with `unlocks`). The server always
   * passes its set; absent = locks not enforced (client previews, where locked swatches can't be chosen).
   */
  unlocked?: ReadonlySet<string>;
  /** Brief ST: every player with the level they stand on (a solid piece upstairs may not overlap one). */
  playersAt?: readonly { x: number; z: number; level: number }[];
  /**
   * Brief BL (cycle 08w): the world's seasonal gate (shared/src/weather.ts). The server always passes its
   * weather service's gate; absent = not enforced (old tests, tools, a client before its first weather message).
   */
  seasonal?: SeasonalGate;
}

export type PlacementResult =
  | { ok: true; kind: PieceKind; variant: string; x: number; z: number; rot: number; level: number; y: number; params?: string; hostId?: string }
  | { ok: false; reason: BuildRefusal; label?: string; natureId?: string };

/**
 * Brief GZ: the lock on Workshop-made styles. A variant with `unlockedBy` is refused ('locked', its label the
 * project's name) until `unlocked` holds that id. Every other variant, any malformed request, and an absent
 * `unlocked` pass (null) — the rest of validatePlacement then judges the request exactly as before.
 */
export function variantLock(req: PlaceRequest, unlocked: ReadonlySet<string> | undefined): PlacementResult | null {
  if (!unlocked || !isPieceKind(req.kind) || typeof req.variant !== 'string') return null;
  const v = PIECES[req.kind].variants.find((x) => x.id === req.variant);
  if (!v?.unlockedBy || unlocked.has(v.unlockedBy)) return null;
  return { ok: false, reason: 'locked', label: getProject(v.unlockedBy)?.name ?? v.unlockedBy };
}

/**
 * Brief BL: the seasonal gate. A `festive` piece is refused 'holiday_only' outside the winter-lights period,
 * a `snow` piece (the snowman) 'needs_snow' without snow on the ground. Every other kind, any malformed
 * request and an absent gate pass (null) — the rest of validatePlacement then judges the request as before.
 */
export function seasonalLock(req: PlaceRequest, gate: SeasonalGate | undefined): PlacementResult | null {
  if (!gate || !isPieceKind(req.kind)) return null;
  const s = PIECES[req.kind].seasonal;
  if (s === 'festive' && !gate.festive) return { ok: false, reason: 'holiday_only' };
  if (s === 'snow' && !gate.snowOnGround) return { ok: false, reason: 'needs_snow' };
  return null;
}

/** Walls, fences, gables and pillars (thin in one direction). */
const isSlim = (k: PieceKind) => Math.min(PIECES[k].w, PIECES[k].d) <= 0.4;
/** How far two slim pieces may overlap at a joint (corner / T). */
const SLIM_JOINT = 0.21;

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const onGrid = (v: number) => Math.abs(v / CONFIG.building.grid - Math.round(v / CONFIG.building.grid)) < 1e-6;

/** Which layers may not overlap on the same level. */
const LAYER_CLASH: Readonly<Record<PieceLayer, readonly PieceLayer[]>> = {
  base: ['base', 'roof'],
  surface: ['surface'],
  solid: ['solid', 'roof', 'gable'],
  roof: ['roof', 'base', 'solid'],
  gable: ['gable', 'solid'],
  // Mounts only clash with mounts on the same face (see mountClash); tops with tops.
  mount: [],
  top: ['top'],
};

/** Two house roofs may intersect (L-shaped houses) unless one mostly covers the other. */
const ROOF_MAX_SHARED = 0.6;

/** Rectangle vs static collider overlap (box via SAT, circle via closest point). */
function rectHitsCollider(r: Rect, c: Collider, margin: number): boolean {
  const cx = (r.minX + r.maxX) / 2;
  const cz = (r.minZ + r.maxZ) / 2;
  const hw = (r.maxX - r.minX) / 2 + margin;
  const hd = (r.maxZ - r.minZ) / 2 + margin;
  if (c.shape === 'circle') {
    const qx = Math.max(cx - hw, Math.min(cx + hw, c.x));
    const qz = Math.max(cz - hd, Math.min(cz + hd, c.z));
    return (qx - c.x) ** 2 + (qz - c.z) ** 2 < c.radius * c.radius;
  }
  // SAT for two 2D oriented boxes (ours is axis aligned).
  const cs = Math.cos(c.yaw);
  const sn = Math.sin(c.yaw);
  // c's local axes in world space (matching rotateOffset: local x → (cos, -sin), local z → (sin, cos)).
  const ax = [
    { x: 1, z: 0 },
    { x: 0, z: 1 },
    { x: cs, z: -sn },
    { x: sn, z: cs },
  ];
  const dx = c.x - cx;
  const dz = c.z - cz;
  for (const a of ax) {
    const ra = hw * Math.abs(a.x) + hd * Math.abs(a.z);
    const rb = c.halfWidth * Math.abs(cs * a.x - sn * a.z) + c.halfDepth * Math.abs(sn * a.x + cs * a.z);
    if (Math.abs(dx * a.x + dz * a.z) >= ra + rb) return false;
  }
  return true;
}

/** Static world colliders (trees, rocks, fences, props…) under a footprint. */
export function staticObstacleAt(r: Rect, collision: CollisionWorld = defaultCollisionWorld()): Collider | null {
  const cx = (r.minX + r.maxX) / 2;
  const cz = (r.minZ + r.maxZ) / 2;
  const rad = Math.hypot(r.maxX - r.minX, r.maxZ - r.minZ) / 2 + 0.2;
  for (const c of collision.grid.query({ x: cx, z: cz }, rad, new Set())) if (!collision.disabled.has(c.id) && rectHitsCollider(r, c, 0.05)) return c;
  return null;
}

/** The specific refusal for a roof without enough of your walls under its edges. */
function roofSupportRefusal<P extends PieceLike>(index: PieceIndex<P>, fp: Rect, level: number, all: readonly P[], own: readonly P[]): PlacementResult {
  if (roofEdgesSupported(fp, all) >= 3) return { ok: false, reason: 'not_your_support', label: 'Some of these walls are someone else’s — a roof rests on your own walls' };
  const c = roofEdgeCoverage(fp, own);
  const open = ROOF_SIDES.filter((k) => c[k] < ROOF_EDGE_MIN);
  // Half walls along an open edge: say why they don't count.
  const half = index.query(expand(fp, 0.3)).some((q) => q.kind === 'half_wall' && q.level === level - 1 && rectsOverlap(expand(fp, 0.2), footprintOf(q), 0) && !rectsOverlap(expand(fp, -0.2), footprintOf(q), 0));
  if (half) return { ok: false, reason: 'unsupported', label: 'Half walls are too low to hold a roof — use walls, windows or doorways' };
  const names = open.length > 2 ? `${open.slice(0, -1).join(', ')} and ${open[open.length - 1]}` : open.join(' and ');
  return { ok: false, reason: 'unsupported', label: `Needs your walls on at least three sides — the ${names} ${open.length > 1 ? 'sides are' : 'side is'} open` };
}

function distanceToRect(p: Vec2, r: Rect): number {
  const dx = Math.max(r.minX - p.x, 0, p.x - r.maxX);
  const dz = Math.max(r.minZ - p.z, 0, p.z - r.maxZ);
  return Math.hypot(dx, dz);
}

/** Base height for a piece at a level, given its supports (server stores the result). */
export function baseHeightFor<P extends PieceLike>(index: PieceIndex<P>, kind: PieceKind, x: number, z: number, rot: number, level: number, supports: readonly P[], params?: string): number {
  const d = PIECES[kind];
  if (d.mount) return supports[0]?.y ?? 0;
  if (d.top && supports[0] && PIECES[supports[0].kind].surface) return supports[0].y + PIECES[supports[0].kind].h;
  if (level > 0) {
    let y = -Infinity;
    for (const s of supports) y = Math.max(y, s.kind === 'floor' ? s.y : pieceTop(s));
    return y;
  }
  const fp = footprintOf({ kind, x, z, rot, ...(params ? { params } : {}) });
  let ground = -Infinity;
  for (const s of footprintSamples(fp)) ground = Math.max(ground, terrainHeight(s.x, s.z));
  if (!d.structural && d.layer !== 'base') {
    // Furniture / rugs on a ground floor tile rest on its top.
    for (const q of index.query(fp)) {
      if (q.level === 0 && q.kind === 'floor' && rectContains(footprintOf(q), { x, z }, -0.01)) ground = Math.max(ground, pieceTop(q));
    }
  }
  return ground;
}

/**
 * Validate a placement request. Pure: no I/O, no rate limits/caps/moderation
 * (the server adds those). Returns the normalised piece incl. authoritative y.
 */
export function validatePlacement<P extends PieceLike>(req: PlaceRequest, ctx: PlacementContext<P>): PlacementResult {
  const lock = variantLock(req, ctx.unlocked);
  if (lock) return lock;
  const season = seasonalLock(req, ctx.seasonal); // Brief BL
  if (season) return season;
  if (!isPieceKind(req.kind)) return { ok: false, reason: 'unknown_piece' };
  const kind = req.kind;
  const d = PIECES[kind];
  const variant = typeof req.variant === 'string' ? req.variant : '';
  if (!d.variants.some((v) => v.id === variant)) return { ok: false, reason: 'bad_variant' };
  if (!isNum(req.x) || !isNum(req.z) || !onGrid(req.x) || !onGrid(req.z)) return { ok: false, reason: 'off_grid' };
  if (!isNum(req.rot) || !Number.isInteger(req.rot) || req.rot < 0 || req.rot > 3) return { ok: false, reason: 'bad_rotation' };
  if (d.param === 'roof' && req.rot > 1) return { ok: false, reason: 'bad_rotation' };
  if (!isNum(req.level) || !Number.isInteger(req.level) || req.level < d.minLevel || req.level > d.maxLevel || req.level > CONFIG.building.maxLevel) return { ok: false, reason: 'bad_level' };
  const x = req.x;
  const z = req.z;
  const rot = req.rot;
  const level = req.level;
  if (kind === 'stairs' || kind === 'ladder' || level > 0) { const s = ladderRule(req, ctx) ?? stairsRule(req, ctx); if (s) return s; } // Brief ST (+ LD: the ladder)
  let params: string | undefined;
  if (d.param === 'roof') {
    const r = parseRoofParams(req.params);
    if (!r) return { ok: false, reason: 'bad_params' };
    params = roofParamsString(r);
  }
  const probe = { kind, x, z, rot, level, ...(params ? { params } : {}) };

  const fp = footprintOf(probe);
  // A house roof's own outline (two rectangles for an L, whose notch is not roofed); any other piece: its footprint.
  const roofParts = d.param === 'roof' ? footprintPartsOf(probe) : [fp];
  if (ctx.builderPos) {
    const range = ctx.range ?? CONFIG.building.range;
    // A house roof is reached from anywhere around or inside the house: measure to its nearest point.
    const far = d.param === 'roof' ? distanceToRect(ctx.builderPos, fp) : Math.hypot(ctx.builderPos.x - x, ctx.builderPos.z - z);
    if (far > range) return { ok: false, reason: 'too_far' };
  }

  // Where: every sample point of the footprint (a roof: including its eaves) must be buildable land.
  const whereFps = d.param === 'roof' ? roofParts.map((r) => expand(r, parseRoofParams(params)!.overhang)) : [fp];
  let minH = Infinity;
  let maxH = -Infinity;
  for (const s of whereFps.flatMap((r) => footprintSamples(r))) {
    const b = buildableAt(s);
    if (b.code !== 'ok') return b.label !== undefined ? { ok: false, reason: b.code, label: b.label } : { ok: false, reason: b.code };
    const h = terrainHeight(s.x, s.z);
    minH = Math.min(minH, h);
    maxH = Math.max(maxH, h);
  }
  // Helpers (shared/src/helpers.ts): inside a home the builder helps with, no roofs and, on the ground, furniture only
  // and in a house on a stone foundation only on the owner's floor. Without `ctx.helping` nothing here runs.
  const host = ctx.helping?.length ? helperHomeAt(ctx.helping, fp) : null;
  const rel = host ? { helperId: ctx.builderId, ownerId: host.ownerId } : null;
  // Stage 2 (Brief H2): a ground piece's supports are the owner's floor tiles under it (supportsOf of the hosted probe).
  const hostedProbe = host ? { ...probe, hostId: host.ownerId } : null;
  if (host && hostedProbe && (d.category === 'roof' || (level === 0 && !d.mount && !d.top))) {
    const why = helperMayPlace(kind, d.category === 'roof' ? [] : supportsOf(ctx.index, hostedProbe), rel, homePropped(ctx.index, host));
    if (why) return helperRefusal(why);
  }
  // A roof never rests on helper work (the helper could no longer remove it): its own words for the owner.
  if (level > 0 && d.category === 'roof') {
    const helperWork = helperWorkUnder(ctx, probe);
    if (helperWork) return { ok: false, reason: 'not_your_support', label: helperWork.hostId === ctx.builderId ? OWNER_ROOF_ON_HELPER_TEXT : 'Some of these walls are someone else’s — a roof rests on your own walls' };
  }
  // Ground storey on a slope: house pieces stand level on a stone foundation (foundationBase); anything
  // else keeps the old rule (at most maxSlope of rise under it) unless it stands on a floor's boards.
  let foundation: number | null = null;
  if (level === 0 && FOUNDATION_KINDS.has(kind)) {
    const fb = foundationBase(ctx.index, ctx.builderId, kind, fp);
    if (!fb.ok) return fb.label !== undefined ? { ok: false, reason: fb.reason, label: fb.label } : { ok: false, reason: fb.reason };
    foundation = fb.base;
  } else if (level === 0 && !d.mount && !d.top && !floorUnder(ctx.index, x, z)) {
    if (maxH - minH > CONFIG.building.maxSlope) return { ok: false, reason: 'too_steep' };
  }
  if (level === 0 && !d.mount) {
    // A clearable bush or small rock in the way: say so (the client offers "Clear").
    const n = natureBlocking(fp, ctx.cleared);
    if (n) return { ok: false, reason: 'nature', label: n.kind === 'rock' ? 'a rock' : n.kind === 'tree' ? 'a tree' : 'a bush', natureId: n.id };
    if (staticObstacleAt(fp, ctx.collision)) return { ok: false, reason: 'obstructed' };
  }

  // Overlap with existing pieces on the same level. Slim pieces (walls, fences, pillars) may share
  // corners and T-junctions: they only clash when they overlap by more than SLIM_JOINT on both axes.
  const clash = LAYER_CLASH[d.layer];
  for (const q of ctx.index.query(fp)) {
    if (q.level !== level) continue;
    const qd = PIECES[q.kind];
    if (d.mount || qd.mount) {
      // Two mounts on the same wall face may not share height.
      if (d.mount && qd.mount && q.x === x && q.z === z && q.rot === rot && d.mount.y0 < qd.mount.y1 - 0.01 && qd.mount.y0 < d.mount.y1 - 0.01) return { ok: false, reason: 'overlap' };
      continue;
    }
    // An attic floor at the roof's level lies under the roof (both directions).
    if ((d.param === 'roof' && qd.layer === 'base') || (d.layer === 'base' && qd.param === 'roof')) continue;
    if (d.param === 'roof' && qd.param === 'roof') {
      const qParts = footprintPartsOf(q);
      if (partsOverlapArea(roofParts, qParts) > ROOF_MAX_SHARED * Math.min(partsArea(roofParts), partsArea(qParts))) return { ok: false, reason: 'overlap' };
      continue;
    }
    // A table-top thing on the floor must not stand inside furniture or walls.
    const layerClash = clash.includes(qd.layer) || (d.top && !surfaceUnder(ctx.index, x, z, level) && qd.layer === 'solid');
    if (!layerClash) continue;
    const shrink = isSlim(kind) && isSlim(q.kind) ? SLIM_JOINT : 0.02;
    if (roofParts.some((r) => footprintPartsOf(q).some((qr) => rectsOverlap(r, qr, shrink)))) return { ok: false, reason: 'overlap' };
  }

  // Support (stacking, wall mounts, table tops).
  let supports: P[] = [];
  if (d.mount) {
    const m = mountWall(ctx.index, kind, x, z, rot, level);
    if (!m.wall) return m.reason === 'mount_blocked' ? mountBlocked(d) : { ok: false, reason: 'unsupported', label: 'Hangs on one of your walls — point at a wall' };
    if (!restsOn(ctx, m.wall, host)) return notYourSupport(ctx, m.wall);
    supports = [m.wall];
  } else if (d.top) {
    const s = surfaceUnder(ctx.index, x, z, level);
    if (s) {
      if (!restsOn(ctx, s, host)) return notYourSupport(ctx, s);
      supports = [s];
    } else if (level > 0) {
      supports = supportsOf(ctx.index, probe);
      if (!supports.length) return { ok: false, reason: 'unsupported' };
      const foreign = supports.find((q) => !restsOn(ctx, q, host));
      if (foreign) return notYourSupport(ctx, foreign);
    }
  } else if (level > 0) {
    supports = supportsOf(ctx.index, probe);
    if (d.param === 'roof') {
      const own = supports.filter((q) => q.ownerId === ctx.builderId);
      if (!roofSupportedBy(probe, own)) return probe.params && parseRoofParams(probe.params)?.outline ? lRoofSupportRefusal(probe, supports, own) : roofSupportRefusal(ctx.index, fp, level, supports, own);
      supports = own;
    } else {
      if (!supports.length) return { ok: false, reason: 'unsupported' };
      const foreign = supports.find((s) => !restsOn(ctx, s, host));
      if (foreign) return notYourSupport(ctx, foreign);
    }
  }
  if (host && hostedProbe) {
    // A helper's piece: the helper rule over what holds it, and nothing of anyone else's may come to rest on it.
    // On the ground (no table / wall under it) what holds it is the owner's floor tiles, if any (Brief H2).
    const held = supports.length || level > 0 ? supports : supportsOf(ctx.index, hostedProbe);
    const why = helperMayPlace(kind, held, rel, held.length ? false : homePropped(ctx.index, host)) ?? (helperUnderOthers(ctx.index, probe, ctx.builderId) ? 'helper_under' : null);
    if (why) return helperRefusal(why);
  }

  // Never trap or overlap a player: any solid ground-level piece near a player is refused.
  if (level === 0 && d.solid) {
    const r = CONFIG.movement.playerRadius + 0.05;
    for (const pc of pieceColliders({ id: 'probe', kind, x, z, rot, level, y: 0, ownerId: ctx.builderId })) {
      for (const pl of ctx.players) if (penetration(pl, r, pc)) return { ok: false, reason: 'player_in_way' };
    }
    // Doorways/gates: their gap counts too (you may not drop a door frame onto someone).
    for (const pl of ctx.players) if (rectContains(expand(fp, r), pl)) return { ok: false, reason: 'player_in_way' };
  }

  const y = Math.round((foundation ?? baseHeightFor(ctx.index, kind, x, z, rot, level, supports, params)) * 100) / 100;
  if (host) return { ok: true, kind, variant, x, z, rot, level, y, ...(params ? { params } : {}), hostId: host.ownerId };
  return params ? { ok: true, kind, variant, x, z, rot, level, y, params } : { ok: true, kind, variant, x, z, rot, level, y };
}

/** Auto level for the preview: the lowest level where the piece is valid (or the most useful refusal). */
export function autoLevel<P extends PieceLike>(req: Omit<PlaceRequest, 'level'>, ctx: PlacementContext<P>): PlacementResult {
  if (!isPieceKind(req.kind)) return { ok: false, reason: 'unknown_piece' };
  const d = PIECES[req.kind];
  let first: PlacementResult | null = null;
  for (let level = d.minLevel; level <= d.maxLevel; level++) {
    const r = validatePlacement({ ...req, level }, ctx);
    if (r.ok) return r;
    if (!first) first = r;
    // Only keep climbing while the obstacle is "something is already here / nothing below yet".
    if (r.reason !== 'overlap' && r.reason !== 'unsupported' && r.reason !== 'player_in_way' && r.reason !== 'obstructed' && r.reason !== 'too_steep') return level === d.minLevel ? r : first;
    if (r.reason === 'unsupported' && level > d.minLevel) break;
  }
  return first ?? { ok: false, reason: 'bad_level' };
}
