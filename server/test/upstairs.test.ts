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
 *
 * Re-recording (cycle 07, Brief MF; ARCHITECTURE.md "Movement fixtures"): only for a change to the
 * static colliders, and only through `node scripts/rerecord-movement-fixtures.mjs --dry` (prints every
 * direct change, each within 1.5 m of a new collider, and its knock-ons), then without `--dry`. The "diff rule"
 * test enforces that only the stored `changedRows` differ from the previous recording.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import { Decoder, Encoder, Reflection, schema, t } from '@colyseus/schema';
import {
  CONFIG,
  INTERIORS,
  PIECES,
  ROOM_NAME,
  SPAWN_POINTS,
  COLLIDERS,
  defaultCollisionWorld,
  dist,
  groundHeight,
  meadowDecorColliders,
  pieceColliders,
  rotateOffset,
  yawOfRot,
  type Collider,
  type PieceKind,
  type PieceLike,
  type PieceRecord,
  type StairsPlacement,
  type Vec2,
} from '@elsewhere/shared';
import type { StoredProfile } from '../src/persistence/index.js';
import type { RoomContext } from '../src/rooms/RoomContext.js';
import { PlayerState, WorldState } from '../src/rooms/schema.js';
import { WorldRoom, resumeLevel, savedPosition } from '../src/rooms/WorldRoom.js';
import { makeWorld, type World } from './helpers.js';
import { asJson, changedRowsOf, knockOnRuns, patchToPrevious, ruleViolations, sha256, type ChangedRow, type MoveGeometry } from '../../shared/test/fixtureDiff.js';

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
/** A move's start (Brief MF): position, target, and the whole starting state as JSON (position, y, level, anim, location, carried budget / clock / seq, the move sent). */
interface Start {
  from: Vec2;
  to: Vec2 | null;
  state: string;
}

async function recordWalk(w: World, r: Room, seed: number, count: number, starts?: Start[]): Promise<unknown[]> {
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
    if (starts) {
      const t0 = r.moves.get(sid)!;
      const state = JSON.stringify([p.x, p.z, p.y, (p as { level?: number }).level ?? 0, p.anim, p.location, t0.budget, t0.lastAt, t0.seq, now, m]);
      starts.push({ from: { x: p.x, z: p.z }, to: Number.isFinite(m.x) && Number.isFinite(m.z) ? { x: m.x as number, z: m.z as number } : null, state });
    }
    r.move(sid, m);
    if (typeof m.seq === 'number' && m.seq > seq) seq = m.seq;
    if (r.moves.get(sid)!.seq > seq) seq = r.moves.get(sid)!.seq;
    const t = r.moves.get(sid)!;
    if ((p as { level?: number }).level) throw new Error(`left level 0 at move ${i}`); // never, flag on or off
    rows.push([m.x, m.z, m.rot, m.anim ?? null, m.seq ?? null, p.x, p.z, p.y, p.rot, p.anim, p.location, t.seq, t.budget, t.lastAt - 1_800_000_000_000, r.dirty.size, r.out.slice(before).map((o) => [o.to === sid, o.type, o.payload])]);
  }
  await w.leave(sid);
  return rows;
}

const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

/**
 * `without` (Brief MF): static collider ids switched off for the run (the process-wide world and the
 * test world's own), so the re-record can replay the island as the previous recording saw it.
 * `starts` collects each move's start and target (for the diff rule's distances).
 */
async function roomRun(extra: Record<string, unknown>, without: readonly string[] = [], starts?: { rows: Start[]; big: Start[] }) {
  now = 1_800_000_000_000; // as beforeEach sets it: each run starts on the same clock
  const cw = defaultCollisionWorld();
  for (const p of fixtureHouse()) {
    const cols = pieceColliders(p);
    if (cols.length) cw.dynamic.set(p.id, cols);
  }
  const w = await makeWorld();
  for (const id of without) {
    cw.disabled.add(id);
    w.collision.disabled.add(id);
  }
  try {
    const rows = await recordWalk(w, room(w, extra), 0x5e00, 2000, starts?.rows);
    const big = await recordWalk(w, room(w, extra), 0xc600, 20_000, starts?.big);
    return { rows, big, hashCount: big.length, sha256: sha(big) };
  } finally {
    for (const id of without) cw.disabled.delete(id);
    for (const p of fixtureHouse()) cw.dynamic.remove(p.id);
    await w.close();
  }
}

/** The fixture file: the recording, plus (after a re-record, Brief MF) the previous hashes and the changed rows. */
interface RoomFixture {
  baseCommit: string;
  count: number;
  rows: unknown[][];
  hashCount: number;
  sha256: string;
  /** COLLIDERS.length when (re-)recorded; absent: 424, the cycle 05 island the base commit had. */
  colliderCount?: number;
  previousSha256?: string;
  previousRowsSha256?: string;
  recordedAt?: string;
  reason?: string;
  changedRows?: ChangedRow[];
}
const loadRoomFixture = () => JSON.parse(fs.readFileSync(ROOM_FIXTURE, 'utf8')) as RoomFixture;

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

  const variants: [string, Record<string, unknown>][] = [
    ['flag off (as before)', {}],
    ['flag off (explicit)', { upstairs: { enabled: false, stairs: [] } }],
    ['BUILD_UPSTAIRS on, no stairs (production)', { upstairs: { enabled: true, stairs: [] } }],
    ['BUILD_UPSTAIRS on, a flight the walk never reaches', { upstairs: { enabled: true, stairs: [{ id: 'far', x: 500, z: 500, rot: 0, level: 0, y: 0 }] } }],
  ];
  for (const [name, extra] of variants) {
    it(`2,000 recorded moves and the 20,000-move hash match: ${name}`, async () => {
      const f = JSON.parse(fs.readFileSync(ROOM_FIXTURE, 'utf8')) as { rows: unknown[]; sha256: string };
      const r = await roomRun(extra);
      expect(JSON.parse(JSON.stringify(r.rows))).toEqual(f.rows);
      expect(r.sha256).toBe(f.sha256);
    });
  }

  // Brief MF (cycle 07): the diff rule (see shared/test/fixtureDiff.ts). Replaying with the meadow posts
  // switched off reproduces the previous recording; the stored changedRows are exactly the diff between
  // that replay and today's; rebuilding the previous recording from today's moves and changedRows gives
  // the previous hashes; every direct change is within 1.5 m of a MEADOW_DECOR collider and every
  // knock-on follows a direct change in its 100-move segment.
  it('diff rule: only moves at a meadow post (and their knock-ons until the re-seat) differ from the previous recording', async () => {
    const f = loadRoomFixture();
    const changed = f.changedRows ?? [];
    const d = await diffAgainst(COLLIDERS.slice(424));
    expect(d.prev.sha256).toBe(f.previousSha256 ?? f.sha256);
    expect(sha256(d.prev.rows)).toBe(f.previousRowsSha256 ?? sha256(f.rows));
    expect(asJson(d.changedRows)).toEqual(changed);
    expect(sha256(patchToPrevious(d.cur.rows, changed, 'rows'))).toBe(f.previousRowsSha256 ?? sha256(f.rows));
    expect(sha256(patchToPrevious(d.cur.big, changed, 'hash'))).toBe(f.previousSha256 ?? f.sha256);
    const posts = meadowDecorColliders();
    expect(ruleViolations(changed, posts, SEGMENT)).toEqual([]);
    for (const c of changed.filter((c) => c.direct)) expect(posts.map((p) => p.id)).toContain(c.collider);
  });
});

/** The room walk re-seats every 100 moves (`recordWalk`). */
const SEGMENT = 100;

/** A room row's move: start and target (collected by recordWalk), end (the server's position after it). */
const roomGeometry =
  (starts: Start[]) =>
  (row: unknown, i: number): MoveGeometry => {
    const r = row as unknown[];
    return { from: starts[i]!.from, to: starts[i]!.to, end: { x: r[5] as number, z: r[6] as number } };
  };

/** Replays the walk with `added` switched off (the previous island) and on the current tree, and diffs them. */
async function diffAgainst(added: readonly Collider[]) {
  const ps = { rows: [] as Start[], big: [] as Start[] };
  const ns = { rows: [] as Start[], big: [] as Start[] };
  const prev = await roomRun({}, added.map((c) => c.id), ps);
  const cur = await roomRun({}, [], ns);
  const geo = (set: 'rows' | 'big') => (row: unknown, i: number, which: 'old' | 'new') => roomGeometry(which === 'old' ? ps[set] : ns[set])(row, i);
  const startChanged = (set: 'rows' | 'big') => (i: number) => ps[set][i]!.state !== ns[set][i]!.state;
  const changedRows = [
    ...changedRowsOf('rows', prev.rows, cur.rows, geo('rows'), () => false, added, startChanged('rows')),
    ...changedRowsOf('hash', prev.big, cur.big, geo('big'), () => false, added, startChanged('big')),
  ];
  return { prev, cur, changedRows };
}

// Brief MF: the re-record hook (scripts/rerecord-movement-fixtures.mjs runs only this, with -t re-record).
describe.runIf(process.env.MOVES_FIXTURE_REPORT)('re-record (scripts/rerecord-movement-fixtures.mjs)', { timeout: 300_000 }, () => {
  it('re-record: replays the previous colliders and the current tree, and reports the changed rows', async () => {
    const f = loadRoomFixture();
    const added = COLLIDERS.slice(f.colliderCount ?? 424);
    const { prev, cur, changedRows } = await diffAgainst(added);
    const reproduced = prev.sha256 === f.sha256 && sha256(prev.rows) === sha256(f.rows);
    const violations = ruleViolations(changedRows, added, SEGMENT);
    const report = { fixture: 'server/test/fixtures/moves-level0-room.json', segment: SEGMENT, reproduced, newColliders: added.map((c) => c.id), previousSha256: f.sha256, sha256: cur.sha256, changedRows, knockOnRuns: knockOnRuns(changedRows, SEGMENT), violations };
    fs.writeFileSync(path.join(process.env.MOVES_FIXTURE_REPORT!, 'moves-level0-room.json'), JSON.stringify(report, null, 1));
    if (process.env.MOVES_FIXTURE_WRITE && reproduced && changedRows.length && violations.length === 0) {
      const next: RoomFixture = {
        baseCommit: f.baseCommit,
        count: cur.rows.length,
        rows: asJson(cur.rows) as unknown[][],
        hashCount: cur.hashCount,
        sha256: cur.sha256,
        colliderCount: COLLIDERS.length,
        previousSha256: f.sha256,
        previousRowsSha256: sha256(f.rows),
        recordedAt: process.env.MOVES_FIXTURE_COMMIT ?? 'unknown',
        reason: process.env.MOVES_FIXTURE_REASON ?? '',
        changedRows,
      };
      fs.writeFileSync(ROOM_FIXTURE, JSON.stringify(next) + '\n');
    }
  });
});

// ---------------------------------------------------------------------------
// The stairs engine with BUILD_UPSTAIRS on and an injected flight of stairs
// ---------------------------------------------------------------------------

const BASE = groundHeight(SITE.x, SITE.z);

/** A built room at SITE with a second storey; the flight climbs north inside its west wall to a landing. */
function twoStoreyHouse(): PieceRecord[] {
  const out: PieceRecord[] = [];
  let n = 0;
  const add = (kind: PieceKind, x: number, z: number, rot: number, level = 0) =>
    out.push({ id: `up${n++}`, kind, x, z, rot, level, y: BASE + level * H, ownerId: 'fixture', ownerName: 'Fixture', variant: PIECES[kind].variants[0]!.id });
  for (const level of [0, 1]) {
    for (const d of [-2, 0, 2]) {
      add(level === 0 && d === 0 ? 'doorway' : 'wall', SITE.x + d, SITE.z - 3, 0, level);
      add('wall', SITE.x + d, SITE.z + 3, 0, level);
      add('wall', SITE.x - 3, SITE.z + d, 1, level);
      add('wall', SITE.x + 3, SITE.z + d, 1, level);
    }
  }
  for (const dx of [-2, 0, 2])
    for (const dz of [-2, 0, 2]) {
      add('floor', SITE.x + dx, SITE.z + dz, 0, 0);
      // The stairwell: no level-1 tiles over the flight (west column, south and middle rows).
      if (!(dx === -2 && dz !== 2)) add('floor', SITE.x + dx, SITE.z + dz, 0, 1);
    }
  return out;
}
const FLIGHT: StairsPlacement = { id: 'st1', x: SITE.x - 2, z: SITE.z, rot: 0, level: 0, y: BASE };
const onFlight = (x: number, z: number): Vec2 => {
  const o = rotateOffset({ x, z }, yawOfRot(FLIGHT.rot));
  return { x: FLIGHT.x + o.x, z: FLIGHT.z + o.z };
};
const BOTTOM = onFlight(0, -2.2);
const LANDING = onFlight(0, 2.3);

async function upstairsWorld() {
  const w = await makeWorld({ building: true });
  const cw = defaultCollisionWorld();
  const pieces = twoStoreyHouse();
  for (const p of pieces) {
    w.building!.index.add(p);
    const c = pieceColliders(p);
    if (c.length) cw.dynamic.set(p.id, c);
  }
  return {
    w,
    async close() {
      for (const p of pieces) cw.dynamic.remove(p.id);
      await w.close();
    },
  };
}

/** A client walking (0.2 m per move at 15 Hz) to `to`; `claim` is the level it says it is on (omitted when undefined). */
function walkTo(r: Room, sid: string, w: World, to: Vec2, seq: { n: number }, claim?: () => number | undefined): void {
  const p = w.state.players.get(sid)!;
  for (let i = 0; i < 200; i++) {
    const d = dist({ x: p.x, z: p.z }, to);
    if (d < 0.05) return;
    const k = Math.min(1, 0.2 / d);
    now += Math.round(1000 / CONFIG.movement.sendRateHz);
    const m: Record<string, unknown> = { x: p.x + (to.x - p.x) * k, z: p.z + (to.z - p.z) * k, rot: 0, anim: 'walk', seq: ++seq.n };
    const c = claim?.();
    if (c !== undefined) m.level = c;
    r.move(sid, m);
  }
  throw new Error(`did not reach ${to.x},${to.z} (at ${p.x},${p.z})`);
}

const ON = (stairs: readonly StairsPlacement[] = [FLIGHT]) => ({ upstairs: { enabled: true, stairs } });

describe('BUILD_UPSTAIRS on, with an injected flight of stairs', { timeout: 60_000 }, () => {
  it('a walk up the stairs reaches level 1 and the walk down returns to 0, with no corrections', async () => {
    const { w, close } = await upstairsWorld();
    const r = room(w, ON());
    const sid = await w.join('Climber', BOTTOM.x, BOTTOM.z);
    r.track(sid);
    const p = w.state.players.get(sid)!;
    const seq = { n: 0 };
    walkTo(r, sid, w, onFlight(0, 0), seq);
    // Halfway up the run: still level 0, standing on the stairs.
    expect(p.level).toBe(0);
    expect(p.y).toBeCloseTo(BASE + H / 2, 4);
    walkTo(r, sid, w, LANDING, seq);
    expect(p.level).toBe(1);
    expect(p.y).toBeCloseTo(BASE + H, 4);
    // Walking about upstairs keeps level 1.
    walkTo(r, sid, w, { x: SITE.x + 1.5, z: SITE.z + 2 }, seq);
    expect(p.level).toBe(1);
    walkTo(r, sid, w, LANDING, seq);
    walkTo(r, sid, w, BOTTOM, seq);
    expect(p.level).toBe(0);
    expect(p.y).toBeCloseTo(groundHeight(p.x, p.z), 6);
    expect(r.corrections(sid)).toEqual([]);
    await close();
  });

  it('upstairs, the rail along the stairwell holds you on level 1', async () => {
    const { w, close } = await upstairsWorld();
    const r = room(w, ON());
    const sid = await w.join('Climber', BOTTOM.x, BOTTOM.z);
    r.track(sid);
    const p = w.state.players.get(sid)!;
    const seq = { n: 0 };
    walkTo(r, sid, w, LANDING, seq);
    expect(p.level).toBe(1);
    // East of the stairwell on level 1, try to step west over the rail into it.
    walkTo(r, sid, w, { x: SITE.x, z: SITE.z + 2 }, seq);
    walkTo(r, sid, w, { x: SITE.x, z: SITE.z }, seq);
    expect(r.corrections(sid)).toEqual([]);
    now += 400;
    r.move(sid, { x: SITE.x - 2, z: SITE.z, rot: 0, anim: 'walk', seq: ++seq.n });
    expect(p.level).toBe(1);
    expect(p.x).toBeGreaterThan(SITE.x - 1 + CONFIG.movement.playerRadius - 0.01);
    expect(r.corrections(sid).at(-1)?.reason).toBe('collision');
    await close();
  });

  it('a forged level claim, or a jump without stairs, is corrected and changes nothing', async () => {
    const { w, close } = await upstairsWorld();
    const r = room(w, ON());
    const sid = await w.join('Forger', SITE.x + 1, SITE.z);
    r.track(sid);
    const p = w.state.players.get(sid)!;
    const seq = { n: 0 };
    // Walking across the room (no stairs) while claiming level 1: every move corrected, level stays 0.
    walkTo(r, sid, w, { x: SITE.x + 1, z: SITE.z + 2 }, seq, () => 1);
    expect(p.level).toBe(0);
    expect(p.y).toBeCloseTo(groundHeight(p.x, p.z), 6);
    const c = r.corrections(sid);
    expect(c.length).toBeGreaterThan(5);
    expect(c.every((x) => x.reason === 'collision')).toBe(true);
    // An honest claim is not corrected.
    const before = r.corrections(sid).length;
    walkTo(r, sid, w, { x: SITE.x + 1, z: SITE.z }, seq, () => 0);
    expect(r.corrections(sid).length).toBe(before);
    // Climb for real, then claim another level upstairs: corrected, still level 1.
    walkTo(r, sid, w, BOTTOM, seq);
    walkTo(r, sid, w, LANDING, seq);
    expect(p.level).toBe(1);
    for (const claim of [0, 2, -1, 1.5, Number.NaN]) {
      const n = r.corrections(sid).length;
      now += 70;
      r.move(sid, { x: p.x, z: p.z + 0.05, rot: 0, anim: 'walk', seq: ++seq.n, level: claim });
      expect(p.level).toBe(1);
      expect(r.corrections(sid).length).toBe(n + 1);
    }
    await close();
  });

  it('Unstuck from level 1 returns to level 0 at the Town Square', async () => {
    const { w, close } = await upstairsWorld();
    const r = room(w, ON());
    const sid = await w.join('Stuck', BOTTOM.x, BOTTOM.z);
    r.track(sid);
    const p = w.state.players.get(sid)!;
    walkTo(r, sid, w, LANDING, { n: 0 });
    expect(p.level).toBe(1);
    w.building!.unstuck(r.ctx, sid);
    expect(p.level).toBe(0);
    expect(Math.min(...SPAWN_POINTS.map((s) => dist(s.position, { x: p.x, z: p.z })))).toBeLessThan(2);
    expect(p.y).toBeCloseTo(groundHeight(p.x, p.z), 6);
    expect(w.received(sid, 'notice')).toContainEqual(expect.objectContaining({ code: 'unstuck', text: 'Back in the Town Square.' }));
    await close();
  });

  it("the room's teleport (portals, seat exits, Unstuck) always lands on the ground level", () => {
    const state = new WorldState();
    const out: unknown[] = [];
    state.players.set('a', new PlayerState({ id: 'a', x: 1, z: 1, level: 1 }));
    const fake = { state, moves: new Map(), sendTo: (_s: string, _t: string, pl: unknown) => void out.push(pl), clients: [], profiles: new Map() };
    const ctx = (WorldRoom.prototype as unknown as { createContext: () => RoomContext }).createContext.call(fake);
    ctx.teleport('a', 0, 2);
    expect(state.players.get('a')!.level).toBe(0);
    expect(out).toHaveLength(1);
  });

  it('reconnect resumes level 1: the same session keeps it, and a fresh rejoin resumes it from the saved position', async () => {
    const { w, close } = await upstairsWorld();
    const r = room(w, ON());
    const sid = await w.join('Rejoiner', BOTTOM.x, BOTTOM.z);
    r.track(sid);
    const p = w.state.players.get(sid)!;
    const seq = { n: 0 };
    walkTo(r, sid, w, LANDING, seq);
    expect(p.level).toBe(1);
    // Same session after a drop (onReconnect): the body never left, and walking on stays upstairs.
    now += 5000;
    await (WorldRoom.prototype as unknown as { onReconnect: (c: unknown) => Promise<void> }).onReconnect.call(r.self, { sessionId: sid });
    walkTo(r, sid, w, { x: SITE.x + 1, z: SITE.z + 2 }, seq);
    expect(p.level).toBe(1);
    expect(r.corrections(sid)).toEqual([]);
    // What the room saves: {x, z} on the ground exactly as before, plus `level` upstairs.
    const saved = savedPosition(p);
    expect(saved).toEqual({ x: Math.round(p.x * 100) / 100, z: Math.round(p.z * 100) / 100, level: 1 });
    expect(savedPosition(new PlayerState({ x: 1.234, z: 5.678 }))).toEqual({ x: 1.23, z: 5.68 });
    expect(Object.keys(savedPosition(new PlayerState({ x: 1, z: 2 })))).toEqual(['x', 'z']);
    const profile = w.ctx.getProfile(sid)!;
    await w.persistence.profiles.savePosition(profile.id, saved, now);
    const stored = (await w.persistence.profiles.get(profile.id))!;
    expect(stored.lastPosition).toEqual(saved);
    // A fresh join through the REAL onJoin. Flag on: resumes upstairs. Flag off: on the ground.
    for (const enabled of [true, false]) {
      const sid2 = await joiner(w, { enabled, stairs: [FLIGHT] })(stored);
      const q = w.state.players.get(sid2)!;
      if (enabled) {
        expect(q.level).toBe(1);
        expect([q.x, q.z]).toEqual([saved.x, saved.z]);
        expect(q.y).toBeCloseTo(BASE + H, 4);
      } else {
        expect(q.level).toBe(0);
        expect(q.y).toBeCloseTo(groundHeight(q.x, q.z), 6);
      }
      w.state.players.delete(sid2);
    }
    // No floor there any more (or another level, or no index): resume on the ground.
    expect(resumeLevel(saved, w.building!.index, [FLIGHT])).toMatchObject({ level: 1 });
    expect(resumeLevel({ ...saved, level: 2 }, w.building!.index, [FLIGHT])).toBeNull();
    expect(resumeLevel({ ...saved, level: 'x' }, w.building!.index, [FLIGHT])).toBeNull();
    expect(resumeLevel({ x: SITE.x + 9, z: SITE.z, level: 1 }, w.building!.index, [FLIGHT])).toBeNull();
    expect(resumeLevel(saved, undefined, [FLIGHT])).toBeNull();
    await close();
  });
});

/** Runs the REAL WorldRoom.onJoin on a stand-in room over the harness services; resolves to the new sessionId. */
function joiner(w: World, upstairs: { enabled: boolean; stairs: readonly StairsPlacement[] }) {
  const self = {
    state: w.state,
    moves: new Map(),
    profiles: new Map(),
    joinedAt: new Map(),
    joinCounter: 0,
    roomId: 'test',
    upstairs,
    ctx: w.ctx,
    svc: { persistence: w.persistence, hooks: [], collective: w.collective, moderation: w.moderation, chat: w.chat, building: w.building, memory: w.memory },
    sendTo: () => undefined,
  };
  return async (profile: StoredProfile) => {
    const sessionId = `join_${upstairs.enabled ? 'on' : 'off'}`;
    await (WorldRoom.prototype as unknown as { onJoin: (c: unknown, o: unknown) => Promise<void> }).onJoin.call(self, { sessionId, auth: { profile } }, {});
    return sessionId;
  };
}

describe('BUILD_UPSTAIRS off, or on with no stairs (production): level is always 0', { timeout: 60_000 }, () => {
  async function climb(extra: Record<string, unknown>) {
    const { w, close } = await upstairsWorld();
    const r = room(w, extra);
    const sid = await w.join('Climber', BOTTOM.x, BOTTOM.z);
    r.track(sid);
    const p = w.state.players.get(sid)!;
    const trace: unknown[] = [];
    const seq = { n: 0 };
    for (const to of [onFlight(0, 0), LANDING, { x: SITE.x + 1.5, z: SITE.z + 2 }, LANDING, BOTTOM]) {
      walkTo(r, sid, w, to, seq);
      trace.push([p.x, p.z, p.y, p.level]);
      expect(p.level).toBe(0);
      expect(p.y).toBeCloseTo(groundHeight(p.x, p.z), 5);
    }
    // A forged claim is still corrected.
    now += 70;
    r.move(sid, { x: p.x, z: p.z + 0.05, rot: 0, anim: 'walk', seq: ++seq.n, level: 1 });
    expect(p.level).toBe(0);
    expect(r.corrections(sid).at(-1)?.reason).toBe('collision');
    trace.push(r.corrections(sid));
    await close();
    return trace;
  }
  it('the same walk up the stairs stays on level 0, identical with the flag off and on with no stairs', async () => {
    const off = await climb({});
    const offWithStairs = await climb({ upstairs: { enabled: false, stairs: [FLIGHT] } });
    const onNoStairs = await climb(ON([]));
    expect(offWithStairs).toEqual(off);
    expect(onNoStairs).toEqual(off);
  });
  it('BUILD_UPSTAIRS is read from the environment and is on by default', async () => {
    for (const [v, on] of [[undefined, true], ['', true], ['1', true], ['true', true], ['0', false], ['false', false], ['yes', true]] as const) {
      vi.resetModules();
      if (v === undefined) delete process.env.BUILD_UPSTAIRS;
      else vi.stubEnv('BUILD_UPSTAIRS', v);
      expect((await import('../src/env.js')).ENV.buildUpstairs).toBe(on);
    }
    vi.unstubAllEnvs();
    vi.resetModules();
  });
});

// ---------------------------------------------------------------------------
// Wire compatibility of the appended `level` field
// ---------------------------------------------------------------------------

/** cycle 05's PlayerState, verbatim (what every existing client and suite knows). */
const OldPlayerState = schema(
  {
    id: t.string().default(''),
    profileId: t.string().default(''),
    name: t.string().default(''),
    appearance: t.string().default('{}'),
    x: t.float32().default(0),
    y: t.float32().default(0),
    z: t.float32().default(0),
    rot: t.float32().default(0),
    anim: t.string().default('idle'),
    seat: t.string().default(''),
    held: t.string().default(''),
    animSeq: t.uint16().default(0),
    location: t.string().default(''),
    typing: t.boolean().default(false),
  },
  'OldPlayerState',
);

describe('wire compatibility: `level` is appended to PlayerState', () => {
  const fields = { id: 'a', profileId: 'p1', name: 'Ada', appearance: '{"hair":1}', x: 1.5, y: 0.25, z: -2, rot: 0.5, anim: 'walk', seat: '', held: 'shell', animSeq: 3, location: 'town_square', typing: true };
  const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
  it('full state: the old encoding is unchanged and `level` rides after it as the last field', () => {
    const a = hex(new Encoder(new OldPlayerState(fields)).encodeAll());
    const b = hex(new Encoder(new PlayerState(fields)).encodeAll());
    expect(b.startsWith(a)).toBe(true);
    expect(b.slice(a.length)).toBe('8e00'); // field index 14 = level, value 0
  });
  it('patches of every existing field are byte-identical', () => {
    const o = new OldPlayerState(fields);
    const n = new PlayerState(fields);
    const oe = new Encoder(o);
    const ne = new Encoder(n);
    oe.encodeAll();
    ne.encodeAll();
    oe.discardChanges();
    ne.discardChanges();
    const steps: [string, unknown][] = [['x', 7.25], ['z', 3], ['y', 1], ['rot', -1], ['anim', 'run'], ['seat', 'bench_1#0'], ['animSeq', 4], ['location', ''], ['typing', false], ['name', 'Bo'], ['held', '']];
    for (const [k, v] of steps) {
      (o as unknown as Record<string, unknown>)[k] = v;
      (n as unknown as Record<string, unknown>)[k] = v;
      expect(hex(ne.encode())).toBe(hex(oe.encode()));
      oe.discardChanges();
      ne.discardChanges();
    }
  });
  it('a decoder that only knows the old fields reads the new state (and ignores `level`)', () => {
    const d = new Decoder(new OldPlayerState());
    d.decode(new Encoder(new PlayerState({ ...fields, level: 1 })).encodeAll());
    expect((d.state as unknown as { toJSON(): unknown }).toJSON()).toEqual(fields);
  });
  it('a reflection client (what @colyseus/sdk does) sees every old field and level = 0', () => {
    const s = new WorldState();
    const enc = new Encoder(s);
    s.players.set('a', new PlayerState(fields));
    const dec = Reflection.decode(Reflection.encode(enc));
    dec.decode(enc.encodeAll());
    const players = (dec.state as unknown as { toJSON(): { players: Record<string, object> } }).toJSON().players;
    expect(players.a).toEqual({ ...fields, level: 0 });
    expect(Object.keys(players.a!).at(-1)).toBe('level');
  });
});

describe('live: a real @colyseus/sdk client (flag on, as in production)', { timeout: 60_000 }, () => {
  it('joins, sees level 0, moves, and a forged level claim gets a correction', async () => {
    vi.restoreAllMocks(); // real time for the network
    const { defineRoom, defineServer } = await import('@colyseus/core');
    const { WebSocketTransport } = await import('@colyseus/ws-transport');
    const { Client } = await import('@colyseus/sdk');
    const { WorldRoom: LiveRoom } = await import('../src/rooms/WorldRoom.js');
    const { initServices } = await import('../src/services.js');
    const { createPersistence } = await import('../src/persistence/index.js');
    const svc = await initServices({ persistence: createPersistence({ dataDir: 'memory://' }) });
    const transport = new WebSocketTransport();
    const server = defineServer({ rooms: { [ROOM_NAME]: defineRoom(LiveRoom) }, transport, greet: false, gracefullyShutdown: false });
    await server.listen(0);
    try {
      const base = `http://localhost:${(transport.server!.address() as AddressInfo).port}`;
      const room = await new Client(base).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, name: 'Wire' });
      const corrections: { reason: string; seq: number }[] = [];
      room.onMessage('correction', (m: { reason: string; seq: number }) => void corrections.push(m));
      room.onMessage('*', () => undefined);
      const until = async (pred: () => boolean) => {
        const t0 = Date.now();
        while (!pred()) {
          if (Date.now() - t0 > 5000) throw new Error('timed out');
          await new Promise((res) => setTimeout(res, 25));
        }
      };
      const me = () => (room.state as unknown as { players?: Map<string, Record<string, unknown>> }).players?.get(room.sessionId);
      await until(() => !!me());
      expect(me()!.level).toBe(0);
      for (const k of ['id', 'profileId', 'name', 'appearance', 'x', 'y', 'z', 'rot', 'anim', 'seat', 'held', 'animSeq', 'location', 'typing']) expect(me()![k]).toBeDefined();
      const x0 = me()!.x as number;
      const z0 = me()!.z as number;
      room.send('move', { x: x0 + 0.1, z: z0, rot: 0, anim: 'walk', seq: 1 });
      await new Promise((res) => setTimeout(res, 150));
      room.send('move', { x: x0 + 0.2, z: z0, rot: 0, anim: 'walk', seq: 2, level: 1 });
      await until(() => corrections.some((c) => c.seq === 2));
      expect(corrections.filter((c) => c.seq === 1)).toEqual([]);
      expect(me()!.level).toBe(0);
      await room.leave();
    } finally {
      await server.gracefullyShutdown(false);
      svc.gazette.stop();
      await svc.persistence.close();
    }
  });
});
