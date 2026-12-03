/**
 * Client address for per-IP rate limits: the helper's rules, and the QA reproduction (a rotating
 * spoofed first X-Forwarded-For entry) against a real server with TRUST_PROXY on.
 */
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API, CONFIG, ROOM_NAME } from '@elsewhere/shared';
import { clientIp, expandIpv6, normalizeIp, rateLimitKey, type RequestLike } from '../src/http/clientIp.js';

const req = (headers: RequestLike['headers'], remoteAddress: string | undefined = '10.0.0.7'): RequestLike => ({ headers, socket: { remoteAddress } });

describe('clientIp', () => {
  it('TRUST_PROXY off: socket address only, forwarding headers ignored', () => {
    const r = req({ 'x-forwarded-for': '1.1.1.1, 2.2.2.2', 'fly-client-ip': '3.3.3.3' });
    expect(clientIp(r, false)).toBe('10.0.0.7');
    expect(clientIp({ headers: {}, socket: {} }, false)).toBe('unknown');
  });

  it('TRUST_PROXY on: Fly-Client-IP wins over a spoofed X-Forwarded-For', () => {
    expect(clientIp(req({ 'x-forwarded-for': '6.6.6.6, 203.0.113.9', 'fly-client-ip': '198.51.100.4' }), true)).toBe('198.51.100.4');
  });

  it('TRUST_PROXY on without Fly-Client-IP: the last X-Forwarded-For entry (the one the proxy appended)', () => {
    expect(clientIp(req({ 'x-forwarded-for': '6.6.6.6, 7.7.7.7,203.0.113.9 ' }), true)).toBe('203.0.113.9');
    expect(clientIp(req({ 'x-forwarded-for': '203.0.113.9' }), true)).toBe('203.0.113.9');
    expect(clientIp(req({ 'x-forwarded-for': ['6.6.6.6', '203.0.113.9'] }), true)).toBe('203.0.113.9');
    expect(clientIp(req({ 'x-forwarded-for': 'garbage, 2001:DB8::1' }), true)).toBe('2001:db8::1');
  });

  it('garbage, empty or oversized headers fall back to the socket address', () => {
    for (const headers of [
      { 'x-forwarded-for': '' },
      { 'x-forwarded-for': '1.2.3.4, ' },
      { 'x-forwarded-for': '1.2.3.4, not-an-ip' },
      { 'x-forwarded-for': '1.2.3.4, 203.0.113.9:443' },
      { 'x-forwarded-for': '1.2.3.4, 999.1.1.1' },
      { 'x-forwarded-for': `${'9.9.9.9, '.repeat(1000)}203.0.113.9` },
      { 'x-forwarded-for': '1'.repeat(10_000) },
      { 'fly-client-ip': 'x'.repeat(10_000) },
      { 'fly-client-ip': '' },
      { 'fly-client-ip': 'nonsense' },
      {},
    ] as RequestLike['headers'][]) {
      expect(clientIp(req(headers), true)).toBe('10.0.0.7');
    }
    // An unusable Fly-Client-IP (e.g. two values) still lets a good last XFF entry through.
    expect(clientIp(req({ 'fly-client-ip': '1.1.1.1, 2.2.2.2', 'x-forwarded-for': '203.0.113.9' }), true)).toBe('203.0.113.9');
  });

  it('IPv4-mapped IPv6 is normalised to IPv4 (socket and headers)', () => {
    expect(clientIp(req({}, '::ffff:127.0.0.1'), false)).toBe('127.0.0.1');
    expect(clientIp(req({}, '::FFFF:7f00:1'), false)).toBe('127.0.0.1');
    expect(clientIp(req({ 'fly-client-ip': '::ffff:198.51.100.4' }), true)).toBe('198.51.100.4');
    expect(clientIp(req({ 'x-forwarded-for': '1.1.1.1, ::ffff:203.0.113.9' }), true)).toBe('203.0.113.9');
    expect(normalizeIp('::1')).toBe('::1');
    expect(normalizeIp('fe80::1%eth0')).toBe('fe80::1');
    expect(normalizeIp('64:ff9b::1.2.3.4')).toBe('64:ff9b::1.2.3.4'); // NAT64, not IPv4-mapped
  });

  it('IPv6 buckets by /64; IPv4 by address', () => {
    expect(expandIpv6('2001:db8::1')).toBe('2001:0db8:0000:0000:0000:0000:0000:0001');
    expect(rateLimitKey('2001:db8:0:0:aaaa::1')).toBe(rateLimitKey('2001:db8::ffff:1:2:3'));
    expect(rateLimitKey('2001:db8::1')).toBe('2001:0db8:0000:0000::/64');
    expect(rateLimitKey('2001:db8:0:1::1')).not.toBe(rateLimitKey('2001:db8::1'));
    expect(rateLimitKey('203.0.113.9')).toBe('203.0.113.9');
    expect(rateLimitKey('unknown')).toBe('unknown');
  });
});

describe('per-IP rate limits behind a proxy (QA reproduction)', () => {
  let base = '';
  let stop: () => Promise<void> = async () => {};

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1'; // ENV is read once at module load: set before importing the server.
    const { defineRoom, defineServer } = await import('@colyseus/core');
    const { WebSocketTransport } = await import('@colyseus/ws-transport');
    const { createApiRouter } = await import('../src/http/api.js');
    const { WorldRoom } = await import('../src/rooms/WorldRoom.js');
    const { initServices } = await import('../src/services.js');
    const { createPersistence } = await import('../src/persistence/index.js');
    expect((await import('../src/env.js')).ENV.trustProxy).toBe(true);
    const svc = await initServices({ persistence: createPersistence({ dataDir: 'memory://' }) });
    const transport = new WebSocketTransport();
    const server = defineServer({ rooms: { [ROOM_NAME]: defineRoom(WorldRoom) }, transport, greet: false, gracefullyShutdown: false, express: (app) => app.use(createApiRouter()) });
    await server.listen(0);
    base = `http://localhost:${(transport.server!.address() as AddressInfo).port}`;
    stop = async () => {
      await server.gracefullyShutdown(false);
      svc.gazette.stop();
      await svc.persistence.close();
    };
  }, 60_000);
  afterAll(() => stop(), 60_000);

  let n = 0;
  const spoof = () => `198.18.${(++n >> 8) & 255}.${n & 255}`;
  const burst = async (path: string, method: string, proxyAppended: string, count = 40) => {
    const statuses: number[] = [];
    for (let i = 0; i < count; i++) {
      const res = await fetch(base + path, {
        method,
        headers: { 'content-type': 'application/json', 'x-forwarded-for': `${spoof()}, ${proxyAppended}` },
        body: method === 'POST' ? '{}' : undefined,
      });
      await res.arrayBuffer();
      statuses.push(res.status);
    }
    return statuses;
  };

  it('/api/*: a rotating first X-Forwarded-For entry does not get a fresh bucket', async () => {
    const statuses = await burst(API.health, 'GET', '203.0.113.9');
    const cap = CONFIG.rateLimits.rest.capacity;
    expect(statuses.slice(0, cap).every((s) => s === 200)).toBe(true);
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
    // A different proxy-appended address is a different client with its own bucket.
    expect((await burst(API.health, 'GET', '203.0.113.10', 1))[0]).toBe(200);
  }, 30_000);

  it('guest creation: a rotating first X-Forwarded-For entry does not get a fresh bucket', async () => {
    const statuses = await burst(API.guestSession, 'POST', '203.0.113.20', 40);
    const cap = CONFIG.rateLimits.auth.capacity;
    expect(statuses.slice(0, cap).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(cap + 1).every((s) => s === 429)).toBe(true);
  }, 30_000);
});
