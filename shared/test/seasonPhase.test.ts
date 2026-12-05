/**
 * Cycle 09 (Brief TW): the season phase calendar (shared/src/weather.ts `seasonPhaseAt`), the SEASON_FORCE
 * mapping and the phase force parser.
 */
import { describe, expect, it } from 'vitest';
import { SEASONS, SEASON_PHASES, isSeasonPhase, parseSeasonPhaseForce, seasonAt, seasonPhaseAt, seasonPhaseForSeason, type SeasonPhase } from '../src/index.js';

const utc = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0, ms = 0) => Date.UTC(y, mo - 1, d, h, mi, s, ms);
const LAST = (t: number) => t - 1; // the last millisecond before t

describe('seasonPhaseAt', () => {
  it('exports the six phases in calendar order from December', () => {
    expect(SEASON_PHASES).toEqual(['deep_winter', 'late_winter', 'early_spring', 'spring', 'summer', 'autumn']);
    for (const p of SEASON_PHASES) expect(isSeasonPhase(p)).toBe(true);
    expect(isSeasonPhase('winter')).toBe(false);
    expect(isSeasonPhase(3)).toBe(false);
  });

  // [first instant of the phase, its end (exclusive), phase]
  const bounds: [number, number, SeasonPhase][] = [
    [utc(2026, 12, 1), utc(2027, 2, 15), 'deep_winter'],
    [utc(2027, 2, 15), utc(2027, 3, 1), 'late_winter'],
    [utc(2027, 3, 1), utc(2027, 4, 1), 'early_spring'],
    [utc(2027, 4, 1), utc(2027, 6, 1), 'spring'],
    [utc(2027, 6, 1), utc(2027, 9, 1), 'summer'],
    [utc(2027, 9, 1), utc(2027, 12, 1), 'autumn'],
  ];

  it('every boundary, to the millisecond, with progress 0 at the start and → 1 at the last instant', () => {
    for (const [start, end, phase] of bounds) {
      const a = seasonPhaseAt(start);
      expect(a, `${phase} start`).toEqual({ phase, progress: 0 });
      const z = seasonPhaseAt(LAST(end));
      expect(z.phase, `${phase} last ms`).toBe(phase);
      expect(z.progress).toBeGreaterThan(0.9999999);
      expect(z.progress).toBeLessThan(1);
      // the next phase starts exactly at `end`
      expect(seasonPhaseAt(end).phase).not.toBe(phase);
      expect(seasonPhaseAt(end).progress).toBe(0);
      // the middle
      expect(seasonPhaseAt((start + end) / 2).progress).toBeCloseTo(0.5, 9);
    }
  });

  it('deep winter spans the new year (14 Feb is still deep winter, 15 Feb late winter)', () => {
    expect(seasonPhaseAt(utc(2026, 12, 31, 23, 59, 59, 999)).phase).toBe('deep_winter');
    expect(seasonPhaseAt(utc(2027, 1, 1)).phase).toBe('deep_winter');
    expect(seasonPhaseAt(utc(2027, 2, 14, 23, 59, 59, 999)).phase).toBe('deep_winter');
    expect(seasonPhaseAt(utc(2027, 2, 15)).phase).toBe('late_winter');
    // the same instant reached from either side of the new year gives one continuous progress
    const days = (utc(2027, 2, 15) - utc(2026, 12, 1)) / 86_400_000;
    expect(seasonPhaseAt(utc(2027, 1, 1)).progress).toBeCloseTo(31 / days, 9);
    expect(seasonPhaseAt(utc(2026, 12, 5)).progress).toBeCloseTo(4 / days, 9);
  });

  it('29 February in a leap year is late winter, and the leap day lengthens late winter', () => {
    expect(seasonPhaseAt(utc(2028, 2, 29, 12)).phase).toBe('late_winter');
    expect(seasonPhaseAt(utc(2028, 3, 1)).phase).toBe('early_spring');
    expect(seasonPhaseAt(utc(2028, 3, 1)).progress).toBe(0);
    // 15 Feb .. 1 Mar = 15 days in 2028 (leap), 14 in 2027
    expect(seasonPhaseAt(utc(2028, 2, 29)).progress).toBeCloseTo(14 / 15, 9);
    expect(seasonPhaseAt(utc(2027, 2, 28)).progress).toBeCloseTo(13 / 14, 9);
    // deep winter into a leap year: 1 Dec 2027 .. 15 Feb 2028 = 76 days, as in other years
    expect(seasonPhaseAt(utc(2028, 2, 14, 12)).phase).toBe('deep_winter');
  });

  it('agrees with the season on every day of a year except where the finer phases split winter and spring', () => {
    const main: Record<SeasonPhase, string> = { deep_winter: 'winter', late_winter: 'winter', early_spring: 'spring', spring: 'spring', summer: 'summer', autumn: 'autumn' };
    for (let t = utc(2027, 1, 1, 12); t < utc(2028, 1, 1); t += 86_400_000) expect(main[seasonPhaseAt(t).phase]).toBe(seasonAt(t));
  });

  it('progress is monotonic inside a phase and in 0..1', () => {
    let prev = seasonPhaseAt(utc(2027, 1, 1));
    for (let t = utc(2027, 1, 1, 6); t < utc(2028, 1, 1); t += 6 * 3_600_000) {
      const s = seasonPhaseAt(t);
      expect(s.progress).toBeGreaterThanOrEqual(0);
      expect(s.progress).toBeLessThan(1);
      if (s.phase === prev.phase) expect(s.progress).toBeGreaterThan(prev.progress);
      prev = s;
    }
  });
});

describe('the force mapping and parser', () => {
  it('SEASON_FORCE maps to the middle of the season main phase', () => {
    expect(seasonPhaseForSeason('winter')).toEqual({ phase: 'deep_winter', progress: 0.5 });
    expect(seasonPhaseForSeason('spring')).toEqual({ phase: 'spring', progress: 0.5 });
    expect(seasonPhaseForSeason('summer')).toEqual({ phase: 'summer', progress: 0.5 });
    expect(seasonPhaseForSeason('autumn')).toEqual({ phase: 'autumn', progress: 0.5 });
    expect(SEASONS.map((s) => seasonPhaseForSeason(s).phase).every(isSeasonPhase)).toBe(true);
  });

  it('parses a phase name (the middle) or name:progress (clamped), refuses anything else', () => {
    expect(parseSeasonPhaseForce('deep_winter')).toEqual({ phase: 'deep_winter', progress: 0.5 });
    expect(parseSeasonPhaseForce(' Early_Spring ')).toEqual({ phase: 'early_spring', progress: 0.5 });
    expect(parseSeasonPhaseForce('spring:0.2')).toEqual({ phase: 'spring', progress: 0.2 });
    expect(parseSeasonPhaseForce('autumn:7')).toEqual({ phase: 'autumn', progress: 1 });
    expect(parseSeasonPhaseForce('autumn:-1')).toEqual({ phase: 'autumn', progress: 0 });
    for (const bad of ['', 'winter', 'spring:', 'spring:x', 'spring:0.2:1', 'late-winter', null, undefined]) expect(parseSeasonPhaseForce(bad as string)).toBeNull();
  });
});
