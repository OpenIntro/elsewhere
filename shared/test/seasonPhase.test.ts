/**
 * Cycle 09 (interface commit SW-0, 4.1.1): the land's season phase by the server's UTC date.
 */
import { describe, expect, it } from 'vitest';
import { SEASON_MID_PHASE, SEASON_PHASES, parseSeasonPhase, phaseSeason, seasonAt, seasonPhaseAt, type SeasonPhase } from '../src/weather.js';

const HOUR = 3_600_000;

/** [phase, start month (0-based), start day] for every phase start in a year. */
const STARTS: [SeasonPhase, number, number][] = [
  ['late_winter', 1, 15],
  ['early_spring', 2, 1],
  ['spring', 3, 1],
  ['summer', 5, 1],
  ['autumn', 8, 1],
  ['deep_winter', 11, 1],
];
const BEFORE: Record<SeasonPhase, SeasonPhase> = {
  late_winter: 'deep_winter',
  early_spring: 'late_winter',
  spring: 'early_spring',
  summer: 'spring',
  autumn: 'summer',
  deep_winter: 'autumn',
};

describe('seasonPhaseAt', () => {
  for (const year of [2026, 2027, 2028]) {
    for (const [phase, m, d] of STARTS) {
      it(`${year}: ${phase} starts ${d}/${m + 1} 00:00 UTC (−1 ms / 0 / +1 ms)`, () => {
        const t = Date.UTC(year, m, d);
        const before = seasonPhaseAt(t - 1);
        expect(before.phase).toBe(BEFORE[phase]);
        expect(before.progress).toBeGreaterThan(0.9999);
        expect(before.progress).toBeLessThan(1);
        expect(seasonPhaseAt(t)).toEqual({ phase, progress: 0 });
        const after = seasonPhaseAt(t + 1);
        expect(after.phase).toBe(phase);
        expect(after.progress).toBeGreaterThan(0);
        expect(after.progress).toBeLessThan(1e-6);
      });
    }
  }

  it('deep_winter spans the year boundary, linear in time', () => {
    const start = Date.UTC(2026, 11, 1);
    const end = Date.UTC(2027, 1, 15);
    expect(seasonPhaseAt(Date.UTC(2027, 0, 1))).toEqual({ phase: 'deep_winter', progress: (Date.UTC(2027, 0, 1) - start) / (end - start) });
    expect(seasonPhaseAt(start + (end - start) / 2).progress).toBeCloseTo(0.5, 12);
    expect(seasonPhaseAt(Date.UTC(2026, 11, 31, 23, 59, 59, 999)).phase).toBe('deep_winter');
  });

  it('leap year 2028: late_winter includes 29 February and ends 1 March', () => {
    expect(seasonPhaseAt(Date.UTC(2028, 1, 29, 12)).phase).toBe('late_winter');
    expect(seasonPhaseAt(Date.UTC(2028, 2, 1) - 1).phase).toBe('late_winter');
    expect(seasonPhaseAt(Date.UTC(2028, 2, 1)).phase).toBe('early_spring');
    // 15 days in 2028 (15 Feb – 29 Feb), 14 in 2027: progress is linear over each.
    expect(seasonPhaseAt(Date.UTC(2028, 1, 22, 12)).progress).toBeCloseTo(0.5, 12);
    expect(seasonPhaseAt(Date.UTC(2027, 1, 22)).progress).toBeCloseTo(0.5, 12);
  });

  it('progress runs 0 → 1 inside every phase', () => {
    let last: { phase: SeasonPhase; progress: number } | null = null;
    for (let t = Date.UTC(2027, 0, 1); t < Date.UTC(2028, 0, 1); t += 6 * HOUR) {
      const s = seasonPhaseAt(t);
      expect(s.progress).toBeGreaterThanOrEqual(0);
      expect(s.progress).toBeLessThan(1);
      if (last && last.phase === s.phase) expect(s.progress).toBeGreaterThan(last.progress);
      last = s;
    }
  });

  it('invariant: phaseSeason(seasonPhaseAt(t).phase) === seasonAt(t) for every hour of 2027 and 2028', () => {
    let bad = 0;
    let n = 0;
    const seen = new Set<SeasonPhase>();
    for (let t = Date.UTC(2027, 0, 1); t < Date.UTC(2029, 0, 1); t += HOUR) {
      const p = seasonPhaseAt(t).phase;
      seen.add(p);
      if (phaseSeason(p) !== seasonAt(t)) bad++;
      n++;
    }
    expect(n).toBe((365 + 366) * 24);
    expect(bad).toBe(0);
    expect([...seen].sort()).toEqual([...SEASON_PHASES].sort());
  });
});

describe('phaseSeason / SEASON_MID_PHASE', () => {
  it('maps each phase to its season, and each season to a phase of itself', () => {
    expect(SEASON_PHASES.map(phaseSeason)).toEqual(['winter', 'winter', 'spring', 'spring', 'summer', 'autumn']);
    expect(SEASON_MID_PHASE).toEqual({ winter: 'deep_winter', spring: 'spring', summer: 'summer', autumn: 'autumn' });
    for (const [season, phase] of Object.entries(SEASON_MID_PHASE)) expect(phaseSeason(phase)).toBe(season);
  });
});

describe('parseSeasonPhase', () => {
  it('accepts the six names in any case, trimmed', () => {
    for (const p of SEASON_PHASES) {
      expect(parseSeasonPhase(p)).toBe(p);
      expect(parseSeasonPhase(p.toUpperCase())).toBe(p);
      expect(parseSeasonPhase(`  ${p[0]!.toUpperCase()}${p.slice(1)}\t`)).toBe(p);
    }
  });
  it('refuses everything else', () => {
    for (const raw of [undefined, null, '', ' ', 'winter', 'spring ish', 'deep winter', 'deep-winter', 'deepwinter', 'summer:1', 'autumn,', 'early_spring_', '0', 'constructor', 'toString', '__proto__']) {
      expect(parseSeasonPhase(raw as string | undefined | null)).toBeNull();
    }
    expect(parseSeasonPhase(42 as unknown as string)).toBeNull();
  });
});
