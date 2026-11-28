import { TREES, natureItem, treeKeptFor, clearableNature, INTERACTABLES } from '@elsewhere/shared';
const c = clearableNature();
console.log('trees', TREES.length, 'clearable trees', [...c.values()].filter((n) => n.kind === 'tree').length);
for (const [x, z, label] of [[-18, 5.5, 'STAND'], [-20, 15, 'NW'], [-4.5, -0.6, 'spawn']] as const) {
  const near = TREES.map((t) => ({ t, d: Math.hypot(t.position.x - x, t.position.z - z) })).filter((o) => o.d < 9).sort((a, b) => a.d - b.d);
  console.log(label, near.map((o) => `${o.t.id}@${o.t.position.x.toFixed(1)},${o.t.position.z.toFixed(1)} d${o.d.toFixed(1)} ${c.has(o.t.id) ? 'CLEARABLE' : 'kept ' + treeKeptFor(natureItem(o.t.id)!)}`).join(' | '));
}
const owl = INTERACTABLES.find((i) => i.id === 'hidden_carved_owl')!;
const nearOwl = TREES.map((t) => ({ t, d: Math.hypot(t.position.x - owl.position.x, t.position.z - owl.position.z) })).sort((a, b) => a.d - b.d)[0]!;
console.log('owl', owl.name, 'nearest tree', nearOwl.t.id, nearOwl.d.toFixed(2), treeKeptFor(natureItem(nearOwl.t.id)!));
const kept = new Map<string, number>();
for (const t of TREES) { const k = treeKeptFor(natureItem(t.id)!); const key = k === null ? 'clearable' : k.startsWith('by ') ? 'by ' + (k.length > 30 ? k.slice(3, 30) : k.slice(3)) : k; kept.set(key, (kept.get(key) ?? 0) + 1); }
console.log([...kept.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, n]) => `${k}: ${n}`).join('\n'));
