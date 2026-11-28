/**
 * Things by your home's door (cycle 04, Brief HD): every home's letterbox and
 * guest book where the shared `doorSpots` rule puts them (just inside the
 * doorway; outside the door when the room has no free pair). Procedural, two
 * instanced meshes (one draw call each, vertex-coloured, < 250 triangles per
 * object), rebuilt only when pieces or homes change. Render-only: they add no
 * colliders. Interaction goes through the "hl:" / "hb:" interactables (homes.ts).
 */
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import { BoxGeometry, BufferAttribute, Color, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { groundHeight, walkSurfaceAt } from '@elsewhere/shared';
import { homeDoors, homeDoorStats, useHomesStore } from './homes.js';
import { pieces } from './store.js';

const MAX = 512;

type Part = { w: number; h: number; d: number; x: number; y: number; z: number; color: string; tilt?: number };
function build(parts: Part[]): BufferGeometry {
  const geos = parts.map((p) => {
    const g = new BoxGeometry(p.w, p.h, p.d).toNonIndexed();
    const m = new Matrix4();
    if (p.tilt) m.makeRotationX(p.tilt);
    m.setPosition(p.x, p.y, p.z);
    g.applyMatrix4(m);
    const c = new Color(p.color);
    const n = (g.attributes.position as BufferAttribute).count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new BufferAttribute(col, 3));
    g.deleteAttribute('uv');
    return g;
  });
  return mergeGeometries(geos)!;
}
const tris = (g: BufferGeometry) => (g.attributes.position as BufferAttribute).count / 3;

/** A post with a little painted letterbox, a hinged lid and a raised flag. Front = local +Z. */
const LETTERBOX = build([
  { w: 0.09, h: 1.0, d: 0.09, x: 0, y: 0.5, z: 0, color: '#7d5a43' },
  { w: 0.36, h: 0.05, d: 0.26, x: 0, y: 1.0, z: 0, color: '#5c4233' },
  { w: 0.34, h: 0.24, d: 0.24, x: 0, y: 1.14, z: 0, color: '#b0634a' },
  { w: 0.37, h: 0.04, d: 0.27, x: 0, y: 1.28, z: 0, color: '#7e4636' },
  { w: 0.2, h: 0.025, d: 0.01, x: 0, y: 1.19, z: 0.122, color: '#2f2a26' },
  { w: 0.02, h: 0.2, d: 0.02, x: 0.19, y: 1.24, z: -0.05, color: '#5f5a52' },
  { w: 0.02, h: 0.07, d: 0.09, x: 0.19, y: 1.31, z: -0.0, color: '#d9b44a' },
]);
/** A small lectern with an open book. Front = local +Z. */
const BOOK = build([
  { w: 0.36, h: 0.04, d: 0.3, x: 0, y: 0.02, z: 0, color: '#5c4233' },
  { w: 0.08, h: 0.92, d: 0.08, x: 0, y: 0.48, z: 0, color: '#8a6648' },
  { w: 0.46, h: 0.04, d: 0.34, x: 0, y: 0.95, z: 0.02, color: '#b48a63', tilt: -0.35 },
  { w: 0.19, h: 0.03, d: 0.27, x: -0.1, y: 0.985, z: 0.03, color: '#f1e8d4', tilt: -0.35 },
  { w: 0.19, h: 0.03, d: 0.27, x: 0.1, y: 0.985, z: 0.03, color: '#ece2cb', tilt: -0.35 },
  { w: 0.42, h: 0.012, d: 0.29, x: 0, y: 0.97, z: 0.03, color: '#6f3b32', tilt: -0.35 },
  { w: 0.01, h: 0.01, d: 0.26, x: 0.04, y: 1.01, z: 0.03, color: '#3f6a8a', tilt: -0.35 },
]);
homeDoorStats.triangles = { letterbox: tris(LETTERBOX), book: tris(BOOK) };

const _m = new Matrix4();
const _q = new Quaternion();
const _p = new Vector3();
const _one = new Vector3(1, 1, 1);
const _up = new Vector3(0, 1, 0);

export function HomeDoor() {
  const { boxes, books } = useMemo(() => {
    const mat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0 });
    const boxes = new InstancedMesh(LETTERBOX, mat, MAX);
    const books = new InstancedMesh(BOOK, mat, MAX);
    for (const m of [boxes, books]) {
      m.count = 0;
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.name = m === boxes ? 'home-letterboxes' : 'home-books';
    }
    return { boxes, books };
  }, []);
  const seen = useRef('');

  useFrame(() => {
    const key = `${pieces.version}|${useHomesStore.getState().version}`;
    if (seen.current === key) return;
    seen.current = key;
    let n = 0;
    for (const d of homeDoors()) {
      if (n >= MAX) break;
      for (const [mesh, s] of [
        [boxes, d.spots.letterbox],
        [books, d.spots.book],
      ] as const) {
        const y = walkSurfaceAt(pieces.index, s) ?? groundHeight(s.x, s.z);
        _q.setFromAxisAngle(_up, s.yaw);
        _m.compose(_p.set(s.x, y, s.z), _q, _one);
        mesh.setMatrixAt(n, _m);
      }
      n++;
    }
    for (const m of [boxes, books]) {
      m.count = n;
      m.instanceMatrix.needsUpdate = true;
    }
    homeDoorStats.letterboxes = n;
    homeDoorStats.books = n;
  });

  return (
    <>
      <primitive object={boxes} />
      <primitive object={books} />
    </>
  );
}
