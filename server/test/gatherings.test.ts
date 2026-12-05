/**
 * Brief GA: gatherings ("I'll come") over real moderation, memory and persistence (in-memory PGlite), a fake
 * room context and a fake clock. The homes service is a small stand-in with the same public shape (`get`,
 * `wireFor`): a home is pinned for a viewer while its owner shows it on the map.
 */
import { describe, expect, it, vi } from 'vitest';
import { CONFIG, type GatheringResultPayload, type GatheringStartingPayload, type GatheringsPayload, type HomeWire, type WorldEvent } from '@elsewhere/shared';
import { gatheringsEnvFrom } from '../src/env.js';
import { createGatherings, onlyMasks, type GatheringHomes, type GatheringsService } from '../src/gatherings/index.js';
import { buildArticles } from '../src/gazette/index.js';
import type { HomeRecord } from '../src/homes/index.js';
import { newGuestProfile } from '../src/auth/index.js';
import { FakeClock, makeWorld, type World } from './helpers.js';

const MIN = 60_000;
const gen = { capacity: 1000, refillPerSecond: 1000 };
const CLOCK_CFG = { epochMs: 0, dayLengthMs: 48 * MIN, startTimeOfDay: 0.3 };

/** A home stand-in: the owner's room rectangle and whether it is on the map. */
function fakeHomes() {
  const map = new Map<string, HomeRecord>();
  const homes: GatheringHomes = {
    get: (pid) => map.get(pid),
    wireFor: (h, viewer): HomeWire => ({ profileId: h.profileId, ownerName: h.ownerName, doorPieceId: h.doorPieceId, name: h.house.name, rect: { ...h.house.rect }, pinned: h.showOnMap && (viewer === h.profileId || !!viewer) }),
  };
  const add = (profileId: string, showOnMap: boolean) => {
    const rec = { profileId, ownerName: 'Owner', doorPieceId: 'p1', showOnMap, createdAt: 0, house: { rect: { minX: -20, maxX: -16, minZ: -1, maxZ: 3 }, parts: [], doorPieceId: 'p1', roofPieceIds: [], wallPieceIds: [], name: '' } } as unknown as HomeRecord;
    map.set(profileId, rec);
    return rec;
  };
  return { homes, map, add };
}

interface Setup {
  w: World;
  g: GatheringsService;
  homes: ReturnType<typeof fakeHomes>;
  logs: { action: string; profileId: string; ok: boolean; code?: string; id?: string }[];
  /** Join a player whose profile is `ageMin` minutes old. */
  join(name: string, ageMin?: number, x?: number, z?: number): Promise<string>;
  send(sid: string, payload: unknown): Promise<GatheringResultPayload | undefined>;
  list(sid: string): GatheringsPayload | undefined;
  pid(sid: string): string;
}

async function setup(opts: { clock?: FakeClock; world?: World; rate?: typeof gen; options?: Parameters<typeof createGatherings>[0]['options']; homes?: ReturnType<typeof fakeHomes> } = {}): Promise<Setup> {
  const w = opts.world ?? (await makeWorld(opts.clock ? { clock: opts.clock } : {}));
  const homes = opts.homes ?? fakeHomes();
  const logs: Setup['logs'] = [];
  const g = createGatherings({ persistence: w.persistence, moderation: w.moderation, homes: homes.homes, memory: w.memory, worldId: 'default', now: w.clock.now, rate: opts.rate ?? gen, options: opts.options ?? {}, log: (e) => void logs.push(e) });
  await g.load();
  w.hooks.push(g);
  await g.onRoomCreate!(w.ctx);
  const s: Setup = {
    w,
    g,
    homes,
    logs,
    async join(name, ageMin = 60, x = 0, z = 2) {
      const p = newGuestProfile(name);
      p.createdAt = w.clock.t - ageMin * MIN;
      return w.join(name, x, z, p);
    },
    async send(sid, payload) {
      const before = w.received(sid, 'gathering_result').length;
      await g.handle(w.ctx, sid, payload);
      await g.flush();
      const all = w.received(sid, 'gathering_result') as GatheringResultPayload[];
      return all.length > before ? all[all.length - 1] : undefined;
    },
    list(sid) {
      const all = w.received(sid, 'gatherings') as GatheringsPayload[];
      return all[all.length - 1];
    },
    pid: (sid) => w.state.players.get(sid)!.profileId,
  };
  return s;
}

const ahead = (w: World, min: number) => w.clock.t + min * MIN;
const post = (s: Setup, sid: string, patch: Record<string, unknown> = {}) => s.send(sid, { action: 'post', title: 'Piano night', place: 'cafe', startsAt: ahead(s.w, 20), ...patch });

describe('posting', { timeout: 120_000 }, () => {
  it('posts, lists for everyone (soonest first), the poster sees who is coming', async () => {
    const s = await setup();
    const a = await s.join('Ash');
    const b = await s.join('Birch');
    const r = await post(s, a);
    expect(r).toMatchObject({ action: 'post', ok: true });
    const id = r!.id!;
    const lb = s.list(b)!;
    expect(lb.gatherings).toHaveLength(1);
    expect(lb.gatherings[0]).toMatchObject({ id, title: 'Piano night', place: 'cafe', postedBy: 'Ash', mine: false, going: 0, iAmGoing: false, startsAt: ahead(s.w, 20), endsAt: ahead(s.w, 80) });
    expect(lb.gatherings[0]!.goingNames).toBeUndefined();
    expect(lb.rules).toMatchObject({ leadMinutes: 15, stepMinutes: 5, durationMinutes: 60 });
    expect(await s.send(b, { action: 'rsvp', id })).toMatchObject({ ok: true });
    expect(s.list(b)!.gatherings[0]).toMatchObject({ going: 1, iAmGoing: true });
    expect(s.list(a)!.gatherings[0]).toMatchObject({ mine: true, going: 1, goingNames: ['Birch'] });
    expect(await s.send(b, { action: 'unrsvp', id })).toMatchObject({ ok: true });
    expect(s.list(a)!.gatherings[0]).toMatchObject({ going: 0, goingNames: [] });
    expect(await s.send(b, { action: 'rsvp', id })).toMatchObject({ ok: true });
    expect(s.list(b)!.gatherings[0]).toMatchObject({ going: 1 });
    // The poster cannot answer their own; a second "I'll come" changes nothing.
    expect(await s.send(a, { action: 'rsvp', id })).toMatchObject({ ok: false, reason: 'bad_request' });
    expect(await s.send(b, { action: 'rsvp', id })).toMatchObject({ ok: true });
    expect(s.g.list()[0]!.going).toEqual([s.pid(b)]);
    // Stored as the server's own JSON in activity_notes (board 'gatherings'), answers in world_kv.
    const notes = await s.w.activities.listNotes('gatherings', 10);
    expect(notes).toHaveLength(1);
    expect(JSON.parse(notes[0]!.text)).toEqual({ title: 'Piano night', place: 'cafe', startsAt: ahead(s.w, 20) });
    expect(notes[0]!.expiresAt).toBe(ahead(s.w, 80));
    expect(await s.w.persistence.forWorld('default').getKv(`gathering:going:${id}`)).toEqual({ ids: [s.pid(b)] });
    // Cancel: gone for everyone, answers row deleted.
    expect(await s.send(b, { action: 'cancel', id })).toMatchObject({ ok: false, reason: 'not_found' });
    expect(await s.send(a, { action: 'cancel', id })).toMatchObject({ ok: true });
    expect(s.list(b)!.gatherings).toEqual([]);
    expect(await s.w.persistence.forWorld('default').getKv(`gathering:going:${id}`)).toBeNull();
  });

  it('profile age: 29:59 is refused too_new, 30:00 may post (guests included)', async () => {
    const s = await setup();
    const young = await s.join('Young', 29 + 59 / 60);
    const ok = await s.join('Old', 30);
    expect(await post(s, young)).toMatchObject({ ok: false, reason: 'too_new' });
    expect(await post(s, ok)).toMatchObject({ ok: true });
    // GATHERING_MIN_PROFILE_AGE_MINUTES=0: a brand-new guest may post.
    const s0 = await setup({ options: { minProfileAgeMinutes: 0 } });
    expect(await post(s0, await s0.join('New', 0))).toMatchObject({ ok: true });
  });

  it('muted, banned and build-banned posters are refused', async () => {
    const s = await setup();
    const m = await s.join('Muted');
    const b = await s.join('Banned');
    const bb = await s.join('Builder');
    await s.w.moderation.sanction({ profileId: s.pid(m), kind: 'chat_mute', minutes: 60, reason: 't', createdBy: 'test' });
    await s.w.moderation.sanction({ profileId: s.pid(b), kind: 'ban', minutes: 60, reason: 't', createdBy: 'test' });
    await s.w.moderation.sanction({ profileId: s.pid(bb), kind: 'build_ban', minutes: 60, reason: 't', createdBy: 'test' });
    expect(await post(s, m)).toMatchObject({ ok: false, reason: 'muted' });
    expect(await post(s, b)).toMatchObject({ ok: false, reason: 'banned' });
    expect(await post(s, bb)).toMatchObject({ ok: false, reason: 'banned' });
    expect(s.g.list()).toEqual([]);
  });

  it('titles: sanitized, at most 48, masked words stay masked, only-masks refused', async () => {
    const s = await setup();
    const a = await s.join('A');
    expect(await post(s, a, { title: 'x'.repeat(49) })).toMatchObject({ ok: false, reason: 'title' });
    expect(await post(s, a, { title: '​​ ‮' })).toMatchObject({ ok: false, reason: 'title' });
    expect(await post(s, a, { title: 'shit fuck' })).toMatchObject({ ok: false, reason: 'title' });
    expect(await post(s, a, { title: 42 })).toMatchObject({ ok: false, reason: 'title' });
    expect(await post(s, a, { title: '  Piano​   shit\n night  ' })).toMatchObject({ ok: true });
    expect(s.g.list()[0]!.title).toBe('Piano s*** night');
    expect(onlyMasks('f*** s***!')).toBe(true);
    expect(onlyMasks('Piano s***')).toBe(false);
  });

  it('times: the server window decides (past, 14 min, 7 d + 1 min, not a number); off-step times are rounded', async () => {
    const s = await setup();
    const a = await s.join('A');
    for (const startsAt of [ahead(s.w, -5), ahead(s.w, 10), ahead(s.w, 7 * 24 * 60 + 5), 'soon', Number.NaN, null, Infinity]) {
      expect(await post(s, a, { startsAt })).toMatchObject({ ok: false, reason: 'time' });
    }
    // 14 min ahead (rounds to 15 min) is fine only when it rounds into the window: 12 min rounds to 10 → refused.
    expect(await post(s, a, { startsAt: ahead(s.w, 12) })).toMatchObject({ ok: false, reason: 'time' });
    expect(await post(s, a, { startsAt: ahead(s.w, 7 * 24 * 60) })).toMatchObject({ ok: true });
    expect(s.g.list()[0]!.startsAt).toBe(ahead(s.w, 7 * 24 * 60));
    const b = await s.join('B');
    expect(await post(s, b, { startsAt: ahead(s.w, 16) + 1234 })).toMatchObject({ ok: true });
    expect(s.g.list()[0]!.startsAt).toBe(ahead(s.w, 15));
  });

  it('places: only the list; home only for your own home while it is on the map (homeOwnerId from the client is ignored)', async () => {
    const s = await setup();
    const a = await s.join('A');
    const b = await s.join('B');
    expect(await post(s, a, { place: 'the_unknown' })).toMatchObject({ ok: false, reason: 'place' });
    expect(await post(s, a, { place: 'home' })).toMatchObject({ ok: false, reason: 'no_home' });
    s.homes.add(s.pid(b), true);
    expect(await post(s, a, { place: 'home', homeOwnerId: s.pid(b) })).toMatchObject({ ok: false, reason: 'no_home' });
    s.homes.add(s.pid(a), false);
    expect(await post(s, a, { place: 'home' })).toMatchObject({ ok: false, reason: 'no_home' });
    s.homes.add(s.pid(a), true);
    expect(await post(s, a, { place: 'home', homeOwnerId: s.pid(b) })).toMatchObject({ ok: true });
    expect(s.g.list()[0]).toMatchObject({ place: 'home', homeOwnerId: s.pid(a) });
    expect(s.list(b)!.gatherings[0]).toMatchObject({ place: 'home', homeOwnerId: s.pid(a) });
  });

  it('one gathering per profile; at most 30 in the world', async () => {
    const s = await setup();
    const a = await s.join('A');
    expect(await post(s, a)).toMatchObject({ ok: true });
    expect(await post(s, a, { startsAt: ahead(s.w, 60) })).toMatchObject({ ok: false, reason: 'one_each' });
    for (let i = 1; i < CONFIG.gatherings.maxUpcomingWorld; i++) expect(await post(s, await s.join(`P${i}`))).toMatchObject({ ok: true });
    expect(s.g.list()).toHaveLength(30);
    expect(await post(s, await s.join('P31'))).toMatchObject({ ok: false, reason: 'full' });
  });

  it('rate limit: the per-profile gathering bucket refuses a burst and recovers', async () => {
    const s = await setup({ rate: CONFIG.rateLimits.gathering });
    const a = await s.join('A');
    const b = await s.join('B');
    const id = (await post(s, a))!.id!;
    const out: (string | undefined)[] = [];
    for (let i = 0; i < 4; i++) out.push((await s.send(b, { action: i % 2 ? 'unrsvp' : 'rsvp', id }))!.reason);
    expect(out).toEqual([undefined, undefined, undefined, undefined]);
    expect(await s.send(b, { action: 'rsvp', id })).toMatchObject({ ok: false, reason: 'rate_limited' });
    expect(s.w.received(b, 'rate_limited').length).toBe(1);
    s.w.clock.advance(10_000);
    expect(await s.send(b, { action: 'rsvp', id })).toMatchObject({ ok: true });
  });

  it('junk payloads are refused and change nothing', async () => {
    const s = await setup();
    const a = await s.join('A');
    for (const p of [null, [], 'post', { action: 'nope' }, { action: 'rsvp' }, { action: 'rsvp', id: 'x'.repeat(500) }, { action: 'cancel', id: 5 }, { action: 'post' }, { action: 'report', id: 'gat_nope', reason: 'spam' }]) {
      const r = await s.send(a, p);
      expect(r?.ok).toBe(false);
    }
    expect(s.g.list()).toEqual([]);
    // A client cannot send the start note (S2C only): there is no such action.
    expect(await s.send(a, { action: 'starting', id: 'x' })).toMatchObject({ ok: false, reason: 'bad_request' });
  });

  it('GATHERINGS_ENABLED off: the list says paused, nothing can be posted', async () => {
    const s = await setup({ options: { enabled: false } });
    const a = await s.join('A');
    expect(s.list(a)).toEqual({ gatherings: [], paused: true });
    expect(await post(s, a)).toMatchObject({ ok: false });
    expect(s.g.nextFor(s.pid(a))).toBeNull();
  });
});

describe('caps on answers', { timeout: 120_000 }, () => {
  it('201st "I\'ll come" is refused full (200 stored answers survive a restart); 11th answer of one profile refused', async () => {
    const s = await setup();
    const a = await s.join('A');
    const id = (await post(s, a))!.id!;
    await s.w.persistence.forWorld('default').setKv(`gathering:going:${id}`, { ids: Array.from({ length: 200 }, (_, i) => `g_fake${i}`) });
    // A fresh service over the same storage (a restart) reads them back.
    const s2 = await setup({ world: s.w, homes: s.homes });
    const b = await s2.join('B');
    expect(s2.list(b)!.gatherings[0]).toMatchObject({ id, going: 200 });
    expect(await s2.send(b, { action: 'rsvp', id })).toMatchObject({ ok: false, reason: 'full' });

    const s3 = await setup();
    const c = await s3.join('C');
    const ids: string[] = [];
    for (let i = 0; i < 11; i++) ids.push((await post(s3, await s3.join(`H${i}`)))!.id!);
    for (let i = 0; i < 10; i++) expect(await s3.send(c, { action: 'rsvp', id: ids[i] })).toMatchObject({ ok: true });
    expect(await s3.send(c, { action: 'rsvp', id: ids[10] })).toMatchObject({ ok: false, reason: 'full' });
  });
});

describe('blocks', { timeout: 120_000 }, () => {
  it('hidden both ways; a hidden gathering answers RSVP and report exactly like a missing one', async () => {
    const s = await setup();
    const a = await s.join('A');
    const c = await s.join('C');
    const d = await s.join('D');
    const id = (await post(s, a))!.id!;
    expect(s.list(c)!.gatherings).toHaveLength(1);
    await s.w.moderation.block(s.w.ctx, c, { target: a }); // C blocks A
    await s.w.moderation.block(s.w.ctx, a, { target: d }); // A blocks D
    await s.send(c, { action: 'list' });
    await s.send(d, { action: 'list' });
    expect(s.list(c)!.gatherings).toEqual([]);
    expect(s.list(d)!.gatherings).toEqual([]);
    expect(s.g.listFor(s.pid(c))).toEqual([]);
    expect(s.g.nextFor(s.pid(c))).toBeNull();
    expect(s.g.nextFor(s.pid(d))).toBeNull();
    const missing = await s.send(c, { action: 'rsvp', id: 'gat_missing' });
    const hidden = await s.send(c, { action: 'rsvp', id });
    expect(hidden).toEqual({ ...missing });
    expect(hidden).toMatchObject({ ok: false, reason: 'not_found' });
    expect(await s.send(d, { action: 'report', id, reason: 'spam' })).toMatchObject({ ok: false, reason: 'not_found' });
    expect(s.logs.filter((l) => l.code === 'blocked').length).toBe(2);
    expect(s.g.list()[0]!.going).toEqual([]);
    // The poster, offline, keeps their block (read from storage on refresh).
    await s.w.leave(a);
    await s.g.refresh();
    expect(s.g.listFor(s.pid(d))).toEqual([]);
    expect(s.g.listFor(s.pid(c))).toEqual([]);
  });
});

describe('the start note and attendance', { timeout: 120_000 }, () => {
  it('the note goes once, at the start, to online goers not blocked with the poster (all their rooms)', async () => {
    const s = await setup();
    const room2 = await s.w.openRoom('second');
    await s.g.onRoomCreate!(room2.ctx);
    const a = await s.join('A');
    const b = await s.join('B');
    const e = await s.join('E');
    const f = await s.join('F');
    const id = (await post(s, a))!.id!;
    const endsAt = s.g.list()[0]!.endsAt;
    for (const x of [b, e, f]) expect(await s.send(x, { action: 'rsvp', id })).toMatchObject({ ok: true });
    // B also plays in the second room (another tab); E goes offline; F blocks A.
    const bProfile = s.w.ctx.getProfile(b)!;
    const b2 = await room2.join('B', 0, 0, bProfile);
    await s.w.leave(e);
    await s.w.moderation.block(s.w.ctx, f, { target: a });
    await s.g.step();
    expect(s.w.received(b, 'gathering_starting')).toEqual([]);
    s.w.clock.advance(20 * MIN);
    await s.g.step();
    await s.g.step();
    s.w.clock.advance(1000);
    await s.g.step();
    const notes = s.w.received(b, 'gathering_starting') as GatheringStartingPayload[];
    expect(notes).toEqual([{ id, title: 'Piano night', place: 'cafe', endsAt }]);
    expect(room2.received(b2, 'gathering_starting')).toHaveLength(1);
    expect(s.w.received(e, 'gathering_starting')).toEqual([]);
    expect(s.w.received(f, 'gathering_starting')).toEqual([]);
    expect(s.w.received(a, 'gathering_starting')).toEqual([]);
  });

  it('attendance: distinct profiles across rooms (two tabs count once); 1 person → nothing; 2 → gathering_held with place and count only', async () => {
    const clock = new FakeClock();
    const s = await setup({ clock, options: { leadMinutes: 1, durationMinutes: 2 } });
    const room2 = await s.w.openRoom('second');
    await s.g.onRoomCreate!(room2.ctx);
    const a = await s.join('Ash');
    const b = await s.join('Birch');
    const c = await s.join('Cedar');
    const cafe = (await post(s, a, { title: 'Piano night', startsAt: ahead(s.w, 5) }))!.id!;
    const square = (await post(s, c, { title: 'Secret meeting', place: 'town_square', startsAt: ahead(s.w, 5) }))!.id!;
    const a2 = await room2.join('Ash', 0, 0, s.w.ctx.getProfile(a)!);
    // A in both rooms at the café, B elsewhere; C (the poster of the square one) is not there; A visits the square in room 2 only.
    s.w.state.players.get(a)!.location = 'cafe';
    room2.state.players.get(a2)!.location = 'town_square';
    s.w.state.players.get(b)!.location = 'workshop';
    s.w.state.players.get(c)!.location = 'woods';
    clock.advance(5 * MIN);
    await s.g.step();
    room2.state.players.get(a2)!.location = 'cafe';
    clock.advance(5000);
    await s.g.step();
    // Before the end nothing is recorded or shown.
    expect(await s.w.memory.list({ kind: 'gathering_held' })).toEqual([]);
    s.w.state.players.get(b)!.location = 'cafe';
    clock.advance(5000);
    await s.g.step();
    clock.advance(2 * MIN);
    await s.g.step();
    const held = await s.w.memory.list({ kind: 'gathering_held' });
    expect(held).toHaveLength(1);
    expect(held[0]).toMatchObject({ kind: 'gathering_held', actors: [], locationId: 'cafe', data: { count: 2, place: 'cafe' }, significance: 2 });
    expect(JSON.stringify(held)).not.toMatch(/Piano|Secret|Ash|Birch|Cedar/);
    expect(await s.w.persistence.forWorld('default').getKv(`gathering:held:${cafe}`)).toEqual({ count: 2 });
    expect(await s.w.persistence.forWorld('default').getKv(`gathering:held:${square}`)).toBeNull();
    expect(await s.w.persistence.forWorld('default').getKv(`gathering:going:${cafe}`)).toBeNull();
    expect(s.g.list()).toEqual([]);
    // The Gazette line: place and count, never the title or a name.
    const arts = buildArticles(held as WorldEvent[], CLOCK_CFG);
    const art = arts.find((x) => x.templateId === 'gathering_held')!;
    expect(art.body).toBe('2 people gathered at the Café.');
    expect(JSON.stringify(arts)).not.toMatch(/Piano|Ash|Birch/);
  });

  it('a gathering nobody came to records nothing; the server never adds attendees', async () => {
    const clock = new FakeClock();
    const s = await setup({ clock, options: { leadMinutes: 1, durationMinutes: 2 } });
    const a = await s.join('Ash');
    const b = await s.join('Birch');
    const id = (await post(s, a, { startsAt: ahead(s.w, 5) }))!.id!;
    await s.send(b, { action: 'rsvp', id });
    clock.advance(5 * MIN);
    for (let i = 0; i < 30; i++) {
      clock.advance(5000);
      await s.g.step();
    }
    expect(await s.w.memory.list({ kind: 'gathering_held' })).toEqual([]);
    expect(s.g.list()).toEqual([]);
  });
});

describe('removal, reports, homes, restarts', { timeout: 120_000 }, () => {
  it('an admin removal is picked up by the refresh and pushed to every room', async () => {
    const s = await setup();
    const a = await s.join('A');
    const b = await s.join('B');
    const id = (await post(s, a))!.id!;
    expect(await s.w.activities.adminRemoveNote(id)).toBe(true);
    await s.g.step();
    expect(s.list(b)!.gatherings).toHaveLength(1);
    s.w.clock.advance(CONFIG.gatherings.refreshMs);
    await s.g.step();
    expect(s.list(b)!.gatherings).toEqual([]);
    expect(s.list(a)!.gatherings).toEqual([]);
    expect(s.g.list()).toEqual([]);
  });

  it('report: a normal report against the poster with server-built details (stored title); the report bucket applies', async () => {
    const s = await setup();
    const a = await s.join('A');
    const b = await s.join('B');
    const id = (await post(s, a, { title: 'Piano shit night' }))!.id!;
    expect(await s.send(a, { action: 'report', id, reason: 'spam' })).toMatchObject({ ok: false, reason: 'bad_request' });
    expect(await s.send(b, { action: 'report', id, reason: 'inappropriate_content', details: 'ignored' })).toMatchObject({ ok: true });
    const reps = await s.w.persistence.reports.list(10);
    expect(reps).toHaveLength(1);
    const startIso = new Date(ahead(s.w, 20)).toISOString();
    expect(reps[0]).toMatchObject({ reporterProfileId: s.pid(b), targetProfileId: s.pid(a), reason: 'inappropriate_content', details: `Gathering ${id}: "Piano s*** night" at cafe, ${startIso}`, status: 'open' });
    expect(await s.send(b, { action: 'report', id, reason: 'weird' })).toMatchObject({ ok: true });
    expect((await s.w.persistence.reports.list(10))[0]!.reason).toBe('other');
    expect(await s.send(b, { action: 'report', id, reason: 'spam' })).toMatchObject({ ok: true });
    expect(await s.send(b, { action: 'report', id, reason: 'spam' })).toMatchObject({ ok: false, reason: 'rate_limited' });
  });

  it('a home gathering is cancelled (poster told) once the home is off the map; hidden from a viewer the pin is hidden from', async () => {
    const s = await setup();
    const a = await s.join('A');
    const b = await s.join('B');
    const home = s.homes.add(s.pid(a), true);
    const id = (await post(s, a, { place: 'home' }))!.id!;
    expect(s.list(b)!.gatherings[0]!.id).toBe(id);
    home.showOnMap = false;
    await s.g.step();
    expect(s.g.list()).toEqual([]);
    expect(s.list(b)!.gatherings).toEqual([]);
    expect((s.w.received(a, 'notice') as { text: string }[]).some((n) => /cancelled/.test(n.text))).toBe(true);
    expect((await s.w.activities.listNotes('gatherings', 5))[0]!.removedBy).toBe('system');
  });

  it('survives a restart: gatherings and answers come back; a live one does not repeat its start note', async () => {
    const clock = new FakeClock();
    const s = await setup({ clock });
    const a = await s.join('A');
    const b = await s.join('B');
    const id = (await post(s, a))!.id!;
    await s.send(b, { action: 'rsvp', id });
    clock.advance(21 * MIN);
    await s.g.step();
    expect(s.w.received(b, 'gathering_starting')).toHaveLength(1);
    const s2 = await setup({ world: s.w, homes: s.homes });
    expect(s2.g.list()).toEqual([expect.objectContaining({ id, going: [s.pid(b)], title: 'Piano night' })]);
    s.w.clearSent();
    clock.advance(1000);
    await s2.g.step();
    expect(s.w.received(b, 'gathering_starting')).toEqual([]);
  });

  it('nextFor: the soonest upcoming one this viewer may see', async () => {
    const s = await setup();
    const a = await s.join('A');
    const b = await s.join('B');
    await post(s, a, { startsAt: ahead(s.w, 60) });
    await post(s, b, { title: 'Swim', place: 'waterfront', startsAt: ahead(s.w, 30) });
    expect(s.g.nextFor(s.pid(a))).toEqual({ title: 'Swim', place: 'waterfront', startsAt: ahead(s.w, 30) });
  });
});

describe('env', { timeout: 120_000 }, () => {
  it('parses the switches with defaults', () => {
    expect(gatheringsEnvFrom({})).toEqual({ enabled: true, minProfileAgeMinutes: 30, leadMinutes: 15, durationMinutes: 60 });
    expect(gatheringsEnvFrom({ GATHERINGS_ENABLED: 'false', GATHERING_MIN_PROFILE_AGE_MINUTES: '0', GATHERING_LEAD_MINUTES: '1', GATHERING_DURATION_MINUTES: '2' })).toEqual({ enabled: false, minProfileAgeMinutes: 0, leadMinutes: 1, durationMinutes: 2 });
    expect(gatheringsEnvFrom({ GATHERINGS_ENABLED: '0', GATHERING_DURATION_MINUTES: '0', GATHERING_LEAD_MINUTES: 'x' })).toMatchObject({ enabled: false, durationMinutes: 60, leadMinutes: 15 });
  });
});

describe('reports per profile (cycle 10, Brief MQ)', { timeout: 120_000 }, () => {
  const cap = CONFIG.rateLimits.report.capacity;

  it('a reconnect (new session, same profile) does not refill the report bucket; the refusal is a noted strike; others unaffected', async () => {
    const s = await setup();
    const a = await s.join('A');
    const b = await s.join('B');
    const c = await s.join('C');
    const id = (await post(s, a))!.id!;
    const noted = vi.spyOn(s.w.moderation, 'noteRateLimited');
    for (let i = 0; i < cap; i++) expect(await s.send(b, { action: 'report', id, reason: 'spam' })).toMatchObject({ ok: true });
    const profile = s.w.ctx.getProfile(b)!;
    await s.w.leave(b);
    const b2 = await s.w.join('B', 0, 2, profile);
    expect(b2).not.toBe(b);
    expect(s.pid(b2)).toBe(profile.id);
    expect(noted).not.toHaveBeenCalled();
    expect(await s.send(b2, { action: 'report', id, reason: 'spam' })).toMatchObject({ ok: false, reason: 'rate_limited' });
    expect(noted).toHaveBeenCalledTimes(1);
    expect(noted).toHaveBeenCalledWith(s.w.ctx, b2, 'report');
    expect(await s.w.persistence.reports.list(50)).toHaveLength(cap);
    // Another profile has its own bucket.
    expect(await s.send(c, { action: 'report', id, reason: 'spam' })).toMatchObject({ ok: true });
    // The gathering stays.
    expect(s.g.list().map((g) => g.id)).toEqual([id]);
  });

  it('report bursts across 3 reconnects: one bucket for the profile (cap in all, then refused), refilled only by time', async () => {
    const s = await setup();
    const a = await s.join('A');
    let b = await s.join('B');
    const profile = s.w.ctx.getProfile(b)!;
    const id = (await post(s, a))!.id!;
    const noted = vi.spyOn(s.w.moderation, 'noteRateLimited');
    const results: (string | true)[] = [];
    for (let round = 0; round < 4; round++) {
      for (let i = 0; i < cap; i++) {
        const r = (await s.send(b, { action: 'report', id, reason: 'spam' }))!;
        results.push(r.ok ? true : String(r.reason));
      }
      if (round < 3) {
        await s.w.leave(b);
        b = await s.w.join('B', 0, 2, profile);
      }
    }
    expect(results.filter((r) => r === true)).toHaveLength(cap);
    expect(results.slice(cap).every((r) => r === 'rate_limited')).toBe(true);
    expect(noted).toHaveBeenCalledTimes(results.length - cap);
    expect(await s.w.persistence.reports.list(50)).toHaveLength(cap);
    // Time refills it (one token per 1 / refillPerSecond s), whatever the session.
    s.w.clock.advance(Math.ceil(1000 / CONFIG.rateLimits.report.refillPerSecond));
    expect(await s.send(b, { action: 'report', id, reason: 'spam' })).toMatchObject({ ok: true });
    expect(await s.send(b, { action: 'report', id, reason: 'spam' })).toMatchObject({ ok: false, reason: 'rate_limited' });
  });
});
