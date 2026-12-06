/**
 * Cycle 09 (Brief TW): the season looks (client/src/world/seasonLook.ts) and the template masks
 * (client/src/world/Nature.tsx). CPU only: no programs, instances or triangles are involved.
 */
import { Color } from 'three';
import { describe, expect, it } from 'vitest';
import { SEASON_PHASES, type SeasonPhase } from '@elsewhere/shared';
import { NO_TINT } from '../src/world/snowCover.js';
import {
  FROST,
  MASK,
  SNOWDROP_SCALE,
  WINTER_LOOK,
  blossomAmount,
  colourHash,
  flowerCount,
  flowerShare,
  freshShare,
  groundTint,
  lookStep,
  petalScale,
  recolourTemplate,
  scalePetals,
  seasonLight,
  registerFlowerMesh,
  registerSeasonTemplate,
  resetSeasonTemplates,
  seasonLookFrame,
  seasonLookSnapshot,
  strawAmount,
  templateLook,
  type TemplateKind,
  type WinterLook,
  setTownTemplates,
  townPetalColour,
  townTemplate,
} from '../src/world/seasonLook.js';
import { bloomPalette } from '../src/world/bloomLook.js';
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
    // Brief SL: snowdrops at half the wildflowers with the cool look (cycle 09 / 'warm': a quarter).
    expect(flowerShare('late_winter', 'warm')).toBe(0.25);
    expect(Object.fromEntries(SEASON_PHASES.map((p) => [p, flowerShare(p)]))).toEqual({
      deep_winter: 0,
      late_winter: 0.5,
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
    // Trees: fresh green grows over early spring (the cycle 09 table, 'warm'; the cool look's own series is in
    // seasonLight.test.ts), autumn colour 0.2 → 0.75, blossom 0.75 → 0 by 0.8.
    expect(nonDec(series((p) => templateLook('early_spring', p, 'warm').canopy.oak.amount))).toBe(true);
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
    expect(templateLook('spring', 0.1, 'warm').canopy.oak.amount).toBe(0);
    // Tufts carry the ground's tint: the straw amount with the cycle 09 look, the ground's own tint with the cool one.
    for (const ph of SEASON_PHASES) for (const p of PROGRESS) expect(templateLook(ph, p, 'warm').tuft.amount).toBe(strawAmount(ph, p));
    for (const ph of SEASON_PHASES)
      for (const p of PROGRESS) {
        const g = groundTint(ph, p);
        const t = templateLook(ph, p).tuft;
        expect(t.amount, `${ph} ${p}`).toBe(g.amount);
        if (g.amount > 0) expect([t.r, t.g, t.b]).toEqual([g.r, g.g, g.b]);
      }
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
    // Brief SL: snowdrops at half (cycle 09: a quarter, i.e. 3 and 1).
    expect(r.meshes).toEqual([
      { visible: true, count: 5 },
      { visible: true, count: 2 },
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

// ---------------------------------------------------------------------------
// Cycle 10 (Brief SL)
// ---------------------------------------------------------------------------

/** FNV-1a over a string (the recorded cycle 09 outputs below are these hashes). */
const fnv = (str: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
};
/** One progress inside each of the 8 look steps. */
const STEPS = Array.from({ length: 8 }, (_, k) => k / 8 + 1 / 16);
const TEMPLATES: [TemplateKind, number, MarkedTemplate][] = [
  ...(['oak', 'birch', 'fruit'] as const).flatMap((k) => [0, 1].map((v) => [k, v, buildTree(k, v)] as [TemplateKind, number, MarkedTemplate])),
  ...[0, 1, 2, 3].map((v) => ['flowers', v, bushTemplate('flowers', v)] as [TemplateKind, number, MarkedTemplate]),
  ...[0, 1, 2].map((v) => ['tuft', v, bushTemplate('tuft', v)] as [TemplateKind, number, MarkedTemplate]),
];
/** Every table output (ground tint, template look, flower share) and every template's colours, per phase step. */
function outputs(phase: SeasonPhase | null, look: WinterLook) {
  const tables = STEPS.map((p) => JSON.stringify([groundTint(phase, p, look), templateLook(phase, p, look), flowerShare(phase, look)])).join('|');
  const colours = STEPS.map((p) =>
    TEMPLATES.map(([k, v, t]) => {
      const baked = (t.geo.attributes.color!.array as Float32Array).slice();
      const o = new Float32Array(baked.length);
      recolourTemplate(k, v, baked, t.mask, t.shade, templateLook(phase, p, look), o);
      return colourHash(o);
    }).join(','),
  ).join('|');
  return { tables: fnv(tables), templates: fnv(colours) };
}
/**
 * Recorded from the cycle 09 seasonLook.ts (fb78eec) with the same `outputs` (every phase × 8 steps; `null` =
 * phase unknown). The cycle 09 values behind them: straw {1.12, 0.98, 0.66} at 0.45 deep / 0.4 late / 0.4 → 0
 * early spring / 0 → 0.25 autumn; canopies dull (0.72, 0.62, 0.5) at 0.7 / 0.6; fresh (1.05, 1.15, 0.85) at
 * ≤ 0.4 in early spring; snowdrops at a quarter; no seasonal light; petals at their baked size.
 */
const CYCLE_09: Record<string, { tables: string; templates: string }> = {
  deep_winter: { tables: '07e0dbbb', templates: '3e284f6b' },
  late_winter: { tables: 'b84ba2bb', templates: '8c4b0f23' },
  early_spring: { tables: '2380ec74', templates: 'fbb4ab0c' },
  spring: { tables: 'b0bbb655', templates: '237bf4a2' },
  summer: { tables: '0ca01633', templates: '6c528793' },
  autumn: { tables: '51ad253a', templates: 'c6f41eea' },
  null: { tables: '0ca01633', templates: '6c528793' },
};

describe('Brief SL, R3: one switch for the winter look', () => {
  it('the default is the cool look', () => {
    expect(WINTER_LOOK).toBe('cool');
  });

  it("'warm' reproduces every cycle 09 table output and template colour, every phase step, bit for bit; no light, no petal scale", () => {
    for (const ph of [...SEASON_PHASES, null]) {
      expect(outputs(ph, 'warm'), String(ph)).toEqual(CYCLE_09[String(ph)]);
      for (const p of STEPS) {
        expect(seasonLight(ph, p, 'warm'), `${ph} light`).toEqual({ sun: 1, sky: 1, sunTint: { r: 1, g: 1, b: 1 }, skyTint: { r: 1, g: 1, b: 1 } });
        expect(petalScale(ph, p, 'warm')).toBe(1);
      }
    }
    expect(flowerShare('late_winter', 'warm')).toBe(0.25);
    expect(groundTint('deep_winter', 0.5, 'warm')).toEqual({ r: 1.12, g: 0.98, b: 0.66, amount: 0.45 });
  });

  it("hard constraint 1: summer and autumn (and an unknown phase) are the cycle 09 look with 'cool' too", () => {
    for (const ph of ['summer', 'autumn', null] as const) expect(outputs(ph, 'cool'), String(ph)).toEqual(CYCLE_09[String(ph)]);
    for (const ph of ['deep_winter', 'late_winter', 'early_spring', 'spring'] as const) expect(outputs(ph, 'cool').tables, ph).not.toBe(CYCLE_09[ph]!.tables);
  });
});

describe('Brief SL: the cool look', () => {
  // The grass colours the painter starts from (client/src/world/Terrain.tsx PAL, linear): grass mid / sun / deep.
  const GRASS = ['#959d69', '#afb27b', '#7b8a5d'].map((h) => new Color(h));
  const tinted = (c: Color, t: { r: number; g: number; b: number; amount: number }) => [c.r + (c.r * t.r - c.r) * t.amount, c.g + (c.g * t.g - c.g) * t.amount, c.b + (c.b * t.b - c.b) * t.amount];

  it('deep winter grass reads cold: frost is multiply-only and leaves open grass with b ≥ r (never straw)', () => {
    const t = groundTint('deep_winter', 0.5);
    expect(t.amount).toBeGreaterThan(0);
    expect([t.r, t.g, t.b]).toEqual([FROST.r, FROST.g, FROST.b]);
    for (const c of GRASS) {
      const [r, , b] = tinted(c, t);
      expect(b, c.getHexString()).toBeGreaterThanOrEqual(r!);
      const [sr, , sb] = tinted(c, groundTint('deep_winter', 0.5, 'warm'));
      expect(sb).toBeLessThan(sr!); // the cycle 09 straw: warm
    }
    // Late winter a little less; early spring fades the frost out, monotone, to the fresh green.
    expect(groundTint('late_winter', 0.5).amount).toBeLessThanOrEqual(t.amount);
    const blue = STEPS.map((p) => tinted(GRASS[0]!, groundTint('early_spring', p))[2]!);
    for (let i = 1; i < blue.length; i++) expect(blue[i]!).toBeLessThanOrEqual(blue[i - 1]! + 1e-12);
  });

  it('green spring: oak / birch canopies and the ground greener (g − r larger) than summer at spring 0.2 and at the forced midpoint 0.5, back to baked by 0.8', () => {
    const oak = buildTree('oak', 0);
    const birch = buildTree('birch', 0);
    const gr = (t: MarkedTemplate, kind: TemplateKind, ph: SeasonPhase, p: number) => {
      const baked = colours(t);
      const o = new Float32Array(baked.length);
      recolourTemplate(kind, 0, baked, t.mask, t.shade, templateLook(ph, p), o);
      const i = t.mask.indexOf(MASK.canopy) * 3;
      return o[i + 1]! - o[i]!;
    };
    const ground = (ph: SeasonPhase, p: number) => {
      const c = tinted(GRASS[0]!, groundTint(ph, p));
      return c[1]! - c[0]!;
    };
    const summerGround = GRASS[0]!.g - GRASS[0]!.r;
    for (const p of [0.2, 0.5]) {
      expect(gr(oak, 'oak', 'spring', p)).toBeGreaterThan(gr(oak, 'oak', 'summer', 0.5));
      expect(gr(birch, 'birch', 'spring', p)).toBeGreaterThan(gr(birch, 'birch', 'summer', 0.5));
      expect(ground('spring', p)).toBeGreaterThan(summerGround);
    }
    expect(gr(oak, 'oak', 'early_spring', 0.9)).toBeGreaterThan(gr(oak, 'oak', 'summer', 0.5));
    expect(ground('early_spring', 1)).toBeGreaterThan(summerGround);
    // Fading: full through the step holding 0.5, less at 0.7, none from 0.8 on.
    expect(freshShare('spring', 0.5)).toBe(1);
    expect(freshShare('spring', 0.7)).toBeGreaterThan(0);
    expect(freshShare('spring', 0.7)).toBeLessThan(1);
    for (const p of [0.8, 0.9, 1]) {
      expect(templateLook('spring', p).canopy.oak).toEqual({ r: 1, g: 1, b: 1, amount: 0, abs: false });
      expect(groundTint('spring', p)).toEqual(NO_TINT);
    }
    // 'warm' keeps cycle 09's summer-green spring (canopies and ground) at every step.
    for (const p of STEPS) {
      expect(templateLook('spring', p, 'warm').canopy.oak).toEqual({ r: 1, g: 1, b: 1, amount: 0, abs: false });
      expect(groundTint('spring', p, 'warm')).toEqual(NO_TINT);
    }
    // Fruit blossom as in cycle 09.
    for (const p of STEPS) {
      expect(templateLook('spring', p).canopy.fruit.abs ? templateLook('spring', p).canopy.fruit : null).toEqual(
        templateLook('spring', p, 'warm').canopy.fruit.abs ? templateLook('spring', p, 'warm').canopy.fruit : null,
      );
      expect(templateLook('spring', p).fruitDots).toEqual(templateLook('spring', p, 'warm').fruitDots);
    }
  });

  it('winter canopies: oak, birch and fruit a cool grey-brown (darker, bluer than the cycle 09 dull); pines and bushes never', () => {
    for (const kind of ['oak', 'birch', 'fruit'] as const) {
      const t = buildTree(kind, 0);
      const baked = colours(t);
      const cool = new Float32Array(baked.length);
      const warm = new Float32Array(baked.length);
      recolourTemplate(kind, 0, baked, t.mask, t.shade, templateLook('deep_winter', 0.5), cool);
      recolourTemplate(kind, 0, baked, t.mask, t.shade, templateLook('deep_winter', 0.5, 'warm'), warm);
      const i = t.mask.indexOf(MASK.canopy) * 3;
      expect(cool[i]! + cool[i + 1]! + cool[i + 2]!).toBeLessThan(baked[i]! + baked[i + 1]! + baked[i + 2]!);
      expect(cool[i + 2]! / cool[i]!).toBeGreaterThan(warm[i + 2]! / warm[i]!);
      // No longer green: g no more than 15 % above r (baked oak: g ≈ 1.4 r).
      expect(cool[i + 1]!).toBeLessThan(cool[i]! * 1.15);
    }
    // Pines carry no masked vertex, so no look can touch them; shrubs, ferns and reeds are never registered.
    for (const v of [0, 1]) expect(buildTree('pine', v).mask.every((m) => m === MASK.none)).toBe(true);
    for (const kind of ['shrub', 'fern', 'reeds'] as const) expect(bushTemplate(kind, 0).mask.every((m) => m === MASK.none)).toBe(true);
  });
});

describe('Brief SL: snowdrops you can see (petal scale)', () => {
  it('petalScale: 1.8 at late winter, 1 elsewhere', () => {
    for (const ph of SEASON_PHASES) for (const p of STEPS) expect(petalScale(ph, p)).toBe(ph === 'late_winter' ? SNOWDROP_SCALE : 1);
    expect(SNOWDROP_SCALE).toBeCloseTo(1.8, 9);
    expect(petalScale(null, 0)).toBe(1);
  });

  it('centres: every petal vertex has its head centre; scaling moves only petals, about that centre; 1 restores exactly', () => {
    for (let v = 0; v < 4; v++) {
      const t = bushTemplate('flowers', v);
      const baked = (t.geo.attributes.position!.array as Float32Array).slice();
      const out = new Float32Array(baked.length);
      scalePetals(baked, t.mask, t.centre, 1.8, out);
      let petals = 0;
      for (let i = 0; i < t.mask.length; i++) {
        const j = i * 3;
        const petal = t.mask[i] === MASK.petalA || t.mask[i] === MASK.petalB;
        if (!petal) {
          expect(out.subarray(j, j + 3)).toEqual(baked.subarray(j, j + 3));
          continue;
        }
        petals++;
        const c = t.centre.subarray(j, j + 3);
        // The head centre sits up the stem, inside its blob (0.08 m petals on stems 0.25-0.5 m).
        expect(c[1]!).toBeGreaterThan(0.2);
        expect(Math.hypot(baked[j]! - c[0]!, baked[j + 1]! - c[1]!, baked[j + 2]! - c[2]!)).toBeLessThan(0.15);
        for (let k = 0; k < 3; k++) expect(out[j + k]! - c[k]!).toBeCloseTo((baked[j + k]! - c[k]!) * 1.8, 5);
      }
      expect(petals).toBeGreaterThan(0);
      scalePetals(baked, t.mask, t.centre, 1, out);
      expect(colourHash(out)).toBe(colourHash(baked));
      expect(out).toEqual(baked);
    }
  });

  it('the applier: late winter scales the flower templates once (one upload, bounds once), every other phase restores the baked positions', () => {
    resetSeasonTemplates();
    const t = bushTemplate('flowers', 0);
    const colour = colours(t);
    const position = (t.geo.attributes.position!.array as Float32Array).slice();
    const posBaked = position.slice();
    let uploads = 0;
    let bounds = 0;
    registerSeasonTemplate({
      key: 'flowers0',
      kind: 'flowers',
      variant: 0,
      colour,
      baked: colour.slice(),
      mask: t.mask,
      shade: t.shade,
      upload: () => uploads++,
      petals: { position, baked: posBaked, centre: t.centre, upload: () => uploads++, bounds: () => bounds++ },
    });
    let meshBounds = 0;
    const mesh = { visible: true, count: 8, computeBoundingSphere: () => meshBounds++ };
    registerFlowerMesh(mesh, 8);
    apply('summer', 0.5);
    expect(uploads).toBe(1); // summer colours (the plain copy); positions untouched at scale 1
    expect(bounds).toBe(0);
    expect(seasonLookSnapshot().templates.flowers0).toMatchObject({ posBaked: colourHash(posBaked), posNow: colourHash(posBaked) });
    apply('late_winter', 0.5);
    expect(uploads).toBe(3); // colours + positions
    expect(bounds).toBe(1);
    expect(meshBounds).toBe(1);
    expect(mesh).toMatchObject({ visible: true, count: 4 });
    let snap = seasonLookSnapshot();
    expect(snap.petalScale).toBe(SNOWDROP_SCALE);
    expect(snap.templates.flowers0!.posNow).not.toBe(snap.templates.flowers0!.posBaked);
    // Another step of late winter: nothing rewritten.
    apply('late_winter', 0.9);
    expect([uploads, bounds]).toEqual([3, 1]);
    apply('summer', 0.5);
    expect(position).toEqual(posBaked);
    expect(colour).toEqual(t.geo.attributes.color!.array);
    expect([uploads, bounds, meshBounds]).toEqual([5, 2, 2]);
    snap = seasonLookSnapshot();
    expect(snap.petalScale).toBe(1);
    expect(snap.templates.flowers0!.posNow).toBe(snap.templates.flowers0!.posBaked);
    expect(snap.winterLook).toBe('cool');
    // Hard constraint 3: instance counts change only through the share; the capacity never.
    expect(snap.flowerInstances).toEqual({ drawn: 8, total: 8 });
    resetSeasonTemplates();
  });
});

describe('Brief TQ: town templates (synthetic)', () => {
  /** A fake colour attribute: 10 vertices, ranges at 1-2 (bloom), 3 (bloomLeaf), 6-7 (bedBloom). */
  function fake() {
    const array = new Float32Array(30).map((_, i) => 0.1 + (i % 7) * 0.05);
    const calls: [number, number][] = [];
    const attribute = { array, needsUpdate: false, addUpdateRange: (s: number, c: number) => void calls.push([s, c]) };
    const ranges = [
      { tag: 'bloom' as const, start: 1, count: 2 },
      { tag: 'bloomLeaf' as const, start: 3, count: 1 },
      { tag: 'bedBloom' as const, start: 6, count: 2 },
    ];
    return { attribute, calls, ranges, before: array.slice() };
  }
  const run = (phase: SeasonPhase, progress: number) => {
    for (let i = 0; i < 20; i++) {
      seasonLookFrame(phase, progress);
      if (seasonLookSnapshot().town.pending === null) return;
    }
  };

  it('townTemplate copies only the tagged ranges, in range order', () => {
    const f = fake();
    const t = townTemplate('x:plant', f.attribute, f.ranges);
    expect(t.kind).toBe('town');
    expect(Array.from(t.offsets)).toEqual([0, 6, 9]);
    expect(Array.from(t.baked)).toEqual([...f.before.slice(3, 9), ...f.before.slice(9, 12), ...f.before.slice(18, 24)]);
  });

  it('bare: petals and berries / mulch / darker leaves; untagged vertices untouched; only tagged ranges uploaded; summer restores exactly', () => {
    const f = fake();
    const t = townTemplate('x:plant', f.attribute, f.ranges);
    resetSeasonTemplates();
    setTownTemplates([t]);
    expect(seasonLookFrame(null, 0)).toBe(false);
    expect(f.calls).toEqual([]);
    expect(seasonLookSnapshot().town.stage).toBeNull();
    run('deep_winter', 0.5);
    const snap = seasonLookSnapshot().town;
    expect(snap.stage).toBe('bare');
    expect(snap.chunks['x:plant']!.colour).not.toBe(snap.chunks['x:plant']!.baked);
    const a = f.attribute.array;
    for (const i of [0, 4, 5, 8, 9]) for (let k = 0; k < 3; k++) expect(a[i * 3 + k]).toBe(f.before[i * 3 + k]);
    // leaf: baked × the bare multiplier
    const leaf = bloomPalette('bare').leaf;
    expect(a[9]).toBeCloseTo(f.before[9]! * leaf.r, 6);
    // ground bed: mulch (linear), times a per-range shade
    const mulch = new Color(bloomPalette('bare').bedPetal!);
    expect(a[18]! / a[20]!).toBeCloseTo(mulch.r / mulch.b, 4);
    // uploads: the adjacent bloom + leaf ranges as one, the bed as another, nothing else
    expect(f.calls).toEqual([
      [3, 9],
      [18, 6],
    ]);
    expect(f.attribute.needsUpdate).toBe(true);
    run('summer', 0.5);
    expect(Array.from(f.attribute.array)).toEqual(Array.from(f.before));
    expect(seasonLookSnapshot().town.chunks['x:plant']!.colour).toBe(colourHash(f.before));
    setTownTemplates([]);
  });

  it('a stage that does not change writes nothing', () => {
    const f = fake();
    setTownTemplates([townTemplate('x:plant', f.attribute, f.ranges)]);
    run('summer', 0.2);
    expect(f.calls).toEqual([]);
    run('late_winter', 0.1);
    const n = f.calls.length;
    expect(n).toBeGreaterThan(0);
    run('late_winter', 0.9);
    expect(f.calls.length).toBe(n);
    setTownTemplates([]);
  });

  it('townPetalColour: summer → null; berries only in bare and by index (deterministic); leaves never', () => {
    const bare = bloomPalette('bare');
    expect(townPetalColour('bloom', 3, bloomPalette('summer'))).toBeNull();
    expect(townPetalColour('bloomLeaf', 3, bare)).toBeNull();
    const berry = new Color(bare.berry!.colour);
    let berries = 0;
    for (let i = 0; i < 2000; i++) {
      const c = townPetalColour('bloom', i, bare)!;
      expect(c).toEqual(townPetalColour('bloom', i, bare));
      if (c[0] === berry.r && c[1] === berry.g) berries++;
    }
    expect(berries / 2000).toBeGreaterThan(bare.berry!.share - 0.05);
    expect(berries / 2000).toBeLessThan(bare.berry!.share + 0.05);
    // beds in bare are all mulch
    const mulch = new Color(bare.bedPetal!);
    for (let i = 0; i < 50; i++) expect(townPetalColour('bedBloom', i, bare)).toEqual([mulch.r, mulch.g, mulch.b]);
  });
});
