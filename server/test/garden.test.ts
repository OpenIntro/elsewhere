/**
 * Brief SD: the Seed House garden service over real moderation, memory and persistence (in-memory PGlite),
 * a fake room context, a fake clock and a fake weather service (its resolved phase drives the packets).
 */
import { describe, expect, it, vi } from 'vitest';
import { CONFIG, getInteractable, type GardenPayload, type GardenResultPayload, type SeasonPhase, type WeatherPayload, type WorldEvent } from '@elsewhere/shared';
import { newGuestProfile } from '../src/auth/index.js';
import { createPieceRepository } from '../src/building/repository.js';
import { gardenEnvFrom } from '../src/env.js';
import { GARDEN_PLOT_IDS, createGarden, growPlot, packetKind, type GardenService, type PlotRecord } from '../src/garden/index.js';
import { buildArticles } from '../src/gazette/index.js';
import { FakeClock, makeWorld, type World } from './helpers.js';

const MIN = 60_000;
const DAY = 86_400_000;
const gen = { capacity: 1000, refillPerSecond: 1000 };
const SEASON_OF: Record<SeasonPhase, WeatherPayload['season']> = { deep_winter: 'winter', late_winter: 'winter', early_spring: 'spring', spring: 'spring', summer: 'summer', autumn: 'autumn' };

function fakeWeather(phase: SeasonPhase = 'spring') {
  const w = { phase };
  return { weather: { current: () => ({ season: SEASON_OF[w.phase], phase: w.phase }) as unknown as WeatherPayload }, set: (p: SeasonPhase) => void (w.phase = p) };
}

interface Setup {
  w: World;
  g: GardenService;
  wx: ReturnType<typeof fakeWeather>;
  noted: { sid: string; action: string }[];
  join(name: string, at?: string, ageMin?: number): Promise<string>;
  goTo(sid: string, stationId: string): void;
  take(sid: string, payload?: unknown): Promise<GardenResultPayload | undefined>;
  plant(sid: string, plotId: string, extra?: Record<string, unknown>): Promise<GardenResultPayload | undefined>;
  water(sid: string, plotId: string, extra?: Record<string, unknown>): Promise<GardenResultPayload | undefined>;
  send(sid: string, type: 'garden_take' | 'garden_plant' | 'garden_water', payload: unknown): Promise<GardenResultPayload | undefined>;
  view(sid: string): GardenPayload;
  pid(sid: string): string;
  /** Advance whole garden days (and evaluate growth). */
  days(n: number): Promise<void>;
  /** A second service on the same storage (a restart). */
  restart(): Promise<GardenService>;
}

async function setup(opts: { world?: World; phase?: SeasonPhase; rate?: typeof gen; options?: Parameters<typeof createGarden>[0]['options'] } = {}): Promise<Setup> {
  const clock = new FakeClock();
  // Start at the beginning of a garden day (so "today" is stable while a test does its work).
  clock.t = Math.ceil(clock.t / DAY) * DAY + 3_600_000;
  const w = opts.world ?? (await makeWorld({ clock }));
  const wx = fakeWeather(opts.phase ?? 'spring');
  const noted: Setup['noted'] = [];
  const orig = w.moderation.noteRateLimited.bind(w.moderation);
  w.moderation.noteRateLimited = (ctx, sid, action) => {
    noted.push({ sid, action });
    orig(ctx, sid, action);
  };
  const make = () => createGarden({ persistence: w.persistence, moderation: w.moderation, memory: w.memory, weather: wx.weather, now: w.clock.now, timers: false, rate: opts.rate ?? gen, options: { dayMs: DAY, minProfileAgeMinutes: 30, ...opts.options } });
  let g = make();
  await g.load();
  w.hooks.push(g);
  await g.onRoomCreate!(w.ctx);
  const s: Setup = {
    w,
    get g() {
      return g;
    },
    wx,
    noted,
    async join(name, at = 'station_garden_box', ageMin = 60) {
      const p = newGuestProfile(name);
      p.createdAt = w.clock.t - ageMin * MIN;
      const it = getInteractable(at)!;
      return w.join(name, it.position.x, it.position.z + 0.3, p);
    },
    goTo(sid, stationId) {
      const it = getInteractable(stationId)!;
      w.move(sid, it.position.x + 0.2, it.position.z + 0.2);
    },
    send: async (sid, type, payload) => {
      const before = w.received(sid, 'garden_result').length;
      await g.handle(w.ctx, sid, type, payload);
      await g.flush();
      const all = w.received(sid, 'garden_result') as GardenResultPayload[];
      return all.length > before ? all[all.length - 1] : undefined;
    },
    take(sid, payload = { reqId: 1 }) {
      s.goTo(sid, 'station_garden_box');
      return s.send(sid, 'garden_take', payload);
    },
    plant(sid, plotId, extra = {}) {
      s.goTo(sid, plotId);
      return s.send(sid, 'garden_plant', { reqId: 2, plotId, ...extra });
    },
    water(sid, plotId, extra = {}) {
      s.goTo(sid, plotId);
      return s.send(sid, 'garden_water', { reqId: 3, plotId, ...extra });
    },
    view(sid) {
      const all = w.received(sid, 'garden') as GardenPayload[];
      return all[all.length - 1]!;
    },
    pid: (sid) => w.state.players.get(sid)!.profileId,
    async days(n) {
      w.clock.advance(n * DAY);
      await g.grow();
      await g.flush();
    },
    async restart() {
      g.stop();
      w.hooks.splice(w.hooks.indexOf(g), 1);
      g = make();
      await g.load();
      w.hooks.push(g);
      await g.onRoomCreate!(w.ctx);
      return g;
    },
  };
  return s;
}

const plot = (s: Setup, sid: string, id: string) => s.view(sid).plots.find((p) => p.id === id);

describe('packets', { timeout: 120_000 }, () => {
  it('one packet per profile per garden day; held until planted; the next day another', async () => {
    const s = await setup();
    const a = await s.join('Ash');
    expect(s.view(a)).toMatchObject({ enabled: true, packet: null, canTake: true });
    expect(s.view(a).plots.map((p) => p.id)).toEqual(GARDEN_PLOT_IDS);
    const r = await s.take(a, { reqId: 41 });
    expect(r).toMatchObject({ reqId: 41, action: 'take', ok: true });
    expect(s.view(a).packet).toMatch(/^(tulip|daffodil)$/);
    expect(s.view(a).canTake).toBe(false);
    expect(await s.take(a)).toMatchObject({ ok: false, error: 'already_taken', text: expect.stringContaining('today') });
    // Stored: the day's set and the held packet.
    const ws = s.w.persistence.forWorld('default');
    expect(await ws.hasInSet(`garden:packet:${s.g.day()}`, s.pid(a))).toBe(true);
    expect(await ws.getKv('garden:held')).toEqual({ [s.pid(a)]: { kind: s.view(a).packet, day: s.g.day() } });
    await s.days(1);
    expect(await s.take(a)).toMatchObject({ ok: true });
  });

  it('a restart mid-day gives no second packet, and the held packet is back', async () => {
    const s = await setup();
    const a = await s.join('Ash');
    await s.take(a);
    const kind = s.view(a).packet;
    await s.restart();
    s.w.clearSent();
    expect(await s.take(a)).toMatchObject({ ok: false, error: 'already_taken' });
    expect(s.view(a).packet).toBe(kind);
  });

  it('a reconnect (new session, same profile) gives no second packet', async () => {
    const s = await setup();
    const p = newGuestProfile('Ash');
    p.createdAt = s.w.clock.t - 60 * MIN;
    const box = getInteractable('station_garden_box')!.position;
    const a = await s.w.join('Ash', box.x, box.z, p);
    await s.take(a);
    await s.w.leave(a);
    const a2 = await s.w.join('Ash', box.x, box.z, p);
    expect(await s.take(a2)).toMatchObject({ ok: false, error: 'already_taken' });
  });

  it('hoarding: a packet not planted expires after yesterday (held entries are dropped on the next write)', async () => {
    const s = await setup();
    const a = await s.join('Ash');
    const b = await s.join('Birch');
    await s.take(a);
    await s.days(1);
    expect(s.view(a).packet).not.toBeNull(); // yesterday's still holds
    await s.days(1);
    s.w.clearSent();
    await s.g.onPlayerJoin!(s.w.ctx, a);
    expect(s.view(a).packet).toBeNull();
    expect(await s.plant(a, 'garden_plot_1')).toMatchObject({ ok: false, error: 'no_packet' });
    await s.take(b);
    expect(Object.keys((await s.w.persistence.forWorld('default').getKv<Record<string, unknown>>('garden:held'))!)).toEqual([s.pid(b)]);
  });

  it('the packet follows the weather service’s resolved phase (admin / env forces drive it), seeded by profile and day', async () => {
    const kinds: Record<SeasonPhase, string[]> = { deep_winter: ['snowdrop', 'crocus'], late_winter: ['snowdrop', 'crocus'], early_spring: ['daffodil', 'crocus'], spring: ['tulip', 'daffodil'], summer: ['sunflower'], autumn: ['aster'] };
    for (const [phase, allowed] of Object.entries(kinds) as [SeasonPhase, string[]][]) {
      const seen = new Set<string>();
      for (let i = 0; i < 40; i++) seen.add(packetKind(phase, `p${i}`, 100 + i));
      expect([...seen].sort()).toEqual([...allowed].sort());
      expect(packetKind(phase, 'same', 7)).toBe(packetKind(phase, 'same', 7));
    }
    const s = await setup({ phase: 'summer' });
    const a = await s.join('Ash');
    await s.take(a);
    expect(s.view(a).packet).toBe('sunflower');
    s.wx.set('autumn');
    await s.days(1);
    await s.take(a);
    expect(s.view(a).packet).toBe('aster');
  });
});

describe('planting', { timeout: 120_000 }, () => {
  it('needs a packet; one plant per profile; one plant per plot; the packet is used up', async () => {
    const s = await setup();
    const a = await s.join('Ash');
    const b = await s.join('Birch');
    expect(await s.plant(a, 'garden_plot_1')).toMatchObject({ ok: false, error: 'no_packet' });
    await s.take(a);
    const kind = s.view(a).packet;
    expect(await s.plant(a, 'garden_plot_1')).toMatchObject({ action: 'plant', ok: true });
    expect(s.view(a).packet).toBeNull();
    expect(plot(s, a, 'garden_plot_1')).toEqual({ id: 'garden_plot_1', stage: 'seed', kind, mine: true });
    await s.g.flush();
    expect(plot(s, b, 'garden_plot_1')).toEqual({ id: 'garden_plot_1', stage: 'seed', kind });
    // Squatting: another packet the next day cannot be planted while the first grows.
    await s.water(a, 'garden_plot_1');
    await s.days(1);
    await s.take(a);
    expect(await s.plant(a, 'garden_plot_2')).toMatchObject({ ok: false, error: 'already_planted' });
    await s.take(b);
    expect(await s.plant(b, 'garden_plot_1')).toMatchObject({ ok: false, error: 'plot_taken' });
    expect(await s.plant(b, 'garden_plot_2')).toMatchObject({ ok: true });
  });

  it('everyone sees a change within a second (coalesced), each with their own copy', async () => {
    const s = await setup();
    const a = await s.join('Ash');
    const b = await s.join('Birch');
    await s.take(a);
    const before = s.w.received(b, 'garden').length;
    await s.plant(a, 'garden_plot_3');
    await s.g.flush();
    const got = s.w.received(b, 'garden') as GardenPayload[];
    expect(got.length).toBeGreaterThan(before);
    expect(got[got.length - 1]!.plots.find((p) => p.id === 'garden_plot_3')).toEqual({ id: 'garden_plot_3', stage: 'seed', kind: expect.any(String) });
  });
});

describe('watering and growth', { timeout: 120_000 }, () => {
  async function planted(phase: SeasonPhase = 'spring') {
    const s = await setup({ phase });
    const a = await s.join('Ash');
    const b = await s.join('Birch');
    await s.take(a);
    await s.plant(a, 'garden_plot_1');
    return { s, a, b };
  }

  it('one watering per profile per plant per garden day; wateredByMe only in the waterer’s copy', async () => {
    const { s, a, b } = await planted();
    expect(await s.water(b, 'garden_plot_1')).toMatchObject({ action: 'water', ok: true });
    expect(plot(s, b, 'garden_plot_1')!.wateredByMe).toBe(true);
    expect(await s.water(b, 'garden_plot_1')).toMatchObject({ ok: false, error: 'already_watered' });
    await s.g.flush();
    expect(plot(s, a, 'garden_plot_1')!.wateredByMe).toBeUndefined();
    expect(await s.water(a, 'garden_plot_2')).toMatchObject({ ok: false, error: 'plot_empty' });
    await s.days(1);
    expect(plot(s, b, 'garden_plot_1')!.wateredByMe).toBeUndefined();
    expect(await s.water(b, 'garden_plot_1')).toMatchObject({ ok: true });
  });

  it('each watered day advances one stage when it ends; a dry day does not', async () => {
    const { s, a } = await planted();
    await s.water(a, 'garden_plot_1');
    expect(plot(s, a, 'garden_plot_1')!.stage).toBe('seed'); // today's water counts when the day ends
    await s.days(1);
    expect(plot(s, a, 'garden_plot_1')!.stage).toBe('sprout');
    await s.days(1); // dry
    expect(plot(s, a, 'garden_plot_1')!.stage).toBe('sprout');
    await s.water(a, 'garden_plot_1');
    await s.days(1);
    expect(plot(s, a, 'garden_plot_1')!.stage).toBe('bud');
  });

  it('a bud flowers only with two distinct qualifying waterers; one waterer alone keeps it a bud', async () => {
    const { s, a, b } = await planted();
    for (let d = 0; d < 6; d++) {
      await s.water(a, 'garden_plot_1');
      await s.days(1);
    }
    expect(plot(s, a, 'garden_plot_1')!.stage).toBe('bud');
    await s.water(b, 'garden_plot_1');
    await s.days(1);
    expect(plot(s, a, 'garden_plot_1')!.stage).toBe('flower');
    await s.g.flush();
    expect(plot(s, b, 'garden_plot_1')!.stage).toBe('flower');
  });

  it('a fresh profile (younger than the age rule) waters — the day counts — but is not a waterer', async () => {
    const { s, a } = await planted();
    // A fresh guest each day (a profile only stays fresh for 30 minutes).
    const c1 = await s.join('Clover', 'garden_plot_1', 5);
    await s.water(c1, 'garden_plot_1');
    await s.days(1);
    expect(plot(s, a, 'garden_plot_1')!.stage).toBe('sprout'); // counted as water
    const c2 = await s.join('Cress', 'garden_plot_1', 29);
    await s.water(c2, 'garden_plot_1');
    await s.days(1);
    expect(plot(s, a, 'garden_plot_1')!.stage).toBe('bud');
    await s.water(a, 'garden_plot_1');
    await s.days(1);
    const c3 = await s.join('Cumin', 'garden_plot_1', 1);
    await s.water(c3, 'garden_plot_1');
    await s.days(1);
    expect(plot(s, a, 'garden_plot_1')!.stage).toBe('bud'); // A + fresh profiles: one waterer
    const rec = await s.w.persistence.forWorld('default').getKv<PlotRecord>('garden:plot:garden_plot_1');
    expect(rec!.waterers).toEqual([s.pid(a)]);
    // A profile just past the rule counts: the bud opens.
    const d = await s.join('Dill', 'garden_plot_1', 31);
    await s.water(d, 'garden_plot_1');
    await s.days(1);
    expect(plot(s, a, 'garden_plot_1')!.stage).toBe('flower');
  });

  it('three whole days without water: the plot empties; a flower goes to seed after flowerDays', async () => {
    const { s, a, b } = await planted();
    await s.days(CONFIG.garden.witherDays);
    expect(plot(s, a, 'garden_plot_1')!.stage).toBe('seed');
    await s.days(1);
    expect(plot(s, a, 'garden_plot_1')).toEqual({ id: 'garden_plot_1', stage: null, kind: null });
    expect(await s.w.persistence.forWorld('default').getKv('garden:plot:garden_plot_1')).toBeNull();
    // A flower: watered by A and B on three days → flower; then it goes to seed.
    await s.take(a);
    await s.plant(a, 'garden_plot_2');
    for (let d = 0; d < 3; d++) {
      await s.water(a, 'garden_plot_2');
      await s.water(b, 'garden_plot_2');
      await s.days(1);
    }
    expect(plot(s, a, 'garden_plot_2')!.stage).toBe('flower');
    await s.days(CONFIG.garden.flowerDays - 1);
    expect(plot(s, a, 'garden_plot_2')!.stage).toBe('flower');
    await s.days(1);
    expect(plot(s, a, 'garden_plot_2')!.stage).toBeNull();
    // The planter may plant again.
    await s.take(a);
    expect(await s.plant(a, 'garden_plot_2')).toMatchObject({ ok: true });
  });

  it('state survives a restart (plots, stages, waterers), and the day is the server’s', async () => {
    const { s, a, b } = await planted();
    await s.water(a, 'garden_plot_1');
    await s.water(b, 'garden_plot_1');
    await s.days(1);
    await s.take(b);
    const held = s.view(b).packet;
    const g2 = await s.restart();
    expect(g2.payloadFor(s.pid(a)).plots[0]).toEqual({ id: 'garden_plot_1', stage: 'sprout', kind: expect.any(String), mine: true });
    expect(g2.payloadFor(s.pid(b)).packet).toBe(held);
    expect(g2.day()).toBe(Math.floor(s.w.clock.t / DAY));
  });
});

describe('the browser suite’s story (e2e:seedhouse), in server time', { timeout: 120_000 }, () => {
  it('two plants side by side: A’s flowers with A and B; B’s, watered only by A, stays a bud through a fresh guest’s watering and a later join', async () => {
    const s = await setup({ options: { minProfileAgeMinutes: 1 } });
    const a = await s.join('Ash');
    const b = await s.join('Birch');
    await s.take(a);
    await s.take(b);
    expect(await s.plant(a, 'garden_plot_1')).toMatchObject({ ok: true });
    expect(await s.plant(b, 'garden_plot_2')).toMatchObject({ ok: true });
    for (let d = 0; d < 3; d++) {
      expect(await s.water(b, 'garden_plot_1')).toMatchObject({ ok: true });
      expect(await s.water(a, 'garden_plot_1')).toMatchObject({ ok: true });
      expect(await s.water(a, 'garden_plot_2')).toMatchObject({ ok: true });
      await s.days(1);
    }
    expect(plot(s, a, 'garden_plot_1')?.stage).toBe('flower');
    expect(plot(s, a, 'garden_plot_2')?.stage).toBe('bud');
    await s.days(1);
    expect(await s.water(a, 'garden_plot_2')).toMatchObject({ ok: true });
    const c = await s.join('Cedar', 'garden_plot_2', 0);
    expect(plot(s, c, 'garden_plot_2')?.stage).toBe('bud');
    expect(await s.water(c, 'garden_plot_2')).toMatchObject({ ok: true });
    await s.days(1);
    expect(plot(s, a, 'garden_plot_2')?.stage).toBe('bud');
    expect(plot(s, c, 'garden_plot_2')?.stage).toBe('bud');
  });
});

describe('growPlot (pure)', () => {
  const rules = { witherDays: 3, flowerDays: 5, minWaterers: 2 };
  const base = (): PlotRecord => ({ plantId: 'x', kind: 'tulip', stage: 'seed', planterId: 'p', plantedDay: 10, lastWaterDay: null, waterDays: 0, grownDays: 0, waterers: [], wateredToday: { day: 10, ids: [] }, flowerDay: null });
  it('lazily applies every ended watered day once', () => {
    const r = { ...base(), lastWaterDay: 12, waterDays: 3, waterers: ['a', 'b'] };
    const out = growPlot(r, 13, rules);
    expect(out.rec).toMatchObject({ stage: 'flower', flowerDay: 13, grownDays: 3 });
    expect(out.bloomed).toBe(true);
    expect(growPlot(out.rec, 13, rules)).toMatchObject({ changed: false, bloomed: false });
    expect(growPlot(out.rec, 17, rules).rec).not.toBeNull();
    expect(growPlot(out.rec, 18, rules).rec).toBeNull();
  });
  it('today’s watering waits for the day to end; withering counts whole dry days', () => {
    const r = { ...base(), lastWaterDay: 10, waterDays: 1 };
    expect(growPlot(r, 10, rules).rec!.stage).toBe('seed');
    expect(growPlot(r, 11, rules).rec!.stage).toBe('sprout');
    expect(growPlot(r, 13, rules).rec).not.toBeNull();
    expect(growPlot(r, 14, rules).rec).toBeNull();
    expect(growPlot(base(), 13, rules).rec).not.toBeNull();
    expect(growPlot(base(), 14, rules).rec).toBeNull();
  });
});

describe('refusals and abuse', { timeout: 120_000 }, () => {
  it('rate limit per profile: refused rate_limited and noteRateLimited is called; a burst ends in one auto-mute', async () => {
    const s = await setup({ rate: { capacity: 2, refillPerSecond: 0.0001 } });
    const a = await s.join('Ash');
    const b = await s.join('Birch');
    await s.take(a);
    await s.water(a, 'garden_plot_1');
    const r = await s.water(a, 'garden_plot_1');
    expect(r).toMatchObject({ ok: false, error: 'rate_limited', reqId: 3 });
    expect(s.noted).toEqual([{ sid: a, action: 'garden_water' }]);
    // Another profile is unaffected.
    expect(await s.take(b)).toMatchObject({ ok: true });
    // A burst: every refusal is a strike; abuseStrikes strikes → one chat mute.
    for (let i = 0; i < CONFIG.moderation.abuseStrikes; i++) await s.send(a, 'garden_take', { reqId: i });
    await new Promise((res) => setTimeout(res, 50));
    expect(s.w.moderation.chatMutedFor(s.pid(a))).toBeGreaterThan(0);
    expect((await s.w.persistence.sanctions.active(s.w.clock.t, s.pid(a))).filter((x) => x.kind === 'chat_mute')).toHaveLength(1);
  });

  it('banned and build-banned players are refused', async () => {
    const s = await setup();
    const b = await s.join('Banned');
    const bb = await s.join('Builder');
    await s.w.moderation.sanction({ profileId: s.pid(b), kind: 'ban', minutes: 60, reason: 't', createdBy: 'test' });
    await s.w.moderation.sanction({ profileId: s.pid(bb), kind: 'build_ban', minutes: 60, reason: 't', createdBy: 'test' });
    expect(await s.take(b)).toMatchObject({ ok: false, error: 'banned' });
    expect(await s.take(bb)).toMatchObject({ ok: false, error: 'banned' });
    expect(await s.water(bb, 'garden_plot_1')).toMatchObject({ ok: false, error: 'banned' });
  });

  it('the server position decides: 30 m away, upstairs, or another space is too_far', async () => {
    const s = await setup();
    const a = await s.join('Ash');
    await s.take(a);
    const p = getInteractable('garden_plot_1')!.position;
    s.w.move(a, p.x + 30, p.z);
    expect(await s.send(a, 'garden_plant', { reqId: 9, plotId: 'garden_plot_1' })).toMatchObject({ ok: false, error: 'too_far', reqId: 9 });
    const radius = getInteractable('garden_plot_1')!.radius!;
    s.w.move(a, p.x + radius + CONFIG.interaction.serverSlack + 0.05, p.z);
    expect(await s.send(a, 'garden_plant', { reqId: 9, plotId: 'garden_plot_1' })).toMatchObject({ error: 'too_far' });
    s.w.move(a, p.x, p.z);
    s.w.state.players.get(a)!.level = 1;
    expect(await s.send(a, 'garden_plant', { reqId: 9, plotId: 'garden_plot_1' })).toMatchObject({ error: 'too_far' });
    s.w.state.players.get(a)!.level = 0;
    expect(await s.send(a, 'garden_plant', { reqId: 9, plotId: 'garden_plot_1' })).toMatchObject({ ok: true });
    // The box from a plot two metres off.
    const box = getInteractable('station_garden_box')!.position;
    s.w.move(a, box.x + 3, box.z + 3);
    expect(await s.send(a, 'garden_take', { reqId: 1 })).toMatchObject({ error: 'too_far' });
  });

  it('junk payloads: typed refusals, reqId only when finite', async () => {
    const s = await setup();
    const a = await s.join('Ash');
    for (const junk of [[], 'x', null, 42, undefined, [{ reqId: 1, plotId: 'garden_plot_1' }]]) {
      expect(await s.send(a, 'garden_water', junk)).toMatchObject({ reqId: 0, action: 'water', ok: false, error: 'bad_request' });
    }
    s.goTo(a, 'garden_plot_1');
    for (const plotId of ['garden_plot_7', 'garden_plot_0', '', 'station_garden_box', 'x'.repeat(5000), 1]) {
      expect(await s.send(a, 'garden_water', { reqId: 5, plotId })).toMatchObject({ reqId: 5, ok: false, error: 'bad_request' });
    }
    expect(await s.send(a, 'garden_water', { reqId: Number.NaN, plotId: 'garden_plot_1' })).toMatchObject({ reqId: 0, error: 'plot_empty' });
    expect(await s.send(a, 'garden_water', { reqId: 'abc', plotId: 'garden_plot_1' })).toMatchObject({ reqId: 0 });
    expect(await s.send(a, 'garden_water', { reqId: 1e300, plotId: 'garden_plot_1', extra: { deep: [1, 2, 3] }, planterId: 'me' })).toMatchObject({ reqId: 1e300, error: 'plot_empty' });
    expect(await s.take(a, { reqId: 7, plotId: 'garden_plot_1', kind: 'sunflower' })).toMatchObject({ ok: true });
    expect(s.view(a).packet).toMatch(/^(tulip|daffodil)$/); // a client cannot choose the kind
  });

  it('a request before join or after leave is ignored', async () => {
    const s = await setup();
    const a = await s.join('Ash');
    await s.w.leave(a);
    s.w.clearSent();
    await s.g.handle(s.w.ctx, a, 'garden_take', { reqId: 1 });
    await s.g.handle(s.w.ctx, 'nobody', 'garden_take', { reqId: 1 });
    await s.g.flush();
    expect(s.w.sent).toEqual([]);
  });

  it('GARDEN_ENABLED off: paused for every request; plots are still shown', async () => {
    const s = await setup({ options: { enabled: false } });
    const a = await s.join('Ash');
    expect(s.view(a)).toMatchObject({ enabled: false, canTake: false });
    expect(s.view(a).plots).toHaveLength(6);
    expect(await s.take(a)).toMatchObject({ ok: false, error: 'paused' });
    expect(await s.water(a, 'garden_plot_1')).toMatchObject({ ok: false, error: 'paused' });
  });

  it('start-up skip: a plot within 1 m of a live piece is out of service (never sent); a covered box turns the garden off', async () => {
    const clock = new FakeClock();
    const w = await makeWorld({ clock });
    const repo = createPieceRepository(w.persistence, 'default');
    const p3 = getInteractable('garden_plot_3')!.position;
    const piece = (id: string, x: number, z: number) => ({ id, kind: 'pillar' as const, variant: 'stone', x, z, rot: 0, level: 0, y: 0, ownerId: 'o', ownerName: 'O', createdAt: 1 });
    // A pillar (0.4 m square) just beyond plot 3, the end of its row: within 1 m of plot 3 only.
    expect(Math.hypot(p3.x + 42.32, p3.z - 32.47)).toBeLessThan(0.01);
    await repo.insert(piece('pc1', -43, 32));
    const s = await setup({ world: w });
    const a = await s.join('Ash');
    expect(s.g.inService()).not.toContain('garden_plot_3');
    expect(s.view(a).plots.map((p) => p.id)).not.toContain('garden_plot_3');
    expect(s.view(a).plots.length).toBe(5);
    await s.take(a);
    expect(await s.plant(a, 'garden_plot_3')).toMatchObject({ ok: false, error: 'not_found' });
    // The piece is never touched.
    expect((await repo.loadAll()).map((p) => p.id)).toEqual(['pc1']);

    const w2 = await makeWorld({ clock: new FakeClock() });
    const box = getInteractable('station_garden_box')!.position;
    await createPieceRepository(w2.persistence, 'default').insert(piece('pc2', Math.round(box.x * 2) / 2, Math.round(box.z * 2) / 2));
    const s2 = await setup({ world: w2 });
    const b = await s2.join('Birch');
    expect(s2.view(b).enabled).toBe(false);
    expect(await s2.take(b)).toMatchObject({ ok: false, error: 'paused' });
  });
});

describe('privacy (R14) and the Gazette', { timeout: 120_000 }, () => {
  it('no profile id, waterer count or watering time in any garden frame; mine only for the planter', async () => {
    const s = await setup();
    const a = await s.join('Ash');
    const b = await s.join('Birch');
    const c = await s.join('Clover');
    await s.take(a);
    await s.plant(a, 'garden_plot_1');
    for (let d = 0; d < 3; d++) {
      await s.water(a, 'garden_plot_1');
      await s.water(b, 'garden_plot_1');
      await s.days(1);
    }
    await s.g.flush();
    const ids = [a, b, c].map((x) => s.pid(x));
    const frames = s.w.sent.filter((m) => m.type === 'garden' || m.type === 'garden_result');
    expect(frames.length).toBeGreaterThan(10);
    for (const f of frames) {
      const text = JSON.stringify(f.payload);
      for (const id of ids) expect(text).not.toContain(id);
      expect(text).not.toMatch(/waterer|planter|count|"ts"|time|"at"|profile|createdAt/i);
    }
    for (const f of frames.filter((m) => m.type === 'garden')) {
      const p = f.payload as GardenPayload;
      for (const v of p.plots) {
        expect(Object.keys(v).sort()).toEqual(expect.arrayContaining(['id', 'kind', 'stage']));
        for (const k of Object.keys(v)) expect(['id', 'kind', 'stage', 'mine', 'wateredByMe']).toContain(k);
        if (v.mine) expect(f.to).toBe(a);
      }
    }
  });

  it('the first flower of each kind in a (season, year) records one garden_bloom with no actors; the Gazette says counts only', async () => {
    const s = await setup({ phase: 'spring' });
    const events: WorldEvent[] = [];
    s.w.memory.subscribe((e) => void events.push(e));
    const a = await s.join('Ash');
    const b = await s.join('Birch');
    const c = await s.join('Cedar');
    const grow = async (sid: string, plotId: string) => {
      await s.take(sid);
      await s.plant(sid, plotId);
      for (let d = 0; d < 3; d++) {
        for (const w of [a, b, c]) await s.water(w, plotId);
        await s.days(1);
      }
    };
    await grow(a, 'garden_plot_1');
    const blooms = events.filter((e) => e.kind === 'garden_bloom');
    expect(blooms).toHaveLength(1);
    const e = blooms[0]!;
    expect(e.actors).toEqual([]);
    expect(e.significance).toBe(1);
    expect(e.data).toEqual({ kind: expect.stringMatching(/^(tulip|daffodil)$/), waterers: 3, season: 'spring' });
    // The same kind again this season: no second event (a different kind would get its own).
    const kind1 = e.data!.kind;
    for (let i = 0; i < 6 && events.filter((x) => x.kind === 'garden_bloom').length === 1; i++) {
      const sid = [b, c][i % 2]!;
      const plotId = i % 2 ? 'garden_plot_3' : 'garden_plot_2';
      await grow(sid, plotId);
    }
    const all = events.filter((x) => x.kind === 'garden_bloom');
    expect(new Set(all.map((x) => x.data!.kind)).size).toBe(all.length);
    expect(all.filter((x) => x.data!.kind === kind1)).toHaveLength(1);
    expect(await s.w.persistence.forWorld('default').getKv<string[]>('garden:first_blooms')).toEqual(expect.arrayContaining([`${kind1}:spring:${new Date(s.w.clock.t).getUTCFullYear()}`]));
    // The Gazette: kind, season and a count — no name anywhere.
    const arts = buildArticles(all, { epochMs: 0, dayLengthMs: 48 * MIN, startTimeOfDay: 0.3 });
    const g = arts.find((x) => x.templateId === 'garden_bloom')!;
    expect(g).toBeDefined();
    expect(g.body).toMatch(/^The first (tulip|daffodil) of spring opened in the Seed House garden, watered by 3 residents\.$/);
    for (const n of ['Ash', 'Birch', 'Cedar']) expect(JSON.stringify(arts)).not.toContain(n);
  });
});

describe('the station panel route and env', { timeout: 120_000 }, () => {
  it('interacting with a garden station opens its panel through the activities’ default case (nothing else runs)', async () => {
    const w = await makeWorld();
    const sid = await w.join('Ash', 0, 0);
    for (const id of ['station_garden_box', ...GARDEN_PLOT_IDS]) {
      const before = new Map(w.state.activities.entries());
      const r = await w.interact(sid, id);
      expect(r).toEqual({ id, ok: true, ui: { panel: 'activity', station: id } });
      expect(new Map(w.state.activities.entries())).toEqual(before);
    }
  });

  it('gardenEnvFrom: defaults, the off switch, the test day with its minimum and warning', () => {
    const warns: string[] = [];
    const warn = (m: string) => void warns.push(m);
    expect(gardenEnvFrom({}, warn)).toEqual({ enabled: true, dayMs: 86_400_000, minProfileAgeMinutes: 30 });
    for (const off of ['0', 'false', 'off', 'no', ' FALSE ']) expect(gardenEnvFrom({ GARDEN_ENABLED: off }, warn).enabled).toBe(false);
    expect(gardenEnvFrom({ GARDEN_ENABLED: '1' }, warn).enabled).toBe(true);
    expect(gardenEnvFrom({ GARDEN_DAY_MS: '60000' }, warn).dayMs).toBe(60_000);
    expect(gardenEnvFrom({ GARDEN_DAY_MS: '20000' }, warn).dayMs).toBe(20_000);
    expect(warns).toEqual([]);
    expect(gardenEnvFrom({ GARDEN_DAY_MS: '19999' }, warn).dayMs).toBe(86_400_000);
    expect(gardenEnvFrom({ GARDEN_DAY_MS: 'abc' }, warn).dayMs).toBe(86_400_000);
    expect(warns).toHaveLength(2);
    expect(gardenEnvFrom({ GARDEN_DAY_MS: '60000', NODE_ENV: 'production' }, warn).dayMs).toBe(60_000);
    expect(warns[2]).toMatch(/production/);
    expect(gardenEnvFrom({ GARDEN_MIN_PROFILE_AGE_MINUTES: '1' }, warn).minProfileAgeMinutes).toBe(1);
    expect(gardenEnvFrom({ GARDEN_MIN_PROFILE_AGE_MINUTES: '-3' }, warn).minProfileAgeMinutes).toBe(30);
  });

  it('the S2C.garden copy for a viewer is built from server state only (spy on send: one per join)', async () => {
    const s = await setup();
    const spy = vi.spyOn(s.w.ctx, 'send');
    const a = await s.join('Ash');
    expect(spy.mock.calls.filter((c) => c[0] === a && c[1] === 'garden')).toHaveLength(1);
  });
});
