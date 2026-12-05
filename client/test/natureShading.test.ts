/**
 * A cleared tree / rock takes its baked ground shading with it: the terrain's contact AO skips
 * cleared colliders, and natureMask tells listeners (Terrain re-bakes) exactly what changed.
 */
import { describe, expect, it } from 'vitest';
import { Color } from 'three';
import { TREES, clearableNature, terrainHeight } from '@elsewhere/shared';
import { groundColor } from '../src/world/Terrain.js';
import { natureHiddenId, onNatureHiddenChange, resetNatureHidden, setNatureHidden } from '../src/world/natureMask.js';

const lum = (x: number, z: number) => {
  const c = new Color();
  groundColor(x, z, terrainHeight(x, z), c, { cell: 0, grain: 0, scale: 1 });
  return c.r + c.g + c.b;
};

describe('ground shading under cleared trees', () => {
  it('the trunk-contact and canopy shade go when the tree is cleared and come back when it regrows', () => {
    const t = TREES.find((k) => clearableNature().has(k.id))!;
    const x = t.position.x + 0.6;
    const z = t.position.z;
    const before = lum(x, z);
    setNatureHidden([t.id], true);
    const cleared = lum(x, z);
    expect(cleared).toBeGreaterThan(before * 1.1);
    setNatureHidden([t.id], false);
    expect(lum(x, z)).toBeCloseTo(before, 6);
  });

  it('listeners hear only the ids that changed (set and join-snapshot reset)', () => {
    const heard: string[][] = [];
    const off = onNatureHiddenChange((ids) => heard.push([...ids]));
    setNatureHidden(['tree_1', 'rock_2'], true);
    setNatureHidden(['tree_1'], true); // no change
    resetNatureHidden(['rock_2', 'bush_3']);
    off();
    setNatureHidden(['tree_9'], true);
    expect(heard).toEqual([['tree_1', 'rock_2'], ['tree_1', 'bush_3']]);
    expect(natureHiddenId('rock_2') && natureHiddenId('bush_3') && !natureHiddenId('tree_1')).toBe(true);
    resetNatureHidden([]);
  });
});
