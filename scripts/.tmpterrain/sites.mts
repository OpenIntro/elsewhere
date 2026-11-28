import { buildableAt, groundRange, clearableNature, staticObstacleAt, isWalkable, CONFIG, TREES, treeKeptFor, natureItem, validatePlacement, PieceIndex, PIECES, natureBlocking, type PieceLike } from '@elsewhere/shared';
const C = new Set<string>();
const spawn = { x: -4.5, z: -0.6 };
const trees = [...clearableNature().values()].filter((n) => n.kind === 'tree').map((n) => ({ n, d: Math.hypot(n.position.x - spawn.x, n.position.z - spawn.z) })).sort((a, b) => a.d - b.d).slice(0, 6);
console.log('near clearable trees', trees.map((t) => `${t.n.id}@${t.n.position.x.toFixed(1)},${t.n.position.z.toFixed(1)} d${t.d.toFixed(0)}`).join(' | '));
const keptNear = TREES.map((t) => natureItem(t.id)!).filter((n) => !clearableNature().has(n.id)).map((n) => ({ n, d: Math.hypot(n.position.x - spawn.x, n.position.z - spawn.z), why: treeKeptFor(n) })).sort((a, b) => a.d - b.d).slice(0, 4);
console.log('near kept trees', keptNear.map((t) => `${t.n.id} d${t.d.toFixed(0)} ${t.why}`).join(' | '));
const huts: string[] = [];
for (let cx = -30; cx <= 30; cx += 1) for (let cz = -30; cz <= 30; cz += 1) {
  const fp = { minX: cx - 1.2, maxX: cx + 1.2, minZ: cz - 1.2, maxZ: cz + 1.2 };
  let ok = true; for (let x = fp.minX - 0.5; x <= fp.maxX + 0.5; x += 0.4) for (let z = fp.minZ - 0.5; z <= fp.maxZ + 2.5; z += 0.4) if (buildableAt({ x, z }).code !== 'ok') ok = false;
  if (!ok) continue;
  const g = groundRange(fp); const rise = g.max - g.min; if (rise < 0.5 || rise > 1.1) continue;
  if (staticObstacleAt({ minX: fp.minX, maxX: fp.maxX, minZ: fp.minZ, maxZ: fp.maxZ + 2 }) || natureBlocking(fp, C)) continue;
  // the hut: floor + 3 walls + doorway (south)
  const ix = new PieceIndex(); let n = 0; let all = true; const ys: number[] = [];
  for (const q of [{ kind: 'floor', x: cx, z: cz, rot: 0 }, { kind: 'wall', x: cx, z: cz - 1, rot: 0 }, { kind: 'doorway', x: cx, z: cz + 1, rot: 0 }, { kind: 'wall', x: cx - 1, z: cz, rot: 1 }, { kind: 'wall', x: cx + 1, z: cz, rot: 1 }]) {
    const r = validatePlacement({ ...q, variant: PIECES[q.kind as 'wall'].variants[0]!.id, level: 0 }, { index: ix, builderId: 'me', builderPos: null, players: [], cleared: C });
    if (!r.ok) { all = false; break; } ys.push(r.y); ix.add({ id: 'p' + n++, kind: r.kind, x: r.x, z: r.z, rot: r.rot, level: 0, y: r.y, ownerId: 'me' } as PieceLike);
  }
  if (!all || !isWalkable({ x: cx, z: cz + 2.6 }, CONFIG.movement.playerRadius)) continue;
  huts.push(`${cx},${cz} rise ${rise.toFixed(2)} level ${ys[0]} prop ${(ys[0]! - g.min).toFixed(2)} d ${Math.hypot(cx - spawn.x, cz - spawn.z).toFixed(0)}`);
}
huts.sort((a, b) => Number(a.split(' d ')[1]) - Number(b.split(' d ')[1]));
console.log('hut sites', huts.length, '\n' + huts.slice(0, 8).join('\n'));
// a too-steep spot near spawn for a floor
const steep: string[] = [];
for (let x = -30; x <= 30; x += 1) for (let z = -30; z <= 30; z += 1) { if (buildableAt({ x, z }).code !== 'ok') continue; const r = validatePlacement({ kind: 'floor', variant: 'planks', x, z, rot: 0, level: 0 }, { index: new PieceIndex(), builderId: 'me', builderPos: null, players: [], cleared: C }); if (!r.ok && r.reason === 'too_steep') steep.push(`${x},${z} ${r.label} d ${Math.hypot(x - spawn.x, z - spawn.z).toFixed(0)}`); }
steep.sort((a, b) => Number(a.split(' d ')[1]) - Number(b.split(' d ')[1]));
console.log('steep', steep.slice(0, 5).join(' | '));
