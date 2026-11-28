import { buildableAt, validatePlacement, PieceIndex, isWalkable, CONFIG, terrainHeight } from '@elsewhere/shared';
const E = (37 * Math.PI) / 180;
const dir = { x: Math.sin(Math.PI / 4), z: Math.cos(Math.PI / 4) }; // toward the camera (default yaw 45°)
const visible = (x: number, z: number) => {
  const y0 = terrainHeight(x, z);
  for (let t = 0.5; t < 40; t += 0.25) { const px = x + dir.x * t * Math.cos(E), pz = z + dir.z * t * Math.cos(E), py = y0 + t * Math.sin(E); if (terrainHeight(px, pz) > py - 0.05) return false; }
  return true;
};
const out: string[] = [];
for (let x = -60; x <= 60; x += 1) for (let z = -60; z <= 60; z += 1) {
  if (buildableAt({ x, z }).code !== 'ok') continue;
  const r = validatePlacement({ kind: 'floor', variant: 'planks', x, z, rot: 0, level: 0 }, { index: new PieceIndex(), builderId: 'me', builderPos: null, players: [] });
  if (r.ok || r.reason !== 'too_steep') continue;
  // all four corners and the centre visible; the 8 neighbour cells also too steep (a near miss still says the same)
  if (![[0, 0], [-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]].every(([dx, dz]) => visible(x + dx!, z + dz!))) continue;
  if (!isWalkable({ x: x + 1.5, z: z + 3.5 }, CONFIG.movement.playerRadius)) continue;
  out.push(`${x},${z} ${r.label} d ${Math.hypot(x + 12, z + 12).toFixed(0)}`);
}
out.sort((a, b) => Number(a.split(' d ')[1]) - Number(b.split(' d ')[1]));
console.log(out.length, out.slice(0, 8).join('\n'));
