import { groundRange, footprintOf, validatePlacement, PieceIndex, PIECES, buildableAt, WORLD_BOUNDS } from '@elsewhere/shared';
let n = 0;
for (let x = Math.ceil(WORLD_BOUNDS.minX) + 2; x < WORLD_BOUNDS.maxX && n < 3; x += 1) for (let z = Math.ceil(WORLD_BOUNDS.minZ) + 2; z < WORLD_BOUNDS.maxZ && n < 3; z += 1) {
  if (buildableAt({ x, z }).code !== 'ok') continue;
  const r = validatePlacement({ kind: 'bench', variant: PIECES.bench.variants[0]!.id, x, z, rot: 0, level: 0 }, { index: new PieceIndex(), builderId: 'm', builderPos: null, players: [] });
  if (!r.ok && r.reason === 'too_steep') { const f = validatePlacement({ kind: 'floor', variant: 'planks', x, z, rot: 0, level: 0 }, { index: new PieceIndex(), builderId: 'm', builderPos: null, players: [] }); console.log(x, z, 'bench too_steep; floor', JSON.stringify(f).slice(0, 80)); n++; }
}
