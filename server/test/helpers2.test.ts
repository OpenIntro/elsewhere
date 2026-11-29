/**
 * Help build my home, stage 2 (cycle 06, Brief H2) over the real services and PGlite: an accepted helper
 * furnishes the owner's floors in a house on a stone foundation. No server code changed for it — the
 * shared rule (supportsOf / validatePlacement / helperMayPlace) decides, the stored `host_profile_id`
 * comes from the validation result, and the cascade and stand-up-on-cascade already cover the new edge:
 *  - removing an owner floor whose helper chair is occupied stands the sitter up and removes both;
 *  - forged helper furniture on another player's floor → refused (and a forged `hostId` is ignored);
 *  - hosts survive a restart (and the host's tile still takes the helper's bed afterwards).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { HELPER_REFUSAL_TEXT, PIECES, foundationOf, type BuildPlacePayload, type BuildResultPayload, type HomeHelperPayload, type NoticePayload, type PieceKind } from '@elsewhere/shared';
import { createHomes, linkModeration, type HomesService } from '../src/homes/index.js';
import { createPersistence, type PersistenceService } from '../src/persistence/index.js';
import { FakeClock, makeWorld, type World } from './helpers.js';

const gen = { capacity: 1000, refillPerSecond: 1000 };
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

/** The stage 1 sloped site: a 4 x 4 hut on a stone foundation, wall lines x −54..−50, z 2..6, doorway (−53, 6). */
const HUT = { x0: -54, z0: 2, x1: -50, z1: 6, x: -52, z: 4 };
const STAND = { x: -52, z: 8 };
const INSIDE = { x: -52, z: 4.5 };
const TILES: [number, number][] = [
  [-53, 3],
  [-51, 3],
  [-53, 5],
  [-51, 5],
];

let req = 0;
async function place(w: World, sid: string, kind: PieceKind, x: number, z: number, rot = 0, level = 0, extra: Partial<BuildPlacePayload> & Record<string, unknown> = {}): Promise<BuildResultPayload> {
  await w.building!.place(w.ctx, sid, { reqId: ++req, kind, variant: PIECES[kind].variants[0]!.id, x, z, rot, level, ...extra } as BuildPlacePayload);
  const all = w.received(sid, 'build_result') as BuildResultPayload[];
  return all[all.length - 1]!;
}
async function remove(w: World, sid: string, id: string): Promise<BuildResultPayload> {
  await w.building!.remove(w.ctx, sid, { reqId: ++req, id });
  const all = w.received(sid, 'build_result') as BuildResultPayload[];
  return all[all.length - 1]!;
}
const pieceAt = (w: World, kind: PieceKind, x: number, z: number, level = 0) => [...w.building!.index.all()].find((p) => p.kind === kind && p.x === x && p.z === z && p.level === level)!;
const pid = (w: World, sid: string) => w.ctx.getProfile(sid)!.id;

async function setup(opts: { persistence?: PersistenceService; clock?: FakeClock } = {}) {
  const w = await makeWorld({ building: { rate: gen }, ...(opts.persistence ? { persistence: opts.persistence } : {}), ...(opts.clock ? { clock: opts.clock } : {}) });
  const homes = createHomes({ persistence: w.persistence, memory: w.memory, moderation: w.moderation, building: w.building!, now: w.clock.now, rate: gen, helperRate: gen });
  linkModeration(w.moderation, homes);
  w.hooks.push(homes);
  await homes.onRoomCreate!(w.ctx);
  return { w, homes };
}
async function helper(w: World, h: HomesService, sid: string, m: HomeHelperPayload) {
  await h.helpers.handle(w.ctx, sid, m);
  const all = w.received(sid, 'home_helper_result') as { ok: boolean }[];
  return all[all.length - 1]!;
}

/** A's propped hut with its floor tiles and roof, made A's home; B invited and accepted. */
async function proppedHome(w: World, homes: HomesService, a: string, b: string, tiles = TILES) {
  const b0 = HUT;
  const segs: [PieceKind, number, number, number][] = [
    ['wall', b0.x0 + 1, b0.z0, 0],
    ['wall', b0.x0 + 3, b0.z0, 0],
    ['wall', b0.x0, b0.z0 + 1, 1],
    ['wall', b0.x0, b0.z0 + 3, 1],
    ['wall', b0.x1, b0.z0 + 1, 1],
    ['wall', b0.x1, b0.z0 + 3, 1],
    ['doorway', b0.x0 + 1, b0.z1, 0],
    ['wall_window', b0.x0 + 3, b0.z1, 0],
  ];
  for (const [k, x, z, rot] of segs) expect(await place(w, a, k, x, z, rot), `${k} ${x},${z}`).toMatchObject({ ok: true });
  for (const [x, z] of tiles) expect(await place(w, a, 'floor', x, z), `floor ${x},${z}`).toMatchObject({ ok: true });
  expect(await place(w, a, 'house_roof', b0.x, b0.z, 0, 1, { params: { w: 4, d: 4, style: 'gable', pitch: 1 } })).toMatchObject({ ok: true });
  const door = pieceAt(w, 'doorway', b0.x0 + 1, b0.z1);
  // The walls stand on a stone foundation (the slope).
  expect(foundationOf(door).height).toBeGreaterThan(0.05);
  await homes.set(w.ctx, a, { pieceId: door.id });
  expect(homes.get(pid(w, a))).toBeDefined();
  expect(await helper(w, homes, a, { action: 'invite', target: b })).toMatchObject({ ok: true });
  expect(await helper(w, homes, b, { action: 'accept', profileId: pid(w, a) })).toMatchObject({ ok: true });
  expect(homes.helpers.helpingOf(pid(w, b))).toHaveLength(1);
  return { door };
}

describe('helpers stage 2: furnishing a propped house', { timeout: 60_000 }, () => {
  it('removing an owner floor whose helper chair is occupied stands the sitter up and removes both; the helper is told', async () => {
    const { w, homes } = await setup();
    const a = await w.join('Ash', STAND.x, STAND.z);
    const b = await w.join('Birch', STAND.x + 1, STAND.z);
    await proppedHome(w, homes, a, b);
    w.move(b, INSIDE.x, INSIDE.z);
    // On bare slope it would be refused; on A's tile it is hosted furniture.
    const chair = await place(w, b, 'chair', -53, 3, 2);
    expect(chair).toMatchObject({ ok: true });
    const tile = pieceAt(w, 'floor', -53, 3);
    const piece = w.building!.index.get(chair.pieceId!)!;
    expect(piece).toMatchObject({ ownerId: pid(w, b), hostId: pid(w, a) });
    expect(piece.y).toBeGreaterThan(tile.y);
    // B sits on it.
    expect(await w.interact(b, `bp:${chair.pieceId!}`)).toMatchObject({ ok: true });
    expect(w.ctx.getPlayer(b)!.seat).not.toBe('');
    // B can't remove A's tile; A can, and both go: B is stood up first.
    expect(await remove(w, b, tile.id)).toMatchObject({ ok: false, reason: 'not_owner' });
    expect(await remove(w, a, tile.id)).toMatchObject({ ok: true });
    expect(w.building!.index.get(tile.id)).toBeUndefined();
    expect(w.building!.index.get(chair.pieceId!)).toBeUndefined();
    expect(w.ctx.getPlayer(b)!.seat).toBe('');
    const removed = w.received(b, 'build_removed') as { ids: string[] }[];
    expect(removed[removed.length - 1]!.ids.sort()).toEqual([tile.id, chair.pieceId!].sort());
    const notes = w.received(b, 'notice') as NoticePayload[];
    expect(notes.some((n) => n.code === 'build_cascade' && /Ash took down a floor that held one of your pieces/.test(n.text))).toBe(true);
    expect(await w.persistence.sql.query('SELECT id FROM build_pieces WHERE id = ANY($1::text[])', [[tile.id, chair.pieceId!]])).toEqual([]);
    await w.close();
  });

  it('forged helper furniture on another player’s floor → refused; bare slope → refused; a forged hostId is ignored', async () => {
    const { w, homes } = await setup();
    const a = await w.join('Ash', STAND.x, STAND.z);
    const b = await w.join('Birch', STAND.x + 1, STAND.z);
    const d = await w.join('Dune', STAND.x - 1, STAND.z);
    // A leaves the south-east tile out; D lays a tile of their own there.
    await proppedHome(w, homes, a, b, TILES.slice(0, 3));
    for (const s of [b, d]) w.move(s, INSIDE.x, INSIDE.z);
    const bare = await place(w, b, 'bed', -51, 5.5, 0);
    expect(bare).toMatchObject({ ok: false, reason: 'unsupported', message: HELPER_REFUSAL_TEXT.helper_propped });
    expect(await place(w, d, 'floor', -51, 5)).toMatchObject({ ok: true });
    const onD = await place(w, b, 'chair', -51, 5, 0);
    expect(onD).toMatchObject({ ok: false, reason: 'unsupported', message: HELPER_REFUSAL_TEXT.helper_propped });
    const onDLamp = await place(w, b, 'table_lamp', -51.5, 4.5, 0);
    expect(onDLamp).toMatchObject({ ok: false, message: HELPER_REFUSAL_TEXT.helper_propped });
    // A forged hostId in the payload means nothing: hosts come from the rule only.
    const forged = await place(w, d, 'chair', -53, 3, 0, 0, { hostId: pid(w, a) });
    expect(forged).toMatchObject({ ok: true });
    expect(w.building!.index.get(forged.pieceId!)!.hostId).toBeUndefined();
    // Half on A's tile, half on D's: refused too (the whole footprint must be on the owner's floor).
    expect(await place(w, b, 'rug', -51, 3.5, 0)).toMatchObject({ ok: false, message: HELPER_REFUSAL_TEXT.helper_propped });
    // On A's own tiles: hosted.
    const rug = await place(w, b, 'rug', -51, 3, 1);
    expect(rug).toMatchObject({ ok: true });
    expect(w.building!.index.get(rug.pieceId!)).toMatchObject({ hostId: pid(w, a) });
    // A helper's ground wall / roof on the owner's floor: still refused.
    expect(await place(w, b, 'half_wall', -52, 3, 1)).toMatchObject({ ok: false, message: HELPER_REFUSAL_TEXT.helper_ground });
    expect(await place(w, b, 'chimney', -53, 3, 0, 1)).toMatchObject({ ok: false, message: HELPER_REFUSAL_TEXT.helper_roof });
    await w.close();
  });

  it('hosts survive a restart; the host’s tile still takes the helper’s bed with it afterwards', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-helpers2-'));
    dirs.push(dir);
    const clock = new FakeClock();
    const one = await setup({ persistence: createPersistence({ dataDir: dir }), clock });
    const a = await one.w.join('Ash', STAND.x, STAND.z);
    const b = await one.w.join('Birch', -51, 3);
    await proppedHome(one.w, one.homes, a, b);
    const bed = await place(one.w, b, 'bed', -53, 3.5, 0);
    expect(bed).toMatchObject({ ok: true });
    const rug = await place(one.w, b, 'rug', -51, 4.5, 1);
    expect(rug).toMatchObject({ ok: true });
    const ida = pid(one.w, a);
    const idb = pid(one.w, b);
    await one.homes.flush();
    await one.w.persistence.flush();
    expect(await one.w.persistence.sql.query('SELECT owner_id, host_profile_id FROM build_pieces WHERE id = ANY($1::text[]) ORDER BY id', [[bed.pieceId, rug.pieceId]])).toEqual([
      { owner_id: idb, host_profile_id: ida },
      { owner_id: idb, host_profile_id: ida },
    ]);
    await one.w.close();

    const two = await setup({ persistence: createPersistence({ dataDir: dir }), clock });
    for (const id of [bed.pieceId!, rug.pieceId!]) expect(two.w.building!.index.get(id)).toMatchObject({ ownerId: idb, hostId: ida });
    const a2 = await two.w.join('Ash', STAND.x, STAND.z, (await two.w.persistence.profiles.get(ida))!);
    const tile = pieceAt(two.w, 'floor', -53, 3);
    // The helper is away; the host's tile takes the hosted bed; the host removes the rug.
    expect(await remove(two.w, a2, tile.id)).toMatchObject({ ok: true });
    expect(two.w.building!.index.get(bed.pieceId!)).toBeUndefined();
    expect(await remove(two.w, a2, rug.pieceId!)).toMatchObject({ ok: true });
    await two.w.close();
  });
});
