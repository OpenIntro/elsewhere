/**
 * Brief MN: menu boards on the client (server/src/building decides everything). Opening a menu (the
 * server's interact answer `ui.panel === 'menu'`) opens the read panel with the menu text as it was
 * read (its `rev`: an order from it after an edit is refused — reopen to see the new one); orders go
 * as C2S.menuOrder (piece, line index, rev — never a name or a price); the orderer's own answers
 * (S2C.menuResult) and, for a builder, today's tally of their menus (S2C.menuTally, counts only) and
 * the once-a-minute note (shown once, even when a resync after a reconnect sends it again: Brief RS).
 * Orders are free: there is no money in Elsewhere.
 * Read-only `snapshot().menu` for tests.
 */
import { create } from 'zustand';
import { C2S, S2C, menuRev, type MenuResultPayload, type MenuTallyPayload } from '@elsewhere/shared';
import { pieces } from '../build/store.js';
import { useGameStore } from '../state/gameStore.js';
import { useUiStore } from '../state/uiStore.js';
import { toasts } from '../ui/toasts.js';
import { net } from './connection.js';
import { registerDebugSection } from './debug.js';

export interface MenuUiState {
  /** The menu the open panel shows, as read when it opened. */
  open: { pieceId: string; text: string; rev: string } | null;
  /** The last answer to one of your orders. */
  result: (MenuResultPayload & { at: number }) | null;
  /** Today's tallies of your own menus (by piece). */
  tallies: Record<string, MenuTallyPayload>;
  /** The notes you got ("2 orders from your menu"), newest last. */
  notes: string[];
  /** What is in your hands from a menu (the chip's words): the item you ordered, by held item id. */
  inHand: { item: 'order_cup' | 'order_parcel'; label: string } | null;
  pending: number;
  set(patch: Partial<MenuUiState>): void;
}

export const useMenuStore = create<MenuUiState>((set) => ({
  open: null,
  result: null,
  tallies: {},
  notes: [],
  inHand: null,
  pending: 0,
  set: (patch) => set(patch),
}));

const st = () => useMenuStore.getState();

/**
 * Open a menu's read panel: the text as this client holds it now (the server's, through the snapshot and
 * its deltas). Orders name the rev of exactly what is shown, so what you see is what you order: if the
 * menu was edited meanwhile, the server refuses ("The menu just changed") and a reopen shows the new one.
 */
export function openMenu(pieceId: string): void {
  const p = pieces.index.get(pieceId);
  if (!p?.text) return;
  st().set({ open: { pieceId, text: p.text, rev: menuRev(p.text) }, result: null });
  useUiStore.getState().openPanel({ kind: 'menu', pieceId });
}

net.on(S2C.interactResult, (r) => {
  if (r.ok && r.ui?.panel === 'menu') openMenu(r.ui.pieceId);
});
net.on(S2C.menuResult, (r) => {
  const s = st();
  s.set({ result: { ...r, at: Date.now() }, pending: Math.max(0, s.pending - 1), ...(r.ok && r.item && r.label ? { inHand: { item: r.item, label: r.label } } : {}) });
});
/**
 * Brief RS: the order notes already shown, as (pieceId, at) pairs, newest last (the last 20). A resync after an
 * automatic reconnect sends a menu's last note again (it may have been lost in the drop window): a note
 * whose pair is here was shown, so it is dropped. A note without `at` (an older server) is always new.
 */
export const shownNotes: { pieceId: string; at: number }[] = [];
export const SHOWN_NOTES_MAX = 20;
/** True when this note should be shown (and remembers it); false for a resent one already shown. */
export function noteIsNew(pieceId: string, at: number | undefined, seen = shownNotes): boolean {
  if (typeof at !== 'number') return true;
  if (seen.some((n) => n.pieceId === pieceId && n.at === at)) return false;
  seen.push({ pieceId, at });
  if (seen.length > SHOWN_NOTES_MAX) seen.splice(0, seen.length - SHOWN_NOTES_MAX);
  return true;
}

net.on(S2C.menuTally, (t) => {
  const s = st();
  const note = t.note && noteIsNew(t.pieceId, t.note.at) ? t.note : undefined;
  s.set({ tallies: { ...s.tallies, [t.pieceId]: t }, ...(note ? { notes: [...s.notes.slice(-19), note.text] } : {}) });
  if (note) toasts.push({ level: 'info', text: note.text, ttlMs: 5000, id: `menu-note-${t.pieceId}` });
});
net.onLifecycle((e) => {
  if (e === 'joined') st().set({ open: null, result: null, tallies: {}, inHand: null, pending: 0 });
});

export const menuActions = {
  /** Order line `line` of the open menu (free). */
  order(line: number): boolean {
    const o = st().open;
    if (!o) return false;
    const ok = net.send(C2S.menuOrder, { pieceId: o.pieceId, line, rev: o.rev });
    if (ok) st().set({ pending: st().pending + 1, result: null });
    return ok;
  },
  close(): void {
    st().set({ open: null });
  },
};

registerDebugSection('menu', () => {
  const s = st();
  // Who is holding an order (the synced `held`, as everyone sees it: the item id only).
  const heldBy: Record<string, string> = {};
  for (const [id, p] of Object.entries(useGameStore.getState().players)) if (p.held === 'order_cup' || p.held === 'order_parcel') heldBy[id] = p.held;
  return { open: s.open ? { pieceId: s.open.pieceId, rev: s.open.rev } : null, result: s.result, tallies: s.tallies, notes: s.notes, inHand: s.inHand, pending: s.pending, heldBy };
});
