/**
 * Cycle 11, Brief SG: garden pieces for spring; planters rest in winter (client/src/build/bloomPieces.ts and the
 * new templates in client/src/build/meshes.ts).
 *  - the planter's template is the 9b85599 one (positions and colours, hashed) with its flower heads and leaves
 *    tagged; in `summer` its colours equal the baked ones;
 *  - recolouring touches only the tagged ranges, and `summer` / TOWN_BLOOMS 'summer' restore the baked arrays;
 *  - zero new programs (existing buckets only), triangle caps (bed ≤ 600, box ≤ 400), shapes inside their
 *    footprint / mount band;
 *  - the frame step: never the first frame, nothing before a phase, BLOOM_CHUNK_MS per frame, groups copied once;
 *  - thumbnails stay summer after a winter recolour.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { BufferAttribute, Color, type BufferGeometry } from 'three';
import { PIECES, WALL_HALF, type PieceKind, type SeasonPhase } from '@elsewhere/shared';
import {
  BLOOM_CHUNK_MS,
  BLOOM_PIECE_KINDS,
  bloomHash,
  bloomPiecesFrame,
  bloomPiecesSnapshot,
  isBerry,
  recolourRanges,
  recolourTemplate,
  resetBloomPieces,
  withSummerColours,
  type BloomGroupLike,
} from '../src/build/bloomPieces.js';
import { bloomTemplates, templateFor, templateTriangles, type BloomTemplateRef } from '../src/build/meshes.js';
import { bloomPalette, type BloomStage } from '../src/world/bloomLook.js';
import { PAGE_WINTER_BEDS, SEASON_CHUNK_MS } from '../src/world/seasonLook.js';

const colours = (g: BufferGeometry) => g.getAttribute('color').array as Float32Array;
const positions = (g: BufferGeometry) => g.getAttribute('position').array as Float32Array;
const refOf = (kind: PieceKind, variant: string): BloomTemplateRef => {
  const t = templateFor(kind, variant);
  const r = bloomTemplates().find((x) => x.template === t);
  if (!r) throw new Error(`no bloom ref for ${kind}:${variant}`);
  return r;
};
const STAGES: BloomStage[] = ['bare', 'snowdrop', 'crocus', 'daffodil', 'tulip', 'summer', 'aster'];

afterEach(() => {
  // Leave every template baked for the next case.
  for (const r of bloomTemplates()) recolourTemplate(r, 'summer');
  resetBloomPieces();
});

describe('the planter keeps its 9b85599 template', () => {
  // Recorded at 9b85599 (meshes.ts unchanged since): vertices, FNV-1a of positions and of colours ('solid').
  const AT_9B85599: Record<string, [number, string, string]> = {
    rose: [2340, '7a167565', '262a505f'],
    marigold: [2340, 'b8c1161f', '54a8413f'],
    lavender: [2340, 'b8c1161f', '2aa02859'],
  };
  it('positions and colours (untagged and baked) hash as at 9b85599; one bucket', () => {
    for (const v of PIECES.planter.variants) {
      const t = templateFor('planter', v.id);
      expect([...t.keys()]).toEqual(['solid']);
      const g = t.get('solid')!;
      expect([g.getAttribute('position').count, bloomHash(positions(g)), bloomHash(colours(g))], v.id).toEqual(AT_9B85599[v.id]);
    }
  });
  it('tags: nine leaves (bloomLeaf) and nine flower heads (bloom), interleaved, in the solid bucket', () => {
    const r = refOf('planter', 'rose');
    const ranges = r.tagged.get('solid')!;
    expect(ranges.map((x) => x.tag)).toEqual(Array.from({ length: 18 }, (_, i) => (i % 2 ? 'bloom' : 'bloomLeaf')));
    expect([...r.tagged.keys()]).toEqual(['solid']);
  });
  it('in summer its colours equal the baked ones (also after a winter and back)', () => {
    for (const v of PIECES.planter.variants) {
      const r = refOf('planter', v.id);
      const g = r.template.get('solid')!;
      const baked = bloomHash(colours(g));
      recolourTemplate(r, 'bare');
      expect(bloomHash(colours(g))).not.toBe(baked);
      recolourTemplate(r, 'summer');
      expect(bloomHash(colours(g))).toBe(baked);
      expect(bloomHash(colours(g))).toBe(AT_9B85599[v.id]![2]);
    }
  });
});

describe("the window wall's built-in flower box rests in winter too (SG-2, QA F4)", () => {
  // Recorded at 011a847, before the tags (meshes.ts otherwise unchanged): per bucket, vertices and FNV-1a of
  // positions and colours. The tags consume no randomness, so nothing moves and the baked colours are the same.
  const AT_011A847: Record<string, Record<string, [number, string, string]>> = {
    cream: { solid: [2484, '53c79237', '6ef156fb'], glass: [36, '406001bf', '7d6af0b1'] },
    rose: { solid: [2484, '539e3b07', 'd448d8f1'], glass: [36, '406001bf', '7d6af0b1'] },
    sage: { solid: [2484, '539e3b07', '3eb095d9'], glass: [36, '406001bf', '7d6af0b1'] },
    stone: { solid: [2484, '53c79237', '8a36b129'], glass: [36, '406001bf', '7d6af0b1'] },
    painted_sage: { solid: [2484, 'b2b73309', 'e5dd94c3'], glass: [36, '406001bf', '7d6af0b1'] },
    oxblood: { solid: [2484, '061eeecf', '537f5031'], glass: [36, '406001bf', '7d6af0b1'] },
  };
  it('positions and baked colours hash as at 011a847, every variant and bucket (no new bucket)', () => {
    expect(PIECES.wall_window.variants.map((v) => v.id)).toEqual(Object.keys(AT_011A847));
    for (const v of PIECES.wall_window.variants) {
      const t = templateFor('wall_window', v.id);
      const got: Record<string, [number, string, string]> = {};
      for (const [b, g] of t) got[b] = [g.getAttribute('position').count, bloomHash(positions(g)), bloomHash(colours(g))];
      expect(got, v.id).toEqual(AT_011A847[v.id]);
    }
  });
  it('tags: the seven leaves (bloomLeaf) and four flower heads (bloom) of the box, solid bucket only; bare in deep winter, baked in summer', () => {
    expect(BLOOM_PIECE_KINDS).toContain('wall_window');
    const r = refOf('wall_window', 'sage');
    expect([...r.tagged.keys()]).toEqual(['solid']);
    const tags = r.tagged.get('solid')!.map((x) => x.tag);
    expect(tags).toEqual(['bloomLeaf', 'bloom', 'bloomLeaf', 'bloomLeaf', 'bloom', 'bloomLeaf', 'bloomLeaf', 'bloom', 'bloomLeaf', 'bloomLeaf', 'bloom']);
    const g = r.template.get('solid')!;
    const baked = bloomHash(colours(g));
    recolourTemplate(r, 'bare');
    expect(bloomHash(colours(g))).not.toBe(baked);
    recolourTemplate(r, 'summer');
    expect(bloomHash(colours(g))).toBe(AT_011A847.sage!.solid[2]);
  });
});

describe('recolouring touches only tagged ranges', () => {
  it('every stage, every kind and variant: untagged vertices equal baked; tagged ones follow the palette', () => {
    for (const kind of BLOOM_PIECE_KINDS) {
      for (const v of PIECES[kind].variants) {
        const r = refOf(kind, v.id);
        const g = r.template.get('solid')!;
        const baked = colours(g).slice();
        const ranges = r.tagged.get('solid')!;
        const tagged = new Uint8Array(baked.length / 3);
        for (const x of ranges) tagged.fill(1, x.start, x.start + x.count);
        for (const stage of STAGES) {
          recolourTemplate(r, stage);
          const now = colours(g);
          for (let i = 0; i < tagged.length; i++) {
            if (tagged[i]) continue;
            for (let k = 0; k < 3; k++) if (now[i * 3 + k] !== baked[i * 3 + k]) throw new Error(`${kind}:${v.id} ${stage}: untagged vertex ${i} changed`);
          }
          const changed = ranges.some((x) => {
            for (let i = x.start * 3; i < (x.start + x.count) * 3; i++) if (now[i] !== baked[i]) return true;
            return false;
          });
          expect(changed, `${kind}:${v.id} ${stage}`).toBe(stage !== 'summer');
        }
        recolourTemplate(r, 'summer');
        expect(bloomHash(colours(g))).toBe(bloomHash(baked));
      }
    }
  });
  it('the palette: bare boxes and planters get evergreen sprigs and some berries; bare beds get mulch; spring tulips', () => {
    const bare = bloomPalette('bare');
    // A synthetic bucket: one bloom, one bedBloom, one leaf range of 2 vertices each.
    const baked = new Float32Array(6 * 3).fill(0.5);
    const out = baked.slice();
    recolourRanges(out, baked, [{ tag: 'bloom', start: 0, count: 2 }, { tag: 'bedBloom', start: 2, count: 2 }, { tag: 'bloomLeaf', start: 4, count: 2 }], 'bare');
    expect(out[12]).toBeCloseTo(0.5 * bare.leaf.r, 6);
    expect(out[13]).toBeCloseTo(0.5 * bare.leaf.g, 6);
    // Bed petals are all the same mulch (up to the per-index shade); box petals are green or berry red.
    expect(out[6]! / out[8]!).not.toBeCloseTo(out[0]! / out[2]!, 3);
    // Berries: a deterministic share by index.
    const n = 1000;
    let berries = 0;
    for (let i = 0; i < n; i++) if (isBerry(i, bare.berry!.share)) berries++;
    expect(berries / n).toBeGreaterThan(bare.berry!.share - 0.05);
    expect(berries / n).toBeLessThan(bare.berry!.share + 0.05);
    expect(isBerry(7, 0.3)).toBe(isBerry(7, 0.3));
  });
  it("TOWN_BLOOMS 'summer' (mode) keeps the pieces baked in every phase", () => {
    const r = refOf('window_box', 'green');
    const g = r.template.get('solid')!;
    const baked = bloomHash(colours(g));
    const phases: SeasonPhase[] = ['deep_winter', 'late_winter', 'early_spring', 'spring', 'summer', 'autumn'];
    let t = 0;
    for (const p of phases) {
      resetBloomPieces();
      bloomPiecesFrame(p, 0.5, [], 0, () => t, 'summer');
      bloomPiecesFrame(p, 0.5, [], 0, () => t, 'summer');
      t += 1;
      expect(bloomHash(colours(g)), p).toBe(baked);
    }
  });
});

describe('winter beds (cycle 12, Brief WB)', () => {
  it("the page's look defaults to 'mulch' (no query) and recolouring follows it", () => {
    expect(PAGE_WINTER_BEDS).toBe('mulch');
    const r = refOf('flower_bed', PIECES.flower_bed.variants[0]!.id);
    const g = r.template.get('solid')!;
    const baked = colours(g).slice();
    const ranges = r.tagged.get('solid')!;
    const byDefault = baked.slice();
    const mulch = baked.slice();
    recolourRanges(byDefault, baked, ranges, 'bare');
    recolourRanges(mulch, baked, ranges, 'bare', 'mulch');
    expect(bloomHash(byDefault)).toBe(bloomHash(mulch));
  });

  it("'frost' changes only the bare stage and only tagged ranges, every kind and variant", () => {
    for (const kind of BLOOM_PIECE_KINDS) {
      for (const v of PIECES[kind].variants) {
        const r = refOf(kind, v.id);
        const g = r.template.get('solid')!;
        const baked = colours(g).slice();
        const ranges = r.tagged.get('solid')!;
        const tagged = new Uint8Array(baked.length / 3);
        for (const x of ranges) tagged.fill(1, x.start, x.start + x.count);
        for (const stage of STAGES) {
          const mulch = baked.slice();
          const frost = baked.slice();
          recolourRanges(mulch, baked, ranges, stage, 'mulch');
          recolourRanges(frost, baked, ranges, stage, 'frost');
          for (let i = 0; i < tagged.length; i++) {
            if (tagged[i]) continue;
            for (let k = 0; k < 3; k++) if (frost[i * 3 + k] !== baked[i * 3 + k]) throw new Error(`${kind}:${v.id} ${stage}: untagged vertex ${i} changed`);
          }
          if (stage === 'bare') expect(bloomHash(frost), `${kind}:${v.id}`).not.toBe(bloomHash(mulch));
          else expect(bloomHash(frost), `${kind}:${v.id} ${stage}`).toBe(bloomHash(mulch));
        }
      }
    }
  });

  it('frost: beds a pale straw, sprigs and berries from the frost table', () => {
    const frost = bloomPalette('bare', 'frost');
    const baked = new Float32Array(6 * 3).fill(0.5);
    const out = baked.slice();
    recolourRanges(out, baked, [{ tag: 'bloom', start: 0, count: 2 }, { tag: 'bedBloom', start: 2, count: 2 }, { tag: 'bloomLeaf', start: 4, count: 2 }], 'bare', 'frost');
    expect(out[12]).toBeCloseTo(0.5 * frost.leaf.r, 6);
    expect(out[14]).toBeCloseTo(0.5 * frost.leaf.b, 6);
    // the bed vertex is the frost bed colour up to the per-index shade (0.92..1.08): its channel ratios match
    const straw = new Color(frost.bedPetal!);
    expect(out[6]! / out[8]!).toBeCloseTo(straw.r / straw.b, 4);
    expect(out[7]! / out[8]!).toBeCloseTo(straw.g / straw.b, 4);
    // the first flower (index 0) is a berry or a sprig from the frost table
    const head = new Color(out[0]!, out[1]!, out[2]!);
    const options = [...frost.petals!, frost.berry!.colour].map((h) => new Color(h));
    expect(options.some((c) => Math.abs(head.r / head.g - c.r / c.g) < 1e-4)).toBe(true);
  });
});

describe('budget: zero new programs, triangle caps, shapes in place', () => {
  it('flower bed ≤ 600 and window box ≤ 400 triangles, every variant; one solid bucket (pieceMaterial: no new program)', () => {
    for (const v of PIECES.flower_bed.variants) {
      const t = templateFor('flower_bed', v.id);
      expect([...t.keys()]).toEqual(['solid']);
      expect(templateTriangles(t)).toBeLessThanOrEqual(600);
    }
    for (const v of PIECES.window_box.variants) {
      const t = templateFor('window_box', v.id);
      expect([...t.keys()]).toEqual(['solid']);
      expect(templateTriangles(t)).toBeLessThanOrEqual(400);
    }
  });
  it('the bed fits its 1 x 2 m footprint; the box sits in its mount band, off the wall face', () => {
    const bed = templateFor('flower_bed', 'oak').get('solid')!;
    bed.computeBoundingBox();
    const b = bed.boundingBox!;
    expect(b.max.x - b.min.x).toBeLessThanOrEqual(PIECES.flower_bed.w + 0.01);
    expect(b.max.z - b.min.z).toBeLessThanOrEqual(PIECES.flower_bed.d + 0.01);
    expect(b.max.y).toBeLessThanOrEqual(PIECES.flower_bed.h + 0.05);
    const m = PIECES.window_box.mount!;
    const box = templateFor('window_box', 'green').get('solid')!;
    box.computeBoundingBox();
    const w = box.boundingBox!;
    expect(w.min.y).toBeGreaterThanOrEqual(m.y0 - 1e-6);
    expect(w.max.y).toBeLessThanOrEqual(m.y1 + 1e-6);
    expect(w.min.z).toBeGreaterThanOrEqual(WALL_HALF - 1e-6);
    expect(w.max.z).toBeLessThanOrEqual(WALL_HALF + m.depth + 1e-6);
    expect(w.max.x - w.min.x).toBeLessThanOrEqual(PIECES.window_box.w + 0.05);
  });
  it('tags: the bed 8 leaves + 14 bed flowers, the box 6 leaves + 8 flowers', () => {
    const count = (kind: PieceKind, tag: string) => refOf(kind, PIECES[kind].variants[0]!.id).tagged.get('solid')!.filter((x) => x.tag === tag).length;
    expect([count('flower_bed', 'bloomLeaf'), count('flower_bed', 'bedBloom'), count('flower_bed', 'bloom')]).toEqual([8, 14, 0]);
    expect([count('window_box', 'bloomLeaf'), count('window_box', 'bloom'), count('window_box', 'bedBloom')]).toEqual([6, 8, 0]);
  });
});

describe('the frame step', () => {
  const groupOf = (kind: PieceKind, variant: string): BloomGroupLike => ({
    key: `${kind}|${variant}||||0,0`,
    kind,
    meshes: new Map([['solid', { geometry: templateFor(kind, variant).get('solid')!.clone() }]]),
  });
  it('uses the SEASON_CHUNK_MS rule', () => {
    expect(BLOOM_CHUNK_MS).toBe(SEASON_CHUNK_MS);
  });
  it('never the first frame; nothing before a phase; then the stage is applied to templates and groups', () => {
    const g = groupOf('flower_bed', 'oak');
    const geo = g.meshes.get('solid')!.geometry;
    const baked = bloomHash(colours(geo));
    expect(bloomPiecesFrame('deep_winter', 0.5, [g], 1, () => 0)).toBe(false); // the first frame
    expect(bloomHash(colours(geo))).toBe(baked);
    expect(bloomPiecesFrame(null, 0, [g], 1, () => 0)).toBe(false); // no phase yet
    expect(bloomPiecesFrame('deep_winter', 0.5, [g], 1, () => 0)).toBe(true);
    expect(bloomHash(colours(geo))).not.toBe(baked);
    expect(bloomHash(colours(geo))).toBe(bloomHash(colours(templateFor('flower_bed', 'oak').get('solid')!)));
    const snap = bloomPiecesSnapshot();
    expect(snap.stage).toBe('bare');
    expect(snap.groupUploads).toBe(1);
    // The same stage again: nothing to do.
    expect(bloomPiecesFrame('deep_winter', 0.6, [g], 1, () => 0)).toBe(false);
    // Spring: tulips (a different look), then summer: baked again, in the group too.
    expect(bloomPiecesFrame('spring', 0.5, [g], 1, () => 0)).toBe(true);
    expect(bloomPiecesSnapshot().stage).toBe('tulip');
    expect(bloomPiecesFrame('summer', 0.5, [g], 1, () => 0)).toBe(true);
    expect(bloomHash(colours(geo))).toBe(baked);
  });
  it('spreads a step over frames within BLOOM_CHUNK_MS (a slow clock: one item per frame)', () => {
    for (const k of BLOOM_PIECE_KINDS) for (const v of PIECES[k].variants) templateFor(k, v.id);
    const n = bloomTemplates().length;
    expect(n).toBeGreaterThanOrEqual(9);
    let t = 0;
    const clock = () => (t += BLOOM_CHUNK_MS); // every reading is a whole chunk later
    bloomPiecesFrame('deep_winter', 0, [], 0, clock); // first frame
    let frames = 0;
    while (!bloomPiecesFrame('deep_winter', 0, [], 0, clock)) {
      frames++;
      expect(bloomPiecesSnapshot().pending).toBe(true);
      if (frames > 100) throw new Error('never finished');
    }
    expect(frames + 1).toBe(n);
    expect(bloomPiecesSnapshot().templatesRecoloured).toBe(n);
  });
  it('a new group at the same stage is copied once (no upload when already equal)', () => {
    bloomPiecesFrame('deep_winter', 0, [], 0, () => 0);
    bloomPiecesFrame('deep_winter', 0, [], 0, () => 0);
    const g = groupOf('window_box', 'oak'); // cloned from the already-winter template
    const attr = g.meshes.get('solid')!.geometry.getAttribute('color') as BufferAttribute;
    const v0 = attr.version;
    expect(bloomPiecesFrame('deep_winter', 0, [g], 1, () => 0)).toBe(true);
    expect(attr.version).toBe(v0); // already equal: no upload
    const g2 = groupOf('window_box', 'oak');
    (g2.meshes.get('solid')!.geometry.getAttribute('color').array as Float32Array).fill(0);
    expect(bloomPiecesFrame('deep_winter', 0, [g, g2], 2, () => 0)).toBe(true);
    expect(bloomPiecesSnapshot().groupUploads).toBe(1);
  });
});

describe('thumbnails stay summer', () => {
  it('withSummerColours draws from the baked colours after a winter recolour, then puts the winter look back', () => {
    const r = refOf('planter', 'marigold');
    const g = r.template.get('solid')!;
    const baked = bloomHash(colours(g));
    recolourTemplate(r, 'bare');
    const winter = bloomHash(colours(g));
    expect(winter).not.toBe(baked);
    let seen = '';
    withSummerColours(r.template, () => (seen = bloomHash(colours(g))));
    expect(seen).toBe(baked);
    expect(bloomHash(colours(g))).toBe(winter);
    // A template never recoloured is untouched.
    const t = templateFor('flower_bed', 'brick');
    const before = bloomHash(colours(t.get('solid')!));
    withSummerColours(t, () => (seen = bloomHash(colours(t.get('solid')!))));
    expect(seen).toBe(before);
  });
});
