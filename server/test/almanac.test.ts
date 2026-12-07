/**
 * Cycle 12 (Brief AL): the island almanac. The pure day computation against the shared model sample by sample, the
 * forced / off windows (env-forced boots, MQ's admin log, WEATHER_ENABLED=0 boots), `since`, stored days that stay
 * as stored when the model changes, the snowman tally (additions only), the caps, the cache key, and the route on
 * a real server (401 without a session; no id, name or address anywhere in the JSON).
 */
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONFIG, snowCoverAt, weatherAt, type AlmanacResponse, type WeatherOverride, type WeatherSample } from '@elsewhere/shared';
import {
  ALMANAC_BOOTS_KEY,
  ALMANAC_BOOTS_MAX,
  ALMANAC_DAYS,
  ALMANAC_DAYS_KEY,
  ALMANAC_SINCE_KEY,
  ALMANAC_SNOWMEN_DAYS,
  ALMANAC_SNOWMEN_KEY,
  almanacDays,
  createAlmanac,
  forcedWindows,
  utcDate,
  winterOf,
  type AlmanacBoot,
  type AlmanacInput,
  type AlmanacSampler,
} from '../src/weather/almanac.js';
import { NO_OVERRIDE, createWeather, weatherModelParams } from '../src/weather/index.js';
import { appendOverride, readOverrides, type OverrideLogEntry } from '../src/weather/overrideLog.js';
import { createPersistence, type PersistenceService } from '../src/persistence/index.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const Q = 15 * MIN;
/** 10 January 2027, 00:00 UTC (deep winter). */
const D = Date.UTC(2027, 0, 10);

const boot = (ts: number, patch: Partial<AlmanacBoot> = {}): AlmanacBoot => ({ ts, envForced: false, weatherOn: true, ...patch });
const admin = (ts: number, override: OverrideLogEntry['override']): OverrideLogEntry => ({ ts, source: 'admin', override });
/** Snow all day, cover 0.3 — except 1.0 between 10:00 and 12:00 (to show forced samples never reach maxCover). */
const snowAllDay: AlmanacSampler = {
  weatherAt: () => ({ kind: 'snow', intensity: 0.5 }),
  snowCoverAt: (t) => ((t - D) % DAY >= 10 * HOUR && (t - D) % DAY < 12 * HOUR ? 1 : 0.3),
};
function input(patch: Partial<AlmanacInput>): AlmanacInput {
  return { now: D + DAY + HOUR, since: D - DAY, boots: [boot(D - DAY)], overrides: [], snowmen: {}, stored: [], sampler: snowAllDay, ...patch };
}
const dayOf = (r: ReturnType<typeof almanacDays>, t: number) => r.days.find((d) => d.date === utcDate(t))!;

async function memoryPersistence(): Promise<PersistenceService> {
  const p = createPersistence({ dataDir: 'memory://' });
  await p.init();
  return p;
}

describe('almanac core (pure)', () => {
  it('1. unforced, weather-on days equal weatherAt / snowCoverAt sample by sample (seed and clock injected)', () => {
    const slotMs = CONFIG.weather.slotMinutes * MIN;
    // A seed with snow in the window (deterministic search over a fixed list).
    const seeds = Array.from({ length: 60 }, (_, i) => `almanac-test-${i}`);
    const seed = seeds.find((s) => {
      const p = weatherModelParams({ seed: s, slotMs, rain: true });
      for (let t = D - 3 * DAY; t < D; t += Q) if (weatherAt(t, p).kind === 'snow') return true;
      return false;
    })!;
    expect(seed).toBeTruthy();
    const params = weatherModelParams({ seed, slotMs, rain: true });
    const now = D + 7 * HOUR + 5 * MIN;
    const since = D - 3 * DAY + 5 * HOUR + 1;
    const r = almanacDays({ now, since, boots: [boot(since)], overrides: [], snowmen: {}, stored: [], sampler: { weatherAt: (t) => weatherAt(t, params), snowCoverAt: (t) => snowCoverAt(t, params) } });
    expect(r.days.map((d) => d.date)).toEqual([utcDate(D - 3 * DAY), utcDate(D - 2 * DAY), utcDate(D - DAY), utcDate(D)]);
    let snowSeen = 0;
    for (const day of r.days) {
      const start = Date.parse(`${day.date}T00:00:00Z`);
      let snow = 0;
      let rain = 0;
      let cover = 0;
      for (let t = start; t < start + DAY; t += Q) {
        if (t < since || t > now) continue;
        const w = weatherAt(t, params);
        if (w.kind === 'snow') snow++;
        if (w.kind === 'rain') rain++;
        cover = Math.max(cover, snowCoverAt(t, params));
      }
      snowSeen += snow;
      expect(day).toEqual({ date: day.date, snowHours: Math.round((snow / 4) * 10) / 10, rainHours: Math.round((rain / 4) * 10) / 10, maxCover: Math.round(cover * 100) / 100, snowmen: 0, forcedHours: 0, offHours: 0, stored: false });
    }
    expect(snowSeen).toBeGreaterThan(0);
    // The finished days are handed back for storing; today is not.
    expect(r.newlyFinished.map((d) => d.date)).toEqual(r.days.slice(0, 3).map((d) => d.date));
    // The accessor is the model the weather service runs unforced: its payload kind equals weatherAt at the same time.
    for (const t of [D - 2 * DAY + 3 * HOUR, D - DAY + 11 * HOUR, D + 2 * HOUR]) {
      const svc = createWeather({ enabled: true, seed, slotMs, particlesOnPhones: true, override: { ...NO_OVERRIDE }, now: () => t, log: () => undefined, rain: true });
      const p = svc.current();
      const m = weatherAt(t, params);
      expect(p.kind).toBe(m.kind);
      expect(p.intensity).toBeCloseTo(m.kind === 'clear' ? 0 : Math.round(m.intensity * 100) / 100, 5);
    }
  });

  it('2. an admin force 10:00-12:00 → 2.0 forcedHours, those samples absent from snow and cover', () => {
    const r = almanacDays(input({ overrides: [admin(D + 10 * HOUR, { weather: { kind: 'snow', intensity: 0.8 } }), admin(D + 12 * HOUR, { weather: null })] }));
    expect(dayOf(r, D)).toMatchObject({ forcedHours: 2, snowHours: 22, maxCover: 0.3, offHours: 0 });
    // A cover force cleared by a reset; a season force; a phase force: each forced.
    const r2 = almanacDays(input({ overrides: [admin(D + 10 * HOUR, { cover: 0.6 }), admin(D + 11 * HOUR, { reset: true }), admin(D + 13 * HOUR, { season: 'winter' }), admin(D + 13 * HOUR + 30 * MIN, { season: null })] }));
    expect(dayOf(r2, D)).toMatchObject({ forcedHours: 1.5, snowHours: 22.5 });
    // Festive alone is not a weather force.
    expect(dayOf(almanacDays(input({ overrides: [admin(D + 10 * HOUR, { festive: true })] })), D)).toMatchObject({ forcedHours: 0, snowHours: 24 });
    // Two minutes at 10:07 make that quarter hour forced (conservative): 0.25 h → 0.3 (one decimal).
    expect(dayOf(almanacDays(input({ overrides: [admin(D + 10 * HOUR + 7 * MIN, { weather: { kind: 'snow', intensity: 0.8 } }), admin(D + 10 * HOUR + 9 * MIN, { reset: true })] })), D)).toMatchObject({ forcedHours: 0.3, snowHours: 23.8 });
  });

  it('2. an admin force ends at the next boot (memory-only); an open force runs to now', () => {
    const boots = [boot(D - DAY), boot(D + 14 * HOUR)];
    const r = almanacDays(input({ boots, overrides: [admin(D + 10 * HOUR, { weather: { kind: 'snow', intensity: 0.8 } })] }));
    expect(dayOf(r, D).forcedHours).toBe(4);
    const open = almanacDays(input({ now: D + 20 * HOUR, overrides: [admin(D + 18 * HOUR, { cover: 1 })] }));
    // 18:00..20:00 (the 20:00 sample is the last one up to now).
    expect(dayOf(open, D)).toMatchObject({ forcedHours: 2.3, snowHours: 18 });
    expect(forcedWindows([boot(0)], [admin(5, { cover: 1 })])).toEqual([{ from: 5, to: Infinity }]);
  });

  it('2. an env-forced boot is forced until the next boot entry; weatherOn:false boots → offHours, no weather', () => {
    const boots = [boot(D - DAY), boot(D + 6 * HOUR, { envForced: true }), boot(D + 9 * HOUR), boot(D + 15 * HOUR, { weatherOn: false }), boot(D + 18 * HOUR)];
    const r = almanacDays(input({ boots }));
    expect(dayOf(r, D)).toMatchObject({ forcedHours: 3, offHours: 3, snowHours: 18 });
    // An env force beats the switch: a forced, weather-off boot counts as forced.
    const r2 = almanacDays(input({ boots: [boot(D - DAY), boot(D + 6 * HOUR, { envForced: true, weatherOn: false }), boot(D + 8 * HOUR)] }));
    expect(dayOf(r2, D)).toMatchObject({ forcedHours: 2, offHours: 0, snowHours: 22 });
    // An env entry in MQ's log from a boot the almanac never saw (an older server): forced to the next known boot.
    const r3 = almanacDays(input({ boots: [boot(D - DAY), boot(D + 5 * HOUR)], overrides: [{ ts: D + 3 * HOUR, source: 'env', override: { weather: { kind: 'snow', intensity: 1 } } }] }));
    expect(dayOf(r3, D).forcedHours).toBe(2);
  });

  it('3. no day before almanac:since; nothing counted before since or before the oldest boot kept', () => {
    const since = D + 18 * HOUR;
    const r = almanacDays(input({ now: D + 3 * DAY, since, boots: [boot(since)] }));
    expect(r.days[0]!.date).toBe(utcDate(D));
    expect(r.days.length).toBe(4);
    // 18:00..23:45 = 24 samples.
    expect(r.days[0]).toMatchObject({ snowHours: 6, forcedHours: 0, offHours: 0 });
    // A fortnight at most, today last.
    const long = almanacDays(input({ now: D + 40 * DAY, since: D - DAY, boots: [boot(D - DAY)] }));
    expect(long.days.length).toBe(ALMANAC_DAYS);
    expect(long.days[ALMANAC_DAYS - 1]!.date).toBe(utcDate(D + 40 * DAY));
    // Boots trimmed past since: the gap is not counted (neither weather nor keeper).
    const gap = almanacDays(input({ since: D - DAY, boots: [boot(D + 12 * HOUR)] }));
    expect(dayOf(gap, D)).toMatchObject({ snowHours: 12, forcedHours: 0, offHours: 0 });
  });

  it('firstSnow: the first unforced, weather-on snow sample of this winter since `since`; none outside winter', () => {
    const sampler: AlmanacSampler = { weatherAt: (t): WeatherSample => (t >= D + 5 * HOUR ? { kind: 'snow', intensity: 0.4 } : { kind: 'clear', intensity: 0 }), snowCoverAt: () => 0 };
    expect(almanacDays(input({ sampler, since: D - 3 * DAY, boots: [boot(D - 3 * DAY)] })).firstSnow).toBe(utcDate(D));
    // The first snowy hours forced → still the same day (later samples unforced).
    expect(almanacDays(input({ sampler, since: D - 3 * DAY, boots: [boot(D - 3 * DAY)], overrides: [admin(D + 4 * HOUR, { weather: { kind: 'snow', intensity: 1 } }), admin(D + 6 * HOUR, { weather: null })] })).firstSnow).toBe(utcDate(D));
    // All its snow forced → the next day.
    expect(almanacDays(input({ sampler, now: D + DAY + 6 * HOUR, since: D - 3 * DAY, boots: [boot(D - 3 * DAY)], overrides: [admin(D + 4 * HOUR, { weather: { kind: 'snow', intensity: 1 } }), admin(D + DAY, { reset: true })] })).firstSnow).toBe(utcDate(D + DAY));
    // A stored day with snow names it, whatever the model says now.
    expect(almanacDays(input({ sampler, since: D - 3 * DAY, boots: [boot(D - 3 * DAY)], stored: [{ date: utcDate(D - 2 * DAY), snowHours: 0.5, rainHours: 0, maxCover: 0, snowmen: 0, forcedHours: 0, offHours: 0 }] })).firstSnow).toBe(utcDate(D - 2 * DAY));
    // Summer: no winter, no first snow.
    const july = Date.UTC(2027, 6, 1);
    expect(winterOf(july)).toBeNull();
    expect(almanacDays(input({ now: july, since: july - DAY, boots: [boot(july - DAY)], sampler: { weatherAt: () => ({ kind: 'snow', intensity: 1 }), snowCoverAt: () => 0 } })).firstSnow).toBeNull();
    expect(winterOf(Date.UTC(2027, 2, 15, 23))).toEqual({ from: Date.UTC(2026, 10, 1), to: Date.UTC(2027, 2, 16) });
    expect(winterOf(Date.UTC(2026, 10, 1))).toEqual({ from: Date.UTC(2026, 10, 1), to: Date.UTC(2027, 2, 16) });
  });
});

describe('almanac service (world_kv)', { timeout: 60_000 }, () => {
  const env = (patch: Partial<WeatherOverride> = {}): WeatherOverride => ({ ...NO_OVERRIDE, ...patch });
  function make(p: PersistenceService, clock: { t: number }, patch: Partial<Parameters<typeof createAlmanac>[0]> = {}) {
    return createAlmanac({ persistence: p, enabled: true, envOverride: env(), sampler: snowAllDay, readOverrides: () => readOverrides(p, 500), now: () => clock.t, log: () => undefined, ...patch });
  }

  it('3. boot writes since once and appends boots; stored days are returned as stored even after the model changes', async () => {
    const p = await memoryPersistence();
    try {
      const clock = { t: D - 2 * DAY + 12 * HOUR };
      const a = make(p, clock);
      await a.boot();
      clock.t = D + 12 * HOUR;
      const first = await a.response();
      await a.flush();
      expect(first.since).toBe(D - 2 * DAY + 12 * HOUR);
      expect(first.days.map((d) => [d.date, d.snowHours, d.stored])).toEqual([
        [utcDate(D - 2 * DAY), 12, false],
        [utcDate(D - DAY), 24, false],
        [utcDate(D), 12.3, false],
      ]);
      expect(((await p.worldState.getKv<unknown[]>(ALMANAC_DAYS_KEY)) ?? []).length).toBe(2);
      // The model is swapped (rain everywhere) after storing: the finished days stay exactly as stored.
      clock.t = D + 13 * HOUR;
      const b = make(p, clock, { sampler: { weatherAt: () => ({ kind: 'rain', intensity: 0.5 }), snowCoverAt: () => 0 } });
      await b.boot();
      const second = await b.response();
      expect(second.since).toBe(first.since);
      expect(second.days.slice(0, 2)).toEqual(first.days.slice(0, 2).map((d) => ({ ...d, stored: true })));
      expect(second.days[2]).toMatchObject({ snowHours: 0, rainHours: 13.3, stored: false });
      expect(((await p.worldState.getKv<AlmanacBoot[]>(ALMANAC_BOOTS_KEY)) ?? []).length).toBe(2);
      expect(await p.worldState.getKv<number>(ALMANAC_SINCE_KEY)).toBe(first.since);
    } finally {
      await p.close();
    }
  });

  it('4. snowmen counted per UTC day; removals and melts never subtract; caps 60 boots, 30 days, 14 days hold', async () => {
    const p = await memoryPersistence();
    try {
      const clock = { t: D - 40 * DAY };
      const a = make(p, clock);
      await a.boot();
      const piece = (kind: string) => ({ kind });
      clock.t = D + 10 * HOUR;
      a.noteChange({ added: [piece('snowman'), piece('wall')] });
      a.noteChange({ added: [piece('snowman')] });
      // Removals (a melt or a take-down) carry no additions: nothing is subtracted.
      a.noteChange({ added: [] });
      clock.t = D + DAY + 1;
      a.noteChange({ added: [piece('snowman')] });
      const r = await a.response();
      expect(r.days.find((d) => d.date === utcDate(D))!.snowmen).toBe(2);
      expect(r.days.find((d) => d.date === utcDate(D + DAY))!.snowmen).toBe(1);
      // 35 days of snowmen → the newest 30 kept.
      for (let i = 0; i < 35; i++) {
        clock.t = D + (i + 2) * DAY;
        a.noteChange({ added: [piece('snowman')] });
      }
      await a.flush();
      const tally = (await p.worldState.getKv<Record<string, number>>(ALMANAC_SNOWMEN_KEY))!;
      expect(Object.keys(tally).length).toBe(ALMANAC_SNOWMEN_DAYS);
      expect(tally[utcDate(D + 36 * DAY)]).toBe(1);
      // 70 boots → 60 kept, the newest last.
      for (let i = 0; i < 70; i++) {
        clock.t = D + 37 * DAY + i * MIN;
        await make(p, clock).boot();
      }
      const boots = (await p.worldState.getKv<AlmanacBoot[]>(ALMANAC_BOOTS_KEY))!;
      expect(boots.length).toBe(ALMANAC_BOOTS_MAX);
      expect(boots[boots.length - 1]!.ts).toBe(D + 37 * DAY + 69 * MIN);
      // A later service reads the tally back (and the days: at most 14 stored).
      clock.t = D + 37 * DAY + 2 * HOUR;
      const b = make(p, clock);
      await b.boot();
      const r2 = await b.response();
      await b.flush();
      expect(r2.days.length).toBe(ALMANAC_DAYS);
      expect(r2.days.find((d) => d.date === utcDate(D + 36 * DAY))!.snowmen).toBe(1);
      expect(((await p.worldState.getKv<unknown[]>(ALMANAC_DAYS_KEY)) ?? []).length).toBeLessThanOrEqual(ALMANAC_DAYS);
      // Over 20 days of responses: still at most 14 stored.
      for (let i = 0; i < 20; i++) {
        clock.t += DAY;
        await b.response();
      }
      await b.flush();
      expect(((await p.worldState.getKv<unknown[]>(ALMANAC_DAYS_KEY)) ?? []).length).toBe(ALMANAC_DAYS);
    } finally {
      await p.close();
    }
  });

  it('the cache: one computation per hour, override log and tally; an admin entry shows at once; env-forced and off boots recorded', async () => {
    const p = await memoryPersistence();
    try {
      const clock = { t: D + 10 * HOUR + 3 * MIN };
      const a = make(p, clock, { envOverride: env({ cover: 0.6 }) });
      await a.boot();
      await a.response();
      await a.response();
      expect(a.stats()).toEqual({ requests: 2, computed: 1 });
      await appendOverride(p, { ts: clock.t + MIN, source: 'admin', override: { weather: { kind: 'snow', intensity: 0.8 } } });
      clock.t += 2 * MIN;
      await a.response();
      expect(a.stats().computed).toBe(2);
      a.noteChange({ added: [{ kind: 'snowman' }] });
      await a.response();
      expect(a.stats().computed).toBe(3);
      clock.t += HOUR;
      await a.response();
      expect(a.stats()).toEqual({ requests: 5, computed: 4 });
      const boots = (await p.worldState.getKv<AlmanacBoot[]>(ALMANAC_BOOTS_KEY))!;
      expect(boots).toEqual([{ ts: D + 10 * HOUR + 3 * MIN, envForced: true, weatherOn: true }]);
      // WEATHER_ENABLED=0 now: enabled false, no days; the boot is recorded as off.
      const off = make(p, clock, { enabled: false });
      await off.boot();
      expect(await off.response()).toEqual({ enabled: false, since: D + 10 * HOUR + 3 * MIN, firstSnow: null, days: [] });
      expect((await p.worldState.getKv<AlmanacBoot[]>(ALMANAC_BOOTS_KEY))!.at(-1)).toMatchObject({ weatherOn: false, envForced: false });
      // A festive-only env force is not a weather force.
      const festive = make(p, clock, { envOverride: env({ festive: true }) });
      await festive.boot();
      expect((await p.worldState.getKv<AlmanacBoot[]>(ALMANAC_BOOTS_KEY))!.at(-1)).toMatchObject({ envForced: false });
    } finally {
      await p.close();
    }
  });

  it('a failed write is logged, never thrown', async () => {
    const p = await memoryPersistence();
    try {
      const logged: string[] = [];
      const broken = { worldState: { ...p.worldState, getKv: p.worldState.getKv.bind(p.worldState), setKv: async () => Promise.reject(new Error('disk full')) } } as unknown as PersistenceService;
      const a = createAlmanac({ persistence: broken, enabled: true, envOverride: env(), sampler: snowAllDay, readOverrides: async () => [], now: () => D, log: (m) => logged.push(m) });
      await a.boot();
      a.noteChange({ added: [{ kind: 'snowman' }] });
      await a.flush();
      expect((await a.response()).enabled).toBe(true);
      expect(logged.some((m) => /almanac:since write failed/.test(m))).toBe(true);
      expect(logged.some((m) => /almanac:snowmen write failed/.test(m))).toBe(true);
    } finally {
      await p.close();
    }
  });
});

// ---------------------------------------------------------------------------
// The route on a real server
// ---------------------------------------------------------------------------

let base = '';
let stop: () => Promise<void> = async () => {};
let svcRef: { building: { onChange: unknown }; almanac: { noteChange(c: { added: { kind: string }[] }): void } } | null = null;

beforeAll(async () => {
  const { defineRoom, defineServer } = await import('@colyseus/core');
  const { WebSocketTransport } = await import('@colyseus/ws-transport');
  const { createApiRouter } = await import('../src/http/api.js');
  const { WorldRoom } = await import('../src/rooms/WorldRoom.js');
  const { initServices } = await import('../src/services.js');
  const { ROOM_NAME } = await import('@elsewhere/shared');
  const svc = await initServices({ persistence: createPersistence({ dataDir: 'memory://' }) });
  svcRef = svc as unknown as typeof svcRef;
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

describe('GET /api/almanac', { timeout: 60_000 }, () => {
  it('401 without a session; 5. with one: counts only — no profile id, name or address anywhere in the JSON', async () => {
    expect((await fetch(`${base}/api/almanac`)).status).toBe(401);
    expect((await fetch(`${base}/api/almanac`, { headers: { authorization: 'Bearer not-a-real-session-token-000000' } })).status).toBe(401);
    const guests: { token: string; profile: { profileId: string; displayName?: string; name?: string } }[] = [];
    for (const name of ['Almanac Ash', 'Birch Reader']) {
      const res = await fetch(`${base}/api/session/guest`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.77' }, body: JSON.stringify({ name }) });
      guests.push((await res.json()) as (typeof guests)[number]);
    }
    // A snowman "placed" by the first guest reaches the tally through the building's change hook.
    svcRef!.almanac.noteChange({ added: [{ kind: 'snowman' }] });
    const res = await fetch(`${base}/api/almanac`, { headers: { authorization: `Bearer ${guests[0]!.token}` } });
    expect(res.status).toBe(200);
    const text = await res.text();
    const body = JSON.parse(text) as AlmanacResponse;
    expect(Object.keys(body).sort()).toEqual(['days', 'enabled', 'firstSnow', 'since']);
    expect(body.enabled).toBe(true);
    expect(body.days.length).toBe(1);
    expect(body.days[0]!.snowmen).toBe(1);
    for (const d of body.days) expect(Object.keys(d).sort()).toEqual(['date', 'forcedHours', 'maxCover', 'offHours', 'rainHours', 'snowHours', 'snowmen', 'stored']);
    // The deep scan: every string and key in the JSON against every profile id, name, token and address of the test world.
    const secrets = guests.flatMap((g) => [g.profile.profileId, g.profile.displayName ?? g.profile.name ?? '', g.token]).concat(['Almanac Ash', 'Birch Reader', '203.0.113.77', '127.0.0.1', '::1']).filter(Boolean);
    const strings: string[] = [];
    const walk = (v: unknown) => {
      if (typeof v === 'string') strings.push(v);
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object')
        for (const [k, x] of Object.entries(v)) {
          strings.push(k);
          walk(x);
        }
    };
    walk(body);
    for (const s of secrets) {
      expect(text.includes(s)).toBe(false);
      expect(strings.some((x) => x.includes(s))).toBe(false);
    }
    for (const s of strings) expect(/^(\d{4}-\d{2}-\d{2}|[a-zA-Z]+)$/.test(s)).toBe(true);
  });
});
