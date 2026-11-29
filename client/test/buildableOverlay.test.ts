/**
 * "Show where I can build" (client/src/build/BuildableOverlay.tsx): the overlay's cell classes are the
 * shared predicates (`buildableAt`, the 2 x 2 m reference footprint's relief from `groundRange` against
 * the foundation limit, `natureBlocking` with the cleared set) at fixed points, the bulk disc rebuild
 * gives exactly those answers cell by cell, and one cold rebuild of the full disc stays under 25 ms.
 */
import { describe, expect, it } from 'vitest';
import { CONFIG, INTERACTABLES, LOCATIONS, PATHS, PROTECTED_ZONES, buildableAt, clearableNature, groundRange, natureBlocking, natureItem, type Rect, type Vec2 } from '@elsewhere/shared';
import { OVERLAY_CELL, OVERLAY_CLASSES, cellCentre, classifyCell, computeOverlay, useBuildOverlay, type OverlayCache, type OverlayClass } from '../src/build/BuildableOverlay.js';

const RANGE = CONFIG.building.range;
const MAX_PROP = CONFIG.building.prop.maxProp;

/** The overlay class straight from the shared predicates, written out independently of the module. */
function expected(p: Vec2, cleared?: ReadonlySet<string>): OverlayClass {
  const c = cellCentre(p);
  if (buildableAt(c).code !== 'ok') return 'protected';
  const g = groundRange({ minX: c.x - 1, maxX: c.x + 1, minZ: c.z - 1, maxZ: c.z + 1 });
  if (g.max - g.min > MAX_PROP + 1e-6) return 'steep';
  const h = OVERLAY_CELL / 2;
  const cell: Rect = { minX: c.x - h, maxX: c.x + h, minZ: c.z - h, maxZ: c.z + h };
  return natureBlocking(cell, cleared) ? 'clear' : 'buildable';
}
function relief(p: Vec2): number {
  const c = cellCentre(p);
  const g = groundRange({ minX: c.x - 1, maxX: c.x + 1, minZ: c.z - 1, maxZ: c.z + 1 });
  return g.max - g.min;
}

/** A point on a path (its centre line, away from the square): protected by the path. */
function pathPoint(): Vec2 {
  for (const p of PATHS)
    for (let k = 0; k + 1 < p.points.length; k++) {
      const a = p.points[k]!;
      const b = p.points[k + 1]!;
      const m = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
      const r = buildableAt(m);
      if (r.code === 'protected' && /path|lane|trail|way|road/i.test(r.label ?? '')) return m;
    }
  throw new Error('no path point');
}
/** Just outside the bench margin's reach but inside it: 1.4 m east of the garden bench. */
function nearBench(): Vec2 {
  const b = INTERACTABLES.find((i) => i.id === 'bench_garden')!;
  return { x: b.position.x + 1.4, z: b.position.z };
}
function doorApron(): Vec2 {
  return PROTECTED_ZONES.find((z) => z.kind === 'door_apron' && z.buildingId === 'cafe')!.center;
}
/** A clearable bush whose cell is otherwise buildable (centre ok, gentle ground). */
function bush(): { id: string; at: Vec2 } {
  for (const n of clearableNature().values()) {
    if (n.kind !== 'bush') continue;
    const c = cellCentre(n.position);
    if (buildableAt(c).code === 'ok' && relief(c) < 1) return { id: n.id, at: n.position };
  }
  throw new Error('no bush');
}
function tree(): { id: string; at: Vec2 } {
  for (const n of clearableNature().values()) {
    if (n.kind !== 'tree') continue;
    const c = cellCentre(n.position);
    if (buildableAt(c).code === 'ok' && relief(c) < 1) return { id: n.id, at: n.position };
  }
  throw new Error('no tree');
}
/** Open land whose 2 x 2 m relief is 1.9 m or more (buildableAt says ok: only the slope refuses it). */
function steep(): Vec2 {
  for (let x = -80; x < 80; x += 0.5)
    for (let z = -80; z < 80; z += 0.5) {
      const c = { x: x + 0.25, z: z + 0.25 };
      if (buildableAt(c).code !== 'ok') continue;
      const r = relief(c);
      if (r >= 1.9 && r < 2.4) return c;
    }
  throw new Error('no 1.9 m slope');
}
/** Open meadow: buildable, gentle, no plant within 3 m. */
function meadow(): Vec2 {
  const plants = [...clearableNature().values()];
  for (let x = -60; x < 60; x += 2)
    for (let z = -60; z < 60; z += 2) {
      const c = { x: x + 0.25, z: z + 0.25 };
      if (buildableAt(c).code !== 'ok' || relief(c) > 0.3) continue;
      if (plants.some((q) => Math.hypot(q.position.x - c.x, q.position.z - c.z) < 3)) continue;
      return c;
    }
  throw new Error('no meadow');
}

describe('buildable overlay: cell classes', () => {
  const square = LOCATIONS.find((l) => l.id === 'town_square')!.center;
  const b = bush();
  const t = tree();
  const points: { name: string; at: Vec2; cleared?: ReadonlySet<string>; want: OverlayClass }[] = [
    { name: 'a path', at: pathPoint(), want: 'protected' },
    { name: 'the Town Square', at: square, want: 'protected' },
    { name: 'near a bench', at: nearBench(), want: 'protected' },
    { name: 'a door apron', at: doorApron(), want: 'protected' },
    { name: 'a bush', at: b.at, want: 'clear' },
    { name: 'a tree (standing)', at: t.at, want: 'clear' },
    { name: 'a cleared tree', at: t.at, cleared: new Set([t.id]), want: 'buildable' },
    { name: 'a 1.9 m relief slope', at: steep(), want: 'steep' },
    { name: 'open meadow', at: meadow(), want: 'buildable' },
  ];

  for (const p of points)
    it(`${p.name} → ${p.want}`, () => {
      const got = classifyCell(p.at, p.cleared);
      expect(got).toBe(p.want);
      // …and that is what the shared predicates say there.
      expect(got).toBe(expected(p.at, p.cleared));
    });

  it('the slope point is refused by the slope alone (buildableAt ok, relief ≥ 1.9 m > maxProp)', () => {
    const s = steep();
    expect(buildableAt(cellCentre(s)).code).toBe('ok');
    expect(relief(s)).toBeGreaterThanOrEqual(1.9);
    expect(relief(s)).toBeGreaterThan(MAX_PROP);
    // Its own class (contour lines), never mixed up with protected land: the disc around it has both,
    // and every steep cell is land buildableAt allows.
    const r = computeOverlay(s, RANGE, undefined, undefined, null);
    expect(r.counts.steep).toBeGreaterThan(0);
    for (let k = 0; k < r.count; k++) if (OVERLAY_CLASSES[r.cls[k]!] === 'steep') expect(buildableAt({ x: r.xz[k * 2]!, z: r.xz[k * 2 + 1]! }).code).toBe('ok');
  });

  it('the bush point is clearable land: the shared clearable map has it and natureBlocking names it', () => {
    expect(natureItem(b.id)?.kind).toBe('bush');
    expect(clearableNature().has(b.id)).toBe(true);
  });

  it('the bulk disc rebuild equals the shared predicates cell by cell (meadow, bush patch, slope, town edge)', () => {
    const centres: { at: Vec2; cleared?: ReadonlySet<string> }[] = [{ at: meadow() }, { at: b.at }, { at: t.at, cleared: new Set([t.id]) }, { at: steep() }, { at: doorApron() }, { at: nearBench() }];
    const cache: OverlayCache = { terrain: new Map(), land: new Map() };
    // Cold (no cache), filling a cache, then from that cache (moved 1.2 m: part cached, part new).
    const runs = centres.flatMap((c) => [
      { ...c, r: computeOverlay(c.at, RANGE, c.cleared, undefined, null) },
      { ...c, r: computeOverlay(c.at, RANGE, c.cleared, undefined, cache) },
      { ...c, at: { x: c.at.x + 1.2, z: c.at.z - 0.7 }, r: computeOverlay({ x: c.at.x + 1.2, z: c.at.z - 0.7 }, RANGE, c.cleared, undefined, cache) },
    ]);
    // The reference answer per cell (memoized: the runs overlap; groundRange samples 81 heights per cell).
    const memo = new Map<string, OverlayClass>();
    const expectedAt = (p: Vec2, cleared?: ReadonlySet<string>): OverlayClass => {
      const key = `${p.x},${p.z},${cleared ? [...cleared].join('+') : ''}`;
      let v = memo.get(key);
      if (!v) memo.set(key, (v = expected(p, cleared)));
      return v;
    };
    for (const { at, cleared, r } of runs) {
      expect(r.count).toBeGreaterThan(900);
      const seen: Record<OverlayClass, number> = { buildable: 0, clear: 0, protected: 0, steep: 0 };
      for (let k = 0; k < r.count; k++) {
        const p = { x: r.xz[k * 2]!, z: r.xz[k * 2 + 1]! };
        const got = OVERLAY_CLASSES[r.cls[k]!]!;
        if (got !== expectedAt(p, cleared)) throw new Error(`cell ${p.x},${p.z}: overlay ${got}, predicates ${expectedAt(p, cleared)}`);
        seen[got]++;
        // The disc: every cell centre lies within build range of the player.
        expect(Math.hypot(p.x - at.x, p.z - at.z)).toBeLessThanOrEqual(RANGE + 1e-9);
      }
      expect(seen).toEqual(r.counts);
    }
  }, 60_000);

  it('cells under existing pieces are left out (pieces show as they are)', () => {
    const at = meadow();
    const all = computeOverlay(at, RANGE);
    const box: Rect = { minX: at.x - 1, maxX: at.x + 1, minZ: at.z - 1, maxZ: at.z + 1 };
    const cut = computeOverlay(at, RANGE, undefined, (r) => r.minX < box.maxX && box.minX < r.maxX && r.minZ < box.maxZ && box.minZ < r.maxZ);
    expect(cut.covered).toBe(25); // a 2 x 2 m piece centred on a cell centre touches 5 x 5 cells
    expect(cut.count).toBe(all.count - 25);
  });

  it('one cold rebuild of the full disc takes under 25 ms in Node', () => {
    const at = meadow();
    computeOverlay(at, RANGE, undefined, undefined, null); // warm up the JIT and the shared zone tables
    const runs: number[] = [];
    for (let k = 0; k < 9; k++) {
      const c = { x: at.x + ((k % 5) - 2) * 3, z: at.z + (k % 2) * 3 + Math.floor(k / 5) * 1.5 };
      const t0 = performance.now();
      const r = computeOverlay(c, RANGE, undefined, undefined, null);
      runs.push(performance.now() - t0);
      expect(r.count).toBeGreaterThan(900);
    }
    const cold = Math.min(...runs);
    const median = [...runs].sort((a, b) => a - b)[4]!;
    // The usual rebuild: walked a little more than 1 m from a disc already shown (best of five, each
    // from its own fresh cache, so every run really is a step rebuild).
    const steps: number[] = [];
    for (let k = 0; k < 5; k++) {
      const cache: OverlayCache = { terrain: new Map(), land: new Map() };
      const c = { x: at.x + (k - 2) * 2, z: at.z };
      computeOverlay(c, RANGE, undefined, undefined, cache);
      const t0 = performance.now();
      computeOverlay({ x: c.x + 1.2, z: c.z }, RANGE, undefined, undefined, cache);
      steps.push(performance.now() - t0);
    }
    const warm = Math.min(...steps);
    console.log(`[buildableOverlay] full-disc rebuild (${RANGE} m, ${OVERLAY_CELL} m cells, ~1000 cells): cold ${runs.map((v) => v.toFixed(1)).join(' / ')} ms (best ${cold.toFixed(1)}, median ${median.toFixed(1)}), after a 1.2 m step ${steps.map((v) => v.toFixed(2)).join(' / ')} ms (best ${warm.toFixed(2)})`);
    // Best of nine cold rebuilds and best of five step rebuilds: the machine may be shared with other
    // runs (a parallel vitest pool), and a single busy slice must not fail it; a genuinely slow
    // rebuild is slow in every run and still fails. The step rebuild is far cheaper.
    expect(cold).toBeLessThan(25);
    expect(warm).toBeLessThan(25);
  });
});

describe('buildable overlay: toggle', () => {
  it('is on by default and switches off and on (storage failures ignored in Node)', () => {
    expect(useBuildOverlay.getState().on).toBe(true);
    useBuildOverlay.getState().setOn(false);
    expect(useBuildOverlay.getState().on).toBe(false);
    useBuildOverlay.getState().setOn(true);
    expect(useBuildOverlay.getState().on).toBe(true);
  });
});
