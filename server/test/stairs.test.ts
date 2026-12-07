/**
 * Brief ST (cycle 06): stairs you can build and climb, on the server.
 *
 * Drives the REAL `WorldRoom.handleMove` / `handleInteract` / `onJoin` on a stand-in room `this` (as
 * server/test/upstairs.test.ts does) over the test harness's real services, and the REAL building
 * service (`place`, `remove`, `adminRemoveProfile`, `relocateStranded`). The room's stairs list is fed
 * from the piece index on every build change, as WorldRoom.onCreate does. `Date.now` is pinned so the
 * movement budget is deterministic.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONFIG,
  INTERACTABLES,
  PIECES,
  PieceIndex,
  S2C,
  SPAWN_POINTS,
  STAIRS_TEXT,
  cachedLevelWorlds,
  defaultCollisionWorld,
  levelMove,
  dist,
  groundHeight,
  isWalkable,
  pieceColliders,
  pieceInteractId,
  rotateOffset,
  setStairsEnabled,
  stairsFoot,
  stairsOf,
  terrainHeight,
  yawOfRot,
  type PieceRecord,
  type StairsPlacement,
  type Vec2,
} from '@elsewhere/shared';
import type { StoredProfile } from '../src/persistence/index.js';
import type { RoomContext } from '../src/rooms/RoomContext.js';
import { WorldRoom, resumeLevel } from '../src/rooms/WorldRoom.js';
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

/** A world with building, its stairs list fed from the index, and the ground world (the room's) mirroring the pieces. */
async function stairsWorld(opts: { enabled?: boolean; building?: Record<string, unknown> } = {}) {
  const w = await makeWorld({ building: opts.building ?? true });
  const b = w.building!;
  const def = defaultCollisionWorld();
  const mirrored = new Set<string>();
  const up = { enabled: opts.enabled ?? true, stairs: [] as readonly StairsPlacement[] };
  const sync = () => {
    for (const id of mirrored) if (!b.index.get(id)) def.dynamic.remove(id);
    for (const p of b.index.all()) {
      const c = pieceColliders(p);
      if (c.length && !mirrored.has(p.id)) def.dynamic.set(p.id, c);
      if (c.length) mirrored.add(p.id);
    }
    up.stairs = stairsOf(b.index);
  };
  b.onChange(sync);
  const add = (pieces: PieceRecord[]) => {
    for (const p of pieces) {
      b.index.add(p);
      const c = pieceColliders(p);
      if (c.length) w.collision.dynamic.set(p.id, c);
    }
    sync();
  };
  // The stand-in room (WorldRoom.createContext's teleport: level 0 and a correction).
  const out: Out[] = [];
  const moves = new Map<string, { lastAt: number; budget: number; seq: number }>();
  const sendTo = (to: string, type: string, payload: unknown) => void out.push({ to, type, payload: payload as Out['payload'] });
  const ctx: RoomContext = Object.create(w.ctx, {
    teleport: {
      value: (sid: string, x: number, z: number, reason = 'teleport') => {
        w.ctx.teleport(sid, x, z);
        const p = w.state.players.get(sid);
        if (p) p.level = 0;
        sendTo(sid, 'correction', { x, z, y: groundHeight(x, z), seq: moves.get(sid)?.seq ?? 0, reason });
      },
    },
  });
  const self = { state: w.state, moves, dirtyPos: new Set<string>(), svc: { interactions: w.interactions, building: b, activities: w.activities }, ctx, sendTo, upstairs: up };
  const proto = WorldRoom.prototype as unknown as { handleMove: (sid: string, m: unknown) => void; handleInteract: (sid: string, m: unknown) => Promise<void> };
  const seq = new Map<string, number>();
  const join = async (name: string, at: Vec2) => {
    const sid = await w.join(name, at.x, at.z);
    moves.set(sid, { lastAt: Date.now(), budget: MOVE_BUDGET_CAP, seq: 0 });
    seq.set(sid, 0);
    return sid;
  };
  /** A client walking 0.2 m per move at 15 Hz to `to`; it claims the level it predicts (the server's, here). */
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
      // The client claims the level its own prediction (the same shared levelMove) gives.
      const claim = up.enabled ? levelMove(cachedLevelWorlds(b.index, up.stairs), up.stairs, p.level, { x: p.x, z: p.z }, target, R).level : 0;
      proto.handleMove.call(self, sid, { ...target, rot: 0, anim: 'walk', seq: n, level: claim });
    }
    throw new Error(`did not reach ${to.x},${to.z} (at ${p.x.toFixed(2)},${p.z.toFixed(2)} level ${p.level})`);
  };
  const place = async (sid: string, at: { x: number; z: number; rot: number; level: number }, kind = 'stairs') => {
    const before = w.received(sid, S2C.buildResult).length;
    await b.place(w.ctx, sid, { reqId: 1, kind: kind as never, variant: PIECES[kind as 'stairs'].variants[0]!.id, ...at });
    return w.received(sid, S2C.buildResult).slice(before).at(-1) as { ok: boolean; reason?: string; message?: string; pieceId?: string };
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
    add,
    join,
    walkTo,
    place,
    remove,
    interact: (sid: string, id: string) => proto.handleInteract.call(self, sid, { id }),
    corrections: (sid: string) => out.filter((o) => o.to === sid && o.type === 'correction').map((o) => o.payload),
    profileId: (sid: string) => w.ctx.getProfile(sid)!.id,
    async close() {
      if (closed) return;
      closed = true;
      for (const id of mirrored) def.dynamic.remove(id);
      await w.close();
    },
  };
  open.add(handle);
  return handle;
}

const fwd = (rot: number) => rotateOffset({ x: 0, z: 1 }, yawOfRot(rot));
const along = (c: Vec2, rot: number, t: number): Vec2 => ({ x: c.x + fwd(rot).x * t, z: c.z + fwd(rot).z * t });

describe('ST: a scripted walk up a built flight and back down', { timeout: 120_000 }, () => {
  for (const rot of [0, 1, 2, 3]) {
    it(`rotation ${rot}: up to level 1 (server y = the floor top) and down to level 0, with no corrections`, async () => {
      const t = await stairsWorld();
      const C = { x: SITE.x, z: SITE.z };
      const owner = await t.join('Builder', along(C, rot, -3));
      const landing = along(C, rot, 2.5);
      const tileY = Math.round((Math.max(...[-1, 1].flatMap((a) => [-1, 1].map((b) => terrainHeight(C.x + a, C.z + b)))) + H) * 100) / 100;
      t.add([piece('floor', landing.x, landing.z, 0, 1, tileY, t.profileId(owner))]);
      const r = await t.place(owner, { x: C.x, z: C.z, rot, level: 0 });
      expect(r).toMatchObject({ ok: true });
      expect(t.up.stairs).toHaveLength(1);
      const p = t.w.state.players.get(owner)!;
      t.walkTo(owner, stairsFoot({ x: C.x, z: C.z, rot }));
      t.walkTo(owner, along(C, rot, 0));
      expect(p.level).toBe(0);
      t.walkTo(owner, along(C, rot, 2.2));
      expect(p.level).toBe(1);
      expect(p.y).toBeCloseTo(tileY, 4);
      t.walkTo(owner, stairsFoot({ x: C.x, z: C.z, rot }));
      expect(p.level).toBe(0);
      expect(p.y).toBeCloseTo(groundHeight(p.x, p.z), 5);
      expect(t.corrections(owner)).toEqual([]);
      await t.close();
    });
  }

  it('on a propped house (stone foundation): up from the ground floor to the upper floor', async () => {
    const t = await stairsWorld();
    const base = Math.round((terrainHeight(SITE.x, SITE.z) + 0.9) * 100) / 100;
    const owner = await t.join('Builder', { x: SITE.x + 1, z: SITE.z });
    t.add(stairsHouse({ base, owner: t.profileId(owner) }));
    expect(await t.place(owner, FLIGHT_A)).toMatchObject({ ok: true });
    const p = t.w.state.players.get(owner)!;
    t.walkTo(owner, stairsFoot(FLIGHT_A));
    t.walkTo(owner, along(FLIGHT_A, 0, 2.2));
    expect(p.level).toBe(1);
    expect(p.y).toBeCloseTo(base + H, 4);
    // About upstairs, then down again.
    t.walkTo(owner, { x: SITE.x + 2, z: SITE.z + 3 });
    expect(p.level).toBe(1);
    t.walkTo(owner, along(FLIGHT_A, 0, 2.2));
    t.walkTo(owner, stairsFoot(FLIGHT_A));
    expect(p.level).toBe(0);
    expect(t.corrections(owner)).toEqual([]);
    await t.close();
  });
});

/** The fixture house with flight A, built by `owner`, and `visitor` standing upstairs on it. */
async function upstairsVisit(opts: { building?: Record<string, unknown> } = {}) {
  const t = await stairsWorld(opts);
  const owner = await t.join('Owner', { x: SITE.x + 1, z: SITE.z - 1 });
  t.add(stairsHouse({ owner: t.profileId(owner) }));
  const placed = await t.place(owner, FLIGHT_A);
  expect(placed).toMatchObject({ ok: true });
  const visitor = await t.join('Visitor', stairsFoot(FLIGHT_A));
  t.walkTo(visitor, along(FLIGHT_A, 0, 2.2));
  t.walkTo(visitor, { x: SITE.x + 3, z: SITE.z + 3 });
  const v = t.w.state.players.get(visitor)!;
  expect(v.level).toBe(1);
  return { t, owner, visitor, v, stairsId: placed.pieceId! };
}
const notices = (w: World, sid: string) => w.received(sid, 'notice') as { code?: string; text: string }[];

describe('ST: nobody is trapped upstairs, and no removal is refused for it', { timeout: 120_000 }, () => {
  it('the owner removes the stairs: the visitor is moved to their foot on the ground, with a notice; the removal succeeds', async () => {
    const { t, owner, visitor, v, stairsId } = await upstairsVisit();
    expect(await t.remove(owner, stairsId)).toMatchObject({ ok: true });
    expect(t.b.index.get(stairsId)).toBeUndefined();
    expect(v.level).toBe(0);
    expect(dist({ x: v.x, z: v.z }, stairsFoot(FLIGHT_A))).toBeLessThan(1);
    expect(isWalkable({ x: v.x, z: v.z }, R)).toBe(true);
    expect(v.y).toBeCloseTo(groundHeight(v.x, v.z), 5);
    expect(notices(t.w, visitor)).toContainEqual(expect.objectContaining({ code: 'helped_down', text: STAIRS_TEXT.helpedDown }));
    // ...and can walk away (out through the doorway).
    t.walkTo(visitor, { x: SITE.x + 1, z: SITE.z - 2 });
    t.walkTo(visitor, { x: SITE.x + 1, z: SITE.z - 6 });
    expect(v.level).toBe(0);
    // The owner, on the ground, is not touched.
    expect(notices(t.w, owner).filter((n) => n.code === 'helped_down')).toEqual([]);
    await t.close();
  });

  it('the owner removes the floor under the visitor: moved down; never refused', async () => {
    const { t, owner, v, visitor } = await upstairsVisit();
    const tile = [...t.b.index.all()].find((p) => p.kind === 'floor' && p.level === 1 && Math.abs(p.x - v.x) <= 1 && Math.abs(p.z - v.z) <= 1)!;
    expect(await t.remove(owner, tile.id)).toMatchObject({ ok: true });
    expect(v.level).toBe(0);
    expect(isWalkable({ x: v.x, z: v.z }, R)).toBe(true);
    expect(notices(t.w, visitor).at(-1)?.text).toBe(STAIRS_TEXT.helpedDown);
    await t.close();
  });

  it('a removal that leaves the visitor where they stand, with a way down, moves nobody', async () => {
    const { t, owner, v } = await upstairsVisit();
    const chair = await t.place(owner, { x: SITE.x - 1, z: SITE.z + 3.5, rot: 0, level: 1 }, 'chair');
    expect(chair).toMatchObject({ ok: true });
    const at = { x: v.x, z: v.z };
    expect(await t.remove(owner, chair.pieceId!)).toMatchObject({ ok: true });
    expect(v.level).toBe(1);
    expect({ x: v.x, z: v.z }).toEqual(at);
    await t.close();
  });

  it('adminRemoveProfile of the owner while someone is upstairs: moved down', async () => {
    const { t, owner, v, visitor } = await upstairsVisit();
    const gone = await t.b.adminRemoveProfile(t.profileId(owner));
    expect(gone.length).toBeGreaterThan(50);
    expect(v.level).toBe(0);
    expect(isWalkable({ x: v.x, z: v.z }, R)).toBe(true);
    expect(notices(t.w, visitor).at(-1)?.text).toBe(STAIRS_TEXT.helpedDown);
    await t.close();
  });

  it('caps and the rate limit apply to stairs as to any piece', async () => {
    const capped = await stairsWorld({ building: { maxPerPlayer: stairsHouse().length + 1 } });
    const o = await capped.join('Owner', { x: SITE.x + 1, z: SITE.z - 1 });
    capped.add(stairsHouse({ owner: capped.profileId(o) }));
    expect(await capped.place(o, { x: SITE.x + 2, z: SITE.z + 1, rot: 0, level: 1 }, 'chair')).toMatchObject({ ok: true });
    expect(await capped.place(o, FLIGHT_A)).toMatchObject({ ok: false, reason: 'player_cap' });
    await capped.close();
    const t = await stairsWorld({ building: { rate: { capacity: 1, refillPerSecond: 0.001 } } });
    const o2 = await t.join('Owner', { x: SITE.x + 1, z: SITE.z - 1 });
    t.add(stairsHouse({ owner: t.profileId(o2) }));
    expect(await t.place(o2, { x: SITE.x + 2, z: SITE.z + 1, rot: 0, level: 1 }, 'chair')).toMatchObject({ ok: true });
    expect(await t.place(o2, FLIGHT_A)).toMatchObject({ ok: false, reason: 'rate_limited' });
    await t.close();
  });

  it('Unstuck from level 1: the Town Square, level 0', async () => {
    const { t, v, visitor } = await upstairsVisit();
    t.b.unstuck(t.w.ctx, visitor);
    expect(v.level).toBe(0);
    expect(Math.min(...SPAWN_POINTS.map((s) => dist(s.position, { x: v.x, z: v.z })))).toBeLessThan(2);
    await t.close();
  });
});

/** The REAL WorldRoom.onJoin on a stand-in room; resolves to the new player's state. */
async function rejoin(t: Awaited<ReturnType<typeof stairsWorld>>, profile: StoredProfile, enabled: boolean, name: string) {
  const w = t.w;
  const self = {
    state: w.state,
    moves: new Map(),
    profiles: new Map(),
    joinedAt: new Map(),
    joinCounter: 0,
    roomId: 'test',
    upstairs: { enabled, stairs: stairsOf(t.b.index) },
    ctx: w.ctx,
    svc: { persistence: w.persistence, hooks: [], collective: w.collective, moderation: w.moderation, chat: w.chat, building: t.b, memory: w.memory },
    sendTo: () => undefined,
  };
  await (WorldRoom.prototype as unknown as { onJoin: (c: unknown, o: unknown) => Promise<void> }).onJoin.call(self, { sessionId: name, auth: { profile } }, {});
  return w.state.players.get(name)!;
}

describe('ST: restart / reconnect', { timeout: 120_000 }, () => {
  it('saved upstairs: resumes there while the floor and a flight down exist; with the stairs gone, on the ground at the safety fallback', async () => {
    const { t, owner, v, visitor, stairsId } = await upstairsVisit();
    const profile = t.w.ctx.getProfile(visitor)!;
    const saved = { x: Math.round(v.x * 100) / 100, z: Math.round(v.z * 100) / 100, level: 1 };
    await t.w.persistence.profiles.savePosition(profile.id, saved, now);
    const stored = (await t.w.persistence.profiles.get(profile.id))!;
    const back = await rejoin(t, stored, true, 'rejoin_a');
    expect([back.level, back.x, back.z]).toEqual([1, saved.x, saved.z]);
    expect(back.y).toBeCloseTo(BASE + H, 4);
    t.w.state.players.delete('rejoin_a');
    // The stairs removed while they were away (nobody to relocate): resume on the ground.
    t.w.state.players.delete(visitor);
    expect(await t.remove(owner, stairsId)).toMatchObject({ ok: true });
    const down = await rejoin(t, stored, true, 'rejoin_b');
    expect(down.level).toBe(0);
    expect(dist({ x: down.x, z: down.z }, { x: saved.x, z: saved.z })).toBeLessThan(12);
    expect(isWalkable({ x: down.x, z: down.z }, R)).toBe(true);
    expect(down.y).toBeCloseTo(groundHeight(down.x, down.z), 5);
    await t.close();
  });
});

describe('ST: resume upstairs next to a wall', () => {
  it('a saved spot that grazes a wall (centimetre rounding) is nudged onto the floor, not dropped to the ground', () => {
    const pieces = [...stairsHouse(), piece('stairs', FLIGHT_A.x, FLIGHT_A.z, 0, 0, BASE + PIECES.floor.h)];
    const index = new PieceIndex<PieceRecord>();
    for (const p of pieces) index.add(p);
    const stairs = stairsOf(index);
    // The west wall's inner face is at SITE.x - 3.88; a character's centre can come within its radius of it.
    const saved = { x: SITE.x - 3.88 + R - 0.004, z: SITE.z + 3, level: 1 };
    const r = resumeLevel(saved, index, stairs)!;
    expect(r).toMatchObject({ level: 1 });
    expect(Math.hypot(r.x - saved.x, r.z - saved.z)).toBeLessThan(0.3);
    expect(resumeLevel({ ...saved, x: SITE.x - 3.88 + R + 0.2 }, index, stairs)).toMatchObject({ level: 1, x: SITE.x - 3.88 + R + 0.2 });
  });
});

describe('ST: BUILD_UPSTAIRS off', { timeout: 120_000 }, () => {
  it('placing stairs is refused; existing stairs are not climbable; a saved level resumes on the ground', async () => {
    const on = await upstairsVisit();
    const profile = on.t.w.ctx.getProfile(on.visitor)!;
    await on.t.w.persistence.profiles.savePosition(profile.id, { x: on.v.x, z: on.v.z, level: 1 }, now);
    const stored = (await on.t.w.persistence.profiles.get(profile.id))!;
    // Switched off (the server's env at boot).
    setStairsEnabled(false);
    on.t.up.enabled = false;
    const refused = await on.t.place(on.owner, { x: SITE.x + 2.5, z: SITE.z + 0.5, rot: 0, level: 1 });
    expect(refused).toMatchObject({ ok: false, message: STAIRS_TEXT.off });
    const resumed = await rejoin(on.t, stored, false, 'rejoin_off');
    expect(resumed.level).toBe(0);
    expect(isWalkable({ x: resumed.x, z: resumed.z }, R)).toBe(true);
    // A fresh climber on the existing flight stays on the ground, stopped under its upper part.
    const c = await on.t.join('Climber', stairsFoot(FLIGHT_A));
    const p = on.t.w.state.players.get(c)!;
    try {
      on.t.walkTo(c, along(FLIGHT_A, 0, 2.2));
    } catch {
      /* blocked, as expected */
    }
    expect(p.level).toBe(0);
    expect(p.z).toBeLessThan(FLIGHT_A.z - 0.5);
    await on.t.close();
  });
});

describe('ST: interactions by level', { timeout: 120_000 }, () => {
  // Brief LU (cycle 07) rewrote the last part: a level-1 chair is now sat on from level 1.
  it('from level 1 a ground mailbox or a ground chair is out of reach; a level-1 chair is sat on', async () => {
    const { t, owner, v, visitor } = await upstairsVisit();
    const ground = await t.place(owner, { x: SITE.x + 2, z: SITE.z - 2, rot: 0, level: 0 }, 'chair');
    const upper = await t.place(owner, { x: SITE.x + 2, z: SITE.z + 1.5, rot: 0, level: 1 }, 'chair');
    expect([ground.ok, upper.ok]).toEqual([true, true]);
    const results = () => t.out.filter((o) => o.to === visitor && o.type === S2C.interactResult).map((o) => o.payload);
    const mailbox = INTERACTABLES.find((i) => i.kind === 'mailbox')!;
    await t.interact(visitor, mailbox.id);
    expect(results().at(-1)).toMatchObject({ id: mailbox.id, ok: false, error: 'too_far' });
    await t.interact(visitor, pieceInteractId(ground.pieceId!));
    expect(results().at(-1)).toMatchObject({ ok: false, error: 'too_far' });
    expect(v.seat).toBe('');
    expect(v.level).toBe(1);
    await t.interact(visitor, pieceInteractId(upper.pieceId!));
    expect(results().at(-1)).toMatchObject({ id: pieceInteractId(upper.pieceId!), ok: true });
    expect(v.seat).toBe(`${pieceInteractId(upper.pieceId!)}#0`);
    await t.close();
  });
});
