/**
 * Help build my home: support and removal helpers (the rules themselves: shared/src/helpers.ts).
 * Part of the building rulebook; import it through the barrel `../building.js`, never directly.
 */
import { HELPER_REFUSAL_TEXT, OWNER_ON_HELPER_TEXT, mayRemove, type HelperHome, type HelperRefusal } from '../helpers.js';
import { type PieceLike, footprintOf } from './geometry.js';
import { PieceIndex } from './pieceIndex.js';
import { supportsOf, directDependents, cascadeRemoval } from './support.js';
import { FOUNDATION_KINDS, foundationOf } from './foundation.js';
import type { BuildRefusal, PlacementContext, PlacementResult } from './validate.js';

// ---------------------------------------------------------------------------
// Help build my home (Brief HP): support and removal helpers (the rules: shared/src/helpers.ts)
// ---------------------------------------------------------------------------

/** May the builder rest a piece on `s`? Their own pieces; an accepted helper inside the home also the owner's. */
export function restsOn<P extends PieceLike>(ctx: PlacementContext<P>, s: PieceLike, host: HelperHome | null): boolean {
  return s.ownerId === ctx.builderId || (host !== null && s.ownerId === host.ownerId);
}

/** The refusal for resting on someone else's piece (its own words when that piece is helper work). */
export function notYourSupport<P extends PieceLike>(ctx: PlacementContext<P>, s: PieceLike): PlacementResult {
  if (s.hostId !== undefined && s.ownerId !== ctx.builderId) return { ok: false, reason: 'not_your_support', label: s.hostId === ctx.builderId ? OWNER_ON_HELPER_TEXT : HELPER_REFUSAL_TEXT.helper_support };
  return { ok: false, reason: 'not_your_support' };
}

export function helperRefusal(why: HelperRefusal): PlacementResult {
  const reason: BuildRefusal = why === 'not_helper' || why === 'helper_support' ? 'not_your_support' : why === 'helper_under' ? 'overlap' : 'unsupported';
  return { ok: false, reason, label: HELPER_REFUSAL_TEXT[why] };
}

/** A helper piece (of someone other than the builder) a new roof would rest on, if any. */
export function helperWorkUnder<P extends PieceLike>(ctx: PlacementContext<P>, probe: Pick<PieceLike, 'kind' | 'x' | 'z' | 'rot' | 'level'> & { params?: string }): P | undefined {
  const fp = footprintOf(probe);
  if (!ctx.index.query(fp, 0.3).some((q) => q.hostId !== undefined && q.ownerId !== ctx.builderId)) return undefined;
  return supportsOf(ctx.index, probe).find((q) => q.hostId !== undefined && q.ownerId !== ctx.builderId);
}

/** A foundation lower than this does not count (the renderer draws none: client Foundations MIN_PROP). */
const HOME_PROPPED_MIN = 0.05;
/** Does the home's house stand on a stone foundation (any of the owner's ground-storey house pieces along its room)? */
export function homePropped<P extends PieceLike>(index: PieceIndex<P>, home: HelperHome): boolean {
  for (const q of index.query(home.room, 0.3)) {
    if (q.ownerId !== home.ownerId || q.level !== 0 || !FOUNDATION_KINDS.has(q.kind)) continue;
    if (foundationOf(q).height > HOME_PROPPED_MIN) return true;
  }
  return false;
}

/** Would an existing piece of someone else come to rest on this new piece (pinning the helper's piece)? */
export function helperUnderOthers<P extends PieceLike>(index: PieceIndex<P>, probe: Pick<PieceLike, 'kind' | 'x' | 'z' | 'rot' | 'level'> & { params?: string }, builderId: string): boolean {
  const fp = footprintOf(probe);
  const scratch = new PieceIndex<PieceLike>();
  for (const q of index.query(fp, 3)) scratch.add(q);
  const id = '#helper-probe';
  scratch.add({ id, kind: probe.kind, x: probe.x, z: probe.z, rot: probe.rot, level: probe.level, y: 0, ownerId: builderId, ...(probe.params ? { params: probe.params } : {}) });
  for (const q of scratch.query(fp, 0.8)) {
    if (q.id === id || q.ownerId === builderId) continue;
    if (supportsOf(scratch, q).some((s) => s.id === id)) return true;
  }
  return false;
}

export type RemovalPlan = { ok: true; ids: string[] } | { ok: false; reason: 'not_found' | 'not_owner' | 'supports_others' };

/**
 * What removing `id` takes away when `removerId` asks (the server's remove, the property test):
 *  - its builder or its host (shared `mayRemove`) may remove it, anyone else gets `not_owner`;
 *  - nothing rests on it: just it;
 *  - other owners' pieces rest on it (helper pieces on the owner's walls, someone's chair on your
 *    floor): they go with it, transitively, whatever the home or the relation status;
 *  - one of the remover's OWN pieces would go with it: `supports_others`, as before.
 */
export function removalPlan<P extends PieceLike>(index: PieceIndex<P>, removerId: string, id: string): RemovalPlan {
  const p = index.get(id);
  if (!p) return { ok: false, reason: 'not_found' };
  if (!mayRemove(removerId, p)) return { ok: false, reason: 'not_owner' };
  if (!directDependents(index, id).length) return { ok: true, ids: [id] };
  const all = cascadeRemoval(index, [id]);
  if (all.some((x) => x !== id && index.get(x)?.ownerId === removerId)) return { ok: false, reason: 'supports_others' };
  return { ok: true, ids: all };
}
