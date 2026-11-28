import { buildableAt, terrainHeight, WORLD_BOUNDS } from '@elsewhere/shared';
const rise = (cx: number, cz: number, half: number) => { let lo = Infinity, hi = -Infinity; for (let x = cx - half; x <= cx + half + 1e-9; x += 0.5) for (let z = cz - half; z <= cz + half + 1e-9; z += 0.5) { const h = terrainHeight(x, z); lo = Math.min(lo, h); hi = Math.max(hi, h); } return hi - lo; };
const r2: number[] = [], r6: number[] = [];
for (let x = Math.ceil(WORLD_BOUNDS.minX); x < WORLD_BOUNDS.maxX; x += 2) for (let z = Math.ceil(WORLD_BOUNDS.minZ); z < WORLD_BOUNDS.maxZ; z += 2) {
  if (buildableAt({ x, z }).code !== 'ok') continue;
  r2.push(rise(x, z, 1)); r6.push(rise(x, z, 3));
}
const q = (a: number[], p: number) => [...a].sort((u, v) => u - v)[Math.floor(p * (a.length - 1))]!.toFixed(2);
console.log('buildable 2m cells', r2.length);
console.log('2m footprint rise: p50', q(r2, .5), 'p75', q(r2, .75), 'p90', q(r2, .9), 'p95', q(r2, .95), 'p99', q(r2, .99), 'refused by old 0.5 rule', (r2.filter((v) => v > 0.5).length / r2.length * 100).toFixed(1) + '%');
console.log('6m window rise: p50', q(r6, .5), 'p75', q(r6, .75), 'p90', q(r6, .9), 'p95', q(r6, .95), 'p99', q(r6, .99), '>1.2:', (r6.filter((v) => v > 1.2).length / r6.length * 100).toFixed(1) + '%', '>1.6:', (r6.filter((v) => v > 1.6).length / r6.length * 100).toFixed(1) + '%');
