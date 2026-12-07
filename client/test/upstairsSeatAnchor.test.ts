/**
 * A built chair upstairs is clicked where it is drawn: its pick / marker anchor stands on its storey's
 * floor, not at ground height under it (a tap on the chair upstairs used to aim at the ground floor).
 * A chair on the ground keeps the ground anchor. Fixture: the Loft room (shared/test/ladderFixture.ts).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { groundHeight, pieceSeatInteractable, type PieceRecord } from '@elsewhere/shared';
import { markDirty, pieces } from '../src/build/store.js';
import { interactableAnchorY } from '../src/player/interaction.js';
import { BASE, H, loftRoom, piece } from '../../shared/test/ladderFixture.js';

const room: PieceRecord[] = loftRoom({ noGap: true });
const up = piece('chair', -17, 0, 0, 1, BASE + H);
const down = piece('chair', -19, 2, 0, 0, BASE);
up.id = 'chair-up';
down.id = 'chair-down';

beforeAll(() => {
  for (const p of [...room, up, down]) pieces.index.add(p);
  markDirty(null);
});
afterAll(() => {
  for (const p of [...room, up, down]) pieces.index.remove(p.id);
  markDirty(null);
});

describe('built seat pick anchor height', () => {
  it('a chair on the upper storey anchors on that floor', () => {
    const it = pieceSeatInteractable(up, pieces.index)!;
    expect(it).not.toBeNull();
    const y = interactableAnchorY(it);
    expect(Math.abs(y - (BASE + H))).toBeLessThan(0.3);
    expect(y - groundHeight(it.position.x, it.position.z)).toBeGreaterThan(H - 0.5);
  });
  it('a chair on the ground keeps the ground anchor', () => {
    const it = pieceSeatInteractable(down)!;
    expect(interactableAnchorY(it)).toBe(groundHeight(it.position.x, it.position.z));
  });
});
