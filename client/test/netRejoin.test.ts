/**
 * Fresh rejoin after the server went away (client/src/net/connection.ts): once the health probe
 * sees the server again, the client must actually try to join — not re-arm its backoff timer
 * (which the next probe then cancelled again, forever: clients stayed "reconnecting" after a
 * server restart longer than ~1.5 s, found by the faster headless suites).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const health = vi.fn(async () => ({ ok: true }));
const guestSession = vi.fn(async () => {
  throw new Error('still starting');
});
vi.mock('../src/net/rest.js', () => ({
  RestError: class RestError extends Error {
    status = 0;
  },
  rest: { health: () => health(), guestSession: () => guestSession() },
  setAuthToken: () => undefined,
}));

describe('NetClient fresh rejoin', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    health.mockClear();
    guestSession.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a long backoff joins as soon as the health probe answers, and keeps retrying with backoff', async () => {
    const { NetClient } = await import('../src/net/connection.js');
    const c = new NetClient() as unknown as { rejoinAttempt: number; scheduleRejoin(): void };
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    // Third attempt: base delay 2 s (> 1.5 s), so the 1 s health probe runs alongside the timer.
    c.rejoinAttempt = 2;
    c.scheduleRejoin();
    await vi.advanceTimersByTimeAsync(1_100);
    expect(health).toHaveBeenCalled();
    // The probe answered: the join was attempted right away (guestSession is the first step of a join).
    expect(guestSession).toHaveBeenCalledTimes(1);
    // Each failure schedules the next attempt with the (growing) backoff; attempts keep coming.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(guestSession.mock.calls.length).toBeGreaterThanOrEqual(4);
  });
});
