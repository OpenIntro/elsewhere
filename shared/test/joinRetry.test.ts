/**
 * Cycle 11 (Brief JR): the shared-address join helpers (shared/src/joinRetry.ts) — the wait the server names in a
 * matchmake 429, and the page's jittered wait before the next attempt.
 */
import { describe, expect, it } from 'vitest';
import { JOIN_429_BUDGET_MS, joinRetryAfterMs, joinRetryDelayMs } from '../src/index.js';

const NEW_TEXT = (n: number) => `rate_limited: too many join attempts from this address; try again in ${n} s`;

describe('joinRetryAfterMs', () => {
  it('reads the named wait of the new 429 text, in ms', () => {
    expect(joinRetryAfterMs(NEW_TEXT(2))).toBe(2000);
    expect(joinRetryAfterMs(NEW_TEXT(1))).toBe(1000);
    expect(joinRetryAfterMs(NEW_TEXT(37))).toBe(37_000);
    expect(joinRetryAfterMs(NEW_TEXT(0))).toBe(0);
  });

  it('the old text names no wait: null', () => {
    expect(joinRetryAfterMs('rate_limited: too many join attempts from this address; try again shortly')).toBeNull();
  });

  it('junk: null', () => {
    for (const junk of ['', 'Failed to fetch', 'protocol_mismatch: server 1, client 999', 'banned', 'try again in 5 s', 'rate_limited: too many join attempts; try again in -3 s', 'rate_limited: too many join attempts; try again in x s', 'rate_limited: too many join attempts; try again in 5 seconds'])
      expect(joinRetryAfterMs(junk)).toBeNull();
    expect(joinRetryAfterMs(undefined as unknown as string)).toBeNull();
  });
});

describe('joinRetryDelayMs', () => {
  const rands = Array.from({ length: 101 }, (_, i) => i / 100);

  it('>= the named wait, >= 2 s, <= 15 s, jitter within x1 to x2.5 of max(named, 2 s)', () => {
    for (const named of [null, 0, 500, 1000, 2000, 3000, 5000, 6000, 10_000, 15_000])
      for (const attempt of [0, 1, 5, 30])
        for (const r of rands) {
          const d = joinRetryDelayMs(attempt, named, r);
          const base = Math.max(named ?? 0, 2000);
          expect(d).toBeGreaterThanOrEqual(2000);
          expect(d).toBeGreaterThanOrEqual(named ?? 0);
          expect(d).toBeLessThanOrEqual(15_000);
          expect(d).toBeGreaterThanOrEqual(base);
          expect(d).toBeLessThanOrEqual(Math.min(15_000, base * 2.5));
        }
  });

  it('the formula: max(named, 2 s) x (1 + rand x 1.5), capped at 15 s', () => {
    expect(joinRetryDelayMs(0, null, 0)).toBe(2000);
    expect(joinRetryDelayMs(0, null, 1)).toBe(5000);
    expect(joinRetryDelayMs(3, 2000, 0.5)).toBe(3500);
    expect(joinRetryDelayMs(0, 1000, 0.5)).toBe(3500);
    expect(joinRetryDelayMs(0, 4000, 1)).toBe(10_000);
    expect(joinRetryDelayMs(0, 8000, 1)).toBe(15_000);
    expect(joinRetryDelayMs(0, 60_000, 0)).toBe(15_000);
  });

  it('pure: the same inputs give the same wait; rand outside [0, 1] or not a number is clamped', () => {
    expect(joinRetryDelayMs(2, 2000, 0.3)).toBe(joinRetryDelayMs(2, 2000, 0.3));
    expect(joinRetryDelayMs(0, 2000, -1)).toBe(2000);
    expect(joinRetryDelayMs(0, 2000, 7)).toBe(5000);
    expect(joinRetryDelayMs(0, 2000, Number.NaN)).toBe(2000);
    expect(joinRetryDelayMs(0, Number.NaN, 0)).toBe(2000);
  });

  it('the budget is 90 s', () => {
    expect(JOIN_429_BUDGET_MS).toBe(90_000);
  });
});
