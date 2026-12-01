/**
 * Cycle 08w, Brief BL: lights to build, holiday pieces and snowmen — the server (server/src/building).
 * The weather service is faked: `setSeasonal` gets a mutable gate (shared `seasonalGate(cover, festive)`),
 * exactly as services.ts passes `weather.gate()`.
 *  - each new kind placed through `place`; forged holiday / snowman requests refused (holiday_only, needs_snow);
 *  - the snowman caps (3 per profile, 60 per world) and the piece cap;
 *  - melting: cover below 0.08 → every snowman gone within one tick check, one buildRemoved {by:'melt'} per
 *    room, others' pieces untouched; hysteresis; a restart with the snow gone → no snowmen at onRoomCreate;
 *  - a helper may place string lights on the host's wall.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { CONFIG, PIECES, seasonalGate, type BuildPlacePayload, type BuildRemovedPayload, type BuildResultPayload, type PieceKind, type SeasonalGate } from '@elsewhere/shared';
import { SEASONAL_CLOSED, createBuilding } from '../src/building/index.js';
import { createPersistence } from '../src/persistence/index.js';
import { FakeClock, makeWorld, type World } from './helpers.js';

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-seasonal-'));
  dirs.push(d);
  return d;
};

/** No rate limit in the way, a long reach (the builders do not walk). */
const OPTS = { rate: { capacity: 10_000, refillPerSecond: 10_000 }, range: 400 };
/** A flat 4 x 4 hut on the open meadow (server/test/helpers.test.ts HUT): wall lines x −25..−21, z 17..21. */
const HUT = { x0: -25, z0: 17, x1: -21, z1: 21 };
/** Open meadow by the Residential lane (shared/test/building.test.ts SITE: x −19..−11, z 15..23 buildable). */
const SITE = { x: -17, z: 19 };
/** Builders stand off the site. */
const STAND = { x: -15, z: 26 };

let req = 0;
async function place(w: World, sid: string, kind: PieceKind, x: number, z: number, rot = 0, level = 0, extra: Partial<BuildPlacePayload> = {}): Promise<BuildResultPayload> {
  const id = ++req;
  await w.building!.place(w.ctx, sid, { reqId: id, kind, variant: PIECES[kind].variants[0]!.id, x, z, rot, level, ...extra });
  return (w.received(sid, 'build_result') as BuildResultPayload[]).find((r) => r.reqId === id)!;
}
const kinds = (w: World, kind: PieceKind) => [...w.building!.index.all()].filter((p) => p.kind === kind);
const pid = (w: World, sid: string) => w.ctx.getProfile(sid)!.id;
/** Does the shared dynamic collider layer hold a collider of this piece near (x, z)? */
function hasCollider(w: World, id: string, x: number, z: number): boolean {
  const out = new Set<{ id: string }>();
  w.collision.dynamic.queryInto({ x, z }, 1, out as never);
  return [...out].some((c) => c.id.startsWith(`bp_${id}_`));
}

/** A world whose seasonal gate the test sets (`gate.value`). */
async function world(opts: { cover?: number; festive?: boolean; dataDir?: string; clock?: FakeClock; building?: Record<string, unknown> } = {}) {
  const w = await makeWorld({ building: { ...OPTS, ...opts.building }, ...(opts.dataDir ? { persistence: createPersistence({ dataDir: opts.dataDir }) } : {}), ...(opts.clock ? { clock: opts.clock } : {}) });
  const gate: { value: SeasonalGate } = { value: seasonalGate(opts.cover ?? 0.6, opts.festive ?? true) };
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
/** Advance past the 30-second check, tick, and wait for the melt it started. */
async function tickCheck(w: World) {
  w.clock.advance(30_001);
  w.building!.tick!(w.ctx, 50);
  await w.building!.meltSnowmen();
}

describe('Brief BL: placing the new pieces (server)', { timeout: 120_000 }, () => {
  it('each kind through place: string lights on a doorway, a lantern, a wreath, a holiday tree, a snowman', async () => {
    const { w } = await world();
    const a = await w.join('Ada', STAND.x, STAND.z);
    await hutWalls(w, a);
    const door = { x: HUT.x0 + 1, z: HUT.z1 };
    expect(await place(w, a, 'string_lights', door.x, door.z, 2)).toMatchObject({ ok: true });
    expect(await place(w, a, 'wall_lantern', door.x, door.z, 2)).toMatchObject({ ok: true });
    expect(await place(w, a, 'wreath', HUT.x0 + 1, HUT.z0, 2)).toMatchObject({ ok: true });
    expect(await place(w, a, 'wreath', door.x, door.z, 0)).toMatchObject({ ok: false, reason: 'mount_blocked' });
    expect(await place(w, a, 'holiday_tree', HUT.x0 + 2, HUT.z0 + 2)).toMatchObject({ ok: true }); // indoors
    expect(await place(w, a, 'snowman', SITE.x, SITE.z)).toMatchObject({ ok: true });
    const lights = kinds(w, 'string_lights')[0]!;
    expect(lights).toMatchObject({ x: door.x, z: door.z, rot: 2, level: 0 });
    // Broadcast like any piece; the snowman is solid on the ground (a collider in the shared layer).
    expect((w.received(a, 'build_placed') as unknown[]).length).toBe(8 + 5);
    expect(hasCollider(w, kinds(w, 'snowman')[0]!.id, SITE.x, SITE.z)).toBe(true);
  });

  it('forged requests outside the season: holiday_only, needs_snow (exact texts); lights stay placeable', async () => {
    const { w, gate } = await world({ cover: 0, festive: false });
    const a = await w.join('Ada', STAND.x, STAND.z);
    await hutWalls(w, a);
    expect(await place(w, a, 'wreath', HUT.x0 + 1, HUT.z0, 2)).toMatchObject({ ok: false, reason: 'holiday_only', message: 'Holiday pieces come out from 1 December to 6 January.' });
    expect(await place(w, a, 'holiday_tree', SITE.x, SITE.z)).toMatchObject({ ok: false, reason: 'holiday_only' });
    expect(await place(w, a, 'snowman', SITE.x, SITE.z)).toMatchObject({ ok: false, reason: 'needs_snow', message: 'A snowman needs snow on the ground.' });
    expect(await place(w, a, 'string_lights', HUT.x0 + 1, HUT.z0, 2)).toMatchObject({ ok: true });
    expect(await place(w, a, 'wall_lantern', HUT.x0 + 3, HUT.z0, 2)).toMatchObject({ ok: true });
    expect(kinds(w, 'wreath').length + kinds(w, 'holiday_tree').length + kinds(w, 'snowman').length).toBe(0);
    // Between the two thresholds there is not enough snow to build one (and none melt).
    gate.value = seasonalGate(0.2, false);
    expect(await place(w, a, 'snowman', SITE.x, SITE.z)).toMatchObject({ ok: false, reason: 'needs_snow' });
    gate.value = seasonalGate(CONFIG.weather.snowmanMinCover, false);
    expect(await place(w, a, 'snowman', SITE.x, SITE.z)).toMatchObject({ ok: true });
    // In the period the wreath goes up (beside the lantern: a different band); when the period ends it stays.
    gate.value = seasonalGate(0.6, true);
    expect(await place(w, a, 'wreath', HUT.x0 + 3, HUT.z0, 2)).toMatchObject({ ok: true });
    expect(await place(w, a, 'holiday_tree', SITE.x + 2, SITE.z)).toMatchObject({ ok: true });
    gate.value = seasonalGate(0.6, false);
    await tickCheck(w);
    expect(kinds(w, 'wreath')).toHaveLength(1);
    expect(kinds(w, 'holiday_tree')).toHaveLength(1);
  });

  it('snowman caps: the fourth is refused snowman_cap; the world cap; they count towards the piece cap', async () => {
    const { w } = await world();
    const a = await w.join('Ada', STAND.x, STAND.z);
    for (let i = 0; i < 3; i++) expect(await place(w, a, 'snowman', SITE.x - 2 + i * 2, SITE.z)).toMatchObject({ ok: true });
    expect(await place(w, a, 'snowman', SITE.x, SITE.z + 2)).toMatchObject({ ok: false, reason: 'snowman_cap', message: 'You have three snowmen already.' });
    // Other pieces still go; another builder still has three of their own.
    expect(await place(w, a, 'crate', SITE.x, SITE.z + 2)).toMatchObject({ ok: true });
    const b = await w.join('Bea', STAND.x + 1, STAND.z);
    expect(await place(w, b, 'snowman', SITE.x - 2, SITE.z + 4)).toMatchObject({ ok: true });

    // Piece cap: a builder at the cap gets player_cap for a snowman too (the piece caps come first).
    const { w: w2 } = await world({ building: { maxPerPlayer: 2 } });
    const c = await w2.join('Cal', STAND.x, STAND.z);
    expect(await place(w2, c, 'crate', SITE.x, SITE.z)).toMatchObject({ ok: true });
    expect(await place(w2, c, 'snowman', SITE.x + 2, SITE.z)).toMatchObject({ ok: true });
    expect(await place(w2, c, 'snowman', SITE.x + 4, SITE.z)).toMatchObject({ ok: false, reason: 'player_cap' });
  });

  it('world cap: the island holds 60 snowmen; the 61st is refused', async () => {
    const { w } = await world();
    const spots: { x: number; z: number }[] = [];
    for (let x = -19; x <= -11; x++) for (let z = 15; z <= 23; z++) spots.push({ x, z });
    let k = 0;
    const per = CONFIG.weather.snowmenPerProfile;
    for (let n = 0; n < CONFIG.weather.snowmenPerWorld / per; n++) {
      const s = await w.join(`B${n}`, STAND.x, STAND.z + 1);
      for (let i = 0; i < per; i++) {
        const sp = spots[k++]!;
        expect(await place(w, s, 'snowman', sp.x, sp.z), `snowman ${k} @${sp.x},${sp.z}`).toMatchObject({ ok: true });
      }
    }
    expect(kinds(w, 'snowman').length).toBe(CONFIG.weather.snowmenPerWorld);
    const late = await w.join('Late', STAND.x, STAND.z + 1);
    expect(await place(w, late, 'snowman', spots[k]!.x, spots[k]!.z)).toMatchObject({ ok: false, reason: 'snowman_cap', message: 'The island has all the snowmen it can hold.' });
  });

  it('a helper may place string lights on the host’s wall', async () => {
    const { w } = await world();
    const owner = await w.join('Ola', STAND.x, STAND.z);
    const helper = await w.join('Hal', STAND.x + 1, STAND.z);
    await hutWalls(w, owner);
    const home = { ownerId: pid(w, owner), room: { minX: HUT.x0, maxX: HUT.x1, minZ: HUT.z0, maxZ: HUT.z1 } };
    w.building!.setHelping((p) => (p === pid(w, helper) ? [home] : []));
    // Inside face of the north wall (rot 0 faces +z, into the hut).
    const r = await place(w, helper, 'string_lights', HUT.x0 + 1, HUT.z0, 0);
    expect(r).toMatchObject({ ok: true });
    expect(kinds(w, 'string_lights')[0]).toMatchObject({ ownerId: pid(w, helper), hostId: pid(w, owner) });
    // Without the helper relation, the owner's wall is not theirs to hang things on.
    w.building!.setHelping(null);
    expect(await place(w, helper, 'string_lights', HUT.x0 + 3, HUT.z0, 0)).toMatchObject({ ok: false, reason: 'not_your_support' });
  });
});

describe('Brief BL: snowmen melt (server)', { timeout: 120_000 }, () => {
  it('cover below 0.08: every snowman removed within one tick check; one buildRemoved {by:"melt"} per room; others’ pieces untouched', async () => {
    const { w, gate } = await world();
    const other = await w.openRoom('room-2');
    const a = await w.join('Ada', STAND.x, STAND.z);
    const b = await other.join('Bea', STAND.x + 1, STAND.z);
    await hutWalls(w, a);
    expect(await place(w, a, 'string_lights', HUT.x0 + 1, HUT.z0, 2)).toMatchObject({ ok: true });
    for (let i = 0; i < 2; i++) expect(await place(w, a, 'snowman', SITE.x + i * 2, SITE.z)).toMatchObject({ ok: true });
    expect(await place(other, b, 'snowman', SITE.x, SITE.z + 2)).toMatchObject({ ok: true });
    expect(await place(other, b, 'crate', SITE.x + 2, SITE.z + 2)).toMatchObject({ ok: true });
    const before = [...w.building!.index.all()].filter((p) => p.kind !== 'snowman').map((p) => p.id).sort();
    const snowmenAt = kinds(w, 'snowman');
    const snowmen = snowmenAt.map((p) => p.id).sort();
    for (const p of snowmenAt) expect(hasCollider(w, p.id, p.x, p.z)).toBe(true);
    expect(snowmen).toHaveLength(3);

    // Hysteresis: the cover drops but stays above 0.08 — nothing melts (and no more can be built).
    gate.value = seasonalGate(0.1, true);
    await tickCheck(w);
    expect(kinds(w, 'snowman')).toHaveLength(3);
    expect(w.received(a, 'build_removed')).toEqual([]);

    const events: unknown[] = [];
    const off = w.memory.subscribe((e) => events.push(e));
    gate.value = seasonalGate(0.05, true);
    // Not before the 30-second check comes round …
    w.building!.tick!(w.ctx, 50);
    await Promise.resolve();
    expect(kinds(w, 'snowman')).toHaveLength(3);
    // … then all at once, everywhere.
    await tickCheck(w);
    expect(kinds(w, 'snowman')).toHaveLength(0);
    for (const p of snowmenAt) expect(hasCollider(w, p.id, p.x, p.z)).toBe(false);
    const ra = w.received(a, 'build_removed') as BuildRemovedPayload[];
    const rb = other.received(b, 'build_removed') as BuildRemovedPayload[];
    expect(ra).toHaveLength(1);
    expect(rb).toHaveLength(1);
    expect(ra[0]!.by).toBe('melt');
    expect([...ra[0]!.ids].sort()).toEqual(snowmen);
    expect(rb[0]).toEqual(ra[0]);
    expect([...w.building!.index.all()].map((p) => p.id).sort()).toEqual(before);
    // Silent: no notice to anyone, no World Memory entry.
    expect(w.received(a, 'notice')).toEqual([]);
    expect(other.received(b, 'notice')).toEqual([]);
    off();
    expect(events).toEqual([]);
    // Nothing left to melt: the next check sends nothing.
    await tickCheck(w);
    expect(w.received(a, 'build_removed')).toHaveLength(1);
    // Removed from storage too.
    expect((await w.persistence.sql.query<{ n: number }>("SELECT count(*)::int AS n FROM build_pieces WHERE kind = 'snowman'"))[0]!.n).toBe(0);
  });

  it('no gate (null): snowmen never melt; a melt is never triggered by a client', async () => {
    const { w } = await world();
    const a = await w.join('Ada', STAND.x, STAND.z);
    expect(await place(w, a, 'snowman', SITE.x, SITE.z)).toMatchObject({ ok: true });
    w.building!.setSeasonal(null);
    await tickCheck(w);
    expect(kinds(w, 'snowman')).toHaveLength(1);
    // Not even through the owner's remove path does anything but the owner's own removal happen.
    expect(w.received(a, 'build_removed')).toEqual([]);
  });

  it('restart (new service, cover 0): the snowmen are gone when the first room opens', async () => {
    const dataDir = tmp();
    const clock = new FakeClock();
    {
      const { w } = await world({ dataDir, clock });
      const a = await w.join('Ada', STAND.x, STAND.z);
      await hutWalls(w, a);
      for (let i = 0; i < 3; i++) expect(await place(w, a, 'snowman', SITE.x + i * 2, SITE.z)).toMatchObject({ ok: true });
      expect(kinds(w, 'snowman')).toHaveLength(3);
      await w.close();
    }
    // The new process: the weather service says the snow is gone before any room exists (services.ts order).
    const w2 = await makeWorld({ building: OPTS, persistence: createPersistence({ dataDir }), clock });
    // (makeWorld opened its first room before a gate could be set: with no gate nothing melts.)
    expect(kinds(w2, 'snowman')).toHaveLength(3);
    w2.building!.setSeasonal(() => seasonalGate(0, true));
    const room = await w2.openRoom('after-restart');
    expect(kinds(w2, 'snowman')).toHaveLength(0);
    expect(kinds(w2, 'wall')).toHaveLength(6);
    const late = await room.join('Late', STAND.x, STAND.z);
    const snap = room.received(late, 'build_snapshot') as { pieces: unknown[] }[];
    expect(snap.reduce((n, c) => n + c.pieces.length, 0)).toBe(8);
    await w2.close();
  });
});

describe('Brief BL QA: the seasonal gate fails closed on the server', { timeout: 120_000 }, () => {
  /** A building service as services.ts makes it (seasonalRequired), on the test world's room. */
  async function required(w: World) {
    const b = createBuilding({ persistence: w.persistence, memory: w.memory, moderation: w.moderation, now: w.clock.now, collision: w.collision, options: OPTS, seasonalRequired: true });
    await b.load();
    await b.onRoomCreate!(w.ctx);
    return b;
  }
  async function placeWith(b: ReturnType<typeof createBuilding>, w: World, sid: string, kind: PieceKind, x: number, z: number): Promise<BuildResultPayload> {
    const id = ++req;
    w.clock.advance(2000);
    await b.place(w.ctx, sid, { reqId: id, kind, variant: PIECES[kind].variants[0]!.id, x, z, rot: 0, level: 0 });
    return (w.received(sid, 'build_result') as BuildResultPayload[]).find((r) => r.reqId === id)!;
  }

  it('required, before setSeasonal: holiday pieces and snowmen refused, other pieces placeable, nothing melts', async () => {
    const w = await makeWorld({ building: OPTS });
    const b = await required(w);
    const a = await w.join('Ada', STAND.x, STAND.z);
    expect(await placeWith(b, w, a, 'holiday_tree', SITE.x, SITE.z)).toMatchObject({ ok: false, reason: 'holiday_only' });
    expect(await placeWith(b, w, a, 'snowman', SITE.x, SITE.z)).toMatchObject({ ok: false, reason: 'needs_snow' });
    expect(await placeWith(b, w, a, 'crate', SITE.x, SITE.z)).toMatchObject({ ok: true });
    expect(await placeWith(b, w, a, 'plant_tall', SITE.x + 2, SITE.z)).toMatchObject({ ok: true });
    // A snowman placed while the gate worked does not melt when the gate goes away (missing = closed, never melts).
    b.setSeasonal(() => seasonalGate(0.6, true));
    expect(await placeWith(b, w, a, 'snowman', SITE.x + 4, SITE.z)).toMatchObject({ ok: true });
    b.setSeasonal(null);
    expect(await placeWith(b, w, a, 'snowman', SITE.x - 2, SITE.z)).toMatchObject({ ok: false, reason: 'needs_snow' });
    w.clock.advance(30_001);
    b.tick!(w.ctx, 50);
    await b.meltSnowmen();
    expect([...b.index.all()].filter((p) => p.kind === 'snowman')).toHaveLength(1);
    expect(SEASONAL_CLOSED).toEqual({ festive: false, snowOnGround: false, snowGone: false });
  });

  it('a throwing gate: seasonal kinds refused, no melt, the error logged once (not per message); recovers when the gate works again', async () => {
    const w = await makeWorld({ building: OPTS });
    const b = await required(w);
    const a = await w.join('Ada', STAND.x, STAND.z);
    b.setSeasonal(() => seasonalGate(0.6, true));
    expect(await placeWith(b, w, a, 'snowman', SITE.x, SITE.z)).toMatchObject({ ok: true });
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      let calls = 0;
      b.setSeasonal(() => {
        calls++;
        throw new Error('weather down');
      });
      for (let i = 0; i < 3; i++) {
        expect(await placeWith(b, w, a, 'holiday_tree', SITE.x + 2 + i * 2, SITE.z)).toMatchObject({ ok: false, reason: 'holiday_only' });
        expect(await placeWith(b, w, a, 'snowman', SITE.x + 2 + i * 2, SITE.z + 2)).toMatchObject({ ok: false, reason: 'needs_snow' });
      }
      expect(await placeWith(b, w, a, 'crate', SITE.x - 2, SITE.z)).toMatchObject({ ok: true });
      for (let i = 0; i < 3; i++) {
        w.clock.advance(30_001);
        b.tick!(w.ctx, 50);
        await b.meltSnowmen();
      }
      expect(calls).toBeGreaterThan(5);
      expect([...b.index.all()].filter((p) => p.kind === 'snowman')).toHaveLength(1); // a failing gate melts nothing
      expect(err.mock.calls.filter((c) => String(c[0]).includes('seasonal gate failed'))).toHaveLength(1);
      // The gate works again: one note, and the pieces are placeable as the gate says.
      b.setSeasonal(() => seasonalGate(0.6, true));
      expect(await placeWith(b, w, a, 'holiday_tree', SITE.x + 2, SITE.z)).toMatchObject({ ok: true });
      expect(warn.mock.calls.filter((c) => String(c[0]).includes('seasonal gate recovered'))).toHaveLength(1);
    } finally {
      err.mockRestore();
      warn.mockRestore();
    }
  });

  it('not required (tests, tools): no gate set = not enforced, as before', async () => {
    const w = await makeWorld({ building: OPTS });
    const a = await w.join('Ada', STAND.x, STAND.z);
    expect(await place(w, a, 'snowman', SITE.x, SITE.z)).toMatchObject({ ok: true });
    expect(await place(w, a, 'holiday_tree', SITE.x + 2, SITE.z)).toMatchObject({ ok: true });
  });
});
