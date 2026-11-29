/**
 * Room drag and "Floor this room" (cycle 05 Brief RD; client/src/build/dragPlan.ts): a 4 x 4 room is one
 * drag — 7 walls + 1 doorway round the outline (corners once), floors only when the house stands
 * propped or the Floors checkbox is on; Rotate moves the doorway round the sides; an oversized room is
 * an empty plan with the cap's text; on a 0.6 m slope every piece gets one level, walls go before
 * floors and the queue re-validates each; every request is what the single ghost would send. "Floor
 * this room" plans the missing tiles of a room of your OWN walls only, and is not offered for a full
 * floor or a room partly made of someone else's walls.
 */
import { describe, expect, it } from 'vitest';
import { PIECES, PieceIndex, groundHeight, groundRange, footprintOf, validatePlacement, type PieceKind, type PieceRecord } from '@elsewhere/shared';
import {
  DRAG_MAX,
  ROOM_PROPPED,
  ROOM_TOO_BIG,
  aimRequest,
  floorThisRoom,
  nearestRoomSide,
  planFloorThisRoom,
  planRoom,
  planRoomDrag,
  roomApplies,
  roomCountLabel,
  roomRect,
  type DragPlan,
} from '../src/build/dragPlan.js';
import { DragQueue, TokenBucket, type QueueItem } from '../src/build/dragQueue.js';

/** Sites (scanned with the shared predicate): flat open land (rise 0.0 m over 4 x 4), a 0.65 m slope, a 0.43 m slope for the hut. */
const FLAT = { x: -26, z: 16 };
const SLOPE = { x: 24, z: -25 };
const HUT = { x: 25, z: -31 };
const corner = (c: { x: number; z: number }, w = 4, d = 4) => ({ x: c.x + w, z: c.z + d });

const variant = (k: PieceKind) => PIECES[k].variants[0]!.id;
const ctxOf = (index = new PieceIndex<PieceRecord>(), builderId = 'me') => ({ index, builderId, builderPos: null, players: [] });
const key = (c: { x: number; z: number }) => `${c.x},${c.z}`;
let seq = 0;

/** Place a list of requests one by one through the shared predicate (as the server would), as `owner`. */
function build(index: PieceIndex<PieceRecord>, reqs: readonly { kind: PieceKind; x: number; z: number; rot: number; level?: number; variant?: string }[], owner = 'me'): PieceRecord[] {
  const out: PieceRecord[] = [];
  for (const r of reqs) {
    const res = validatePlacement({ kind: r.kind, variant: r.variant ?? variant(r.kind), x: r.x, z: r.z, rot: r.rot, level: r.level ?? 0 }, ctxOf(index, owner));
    if (!res.ok) throw new Error(`${r.kind} at ${r.x},${r.z}: ${res.reason}`);
    const p: PieceRecord = { id: `p${seq++}`, kind: res.kind, variant: res.variant, x: res.x, z: res.z, rot: res.rot, level: res.level, y: res.y, ownerId: owner, ownerName: owner };
    index.add(p);
    out.push(p);
  }
  return out;
}

/** The walls of a 4 x 4 hut at c (one doorway on the south side), uphill first (as a cycle 04 builder would, one level). */
function hutWalls(c: { x: number; z: number }) {
  return planRoom(c, corner(c), 'wall', 2, false)
    .cells.map((w) => ({ kind: w.kind, x: w.x, z: w.z, rot: w.rot }))
    .sort((a, b) => groundRange(footprintOf(b)).max - groundRange(footprintOf(a)).max);
}

describe('planRoom: a whole room in one drag', () => {
  it('a 4 x 4 room is 7 walls + 1 doorway round the outline, corners not duplicated; floors only when asked', () => {
    const { cells, message } = planRoom(FLAT, corner(FLAT), 'wall', 0, false);
    expect(message).toBe('');
    expect(cells.length).toBe(8);
    expect(cells.filter((c) => c.kind === 'wall').length).toBe(7);
    expect(cells.filter((c) => c.kind === 'doorway').length).toBe(1);
    // Every wall on the outline, each 2 m span used once: no two cells share a centre, none at a corner.
    expect(new Set(cells.map(key)).size).toBe(8);
    const r = { minX: FLAT.x, maxX: FLAT.x + 4, minZ: FLAT.z, maxZ: FLAT.z + 4 };
    for (const c of cells) {
      const f = footprintOf(c);
      const alongX = c.rot % 2 === 0;
      if (alongX) expect([r.minZ, r.maxZ]).toContain(c.z);
      else expect([r.minX, r.maxX]).toContain(c.x);
      // Inside the outline's span, never past a corner.
      expect(f.minX).toBeGreaterThanOrEqual(r.minX - 0.13);
      expect(f.maxX).toBeLessThanOrEqual(r.maxX + 0.13);
      expect(f.minZ).toBeGreaterThanOrEqual(r.minZ - 0.13);
      expect(f.maxZ).toBeLessThanOrEqual(r.maxZ + 0.13);
      expect([c.x, c.z].some((v) => [r.minX, r.maxX, r.minZ, r.maxZ].includes(v))).toBe(true);
      expect(cells.some((o) => o !== c && o.x === c.x && o.z === c.z)).toBe(false);
    }
    // The outline is closed: each side's walls cover it end to end.
    const covered = (horizontal: boolean, line: number) =>
      cells
        .filter((c) => (horizontal ? c.rot % 2 === 0 && c.z === line : c.rot % 2 === 1 && c.x === line))
        .reduce((s, c) => s + PIECES[c.kind].w, 0);
    expect([covered(true, r.minZ), covered(true, r.maxZ), covered(false, r.minX), covered(false, r.maxX)]).toEqual([4, 4, 4, 4]);
    // With floors: the 4 tiles inside, after the walls.
    const withFloors = planRoom(FLAT, corner(FLAT), 'wall', 0, true).cells;
    expect(withFloors.length).toBe(12);
    expect(withFloors.slice(8).map((c) => c.kind)).toEqual(['floor', 'floor', 'floor', 'floor']);
    expect(withFloors.slice(8).map(key).sort()).toEqual([`${FLAT.x + 1},${FLAT.z + 1}`, `${FLAT.x + 3},${FLAT.z + 1}`, `${FLAT.x + 1},${FLAT.z + 3}`, `${FLAT.x + 3},${FLAT.z + 3}`].sort());
  });

  it('on flat ground the drag plans no floors unless the Floors checkbox is on; propped walls bring them', () => {
    const flat = planRoomDrag(FLAT, corner(FLAT), 'wall', variant('wall'), variant('floor'), 0, false, null, ctxOf(), groundHeight)!;
    expect(flat.cells.length).toBe(8);
    expect(flat.cells.every((c) => c.ok && c.req.level === 0)).toBe(true);
    expect(roomCountLabel(flat.cells)).toBe('7 walls, 1 doorway');
    const chosen = planRoomDrag(FLAT, corner(FLAT), 'wall', variant('wall'), variant('floor'), 0, true, null, ctxOf(), groundHeight)!;
    expect(chosen.cells.length).toBe(12);
    expect(roomCountLabel(chosen.cells)).toBe('7 walls, 1 doorway, 4 floor tiles');
    const slope = planRoomDrag(SLOPE, corner(SLOPE), 'wall', variant('wall'), variant('floor'), 0, false, null, ctxOf(), groundHeight)!;
    expect(slope.cells.filter((c) => c.req.kind === 'floor').length).toBe(4);
    expect(slope.cells.some((c) => c.req.kind !== 'floor' && c.y - groundRange(footprintOf(c.req)).min > ROOM_PROPPED)).toBe(true);
  });

  it('Rotate moves the doorway to each side in turn (north, east, south, west)', () => {
    const r = roomRect(FLAT, corner(FLAT));
    const doorAt = (side: number) => planRoom(FLAT, corner(FLAT), 'wall', side, false).cells.find((c) => c.kind === 'doorway')!;
    const sides = [0, 1, 2, 3, 4].map(doorAt);
    expect(sides[0]!.z).toBe(r.minZ);
    expect(sides[0]!.rot % 2).toBe(0);
    expect(sides[1]!.x).toBe(r.maxX);
    expect(sides[1]!.rot % 2).toBe(1);
    expect(sides[2]!.z).toBe(r.maxZ);
    expect(sides[3]!.x).toBe(r.minX);
    expect(sides[4]).toEqual(sides[0]);
    expect(new Set(sides.slice(0, 4).map(key)).size).toBe(4);
    // Each time still 7 walls + 1 doorway.
    for (let s = 0; s < 4; s++) expect(planRoom(FLAT, corner(FLAT), 'wall', s, false).cells.filter((c) => c.kind === 'wall').length).toBe(7);
    // The first side is the one nearest the player.
    expect(nearestRoomSide(r, { x: FLAT.x + 2, z: FLAT.z + 9 })).toBe(2);
    expect(nearestRoomSide(r, { x: FLAT.x - 5, z: FLAT.z + 2 })).toBe(3);
    // A fence pen gets a gate; roofs and floors drag no room.
    expect(planRoom(FLAT, corner(FLAT), 'fence', 0, false).cells.filter((c) => c.kind === 'gate').length).toBe(1);
    expect(['wall', 'wall_window', 'fence'].every((k) => roomApplies(k as PieceKind))).toBe(true);
    expect(['floor', 'house_roof', 'doorway', 'half_wall'].some((k) => roomApplies(k as PieceKind))).toBe(false);
  });

  it('an oversized room gives the text and an empty plan (the 16 cap)', () => {
    // 6 x 4 m with floors is exactly 16 (10 walls + 6 floors): it fits.
    expect(planRoom(FLAT, corner(FLAT, 6, 4), 'wall', 0, true).cells.length).toBe(DRAG_MAX);
    for (const [w, d, floors] of [
      [6, 6, true],
      [8, 4, true],
      [10, 8, false],
    ] as const) {
      const r = planRoom(FLAT, corner(FLAT, w, d), 'wall', 0, floors);
      expect(r.cells).toEqual([]);
      expect(r.message).toBe(ROOM_TOO_BIG);
    }
    expect(ROOM_TOO_BIG).toBe('Too big for one drag — 6 x 4 m at most with floors');
    // The text names the real limit: the room it names fits with floors, one 2 m step more either way does not.
    const [, tw, td] = /(\d+) x (\d+) m/.exec(ROOM_TOO_BIG)!.map(Number) as [number, number, number];
    expect(planRoom(FLAT, corner(FLAT, tw, td), 'wall', 0, true).cells.length).toBeGreaterThan(0);
    expect(planRoom(FLAT, corner(FLAT, tw + 2, td), 'wall', 0, true).cells).toEqual([]);
    expect(planRoom(FLAT, corner(FLAT, tw, td + 2), 'wall', 0, true).cells).toEqual([]);
    const plan = planRoomDrag(FLAT, corner(FLAT, 6, 6), 'wall', variant('wall'), variant('floor'), 0, true, null, ctxOf(), groundHeight)!;
    expect(plan.cells).toEqual([]);
    expect(plan.message).toBe(ROOM_TOO_BIG);
    // On a slope, a room that only fits without floors is too big once its propped walls bring floors.
    const propped = planRoomDrag(SLOPE, corner(SLOPE, 8, 4), 'wall', variant('wall'), variant('floor'), 0, false, null, ctxOf(), groundHeight)!;
    expect(propped.cells).toEqual([]);
    expect(propped.message).toBe(ROOM_TOO_BIG);
  });

  it('on a 0.6 m slope all pieces get one level, walls are sent before floors, and the queue re-validates each', () => {
    const g = groundRange({ minX: SLOPE.x, maxX: SLOPE.x + 4, minZ: SLOPE.z, maxZ: SLOPE.z + 4 });
    expect(g.max - g.min).toBeGreaterThan(0.55);
    const plan = planRoomDrag(SLOPE, corner(SLOPE), 'wall', variant('wall'), variant('floor'), 1, false, null, ctxOf(), groundHeight)!;
    expect(plan.cells.length).toBe(12);
    expect(plan.cells.every((c) => c.ok && c.req.level === 0)).toBe(true);
    expect(new Set(plan.cells.map((c) => c.y)).size).toBe(1);
    const kinds = plan.cells.map((c) => c.req.kind);
    expect(kinds.lastIndexOf('wall')).toBeLessThan(kinds.indexOf('floor'));
    expect(kinds.lastIndexOf('doorway')).toBeLessThan(kinds.indexOf('floor'));
    // Through the cycle 04 queue (fake clock): each request re-validated right before it is sent,
    // against the pieces placed before it; the "server" (the same predicate) places them all at one level.
    const index = new PieceIndex<PieceRecord>();
    let t = 0;
    let id = 0;
    const timers = new Map<number, { at: number; fn: () => void }>();
    const checked: string[] = [];
    const placed: PieceRecord[] = [];
    let q: DragQueue;
    q = new DragQueue({
      now: () => t,
      setTimer: (fn, ms) => (timers.set(++id, { at: t + ms, fn }), id),
      clearTimer: (h) => void timers.delete(h as number),
      bucket: new TokenBucket(8, 2, () => t),
      nextReqId: () => ++id,
      check(it) {
        if (it.op !== 'place') return { ok: true };
        checked.push(`${it.req.kind}@${key(it.req)}:${index.size}`);
        const res = validatePlacement(it.req, ctxOf(index));
        return res.ok ? { ok: true } : { ok: false, reason: res.reason, message: res.reason };
      },
      send(it, reqId) {
        if (it.op !== 'place') return true;
        const res = validatePlacement(it.req, ctxOf(index));
        timers.set(++id, {
          at: t + 20,
          fn: () => {
            if (res.ok) {
              const p: PieceRecord = { id: `s${placed.length}`, kind: res.kind, variant: res.variant, x: res.x, z: res.z, rot: res.rot, level: res.level, y: res.y, ownerId: 'me', ownerName: '' };
              index.add(p);
              placed.push(p);
            }
            q.result(reqId, res.ok ? { ok: true, pieceId: `s${placed.length - 1}` } : { ok: false, reason: res.reason });
          },
        });
        return true;
      },
    });
    q.start(plan.cells.map((c): QueueItem => ({ op: 'place', req: c.req })));
    for (let guard = 0; guard < 10_000 && q.running; guard++) {
      const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      timers.delete(next[0]);
      t = next[1].at;
      next[1].fn();
    }
    const s = q.snapshot();
    expect(s.phase).toBe('done');
    expect(s.done).toBe(12);
    // Re-validated one by one right before it went out (again after a wait for the bucket), each the last
    // time against everything placed before it (0, 1, 2, … pieces).
    const last = new Map<string, number>();
    for (const c of checked) last.set(c.split(':')[0]!, Number(c.split(':')[1]));
    expect(checked.length).toBeGreaterThanOrEqual(12);
    expect([...last.keys()]).toEqual(plan.cells.map((c) => `${c.req.kind}@${key(c.req)}`));
    expect([...last.values()]).toEqual([...Array(12).keys()]);
    expect(placed.map((p) => p.kind)).toEqual(kinds);
    expect(new Set(placed.map((p) => p.y)).size).toBe(1);
    expect(placed.map((p) => p.y)).toEqual(plan.cells.map((c) => c.y));
  });

  it('every request equals what the single ghost would send at that cell (once the cells before it stand)', () => {
    for (const [site, floors, lock] of [
      [FLAT, true, null],
      [SLOPE, false, null],
      [FLAT, false, 0],
    ] as const) {
      const plan = planRoomDrag(site, corner(site), 'wall_window', variant('wall_window'), variant('floor'), 2, floors, lock, ctxOf(), groundHeight)!;
      expect(plan.cells.length).toBeGreaterThanOrEqual(8);
      const index = new PieceIndex<PieceRecord>();
      const wallLevel = plan.cells.find((c) => c.req.kind !== 'floor')!.req.level;
      for (const c of plan.cells) {
        // The ghost's own code path at that cell, storey automatic (a room's floors: its walls' storey, locked).
        const ghost = aimRequest(c.req.kind, c.req.variant, { x: c.req.x, z: c.req.z }, c.req.rot, c.req.kind === 'floor' ? (lock ?? wallLevel) : lock, undefined, ctxOf(index));
        expect(c.req).toEqual(ghost.req);
        expect(c.ok).toBe(ghost.res.ok);
        if (ghost.res.ok) expect(c.y).toBe(ghost.res.y);
        expect(Object.keys(c.req).sort()).toEqual(['kind', 'level', 'rot', 'variant', 'x', 'z']);
        build(index, [c.req]);
      }
      // The planning left the index as it found it.
      expect(ctxOf().index.size).toBe(0);
    }
  });

  it('planning leaves the world index untouched and skips walls already there', () => {
    const index = new PieceIndex<PieceRecord>();
    const walls = build(index, hutWalls(FLAT).slice(0, 3));
    const plan = planRoomDrag(FLAT, corner(FLAT), 'wall', variant('wall'), variant('floor'), 2, false, null, ctxOf(index), groundHeight)!;
    expect(index.size).toBe(3);
    expect(plan.skipped.length).toBe(3);
    expect(plan.cells.length).toBe(5);
    expect(plan.cells.every((c) => c.ok && c.req.level === 0)).toBe(true);
    expect(plan.cells.some((c) => walls.some((w) => w.x === c.req.x && w.z === c.req.z))).toBe(false);
  });
});

describe('floorThisRoom: a floorless house of yours, floored with one tap', () => {
  const inside = { x: HUT.x + 2, z: HUT.z + 2 };
  const hut = (owners: (i: number) => string = () => 'me') => {
    const index = new PieceIndex<PieceRecord>();
    hutWalls(HUT).forEach((w, i) => build(index, [w], owners(i)));
    return index;
  };

  it('a propped 4 x 4 hut with no floors plans 4 tiles, all at the house level', () => {
    const index = hut();
    const walls = [...index.all()];
    expect(walls.some((w) => w.y - groundRange(footprintOf(w)).min > ROOM_PROPPED)).toBe(true);
    expect(new Set(walls.map((w) => w.y)).size).toBe(1);
    const offer = floorThisRoom(index, 'me', inside)!;
    expect(offer).not.toBeNull();
    expect(offer.total).toBe(4);
    expect(offer.missing.length).toBe(4);
    const plan: DragPlan = planFloorThisRoom(offer, variant('floor'), ctxOf(index), groundHeight);
    expect(plan.shape).toBe('floor');
    expect(plan.cells.length).toBe(4);
    expect(plan.cells.every((c) => c.ok && c.req.kind === 'floor' && c.req.level === 0 && c.y === walls[0]!.y)).toBe(true);
    // Real floor pieces through the ordinary predicate: placed one by one, the room is then full.
    build(index, plan.cells.map((c) => c.req));
    expect(floorThisRoom(index, 'me', inside)).toBeNull();
  });

  it('with 2 floors it plans the missing 2', () => {
    const index = hut();
    build(index, [
      { kind: 'floor', x: HUT.x + 1, z: HUT.z + 1, rot: 0 },
      { kind: 'floor', x: HUT.x + 3, z: HUT.z + 3, rot: 0 },
    ]);
    const offer = floorThisRoom(index, 'me', inside)!;
    expect(offer.total).toBe(4);
    expect(offer.missing.map(key).sort()).toEqual([`${HUT.x + 3},${HUT.z + 1}`, `${HUT.x + 1},${HUT.z + 3}`].sort());
    expect(planFloorThisRoom(offer, variant('floor'), ctxOf(index), groundHeight).cells.length).toBe(2);
  });

  it('a room partly made of another owner’s walls is not offered (nor is someone else’s room)', () => {
    // One wall of the outline (not the doorway) is someone else's.
    const index = hut((i) => (i === 1 ? 'them' : 'me'));
    expect([...index.all()].filter((p) => p.ownerId === 'them').map((p) => p.kind)).toEqual(['wall']);
    expect(floorThisRoom(index, 'me', inside)).toBeNull();
    // Their whole hut: never offered to me; offered to them.
    const theirs = hut(() => 'them');
    expect(floorThisRoom(theirs, 'me', inside)).toBeNull();
    expect(floorThisRoom(theirs, 'them', inside)?.missing.length).toBe(4);
    // Outside the hut: nothing.
    expect(floorThisRoom(hut(), 'me', { x: HUT.x - 3, z: HUT.z + 2 })).toBeNull();
  });

  it('a full floor is not offered', () => {
    const index = hut();
    build(index, [0, 1].flatMap((i) => [0, 1].map((j) => ({ kind: 'floor' as PieceKind, x: HUT.x + 1 + 2 * i, z: HUT.z + 1 + 2 * j, rot: 0 }))));
    expect(floorThisRoom(index, 'me', inside)).toBeNull();
  });
});
