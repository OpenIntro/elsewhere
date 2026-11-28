import { validatePlacement, PieceIndex, WORLD_BOUNDS, clearableNature, type PieceLike } from '@elsewhere/shared';
const C = new Set(clearableNature().keys());
let found = 0;
for (let x = Math.ceil(WORLD_BOUNDS.minX) + 4; x < WORLD_BOUNDS.maxX - 4 && found < 3; x += 2) for (let z = Math.ceil(WORLD_BOUNDS.minZ) + 4; z < WORLD_BOUNDS.maxZ - 4 && found < 3; z += 2)
  for (const [dx, dz] of [[2, 0], [0, 2], [-2, 0], [0, -2]] as const) {
    const ix = new PieceIndex();
    const a = validatePlacement({ kind: 'floor', variant: 'planks', x, z, rot: 0, level: 0 }, { index: ix, builderId: 'me', builderPos: null, players: [], cleared: C });
    if (!a.ok) continue;
    ix.add({ id: 'a', kind: 'floor', x, z, rot: 0, level: 0, y: a.y, ownerId: 'me' } as PieceLike);
    const b = validatePlacement({ kind: 'floor', variant: 'planks', x: x + dx, z: z + dz, rot: 0, level: 0 }, { index: ix, builderId: 'me', builderPos: null, players: [], cleared: C });
    if (!b.ok && b.reason === 'ground_high') { console.log(x, z, dx, dz); found++; break; }
  }
