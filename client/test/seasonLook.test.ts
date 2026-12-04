/**
 * Cycle 09 (Brief TW): the season looks (client/src/world/seasonLook.ts) and the template masks
 * (client/src/world/Nature.tsx). CPU only: no programs, instances or triangles are involved.
 */
import { describe, expect, it } from 'vitest';
import { SEASON_PHASES, type SeasonPhase } from '@elsewhere/shared';
import { NO_TINT } from '../src/world/snowCover.js';
import {
  MASK,
  blossomAmount,
  colourHash,
  flowerCount,
  flowerShare,
  groundTint,
  lookStep,
  recolourTemplate,
  registerFlowerMesh,
  registerSeasonTemplate,
  resetSeasonTemplates,
  seasonLookFrame,
  seasonLookSnapshot,
  strawAmount,
  templateLook,
  type TemplateKind,
} from '../src/world/seasonLook.js';
import { buildTree, bushTemplate, type MarkedTemplate } from '../src/world/Nature.js';

const PROGRESS = [0, 1 / 16, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 0.9375, 1];

const colours = (t: MarkedTemplate) => (t.geo.attributes.color!.array as Float32Array).slice();

describe('the season table', () => {
  it('summer (and an unknown phase) is the identity: no tint, no template change, every flower', () => {
    for (const p of [0, 0.5, 1]) {
      expect(groundTint('summer', p)).toEqual(NO_TINT);
      expect(groundTint(null, p)).toEqual(NO_TINT);
      const look = templateLook('summer', p);
      const parts = [look.canopy.oak, look.canopy.birch, look.canopy.fruit, look.fruitDots, look.tuft, ...look.petals.flat()];
      expect(parts.every((x) => x.amount === 0)).toBe(true);
    }
    expect(flowerShare('summer')).toBe(1);
    expect(flowerShare(null)).toBe(1);
  });

  it('flower shares per phase', () => {
    expect(Object.fromEntries(SEASON_PHASES.map((p) => [p, flowerShare(p)]))).toEqual({
      deep_winter: 0,
      late_winter: 0.25,
      early_spring: 0.6,
      spring: 1,
      summer: 1,
      autumn: 0.5,
    });
    expect(flowerCount(0.25, 10)).toBe(3);
    expect(flowerCount(0.6, 7)).toBe(5);
    expect(flowerCount(1, 9)).toBe(9);
    expect(flowerCount(0.5, 1)).toBe(1);
  });

  it('is monotone over progress inside each phase', () => {
    const series = (f: (p: number) => number) => PROGRESS.map(f);
    const nonInc = (a: number[]) => a.every((v, i) => i === 0 || v <= a[i - 1]! + 1e-12);
    const nonDec = (a: number[]) => a.every((v, i) => i === 0 || v >= a[i - 1]! - 1e-12);
    // Ground straw: constant in winter, 0.4 → 0 over early spring, 0 → 0.25 over autumn.
    expect(series((p) => strawAmount('deep_winter', p)).every((v) => v === 0.45)).toBe(true);
    expect(series((p) => strawAmount('late_winter', p)).every((v) => v === 0.4)).toBe(true);
    const es = series((p) => strawAmount('early_spring', p));
    expect(nonInc(es)).toBe(true);
    expect(es[0]).toBeCloseTo(0.4, 9);
    expect(es.at(-1)).toBe(0);
    const au = series((p) => strawAmount('autumn', p));
    expect(nonDec(au)).toBe(true);
    expect(au[0]).toBe(0);
    expect(au.at(-1)).toBeCloseTo(0.25, 9);
    // Trees: fresh green grows over early spring, autumn colour 0.2 → 0.75, blossom 0.75 → 0 by 0.8.
    expect(nonDec(series((p) => templateLook('early_spring', p).canopy.oak.amount))).toBe(true);
    const autumn = series((p) => templateLook('autumn', p).canopy.oak.amount);
    expect(nonDec(autumn)).toBe(true);
    expect(autumn[0]).toBeCloseTo(0.2, 9);
    expect(autumn.at(-1)).toBeCloseTo(0.75, 9);
    const blossom = series(blossomAmount);
    expect(nonInc(blossom)).toBe(true);
    expect(blossom[0]).toBe(0.75);
    expect(blossomAmount(0.45)).toBe(0.75);
    expect(blossomAmount(0.875)).toBe(0);
    expect(templateLook('spring', 0.1).canopy.fruit.amount).toBe(0.75);
    expect(templateLook('spring', 0.1).canopy.oak.amount).toBe(0);
    // Tufts carry the ground's straw amount.
    for (const ph of SEASON_PHASES) for (const p of PROGRESS) expect(templateLook(ph, p).tuft.amount).toBe(strawAmount(ph, p));
  });

  it('look steps: phase + floor(progress × 8)', () => {
    expect(lookStep(null, 0.3)).toBe('-');
    expect(lookStep('spring', 0)).toBe('spring:0');
    expect(lookStep('spring', 0.124)).toBe('spring:0');
    expect(lookStep('spring', 0.125)).toBe('spring:1');
    expect(lookStep('spring', 1)).toBe('spring:7');
    expect(lookStep('autumn', 0.5)).toBe('autumn:4');
  });
});

describe('template masks (Nature.tsx)', () => {
  it('pines are never in the canopy mask; deciduous canopies are, trunks are not', () => {
    for (const v of [0, 1]) {
      const pine = buildTree('pine', v);
      expect(pine.mask.every((m) => m === MASK.none)).toBe(true);
      for (const kind of ['oak', 'birch', 'fruit'] as const) {
        const t = buildTree(kind, v);
        const canopy = t.mask.filter((m) => m === MASK.canopy).length;
        expect(canopy, kind).toBeGreaterThan(t.mask.length / 2);
        expect(t.mask.filter((m) => m === MASK.none).length, `${kind} trunk`).toBeGreaterThan(0);
        expect(t.mask.filter((m) => m === MASK.fruit).length > 0, `${kind} fruit`).toBe(kind === 'fruit');
        // Shades are near 1 (baked shading relative to the part's colour).
        for (let i = 0; i < t.mask.length; i++) if (t.mask[i]) expect(t.shade[i]!).toBeGreaterThan(0.2);
      }
    }
    for (let v = 0; v < 4; v++) {
      const f = bushTemplate('flowers', v);
      expect(f.mask.filter((m) => m === MASK.petalA).length).toBeGreaterThan(0);
      expect(f.mask.filter((m) => m === MASK.petalB).length).toBeGreaterThan(0);
      expect(f.mask.filter((m) => m === MASK.none).length).toBeGreaterThan(0); // leaves and stems
    }
  });

  it('summer gives every template its baked array back exactly; other phases change only masked vertices', () => {
    const cases: [TemplateKind, number, MarkedTemplate][] = [
      ...(['oak', 'birch', 'fruit'] as const).flatMap((k) => [0, 1].map((v) => [k, v, buildTree(k, v)] as [TemplateKind, number, MarkedTemplate])),
      ...[0, 1, 2, 3].map((v) => ['flowers', v, bushTemplate('flowers', v)] as [TemplateKind, number, MarkedTemplate]),
      ...[0, 1, 2].map((v) => ['tuft', v, bushTemplate('tuft', v)] as [TemplateKind, number, MarkedTemplate]),
    ];
    for (const [kind, v, t] of cases) {
      const baked = colours(t);
      const out = new Float32Array(baked.length).fill(-1);
      expect(recolourTemplate(kind, v, baked, t.mask, t.shade, templateLook('summer', 0.5), out)).toBe(false);
      expect(out).toEqual(baked);
      for (const ph of (kind === 'flowers' ? ['late_winter', 'autumn'] : ['deep_winter', 'autumn']) as SeasonPhase[]) {
        expect(recolourTemplate(kind, v, baked, t.mask, t.shade, templateLook(ph, 0.5), out), `${kind}${v} ${ph}`).toBe(true);
        for (let i = 0; i < t.mask.length; i++) {
          if (t.mask[i] === MASK.none && kind !== 'tuft') expect(out.subarray(i * 3, i * 3 + 3)).toEqual(baked.subarray(i * 3, i * 3 + 3));
        }
        expect(colourHash(out)).not.toBe(colourHash(baked));
      }
    }
  });

  it('deep winter dulls the canopy (darker), autumn warms it (redder than green)', () => {
    const t = buildTree('oak', 0);
    const baked = colours(t);
    const out = new Float32Array(baked.length);
    recolourTemplate('oak', 0, baked, t.mask, t.shade, templateLook('deep_winter', 0.5), out);
    const i = t.mask.indexOf(MASK.canopy) * 3;
    expect(out[i]! + out[i + 1]! + out[i + 2]!).toBeLessThan(baked[i]! + baked[i + 1]! + baked[i + 2]!);
    recolourTemplate('oak', 0, baked, t.mask, t.shade, templateLook('autumn', 1), out);
    expect(out[i]!).toBeGreaterThan(out[i + 1]!);
    expect(baked[i]!).toBeLessThan(baked[i + 1]!);
  });
});

/** Run frames until the step is applied (a cold first pass may be spread over frames). */
function apply(phase: SeasonPhase, progress: number): boolean {
  for (let i = 0; i < 50; i++) if (seasonLookFrame(phase, progress)) return true;
  return false;
}

describe('the applier (seasonLookFrame)', () => {
  function rig() {
    resetSeasonTemplates();
    const t = buildTree('fruit', 0);
    const colour = colours(t);
    const baked = colour.slice();
    let uploads = 0;
    registerSeasonTemplate({ key: 'fruit0', kind: 'fruit', variant: 0, colour, baked, mask: t.mask, shade: t.shade, upload: () => uploads++ });
    const p = buildTree('pine', 0);
    const pineColour = colours(p);
    registerSeasonTemplate({ key: 'pine0', kind: 'pine', variant: 0, colour: pineColour, baked: pineColour.slice(), mask: p.mask, shade: p.shade, upload: () => uploads++ });
    const meshes = [{ visible: true, count: 10 }, { visible: true, count: 3 }];
    for (const m of meshes) registerFlowerMesh(m, m.count);
    return { colour, baked, pineColour, meshes, uploads: () => uploads };
  }

  it('does nothing until a phase is known; recolours once per step change', () => {
    const r = rig();
    expect(seasonLookFrame(null, 0)).toBe(false);
    expect(r.uploads()).toBe(0);
    expect(apply('deep_winter', 0.5)).toBe(true);
    expect(r.uploads()).toBe(1); // pines are never written
    expect(r.meshes.map((m) => m.visible)).toEqual([false, false]);
    expect(seasonLookFrame('deep_winter', 0.55)).toBe(false); // same step
    expect(r.uploads()).toBe(1);
    expect(colourHash(r.colour)).not.toBe(colourHash(r.baked));
    expect(colourHash(r.pineColour)).toBe(seasonLookSnapshot().templates.pine0!.baked);
    apply('late_winter', 0);
    expect(r.meshes).toEqual([
      { visible: true, count: 3 },
      { visible: true, count: 1 },
    ]);
    apply('early_spring', 0.5);
    expect(r.meshes.map((m) => m.count)).toEqual([6, 2]);
    apply('spring', 0.2);
    expect(seasonLookSnapshot()).toMatchObject({ phase: 'spring', step: 'spring:1', flowerShare: 1, flowersVisible: 2, templatesRecoloured: 1, flowerInstances: { drawn: 13, total: 13 } });
    // Summer: the baked colours exactly and every flower at full count.
    apply('summer', 0.5);
    expect(r.colour).toEqual(r.baked);
    expect(r.meshes).toEqual([
      { visible: true, count: 10 },
      { visible: true, count: 3 },
    ]);
    const snap = seasonLookSnapshot();
    expect(snap.templatesRecoloured).toBe(0);
    expect(snap.templates.fruit0!.now).toBe(snap.templates.fruit0!.baked);
    expect(snap.lastMs).toBeGreaterThanOrEqual(0);
  });

  it('spreads a step over frames within SEASON_CHUNK_MS; flowers change at the end; unchanged templates are not rewritten', () => {
    resetSeasonTemplates();
    const uploads: string[] = [];
    for (const [key, kind, v] of [['oak0', 'oak', 0], ['birch0', 'birch', 0], ['fruit0', 'fruit', 0]] as const) {
      const t = buildTree(kind, v);
      const colour = colours(t);
      registerSeasonTemplate({ key, kind, variant: v, colour, baked: colour.slice(), mask: t.mask, shade: t.shade, upload: () => uploads.push(key) });
    }
    const mesh = { visible: true, count: 8 };
    registerFlowerMesh(mesh, 8);
    // Every clock read advances 2.5 ms: one template per frame (the 2 ms budget is spent after each).
    let now = 0;
    const clock = () => (now += 2.5);
    expect(seasonLookFrame('deep_winter', 0, clock)).toBe(false);
    expect(mesh.visible).toBe(true);
    expect(seasonLookSnapshot().step).not.toBe('deep_winter:0');
    let frames = 1;
    while (!seasonLookFrame('deep_winter', 0, clock)) frames++;
    expect(frames).toBeGreaterThan(1);
    expect(mesh.visible).toBe(false);
    expect(uploads).toEqual(['oak0', 'birch0', 'fruit0']);
    expect(seasonLookSnapshot()).toMatchObject({ step: 'deep_winter:0', templatesRecoloured: 3 });
    // The next step of deep winter looks the same: nothing is rewritten.
    while (!seasonLookFrame('deep_winter', 0.5, clock));
    expect(uploads).toHaveLength(3);
    expect(seasonLookSnapshot().step).toBe('deep_winter:4');
    resetSeasonTemplates();
  });

  it('a rebuilt set of templates is re-applied at the same step', () => {
    rig();
    apply('autumn', 0.5);
    const r = rig();
    expect(apply('autumn', 0.5)).toBe(true);
    expect(colourHash(r.colour)).not.toBe(colourHash(r.baked));
    resetSeasonTemplates();
  });
});
