import { PIECES, PieceIndex, validatePlacement, clearableNature, buildableAt, terrainHeight, WORLD_BOUNDS, roofSpanAt, fitRoof, refusalText, foundationOf, type PieceLike } from '@elsewhere/shared';
const C = new Set(clearableNature().keys());
const rise = (x0: number, z0: number, x1: number, z1: number) => { let lo = Infinity, hi = -Infinity; for (let x = x0; x <= x1 + 1e-9; x += 0.25) for (let z = z0; z <= z1 + 1e-9; z += 0.25) { const h = terrainHeight(x, z); lo = Math.min(lo, h); hi = Math.max(hi, h); } return hi - lo; };
const v = (k: string) => PIECES[k as 'wall'].variants[0]!.id;
const sites: [number, number, number][] = [];
for (let cx = Math.ceil(WORLD_BOUNDS.minX) + 4; cx < WORLD_BOUNDS.maxX - 4; cx += 3) for (let cz = Math.ceil(WORLD_BOUNDS.minZ) + 4; cz < WORLD_BOUNDS.maxZ - 4; cz += 3) {
  let ok = true; for (let x = cx - 2.6; x <= cx + 2.6; x += 0.65) for (let z = cz - 2.6; z <= cz + 2.6; z += 0.65) if (buildableAt({ x, z }).code !== 'ok') ok = false;
  if (!ok) continue; const r = rise(cx - 2.2, cz - 2.2, cx + 2.2, cz + 2.2); if (r > 0.6 && r < 1.2) sites.push([cx, cz, r]);
}
console.log('sloped sites', sites.length, sites.slice(0, 6).map((s) => s.map((n) => n.toFixed?.(2) ?? n).join(',')).join(' | '));
for (const [cx, cz, r] of sites.slice(0, 6)) {
  for (const order of ['floors-first', 'walls-first', 'reverse']) {
    const ix = new PieceIndex(); let n = 0; const res: string[] = [];
    const floors = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z]) => ({ kind: 'floor', x: cx + x!, z: cz + z!, rot: 0 }));
    const walls = [
      ...[-1, 1].map((x) => ({ kind: 'wall', x: cx + x, z: cz - 2, rot: 0 })), ...[-1, 1].map((x) => ({ kind: x < 0 ? 'doorway' : 'wall_window', x: cx + x, z: cz + 2, rot: 0 })),
      ...[-1, 1].map((z) => ({ kind: 'wall', x: cx - 2, z: cz + z, rot: 1 })), ...[-1, 1].map((z) => ({ kind: 'wall', x: cx + 2, z: cz + z, rot: 1 })),
    ];
    let plan = order === 'floors-first' ? [...floors, ...walls] : order === 'walls-first' ? [...walls, ...floors] : [...floors, ...walls].reverse();
    for (const q of plan) {
      const o = validatePlacement({ ...q, variant: v(q.kind), level: 0 }, { index: ix, builderId: 'me', builderPos: null, players: [], cleared: C });
      if (!o.ok) { res.push(`${q.kind}@${q.x},${q.z}:${o.reason}`); continue; }
      ix.add({ id: 'p' + n++, kind: o.kind, x: o.x, z: o.z, rot: o.rot, level: 0, y: o.y, ownerId: 'me' } as PieceLike);
    }
    const ys = new Set([...ix.all()].map((p) => p.y));
    const props = [...ix.all()].map((p) => foundationOf(p).height);
    const span = roofSpanAt(ix, 'me', [{ x: cx, z: cz }]);
    const roof = span ? fitRoof(span, 0, 'gable', 1, v('house_roof'), { index: ix, builderId: 'me', builderPos: null, players: [], cleared: C }) : null;
    console.log(`${cx},${cz} rise ${r.toFixed(2)} ${order}: placed ${ix.size}/12, levels ${[...ys].join('/')}, max prop ${Math.max(...props).toFixed(2)}, roof ${roof ? (roof.ok ? 'OK y ' + roof.y : refusalText(roof.reason, roof.label)) : 'no span'}${res.length ? ' REFUSED ' + res.join(' ') : ''}`);
  }
}
