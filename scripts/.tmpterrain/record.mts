import { writeFileSync, mkdirSync } from 'node:fs';
import { PIECES, PieceIndex, validatePlacement, clearableNature, buildableAt, terrainHeight, WORLD_BOUNDS, type PieceLike } from '@elsewhere/shared';
const C = new Set(clearableNature().keys());
const rise = (x0: number, z0: number, x1: number, z1: number) => { let lo = Infinity, hi = -Infinity; for (let x = x0; x <= x1 + 1e-9; x += 0.25) for (let z = z0; z <= z1 + 1e-9; z += 0.25) { const h = terrainHeight(x, z); lo = Math.min(lo, h); hi = Math.max(hi, h); } return hi - lo; };
type Req = { kind: string; variant: string; x: number; z: number; rot: number; level: number };
const out: { site: string; req: Req; res: unknown }[] = [];
const v = (k: string) => PIECES[k as 'wall'].variants[0]!.id;
let sites = 0;
// 1) Whole huts (floors, walls, a doorway, a window) on FLAT ground: the 6x6 window around the hut rises <= 0.05 m.
for (let cx = Math.ceil(WORLD_BOUNDS.minX) + 4; cx < WORLD_BOUNDS.maxX - 4 && sites < 8; cx += 3) for (let cz = Math.ceil(WORLD_BOUNDS.minZ) + 4; cz < WORLD_BOUNDS.maxZ - 4 && sites < 8; cz += 3) {
  const hr = rise(cx - 2.2, cz - 2.2, cx + 2.2, cz + 2.2); if (hr > 0.12) continue;
  let ok = true; for (let x = cx - 2.2; x <= cx + 2.2; x += 0.55) for (let z = cz - 2.2; z <= cz + 2.2; z += 0.55) if (buildableAt({ x, z }).code !== 'ok') ok = false;
  if (!ok) continue;
  sites++;
  const ix = new PieceIndex(); let n = 0;
  const plan: Req[] = [];
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) plan.push({ kind: 'floor', variant: v('floor'), x: cx + x, z: cz + z, rot: 0, level: 0 });
  for (const x of [-1, 1]) { plan.push({ kind: 'wall', variant: v('wall'), x: cx + x, z: cz - 2, rot: 0, level: 0 }); plan.push({ kind: x < 0 ? 'doorway' : 'wall_window', variant: v('wall'), x: cx + x, z: cz + 2, rot: 0, level: 0 }); }
  for (const z of [-1, 1]) { plan.push({ kind: 'wall', variant: v('wall'), x: cx - 2, z: cz + z, rot: 1, level: 0 }); plan.push({ kind: 'wall', variant: v('wall'), x: cx + 2, z: cz + z, rot: 1, level: 0 }); }
  plan.push({ kind: 'table', variant: v('table'), x: cx, z: cz, rot: 0, level: 0 });
  plan.push({ kind: 'fence', variant: v('fence'), x: cx + 3, z: cz + 3.5, rot: 0, level: 0 });
  for (const r of plan) {
    const res = validatePlacement(r, { index: ix, builderId: 'me', builderPos: null, players: [], cleared: C });
    out.push({ site: `flat hut ${cx},${cz} rise ${hr.toFixed(3)}`, req: r, res });
    if (res.ok) ix.add({ id: 'p' + n++, kind: res.kind, x: res.x, z: res.z, rot: res.rot, level: res.level, y: res.y, ownerId: 'me' } as PieceLike);
  }
}
// 2) Lone non-foundation pieces (furniture, fences, lamps) on any open ground: the old rule must still decide them.
let k = 0;
for (let x = Math.ceil(WORLD_BOUNDS.minX); x < WORLD_BOUNDS.maxX && k < 120; x += 3) for (let z = Math.ceil(WORLD_BOUNDS.minZ); z < WORLD_BOUNDS.maxZ && k < 120; z += 7) {
  if (buildableAt({ x, z }).code !== 'ok') continue;
  const kind = ['bench', 'lamp', 'crate', 'fence', 'planter', 'barrel'][k % 6]!;
  const r = { kind, variant: v(kind), x, z, rot: k % 4, level: 0 };
  out.push({ site: 'lone', req: r, res: validatePlacement(r, { index: new PieceIndex(), builderId: 'me', builderPos: null, players: [], cleared: C }) });
  k++;
}
mkdirSync('shared/test/fixtures', { recursive: true });
writeFileSync('shared/test/fixtures/placements-before-props.json', JSON.stringify({ note: 'validatePlacement answers recorded before building on slopes (props) — flat huts and lone non-foundation pieces; must stay identical', sites, out }, null, 1));
console.log('sites', sites, 'records', out.length, 'ok', out.filter((o) => (o.res as { ok: boolean }).ok).length, 'too_steep', out.filter((o) => (o.res as { reason?: string }).reason === 'too_steep').length);
