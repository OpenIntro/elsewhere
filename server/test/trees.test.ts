/**
 * Removing trees and building on slopes, on the server:
 *  - trees go through the clearing flow (range, protection, rate limit, the
 *    daily allowance where a tree costs CONFIG.building.clear.treeCost),
 *    persist, sync, stop blocking (collider off), and regrow only where
 *    nothing is built and nobody stands;
 *  - ground pieces on slopes: the client's ghost predicate (validatePlacement
 *    with the client's view of the world) equals the server's answer to the
 *    same request, for a matrix of slope placements.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  CONFIG,
  PIECES,
  PieceIndex,
  TREES,
  clearableNature,
  createCollisionWorld,
  isWalkable,
  pieceColliders,
  natureItem,
  validatePlacement,
  type BuildPlacePayload,
  type BuildResultPayload,
  type PieceKind,
  type PieceLike,
} from '@elsewhere/shared';
import { createPersistence } from '../src/persistence/index.js';
import { makeWorld, type World } from './helpers.js';

const gen = { capacity: 1000, refillPerSecond: 1000 };
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});
let req = 0;
function last(w: World, sid: string): BuildResultPayload {
  return (w.received(sid, 'build_result') as BuildResultPayload[]).at(-1)!;
}
async function clear(w: World, sid: string, id: string) {
  await w.building!.clear(w.ctx, sid, { reqId: ++req, id });
  return last(w, sid);
}
async function place(w: World, sid: string, kind: PieceKind, x: number, z: number, rot = 0, level = 0, extra: Partial<BuildPlacePayload> = {}) {
  await w.building!.place(w.ctx, sid, { reqId: ++req, kind, variant: PIECES[kind].variants[0]!.id, x, z, rot, level, ...extra });
  return last(w, sid);
}
/** Clearable trees with a walkable spot 2 m from the trunk (where a player can stand to clear them). */
function reachableTrees(n: number) {
  const out: { id: string; x: number; z: number; stand: { x: number; z: number } }[] = [];
  for (const t of [...clearableNature().values()].filter((q) => q.kind === 'tree')) {
    for (const [dx, dz] of [
      [2, 0],
      [0, 2],
      [-2, 0],
      [0, -2],
    ] as const) {
      const stand = { x: t.position.x + dx, z: t.position.z + dz };
      if (isWalkable(stand, CONFIG.movement.playerRadius)) {
        out.push({ id: t.id, x: t.position.x, z: t.position.z, stand });
        break;
      }
    }
    if (out.length >= n) break;
  }
  return out;
}

describe('removing trees', { timeout: 120_000 }, () => {
  it('a tree goes: synced, its collider off (walkable, buildable), persisted across a restart', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-trees-'));
    dirs.push(dir);
    const [t] = reachableTrees(1);
    const w = await makeWorld({ persistence: createPersistence({ dataDir: dir }), building: { rate: gen }, keepNature: true });
    const a = await w.join('Ash', t!.stand.x, t!.stand.z);
    const b = await w.join('Birch', t!.stand.x + 1, t!.stand.z + 1);
    const trunk = { x: t!.x, z: t!.z };
    expect(isWalkable(trunk, CONFIG.movement.playerRadius, w.collision)).toBe(false);
    expect(await clear(w, a, t!.id)).toMatchObject({ ok: true, action: 'clear' });
    expect(w.received(b, 'nature_cleared').at(-1)).toEqual({ ids: [t!.id], by: a });
    expect(isWalkable(trunk, CONFIG.movement.playerRadius, w.collision), 'cleared: walkable').toBe(true);
    // Its spot takes a piece now.
    const fx = Math.round(t!.x * 2) / 2;
    const fz = Math.round(t!.z * 2) / 2;
    const r = await place(w, a, 'crate', fx, fz);
    expect(r.ok || r.reason === 'too_steep', JSON.stringify(r)).toBe(true);
    await w.persistence.flush();
    await w.close();
    const w2 = await makeWorld({ persistence: createPersistence({ dataDir: dir }), building: { rate: gen }, keepNature: true });
    expect(w2.building!.clearedList().map((c) => c.natureId)).toContain(t!.id);
    // (A crate now stands on the spot, so check the tree's own collider.)
    expect(w2.collision.disabled.has(natureItem(t!.id)!.colliderId!), 'after restart: the tree collider stays off').toBe(true);
    const late = await w2.join('Late', t!.stand.x, t!.stand.z);
    expect((w2.received(late, 'build_snapshot')[0] as { cleared: string[] }).cleared).toContain(t!.id);
    await w2.close();
  });

  it(`a tree uses ${CONFIG.building.clear.treeCost} of the daily clears; the refusal says how many are left`, async () => {
    const trees = reachableTrees(8);
    const w = await makeWorld({ building: { rate: gen, clearDaily: 10, range: 400 }, keepNature: true });
    const a = await w.join('Ash', trees[0]!.stand.x, trees[0]!.stand.z);
    // 3 trees = 9 of 10.
    for (const t of trees.slice(0, 3)) expect(await clear(w, a, t.id), t.id).toMatchObject({ ok: true });
    const r = await clear(w, a, trees[3]!.id);
    expect(r).toMatchObject({ ok: false, reason: 'clear_cap', message: 'A tree uses 3 of your 10 clears a day — you have 1 left today' });
    // A bush still fits the last one.
    expect(await clear(w, a, 'bush_37')).toMatchObject({ ok: true });
    expect(await clear(w, a, 'bush_5')).toMatchObject({ ok: false, reason: 'clear_cap', message: 'You’ve cleared enough plants for today' });
    await w.close();
  });

  it('kept trees are refused with the reason, whatever the range', async () => {
    const w = await makeWorld({ building: { rate: gen }, keepNature: true });
    const woods = TREES.find((t) => Math.hypot(t.position.x + 32, t.position.z + 32) < 15)!;
    const a = await w.join('Ash', woods.position.x + 2, woods.position.z + 2);
    expect(await clear(w, a, woods.id)).toMatchObject({ ok: false, reason: 'not_clearable', message: 'This tree in The Woods can’t be cleared' });
    await w.close();
  });

  it('regrows only when nothing is built under its canopy and nobody stands on the trunk', async () => {
    const regrowMs = 60_000;
    const [t, u] = reachableTrees(2);
    const w = await makeWorld({ building: { rate: gen, regrowMs, range: 400 }, keepNature: true });
    const a = await w.join('Ash', t!.stand.x, t!.stand.z);
    expect((await clear(w, a, t!.id)).ok).toBe(true);
    expect((await clear(w, a, u!.id)).ok).toBe(true);
    // Something built 2 m from t's trunk (under its canopy): t never comes back over it.
    const p = await place(w, a, 'crate', Math.round((t!.x + 2) * 2) / 2, Math.round(t!.z * 2) / 2);
    const built = p.ok;
    // Someone standing on u's trunk: u waits.
    w.move(a, u!.x + 0.2, u!.z);
    w.clock.advance(regrowMs + 1000);
    const back = await w.building!.regrow();
    if (built) expect(back).not.toContain(t!.id);
    expect(back).not.toContain(u!.id);
    // Step away: u comes back (and its collider with it).
    w.move(a, u!.stand.x + 3, u!.stand.z + 3);
    const back2 = await w.building!.regrow();
    expect(back2).toContain(u!.id);
    expect(isWalkable({ x: u!.x, z: u!.z }, CONFIG.movement.playerRadius, w.collision)).toBe(false);
    await w.close();
  });
});

describe('slopes: the ghost predicate is the server’s answer', { timeout: 120_000 }, () => {
  it('a matrix of ground placements on sloped and flat sites: same accepted / refused, same level', async () => {
    // Sloped hut sites, a steep spot, a flat site (see shared/test/terrain.test.ts).
    const sites = [
      { x: -52, z: 4 },
      { x: -49, z: 7 },
      { x: -24, z: -58 },
      { x: -25, z: 22 },
    ];
    const w = await makeWorld({ building: { rate: gen, range: 400 } });
    const a = await w.join('Ash', -4.5, -0.6);
    const owner = w.ctx.getProfile(a)!.id;
    const cleared = new Set(clearableNature().keys());
    let compared = 0;
    for (const s of sites) {
      const plan: { kind: PieceKind; x: number; z: number; rot: number }[] = [
        { kind: 'floor', x: s.x - 1, z: s.z - 1, rot: 0 },
        { kind: 'wall', x: s.x + 1, z: s.z - 2, rot: 0 },
        { kind: 'floor', x: s.x + 1, z: s.z + 1, rot: 0 },
        { kind: 'doorway', x: s.x - 1, z: s.z + 2, rot: 0 },
        { kind: 'wall', x: s.x + 2, z: s.z + 1, rot: 1 },
        { kind: 'pillar', x: s.x - 2, z: s.z - 2, rot: 0 },
        { kind: 'bench', x: s.x + 3.5, z: s.z + 3.5, rot: 0 },
        { kind: 'floor', x: s.x + 2, z: s.z - 3, rot: 0 },
      ];
      for (const q of plan) {
        // The client's view: the server's pieces and cleared plants, the player's position (what sync gives it).
        const me = w.state.players.get(a)!;
        const index = new PieceIndex<PieceLike>();
        // …and its own collision world, kept the way build sync keeps it: piece colliders in, cleared plants' colliders off.
        const collision = createCollisionWorld();
        for (const p of w.building!.index.all()) {
          index.add(p);
          const cols = pieceColliders(p);
          if (cols.length) collision.dynamic.set(p.id, cols);
        }
        for (const id of cleared) {
          const c = natureItem(id)?.colliderId;
          if (c) collision.disabled.add(c);
        }
        const ghost = validatePlacement({ ...q, variant: PIECES[q.kind].variants[0]!.id, level: 0 }, { index, builderId: owner, builderPos: { x: me.x, z: me.z }, range: 400, players: [...w.state.players.values()].map((p) => ({ x: p.x, z: p.z })), cleared, collision });
        const r = await place(w, a, q.kind, q.x, q.z, q.rot, 0);
        expect(r.ok, `${q.kind}@${q.x},${q.z}: ghost ${JSON.stringify(ghost)} server ${JSON.stringify(r)}`).toBe(ghost.ok);
        if (!ghost.ok) expect(r.reason).toBe(ghost.reason);
        else expect((w.building!.index.get(r.pieceId!) as PieceLike).y).toBe(ghost.y);
        compared++;
      }
    }
    expect(compared).toBe(32);
    await w.close();
  });
});

describe('the existing clearing rules still hold for bushes and rocks', { timeout: 30_000 }, () => {
  it('a bush costs one clear', async () => {
    const w = await makeWorld({ building: { rate: gen, clearDaily: 1 }, keepNature: true });
    const b = natureItem('bush_37')!;
    const a = await w.join('Ash', b.position.x + 2, b.position.z);
    expect(await clear(w, a, 'bush_37')).toMatchObject({ ok: true });
    await w.close();
  });
});
