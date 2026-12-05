/**
 * Brief LD (cycle 07): the Loft ladder on the server.
 *
 * Drives the REAL `WorldRoom.handleInteract` / `handleMove` / `onJoin` and the REAL
 * `WorldRoom.createContext().teleport` (the level-aware teleport) on a stand-in room `this`, over the
 * test harness's real services and the REAL building service (`place`, `remove`, `interact`'s ladder
 * branch, `relocateStranded`, `unstuck`). The room's stairs list is fed from the piece index on every
 * build change, as WorldRoom.onCreate does. `Date.now` is pinned (the climb rate and move budget).
 * Fixtures: shared/test/ladderFixture.ts (the 4 x 4 m loft room), shared/test/stairsFixture.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONFIG,
  LADDER_CLIMB_MS,
  LADDER_TEXT,
  PIECES,
  S2C,
  SPAWN_POINTS,
  STAIRS_TEXT,
  cachedLevelWorlds,
  dist,
  groundHeight,
  isWalkable,
  levelMove,
  pieceColliders,
  pieceInteractId,
  setStairsEnabled,
  stairsOf,
  type PieceRecord,
  type StairsPlacement,
  type Vec2,
} from '@elsewhere/shared';
import type { StoredProfile } from '../src/persistence/index.js';
import type { RoomContext } from '../src/rooms/RoomContext.js';
import { WorldRoom } from '../src/rooms/WorldRoom.js';
import { makeWorld, type World } from './helpers.js';
import { BASE, H, LADDER, SPOTS, loftRoom } from '../../shared/test/ladderFixture.js';
import { FLIGHT_A, piece, stairsHouse } from '../../shared/test/stairsFixture.js';

const MOVE_BUDGET_CAP = CONFIG.movement.runSpeed * 0.6 + CONFIG.movement.distanceSlack;
const R = CONFIG.movement.playerRadius;

let now = 1_800_000_000_000;
beforeEach(() => {
  now = 1_800_000_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
});
const open = new Set<{ close(): Promise<void> }>();
afterEach(async () => {
  vi.restoreAllMocks();
  setStairsEnabled(true);
  for (const t of open) await t.close();
  open.clear();
});

interface Out {
  to: string;
  type: string;
  payload: Record<string, unknown>;
}

async function ladderWorld(opts: { enabled?: boolean } = {}) {
  const w = await makeWorld({ building: true });
  const b = w.building!;
  const up = { enabled: opts.enabled ?? true, stairs: [] as readonly StairsPlacement[] };
  setStairsEnabled(up.enabled);
  b.onChange(() => void (up.stairs = stairsOf(b.index)));
  const add = (pieces: PieceRecord[]) => {
    for (const p of pieces) {
      b.index.add(p);
      const c = pieceColliders(p);
      if (c.length) w.collision.dynamic.set(p.id, c);
    }
    up.stairs = stairsOf(b.index);
  };
  const out: Out[] = [];
  const moves = new Map<string, { lastAt: number; budget: number; seq: number }>();
  const sendTo = (to: string, type: string, payload: unknown) => void out.push({ to, type, payload: payload as Out['payload'] });
  const self: Record<string, unknown> = { state: w.state, moves, dirtyPos: new Set<string>(), svc: { interactions: w.interactions, building: b, activities: w.activities }, sendTo, upstairs: up };
  // The REAL room context's teleport (level-aware), over the harness's context for everything else.
  const real = (WorldRoom.prototype as unknown as { createContext: () => RoomContext }).createContext.call(self);
  const ctx: RoomContext = Object.create(w.ctx, { teleport: { value: real.teleport } });
  self.ctx = ctx;
  const proto = WorldRoom.prototype as unknown as { handleMove: (sid: string, m: unknown) => void; handleInteract: (sid: string, m: unknown) => Promise<void> };
  const seq = new Map<string, number>();
  const join = async (name: string, at: Vec2) => {
    const sid = await w.join(name, at.x, at.z);
    moves.set(sid, { lastAt: Date.now(), budget: MOVE_BUDGET_CAP, seq: 0 });
    seq.set(sid, 0);
    return sid;
  };
  const walkTo = (sid: string, to: Vec2) => {
    const p = w.state.players.get(sid)!;
    for (let i = 0; i < 300; i++) {
      const d = dist({ x: p.x, z: p.z }, to);
      if (d < 0.05) return;
      const k = Math.min(1, 0.2 / d);
      now += Math.round(1000 / CONFIG.movement.sendRateHz);
      const n = (seq.get(sid) ?? 0) + 1;
      seq.set(sid, n);
      const target = { x: p.x + (to.x - p.x) * k, z: p.z + (to.z - p.z) * k };
      const claim = up.enabled ? levelMove(cachedLevelWorlds(b.index, up.stairs), up.stairs, p.level, { x: p.x, z: p.z }, target, R).level : 0;
      proto.handleMove.call(self, sid, { ...target, rot: 0, anim: 'walk', seq: n, level: claim });
    }
    throw new Error(`did not reach ${to.x},${to.z} (at ${p.x.toFixed(2)},${p.z.toFixed(2)} level ${p.level})`);
  };
  const place = async (sid: string, at: { x: number; z: number; rot: number; level: number }, kind = 'ladder') => {
    const before = w.received(sid, S2C.buildResult).length;
    await b.place(w.ctx, sid, { reqId: 1, kind: kind as never, variant: PIECES[kind as 'ladder'].variants[0]!.id, ...at });
    return w.received(sid, S2C.buildResult).slice(before).at(-1) as { ok: boolean; reason?: string; message?: string; pieceId?: string };
  };
  const remove = async (sid: string, id: string) => {
    const before = w.received(sid, S2C.buildResult).length;
    await b.remove(w.ctx, sid, { reqId: 2, id });
    return w.received(sid, S2C.buildResult).slice(before).at(-1) as { ok: boolean; reason?: string };
  };
  const results = (sid: string) => out.filter((o) => o.to === sid && o.type === S2C.interactResult).map((o) => o.payload);
  const interact = async (sid: string, id: unknown) => {
    await proto.handleInteract.call(self, sid, { id });
    return results(sid).at(-1);
  };
  let closed = false;
  const handle = {
    w,
    b,
    up,
    out,
    ctx,
    add,
    join,
    walkTo,
    place,
    remove,
    interact,
    /** Both clocks: Date.now (the room's move budget) and the services' clock (the climb rate). */
    wait(ms: number) {
      now += ms;
      w.clock.advance(ms);
    },
    corrections: (sid: string) => out.filter((o) => o.to === sid && o.type === 'correction').map((o) => o.payload),
    profileId: (sid: string) => w.ctx.getProfile(sid)!.id,
    async close() {
      if (closed) return;
      closed = true;
      await w.close();
    },
  };
  open.add(handle);
  return handle;
}
type T = Awaited<ReturnType<typeof ladderWorld>>;
const notices = (w: World, sid: string) => w.received(sid, 'notice') as { code?: string; text: string }[];
const lastNotice = (t: T, sid: string) => notices(t.w, sid).at(-1)?.text;

/** The loft room (rot 0) staged for `owner`, its ladder placed through the real building service, and B at the ladder's foot. */
async function loft(opts: { enabled?: boolean } = {}) {
  const t = await ladderWorld(opts);
  const owner = await t.join('Owner', { x: -17.5, z: 1.5 });
  t.add(loftRoom({ owner: t.profileId(owner) }));
  const placed = await t.place(owner, LADDER[0]!);
  const ladderId = placed.pieceId!;
  const visitor = await t.join('Visitor', SPOTS[0]!.bottom);
  const v = t.w.state.players.get(visitor)!;
  return { t, owner, visitor, v, placed, ladderId, id: pieceInteractId(ladderId ?? 'none') };
}
const at = (p: { x: number; z: number }, q: { x: number; z: number }, eps = 0.01) => Math.hypot(p.x - q.x, p.z - q.z) < eps;

describe('LD: climbing up and down', { timeout: 120_000 }, () => {
  it('placed through the real path; B climbs up (level 1, the top spot, the floor height, a climb correction) and down again', async () => {
    const { t, visitor, v, placed, id } = await loft();
    expect(placed).toMatchObject({ ok: true });
    expect(await t.interact(visitor, id)).toMatchObject({ id, ok: true });
    expect(v.level).toBe(1);
    expect(at(v, SPOTS[0]!.top)).toBe(true);
    expect(v.y).toBeCloseTo(BASE + H, 4);
    expect(t.corrections(visitor).at(-1)).toMatchObject({ reason: 'climb', level: 1, x: v.x, z: v.z });
    // Upstairs B walks about on the upper floor with the ordinary moves (no corrections).
    const before = t.corrections(visitor).length;
    t.walkTo(visitor, { x: -17, z: 2 });
    t.walkTo(visitor, SPOTS[0]!.top);
    expect(v.level).toBe(1);
    expect(t.corrections(visitor).length).toBe(before);
    t.wait(LADDER_CLIMB_MS + 10);
    expect(await t.interact(visitor, id)).toMatchObject({ ok: true });
    expect(v.level).toBe(0);
    expect(at(v, SPOTS[0]!.bottom)).toBe(true);
    expect(v.y).toBeCloseTo(groundHeight(v.x, v.z), 5);
    const c = t.corrections(visitor).at(-1)!;
    expect(c).toMatchObject({ reason: 'climb' });
    expect(c.level).toBeUndefined();
  });
});

describe('LD: climbs the server refuses', { timeout: 120_000 }, () => {
  it('out of range', async () => {
    const { t, visitor, v, id } = await loft();
    t.walkTo(visitor, { x: -17, z: 2.4 });
    expect(await t.interact(visitor, id)).toMatchObject({ ok: false, error: 'too_far' });
    expect(v.level).toBe(0);
  });
  it('from the wrong level (a player on another storey)', async () => {
    const { t, visitor, v, id } = await loft();
    v.level = 2;
    expect(await t.interact(visitor, id)).toMatchObject({ ok: false, error: 'too_far' });
    expect(v.level).toBe(2);
  });
  it('the destination occupied: someone standing at the top spot', async () => {
    const { t, visitor, v, id } = await loft();
    const c = await t.join('Climber', SPOTS[0]!.bottom);
    expect(await t.interact(c, id)).toMatchObject({ ok: true });
    expect(t.w.state.players.get(c)!.level).toBe(1);
    expect(await t.interact(visitor, id)).toMatchObject({ ok: false, error: 'occupied' });
    expect(lastNotice(t, visitor)).toBe(LADDER_TEXT.occupied);
    expect(v.level).toBe(0);
    // Someone on the GROUND under the landing does not block the top spot (another storey).
    t.walkTo(c, { x: -17, z: 2.5 });
    expect(await t.interact(visitor, id)).toMatchObject({ ok: true });
  });
  it('the destination blocked by a piece (a chair dropped at the top by an admin seed)', async () => {
    const { t, visitor, v, id, owner } = await loft();
    t.add([piece('chair', SPOTS[0]!.top.x, SPOTS[0]!.top.z, 0, 1, BASE + H, t.profileId(owner))]);
    expect(await t.interact(visitor, id)).toMatchObject({ ok: false, error: 'forbidden' });
    expect(lastNotice(t, visitor)).toBe(LADDER_TEXT.blocked);
    expect(v.level).toBe(0);
  });
  it('forged ids: unknown pieces, non-ladder pieces, junk', async () => {
    const { t, visitor, v } = await loft();
    const wall = [...t.b.index.all()].find((p) => p.kind === 'wall')!;
    expect(await t.interact(visitor, pieceInteractId('nope'))).toMatchObject({ ok: false, error: 'not_found' });
    expect(await t.interact(visitor, pieceInteractId(wall.id))).toMatchObject({ ok: false, error: 'not_found' });
    expect(await t.interact(visitor, 42)).toMatchObject({ ok: false, error: 'not_found' });
    expect(await t.interact(visitor, { id: 'x' })).toMatchObject({ ok: false, error: 'not_found' });
    expect(v.level).toBe(0);
  });
  it('a missing landing: refused with its text', async () => {
    const { t, visitor, v, id } = await loft();
    const tile = [...t.b.index.all()].find((p) => p.kind === 'floor' && p.level === 1 && p.x === -19 && p.z === 2)!;
    t.b.index.remove(tile.id);
    expect(await t.interact(visitor, id)).toMatchObject({ ok: false, error: 'forbidden' });
    expect(lastNotice(t, visitor)).toBe(LADDER_TEXT.noLanding);
    expect(v.level).toBe(0);
  });
  it('the rate limit: one climb per climb (0.6 s) holds against a burst', async () => {
    const { t, visitor, v, id } = await loft();
    expect(await t.interact(visitor, id)).toMatchObject({ ok: true });
    for (let i = 0; i < 5; i++) {
      t.wait(100);
      expect(await t.interact(visitor, id)).toMatchObject({ ok: false, error: 'cooldown' });
      expect(v.level).toBe(1);
    }
    t.wait(200);
    expect(await t.interact(visitor, id)).toMatchObject({ ok: true });
    expect(v.level).toBe(0);
  });
  it('BUILD_UPSTAIRS off: placing refused ("Ladders are switched off"), climbing refused, everyone on the ground', async () => {
    const { t, visitor, v, id, owner, ladderId } = await loft();
    setStairsEnabled(false);
    t.up.enabled = false;
    expect(await t.interact(visitor, id)).toMatchObject({ ok: false, error: 'forbidden' });
    expect(lastNotice(t, visitor)).toBe(LADDER_TEXT.off);
    expect(v.level).toBe(0);
    expect(t.b.index.get(ladderId)).toBeDefined(); // the existing ladder stays (and renders)
    expect(await t.remove(owner, ladderId)).toMatchObject({ ok: true });
    expect(await t.place(owner, LADDER[0]!)).toMatchObject({ ok: false, message: LADDER_TEXT.off });
    // Even a teleport naming a storey lands on the ground with the switch off.
    t.ctx.teleport(visitor, SPOTS[0]!.top.x, SPOTS[0]!.top.z, 'climb', 1);
    expect(v.level).toBe(0);
  });
});

describe('LD: nobody is trapped upstairs', { timeout: 120_000 }, () => {
  it('removing the ladder with B upstairs and no stairs: B helped down to its foot with the notice; the removal succeeded', async () => {
    const { t, owner, visitor, v, id, ladderId } = await loft();
    expect(await t.interact(visitor, id)).toMatchObject({ ok: true });
    t.walkTo(visitor, { x: -17, z: 2 });
    expect(v.level).toBe(1);
    expect(await t.remove(owner, ladderId)).toMatchObject({ ok: true });
    expect(t.b.index.get(ladderId)).toBeUndefined();
    expect(v.level).toBe(0);
    expect(dist(v, SPOTS[0]!.bottom)).toBeLessThan(0.5);
    expect(isWalkable({ x: v.x, z: v.z }, R)).toBe(true);
    expect(v.y).toBeCloseTo(groundHeight(v.x, v.z), 5);
    expect(notices(t.w, visitor)).toContainEqual(expect.objectContaining({ code: 'helped_down', text: STAIRS_TEXT.helpedDown }));
  });
  it('removing the landing under B: never refused; B helped down to the ladder’s foot', async () => {
    const { t, owner, visitor, v, id } = await loft();
    expect(await t.interact(visitor, id)).toMatchObject({ ok: true });
    const tile = [...t.b.index.all()].find((p) => p.kind === 'floor' && p.level === 1 && p.x === -19 && p.z === 2)!;
    expect(await t.remove(owner, tile.id)).toMatchObject({ ok: true });
    expect(v.level).toBe(0);
    expect(dist(v, SPOTS[0]!.bottom)).toBeLessThan(0.5);
    expect(lastNotice(t, visitor)).toBe(STAIRS_TEXT.helpedDown);
  });
  it('with stairs too: removing the ladder leaves B upstairs (a flight down remains)', async () => {
    const t = await ladderWorld();
    const owner = await t.join('Owner', { x: -16, z: -1 });
    const me = t.profileId(owner);
    // The stairs house with a level-1 tile left out in its south-east corner for a ladder against the south wall.
    t.add(stairsHouse({ owner: me }).filter((p) => !(p.kind === 'floor' && p.level === 1 && p.x === -15 && p.z === -2)));
    t.add([piece('stairs', FLIGHT_A.x, FLIGHT_A.z, FLIGHT_A.rot, 0, BASE + PIECES.floor.h, me)]);
    const lad = await t.place(owner, { x: -15, z: -2.5, rot: 0, level: 0 });
    expect(lad).toMatchObject({ ok: true });
    const visitor = await t.join('Visitor', { x: -15, z: -1.7 });
    const v = t.w.state.players.get(visitor)!;
    expect(await t.interact(visitor, pieceInteractId(lad.pieceId!))).toMatchObject({ ok: true });
    expect(v.level).toBe(1);
    expect(await t.remove(owner, lad.pieceId!)).toMatchObject({ ok: true });
    expect(v.level).toBe(1);
    expect(notices(t.w, visitor).filter((n) => n.code === 'helped_down')).toEqual([]);
  });
  it('Unstuck from upstairs (reached by ladder): the Town Square, level 0', async () => {
    const { t, visitor, v, id } = await loft();
    expect(await t.interact(visitor, id)).toMatchObject({ ok: true });
    t.b.unstuck(t.ctx, visitor);
    expect(v.level).toBe(0);
    expect(Math.min(...SPAWN_POINTS.map((s) => dist(s.position, { x: v.x, z: v.z })))).toBeLessThan(2);
    expect(t.corrections(visitor).at(-1)!.level).toBeUndefined();
  });
  it('ctx.teleport without a level still puts you on the ground (level 0, ground height, no level in the correction)', async () => {
    const { t, visitor, v, id } = await loft();
    expect(await t.interact(visitor, id)).toMatchObject({ ok: true });
    t.ctx.teleport(visitor, -18, 6);
    expect(v.level).toBe(0);
    expect(v.y).toBeCloseTo(groundHeight(-18, 6), 5);
    expect(t.corrections(visitor).at(-1)).toEqual({ x: -18, z: 6, y: v.y, seq: 0, reason: 'teleport' });
  });
});

/** The REAL WorldRoom.onJoin on a stand-in room; resolves to the new player's state. */
async function rejoin(t: T, profile: StoredProfile, name: string) {
  const w = t.w;
  const self = {
    state: w.state,
    moves: new Map(),
    profiles: new Map(),
    joinedAt: new Map(),
    joinCounter: 0,
    roomId: 'test',
    upstairs: { enabled: t.up.enabled, stairs: stairsOf(t.b.index) },
    ctx: w.ctx,
    svc: { persistence: w.persistence, hooks: [], collective: w.collective, moderation: w.moderation, chat: w.chat, building: t.b, memory: w.memory },
    sendTo: () => undefined,
  };
  await (WorldRoom.prototype as unknown as { onJoin: (c: unknown, o: unknown) => Promise<void> }).onJoin.call(self, { sessionId: name, auth: { profile } }, {});
  return w.state.players.get(name)!;
}

describe('LD: restart / reconnect', { timeout: 120_000 }, () => {
  it('saved upstairs: resumes there while the ladder is a way down; with the ladder gone, on the ground', async () => {
    const { t, owner, visitor, v, id, ladderId } = await loft();
    expect(await t.interact(visitor, id)).toMatchObject({ ok: true });
    t.walkTo(visitor, { x: -17, z: 2 });
    const profile = t.w.ctx.getProfile(visitor)!;
    const saved = { x: Math.round(v.x * 100) / 100, z: Math.round(v.z * 100) / 100, level: 1 };
    await t.w.persistence.profiles.savePosition(profile.id, saved, now);
    const stored = (await t.w.persistence.profiles.get(profile.id))!;
    const back = await rejoin(t, stored, 'rejoin_a');
    expect([back.level, back.x, back.z]).toEqual([1, saved.x, saved.z]);
    expect(back.y).toBeCloseTo(BASE + H, 4);
    t.w.state.players.delete('rejoin_a');
    // The ladder removed while they were away: resume on the ground, on a walkable spot near the house.
    t.w.state.players.delete(visitor);
    expect(await t.remove(owner, ladderId)).toMatchObject({ ok: true });
    const down = await rejoin(t, stored, 'rejoin_b');
    expect(down.level).toBe(0);
    expect(dist(down, saved)).toBeLessThan(12);
    expect(isWalkable({ x: down.x, z: down.z }, R)).toBe(true);
    expect(down.y).toBeCloseTo(groundHeight(down.x, down.z), 5);
  });
});
