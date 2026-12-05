/**
 * Cycle 08w (Brief WS): the weather service (server/src/weather), its env switches (server/src/env.ts
 * weatherEnvFrom) and the admin override route (server/src/http/admin.ts). Fake room contexts in the
 * server/test/helpers.ts style (a manual clock, every send recorded); the admin route over real HTTP.
 */
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONFIG, S2C, festiveAt, seasonAt, seasonPhaseAt, snowCoverAt, weatherAt, wetnessAt, type S2CType, type WeatherOverride, type WeatherPayload } from '@elsewhere/shared';
import { weatherEnvFrom } from '../src/env.js';
import { parseWeatherAdminBody } from '../src/http/admin.js';
import type { RoomContext } from '../src/rooms/RoomContext.js';
import { NO_OVERRIDE, createWeather, resolvePhase, weatherChangeKey, type WeatherOptions, type WeatherService } from '../src/weather/index.js';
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
  const p = { seed, slotMs: SLOT, slotsPerFront: W.slotsPerFront, rain: W.rainEnabled, showers: true };
  const w = weatherAt(t, p);
  const q = W.cover.quantum;
  const wq = W.wet.quantum;
  // Brief TW: the land's phase by the date, progress rounded to 1/16.
  const ph = seasonPhaseAt(t);
  return { season: seasonAt(t), festive: festiveAt(t), kind: w.kind, intensity: Math.round(w.intensity * 100) / 100, snowCover: Number((Math.round(snowCoverAt(t, p) / q) * q).toFixed(4)), nextChangeAt: w.slotEnd, since: w.slotStart, phase: ph.phase, phaseProgress: Math.round(ph.progress * 16) / 16, wetness: Number((Math.round(wetnessAt(t, p) / wq) * wq).toFixed(4)) };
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

  it('never sends rain while it is disabled (Brief RA: RAIN_ENABLED=0), and no wetness', () => {
    for (let i = 0; i < 400; i++) {
      const clock = clockAt(Date.UTC(2027, 3, 1) + i * SLOT * W.slotsPerFront);
      const p = service(clock, { rain: false }, { season: 'spring' }).current();
      expect(p.kind).not.toBe('rain');
      expect(p.wetness).toBe(0);
    }
    // Forcing rain is impossible at every entry point while rain is off.
    expect(weatherEnvFrom({ WEATHER_FORCE: 'rain', RAIN_ENABLED: '0' }, () => undefined)).toMatchObject({ rain: false, override: { weather: null } });
    expect(() => parseWeatherAdminBody({ weather: 'rain:0.5' }, false)).toThrow(/RAIN_ENABLED=0/);
    // Even a hand-made override (a caller bypassing the parser) is turned into overcast.
    const svc = service(clockAt(DEC), { rain: false }, { weather: { kind: 'rain', intensity: 0.4 } });
    expect(svc.current()).toMatchObject({ kind: 'overcast', intensity: 0.4, wetness: 0 });
    expect(svc.rainEnabled()).toBe(false);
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
    expect(e).toEqual({ enabled: true, seed: undefined, slotMs: SLOT, particlesOnPhones: true, override: NO_OVERRIDE, rain: true });
  });

  it('parses every switch', () => {
    const e = weatherEnvFrom(
      { WEATHER_ENABLED: '0', WEATHER_FORCE: 'snow:0.6', WEATHER_FORCE_COVER: '0.7', SEASON_FORCE: 'summer', FESTIVE_FORCE: 'on', WEATHER_SEED: 'e2e', WEATHER_SLOT_MINUTES: '1', WEATHER_PHONE_PARTICLES: 'false' },
      quiet,
    );
    expect(e).toEqual({ enabled: false, seed: 'e2e', slotMs: 60_000, particlesOnPhones: false, override: { weather: { kind: 'snow', intensity: 0.6 }, cover: 0.7, season: 'summer', festive: true }, rain: true });
    expect(weatherEnvFrom({ WEATHER_ENABLED: 'false', FESTIVE_FORCE: 'off', WEATHER_FORCE_COVER: '3' }, quiet)).toMatchObject({ enabled: false, override: { festive: false, cover: 1 } });
    expect(weatherEnvFrom({ WEATHER_ENABLED: 'on', WEATHER_FORCE: 'clear' }, quiet)).toMatchObject({ enabled: true, override: { weather: { kind: 'clear', intensity: 0 } } });
  });

  it('bad values warn and are ignored', () => {
    const warnings: string[] = [];
    const e = weatherEnvFrom(
      { WEATHER_ENABLED: 'maybe', WEATHER_FORCE: 'hail', WEATHER_FORCE_COVER: 'lots', SEASON_FORCE: 'monsoon', FESTIVE_FORCE: 'sometimes', WEATHER_SLOT_MINUTES: '0', WEATHER_PHONE_PARTICLES: '2' },
      (m) => warnings.push(m),
    );
    expect(e).toEqual({ enabled: true, seed: undefined, slotMs: SLOT, particlesOnPhones: true, override: NO_OVERRIDE, rain: true });
    expect(warnings).toHaveLength(7);
    const rain: string[] = [];
    weatherEnvFrom({ WEATHER_FORCE: 'rain:0.5', RAIN_ENABLED: '0' }, (m) => rain.push(m));
    expect(rain[0]).toMatch(/rain is off \(RAIN_ENABLED=0\)/);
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
    for (const patch of [{ season: 'spring' }, { festive: !base.festive }, { kind: base.kind === 'snow' ? 'clear' : 'snow' }, { intensity: base.intensity + 0.01 }, { snowCover: base.snowCover + W.cover.quantum }, { forced: !base.forced }, { particlesOnPhones: !base.particlesOnPhones }, { phase: base.phase === 'summer' ? 'autumn' : 'summer' }, { phaseProgress: (base.phaseProgress ?? 0) + 1 / 16 }] as Partial<WeatherPayload>[]) {
      expect(weatherChangeKey({ ...base, ...patch }), JSON.stringify(patch)).not.toBe(k);
    }
  });
});

describe('Brief TW: the season phase on the server', () => {
  const quiet = () => undefined;

  it('by date: phase and progress (rounded to 1/16) follow seasonPhaseAt; WEATHER_ENABLED=0 does not change them', () => {
    for (const t of [DEC, Date.UTC(2027, 1, 20, 6), Date.UTC(2027, 2, 9), Date.UTC(2027, 4, 30, 23), Date.UTC(2027, 6, 4), Date.UTC(2027, 9, 17)]) {
      const s = seasonPhaseAt(t);
      const p = service(clockAt(t)).current();
      expect(p.phase).toBe(s.phase);
      expect(p.phaseProgress).toBe(Math.round(s.progress * 16) / 16);
      expect((p.phaseProgress! * 16) % 1).toBe(0);
      expect(p.forced).toBe(false);
      expect(service(clockAt(t), { enabled: false }).current()).toMatchObject({ phase: p.phase, phaseProgress: p.phaseProgress, season: p.season });
    }
  });

  it('SEASON_FORCE alone: the season\'s middle phase at 0.5; SEASON_PHASE_FORCE: the phase, its season, forced', () => {
    const clock = clockAt(DEC);
    expect(service(clock, {}, { season: 'winter' }).current()).toMatchObject({ season: 'winter', phase: 'deep_winter', phaseProgress: 0.5, forced: true });
    expect(service(clock, {}, { season: 'spring' }).current()).toMatchObject({ season: 'spring', phase: 'spring', phaseProgress: 0.5 });
    expect(service(clock, {}, { phase: 'early_spring' }).current()).toMatchObject({ season: 'spring', phase: 'early_spring', phaseProgress: 0.5, forced: true });
    expect(service(clock, {}, { phase: 'summer' }).current()).toMatchObject({ season: 'summer', phase: 'summer', festive: true });
    // A phase beats a contradicting season (R7), and forces the weather model's season too (no snow in summer).
    expect(service(clock, {}, { season: 'winter', phase: 'autumn' }).current()).toMatchObject({ season: 'autumn', phase: 'autumn' });
    for (let i = 0; i < 100; i++) {
      const c = clockAt(DEC + i * SLOT * W.slotsPerFront);
      expect(service(c, {}, { phase: 'summer' }).current().kind).not.toBe('snow');
    }
    expect(resolvePhase(DEC, NO_OVERRIDE, NO_OVERRIDE)).toEqual({ ...seasonPhaseAt(DEC), season: 'winter', forced: false });
  });

  it('admin beats env (phase over phase, phase over season); null clears back to env; reset clears it', () => {
    const svc = service(clockAt(DEC), {}, { phase: 'late_winter' });
    expect(svc.current().phase).toBe('late_winter');
    svc.setAdminOverride({ phase: 'spring' });
    expect(svc.current()).toMatchObject({ phase: 'spring', season: 'spring', forced: true });
    expect(svc.adminState().admin.phase).toBe('spring');
    svc.setAdminOverride({ festive: false }); // other fields leave the phase alone
    expect(svc.current().phase).toBe('spring');
    svc.setAdminOverride({ phase: null });
    expect(svc.current()).toMatchObject({ phase: 'late_winter', season: 'winter' });
    expect(svc.adminState().admin.phase ?? null).toBeNull();
    const env = service(clockAt(DEC), {}, { season: 'summer' });
    env.setAdminOverride({ phase: 'deep_winter' });
    expect(env.current()).toMatchObject({ phase: 'deep_winter', season: 'winter' });
    env.setAdminOverride({ reset: true });
    expect(env.current()).toMatchObject({ phase: 'summer', season: 'summer' });
    const plain = service(clockAt(DEC));
    plain.setAdminOverride({ phase: 'autumn' });
    expect(plain.current().forced).toBe(true);
    plain.setAdminOverride({ phase: null });
    expect(plain.current()).toMatchObject({ phase: 'deep_winter', forced: false });
  });

  it('an admin phase change re-sends to rooms (the change key includes it)', async () => {
    const clock = clockAt(DEC);
    const svc = service(clock);
    const room = fakeRoom(svc, clock, 'r1');
    const sid = await room.join();
    svc.setAdminOverride({ phase: 'early_spring' });
    room.tick();
    expect(room.weather(sid).at(-1)).toMatchObject({ phase: 'early_spring', phaseProgress: 0.5 });
  });

  it('SEASON_PHASE_FORCE: parsed (any case), junk warned and ignored, a contradicting SEASON_FORCE warned (phase wins)', () => {
    expect(weatherEnvFrom({ SEASON_PHASE_FORCE: ' Early_Spring ' }, quiet).override).toEqual({ ...NO_OVERRIDE, phase: 'early_spring' });
    expect(weatherEnvFrom({ SEASON_PHASE_FORCE: '' }, quiet).override).toEqual(NO_OVERRIDE);
    const w: string[] = [];
    expect(weatherEnvFrom({ SEASON_PHASE_FORCE: 'monsoon' }, (m) => w.push(m)).override).toEqual(NO_OVERRIDE);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatch(/SEASON_PHASE_FORCE=monsoon ignored/);
    const c: string[] = [];
    expect(weatherEnvFrom({ SEASON_PHASE_FORCE: 'summer', SEASON_FORCE: 'winter' }, (m) => c.push(m)).override).toMatchObject({ season: 'winter', phase: 'summer' });
    expect(c).toHaveLength(1);
    expect(c[0]).toMatch(/contradicts SEASON_FORCE=winter; the phase wins/);
    const ok: string[] = [];
    weatherEnvFrom({ SEASON_PHASE_FORCE: 'late_winter', SEASON_FORCE: 'winter' }, (m) => ok.push(m));
    expect(ok).toEqual([]);
  });

  it('admin body: phase is a phase name or null', () => {
    expect(parseWeatherAdminBody({ phase: 'autumn' })).toEqual({ phase: 'autumn' });
    expect(parseWeatherAdminBody({ phase: ' DEEP_WINTER ' })).toEqual({ phase: 'deep_winter' });
    expect(parseWeatherAdminBody({ phase: null })).toEqual({ phase: null });
    for (const bad of [{ phase: 'winter' }, { phase: 3 }, { phase: '' }, { phase: true }]) expect(() => parseWeatherAdminBody(bad), JSON.stringify(bad)).toThrow();
  });

  it('the e2e harness pins SEASON_PHASE_FORCE=summer unless a phase or season is forced (R8)', async () => {
    // @ts-expect-error plain ESM script without types
    const { weatherDefaults } = (await import('../../scripts/lib/server.mjs')) as { weatherDefaults: (e: Record<string, string>, o?: Record<string, string | undefined>) => Record<string, string> };
    expect(weatherDefaults({}, {})).toEqual({ WEATHER_ENABLED: '0', FESTIVE_FORCE: 'off', SEASON_PHASE_FORCE: 'summer' });
    // Cycle 10 (Brief TS, R12): a suite that names a season gets no phase force (SEASON_PHASE_FORCE=''), so an outer
    // one cannot beat its season.
    expect(weatherDefaults({ SEASON_FORCE: 'winter' }, {}).SEASON_PHASE_FORCE).toBe('');
    expect(weatherDefaults({ SEASON_PHASE_FORCE: 'autumn' }, {}).SEASON_PHASE_FORCE).toBe('autumn');
    // A key the suite sets, even to '', is its choice (e2e:weather and e2e:resync set SEASON_FORCE='' for the date).
    expect(weatherDefaults({ SEASON_FORCE: '' }, {}).SEASON_PHASE_FORCE).toBe('');
    expect(weatherDefaults({ SEASON_PHASE_FORCE: '', SEASON_FORCE: '' }, {}).SEASON_PHASE_FORCE).toBe('');
    expect(weatherDefaults({ WEATHER_ENABLED: '1' }, {}).SEASON_PHASE_FORCE).toBe('summer');
    expect(weatherDefaults({}, { E2E_WEATHER: 'on' })).toEqual({});
    // R12 holds with the outer forces on too (the rule sits before the E2E_WEATHER early return).
    expect(weatherDefaults({ SEASON_FORCE: 'spring' }, { E2E_WEATHER: 'on', SEASON_PHASE_FORCE: 'deep_winter' })).toEqual({ SEASON_FORCE: 'spring', SEASON_PHASE_FORCE: '' });
    expect(weatherDefaults({ SEASON_FORCE: 'winter', SEASON_PHASE_FORCE: 'late_winter' }, { E2E_WEATHER: 'on' }).SEASON_PHASE_FORCE).toBe('late_winter');
  });

  it('the boot line shows the phase', () => {
    const lines: string[] = [];
    service(clockAt(DEC), { log: (l) => lines.push(l) }, { phase: 'spring' });
    expect(lines[0]).toMatch(/phase=spring:0\.5 /);
    expect(lines[0]).toMatch(/env overrides: phase=spring/);
  });
});

describe('admin body parsing', () => {
  it('validates each field', () => {
    expect(parseWeatherAdminBody({ weather: 'snow:0.8', cover: 0.6, festive: true }, true)).toEqual({ weather: { kind: 'snow', intensity: 0.8 }, cover: 0.6, festive: true });
    expect(parseWeatherAdminBody({ weather: null, cover: null, season: null, festive: null })).toEqual({ weather: null, cover: null, season: null, festive: null });
    expect(parseWeatherAdminBody({ cover: 7, season: 'winter' })).toEqual({ cover: 1, season: 'winter' });
    expect(parseWeatherAdminBody({})).toEqual({});
    expect(parseWeatherAdminBody({ reset: true })).toEqual({ reset: true });
    for (const bad of [{ weather: 'hail' }, { weather: 3 }, { cover: '0.5' }, { cover: Number.NaN }, { season: 'monsoon' }, { festive: 'yes' }, [], null, 'snow']) {
      expect(() => parseWeatherAdminBody(bad, true), JSON.stringify(bad)).toThrow();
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
      // Brief RA: rain is on by default (RAIN_ENABLED unset): a rain force is taken, with wet ground at its intensity.
      const rain = await s.call('POST', { weather: 'rain:0.6' }, ADMIN);
      expect(rain.status).toBe(200);
      expect(rain.body.payload).toMatchObject({ kind: 'rain', intensity: 0.6, wetness: 0.6 });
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

describe('Brief RA: rain, wet ground and RAIN_ENABLED', () => {
  const quiet = () => undefined;
  const SPRING = Date.UTC(2027, 3, 1, 9, 5);

  it('RAIN_ENABLED: default on; 0/false/off turns it off; junk warns and keeps on', () => {
    expect(weatherEnvFrom({}, quiet).rain).toBe(true);
    for (const v of ['0', 'false', 'off', 'no', ' OFF ']) expect(weatherEnvFrom({ RAIN_ENABLED: v }, quiet).rain, v).toBe(false);
    for (const v of ['1', 'true', 'on', 'yes']) expect(weatherEnvFrom({ RAIN_ENABLED: v }, quiet).rain, v).toBe(true);
    const w: string[] = [];
    expect(weatherEnvFrom({ RAIN_ENABLED: 'sometimes' }, (m) => w.push(m)).rain).toBe(true);
    expect(w).toHaveLength(1);
  });

  it('WEATHER_FORCE=rain… parses while rain is on and is refused (one warning) while it is off', () => {
    expect(weatherEnvFrom({ WEATHER_FORCE: 'rain:0.8' }, quiet).override.weather).toEqual({ kind: 'rain', intensity: 0.8 });
    const w: string[] = [];
    expect(weatherEnvFrom({ WEATHER_FORCE: 'rain:0.8', RAIN_ENABLED: '0' }, (m) => w.push(m)).override.weather).toBeNull();
    expect(w).toEqual([expect.stringMatching(/RAIN_ENABLED=0/)]);
  });

  it('admin body: rain accepted while on, refused while off; clamped', () => {
    expect(parseWeatherAdminBody({ weather: 'rain:2' }, true)).toEqual({ weather: { kind: 'rain', intensity: 1 } });
    expect(parseWeatherAdminBody({ weather: 'rain' }, true)).toEqual({ weather: { kind: 'rain', intensity: 1 } });
    expect(() => parseWeatherAdminBody({ weather: 'rain' }, false)).toThrow(/RAIN_ENABLED=0/);
    expect(() => parseWeatherAdminBody({ weather: 'rain:abc' }, true)).toThrow(/rain/);
    expect(parseWeatherAdminBody({ weather: 'snow:0.5' }, false)).toEqual({ weather: { kind: 'snow', intensity: 0.5 } });
  });

  it('a rain force: kind rain, wetness = its intensity (on the quantum grid); other forces dry', () => {
    const clock = clockAt(SPRING);
    expect(service(clock, {}, { weather: { kind: 'rain', intensity: 0.8 } }).current()).toMatchObject({ kind: 'rain', intensity: 0.8, wetness: 0.8 });
    expect(service(clock, {}, { weather: { kind: 'rain', intensity: 0.33 } }).current()).toMatchObject({ kind: 'rain', intensity: 0.33, wetness: 0.35 });
    expect(service(clock, {}, { weather: { kind: 'snow', intensity: 0.8 } }).current().wetness).toBe(0);
    expect(service(clock, {}, { weather: { kind: 'clear', intensity: 0 } }).current().wetness).toBe(0);
    // WEATHER_ENABLED=0 without a force: dry.
    expect(service(clock, { enabled: false }).current().wetness).toBe(0);
    // An admin rain force over the model, then back to clear: wet, then dry at once in the payload.
    const svc = service(clock);
    expect(svc.setAdminOverride({ weather: { kind: 'rain', intensity: 0.8 } })).toMatchObject({ kind: 'rain', wetness: 0.8 });
    expect(svc.setAdminOverride({ weather: { kind: 'clear', intensity: 0 } })).toMatchObject({ kind: 'clear', wetness: 0 });
  });

  it('the model in spring: rain and showers as the shared functions say, wetness from wetnessAt (quantised)', () => {
    let rain = 0;
    let wet = 0;
    for (let i = 0; i < 300; i++) {
      const t = SPRING + i * 1_777_777;
      const clock = clockAt(t);
      const p = service(clock, {}, { season: 'spring' }).current();
      const m = { seed: 'test-seed', slotMs: SLOT, slotsPerFront: W.slotsPerFront, rain: true, showers: true, seasonOf: () => 'spring' as const };
      const w = weatherAt(t, m);
      expect(p.kind).toBe(w.kind);
      const q = W.wet.quantum;
      expect(p.wetness).toBe(Number((Math.round(wetnessAt(t, m) / q) * q).toFixed(4)));
      if (p.kind === 'rain') rain++;
      if ((p.wetness ?? 0) > 0) wet++;
    }
    expect(rain).toBeGreaterThan(20);
    expect(wet).toBeGreaterThan(20);
  });

  it('hard constraint 2: with rain off no payload has rain and wetness is always 0 (model and forces)', () => {
    for (let i = 0; i < 600; i++) {
      const clock = clockAt(SPRING + i * 1_111_111);
      const p = service(clock, { rain: false }, { season: i % 2 ? 'spring' : 'autumn' }).current();
      expect(p.kind).not.toBe('rain');
      expect(p.wetness).toBe(0);
    }
    const svc = service(clockAt(SPRING), { rain: false });
    expect(svc.setAdminOverride({ weather: { kind: 'rain', intensity: 1 } })).toMatchObject({ kind: 'overcast', wetness: 0 });
  });

  it('winter payloads are the same with rain on and off', () => {
    for (let i = 0; i < 100; i++) {
      const clock = clockAt(DEC + i * 2_345_678);
      expect(service(clock, { rain: true }).current()).toEqual(service(clock, { rain: false }).current());
    }
  });

  it('the change key moves with wetness by one quantum (appended last), not below it', () => {
    const base = service(clockAt(SPRING), {}, { weather: { kind: 'rain', intensity: 0.5 } }).current();
    const k = weatherChangeKey(base);
    expect(k.split('|').pop()).toBe(String(Math.round(0.5 / W.wet.quantum)));
    expect(weatherChangeKey({ ...base, wetness: 0.5 + W.wet.quantum })).not.toBe(k);
    expect(weatherChangeKey({ ...base, wetness: 0.5 + W.wet.quantum / 4 })).toBe(k);
    // A payload without the field (an older server) keys as 0.
    const { wetness: _w, ...old } = base;
    expect(weatherChangeKey({ ...old, wetness: 0 })).toBe(weatherChangeKey(old as WeatherPayload));
  });

  it('rainEnabled() and the boot line', () => {
    const lines: string[] = [];
    const on = createWeather({ enabled: true, seed: 's', slotMs: SLOT, particlesOnPhones: true, override: NO_OVERRIDE, now: () => SPRING, log: (l) => lines.push(l) });
    const off = createWeather({ enabled: true, seed: 's', slotMs: SLOT, particlesOnPhones: true, override: NO_OVERRIDE, now: () => SPRING, log: (l) => lines.push(l), rain: false });
    expect(on.rainEnabled()).toBe(true);
    expect(off.rainEnabled()).toBe(false);
    expect(lines[0]).toMatch(/ rain=on /);
    expect(lines[1]).toMatch(/ rain=off /);
  });
});
