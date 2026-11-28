/**
 * Stone foundations under ground-storey house pieces built on sloping ground
 * (shared `foundationOf` / `doorStairsOf`): a fieldstone plinth from below the
 * lowest ground under the piece up to its level, a lighter capstone course,
 * and stone steps down from a propped doorway on each side without a floor.
 * Also the ghost's plinth while placing, so the preview shows the propped
 * position. Two instanced meshes (plinths + steps) for all pieces; rebuilt
 * only when pieces change (heights cached per piece).
 */
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import { BoxGeometry, Color, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { FOUNDATION_KINDS, PIECES, doorStairsOf, footprintOf, foundationOf, groundRange, mulberry32, type PieceRecord } from '@elsewhere/shared';
import { pieces, useBuildStore } from './store.js';

const MAX = 4096;
/** Below this the walls' own fieldstone footing is enough. */
const MIN_PROP = 0.05;
const BURY = 0.25;
const unit = new BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const stone = new MeshStandardMaterial({ color: '#ffffff', roughness: 0.95, metalness: 0 });
const STONE = new Color('#a39a8c');
const CAP = new Color('#c4baa8');
const STEP = new Color('#b3aa9b');

/** Drawn now (debug snapshot / tests). */
export const foundationStats = { plinths: 0, steps: 0, ghost: false };

const _m = new Matrix4();
const _q = new Quaternion();
const _p = new Vector3();
const _s = new Vector3();
const _up = new Vector3(0, 1, 0);

/** Plinth box (world) for a piece: its footprint, a little wider than a wall, from bottom to top. */
function plinthBox(p: Pick<PieceRecord, 'kind' | 'x' | 'z' | 'rot'>): { cx: number; cz: number; sx: number; sz: number } {
  const f = footprintOf(p);
  const grow = PIECES[p.kind].structural || p.kind === 'half_wall' ? 0.06 : -0.02;
  return { cx: (f.minX + f.maxX) / 2, cz: (f.minZ + f.maxZ) / 2, sx: f.maxX - f.minX + grow * 2, sz: f.maxZ - f.minZ + grow * 2 };
}

export function BuildFoundations() {
  const { plinths, steps, ghost } = useMemo(() => {
    const plinths = new InstancedMesh(unit, stone, MAX);
    const steps = new InstancedMesh(unit, stone, MAX);
    for (const m of [plinths, steps]) {
      m.count = 0;
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
    }
    const ghost = new Mesh(unit, new MeshStandardMaterial({ color: '#8fd19e', transparent: true, opacity: 0.45, depthWrite: false }));
    ghost.visible = false;
    return { plinths, steps, ghost };
  }, []);
  const seen = useRef(-1);
  const cache = useRef(new Map<string, { y: number; bottom: number; height: number }>());

  useFrame(() => {
    // Ghost plinth: a ground-storey house piece whose preview stands above the ground.
    const st = useBuildStore.getState();
    const g = st.ghost;
    ghost.visible = false;
    if (st.mode === 'place' && g && g.level === 0 && FOUNDATION_KINDS.has(st.kind) && Number.isFinite(g.y)) {
      const probe = { kind: st.kind, x: g.x, z: g.z, rot: g.rot };
      const { min } = groundRange(footprintOf(probe));
      if (g.y - min > MIN_PROP) {
        const b = plinthBox(probe);
        ghost.position.set(b.cx, min - BURY, b.cz);
        ghost.scale.set(b.sx, g.y - min + BURY, b.sz);
        (ghost.material as MeshStandardMaterial).color.set(g.ok ? '#8fd19e' : '#e58a7a');
        ghost.visible = true;
      }
    }
    foundationStats.ghost = ghost.visible;
    if (seen.current === pieces.version) return;
    seen.current = pieces.version;
    const rnd = mulberry32(7);
    let n = 0;
    let k = 0;
    const live = new Set<string>();
    for (const p of pieces.index.all()) {
      if (p.level !== 0 || !FOUNDATION_KINDS.has(p.kind)) continue;
      live.add(p.id);
      let f = cache.current.get(p.id);
      if (!f || f.y !== p.y) {
        const o = foundationOf(p);
        f = { y: p.y, bottom: o.bottom, height: o.height };
        cache.current.set(p.id, f);
      }
      if (f.height > MIN_PROP && n < MAX - 1) {
        const b = plinthBox(p);
        const h = f.height + BURY;
        // Fieldstone body up to just under the level, then a lighter capstone course.
        const cap = Math.min(0.12, h * 0.25);
        _m.compose(_p.set(b.cx, f.bottom - BURY, b.cz), _q.identity(), _s.set(b.sx, h - cap, b.sz));
        plinths.setMatrixAt(n, _m);
        plinths.setColorAt(n++, STONE.clone().multiplyScalar(0.92 + rnd() * 0.12));
        _m.compose(_p.set(b.cx, p.y - cap, b.cz), _q.identity(), _s.set(b.sx + 0.04, cap, b.sz + 0.04));
        plinths.setMatrixAt(n, _m);
        plinths.setColorAt(n++, CAP);
      }
      if (p.kind === 'doorway') {
        for (const s of doorStairsOf(pieces.index, p)) {
          const yaw = Math.atan2(s.dir.x, s.dir.z);
          _q.setFromAxisAngle(_up, yaw);
          const run = s.length / s.treads;
          for (let i = 0; i < s.treads && k < MAX; i++) {
            const top = s.top - ((i + 1) * (s.top - s.foot)) / (s.treads + 1);
            const along = (i + 0.5) * run;
            const bottom = Math.min(s.foot, top) - BURY;
            _m.compose(_p.set(s.from.x + s.dir.x * along, bottom, s.from.z + s.dir.z * along), _q, _s.set(1.5, top - bottom, run + 0.01));
            steps.setMatrixAt(k, _m);
            steps.setColorAt(k++, STEP.clone().multiplyScalar(0.94 + rnd() * 0.1));
          }
        }
      }
    }
    for (const id of cache.current.keys()) if (!live.has(id)) cache.current.delete(id);
    plinths.count = n;
    steps.count = k;
    foundationStats.plinths = n / 2;
    foundationStats.steps = k;
    for (const m of [plinths, steps]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  });

  return (
    <>
      <primitive object={plinths} />
      <primitive object={steps} />
      <primitive object={ghost} />
    </>
  );
}
