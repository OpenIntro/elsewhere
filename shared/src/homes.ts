/**
 * Homes: the rule for "this house can be your home" (pure; shared by the
 * server, which decides, and the client, which only offers the button).
 *
 * A home is a roofed room of ONE owner's pieces: the room is found with
 * `enclosureAt` over an index of that owner's pieces only, so nothing anybody
 * else builds — a roof against an open side, a wall, a sign — can change the
 * result (a neighbour can never make your house "not a house").
 *
 * It qualifies when
 *  - the room is roofed (`enclosureAt` kind 'roofed'),
 *  - at least 4 of the owner's walls (wall / window / doorway) are on its
 *    outline, at least one of them a doorway,
 *  - its cover includes one of the owner's roofs (house roof or legacy roof tile).
 * Its name is the text of the owner's facade name sign (name board, hanging
 * sign, plaque) on an outline wall, facing out, if there is one.
 *
 * The server stores only the door piece; the room is recomputed from the
 * owner's pieces whenever they change near it (server/src/homes).
 */
import { PIECES, PieceIndex, footprintOf, mountCentre, pieceColliders, type PieceKind, type PieceLike, type Rect } from './building.js';
import { enclosureAt, type Enclosure } from './buildEnclosure.js';
import type { Vec2 } from './math.js';
import type { HomeDoorInteractable } from './world/interactables.js';
import { locationAt } from './world/locations.js';

/** A piece as the rule needs it (sign text for the name). */
export type HomePiece = PieceLike & { text?: string };

export interface House {
  /** Bounding rectangle of the room (wall centre lines). */
  rect: Rect;
  /** The rectangles whose union is the room. */
  parts: Rect[];
  /** The doorway that identifies this home (stored by the server). */
  doorPieceId: string;
  roofPieceIds: string[];
  /** The owner's walls (wall / window / doorway) on the room's outline. */
  wallPieceIds: string[];
  signPieceId?: string;
  /** Text of the facade name sign ('' without one). */
  name: string;
}

export type HomeRefusal =
  | 'not_found'
  | 'not_owner'
  | 'not_a_house'
  | 'no_roof'
  | 'few_walls'
  | 'no_doorway'
  | 'banned'
  | 'rate_limited'
  | 'no_home'
  | 'bad_request'
  | 'internal';

/** Short reasons shown to the player (server `S2C.homeResult.text`; the client shows them as sent). */
export const HOME_REFUSAL_TEXT: Readonly<Record<HomeRefusal, string>> = {
  not_found: 'That piece is not there any more.',
  not_owner: 'Only the builder of a house can make it their home.',
  not_a_house: 'That is not part of a house yet: your walls, a doorway and your roof make one.',
  no_roof: 'A home needs a roof of your own over it.',
  few_walls: 'A home needs at least four of your walls around it.',
  no_doorway: 'A home needs a doorway in one of its walls.',
  banned: 'You can’t do that while building is paused for you.',
  rate_limited: 'One moment — try that again in a few seconds.',
  no_home: 'You don’t have a home yet.',
  bad_request: 'That request was not understood.',
  internal: 'Something went wrong; please try again.',
};

/** Walls that count for a home's outline (pillars and half walls do not). */
const HOME_WALLS: ReadonlySet<PieceKind> = new Set<PieceKind>(['wall', 'wall_window', 'doorway']);
const WALL_LIKE: ReadonlySet<PieceKind> = new Set<PieceKind>(['wall', 'wall_window', 'doorway', 'half_wall', 'pillar']);
/** Facade name signs, in order of preference. */
const NAME_SIGNS: readonly PieceKind[] = ['name_board', 'name_hanging', 'name_plaque'];
/** How far inside a wall the room is probed (metres along each normal). */
export const HOME_PROBE_STEP = 0.6;

export type HouseCheck = { ok: true; house: House } | { ok: false; reason: HomeRefusal };

/** How far a failed probe got (the most telling reason wins). */
const PROGRESS: Partial<Record<HomeRefusal, number>> = { not_found: 0, not_a_house: 1, no_roof: 2, few_walls: 3, no_doorway: 4 };

function centreOf(r: Rect): Vec2 {
  return { x: (r.minX + r.maxX) / 2, z: (r.minZ + r.maxZ) / 2 };
}
function inParts(parts: readonly Rect[], p: Vec2, m = 0): boolean {
  return parts.some((r) => p.x >= r.minX - m && p.x <= r.maxX + m && p.z >= r.minZ - m && p.z <= r.maxZ + m);
}
function overlapArea(a: Rect, b: Rect): number {
  return Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)) * Math.max(0, Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ));
}

/** The wall a mount hangs on (same centre, level and axis), or null. */
function wallOf<P extends HomePiece>(index: PieceIndex<P>, m: P): P | null {
  for (const q of index.query({ minX: m.x - 0.05, maxX: m.x + 0.05, minZ: m.z - 0.05, maxZ: m.z + 0.05 })) {
    if (q.id !== m.id && WALL_LIKE.has(q.kind) && q.level === m.level && Math.abs(q.x - m.x) < 1e-6 && Math.abs(q.z - m.z) < 1e-6 && q.rot % 2 === m.rot % 2) return q;
  }
  return null;
}

/** Points inside the house the selected piece belongs to: 0.6 m to each side of a wall, the centre of anything else. */
function probesFor<P extends HomePiece>(index: PieceIndex<P>, sel: P): { probes: Vec2[]; anchor: P } {
  let anchor = sel;
  if (PIECES[sel.kind].mount) anchor = wallOf(index, sel) ?? sel;
  if (WALL_LIKE.has(anchor.kind)) {
    const f = footprintOf(anchor);
    const w = f.maxX - f.minX;
    const d = f.maxZ - f.minZ;
    const normals: Vec2[] = Math.abs(w - d) < 1e-6 ? [{ x: 0, z: 1 }, { x: 0, z: -1 }, { x: 1, z: 0 }, { x: -1, z: 0 }] : w > d ? [{ x: 0, z: 1 }, { x: 0, z: -1 }] : [{ x: 1, z: 0 }, { x: -1, z: 0 }];
    return { probes: normals.map((n) => ({ x: anchor.x + n.x * HOME_PROBE_STEP, z: anchor.z + n.z * HOME_PROBE_STEP })), anchor };
  }
  return { probes: [centreOf(footprintOf(anchor))], anchor };
}

/** Does the anchor piece belong to this room? */
function belongs<P extends HomePiece>(e: Enclosure, anchor: P): boolean {
  if (e.walls.some((w) => w.id === anchor.id) || e.inner.some((w) => w.id === anchor.id) || e.above.includes(anchor.id)) return true;
  return anchor.level === e.storey && inParts(e.parts, centreOf(footprintOf(anchor)));
}

function evaluate<P extends HomePiece>(index: PieceIndex<P>, e: Enclosure | null, anchor: P, sel: P): HouseCheck {
  if (!e || !belongs(e, anchor)) return { ok: false, reason: 'not_a_house' };
  if (e.kind !== 'roofed') return { ok: false, reason: 'no_roof' };
  const roofPieceIds = e.above.filter((id) => {
    const q = index.get(id);
    return !!q && PIECES[q.kind].layer === 'roof';
  });
  if (!roofPieceIds.length) return { ok: false, reason: 'no_roof' };
  const walls = e.walls.filter((w) => HOME_WALLS.has(w.kind));
  if (walls.length < 4) return { ok: false, reason: 'few_walls' };
  const doors = walls.filter((w) => w.kind === 'doorway').map((w) => w.id).sort();
  if (!doors.length) return { ok: false, reason: 'no_doorway' };
  const doorPieceId = doors.includes(sel.id) ? sel.id : doors.includes(anchor.id) ? anchor.id : doors[0]!;
  // The name: a facade sign on an outline wall, facing out of the house.
  const normals = new Map(e.walls.map((w) => [w.id, w.normals] as const));
  let sign: P | null = null;
  for (const q of index.query(e.rect, 1)) {
    if (!NAME_SIGNS.includes(q.kind) || !q.text) continue;
    const wall = wallOf(index, q);
    const ns = wall ? normals.get(wall.id) : undefined;
    if (!wall || !ns?.length) continue;
    const c = mountCentre(q.kind, q.x, q.z, q.rot);
    const out = { x: c.x - wall.x, z: c.z - wall.z };
    if (!ns.some((n) => n.x * out.x + n.z * out.z > 0.01)) continue;
    if (!sign) {
      sign = q;
      continue;
    }
    const a = NAME_SIGNS.indexOf(q.kind);
    const b = NAME_SIGNS.indexOf(sign.kind);
    if (a < b || (a === b && q.id < sign.id)) sign = q;
  }
  const house: House = {
    rect: { ...e.rect },
    // A stable order whichever cover the search started from.
    parts: e.parts.map((r) => ({ ...r })).sort((a, b) => a.minX - b.minX || a.minZ - b.minZ || a.maxX - b.maxX || a.maxZ - b.maxZ),
    doorPieceId,
    roofPieceIds: [...roofPieceIds].sort(),
    wallPieceIds: walls.map((w) => w.id).sort(),
    name: sign?.text ?? '',
  };
  if (sign) house.signPieceId = sign.id;
  return { ok: true, house };
}

/**
 * The house the piece `pieceId` belongs to, if it can be a home — with the
 * reason it cannot otherwise. Only pieces of that piece's owner are looked at
 * (anything else in `ownerPieces` is ignored). `prefer`: when the piece
 * borders two of the owner's qualifying rooms (a shared doorway), the room
 * overlapping this rectangle most wins.
 */
export function checkHouse<P extends HomePiece>(ownerPieces: Iterable<P>, pieceId: string, opts: { prefer?: Rect } = {}): HouseCheck {
  const list = [...ownerPieces];
  const sel = list.find((p) => p.id === pieceId);
  if (!sel) return { ok: false, reason: 'not_found' };
  const index = new PieceIndex<P>();
  for (const p of list) if (p.ownerId === sel.ownerId) index.add(p);
  const { probes, anchor } = probesFor(index, sel);
  const found: House[] = [];
  let worst: HomeRefusal = 'not_a_house';
  for (const p of probes) {
    const r = evaluate(index, enclosureAt(index, p), anchor, sel);
    if (r.ok) {
      if (!found.some((h) => h.doorPieceId === r.house.doorPieceId && JSON.stringify(h.rect) === JSON.stringify(r.house.rect))) found.push(r.house);
      if (!opts.prefer) break;
    } else if ((PROGRESS[r.reason] ?? 0) > (PROGRESS[worst] ?? 0)) worst = r.reason;
  }
  if (!found.length) return { ok: false, reason: worst };
  const prefer = opts.prefer;
  if (prefer) found.sort((a, b) => overlapArea(b.rect, prefer) - overlapArea(a.rect, prefer));
  return { ok: true, house: found[0]! };
}

/** `checkHouse` without the reason: the house, or null. */
export function houseFor<P extends HomePiece>(ownerPieces: Iterable<P>, pieceId: string, opts: { prefer?: Rect } = {}): House | null {
  const r = checkHouse(ownerPieces, pieceId, opts);
  return r.ok ? r.house : null;
}

/** Is p inside the home's room (any of its parts)? */
export function insideHome(home: { rect: Rect; parts?: readonly Rect[] }, p: Vec2): boolean {
  return inParts(home.parts?.length ? home.parts : [home.rect], p);
}

/** "Fern Cottage · Ivy's home" / "Ivy's home". */
export function homeLabel(name: string, ownerName: string): string {
  const owner = `${ownerName || 'Someone'}’s home`;
  return name ? `${name} · ${owner}` : owner;
}

// ---------------------------------------------------------------------------
// Things by your home's door (cycle 04, Brief HD): where a home's letterbox
// and guest book stand. Pure and deterministic, shared so the server (which
// resolves "hl:" / "hb:" and checks who may use them) and every client (which
// draws them) agree exactly. Render-only: they add no colliders.
// ---------------------------------------------------------------------------

/** Interactable id prefixes: the letterbox / guest book of `<profileId>`'s home. */
export const HOME_LETTERBOX_PREFIX = 'hl:';
export const HOME_BOOK_PREFIX = 'hb:';
export const homeLetterboxId = (profileId: string): string => `${HOME_LETTERBOX_PREFIX}${profileId}`;
export const homeBookId = (profileId: string): string => `${HOME_BOOK_PREFIX}${profileId}`;
/** The owner of a letterbox / book id, or null for any other id. */
export function homeDoorIdParts(id: string): { kind: 'letterbox' | 'book'; profileId: string } | null {
  const kind = id.startsWith(HOME_LETTERBOX_PREFIX) ? 'letterbox' : id.startsWith(HOME_BOOK_PREFIX) ? 'book' : null;
  if (!kind) return null;
  const profileId = id.slice(HOME_LETTERBOX_PREFIX.length);
  return profileId.length > 0 && profileId.length <= 80 ? { kind, profileId } : null;
}

/** How far inside the doorway's wall line the two things stand (metres). */
export const DOOR_SPOT_DEPTH = 0.7;
/** Sideways offsets from the doorway's centre that are tried, in order (metres). */
export const DOOR_SPOT_LATERALS: readonly number[] = [1.1, 1.6, 2.1, 0.55];
/** Half width of a doorway's opening, between its posts (metres). */
export const DOOR_OPENING_HALF = 0.82;
/** Clearance kept around a spot and along the way to it (a player's radius). */
export const DOOR_SPOT_CLEARANCE = 0.4;
/** A piece whose footprint comes this close to a spot takes it up. */
const SPOT_RADIUS = 0.3;

export interface DoorSpot {
  x: number;
  z: number;
  /** Facing: toward the walkway through the door. */
  yaw: number;
}
export interface DoorFrame {
  /** Centre of the doorway piece. */
  x: number;
  z: number;
  /** Unit normal pointing INTO the home. */
  inward: Vec2;
  /** Unit vector along the doorway's wall. */
  along: Vec2;
}
export interface DoorSpots {
  letterbox: DoorSpot;
  book: DoorSpot;
  /** True when both stand inside; false when no free pair was found inside and both stand just outside the door. */
  inside: boolean;
  door: DoorFrame;
}

const OCCUPYING_LAYERS: ReadonlySet<string> = new Set(['solid', 'surface']);

/** Distance from p to a box collider (rotated by yaw). */
function boxDistance(p: Vec2, b: { x: number; z: number; halfWidth: number; halfDepth: number; yaw: number }): number {
  const c = Math.cos(b.yaw);
  const s = Math.sin(b.yaw);
  const dx = p.x - b.x;
  const dz = p.z - b.z;
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  return Math.hypot(Math.max(Math.abs(lx) - b.halfWidth, 0), Math.max(Math.abs(lz) - b.halfDepth, 0));
}
function rectDistance(p: Vec2, r: Rect): number {
  return Math.hypot(Math.max(r.minX - p.x, 0, p.x - r.maxX), Math.max(r.minZ - p.z, 0, p.z - r.maxZ));
}

/** Distance from p to the nearest ground-level piece collider (any owner's). */
export function pieceClearanceAt<P extends PieceLike>(index: PieceIndex<P>, p: Vec2): number {
  let best = Infinity;
  for (const q of index.query({ minX: p.x - 1.5, maxX: p.x + 1.5, minZ: p.z - 1.5, maxZ: p.z + 1.5 })) {
    for (const b of pieceColliders(q)) best = Math.min(best, boxDistance(p, b));
  }
  return best;
}
/** Every point of the segment a → b keeps a player's clearance from piece colliders. */
export function doorPathClear<P extends PieceLike>(index: PieceIndex<P>, a: Vec2, b: Vec2): boolean {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.1));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    if (pieceClearanceAt(index, { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }) < DOOR_SPOT_CLEARANCE - 1e-6) return false;
  }
  return true;
}
/** A ground-level piece (other than floors, rugs, mounts, roofs and table-tops) takes up the spot. */
function occupied<P extends PieceLike>(index: PieceIndex<P>, p: Vec2): boolean {
  for (const q of index.query({ minX: p.x - 1.5, maxX: p.x + 1.5, minZ: p.z - 1.5, maxZ: p.z + 1.5 })) {
    if (q.level !== 0 || !OCCUPYING_LAYERS.has(PIECES[q.kind].layer)) continue;
    if (rectDistance(p, footprintOf(q)) < SPOT_RADIUS) return true;
  }
  return false;
}

/** The doorway's frame: its centre, the unit normal into the home, the unit vector along its wall. */
export function doorFrame(home: { rect: Rect; parts?: readonly Rect[] }, door: Pick<PieceLike, 'x' | 'z' | 'rot'>): DoorFrame {
  const odd = (((door.rot % 4) + 4) % 4) % 2 === 1;
  const n: Vec2 = odd ? { x: 1, z: 0 } : { x: 0, z: 1 };
  const along: Vec2 = odd ? { x: 0, z: 1 } : { x: 1, z: 0 };
  const plus = insideHome(home, { x: door.x + n.x * HOME_PROBE_STEP, z: door.z + n.z * HOME_PROBE_STEP });
  const minus = insideHome(home, { x: door.x - n.x * HOME_PROBE_STEP, z: door.z - n.z * HOME_PROBE_STEP });
  const inward = plus || !minus ? n : { x: -n.x, z: -n.z };
  return { x: door.x, z: door.z, inward, along };
}

/** A point relative to the doorway: `depth` along the inward normal (negative outside), `lateral` along the wall. */
export function doorLocal(frame: DoorFrame, p: Vec2): { depth: number; lateral: number } {
  const dx = p.x - frame.x;
  const dz = p.z - frame.z;
  return { depth: dx * frame.inward.x + dz * frame.inward.z, lateral: dx * frame.along.x + dz * frame.along.z };
}

/** The world point at (lateral, depth) of a doorway. */
export function doorPoint(f: DoorFrame, lateral: number, depth: number): Vec2 {
  return { x: f.x + f.inward.x * depth + f.along.x * lateral, z: f.z + f.inward.z * depth + f.along.z * lateral };
}

function spotAt(f: DoorFrame, lateral: number, depth: number): DoorSpot {
  const p = doorPoint(f, lateral, depth);
  const side = lateral < 0 ? -1 : 1;
  return { x: p.x, z: p.z, yaw: Math.atan2(-f.along.x * side, -f.along.z * side) };
}

/**
 * Where the home's letterbox and guest book stand: two spots 0.7 m inside the
 * doorway, one to each side of the opening, each moved further along the wall
 * or to the other side when a piece (furniture, an inner wall) takes its
 * place. A spot counts only when it is inside the home's room, keeps a
 * player's clearance from every piece collider, and can be walked to straight
 * in through the opening. With no free pair inside, both stand just outside
 * the door. Null when the door piece is not in `index`.
 */
export function doorSpots<P extends PieceLike>(home: { doorPieceId: string; rect: Rect; parts?: readonly Rect[] }, index: PieceIndex<P>): DoorSpots | null {
  const door = index.get(home.doorPieceId);
  if (!door) return null;
  const f = doorFrame(home, door);
  const parts = home.parts?.length ? home.parts : [home.rect];
  const entry = doorPoint(f, 0, DOOR_SPOT_DEPTH);
  const free: DoorSpot[] = [];
  if (doorPathClear(index, doorPoint(f, 0, -0.8), entry)) {
    for (const lat of DOOR_SPOT_LATERALS) {
      for (const side of [-1, 1]) {
        const s = spotAt(f, side * lat, DOOR_SPOT_DEPTH);
        if (!inParts(parts, s)) continue;
        if (occupied(index, s) || pieceClearanceAt(index, s) < DOOR_SPOT_CLEARANCE) continue;
        if (!doorPathClear(index, entry, s)) continue;
        free.push(s);
      }
    }
  }
  if (free.length >= 2) {
    // The first free spot, and the next one at least 0.9 m from it (else simply the next one), so the
    // two never crowd each other; the letterbox takes the one further to the left along the wall.
    const a = free[0]!;
    const b = free.slice(1).find((o) => Math.hypot(o.x - a.x, o.z - a.z) >= 0.9) ?? free[1]!;
    const aLeft = doorLocal(f, a).lateral <= doorLocal(f, b).lateral;
    return { letterbox: aLeft ? a : b, book: aLeft ? b : a, inside: true, door: f };
  }
  return { letterbox: spotAt(f, -1.1, -DOOR_SPOT_DEPTH), book: spotAt(f, 1.1, -DOOR_SPOT_DEPTH), inside: false, door: f };
}

/**
 * Interaction radius of the letterbox and the book (the server adds its usual slack). Small enough
 * that walking up to one never "arrives" on the far side of a wall: a player outside the wall is at
 * least 0.7 + 0.12 + 0.4 = 1.22 m from a spot, and arrival is within radius − 0.35 m.
 */
export const HOME_DOOR_RADIUS = 1.5;

/** The letterbox / guest book of a home as an interactable (the same on the server and every client). */
export function homeDoorInteractable(kind: 'letterbox' | 'book', home: { profileId: string; ownerName: string; doorPieceId: string }, spots: DoorSpots): HomeDoorInteractable {
  const s = kind === 'letterbox' ? spots.letterbox : spots.book;
  const owner = home.ownerName || 'Someone';
  return {
    id: kind === 'letterbox' ? homeLetterboxId(home.profileId) : homeBookId(home.profileId),
    kind: kind === 'letterbox' ? 'home_letterbox' : 'home_book',
    name: kind === 'letterbox' ? `${owner}’s letterbox` : `${owner}’s guest book`,
    locationId: (locationAt(s)?.id ?? 'town_square') as HomeDoorInteractable['locationId'],
    position: { x: s.x, z: s.z },
    yaw: s.yaw,
    prompt: kind === 'letterbox' ? 'Open your letterbox' : 'Read the guest book',
    synced: false,
    radius: HOME_DOOR_RADIUS,
    ownerProfileId: home.profileId,
    doorPieceId: home.doorPieceId,
  };
}

/**
 * May someone at `p` use the things by this door? Inside the home's room
 * (+0.3 m), or in the doorway band (the opening, ±0.6 m deep), or — only when
 * the spots fell back outside — in front of the door (up to 2.5 m out,
 * within 1.8 m sideways). Never through a wall.
 */
export function atHomeDoor(home: { rect: Rect; parts?: readonly Rect[] }, spots: Pick<DoorSpots, 'inside' | 'door'>, p: Vec2): boolean {
  const parts = home.parts?.length ? home.parts : [home.rect];
  if (inParts(parts, p, 0.3)) return true;
  const l = doorLocal(spots.door, p);
  if (Math.abs(l.lateral) <= DOOR_OPENING_HALF && Math.abs(l.depth) <= 0.6) return true;
  return !spots.inside && l.depth <= 0 && l.depth >= -2.5 && Math.abs(l.lateral) <= 1.8;
}
