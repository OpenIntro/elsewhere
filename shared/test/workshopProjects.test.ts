/**
 * The Workshop's project list (cycle 3: three more after the bunting) and
 * where the new finished projects stand outside.
 *
 * The outcome footprints below are a frozen copy of PROJECT_SITES in
 * client/src/activities/Outdoor.tsx (the client file pulls in three.js and
 * React, so it is not imported here). If you move an outcome there, move it
 * here too: this test then re-checks that it stands where building is refused
 * and clear of every interactable.
 */
import { describe, expect, it } from 'vitest';
import {
  DECKS,
  INTERACTABLES,
  KEEPERS,
  PROJECTS,
  buildableAt,
  buildingLocal,
  getBuilding,
  keeperLine,
  rotateOffset,
  type KeeperContext,
  type Vec2,
} from '../src/index.js';

// --- frozen copy of client/src/activities/Outdoor.tsx PROJECT_SITES ---------
const SITES = {
  hallWindowBoxes: { buildingId: 'town_hall', u: [-5.6, -4.3], width: 1.12 },
  fireRing: {
    centre: { x: 9.7, z: 39.8 },
    radius: 0.82,
    posts: [
      { x: 8.3, z: 39.8 },
      { x: 9.0, z: 38.6 },
    ],
  },
  bridgeLanterns: { deckId: 'deck_mossy_bridge', posts: [1, 2, 3] },
} as const;

/** Points covering a disc (centre, two rings of 16). */
function disc(c: Vec2, r: number): Vec2[] {
  const out: Vec2[] = [c];
  for (const rr of [r / 2, r]) for (let a = 0; a < 16; a++) out.push({ x: c.x + rr * Math.cos((a * Math.PI) / 8), z: c.z + rr * Math.sin((a * Math.PI) / 8) });
  return out;
}

/** Each outcome's footprint: sample points plus the radius they stand for (for the 1 m clearance). */
function footprints(): Record<string, { pts: Vec2[] }> {
  // Window boxes: from the wall face out to 0.5 m (box, brackets, trailing plants), box width + 0.1.
  const hall = getBuilding(SITES.hallWindowBoxes.buildingId);
  const boxes: Vec2[] = [];
  for (const u of SITES.hallWindowBoxes.u) {
    const hw = SITES.hallWindowBoxes.width / 2 + 0.05;
    for (let i = 0; i <= 6; i++) for (let j = 0; j <= 3; j++) boxes.push(buildingLocal(hall, u - hw + (2 * hw * i) / 6, hall.depth / 2 + (0.5 * j) / 3));
  }
  // Fire ring: the stones + the sand apron round them; each post with its crossarm (lantern 0.5 m in, basket 0.38 m out).
  const f = SITES.fireRing;
  const ring = disc(f.centre, f.radius + 0.16);
  const posts: Vec2[] = [];
  for (const p of f.posts) {
    const dx = f.centre.x - p.x;
    const dz = f.centre.z - p.z;
    const l = Math.hypot(dx, dz);
    posts.push(...disc(p, 0.2), ...disc({ x: p.x + (dx / l) * 0.5, z: p.z + (dz / l) * 0.5 }, 0.15), ...disc({ x: p.x - (dx / l) * 0.38, z: p.z - (dz / l) * 0.38 }, 0.2));
  }
  // Bridge lanterns: on the rail posts, x = ±(W/2 + 0.05), z = -L/2 + k/4·L in the deck frame.
  const d = DECKS.find((x) => x.id === SITES.bridgeLanterns.deckId)!;
  const lanterns: Vec2[] = [];
  for (const k of SITES.bridgeLanterns.posts)
    for (const s of [-1, 1]) {
      const o = rotateOffset({ x: s * (d.halfWidth + 0.05), z: -d.halfLength + (k / 4) * d.halfLength * 2 }, d.yaw);
      lanterns.push(...disc({ x: d.center.x + o.x, z: d.center.z + o.z }, 0.15));
    }
  return {
    hall_windowboxes: { pts: boxes },
    waterfront_firering: { pts: [...ring, ...posts] },
    bridge_lanterns: { pts: lanterns },
  };
}

describe('workshop projects', () => {
  it('six projects in order: the original three unchanged and first, then the three new ones', () => {
    expect(PROJECTS.map((p) => p.id)).toEqual(['square_lanterns', 'store_vane', 'dock_bunting', 'hall_windowboxes', 'waterfront_firering', 'bridge_lanterns']);
    expect(new Set(PROJECTS.map((p) => p.id)).size).toBe(PROJECTS.length);
    for (const p of PROJECTS) {
      expect(p.stageNames.length).toBe(3);
      expect(new Set(p.stageNames).size).toBe(3);
      expect(p.name.length).toBeGreaterThan(0);
      expect(p.outcome.length).toBeGreaterThan(0);
    }
    // Frozen copy of the original three (e2e:activities and live worlds depend on them).
    expect(PROJECTS.slice(0, 3)).toEqual([
      { id: 'square_lanterns', name: 'Lanterns for the Town Square', outcome: 'Strings of lanterns across the Town Square', stageNames: ['Frames cut', 'Glass fired', 'Lanterns strung'] },
      { id: 'store_vane', name: 'A weather vane for the General Store', outcome: 'A copper weather vane on the General Store roof', stageNames: ['Arrow forged', 'Letters cut', 'Vane raised'] },
      { id: 'dock_bunting', name: 'Bunting for the dock', outcome: 'Strings of flags along the dock', stageNames: ['Cloth dyed', 'Flags stitched', 'Bunting hung'] },
    ]);
  });

  it('the keeper names each new project, and says "all done" only when there is none', () => {
    const tinkerer = KEEPERS.find((k) => k.id === 'keeper_tinkerer')!;
    const base: KeeperContext = { open: true, hours: 10, day: 0, fountainStage: 0, pollVotes: 0, pollQuestion: 'q', project: null, projectsDone: 6, special: 'Tea', inside: 1 };
    // keeperLine picks one of two lines by (day, hour): look across a few hours for the project line.
    const lines = (ctx: KeeperContext) => Array.from({ length: 24 }, (_, h) => keeperLine(tinkerer, { ...ctx, hours: 7 + (h % 12), day: h })).join('\n');
    for (const p of PROJECTS.slice(3)) {
      const text = lines({ ...base, project: { name: p.name, stage: 1, stages: 3 } });
      expect(text).toContain(p.name.slice(1));
      expect(text).not.toContain('Every project on the list is done');
    }
    expect(lines(base)).toContain('Every project on the list is done');
  });

  it('each new outcome stands where building is refused and at least 1 m from every interactable', () => {
    const fp = footprints();
    expect(Object.keys(fp)).toEqual(PROJECTS.slice(3).map((p) => p.id));
    for (const [id, { pts }] of Object.entries(fp)) {
      expect(pts.length).toBeGreaterThan(10);
      const buildable = pts.filter((p) => buildableAt(p).code === 'ok');
      expect(buildable, `${id}: buildable points under the outcome`).toEqual([]);
      // never in a doorway (people walk in there)
      const doorways = pts.filter((p) => /doorway/.test(buildableAt(p).label ?? ''));
      expect(doorways, `${id}: in a doorway`).toEqual([]);
      for (const i of INTERACTABLES) {
        const near = Math.min(...pts.map((p) => Math.hypot(p.x - i.position.x, p.z - i.position.z)));
        expect(near, `${id} vs ${i.id}`).toBeGreaterThanOrEqual(1);
      }
    }
  });
});
