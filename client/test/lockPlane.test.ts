/**
 * Locked storey aim plane: on flat ground every wall tops out at one height (unchanged answer: that
 * height); next to a propped house the plane is the top of the wall the cursor ray actually meets.
 */
import { describe, expect, it } from 'vitest';
import { lockPlaneHeight, type Ray } from '../src/build/lockPlane.js';

/** A ray from high up and to the south-east, aimed at (x, y, z). */
const rayAt = (x: number, y: number, z: number): Ray => {
  const d = { x: -0.5, y: -0.7, z: -0.5 };
  const t = 30;
  return { o: { x: x - d.x * t, y: y - d.y * t, z: z - d.z * t }, d };
};

describe('lockPlaneHeight', () => {
  it('one top height (flat ground): that height, whatever the ray', () => {
    const walls = [
      { x: 0, z: 0, top: 2.6 },
      { x: 2, z: 0, top: 2.6 },
    ];
    expect(lockPlaneHeight(walls, rayAt(0, 2.6, 0), 0)).toBe(2.6);
    expect(lockPlaneHeight(walls, null, 0)).toBe(2.6);
  });
  it('a garden wall beside a propped hut: the plane is the top of the wall the ray points at', () => {
    // e2e:phone: hut walls propped to a top of 4.4, the garden wall 3 m east on its own ground (top 3.95).
    const walls = [
      { x: -21, z: 5, top: 4.4 },
      { x: -22, z: 6, top: 4.4 },
      { x: -20, z: 6, top: 4.4 },
      { x: -18, z: 6, top: 3.95 },
    ];
    expect(lockPlaneHeight(walls, rayAt(-18, 3.95, 6), 0)).toBeCloseTo(3.95, 6);
    expect(lockPlaneHeight(walls, rayAt(-20, 4.4, 6), 0)).toBeCloseTo(4.4, 6);
    // Without a ray (roof anchor): the highest, as before.
    expect(lockPlaneHeight(walls, null, 0)).toBeCloseTo(4.4, 6);
  });
  it('no walls below: the fallback', () => {
    expect(lockPlaneHeight([], rayAt(0, 0, 0), 5.2)).toBe(5.2);
  });
});
