/**
 * Brief VR: the build id (entry chunk file name) and the "new version" pill's show rule, the safe fallback when
 * the page's id cannot be read, and the protocol_mismatch stop (no further joins).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildDiffers,
  buildIdFromUrl,
  draftOf,
  markProtocolStale,
  noteWelcomeBuild,
  pageBuildId,
  resolvePageBuildId,
  serverBuildIdFrom,
  setEntryModuleUrl,
  updatePillVisible,
  useUpdateStore,
  type PillInputs,
} from '../src/net/buildInfo.js';

const guestSession = vi.fn(async () => ({ token: 't', profile: { id: 'p', name: 'A' } }));
const joinOrCreate = vi.fn(async () => {
  // What the Colyseus SDK throws when the server's onAuth refuses the join (server/src/rooms/WorldRoom.ts).
  throw Object.assign(new Error('protocol_mismatch: server 9, client 8'), { name: 'ServerError', code: 4215 });
});
vi.mock('../src/net/rest.js', () => ({
  RestError: class RestError extends Error {
    status = 0;
  },
  rest: { health: async () => ({ ok: true }), guestSession: () => guestSession() },
  setAuthToken: () => undefined,
}));
vi.mock('@colyseus/sdk', () => ({
  Client: class {
    joinOrCreate = joinOrCreate;
  },
  Callbacks: { get: () => ({}) },
}));

const ID = 'index-B2x9kQ_a-1.js';

describe('build id from a module URL', () => {
  it('takes the basename of the entry chunk', () => {
    expect(buildIdFromUrl(`https://elsewhere.example/assets/${ID}`)).toBe(ID);
    expect(buildIdFromUrl(`http://localhost:2716/assets/${ID}?v=1#x`)).toBe(ID);
    expect(buildIdFromUrl('https://a.example/deep/path/index-Q.js')).toBe('index-Q.js');
  });
  it('anything that is not an entry chunk name is null', () => {
    for (const u of [
      'http://localhost:5173/src/main.tsx', // dev server
      'file:///home/u/elsewhere/client/src/net/buildInfo.ts', // tests
      'https://a.example/assets/store-Cxch9TNd.js', // a shared chunk
      'https://a.example/assets/index-.js',
      'https://a.example/assets/index-abc.js.map',
      'https://a.example/assets/index-a b.js',
      'https://a.example/assets/',
      'blob:https://a.example/1234',
      'not a url',
      '',
    ]) {
      expect(buildIdFromUrl(u), u).toBeNull();
    }
    for (const v of [undefined, null, 42, {}, ['x']]) expect(buildIdFromUrl(v)).toBeNull();
  });
});

describe('page build id: sources and the safe fallback', () => {
  afterEach(() => {
    setEntryModuleUrl(undefined);
    vi.unstubAllGlobals();
  });
  it('the entry module URL wins', () => {
    setEntryModuleUrl(`https://e.example/assets/${ID}`);
    expect(pageBuildId()).toBe(ID);
  });
  it('falls back to the page entry script tag', () => {
    vi.stubGlobal('document', {
      querySelectorAll: () => [
        { getAttribute: () => '/src/other.js' },
        { getAttribute: () => `/assets/${ID}` },
      ],
    });
    setEntryModuleUrl('http://localhost:5173/src/main.tsx');
    expect(pageBuildId()).toBe(ID);
  });
  it('unreadable everywhere → null (no pill), never an error', () => {
    // No document (as here, in node), no module URL: null.
    setEntryModuleUrl(undefined);
    expect(pageBuildId()).toBeNull();
    // A browser whose module URL looks different and whose DOM throws: still null, nothing thrown.
    vi.stubGlobal('document', {
      querySelectorAll: () => {
        throw new Error('no DOM');
      },
    });
    setEntryModuleUrl('webkit-masked-url://hidden/');
    expect(() => pageBuildId()).not.toThrow();
    expect(pageBuildId()).toBeNull();
    expect(
      resolvePageBuildId([
        () => {
          throw new TypeError('import.meta.url unavailable');
        },
        () => undefined,
        () => 17,
      ]),
    ).toBeNull();
    expect(resolvePageBuildId([() => { throw new Error('x'); }, () => `https://a/assets/${ID}`])).toBe(ID);
  });
  it('an unknown page id never shows the pill, whatever the server says', () => {
    setEntryModuleUrl(undefined);
    useUpdateStore.setState({ serverBuildId: null, dismissedId: null, protocolStale: false });
    noteWelcomeBuild('index-Other.js');
    expect(useUpdateStore.getState().serverBuildId).toBeNull();
  });
});

describe('the welcome comparison', () => {
  beforeEach(() => useUpdateStore.setState({ serverBuildId: null, dismissedId: null, protocolStale: false }));
  it('sets the server id only when both are known and differ', () => {
    expect(buildDiffers(ID, 'other-build')).toBe(true);
    expect(buildDiffers(ID, ID)).toBe(false);
    expect(buildDiffers(null, 'other-build')).toBe(false);
    expect(buildDiffers(ID, null)).toBe(false);
    noteWelcomeBuild('other-build', ID);
    expect(useUpdateStore.getState().serverBuildId).toBe('other-build');
    // A later welcome from the page's own build (a rollback) clears it.
    noteWelcomeBuild(ID, ID);
    expect(useUpdateStore.getState().serverBuildId).toBeNull();
    // An old server (no buildId field) or junk: nothing to compare.
    noteWelcomeBuild(undefined, ID);
    expect(useUpdateStore.getState().serverBuildId).toBeNull();
    noteWelcomeBuild(12, ID);
    expect(useUpdateStore.getState().serverBuildId).toBeNull();
    expect(serverBuildIdFrom('x'.repeat(129))).toBeNull();
    expect(serverBuildIdFrom('')).toBeNull();
  });
  it('✕ hides it for this server build only; a later different build shows again', () => {
    noteWelcomeBuild('build-2', ID);
    useUpdateStore.getState().dismiss();
    const base: PillInputs = { ...idle(), serverBuildId: useUpdateStore.getState().serverBuildId, dismissedId: useUpdateStore.getState().dismissedId };
    expect(updatePillVisible(base)).toBe(false);
    noteWelcomeBuild('build-3', ID);
    expect(updatePillVisible({ ...base, serverBuildId: useUpdateStore.getState().serverBuildId })).toBe(true);
  });
});

function idle(): PillInputs {
  return {
    serverBuildId: 'other-build',
    dismissedId: null,
    protocolStale: false,
    connected: true,
    panelOpen: false,
    playerMenuOpen: false,
    typing: false,
    building: false,
  };
}

describe('unsent chat text', () => {
  it('a field with text is a draft; blanks are none; no field keeps the last value', () => {
    expect(draftOf({ value: 'hello' }, '')).toBe('hello');
    expect(draftOf({ value: '   ' }, 'hello')).toBe('');
    expect(draftOf(null, 'hello')).toBe('hello');
  });
});

describe('the show rule', () => {
  it('shows when a newer build is known and the player is idle and connected', () => {
    expect(updatePillVisible(idle())).toBe(true);
  });
  it('waits for every busy condition, and never shows offline, stale or without a newer build', () => {
    const cases: [string, Partial<PillInputs>][] = [
      ['same build / unknown', { serverBuildId: null }],
      ['dismissed', { dismissedId: 'other-build' }],
      ['protocol stale (the reload screen shows instead)', { protocolStale: true }],
      ['not connected', { connected: false }],
      ['a panel open', { panelOpen: true }],
      ['a player menu open', { playerMenuOpen: true }],
      ['typing / chat open', { typing: true }],
      ['building', { building: true }],
    ];
    for (const [name, over] of cases) expect(updatePillVisible({ ...idle(), ...over }), name).toBe(false);
  });
});

describe('protocol_mismatch stops joining', () => {
  beforeEach(() => {
    useUpdateStore.setState({ serverBuildId: null, dismissedId: null, protocolStale: false });
    guestSession.mockClear();
    joinOrCreate.mockClear();
  });
  it('a refused first join sets protocolStale, rejects, and no later call or rejoin tries again', async () => {
    const { NetClient, isProtocolMismatch } = await import('../src/net/connection.js');
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('location', { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost' });
    vi.stubGlobal('__SERVER_PORT__', 2567);
    try {
      const c = new NetClient();
      (c as unknown as { globalListeners: boolean }).globalListeners = true;
      await expect(c.connect({ name: 'A' })).rejects.toThrow(/protocol_mismatch/);
      expect(useUpdateStore.getState().protocolStale).toBe(true);
      expect(joinOrCreate).toHaveBeenCalledTimes(1);
      // Not treated as transient: no retries scheduled.
      await vi.advanceTimersByTimeAsync(60_000);
      expect(joinOrCreate).toHaveBeenCalledTimes(1);
      // "Try again", a rejoin timer, the online event: none reach the server.
      await expect(c.connect()).rejects.toThrow(/protocol_mismatch/);
      (c as unknown as { scheduleRejoin(): void }).scheduleRejoin();
      (c as unknown as { rejoinNow(): void }).rejoinNow();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(guestSession).toHaveBeenCalledTimes(1);
      expect(joinOrCreate).toHaveBeenCalledTimes(1);
      expect(isProtocolMismatch(new Error('banned'))).toBe(false);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
  it('markProtocolStale is idempotent', () => {
    markProtocolStale();
    markProtocolStale();
    expect(useUpdateStore.getState().protocolStale).toBe(true);
  });
});
