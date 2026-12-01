/**
 * The server-clock estimator (client/src/net/clockSync.ts): a late welcome then good time-sync answers
 * converge on the true offset; a late-handled answer never pulls it back; small corrections slew, large
 * ones snap; the slewed clock never runs backwards.
 */
import { describe, expect, it } from 'vitest';
import { ClockEstimator } from '../src/net/clockSync.js';

/** The server's clock is the client's + TRUE (ms). */
const TRUE = 5_000;
const server = (clientMs: number) => clientMs + TRUE;

/**
 * One time-sync exchange: sent at `at`, the server answers after `up` ms of transit, the answer arrives after
 * `down` ms more and is handled `busy` ms after arriving (a busy page).
 */
function exchange(c: ClockEstimator, at: number, { up = 20, down = 20, busy = 0 } = {}): number {
  const serverTime = server(at + up);
  const handled = at + up + down + busy;
  c.sample(at, handled, serverTime);
  return handled;
}

describe('ClockEstimator', () => {
  it('a late welcome, then good samples: converges to the true offset (within half the round trip)', () => {
    const c = new ClockEstimator();
    let t = 1_000_000;
    // The page was busy for 6.5 s when the welcome arrived: that sample is 6.5 s behind.
    c.welcome(server(t), t + 6_500);
    t += 6_500;
    expect(c.offsetAt(t)).toBeCloseTo(TRUE - 6_500, 6);
    // The first time-sync answers are handled late too, then the page settles.
    t = exchange(c, t + 500, { busy: 3_000 });
    t = exchange(c, t + 1_000, { busy: 800 });
    t = exchange(c, t + 1_500);
    t = exchange(c, t + 3_000, { up: 30, down: 10 });
    expect(Math.abs(c.target! - TRUE)).toBeLessThanOrEqual(20);
    // More than 2 s off: snapped, no slow catch-up.
    expect(Math.abs(c.offsetAt(t) - TRUE)).toBeLessThanOrEqual(20);
    expect(c.snaps).toBeGreaterThanOrEqual(1);
  });

  it('a late-handled answer later in the session does not regress the estimate', () => {
    const c = new ClockEstimator();
    let t = 2_000_000;
    c.welcome(server(t), t + 30);
    t = exchange(c, t + 500);
    const good = c.target!;
    expect(Math.abs(good - TRUE)).toBeLessThanOrEqual(20);
    // A tab in the background / a long frame: the answer is handled 4 s late.
    t = exchange(c, t + 30_000, { busy: 4_000 });
    expect(c.target).toBe(good);
    expect(Math.abs(c.offsetAt(t) - TRUE)).toBeLessThanOrEqual(20);
    // A rejoin whose welcome is read late is only a lower bound: the estimate stays.
    c.welcome(server(t), t + 5_000);
    expect(c.target).toBe(good);
  });

  it('a better sample replaces a worse one; malformed samples are ignored', () => {
    const c = new ClockEstimator();
    c.welcome(server(0), 0);
    exchange(c, 1_000, { up: 200, down: 200 });
    expect(c.bestRtt).toBe(400);
    exchange(c, 3_000, { up: 5, down: 5 });
    expect(c.bestRtt).toBe(10);
    expect(c.target).toBe(TRUE);
    expect(c.sample(10_000, 9_000, server(9_500))).toBe(false); // negative round trip
    expect(c.sample(Number.NaN, 9_000, 1)).toBe(false);
    expect(c.target).toBe(TRUE);
  });

  it('slews small corrections (no jump, never backwards) and snaps large ones', () => {
    const c = new ClockEstimator({ snapMs: 2_000, slewRate: 0.1 });
    let t = 0;
    c.welcome(server(0) - 1_000, 0); // 1 s behind: within the snap limit
    expect(c.offsetAt(0)).toBe(TRUE - 1_000);
    exchange(c, 10, { up: 0, down: 0 });
    expect(c.target).toBe(TRUE);
    // 1 s to catch up at 0.1 ms per ms: 10 s, 100 ms per real second, server time never goes backwards.
    let prevServer = -Infinity;
    let prevOffset = c.offsetAt(10);
    for (t = 10; t <= 12_000; t += 16) {
      const off = c.offsetAt(t);
      expect(off - prevOffset).toBeLessThanOrEqual(16 * 0.1 + 1e-9);
      expect(t + off).toBeGreaterThan(prevServer);
      prevServer = t + off;
      prevOffset = off;
    }
    expect(c.offsetAt(t)).toBe(TRUE);
    expect(c.snaps).toBe(0);
    // A correction backwards (a better sample 500 ms lower): slews down, server time still advances.
    const c2 = new ClockEstimator();
    c2.welcome(server(0), 0);
    c2.offsetAt(0);
    c2.sample(100, 100, server(100) - 500);
    let last = -Infinity;
    for (let u = 100; u < 10_000; u += 16) {
      const s = u + c2.offsetAt(u);
      expect(s).toBeGreaterThan(last);
      last = s;
    }
    expect(c2.offsetAt(10_000)).toBe(TRUE - 500);
    // More than 2 s off: one snap.
    const c3 = new ClockEstimator();
    c3.welcome(server(0) - 3_000, 0);
    c3.offsetAt(0);
    c3.sample(50, 50, server(50));
    expect(c3.offsetAt(51)).toBe(TRUE);
    expect(c3.snaps).toBe(1);
  });

  it('before any sample the offset is 0', () => {
    expect(new ClockEstimator().offsetAt(123)).toBe(0);
  });
});
