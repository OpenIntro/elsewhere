/**
 * Brief LU (cycle 07): sitting upstairs, on the server.
 *
 * Drives the REAL `WorldRoom.handleInteract` / `handleMove` and the REAL `WorldRoom.createContext().teleport`
 * (the level-aware teleport, used by every room context here, cascades included) on a stand-in room
 * `this`, over the test harness's real services and the REAL building service (`place`, `remove`,
 * `adminRemove`, `interact`'s seat branch, `relocateStranded`, `unstuck`) and the REAL interactions
 * service's `stand`. The room's stairs list is fed from the piece index on every build change, as
 * WorldRoom.onCreate does. `Date.now` is pinned (the move budget).
 * Fixture: shared/test/stairsFixture.ts (the two-storey house, flight A from the ground to level 1).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONFIG,
  PIECES,
  S2C,
  SEAT_TEXT,
  SPAWN_POINTS,
  STAIRS_TEXT,
  cachedLevelWorlds,
  dist,
  getSeat,
  groundHeight,
  levelMove,
  levelSurfaceAt,
  pieceColliders,
  pieceInteractId,
  seatRef,
  setStairsEnabled,
  stairsFoot,
  stairsOf,
  type PieceRecord,
  type StairsPlacement,
  type Vec2,
} from '@elsewhere/shared';
import type { RoomContext } from '../src/rooms/RoomContext.js';
import { WorldRoom } from '../src/rooms/WorldRoom.js';
import { makeWorld, type World } from './helpers.js';
import { BASE, FLIGHT_A, H, SITE, piece, stairsHouse } from '../../shared/test/stairsFixture.js';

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

async function seatWorld(opts: { enabled?: boolean } = {}) {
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
  const moves = new Map<string, { lastAt: number; budget: number; seq: number; free?: Vec2 }>();
  const sendTo = (to: string, type: string, payload: unknown) => void out.push({ to, type, payload: payload as Out['payload'] });
  const self: Record<string, unknown> = { state: w.state, moves, dirtyPos: new Set<string>(), svc: { interactions: w.interactions, building: b, activities: w.activities }, sendTo, upstairs: up };
  // The REAL room context's teleport (level-aware) for the harness's room context itself, so the
  // building service's cascades (which use the room contexts it was given) go through it too.
  const real = (WorldRoom.prototype as unknown as { createContext: () => RoomContext }).createContext.call(self);
  (w.ctx as { teleport: RoomContext['teleport'] }).teleport = real.teleport;
  const ctx = w.ctx;
  self.ctx = ctx;
  const proto = WorldRoom.prototype as unknown as { handleMove: (sid: string, m: unknown) => void; handleInteract: (sid: string, m: unknown) => Promise<void> };
  const seq = new Map<string, number>();
  const join = async (name: string, at: Vec2) => {
    const sid = await w.join(name, at.x, at.z);
    moves.set(sid, { lastAt: Date.now(), budget: MOVE_BUDGET_CAP, seq: 0 });
    seq.set(sid, 0);
    return sid;
  };
  const move = (sid: string, to: Vec2) => {
    const p = w.state.players.get(sid)!;
    now += Math.round(1000 / CONFIG.movement.sendRateHz);
    const n = (seq.get(sid) ?? 0) + 1;
    seq.set(sid, n);
    const claim = up.enabled ? levelMove(cachedLevelWorlds(b.index, up.stairs), up.stairs, p.level, { x: p.x, z: p.z }, to, R).level : 0;
    proto.handleMove.call(self, sid, { ...to, rot: 0, anim: 'walk', seq: n, level: claim });
  };
  const walkTo = (sid: string, to: Vec2) => {
    const p = w.state.players.get(sid)!;
    for (let i = 0; i < 300; i++) {
      const d = dist({ x: p.x, z: p.z }, to);
      if (d < 0.05) return;
      const k = Math.min(1, 0.2 / d);
      move(sid, { x: p.x + (to.x - p.x) * k, z: p.z + (to.z - p.z) * k });
    }
    throw new Error(`did not reach ${to.x},${to.z} (at ${p.x.toFixed(2)},${p.z.toFixed(2)} level ${p.level})`);
  };
  const place = async (sid: string, at: { x: number; z: number; rot: number; level: number }, kind = 'chair') => {
    const before = w.received(sid, S2C.buildResult).length;
    await b.place(w.ctx, sid, { reqId: 1, kind: kind as never, variant: PIECES[kind as 'chair'].variants[0]!.id, ...at });
    return w.received(sid, S2C.buildResult).slice(before).at(-1) as { ok: boolean; reason?: string; pieceId?: string };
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
    move,
    walkTo,
    place,
    remove,
    interact,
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
type T = Awaited<ReturnType<typeof seatWorld>>;
const notices = (w: World, sid: string) => w.received(sid, 'notice') as { code?: string; text: string }[];

/** A level-1 chair spot of the fixture house (east half, clear of the stairwell). */
const CHAIR = { x: SITE.x + 2, z: SITE.z + 1.5, rot: 0, level: 1 };

/** The house with flight A, a chair upstairs placed through the real path, and `visitor` walked up to it. */
async function upstairsChair(opts: { enabled?: boolean } = {}) {
  const t = await seatWorld(opts);
  const owner = await t.join('Owner', { x: SITE.x + 1, z: SITE.z - 1 });
  t.add(stairsHouse({ owner: t.profileId(owner) }));
  t.add([piece('stairs', FLIGHT_A.x, FLIGHT_A.z, 0, 0, BASE + PIECES.floor.h, t.profileId(owner))]);
  const chair = await t.place(owner, CHAIR);
  expect(chair).toMatchObject({ ok: true });
  const visitor = await t.join('Visitor', stairsFoot(FLIGHT_A));
  const v = t.w.state.players.get(visitor)!;
  if (t.up.enabled) {
    t.walkTo(visitor, { x: FLIGHT_A.x, z: FLIGHT_A.z + 2.2 });
    t.walkTo(visitor, { x: CHAIR.x, z: CHAIR.z + 1 });
    expect(v.level).toBe(1);
  }
  return { t, owner, visitor, v, chairId: chair.pieceId!, id: pieceInteractId(chair.pieceId!) };
}
const near = (p: Vec2, q: Vec2, eps = 0.01) => dist(p, q) < eps;
const floorY = (t: T, p: Vec2, level: number) => levelSurfaceAt(t.b.index, p, level, t.up.stairs);

describe('LU: sitting upstairs', { timeout: 120_000 }, () => {
  it('from the same storey: seated (level 1, the seat’s spot, the floor’s height); others see the seat at storey height', async () => {
    const { t, visitor, v, id, chairId } = await upstairsChair();
    expect(await t.interact(visitor, id)).toMatchObject({ id, ok: true });
    expect(v.seat).toBe(seatRef(id, 0));
    expect(v.anim).toBe('sit');
    expect(v.level).toBe(1);
    const seat = getSeat(v.seat)!;
    expect(seat.level).toBe(1);
    expect(near(v, seat.position)).toBe(true);
    expect(v.y).toBeCloseTo(floorY(t, seat.position, 1)!, 5);
    // The seated drawing formula (groundHeight + height) is the chair's top, one storey up.
    const chair = t.b.index.get(chairId)!;
    expect(chair.y).toBeGreaterThan(BASE + H - 0.01);
    expect(groundHeight(seat.position.x, seat.position.z) + seat.height).toBeCloseTo(chair.y + PIECES.chair.seats![0]!.h, 6);
    expect(t.corrections(visitor).at(-1)).toMatchObject({ reason: 'seated', level: 1 });
  });

  it('from another storey: refused (a ground player under the chair, too far)', async () => {
    const { t, id } = await upstairsChair();
    const below = await t.join('Below', { x: CHAIR.x, z: CHAIR.z + 0.9 });
    const b = t.w.state.players.get(below)!;
    expect(b.level).toBe(0);
    expect(await t.interact(below, id)).toMatchObject({ ok: false, error: 'too_far' });
    expect(b.seat).toBe('');
  });

  it('stand up explicitly (interact again, and the stand message): the seat’s exit on the same storey', async () => {
    const { t, visitor, v, id } = await upstairsChair();
    await t.interact(visitor, id);
    const seat = getSeat(v.seat)!;
    expect(await t.interact(visitor, id)).toMatchObject({ ok: true }); // the building service's stand-up
    expect(v.seat).toBe('');
    expect(v.level).toBe(1);
    expect(near(v, seat.exit)).toBe(true);
    expect(v.y).toBeCloseTo(floorY(t, seat.exit, 1)!, 5);
    expect(t.corrections(visitor).at(-1)).toMatchObject({ reason: 'teleport', level: 1, x: seat.exit.x, z: seat.exit.z });
    // Sit again and stand with the stand message (interactions.stand, as C2S.stand does).
    now += 2000;
    t.w.clock.advance(2000);
    expect(await t.interact(visitor, id)).toMatchObject({ ok: true });
    expect(v.seat).not.toBe('');
    t.w.interactions.stand(t.ctx, visitor);
    expect(v.seat).toBe('');
    expect(v.level).toBe(1);
    expect(near(v, seat.exit)).toBe(true);
  });

  it('stand up by moving: the move is validated from the exit, on the same storey', async () => {
    const { t, visitor, v, id } = await upstairsChair();
    await t.interact(visitor, id);
    const seat = getSeat(v.seat)!;
    // A move well away from the seat (and from where the visitor stood before sitting): SU's implicit
    // stand-up puts them at the exit, and the move is then validated from there on the same storey.
    const to = { x: seat.exit.x - 1.3, z: seat.exit.z };
    t.move(visitor, to);
    expect(v.seat).toBe('');
    expect(v.level).toBe(1);
    expect(dist(v, to)).toBeLessThan(0.05);
    expect(v.y).toBeCloseTo(floorY(t, v, 1)!, 5);
    expect(t.corrections(visitor).at(-1)?.reason).toBe('seated'); // no snap back to the exit
  });

  it('a seat with no room to stand up: refused with its text', async () => {
    const t = await seatWorld();
    const owner = await t.join('Owner', { x: -10, z: 8 });
    const me = t.profileId(owner);
    // A lone level-1 tile (no way up: the seat's branch is reached directly, as a server-side check).
    t.add([piece('floor', -10, 8, 0, 1, BASE + H, me)]);
    const chair = piece('chair', -10, 8, 0, 1, BASE + H + PIECES.floor.h, me);
    t.add([chair]);
    const p = t.w.state.players.get(owner)!;
    p.level = 1;
    const res = t.b.interact(t.ctx, owner, { id: pieceInteractId(chair.id) } as never);
    expect(res).toMatchObject({ ok: false, error: 'forbidden' });
    expect(notices(t.w, owner).at(-1)?.text).toBe(SEAT_TEXT.noRoom);
    expect(p.seat).toBe('');
  });

  it('BUILD_UPSTAIRS off: an upstairs seat does not resolve (not_found)', async () => {
    const { t, owner, id } = await upstairsChair({ enabled: false });
    expect(await t.interact(owner, id)).toMatchObject({ ok: false, error: 'not_found' });
    expect(getSeat(seatRef(id, 0))).toBeNull();
  });
});

describe('LU: the occupied-seat rule upstairs (as on the ground)', { timeout: 120_000 }, () => {
  it('removing an occupied upstairs seat directly → occupied; the same on the ground', async () => {
    const { t, owner, visitor, v, id, chairId } = await upstairsChair();
    await t.interact(visitor, id);
    expect(await t.remove(owner, chairId)).toMatchObject({ ok: false, reason: 'occupied' });
    expect(t.b.index.get(chairId)).toBeTruthy();
    expect(v.seat).toBe(seatRef(id, 0));
    // The ground: the same refusal.
    const ground = await t.place(owner, { x: SITE.x + 2, z: SITE.z - 2, rot: 0, level: 0 });
    expect(ground).toMatchObject({ ok: true });
    const g = await t.join('Ground', { x: SITE.x + 2, z: SITE.z - 1 });
    expect(await t.interact(g, pieceInteractId(ground.pieceId!))).toMatchObject({ ok: true });
    expect(await t.remove(owner, ground.pieceId!)).toMatchObject({ ok: false, reason: 'occupied' });
    // The sitter can always stand; then the owner may remove it.
    expect(await t.interact(visitor, id)).toMatchObject({ ok: true });
    expect(v.level).toBe(1);
    now += 5000;
    t.w.clock.advance(5000);
    expect(await t.remove(owner, chairId)).toMatchObject({ ok: true });
  });

  it('a moderator’s removal stands the sitter up on the storey (and they stay up: the floor is still there)', async () => {
    const { t, visitor, v, id, chairId } = await upstairsChair();
    await t.interact(visitor, id);
    const seat = getSeat(v.seat)!;
    expect(await t.b.adminRemove([chairId])).toEqual([chairId]);
    expect(v.seat).toBe('');
    expect(v.level).toBe(1);
    expect(near(v, seat.exit)).toBe(true);
  });

  it('a cascade (a helper’s chair on the owner’s removed floor) stands the sitter up, then helps them down if stranded', async () => {
    const t = await seatWorld();
    const owner = await t.join('Owner', { x: SITE.x + 1, z: SITE.z - 1 });
    const me = t.profileId(owner);
    t.add(stairsHouse({ owner: me }));
    t.add([piece('stairs', FLIGHT_A.x, FLIGHT_A.z, 0, 0, BASE + PIECES.floor.h, me)]);
    const helper = await t.join('Helper', stairsFoot(FLIGHT_A));
    const hp = t.w.state.players.get(helper)!;
    // The helper's chair in the middle of one of the owner's level-1 tiles (-17, -2): its exit is on that tile.
    const tile = [...t.b.index.all()].find((q) => q.kind === 'floor' && q.level === 1 && q.x === -17 && q.z === -2)!;
    const chair = piece('chair', -17, -2.2, 0, 1, BASE + H + PIECES.floor.h, t.profileId(helper));
    t.add([chair]);
    t.walkTo(helper, { x: FLIGHT_A.x, z: FLIGHT_A.z + 2.2 });
    t.walkTo(helper, { x: -17, z: 3.6 });
    t.walkTo(helper, { x: -17, z: -0.6 });
    expect(hp.level).toBe(1);
    expect(await t.interact(helper, pieceInteractId(chair.id))).toMatchObject({ ok: true });
    const seat = getSeat(hp.seat)!;
    expect(dist(seat.exit, tile)).toBeLessThan(1);
    // The owner takes the tile away: the helper's chair goes with it, the sitter is stood up at the exit
    // (computed while the tile was there), the tile is gone, so they are helped down.
    expect(await t.remove(owner, tile.id)).toMatchObject({ ok: true });
    expect(t.b.index.get(chair.id)).toBeUndefined();
    expect(hp.seat).toBe('');
    expect(hp.level).toBe(0);
    expect(notices(t.w, helper)).toContainEqual(expect.objectContaining({ code: 'helped_down', text: STAIRS_TEXT.helpedDown }));
    // ...and a cascade that leaves the exit's floor in place keeps the sitter upstairs, at the exit: a
    // chair on tile (-17, 0) facing north, its exit on tile (-17, 2).
    const t0 = [...t.b.index.all()].find((q) => q.kind === 'floor' && q.level === 1 && q.x === -17 && q.z === 0)!;
    const chair2 = piece('chair', -17, 0.7, 0, 1, BASE + H + PIECES.floor.h, t.profileId(helper));
    t.add([chair2]);
    t.walkTo(helper, stairsFoot(FLIGHT_A));
    t.walkTo(helper, { x: FLIGHT_A.x, z: FLIGHT_A.z + 2.2 });
    t.walkTo(helper, { x: -17, z: 3.6 });
    t.walkTo(helper, { x: -17, z: 2.2 });
    expect(hp.level).toBe(1);
    now += 5000;
    t.w.clock.advance(5000);
    expect(await t.interact(helper, pieceInteractId(chair2.id))).toMatchObject({ ok: true });
    const seat2 = getSeat(hp.seat)!;
    expect(seat2.exit.z).toBeGreaterThan(1.05); // on tile (-17, 2)
    expect(await t.remove(owner, t0.id)).toMatchObject({ ok: true });
    expect(t.b.index.get(chair2.id)).toBeUndefined();
    expect(hp.seat).toBe('');
    expect(hp.level).toBe(1);
    expect(near(hp, seat2.exit)).toBe(true);
  });

  it('Unstuck while seated upstairs: the seat is freed, the Town Square, level 0', async () => {
    const { t, visitor, v, id } = await upstairsChair();
    await t.interact(visitor, id);
    expect(v.seat).not.toBe('');
    // As WorldRoom's unstuck handler: stand first (the seat is freed), then the building service's unstuck.
    if (v.seat) t.w.interactions.stand(t.ctx, visitor);
    t.b.unstuck(t.ctx, visitor);
    expect(v.seat).toBe('');
    expect(v.level).toBe(0);
    expect(Math.min(...SPAWN_POINTS.map((s) => dist(s.position, { x: v.x, z: v.z })))).toBeLessThan(2);
    // The seat is free again: someone else upstairs can take it.
    expect(t.b.index.get(id.slice(3))).toBeTruthy();
  });
});
