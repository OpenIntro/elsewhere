import { validatePlacement, PieceIndex, clearableNature, groundRange, footprintOf, type PieceLike } from '@elsewhere/shared';
const C = new Set(clearableNature().keys());
const ix = new PieceIndex();
for (const x of [-22, -24]) { const r = validatePlacement({ kind: 'floor', variant: 'planks', x, z: -58, rot: 0, level: 0 }, { index: ix, builderId: 'me', builderPos: null, players: [], cleared: C }); const g = groundRange(footprintOf({ kind: 'floor', x, z: -58, rot: 0 })); console.log(x, JSON.stringify(r).slice(0, 120), 'ground', g.min.toFixed(2), g.max.toFixed(2)); if (r.ok) ix.add({ id: 'p' + x, kind: 'floor', x, z: -58, rot: 0, level: 0, y: r.y, ownerId: 'me' } as PieceLike); }
