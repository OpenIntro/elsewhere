import { describe, expect, it } from 'vitest';
import { SEASON_PHASES, type SeasonPhase } from '@elsewhere/shared';
import { TOWN_BLOOMS, WINTER_BEDS, bloomPalette, bloomStage, winterBedsFrom, type BloomStage } from '../src/world/bloomLook.js';

const STAGES: readonly BloomStage[] = ['bare', 'snowdrop', 'crocus', 'daffodil', 'tulip', 'summer', 'aster'];
const HEX = /^#[0-9a-f]{6}$/;

describe('bloomStage', () => {
  it('maps every phase to its stage', () => {
    const want: Record<SeasonPhase, BloomStage> = {
      deep_winter: 'bare',
      late_winter: 'snowdrop',
      early_spring: 'crocus',
      spring: 'tulip',
      summer: 'summer',
      autumn: 'aster',
    };
    for (const phase of SEASON_PHASES) for (const p of [0, 0.3, 0.49]) expect(bloomStage(phase, p, 'seasonal'), `${phase} ${p}`).toBe(want[phase]);
  });

  it('early spring turns from crocus to daffodil at progress 0.5', () => {
    expect(bloomStage('early_spring', 0, 'seasonal')).toBe('crocus');
    expect(bloomStage('early_spring', 0.4999, 'seasonal')).toBe('crocus');
    expect(bloomStage('early_spring', 0.5, 'seasonal')).toBe('daffodil');
    expect(bloomStage('early_spring', 1, 'seasonal')).toBe('daffodil');
  });

  it('progress edges do not change any other phase', () => {
    for (const phase of SEASON_PHASES) {
      if (phase === 'early_spring') continue;
      expect(bloomStage(phase, 0, 'seasonal')).toBe(bloomStage(phase, 1, 'seasonal'));
    }
  });

  it("null phase and mode 'summer' give summer", () => {
    expect(bloomStage(null, 0, 'seasonal')).toBe('summer');
    expect(bloomStage(null, 0.7)).toBe('summer');
    for (const phase of SEASON_PHASES) expect(bloomStage(phase, 0.2, 'summer')).toBe('summer');
  });

  it('defaults to TOWN_BLOOMS', () => {
    expect(TOWN_BLOOMS).toBe('seasonal');
    for (const phase of SEASON_PHASES) expect(bloomStage(phase, 0.2)).toBe(bloomStage(phase, 0.2, TOWN_BLOOMS));
  });
});

describe('bloomPalette', () => {
  it("'summer' keeps the baked colours: null petals, no berries, no mulch, identity leaves", () => {
    const p = bloomPalette('summer');
    expect(p.petals).toBeNull();
    expect(p.berry).toBeNull();
    expect(p.bedPetal).toBeNull();
    expect(p.leaf).toEqual({ r: 1, g: 1, b: 1 });
  });

  it('every other stage has a non-empty hex petal list and a leaf multiplier in (0, 1]', () => {
    for (const s of STAGES) {
      const p = bloomPalette(s);
      for (const k of ['r', 'g', 'b'] as const) {
        expect(p.leaf[k]).toBeGreaterThan(0);
        expect(p.leaf[k]).toBeLessThanOrEqual(1);
      }
      if (s === 'summer') continue;
      expect(p.petals, s).not.toBeNull();
      expect(p.petals!.length).toBeGreaterThan(0);
      for (const c of p.petals!) expect(c).toMatch(HEX);
    }
  });

  it("only 'bare' has berries and mulch beds, and winter leaves are darker", () => {
    for (const s of STAGES) {
      const p = bloomPalette(s);
      if (s === 'bare') {
        expect(p.berry).not.toBeNull();
        expect(p.berry!.share).toBeGreaterThan(0);
        expect(p.berry!.share).toBeLessThan(1);
        expect(p.berry!.colour).toMatch(HEX);
        expect(p.bedPetal).toMatch(HEX);
      } else {
        expect(p.berry, s).toBeNull();
        expect(p.bedPetal, s).toBeNull();
      }
    }
    const bare = bloomPalette('bare').leaf;
    expect(bare.r + bare.g + bare.b).toBeLessThan(3);
  });

  it('is stable (same object per stage)', () => {
    for (const s of STAGES) expect(bloomPalette(s)).toBe(bloomPalette(s));
  });
});

/** sRGB hex → [r, g, b] in 0..1 and its relative luminance (enough to compare two colours' lightness). */
const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
const luma = (hex: string): number => {
  const [r, g, b] = rgb(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

describe('winter beds (cycle 12, Brief WB)', () => {
  it("defaults to 'mulch': every palette is today's, and the mulch bare palette holds its cycle 11 values", () => {
    expect(WINTER_BEDS).toBe('mulch');
    for (const s of STAGES) {
      expect(bloomPalette(s, 'mulch'), s).toBe(bloomPalette(s));
      expect(bloomPalette(s, WINTER_BEDS), s).toBe(bloomPalette(s));
    }
    expect(bloomPalette('bare')).toEqual({
      petals: ['#3f5f3c', '#4a6b42', '#365536'],
      berry: { share: 0.3, colour: '#b3262e' },
      bedPetal: '#5b4535',
      leaf: { r: 0.68, g: 0.76, b: 0.74 },
    });
  });

  it("'frost' changes only the bare stage; every other stage is the very same palette", () => {
    for (const s of STAGES) {
      if (s === 'bare') expect(bloomPalette(s, 'frost')).not.toBe(bloomPalette(s, 'mulch'));
      else expect(bloomPalette(s, 'frost'), s).toBe(bloomPalette(s, 'mulch'));
    }
    expect(bloomPalette('bare', 'frost')).toBe(bloomPalette('bare', 'frost'));
  });

  it('frost: pale straw beds, dark holly sprigs, at most 8 % deep-red berries, cooler leaves', () => {
    const f = bloomPalette('bare', 'frost');
    const m = bloomPalette('bare', 'mulch');
    // beds: a pale straw, far lighter than the mulch, warm (r ≥ g > b)
    expect(f.bedPetal).toMatch(HEX);
    expect(luma(f.bedPetal!)).toBeGreaterThan(0.5);
    expect(luma(f.bedPetal!)).toBeGreaterThan(luma(m.bedPetal!) + 0.3);
    const [br, bg, bb] = rgb(f.bedPetal!);
    expect(br).toBeGreaterThanOrEqual(bg);
    expect(bg).toBeGreaterThan(bb);
    // boxes and the cart: dark green sprigs (green dominant, darker than the mulch look's)
    expect(f.petals!.length).toBeGreaterThan(0);
    for (const c of f.petals!) {
      expect(c).toMatch(HEX);
      const [r, g, b] = rgb(c);
      expect(g).toBeGreaterThan(r);
      expect(g).toBeGreaterThan(b);
      expect(luma(c)).toBeLessThan(0.35);
    }
    const mean = (l: readonly string[]) => l.reduce((a, c) => a + luma(c), 0) / l.length;
    expect(mean(f.petals!)).toBeLessThan(mean(m.petals!));
    // berries: a few, deep red
    expect(f.berry!.share).toBeGreaterThan(0);
    expect(f.berry!.share).toBeLessThanOrEqual(0.08);
    expect(f.berry!.colour).toMatch(HEX);
    const [rr, rg, rb] = rgb(f.berry!.colour);
    expect(rr).toBeGreaterThan(2 * Math.max(rg, rb));
    expect(luma(f.berry!.colour)).toBeLessThan(luma(m.berry!.colour));
    // leaves: a multiplier in (0, 1], cooler than the mulch look's (blue over red raised)
    for (const k of ['r', 'g', 'b'] as const) {
      expect(f.leaf[k]).toBeGreaterThan(0);
      expect(f.leaf[k]).toBeLessThanOrEqual(1);
    }
    expect(f.leaf.b / f.leaf.r).toBeGreaterThan(m.leaf.b / m.leaf.r);
  });

  it('winterBedsFrom: frost, mulch, junk, absent', () => {
    expect(winterBedsFrom('?winterBeds=frost')).toBe('frost');
    expect(winterBedsFrom('?winterBeds=mulch')).toBe('mulch');
    expect(winterBedsFrom('?autojoin=1&winterBeds=frost&gfx=phone')).toBe('frost');
    expect(winterBedsFrom('winterBeds=mulch')).toBe('mulch');
    for (const junk of ['?winterBeds=', '?winterBeds=FROST', '?winterBeds=snow', '?winterBeds=frost%20', '?winterbeds=frost', '?winterBeds=1'])
      expect(winterBedsFrom(junk), junk).toBeNull();
    for (const absent of ['', '?', '?autojoin=1', '?frost'])
      expect(winterBedsFrom(absent), absent).toBeNull();
  });
});
