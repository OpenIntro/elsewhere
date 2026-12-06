/**
 * Per-address limits on the websocket join path, behind a proxy (TRUST_PROXY on):
 * - a join without a valid token makes a guest only with a token from the same per-address
 *   `auth` bucket as POST /api/session/guest, whatever the client puts first in X-Forwarded-For;
 * - POST /matchmake/* is limited per address (`matchmake` 60/min, and since cycle 10 Brief MQ the seat-burst guard
 *   `matchmakeBurst`) and recovers as the buckets refill; a refused POST reserves no seat;
 * - cycle 11 Brief JR: the burst is taken first, a refused POST spends no `matchmake` token, and the 429 text names
 *   the wait in seconds (the Retry-After value) and nothing else;
 * - cycle 11 JR-2: a guest-session POST with a valid saved token spends no `auth` token; without one (or with an
 *   invalid one) it spends one as before, and its 429 names the wait in seconds.
 */
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { matchMaker } from '@colyseus/core';
import { Client } from '@colyseus/sdk';
import { API, CONFIG, ROOM_NAME, type RateLimitRule } from '@elsewhere/shared';
import { RateLimiter } from '../src/moderation/rateLimit.js';
import { addressKey, takeMatchmake } from '../src/http/addressLimits.js';

let base = '';
let countProfiles: () => Promise<number> = async () => 0;
let stop: () => Promise<void> = async () => {};

beforeAll(async () => {
  process.env.TRUST_PROXY = '1'; // ENV is read once at module load: set before importing the server.
  const { defineRoom, defineServer } = await import('@colyseus/core');
  const { WebSocketTransport } = await import('@colyseus/ws-transport');
  const { createApiRouter } = await import('../src/http/api.js');
  const { guardClientAddresses } = await import('../src/http/addressLimits.js');
  const { WorldRoom } = await import('../src/rooms/WorldRoom.js');
  const { initServices } = await import('../src/services.js');
  const { createPersistence } = await import('../src/persistence/index.js');
  const { ENV } = await import('../src/env.js');
  expect(ENV.trustProxy).toBe(true);
  const svc = await initServices({ persistence: createPersistence({ dataDir: 'memory://' }) });
  const transport = new WebSocketTransport();
  const server = defineServer({ rooms: { [ROOM_NAME]: defineRoom(WorldRoom) }, transport, greet: false, gracefullyShutdown: false, express: (app) => app.use(createApiRouter()) });
  await server.listen(0);
  guardClientAddresses(transport.server!, ENV.trustProxy);
  base = `http://localhost:${(transport.server!.address() as AddressInfo).port}`;
  countProfiles = async () => {
    const rows = await svc.persistence.sql.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM profiles', []);
    return Number(rows[0]!.n);
  };
  stop = async () => {
    await server.gracefullyShutdown(false);
    svc.gazette.stop();
    await svc.persistence.close();
  };
}, 60_000);
afterAll(() => stop(), 60_000);

let n = 0;
/** The proxy appended `last`; everything before it is the client's own (rotating) invention. */
const xff = (last: string) => `198.18.${(++n >> 8) & 255}.${n & 255}, ${last}`;

async function join(last: string, token?: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const client = new Client(base, { headers: { 'x-forwarded-for': xff(last) } });
  try {
    const room = await client.joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, name: `Wire ${n}`, ...(token ? { token } : {}) });
    await room.leave(true);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

async function guest(last: string): Promise<Response> {
  return fetch(base + API.guestSession, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': xff(last) }, body: JSON.stringify({ name: 'Rest' }) });
}

describe('tokenless websocket join', () => {
  it('40 tokenless joins with a rotating spoofed first X-Forwarded-For entry make at most one bucket of guests', async () => {
    const before = await countProfiles();
    const results = [];
    for (let i = 0; i < 40; i++) results.push(await join('203.0.113.30'));
    const ok = results.filter((r) => r.ok).length;
    const refused = results.filter((r): r is { ok: false; error: string } => !r.ok);
    const after = await countProfiles();
    // A bucket of 10, plus at most one refill (0.2/s) during the run.
    expect(ok).toBeGreaterThanOrEqual(CONFIG.rateLimits.auth.capacity);
    expect(ok).toBeLessThanOrEqual(CONFIG.rateLimits.auth.capacity + 2);
    expect(refused.every((r) => /rate_limited/.test(r.error))).toBe(true);
    expect(after - before).toBe(ok);

    // The same bucket as the HTTP route.
    const res = await guest('203.0.113.30');
    expect(res.status).toBe(429);
    await res.arrayBuffer();

    // A different proxy-appended address is a different client.
    expect(await join('203.0.113.31')).toEqual({ ok: true });

    // A join WITH a session token makes no profile and takes no `auth` token: still fine from the spent address.
    // (Brief MQ: the 40 joins also spent that address's seat-burst bucket; wait for one of its tokens, 2 s, while
    // the `auth` bucket, 0.2/s, still has none.)
    await new Promise((resolve) => setTimeout(resolve, 1100 / CONFIG.rateLimits.matchmakeBurst.refillPerSecond));
    const tokenRes = await guest('203.0.113.32');
    const { token } = (await tokenRes.json()) as { token: string };
    const beforeToken = await countProfiles();
    expect(await join('203.0.113.30', token)).toEqual({ ok: true });
    expect(await countProfiles()).toBe(beforeToken);
  }, 60_000);
});

describe('guest-session POST and the auth bucket (JR-2)', () => {
  const post = (last: string, body: object) =>
    fetch(base + API.guestSession, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': xff(last) }, body: JSON.stringify(body) });
  const statuses = async (n: number, last: string, body: (i: number) => object) => {
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const r = await post(last, body(i));
      await r.arrayBuffer();
      out.push(r.status);
    }
    return out;
  };
  const auth = CONFIG.rateLimits.auth;

  it('15 POSTs with valid saved tokens from one address all get 200 and leave its auth bucket untouched', async () => {
    const tokens: string[] = [];
    for (let i = 0; i < 15; i++) {
      const r = await post(`198.51.100.${150 + i}`, { name: `Saved ${i}` });
      tokens.push(((await r.json()) as { token: string }).token);
    }
    const before = await countProfiles();
    expect(await statuses(15, '203.0.113.120', (i) => ({ token: tokens[i] }))).toEqual(Array(15).fill(200));
    expect(await countProfiles()).toBe(before);
    // The address's auth bucket is still full: 10 new guests, then 429.
    const fresh = await statuses(auth.capacity + 1, '203.0.113.120', () => ({ name: 'New' }));
    expect(fresh).toEqual([...Array(auth.capacity).fill(200), 429]);
    // And a saved session still gets in from the spent address.
    expect(await statuses(3, '203.0.113.120', (i) => ({ token: tokens[i] }))).toEqual([200, 200, 200]);
  }, 30_000);

  it('15 token-less POSTs from one address: 10 x 200, 5 x 429 whose text names the wait in seconds only', async () => {
    const res: Response[] = [];
    for (let i = 0; i < 15; i++) res.push(await post('203.0.113.121', { name: 'Fresh' }));
    expect(res.map((r) => r.status)).toEqual([...Array(auth.capacity).fill(200), ...Array(15 - auth.capacity).fill(429)]);
    for (const r of res.slice(auth.capacity)) {
      const retry = Number(r.headers.get('retry-after'));
      expect(retry).toBeGreaterThanOrEqual(1);
      expect(retry).toBeLessThanOrEqual(Math.ceil(1 / auth.refillPerSecond));
      const body = (await r.json()) as { error: { code: string; message: string } };
      expect(body).toEqual({ error: { code: 'rate_limited', message: `too many new guests from this address; try again in ${retry} s` } });
      expect(body.error.message).not.toMatch(/203\.0\.113|198\.18|auth|bucket|key|x-elsewhere/i);
    }
    for (const r of res.slice(0, auth.capacity)) await r.arrayBuffer();
  }, 30_000);

  it('an invalid or junk token spends a token as before (and makes a new guest)', async () => {
    const before = await countProfiles();
    const junk = ['not-a-token', 'a.b.c', '', 'x'.repeat(5000), 42 as unknown as string];
    const out = await statuses(auth.capacity, '203.0.113.122', (i) => ({ token: junk[i % junk.length] }));
    expect(out).toEqual(Array(auth.capacity).fill(200));
    expect((await countProfiles()) - before).toBe(auth.capacity);
    expect(await statuses(1, '203.0.113.122', () => ({ token: 'still-not-a-token' }))).toEqual([429]);
  }, 30_000);
});

describe('matchmake limit', () => {
  const matchmake = async (last: string, room = 'no_such_room', body = '{}') => {
    const res = await fetch(`${base}/matchmake/joinOrCreate/${room}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': xff(last) },
      body,
    });
    await res.arrayBuffer();
    return res;
  };
  const burst = CONFIG.rateLimits.matchmakeBurst;

  it('refuses join attempts past the burst bucket with 429 + Retry-After, and recovers as it refills', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < burst.capacity; i++) statuses.push((await matchmake('203.0.113.40')).status);
    expect(statuses.filter((s) => s === 429)).toEqual([]);
    const spent: Response[] = [];
    for (let i = 0; i < 5; i++) spent.push(await matchmake('203.0.113.40'));
    const limited = spent.filter((r) => r.status === 429);
    expect(limited.length).toBeGreaterThanOrEqual(4);
    expect(Number(limited[0]!.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);

    // A real SDK join from that address is refused too.
    const r = await join('203.0.113.40');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/rate_limited/);

    // Another address is unaffected.
    expect((await matchmake('203.0.113.41')).status).not.toBe(429);

    // Recovers: one token per 1 / refillPerSecond s (2 s), and only one.
    await new Promise((resolve) => setTimeout(resolve, 1100 / burst.refillPerSecond));
    expect((await matchmake('203.0.113.40')).status).not.toBe(429);
    expect((await matchmake('203.0.113.40')).status).toBe(429);
  }, 30_000);

  it('Brief MQ: 30 POSTs at once from one address: exactly 10 seats reserved, 20 x 429 (Retry-After, JSON, CORS); refused ones reserve no seat', async () => {
    const seats = async () => (await matchMaker.query({ name: ROOM_NAME })).reduce((n, r) => n + (r.clients ?? 0), 0);
    const before = await seats();
    const body = JSON.stringify({ protocolVersion: CONFIG.protocolVersion, name: 'Burst' });
    const res = await Promise.all(Array.from({ length: 30 }, () => matchmake('203.0.113.50', ROOM_NAME, body)));
    const ok = res.filter((r) => r.status === 200);
    const refused = res.filter((r) => r.status === 429);
    expect(ok).toHaveLength(burst.capacity);
    expect(refused).toHaveLength(30 - burst.capacity);
    for (const r of refused) {
      expect(Number(r.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
      expect(r.headers.get('content-type')).toMatch(/application\/json/);
      expect(r.headers.get('access-control-allow-origin')).toBeTruthy();
    }
    expect((await seats()) - before).toBe(burst.capacity);
  }, 30_000);

  it('Brief JR: the 429 text names the wait in seconds only (N = Retry-After), no address, key or bucket name', async () => {
    const body = JSON.stringify({ protocolVersion: CONFIG.protocolVersion, name: 'Text' });
    const res = await Promise.all(
      Array.from({ length: 20 }, () =>
        fetch(`${base}/matchmake/joinOrCreate/no_such_room`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': xff('203.0.113.90') }, body }),
      ),
    );
    const refused = res.filter((r) => r.status === 429);
    expect(refused).toHaveLength(20 - burst.capacity);
    for (const r of res.filter((x) => x.status !== 429)) await r.arrayBuffer();
    for (const r of refused) {
      const retry = Number(r.headers.get('retry-after'));
      expect(retry).toBeGreaterThanOrEqual(1);
      expect(retry).toBeLessThanOrEqual(1000 / burst.refillPerSecond / 1000);
      const json = (await r.json()) as { code: number; error: string };
      expect(json.code).toBe(429);
      expect(json.error).toBe(`rate_limited: too many join attempts from this address; try again in ${retry} s`);
      expect(json.error).not.toMatch(/203\.0\.113|198\.18|matchmake|burst|minute|x-elsewhere|key/i);
      expect(Object.keys(json).sort()).toEqual(['code', 'error']);
    }
  }, 30_000);

  it('Brief MQ: 10 POSTs from each of 6 addresses all pass; a new address is never refused by the burst guard', async () => {
    const res = await Promise.all(Array.from({ length: 60 }, (_, i) => matchmake(`203.0.113.${60 + (i % 6)}`)));
    expect(res.filter((r) => r.status === 429)).toEqual([]);
    // First join of fresh addresses right after: never 429.
    for (let i = 0; i < 5; i++) expect((await matchmake(`203.0.113.${70 + i}`)).status).not.toBe(429);
  }, 30_000);

  it('Brief MQ: two IPv6 addresses in one /64 share one key: the burst is refused alike', async () => {
    const res = await Promise.all(Array.from({ length: 20 }, (_, i) => matchmake(i % 2 ? '2001:db8:aa:bb::1' : '2001:db8:aa:bb:ffff::2')));
    expect(res.filter((r) => r.status !== 429)).toHaveLength(burst.capacity);
    expect((await matchmake('2001:db8:aa:bb::77')).status).toBe(429);
    // Another /64 is another address.
    expect((await matchmake('2001:db8:aa:bc::1')).status).not.toBe(429);
  }, 30_000);
});

describe('matchmake limits on a fake clock (Brief MQ)', () => {
  const clock = () => {
    let t = 1_000_000;
    return { now: () => t, advance: (ms: number) => void (t += ms) };
  };

  it('70 in one second from one address: the 11th is refused with the larger wait; refill after 2 s gives one; other addresses unaffected', () => {
    const c = clock();
    const lim = new RateLimiter(CONFIG.rateLimits, c.now);
    const waits: number[] = [];
    for (let i = 0; i < 70; i++) {
      waits.push(takeMatchmake(lim, '198.51.100.1'));
      c.advance(1000 / 70);
    }
    expect(waits.slice(0, 10).every((w) => w === 0)).toBe(true);
    expect(waits[10]).toBeGreaterThan(0);
    expect(waits.slice(10).every((w) => w > 0)).toBe(true);
    // Past the 60-per-minute bucket both refuse: the Retry-After is the larger of the two waits.
    expect(waits[69]).toBeGreaterThanOrEqual(1000 / CONFIG.rateLimits.matchmakeBurst.refillPerSecond - 1000);
    for (let a = 0; a < 6; a++) for (let i = 0; i < 10; i++) expect(takeMatchmake(lim, `198.51.100.${10 + a}`)).toBe(0);
    c.advance(2000);
    expect(takeMatchmake(lim, '198.51.100.1')).toBe(0);
    expect(takeMatchmake(lim, '198.51.100.1')).toBeGreaterThan(0);
  });

  // Cycle 11 (Brief JR) re-pin: the burst is taken first and a refused POST leaves the per-minute bucket untouched
  // (was "…is still taken on every POST… and leaves it spent", spentAt10s true). Count bounds and `loose` unchanged.
  it('the 60-per-minute bucket is taken only when the burst grants: hammering for a minute lets at most 60 through and leaves it unspent', () => {
    const c = clock();
    const lim = new RateLimiter(CONFIG.rateLimits, c.now);
    let ok = 0;
    let spentAt10s = false;
    for (let i = 0; i < 600; i++) {
      if (takeMatchmake(lim, '198.51.100.2') === 0) ok++;
      // After 10 s of 10 POSTs a second (100 POSTs, ~15 granted), the 60 bucket still has tokens: refusals never charged it.
      if (i === 99) spentAt10s = lim.take('198.51.100.2', 'matchmake') > 0;
      c.advance(100);
    }
    expect(spentAt10s).toBe(false);
    // 10 at once plus 0.5 per second over 60 s.
    expect(ok).toBeLessThanOrEqual(CONFIG.rateLimits.matchmake.capacity);
    const steady = Math.floor(60 * CONFIG.rateLimits.matchmakeBurst.refillPerSecond);
    expect(ok).toBeGreaterThanOrEqual(CONFIG.rateLimits.matchmakeBurst.capacity + steady - 1);
    expect(ok).toBeLessThanOrEqual(CONFIG.rateLimits.matchmakeBurst.capacity + steady);
    // And with a burst rule that never binds, the 61st in a second is still refused by `matchmake` itself.
    const loose: Record<string, RateLimitRule> = { ...CONFIG.rateLimits, matchmakeBurst: { capacity: 1000, refillPerSecond: 1000 } };
    const lim2 = new RateLimiter(loose, c.now);
    const w = Array.from({ length: 61 }, () => takeMatchmake(lim2, '198.51.100.3'));
    expect(w.slice(0, 60).every((x) => x === 0)).toBe(true);
    expect(w[60]).toBeGreaterThan(0);
  });

  it('a steady 0.5 per second for a minute always gets in (the guard only cuts bursts)', () => {
    const c = clock();
    const lim = new RateLimiter(CONFIG.rateLimits, c.now);
    for (let i = 0; i < 30; i++) {
      expect(takeMatchmake(lim, '198.51.100.4')).toBe(0);
      c.advance(1000 / CONFIG.rateLimits.matchmakeBurst.refillPerSecond);
    }
  });

  it('Brief JR: a refused POST spends no `matchmake` token (the burst is taken first)', () => {
    const c = clock();
    const lim = new RateLimiter(CONFIG.rateLimits, c.now);
    const key = '198.51.100.5';
    const burst = CONFIG.rateLimits.matchmakeBurst;
    const perMinute = CONFIG.rateLimits.matchmake;
    for (let i = 0; i < burst.capacity; i++) expect(takeMatchmake(lim, key)).toBe(0);
    // 200 refused POSTs in the same instant: each answers the burst's wait (2 s, one token), none spends `matchmake`.
    for (let i = 0; i < 200; i++) expect(takeMatchmake(lim, key)).toBe(1000 / burst.refillPerSecond);
    // The per-minute bucket holds exactly what the 10 granted POSTs left.
    for (let i = 0; i < perMinute.capacity - burst.capacity; i++) expect(lim.take(key, 'matchmake')).toBe(0);
    expect(lim.take(key, 'matchmake')).toBeGreaterThan(0);
  });

  it('Brief JR: hammering for 10 minutes at 20 a second: never more than 10 + 0.5/s seats, and the next POST after it waits at most 2 s', () => {
    const c = clock();
    const lim = new RateLimiter(CONFIG.rateLimits, c.now);
    const burst = CONFIG.rateLimits.matchmakeBurst;
    const t0 = c.now();
    let ok = 0;
    for (let i = 0; i < 20 * 600; i++) {
      const wait = takeMatchmake(lim, '198.51.100.6');
      if (wait === 0) ok++;
      else expect(wait).toBeLessThanOrEqual(1000 / burst.refillPerSecond);
      expect(ok).toBeLessThanOrEqual(burst.capacity + Math.floor(((c.now() - t0) / 1000) * burst.refillPerSecond));
      c.advance(50);
    }
    // 10 at once plus one every 2 s: the per-minute bucket (60, 1/s) never binds, it is the backstop.
    expect(ok).toBeGreaterThanOrEqual(burst.capacity + 600 * burst.refillPerSecond - 1);
    c.advance(1000 / burst.refillPerSecond);
    expect(takeMatchmake(lim, '198.51.100.6')).toBe(0);
  });

  it('TRUST_PROXY off: spoofed Fly-Client-IP / X-Forwarded-For are ignored, every request is the socket address (one bucket)', () => {
    const c = clock();
    const lim = new RateLimiter(CONFIG.rateLimits, c.now);
    const results = Array.from({ length: 20 }, (_, i) => {
      const req = { headers: { 'fly-client-ip': `203.0.113.${i + 1}`, 'x-forwarded-for': `198.18.0.${i + 1}, 198.18.1.${i + 1}` }, socket: { remoteAddress: '192.0.2.9' } };
      expect(addressKey(req, false)).toBe(addressKey({ headers: {}, socket: { remoteAddress: '192.0.2.9' } }, false));
      return takeMatchmake(lim, addressKey(req, false));
    });
    expect(results.filter((w) => w === 0)).toHaveLength(CONFIG.rateLimits.matchmakeBurst.capacity);
  });
});
