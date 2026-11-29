/**
 * Help build my home, stage 1 (Brief HP, migration 7): the pure helper rules.
 *
 * A home owner invites up to CONFIG.helpers.maxPerHome helpers (server/src/homes/helpers.ts). An
 * ACCEPTED helper, working inside the owner's home room + HELPER_ROOM_MARGIN m (the owner-only room
 * of shared/src/homes.ts), may rest pieces on the OWNER's pieces as well as on their own:
 *  - upper-storey walls and floors on the owner's walls, wall mounts on the owner's walls,
 *    table-tops on the owner's surfaces, and ground-level furniture on houses without a stone
 *    foundation;
 *  - never on another helper's pieces, never a roof (stage 1), never a ground piece in a house whose
 *    walls stand on a stone foundation (`foundationBase` is per owner), never ground walls / floors.
 * The owner never rests anything on helper pieces, and nobody else rests on either. Such a piece
 * records the owner as its host (`build_pieces.host_profile_id`, set once, never changed): the host
 * may remove it forever, whatever happens to the home or the relation later.
 *
 * Removal (`removalPlan` in building.ts): the owner or the host may remove a piece. Removing it
 * takes other owners' pieces resting on it with it (whatever the home or relation status; they are
 * told); your own pieces resting on it still refuse ("Remove what rests on it first"), as before.
 *
 * Only types are imported from building.ts (building.ts imports this module).
 */
import type { PieceKind, PieceLike, Rect } from './building.js';

/** How far outside the owner's home room (wall centre lines) a helper's piece may reach. */
export const HELPER_ROOM_MARGIN = 1;

/** One home the builder helps with (an accepted relation whose owner has a home): passed to validatePlacement. */
export interface HelperHome {
  ownerId: string;
  /** The owner-only home room (`House.rect`, wall centre lines). */
  room: Rect;
}

/** A relation as the rule needs it. */
export interface HelperRelation {
  helperId: string;
  ownerId: string;
}

export type HelperRefusal = 'not_helper' | 'helper_roof' | 'helper_propped' | 'helper_ground' | 'helper_support' | 'helper_under';

/** Each helper refusal has its own words (shown next to the ghost and in the server's build result). */
export const HELPER_REFUSAL_TEXT: Readonly<Record<HelperRefusal, string>> = {
  not_helper: 'You can only build on top of your own pieces',
  helper_roof: 'Helpers can’t put roofs on — the roof is the owner’s to build',
  helper_propped: 'This house stands on a stone foundation — helpers can add wall things, table-tops and upper storeys here, not pieces on the ground floor',
  helper_ground: 'Helpers add furniture on the ground floor — the ground walls and floors are the owner’s',
  helper_support: 'That piece is another helper’s — rest yours on the owner’s pieces or your own',
  helper_under: 'Someone else’s piece would rest on it — helpers build only where nothing of anyone else’s depends on them',
};

/** The owner roofing walls a helper built (validatePlacement): its own text. */
export const OWNER_ROOF_ON_HELPER_TEXT = 'Some of these walls were added by a helper — remove them or let them stay unroofed';
/** The owner building on a piece a helper added for them. */
export const OWNER_ON_HELPER_TEXT = 'That was added by a helper — you can only build on your own pieces';

/** Roof pieces (category 'roof': house roofs, legacy tiles, gables, chimneys): no helper roofs in stage 1. */
export const HELPER_ROOF_KINDS: ReadonlySet<PieceKind> = new Set<PieceKind>(['house_roof', 'roof_flat', 'roof_slope', 'roof_peak', 'gable', 'chimney']);
/** Ground-storey structure (category 'structure'): the owner's house, never a helper's. */
export const HELPER_GROUND_STRUCTURE: ReadonlySet<PieceKind> = new Set<PieceKind>(['floor', 'wall', 'wall_window', 'doorway', 'half_wall', 'pillar', 'steps', 'stairs']);

/**
 * May an accepted helper place a piece of `kind` resting on `supports` (what holds it up; empty for a
 * piece on the ground or on a ground floor tile) inside the owner's home? `propped`: the home's walls
 * stand on a stone foundation. Null when it may, else the refusal.
 */
export function helperMayPlace(kind: PieceKind, supports: readonly Pick<PieceLike, 'ownerId'>[], rel: HelperRelation | null, propped: boolean): HelperRefusal | null {
  if (!rel || !rel.helperId || !rel.ownerId || rel.helperId === rel.ownerId) return 'not_helper';
  if (HELPER_ROOF_KINDS.has(kind)) return 'helper_roof';
  if (!supports.length) {
    if (HELPER_GROUND_STRUCTURE.has(kind)) return 'helper_ground';
    if (propped) return 'helper_propped';
    return null;
  }
  for (const s of supports) if (s.ownerId !== rel.helperId && s.ownerId !== rel.ownerId) return 'helper_support';
  return null;
}

/** May `removerId` remove this piece? Its builder, or the home owner it was placed for (forever). */
export function mayRemove(removerId: string, piece: Pick<PieceLike, 'ownerId' | 'hostId'>): boolean {
  if (!removerId) return false;
  return piece.ownerId === removerId || (!!piece.hostId && piece.hostId === removerId);
}

/** The home (of those the builder helps with) whose room + HELPER_ROOM_MARGIN holds the whole footprint, or null. */
export function helperHomeAt(helping: readonly HelperHome[] | undefined, fp: Rect): HelperHome | null {
  if (!helping) return null;
  const m = HELPER_ROOM_MARGIN + 1e-6;
  for (const h of helping) {
    const r = h.room;
    if (fp.minX >= r.minX - m && fp.maxX <= r.maxX + m && fp.minZ >= r.minZ - m && fp.maxZ <= r.maxZ + m) return h;
  }
  return null;
}
