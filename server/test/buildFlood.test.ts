/**
 * Cycle 12 (Brief BM): build floods reach the automatic mute.
 *
 * `rate_limited` refusals of build_place / build_remove / build_clear / build_edit_text count one moderation
 * strike per BUILD_REFUSALS_PER_STRIKE (4) within CONFIG.moderation.abuseWindowMs; 8 strikes (32 refusals)
 * end in the one automatic chat mute every other flood ends in. Real createModeration on in-memory
 * persistence, a fake clock (it never advances unless a test says so: the build bucket never refills).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { C2S, CONFIG, type BuildResultPayload } from '@elsewhere/shared';
import { newGuestProfile } from '../src/auth/index.js';
import { BUILD_REFUSALS_PER_STRIKE, MAX_TRACKED_PROFILES, createRefusalCounter } from '../src/building/refusalStrikes.js';
import { makeWorld, type World } from './helpers.js';

const STAND = { x: -15, z: 26 };
/** The default build bucket: capacity 8 (refill never happens on the frozen clock). */
const CAP = CONFIG.rateLimits.build.capacity;
const WINDOW = CONFIG.moderation.abuseWindowMs;

type BuildAction = 'place' | 'remove' | 'clear' | 'editText';
const C2S_NAME: Record<BuildAction, string> = { place: C2S.buildPlace, remove: C2S.buildRemove, clear: C2S.buildClear, editText: C2S.buildEditText };

let req = 0;
/** One call of a build handler with a junk payload (never valid: only the bucket decides what happens first). */
async function send(w: World, sid: string, action: BuildAction, raw?: unknown): Promise<BuildResultPayload | undefined> {
  const reqId = ++req;
  const m = (raw ?? { reqId, id: 'nope', kind: 'no_such_kind', x: 'x' }) as never;
  const before = w.received(sid, 'build_result').length;
  await w.building![action](w.ctx, sid, m);
  const all = w.received(sid, 'build_result') as BuildResultPayload[];
  return all.length > before ? all[all.length - 1] : undefined;
}
/** Empty the profile's build bucket (CAP calls, each refused for its junk, none rate_limited). */
async function drain(w: World, sid: string, action: BuildAction = 'place'): Promise<void> {
  for (let i = 0; i < CAP; i++) expect((await send(w, sid, action))?.reason).not.toBe('rate_limited');
}
/** `n` calls past the empty bucket: every one must be refused `rate_limited`. */
async function refuse(w: World, sid: string, n: number, action: BuildAction = 'place'): Promise<void> {
  for (let i = 0; i < n; i++) expect(await send(w, sid, action)).toMatchObject({ ok: false, reason: 'rate_limited' });
}
const pid = (w: World, sid: string) => w.ctx.getProfile(sid)!.id;
const mutesOf = async (w: World, profileId: string) =>
  (await w.persistence.sanctions.active(w.clock.t, profileId)).filter((s) => s.kind === 'chat_mute');
const mutedNotices = (w: World, sid: string) => w.received(sid, 'notice').filter((n) => (n as { code?: string }).code === 'chat_muted');
/** Let the (async) sanction write and its notice land. */
const settle = () => new Promise((r) => setTimeout(r, 50));

/**
 * One world (default build limits) shared by the tests: each test joins a brand-new guest profile, and the
 * bucket, the refusal count and the moderation strikes are all per profile, so tests cannot see each other.
 * (A world per test spent ~1.2 s in setup alone and timed out under a loaded full `npm test`.)
 */
let shared: World | null = null;
async function world(): Promise<World> {
  shared ??= await makeWorld({ building: { range: 400 }, keepNature: true });
  return shared;
}
afterEach(() => {
  vi.restoreAllMocks();
});
beforeAll(async () => {
  await world(); // set up once, outside any test's time budget
}, 35_000); // Cycle 13 VT: 3.33 s CPU alone (median of 3, one worker); 10 x that, rounded up to 5 s (min 15 s)
afterAll(async () => {
  await shared?.close();
  shared = null;
});

describe('refusalStrikes (pure)', () => {
  it('true on every perStrike-th refusal in the window; older refusals drop out; 0 never counts', () => {
    let t = 1_000;
    const c = createRefusalCounter({ perStrike: 4, windowMs: 60_000, now: () => t });
    const hits = Array.from({ length: 12 }, () => c.note('a'));
    expect(hits.map((h, i) => (h ? i + 1 : 0)).filter(Boolean)).toEqual([4, 8, 12]);
    expect(c.size()).toBe(0); // a strike uses up its refusals: the entry is pruned
    // 3 refusals, a minute passes, 1 more: no strike (the 3 aged out).
    for (let i = 0; i < 3; i++) expect(c.note('a')).toBe(false);
    t += 60_000;
    expect(c.note('a')).toBe(false);
    for (let i = 0; i < 2; i++) expect(c.note('a')).toBe(false);
    expect(c.note('a')).toBe(true);
    // Profiles are counted apart.
    for (let i = 0; i < 3; i++) c.note('b');
    expect(c.note('c')).toBe(false);
    expect(c.note('b')).toBe(true);
    // perStrike 0 = never.
    const off = createRefusalCounter({ perStrike: 0, windowMs: 60_000, now: () => t });
    for (let i = 0; i < 100; i++) expect(off.note('a')).toBe(false);
    expect(off.size()).toBe(0);
  });

  it('entries whose refusals all aged out are pruned; the map is bounded (oldest profile dropped)', () => {
    let t = 0;
    const c = createRefusalCounter({ perStrike: 4, windowMs: 60_000, now: () => t });
    for (let i = 0; i < 10; i++) c.note(`p${i}`);
    expect(c.size()).toBe(10);
    t += 60_000;
    c.note('fresh');
    expect(c.size()).toBe(1);
    expect(BUILD_REFUSALS_PER_STRIKE).toBe(4);
    expect(MAX_TRACKED_PROFILES).toBe(5_000);
    const small = createRefusalCounter({ perStrike: 4, windowMs: 60_000, now: () => t, maxProfiles: 3 });
    for (const p of ['a', 'b', 'c']) small.note(p);
    small.note('d'); // past the bound: 'a' (the oldest) goes
    expect(small.size()).toBe(3);
    for (let i = 0; i < 2; i++) small.note('a');
    // 'a' starts again from nothing: two notes so far, the strike comes on its 4th new one, not its 3rd.
    expect(small.note('a')).toBe(false);
    expect(small.note('a')).toBe(true);
    const big = createRefusalCounter({ perStrike: 4, windowMs: 60_000, now: () => t });
    for (let i = 0; i < MAX_TRACKED_PROFILES + 50; i++) big.note(`q${i}`);
    expect(big.size()).toBe(MAX_TRACKED_PROFILES);
  });
});

describe('build floods and the automatic mute (constraint 1)', () => {
  it('31 rate_limited refusals in 60 s = 7 strikes, no mute; the 32nd = the 8th strike = one auto: mute and one notice', async () => {
    const w = await world();
    const a = await w.join('Flood', STAND.x, STAND.z);
    const noted = vi.spyOn(w.moderation, 'noteRateLimited');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await drain(w, a);
    expect(noted).not.toHaveBeenCalled();
    await refuse(w, a, 31);
    expect(noted).toHaveBeenCalledTimes(7);
    expect(noted).toHaveBeenLastCalledWith(w.ctx, a, 'build_place');
    await settle();
    expect(w.moderation.chatMutedFor(pid(w, a))).toBe(0);
    expect(await mutesOf(w, pid(w, a))).toEqual([]);
    expect(mutedNotices(w, a)).toEqual([]);
    await refuse(w, a, 1);
    expect(noted).toHaveBeenCalledTimes(8);
    await settle();
    expect(w.moderation.chatMutedFor(pid(w, a))).toBeGreaterThan(0);
    const mutes = await mutesOf(w, pid(w, a));
    expect(mutes).toHaveLength(1);
    expect(mutes[0]).toMatchObject({ kind: 'chat_mute', createdBy: 'system' });
    expect(mutes[0]!.reason.startsWith('auto:')).toBe(true);
    expect(mutes[0]!.reason).toContain('build_place');
    expect(mutedNotices(w, a)).toHaveLength(1);
    // The stderr line on each strike, with no id in it.
    const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('build refusals reached a strike'));
    expect(lines).toHaveLength(8);
    for (const l of lines) {
      expect(l).toBe('[building] build refusals reached a strike (build_place)');
      expect(l).not.toContain(pid(w, a));
      expect(l).not.toContain(a);
    }
  });

  for (const action of ['remove', 'clear', 'editText'] as const) {
    it(`${C2S_NAME[action]}: 32 refusals = 8 strikes = one mute, the action named`, async () => {
      const w = await world();
      const a = await w.join('Flood', STAND.x, STAND.z);
      const noted = vi.spyOn(w.moderation, 'noteRateLimited');
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      await drain(w, a, action);
      await refuse(w, a, 32, action);
      expect(noted).toHaveBeenCalledTimes(8);
      for (const c of noted.mock.calls) expect(c[2]).toBe(C2S_NAME[action]);
      await settle();
      const mutes = await mutesOf(w, pid(w, a));
      expect(mutes).toHaveLength(1);
      expect(mutes[0]!.reason).toBe(`auto: repeated rate-limit abuse (${C2S_NAME[action]})`);
      expect(mutedNotices(w, a)).toHaveLength(1);
    });
  }

  it('the four messages share one count (one bucket, one profile): mixed refusals add up', async () => {
    const w = await world();
    const a = await w.join('Flood', STAND.x, STAND.z);
    const noted = vi.spyOn(w.moderation, 'noteRateLimited');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await drain(w, a);
    const order: BuildAction[] = ['place', 'remove', 'clear', 'editText'];
    for (let i = 0; i < 32; i++) await refuse(w, a, 1, order[i % 4]);
    expect(noted).toHaveBeenCalledTimes(8);
    await settle();
    expect(await mutesOf(w, pid(w, a))).toHaveLength(1);
  });
});

describe('the window and the shared strike count (constraint 2)', () => {
  it('refusals older than 60 s drop out', async () => {
    const w = await world();
    const a = await w.join('Slow', STAND.x, STAND.z);
    const noted = vi.spyOn(w.moderation, 'noteRateLimited');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await drain(w, a);
    await refuse(w, a, 3);
    // A minute later: the 3 have aged out; the bucket is drained again (it refilled meanwhile).
    w.clock.advance(WINDOW);
    await drain(w, a);
    await refuse(w, a, 3);
    expect(noted).not.toHaveBeenCalled();
    await refuse(w, a, 1);
    expect(noted).toHaveBeenCalledTimes(1);
    // 7 strikes, then a minute's pause: the moderation window forgets them too; 7 more = no mute.
    await refuse(w, a, 6 * BUILD_REFUSALS_PER_STRIKE);
    expect(noted).toHaveBeenCalledTimes(7);
    w.clock.advance(WINDOW);
    await drain(w, a);
    await refuse(w, a, 7 * BUILD_REFUSALS_PER_STRIKE);
    expect(noted).toHaveBeenCalledTimes(14);
    await settle();
    expect(await mutesOf(w, pid(w, a))).toEqual([]);
  });

  it('strikes from chat and from building add up per profile (the moderation service keeps one count)', async () => {
    const w = await world();
    const a = await w.join('Mixed', STAND.x, STAND.z);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Chat: its bucket (capacity 5) then 4 refused lines = 4 strikes.
    const chatCap = CONFIG.rateLimits.chat.capacity;
    for (let i = 0; i < chatCap + 4; i++) w.chat.handleChat(w.ctx, a, { channel: 'global', text: `line ${i}` });
    expect(w.received(a, 'rate_limited')).toHaveLength(4);
    await drain(w, a);
    await refuse(w, a, 3 * BUILD_REFUSALS_PER_STRIKE); // 3 more strikes = 7 in all
    await settle();
    expect(await mutesOf(w, pid(w, a))).toEqual([]);
    await refuse(w, a, BUILD_REFUSALS_PER_STRIKE); // the 8th
    await settle();
    const mutes = await mutesOf(w, pid(w, a));
    expect(mutes).toHaveLength(1);
    expect(mutes[0]!.reason).toBe('auto: repeated rate-limit abuse (build_place)');
    expect(mutedNotices(w, a)).toHaveLength(1);
  });
});

describe('one burst, one mute (constraint 3)', () => {
  it('400 refusals in one burst = exactly one sanction and one notice', async () => {
    const w = await world();
    const a = await w.join('Burst', STAND.x, STAND.z);
    const noted = vi.spyOn(w.moderation, 'noteRateLimited');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await drain(w, a);
    await refuse(w, a, 400);
    expect(noted).toHaveBeenCalledTimes(100);
    await settle();
    expect(await mutesOf(w, pid(w, a))).toHaveLength(1);
    expect(mutedNotices(w, a)).toHaveLength(1);
  });

  it('a burst split over two sessions (two rooms) of one profile: one count, one sanction', async () => {
    const w = await world();
    const w2 = await w.openRoom('second');
    const profile = newGuestProfile('Twin');
    const a = await w.join('Twin', STAND.x, STAND.z, profile);
    const b = await w2.join('Twin', STAND.x, STAND.z, profile);
    const noted = vi.spyOn(w.moderation, 'noteRateLimited');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // One bucket per profile: draining it from one session empties it for both.
    await drain(w, a);
    // Alternate: 16 refusals each = 32 = 8 strikes from the two sessions together.
    for (let i = 0; i < 16; i++) {
      await refuse(w, a, 1);
      expect(await send(w2, b, 'place')).toMatchObject({ ok: false, reason: 'rate_limited' });
    }
    expect(noted).toHaveBeenCalledTimes(8);
    // Then a long burst from both.
    for (let i = 0; i < 200; i++) {
      await refuse(w, a, 1);
      await send(w2, b, 'place');
    }
    await settle();
    expect(await mutesOf(w, profile.id)).toHaveLength(1);
    expect(mutedNotices(w, a).length + mutedNotices(w2, b).length).toBe(1);
  });
});

describe('what never counts (constraints 4 and 5)', () => {
  // Their own worlds (a bucket that never empties; the constant injected as 0), set up in hooks so each test's
  // time budget covers only its own work (a world's setup ran past 5 s in a full `npm test` at load ~14).
  let roomy: World;
  let off: World;
  beforeAll(async () => {
    roomy = await makeWorld({ building: { range: 400, rate: { capacity: 10_000, refillPerSecond: 10_000 } }, keepNature: true });
    vi.resetModules();
    vi.doMock('../src/building/refusalStrikes.js', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../src/building/refusalStrikes.js')>()),
      BUILD_REFUSALS_PER_STRIKE: 0,
    }));
    try {
      const fresh = await import('./helpers.js');
      off = await fresh.makeWorld({ building: { range: 400 }, keepNature: true });
    } finally {
      vi.doUnmock('../src/building/refusalStrikes.js');
      vi.resetModules();
    }
  }, 45_000); // Cycle 13 VT: 4.02 s CPU alone (median of 3, one worker); 10 x that, rounded up to 5 s (min 15 s)
  afterAll(async () => {
    await roomy?.close();
    await off?.close();
  });

  it('a non-rate_limited refusal never counts (not_found, banned, malformed), however many', async () => {
    const w = roomy;
    const a = await w.join('Many', STAND.x, STAND.z);
    const noted = vi.spyOn(w.moderation, 'noteRateLimited');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const action of ['place', 'remove', 'clear', 'editText'] as const) {
      for (let i = 0; i < 50; i++) {
        const r = await send(w, a, action);
        expect(r?.ok).toBe(false);
        expect(r?.reason).not.toBe('rate_limited');
      }
    }
    // Build-banned: every message refused `banned` (or earlier), never counted.
    await w.moderation.sanction({ profileId: pid(w, a), kind: 'build_ban', minutes: 60, reason: 'test', createdBy: 'test' });
    const banned = { reqId: 1, kind: 'wall', variant: 'x', x: STAND.x, z: STAND.z - 3, rot: 0, level: 0 };
    for (let i = 0; i < 50; i++) {
      const r = await send(w, a, 'place', banned);
      expect(r?.ok).toBe(false);
      expect(r?.reason).not.toBe('rate_limited');
    }
    expect(noted).not.toHaveBeenCalled();
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('reached a strike'))).toEqual([]);
  });

  it('order of checks unchanged: a junk payload takes a token before it is validated, and past the bucket it counts', async () => {
    const w = await world();
    const a = await w.join('Junk', STAND.x, STAND.z);
    const noted = vi.spyOn(w.moderation, 'noteRateLimited');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const raw of [{}, null, 'x', 42, [], { reqId: 'x' }, { id: 7 }, { kind: {} }]) {
      // Within the bucket: refused for what it is (not rate_limited), and a token is gone.
      expect((await send(w, a, 'place', raw ?? {}))?.reason).not.toBe('rate_limited');
    }
    // Bucket empty (CAP = 8 junk calls): junk is now refused rate_limited before any validation, and counted.
    expect(CAP).toBe(8);
    for (let i = 0; i < 32; i++) expect(await send(w, a, (['place', 'remove', 'clear', 'editText'] as const)[i % 4], {})).toMatchObject({ reqId: 0, ok: false, reason: 'rate_limited' });
    expect(noted).toHaveBeenCalledTimes(8);
    await settle();
    expect(await mutesOf(w, pid(w, a))).toHaveLength(1);
  });

  it('BUILD_REFUSALS_PER_STRIKE = 0 (injected): building never calls noteRateLimited', async () => {
    const w = off;
    const a = await w.join('Off', STAND.x, STAND.z);
    const noted = vi.spyOn(w.moderation, 'noteRateLimited');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await drain(w, a);
    for (const action of ['place', 'remove', 'clear', 'editText'] as const) await refuse(w, a, 100, action);
    expect(noted).not.toHaveBeenCalled();
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('reached a strike'))).toEqual([]);
    await settle();
    expect(await mutesOf(w, pid(w, a))).toEqual([]);
  });
});
