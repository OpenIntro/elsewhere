/**
 * Cycle 08w (Brief WS): the weather service (server/src/weather), its env switches (server/src/env.ts
 * weatherEnvFrom) and the admin override route (server/src/http/admin.ts). Fake room contexts in the
 * server/test/helpers.ts style (a manual clock, every send recorded); the admin route over real HTTP.
 */
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONFIG, S2C, festiveAt, quantizeWetness, seasonAt, seasonPhaseAt, snowCoverAt, weatherAt, wetnessAt, type S2CType, type WeatherOverride, type WeatherPayload } from '@elsewhere/shared';
import { rainEnvFrom, weatherEnvFrom } from '../src/env.js';
import { parseWeatherAdminBody } from '../src/http/admin.js';
import type { RoomContext } from '../src/rooms/RoomContext.js';
import { NO_OVERRIDE, createWeather, weatherChangeKey, type WeatherOptions, type WeatherService } from '../src/weather/index.js';
import { FakeClock } from './helpers.js';

const W = CONFIG.weather;
const SLOT = W.slotMinutes * 60_000;
/** A Wednesday in December 2026, mid-slot. */
const DEC = Date.UTC(2026, 11, 9, 14, 7, 0);

interface Sent {
  to: string;
  type: S2CType;
  payload: unknown;
}

/** A minimal fake room: sessions, a recorded outbox, a welcome on join (as WorldRoom sends it) and the service hooks. */
function fakeRoom(svc: WeatherService, clock: FakeClock, roomId: string) {
  const sessions = new Set<string>();
  const sent: Sent[] = [];
  const ctx = {
    roomId,
    now: clock.now,
    sessionIds: () => [...sessions],
    send: (to: string, type: S2CType, payload: unknown) => void sent.push({ to, type, payload }),
    broadcast: (type: S2CType, payload: unknown) => {
      for (const s of sessions) sent.push({ to: s, type, payload });
    },
  } as unknown as RoomContext;
  svc.onRoomCreate?.(ctx);
  let n = 0;
  return {
    ctx,
    sent,
    async join(): Promise<string> {
      const sid = `${roomId}-s${++n}`;
      sessions.add(sid);
      ctx.send(sid, S2C.welcome, {} as never);
      await svc.onPlayerJoin?.(ctx, sid);
      return sid;
    },
    tick(): void {
      svc.tick?.(ctx, 50);
    },
    /** Only this session's messages (types, in order). */
    types: (sid: string) => sent.filter((s) => s.to === sid).map((s) => s.type),
    /** This session's weather payloads (new helper: filters `weather` only). */
    weather: (sid: string) => sent.filter((s) => s.to === sid && s.type === S2C.weather).map((s) => s.payload as WeatherPayload),
  };
}

function service(clock: FakeClock, patch: Partial<WeatherOptions> = {}, override: Partial<WeatherOverride> = {}): WeatherService {
  return createWeather({ enabled: true, seed: 'test-seed', slotMs: SLOT, particlesOnPhones: true, override: { ...NO_OVERRIDE, ...override }, now: clock.now, log: () => undefined, ...patch });
}

function clockAt(t: number): FakeClock {
  const c = new FakeClock();
  c.t = t;
  return c;
}

/** The model payload a fresh service computes (same rules as the server, from the shared functions). */
function modelFor(t: number, seed = 'test-seed') {
  const p = { seed, slotMs: SLOT, slotsPerFront: W.slotsPerFront, rain: W.rainEnabled };
  const w = weatherAt(t, p);
  const q = W.cover.quantum;
  // Brief TW (cycle 09): the payload also carries the season phase and its progress (2 decimals).
  const ph = seasonPhaseAt(t);
  return { season: seasonAt(t), festive: festiveAt(t), kind: w.kind, intensity: Math.round(w.intensity * 100) / 100, snowCover: Number((Math.round(snowCoverAt(t, p) / q) * q).toFixed(4)), nextChangeAt: w.slotEnd, since: w.slotStart, phase: ph.phase, phaseProgress: Math.round(ph.progress * 100) / 100 };
}

describe('weather service: delivery', () => {
  it('a join gets exactly one weather message, right after its welcome', async () => {
    const clock = clockAt(DEC);
    const svc = service(clock);
    const room = fakeRoom(svc, clock, 'r1');
    const a = await room.join();
    expect(room.types(a)).toEqual([S2C.welcome, S2C.weather]);
    for (let i = 0; i < 20; i++) room.tick();
    expect(room.weather(a)).toHaveLength(1);
    expect(room.weather(a)[0]).toEqual(svc.current());
  });

  it('ticks broadcast only when the change key changes', async () => {
    const clock = clockAt(DEC);
    const svc = service(clock, {}, { weather: { kind: 'snow', intensity: 0.5 }, cover: 0.4 });
    const room = fakeRoom(svc, clock, 'r1');
    const a = await room.join();
    // Same slot, re-evaluated several times: nothing new.
    for (let i = 0; i < 5; i++) {
      clock.advance(W.evalMs);
      room.tick();
    }
    expect(room.weather(a)).toHaveLength(1);
    // An override changes the key: exactly one broadcast, with a fade from the old state.
    svc.setAdminOverride({ weather: { kind: 'snow', intensity: 0.9 } });
    room.tick();
    room.tick();
    const got = room.weather(a);
    expect(got).toHaveLength(2);
    expect(got[1]).toMatchObject({ kind: 'snow', intensity: 0.9, from: { kind: 'snow', intensity: 0.5 }, since: clock.t, forced: true });
    // A cover change below the quantum is not sent; at the quantum it is.
    svc.setAdminOverride({ cover: 0.4 + W.cover.quantum / 4 });
    room.tick();
    expect(room.weather(a)).toHaveLength(2);
    svc.setAdminOverride({ cover: 0.4 + W.cover.quantum });
    room.tick();
    expect(room.weather(a)).toHaveLength(3);
    // since/from change only with kind or intensity.
    expect(room.weather(a)[2]!.since).toBe(got[1]!.since);
  });

  it('the cache: one evaluation per evalMs, process-wide', () => {
    const clock = clockAt(DEC);
    const svc = service(clock);
    const p1 = svc.current();
    clock.advance(W.evalMs - 1);
    expect(svc.current()).toBe(p1);
  });

  it('two rooms get equal payloads; a late joiner equals the earlier ones', async () => {
    const clock = clockAt(DEC);
    const svc = service(clock);
    const r1 = fakeRoom(svc, clock, 'r1');
    const r2 = fakeRoom(svc, clock, 'r2');
    const a = await r1.join();
    clock.advance(3_000);
    const b = await r2.join();
    clock.advance(W.evalMs * 2);
    r1.tick();
    r2.tick();
    const late = await r2.join();
    const last = (xs: WeatherPayload[]) => xs[xs.length - 1];
    expect(last(r1.weather(a))).toEqual(last(r2.weather(b)));
    expect(last(r2.weather(late))).toEqual(last(r1.weather(a)));
    // Across many slots the rooms keep agreeing.
    for (let i = 0; i < 300; i++) {
      clock.advance(W.evalMs * 7);
      r1.tick();
      r2.tick();
      expect(last(r1.weather(a))).toEqual(last(r2.weather(b)));
    }
  });

  it('the model payload matches the shared functions and is the same after a restart', () => {
    for (let i = 0; i < 40; i++) {
      const t = DEC + i * 5_432_100;
      const clock = clockAt(t);
      const one = service(clock).current();
      const two = service(clock).current(); // a restart at the same moment
      expect(two).toEqual(one);
      const m = modelFor(t);
      expect(one).toEqual({ ...m, from: { kind: m.kind, intensity: m.intensity }, rampMs: W.rampMs, forced: false, particlesOnPhones: true });
    }
  });

  // Cycle 09 (Brief RA), updated on purpose: rain is built; RAIN_ENABLED=0 (rainEnabled: false) is the off switch.
  it('never sends rain while it is disabled (RAIN_ENABLED=0)', () => {
    let springRain = 0;
    for (let i = 0; i < 400; i++) {
      const clock = clockAt(Date.UTC(2027, 3, 1) + i * SLOT * W.slotsPerFront);
      const off = service(clock, { rainEnabled: false, rainParticlesOnPhones: true }, { season: 'spring' }).current();
      expect(off.kind).not.toBe('rain');
      expect(off.wetness).toBeUndefined();
      expect(off.rainParticlesOnPhones).toBeUndefined();
      if (service(clock, {}, { season: 'spring' }).current().kind === 'rain') springRain++;
    }
    expect(springRain).toBeGreaterThan(40);
    // Forcing rain is impossible at every entry point while rain is switched off.
    expect(weatherEnvFrom({ WEATHER_FORCE: 'rain', RAIN_ENABLED: '0' }, () => undefined).override.weather).toBeNull();
    expect(() => parseWeatherAdminBody({ weather: 'rain:0.5' }, false)).toThrow();
    // Even a hand-made override (a caller bypassing the parser) is turned into overcast.
    const svc = service(clockAt(DEC), { rainEnabled: false }, { weather: { kind: 'rain', intensity: 0.4 } });
    expect(svc.current()).toMatchObject({ kind: 'overcast', intensity: 0.4 });
    // With rain on, the same forces are accepted.
    expect(weatherEnvFrom({ WEATHER_FORCE: 'rain:0.8' }, () => undefined).override.weather).toEqual({ kind: 'rain', intensity: 0.8 });
    expect(parseWeatherAdminBody({ weather: 'rain' }, true)).toEqual({ weather: { kind: 'rain', intensity: 1 } });
  });

  it('gate() follows the payload', () => {
    const clock = clockAt(DEC);
    const svc = service(clock, {}, { cover: 0.3, festive: false });
    expect(svc.gate()).toEqual({ festive: false, snowOnGround: true, snowGone: false });
    svc.setAdminOverride({ cover: 0, festive: true });
    expect(svc.gate()).toEqual({ festive: true, snowOnGround: false, snowGone: true });
  });
});

describe('weather service: switches and precedence', () => {
  const quiet = () => undefined;

  it('defaults: everything from the model and the date', () => {
    const e = weatherEnvFrom({}, quiet);
    expect(e).toEqual({ enabled: true, seed: undefined, slotMs: SLOT, particlesOnPhones: true, override: NO_OVERRIDE });
  });

  it('parses every switch', () => {
    const e = weatherEnvFrom(
      { WEATHER_ENABLED: '0', WEATHER_FORCE: 'snow:0.6', WEATHER_FORCE_COVER: '0.7', SEASON_FORCE: 'summer', FESTIVE_FORCE: 'on', WEATHER_SEED: 'e2e', WEATHER_SLOT_MINUTES: '1', WEATHER_PHONE_PARTICLES: 'false' },
      quiet,
    );
    expect(e).toEqual({ enabled: false, seed: 'e2e', slotMs: 60_000, particlesOnPhones: false, override: { weather: { kind: 'snow', intensity: 0.6 }, cover: 0.7, season: 'summer', festive: true } });
    expect(weatherEnvFrom({ WEATHER_ENABLED: 'false', FESTIVE_FORCE: 'off', WEATHER_FORCE_COVER: '3' }, quiet)).toMatchObject({ enabled: false, override: { festive: false, cover: 1 } });
    expect(weatherEnvFrom({ WEATHER_ENABLED: 'on', WEATHER_FORCE: 'clear' }, quiet)).toMatchObject({ enabled: true, override: { weather: { kind: 'clear', intensity: 0 } } });
  });

  it('bad values warn and are ignored', () => {
    const warnings: string[] = [];
    const e = weatherEnvFrom(
      { WEATHER_ENABLED: 'maybe', WEATHER_FORCE: 'hail', WEATHER_FORCE_COVER: 'lots', SEASON_FORCE: 'monsoon', FESTIVE_FORCE: 'sometimes', WEATHER_SLOT_MINUTES: '0', WEATHER_PHONE_PARTICLES: '2' },
      (m) => warnings.push(m),
    );
    expect(e).toEqual({ enabled: true, seed: undefined, slotMs: SLOT, particlesOnPhones: true, override: NO_OVERRIDE });
    expect(warnings).toHaveLength(7);
    // Cycle 09 (Brief RA), updated on purpose: a forced rain is refused only with rain switched off.
    const rain: string[] = [];
    weatherEnvFrom({ WEATHER_FORCE: 'rain:0.5', RAIN_ENABLED: '0' }, (m) => rain.push(m));
    expect(rain[0]).toMatch(/RAIN_ENABLED=0/);
  });

  it('WEATHER_ENABLED=0: clear and no cover, season and festive unchanged; an explicit force still wins', () => {
    const clock = clockAt(DEC);
    const off = service(clock, { enabled: false }).current();
    expect(off).toMatchObject({ kind: 'clear', intensity: 0, snowCover: 0, season: 'winter', festive: true, forced: false });
    const forcedOff = service(clock, { enabled: false }, { weather: { kind: 'snow', intensity: 0.6 }, cover: 0.5 }).current();
    expect(forcedOff).toMatchObject({ kind: 'snow', intensity: 0.6, snowCover: 0.5, forced: true });
  });

  it('SEASON_FORCE drives the season and the model; FESTIVE_FORCE the period; WEATHER_PHONE_PARTICLES is passed on', () => {
    const clock = clockAt(DEC);
    const summer = service(clock, {}, { season: 'summer' });
    expect(summer.current().season).toBe('summer');
    for (let i = 0; i < 200; i++) {
      clock.t = DEC + i * SLOT * W.slotsPerFront;
      expect(service(clock, {}, { season: 'summer' }).current()).toMatchObject({ season: 'summer', snowCover: 0 });
      expect(service(clock, {}, { season: 'summer' }).current().kind).not.toBe('snow');
    }
    clock.t = DEC;
    expect(service(clock, {}, { festive: false }).current().festive).toBe(false);
    expect(service(clockAt(Date.UTC(2027, 6, 1)), {}, { festive: true }).current().festive).toBe(true);
    expect(service(clock, { particlesOnPhones: false }).current().particlesOnPhones).toBe(false);
  });

  it('WEATHER_SEED and WEATHER_SLOT_MINUTES change the model', () => {
    let differs = 0;
    for (let i = 0; i < 100; i++) {
      const clock = clockAt(DEC + i * SLOT * W.slotsPerFront);
      const a = service(clock, { seed: 'a' }).current();
      const b = service(clock, { seed: 'b' }).current();
      if (a.kind !== b.kind || a.intensity !== b.intensity) differs++;
    }
    expect(differs).toBeGreaterThan(20);
    const p = service(clockAt(DEC), { slotMs: 60_000 }).current();
    expect(p.nextChangeAt - p.since).toBe(60_000);
  });

  it('precedence: admin > env force > model; reset restores the env forces', () => {
    const clock = clockAt(DEC);
    const svc = service(clock, {}, { weather: { kind: 'overcast', intensity: 0.5 }, cover: 0.2, season: 'autumn', festive: false });
    expect(svc.current()).toMatchObject({ kind: 'overcast', intensity: 0.5, snowCover: 0.2, season: 'autumn', festive: false, forced: true });
    svc.setAdminOverride({ weather: { kind: 'snow', intensity: 0.8 }, cover: 0.6, festive: true });
    expect(svc.current()).toMatchObject({ kind: 'snow', intensity: 0.8, snowCover: 0.6, season: 'autumn', festive: true, forced: true });
    // null clears one admin field (back to env), {} clears none.
    svc.setAdminOverride({ cover: null });
    expect(svc.current().snowCover).toBe(0.2);
    svc.setAdminOverride({});
    expect(svc.current()).toMatchObject({ kind: 'snow', festive: true });
    expect(svc.adminState().admin).toEqual({ weather: { kind: 'snow', intensity: 0.8 }, cover: null, season: null, festive: true });
    svc.setAdminOverride({ reset: true });
    expect(svc.current()).toMatchObject({ kind: 'overcast', intensity: 0.5, snowCover: 0.2, festive: false });
    expect(svc.adminState()).toMatchObject({ admin: NO_OVERRIDE, env: { cover: 0.2, season: 'autumn' } });
    // Without env forces, reset goes back to the model (forced false).
    const plain = service(clock);
    plain.setAdminOverride({ weather: { kind: 'snow', intensity: 1 } });
    plain.setAdminOverride({ reset: true });
    expect(plain.current()).toMatchObject({ kind: modelFor(DEC).kind, forced: false });
  });

  it('change key covers the listed fields', () => {
    const base = service(clockAt(DEC)).current();
    const k = weatherChangeKey(base);
    expect(weatherChangeKey({ ...base, since: base.since + 1, from: { kind: 'snow', intensity: 1 } })).toBe(k);
    for (const patch of [{ season: 'spring' }, { festive: !base.festive }, { kind: base.kind === 'snow' ? 'clear' : 'snow' }, { intensity: base.intensity + 0.01 }, { snowCover: base.snowCover + W.cover.quantum }, { forced: !base.forced }, { particlesOnPhones: !base.particlesOnPhones }] as Partial<WeatherPayload>[]) {
      expect(weatherChangeKey({ ...base, ...patch }), JSON.stringify(patch)).not.toBe(k);
    }
  });
});

describe('admin body parsing', () => {
  it('validates each field', () => {
    expect(parseWeatherAdminBody({ weather: 'snow:0.8', cover: 0.6, festive: true })).toEqual({ weather: { kind: 'snow', intensity: 0.8 }, cover: 0.6, festive: true });
    expect(parseWeatherAdminBody({ weather: null, cover: null, season: null, festive: null })).toEqual({ weather: null, cover: null, season: null, festive: null });
    expect(parseWeatherAdminBody({ cover: 7, season: 'winter' })).toEqual({ cover: 1, season: 'winter' });
    expect(parseWeatherAdminBody({})).toEqual({});
    expect(parseWeatherAdminBody({ reset: true })).toEqual({ reset: true });
    for (const bad of [{ weather: 'hail' }, { weather: 3 }, { cover: '0.5' }, { cover: Number.NaN }, { season: 'monsoon' }, { festive: 'yes' }, [], null, 'snow']) {
      expect(() => parseWeatherAdminBody(bad), JSON.stringify(bad)).toThrow();
    }
  });
});

describe('admin route (HTTP)', { timeout: 60_000 }, () => {
  const saved = process.env.ADMIN_TOKEN;
  afterEach(() => {
    if (saved === undefined) delete process.env.ADMIN_TOKEN;
    else process.env.ADMIN_TOKEN = saved;
    vi.resetModules();
  });

  async function serve() {
    const express = (await import('express')).default;
    const { createApiRouter } = await import('../src/http/api.js');
    const app = express();
    app.use(createApiRouter());
    const srv = app.listen(0);
    await new Promise((r) => srv.once('listening', r));
    const base = `http://localhost:${(srv.address() as AddressInfo).port}`;
    const call = async (method: string, body?: unknown, token?: string) => {
      const res = await fetch(`${base}/api/admin/weather`, {
        method,
        headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, any> };
    };
    return { call, close: () => new Promise((r) => srv.close(r)) };
  }

  it('404 when ADMIN_TOKEN is not configured', async () => {
    delete process.env.ADMIN_TOKEN;
    vi.resetModules();
    const s = await serve();
    try {
      expect((await s.call('GET')).status).toBe(404);
      expect((await s.call('POST', { weather: 'snow' }, 'anything-at-all-123')).status).toBe(404);
    } finally {
      await s.close();
    }
  });

  it('401 with a wrong token; 200 sets and clears (memory-only)', async () => {
    const ADMIN = 'weather-admin-token-0123456789';
    process.env.ADMIN_TOKEN = ADMIN;
    vi.resetModules();
    const { initServices } = await import('../src/services.js');
    const { createPersistence } = await import('../src/persistence/index.js');
    const svc = await initServices({ persistence: createPersistence({ dataDir: 'memory://' }) });
    const s = await serve();
    try {
      expect((await s.call('GET')).status).toBe(401);
      expect((await s.call('GET', undefined, 'wrong-token-wrong-token')).status).toBe(401);
      expect((await s.call('POST', { weather: 'snow' }, 'wrong-token-wrong-token')).status).toBe(401);
      const got = await s.call('GET', undefined, ADMIN);
      expect(got.status).toBe(200);
      expect(got.body.admin).toEqual(NO_OVERRIDE);
      const set = await s.call('POST', { weather: 'snow:0.8', cover: 0.6, festive: true }, ADMIN);
      expect(set.status).toBe(200);
      expect(set.body.payload).toMatchObject({ kind: 'snow', intensity: 0.8, snowCover: 0.6, festive: true, forced: true });
      expect(svc.weather.current()).toMatchObject({ kind: 'snow', snowCover: 0.6 });
      // Cycle 09 (Brief RA), updated on purpose: rain is accepted (RAIN_ENABLED is on by default); junk is not.
      expect((await s.call('POST', { weather: 'rain' }, ADMIN)).body.payload).toMatchObject({ kind: 'rain', intensity: 1 });
      expect((await s.call('POST', { weather: 'hail' }, ADMIN)).status).toBe(400);
      expect((await s.call('POST', { cover: null }, ADMIN)).body.admin).toMatchObject({ cover: null, festive: true });
      const reset = await s.call('POST', { reset: true }, ADMIN);
      expect(reset.status).toBe(200);
      expect(reset.body.admin).toEqual(NO_OVERRIDE);
    } finally {
      await s.close();
      svc.gazette.stop();
      await svc.persistence.close();
    }
  });
});

describe('server-time sync (C2S.timeSync → S2C.timeSync)', () => {
  it('answers a joined player with the echoed t and the server time; validates and rate-limits', async () => {
    const { createTimeSyncHandler, parseTimeSync, TIME_SYNC_MIN_INTERVAL_MS } = await import('../src/weather/timeSync.js');
    const clock = clockAt(DEC);
    const sent: { to: string; type: string; payload: unknown }[] = [];
    const players = new Set(['p1']);
    const ctx = { getPlayer: (id: string) => (players.has(id) ? {} : undefined), send: (to: string, type: string, payload: unknown) => sent.push({ to, type, payload }) } as unknown as RoomContext;
    const handle = createTimeSyncHandler(ctx, clock.now);
    expect(handle('p1', { t: 123.5 })).toBe(true);
    expect(sent).toEqual([{ to: 'p1', type: S2C.timeSync, payload: { t: 123.5, serverTime: DEC } }]);
    // Too soon: dropped silently.
    clock.advance(TIME_SYNC_MIN_INTERVAL_MS - 1);
    expect(handle('p1', { t: 1 })).toBe(false);
    clock.advance(1);
    expect(handle('p1', { t: 2 })).toBe(true);
    expect(sent).toHaveLength(2);
    // Not a joined player; malformed payloads.
    clock.advance(10_000);
    expect(handle('ghost', { t: 1 })).toBe(false);
    for (const bad of [null, [], {}, { t: '1' }, { t: Number.NaN }, { t: Number.POSITIVE_INFINITY }, { t: 1e16 }, 'x']) expect(handle('p1', bad), JSON.stringify(bad)).toBe(false);
    expect(sent).toHaveLength(2);
    expect(parseTimeSync({ t: 0, extra: 1 })).toEqual({ t: 0 });
  });

  it('resync after an automatic reconnect: the session that missed a change gets the current payload', async () => {
    const { createTimeSyncHandler, parseTimeSync, WEATHER_RESYNC_MIN_INTERVAL_MS } = await import('../src/weather/timeSync.js');
    expect(parseTimeSync({ t: 1, resync: true })).toEqual({ t: 1, resync: true });
    expect(parseTimeSync({ t: 1, resync: 'yes' })).toEqual({ t: 1 });
    const clock = clockAt(DEC);
    const svc = service(clock);
    const room = fakeRoom(svc, clock, 'r1');
    const a = await room.join();
    const b = await room.join();
    // B's socket drops: Colyseus keeps the seat (still a player) but the room's broadcasts do not reach it.
    const dropped = new Set([b]);
    const realBroadcast = room.ctx.broadcast.bind(room.ctx);
    (room.ctx as { broadcast: RoomContext['broadcast'] }).broadcast = ((type: S2CType, payload: unknown) => {
      for (const sid of room.ctx.sessionIds()) if (!dropped.has(sid)) room.sent.push({ to: sid, type, payload });
    }) as RoomContext['broadcast'];
    svc.setAdminOverride({ weather: { kind: 'overcast', intensity: 0.5 }, cover: 0.3 });
    room.tick();
    const latest = (sid: string) => room.weather(sid).at(-1)!;
    expect(latest(a)).toMatchObject({ kind: 'overcast', intensity: 0.5, snowCover: 0.3 });
    expect(latest(b)).not.toMatchObject({ kind: 'overcast', snowCover: 0.3 });
    // The drop window ends; the room's key is already current, so ticks send nothing more.
    dropped.clear();
    (room.ctx as { broadcast: RoomContext['broadcast'] }).broadcast = realBroadcast;
    room.tick();
    expect(latest(b)).not.toMatchObject({ kind: 'overcast' });
    // The client's resync request (sent on 'resumed') brings B level with A.
    const ctx = { ...room.ctx, getPlayer: (id: string) => (room.ctx.sessionIds().includes(id) ? {} : undefined), send: room.ctx.send } as unknown as RoomContext;
    const handle = createTimeSyncHandler(ctx, clock.now, () => svc.current());
    expect(handle(b, { t: clock.t, resync: true })).toBe(true);
    expect(latest(b)).toEqual(latest(a));
    const types = room.types(b).slice(-2);
    expect(types).toEqual([S2C.weather, S2C.timeSync]);
    // Rate limit: one resend per second per session (the time answer has its own 500 ms limit).
    const n = room.weather(b).length;
    clock.advance(WEATHER_RESYNC_MIN_INTERVAL_MS - 1);
    handle(b, { t: clock.t, resync: true });
    expect(room.weather(b)).toHaveLength(n);
    clock.advance(1);
    handle(b, { t: clock.t, resync: true });
    expect(room.weather(b)).toHaveLength(n + 1);
    // A plain time-sync request never resends the weather; nor does a handler without a weather source.
    clock.advance(5_000);
    handle(b, { t: clock.t });
    expect(room.weather(b)).toHaveLength(n + 1);
    clock.advance(5_000);
    createTimeSyncHandler(ctx, clock.now)(b, { t: clock.t, resync: true });
    expect(room.weather(b)).toHaveLength(n + 1);
  });
});

describe('Brief TW: the season phase in the payload', () => {
  const quiet = () => undefined;
  const round2 = (v: number) => Math.round(v * 100) / 100;

  it('the model payload carries seasonPhaseAt (2 decimals) and every room / joiner gets the same', async () => {
    for (const t of [DEC, Date.UTC(2027, 1, 20, 9), Date.UTC(2027, 2, 31, 23), Date.UTC(2027, 4, 2), Date.UTC(2027, 6, 15), Date.UTC(2027, 9, 30)]) {
      const p = service(clockAt(t)).current();
      const want = seasonPhaseAt(t);
      expect(p.phase).toBe(want.phase);
      expect(p.phaseProgress).toBe(round2(want.progress));
    }
    const clock = clockAt(DEC);
    const svc = service(clock);
    const r1 = fakeRoom(svc, clock, 'r1');
    const r2 = fakeRoom(svc, clock, 'r2');
    const a = await r1.join();
    clock.advance(W.evalMs * 3);
    const b = await r2.join();
    expect(r1.weather(a)[0]!.phase).toBe('deep_winter');
    expect(r2.weather(b)[0]!.phase).toBe(r1.weather(a)[0]!.phase);
    expect(r2.weather(b)[0]!.phaseProgress).toBe(r1.weather(a)[0]!.phaseProgress);
  });

  it('winter weather kinds and cover are unchanged by the phase and by forcing it', () => {
    for (let i = 0; i < 120; i++) {
      const t = DEC + i * 3_123_457;
      const plain = service(clockAt(t)).current();
      const forced = service(clockAt(t), {}, { phase: { phase: 'summer', progress: 0.5 } }).current();
      const m = modelFor(t);
      expect(plain).toMatchObject({ kind: m.kind, intensity: m.intensity, snowCover: m.snowCover, season: 'winter' });
      expect(forced).toMatchObject({ kind: m.kind, intensity: m.intensity, snowCover: m.snowCover, season: 'winter', phase: 'summer', phaseProgress: 0.5, forced: true });
    }
  });

  it('SEASON_FORCE maps to the middle of the season main phase', () => {
    const clock = clockAt(DEC);
    expect(service(clock, {}, { season: 'winter' }).current()).toMatchObject({ season: 'winter', phase: 'deep_winter', phaseProgress: 0.5 });
    expect(service(clock, {}, { season: 'spring' }).current()).toMatchObject({ season: 'spring', phase: 'spring', phaseProgress: 0.5 });
    expect(service(clock, {}, { season: 'summer' }).current()).toMatchObject({ phase: 'summer', phaseProgress: 0.5 });
    expect(service(clock, {}, { season: 'autumn' }).current()).toMatchObject({ phase: 'autumn', phaseProgress: 0.5 });
  });

  it('SEASON_PHASE_FORCE: parsed (name or name:progress), bad values warn and are ignored', () => {
    expect(weatherEnvFrom({ SEASON_PHASE_FORCE: 'deep_winter' }, quiet).override).toEqual({ ...NO_OVERRIDE, phase: { phase: 'deep_winter', progress: 0.5 } });
    expect(weatherEnvFrom({ SEASON_PHASE_FORCE: 'Spring:0.2' }, quiet).override.phase).toEqual({ phase: 'spring', progress: 0.2 });
    const warnings: string[] = [];
    const e = weatherEnvFrom({ SEASON_PHASE_FORCE: 'winter' }, (m) => warnings.push(m));
    expect(e.override).toEqual(NO_OVERRIDE);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/SEASON_PHASE_FORCE=winter ignored/);
  });

  it('precedence admin > env > model; a forced phase beats a forced season at the same level; reset restores env', () => {
    const clock = clockAt(Date.UTC(2027, 6, 1)); // summer by the date
    expect(service(clock).current()).toMatchObject({ phase: 'summer', forced: false });
    const svc = service(clock, {}, { phase: { phase: 'deep_winter', progress: 0.5 }, season: 'autumn' });
    expect(svc.current()).toMatchObject({ season: 'autumn', phase: 'deep_winter', phaseProgress: 0.5, forced: true });
    svc.setAdminOverride({ season: 'spring' });
    expect(svc.current()).toMatchObject({ season: 'spring', phase: 'spring', phaseProgress: 0.5 });
    svc.setAdminOverride({ phase: { phase: 'early_spring', progress: 0.5 } });
    expect(svc.current()).toMatchObject({ season: 'spring', phase: 'early_spring' });
    expect(svc.adminState().admin.phase).toEqual({ phase: 'early_spring', progress: 0.5 });
    svc.setAdminOverride({ phase: null, season: null });
    expect(svc.current()).toMatchObject({ season: 'autumn', phase: 'deep_winter' });
    svc.setAdminOverride({ phase: { phase: 'late_winter', progress: 0.3 } });
    svc.setAdminOverride({ reset: true });
    expect(svc.current()).toMatchObject({ phase: 'deep_winter', phaseProgress: 0.5 });
  });

  it('WEATHER_ENABLED=0 sends no phase unless one is forced (clients keep the land as before)', () => {
    const clock = clockAt(DEC);
    const off = service(clock, { enabled: false }).current();
    expect(off.phase).toBeUndefined();
    expect(off.phaseProgress).toBeUndefined();
    expect(service(clock, { enabled: false }, { phase: { phase: 'spring', progress: 0.5 } }).current()).toMatchObject({ phase: 'spring', phaseProgress: 0.5 });
    expect(service(clock, { enabled: false }, { season: 'summer' }).current()).toMatchObject({ phase: 'summer', phaseProgress: 0.5 });
  });

  it('the change key includes the phase and the progress in 0.05 steps; an admin phase reaches every room once', async () => {
    const base = service(clockAt(DEC)).current();
    const k = weatherChangeKey(base);
    expect(weatherChangeKey({ ...base, phase: 'summer' })).not.toBe(k);
    expect(weatherChangeKey({ ...base, phaseProgress: base.phaseProgress! + 0.05 })).not.toBe(k);
    const onGrid = { ...base, phaseProgress: 0.4 };
    expect(weatherChangeKey({ ...onGrid, phaseProgress: 0.41 })).toBe(weatherChangeKey(onGrid));
    const clock = clockAt(DEC);
    const svc = service(clock, {}, { phase: { phase: 'deep_winter', progress: 0.5 } });
    const room = fakeRoom(svc, clock, 'r1');
    const a = await room.join();
    svc.setAdminOverride({ phase: { phase: 'early_spring', progress: 0.5 } });
    room.tick();
    room.tick();
    expect(room.weather(a).map((p) => p.phase)).toEqual(['deep_winter', 'early_spring']);
    // Weather fields do not move with it: no fade is started by a phase change.
    expect(room.weather(a)[1]!.since).toBe(room.weather(a)[0]!.since);
  });

  it('admin body: phase is a phase name (optionally :0..1) or null; anything else is refused', () => {
    expect(parseWeatherAdminBody({ phase: 'early_spring' })).toEqual({ phase: { phase: 'early_spring', progress: 0.5 } });
    expect(parseWeatherAdminBody({ phase: 'autumn:0.9' })).toEqual({ phase: { phase: 'autumn', progress: 0.9 } });
    expect(parseWeatherAdminBody({ phase: null })).toEqual({ phase: null });
    for (const bad of [{ phase: 'winter' }, { phase: 3 }, { phase: ['spring'] }, { phase: { phase: 'spring' } }, { phase: 'spring:x' }, { phase: `spring:${'1'.repeat(60)}` }]) {
      expect(() => parseWeatherAdminBody(bad), JSON.stringify(bad)).toThrow();
    }
  });

  it('the admin route sets and clears the phase (HTTP)', { timeout: 60_000 }, async () => {
    const ADMIN = 'weather-admin-token-0123456789';
    const saved = process.env.ADMIN_TOKEN;
    process.env.ADMIN_TOKEN = ADMIN;
    vi.resetModules();
    const { initServices } = await import('../src/services.js');
    const { createPersistence } = await import('../src/persistence/index.js');
    const express = (await import('express')).default;
    const { createApiRouter } = await import('../src/http/api.js');
    const svc = await initServices({ persistence: createPersistence({ dataDir: 'memory://' }) });
    const app = express();
    app.use(createApiRouter());
    const srv = app.listen(0);
    await new Promise((r) => srv.once('listening', r));
    const base = `http://localhost:${(srv.address() as AddressInfo).port}`;
    const post = async (body: unknown, token = ADMIN) => {
      const res = await fetch(`${base}/api/admin/weather`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
      return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, any> };
    };
    try {
      expect((await post({ phase: 'spring' }, 'wrong-token-wrong-token')).status).toBe(401);
      const set = await post({ phase: 'early_spring' });
      expect(set.status).toBe(200);
      expect(set.body.payload).toMatchObject({ phase: 'early_spring', phaseProgress: 0.5, forced: true });
      expect(svc.weather.current().phase).toBe('early_spring');
      expect((await post({ phase: 'monsoon' })).status).toBe(400);
      const cleared = await post({ phase: null });
      expect(cleared.status).toBe(200);
      expect(cleared.body.admin.phase).toBeNull();
    } finally {
      await new Promise((r) => srv.close(r));
      svc.gazette.stop();
      await svc.persistence.close();
      if (saved === undefined) delete process.env.ADMIN_TOKEN;
      else process.env.ADMIN_TOKEN = saved;
      vi.resetModules();
    }
  });
});

describe('Brief RA: rain, showers and wet ground in the payload', () => {
  const quiet = () => undefined;
  const SPRING = Date.UTC(2027, 3, 14, 9, 7);
  const q = CONFIG.weather.wetness.quantum;

  it('RAIN_ENABLED / RAIN_PHONE_PARTICLES: parsed in their own block (rain on, phone streaks OFF by default)', () => {
    expect(rainEnvFrom({}, quiet)).toEqual({ enabled: true, particlesOnPhones: false });
    expect(rainEnvFrom({ RAIN_ENABLED: '0', RAIN_PHONE_PARTICLES: '1' }, quiet)).toEqual({ enabled: false, particlesOnPhones: true });
    expect(rainEnvFrom({ RAIN_ENABLED: 'false', RAIN_PHONE_PARTICLES: 'on' }, quiet)).toEqual({ enabled: false, particlesOnPhones: true });
    const warnings: string[] = [];
    expect(rainEnvFrom({ RAIN_ENABLED: 'maybe', RAIN_PHONE_PARTICLES: 'lots' }, (m) => warnings.push(m))).toEqual({ enabled: true, particlesOnPhones: false });
    expect(warnings).toHaveLength(2);
  });

  it('the model payload carries the shared wetness (quantised; absent while dry) and the phone switch', () => {
    const p = { seed: 'test-seed', slotMs: SLOT, slotsPerFront: W.slotsPerFront, rain: true, seasonOf: () => 'spring' as const };
    let wetSeen = 0;
    for (let i = 0; i < 300; i++) {
      const t = SPRING + i * 1_234_567;
      const got = service(clockAt(t), { rainParticlesOnPhones: false }, { season: 'spring' }).current();
      const want = quantizeWetness(wetnessAt(t, p));
      expect(got.wetness ?? 0).toBe(want);
      if (want === 0) expect('wetness' in got).toBe(false);
      else wetSeen++;
      expect(got.rainParticlesOnPhones).toBe(false);
      expect(got.kind).toBe(weatherAt(t, p).kind);
    }
    expect(wetSeen).toBeGreaterThan(20);
  });

  it('winter payloads are unchanged: no wetness, and the phone switch only when the server passes it', () => {
    for (let i = 0; i < 100; i++) {
      const t = DEC + i * 3_123_457;
      const plain = service(clockAt(t)).current();
      expect('wetness' in plain).toBe(false);
      expect('rainParticlesOnPhones' in plain).toBe(false);
      expect(plain.kind).not.toBe('rain');
    }
    expect(service(clockAt(DEC), { rainParticlesOnPhones: true }).current().rainParticlesOnPhones).toBe(true);
  });

  it('a forced rain at boot is wet ground already; an admin clear dries it at dryPerHour; rain wets, snow does not', () => {
    const clock = clockAt(SPRING);
    const svc = service(clock, { rainParticlesOnPhones: true }, { weather: { kind: 'rain', intensity: 0.8 }, season: 'spring' });
    expect(svc.current()).toMatchObject({ kind: 'rain', intensity: 0.8, wetness: 1, rainParticlesOnPhones: true, forced: true });
    svc.setAdminOverride({ weather: { kind: 'clear', intensity: 0 } });
    expect(svc.current().wetness).toBe(1);
    clock.advance(30 * 60_000);
    svc.setAdminOverride({});
    expect(svc.adminState().wetness).toBeCloseTo(1 - CONFIG.weather.wetness.dryPerHour * 0.5, 4);
    expect(svc.current().wetness).toBe(quantizeWetness(1 - CONFIG.weather.wetness.dryPerHour * 0.5));
    clock.advance(2 * 3_600_000);
    svc.setAdminOverride({});
    expect('wetness' in svc.current()).toBe(false);
    // Rain again: wets at wetPerHour × intensity from dry.
    svc.setAdminOverride({ weather: { kind: 'rain', intensity: 0.5 } });
    clock.advance(15 * 60_000);
    svc.setAdminOverride({});
    expect(svc.adminState().wetness).toBeCloseTo(CONFIG.weather.wetness.wetPerHour * 0.5 * 0.25, 4);
    // Snow does not wet the ground.
    svc.setAdminOverride({ weather: { kind: 'snow', intensity: 1 } });
    const w0 = svc.adminState().wetness;
    clock.advance(15 * 60_000);
    svc.setAdminOverride({});
    expect(svc.adminState().wetness).toBeLessThan(w0);
  });

  it('the change key moves with the wetness quantum and the phone switch; a room hears a wetness step once', async () => {
    const base = service(clockAt(SPRING), { rainParticlesOnPhones: false }, { season: 'spring' }).current();
    const k = weatherChangeKey(base);
    expect(weatherChangeKey({ ...base, wetness: (base.wetness ?? 0) + q })).not.toBe(k);
    expect(weatherChangeKey({ ...base, rainParticlesOnPhones: true })).not.toBe(k);
    expect(weatherChangeKey({ ...base, wetness: 0 })).toBe(weatherChangeKey({ ...base, wetness: undefined }));
    const clock = clockAt(SPRING);
    const svc = service(clock, { rainParticlesOnPhones: false }, { weather: { kind: 'rain', intensity: 0.8 }, season: 'spring' });
    const room = fakeRoom(svc, clock, 'r1');
    const a = await room.join();
    svc.setAdminOverride({ weather: { kind: 'clear', intensity: 0 } });
    room.tick();
    const n = room.weather(a).length;
    // 1 → 0.95 needs 0.025 / 0.67 h ≈ 134 s of drying: nothing new before, one send after.
    for (let i = 0; i < 12; i++) {
      clock.advance(W.evalMs);
      room.tick();
    }
    expect(room.weather(a)).toHaveLength(n);
    for (let i = 0; i < 3; i++) {
      clock.advance(W.evalMs);
      room.tick();
    }
    expect(room.weather(a)).toHaveLength(n + 1);
    expect(room.weather(a).at(-1)!.wetness).toBe(0.95);
  });

  it('the admin parser accepts rain while rain is on, refuses it with RAIN_ENABLED=0', () => {
    expect(parseWeatherAdminBody({ weather: 'rain:0.8' }, true)).toEqual({ weather: { kind: 'rain', intensity: 0.8 } });
    expect(() => parseWeatherAdminBody({ weather: 'rain:0.8' }, false)).toThrow(/RAIN_ENABLED=0/);
    for (const bad of [{ weather: 'rain:x' }, { weather: 'rain:0.5:1' }, { weather: `rain:${'1'.repeat(60)}` }, { weather: ['rain'] }]) expect(() => parseWeatherAdminBody(bad, true), JSON.stringify(bad)).toThrow();
  });
});
