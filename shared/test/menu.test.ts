/**
 * Brief MN: the menu format (parse / encode / caps / rev) and the "in the shop" rule (`menuRoomOf`),
 * shared/src/building/menu.ts.
 */
import { describe, expect, it } from 'vitest';
import {
  CONFIG,
  PIECES,
  PIECE_KINDS,
  PieceIndex,
  encodeMenu,
  inMenuRoom,
  isMenuKind,
  menuReportText,
  menuRev,
  menuRoomOf,
  parseMenu,
  pieceMenuInteractable,
  validateMenu,
  type Menu,
  type PieceKind,
  type PieceLike,
} from '@elsewhere/shared';

const C = CONFIG.building.menu;
const H = CONFIG.building.storeyHeight;
type P = PieceLike & { text?: string };
const MENU = '{"t":"Ivy’s kitchen","l":[["Fig cake","2","p"],["Mint tea","","c"],["Bread","3 shells","p"]]}';

function piece(kind: PieceKind, x: number, z: number, rot = 0, level = 0, ownerId = 'ivy', extra: Partial<P> = {}): P {
  return { id: `${ownerId}:${kind}@${x},${z},${level},${rot}`, kind, x, z, rot, level, y: level * H, ownerId, ...extra };
}
/** A 4 × 4 room, wall lines x 0..4, z 0..4, a doorway at (1, 4); `other` owns the walls listed. */
function room(owner = 'ivy', other: Record<string, string> = {}): P[] {
  const out: P[] = [];
  const add = (kind: PieceKind, x: number, z: number, rot: number) => out.push(piece(kind, x, z, rot, 0, other[`${x},${z}`] ?? owner));
  for (const x of [1, 3]) {
    add('wall', x, 0, 0);
    add(x === 1 ? 'doorway' : 'wall', x, 4, 0);
  }
  for (const z of [1, 3]) {
    add('wall', 0, z, 1);
    add('wall', 4, z, 1);
  }
  return out;
}
function indexOf(list: P[]): PieceIndex<P> {
  const i = new PieceIndex<P>();
  for (const p of list) i.add(p);
  return i;
}
const menuOf = (n: number, f: (i: number) => [string, string, 'p' | 'c'] = (i) => [`Item ${i + 1}`, '', 'p']) => JSON.stringify({ t: '', l: Array.from({ length: n }, (_, i) => f(i)) });

describe('menu format', () => {
  it('encodeMenu(parseMenu(x)) round-trips the canonical text', () => {
    expect(encodeMenu(parseMenu(MENU)!)).toBe(MENU);
    const m: Menu = { title: '', lines: [{ item: 'Scone', price: '', serving: 'parcel' }] };
    expect(parseMenu(encodeMenu(m))).toEqual(m);
    expect(encodeMenu(parseMenu(encodeMenu(m))!)).toBe(encodeMenu(m));
  });

  it('malformed JSON, non-objects, extra keys and wrong types → null', () => {
    for (const bad of ['', 'Fig cake', '{', '[]', '"x"', '1', 'null', '{"t":"x"}', '{"l":"x"}', '{"t":1,"l":[["a"]]}', '{"l":[["a"]],"x":1}', '{"l":[["a","1","p","extra"]]}', '{"l":[[]]}', '{"l":[[1]]}', '{"l":[["a","",""]]}', '{"l":[["a","","x"]]}', '{"l":[{"item":"a"}]}']) {
      expect(parseMenu(bad), bad).toBeNull();
    }
    expect(parseMenu(undefined)).toBeNull();
    expect(parseMenu(42)).toBeNull();
  });

  it('an empty price is fine and the serving defaults to a parcel', () => {
    const m = parseMenu('{"l":[["Toast"]]}')!;
    expect(m).toEqual({ title: '', lines: [{ item: 'Toast', price: '', serving: 'parcel' }] });
    expect(validateMenu(m).ok).toBe(true);
    expect(parseMenu('{"l":[["Tea","","c"]]}')!.lines[0]!.serving).toBe('cup');
  });

  it('each cap ±1 (characters, not UTF-16 units), with the field named', () => {
    const at = (title: string, item: string, price: string) => validateMenu({ title, lines: [{ item, price, serving: 'parcel' }] });
    expect(at('t'.repeat(C.titleMax), 'x', '').ok).toBe(true);
    expect(at('t'.repeat(C.titleMax + 1), 'x', '')).toMatchObject({ ok: false, reason: 'text_too_long', field: 'title' });
    expect(at('', 'i'.repeat(C.itemMax), '').ok).toBe(true);
    expect(at('', 'i'.repeat(C.itemMax + 1), '')).toMatchObject({ ok: false, reason: 'text_too_long', field: 'line 1 item' });
    expect(at('', 'x', 'p'.repeat(C.priceMax)).ok).toBe(true);
    expect(at('', 'x', 'p'.repeat(C.priceMax + 1))).toMatchObject({ ok: false, reason: 'text_too_long', field: 'line 1 price' });
    expect(at('', '🍰'.repeat(C.itemMax), '').ok).toBe(true);
    expect(at('', '', '')).toMatchObject({ ok: false, reason: 'text_required', field: 'line 1 item' });
  });

  it('0 lines refused, 8 lines fine, 9 lines refused', () => {
    expect(validateMenu(parseMenu(menuOf(0))!)).toMatchObject({ ok: false, reason: 'text_required', field: 'lines' });
    expect(C.maxLines).toBe(8);
    expect(validateMenu(parseMenu(menuOf(8))!).ok).toBe(true);
    expect(validateMenu(parseMenu(menuOf(9))!)).toMatchObject({ ok: false, reason: 'text_too_long', field: 'lines' });
  });

  it('menuRev changes on any edit', () => {
    const base = parseMenu(MENU)!;
    const rev = menuRev(encodeMenu(base));
    expect(rev).toMatch(/^[0-9a-f]{8}$/);
    expect(menuRev(encodeMenu(base))).toBe(rev);
    const edits: Menu[] = [
      { ...base, title: 'Ivy’s Kitchen' },
      { ...base, lines: base.lines.map((l, i) => (i === 0 ? { ...l, item: 'Fig cakes' } : l)) },
      { ...base, lines: base.lines.map((l, i) => (i === 0 ? { ...l, price: '3' } : l)) },
      { ...base, lines: base.lines.map((l, i) => (i === 0 ? { ...l, serving: 'cup' } : l)) },
      { ...base, lines: base.lines.slice(1) },
      { ...base, lines: [...base.lines].reverse() },
    ];
    const revs = new Set(edits.map((m) => menuRev(encodeMenu(m))));
    expect(revs.size).toBe(edits.length);
    expect(revs.has(rev)).toBe(false);
  });

  it('report text is the decoded menu', () => {
    expect(menuReportText(MENU)).toBe('Ivy’s kitchen — Fig cake (2), Mint tea [cup], Bread (3 shells)');
  });
});

describe('menuRoomOf (in the shop)', () => {
  it('a board on the inside of the builder’s room → that room; the orderer’s inside test', () => {
    const list = room();
    const board = piece('menu_board', 3, 0, 0, 0, 'ivy', { text: MENU }); // north wall, face looking +z: into the room
    list.push(board);
    const r = menuRoomOf(indexOf(list), board);
    expect(r).not.toBeNull();
    expect(r!.rect).toEqual({ minX: 0, maxX: 4, minZ: 0, maxZ: 4 });
    expect(r!.storey).toBe(0);
    expect(r!.ownerId).toBe('ivy');
    expect(inMenuRoom(r!, { x: 2, z: 2 })).toBe(true);
    expect(inMenuRoom(r!, { x: 2, z: 4.2 })).toBe(true); // in the doorway (+0.3 m)
    expect(inMenuRoom(r!, { x: 2, z: 5 })).toBe(false);
  });

  it('a board on the outside wall face → null; an A-frame on open land → null, inside the room → the room', () => {
    const list = room();
    const out = piece('menu_board', 3, 0, 2, 0, 'ivy', { text: MENU }); // the north wall, face looking −z: outside
    const open = piece('menu_aframe', 10, 10, 0, 0, 'ivy', { text: MENU });
    const inside = piece('menu_aframe', 2, 1.5, 0, 0, 'ivy', { text: MENU });
    list.push(out, open, inside);
    const idx = indexOf(list);
    expect(menuRoomOf(idx, out)).toBeNull();
    expect(menuRoomOf(idx, open)).toBeNull();
    expect(menuRoomOf(idx, inside)?.rect).toEqual({ minX: 0, maxX: 4, minZ: 0, maxZ: 4 });
  });

  it('a room partly of someone else’s walls → null (and a neighbour’s room is not yours)', () => {
    const list = room('ivy', { '4,1': 'oak', '4,3': 'oak' });
    const board = piece('menu_board', 3, 0, 0, 0, 'ivy', { text: MENU });
    list.push(board);
    expect(menuRoomOf(indexOf(list), board)).toBeNull();
    // Ivy's board inside Oak's room.
    const oaks = room('oak');
    const aframe = piece('menu_aframe', 2, 1.5, 0, 0, 'ivy', { text: MENU });
    expect(menuRoomOf(indexOf([...oaks, aframe]), aframe)).toBeNull();
  });

  it('a helper’s board on the owner’s wall counts in the owner’s room', () => {
    const list = room('ivy');
    const board = piece('menu_board', 3, 0, 0, 0, 'fern', { text: MENU, hostId: 'ivy' });
    list.push(board);
    expect(menuRoomOf(indexOf(list), board)?.ownerId).toBe('ivy');
  });

  it('the interactable reads the menu from its face, within the order radius', () => {
    const board = piece('menu_board', 3, 0, 0, 0, 'ivy', { text: MENU });
    const it = pieceMenuInteractable(board)!;
    expect(it.id).toBe(`bp:${board.id}`);
    expect(it.kind).toBe('sign');
    expect(it.radius).toBe(C.orderRadius);
    expect(it.position.z).toBeGreaterThan(0);
    expect(pieceMenuInteractable({ ...board, text: 'Fig cake' })).toBeNull();
    expect(pieceMenuInteractable(piece('sign', 0, 0, 0, 0, 'ivy', { text: MENU }))).toBeNull();
  });
});

describe('catalog', () => {
  it('two menu kinds added after every earlier kind (the ladder stays the last cycle-07 kind); existing sign kinds unchanged', () => {
    // Cycle 08w (Brief BL, R21): the five new kinds are appended after the ladder; the 57 cycle-07 kinds keep their indices.
    expect(PIECE_KINDS.slice(54, 57)).toEqual(['menu_board', 'menu_aframe', 'ladder']);
    expect(PIECE_KINDS.indexOf('stairs')).toBe(53);
    expect(PIECES.menu_board).toMatchObject({ layer: 'mount', text: true, textFormat: 'menu', category: 'sign' });
    expect(PIECES.menu_aframe).toMatchObject({ layer: 'solid', solid: true, text: true, textFormat: 'menu', category: 'sign' });
    for (const k of ['sign', 'name_board', 'name_hanging', 'name_plaque'] as const) {
      expect(isMenuKind(k)).toBe(false);
      expect(PIECES[k].textFormat).toBeUndefined();
    }
    expect([PIECES.sign.textMax, PIECES.name_board.textMax, PIECES.name_hanging.textMax, PIECES.name_plaque.textMax]).toEqual([undefined, 24, 18, 18]);
    expect(PIECES.sign.mount).toBeUndefined();
    expect(PIECES.name_board.mount).toEqual({ y0: 2.1, y1: 2.58, depth: 0.08 });
  });
});
