/**
 * Cycle 11 (JR-2): client/src/net/rest.ts carries a 429's Retry-After (seconds) on RestError as `retryAfterMs`, so a
 * busy guest-session POST waits at least what the server named; anything else leaves it null.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RestError, rest } from '../src/net/rest.js';

const answer = (status: number, headers: Record<string, string>, body: unknown) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })));

describe('RestError.retryAfterMs', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('a 429 with Retry-After: 5 → 5000 ms, with the status, code and message as before', async () => {
    answer(429, { 'retry-after': '5' }, { error: { code: 'rate_limited', message: 'too many new guests from this address; try again in 5 s' } });
    const err = (await rest.guestSession({}).catch((e: unknown) => e)) as RestError;
    expect(err).toBeInstanceOf(RestError);
    expect([err.status, err.code, err.message, err.retryAfterMs]).toEqual([429, 'rate_limited', 'too many new guests from this address; try again in 5 s', 5000]);
  });

  it('no header, a date or junk → null', async () => {
    for (const headers of [{}, { 'retry-after': 'Wed, 21 Oct 2026 07:28:00 GMT' }, { 'retry-after': '-3' }, { 'retry-after': 'soon' }]) {
      answer(500, headers, { error: { code: 'internal', message: 'boom' } });
      const err = (await rest.guestSession({}).catch((e: unknown) => e)) as RestError;
      expect(err.status).toBe(500);
      expect(err.retryAfterMs).toBeNull();
    }
  });
});
