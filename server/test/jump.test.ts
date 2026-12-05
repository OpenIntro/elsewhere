/**
 * Brief JP (cycle 07): jumping on the server.
 *
 * Drives the REAL `WorldRoom.handleJump` / `handleMove` (and its perched branch) / `handleInteract` and
 * the REAL `WorldRoom.createContext().teleport` on a stand-in room `this`, over the test harness's real
 * services and the REAL building service (`place`, `remove`, `dropPerched`, `unstuck`, the ladder
 * branch). `Date.now` is pinned (the move budget and the airtime); `wait` advances it and the services'
 * clock (rate limits) together. The room's collision world is the building service's own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONFIG,
  INTERACTABLES,
  PIECES,
  S2C,
  cachedLevelWorlds,
  defaultCollisionWorld,
  dist,
  groundHeight,
  isSeatInteractable,
  isWalkable,
  levelMove,
  overTop,
  pieceColliders,
  pieceInteractId,
  planJump,
  setStairsEnabled,
  stairsOf,
  type PieceRecord,
  type StairsPlacement,
  type Vec2,
} from '@elsewhere/shared';
import type { RoomContext } from '../src/rooms/RoomContext.js';
import { WorldRoom, resumePosition, savedPosition } from '../src/rooms/WorldRoom.js';
import { makeWorld } from './helpers.js';
import { LADDER, SPOTS, loftRoom } from '../../shared/test/ladderFixture.js';
import { FLIGHT_A, piece, stairsHouse } from '../../shared/test/stairsFixture.js';

const MOVE_BUDGET_CAP = CONFIG.movement.runSpeed * 0.6 + CONFIG.movement.distanceSlack;
const R = CONFIG.movement.playerRadius;
/** An open, buildable spot west of the Town Square (the stairs suite's meadow site). */
const SITE = { x: -18, z: 1 };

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
type Track = { lastAt: number; budget: number; seq: number; perch?: string; airUntil?: number; climbUntil?: number };

async function jumpWorld(opts: { jump?: boolean; upstairs?: boolean } = {}) {
  const w = await makeWorld({ building: true });
  const b = w.building!;
  const up = { enabled: opts.upstairs ?? true, stairs: [] as readonly StairsPlacement[] };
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
  const moves = new Map<string, Track>();
  const sendTo = (to: string, type: string, payload: unknown) => void out.push({ to, type, payload: payload as Out['payload'] });
  const self: Record<string, unknown> = {
    state: w.state,
    moves,
    dirtyPos: new Set<string>(),
    animTimers: new Map(),
    svc: { interactions: w.interactions, building: b, activities: w.activities, moderation: w.moderation },
    sendTo,
    upstairs: up,
    collision: w.collision,
    jumpEnabled: opts.jump ?? true,
  };
  // The room's own methods the handlers call on `this`.
  for (const m of ['handlePerchedMove', 'handleJump', 'handleMove']) self[m] = (WorldRoom.prototype as unknown as Record<string, unknown>)[m];
  const real = (WorldRoom.prototype as unknown as { createContext: () => RoomContext }).createContext.call(self);
  const ctx: RoomContext = Object.create(w.ctx, { teleport: { value: real.teleport } });
  self.ctx = ctx;
  const proto = WorldRoom.prototype as unknown as {
    handleMove: (sid: string, m: unknown) => void;
    handleJump: (sid: string, m: unknown) => void;
    handleInteract: (sid: string, m: unknown) => Promise<void>;
  };
  const seqs = new Map<string, number>();
  const nextSeq = (sid: string) => {
    const n = (seqs.get(sid) ?? 0) + 1;
    seqs.set(sid, n);
    return n;
  };
  const join = async (name: string, at: Vec2) => {
    const sid = await w.join(name, at.x, at.z);
    moves.set(sid, { lastAt: Date.now(), budget: MOVE_BUDGET_CAP, seq: 0 });
    return sid;
  };
  const player = (sid: string) => w.state.players.get(sid)!;
  const wait = (ms: number) => {
    now += ms;
    w.clock.advance(ms);
  };
  /** One move message toward `to` (one send interval later). */
  const step = (sid: string, to: Vec2) => {
    wait(Math.round(1000 / CONFIG.movement.sendRateHz));
    const p = player(sid);
    const claim = up.enabled ? levelMove(cachedLevelWorlds(b.index, up.stairs), up.stairs, p.level, { x: p.x, z: p.z }, to, R).level : 0;
    proto.handleMove.call(self, sid, { x: to.x, z: to.z, rot: 0, anim: 'walk', seq: nextSeq(sid), level: claim });
  };
  const walkTo = (sid: string, to: Vec2) => {
    const p = player(sid);
    for (let i = 0; i < 300; i++) {
      const d = dist({ x: p.x, z: p.z }, to);
      if (d < 0.05) return;
      const k = Math.min(1, 0.2 / d);
      step(sid, { x: p.x + (to.x - p.x) * k, z: p.z + (to.z - p.z) * k });
    }
    throw new Error(`did not reach ${to.x},${to.z} (at ${p.x.toFixed(2)},${p.z.toFixed(2)})`);
  };
  /** Space: a jump along `yaw` (and, optionally, a claimed landing the server must ignore). */
  const jump = (sid: string, yaw: number, claim?: Vec2) => proto.handleJump.call(self, sid, { seq: nextSeq(sid), yaw, ...(claim ?? {}) });
  const place = async (sid: string, kind: string, at: { x: number; z: number; rot?: number }) => {
    const before = w.received(sid, S2C.buildResult).length;
    await b.place(w.ctx, sid, { reqId: 1, kind: kind as never, variant: PIECES[kind as 'crate'].variants[0]!.id, x: at.x, z: at.z, rot: at.rot ?? 0, level: 0 });
    return w.received(sid, S2C.buildResult).slice(before).at(-1) as { ok: boolean; reason?: string; pieceId?: string };
  };
  const remove = async (sid: string, id: string) => {
    const before = w.received(sid, S2C.buildResult).length;
    await b.remove(w.ctx, sid, { reqId: 2, id });
    return w.received(sid, S2C.buildResult).slice(before).at(-1) as { ok: boolean; reason?: string };
  };
  let closed = false;
  const handle = {
    w,
    b,
    up,
    out,
    self,
    ctx,
    proto,
    moves,
    add,
    join,
    player,
    wait,
    step,
    walkTo,
    jump,
    place,
    remove,
    track: (sid: string) => moves.get(sid)!,
    corrections: (sid: string) => out.filter((o) => o.to === sid && o.type === S2C.correction).map((o) => o.payload),
    async close() {
      if (closed) return;
      closed = true;
      await w.close();
    },
  };
  open.add(handle);
  return handle;
}
type T = Awaited<ReturnType<typeof jumpWorld>>;

/** A crate placed through the real path 1 m in front of A (A faces +Z), and A standing there. */
async function crateAhead(t: T) {
  const a = await t.join('A', { x: SITE.x, z: SITE.z });
  const crateAt = { x: SITE.x, z: SITE.z + 1 };
  const placed = await t.place(a, 'crate', crateAt);
  expect(placed).toMatchObject({ ok: true });
  const crate = t.b.index.get(placed.pieceId!)!;
  return { a, crate, crateAt };
}
const land = (t: T, sid: string) => t.wait(700);

describe('JP: jumping onto a crate and off it', { timeout: 120_000 }, () => {
  it('Space-equivalent C2S.jump lands on a crate (server y = 0.72 + ground, perched, the jump anim) and steps off', async () => {
    const t = await jumpWorld();
    const { a, crate } = await crateAhead(t);
    const p = t.player(a);
    const seq0 = p.animSeq;
    t.jump(a, 0);
    expect(overTop(crate, p)).toBe(true);
    expect(p.y).toBeCloseTo(crate.y + 0.72, 5);
    // The crate stands on the ground (its base: the ground under its footprint, on this gentle slope).
    expect(Math.abs(crate.y - groundHeight(crate.x, crate.z))).toBeLessThan(0.1);
    expect(p.anim).toBe('jump');
    expect(p.animSeq).toBe(seq0 + 1);
    expect(t.track(a).perch).toBe(crate.id);
    // Moves in the air are not applied.
    const at = { x: p.x, z: p.z };
    t.step(a, { x: p.x + 0.2, z: p.z });
    expect({ x: p.x, z: p.z }).toEqual(at);
    land(t, a);
    // The jump pose ended with the arc.
    expect(p.anim).toBe('idle');
    // A move within the top stays on it.
    t.step(a, { x: p.x + 0.1, z: p.z });
    expect(overTop(crate, p)).toBe(true);
    expect(p.y).toBeCloseTo(crate.y + 0.72, 5);
    // Walking on toward +Z steps down off the far edge onto the ground beside it.
    for (let i = 0; i < 10 && t.track(a).perch; i++) t.step(a, { x: p.x, z: p.z + 0.2 });
    expect(t.track(a).perch).toBeUndefined();
    expect(overTop(crate, p)).toBe(false);
    expect(isWalkable({ x: p.x, z: p.z }, R, t.w.collision)).toBe(true);
    expect(p.y).toBeCloseTo(groundHeight(p.x, p.z), 5);
    // And walking on is ordinary walking again.
    const before = { x: p.x, z: p.z };
    t.step(a, { x: p.x, z: p.z + 0.2 });
    expect(p.z).toBeCloseTo(before.z + 0.2, 5);
  });

  it('a ground hop on open ground: up to 1.6 m along the facing, the jump anim, a jump correction when the prediction differs', async () => {
    const t = await jumpWorld();
    const a = await t.join('A', SITE);
    const p = t.player(a);
    const plan = planJump({ index: t.b.index, from: { x: p.x, z: p.z }, level: 0, yaw: Math.PI / 2, world: t.w.collision });
    // A correct prediction: no correction.
    t.jump(a, Math.PI / 2, plan.at);
    expect(p.x).toBeCloseTo(SITE.x + 1.6, 5);
    expect(p.z).toBeCloseTo(SITE.z, 5);
    expect(p.anim).toBe('jump');
    expect(t.corrections(a)).toEqual([]);
    land(t, a);
    // A wrong (or missing) prediction: a jump correction with the server's landing.
    t.jump(a, Math.PI / 2, { x: p.x + 5, z: p.z });
    const c = t.corrections(a).at(-1)!;
    expect(c).toMatchObject({ reason: 'jump' });
    expect(c.x).toBeCloseTo(p.x, 5);
    expect(p.x).toBeCloseTo(SITE.x + 3.2, 4);
  });
});

describe('JP: refused jumps', { timeout: 120_000 }, () => {
  it('seated: refused (a jump correction, no hop)', async () => {
    const t = await jumpWorld();
    const a = await t.join('A', SITE);
    const bench = INTERACTABLES.find(isSeatInteractable)!;
    const r = await t.w.interact(a, bench.id);
    expect(r).toMatchObject({ ok: true });
    const p = t.player(a);
    expect(p.seat).not.toBe('');
    const at = { x: p.x, z: p.z };
    t.wait(1000);
    t.jump(a, 0);
    expect({ x: p.x, z: p.z }).toEqual(at);
    expect(p.anim).not.toBe('jump');
    expect(t.corrections(a).at(-1)).toMatchObject({ reason: 'jump', x: at.x, z: at.z });
  });

  it('airborne: a second jump before landing is refused', async () => {
    const t = await jumpWorld();
    const a = await t.join('A', SITE);
    const p = t.player(a);
    t.jump(a, Math.PI / 2);
    const after = { x: p.x, z: p.z, seq: p.animSeq };
    t.wait(150);
    t.jump(a, Math.PI / 2);
    expect({ x: p.x, z: p.z, seq: p.animSeq }).toEqual(after);
    expect(t.corrections(a).at(-1)).toMatchObject({ reason: 'jump' });
    land(t, a);
    t.jump(a, Math.PI / 2);
    expect(p.x).toBeGreaterThan(after.x + 1);
  });

  it('on a flight of stairs: refused', async () => {
    const t = await jumpWorld();
    t.add([...stairsHouse(), piece('stairs', FLIGHT_A.x, FLIGHT_A.z, FLIGHT_A.rot, 0, groundHeight(FLIGHT_A.x, FLIGHT_A.z))]);
    const a = await t.join('A', { x: FLIGHT_A.x, z: FLIGHT_A.z - 0.5 });
    const p = t.player(a);
    const at = { x: p.x, z: p.z };
    t.jump(a, 0);
    expect({ x: p.x, z: p.z }).toEqual(at);
    expect(t.corrections(a).at(-1)).toMatchObject({ reason: 'jump' });
  });

  it('on a ladder (just climbed): refused until the climb is over', async () => {
    const t = await jumpWorld();
    const owner = await t.join('Owner', { x: -17.5, z: 1.5 });
    t.add(loftRoom({ owner: t.w.ctx.getProfile(owner)!.id }));
    const placed = await t.place(owner, 'ladder', LADDER[0]!);
    expect(placed).toMatchObject({ ok: true });
    const v = await t.join('Visitor', SPOTS[0]!.bottom);
    await t.proto.handleInteract.call(t.self, v, { id: pieceInteractId(placed.pieceId!) });
    const p = t.player(v);
    expect(p.level).toBe(1);
    const top = { x: p.x, z: p.z };
    t.jump(v, Math.PI / 2);
    expect({ x: p.x, z: p.z }).toEqual(top);
    expect(t.corrections(v).at(-1)).toMatchObject({ reason: 'jump', level: 1 });
    t.wait(700);
    t.jump(v, Math.PI / 2);
    expect(p.level).toBe(1);
    expect(p.x).toBeGreaterThan(top.x + 0.3); // a hop upstairs, along the floor
  });

  it('with PLAYER_JUMP off: refused', async () => {
    const t = await jumpWorld({ jump: false });
    const a = await t.join('A', SITE);
    const p = t.player(a);
    t.jump(a, 0);
    expect({ x: p.x, z: p.z }).toEqual(SITE);
    expect(p.anim).not.toBe('jump');
    expect(t.corrections(a).at(-1)).toMatchObject({ reason: 'jump' });
  });

  it('over the rate limit (2, then 1.5 per second): refused with rate_limited', async () => {
    const t = await jumpWorld();
    const a = await t.join('A', { x: SITE.x - 4, z: SITE.z });
    const p = t.player(a);
    const hops: number[] = [];
    for (let i = 0; i < 6; i++) {
      const x0 = p.x;
      t.jump(a, Math.PI / 2);
      hops.push(p.x - x0);
      t.wait(450); // past the airtime, faster than the bucket refills
    }
    expect(hops.slice(0, 4).every((d) => d > 1)).toBe(true);
    expect(hops.slice(4).some((d) => d === 0)).toBe(true);
    expect(t.w.received(a, S2C.rateLimited).length + t.out.filter((o) => o.to === a && o.type === S2C.rateLimited).length).toBeGreaterThan(0);
  });

  it('a forged yaw toward a wall (and a claimed landing past it) gives no crossing', async () => {
    const t = await jumpWorld();
    const a = await t.join('A', { x: SITE.x, z: SITE.z });
    const placed = await t.place(a, 'wall', { x: SITE.x, z: SITE.z + 1 });
    expect(placed).toMatchObject({ ok: true });
    const p = t.player(a);
    for (const yaw of [0, 1e-9, -0.01, 0.2, Math.PI * 4]) {
      t.jump(a, yaw, { x: SITE.x, z: SITE.z + 2.5 });
      expect(p.z).toBeLessThan(SITE.z + 1 - 0.12 - R + 1e-3);
      land(t, a);
    }
    // Garbage yaws are refused outright.
    const before = { x: p.x, z: p.z };
    t.jump(a, Number.NaN);
    t.proto.handleJump.call(t.self, a, { seq: 999, yaw: 'north' });
    expect({ x: p.x, z: p.z }).toEqual(before);
  });
});

describe('JP: the move budget', { timeout: 120_000 }, () => {
  it('a jump spends the move budget; 10 jumps in a row are not faster than running', async () => {
    const t = await jumpWorld();
    const a = await t.join('A', { x: SITE.x - 8, z: SITE.z - 1 });
    const p = t.player(a);
    // A drained budget shortens the hop.
    t.track(a).budget = 0.3;
    t.track(a).lastAt = Date.now();
    const x0 = p.x;
    t.jump(a, Math.PI / 2);
    expect(p.x - x0).toBeLessThanOrEqual(0.3 + 1e-6);
    land(t, a);
    // Ten jumps as fast as the server accepts them, with walking moves at full speed in between.
    const start = { x: p.x, z: p.z, t: Date.now() };
    for (let i = 0; i < 10; i++) {
      t.jump(a, Math.PI / 2);
      t.wait(500);
      t.step(a, { x: p.x + 0.5, z: p.z });
    }
    const metres = dist(start, { x: p.x, z: p.z });
    const seconds = (Date.now() - start.t) / 1000;
    expect(metres / seconds).toBeLessThanOrEqual(CONFIG.movement.runSpeed);
  });
});

describe('JP: nobody trapped, nobody griefed', { timeout: 120_000 }, () => {
  it('removing the crate under a perched player puts them on walkable ground; the removal succeeds', async () => {
    const t = await jumpWorld();
    const { a, crate } = await crateAhead(t);
    t.jump(a, 0);
    land(t, a);
    const p = t.player(a);
    expect(overTop(crate, p)).toBe(true);
    const r = await t.remove(a, crate.id);
    expect(r).toMatchObject({ ok: true });
    expect(t.b.index.get(crate.id)).toBeUndefined();
    expect(isWalkable({ x: p.x, z: p.z }, R, t.w.collision)).toBe(true);
    expect(p.y).toBeCloseTo(groundHeight(p.x, p.z), 5);
    // The next move is ordinary ground walking (no perched state left over).
    t.step(a, { x: p.x + 0.2, z: p.z });
    expect(t.track(a).perch).toBeUndefined();
    expect(isWalkable({ x: p.x, z: p.z }, R, t.w.collision)).toBe(true);
  });

  it('dropPerched: someone perched on a piece removed in a cascade or by a moderator is put down too', async () => {
    const t = await jumpWorld();
    const { a, crate } = await crateAhead(t);
    t.jump(a, 0);
    land(t, a);
    expect(await t.b.adminRemove([crate.id])).toEqual([crate.id]);
    const p = t.player(a);
    expect(isWalkable({ x: p.x, z: p.z }, R, t.w.collision)).toBe(true);
  });

  it('placing a solid piece onto a perched player is refused (their position is in the list)', async () => {
    const t = await jumpWorld();
    const a = await t.join('A', { x: SITE.x, z: SITE.z });
    const placed = await t.place(a, 'dining_table', { x: SITE.x, z: SITE.z + 1.5 });
    expect(placed).toMatchObject({ ok: true });
    const table = t.b.index.get(placed.pieceId!)!;
    t.jump(a, 0);
    land(t, a);
    const p = t.player(a);
    expect(overTop(table, p)).toBe(true);
    // A crate right in front of the table's near edge, where A's feet are: refused for the player (it
    // does not overlap the table).
    const nearEdge = { x: SITE.x, z: SITE.z + 0.5 };
    expect(Math.abs(p.z - (SITE.z + 1))).toBeLessThan(0.2);
    const r = await t.place(a, 'crate', nearEdge);
    expect(r).toMatchObject({ ok: false, reason: 'player_in_way' });
    // Control: the same crate is fine once A has stepped well away.
    t.ctx.teleport(a, SITE.x - 3, SITE.z - 2);
    expect(await t.place(a, 'crate', nearEdge)).toMatchObject({ ok: true });
  });

  it('a player saved while perched resumes on the ground (resumePosition, the nearest walkable spot)', async () => {
    const t = await jumpWorld();
    const { a, crate } = await crateAhead(t);
    t.jump(a, 0);
    land(t, a);
    const p = t.player(a);
    const saved = savedPosition(p);
    expect(Object.keys(saved).sort()).toEqual(['x', 'z']);
    // The production world: the crate's colliders in the process-wide collision world.
    const dyn = defaultCollisionWorld().dynamic;
    dyn.set(crate.id, pieceColliders(crate));
    try {
      const back = resumePosition(saved, { x: p.x, z: p.z })!;
      expect(back).not.toBeNull();
      expect(overTop(crate, back)).toBe(false);
      expect(isWalkable(back)).toBe(true);
      expect(dist(back, saved)).toBeLessThan(1.5);
    } finally {
      dyn.remove(crate.id);
    }
  });

  it('Unstuck while perched: the Town Square, on the ground, not perched', async () => {
    const t = await jumpWorld();
    const { a, crate } = await crateAhead(t);
    t.jump(a, 0);
    land(t, a);
    const p = t.player(a);
    expect(overTop(crate, p)).toBe(true);
    t.b.unstuck(t.ctx, a);
    expect(t.track(a).perch).toBeUndefined();
    expect(Math.hypot(p.x, p.z - 2)).toBeLessThan(15);
    expect(p.level).toBe(0);
    expect(p.y).toBeCloseTo(groundHeight(p.x, p.z), 5);
    expect(t.corrections(a).at(-1)).toMatchObject({ reason: 'teleport' });
  });
});
