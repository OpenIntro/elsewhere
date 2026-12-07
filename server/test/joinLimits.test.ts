/**
 * Per-address limits on the websocket join path, behind a proxy (TRUST_PROXY on):
 * - a join without a valid token makes a guest only with a token from the same per-address
 *   `auth` bucket as POST /api/session/guest, whatever the client puts first in X-Forwarded-For;
 * - POST /matchmake/* is limited per address (`matchmake`) and recovers as the bucket refills.
 */
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@colyseus/sdk';
import { API, CONFIG, ROOM_NAME } from '@elsewhere/shared';

let base = '';
let countProfiles: () => Promise<number> = async () => 0;
let stop: () => Promise<void> = async () => {};
let httpServer: import('node:http').Server | null = null;
let guardResult: { wrapped: number } | null = null;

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
  guardResult = guardClientAddresses(transport.server!, ENV.trustProxy);
  httpServer = transport.server!;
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
    const tokenRes = await guest('203.0.113.32');
    const { token } = (await tokenRes.json()) as { token: string };
    const beforeToken = await countProfiles();
    expect(await join('203.0.113.30', token)).toEqual({ ok: true });
    expect(await countProfiles()).toBe(beforeToken);
  }, 60_000);
});

describe('matchmake limit', () => {
  const matchmake = async (last: string) => {
    const res = await fetch(`${base}/matchmake/joinOrCreate/no_such_room`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': xff(last) },
      body: '{}',
    });
    await res.arrayBuffer();
    return res;
  };

  it('refuses join attempts past the bucket with 429 + Retry-After, and recovers as it refills', async () => {
    const cap = CONFIG.rateLimits.matchmake.capacity;
    const statuses: number[] = [];
    for (let i = 0; i < cap; i++) statuses.push((await matchmake('203.0.113.40')).status);
    expect(statuses.filter((s) => s === 429)).toEqual([]);
    const spent: Response[] = [];
    for (let i = 0; i < 5; i++) spent.push(await matchmake('203.0.113.40'));
    const limited = spent.filter((r) => r.status === 429);
    expect(limited.length).toBeGreaterThanOrEqual(3);
    expect(Number(limited[0]!.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);

    // A real SDK join from that address is refused too.
    const r = await join('203.0.113.40');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/rate_limited/);

    // Another address is unaffected.
    expect((await matchmake('203.0.113.41')).status).not.toBe(429);

    // Recovers: one token per second.
    await new Promise((resolve) => setTimeout(resolve, 2100 / CONFIG.rateLimits.matchmake.refillPerSecond));
    expect((await matchmake('203.0.113.40')).status).not.toBe(429);
  }, 30_000);
});

describe('matchmake guard self-check (Brief LO)', () => {
  it('took over the one request listener Colyseus serves matchmake from, and is the only one left', () => {
    expect(guardResult).toEqual({ wrapped: 1 });
    const listeners = httpServer!.listeners('request');
    expect(listeners).toHaveLength(1);
    expect((listeners[0] as { name?: string }).name).toBe('matchmakeGuard');
  });

  it('the installed @colyseus/core version is one the guard was checked against', async () => {
    const { createRequire } = await import('node:module');
    const { readFileSync } = await import('node:fs');
    const path = await import('node:path');
    const { MATCHMAKE_GUARD_CHECKED } = await import('../src/http/addressLimits.js');
    const req = createRequire(import.meta.url);
    // `@colyseus/core` does not export its package.json: find it next to the resolved entry.
    const readPkg = (dir: string): { name?: string; version?: string } | null => {
      try {
        return JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as { name?: string; version?: string };
      } catch {
        return null;
      }
    };
    let dir = path.dirname(req.resolve('@colyseus/core'));
    while (readPkg(dir)?.name !== '@colyseus/core' && path.dirname(dir) !== dir) dir = path.dirname(dir);
    const { version } = readPkg(dir) ?? {};
    expect(MATCHMAKE_GUARD_CHECKED as readonly string[]).toContain(version);
  });
});
