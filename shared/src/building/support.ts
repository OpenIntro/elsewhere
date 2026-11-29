/**
 * Support: what holds a piece up, and what falls when pieces are removed.
 * Part of the building rulebook; import it through the barrel `../building.js`, never directly.
 */
import { PIECES } from './catalog.js';
import { type PieceLike, footprintOf, mountWall, rectsOverlap, expand, rectContains, footprintSamples } from './geometry.js';
import { roofRestsOn } from './roofs.js';
import { PieceIndex } from './pieceIndex.js';

/** Surface pieces (tables, counters…) at `level` whose footprint holds the point. */
export function surfaceUnder<P extends PieceLike>(index: PieceIndex<P>, x: number, z: number, level: number, exclude?: ReadonlySet<string>): P | null {
  let best: P | null = null;
  for (const q of index.query({ minX: x, maxX: x, minZ: z, maxZ: z }, 0.01)) {
    if (exclude?.has(q.id) || q.level !== level || !PIECES[q.kind].surface) continue;
    if (!rectContains(footprintOf(q), { x, z }, 0.05)) continue;
    if (!best || q.y + PIECES[q.kind].h > best.y + PIECES[best.kind].h) best = q;
  }
  return best;
}

/**
 * Pieces that hold `p` up. Ground-level pieces have none, except wall mounts
 * (their wall) and table-top things standing on a surface piece — and, for a hosted
 * piece (`hostId`: helper work, or the probe of a helper's placement), the host's ground
 * floor tiles under a non-structural ground piece (Brief H2). Nothing changes for a
 * piece without `hostId`.
 */
export function supportsOf<P extends PieceLike>(index: PieceIndex<P>, p: Pick<PieceLike, 'kind' | 'x' | 'z' | 'rot' | 'level'> & { id?: string; params?: string | undefined; hostId?: string | undefined }, exclude?: ReadonlySet<string>): P[] {
  const d = PIECES[p.kind];
  if (p.hostId && p.level <= 0 && !d.mount && !d.structural && d.layer !== 'base' && d.category !== 'structure') {
    // Helpers stage 2 (Brief H2). A table-top thing on a table keeps resting on the table (never on the floor below it).
    if (d.top && surfaceUnder(index, p.x, p.z, p.level)) {
      const s = surfaceUnder(index, p.x, p.z, p.level, exclude);
      return s ? [s] : [];
    }
    // Otherwise the host's ground floor tiles: its centre inside one of them (off the seams, 0.05 m in)
    // and its whole footprint over them; else none (it stands on the ground, as before).
    const hfp = footprintOf(p);
    const tiles: P[] = [];
    for (const q of index.query(hfp, 0.05)) {
      if (q.id === p.id || exclude?.has(q.id) || q.level !== 0 || q.kind !== 'floor' || q.ownerId !== p.hostId) continue;
      if (rectsOverlap(footprintOf(q), hfp, 0.01)) tiles.push(q);
    }
    if (!tiles.some((t) => rectContains(footprintOf(t), { x: p.x, z: p.z }, 0.05))) return [];
    for (const s of footprintSamples(hfp, 0.25)) if (!tiles.some((t) => rectContains(footprintOf(t), s, -0.01))) return [];
    return tiles;
  }
  if (d.mount) {
    const { wall } = mountWall(index, p.kind, p.x, p.z, p.rot, p.level);
    return wall && !exclude?.has(wall.id) && wall.id !== p.id ? [wall] : [];
  }
  if (d.top) {
    const s = surfaceUnder(index, p.x, p.z, p.level, exclude);
    if (s) return [s];
    if (p.level <= 0) return [];
  }
  if (p.level <= 0) return [];
  const fp = footprintOf(p);
  const out: P[] = [];
  const below = (q: P) => q.level === p.level - 1 && PIECES[q.kind].structural;
  const floorHere = (q: P) => q.level === p.level && q.kind === 'floor' && rectContains(footprintOf(q), { x: p.x, z: p.z }, -0.01);
  for (const q of index.query(fp, 0.25)) {
    if (q.id === p.id || exclude?.has(q.id)) continue;
    const qfp = footprintOf(q);
    if (d.param === 'roof') {
      // A house roof rests on the walls/pillars along its edges.
      if (below(q) && roofRestsOn(p, fp, qfp)) out.push(q);
    } else if (d.layer === 'base' || d.layer === 'roof') {
      // Slabs rest on structural pieces of the storey below touching their footprint.
      if (below(q) && rectsOverlap(expand(fp, 0.15), qfp, 0)) out.push(q);
    } else if (d.structural || d.layer === 'gable') {
      if (below(q) && rectsOverlap(fp, qfp, 0.05)) out.push(q);
      else if (d.structural && floorHere(q)) out.push(q);
    } else if (floorHere(q)) {
      out.push(q);
    }
  }
  return out;
}

/** Pieces that would lose all support (directly) if `id` were removed. */
export function directDependents<P extends PieceLike>(index: PieceIndex<P>, id: string): P[] {
  const p = index.get(id);
  if (!p) return [];
  const gone = new Set([id]);
  const out: P[] = [];
  const fp = footprintOf(p);
  for (const q of index.query(fp, 0.8)) {
    if (q.id === id) continue;
    const qd = PIECES[q.kind];
    if (qd.mount || qd.top) {
      if (q.level !== p.level) continue;
      const before = supportsOf(index, q);
      if (before.some((s) => s.id === id) && supportsOf(index, q, gone).length === 0) out.push(q);
      continue;
    }
    if (q.level > 0 && (q.level === p.level + 1 || q.level === p.level)) {
      const before = supportsOf(index, q);
      if (!before.some((s) => s.id === id)) continue;
      if (supportsOf(index, q, gone).length === 0) out.push(q);
    } else if (q.level === 0 && p.level === 0 && p.kind === 'floor' && PIECES[q.kind].layer !== 'base' && !PIECES[q.kind].structural) {
      // Furniture resting on a ground floor tile.
      if (q.y > p.y + 0.05 && rectContains(fp, { x: q.x, z: q.z }, -0.01)) {
        const others = index.query(footprintOf(q)).some((o) => o.id !== id && o.id !== q.id && o.kind === 'floor' && o.level === 0 && rectContains(footprintOf(o), { x: q.x, z: q.z }, -0.01));
        if (!others) out.push(q);
      }
    }
  }
  return out;
}

/** Everything that falls if `ids` are removed (transitively), including `ids`. */
export function cascadeRemoval<P extends PieceLike>(index: PieceIndex<P>, ids: readonly string[]): string[] {
  const out = new Set<string>();
  const queue = [...ids];
  // Work on a scratch copy so supports are recomputed as pieces vanish.
  const scratch = new PieceIndex<P>();
  for (const p of index.all()) scratch.add(p);
  while (queue.length) {
    const id = queue.shift()!;
    if (out.has(id) || !scratch.get(id)) continue;
    const deps = directDependents(scratch, id);
    scratch.remove(id);
    out.add(id);
    for (const d of deps) queue.push(d.id);
  }
  return [...out];
}
