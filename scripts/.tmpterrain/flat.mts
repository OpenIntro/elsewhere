import { buildableAt, terrainHeight, WORLD_BOUNDS } from '@elsewhere/shared';
const rise = (x0: number, z0: number, x1: number, z1: number) => { let lo = Infinity, hi = -Infinity; for (let x = x0; x <= x1 + 1e-9; x += 0.25) for (let z = z0; z <= z1 + 1e-9; z += 0.25) { const h = terrainHeight(x, z); lo = Math.min(lo, h); hi = Math.max(hi, h); } return hi - lo; };
const r: number[] = [];
for (let cx = Math.ceil(WORLD_BOUNDS.minX) + 4; cx < WORLD_BOUNDS.maxX - 4; cx += 3) for (let cz = Math.ceil(WORLD_BOUNDS.minZ) + 4; cz < WORLD_BOUNDS.maxZ - 4; cz += 3) {
  let ok = true; for (let x = cx - 2.2; x <= cx + 2.2; x += 0.55) for (let z = cz - 2.2; z <= cz + 2.2; z += 0.55) if (buildableAt({ x, z }).code !== 'ok') ok = false;
  if (ok) r.push(rise(cx - 2.2, cz - 2.2, cx + 2.2, cz + 2.2));
}
r.sort((a, b) => a - b); console.log('n', r.length, 'min', r[0]?.toFixed(3), 'p5', r[Math.floor(r.length * 0.05)]?.toFixed(3), 'p10', r[Math.floor(r.length * 0.1)]?.toFixed(3));
