import { BufferAttribute } from 'three';
import { describe, expect, it } from 'vitest';
import { GeoBuilder, T, box, sphere, cyl } from '../src/world/geom.js';
import type { BloomTag } from '../src/world/bloomLook.js';

/** A small mixed scene; `tags` decides which parts get a tag (undefined = none). */
function scene(B: GeoBuilder, tags: (BloomTag | undefined)[]): void {
  let k = 0;
  const t = () => tags[k++ % tags.length];
  for (let i = 0; i < 6; i++) {
    B.add('plant', sphere(0.1 + B.random() * 0.04, 8, 6), '#4f7a3a', T(i, 0.2, B.random()), { ao: false, tag: t() });
    if (B.random() < 0.75) B.add('solid', sphere(0.055, 7, 5), '#e86a8a', T(i + 0.03, 0.3, 0.26), { ao: false, jitter: 0.1, tag: t() });
    B.add('plant', cyl(0.012, 0.016, 0.3, 4, true), '#6f8f4d', T(i, 0.15, 0), { grad: 0.2, tag: t() });
  }
  B.addRaw('window', box(0.5, 0.5, 0.05), [0.5, 0.6, 0]);
  B.add('solid', box(1, 1, 1), '#887766', T(0, 0.5, -2));
}

function arrays(out: Map<string, import('three').BufferGeometry>) {
  const r: Record<string, { pos: number[]; col: number[] }> = {};
  for (const [k, g] of out) r[k] = { pos: Array.from((g.attributes.position as BufferAttribute).array), col: Array.from((g.attributes.color as BufferAttribute).array) };
  return r;
}

describe('GeoBuilder tag (TQ-0)', () => {
  it('a builder with and without tags yields identical positions and colours and the same random() sequence', () => {
    const a = new GeoBuilder(7);
    const b = new GeoBuilder(7);
    scene(a, [undefined]);
    scene(b, ['bloomLeaf', 'bloom', undefined, 'bedBloom']);
    const ga = a.build();
    const gb = b.build();
    expect([...gb.keys()]).toEqual([...ga.keys()]);
    expect(arrays(gb)).toEqual(arrays(ga));
    const seqA = Array.from({ length: 8 }, () => a.random());
    const seqB = Array.from({ length: 8 }, () => b.random());
    expect(seqB).toEqual(seqA);
    expect(a.tagged.size).toBe(0);
    expect(b.tagged.size).toBeGreaterThan(0);
  });

  it('records, per bucket, the merged vertex range of each tagged part in insertion order', () => {
    const B = new GeoBuilder(3);
    const s = sphere(0.1, 8, 6);
    const n = (s.attributes.position as BufferAttribute).count;
    const bx = box(1, 1, 1);
    const m = (bx.attributes.position as BufferAttribute).count;
    B.add('plant', s, '#ff0000', T(0, 0, 0), { tag: 'bloom' });
    B.add('plant', bx, '#00ff00');
    B.add('plant', s, '#0000ff', T(1, 0, 0), { tag: 'bloomLeaf' });
    B.add('plant', s, '#0000ff', T(2, 0, 0), { tag: 'bloomLeaf' });
    B.add('solid', bx, '#00ff00');
    B.add('glass', s, '#ffffff', undefined, { tag: 'bedBloom' });
    const out = B.build();
    expect(B.tagged.get('plant')).toEqual([
      { tag: 'bloom', start: 0, count: n },
      { tag: 'bloomLeaf', start: n + m, count: n },
      { tag: 'bloomLeaf', start: 2 * n + m, count: n },
    ]);
    expect(B.tagged.has('solid')).toBe(false);
    expect(B.tagged.get('glass')).toEqual([{ tag: 'bedBloom', start: 0, count: n }]);
    // The ranges index the merged geometry: the first tagged range is red, the second blue.
    const col = out.get('plant')!.attributes.color as BufferAttribute;
    expect(col.getX(0)).toBeGreaterThan(0.5);
    expect(col.getZ(0)).toBe(0);
    expect(col.getZ(n + m)).toBeGreaterThan(0.5);
    expect(col.getX(n + m)).toBe(0);
    expect((out.get('plant')!.attributes.position as BufferAttribute).count).toBe(3 * n + m);
  });
});
