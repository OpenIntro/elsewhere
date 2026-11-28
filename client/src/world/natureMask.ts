/**
 * Bushes, small rocks and trees players have cleared (building): Nature registers the
 * instance slot of every bush / rock / tree it draws by id (a tree's trunk and canopy are one
 * instance, so its shadow goes too); the build sync hides a
 * cleared one (zero-scale matrix) and shows it again when it grows back.
 * Visual only — collision is the shared CollisionWorld's `disabled` set.
 */
import { Matrix4, type InstancedMesh } from 'three';

interface Slot {
  mesh: InstancedMesh;
  index: number;
  matrix: Matrix4;
}
const slots = new Map<string, Slot[]>();
const hidden = new Set<string>();
const ZERO = new Matrix4().makeScale(0, 0, 0);
const listeners = new Set<(ids: readonly string[]) => void>();
function changed(ids: readonly string[]): void {
  if (ids.length) for (const fn of listeners) fn(ids);
}

/** Terrain: told which ids were cleared or came back (it re-bakes the ground shading under them). */
export function onNatureHiddenChange(fn: (ids: readonly string[]) => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

function apply(id: string): void {
  for (const s of slots.get(id) ?? []) {
    s.mesh.setMatrixAt(s.index, hidden.has(id) ? ZERO : s.matrix);
    s.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** Nature: forget every slot (its meshes are being rebuilt). */
export function resetNatureSlots(): void {
  slots.clear();
}
/** Nature: one drawn instance of bush / rock `id`. */
export function registerNatureSlot(id: string, mesh: InstancedMesh, index: number, matrix: Matrix4): void {
  let l = slots.get(id);
  if (!l) slots.set(id, (l = []));
  l.push({ mesh, index, matrix: matrix.clone() });
  if (hidden.has(id)) apply(id);
}
/** Build sync: these ids are cleared (true) or back (false). */
export function setNatureHidden(ids: readonly string[], on: boolean): void {
  const diff: string[] = [];
  for (const id of ids) {
    if (hidden.has(id) !== on) diff.push(id);
    if (on) hidden.add(id);
    else hidden.delete(id);
    apply(id);
  }
  changed(diff);
}
/** Build sync: replace the whole cleared set (join snapshot). */
export function resetNatureHidden(ids: readonly string[]): void {
  const before = [...hidden];
  const next = new Set(ids);
  hidden.clear();
  for (const id of before) apply(id);
  for (const id of ids) {
    hidden.add(id);
    apply(id);
  }
  changed([...before.filter((id) => !next.has(id)), ...ids.filter((id) => !before.includes(id))]);
}
/** Has this bush / rock / tree been cleared (whether or not it is drawn at this detail level)? */
export function natureHiddenId(id: string): boolean {
  return hidden.has(id);
}
/** Read-only (debug / tests): is this bush / rock / tree drawn? */
export function natureVisible(id: string): boolean {
  return slots.has(id) && !hidden.has(id);
}
