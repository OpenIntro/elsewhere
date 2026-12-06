/**
 * Fresh rejoin after the server went away (client/src/net/connection.ts): once the health probe
 * sees the server again, the client must actually try to join — not re-arm its backoff timer
 * (which the next probe then cancelled again, forever: clients stayed "reconnecting" after a
 * server restart longer than ~1.5 s, found by the faster headless suites).
 *
 * Cycle 11 (Brief JR, JR-2): a matchmake 429 and a guest-session 429 are "busy" (see the describe blocks below).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MatchMakeError } from '@colyseus/sdk';
import { JOIN_429_BUDGET_MS, joinRetryAfterMs, joinRetryDelayMs } from '@elsewhere/shared';

const health = vi.fn(async () => ({ ok: true }));
const stillStarting = async (): Promise<unknown> => {
  throw new Error('still starting');
};
const guestSession = vi.fn(stillStarting);
vi.mock('../src/net/rest.js', () => ({
  RestError: class RestError extends Error {
    status: number;
    code: string;
    retryAfterMs: number | null;
    constructor(status = 0, code = 'internal', message = '', retryAfterMs: number | null = null) {
      super(message);
      this.status = status;
      this.code = code;
      this.retryAfterMs = retryAfterMs;
    }
  },
  rest: { health: () => health(), guestSession: () => guestSession() },
  setAuthToken: () => undefined,
}));

describe('NetClient fresh rejoin', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    health.mockClear();
    guestSession.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a long backoff joins as soon as the health probe answers, and keeps retrying with backoff', async () => {
    const { NetClient } = await import('../src/net/connection.js');
    const c = new NetClient() as unknown as { rejoinAttempt: number; scheduleRejoin(): void };
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    // Third attempt: base delay 2 s (> 1.5 s), so the 1 s health probe runs alongside the timer.
    c.rejoinAttempt = 2;
    c.scheduleRejoin();
    await vi.advanceTimersByTimeAsync(1_100);
    expect(health).toHaveBeenCalled();
    // The probe answered: the join was attempted right away (guestSession is the first step of a join).
    expect(guestSession).toHaveBeenCalledTimes(1);
    // Each failure schedules the next attempt with the (growing) backoff; attempts keep coming.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(guestSession.mock.calls.length).toBeGreaterThanOrEqual(4);
  });
});

describe('Brief JR: a matchmake 429 is busy, not transient', () => {
  const BUSY = 'rate_limited: too many join attempts from this address; try again in 2 s';
  type Internals = {
    client: unknown;
    rejoinAttempt: number;
    rejoinTimer: unknown;
    scheduleRejoin(): void;
    doConnect(rejoin: boolean): Promise<void>;
    connect(): Promise<void>;
    bind(room: unknown): void;
    configureReconnection(room: unknown): void;
  };
  /** A NetClient whose Colyseus client is a fake: `joinOrCreate` answers from `answers` (an Error = refusal). */
  const fakeNet = async (next: () => Error | null) => {
    const { NetClient } = await import('../src/net/connection.js');
    const c = new NetClient() as unknown as Internals;
    const joins: number[] = [];
    /** Health calls made before each join attempt (the probe shortcut would show here). */
    const healthBefore: number[] = [];
    c.client = {
      joinOrCreate: vi.fn(async () => {
        joins.push(Date.now());
        healthBefore.push(health.mock.calls.length);
        const err = next();
        if (err) throw err;
        return { sessionId: 'S1', leave: async () => undefined };
      }),
    };
    c.bind = () => undefined;
    c.configureReconnection = () => undefined;
    return { c, joins, healthBefore };
  };
  let states: { connection: string; error: string | null }[] = [];
  let unsub: () => void = () => undefined;
  beforeEach(async () => {
    vi.useFakeTimers();
    health.mockClear();
    guestSession.mockReset();
    guestSession.mockImplementation(async () => ({ token: 'tok', profile: { id: 'p1', name: 'Pupil' } }));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { useGameStore } = await import('../src/state/gameStore.js');
    useGameStore.setState({ connection: 'idle', connectionError: null });
    states = [];
    unsub = useGameStore.subscribe((s) => states.push({ connection: s.connection, error: s.connectionError }));
  });
  afterEach(() => {
    unsub();
    guestSession.mockReset();
    guestSession.mockImplementation(stillStarting);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('429 ten times, then a seat: joined, no error shown, waiting "busy" meanwhile, in all < 90 s', async () => {
    let refusals = 0;
    const { c, joins, healthBefore } = await fakeNet(() => (refusals++ < 10 ? new MatchMakeError(BUSY, 429) : null));
    const t0 = Date.now();
    let settled: string | null = null;
    c.connect().then(
      () => (settled = 'joined'),
      () => (settled = 'rejected'),
    );
    await vi.advanceTimersByTimeAsync(JOIN_429_BUDGET_MS);
    expect(settled).toBe('joined');
    expect(joins).toHaveLength(11);
    const total = joins[10]! - t0;
    expect(total).toBeLessThan(JOIN_429_BUDGET_MS);
    // Each wait is the shared helper's: >= the named 2 s, <= 2.5 x that.
    const gaps = joins.slice(1).map((t, i) => t - joins[i]!);
    for (const g of gaps) {
      expect(g).toBeGreaterThanOrEqual(joinRetryDelayMs(0, joinRetryAfterMs(BUSY), 0));
      expect(g).toBeLessThanOrEqual(joinRetryDelayMs(0, joinRetryAfterMs(BUSY), 1));
    }
    // Never more than five quick retries would have allowed: the old loop gave up after ~15 s.
    expect(total).toBeGreaterThan(15_000);
    expect(states.some((s) => s.connection === 'error')).toBe(false);
    expect(states.filter((s) => s.connection === 'connecting' && s.error === 'busy').length).toBeGreaterThanOrEqual(10);
    const { useGameStore } = await import('../src/state/gameStore.js');
    expect(useGameStore.getState().connection).toBe('connected');
    // No health probe while waiting (the one health check after a fresh join is update.ts's build check).
    expect(healthBefore[10]).toBe(0);
  });

  it('the old 429 text (no MatchMakeError code) is busy too', async () => {
    let refusals = 0;
    const { c, joins } = await fakeNet(() => (refusals++ < 7 ? new Error('rate_limited: too many join attempts from this address; try again shortly') : null));
    let settled: string | null = null;
    c.connect().then(
      () => (settled = 'joined'),
      () => (settled = 'rejected'),
    );
    await vi.advanceTimersByTimeAsync(JOIN_429_BUDGET_MS);
    expect(settled).toBe('joined');
    expect(joins).toHaveLength(8);
    expect(states.some((s) => s.connection === 'error')).toBe(false);
  });

  it('429 forever: the error (with "Try again") only after >= 90 s', async () => {
    const { c, joins } = await fakeNet(() => new MatchMakeError(BUSY, 429));
    const t0 = Date.now();
    let rejectedAt: number | null = null;
    c.connect().catch(() => (rejectedAt = Date.now()));
    await vi.advanceTimersByTimeAsync(JOIN_429_BUDGET_MS - 1);
    expect(rejectedAt).toBeNull();
    expect(states.some((s) => s.connection === 'error')).toBe(false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(rejectedAt).not.toBeNull();
    expect(rejectedAt! - t0).toBeGreaterThanOrEqual(JOIN_429_BUDGET_MS);
    // JR-2: the error comes at the first refusal past the budget (one wait of at most 2 s x 2.5), no quick retries.
    expect(rejectedAt! - t0).toBeLessThanOrEqual(JOIN_429_BUDGET_MS + joinRetryDelayMs(0, 2000, 1));
    const { useGameStore } = await import('../src/state/gameStore.js');
    expect(useGameStore.getState().connection).toBe('error');
    expect(useGameStore.getState().connectionError).toBe(BUSY);
    const n = joins.length;
    // It stopped: no further attempt until the player presses "Try again".
    await vi.advanceTimersByTimeAsync(120_000);
    expect(joins).toHaveLength(n);
  });

  it('a network error on a first join keeps the five quick retries (no 90 s budget)', async () => {
    const { c, joins } = await fakeNet(() => new Error('Failed to fetch'));
    const t0 = Date.now();
    let rejectedAt: number | null = null;
    c.connect().catch(() => (rejectedAt = Date.now()));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(joins).toHaveLength(6);
    expect(joins.slice(1).map((t, i) => t - joins[i]!)).toEqual([400, 1000, 2000, 4000, 8000]);
    expect(rejectedAt! - t0).toBe(15_400);
  });

  it('a 429 on a rejoin waits joinRetryDelayMs and skips the health-probe shortcut', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    let refusals = 0;
    const { c, joins } = await fakeNet(() => (refusals++ < 6 ? new MatchMakeError(BUSY, 429) : null));
    c.rejoinAttempt = 2; // a long REJOIN_BACKOFF step (2 s) would start the 1 s health probe
    c.scheduleRejoin(); // the drop itself: today's schedule (2 s x 1.0) and its probe
    await vi.advanceTimersByTimeAsync(1_100);
    // The probe answered and the join was tried at once (the first one is not a 429 retry yet).
    expect(joins).toHaveLength(1);
    health.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(joins).toHaveLength(7);
    const gaps = joins.slice(1).map((t, i) => t - joins[i]!);
    expect(gaps).toEqual(Array(6).fill(joinRetryDelayMs(0, 2000, 0.5)));
    expect(health).not.toHaveBeenCalled();
    expect(states.some((s) => s.connection === 'reconnecting' && s.error === 'busy')).toBe(true);
    expect(states.some((s) => s.connection === 'error')).toBe(false);
    const { useGameStore } = await import('../src/state/gameStore.js');
    expect(useGameStore.getState().connection).toBe('connected');
  });
});

describe('JR-2: a 429 on the guest-session POST is busy', () => {
  const TEXT = 'too many new guests from this address; try again in 5 s';
  type Internals = {
    client: unknown;
    rejoinAttempt: number;
    scheduleRejoin(): void;
    connect(): Promise<void>;
    bind(room: unknown): void;
    configureReconnection(room: unknown): void;
  };
  let states: { connection: string; error: string | null }[] = [];
  let unsub: () => void = () => undefined;
  /** Session POSTs (times) and the health calls made before each. */
  let posts: number[] = [];
  let healthBefore: number[] = [];
  const setup = async (answer: (i: number) => Error | null) => {
    const { NetClient } = await import('../src/net/connection.js');
    const c = new NetClient() as unknown as Internals;
    const joins: number[] = [];
    c.client = { joinOrCreate: vi.fn(async () => (joins.push(Date.now()), { sessionId: 'S2', leave: async () => undefined })) };
    c.bind = () => undefined;
    c.configureReconnection = () => undefined;
    let i = 0;
    guestSession.mockImplementation(async () => {
      posts.push(Date.now());
      healthBefore.push(health.mock.calls.length);
      const err = answer(i++);
      if (err) throw err;
      return { token: 'tok', profile: { id: 'p2', name: 'New pupil' } };
    });
    return { c, joins };
  };
  beforeEach(async () => {
    vi.useFakeTimers();
    health.mockClear();
    guestSession.mockReset();
    posts = [];
    healthBefore = [];
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { useGameStore } = await import('../src/state/gameStore.js');
    useGameStore.setState({ connection: 'idle', connectionError: null });
    states = [];
    unsub = useGameStore.subscribe((st) => states.push({ connection: st.connection, error: st.connectionError }));
  });
  afterEach(() => {
    unsub();
    guestSession.mockReset();
    guestSession.mockImplementation(stillStarting);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  const busy429 = async () => {
    const { RestError } = await import('../src/net/rest.js');
    return new RestError(429, 'rate_limited', TEXT, 5000);
  };

  it('429 twenty times, then a session: joined, no error shown, each wait >= the named 5 s, in all < the budget', async () => {
    const { GUEST_429_BUDGET_MS } = await import('../src/net/connection.js');
    vi.spyOn(Math, 'random').mockReturnValue(0.3); // each wait 5 s x 1.45: twenty of them 145 s, inside the budget
    const err = await busy429();
    const { c, joins } = await setup((i) => (i < 20 ? err : null));
    const t0 = Date.now();
    let settled: string | null = null;
    c.connect().then(
      () => (settled = 'joined'),
      () => (settled = 'rejected'),
    );
    await vi.advanceTimersByTimeAsync(GUEST_429_BUDGET_MS);
    expect(settled).toBe('joined');
    expect(posts).toHaveLength(21);
    expect(joins).toHaveLength(1);
    const gaps = posts.slice(1).map((t, i) => t - posts[i]!);
    expect(gaps).toEqual(Array(20).fill(joinRetryDelayMs(0, 5000, 0.3)));
    for (const g of gaps) expect(g).toBeGreaterThanOrEqual(5000);
    expect(joins[0]! - t0).toBeLessThan(GUEST_429_BUDGET_MS);
    expect(joins[0]! - t0).toBeGreaterThan(20 * 5000 - 1);
    expect(states.some((st) => st.connection === 'error')).toBe(false);
    expect(states.filter((st) => st.connection === 'connecting' && st.error === 'busy').length).toBeGreaterThanOrEqual(20);
    expect(healthBefore[20]).toBe(0);
  });

  it('429 forever: the error (with "Try again") only after the budget, then no further attempt', async () => {
    const { GUEST_429_BUDGET_MS } = await import('../src/net/connection.js');
    expect(GUEST_429_BUDGET_MS).toBe(180_000);
    vi.spyOn(Math, 'random').mockReturnValue(1); // the longest wait (12.5 s): the error at most one wait past the budget
    const err = await busy429();
    const { c } = await setup(() => err);
    const t0 = Date.now();
    let rejectedAt: number | null = null;
    c.connect().catch(() => (rejectedAt = Date.now()));
    await vi.advanceTimersByTimeAsync(GUEST_429_BUDGET_MS - 1);
    expect(rejectedAt).toBeNull();
    expect(states.some((st) => st.connection === 'error')).toBe(false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(rejectedAt! - t0).toBeGreaterThanOrEqual(GUEST_429_BUDGET_MS);
    // At the first refusal past the budget, with no quick retries after it: 15 waits of 12.5 s, the 16th POST.
    expect(rejectedAt! - t0).toBe(16 * 12_500 - 12_500);
    expect(posts).toHaveLength(16);
    const { useGameStore } = await import('../src/state/gameStore.js');
    expect(useGameStore.getState().connection).toBe('error');
    expect(useGameStore.getState().connectionError).toBe(TEXT);
    const n = posts.length;
    await vi.advanceTimersByTimeAsync(300_000);
    expect(posts).toHaveLength(n);
  });

  it('a non-429 failure of the guest-session POST keeps the five quick retries exactly', async () => {
    const { RestError } = await import('../src/net/rest.js');
    const { c } = await setup(() => new RestError(503, 'internal', 'Service Unavailable', 2000));
    const t0 = Date.now();
    let rejectedAt: number | null = null;
    c.connect().catch(() => (rejectedAt = Date.now()));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(posts.slice(1).map((t, i) => t - posts[i]!)).toEqual([400, 1000, 2000, 4000, 8000]);
    expect(rejectedAt! - t0).toBe(15_400);
    expect(states.some((st) => st.error === 'busy')).toBe(false);
  });

  it('a guest-session 429 on a rejoin waits joinRetryDelayMs (named 5 s) and skips the health-probe shortcut', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const err = await busy429();
    const { c, joins } = await setup((i) => (i < 5 ? err : null));
    c.rejoinAttempt = 2; // today's step (2 s) starts the 1 s health probe for the drop itself
    c.scheduleRejoin();
    await vi.advanceTimersByTimeAsync(1_100);
    expect(posts).toHaveLength(1);
    health.mockClear();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(posts).toHaveLength(6);
    expect(posts.slice(1).map((t, i) => t - posts[i]!)).toEqual(Array(5).fill(joinRetryDelayMs(0, 5000, 0.5)));
    expect(joins).toHaveLength(1);
    // No health probe between the busy retries (a health call after the join is update.ts's build check).
    expect(healthBefore.slice(1)).toEqual(Array(5).fill(0));
    expect(states.some((st) => st.connection === 'reconnecting' && st.error === 'busy')).toBe(true);
  });
});
