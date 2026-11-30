/**
 * Brief MN (cycle 07): menu boards — one menu format on two pieces (the wall `menu_board`, the standing
 * `menu_aframe`). Pure; the server decides (parse, check, re-encode, take orders), the client only draws
 * the board, shows the read panel and offers the editor.
 *
 *  - The menu is the piece's `text`: compact JSON `{"t":"title","l":[["item","price","p"|"c"],…]}`,
 *    a title (optional, ≤ 24) and 1 to 8 lines, each an item (≤ 24, required), a price (≤ 8, optional,
 *    free display text) and a serving ('p' = a parcel, the default, or 'c' = a cup). The server stores
 *    only its own re-encoding (`encodeMenu`) of what it parsed and checked.
 *  - Orders are free: a price is for show. There is no money in Elsewhere and nothing here adds any.
 *  - "In the shop": a menu takes orders only inside a built room of its builder's own pieces
 *    (`menuRoomOf`, the owner-only room rule homes use: `enclosureAt` over one owner's pieces), and you
 *    order from inside that room, on the board's storey, within CONFIG.building.menu.orderRadius of it.
 *  - `menuRev`: a short hash of the stored text; an order names the rev it read, so a menu edited in
 *    the meantime refuses it.
 *
 * Exported from the package barrel (shared/src/index.ts), not the building barrel: it reads
 * buildEnclosure.ts, which itself reads the building barrel.
 */
import { CONFIG } from '../config.js';
import { PIECES, PieceIndex, mountCentre, pieceInteractId, yawOfRot, type PieceKind, type PieceLike, type Rect } from '../building.js';
import { enclosureAt } from '../buildEnclosure.js';
import { hashString, type Vec2 } from '../math.js';
import type { SignInteractable } from '../world/interactables.js';
import { locationAt } from '../world/locations.js';

export type MenuServing = 'cup' | 'parcel';
export interface MenuLine {
  item: string;
  /** Free display text ('' = no price shown). Never a cost: orders are free. */
  price: string;
  serving: MenuServing;
}
export interface Menu {
  /** '' = no title. */
  title: string;
  lines: MenuLine[];
}

/** What every menu panel says. */
export const MENU_FREE_TEXT = 'Orders are free — prices are for show. There is no money in Elsewhere.';
/** Texts shown to players (the server sends the order answers; the client shows the panel notes). */
export const MENU_TEXT = {
  gone: 'That menu is gone.',
  changed: 'The menu just changed — have another look.',
  badLine: 'That is not on the menu.',
  notShop: 'This menu is for reading only — it isn’t inside a shop.',
  /** The panel note for the builder of a menu outside any room of theirs. */
  putInside: 'Put this menu inside your shop to take orders.',
  outside: 'Step inside the shop to order.',
  storey: 'This menu is on another floor.',
  tooFar: 'Walk a little closer to the menu.',
  refused: 'This menu isn’t taking your order.',
  handsFull: 'Your hands are full. Set something down first.',
  cooldown: 'One at a time — order again in a moment.',
  ordererCap: 'That’s plenty from this menu for today.',
  menuCap: 'This menu has served all it can for today.',
  rateLimited: 'One moment — try that again in a few seconds.',
  internal: 'Something went wrong; please try again.',
} as const;

const SERVING_CODE: Readonly<Record<MenuServing, 'p' | 'c'>> = { parcel: 'p', cup: 'c' };

export function isMenuKind(kind: PieceKind | string): boolean {
  return (PIECES as Record<string, { textFormat?: string } | undefined>)[kind]?.textFormat === 'menu';
}

/**
 * The menu in `text`, or null when it is not one: not JSON, not an object, keys other than `t` / `l`,
 * a title that is not a string, `l` not an array, a line that is not an array of 1 to 3 strings, or a
 * serving other than 'p' / 'c'. Structure only: the caps are `validateMenu`'s. A line without a price
 * has '' and without a serving a parcel.
 */
export function parseMenu(text: unknown): Menu | null {
  if (typeof text !== 'string' || text.length > CONFIG.building.menu.textMax * 4) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (Object.keys(o).some((k) => k !== 't' && k !== 'l')) return null;
  if (o.t !== undefined && typeof o.t !== 'string') return null;
  if (!Array.isArray(o.l) || o.l.length > 64) return null;
  const lines: MenuLine[] = [];
  for (const l of o.l) {
    if (!Array.isArray(l) || l.length < 1 || l.length > 3 || !l.every((x) => typeof x === 'string')) return null;
    const [item, price = '', s = 'p'] = l as string[];
    if (s !== 'p' && s !== 'c') return null;
    lines.push({ item: item!, price, serving: s === 'c' ? 'cup' : 'parcel' });
  }
  return { title: o.t ?? '', lines };
}

/** The canonical text of a menu (what the server stores): every line with its price and serving. */
export function encodeMenu(m: Menu): string {
  return JSON.stringify({ t: m.title, l: m.lines.map((l) => [l.item, l.price, SERVING_CODE[l.serving] ?? 'p']) });
}

export type MenuCheck = { ok: true; menu: Menu } | { ok: false; reason: 'text_required' | 'text_too_long'; field: string; message: string };

const len = (s: string) => [...s].length;

/** The caps (characters after sanitizing; the caller sanitizes first). A refusal names the field. */
export function validateMenu(m: Menu): MenuCheck {
  const C = CONFIG.building.menu;
  if (len(m.title) > C.titleMax) return { ok: false, reason: 'text_too_long', field: 'title', message: `The title holds up to ${C.titleMax} characters` };
  if (m.lines.length < C.minLines) return { ok: false, reason: 'text_required', field: 'lines', message: 'A menu needs at least one line' };
  if (m.lines.length > C.maxLines) return { ok: false, reason: 'text_too_long', field: 'lines', message: `A menu holds up to ${C.maxLines} lines` };
  for (let i = 0; i < m.lines.length; i++) {
    const l = m.lines[i]!;
    if (!l.item) return { ok: false, reason: 'text_required', field: `line ${i + 1} item`, message: `Line ${i + 1} needs an item` };
    if (len(l.item) > C.itemMax) return { ok: false, reason: 'text_too_long', field: `line ${i + 1} item`, message: `Line ${i + 1}: an item holds up to ${C.itemMax} characters` };
    if (len(l.price) > C.priceMax) return { ok: false, reason: 'text_too_long', field: `line ${i + 1} price`, message: `Line ${i + 1}: a price holds up to ${C.priceMax} characters` };
  }
  return { ok: true, menu: m };
}

/** A short hash of a stored menu text (8 hex digits): any edit changes it. */
export function menuRev(text: string): string {
  return hashString(text).toString(16).padStart(8, '0');
}

/** The menu as plain words (report evidence, the admin list): "Title — Fig cake (2), Tea (cup)". */
export function menuReportText(text: string | undefined): string {
  const m = parseMenu(text ?? '');
  if (!m) return text ?? '';
  const lines = m.lines.map((l) => `${l.item}${l.price ? ` (${l.price})` : ''}${l.serving === 'cup' ? ' [cup]' : ''}`);
  return `${m.title ? `${m.title} — ` : ''}${lines.join(', ')}`;
}

/** The details of a report on a built menu (the existing piece report path): the decoded menu, not its JSON. */
export function menuReportDetails(p: Pick<PieceLike, 'id' | 'kind' | 'x' | 'z'> & { text?: string }): string {
  return `Built piece ${p.id} (${PIECES[p.kind].name}) at ${p.x},${p.z}, menu: "${menuReportText(p.text)}"`;
}

/** Where a menu is read from: a board's face (in front of its wall), an A-frame's centre. */
export function menuPosition(p: Pick<PieceLike, 'kind' | 'x' | 'z' | 'rot'>): Vec2 {
  return PIECES[p.kind].mount ? mountCentre(p.kind, p.x, p.z, p.rot) : { x: p.x, z: p.z };
}

/** The point that says which room a menu is in: 0.6 m out from a board's wall on its face's side, an A-frame's centre. */
function menuProbe(p: PieceLike): Vec2 {
  if (!PIECES[p.kind].mount) return { x: p.x, z: p.z };
  const yaw = yawOfRot(p.rot);
  return { x: p.x + Math.sin(yaw) * 0.6, z: p.z + Math.cos(yaw) * 0.6 };
}

export interface MenuRoom {
  kind: 'roofed' | 'walled';
  rect: Rect;
  parts: Rect[];
  storey: number;
  /** Whose room it is: the menu's builder, or for a helper's board the home owner it was hung for. */
  ownerId: string;
}

const inParts = (parts: readonly Rect[], p: Vec2, m = 0) => parts.some((r) => p.x >= r.minX - m && p.x <= r.maxX + m && p.z >= r.minZ - m && p.z <= r.maxZ + m);
const sameRect = (a: Rect, b: Rect) => Math.abs(a.minX - b.minX) < 1e-6 && Math.abs(a.maxX - b.maxX) < 1e-6 && Math.abs(a.minZ - b.minZ) < 1e-6 && Math.abs(a.maxZ - b.maxZ) < 1e-6;
const BOUNDING: ReadonlySet<PieceKind> = new Set<PieceKind>(['wall', 'wall_window', 'doorway']);

/**
 * The shop a menu stands in: the room (roofed or walled) its point is in, found over its room owner's
 * pieces only (the owner-only rule of homes: nobody else's piece can make or unmake it), on the menu's
 * storey. A board counts on the side its face looks into. Null when it stands in no such room, or
 * when the room as everyone's pieces make it differs, or has a wall of someone else's on its outline
 * (a room partly of someone else's walls is not your shop). The room owner is the builder, or, for a
 * helper's board (`hostId`), the home owner it was hung for.
 */
export function menuRoomOf<P extends PieceLike>(index: PieceIndex<P>, p: PieceLike): MenuRoom | null {
  if (!isMenuKind(p.kind)) return null;
  const owner = p.hostId ?? p.ownerId;
  const mine = (q: PieceLike) => q.ownerId === owner || q.hostId === owner;
  const R = CONFIG.building.roof.maxSpan + 2;
  const near = index.query({ minX: p.x - R, maxX: p.x + R, minZ: p.z - R, maxZ: p.z + R });
  const own = new PieceIndex<P>();
  for (const q of near) if (mine(q)) own.add(q);
  const probe = { ...menuProbe(p), y: p.y + 0.05 };
  const e = enclosureAt(own, probe);
  if (!e || e.storey !== p.level || !inParts(e.parts, probe)) return null;
  const full = enclosureAt(index, probe);
  if (!full || full.storey !== p.level || !sameRect(full.rect, e.rect)) return null;
  for (const w of full.walls) {
    const q = index.get(w.id);
    if (!q || !mine(q)) return null;
  }
  if (full.walls.filter((w) => BOUNDING.has(w.kind)).length < 3) return null;
  return { kind: e.kind, rect: { ...e.rect }, parts: e.parts.map((r) => ({ ...r })), storey: e.storey, ownerId: owner };
}

/** Is someone at `at` inside the shop (its parts + 0.3 m)? */
export function inMenuRoom(room: Pick<MenuRoom, 'parts'>, at: Vec2): boolean {
  return inParts(room.parts, at, 0.3);
}

/**
 * A menu piece as an interactable ("bp:<pieceId>", kind 'sign': tap it to read). The server answers the
 * interact with the menu panel; reading works from anywhere within `orderRadius` (orders have their own rule).
 */
export function pieceMenuInteractable(p: PieceLike & { text?: string }): SignInteractable | null {
  if (!isMenuKind(p.kind) || !p.text) return null;
  const m = parseMenu(p.text);
  if (!m) return null;
  const at = menuPosition(p);
  // A board is aimed at from just in front of its face (on the floor of its room).
  const yaw = yawOfRot(p.rot);
  const pos = PIECES[p.kind].mount ? { x: at.x + Math.sin(yaw) * 0.3, z: at.z + Math.cos(yaw) * 0.3 } : at;
  return {
    id: pieceInteractId(p.id),
    kind: 'sign',
    name: m.title || PIECES[p.kind].name,
    locationId: (locationAt(pos)?.id ?? 'town_square') as SignInteractable['locationId'],
    position: pos,
    yaw: PIECES[p.kind].mount ? yaw : yawOfRot(p.rot),
    prompt: 'Read the menu',
    synced: false,
    radius: CONFIG.building.menu.orderRadius,
    title: m.title,
    text: '',
  };
}
