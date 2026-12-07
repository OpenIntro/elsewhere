/**
 * Brief SF: snowball fights over real moderation (blocks, chat mutes, the auto-mute strike counter), a fake
 * room context and a fake clock. The building index is a plain PieceIndex the tests fill; the weather is a
 * gate the tests switch; the memory records into a list.
 */
import { describe, expect, it } from 'vitest';
import {
  CONFIG,
  INTERIORS,
  LOCATIONS,
  PieceIndex,
  SNOWBALL_REFUSAL_TEXT,
  createSnowballPacer,
  locationAt,
  seasonalGate,
  type NewWorldEvent,
  type PieceKind,
  type PieceLike,
  type SnowballEvent,
  type SnowballResultPayload,
  type SnowPlayersPayload,
} from '@elsewhere/shared';
import { buildArticles } from '../src/gazette/index.js';
import { createSnowplay, type SnowplayService, type YetiSnowTarget } from '../src/snowplay/index.js';
import { makeWorld, type World } from './helpers.js';

const H = CONFIG.building.storeyHeight;
const STEP = 3100; // > minIntervalMs and > one bucket token (1 / 3 s)
/** Open ground west of the General Store (no town building within 12 m east of it, no location). */
const MEADOW = { x: -50, z: -6 };

function piece(kind: PieceKind, x: number, z: number, rot = 0, level = 0): PieceLike {
  return { id: `${kind}@${x},${z},${level}${rot % 2 ? 'v' : ''}`, kind, x, z, rot, level, y: level * H, ownerId: 'ivy' };
}

interface Setup {
  w: World;
  s: SnowplayService;
  index: PieceIndex;
  cover: { v: number };
  records: NewWorldEvent[];
  strikes: { sid: string; action: string }[];
  join(name: string, x: number, z: number, play?: boolean): Promise<string>;
  play(sid: string, on: boolean): SnowballResultPayload | undefined;
  throwAt(sid: string, target: unknown): SnowballResultPayload | undefined;
  events(sid: string): SnowballEvent[];
  roster(sid: string): SnowPlayersPayload | undefined;
  pid(sid: string): string;
}

async function setup(opts: { enabled?: boolean; rates?: Parameters<typeof createSnowplay>[0]['options'] extends infer O ? O extends { rates?: infer R } ? R : never : never; world?: World } = {}): Promise<Setup> {
  const w = opts.world ?? (await makeWorld());
  const index = new PieceIndex();
  const cover = { v: 0.6 };
  const records: NewWorldEvent[] = [];
  const strikes: { sid: string; action: string }[] = [];
  const moderation = {
    isBlockedBetween: (a: string, b: string) => w.moderation.isBlockedBetween(a, b),
    chatMutedFor: (p: string) => w.moderation.chatMutedFor(p),
    noteRateLimited: (ctx: Parameters<World['moderation']['noteRateLimited']>[0], sid: string, action: string) => {
      strikes.push({ sid, action });
      w.moderation.noteRateLimited(ctx, sid, action);
    },
  };
  const s = createSnowplay({
    moderation,
    building: { index },
    weather: { gate: () => seasonalGate(cover.v, false) },
    memory: { record: async (e) => (records.push(e), { ...e, id: `e${records.length}`, ts: w.clock.t }) as never },
    options: { enabled: opts.enabled ?? true, ...(opts.rates ? { rates: opts.rates } : {}) },
    now: w.clock.now,
  });
  w.hooks.push(s);
  await s.onRoomCreate!(w.ctx);
  const last = <T>(sid: string, type: string): T | undefined => {
    const all = w.received(sid, type as never) as T[];
    return all[all.length - 1];
  };
  const api: Setup = {
    w,
    s,
    index,
    cover,
    records,
    strikes,
    async join(name, x, z, play = true) {
      const sid = await w.join(name, x, z);
      if (play) api.play(sid, true);
      return sid;
    },
    play(sid, on) {
      const n = w.received(sid, 'snowball_result').length;
      s.handlePlay(w.ctx, sid, { on });
      const all = w.received(sid, 'snowball_result') as SnowballResultPayload[];
      return all.length > n ? all[all.length - 1] : undefined;
    },
    throwAt(sid, target) {
      const n = w.received(sid, 'snowball_result').length;
      s.handleThrow(w.ctx, sid, target === undefined ? undefined : typeof target === 'string' ? { target: { kind: 'player', sessionId: target } } : target);
      const all = w.received(sid, 'snowball_result') as SnowballResultPayload[];
      return all.length > n ? all[all.length - 1] : undefined;
    },
    events: (sid) => w.received(sid, 'snowball') as SnowballEvent[],
    roster: (sid) => last<SnowPlayersPayload>(sid, 'snow_players'),
    pid: (sid) => w.state.players.get(sid)!.profileId,
  };
  return api;
}

/** Two players 6 m apart on the open meadow, both playing. */
async function pair(t?: Setup) {
  const s = t ?? (await setup());
  const a = await s.join('Ada', MEADOW.x, MEADOW.z);
  const b = await s.join('Bo', MEADOW.x + 6, MEADOW.z);
  return { ...s, a, b };
}

describe('snow play: the switch and the roster', { timeout: 60_000 }, () => {
  it('off by default; on / off answered; the room hears every change; a joiner gets the roster; leaving drops you', async () => {
    const s = await setup();
    const a = await s.join('Ada', MEADOW.x, MEADOW.z, false);
    expect(s.roster(a)).toEqual({ sessionIds: [] });
    expect(s.s.isPlaying(s.w.ctx, a)).toBe(false);
    const b = await s.join('Bo', MEADOW.x + 3, MEADOW.z, false);
    expect(s.play(a, true)).toMatchObject({ action: 'snowPlay', ok: true, on: true });
    expect(s.roster(a)).toEqual({ sessionIds: [a] });
    expect(s.roster(b)).toEqual({ sessionIds: [a] });
    const c = await s.join('Cy', MEADOW.x + 4, MEADOW.z, false);
    expect(s.roster(c)).toEqual({ sessionIds: [a] }); // on join
    s.play(b, true);
    expect(s.roster(c)!.sessionIds.sort()).toEqual([a, b].sort());
    s.w.clearSent();
    s.play(b, true); // no change: no push
    expect(s.w.received(c, 'snow_players')).toHaveLength(0);
    s.s.sendRoster(s.w.ctx, c); // a resync
    expect(s.roster(c)!.sessionIds.sort()).toEqual([a, b].sort());
    await s.w.leave(a);
    expect(s.roster(c)).toEqual({ sessionIds: [b] });
    expect(s.play(b, false)).toMatchObject({ ok: true, on: false });
    expect(s.roster(c)).toEqual({ sessionIds: [] });
  });

  it('junk is refused bad_request; the switch has its own bucket (rate_limited, S2C.rateLimited, a strike)', async () => {
    const s = await setup();
    const a = await s.join('Ada', MEADOW.x, MEADOW.z, false);
    for (const junk of [null, [], 'on', { on: 'yes' }, { on: 1 }, {}]) {
      s.s.handlePlay(s.w.ctx, a, junk);
      expect((s.w.received(a, 'snowball_result') as SnowballResultPayload[]).pop()).toMatchObject({ action: 'snowPlay', ok: false, reason: 'bad_request' });
    }
    expect(s.s.isPlaying(s.w.ctx, a)).toBe(false);
    const answers = Array.from({ length: 10 }, (_, i) => s.play(a, i % 2 === 0));
    const limited = answers.filter((r) => r?.reason === 'rate_limited');
    expect(answers.filter((r) => r?.ok)).toHaveLength(CONFIG.rateLimits.snowPlay.capacity);
    expect(limited.length).toBe(10 - CONFIG.rateLimits.snowPlay.capacity);
    expect(s.w.received(a, 'rate_limited').length).toBe(limited.length);
    expect(s.strikes.filter((x) => x.action === 'snow_play').length).toBe(limited.length);
  });

  it('before join: ignored', async () => {
    const s = await setup();
    s.s.handlePlay(s.w.ctx, 'nobody', { on: true });
    s.s.handleThrow(s.w.ctx, 'nobody', { target: { kind: 'yeti' } });
    expect(s.w.sent.filter((m) => m.to === 'nobody')).toHaveLength(0);
  });

  it('SNOWPLAY_ENABLED off: the roster says paused; every throw is refused no_snow', async () => {
    const s = await pair(await setup({ enabled: false }));
    expect(s.roster(s.a)).toEqual({ sessionIds: [], paused: true });
    expect(s.throwAt(s.a, s.b)).toMatchObject({ ok: false, reason: 'no_snow' });
  });
});

describe('snowball: a throw', { timeout: 60_000 }, () => {
  it('both playing, 6 m apart on open snow: everyone in the room sees one event, the thrower gets ok', async () => {
    const s = await pair();
    const c = await s.join('Cy', MEADOW.x + 2, MEADOW.z + 3, false); // a watcher (not playing)
    s.w.clearSent();
    expect(s.throwAt(s.a, s.b)).toMatchObject({ action: 'snowball', ok: true });
    for (const sid of [s.a, s.b, c]) {
      const ev = s.events(sid);
      expect(ev).toHaveLength(1);
      expect(ev[0]).toMatchObject({ from: s.a, to: s.b, fx: MEADOW.x, fz: MEADOW.z, tx: MEADOW.x + 6, tz: MEADOW.z, at: s.w.clock.t, landsAt: s.w.clock.t + 450 + 6 * 35 });
      expect(ev[0]!.flurry).toBeUndefined();
    }
  });

  it('every refusal, in the validation order', async () => {
    const s = await pair();
    const { a, b } = s;
    const r = (sid: string, t: unknown) => s.throwAt(sid, t);
    // bad_request: not a plain object / a malformed target.
    for (const junk of [undefined, null, [], 'x', { target: null }, { target: [] }, { target: { kind: 'tree' } }, { target: { kind: 'player' } }, { target: { kind: 'player', sessionId: 7 } }, { target: { kind: 'player', sessionId: 'x'.repeat(65) } }]) {
      s.s.handleThrow(s.w.ctx, a, junk === undefined ? { nope: 1 } : junk);
      expect((s.w.received(a, 'snowball_result') as SnowballResultPayload[]).pop(), JSON.stringify(junk)).toMatchObject({ ok: false, reason: 'bad_request' });
    }
    // no_snow (before anything else about the thrower), then back.
    s.cover.v = 0.1;
    expect(r(a, b)).toMatchObject({ ok: false, reason: 'no_snow', text: SNOWBALL_REFUSAL_TEXT.no_snow });
    s.cover.v = 0.6;
    // not_playing (the thrower).
    const c = await s.join('Cy', MEADOW.x + 3, MEADOW.z, false);
    expect(r(c, a)).toMatchObject({ ok: false, reason: 'not_playing' });
    // muted (a chat-muted thrower), before the target is even looked at.
    const m = await s.join('Mu', MEADOW.x + 1, MEADOW.z + 2);
    await s.w.moderation.sanction({ profileId: s.pid(m), kind: 'chat_mute', minutes: 5, reason: 't', createdBy: 'test' });
    expect(r(m, 'nobody')).toMatchObject({ ok: false, reason: 'muted' });
    // no_target: unknown session, own session, the yeti while there is none.
    expect(r(a, 'nobody')).toMatchObject({ ok: false, reason: 'no_target' });
    s.w.clock.advance(STEP);
    expect(r(a, a)).toMatchObject({ ok: false, reason: 'no_target' });
    s.w.clock.advance(STEP);
    expect(r(a, { target: { kind: 'yeti' } })).toMatchObject({ ok: false, reason: 'no_target' });
    s.w.clock.advance(STEP);
    // unavailable: a target who is not playing.
    expect(r(a, c)).toMatchObject({ ok: false, reason: 'unavailable', text: 'You can’t throw a snowball at them right now.' });
    s.w.clock.advance(STEP);
    // indoors: the thrower in the Café, the target in the Café, the thrower upstairs, the thrower in a built hut.
    const cafe = INTERIORS.find((i) => i.purpose === 'cafe')!;
    s.w.move(a, cafe.inner.center.x, cafe.inner.center.z);
    expect(r(a, b)).toMatchObject({ ok: false, reason: 'indoors' });
    s.w.clock.advance(STEP);
    s.w.move(a, MEADOW.x, MEADOW.z);
    s.w.move(b, cafe.inner.center.x, cafe.inner.center.z);
    expect(r(a, b)).toMatchObject({ ok: false, reason: 'indoors' });
    s.w.clock.advance(STEP);
    s.w.move(b, MEADOW.x + 6, MEADOW.z);
    s.w.state.players.get(a)!.level = 1;
    expect(r(a, b)).toMatchObject({ ok: false, reason: 'indoors' });
    s.w.clock.advance(STEP);
    s.w.state.players.get(a)!.level = 0;
    const hut: PieceLike[] = [];
    for (const x of [-27, -25]) hut.push(piece('wall', x, -8), piece('wall', x, -4));
    for (const z of [-7, -5]) hut.push(piece('wall', -28, z, 1), piece('wall', -24, z, 1));
    for (const p of hut) s.index.add(p);
    s.w.move(a, -26, -6);
    expect(r(a, b)).toMatchObject({ ok: false, reason: 'indoors' });
    for (const p of hut) s.index.remove(p.id);
    s.w.clock.advance(STEP);
    // too_far: 12.1 m.
    s.w.move(a, MEADOW.x, MEADOW.z);
    s.w.move(b, MEADOW.x + 12.1, MEADOW.z);
    expect(r(a, b)).toMatchObject({ ok: false, reason: 'too_far' });
    s.w.clock.advance(STEP);
    s.w.move(b, MEADOW.x + 12, MEADOW.z);
    expect(r(a, b)).toMatchObject({ ok: true });
    s.w.clock.advance(STEP);
    // line: a wall between.
    s.index.add(piece('wall', MEADOW.x + 3.5, MEADOW.z, 1));
    expect(r(a, b)).toMatchObject({ ok: false, reason: 'line', text: SNOWBALL_REFUSAL_TEXT.line });
    // Every refused throw: no event to anybody.
    expect(s.events(b).length).toBe(1);
  });

  it('a block either way: refused with the same neutral text as "not playing" (never revealed); no event reaches the target', async () => {
    const s = await pair();
    const { a, b } = s;
    const notPlaying = await s.join('Np', MEADOW.x + 2, MEADOW.z, false);
    const neutral = s.throwAt(a, notPlaying)!;
    s.w.clock.advance(STEP);
    await s.w.moderation.block(s.w.ctx, a, { target: b }); // A blocks B
    s.w.clearSent();
    const ab = s.throwAt(a, b)!;
    s.w.clock.advance(STEP);
    const ba = s.throwAt(b, a)!;
    expect(ab).toEqual(neutral);
    expect(ba).toEqual(neutral);
    expect(neutral).toEqual({ action: 'snowball', ok: false, reason: 'unavailable', text: SNOWBALL_REFUSAL_TEXT.unavailable });
    expect(s.events(a)).toHaveLength(0);
    expect(s.events(b)).toHaveLength(0);
    // The other way round: B blocks A.
    await s.w.moderation.unblock(s.w.ctx, a, { target: b });
    s.w.clock.advance(STEP);
    expect(s.throwAt(a, b)).toMatchObject({ ok: true });
    await s.w.moderation.block(s.w.ctx, b, { target: a });
    s.w.clock.advance(STEP);
    expect(s.throwAt(a, b)).toEqual(neutral);
    s.w.clock.advance(STEP);
    expect(s.throwAt(b, a)).toEqual(neutral);
  });

  it('switching off refuses the next throw at once (either side)', async () => {
    const s = await pair();
    expect(s.throwAt(s.a, s.b)).toMatchObject({ ok: true });
    s.play(s.b, false);
    s.w.clock.advance(STEP);
    expect(s.throwAt(s.a, s.b)).toMatchObject({ ok: false, reason: 'unavailable' });
    s.play(s.b, true);
    s.play(s.a, false);
    s.w.clock.advance(STEP);
    expect(s.throwAt(s.a, s.b)).toMatchObject({ ok: false, reason: 'not_playing' });
    expect(s.events(s.b)).toHaveLength(1);
  });

  it('the interval and the per-target minute: rate_limited with S2C.rateLimited but NO strike; the bucket: a strike', async () => {
    const s = await pair();
    const { a, b } = s;
    const c = await s.join('Cy', MEADOW.x + 5, MEADOW.z + 3);
    expect(s.throwAt(a, b)).toMatchObject({ ok: true });
    s.w.clock.advance(1000); // < minIntervalMs
    expect(s.throwAt(a, c)).toMatchObject({ ok: false, reason: 'rate_limited' });
    expect(s.w.received(a, 'rate_limited').pop()).toMatchObject({ action: 'snowball' });
    expect(s.strikes).toHaveLength(0); // the interval is no strike (QA rework)
    // Six at one target within a minute, the seventh refused; another target is still fine.
    s.w.clock.advance(STEP);
    for (let i = 1; i < CONFIG.snowplay.perTargetPerMinute; i++) {
      expect(s.throwAt(a, b), `throw ${i + 1}`).toMatchObject({ ok: true });
      s.w.clock.advance(STEP);
    }
    expect(s.throwAt(a, b)).toMatchObject({ ok: false, reason: 'rate_limited' });
    expect(s.strikes).toHaveLength(0); // nor the per-target minute
    s.w.clock.advance(STEP);
    expect(s.throwAt(a, c)).toMatchObject({ ok: true });
    // A minute after the first: at B again.
    s.w.clock.advance(60_000);
    expect(s.throwAt(a, b)).toMatchObject({ ok: true });
    // The bucket: 100 throws in a minute → at most 20 accepted (+ its 2 to start).
    const t = await pair();
    const targets = await Promise.all([1, 2, 3, 4].map((i) => t.join(`T${i}`, MEADOW.x + i, MEADOW.z + 2)));
    let ok = 0;
    const perTarget = new Map<string, number>();
    for (let i = 0; i < 100; i++) {
      const to = [t.b, ...targets][i % 5]!;
      const res = t.throwAt(t.a, to);
      if (res?.ok) {
        ok++;
        perTarget.set(to, (perTarget.get(to) ?? 0) + 1);
      }
      t.w.clock.advance(600);
    }
    // At most the bucket's 20 a minute (+ its 2 to start); the refusals' strikes auto-mute the spammer long before.
    expect(ok).toBeLessThanOrEqual(22);
    expect(ok).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < 20 && t.w.moderation.chatMutedFor(t.pid(t.a)) === 0; i++) await new Promise((r) => setTimeout(r, 25));
    expect(t.w.moderation.chatMutedFor(t.pid(t.a))).toBeGreaterThan(0);
    for (const n of perTarget.values()) expect(n).toBeLessThanOrEqual(CONFIG.snowplay.perTargetPerMinute);
  });

  it('the snowball bucket on its own (tight test bucket)', async () => {
    const s = await pair(await setup({ rates: { snowball: { capacity: 1, refillPerSecond: 0.001 } } }));
    expect(s.throwAt(s.a, s.b)).toMatchObject({ ok: true });
    s.w.clock.advance(STEP);
    expect(s.throwAt(s.a, s.b)).toMatchObject({ ok: false, reason: 'rate_limited' });
    expect(s.w.received(s.a, 'rate_limited')).toHaveLength(1);
    expect(s.strikes).toEqual([{ sid: s.a, action: 'snowball' }]); // a bucket refusal is a strike
  });

  it('repeated rate limiting still auto-mutes (the moderation strike counter)', async () => {
    const s = await pair(await setup({ rates: { snowball: { capacity: 1, refillPerSecond: 0.0001 } } }));
    // Past the interval each time (interval refusals are no strike): every refusal is the bucket's.
    for (let i = 0; i < 40; i++) {
      s.throwAt(s.a, s.b);
      s.w.clock.advance(CONFIG.snowplay.minIntervalMs + 100);
    }
    for (let i = 0; i < 20 && s.w.moderation.chatMutedFor(s.pid(s.a)) === 0; i++) await new Promise((r) => setTimeout(r, 25));
    expect(s.w.moderation.chatMutedFor(s.pid(s.a))).toBeGreaterThan(0);
    s.w.clock.advance(STEP);
    expect(s.throwAt(s.a, s.b)).toMatchObject({ ok: false, reason: 'muted' });
  });

  it('a session in another room instance cannot be targeted', async () => {
    const s = await pair();
    const w2 = await s.w.openRoom('other');
    const far = await w2.join('Far', MEADOW.x + 2, MEADOW.z);
    s.s.handlePlay(w2.ctx, far, { on: true });
    expect(s.throwAt(s.a, far)).toMatchObject({ ok: false, reason: 'no_target' });
  });
});

describe('the yeti seam (Brief YT)', { timeout: 60_000 }, () => {
  it('throws at the yeti hit it when present; flurries are validated and marked; neither counts', async () => {
    const s = await pair();
    const hits: string[] = [];
    let pos: { x: number; z: number } | null = { x: MEADOW.x + 4, z: MEADOW.z + 4 };
    const yeti: YetiSnowTarget = { position: () => pos, hit: (_ctx, sid) => void hits.push(sid) };
    s.s.setYetiTarget(yeti);
    s.w.clearSent();
    expect(s.throwAt(s.a, { target: { kind: 'yeti' } })).toMatchObject({ ok: true });
    expect(hits).toEqual([s.a]);
    expect(s.events(s.b)[0]).toMatchObject({ from: s.a, to: 'yeti', tx: MEADOW.x + 4, tz: MEADOW.z + 4 });
    expect(s.s.flurry(s.w.ctx, s.a, pos)).toBe(true);
    expect(s.events(s.b)[1]).toMatchObject({ from: 'yeti', to: s.a, flurry: true });
    const np = await s.join('Np', MEADOW.x + 1, MEADOW.z + 1, false);
    expect(s.s.flurry(s.w.ctx, np, pos)).toBe(false); // not playing
    expect(s.s.flurry(s.w.ctx, s.a, { x: MEADOW.x + 20, z: MEADOW.z })).toBe(false); // out of range
    pos = null;
    s.w.clock.advance(STEP);
    expect(s.throwAt(s.a, { target: { kind: 'yeti' } })).toMatchObject({ ok: false, reason: 'no_target' });
    expect(s.records).toHaveLength(0);
  });
});

describe('the Gazette rule', { timeout: 60_000 }, () => {
  const square = LOCATIONS.find((l) => l.id === 'town_square')!;
  /** n playing players around the Town Square centre, 2 m apart on a circle. */
  async function crowd(s: Setup, n: number): Promise<string[]> {
    const out: string[] = [];
    for (let i = 0; i < n; i++) {
      const ang = (i / n) * Math.PI * 2;
      out.push(await s.join(`P${i}`, square.center.x + Math.cos(ang) * 3, square.center.z + Math.sin(ang) * 3));
    }
    return out;
  }
  const at = (s: Setup, from: string, to: string) => {
    const r = s.throwAt(from, to);
    expect(r, `${from}→${to}`).toMatchObject({ ok: true });
  };

  it('the place is a location; the meadow is none', () => {
    expect(locationAt(square.center)?.id).toBe('town_square');
    expect(locationAt(MEADOW)).toBeNull();
  });

  it('2 throwers → nothing; 3 throwers but 2 pairs → nothing; 3/3 → one event (place + count); a second within the hour → nothing; after it, again', async () => {
    const s = await setup();
    const [p0, p1, p2, p3] = await crowd(s, 4);
    // Two throwers, back and forth: nothing.
    at(s, p0!, p1!);
    at(s, p1!, p0!);
    s.w.clock.advance(STEP);
    at(s, p0!, p1!);
    await s.s.flush();
    expect(s.records).toHaveLength(0);
    // A third thrower, at p0: 3 throwers, 2 pairs (p0·p1, p2·p0): nothing.
    at(s, p2!, p0!);
    await s.s.flush();
    expect(s.records).toHaveLength(0);
    // p2 at p3: a third pair → one event; count = everyone who threw or was hit (4).
    s.w.clock.advance(STEP);
    at(s, p2!, p3!);
    await s.s.flush();
    expect(s.records).toEqual([{ kind: 'snowball_fight', actors: [], locationId: 'town_square', data: { count: 4 }, significance: 1 }]);
    // Another fight at the same place within the hour: nothing.
    for (let i = 0; i < 3; i++) {
      s.w.clock.advance(STEP);
      at(s, p0!, p2!);
      at(s, p2!, p3!);
      at(s, p3!, p1!);
      at(s, p1!, p0!);
    }
    await s.s.flush();
    expect(s.records).toHaveLength(1);
    // After the hour: again.
    s.w.clock.advance(CONFIG.snowplay.fight.perLocationCooldownMs);
    at(s, p0!, p2!);
    at(s, p2!, p3!);
    at(s, p3!, p1!);
    await s.s.flush();
    expect(s.records).toHaveLength(2);
    // No event ever carries a name.
    for (const r of s.records) {
      expect(r.actors).toEqual([]);
      expect(Object.keys(r.data ?? {})).toEqual(['count']);
    }
  });

  it('throws older than the window drop out', async () => {
    const s = await setup();
    const [p0, p1, p2] = await crowd(s, 3);
    at(s, p0!, p1!);
    s.w.clock.advance(CONFIG.snowplay.fight.windowMs + 1);
    at(s, p1!, p2!);
    at(s, p2!, p0!);
    await s.s.flush();
    expect(s.records).toHaveLength(0); // p0's throw is out of the window: 2 throwers
    s.w.clock.advance(STEP);
    at(s, p0!, p1!);
    await s.s.flush();
    expect(s.records).toHaveLength(1);
  });

  it('throws in no location and throws at the yeti never count', async () => {
    const s = await setup();
    const m: string[] = [];
    for (let i = 0; i < 4; i++) m.push(await s.join(`M${i}`, MEADOW.x + i * 2, MEADOW.z));
    for (let i = 0; i < 4; i++) at(s, m[i]!, m[(i + 1) % 4]!);
    s.s.setYetiTarget({ position: () => ({ x: square.center.x, z: square.center.z + 1 }), hit: () => undefined });
    const sq = await crowd(s, 3);
    s.w.clock.advance(STEP);
    for (const p of sq) {
      expect(s.throwAt(p, { target: { kind: 'yeti' } })).toMatchObject({ ok: true });
    }
    await s.s.flush();
    expect(s.records).toHaveLength(0);
  });

  it('the Gazette line carries the place and the count, never a name', () => {
    const ev = { id: 'e1', ts: 1_800_000_000_000, kind: 'snowball_fight' as const, actors: [], locationId: 'town_square' as const, data: { count: 4 }, significance: 1 };
    const arts = buildArticles([ev], { epochMs: 0, dayLengthMs: 48 * 60_000, startTimeOfDay: 0.3 });
    const a = arts.find((x) => x.templateId === 'snowball_fight')!;
    expect(a.body).toBe('A snowball fight broke out at Town Square: 4 people.');
    expect(a.headline).toMatch(/Town Square/);
  });
});

describe('QA rework: pace (ordinary play never auto-mutes; a flood still does)', { timeout: 60_000 }, () => {
  it('60 s of throws at exactly the cadence the client allows (the shared pacer), at one partner and at two: every throw ok, zero strikes, no mute', async () => {
    for (const partners of [1, 2]) {
      const s = await pair();
      const c = await s.join('Cy', MEADOW.x + 4, MEADOW.z + 3);
      const targets = partners === 1 ? [s.b] : [s.b, c];
      const pacer = createSnowballPacer();
      const t0 = s.w.clock.t;
      const by: Record<string, number> = {};
      let sent = 0;
      // A held F / a finger on the button: the client asks every 50 ms and sends whenever the pacer says 0.
      while (s.w.clock.t - t0 < 60_000) {
        const t = s.w.clock.t;
        const to = targets.find((x) => pacer.waitMs(x, t) === 0);
        if (to) {
          pacer.note(to, t);
          sent++;
          const r = s.throwAt(s.a, to)!;
          by[r.ok ? 'ok' : r.reason!] = (by[r.ok ? 'ok' : r.reason!] ?? 0) + 1;
        }
        s.w.clock.advance(50);
      }
      await new Promise((r) => setTimeout(r, 50));
      expect(by, `${partners} partner(s)`).toEqual({ ok: sent });
      expect(sent).toBeGreaterThanOrEqual(partners === 1 ? 6 : 12); // it still throws as often as the limits allow
      expect(s.strikes).toHaveLength(0);
      expect(s.w.received(s.a, 'rate_limited')).toHaveLength(0);
      expect(s.w.moderation.chatMutedFor(s.pid(s.a))).toBe(0);
    }
  });

  it("QA's probe: one throw every 1.5 s at one partner for 45 s (faster than the client sends) → refusals, but no auto-mute", async () => {
    const s = await pair();
    const by: Record<string, number> = {};
    for (let i = 0; i < 30; i++) {
      const r = s.throwAt(s.a, s.b)!;
      by[r.ok ? 'ok' : r.reason!] = (by[r.ok ? 'ok' : r.reason!] ?? 0) + 1;
      s.w.clock.advance(1500);
    }
    await new Promise((r) => setTimeout(r, 50));
    expect(by.ok).toBe(CONFIG.snowplay.perTargetPerMinute);
    expect(s.strikes.length).toBeLessThan(8);
    expect(s.w.moderation.chatMutedFor(s.pid(s.a))).toBe(0);
  });

  it('a scripted flood (100 throws a minute, round robin) still auto-mutes and stays within the limits', async () => {
    const t = await pair();
    const targets = [t.b, ...(await Promise.all([1, 2, 3].map((i) => t.join(`T${i}`, MEADOW.x + i, MEADOW.z + 2))))];
    let ok = 0;
    for (let i = 0; i < 100; i++) {
      if (t.throwAt(t.a, targets[i % 4]!)?.ok) ok++;
      t.w.clock.advance(600);
    }
    for (let i = 0; i < 20 && t.w.moderation.chatMutedFor(t.pid(t.a)) === 0; i++) await new Promise((r) => setTimeout(r, 25));
    expect(t.w.moderation.chatMutedFor(t.pid(t.a))).toBeGreaterThan(0);
    expect(ok).toBeLessThanOrEqual(22);
    expect(t.strikes.length).toBeGreaterThanOrEqual(8);
  });
});

describe('QA rework: blocks hide players and throws both ways (R21)', { timeout: 60_000 }, () => {
  it('the roster is per viewer: neither side of a block sees the other playing (either direction; within a second of a block)', async () => {
    const s = await pair();
    const { a, b } = s;
    const c = await s.join('Cy', MEADOW.x + 3, MEADOW.z + 3); // a third player, in no block
    expect(s.roster(c)!.sessionIds.sort()).toEqual([a, b, c].sort());
    for (const [blocker, blocked] of [[a, b], [b, a]] as const) {
      await s.w.moderation.block(s.w.ctx, blocker, { target: blocked });
      s.w.clock.advance(1100);
      s.s.tick!(s.w.ctx, 50); // the once-a-second check
      expect(s.roster(a)!.sessionIds.sort(), 'A').toEqual([a, c].sort());
      expect(s.roster(b)!.sessionIds.sort(), 'B').toEqual([b, c].sort());
      expect(s.roster(c)!.sessionIds.sort(), 'C').toEqual([a, b, c].sort());
      // A change (C switches off and on): still filtered per viewer.
      s.play(c, false);
      s.play(c, true);
      expect(s.roster(a)!.sessionIds).not.toContain(b);
      expect(s.roster(b)!.sessionIds).not.toContain(a);
      // A resync and a fresh join see the same.
      s.s.sendRoster(s.w.ctx, a);
      expect(s.roster(a)!.sessionIds).not.toContain(b);
      await s.w.moderation.unblock(s.w.ctx, blocker, { target: blocked });
      s.w.clock.advance(1100);
      s.s.tick!(s.w.ctx, 50);
      expect(s.roster(a)!.sessionIds).toContain(b);
      expect(s.roster(b)!.sessionIds).toContain(a);
    }
  });

  it('S2C.snowball skips every session in a block with the thrower (both directions); others still see it', async () => {
    const s = await pair();
    const { a, b } = s;
    const c = await s.join('Cy', MEADOW.x + 3, MEADOW.z + 3);
    const d = await s.join('Di', MEADOW.x + 2, MEADOW.z - 3, false); // a watcher, not playing
    for (const [blocker, blocked] of [[a, c], [c, a]] as const) {
      await s.w.moderation.block(s.w.ctx, blocker, { target: blocked });
      s.w.clearSent();
      s.w.clock.advance(STEP);
      expect(s.throwAt(a, b)).toMatchObject({ ok: true }); // A (in a block with C) throws at B
      s.w.clock.advance(STEP);
      expect(s.throwAt(c, b)).toMatchObject({ ok: true }); // C throws at B
      expect(s.events(c).map((e) => e.from)).toEqual([c]); // C never sees A's throw…
      expect(s.events(a).map((e) => e.from)).toEqual([a]); // …nor A C's
      expect(s.events(b).map((e) => e.from)).toEqual([a, c]); // B (the target, in no block) sees both
      expect(s.events(d).map((e) => e.from)).toEqual([a, c]); // so does a watcher
      await s.w.moderation.unblock(s.w.ctx, blocker, { target: blocked });
    }
  });
});

describe('QA rework: two sessions of one profile', { timeout: 60_000 }, () => {
  it('a throw at your own other session is no_target, and such throws never make a Gazette pair', async () => {
    const s = await setup();
    const square = LOCATIONS.find((l) => l.id === 'town_square')!;
    const p = (i: number) => ({ x: square.center.x + Math.cos(i) * 3, z: square.center.z + Math.sin(i) * 3 });
    const a1 = await s.join('Ada', p(0).x, p(0).z);
    const a2 = await s.w.join('Ada', p(1).x, p(1).z, s.w.ctx.getProfile(a1)); // the same profile, a second tab
    s.play(a2, true);
    expect(s.pid(a1)).toBe(s.pid(a2));
    expect(s.throwAt(a1, a2)).toMatchObject({ ok: false, reason: 'no_target', text: SNOWBALL_REFUSAL_TEXT.no_target });
    s.w.clock.advance(STEP);
    expect(s.throwAt(a2, a1)).toMatchObject({ ok: false, reason: 'no_target' });
    // Ada (two sessions) and two others: with the self-throws, still only 2 pairs among 3 people → nothing.
    const b = await s.join('Bo', p(2).x, p(2).z);
    const c = await s.join('Cy', p(3).x, p(3).z);
    for (const [f, t] of [[a1, b], [b, a2], [c, a1], [a2, c]] as const) {
      s.w.clock.advance(STEP);
      s.throwAt(f, t);
    }
    await s.s.flush();
    expect(s.records).toHaveLength(0); // pairs: Ada·Bo, Ada·Cy (Ada counted once)
    s.w.clock.advance(STEP);
    expect(s.throwAt(b, c)).toMatchObject({ ok: true }); // the third pair of three different people
    await s.s.flush();
    expect(s.records).toEqual([{ kind: 'snowball_fight', actors: [], locationId: 'town_square', data: { count: 3 }, significance: 1 }]);
  });
});
