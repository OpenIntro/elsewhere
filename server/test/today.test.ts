/**
 * Brief AR: "On the island today" — the real aggregates (seeded profiles at 23:59 and 24:01 ago on
 * in-memory PGlite), the fountain's remaining people at each stage, the 60 s cache, the exact response keys
 * (no ids or names), the next gathering through the real gatherings service (blocks respected), and the
 * route on a real server (401 without a session).
 */
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TODAY_KEYS, type GatheringResultPayload, type HomeWire } from '@elsewhere/shared';
import { createToday, fountainNeeds, type TodaySources } from '../src/memory/today.js';
import { createPersistence } from '../src/persistence/index.js';
import { newGuestProfile } from '../src/auth/index.js';
import { createGatherings, type GatheringHomes } from '../src/gatherings/index.js';
import { makeWorld } from './helpers.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const T = Date.UTC(2026, 11, 3, 18, 0, 0);

function fakeSources(over: Partial<TodaySources> = {}): TodaySources {
  return {
    query: async () => [{ n: 0 }],
    latestGazette: async () => null,
    onlineNow: async () => 0,
    fountain: () => ({ stage: 0, distinct: 0 }),
    fountainStages: () => [{ distinct: 3 }, { distinct: 8 }, { distinct: 20 }],
    now: () => T,
    ...over,
  };
}

describe('aggregates', { timeout: 60_000 }, () => {
  it('counts profiles seen in the last 24 h (23:59 ago in, 24:01 ago out), on real PGlite', async () => {
    const persistence = createPersistence({ dataDir: 'memory://' });
    await persistence.init();
    try {
      const seen = async (agoMs: number) => {
        const p = newGuestProfile('Visitor');
        p.createdAt = T - 30 * 24 * HOUR;
        p.lastSeenAt = T - agoMs;
        await persistence.profiles.save(p);
      };
      await seen(23 * HOUR + 59 * MIN);
      await seen(23 * HOUR + 59 * MIN);
      await seen(5 * MIN);
      await seen(24 * HOUR + MIN);
      await seen(3 * 24 * HOUR);
      const today = createToday(fakeSources({ query: (sql, params) => persistence.sql.query(sql, params), onlineNow: async () => 2 }));
      const r = await today.get('viewer');
      expect(r.visitors24h).toBe(3);
      expect(r.onlineNow).toBe(2);
    } finally {
      await persistence.close();
    }
  });

  it('fountain: the next stage minus the distinct people so far; null at the last stage; never negative', () => {
    const stages = [{ distinct: 3 }, { distinct: 8 }, { distinct: 20 }];
    expect(fountainNeeds(0, 0, stages)).toBe(3);
    expect(fountainNeeds(0, 2, stages)).toBe(1);
    expect(fountainNeeds(1, 3, stages)).toBe(5);
    expect(fountainNeeds(2, 8, stages)).toBe(12);
    expect(fountainNeeds(2, 25, stages)).toBe(0);
    expect(fountainNeeds(3, 20, stages)).toBeNull();
    expect(fountainNeeds(0, 0, [])).toBeNull();
  });

  it('fountain from the real collective service (its public facts and rules)', async () => {
    const w = await makeWorld();
    const stages = () => w.collective.describe().rules.find((r) => r.id === 'fountain')!.stages;
    const today = createToday(fakeSources({ fountain: () => ({ stage: w.collective.facts().fountainStage, distinct: w.collective.facts().fountainContributors }), fountainStages: stages }));
    // TEST_TUNABLES: stages need 2 then 4 distinct people.
    expect((await today.get('v')).fountainNeeds).toBe(2);
    w.collective.facts().fountainStage = 1;
    w.collective.facts().fountainContributors = 3;
    today.invalidate();
    expect((await today.get('v')).fountainNeeds).toBe(1);
    w.collective.facts().fountainStage = 2;
    today.invalidate();
    expect((await today.get('v')).fountainNeeds).toBeNull();
  });

  it('caches the aggregates for 60 s; the next gathering is read on every request', async () => {
    let t = T;
    let queries = 0;
    let online = 1;
    let next: { title: string; place: 'cafe'; startsAt: number } | null = null;
    const today = createToday(
      fakeSources({
        now: () => t,
        query: async () => {
          queries++;
          return [{ n: queries }];
        },
        onlineNow: async () => online,
        nextGathering: () => next,
      }),
    );
    const [a, b] = await Promise.all([today.get('v'), today.get('v')]);
    expect(queries).toBe(1);
    expect(a).toEqual(b);
    online = 5;
    next = { title: 'Piano night', place: 'cafe', startsAt: T + HOUR };
    t += 59_999;
    const c = await today.get('v');
    expect(queries).toBe(1);
    expect(c.onlineNow).toBe(1);
    expect(c.nextGathering).toEqual(next);
    t += 1;
    const d = await today.get('v');
    expect(queries).toBe(2);
    expect(d).toMatchObject({ visitors24h: 2, onlineNow: 5 });
  });

  it('exactly the five keys; nothing extra from any source leaks through', async () => {
    const today = createToday(
      fakeSources({
        latestGazette: async () => ({ id: 'iss_1', title: 'Vol. 1, No. 1 — A bright morning', articles: [{ names: ['Ash'] }] }) as unknown as { id: string; title: string },
        nextGathering: () => ({ title: 'Swim', place: 'waterfront', startsAt: T + HOUR, postedBy: 'Ash', homeOwnerId: 'g_secret', id: 'gat_1' }) as never,
      }),
    );
    const r = await today.get('viewer-id');
    expect(Object.keys(r).sort()).toEqual([...TODAY_KEYS].sort());
    expect(r.latestGazette).toEqual({ id: 'iss_1', title: 'Vol. 1, No. 1 — A bright morning' });
    expect(r.nextGathering).toEqual({ title: 'Swim', place: 'waterfront', startsAt: T + HOUR });
    const text = JSON.stringify(r);
    for (const s of ['Ash', 'g_secret', 'gat_1', 'viewer-id']) expect(text).not.toContain(s);
  });
});

describe('next gathering', { timeout: 120_000 }, () => {
  it('the soonest one this viewer may see; hidden both ways by blocks', async () => {
    const w = await makeWorld();
    const homes: GatheringHomes = { get: () => undefined, wireFor: () => ({}) as HomeWire };
    const g = createGatherings({ persistence: w.persistence, moderation: w.moderation, homes, memory: w.memory, worldId: 'default', now: w.clock.now, rate: { capacity: 1000, refillPerSecond: 1000 }, options: {} });
    await g.load();
    w.hooks.push(g);
    await g.onRoomCreate!(w.ctx);
    const join = async (name: string) => {
      const p = newGuestProfile(name);
      p.createdAt = w.clock.t - 60 * MIN;
      return w.join(name, 0, 2, p);
    };
    const a = await join('A');
    const b = await join('B');
    const c = await join('C');
    const pid = (sid: string) => w.state.players.get(sid)!.profileId;
    const startsAt = w.clock.t + 20 * MIN - ((w.clock.t + 20 * MIN) % (5 * MIN));
    await g.handle(w.ctx, a, { action: 'post', title: 'Piano night', place: 'cafe', startsAt });
    await g.flush();
    const res = w.received(a, 'gathering_result') as GatheringResultPayload[];
    expect(res[res.length - 1]).toMatchObject({ ok: true });
    const today = (viewer: string) => createToday(fakeSources({ now: w.clock.now, nextGathering: (v) => g.nextFor(v) })).get(viewer);
    expect((await today(pid(b))).nextGathering).toEqual({ title: 'Piano night', place: 'cafe', startsAt });
    await w.moderation.block(w.ctx, c, { target: a }); // C blocks A
    expect((await today(pid(c))).nextGathering).toBeNull();
    await w.moderation.block(w.ctx, a, { target: b }); // A blocks B
    expect((await today(pid(b))).nextGathering).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The route on a real server
// ---------------------------------------------------------------------------

let base = '';
let stop: () => Promise<void> = async () => {};

beforeAll(async () => {
  const { defineRoom, defineServer } = await import('@colyseus/core');
  const { WebSocketTransport } = await import('@colyseus/ws-transport');
  const { createApiRouter } = await import('../src/http/api.js');
  const { WorldRoom } = await import('../src/rooms/WorldRoom.js');
  const { initServices } = await import('../src/services.js');
  const { ROOM_NAME } = await import('@elsewhere/shared');
  const persistence = createPersistence({ dataDir: 'memory://' });
  const svc = await initServices({ persistence });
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

async function call(path: string, token?: string) {
  const res = await fetch(base + path, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> };
}

describe('GET /api/today', { timeout: 60_000 }, () => {
  it('401 without a session or with a bad one; with a session exactly the five keys and real counts', async () => {
    expect((await call('/api/today')).status).toBe(401);
    expect((await call('/api/today', 'not-a-real-session-token-000000')).status).toBe(401);
    const res = await fetch(`${base}/api/session/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Newcomer' }) });
    const g = (await res.json()) as { token: string; profile: { profileId: string } };
    const r = await call('/api/today', g.token);
    expect(r.status).toBe(200);
    expect(Object.keys(r.body).sort()).toEqual([...TODAY_KEYS].sort());
    // A fresh server: only this guest was seen; nobody is connected; no issue yet; nothing planned.
    expect(r.body).toMatchObject({ visitors24h: 1, onlineNow: 0, latestGazette: null, nextGathering: null });
    expect(typeof r.body.fountainNeeds).toBe('number');
    const text = JSON.stringify(r.body);
    expect(text).not.toContain(g.profile.profileId);
    expect(text).not.toContain('Newcomer');
  });
});
