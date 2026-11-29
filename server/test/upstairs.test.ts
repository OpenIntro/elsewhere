/**
 * Brief SE (cycle 06): the stairs engine in the room (`BUILD_UPSTAIRS`, off by default).
 *
 * Drives the REAL `WorldRoom.handleMove` on a stand-in room `this` (as server/test/standUp.test.ts
 * does) over the test harness's real services. `Date.now` is pinned so the distance budget is
 * deterministic.
 *
 * `fixtures/moves-level0-room.json` was RECORDED ON THE BASE COMMIT (c7fe967, before any movement
 * code changed) with `UPSTAIRS_RECORD=1`: 2,000 moves through handleMove (inputs, then position,
 * y, rot, anim, location, seq, budget and every correction sent) and the sha256 of 20,000 more.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONFIG, INTERIORS, SPAWN_POINTS, defaultCollisionWorld, groundHeight, pieceColliders, type PieceKind, type PieceLike, type Vec2 } from '@elsewhere/shared';
import type { RoomContext } from '../src/rooms/RoomContext.js';
import { WorldRoom } from '../src/rooms/WorldRoom.js';
import { makeWorld, type World } from './helpers.js';

const MOVE_BUDGET_CAP = CONFIG.movement.runSpeed * 0.6 + CONFIG.movement.distanceSlack;
const ROOM_FIXTURE = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures', 'moves-level0-room.json');
const H = CONFIG.building.storeyHeight;
/** Open meadow west of the Town Square (scripts/lib/cottage.mjs SITE). */
const SITE = { x: -18, z: 1 };

interface Out {
  to: string;
  type: string;
  payload: Record<string, unknown>;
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

function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A 6 x 6 m built room at SITE (doorway south) with a second storey: what the walk passes through. */
function fixtureHouse(): PieceLike[] {
  const out: PieceLike[] = [];
  let n = 0;
  const add = (kind: PieceKind, x: number, z: number, rot: number, level = 0) => {
    out.push({ id: `rx${n++}`, kind, x, z, rot, level, y: groundHeight(SITE.x, SITE.z) + level * H, ownerId: 'fixture' });
  };
  for (const level of [0, 1]) {
    for (const dx of [-2, 0, 2]) {
      for (const dz of [-2, 0, 2]) add('floor', SITE.x + dx, SITE.z + dz, 0, level);
      add(level === 0 && dx === 0 ? 'doorway' : 'wall', SITE.x + dx, SITE.z - 3, 0, level);
      add('wall', SITE.x + dx, SITE.z + 3, 0, level);
      add('wall', SITE.x - 3, SITE.z + dx, 1, level);
      add('wall', SITE.x + 3, SITE.z + dx, 1, level);
    }
    add('table', SITE.x, SITE.z + 0.5, 0, level);
  }
  return out;
}

/** Room `this` stand-in, wired like WorldRoom.createContext; `extra` adds fields the change may read. */
function room(w: World, extra: Record<string, unknown> = {}) {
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
  const self = { state: w.state, moves, dirtyPos: new Set<string>(), svc: { interactions: w.interactions, building: w.building }, ctx, sendTo, ...extra };
  const handleMove = (WorldRoom.prototype as unknown as { handleMove: (sid: string, m: unknown) => void }).handleMove;
  return {
    out,
    moves,
    ctx,
    self,
    dirty: self.dirtyPos,
    track: (sid: string) => moves.set(sid, { lastAt: Date.now(), budget: MOVE_BUDGET_CAP, seq: 0 }),
    move: (sid: string, m: Record<string, unknown>) => handleMove.call(self, sid, m),
    corrections: (sid: string) => out.filter((o) => o.to === sid && o.type === 'correction').map((o) => o.payload),
  };
}
type Room = ReturnType<typeof room>;

const WAYPOINTS: Vec2[] = [SPAWN_POINTS[0]!.position, { x: 0, z: 0 }, ...INTERIORS.map((i) => i.inner.center), { x: SITE.x, z: SITE.z - 5 }, { x: SITE.x, z: SITE.z }, { x: -27, z: 23.8 }];

/** The seeded client: walks, runs, speed-hacks, re-bases on corrections, sends stale / missing seqs. */
async function recordWalk(w: World, r: Room, seed: number, count: number): Promise<unknown[]> {
  const sid = await w.join('Walker', WAYPOINTS[0]!.x, WAYPOINTS[0]!.z);
  r.track(sid);
  const p = w.state.players.get(sid)!;
  const rnd = mulberry32(seed);
  const anims = ['walk', 'run', 'idle', 'walk', 'sit', 'dance', 'bogus', undefined];
  let heading = 0;
  let seq = 0;
  let x = p.x;
  let z = p.z;
  const rows: unknown[] = [];
  for (let i = 0; i < count; i++) {
    if (i % 100 === 0) {
      // Re-seat at the next waypoint (a server-side move, as a teleport would be).
      const wp = WAYPOINTS[(i / 100) % WAYPOINTS.length]!;
      p.x = wp.x;
      p.z = wp.z;
      p.y = groundHeight(wp.x, wp.z);
      x = p.x;
      z = p.z;
    }
    const dtMs = rnd() < 0.03 ? 1500 : 20 + Math.floor(rnd() * 200);
    now += dtMs;
    heading += (rnd() - 0.5) * 1.2;
    const kind = rnd();
    const speed = kind < 0.1 ? 40 : kind < 0.5 ? CONFIG.movement.runSpeed : CONFIG.movement.walkSpeed;
    x += Math.sin(heading) * speed * (dtMs / 1000);
    z += Math.cos(heading) * speed * (dtMs / 1000);
    const m: Record<string, unknown> = { x, z, rot: heading * 3, anim: anims[Math.floor(rnd() * anims.length)] };
    const s = rnd();
    if (s < 0.05) m.seq = seq - Math.floor(rnd() * 3);
    else if (s < 0.1) delete m.seq;
    else m.seq = seq += 1 + (rnd() < 0.05 ? 3 : 0);
    if (rnd() < 0.02) m.x = Number.NaN;
    if (rnd() < 0.02) p.anim = rnd() < 0.5 ? 'dance' : 'wave';
    if (rnd() < 0.3) {
      x = p.x;
      z = p.z;
    }
    const before = r.out.length;
    r.dirty.clear();
    r.move(sid, m);
    if (typeof m.seq === 'number' && m.seq > seq) seq = m.seq;
    if (r.moves.get(sid)!.seq > seq) seq = r.moves.get(sid)!.seq;
    const t = r.moves.get(sid)!;
    rows.push([m.x, m.z, m.rot, m.anim ?? null, m.seq ?? null, p.x, p.z, p.y, p.rot, p.anim, p.location, t.seq, t.budget, t.lastAt - 1_800_000_000_000, r.dirty.size, r.out.slice(before).map((o) => [o.to === sid, o.type, o.payload])]);
  }
  await w.leave(sid);
  return rows;
}

const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

async function roomRun(extra: Record<string, unknown>) {
  const cw = defaultCollisionWorld();
  for (const p of fixtureHouse()) {
    const cols = pieceColliders(p);
    if (cols.length) cw.dynamic.set(p.id, cols);
  }
  const w = await makeWorld();
  try {
    const rows = await recordWalk(w, room(w, extra), 0x5e00, 2000);
    const big = await recordWalk(w, room(w, extra), 0xc600, 20_000);
    return { rows, hashCount: big.length, sha256: sha(big) };
  } finally {
    for (const p of fixtureHouse()) cw.dynamic.remove(p.id);
    await w.close();
  }
}

describe('level-0 room movement is unchanged (fixture recorded on the base commit)', { timeout: 180_000 }, () => {
  it('records / loads the fixture', async () => {
    if (process.env.UPSTAIRS_RECORD) {
      const r = await roomRun({});
      fs.mkdirSync(path.dirname(ROOM_FIXTURE), { recursive: true });
      fs.writeFileSync(ROOM_FIXTURE, JSON.stringify({ baseCommit: 'c7fe967', count: r.rows.length, rows: r.rows, hashCount: r.hashCount, sha256: r.sha256 }) + '\n');
    }
    const f = JSON.parse(fs.readFileSync(ROOM_FIXTURE, 'utf8')) as { baseCommit: string; count: number; rows: unknown[][]; hashCount: number; sha256: string };
    expect(f.baseCommit).toBe('c7fe967');
    expect(f.count).toBe(2000);
    expect(f.hashCount).toBe(20_000);
    // The walk exercises speed clamps and collision corrections.
    const corr = f.rows.flatMap((r) => r[15] as [boolean, string, { reason: string }][]);
    expect(corr.filter((c) => c[2].reason === 'speed').length).toBeGreaterThan(50);
    expect(corr.filter((c) => c[2].reason === 'collision').length).toBeGreaterThan(10);
  });

  const variants: [string, Record<string, unknown>][] = [['flag off (as before)', {}]];
  for (const [name, extra] of variants) {
    it(`2,000 recorded moves and the 20,000-move hash match: ${name}`, async () => {
      const f = JSON.parse(fs.readFileSync(ROOM_FIXTURE, 'utf8')) as { rows: unknown[]; sha256: string };
      const r = await roomRun(extra);
      expect(JSON.parse(JSON.stringify(r.rows))).toEqual(f.rows);
      expect(r.sha256).toBe(f.sha256);
    });
  }
});
