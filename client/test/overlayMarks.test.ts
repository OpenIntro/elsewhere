/**
 * "Show where I can build", cycle 5 finishing pass (client/src/build/BuildableOverlay.tsx): only the
 * marker style and density change.
 *  - the cell classes are cycle 04's: fixed scenes and sample points frozen from the cycle 04 build.
 *    Only cells that were land in cycle 04 count: on the old island (isOnIsland, 0.5 m) and not sea.
 *    Cove Meadow (cycle 05 MD) turned old sea into land; testing "not sea" alone let meadow cells into
 *    the first-300 sample walk, which pushed later old-land points out of it and changed the hash
 *    although no old cell changed class. The old-island test keeps the frozen selection exact;
 *  - markers: cycle 04 drew a pattern in every cell (the 1 m grid on buildable land, a dot per protected
 *    cell, height contours on steep cells, the hatch on clear-first cells); now buildable land is a
 *    plain warm tint, protected land carries sparse dots on its edge only, too steep land one outline,
 *    clear-first keeps a (softer) hatch. For each fixed scene the marked cells are ≤ 40 % of before;
 *  - the marks follow the rules stated in the module (edge band, outline sides, global parity).
 */
import { describe, expect, it } from 'vitest';
import { CONFIG, buildableAt, isOnIsland } from '@elsewhere/shared';
import { MARK_DOT, OVERLAY_CELL, OVERLAY_CLASSES, classifyCell, computeOverlay, overlayMarkCount } from '../src/build/BuildableOverlay.js';

const RANGE = CONFIG.building.range;
/** Land as cycle 04 saw it: old-island heights are bit-identical (shared/test/meadow.test.ts), so this is exact. */
const land = (x: number, z: number) => {
  if (!isOnIsland(x, z, 0.5)) return false;
  const c = buildableAt({ x, z }).code;
  return c !== 'out_of_bounds' && c !== 'water';
};
function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** Frozen from the cycle 04 build (abb4731): full build-range disc, nothing cleared, no pieces. */
const SCENES = {
  pathEdge: { at: { x: 11, z: 2 }, count: 1020, land: 1020, counts: { buildable: 342, clear: 8, protected: 670, steep: 0 }, hash: '45c1ad5f' },
  slope: { at: { x: 0, z: -61 }, count: 1020, land: 1017, counts: { buildable: 434, clear: 34, protected: 427, steep: 125 }, hash: '43b8d452' },
  bushes: { at: { x: 38, z: -7 }, count: 1020, land: 1020, counts: { buildable: 903, clear: 108, protected: 0, steep: 9 }, hash: 'fba73514' },
  nearSpawn: { at: { x: -7, z: 11 }, count: 1020, land: 1020, counts: { buildable: 390, clear: 14, protected: 616, steep: 0 }, hash: 'f806d401' },
} as const;

/** 300 sample points (a fixed pseudo-random walk over the island, cycle 04 land cells only) and their cycle 04 class. */
const SAMPLE_HASH = '68630fc7';
/**
 * Cove Meadow (cycle 05 MD) added the Meadow Trail on old land. Its build margin legitimately makes one
 * sample cell, 0.3 m from the trail, protected; cycle 04 had it buildable. That point and its cycle 04
 * class; every other sample keeps its class (the reverted list hashes to cycle 04's SAMPLE_HASH).
 */
const MD_CHANGED: Record<string, { was: string; label: string }> = { '-52.39,20.63': { was: 'b', label: 'Meadow Trail' } };
const SAMPLE_HASH_CYCLE5 = '3cecf3a1';
/** Cycle 10 SD (R7): the Seed House garden's build margin makes one sample cell, 1.8 m from plot 6, protected. */
const SD_CHANGED: Record<string, { was: string; label: string }> = { '-41.60,35.20': { was: 'b', label: 'Garden plot 6' } };
const SAMPLE_HASH_CYCLE10 = 'bcd13fa3';
function samples(): string[] {
  const pts: string[] = [];
  for (let k = 0; k < 1200 && pts.length < 300; k++) {
    const x = -78 + ((k * 37.31) % 156);
    const z = -78 + ((k * 91.73) % 156);
    const cx = (Math.floor(x / OVERLAY_CELL) + 0.5) * OVERLAY_CELL;
    const cz = (Math.floor(z / OVERLAY_CELL) + 0.5) * OVERLAY_CELL;
    if (!land(cx, cz)) continue;
    pts.push(`${x.toFixed(2)},${z.toFixed(2)}:${classifyCell({ x, z })[0]}`);
  }
  return pts;
}

describe('overlay classes are cycle 04’s', () => {
  for (const [name, s] of Object.entries(SCENES))
    it(`${name}: the same class in every cell`, () => {
      const r = computeOverlay(s.at, RANGE, new Set(), undefined, null);
      expect(r.count).toBe(s.count);
      let str = '';
      let n = 0;
      for (let i = 0; i < r.count; i++)
        if (land(r.xz[i * 2]!, r.xz[i * 2 + 1]!)) {
          str += OVERLAY_CLASSES[r.cls[i]!]![0];
          n++;
        }
      expect(n).toBe(s.land);
      expect(fnv(str)).toBe(s.hash);
      if (n === r.count) expect(r.counts).toEqual(s.counts);
    });
  it('300 sample points: the same class at each (except the one cell by the new Meadow Trail)', () => {
    const pts = samples();
    expect(pts.length).toBe(300);
    expect(fnv(pts.join('|'))).toBe(SAMPLE_HASH_CYCLE10);
    let changed = 0;
    const reverted = pts.map((s) => {
      const [xz, cls] = s.split(':') as [string, string];
      const md = MD_CHANGED[xz] ?? SD_CHANGED[xz];
      if (!md) return s;
      changed++;
      const [x, z] = xz.split(',').map(Number) as [number, number];
      const cx = (Math.floor(x / OVERLAY_CELL) + 0.5) * OVERLAY_CELL;
      const cz = (Math.floor(z / OVERLAY_CELL) + 0.5) * OVERLAY_CELL;
      expect(cls).toBe('p');
      expect(buildableAt({ x: cx, z: cz }).label).toBe(md.label);
      return `${xz}:${md.was}`;
    });
    expect(changed).toBe(Object.keys(MD_CHANGED).length + Object.keys(SD_CHANGED).length);
    expect(fnv(reverted.join('|'))).toBe(SAMPLE_HASH);
  });
});

describe('overlay marks: quieter', () => {
  for (const [name, s] of Object.entries(SCENES))
    it(`${name}: marked cells ≤ 40 % of cycle 04 (which marked every cell)`, () => {
      const r = computeOverlay(s.at, RANGE, new Set(), undefined, null);
      const m = overlayMarkCount(r);
      const before = r.count; // cycle 04: grid / dot / contour / hatch in every drawn cell
      expect(m.total).toBe(m.hatch + m.dot + m.outline);
      expect(m.total / before, JSON.stringify(m)).toBeLessThanOrEqual(0.4);
      // every clear-first cell keeps its hatch; buildable cells carry no mark at all
      expect(m.hatch).toBe(r.counts.clear);
      if (r.counts.steep > 0) expect(m.outline).toBeGreaterThan(0);
      if (r.counts.protected > 0 && r.counts.protected < r.count) expect(m.dot).toBeGreaterThan(0);
    });

  it('marks follow the rules: dots only on the edge band of protected land (every other cell), outline sides only where steep land meets another class', () => {
    const r = computeOverlay(SCENES.slope.at, RANGE, new Set(), undefined, null);
    const s = OVERLAY_CELL;
    const key = (x: number, z: number) => `${Math.round(x / s - 0.5)},${Math.round(z / s - 0.5)}`;
    const cls = new Map<string, number>();
    for (let i = 0; i < r.count; i++) cls.set(key(r.xz[i * 2]!, r.xz[i * 2 + 1]!), r.cls[i]!);
    const P = OVERLAY_CLASSES.indexOf('protected');
    const S = OVERLAY_CLASSES.indexOf('steep');
    let dots = 0;
    let sides = 0;
    for (let i = 0; i < r.count; i++) {
      const x = r.xz[i * 2]!;
      const z = r.xz[i * 2 + 1]!;
      const gi = Math.round(x / s - 0.5);
      const gj = Math.round(z / s - 0.5);
      const c = r.cls[i]!;
      const m = r.mark[i]!;
      let edge8 = false;
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const n = cls.get(`${gi + di},${gj + dj}`);
          if ((di || dj) && n !== undefined && n !== c) edge8 = true;
        }
      const dot = (m & MARK_DOT) !== 0;
      expect(dot, `dot at ${x},${z}`).toBe(c === P && edge8 && (((gi + gj) % 2) + 2) % 2 === 0);
      if (dot) dots++;
      const want = c !== S ? 0 : [[-1, 0], [1, 0], [0, -1], [0, 1]].reduce((b, [di, dj], k) => {
        const n = cls.get(`${gi + di!},${gj + dj!}`);
        return n !== undefined && n !== S ? b | (1 << k) : b;
      }, 0);
      expect(m & 15, `sides at ${x},${z}`).toBe(want);
      if (want) sides++;
    }
    expect(dots).toBeGreaterThan(10);
    expect(sides).toBeGreaterThan(10);
  });

  it('dots keep their place as the player moves (global parity, not relative to the disc)', () => {
    const a = computeOverlay({ x: 11, z: 2 }, RANGE, new Set(), undefined, null);
    const b = computeOverlay({ x: 11.7, z: 2.6 }, RANGE, new Set(), undefined, null);
    const dotsOf = (r: typeof a) => {
      const out = new Map<string, boolean>();
      for (let i = 0; i < r.count; i++) out.set(`${r.xz[i * 2]},${r.xz[i * 2 + 1]}`, (r.mark[i]! & MARK_DOT) !== 0);
      return out;
    };
    const da = dotsOf(a);
    const db = dotsOf(b);
    // Well inside both discs (a cell's edge band can only change near the disc's rim): identical.
    let same = 0;
    for (const [k, v] of da) {
      const [x, z] = k.split(',').map(Number) as [number, number];
      if (Math.hypot(x - 11, z - 2) > RANGE - 2 || Math.hypot(x - 11.7, z - 2.6) > RANGE - 2) continue;
      expect(db.get(k), k).toBe(v);
      same++;
    }
    expect(same).toBeGreaterThan(400);
  });
});
