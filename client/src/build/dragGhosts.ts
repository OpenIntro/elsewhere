/**
 * Drag to build — the ghosts of a whole run / rectangle: the build ghost's own geometry (the piece's
 * template, as the single ghost draws it) as instanced meshes, one instance per cell, tinted green or
 * red per cell (the shared predicate's verdict, then the queue's), plus the footprint quads under them.
 * One draw call per template bucket and one for the quads, whatever the number of cells (≤ DRAG_MAX).
 * A room drag mixes pieces (walls, its doorway, floors): one set of template meshes per piece in it
 * (made once and kept), each cell drawn with its own piece.
 *
 * Imperative and driven by the build store (no per-frame work). `<DragGhosts />` is mounted inside the
 * canvas next to the build layer (BuildLayer.tsx): it hands over the scene and subscribes to the store;
 * the group is added to that scene when a drag first shows and hidden when none does.
 */
import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { Color, DoubleSide, Euler, Group, InstancedMesh, Matrix4, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, Quaternion, Vector3, type Scene } from 'three';
import { CONFIG, footprintOf, groundHeight, type PieceKind } from '@elsewhere/shared';
import { DRAG_MAX } from './dragPlan.js';
import { GHOST_BAD, GHOST_OK } from './materials.js';
import { templateFor } from './meshes.js';
import { useBuildStore, type BuildUiState, type DragCellView } from './store.js';

const material = new MeshStandardMaterial({ color: '#ffffff', transparent: true, opacity: 0.55, roughness: 0.6, depthWrite: false, emissive: new Color('#1e3a24'), emissiveIntensity: 0.35 });
const quadMaterial = new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.32, depthWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 });
const quadGeo = (() => {
  const g = new PlaneGeometry(1, 1);
  g.rotateX(-Math.PI / 2);
  return g;
})();

let group: Group | null = null;
/** Instanced template meshes per piece (kind | variant | upper): a room drag shows walls, its doorway and floors at once. */
const templates = new Map<string, InstancedMesh[]>();
let quads: InstancedMesh | null = null;
const stats = { cells: 0, meshes: 0, rebuilds: 0, visible: false };

const _m = new Matrix4();
const _p = new Vector3();
const _q = new Quaternion();
const _s = new Vector3();
const _e = new Euler();

/** The canvas's scene, handed over by the mounted <DragGhosts />. */
let sceneRef: Scene | null = null;
function sceneOf(): Scene | null {
  return sceneRef;
}

/** Cells still to show: everything not built (or removed / dropped) yet. */
function shown(cells: readonly DragCellView[]): DragCellView[] {
  return cells.filter((c) => c.state !== 'placed' && c.state !== 'removed' && c.state !== 'dropped');
}

function ensureGroup(scene: Scene): Group {
  if (!group) {
    group = new Group();
    group.name = 'build-drag-ghosts';
  }
  if (group.parent !== scene) scene.add(group);
  if (!quads) {
    quads = new InstancedMesh(quadGeo, quadMaterial, DRAG_MAX);
    quads.renderOrder = 6;
    quads.frustumCulled = false;
    quads.name = 'build-drag-footprints';
    group.add(quads);
  }
  return group;
}

/** The instanced meshes of one piece's template (made once per kind / variant / upper and kept). */
function templateMeshes(g: Group, kind: PieceKind, variant: string, upper: boolean): InstancedMesh[] {
  const key = `${kind}|${variant}|${upper ? 'u' : ''}`;
  let list = templates.get(key);
  if (!list) {
    list = [];
    for (const [bucket, geo] of templateFor(kind, variant, upper)) {
      if (bucket === 'glow') continue;
      const m = new InstancedMesh(geo, material, DRAG_MAX);
      m.renderOrder = 7;
      m.frustumCulled = false;
      m.name = `build-drag-ghost-${bucket}`;
      list.push(m);
    }
    templates.set(key, list);
    stats.rebuilds++;
  }
  for (const m of list) if (m.parent !== g) g.add(m);
  return list;
}

function update(s: BuildUiState): void {
  const view = s.mode === 'place' ? s.drag : null;
  const cells = view ? shown(view.cells).slice(0, DRAG_MAX) : [];
  stats.cells = cells.length;
  if (!view || !cells.length) {
    if (group) group.visible = false;
    stats.visible = false;
    return;
  }
  const scene = sceneOf();
  if (!scene) return;
  const g = ensureGroup(scene);
  g.visible = true;
  stats.visible = true;
  material.depthTest = cells.every((c) => c.level === 0);
  // Cells by piece (a plain drag has one; a room drag walls, its doorway and floors).
  const byPiece = new Map<string, { kind: PieceKind; variant: string; cells: DragCellView[] }>();
  for (const c of cells) {
    const kind = c.kind ?? view.kind;
    const variant = c.variant ?? view.variant;
    const key = `${kind}|${variant}`;
    let e = byPiece.get(key);
    if (!e) byPiece.set(key, (e = { kind, variant, cells: [] }));
    e.cells.push(c);
  }
  const used = new Set<InstancedMesh>([quads!]);
  for (const e of byPiece.values()) {
    const upper = e.kind === 'floor' && e.cells.some((c) => c.level > 0);
    const meshes = templateMeshes(g, e.kind, e.variant, upper);
    e.cells.forEach((c, i) => {
      const y = Number.isFinite(c.y) ? c.y : groundHeight(c.x, c.z) + c.level * CONFIG.building.storeyHeight;
      _m.compose(_p.set(c.x, y + 0.01, c.z), _q.setFromEuler(_e.set(0, c.rot * (Math.PI / 2), 0)), _s.set(1, 1, 1));
      const col = c.ok && c.state !== 'refused' ? GHOST_OK : GHOST_BAD;
      for (const m of meshes) {
        m.setMatrixAt(i, _m);
        m.setColorAt(i, col);
      }
    });
    for (const m of meshes) {
      m.count = e.cells.length;
      used.add(m);
    }
  }
  cells.forEach((c, i) => {
    const y = Number.isFinite(c.y) ? c.y : groundHeight(c.x, c.z) + c.level * CONFIG.building.storeyHeight;
    const col = c.ok && c.state !== 'refused' ? GHOST_OK : GHOST_BAD;
    const f = footprintOf({ kind: c.kind ?? view.kind, x: c.x, z: c.z, rot: c.rot });
    _m.compose(_p.set((f.minX + f.maxX) / 2, (c.level > 0 ? y : groundHeight(c.x, c.z)) + 0.05, (f.minZ + f.maxZ) / 2), _q.identity(), _s.set(f.maxX - f.minX + 0.1, 1, f.maxZ - f.minZ + 0.1));
    quads!.setMatrixAt(i, _m);
    quads!.setColorAt(i, col);
  });
  quads!.count = cells.length;
  // Templates not in this drag stay out of the scene (kept for the next drag that needs them).
  for (const list of templates.values()) for (const m of list) if (!used.has(m) && m.parent) m.parent.remove(m);
  for (const m of used) {
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
  }
  stats.meshes = used.size;
}

/** For the debug snapshot: cells drawn, draw calls (meshes), template rebuilds. */
export function dragGhostStats(): { cells: number; meshes: number; rebuilds: number; visible: boolean } {
  return { ...stats };
}

function installDragGhosts(scene: Scene): () => void {
  sceneRef = scene;
  update(useBuildStore.getState());
  const unsub = useBuildStore.subscribe((s, prev) => {
    if (s.drag !== prev.drag || s.mode !== prev.mode) update(s);
  });
  return () => {
    unsub();
    if (group) {
      group.parent?.remove(group);
      group.visible = false;
    }
    if (sceneRef === scene) sceneRef = null;
  };
}

/** Mounted inside the canvas (BuildLayer): the drag ghosts live in this scene while it is mounted. */
export function DragGhosts(): null {
  const scene = useThree((s) => s.scene);
  useEffect(() => installDragGhosts(scene), [scene]);
  return null;
}
