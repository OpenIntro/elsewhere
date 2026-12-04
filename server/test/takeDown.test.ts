/**
 * Cycle 09, Brief TD: taking down the holiday pieces — the server (server/src/building `takeDownSeasonal`).
 *  - only the caller's own festive pieces go (a helper's holiday tree in the caller's home and every
 *    non-festive piece of the caller stay; a forged call from another profile removes nothing of anyone else's);
 *  - a piece with dependents (a plan of more than the piece itself, or a refused plan) or a seated player is
 *    skipped, never cascaded (festive kinds hold nothing up in today's catalog, so the shared `removalPlan`
 *    is wrapped here to stage that case);
 *  - 45 pieces: 40 go (the oldest), then 5 on the next call;
 *  - one `build` token per call (rate limited after the bucket), one buildRemoved per call per room;
 *  - a failing `repo.remove` restores every piece (live index and database) and broadcasts nothing.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as shared from '@elsewhere/shared';
import { CONFIG, PIECES, pieceInteractId, seasonalGate, seatRef, type BuildPlacePayload, type BuildRemovedPayload, type BuildResultPayload, type PieceKind } from '@elsewhere/shared';
import { TAKE_DOWN_MAX } from '../src/building/index.js';
import { createPersistence } from '../src/persistence/index.js';
import { makeWorld, type World } from './helpers.js';

/** Test lever: plans of these piece ids are replaced (staged dependents); everything else is the real plan. */
const planOverride = new Map<string, shared.RemovalPlan>();
vi.mock('@elsewhere/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@elsewhere/shared')>();
  return {
    ...actual,
    removalPlan: (index: Parameters<typeof actual.removalPlan>[0], removerId: string, id: string) => planOverride.get(id) ?? actual.removalPlan(index, removerId, id),
  };
});
afterEach(() => planOverride.clear());

/** No rate limit in the way, a long reach (the builders do not walk). */
const OPTS = { rate: { capacity: 10_000, refillPerSecond: 10_000 }, range: 400 };
/** A flat 4 x 4 hut on the open meadow (server/test/seasonalBuild.test.ts HUT). */
const HUT = { x0: -25, z0: 17, x1: -21, z1: 21 };
/** Open meadow (x −19..−11, z 15..23 buildable). */
const SITE = { x: -17, z: 19 };
const STAND = { x: -15, z: 26 };

let req = 0;
async function place(w: World, sid: string, kind: PieceKind, x: number, z: number, rot = 0, extra: Partial<BuildPlacePayload> = {}): Promise<BuildResultPayload> {
  const id = ++req;
  await w.building!.place(w.ctx, sid, { reqId: id, kind, variant: PIECES[kind].variants[0]!.id, x, z, rot, level: 0, ...extra });
  return (w.received(sid, 'build_result') as BuildResultPayload[]).find((r) => r.reqId === id)!;
}
async function placeOk(w: World, sid: string, kind: PieceKind, x: number, z: number, rot = 0): Promise<string> {
  const r = await place(w, sid, kind, x, z, rot);
  expect(r, `${kind} ${x},${z}`).toMatchObject({ ok: true });
  return r.pieceId!;
}
async function takeDown(w: World, sid: string, raw: unknown = { reqId: ++req }): Promise<BuildResultPayload | undefined> {
  const before = w.received(sid, 'build_result').length;
  await w.building!.takeDownSeasonal(w.ctx, sid, raw as { reqId: number });
  const all = w.received(sid, 'build_result') as BuildResultPayload[];
  return all.length > before ? all[all.length - 1] : undefined;
}
const pid = (w: World, sid: string) => w.ctx.getProfile(sid)!.id;
const ids = (w: World) => new Set([...w.building!.index.all()].map((p) => p.id));
const dbIds = async (w: World) => new Set((await w.persistence.sql.query<{ id: string }>('SELECT id FROM build_pieces')).map((r) => r.id));
const removedMsgs = (w: World, sid: string) => w.received(sid, 'build_removed') as BuildRemovedPayload[];

async function world(extra: { building?: Record<string, unknown>; persistence?: ReturnType<typeof createPersistence> } = {}) {
  const w = await makeWorld({ building: { ...OPTS, ...extra.building }, ...(extra.persistence ? { persistence: extra.persistence } : {}) });
  const gate = { value: seasonalGate(0, true) };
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
  const out: string[] = [];
  for (const [k, x, z, rot] of segs) out.push(await placeOk(w, sid, k, x, z, rot));
  return out;
}

describe('Brief TD: take down my holiday pieces (server)', { timeout: 120_000 }, () => {
  it('owner-only: my wreath and holiday tree go; my lights, my walls, a helper’s holiday tree in my home and others’ pieces stay; one broadcast per room', async () => {
    const { w, gate } = await world();
    const other = await w.openRoom('second');
    const a = await w.join('Ash', STAND.x, STAND.z);
    const helper = await w.join('Hal', STAND.x + 1, STAND.z);
    const b = await w.join('Birch', STAND.x + 2, STAND.z);
    const watcher = await other.join('Wren', STAND.x + 30, STAND.z);
    const walls = await hutWalls(w, a);
    const home = { ownerId: pid(w, a), room: { minX: HUT.x0, maxX: HUT.x1, minZ: HUT.z0, maxZ: HUT.z1 } };
    w.building!.setHelping((p) => (p === pid(w, helper) ? [home] : []));
    const wreath = await placeOk(w, a, 'wreath', HUT.x0 + 1, HUT.z0, 2);
    const lights = await placeOk(w, a, 'string_lights', HUT.x0 + 3, HUT.z0, 2);
    const myTree = await placeOk(w, a, 'holiday_tree', SITE.x, SITE.z);
    const helperTree = await placeOk(w, helper, 'holiday_tree', HUT.x0 + 2, HUT.z0 + 2);
    expect(w.building!.index.get(helperTree)).toMatchObject({ ownerId: pid(w, helper), hostId: pid(w, a) });
    const bTree = await placeOk(w, b, 'holiday_tree', SITE.x + 2, SITE.z);
    gate.value = seasonalGate(0, false); // the period is over; it does not matter to the take-down
    w.clearSent();
    other.clearSent();

    // A forged / plain call from B (who owns one tree) takes only B's tree, nothing of A's or the helper's.
    expect(await takeDown(w, b)).toMatchObject({ action: 'takeDown', ok: true, removed: 1, skipped: 0 });
    expect(ids(w).has(bTree)).toBe(false);
    for (const id of [wreath, lights, myTree, helperTree, ...walls]) expect(ids(w).has(id)).toBe(true);
    w.clearSent();
    other.clearSent();

    const r = await takeDown(w, a);
    expect(r).toMatchObject({ action: 'takeDown', ok: true, removed: 2, skipped: 0 });
    const left = ids(w);
    expect(left.has(wreath)).toBe(false);
    expect(left.has(myTree)).toBe(false);
    for (const id of [lights, helperTree, ...walls]) expect(left.has(id)).toBe(true);
    // The database agrees.
    const db = await dbIds(w);
    expect(db.has(wreath) || db.has(myTree)).toBe(false);
    expect(db.has(helperTree) && db.has(lights)).toBe(true);
    // Exactly one buildRemoved per room, by the owner, naming both.
    for (const [room, sid] of [[w, a], [w, b], [other, watcher]] as const) {
      const msgs = removedMsgs(room, sid);
      expect(msgs).toHaveLength(1);
      expect(msgs[0]).toMatchObject({ by: 'owner' });
      expect(new Set(msgs[0]!.ids)).toEqual(new Set([wreath, myTree]));
    }
    // The helper's own call takes their tree in A's home (it is theirs).
    w.clearSent();
    expect(await takeDown(w, helper)).toMatchObject({ ok: true, removed: 1 });
    expect(ids(w).has(helperTree)).toBe(false);
    // Nothing left: ok with removed 0, nothing broadcast.
    w.clearSent();
    expect(await takeDown(w, a)).toMatchObject({ ok: true, removed: 0, skipped: 0 });
    expect(removedMsgs(w, a)).toHaveLength(0);
    for (const id of [lights, ...walls]) expect(ids(w).has(id)).toBe(true);
  });

  it('a piece with dependents (or a refused plan) is skipped, never cascaded; a seated piece is skipped', async () => {
    const { w } = await world();
    const a = await w.join('Ash', STAND.x, STAND.z);
    const b = await w.join('Birch', STAND.x + 1, STAND.z);
    const t1 = await placeOk(w, a, 'holiday_tree', SITE.x, SITE.z);
    const t2 = await placeOk(w, a, 'holiday_tree', SITE.x + 2, SITE.z);
    const t3 = await placeOk(w, a, 'holiday_tree', SITE.x + 4, SITE.z);
    const t4 = await placeOk(w, a, 'holiday_tree', SITE.x + 6, SITE.z);
    const bLamp = await placeOk(w, b, 'planter', SITE.x, SITE.z + 3);
    // t1 "holds up" B's planter (a cascade plan); t2's plan is refused; someone sits on t3.
    planOverride.set(t1, { ok: true, ids: [t1, bLamp] });
    planOverride.set(t2, { ok: false, reason: 'supports_others' });
    w.ctx.getPlayer(b)!.seat = seatRef(pieceInteractId(t3), 0);
    w.clearSent();
    const r = await takeDown(w, a);
    expect(r).toMatchObject({ ok: true, removed: 1, skipped: 3 });
    const left = ids(w);
    expect([...[t1, t2, t3, bLamp]].every((id) => left.has(id))).toBe(true);
    expect(left.has(t4)).toBe(false);
    expect(removedMsgs(w, a)).toHaveLength(1);
    expect(removedMsgs(w, a)[0]!.ids).toEqual([t4]);
    // The sitter was not stood up.
    expect(w.ctx.getPlayer(b)!.seat).toBe(seatRef(pieceInteractId(t3), 0));
  });

  it('45 pieces: the 40 oldest go, then the other 5 on the next call', async () => {
    const { w } = await world();
    const a = await w.join('Ash', STAND.x, STAND.z + 4);
    const placed: string[] = [];
    for (let i = 0; i < 45; i++) {
      const x = -19 + (i % 9);
      const z = 15 + Math.floor(i / 9) * 1.5;
      placed.push(await placeOk(w, a, 'holiday_tree', x, z));
      w.clock.advance(10);
    }
    expect(TAKE_DOWN_MAX).toBe(40);
    w.clearSent();
    expect(await takeDown(w, a)).toMatchObject({ ok: true, removed: 40, skipped: 0 });
    expect(new Set(removedMsgs(w, a)[0]!.ids)).toEqual(new Set(placed.slice(0, 40)));
    expect([...ids(w)].sort()).toEqual(placed.slice(40).sort());
    w.clearSent();
    expect(await takeDown(w, a)).toMatchObject({ ok: true, removed: 5, skipped: 0 });
    expect(removedMsgs(w, a)).toHaveLength(1);
    expect(ids(w).size).toBe(0);
  });

  it('one build token per call: refused with rate_limited once the bucket is empty; a junk payload is answered with reqId 0', async () => {
    const { w } = await world({ building: { rate: CONFIG.rateLimits.build } });
    const a = await w.join('Ash', STAND.x, STAND.z);
    const t1 = await placeOk(w, a, 'holiday_tree', SITE.x, SITE.z);
    w.clock.advance(60_000); // the bucket refills
    const cap = CONFIG.rateLimits.build.capacity;
    const results: (BuildResultPayload | undefined)[] = [];
    results.push(await takeDown(w, a, ['junk']));
    for (let i = 1; i < cap + 2; i++) results.push(await takeDown(w, a));
    expect(results[0]).toMatchObject({ reqId: 0, ok: true, removed: 1 });
    expect(ids(w).has(t1)).toBe(false);
    for (let i = 1; i < cap; i++) expect(results[i]).toMatchObject({ ok: true, removed: 0 });
    for (let i = cap; i < cap + 2; i++) expect(results[i]).toMatchObject({ action: 'takeDown', ok: false, reason: 'rate_limited' });
    // A huge / non-finite reqId is answered with 0; a string is 0.
    w.clock.advance(60_000);
    expect(await takeDown(w, a, { reqId: Number.POSITIVE_INFINITY })).toMatchObject({ reqId: 0 });
    expect(await takeDown(w, a, { reqId: 'x', extra: 1 })).toMatchObject({ reqId: 0 });
    expect(await takeDown(w, a, { reqId: 1e300 })).toMatchObject({ reqId: 1e300 });
  });

  it('refusals count towards the auto-mute (moderation.noteRateLimited), like every other rate-limited message', async () => {
    const { w } = await world({ building: { rate: { capacity: 1, refillPerSecond: 0.000001 } } });
    const a = await w.join('Ash', STAND.x, STAND.z);
    const noted = vi.spyOn(w.moderation, 'noteRateLimited');
    expect(await takeDown(w, a)).toMatchObject({ ok: true, removed: 0 });
    expect(noted).not.toHaveBeenCalled();
    for (let i = 0; i < CONFIG.moderation.abuseStrikes; i++) expect(await takeDown(w, a)).toMatchObject({ ok: false, reason: 'rate_limited' });
    expect(noted).toHaveBeenCalledTimes(CONFIG.moderation.abuseStrikes);
    expect(noted).toHaveBeenLastCalledWith(w.ctx, a, 'build_take_down_seasonal');
    // The strikes reach the existing auto-mute.
    await vi.waitFor(() => expect(w.moderation.chatMutedFor(w.ctx.getProfile(a)!.id)).toBeGreaterThan(0));
    noted.mockRestore();
  });

  it('a session without a joined player gets nothing and nothing changes', async () => {
    const { w } = await world();
    const a = await w.join('Ash', STAND.x, STAND.z);
    const t1 = await placeOk(w, a, 'holiday_tree', SITE.x, SITE.z);
    w.clearSent();
    expect(await takeDown(w, 'nobody')).toBeUndefined();
    expect(ids(w).has(t1)).toBe(true);
  });

  it('a failing repo.remove restores every piece (index, database) and broadcasts nothing', async () => {
    const persistence = createPersistence({ dataDir: 'memory://' });
    let failDeletes = false;
    const realWrite = persistence.sql.write.bind(persistence.sql);
    vi.spyOn(persistence.sql, 'write').mockImplementation(((q: string, params?: unknown[]) => {
      if (failDeletes && /DELETE FROM build_pieces/i.test(q)) return Promise.reject(new Error('disk full'));
      return realWrite(q, params as never);
    }) as typeof persistence.sql.write);
    const { w } = await world({ persistence });
    const a = await w.join('Ash', STAND.x, STAND.z);
    const t1 = await placeOk(w, a, 'holiday_tree', SITE.x, SITE.z);
    const t2 = await placeOk(w, a, 'holiday_tree', SITE.x + 2, SITE.z);
    w.clearSent();
    failDeletes = true;
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await takeDown(w, a)).toBeUndefined();
    err.mockRestore();
    expect(w.received(a, 'error')).toEqual([expect.objectContaining({ code: 'internal', inResponseTo: 'build_take_down_seasonal' })]);
    expect(removedMsgs(w, a)).toHaveLength(0);
    expect(ids(w)).toEqual(new Set([t1, t2]));
    expect(await dbIds(w)).toEqual(new Set([t1, t2]));
    // Colliders back too: the trees still block a placement on their spot.
    expect(await place(w, a, 'holiday_tree', SITE.x, SITE.z)).toMatchObject({ ok: false });
    failDeletes = false;
    expect(await takeDown(w, a)).toMatchObject({ ok: true, removed: 2 });
  });
});
