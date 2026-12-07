/**
 * Removing trees (the clearing system, extended): which trees may go and which
 * stay (and why, in words), what they cost of the daily allowance, that a
 * tree trunk in the way offers "Clear tree", that a cleared tree no longer
 * blocks building or walking, and the regrow rule (never onto a piece, never
 * onto a player).
 */
import { describe, expect, it } from 'vitest';
import {
  CONFIG,
  INTERACTABLES,
  PIECES,
  PieceIndex,
  TREES,
  canRegrow,
  clearCost,
  clearableNature,
  createCollisionWorld,
  footprintOf,
  isWalkable,
  natureBlocking,
  natureItem,
  refusalText,
  treeKeptFor,
  validateClear,
  validatePlacement,
  type PieceLike,
} from '../src/index.js';

const clearableTrees = [...clearableNature().values()].filter((n) => n.kind === 'tree');
const kept = TREES.map((t) => natureItem(t.id)!).filter((n) => !clearableNature().has(n.id));

describe('which trees may be removed', () => {
  it('most trees on open land can go; every kept tree has a reason', () => {
    expect(clearableTrees.length).toBeGreaterThan(80);
    expect(kept.length).toBeGreaterThan(0);
    for (const n of kept) expect(treeKeptFor(n), n.id).toMatch(/^(by |in |on the shore|here)/);
  });
  it('kept: every tree in The Woods (trails, forest, the secrets hidden there)', () => {
    const woods = TREES.filter((t) => Math.hypot(t.position.x + 32, t.position.z + 32) < 20);
    expect(woods.length).toBeGreaterThan(40);
    for (const t of woods) expect(clearableNature().has(t.id), t.id).toBe(false);
  });
  it('kept: the tree the Carved Owl secret is carved into, and trees by any sign, lantern or bench', () => {
    const owl = INTERACTABLES.find((i) => i.id === 'hidden_carved_owl')!;
    const trunk = TREES.map((t) => ({ t, d: Math.hypot(t.position.x - owl.position.x, t.position.z - owl.position.z) })).sort((a, b) => a.d - b.d)[0]!;
    expect(clearableNature().has(trunk.t.id)).toBe(false);
    for (const n of clearableTrees)
      for (const i of INTERACTABLES) expect(Math.hypot(i.position.x - n.position.x, i.position.z - n.position.z), `${n.id} by ${i.id}`).toBeGreaterThanOrEqual(CONFIG.building.clear.treeKeepNearInteractable);
  });
  it('a kept tree says why in the refusal', () => {
    const n = kept.find((k) => treeKeptFor(k)!.startsWith('in '))!;
    const r = validateClear(n.id, { builderPos: null });
    expect(r).toMatchObject({ ok: false, reason: 'not_clearable' });
    if (!r.ok) expect(refusalText(r.reason, r.label)).toBe('This tree in The Woods can’t be cleared');
    const s = kept.find((k) => treeKeptFor(k)!.startsWith('by '));
    if (s) {
      const r2 = validateClear(s.id, { builderPos: null });
      if (!r2.ok) expect(refusalText(r2.reason, r2.label)).toMatch(/^This tree by .+ can’t be cleared$/);
    }
  });
  it(`a tree uses ${CONFIG.building.clear.treeCost} of the daily clears, a bush or a rock one`, () => {
    expect(clearCost(clearableTrees[0])).toBe(CONFIG.building.clear.treeCost);
    expect(clearCost(natureItem('bush_37'))).toBe(1);
    expect(clearCost(natureItem('rock_21'))).toBe(1);
  });
});

describe('a tree in the way, and gone', () => {
  const tree = clearableTrees[0]!;
  const at = { x: Math.round(tree.position.x * 2) / 2, z: Math.round(tree.position.z * 2) / 2 };
  it('placing over a clearable trunk says "A tree is in the way — clear it first" (the client offers Clear tree)', () => {
    const fp = footprintOf({ kind: 'floor', x: at.x, z: at.z, rot: 0 });
    const blocking = natureBlocking(fp, new Set());
    expect(blocking?.id).toBe(tree.id);
    const r = validatePlacement({ kind: 'floor', variant: PIECES.floor.variants[0]!.id, x: at.x, z: at.z, rot: 0, level: 0 }, { index: new PieceIndex(), builderId: 'me', builderPos: null, players: [], cleared: new Set() });
    expect(r).toMatchObject({ ok: false, reason: 'nature', label: 'a tree', natureId: tree.id });
    if (!r.ok) expect(refusalText(r.reason, r.label)).toBe('A tree is in the way — clear it first');
  });
  it('once cleared (collider off) its spot is walkable and nothing blocks building there', () => {
    const world = createCollisionWorld();
    expect(isWalkable(tree.position, CONFIG.movement.playerRadius, world)).toBe(false);
    world.disabled.add(tree.colliderId!);
    expect(isWalkable(tree.position, CONFIG.movement.playerRadius, world)).toBe(true);
    const fp = footprintOf({ kind: 'floor', x: at.x, z: at.z, rot: 0 });
    expect(natureBlocking(fp, new Set([tree.id]))?.id).not.toBe(tree.id);
  });
});

describe('regrowth never lands on a piece or a player', () => {
  const tree = clearableTrees[0]!;
  const piece = (x: number, z: number, level = 0): PieceLike => ({ id: `p${x},${z},${level}`, kind: 'wall', x, z, rot: 0, level, y: 0, ownerId: 'me' });
  it(`a piece (any storey) within ${CONFIG.building.clear.treeRegrowClearance} m of the trunk (under its canopy) keeps it away`, () => {
    const ix = new PieceIndex();
    expect(canRegrow(ix, tree, [])).toBe(true);
    // A wall whose nearest point is 2.5 m from the trunk.
    ix.add(piece(tree.position.x + 2.5 + 0.12, tree.position.z, 0));
    expect(canRegrow(ix, tree, [])).toBe(false);
    const ix2 = new PieceIndex();
    ix2.add(piece(tree.position.x, tree.position.z + 2.5 + 0.12, 2));
    expect(canRegrow(ix2, tree, [])).toBe(false);
    const ix3 = new PieceIndex();
    ix3.add(piece(tree.position.x + 4.5, tree.position.z, 0));
    expect(canRegrow(ix3, tree, [])).toBe(true);
  });
  it('someone standing on the trunk keeps it away', () => {
    expect(canRegrow(new PieceIndex(), tree, [{ x: tree.position.x + 0.3, z: tree.position.z }])).toBe(false);
    expect(canRegrow(new PieceIndex(), tree, [{ x: tree.position.x + 3, z: tree.position.z }])).toBe(true);
  });
});
