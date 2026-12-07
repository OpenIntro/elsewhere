/**
 * Homes on the client: the world's homes as the server sent them (S2C.homes
 * after the build snapshot, then S2C.homeChanged; fed from sync.ts), the
 * outcome of this player's own requests, and the three requests. The server
 * decides everything (shared/src/homes.ts is used here only to offer the
 * button on a house that would qualify); `pinned` already arrives filtered
 * for this viewer. Read-only `snapshot().homes` for tests.
 *
 * Things by the door (cycle 04, Brief HD): where every home's letterbox and
 * guest book stand (shared `doorSpots`, recomputed only when pieces or homes
 * change), their interactables ("hl:" / "hb:" through the resolver chain and
 * the extra targeting sources — the letterbox only for its owner), the open
 * guest book (S2C.homeBook / homeBookResult) and its requests. Read-only
 * `snapshot().homeDoor` for tests.
 */
import { create } from 'zustand';
import {
  C2S,
  CONFIG,
  HOME_BOOK_MAX_LENGTH,
  S2C,
  addInteractableResolver,
  atHomeDoor,
  checkHouse,
  doorSpots,
  footprintOf,
  homeBookId,
  homeDoorIdParts,
  homeDoorInteractable,
  insideHome,
  type DoorSpots,
  type HomeBookEntryWire,
  type HomeBookResultPayload,
  type HomeChangedPayload,
  type HomeDoorInteractable,
  type HomeDoorInteractPayload,
  type HomeResultPayload,
  type HomeWire,
  type House,
  type Interactable,
  type PieceRecord,
  type Rect,
} from '@elsewhere/shared';
import { net, registerDebugSection } from '../net/index.js';
import { addExtraInteractables } from '../player/extraInteractables.js';
import { useGameStore } from '../state/gameStore.js';
import { pieces } from './store.js';

export interface HomesUiState {
  /** profileId → home. */
  homes: Record<string, HomeWire>;
  /** Set once the first S2C.homes arrived. */
  synced: boolean;
  /** The last answer to this player's own request. */
  result: (HomeResultPayload & { at: number }) | null;
  /** Requests in flight. */
  pending: number;
  /** Bumped on every change (cheap subscription key). */
  version: number;
  set(patch: Partial<HomesUiState>): void;
}

export const useHomesStore = create<HomesUiState>((set) => ({
  homes: {},
  synced: false,
  result: null,
  pending: 0,
  version: 0,
  set: (patch) => set(patch),
}));

const stats = { lists: 0, changes: 0, results: { ok: 0, refused: 0 } };

export function applyHomes(list: readonly HomeWire[]): void {
  const homes: Record<string, HomeWire> = {};
  for (const h of list) homes[h.profileId] = h;
  stats.lists++;
  const st = useHomesStore.getState();
  st.set({ homes, synced: true, version: st.version + 1 });
}

export function applyHomeChanged(c: HomeChangedPayload): void {
  const st = useHomesStore.getState();
  const homes = { ...st.homes };
  if ('home' in c) homes[c.home.profileId] = c.home;
  else delete homes[c.profileId];
  stats.changes++;
  st.set({ homes, version: st.version + 1 });
}

export function applyHomeResult(r: HomeResultPayload): void {
  const st = useHomesStore.getState();
  if (r.ok) stats.results.ok++;
  else stats.results.refused++;
  st.set({ result: { ...r, at: Date.now() }, pending: Math.max(0, st.pending - 1) });
}

/** Forget everything (a new join: the snapshot follows). */
export function resetHomes(): void {
  useHomesStore.getState().set({ homes: {}, synced: false, pending: 0 });
}

function send(type: typeof C2S.homeSet | typeof C2S.homeClear | typeof C2S.homePin, payload: object): boolean {
  const ok = net.send(type, payload as never);
  if (ok) {
    const st = useHomesStore.getState();
    st.set({ pending: st.pending + 1, result: null });
  }
  return ok;
}
export const homeActions = {
  /** Make the house this piece of yours belongs to your home. */
  set: (pieceId: string) => send(C2S.homeSet, { pieceId }),
  clear: () => send(C2S.homeClear, {}),
  pin: (on: boolean) => send(C2S.homePin, { on }),
};

export function myProfileId(): string | undefined {
  return useGameStore.getState().profile?.profileId;
}
export function myHome(): HomeWire | null {
  const me = myProfileId();
  return (me && useHomesStore.getState().homes[me]) || null;
}

/** The house one of the local player's pieces belongs to, if it would qualify (only offers the button; the server decides). */
export function houseOfPiece(pieceId: string): House | null {
  const p = pieces.index.get(pieceId);
  if (!p) return null;
  const f = footprintOf(p);
  const own = pieces.index.query(f, 13).filter((q) => q.ownerId === p.ownerId);
  const r = checkHouse<PieceRecord>(own, pieceId);
  return r.ok ? r.house : null;
}

/** Players whose positions this room instance syncs that stand inside the home's room (never an estimate). */
export function insideCount(home: HomeWire): number {
  let n = 0;
  net.state?.players?.forEach((p) => {
    if (insideHome(home, { x: p.x, z: p.z })) n++;
  });
  return n;
}

/** The home whose room is nearest to (x, z), within `max` metres of its outline (0 inside). */
export function homeNear(x: number, z: number, max: number): HomeWire | null {
  let best: HomeWire | null = null;
  let bd = max;
  for (const h of Object.values(useHomesStore.getState().homes)) {
    const r = h.rect;
    const dx = Math.max(r.minX - x, 0, x - r.maxX);
    const dz = Math.max(r.minZ - z, 0, z - r.maxZ);
    const d = Math.hypot(dx, dz);
    if (d <= bd) {
      bd = d;
      best = h;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Things by the door: letterbox + guest book
// ---------------------------------------------------------------------------

export interface HomeDoorView {
  home: HomeWire;
  /** The room (parts) as the server sees it. */
  room: { rect: Rect; parts?: readonly Rect[] };
  spots: DoorSpots;
}
/** Pieces further than this from a home's rectangle cannot be part of its room (as on the server). */
const ROOM_REACH = CONFIG.building.roof.maxSpan + 1;
const doorCache = { key: '', list: [] as HomeDoorView[] };

/** Every home's door spots, exactly as the server computes them (shared rule over the same pieces). */
export function homeDoors(): readonly HomeDoorView[] {
  const st = useHomesStore.getState();
  const key = `${pieces.version}|${st.version}`;
  if (doorCache.key === key) return doorCache.list;
  const list: HomeDoorView[] = [];
  for (const h of Object.values(st.homes).sort((a, b) => (a.profileId < b.profileId ? -1 : 1))) {
    if (!pieces.index.get(h.doorPieceId)) continue;
    const own = pieces.index.query(h.rect, ROOM_REACH).filter((q) => q.ownerId === h.profileId);
    const r = checkHouse<PieceRecord>(own, h.doorPieceId, { prefer: h.rect });
    const room = r.ok ? r.house : { doorPieceId: h.doorPieceId, rect: h.rect };
    const spots = doorSpots(room, pieces.index);
    if (spots) list.push({ home: h, room, spots });
  }
  doorCache.key = key;
  doorCache.list = list;
  return list;
}
export function homeDoorOf(profileId: string): HomeDoorView | null {
  return homeDoors().find((d) => d.home.profileId === profileId) ?? null;
}

function resolveDoorThing(id: string): HomeDoorInteractable | undefined {
  const parts = homeDoorIdParts(id);
  const d = parts ? homeDoorOf(parts.profileId) : null;
  return parts && d ? homeDoorInteractable(parts.kind, d.home, d.spots) : undefined;
}
addInteractableResolver(resolveDoorThing);
/** Targeting asks with a small radius around the player; click picking with a large one. */
const TARGETING_RADIUS = 6;
addExtraInteractables((x, z, r) => {
  const me = myProfileId();
  const out: Interactable[] = [];
  for (const d of homeDoors()) {
    const b = d.spots.book;
    if (Math.abs(b.x - x) > r + 3 || Math.abs(b.z - z) > r + 3) continue;
    // The prompt only where the server accepts it (inside / doorway): never through a wall.
    // Clicking from further away still finds them, and walking there goes in through the door.
    if (r <= TARGETING_RADIUS && !atHomeDoor(d.room, d.spots, { x, z })) continue;
    out.push(homeDoorInteractable('book', d.home, d.spots));
    // Only the owner is offered the letterbox (anyone else would get nothing from it).
    if (d.home.profileId === me) out.push(homeDoorInteractable('letterbox', d.home, d.spots));
  }
  return out;
});

export interface HomeBookUiState {
  /** The book last opened (owner profile id), its entries (oldest first) and whether I signed today. */
  owner: string | null;
  entries: HomeBookEntryWire[] | null;
  signedToday: boolean;
  closed: boolean;
  result: (HomeBookResultPayload & { at: number }) | null;
  pending: number;
  set(patch: Partial<HomeBookUiState>): void;
}
export const useHomeBookStore = create<HomeBookUiState>((set) => ({
  owner: null,
  entries: null,
  signedToday: false,
  closed: false,
  result: null,
  pending: 0,
  set: (patch) => set(patch),
}));
net.on(S2C.homeBook, (b) => {
  const st = useHomeBookStore.getState();
  if (st.owner !== null && st.owner !== b.owner) return; // a push for a book we no longer have open
  st.set({ owner: b.owner, entries: b.entries, signedToday: b.signedToday, closed: !!b.closed });
});
net.on(S2C.homeBookResult, (r) => {
  const st = useHomeBookStore.getState();
  st.set({ result: { ...r, at: Date.now() }, pending: Math.max(0, st.pending - 1) });
});
net.onLifecycle((e) => {
  if (e === 'joined') useHomeBookStore.getState().set({ owner: null, entries: null, result: null, pending: 0, closed: false });
});

function bookSend(owner: string, payload: Omit<HomeDoorInteractPayload, 'id'>): boolean {
  const msg: HomeDoorInteractPayload = { id: homeBookId(owner), ...payload };
  const ok = net.send(C2S.interact, msg);
  if (ok) {
    const st = useHomeBookStore.getState();
    st.set({ pending: st.pending + 1, result: null });
  }
  return ok;
}
export const homeBookActions = {
  /** The book panel opened (the open itself was the interact): remember whose it is. */
  opened(owner: string): void {
    const st = useHomeBookStore.getState();
    if (st.owner !== owner) st.set({ owner, entries: null, signedToday: false, closed: false, result: null });
  },
  /** The panel closed. Nothing is sent: the server stops pushing once we walk away (an out-of-range
   * interact would make the player walk back to the book). */
  close(owner: string): void {
    const st = useHomeBookStore.getState();
    if (st.owner === owner) st.set({ owner: null, entries: null, closed: false });
  },
  sign(owner: string, text: string): boolean {
    const t = text.trim();
    if (!t || [...t].length > HOME_BOOK_MAX_LENGTH) return false;
    return bookSend(owner, { action: 'sign', text: t });
  },
  remove: (owner: string, entryId: string) => bookSend(owner, { action: 'remove', entryId }),
  report: (owner: string, entryId: string) => bookSend(owner, { action: 'report', entryId }),
};

/** Drawn now by HomeDoor.tsx (debug snapshot / tests). */
export const homeDoorStats = { letterboxes: 0, books: 0, triangles: { letterbox: 0, book: 0 } };

let registered = false;
export function registerHomesDebug(): void {
  if (registered) return;
  registered = true;
  registerDebugSection('homeDoor', () => {
    const b = useHomeBookStore.getState();
    const r2 = (v: number) => Math.round(v * 100) / 100;
    return {
      homes: homeDoors().map((d) => ({
        owner: d.home.profileId,
        inside: d.spots.inside,
        letterbox: { id: `hl:${d.home.profileId}`, x: r2(d.spots.letterbox.x), z: r2(d.spots.letterbox.z) },
        book: { id: `hb:${d.home.profileId}`, x: r2(d.spots.book.x), z: r2(d.spots.book.z) },
      })),
      rendered: { letterboxes: homeDoorStats.letterboxes, books: homeDoorStats.books, triangles: { ...homeDoorStats.triangles } },
      book: { owner: b.owner, entries: b.entries ? b.entries.map((e) => ({ ...e })) : null, signedToday: b.signedToday, closed: b.closed, result: b.result, pending: b.pending },
    };
  });
  registerDebugSection('homes', () => {
    const st = useHomesStore.getState();
    const me = myProfileId();
    return {
      synced: st.synced,
      pending: st.pending,
      result: st.result,
      mine: me ? (st.homes[me] ?? null) : null,
      homes: Object.values(st.homes)
        .map((h) => ({ ...h, rect: { ...h.rect }, inside: insideCount(h) }))
        .sort((a, b) => (a.profileId < b.profileId ? -1 : 1)),
      stats: { ...stats, results: { ...stats.results } },
    };
  });
}
