/**
 * The Workshop's project list (cycle 3: three more after the bunting) and
 * where the new finished projects stand outside.
 *
 * The outcome footprints below are a frozen copy of PROJECT_SITES in
 * client/src/activities/Outdoor.tsx (the client file pulls in three.js and
 * React, so it is not imported here). If you move an outcome there, move it
 * here too: this test then re-checks that it stands where building is refused
 * and clear of every interactable, and that the fire ring can be seen from the
 * Waterfront at the default camera (cycle 5: it used to hide behind the Boathouse).
 */
import { describe, expect, it } from 'vitest';
import {
  BUILDINGS,
  CONFIG,
  DECKS,
  INTERACTABLES,
  PATHS,
  SPAWN_POINTS,
  KEEPERS,
  PROJECTS,
  buildableAt,
  buildingLocal,
  distanceToPolyline,
  doorPosition,
  getBuilding,
  getLocation,
  groundHeight,
  interiorAt,
  isWalkable,
  keeperLine,
  rotateOffset,
  type KeeperContext,
  type Vec2,
} from '../src/index.js';

// --- frozen copy of client/src/activities/Outdoor.tsx PROJECT_SITES ---------
const SITES = {
  hallWindowBoxes: { buildingId: 'town_hall', u: [-5.6, -4.3], width: 1.12 },
  fireRing: {
    centre: { x: 19.1, z: 47.35 },
    radius: 0.62,
    posts: [
      { x: 20.59, z: 47.55 },
      { x: 17.99, z: 47.81 },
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
  const ring = disc(f.centre, f.radius + 0.08);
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
  it('six projects in order: the original three unchanged and first, then the three new ones (then the glazes, Brief GZ)', () => {
    expect(PROJECTS.map((p) => p.id)).toEqual(['square_lanterns', 'store_vane', 'dock_bunting', 'hall_windowboxes', 'waterfront_firering', 'bridge_lanterns', 'glazes']);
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
    // (project 7, the glazes, changes the build palette, not the outdoors: shared/test/glaze.test.ts)
    expect(Object.keys(fp)).toEqual(PROJECTS.slice(3, 6).map((p) => p.id));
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

  it('nobody walks through the fire: the ring is off every path and off every straight walk between doors, spawns and things to use', () => {
    const f = SITES.fireRing;
    const ringR = f.radius + 0.08;
    const clear = ringR + CONFIG.movement.playerRadius;
    // off every path's walking surface, with a player's width to spare
    for (const p of PATHS) expect(distanceToPolyline(f.centre, p.points) - p.width / 2, p.id).toBeGreaterThanOrEqual(clear);
    // Destinations within 40 m: building doors, spawn points, outdoor interactables, path ends and bends.
    const near = (q: Vec2) => Math.hypot(q.x - f.centre.x, q.z - f.centre.z) < 40;
    const spots: { id: string; p: Vec2 }[] = [
      ...BUILDINGS.map((b) => ({ id: `door:${b.id}`, p: doorPosition(b) })),
      ...SPAWN_POINTS.map((s, i) => ({ id: `spawn:${i}`, p: s.position })),
      ...INTERACTABLES.filter((i) => !interiorAt(i.position)).map((i) => ({ id: i.id, p: i.position })),
      ...PATHS.flatMap((p) => p.points.map((q, k) => ({ id: `${p.id}#${k}`, p: q }))),
    ].filter((s) => near(s.p));
    expect(spots.length).toBeGreaterThan(15);
    // Every straight walk between two of them that a player can actually take (walkable all the way, outdoors)
    // keeps the ring at least a player's radius away. (Click/tap-to-move takes the straight line when it is free.)
    const step = 0.25;
    let walks = 0;
    const through: string[] = [];
    for (let i = 0; i < spots.length; i++)
      for (let j = i + 1; j < spots.length; j++) {
        const a = spots[i]!.p;
        const b = spots[j]!.p;
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        if (len < 0.5 || len > 40) continue;
        const n = Math.ceil(len / step);
        let free = true;
        let closest = Infinity;
        for (let k = 1; k < n && free; k++) {
          const q = { x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n };
          if (!isWalkable(q) || interiorAt(q)) free = false;
          closest = Math.min(closest, Math.hypot(q.x - f.centre.x, q.z - f.centre.z));
        }
        if (!free) continue;
        walks++;
        if (closest < ringR) through.push(`${spots[i]!.id} -> ${spots[j]!.id}`);
      }
    expect(walks).toBeGreaterThan(50);
    expect(through).toEqual([]);
  });

  it('the fire ring is in view from the Waterfront at the default camera (desktop and phones), with no building in front of it', () => {
    // Frozen copy of client/src/player/camera.ts: BASE_YAW, ELEVATION, ZOOM_DEFAULT and viewportScaleFor
    // (an orthographic camera at yaw, looking down at ELEVATION, zoom px per metre at 1440 x 900).
    const yaw = Math.PI / 4;
    const el = (37 * Math.PI) / 180;
    const ZOOM = 70;
    const scaleFor = (w: number, h: number) => Math.min(2.2, Math.max(0.35, Math.pow(h / 900, 0.725) * Math.pow(w / 1440, 0.238)));
    // The camera follows a player standing at the Waterfront (its location centre; the focus is the ground there).
    const focus = getLocation('waterfront').center;
    const fy = groundHeight(focus.x, focus.z);
    const f = SITES.fireRing;
    const gy = groundHeight(f.centre.x, f.centre.z);
    // What must show: the stones and the fire (0.1 - 0.6 m up), and both lanterns (about 1.95 m up).
    const marks = [
      { x: f.centre.x, y: gy + 0.1, z: f.centre.z },
      { x: f.centre.x, y: gy + 0.6, z: f.centre.z },
      ...f.posts.map((p) => {
        const dx = f.centre.x - p.x;
        const dz = f.centre.z - p.z;
        const l = Math.hypot(dx, dz);
        return { x: p.x + (dx / l) * 0.5, y: groundHeight(p.x, p.z) + 1.95, z: p.z + (dz / l) * 0.5 };
      }),
    ];
    const screen = (q: { x: number; y: number; z: number }, w: number, h: number) => {
      const k = ZOOM * scaleFor(w, h);
      const dx = q.x - focus.x;
      const dz = q.z - focus.z;
      const right = dx * Math.cos(yaw) - dz * Math.sin(yaw);
      const down = (dx * Math.sin(yaw) + dz * Math.cos(yaw)) * Math.sin(el) - (q.y - fy) * Math.cos(el);
      return { x: w / 2 + right * k, y: h / 2 + down * k };
    };
    // Desktop and phone portrait: inside the frame, 6 % in from every edge. Phone landscape (a very short
    // view) only inside the frame: the ring sits near its bottom edge there.
    for (const [w, h, m] of [
      [1440, 900, 0.06],
      [390, 844, 0.06],
      [844, 390, 0],
    ] as const) {
      for (const q of marks) {
        const s = screen(q, w, h);
        expect(s.x, `${w}x${h} x`).toBeGreaterThan(w * m);
        expect(s.x, `${w}x${h} x`).toBeLessThan(w * (1 - m));
        expect(s.y, `${w}x${h} y`).toBeGreaterThan(h * m);
        expect(s.y, `${w}x${h} y`).toBeLessThan(h * (1 - m));
      }
    }
    // Nothing built stands between the ring and the camera: march from the stones towards the camera and
    // stay out of every building's block (its walls and roof, roof taken as 0.6 x the wall height, plus any tower).
    const toCam = { x: Math.sin(yaw) * Math.cos(el), y: Math.sin(el), z: Math.cos(yaw) * Math.cos(el) };
    const hits: string[] = [];
    for (const q of [marks[0]!, marks[1]!])
      for (let t = 0.2; t < 60; t += 0.1) {
        const p = { x: q.x + toCam.x * t, z: q.z + toCam.z * t };
        const y = q.y + toCam.y * t;
        for (const b of BUILDINGS) {
          const l = rotateOffset({ x: p.x - b.position.x, z: p.z - b.position.z }, -b.yaw);
          const top = groundHeight(b.position.x, b.position.z) + b.height * 1.6 + (b.tower?.height ?? 0);
          if (Math.abs(l.x) < b.width / 2 + 0.3 && Math.abs(l.z) < b.depth / 2 + 0.3 && y < top) hits.push(`${b.id} at ${t.toFixed(1)} m`);
        }
      }
    expect(hits).toEqual([]);
  });
});
