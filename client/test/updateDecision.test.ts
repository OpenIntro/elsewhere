/**
 * Brief VR — "Elsewhere was updated" (client/src/net/update.ts, client/src/net/connection.ts):
 *  - the pill rule `updateDecision`, row by row, and dismissal per server build;
 *  - the error classification used by `doConnect`'s catch (protocol_mismatch → outdated; forbidden on a rejoin →
 *    stop; a network error → the usual backoff), and what the catch then does: after a protocol_mismatch no
 *    further join attempt (first connect or rejoin), a refusal on a rejoin stops, a transient failure keeps the
 *    REJOIN_BACKOFF schedule;
 *  - one health check per fresh join; the first join only records the server's build.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const health = vi.fn(async (): Promise<{ ok: true; buildId?: string }> => ({ ok: true, buildId: 'abc123def456' }));
const guestSession = vi.fn(async (): Promise<unknown> => {
  throw new Error('still starting');
});
vi.mock('../src/net/rest.js', () => ({
  RestError: class RestError extends Error {
    status = 0;
  },
  rest: { health: () => health(), guestSession: () => guestSession() },
  setAuthToken: () => undefined,
}));

// This page's build (vite defines __BUILD_ID__; nothing does under vitest, which gives 'dev').
vi.stubGlobal('__BUILD_ID__', 'abc123def456');

const { CLIENT_BUILD, classifyConnectError, noteFreshJoin, updateDecision, useUpdateStore, validBuildId } = await import('../src/net/update.js');
const { NetClient } = await import('../src/net/connection.js');
const { useGameStore } = await import('../src/state/gameStore.js');

const base = { clientBuild: 'abc123def456', serverBuild: 'fff000111222', firstJoin: false, dismissedFor: null };

describe('updateDecision (the pill rule)', () => {
  it('shows after a later join when the server serves another valid build', () => {
    expect(updateDecision(base)).toBe(true);
    expect(updateDecision({ ...base, serverBuild: 'other' })).toBe(true);
  });
  it('never on the first join', () => {
    expect(updateDecision({ ...base, firstJoin: true })).toBe(false);
  });
  it("never when either id is 'dev'", () => {
    expect(updateDecision({ ...base, clientBuild: 'dev' })).toBe(false);
    expect(updateDecision({ ...base, serverBuild: 'dev' })).toBe(false);
  });
  it('never for an invalid or missing server id', () => {
    for (const serverBuild of [null, '', '../x', 'has space', 'x'.repeat(41)]) expect(updateDecision({ ...base, serverBuild })).toBe(false);
  });
  it('never when both builds are the same', () => {
    expect(updateDecision({ ...base, serverBuild: base.clientBuild })).toBe(false);
  });
  it('dismissal is per server build: hidden for that id, shown again for a later different one', () => {
    expect(updateDecision({ ...base, dismissedFor: 'fff000111222' })).toBe(false);
    expect(updateDecision({ ...base, dismissedFor: 'fff000111222', serverBuild: 'aaa999' })).toBe(true);
  });
  it('waits while building or typing', () => {
    expect(updateDecision({ ...base, busy: true })).toBe(false);
    expect(updateDecision({ ...base, busy: false })).toBe(true);
  });
  it('the build id rule matches the server one', () => {
    expect(validBuildId('a1b2c3d4e5f6')).toBe(true);
    expect(validBuildId('v1.2_rc-3')).toBe(true);
    for (const bad of [undefined, null, 7, '', 'a b', '../', 'x'.repeat(41)]) expect(validBuildId(bad)).toBe(false);
  });
  it('the compiled-in build is read from __BUILD_ID__', () => {
    expect(CLIENT_BUILD).toBe('abc123def456');
  });
});

describe('classifyConnectError', () => {
  it('protocol_mismatch → outdated (whatever the transient flag)', () => {
    expect(classifyConnectError('protocol_mismatch: server 1, client 999', false)).toBe('outdated');
    expect(classifyConnectError('PROTOCOL_MISMATCH', true)).toBe('outdated');
  });
  it('other refusals → stop', () => {
    for (const m of ['forbidden', 'unauthorized', 'banned']) expect(classifyConnectError(m, false)).toBe('stop');
  });
  it('network errors → backoff', () => {
    expect(classifyConnectError('Failed to fetch', true)).toBe('backoff');
    expect(classifyConnectError('HTTP 503', true)).toBe('backoff');
  });
});

describe('one health check per fresh join', () => {
  beforeEach(() => {
    useUpdateStore.setState({ serverBuild: null, pill: false, dismissedFor: null, outdated: false, joins: 0, checks: 0 });
    health.mockClear();
  });
  it('first join records only; a later join with another build wants the pill; ✕ hides it for that build', async () => {
    health.mockResolvedValueOnce({ ok: true, buildId: 'fff000111222' });
    await noteFreshJoin();
    expect(useUpdateStore.getState()).toMatchObject({ serverBuild: 'fff000111222', pill: false, checks: 1 });
    health.mockResolvedValueOnce({ ok: true, buildId: 'fff000111222' });
    await noteFreshJoin();
    expect(useUpdateStore.getState()).toMatchObject({ pill: true, checks: 2 });
    useUpdateStore.getState().dismiss();
    expect(useUpdateStore.getState()).toMatchObject({ pill: false, dismissedFor: 'fff000111222' });
    health.mockResolvedValueOnce({ ok: true, buildId: 'fff000111222' });
    await noteFreshJoin();
    expect(useUpdateStore.getState().pill).toBe(false);
    health.mockResolvedValueOnce({ ok: true, buildId: 'bbb333' });
    await noteFreshJoin();
    expect(useUpdateStore.getState().pill).toBe(true);
    expect(health).toHaveBeenCalledTimes(4);
  });
  it("a fresh join (new session id) checks once; a 'resumed' reconnect (same session id) never does", async () => {
    health.mockResolvedValue({ ok: true, buildId: 'fff000111222' });
    useGameStore.setState({ sessionId: 's1', connection: 'connected' });
    await vi.waitFor(() => expect(useUpdateStore.getState().checks).toBe(1));
    expect(useUpdateStore.getState().pill).toBe(false); // the first join only records
    // Automatic reconnection into the same session: dropped → connected, the session id kept.
    useGameStore.setState({ connection: 'reconnecting' });
    useGameStore.setState({ connection: 'connected' });
    await new Promise((r) => setTimeout(r, 20));
    expect(health).toHaveBeenCalledTimes(1);
    expect(useUpdateStore.getState()).toMatchObject({ joins: 1, pill: false });
    // A fresh rejoin after a restart: a new session id.
    useGameStore.setState({ sessionId: 's2' });
    await vi.waitFor(() => expect(useUpdateStore.getState().checks).toBe(2));
    expect(health).toHaveBeenCalledTimes(2);
    expect(useUpdateStore.getState().pill).toBe(true);
    useGameStore.setState({ sessionId: null });
  });
  it('the same build, a dev server or no buildId field: no pill', async () => {
    await noteFreshJoin();
    for (const buildId of ['abc123def456', 'dev', undefined]) {
      health.mockResolvedValueOnce({ ok: true, ...(buildId ? { buildId } : {}) });
      await noteFreshJoin();
      expect(useUpdateStore.getState().pill).toBe(false);
    }
  });
});

describe('doConnect catch', () => {
  type Internals = { rejoinAttempt: number; rejoinTimer: unknown; scheduleRejoin(): void; doConnect(r: boolean): Promise<void> };
  beforeEach(() => {
    vi.useFakeTimers();
    guestSession.mockReset();
    health.mockReset();
    health.mockResolvedValue({ ok: true });
    useUpdateStore.setState({ outdated: false });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('protocol_mismatch on a rejoin: outdated, connection error, no further attempt', async () => {
    guestSession.mockRejectedValue(new Error('protocol_mismatch: server 1, client 999'));
    const c = new NetClient() as unknown as Internals;
    c.rejoinAttempt = 2;
    c.scheduleRejoin();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(guestSession).toHaveBeenCalledTimes(1);
    expect(useUpdateStore.getState().outdated).toBe(true);
    expect(useGameStore.getState().connection).toBe('error');
    expect(c.rejoinTimer).toBeNull();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(guestSession).toHaveBeenCalledTimes(1);
  });

  it('protocol_mismatch on the first connect: outdated, rejected, no retry', async () => {
    guestSession.mockRejectedValue(new Error('protocol_mismatch: server 1, client 999'));
    const c = new NetClient() as unknown as Internals;
    await expect(c.doConnect(false)).rejects.toThrow(/protocol_mismatch/);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(guestSession).toHaveBeenCalledTimes(1);
    expect(useUpdateStore.getState().outdated).toBe(true);
  });

  it('forbidden on a rejoin: stops (Connection lost · Rejoin), not outdated', async () => {
    guestSession.mockRejectedValue(new Error('forbidden'));
    const c = new NetClient() as unknown as Internals;
    c.scheduleRejoin();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(guestSession).toHaveBeenCalledTimes(1);
    expect(useUpdateStore.getState().outdated).toBe(false);
    expect(useGameStore.getState().connection).toBe('error');
  });

  it('a network error on a rejoin keeps the REJOIN_BACKOFF schedule', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // jitter factor 1.0
    guestSession.mockRejectedValue(new Error('Failed to fetch'));
    health.mockRejectedValue(new Error('down')); // the server stays away: no early probe joins
    const c = new NetClient() as unknown as Internals;
    c.scheduleRejoin();
    const at: number[] = [];
    guestSession.mockImplementation(async () => {
      at.push(Date.now());
      throw new Error('Failed to fetch');
    });
    const t0 = Date.now();
    await vi.advanceTimersByTimeAsync(60_000);
    const gaps = at.map((t, i) => t - (i ? at[i - 1]! : t0));
    expect(gaps.slice(0, 7)).toEqual([400, 1000, 2000, 4000, 8000, 12000, 12000]);
    expect(useUpdateStore.getState().outdated).toBe(false);
    expect(useGameStore.getState().connection).toBe('reconnecting');
  });
});
