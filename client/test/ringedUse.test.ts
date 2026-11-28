/**
 * Tap-to-use on a sign / mailbox fully ringed by walls at the cycle 04 margin (Brief G: 1.6 m).
 * The walk (client NavGrid path, followed the way LocalPlayer follows it, through the shared
 * resolveMovement) must end where the server accepts the interaction, from every direction, and a
 * walk that gives up stuck short of its target still uses the thing when the interact key would
 * (`withinUseRange`). The worry in G's note: navigation aims for radius − 0.35 = 2.05 m, but the
 * nearest standing point outside such a ring is ≈ 2.25 m away.
 */
import { describe, expect, it } from 'vitest';
import { CONFIG, INTERACTABLES, INTERACTABLE_MARGINS, PIECES, createCollisionWorld, resolveMovement, type Collider, type Vec2 } from '@elsewhere/shared';
import { NavGrid, findPath } from '../src/player/pathfinding.js';
import { withinUseRange } from '../src/player/navigation.js';

const R = CONFIG.movement.playerRadius;
const RADIUS = CONFIG.interaction.radius; // signs and mailboxes use the default
const SERVER_RANGE = RADIUS + CONFIG.interaction.serverSlack;

/** A ring of walls whose footprints come exactly to the margin around `s`. */
function ring(s: Vec2, margin: number): Collider[] {
  const t = PIECES.wall.d / 2;
  const c = margin + t; // wall centre line
  const long = c + t;
  return [
    { id: 'n', shape: 'box', source: 'wall', x: s.x, z: s.z - c, halfWidth: long, halfDepth: t, yaw: 0 },
    { id: 's', shape: 'box', source: 'wall', x: s.x, z: s.z + c, halfWidth: long, halfDepth: t, yaw: 0 },
    { id: 'w', shape: 'box', source: 'wall', x: s.x - c, z: s.z, halfWidth: t, halfDepth: long, yaw: 0 },
    { id: 'e', shape: 'box', source: 'wall', x: s.x + c, z: s.z, halfWidth: t, halfDepth: long, yaw: 0 },
    { id: 'post', shape: 'circle', source: 'prop', x: s.x, z: s.z, radius: 0.12 } as Collider,
  ];
}

/** Follow a path as LocalPlayer does (waypoint tolerances, easing, stuck give-up after a replan). */
function follow(from: Vec2, target: Vec2, points: readonly Vec2[], world: ReturnType<typeof createCollisionWorld>): { at: Vec2; end: 'arrived' | 'path_end' | 'stuck' } {
  let p = { ...from };
  let i = 0;
  let stuckT = 0;
  let last = { ...p };
  for (let t = 0; t < 40; t += 1 / 60) {
    if (Math.hypot(target.x - p.x, target.z - p.z) <= RADIUS - 0.35) return { at: p, end: 'arrived' };
    while (points[i]) {
      const end = i === points.length - 1;
      if (Math.hypot(points[i]!.x - p.x, points[i]!.z - p.z) > (end ? 0.12 : 0.45)) break;
      i++;
    }
    const wp = points[i];
    if (!wp) return { at: p, end: 'path_end' };
    const d = Math.hypot(wp.x - p.x, wp.z - p.z);
    const speed = CONFIG.movement.walkSpeed * (i === points.length - 1 ? Math.min(1, Math.max(0.3, d / 1.2)) : 1);
    p = resolveMovement(p, { x: p.x + ((wp.x - p.x) / d) * (speed / 60), z: p.z + ((wp.z - p.z) / d) * (speed / 60) }, R, world);
    stuckT += 1 / 60;
    if (stuckT > 0.7) {
      if (Math.hypot(p.x - last.x, p.z - last.z) < 0.25) return { at: p, end: 'stuck' };
      stuckT = 0;
      last = { ...p };
    }
  }
  return { at: p, end: 'stuck' };
}

describe('tap-to-use on a thing ringed by walls at the 1.6 m margin', () => {
  it('the margin rule leaves room: margin + clearance ≤ radius for signs and mailboxes', () => {
    expect(INTERACTABLE_MARGINS.sign).toBe(1.6);
    expect(INTERACTABLE_MARGINS.mailbox).toBe(1.6);
  });

  for (const off of [{ x: 0, z: 0 }, { x: 0.3, z: 0.2 }, { x: 0.25, z: 0.25 }, { x: 0.45, z: 0.05 }]) {
    it(`from 16 directions the walk ends where the server accepts the use (sign at +${off.x}, +${off.z} in its grid cell)`, () => {
      const s = { x: off.x, z: off.z };
      const world = createCollisionWorld(ring(s, 1.6), () => true);
      const grid = new NavGrid({ bounds: { minX: -12, maxX: 12, minZ: -12, maxZ: 12 }, world }).build();
      for (let k = 0; k < 16; k++) {
        const from = { x: 8 * Math.sin((k * Math.PI) / 8), z: 8 * Math.cos((k * Math.PI) / 8) };
        const res = findPath(grid, from, s);
        expect(res, `path from ${k}`).not.toBeNull();
        const r = follow(from, s, res!.points, world);
        const d = Math.hypot(r.at.x - s.x, r.at.z - s.z);
        // Path end / arrival interacts (LocalPlayer.arrive); a stuck walk interacts only within the key's range.
        if (r.end === 'stuck') expect(d, `direction ${k}: stuck at ${d.toFixed(2)} m`).toBeLessThanOrEqual(RADIUS);
        expect(d, `direction ${k}: ended ${r.end} at ${d.toFixed(2)} m`).toBeLessThanOrEqual(SERVER_RANGE);
      }
    });
  }

  it('withinUseRange: the interact key’s range (the thing’s radius, same space)', () => {
    const sign = INTERACTABLES.find((i) => i.kind === 'sign')!;
    const r = sign.radius ?? RADIUS;
    expect(withinUseRange(sign.id, { x: sign.position.x + r - 0.01, z: sign.position.z })).toBe(true);
    expect(withinUseRange(sign.id, { x: sign.position.x + r + 0.05, z: sign.position.z })).toBe(false);
    expect(withinUseRange('no_such_thing', sign.position)).toBe(false);
  });
});
