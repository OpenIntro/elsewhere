/**
 * Interactables that are not world data (player-built seats, the things by a
 * home's door): sources that targeting (E / prompt / touch button) and click
 * picking consult next to INTERACTABLES. The build system keeps its single
 * slot (`setExtraInteractables`), consulted first; others are added after it
 * (`addExtraInteractables`), in the order added.
 */
import type { Interactable } from '@elsewhere/shared';

type Source = (x: number, z: number, radius: number) => readonly Interactable[];
let source: Source | null = null;
const added: { fn: Source }[] = [];
const EMPTY: readonly Interactable[] = [];

export function setExtraInteractables(fn: Source | null): void {
  source = fn;
}
/** Add a source after the slot; returns a function that removes exactly this one. */
export function addExtraInteractables(fn: Source): () => void {
  const entry = { fn };
  added.push(entry);
  return () => {
    const i = added.indexOf(entry);
    if (i >= 0) added.splice(i, 1);
  };
}
export function extraInteractables(x: number, z: number, radius: number): readonly Interactable[] {
  const first = source ? source(x, z, radius) : EMPTY;
  if (!added.length) return first;
  let out: Interactable[] | null = null;
  for (const e of added) {
    const more = e.fn(x, z, radius);
    if (!more.length) continue;
    out ??= [...first];
    out.push(...more);
  }
  return out ?? first;
}
