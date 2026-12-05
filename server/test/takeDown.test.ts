/**
 * Cycle 09, Brief TD: "Take down my holiday pieces" — the server (server/src/building takeDownSeasonal).
 * Holiday pieces stay after 6 January until their owners remove them; this is only the owner's own, pressed,
 * faster way to do that. Covered here:
 *  - only the caller's own festive pieces (wreath, holiday tree) go; others' and non-festive pieces stay;
 *  - after the festive period too (the gate plays no part in taking down);
 *  - each piece through the rules of `remove`: a refused removalPlan (something resting on it) or someone
 *    seated on it → skipped and counted; with the real catalogue nothing can rest on a festive piece (checked);
 *  - the cap of 40 per call; one S2C.buildRemoved per room; nothing else sent to anyone;
 *  - rate limits: the buildTakeDown bucket and one build token per call (both);
 *  - forged / junk calls from another profile remove nothing of the first; zero pieces → `none`;
 *  - helpers / hosts: you take down what you placed, nothing else;
 *  - sanctions mirror `remove` (R7).
 */
import { afterAll, describe, expect, it, vi } from 'vitest';
import { PIECES, seasonalGate, type BuildPlacePayload, type BuildRemovedPayload, type BuildResultPayload, type BuildTakeDownResultPayload, type PieceKind, type SeasonalGate } from '@elsewhere/shared';
import { makeWorld, type World } from './helpers.js';

/**
 * Pieces whose removalPlan the test forces to refuse `supports_others` (the shape of "a crate rests on it"):
 * no piece of the real catalogue can rest on a wreath or a holiday tree, so the skip path is reached this way.
 * Every other id goes through the real shared removalPlan.
 */
const held = vi.hoisted(() => new Set<string>());
vi.mock('@elsewhere/shared', async (orig) => {
  const m = await orig<typeof import('@elsewhere/shared')>();
  return {
    ...m,
    removalPlan: (index: Parameters<typeof m.removalPlan>[0], removerId: string, id: string) => (held.has(id) ? { ok: false as const, reason: 'supports_others' as const } : m.removalPlan(index, removerId, id)),
  };
});

const worlds: World[] = [];
afterAll(async () => {
  for (const w of worlds) await w.close().catch(() => undefined);
});

/** No build rate limit in the way, a long reach, room for 41+ pieces. */
const OPTS = { rate: { capacity: 10_000, refillPerSecond: 10_000 }, range: 400, maxPerPlayer: 500 };
/** A flat 4 x 4 hut on the open meadow (as server/test/seasonalBuild.test.ts). */
const HUT = { x0: -25, z0: 17, x1: -21, z1: 21 };
/** Open meadow by the Residential lane. */
const SITE = { x: -17, z: 19 };
const STAND = { x: -15, z: 26 };

let req = 0;
async function place(w: World, sid: string, kind: PieceKind, x: number, z: number, rot = 0, level = 0, extra: Partial<BuildPlacePayload> = {}): Promise<BuildResultPayload> {
  const id = ++req;
  await w.building!.place(w.ctx, sid, { reqId: id, kind, variant: PIECES[kind].variants[0]!.id, x, z, rot, level, ...extra });
  return (w.received(sid, 'build_result') as BuildResultPayload[]).find((r) => r.reqId === id)!;
}
async function takeDown(w: World, sid: string, payload: unknown = { reqId: ++req }): Promise<BuildTakeDownResultPayload | undefined> {
  const before = (w.received(sid, 'build_take_down_result') as unknown[]).length;
  await w.building!.takeDownSeasonal(w.ctx, sid, payload as never);
  const all = w.received(sid, 'build_take_down_result') as BuildTakeDownResultPayload[];
  return all.length > before ? all[all.length - 1] : undefined;
}
const kinds = (w: World, kind: PieceKind) => [...w.building!.index.all()].filter((p) => p.kind === kind);
const owned = (w: World, sid: string) => [...w.building!.index.all()].filter((p) => p.ownerId === pid(w, sid));
const pid = (w: World, sid: string) => w.ctx.getProfile(sid)!.id;

async function world(opts: { festive?: boolean; building?: Record<string, unknown> } = {}) {
  const w = await makeWorld({ building: { ...OPTS, ...opts.building } });
  worlds.push(w);
  const gate: { value: SeasonalGate } = { value: seasonalGate(0.6, opts.festive ?? true) };
  w.building!.setSeasonal(() => gate.value);
  return { w, gate };
}
async function hutWalls(w: World, sid: string) {
  const b = HUT;
  const segs: [PieceKind, number, number, number][] = [
    ['wall', b.x0 + 1, b.z0, 0],
    ['wall', b.x0 + 3, b.z0, 0],
    ['wall', b.x0, b.z0 + 1, 1],
    ['wall', b.x0, b.z0 + 3, 1],
    ['wall', b.x1, b.z0 + 1, 1],
    ['wall', b.x1, b.z0 + 3, 1],
    ['doorway', b.x0 + 1, b.z1, 0],
    ['wall_window', b.x0 + 3, b.z1, 0],
  ];
  for (const [k, x, z, rot] of segs) expect(await place(w, sid, k, x, z, rot), `${k} ${x},${z}`).toMatchObject({ ok: true });
}
/** A's hut with a wreath, string lights and a lantern on it, a holiday tree inside; a snowman and a crate outside. */
async function decorated(w: World, a: string) {
  await hutWalls(w, a);
  const door = { x: HUT.x0 + 1, z: HUT.z1 };
  expect(await place(w, a, 'wreath', HUT.x0 + 1, HUT.z0, 2)).toMatchObject({ ok: true });
  expect(await place(w, a, 'string_lights', door.x, door.z, 2)).toMatchObject({ ok: true });
  expect(await place(w, a, 'wall_lantern', HUT.x0 + 3, HUT.z0, 2)).toMatchObject({ ok: true });
  expect(await place(w, a, 'holiday_tree', HUT.x0 + 2, HUT.z0 + 2)).toMatchObject({ ok: true });
  expect(await place(w, a, 'snowman', SITE.x, SITE.z)).toMatchObject({ ok: true });
  expect(await place(w, a, 'crate', SITE.x + 2, SITE.z)).toMatchObject({ ok: true });
}

describe('Brief TD: take down my holiday pieces (server)', { timeout: 120_000 }, () => {
  it('only the caller’s own festive pieces go — after the festive period too; others’ and non-festive stay; one broadcast per room; nothing else sent', async () => {
    const { w, gate } = await world();
    const a = await w.join('Ada', STAND.x, STAND.z);
    const b = await w.join('Bea', STAND.x + 1, STAND.z);
    await decorated(w, a);
    expect(await place(w, b, 'holiday_tree', SITE.x - 2, SITE.z + 3)).toMatchObject({ ok: true });
    const other = await w.openRoom('room-2');
    const c = await other.join('Cal', STAND.x, STAND.z + 1);
    // 6 January has passed: nothing came down by itself, and nothing can be put up any more…
    gate.value = seasonalGate(0.6, false);
    expect(kinds(w, 'wreath')).toHaveLength(1);
    expect(kinds(w, 'holiday_tree')).toHaveLength(2);
    expect(await place(w, a, 'wreath', HUT.x0 + 3, HUT.z1, 2)).toMatchObject({ ok: false, reason: 'holiday_only' });
    // …but the owner may take theirs down whenever they like.
    const aFestive = owned(w, a).filter((p) => PIECES[p.kind].seasonal === 'festive').map((p) => p.id).sort();
    expect(aFestive).toHaveLength(2);
    const nonFestive = owned(w, a).filter((p) => PIECES[p.kind].seasonal !== 'festive').map((p) => p.id).sort();
    w.clearSent();
    other.clearSent();
    const r = await takeDown(w, a, { reqId: 77 });
    expect(r).toEqual({ reqId: 77, ok: true, removed: 2, skipped: 0, text: 'Took down 2 holiday pieces.' });
    // A's string lights, lantern, walls, snowman and crate stay; B's holiday tree stays.
    expect(owned(w, a).map((p) => p.id).sort()).toEqual(nonFestive);
    expect(kinds(w, 'holiday_tree').map((p) => p.ownerId)).toEqual([pid(w, b)]);
    expect(kinds(w, 'string_lights')).toHaveLength(1);
    expect(kinds(w, 'wall_lantern')).toHaveLength(1);
    expect(kinds(w, 'snowman')).toHaveLength(1);
    // One S2C.buildRemoved {by:'owner'} per session in every room, with exactly those ids.
    for (const [room, sid] of [[w, a], [w, b], [other, c]] as const) {
      const msgs = room.received(sid, 'build_removed') as BuildRemovedPayload[];
      expect(msgs).toHaveLength(1);
      expect([...msgs[0]!.ids].sort()).toEqual(aFestive);
      expect(msgs[0]!.by).toBe('owner');
    }
    // Nothing else to anyone: no notice, no world event, no announcement; the result to the requester only.
    expect(new Set(w.sent.map((s) => s.type))).toEqual(new Set(['build_removed', 'build_take_down_result']));
    expect(new Set(other.sent.map((s) => s.type))).toEqual(new Set(['build_removed']));
    expect(w.received(b, 'build_take_down_result')).toEqual([]);
    // The removal is persisted (a reload of the pieces agrees).
    await w.building!.load();
    expect(kinds(w, 'wreath')).toHaveLength(0);
    expect(kinds(w, 'holiday_tree').map((p) => p.ownerId)).toEqual([pid(w, b)]);
  });

  it('a piece something rests on is skipped and counted (nothing changes for it); nothing of the catalogue can rest on a festive piece', async () => {
    const { w } = await world();
    const b = await w.join('Bea', STAND.x, STAND.z);
    expect(await place(w, b, 'holiday_tree', SITE.x, SITE.z)).toMatchObject({ ok: true });
    const tree = kinds(w, 'holiday_tree')[0]!;
    // A crate (a surface piece) cannot stand on or in a holiday tree, and a cup cannot go on top of one.
    expect(await place(w, b, 'crate', SITE.x, SITE.z)).toMatchObject({ ok: false });
    // The removal rules refuse it (as `remove` would: supports_others) → skipped, counted, the tree stays.
    held.add(tree.id);
    try {
      const before = owned(w, b).map((p) => ({ ...p }));
      w.clearSent();
      const r = await takeDown(w, b);
      expect(r).toMatchObject({ ok: true, removed: 0, skipped: 1, text: '1 piece holds something up; remove that first.' });
      expect(owned(w, b)).toEqual(before);
      expect(w.received(b, 'build_removed')).toEqual([]);
      // The single remove refuses it the same way.
      await w.building!.remove(w.ctx, b, { reqId: 900, id: tree.id });
      expect((w.received(b, 'build_result') as BuildResultPayload[]).find((x) => x.reqId === 900)).toMatchObject({ ok: false, reason: 'supports_others' });
      // With a second (free) piece: that one goes, the held one is skipped.
      expect(await place(w, b, 'holiday_tree', SITE.x + 2, SITE.z)).toMatchObject({ ok: true });
      w.clock.advance(30_001);
      const r2 = await takeDown(w, b);
      expect(r2).toMatchObject({ ok: true, removed: 1, skipped: 1, text: 'Took down 1 holiday piece. 1 piece holds something up; remove that first.' });
      expect(kinds(w, 'holiday_tree').map((p) => p.id)).toEqual([tree.id]);
    } finally {
      held.delete(tree.id);
    }
  });

  it('a piece someone sits on is skipped and counted', async () => {
    const { w } = await world();
    const a = await w.join('Ada', STAND.x, STAND.z);
    const s = await w.join('Sam', SITE.x, SITE.z + 1);
    expect(await place(w, a, 'holiday_tree', SITE.x, SITE.z)).toMatchObject({ ok: true });
    expect(await place(w, a, 'holiday_tree', SITE.x + 2, SITE.z)).toMatchObject({ ok: true });
    const [t1, t2] = kinds(w, 'holiday_tree').sort((x, y) => (x.id < y.id ? -1 : 1));
    w.state.players.get(s)!.seat = `bp:${t1!.id}#0`;
    const r = await takeDown(w, a);
    expect(r).toMatchObject({ ok: true, removed: 1, skipped: 1, text: 'Took down 1 holiday piece. Someone is sitting on 1 piece; try again later.' });
    expect(kinds(w, 'holiday_tree').map((p) => p.id)).toEqual([t1!.id]);
    expect(w.state.players.get(s)!.seat).toBe(`bp:${t1!.id}#0`);
    expect(t2).toBeDefined();
  });

  it('cap: 40 per call, the rest skipped with "Press again…"; the next call takes the rest', async () => {
    const { w } = await world();
    const a = await w.join('Ada', STAND.x, STAND.z);
    let n = 0;
    for (let x = -19; x <= -11 && n < 41; x++)
      for (let z = 15; z <= 23 && n < 41; z++) if ((await place(w, a, 'holiday_tree', x, z)).ok) n++;
    expect(n).toBe(41);
    const r = await takeDown(w, a);
    expect(r).toMatchObject({ ok: true, removed: 40, skipped: 1, text: 'Took down 40 holiday pieces. Press again to take down the rest.' });
    expect(kinds(w, 'holiday_tree')).toHaveLength(1);
    const msgs = w.received(a, 'build_removed') as BuildRemovedPayload[];
    expect(msgs).toHaveLength(1);
    expect(msgs[0]!.ids).toHaveLength(40);
    const r2 = await takeDown(w, a);
    expect(r2).toMatchObject({ ok: true, removed: 1, skipped: 0, text: 'Took down 1 holiday piece.' });
    expect(kinds(w, 'holiday_tree')).toHaveLength(0);
  });

  it('rate limits: the buildTakeDown bucket (third call within 30 s) and one build token per call', async () => {
    // A build bucket of 2 (refills 1 a second), so the build token can run out first.
    const { w } = await world({ building: { rate: { capacity: 2, refillPerSecond: 1 } } });
    const a = await w.join('Ada', STAND.x, STAND.z);
    expect(await place(w, a, 'holiday_tree', SITE.x, SITE.z)).toMatchObject({ ok: true });
    expect(await place(w, a, 'holiday_tree', SITE.x + 2, SITE.z)).toMatchObject({ ok: true });
    // The build bucket is empty: refused rate_limited, S2C.rateLimited too, nothing removed.
    const r1 = await takeDown(w, a);
    expect(r1).toMatchObject({ ok: false, reason: 'rate_limited', removed: 0, skipped: 0 });
    expect(w.received(a, 'rate_limited')).toEqual([expect.objectContaining({ action: 'build_take_down' })]);
    expect(kinds(w, 'holiday_tree')).toHaveLength(2);
    w.clock.advance(2_000);
    expect(await takeDown(w, a)).toMatchObject({ ok: true, removed: 2 });
    // Two buildTakeDown tokens used within 30 s: the third call is refused whatever it would do.
    w.clock.advance(1_000);
    expect(await place(w, a, 'holiday_tree', SITE.x, SITE.z)).toMatchObject({ ok: true });
    w.clock.advance(2_000);
    const r3 = await takeDown(w, a);
    expect(r3).toMatchObject({ ok: false, reason: 'rate_limited' });
    expect(kinds(w, 'holiday_tree')).toHaveLength(1);
    expect((w.received(a, 'rate_limited') as unknown[]).length).toBe(2);
    // After the bucket refills (30 s a token) it works again.
    w.clock.advance(30_000);
    expect(await takeDown(w, a)).toMatchObject({ ok: true, removed: 1 });
  });

  it('a forged call from another profile removes nothing of the first; junk payloads; zero pieces → none', async () => {
    const { w } = await world();
    const a = await w.join('Ada', STAND.x, STAND.z);
    const c = await w.join('Cal', STAND.x + 1, STAND.z);
    await decorated(w, a);
    const ids = owned(w, a).map((p) => p.id).sort();
    const aid = pid(w, a);
    // C names A's profile and pieces: the server reads only the session's own profile.
    const r = await takeDown(w, c, { reqId: 3, ownerId: aid, profileId: aid, ids, kind: 'wreath' });
    expect(r).toEqual({ reqId: 3, ok: false, reason: 'none', removed: 0, skipped: 0, text: 'You have no holiday pieces up.' });
    expect(owned(w, a).map((p) => p.id).sort()).toEqual(ids);
    expect(w.received(a, 'build_removed')).toEqual([]);
    // A non-number reqId answers with 0; an unknown session is ignored.
    w.clock.advance(60_000);
    expect(await takeDown(w, c, { reqId: 'x' })).toMatchObject({ reqId: 0, reason: 'none' });
    expect(await takeDown(w, 'nobody', { reqId: 1 })).toBeUndefined();
    expect(owned(w, a).map((p) => p.id).sort()).toEqual(ids);
  });

  it('helpers and hosts: you take down what you placed, nothing else', async () => {
    const { w } = await world();
    const owner = await w.join('Ola', STAND.x, STAND.z);
    const helper = await w.join('Hal', STAND.x + 1, STAND.z);
    await hutWalls(w, owner);
    const home = { ownerId: pid(w, owner), room: { minX: HUT.x0, maxX: HUT.x1, minZ: HUT.z0, maxZ: HUT.z1 } };
    w.building!.setHelping((p) => (p === pid(w, helper) ? [home] : []));
    // The helper hangs a wreath on the host's wall (inside face); the host puts a tree inside.
    expect(await place(w, helper, 'wreath', HUT.x0 + 1, HUT.z0, 0)).toMatchObject({ ok: true });
    expect(await place(w, owner, 'holiday_tree', HUT.x0 + 2, HUT.z0 + 2)).toMatchObject({ ok: true });
    // The host's take-down: only the host's own tree (the helper's wreath stays, though the host may remove it singly).
    expect(await takeDown(w, owner)).toMatchObject({ ok: true, removed: 1, skipped: 0 });
    expect(kinds(w, 'wreath').map((p) => p.ownerId)).toEqual([pid(w, helper)]);
    // The helper's take-down: their own wreath.
    expect(await takeDown(w, helper)).toMatchObject({ ok: true, removed: 1 });
    expect(kinds(w, 'wreath')).toHaveLength(0);
    expect(kinds(w, 'wall')).toHaveLength(6);
  });

  it('sanctions mirror remove (R7): a build-banned profile may take its own pieces down exactly as it may remove them one by one', async () => {
    const { w } = await world();
    const a = await w.join('Ada', STAND.x, STAND.z);
    expect(await place(w, a, 'holiday_tree', SITE.x, SITE.z)).toMatchObject({ ok: true });
    expect(await place(w, a, 'holiday_tree', SITE.x + 2, SITE.z)).toMatchObject({ ok: true });
    await w.persistence.sanctions.add({ id: 'san_td', profileId: pid(w, a), kind: 'build_ban', reason: 'test', createdAt: w.clock.t, expiresAt: w.clock.t + 3_600_000, createdBy: 'admin', revokedAt: null });
    // Placing is refused; a single remove is allowed (today's rule) — and so is the take-down.
    expect(await place(w, a, 'crate', SITE.x, SITE.z + 2)).toMatchObject({ ok: false, reason: 'banned' });
    const [t1] = kinds(w, 'holiday_tree');
    await w.building!.remove(w.ctx, a, { reqId: 901, id: t1!.id });
    expect((w.received(a, 'build_result') as BuildResultPayload[]).find((x) => x.reqId === 901)).toMatchObject({ ok: true });
    expect(await takeDown(w, a)).toMatchObject({ ok: true, removed: 1 });
    expect(kinds(w, 'holiday_tree')).toHaveLength(0);
  });
});
