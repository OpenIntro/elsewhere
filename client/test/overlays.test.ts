/**
 * Brief PO (cycle 11): the place-name banner waits while any prompt wants the slot; on a landscape phone the
 * toast stack stands on the side the character is not on.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { slotTurn, slotWanted, usePromptSlot } from '../src/ui/promptSlot.js';
import { toastSideFor } from '../src/ui/Hud.js';

afterEach(() => usePromptSlot.setState({ wanting: [] }));

describe('slotWanted (the banner waits)', () => {
  it('is false with nothing wanting the slot, true with any prompt', () => {
    expect(slotWanted([])).toBe(false);
    for (const id of ['gathering', 'keepPlace', 'perfReading', 'takeDown'] as const) expect(slotWanted([id])).toBe(true);
    expect(slotWanted(['takeDown', 'gathering'])).toBe(true);
  });
  it('follows the store: wanting and letting go', () => {
    const { want } = usePromptSlot.getState();
    want('takeDown', true);
    expect(slotWanted(usePromptSlot.getState().wanting)).toBe(true);
    expect(slotTurn(usePromptSlot.getState().wanting, 'takeDown')).toBe(true);
    want('takeDown', false);
    expect(slotWanted(usePromptSlot.getState().wanting)).toBe(false);
  });
});

describe('toastSideFor (landscape phones)', () => {
  const W = 844;
  it('stays left while the character is in the middle (the camera keeps it there)', () => {
    expect(toastSideFor('left', 422, W)).toBe('left');
    expect(toastSideFor('left', 0.41 * W, W)).toBe('left');
    expect(toastSideFor('left', 0.9 * W, W)).toBe('left');
  });
  it('goes right when the character stands well left of the centre, and back past the centre', () => {
    expect(toastSideFor('left', 0.3 * W, W)).toBe('right');
    expect(toastSideFor('right', 0.45 * W, W)).toBe('right');
    expect(toastSideFor('right', 0.51 * W, W)).toBe('left');
  });
});
