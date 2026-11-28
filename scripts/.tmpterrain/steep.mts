import { buildableAt, validatePlacement, PieceIndex, isWalkable, CONFIG } from '@elsewhere/shared';
const out: string[] = [];
for (let x = -60; x <= 60; x += 1) for (let z = -60; z <= 60; z += 1) {
  if (buildableAt({ x, z }).code !== 'ok') continue;
  for (const kind of ['floor', 'wall']) {
    const r = validatePlacement({ kind, variant: kind === 'floor' ? 'planks' : 'cream', x, z, rot: 0, level: 0 }, { index: new PieceIndex(), builderId: 'me', builderPos: null, players: [] });
    if (!r.ok && (r.reason === 'too_steep' || r.reason === 'ground_high') && isWalkable({ x, z: z + 2.5 }, CONFIG.movement.playerRadius)) out.push(`${kind} ${x},${z} ${r.reason} ${r.label ?? ''} d ${Math.hypot(x + 12, z + 12).toFixed(0)}`);
  }
}
out.sort((a, b) => Number(a.split(' d ')[1]) - Number(b.split(' d ')[1]));
console.log(out.length, out.slice(0, 8).join('\n'));
