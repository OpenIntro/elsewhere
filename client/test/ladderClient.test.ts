/**
 * Brief LD (cycle 07): the client side of the Loft ladder — its mesh, targeting from both levels
 * ("Climb up" / "Climb down"), the `climb` correction (the climber's 0.6 s climb) and the climb a
 * remote's one-patch jump is recognised as. Fixture: shared/test/ladderFixture.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LADDER_CLIMB_MS, LADDER_TEXT, PIECES, defaultCollisionWorld, pieceColliders, pieceInteractId, type PieceRecord } from '@elsewhere/shared';
import { templateFor, templateTriangles } from '../src/build/meshes.js';
import { climbBetween, climbPose } from '../src/build/ladderClimb.js';
import { setUpstairsEnabled } from '../src/build/stairsState.js';
import { markDirty, pieces } from '../src/build/store.js';
import { applyCorrection } from '../src/player/LocalPlayer.js';
import { addExtraInteractables } from '../src/player/extraInteractables.js';
import { findTarget, interactableLevel, ladderTarget, laddersNear } from '../src/player/interaction.js';
import { runtime } from '../src/state/runtime.js';
import { BASE, H, SPOTS, ladderPiece, loftRoom } from '../../shared/test/ladderFixture.js';

const ladder = ladderPiece(0);
const room: PieceRecord[] = [...loftRoom(), ladder];
const id = pieceInteractId(ladder.id);
let off: (() => void) | null = null;

beforeAll(() => {
  for (const p of room) {
    pieces.index.add(p);
    const c = pieceColliders(p);
    if (c.length) defaultCollisionWorld().dynamic.set(p.id, c);
  }
  markDirty(null);
  off = addExtraInteractables(laddersNear);
});
afterAll(() => {
  off?.();
  setUpstairsEnabled(true);
  for (const p of room) {
    pieces.index.remove(p.id);
    defaultCollisionWorld().dynamic.remove(p.id);
  }
  markDirty(null);
});

const stand = (at: { x: number; z: number }, level: number) => Object.assign(runtime.localPlayer, { ready: true, x: at.x, z: at.z, level, rot: Math.PI, seq: 10 });

describe('LD ladder mesh', () => {
  it('the ladder is at most 300 triangles, in every wood', () => {
    for (const v of PIECES.ladder.variants) {
      const n = templateTriangles(templateFor('ladder', v.id));
      expect(n).toBeGreaterThan(60);
      expect(n).toBeLessThanOrEqual(300);
    }
  });
});

describe('LD ladder targeting from both levels', () => {
  it('on its level at the bottom spot: "Climb up"; upstairs at the top spot: "Climb down"; another level: nothing', () => {
    stand(SPOTS[0]!.bottom, 0);
    expect(interactableLevel(id)).toBe(0);
    const up = ladderTarget(id)!;
    expect(up).toMatchObject({ kind: 'ladder', prompt: LADDER_TEXT.climbUp, level: 0 });
    expect(Math.hypot(up.position.x - SPOTS[0]!.bottom.x, up.position.z - SPOTS[0]!.bottom.z)).toBeLessThan(1e-6);
    expect(findTarget(SPOTS[0]!.bottom.x, SPOTS[0]!.bottom.z)?.id).toBe(id);
    stand(SPOTS[0]!.top, 1);
    expect(interactableLevel(id)).toBe(1);
    expect(ladderTarget(id)).toMatchObject({ prompt: LADDER_TEXT.climbDown, level: 1 });
    expect(findTarget(SPOTS[0]!.top.x, SPOTS[0]!.top.z)?.id).toBe(id);
    stand(SPOTS[0]!.top, 2);
    expect(ladderTarget(id)).toBeNull();
    expect(findTarget(SPOTS[0]!.top.x, SPOTS[0]!.top.z)).toBeNull();
  });
  it('with BUILD_UPSTAIRS off the ladder is not offered', () => {
    setUpstairsEnabled(false);
    stand(SPOTS[0]!.bottom, 0);
    expect(ladderTarget(id)).toBeNull();
    expect(findTarget(SPOTS[0]!.bottom.x, SPOTS[0]!.bottom.z)?.id).not.toBe(id);
    setUpstairsEnabled(true);
  });
});

describe('LD the climb, drawn', () => {
  it('a climb correction puts the climber on the server’s level at the top spot and plays the climb over 0.6 s', () => {
    const lp = stand(SPOTS[0]!.bottom, 0);
    applyCorrection({ x: SPOTS[0]!.top.x, z: SPOTS[0]!.top.z, y: BASE + H, seq: 10, reason: 'climb', level: 1 }, 1000);
    expect([lp.x, lp.z, lp.level]).toEqual([SPOTS[0]!.top.x, SPOTS[0]!.top.z, 1]);
    expect(lp.y).toBeCloseTo(BASE + H, 5);
    // The same climb a remote's one-patch jump is recognised as.
    const c = climbBetween(SPOTS[0]!.bottom, SPOTS[0]!.top, 1000)!;
    expect(c).toMatchObject({ up: true });
    expect(c.y0).toBeCloseTo(BASE + PIECES.floor.h, 5);
    expect(c.y1).toBeCloseTo(BASE + H, 5);
    let lowest = Infinity;
    for (let t = 1000; t < 1000 + LADDER_CLIMB_MS; t += 16) {
      const p = climbPose(c, t)!;
      lowest = Math.min(lowest, p.y);
      expect(p.y).toBeLessThanOrEqual(c.y1 + 1e-9);
    }
    expect(lowest).toBeGreaterThanOrEqual(c.y0 - 1e-9); // never below the lower floor
    expect(climbPose(c, 1000 + LADDER_CLIMB_MS)).toBeNull();
    expect(climbBetween(SPOTS[0]!.top, SPOTS[0]!.bottom, 0)).toMatchObject({ up: false });
    // An ordinary move (or a jump between unrelated spots) is no climb.
    expect(climbBetween(SPOTS[0]!.bottom, { x: -17, z: 2 }, 0)).toBeNull();
  });
});
