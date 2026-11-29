/**
 * Brief SU (cycle 04): walking off a seat never pulls you back into it.
 *
 * Drives the REAL `WorldRoom.handleMove` (called on a stand-in room `this`) over the test
 * harness's real services. The room context's `teleport` behaves like the live room's: it moves
 * the player and sends `correction(seq, reason)` to that client, so the tests see exactly what a
 * client would be told. `Date.now` is pinned so the distance budget is deterministic.
 *
 * Reproduction (QA cycles 01/02): a player taps a chair and keeps walking before their client
 * learns they sat. Their moves reach a seated player on the server, which used to refuse them
 * (`correction(seated)`, ignored by the client) and leave them in the seat, so the later `stand`
 * put them at the seat's exit: pulled back.
 *
 * `fixtures/unseated-moves.json` (1,000 unseated moves, sha256 + summary): re-recorded only through
 * `node scripts/rerecord-movement-fixtures.mjs --dry`, then without `--dry` (cycle 07, Brief MF;
 * ARCHITECTURE.md "Movement fixtures"); the "diff rule" test enforces that only the stored
 * `changedRows` differ from the previous recording.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COLLIDERS,
  CONFIG,
  INTERACTABLES,
  PIECES,
  SPAWN_POINTS,
  defaultCollisionWorld,
  dist,
  findNearestWalkable,
  getInteractable,
  getSeat,
  groundHeight,
  isSeatInteractable,
  isWalkable,
  meadowDecorColliders,
  resolveMovement,
  type BuildResultPayload,
  type Collider,
  type SeatInteractable,
  type Vec2,
} from '@elsewhere/shared';
import type { RoomContext } from '../src/rooms/RoomContext.js';
import { WorldRoom } from '../src/rooms/WorldRoom.js';
import { makeWorld, type World } from './helpers.js';
import { asJson, changedRowsOf, knockOnRuns, patchToPrevious, ruleViolations, sha256, type ChangedRow, type MoveGeometry } from '../../shared/test/fixtureDiff.js';

const MOVE_BUDGET_CAP = CONFIG.movement.runSpeed * 0.6 + CONFIG.movement.distanceSlack;
const FIXTURE = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures', 'unseated-moves.json');

interface Out {
  to: string;
  type: string;
  payload: { x: number; z: number; y: number; seq: number; reason: string };
}
interface Track {
  lastAt: number;
  budget: number;
  seq: number;
}

let now = 1_800_000_000_000;
beforeEach(() => {
  now = 1_800_000_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
});
afterEach(() => vi.restoreAllMocks());

/** A stand-in for the room `this` that handleMove reads, wired like WorldRoom.createContext. */
function room(w: World) {
  const out: Out[] = [];
  const moves = new Map<string, Track>();
  const sendTo = (to: string, type: string, payload: unknown) => void out.push({ to, type, payload: payload as Out['payload'] });
  const ctx: RoomContext = Object.create(w.ctx, {
    teleport: {
      value: (sid: string, x: number, z: number, reason = 'teleport') => {
        w.ctx.teleport(sid, x, z);
        sendTo(sid, 'correction', { x, z, y: groundHeight(x, z), seq: moves.get(sid)?.seq ?? 0, reason });
      },
    },
  });
  const self = { state: w.state, moves, dirtyPos: new Set<string>(), svc: { interactions: w.interactions, building: w.building }, ctx, sendTo };
  const handleMove = (WorldRoom.prototype as unknown as { handleMove: (sid: string, m: unknown) => void }).handleMove;
  return {
    out,
    moves,
    ctx,
    dirty: self.dirtyPos,
    track: (sid: string) => moves.set(sid, { lastAt: Date.now(), budget: MOVE_BUDGET_CAP, seq: 0 }),
    move: (sid: string, m: Record<string, unknown>) => handleMove.call(self, sid, m),
    /** C2S.stand, as registered by WorldRoom. */
    stand: (sid: string) => w.interactions.stand(ctx, sid),
    /** Sit through the same services WorldRoom.handleInteract routes to (range already checked there). */
    sit: async (sid: string, id: string) => {
      const it = getInteractable(id)!;
      const r = id.startsWith('bp:') ? w.building!.interact(ctx, sid, it) : await w.interactions.interact(ctx, sid, it, { id });
      expect(r.ok).toBe(true);
    },
    corrections: (sid: string) => out.filter((o) => o.to === sid && o.type === 'correction').map((o) => o.payload),
  };
}
type Room = ReturnType<typeof room>;

/** Outdoor seats whose exit is open ground with room to keep walking away from the seat. */
function openSeats(minSeats = 1): { it: SeatInteractable; seatIndex: number; dir: Vec2 }[] {
  const res: { it: SeatInteractable; seatIndex: number; dir: Vec2 }[] = [];
  for (const it of INTERACTABLES) {
    if (!isSeatInteractable(it) || it.seats.length < minSeats || it.interiorId) continue;
    const seat = it.seats[0]!;
    const d = dist(seat.position, seat.exit);
    if (d < 0.2) continue;
    const dir = { x: (seat.exit.x - seat.position.x) / d, z: (seat.exit.z - seat.position.z) / d };
    let ok = true;
    for (let k = 0; k <= 12 && ok; k++) ok = isWalkable({ x: seat.exit.x + dir.x * 0.25 * k, z: seat.exit.z + dir.z * 0.25 * k });
    if (ok) res.push({ it, seatIndex: 0, dir });
  }
  return res;
}

/** The exit `interactions.stand` uses (seat.exit snapped to walkable ground). */
const exitOf = (seatRef: string): Vec2 => {
  const s = getSeat(seatRef)!;
  return findNearestWalkable(s.exit) ?? s.exit;
};

/** Where the room puts a move validated from `from` with a full budget. */
function validated(from: Vec2, claimed: Vec2, budget = MOVE_BUDGET_CAP): Vec2 {
  const wanted = dist(from, claimed);
  const target = wanted > budget ? { x: from.x + ((claimed.x - from.x) * budget) / wanted, z: from.z + ((claimed.z - from.z) * budget) / wanted } : claimed;
  return resolveMovement(from, target, CONFIG.movement.playerRadius);
}

async function seatedPlayer(w: World, r: Room, seat: { it: SeatInteractable }) {
  const s = seat.it.seats[0]!;
  const sid = await w.join('Sitter', s.exit.x, s.exit.z);
  r.track(sid);
  // The client walked up (validated moves), then tapped the chair.
  now += 400;
  r.move(sid, { x: s.exit.x, z: s.exit.z, rot: 0, anim: 'idle', seq: 1 });
  await r.sit(sid, seat.it.id);
  const p = w.state.players.get(sid)!;
  expect(p.seat).not.toBe('');
  return { sid, p, seatRef: p.seat };
}

/** Moves the client sends while it keeps walking away from the seat (it never saw itself seated). */
function walkOff(r: Room, sid: string, seat: { it: SeatInteractable; dir: Vec2 }, steps: number, firstSeq = 2): Vec2 {
  const s = seat.it.seats[0]!;
  const step = CONFIG.movement.walkSpeed / CONFIG.movement.sendRateHz;
  let last = s.exit;
  for (let k = 1; k <= steps; k++) {
    now += Math.round(1000 / CONFIG.movement.sendRateHz);
    last = { x: s.exit.x + seat.dir.x * step * k, z: s.exit.z + seat.dir.z * step * k };
    r.move(sid, { x: last.x, z: last.z, rot: 0.5, anim: 'walk', seq: firstSeq + k - 1 });
  }
  return last;
}

describe('standing up by walking off a seat (WorldRoom.handleMove)', { timeout: 60_000 }, () => {
  it('(a) moves sent before `stand`: the player walks off where they walked, not back at the seat', async () => {
    const w = await makeWorld();
    const r = room(w);
    const seat = openSeats()[0]!;
    const { sid, p, seatRef } = await seatedPlayer(w, r, seat);
    const exit = exitOf(seatRef);
    r.out.length = 0;
    const last = walkOff(r, sid, seat, 8);
    // The client finally learns it sat and asks to stand: too late to matter.
    now += 120;
    r.stand(sid);
    expect(dist(p, last)).toBeLessThan(1e-9); // where the client is, not the exit
    expect(dist(p, exit)).toBeGreaterThan(1.2);
    expect(p.seat).toBe('');
    expect(p.anim).toBe('walk');
    // Nothing told the client to go back: no exit teleport, no snap. The first few moves (within
    // 1.2 m of where it sat down) were refused as 'seated', which the client ignores.
    const reasons = r.corrections(sid).map((c) => c.reason);
    expect(reasons.length).toBeGreaterThan(0);
    expect(reasons.every((x) => x === 'seated')).toBe(true);
    await w.close();
  });

  it('(b) a move and `stand` in the same tick, in either order', async () => {
    for (const order of ['move-first', 'stand-first'] as const) {
      const w = await makeWorld();
      const r = room(w);
      const seat = openSeats()[0]!;
      const { sid, p, seatRef } = await seatedPlayer(w, r, seat);
      const exit = exitOf(seatRef);
      const claimed = { x: exit.x + seat.dir.x * 1.5, z: exit.z + seat.dir.z * 1.5 };
      r.out.length = 0;
      now += 66;
      if (order === 'stand-first') r.stand(sid);
      r.move(sid, { x: claimed.x, z: claimed.z, rot: 0, anim: 'walk', seq: 2 });
      if (order === 'move-first') r.stand(sid);
      expect(p.seat).toBe('');
      expect(dist(p, validated(exit, claimed))).toBeLessThan(1e-9);
      // stand-first is the existing explicit stand (exit teleport); move-first sends nothing.
      expect(r.corrections(sid).map((c) => c.reason)).toEqual(order === 'stand-first' ? ['teleport'] : []);
      await w.close();
    }
  });

  it('(c) moves after `stand` are ordinary moves from the exit (unchanged)', async () => {
    const w = await makeWorld();
    const r = room(w);
    const seat = openSeats()[0]!;
    const { sid, p, seatRef } = await seatedPlayer(w, r, seat);
    const exit = exitOf(seatRef);
    now += 66;
    r.stand(sid);
    expect(dist(p, exit)).toBeLessThan(1e-9);
    const last = walkOff(r, sid, seat, 4);
    expect(dist(p, last)).toBeLessThan(1e-9);
    await w.close();
  });

  it('the seat is freed exactly once; a later `stand` is a no-op and leaves a bench-mate seated', async () => {
    const w = await makeWorld();
    const r = room(w);
    const seat = openSeats(2)[0]!;
    const { sid, p, seatRef } = await seatedPlayer(w, r, seat);
    const s1 = seat.it.seats[1]!;
    const mate = await w.join('Mate', s1.exit.x, s1.exit.z);
    r.track(mate);
    await r.sit(mate, seat.it.id);
    const mateRef = w.state.players.get(mate)!.seat;
    expect(mateRef).not.toBe(seatRef);
    const obj = w.state.objects.get(seat.it.id)!;
    const bits = (v: unknown) => (v as number).toString(2);
    expect(bits(obj.value)).toBe(bits(0b11));
    walkOff(r, sid, seat, 8);
    expect(p.seat).toBe('');
    const freed = obj.value as number;
    expect(freed & (1 << Number(seatRef.split('#')[1]))).toBe(0);
    expect(freed & (1 << Number(mateRef.split('#')[1]))).not.toBe(0);
    const at = { x: p.x, z: p.z };
    r.stand(sid);
    r.stand(sid);
    expect(obj.value).toBe(freed);
    expect({ x: p.x, z: p.z }).toEqual(at);
    expect(w.state.players.get(mate)!.seat).toBe(mateRef);
    // The freed seat can be taken again.
    const third = await w.join('Third', s1.exit.x, s1.exit.z);
    r.track(third);
    await r.sit(third, seat.it.id);
    expect(w.state.players.get(third)!.seat).toBe(seatRef);
    await w.close();
  });

  it('final position = the exit plus the validated move; a forged far move is clamped by the distance budget', async () => {
    const w = await makeWorld();
    const r = room(w);
    const seat = openSeats()[0]!;
    const { sid, p, seatRef } = await seatedPlayer(w, r, seat);
    const exit = exitOf(seatRef);
    r.out.length = 0;
    now += 5000; // a long wait refills the budget only to its cap
    const forged = { x: exit.x + seat.dir.x * 40, z: exit.z + seat.dir.z * 40 };
    r.move(sid, { x: forged.x, z: forged.z, rot: 0, anim: 'run', seq: 2 });
    expect(p.seat).toBe('');
    expect(dist(p, validated(exit, forged))).toBeLessThan(1e-9);
    expect(dist(p, exit)).toBeLessThanOrEqual(MOVE_BUDGET_CAP + 1e-9);
    expect(r.moves.get(sid)!.budget).toBeCloseTo(Math.max(0, MOVE_BUDGET_CAP - dist(exit, p)), 9); // spent from the exit
    // The client is told where it really is (the ordinary speed correction, re-based by its seq).
    expect(r.corrections(sid)).toEqual([{ x: p.x, z: p.z, y: p.y, seq: 2, reason: 'speed' }]);
    await w.close();
  });

  it('a move at the seat (within 0.15 m) still gets the seated refusal and stays seated', async () => {
    const w = await makeWorld();
    const r = room(w);
    const seat = openSeats()[0]!;
    const { sid, p, seatRef } = await seatedPlayer(w, r, seat);
    const s = getSeat(seatRef)!;
    r.out.length = 0;
    now += 66;
    r.move(sid, { x: s.position.x + 0.1, z: s.position.z, rot: 0, anim: 'idle', seq: 2 });
    expect(p.seat).toBe(seatRef);
    expect(dist(p, s.position)).toBeLessThan(1e-9);
    expect(r.corrections(sid)).toEqual([{ x: p.x, z: p.z, y: p.y, seq: 2, reason: 'seated' }]);
    await w.close();
  });

  it("a tap-to-sit's slow-down (moves within 1.2 m of where it sat down) does not stand it up", async () => {
    const w = await makeWorld();
    const r = room(w);
    const seat = openSeats()[0]!;
    const { sid, p, seatRef } = await seatedPlayer(w, r, seat);
    const s = seat.it.seats[0]!;
    r.out.length = 0;
    // Arrival mid-stride: the client still glides up to ~1 m past its last accepted move.
    for (const [k, d] of [0.2, 0.45, 0.7, 0.9, 1.1].entries()) {
      now += 67;
      // Sideways along the seat front: never within 0.15 m of the seat, so only the 1.2 m rule holds it.
      r.move(sid, { x: s.exit.x - seat.dir.z * d, z: s.exit.z + seat.dir.x * d, rot: 0, anim: k < 3 ? 'walk' : 'idle', seq: 2 + k });
    }
    expect(p.seat).toBe(seatRef);
    expect(dist(p, s.position)).toBeLessThan(1e-9);
    expect(r.corrections(sid).map((c) => c.reason)).toEqual(['seated', 'seated', 'seated', 'seated', 'seated']);
    await w.close();
  });

  it('if `stand` is rate-limited the move is refused as before (still seated)', async () => {
    const w = await makeWorld();
    const r = room(w);
    const seat = openSeats()[0]!;
    const { sid, p, seatRef } = await seatedPlayer(w, r, seat);
    while (w.moderation.rateLimiter.take(sid, 'stand') === 0);
    r.out.length = 0;
    walkOff(r, sid, seat, 8);
    expect(p.seat).toBe(seatRef);
    expect(r.corrections(sid).every((c) => c.reason === 'seated')).toBe(true);
    await w.close();
  });

  it('built seats behave the same (bp: seat, exit through the resolver)', async () => {
    const w = await makeWorld({ building: { rate: { capacity: 1000, refillPerSecond: 1000 } } });
    const r = room(w);
    const owner = await w.join('Ash', -18, 4);
    await w.building!.place(w.ctx, owner, { reqId: 1, kind: 'chair', variant: PIECES.chair.variants[0]!.id, x: -18, z: 6, rot: 2, level: 0 });
    const res = (w.received(owner, 'build_result') as BuildResultPayload[]).at(-1)!;
    expect(res.ok).toBe(true);
    const id = `bp:${res.pieceId}`;
    const it = getInteractable(id) as SeatInteractable;
    const s = it.seats[0]!;
    const sid = await w.join('Birch', s.exit.x, s.exit.z);
    r.track(sid);
    await r.sit(sid, id);
    const p = w.state.players.get(sid)!;
    expect(p.seat).toBe(`${id}#0`);
    const exit = exitOf(p.seat);
    r.out.length = 0;
    now += 200;
    // Never moved before sitting: the walk-off distance counts from the seat.
    const away = { x: (s.exit.x - s.position.x) / dist(s.exit, s.position), z: (s.exit.z - s.position.z) / dist(s.exit, s.position) };
    const claimed = { x: s.position.x + away.x * 1.6, z: s.position.z + away.z * 1.6 };
    r.move(sid, { x: claimed.x, z: claimed.z, rot: 0, anim: 'walk', seq: 2 });
    expect(p.seat).toBe('');
    expect(dist(p, validated(exit, claimed))).toBeLessThan(1e-9);
    expect(r.corrections(sid).filter((c) => c.reason === 'teleport' || c.reason === 'seated')).toEqual([]);
    // Free again: someone else can sit; the owner could remove it.
    const other = await w.join('Cedar', s.exit.x, s.exit.z);
    r.track(other);
    await r.sit(other, id);
    expect(w.state.players.get(other)!.seat).toBe(`${id}#0`);
    await w.close();
  });
});

/** The fixture file: the recording, plus (after a re-record, Brief MF) the previous hash and the changed rows. */
interface UnseatedFixture {
  count: number;
  sha256: string;
  corrections: number;
  speed: number;
  collision: number;
  first: unknown[];
  last: unknown;
  /** COLLIDERS.length when (re-)recorded; absent: 424 (no collider beyond the cycle 05 island's had been added). */
  colliderCount?: number;
  previousSha256?: string;
  recordedAt?: string;
  reason?: string;
  changedRows?: ChangedRow[];
}
const RECORD_KEYS = ['count', 'sha256', 'corrections', 'speed', 'collision', 'first', 'last'] as const;
const loadUnseated = () => JSON.parse(fs.readFileSync(FIXTURE, 'utf8')) as UnseatedFixture;

/**
 * The seeded 1,000-move walk from the Town Square spawn. `without` (Brief MF): static collider ids
 * switched off for the run (the process-wide world and the test world's own), so the re-record can
 * replay the island as the previous recording saw it; `starts` collects each move's start and target.
 */
/** A move's start (Brief MF): position, target, and the whole starting state as JSON. */
interface Start {
  from: Vec2;
  to: Vec2 | null;
  state: string;
}
/** The unseated walk never re-seats: it is one chained segment. */
const SEGMENT = 1000;

async function unseatedWalk(without: readonly string[] = [], starts?: Start[]) {
  now = 1_800_000_000_000; // as beforeEach sets it: each run starts on the same clock
  const w = await makeWorld();
  const dw = defaultCollisionWorld();
  for (const id of without) {
    dw.disabled.add(id);
    w.collision.disabled.add(id);
  }
  try {
    const r = room(w);
    const spawn = SPAWN_POINTS[0]!.position;
    const sid = await w.join('Walker', spawn.x, spawn.z);
    r.track(sid);
    const p = w.state.players.get(sid)!;
    // Deterministic generator (mulberry32).
    let seed = 0x5eed;
    const rnd = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const anims = ['walk', 'run', 'idle', 'walk', 'sit', 'dance', 'bogus', undefined];
    let heading = 0;
    let seq = 0;
    let x = p.x;
    let z = p.z;
    const rows: unknown[] = [];
    for (let i = 0; i < 1000; i++) {
      const dtMs = rnd() < 0.03 ? 1500 : 20 + Math.floor(rnd() * 200);
      now += dtMs;
      heading += (rnd() - 0.5) * 1.2;
      const kind = rnd();
      const speed = kind < 0.1 ? 40 : kind < 0.5 ? CONFIG.movement.runSpeed : CONFIG.movement.walkSpeed;
      x += Math.sin(heading) * speed * (dtMs / 1000);
      z += Math.cos(heading) * speed * (dtMs / 1000);
      if (Math.hypot(x, z) > 60) {
        heading += Math.PI;
        x = p.x;
        z = p.z;
      }
      const m: Record<string, unknown> = { x, z, rot: heading * 3, anim: anims[Math.floor(rnd() * anims.length)] };
      const s = rnd();
      if (s < 0.05) m.seq = seq - Math.floor(rnd() * 3); // stale / repeated
      else if (s < 0.1) delete m.seq; // missing: server counts it
      else m.seq = seq += 1 + (rnd() < 0.05 ? 3 : 0);
      if (rnd() < 0.02) m.x = Number.NaN;
      if (rnd() < 0.02) p.anim = rnd() < 0.5 ? 'dance' : 'wave'; // a looping emote set elsewhere
      if (rnd() < 0.3) {
        // Client re-based on its corrections: continue from where the server has it.
        x = p.x;
        z = p.z;
      }
      const before = r.out.length;
      r.dirty.clear();
      if (starts) {
        const t0 = r.moves.get(sid)!;
        const state = JSON.stringify([p.x, p.z, p.y, p.anim, p.location, p.seat, t0.budget, t0.lastAt, t0.seq, now, m]);
        starts.push({ from: { x: p.x, z: p.z }, to: Number.isFinite(m.x) && Number.isFinite(m.z) ? { x: m.x as number, z: m.z as number } : null, state });
      }
      r.move(sid, m);
      if (typeof m.seq === 'number' && m.seq > seq) seq = m.seq;
      if (r.moves.get(sid)!.seq > seq) seq = r.moves.get(sid)!.seq;
      const t = r.moves.get(sid)!;
      rows.push([p.x, p.z, p.y, p.rot, p.anim, p.location, p.seat, t.seq, t.budget, t.lastAt - 1_800_000_000_000, r.dirty.size, r.out.slice(before).map((o) => [o.to === sid, o.type, o.payload])]);
    }
    const json = JSON.stringify(rows);
    const recorded = { count: rows.length, sha256: createHash('sha256').update(json).digest('hex'), corrections: r.out.length, speed: r.out.filter((o) => o.payload.reason === 'speed').length, collision: r.out.filter((o) => o.payload.reason === 'collision').length, first: rows.slice(0, 3), last: rows.at(-1) };
    return { rows, recorded };
  } finally {
    for (const id of without) dw.disabled.delete(id);
    await w.close();
  }
}

/** An unseated row's move: start and target (collected by the walk), end (the server's position after it). */
const unseatedGeometry =
  (starts: Start[]) =>
  (row: unknown, i: number): MoveGeometry => {
    const r = row as unknown[];
    return { from: starts[i]!.from, to: starts[i]!.to, end: { x: r[0] as number, z: r[1] as number } };
  };

describe('unseated moves are unchanged (recorded fixture of 1,000 moves)', { timeout: 60_000 }, () => {
  it('positions, budget, seq, anim, location and corrections are byte-identical', async () => {
    const { recorded } = await unseatedWalk();
    if (process.env.STANDUP_RECORD) {
      fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
      fs.writeFileSync(FIXTURE, JSON.stringify(recorded, null, 1) + '\n');
    }
    const fixture = loadUnseated();
    // The walk exercises every branch: speed clamps, collisions, stale seqs, bad payloads, emotes.
    expect(fixture.count).toBe(1000);
    expect(fixture.speed).toBeGreaterThan(20);
    expect(fixture.collision).toBeGreaterThan(5);
    expect(recorded).toEqual(Object.fromEntries(RECORD_KEYS.map((k) => [k, fixture[k]])));
  });

  // Brief MF (cycle 07): the diff rule (see shared/test/fixtureDiff.ts). Replaying with the meadow posts
  // switched off reproduces the previous recording; the stored changedRows are exactly the diff; every
  // direct change is within 1.5 m of a MEADOW_DECOR collider and every knock-on follows one.
  it('diff rule: only moves at a meadow post (and their knock-ons) differ from the previous recording', async () => {
    const fixture = loadUnseated();
    const changed = fixture.changedRows ?? [];
    const d = await diffAgainst(COLLIDERS.slice(424));
    expect(d.prev.recorded.sha256).toBe(fixture.previousSha256 ?? fixture.sha256);
    expect(asJson(d.changedRows)).toEqual(changed);
    expect(sha256(patchToPrevious(d.cur.rows, changed, 'rows'))).toBe(fixture.previousSha256 ?? fixture.sha256);
    const posts = meadowDecorColliders();
    expect(ruleViolations(changed, posts, SEGMENT)).toEqual([]);
    for (const c of changed.filter((c) => c.direct)) expect(posts.map((p) => p.id)).toContain(c.collider);
  });
});

/** Replays the walk with `added` switched off (the previous island) and on the current tree, and diffs them. */
async function diffAgainst(added: readonly Collider[]) {
  const ps: Start[] = [];
  const ns: Start[] = [];
  const prev = await unseatedWalk(added.map((c) => c.id), ps);
  const cur = await unseatedWalk([], ns);
  const geo = (row: unknown, i: number, which: 'old' | 'new') => unseatedGeometry(which === 'old' ? ps : ns)(row, i);
  const changedRows = changedRowsOf('rows', prev.rows, cur.rows, geo, () => false, added, (i) => ps[i]!.state !== ns[i]!.state);
  return { prev, cur, changedRows };
}

// Brief MF: the re-record hook (scripts/rerecord-movement-fixtures.mjs runs only this, with -t re-record).
describe.runIf(process.env.MOVES_FIXTURE_REPORT)('re-record (scripts/rerecord-movement-fixtures.mjs)', { timeout: 300_000 }, () => {
  it('re-record: replays the previous colliders and the current tree, and reports the changed rows', async () => {
    const f = loadUnseated();
    const added = COLLIDERS.slice(f.colliderCount ?? 424);
    const { prev, cur, changedRows } = await diffAgainst(added);
    const reproduced = JSON.stringify(prev.recorded) === JSON.stringify(Object.fromEntries(RECORD_KEYS.map((k) => [k, f[k]])));
    const violations = ruleViolations(changedRows, added, SEGMENT);
    const report = { fixture: 'server/test/fixtures/unseated-moves.json', segment: SEGMENT, reproduced, newColliders: added.map((c) => c.id), previousSha256: f.sha256, sha256: cur.recorded.sha256, changedRows, knockOnRuns: knockOnRuns(changedRows, SEGMENT), violations };
    fs.writeFileSync(path.join(process.env.MOVES_FIXTURE_REPORT!, 'unseated-moves.json'), JSON.stringify(report, null, 1));
    if (process.env.MOVES_FIXTURE_WRITE && reproduced && changedRows.length && violations.length === 0) {
      const next: UnseatedFixture = {
        ...(asJson(cur.recorded) as Omit<UnseatedFixture, 'colliderCount'>),
        colliderCount: COLLIDERS.length,
        previousSha256: f.sha256,
        recordedAt: process.env.MOVES_FIXTURE_COMMIT ?? 'unknown',
        reason: process.env.MOVES_FIXTURE_REASON ?? '',
        changedRows,
      };
      fs.writeFileSync(FIXTURE, JSON.stringify(next, null, 1) + '\n');
    }
  });
});
