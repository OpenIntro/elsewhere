/** Brief GA: the pure form check shared by the posting form and the server. */
import { describe, expect, it } from 'vitest';
import { CONFIG, GATHERING_PLACES, gatheringWindow, roundGatheringStart, validateGathering, type GatheringPlace } from '../src/index.js';

const MIN = 60_000;
const NOW = Date.UTC(2026, 11, 3, 18, 2, 30); // not on a step
const STEP = 5 * MIN;
const ok = { title: 'Piano night', place: 'cafe' as GatheringPlace };
const at = (minutesAhead: number) => Math.round((NOW + minutesAhead * MIN) / STEP) * STEP;

describe('validateGathering: time window', () => {
  it('lead edge: at least 15 minutes ahead', () => {
    const { earliest } = gatheringWindow(NOW);
    expect(earliest - NOW).toBeGreaterThanOrEqual(15 * MIN);
    expect(earliest - NOW).toBeLessThan(20 * MIN);
    expect(validateGathering({ ...ok, startsAt: earliest }, NOW)).toBeNull();
    expect(validateGathering({ ...ok, startsAt: earliest - STEP }, NOW)).toBe('time');
    // Exactly the lead (on a step) is allowed.
    const onStep = Date.UTC(2026, 11, 3, 18, 0, 0);
    expect(validateGathering({ ...ok, startsAt: onStep + 15 * MIN }, onStep)).toBeNull();
    expect(validateGathering({ ...ok, startsAt: onStep + 15 * MIN }, onStep + 1)).toBe('time');
  });

  it('horizon edge: at most 7 days ahead', () => {
    const onStep = Date.UTC(2026, 11, 3, 18, 0, 0);
    const seven = onStep + 7 * 24 * 60 * MIN;
    expect(validateGathering({ ...ok, startsAt: seven }, onStep)).toBeNull();
    expect(validateGathering({ ...ok, startsAt: seven + STEP }, onStep)).toBe('time');
    expect(validateGathering({ ...ok, startsAt: seven }, onStep - 1)).toBe('time');
    const { latest } = gatheringWindow(NOW);
    expect(validateGathering({ ...ok, startsAt: latest }, NOW)).toBeNull();
    expect(validateGathering({ ...ok, startsAt: latest + STEP }, NOW)).toBe('time');
  });

  it('step: whole multiples of 5 minutes (UTC); rounding goes to the nearest step', () => {
    expect(validateGathering({ ...ok, startsAt: at(60) + MIN }, NOW)).toBe('time');
    expect(validateGathering({ ...ok, startsAt: at(60) + 1 }, NOW)).toBe('time');
    expect(roundGatheringStart(at(60) + 2 * MIN)).toBe(at(60));
    expect(roundGatheringStart(at(60) + 3 * MIN)).toBe(at(60) + STEP);
    expect(validateGathering({ ...ok, startsAt: roundGatheringStart(at(60) + 2 * MIN) }, NOW)).toBeNull();
  });

  it('past, NaN, Infinity, strings and floats are refused', () => {
    for (const startsAt of [at(-30), Number.NaN, Infinity, -Infinity, 1.5, '2026-12-04' as unknown as number, null as unknown as number]) {
      expect(validateGathering({ ...ok, startsAt }, NOW)).toBe('time');
    }
  });

  it('uses the given numbers (the server env: lead 1, duration 2)', () => {
    const cfg = { ...CONFIG.gatherings, leadMinutes: 1 };
    const onStep = Date.UTC(2026, 11, 3, 18, 0, 0);
    expect(validateGathering({ ...ok, startsAt: onStep + 5 * MIN }, onStep, cfg)).toBeNull();
    expect(validateGathering({ ...ok, startsAt: onStep + 5 * MIN }, onStep)).toBe('time');
    expect(gatheringWindow(onStep + 30_000, cfg).earliest).toBe(onStep + 5 * MIN);
  });
});

describe('validateGathering: title and place', () => {
  const t = at(60);
  it('title after trim: non-empty, at most 48 characters (code points)', () => {
    expect(validateGathering({ ...ok, title: '   ', startsAt: t }, NOW)).toBe('title');
    expect(validateGathering({ ...ok, title: '', startsAt: t }, NOW)).toBe('title');
    expect(validateGathering({ ...ok, title: 'x'.repeat(48), startsAt: t }, NOW)).toBeNull();
    expect(validateGathering({ ...ok, title: ` ${'x'.repeat(48)}  `, startsAt: t }, NOW)).toBeNull();
    expect(validateGathering({ ...ok, title: 'x'.repeat(49), startsAt: t }, NOW)).toBe('title');
    expect(validateGathering({ ...ok, title: '🎹'.repeat(48), startsAt: t }, NOW)).toBeNull();
    expect(validateGathering({ ...ok, title: 7 as unknown as string, startsAt: t }, NOW)).toBe('title');
  });

  it('places: the seven, nothing else', () => {
    expect(GATHERING_PLACES).toEqual(['town_square', 'cafe', 'town_hall', 'workshop', 'waterfront', 'cove_meadow', 'home']);
    for (const place of GATHERING_PLACES) expect(validateGathering({ ...ok, place, startsAt: t }, NOW)).toBeNull();
    for (const place of ['the_unknown', 'woods', 'general_store', '', 'CAFE', 'home ']) expect(validateGathering({ ...ok, place: place as GatheringPlace, startsAt: t }, NOW)).toBe('place');
  });

  it('config matches the binding numbers', () => {
    expect(CONFIG.gatherings).toEqual({ titleMax: 48, leadMinutes: 15, horizonDays: 7, durationMinutes: 60, stepMinutes: 5, maxUpcomingPerProfile: 1, maxUpcomingWorld: 30, maxGoing: 200, maxGoingPerProfile: 10, minAttendance: 2, minProfileAgeMinutes: 30, attendanceTickMs: 5000, refreshMs: 30000 });
    expect(CONFIG.rateLimits.gathering).toEqual({ capacity: 4, refillPerSecond: 0.1 });
  });
});
