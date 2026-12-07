/**
 * Spatial index of placed pieces (server + client).
 * Part of the building rulebook; import it through the barrel `../building.js`, never directly.
 */
import { type PieceLike, type Rect, footprintOf, rectsOverlap, expand } from './geometry.js';

// ---------------------------------------------------------------------------
// Spatial index of placed pieces (server + client)
// ---------------------------------------------------------------------------

const ICELL = 4;
const ikey = (cx: number, cz: number) => `${cx},${cz}`;

export class PieceIndex<P extends PieceLike = PieceLike> {
  private byId = new Map<string, P>();
  private cells = new Map<string, Set<P>>();
  private perOwner = new Map<string, number>();

  get size(): number {
    return this.byId.size;
  }
  get(id: string): P | undefined {
    return this.byId.get(id);
  }
  all(): IterableIterator<P> {
    return this.byId.values();
  }
  countFor(ownerId: string): number {
    return this.perOwner.get(ownerId) ?? 0;
  }
  ownedBy(ownerId: string): P[] {
    return [...this.byId.values()].filter((p) => p.ownerId === ownerId);
  }

  private cellRange(r: Rect, f: (k: string) => void): void {
    const x0 = Math.floor(r.minX / ICELL);
    const x1 = Math.floor(r.maxX / ICELL);
    const z0 = Math.floor(r.minZ / ICELL);
    const z1 = Math.floor(r.maxZ / ICELL);
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) f(ikey(x, z));
  }

  add(p: P): void {
    if (this.byId.has(p.id)) this.remove(p.id);
    this.byId.set(p.id, p);
    this.perOwner.set(p.ownerId, (this.perOwner.get(p.ownerId) ?? 0) + 1);
    this.cellRange(footprintOf(p), (k) => {
      let s = this.cells.get(k);
      if (!s) this.cells.set(k, (s = new Set()));
      s.add(p);
    });
  }

  remove(id: string): P | undefined {
    const p = this.byId.get(id);
    if (!p) return undefined;
    this.byId.delete(id);
    const n = (this.perOwner.get(p.ownerId) ?? 1) - 1;
    if (n <= 0) this.perOwner.delete(p.ownerId);
    else this.perOwner.set(p.ownerId, n);
    this.cellRange(footprintOf(p), (k) => {
      const s = this.cells.get(k);
      if (!s) return;
      s.delete(p);
      if (!s.size) this.cells.delete(k);
    });
    return p;
  }

  clear(): void {
    this.byId.clear();
    this.cells.clear();
    this.perOwner.clear();
  }

  /** Pieces whose footprint overlaps r (expanded by `margin`). */
  query(r: Rect, margin = 0): P[] {
    const q = margin ? expand(r, margin) : r;
    const seen = new Set<P>();
    this.cellRange(q, (k) => {
      const s = this.cells.get(k);
      if (s) for (const p of s) seen.add(p);
    });
    const out: P[] = [];
    for (const p of seen) if (rectsOverlap(footprintOf(p), q, 0)) out.push(p);
    return out;
  }
}
