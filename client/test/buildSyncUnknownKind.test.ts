/**
 * Cycle 11 SG-2 (QA F1c): a page from an older build can still be open when the server's catalog grows
 * (cycle 10 pages threw a TypeError on a live `flower_bed` / `window_box`). Live build deltas for a kind
 * missing from `PIECES` must be skipped without throwing and without entering the client index, removal
 * of such an id must be a no-op, and the lamp halos must keep refreshing for known pieces.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { PIECES, S2C, type PieceRecord, type PieceView } from '@elsewhere/shared';

type Handler = (msg: never) => void;
const handlers = new Map<string, Handler>();

vi.mock('../src/net/index.js', () => ({
  net: {
    on: (type: string, fn: Handler) => {
      handlers.set(type, fn);
      return () => handlers.delete(type);
    },
    onLifecycle: () => () => undefined,
    send: () => undefined,
  },
  registerDebugSection: () => undefined,
  registerDebugQuery: () => undefined,
}));

function view(id: string, kind: string, x: number, z: number): PieceView {
  return { id, kind, variant: 'x', x, z, rot: 0, level: 0, y: 0, ownerId: 'o1', ownerName: 'Ada' } as unknown as PieceView;
}

function fire(type: string, msg: unknown): void {
  const h = handlers.get(type);
  if (!h) throw new Error(`no handler for ${type}`);
  h(msg as never);
}

let sync: typeof import('../src/build/sync.js');
let store: typeof import('../src/build/store.js');

describe('build sync: unknown piece kinds in live updates', () => {
  beforeAll(async () => {
    sync = await import('../src/build/sync.js');
    store = await import('../src/build/store.js');
    sync.installBuildSync();
  });

  it('a live build_placed of an unknown kind does not throw and is not indexed', () => {
    const before = store.useBuildStore.getState().version;
    expect(() => fire(S2C.buildPlaced, { piece: view('u1', 'moon_garden', 4, 4) })).not.toThrow();
    expect(store.pieces.index.get('u1')).toBeUndefined();
    expect([...store.pieces.index.all()].some((p) => p.id === 'u1')).toBe(false);
    // Nothing changed, so no rebuild was asked for either.
    expect(store.useBuildStore.getState().version).toBe(before);
  });

  it('a live build_updated of an unknown kind does not throw and is not indexed', () => {
    expect(() => fire(S2C.buildUpdated, { piece: view('u2', 'moon_garden', 6, 4) })).not.toThrow();
    expect(store.pieces.index.get('u2')).toBeUndefined();
  });

  it('removing an unknown id does not throw', () => {
    expect(() => fire(S2C.buildRemoved, { ids: ['u1', 'never-seen'], by: 'owner' })).not.toThrow();
    expect(store.pieces.index.get('u1')).toBeUndefined();
  });

  it('halos still refresh for known pieces afterwards', () => {
    const lampKind = (Object.keys(PIECES) as (keyof typeof PIECES)[]).find((k) => PIECES[k].light)!;
    expect(lampKind).toBeTruthy();
    const lamp = { ...view('L1', lampKind, 10, 10), variant: PIECES[lampKind].variants[0]!.id };
    expect(() => fire(S2C.buildPlaced, { piece: lamp })).not.toThrow();
    expect(store.pieces.index.get('L1')?.kind).toBe(lampKind);
    expect(sync.haloLamps(store.pieces.index.all()).map((p) => p.id)).toEqual(['L1']);
    // Even a stray record of an unknown kind (none is indexed, see above) cannot make the halo pass throw.
    const stray = { ...lamp, id: 'S1', kind: 'moon_garden' } as unknown as PieceRecord;
    expect(() => sync.haloLamps([stray, ...store.pieces.index.all()])).not.toThrow();
    expect(sync.haloLamps([stray, ...store.pieces.index.all()]).map((p) => p.id)).toEqual(['L1']);
    fire(S2C.buildRemoved, { ids: ['L1'], by: 'owner' });
    expect(sync.haloLamps(store.pieces.index.all())).toEqual([]);
  });
});
