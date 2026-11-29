/**
 * Help build my home, stage 1 (server/src/homes/helpers.ts + the building service) over the real
 * services and PGlite: invite (same instance and proximity only) / accept / decline / expire, the
 * cap of 4, a block uninvites, forged placements as a non-helper, removal and the cascade notice,
 * `host_profile_id` stored and surviving a restart, the rate limit and migration 7.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  CONFIG,
  HELPER_REFUSAL_TEXT,
  PIECES,
  type BuildPlacePayload,
  type BuildResultPayload,
  type HomeHelperPayload,
  type HomeHelperResultPayload,
  type HomeHelpersPayload,
  type NoticePayload,
  type PieceKind,
  type RateLimitRule,
} from '@elsewhere/shared';
import { createHomes, linkModeration, type HomesService } from '../src/homes/index.js';
import { openDb } from '../src/persistence/db.js';
import { createPersistence, type PersistenceService } from '../src/persistence/index.js';
import { MIGRATIONS, migrate } from '../src/persistence/migrations.js';
import { FakeClock, makeWorld, type World } from './helpers.js';

const gen = { capacity: 1000, refillPerSecond: 1000 };
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

/** A flat 4 × 4 hut (no stone foundation): wall lines x −25..−21, z 17..21, doorway (−24, 21). */
const HUT = { x0: -25, z0: 17, x1: -21, z1: 21, x: -23, z: 19 };
const STAND = { x: -23, z: 23.5 };
const INSIDE = { x: -23, z: 19.5 };

let req = 0;
async function place(w: World, sid: string, kind: PieceKind, x: number, z: number, rot = 0, level = 0, extra: Partial<BuildPlacePayload> = {}): Promise<BuildResultPayload> {
  await w.building!.place(w.ctx, sid, { reqId: ++req, kind, variant: PIECES[kind].variants[0]!.id, x, z, rot, level, ...extra });
  const all = w.received(sid, 'build_result') as BuildResultPayload[];
  return all[all.length - 1]!;
}
async function remove(w: World, sid: string, id: string): Promise<BuildResultPayload> {
  await w.building!.remove(w.ctx, sid, { reqId: ++req, id });
  const all = w.received(sid, 'build_result') as BuildResultPayload[];
  return all[all.length - 1]!;
}
const pieceAt = (w: World, kind: PieceKind, x: number, z: number, level = 0) => [...w.building!.index.all()].find((p) => p.kind === kind && p.x === x && p.z === z && p.level === level)!;

async function hut(w: World, sid: string) {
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
  expect(await place(w, sid, 'house_roof', b.x, b.z, 0, 1, { params: { w: 4, d: 4, style: 'gable', pitch: 1 } })).toMatchObject({ ok: true });
  return { door: pieceAt(w, 'doorway', b.x0 + 1, b.z1).id, west: pieceAt(w, 'wall', b.x0, b.z0 + 1).id, roof: pieceAt(w, 'house_roof', b.x, b.z, 1).id };
}

async function setup(opts: { persistence?: PersistenceService; clock?: FakeClock; helperRate?: RateLimitRule } = {}) {
  const w = await makeWorld({ building: { rate: gen }, ...(opts.persistence ? { persistence: opts.persistence } : {}), ...(opts.clock ? { clock: opts.clock } : {}) });
  const homes = createHomes({ persistence: w.persistence, memory: w.memory, moderation: w.moderation, building: w.building!, now: w.clock.now, rate: gen, helperRate: opts.helperRate ?? gen });
  linkModeration(w.moderation, homes);
  w.hooks.push(homes);
  await homes.onRoomCreate!(w.ctx);
  return { w, homes };
}
const pid = (w: World, sid: string) => w.ctx.getProfile(sid)!.id;
async function helper(w: World, h: HomesService, sid: string, m: HomeHelperPayload, room: World = w): Promise<HomeHelperResultPayload> {
  await h.helpers.handle(room.ctx, sid, m);
  const all = room.received(sid, 'home_helper_result') as HomeHelperResultPayload[];
  return all[all.length - 1]!;
}
const stateOf = (w: World, sid: string) => {
  const all = w.received(sid, 'home_helpers') as HomeHelpersPayload[];
  return all[all.length - 1];
};
async function makeHome(w: World, h: HomesService, sid: string) {
  const parts = await hut(w, sid);
  await h.set(w.ctx, sid, { pieceId: parts.door });
  expect(h.get(pid(w, sid))).toBeDefined();
  return parts;
}

describe('helpers: invitations', { timeout: 60_000 }, () => {
  it('invite (same instance and proximity only) / accept / decline / expire', async () => {
    const { w, homes } = await setup();
    const a = await w.join('Ash', STAND.x, STAND.z);
    const b = await w.join('Birch', STAND.x + 2, STAND.z);
    const c = await w.join('Cedar', STAND.x - 2, STAND.z);
    const far = await w.join('Far', STAND.x + 40, STAND.z);
    const other = await w.openRoom('other');
    const elsewhere = await other.join('Elsewhere', STAND.x + 1, STAND.z);
    // No home yet.
    expect(await helper(w, homes, a, { action: 'invite', target: b })).toMatchObject({ ok: false, reason: 'no_home' });
    await makeHome(w, homes, a);
    expect(await helper(w, homes, a, { action: 'invite', target: a })).toMatchObject({ ok: false, reason: 'self' });
    expect(await helper(w, homes, a, { action: 'invite', target: far })).toMatchObject({ ok: false, reason: 'not_nearby' });
    // Another room instance: its session id means nothing in this room.
    expect(await helper(w, homes, a, { action: 'invite', target: elsewhere })).toMatchObject({ ok: false, reason: 'not_nearby' });
    expect(await helper(w, homes, a, { action: 'invite', target: 42 as unknown as string })).toMatchObject({ ok: false, reason: 'bad_request' });
    expect(await helper(w, homes, a, { action: 'nonsense' } as unknown as HomeHelperPayload)).toMatchObject({ ok: false, reason: 'bad_request' });

    const ok = await helper(w, homes, a, { action: 'invite', target: b });
    expect(ok).toMatchObject({ ok: true, text: 'Invitation sent to Birch.' });
    expect(await helper(w, homes, a, { action: 'invite', target: b })).toMatchObject({ ok: false, reason: 'already' });
    expect(stateOf(w, b)?.invites).toEqual([expect.objectContaining({ ownerId: pid(w, a), ownerName: 'Ash' })]);
    expect(stateOf(w, a)?.helpers).toEqual([expect.objectContaining({ profileId: pid(w, b), name: 'Birch', status: 'invited' })]);
    expect(homes.helpers.helpingOf(pid(w, b))).toEqual([]);
    // Someone else can't accept B's invitation; B accepts.
    expect(await helper(w, homes, c, { action: 'accept', profileId: pid(w, a) })).toMatchObject({ ok: false, reason: 'not_found' });
    expect(await helper(w, homes, b, { action: 'accept', profileId: pid(w, a) })).toMatchObject({ ok: true });
    expect(stateOf(w, b)?.helping).toEqual([{ ownerId: pid(w, a), ownerName: 'Ash' }]);
    expect(homes.helpers.helpingOf(pid(w, b))).toEqual([{ ownerId: pid(w, a), room: { minX: HUT.x0, maxX: HUT.x1, minZ: HUT.z0, maxZ: HUT.z1 } }]);
    expect((w.received(a, 'notice') as NoticePayload[]).some((n) => /Birch is helping build your home/.test(n.text))).toBe(true);

    // Decline.
    expect(await helper(w, homes, a, { action: 'invite', target: c })).toMatchObject({ ok: true });
    expect(await helper(w, homes, c, { action: 'decline', profileId: pid(w, a) })).toMatchObject({ ok: true, text: 'Invitation declined.' });
    expect(homes.helpers.list().map((r) => r.helperId)).toEqual([pid(w, b)]);

    // Expire: 24 h unanswered.
    expect(await helper(w, homes, a, { action: 'invite', target: c })).toMatchObject({ ok: true });
    w.clock.advance(CONFIG.helpers.inviteTtlMs + 1);
    expect(await helper(w, homes, c, { action: 'accept', profileId: pid(w, a) })).toMatchObject({ ok: false, reason: 'expired' });
    expect(homes.helpers.list().map((r) => r.helperId)).toEqual([pid(w, b)]);
    expect(await helper(w, homes, c, { action: 'accept', profileId: pid(w, a) })).toMatchObject({ ok: false, reason: 'not_found' });
    // (an accepted relation does not expire)
    expect(homes.helpers.helpingOf(pid(w, b))).toHaveLength(1);
    // An invitation nobody answers is purged from the table.
    expect(await helper(w, homes, a, { action: 'invite', target: c })).toMatchObject({ ok: true });
    expect(stateOf(w, c)?.invites).toHaveLength(1);
    w.clock.advance(CONFIG.helpers.inviteTtlMs + 1);
    expect(homes.helpers.list().map((r) => r.helperId)).toEqual([pid(w, b)]);
    await homes.flush();
    const rows = await w.persistence.sql.query<{ helper_profile_id: string; acc: boolean }>('SELECT helper_profile_id, accepted_at IS NOT NULL AS acc FROM home_helpers');
    expect(rows.map((r) => [r.helper_profile_id, r.acc]).sort()).toEqual([
      [pid(w, b), true],
      [pid(w, c), false],
    ].sort());
    // The expired row goes in the next purge.
    homes.tick!(w.ctx, 50);
    await homes.flush();
    await new Promise((r) => setTimeout(r, 20));
    expect((await w.persistence.sql.query('SELECT helper_profile_id FROM home_helpers')).map((r) => r.helper_profile_id)).toEqual([pid(w, b)]);
    // Leave / uninvite.
    expect(await helper(w, homes, b, { action: 'leave', profileId: pid(w, a) })).toMatchObject({ ok: true });
    expect(homes.helpers.helpingOf(pid(w, b))).toEqual([]);
    expect((w.received(a, 'notice') as NoticePayload[]).some((n) => /stopped helping/.test(n.text))).toBe(true);
    await w.close();
  });

  it('a home has at most 4 helpers', async () => {
    const { w, homes } = await setup();
    const a = await w.join('Ash', STAND.x, STAND.z);
    await makeHome(w, homes, a);
    const guests = [];
    for (let i = 0; i < 5; i++) guests.push(await w.join(`G${i}`, STAND.x + 1 + i, STAND.z + 1));
    for (let i = 0; i < 4; i++) expect(await helper(w, homes, a, { action: 'invite', target: guests[i]! })).toMatchObject({ ok: true });
    expect(await helper(w, homes, a, { action: 'invite', target: guests[4]! })).toMatchObject({ ok: false, reason: 'cap' });
    expect(await helper(w, homes, guests[0]!, { action: 'accept', profileId: pid(w, a) })).toMatchObject({ ok: true });
    expect(await helper(w, homes, a, { action: 'invite', target: guests[4]! })).toMatchObject({ ok: false, reason: 'cap' });
    expect(await helper(w, homes, a, { action: 'uninvite', profileId: pid(w, guests[1]!) })).toMatchObject({ ok: true, text: 'Invitation withdrawn.' });
    expect(await helper(w, homes, a, { action: 'invite', target: guests[4]! })).toMatchObject({ ok: true });
    expect(stateOf(w, a)?.helpers).toHaveLength(4);
    await w.close();
  });

  it('the rate limit answers every action', async () => {
    const { w, homes } = await setup({ helperRate: { capacity: 2, refillPerSecond: 0.001 } });
    const a = await w.join('Ash', STAND.x, STAND.z);
    expect(await helper(w, homes, a, { action: 'list' })).toMatchObject({ ok: true });
    expect(await helper(w, homes, a, { action: 'list' })).toMatchObject({ ok: true });
    expect(await helper(w, homes, a, { action: 'invite', target: a })).toMatchObject({ ok: false, reason: 'rate_limited' });
    expect(CONFIG.rateLimits.homeHelper.capacity).toBeGreaterThan(0);
    await w.close();
  });
});

describe('helpers: building', { timeout: 60_000 }, () => {
  it('a helper builds in the home; a forged placement as a non-helper is refused; a block uninvites and ends placements', async () => {
    const { w, homes } = await setup();
    const a = await w.join('Ash', STAND.x, STAND.z);
    const b = await w.join('Birch', STAND.x + 1, STAND.z);
    const d = await w.join('Dune', STAND.x - 1, STAND.z);
    const { west } = await makeHome(w, homes, a);
    const wall = w.building!.index.get(west)!;
    // Not a helper yet: refused.
    expect(await place(w, b, 'picture', wall.x, wall.z, 3)).toMatchObject({ ok: false, reason: 'not_your_support' });
    await helper(w, homes, a, { action: 'invite', target: b });
    // Invited but not accepted: still nobody's helper.
    expect(await place(w, b, 'picture', wall.x, wall.z, 3)).toMatchObject({ ok: false, reason: 'not_your_support' });
    await helper(w, homes, b, { action: 'accept', profileId: pid(w, a) });
    w.move(b, INSIDE.x, INSIDE.z);
    const pic = await place(w, b, 'picture', wall.x, wall.z, 3);
    expect(pic).toMatchObject({ ok: true });
    const chair = await place(w, b, 'chair', -22, 20, 2);
    expect(chair).toMatchObject({ ok: true });
    const placed = w.received(a, 'build_placed') as { piece: { id: string; hostId?: string; ownerId: string } }[];
    expect(placed.find((p) => p.piece.id === pic.pieceId)?.piece).toMatchObject({ ownerId: pid(w, b), hostId: pid(w, a) });
    // A helper roof: refused with its reason.
    expect(await place(w, b, 'roof_flat', -24, 18, 0, 2)).toMatchObject({ ok: false });
    const roofTry = await place(w, b, 'chimney', -24, 18, 0, 1);
    expect(roofTry).toMatchObject({ ok: false, message: HELPER_REFUSAL_TEXT.helper_roof });
    // A forged placement by a non-helper on the owner's wall: refused.
    expect(await place(w, d, 'mirror', wall.x, wall.z, 1)).toMatchObject({ ok: false, reason: 'not_your_support' });
    // Caps count against the placer.
    expect(w.building!.index.countFor(pid(w, b))).toBe(2);
    // B blocks A: the relation ends at once, placements stop; B's pieces stay and B can remove them.
    await w.moderation.block(w.ctx, b, { target: a });
    await new Promise((r) => setTimeout(r, 30));
    await homes.flush();
    expect(homes.helpers.list()).toEqual([]);
    expect(homes.helpers.helpingOf(pid(w, b))).toEqual([]);
    expect(await place(w, b, 'wall_clock', wall.x, wall.z, 3)).toMatchObject({ ok: false });
    expect(await remove(w, b, chair.pieceId!)).toMatchObject({ ok: true });
    // A (the host) removes B's picture whatever the relation.
    expect(await remove(w, a, pic.pieceId!)).toMatchObject({ ok: true });
    expect(await remove(w, d, west)).toMatchObject({ ok: false, reason: 'not_owner' });
    await w.close();
  });

  it('the owner removing the wall that holds a helper picture takes it too (after the home is cleared) and the helper is told', async () => {
    const { w, homes } = await setup();
    const a = await w.join('Ash', STAND.x, STAND.z);
    const b = await w.join('Birch', INSIDE.x, INSIDE.z);
    const { west } = await makeHome(w, homes, a);
    const wall = w.building!.index.get(west)!;
    await helper(w, homes, a, { action: 'invite', target: b });
    await helper(w, homes, b, { action: 'accept', profileId: pid(w, a) });
    const pic = await place(w, b, 'picture', wall.x, wall.z, 3);
    expect(pic).toMatchObject({ ok: true });
    // B may not remove A's wall; A stops calling it home, then removes it.
    expect(await remove(w, b, west)).toMatchObject({ ok: false, reason: 'not_owner' });
    await homes.clear(w.ctx, a);
    expect(homes.get(pid(w, a))).toBeUndefined();
    expect(await remove(w, a, west)).toMatchObject({ ok: true });
    expect(w.building!.index.get(pic.pieceId!)).toBeUndefined();
    const removed = w.received(b, 'build_removed') as { ids: string[] }[];
    expect(removed[removed.length - 1]!.ids.sort()).toEqual([west, pic.pieceId!].sort());
    const notes = w.received(b, 'notice') as NoticePayload[];
    expect(notes.some((n) => n.code === 'build_cascade' && /Ash took down a wall that held one of your pieces/.test(n.text))).toBe(true);
    expect(await w.persistence.sql.query('SELECT id FROM build_pieces WHERE id = ANY($1::text[])', [[west, pic.pieceId!]])).toEqual([]);
    await w.close();
  });

  it('host_profile_id is stored and survives a restart; the relation persists; the host removes the chair', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-helpers-'));
    dirs.push(dir);
    const clock = new FakeClock();
    const one = await setup({ persistence: createPersistence({ dataDir: dir }), clock });
    const a = await one.w.join('Ash', STAND.x, STAND.z);
    const b = await one.w.join('Birch', INSIDE.x, INSIDE.z);
    await makeHome(one.w, one.homes, a);
    await helper(one.w, one.homes, a, { action: 'invite', target: b });
    await helper(one.w, one.homes, b, { action: 'accept', profileId: pid(one.w, a) });
    const chair = await place(one.w, b, 'chair', -22, 20, 2);
    expect(chair).toMatchObject({ ok: true });
    const ida = pid(one.w, a);
    const idb = pid(one.w, b);
    await one.homes.flush();
    await one.w.persistence.flush();
    expect(await one.w.persistence.sql.query('SELECT owner_id, host_profile_id FROM build_pieces WHERE id = $1', [chair.pieceId])).toEqual([{ owner_id: idb, host_profile_id: ida }]);
    expect(await one.w.persistence.sql.query("SELECT count(*)::int AS n FROM build_pieces WHERE host_profile_id IS NULL")).toEqual([{ n: 9 }]);
    await one.w.close();

    const two = await setup({ persistence: createPersistence({ dataDir: dir }), clock });
    expect(two.w.building!.index.get(chair.pieceId!)).toMatchObject({ ownerId: idb, hostId: ida });
    expect(two.homes.helpers.list()).toEqual([expect.objectContaining({ ownerId: ida, helperId: idb })]);
    expect(two.homes.helpers.helpingOf(idb)).toHaveLength(1);
    // The snapshot carries the host ([…, params '', hostId]).
    const a2 = await two.w.join('Ash', STAND.x, STAND.z, (await two.w.persistence.profiles.get(ida))!);
    const snap = two.w.received(a2, 'build_snapshot') as { pieces: unknown[][] }[];
    const row = snap.flatMap((s) => s.pieces).find((r) => r[0] === chair.pieceId)!;
    expect(row.slice(10)).toEqual(['', ida]);
    expect(stateOf(two.w, a2)?.helpers).toEqual([expect.objectContaining({ profileId: idb, status: 'helping', name: 'Birch' })]);
    // The helper is not here; the host removes the chair.
    expect(await remove(two.w, a2, chair.pieceId!)).toMatchObject({ ok: true });
    await two.w.close();
  });
});

describe('migration 7 (home_helpers + build_pieces.host_profile_id)', { timeout: 60_000 }, () => {
  it('applies on a fresh DB and on a DB at 6; the list is read from the module', async () => {
    const ids = MIGRATIONS.map((m) => m.id);
    expect(ids).toEqual(ids.map((_, i) => i + 1));
    expect(MIGRATIONS.find((m) => m.id === 7)?.name).toBe('home_helpers');
    const fresh = await openDb({ dataDir: 'memory://' });
    expect(await migrate(fresh)).toEqual(ids);
    await fresh.query("INSERT INTO home_helpers (owner_profile_id, helper_profile_id, invited_at) VALUES ('o', 'h', 1)");
    expect(await fresh.query('SELECT world_id, accepted_at FROM home_helpers')).toEqual([{ world_id: 'default', accepted_at: null }]);
    await expect(fresh.query("INSERT INTO home_helpers (owner_profile_id, helper_profile_id, invited_at) VALUES ('o', 'h', 2)")).rejects.toThrow();
    await fresh.close();

    const old = await openDb({ dataDir: 'memory://' });
    expect(await migrate(old, MIGRATIONS.filter((m) => m.id <= 6))).toEqual([1, 2, 3, 4, 5, 6]);
    await old.query("INSERT INTO build_pieces (id, kind, variant, x2, z2, rot, level, y, owner_id, owner_name, created_at) VALUES ('p1', 'wall', 'white', 0, 0, 0, 0, 0, 'o', 'O', 1)");
    expect(await migrate(old)).toEqual(ids.filter((id) => id >= 7));
    expect(await migrate(old)).toEqual([]);
    expect(await old.query('SELECT id, host_profile_id FROM build_pieces')).toEqual([{ id: 'p1', host_profile_id: null }]);
    await old.query("INSERT INTO home_helpers (owner_profile_id, helper_profile_id, invited_at, accepted_at) VALUES ('o', 'h', 1, 2)");
    expect(await old.query('SELECT owner_profile_id, helper_profile_id, accepted_at FROM home_helpers')).toEqual([{ owner_profile_id: 'o', helper_profile_id: 'h', accepted_at: 2 }]);
    await old.close();
  });
});
