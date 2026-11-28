import { validatePlacement, PieceIndex, clearableNature, groundRange, footprintOf, type PieceLike } from '@elsewhere/shared';
const C = new Set(['tree_80']);
const H = { x: -12, z: -12 };
const ix = new PieceIndex(); let n = 0;
for (const q of [{ kind: 'floor', x: H.x, z: H.z, rot: 0 }, { kind: 'wall', x: H.x, z: H.z - 1, rot: 0 }, { kind: 'wall', x: H.x - 1, z: H.z, rot: 1 }, { kind: 'wall', x: H.x + 1, z: H.z, rot: 1 }, { kind: 'doorway', x: H.x, z: H.z + 1, rot: 0 }]) {
  const r = validatePlacement({ ...q, variant: q.kind === 'floor' ? 'planks' : 'cream', level: 0 }, { index: ix, builderId: 'me', builderPos: null, players: [], cleared: C });
  const g = groundRange(footprintOf(q as never));
  console.log(q.kind, q.x, q.z, JSON.stringify(r).slice(0, 110), 'ground', g.min.toFixed(2), g.max.toFixed(2));
  if (r.ok) ix.add({ id: 'p' + n++, kind: r.kind, x: r.x, z: r.z, rot: r.rot, level: 0, y: r.y, ownerId: 'me' } as PieceLike);
}
void clearableNature;
