/**
 * Brief PR: the readings store (ring, 90-day expiry, caps, summary) and the two routes end-to-end
 * (POST /api/perf-reading, GET/DELETE /api/admin/perf) on a real server with in-memory PGlite.
 */
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PerfReadingPayload } from '@elsewhere/shared';
import { HOUR_MS, PERF_HEAD_KEY, createPerfReadings, median, secondsToNextUtcDay, summarize, type PerfKv } from '../src/http/perfReadings.js';

const ADMIN = 'test-admin-token-perf-0123456789';
process.env.ADMIN_TOKEN = ADMIN;

const DAY = 24 * HOUR_MS;
const reading = (over: Partial<PerfReadingPayload> = {}): PerfReadingPayload => ({
  v: 1, fps: 50, p50Ms: 18, p95Ms: 30, frames: 300, calls: 120, triangles: 50000, tier: 'phone', tierReason: 'auto', quality: 'medium',
  dpr: 2, deviceDpr: 2.63, canvasW: 800, canvasH: 1800, viewW: 410, viewH: 910, device: 'phone', browser: 'chrome', browserMajor: 131, webgl: 2, msaa: false, shadowMap: 512,
  ...over,
});
function memKv(): PerfKv & { m: Map<string, unknown> } {
  const m = new Map<string, unknown>();
  return { m, getKv: async <T,>(k: string) => (m.has(k) ? (JSON.parse(JSON.stringify(m.get(k))) as T) : null), setKv: async (k, v) => void m.set(k, JSON.parse(JSON.stringify(v))) };
}

describe('readings store', () => {
  const T0 = Date.UTC(2026, 11, 3, 10, 37, 12, 345);

  it('stores the payload plus the arrival hour and version only', async () => {
    const kv = memKv();
    const s = createPerfReadings({ kv, version: '9.9.9', now: () => T0 });
    expect(await s.add(reading(), 'profile-abc')).toEqual({ ok: true });
    const { readings } = await s.list(0, 10);
    expect(readings).toEqual([{ ...reading(), hour: Date.UTC(2026, 11, 3, 10), version: '9.9.9' }]);
    expect(JSON.stringify([...kv.m])).not.toContain('profile-abc');
  });

  it('3 per profile per UTC day, reset at UTC midnight and at restart (memory only)', async () => {
    let t = Date.UTC(2026, 11, 3, 23, 59, 0);
    const kv = memKv();
    const s = createPerfReadings({ kv, version: 'v', now: () => t });
    for (let i = 0; i < 3; i++) expect((await s.add(reading(), 'p1')).ok).toBe(true);
    const r = await s.add(reading(), 'p1');
    expect(r).toEqual({ ok: false, reason: 'profile_cap', retryAfterSec: 60 });
    expect((await s.add(reading(), 'p2')).ok).toBe(true);
    t += 60_000; // 00:00 UTC
    expect((await s.add(reading(), 'p1')).ok).toBe(true);
    // A restart forgets the counts (same stored readings).
    for (let i = 0; i < 2; i++) await s.add(reading(), 'p1');
    expect((await s.add(reading(), 'p1')).ok).toBe(false);
    const restarted = createPerfReadings({ kv, version: 'v', now: () => t });
    expect((await restarted.add(reading(), 'p1')).ok).toBe(true);
    expect((await restarted.list(0, 2000)).readings.length).toBe(8);
  });

  it('the global daily cap holds across profiles', async () => {
    const s = createPerfReadings({ kv: memKv(), version: 'v', now: () => T0, globalDaily: 300 });
    let ok = 0;
    for (let i = 0; i < 200; i++) for (let j = 0; j < 3; j++) if ((await s.add(reading(), `guest-${i}`)).ok) ok++;
    expect(ok).toBe(300);
    const r = await s.add(reading(), 'fresh');
    expect(r.ok === false && r.reason).toBe('global_cap');
    expect((await s.list(0, 2000)).readings.length).toBe(300);
  });

  it('the ring keeps 20 × 100 and wraps by overwriting the oldest bucket', async () => {
    const kv = memKv();
    let t = T0;
    const s = createPerfReadings({ kv, version: 'v', now: () => t, perProfileDaily: 1e9, globalDaily: 1e9 });
    for (let i = 0; i < 2000; i++) await s.add(reading({ calls: i }), 'p');
    let all = (await s.list(0, 5000)).readings;
    expect(all.length).toBe(2000);
    expect(all[0]!.calls).toBe(1999);
    expect(all[1999]!.calls).toBe(0);
    expect(kv.m.get(PERF_HEAD_KEY) ?? 0).toBe(19);
    t += 1000;
    await s.add(reading({ calls: 2000 }), 'p');
    all = (await s.list(0, 5000)).readings;
    expect(all.length).toBe(1901);
    expect(all[0]!.calls).toBe(2000);
    expect(all[all.length - 1]!.calls).toBe(100);
    expect(kv.m.get(PERF_HEAD_KEY)).toBe(0);
  }, 60_000);

  it('drops readings older than 90 days on read and on write', async () => {
    const kv = memKv();
    let t = T0;
    const s = createPerfReadings({ kv, version: 'v', now: () => t });
    await s.add(reading({ calls: 1 }), 'a');
    t += 89 * DAY;
    await s.add(reading({ calls: 2 }), 'b');
    expect((await s.list(0, 10)).readings.length).toBe(2);
    t = T0 + 91 * DAY;
    expect((await s.list(0, 10)).readings.map((r) => r.calls)).toEqual([2]);
    expect(JSON.stringify([...kv.m])).not.toContain('"calls":1,');
    t = T0 + 89 * DAY + 91 * DAY; // the second one is now 91 days old: dropped by this write
    await s.add(reading({ calls: 3 }), 'c');
    expect(JSON.stringify([...kv.m])).not.toContain('"calls":2,');
    expect((await s.list(0, 10)).readings.map((r) => r.calls)).toEqual([3]);
  });

  it('since filters by arrival hour; limit caps the list, not the summary', async () => {
    let t = T0;
    const s = createPerfReadings({ kv: memKv(), version: 'v', now: () => t });
    await s.add(reading(), 'a');
    t += 2 * HOUR_MS;
    await s.add(reading(), 'b');
    await s.add(reading(), 'c');
    expect((await s.list(T0 + HOUR_MS, 10)).readings.length).toBe(2);
    const l = await s.list(0, 1);
    expect(l.readings.length).toBe(1);
    expect(l.summary.count).toBe(3);
  });

  it('wipe removes everything', async () => {
    const s = createPerfReadings({ kv: memKv(), version: 'v', now: () => T0 });
    await s.add(reading(), 'a');
    await s.add(reading(), 'b');
    expect(await s.wipe()).toBe(2);
    expect((await s.list(0, 10)).readings).toEqual([]);
  });
});

describe('summary', () => {
  it('median', () => {
    expect(median([])).toBe(0);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
  it('count and medians by device × tier × browser', () => {
    const s = summarize([
      reading({ fps: 30, p95Ms: 50, calls: 100 }),
      reading({ fps: 40, p95Ms: 40, calls: 200 }),
      reading({ fps: 60, p95Ms: 20, calls: 300 }),
      reading({ device: 'desktop', tier: 'high', fps: 120, p95Ms: 9, calls: 400 }),
    ]);
    expect(s.count).toBe(4);
    expect(s.groups).toEqual([
      { device: 'phone', tier: 'phone', browser: 'chrome', count: 3, medianFps: 40, medianP95Ms: 40, medianCalls: 200 },
      { device: 'desktop', tier: 'high', browser: 'chrome', count: 1, medianFps: 120, medianP95Ms: 9, medianCalls: 400 },
    ]);
  });
  it('Brief RA: groups by device × tier × browser × precip (readings without precip form their own group)', () => {
    const s = summarize([
      reading({ fps: 50, precip: 'none' }),
      reading({ fps: 54, precip: 'none' }),
      reading({ fps: 58, precip: 'none' }),
      reading({ fps: 40, precip: 'snow' }),
      reading({ fps: 44, precip: 'snow' }),
      reading({ fps: 30, precip: 'rain' }),
      reading({ fps: 60 }),
      reading({ device: 'desktop', tier: 'high', fps: 120, precip: 'rain' }),
    ]);
    expect(s.count).toBe(8);
    expect(s.groups.map((g) => [g.device, g.tier, g.browser, g.precip ?? '-', g.count, g.medianFps])).toEqual([
      ['phone', 'phone', 'chrome', 'none', 3, 54],
      ['phone', 'phone', 'chrome', 'snow', 2, 42],
      ['desktop', 'high', 'chrome', 'rain', 1, 120],
      ['phone', 'phone', 'chrome', '-', 1, 60],
      ['phone', 'phone', 'chrome', 'rain', 1, 30],
    ]);
    // A group without precip carries no precip key (as before cycle 09).
    expect('precip' in s.groups.find((g) => g.medianFps === 60)!).toBe(false);
  });
  it('seconds to the next UTC day', () => {
    expect(secondsToNextUtcDay(Date.UTC(2026, 0, 1, 23, 59, 59))).toBe(1);
    expect(secondsToNextUtcDay(Date.UTC(2026, 0, 1))).toBe(86400);
  });
});

// ---------------------------------------------------------------------------
// The routes on a real server
// ---------------------------------------------------------------------------

let base = '';
let stop: () => Promise<void> = async () => {};
let dumpKv: () => Promise<string> = async () => '';

beforeAll(async () => {
  const { defineRoom, defineServer } = await import('@colyseus/core');
  const { WebSocketTransport } = await import('@colyseus/ws-transport');
  const { createApiRouter } = await import('../src/http/api.js');
  const { WorldRoom } = await import('../src/rooms/WorldRoom.js');
  const { initServices } = await import('../src/services.js');
  const { createPersistence } = await import('../src/persistence/index.js');
  const { ROOM_NAME } = await import('@elsewhere/shared');
  const persistence = createPersistence({ dataDir: 'memory://' });
  const svc = await initServices({ persistence });
  const transport = new WebSocketTransport();
  const server = defineServer({ rooms: { [ROOM_NAME]: defineRoom(WorldRoom) }, transport, greet: false, gracefullyShutdown: false, express: (app) => app.use(createApiRouter()) });
  await server.listen(0);
  base = `http://localhost:${(transport.server!.address() as AddressInfo).port}`;
  dumpKv = async () => {
    const parts: unknown[] = [await persistence.worldState.getKv(PERF_HEAD_KEY)];
    for (let i = 0; i < 20; i++) parts.push(await persistence.worldState.getKv(`perf:readings:${i}`));
    return JSON.stringify(parts);
  };
  stop = async () => {
    await server.gracefullyShutdown(false);
    svc.gazette.stop();
    await svc.persistence.close();
  };
}, 60_000);
afterAll(() => stop(), 60_000);

const UA = 'PerfReadingsTest/1.0 (unit; secret-agent-string)';
async function call(path: string, opts: { method?: string; body?: unknown; raw?: string; token?: string } = {}) {
  const res = await fetch(base + path, {
    method: opts.method ?? 'GET',
    headers: { 'content-type': 'application/json', 'user-agent': UA, ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}) },
    ...(opts.raw !== undefined ? { body: opts.raw } : opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
  return { status: res.status, headers: res.headers, body: (await res.json().catch(() => null)) as Record<string, any> };
}

describe('routes', () => {
  it('session required, validated, capped; stored rows carry nothing that identifies the player', async () => {
    const g = await call('/api/session/guest', { method: 'POST', body: { name: 'Reader' } });
    const token = g.body.token as string;
    const profileId = g.body.profile.profileId as string;
    expect((await call('/api/perf-reading', { method: 'POST', body: reading() })).status).toBe(401);
    expect((await call('/api/perf-reading', { token })).body).toEqual({ enabled: true });
    expect((await call('/api/perf-reading', { method: 'POST', token, body: { ...reading(), fps: 'fast' } })).status).toBe(400);
    expect((await call('/api/perf-reading', { method: 'POST', token, raw: '{"v":1,' })).status).toBe(400);
    expect((await call('/api/perf-reading', { method: 'POST', token, body: { ...reading(), gpu: 'x'.repeat(3000) } })).status).toBe(413);
    expect((await call('/api/perf-reading', { method: 'POST', token, body: { pad: 'x'.repeat(20_000) } })).status).toBe(413);
    expect(JSON.parse(await dumpKv()).slice(1).every((b: unknown) => b === null)).toBe(true);
    const ok = await call('/api/perf-reading', { method: 'POST', token, body: { ...reading(), gpu: 'Adreno\u0007 740', profileId, extra: 1 } });
    expect(ok).toMatchObject({ status: 200, body: { ok: true } });
    for (let i = 0; i < 2; i++) expect((await call('/api/perf-reading', { method: 'POST', token, body: reading() })).status).toBe(200);
    const fourth = await call('/api/perf-reading', { method: 'POST', token, body: reading() });
    expect(fourth.status).toBe(429);
    expect(Number(fourth.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(fourth.body.error.message).toMatch(/three readings today/);
    const stored = await dumpKv();
    for (const secret of [profileId, token, UA, '127.0.0.1', '::1', 'Reader']) expect(stored).not.toContain(secret);
    expect(stored).toContain('Adreno 740');

    expect((await call('/api/admin/perf')).status).toBe(401);
    expect((await call('/api/admin/perf', { token: 'wrong-token-wrong-token-1234' })).status).toBe(401);
    const list = await call('/api/admin/perf?since=0&limit=10', { token: ADMIN });
    expect(list.status).toBe(200);
    expect(list.body.readings.length).toBe(3);
    for (const r of list.body.readings) expect(Object.keys(r).sort()).toEqual([...Object.keys(reading()), 'hour', 'version', ...('gpu' in r ? ['gpu'] : [])].sort());
    expect(list.body.summary.count).toBe(3);
    expect(list.body.summary.groups[0]).toMatchObject({ device: 'phone', tier: 'phone', browser: 'chrome', count: 3 });
    expect((await call('/api/admin/perf', { method: 'DELETE', token: ADMIN })).body).toEqual({ ok: true, removed: 3 });
    expect((await call('/api/admin/perf', { token: ADMIN })).body.readings).toEqual([]);
  });

  it('Brief RA: precip is stored as sent (one of three words), unknown values dropped, the summary split by it', async () => {
    const g = await call('/api/session/guest', { method: 'POST', body: { name: 'Rainy' } });
    const token = g.body.token as string;
    expect((await call('/api/perf-reading', { method: 'POST', token, body: { ...reading(), precip: 'rain' } })).status).toBe(200);
    expect((await call('/api/perf-reading', { method: 'POST', token, body: { ...reading(), precip: 'hail', weather: 'rain', place: 'cafe' } })).status).toBe(200);
    expect((await call('/api/perf-reading', { method: 'POST', token, body: { ...reading(), precip: 'snow' } })).status).toBe(200);
    const stored = await dumpKv();
    for (const leak of ['hail', 'cafe', 'Rainy', token]) expect(stored).not.toContain(leak);
    const list = await call('/api/admin/perf?since=0&limit=10', { token: ADMIN });
    const precips = list.body.readings.map((r: Record<string, unknown>) => r.precip ?? '-').sort();
    expect(precips).toEqual(['-', 'rain', 'snow']);
    for (const r of list.body.readings) expect(Object.keys(r).sort()).toEqual([...Object.keys(reading()), 'hour', 'version', ...('precip' in r ? ['precip'] : [])].sort());
    expect(list.body.summary.groups.map((x: Record<string, unknown>) => x.precip ?? '-').sort()).toEqual(['-', 'rain', 'snow']);
    expect((await call('/api/admin/perf', { method: 'DELETE', token: ADMIN })).body).toEqual({ ok: true, removed: 3 });
  });
});
