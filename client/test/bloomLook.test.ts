import { describe, expect, it } from 'vitest';
import { SEASON_PHASES, type SeasonPhase } from '@elsewhere/shared';
import { TOWN_BLOOMS, bloomPalette, bloomStage, type BloomStage } from '../src/world/bloomLook.js';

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
