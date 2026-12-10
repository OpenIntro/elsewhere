/**
 * Cycle 05, Brief MD — Cove Meadow (new land, stage 1).
 *
 *  AC1 nothing moves: old-land terrain bit-identical to a frozen copy of the cycle 04 height function
 *      (0.25 m grid over WORLD_BOUNDS); TREES / ROCKS / BUSHES equal a frozen list taken at abb4731;
 *      fences and decor unchanged; the margins hashes (175 trees, clearable ids, tree answers) as pinned.
 *  AC2 world validity: nothing that exists (interactables, hidden discoveries, spawns, decks, creek,
 *      Workshop outcome sites, the water props by the dock) within 3 m of the patch; every spawn's
 *      flood fill over the old land is the cycle 04 one.
 *  AC3 reachable and safe: every walkable meadow cell is reachable on foot from the Town Square; a
 *      client NavGrid (default options) finds a walkable path from every spawn and from the Residential
 *      lane to the meadow's centre; the seam is ≥ WALKABLE_MIN_HEIGHT + 0.1 with gentle steps; the new
 *      coast drops off like the old one and resolveMovement slides along it, never into the water.
 *  AC4 measurement: new land and new buildable area (G's 0.5 m sampler, build margins), logged; ≥ 400 m².
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  BUILDINGS,
  BUSHES,
  COLLIDERS,
  CONFIG,
  CREEK_POINTS,
  DECKS,
  DECOR,
  FENCES,
  INTERACTABLES,
  LOCATIONS,
  MEADOW,
  MEADOW_MAX_HOLLOW,
  PATHS,
  ROCKS,
  SPAWN_POINTS,
  TREES,
  WALKABLE_MIN_HEIGHT,
  WORLD_BOUNDS,
  buildableAt,
  clearableNature,
  createCollisionWorld,
  distanceToPolyline,
  getLocation,
  inlandDistance,
  isGroundWalkable,
  isOnIsland,
  isOnLand,
  isWalkable,
  islandOutline,
  landDistance,
  landOutline,
  lerp,
  locationAt,
  MEADOW_DECOR,
  meadowDecorColliders,
  meadowDistance,
  meadowFrame,
  natureItem,
  resolveMovement,
  shoreRadius,
  smoothstep,
  terrainHeight,
  treeKeptFor,
  type CollisionWorld,
  type Vec2,
} from '../src/index.js';
import { NavGrid, findPath } from '../../client/src/player/pathfinding.js';

const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);
const R = CONFIG.movement.playerRadius;
const SIGN = INTERACTABLES.find((i) => i.id === 'sign_cove_meadow')!;
const TRAIL = PATHS.find((p) => p.id === 'trail_cove_meadow')!;
const CENTRE = getLocation('cove_meadow').center;
/** New land: off the old island, on the enlarged one. */
const isNewLand = (x: number, z: number) => inlandDistance(x, z) < 0 && isOnLand(x, z);

// ---------------------------------------------------------------------------
// Frozen copy of the cycle 04 height function (shared/src/world/terrain.ts at abb4731)
// ---------------------------------------------------------------------------
const F_SHORE_BASE = 57;
const F_SHORE_HARMONICS: readonly [number, number, number][] = [
  [3.2, 3, 0.5],
  [2.1, 5, 2.0],
  [1.2, 7, 4.1],
  [0.6, 11, 1.3],
];
const F_SHORE_BUMPS = [
  { theta: Math.atan2(-61, -10), width: 0.28, amount: 17 },
  { theta: Math.atan2(43, 12), width: 0.35, amount: -6 },
  { theta: Math.atan2(16, -34), width: 0.45, amount: 3 },
  { theta: Math.atan2(10, 50), width: 0.25, amount: 4 },
];
function fAngularDistance(a: number, b: number): number {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}
function fShoreRadius(theta: number): number {
  let r = F_SHORE_BASE;
  for (const [amp, freq, phase] of F_SHORE_HARMONICS) r += amp * Math.sin(freq * theta + phase);
  for (const b of F_SHORE_BUMPS) {
    const t = fAngularDistance(theta, b.theta) / b.width;
    r += b.amount * Math.exp(-t * t);
  }
  return r;
}
const fInland = (x: number, z: number) => fShoreRadius(Math.atan2(z, x)) - Math.hypot(x, z);
const F_CREEK: readonly Vec2[] = [
  { x: -19, z: -43.5 },
  { x: -24, z: -45.2 },
  { x: -30, z: -46.5 },
  { x: -37, z: -45 },
  { x: -44, z: -46.5 },
  { x: -51, z: -45.5 },
  { x: -58, z: -47 },
  { x: -68, z: -48 },
];
const F_HEIGHT_BUMPS = [
  { x: -38, z: -27, radius: 16, amount: 3.2 },
  { x: -18, z: -36, radius: 10, amount: 1.4 },
  { x: 2, z: -28, radius: 14, amount: 1.6 },
  { x: -10, z: -61, radius: 12, amount: 2.6 },
  { x: 38, z: -12, radius: 12, amount: 1.8 },
];
function fRawHeight(x: number, z: number): number {
  const d = fInland(x, z);
  if (d < 0) return Math.max(-6, 0.25 + d * 0.5);
  const shore = smoothstep(0, 10, d);
  const hills = 0.9 * Math.sin(x * 0.07 + 1.3) * Math.cos(z * 0.06 - 0.4) + 0.45 * Math.sin(x * 0.13 - z * 0.11 + 2.1) + 0.2 * Math.sin(x * 0.29 + z * 0.23 + 0.7);
  let h = 0.25 + shore * (1.6 + hills);
  for (const b of F_HEIGHT_BUMPS) {
    const q = ((x - b.x) ** 2 + (z - b.z) ** 2) / (b.radius * b.radius);
    h += b.amount * Math.exp(-q * 2) * shore;
  }
  return h;
}
/** The cycle 04 locations' pads (all nine existed then; Cove Meadow is never flattened anyway). */
const OLD_LOCATION_IDS = ['town_square', 'cafe', 'general_store', 'residential', 'town_hall', 'workshop', 'woods', 'the_unknown', 'waterfront'];
const F_PADS = LOCATIONS.filter((l) => OLD_LOCATION_IDS.includes(l.id) && l.flatten).map((l) => ({ x: l.center.x, z: l.center.z, radius: l.radius, height: Math.max(0.7, fRawHeight(l.center.x, l.center.z)) }));
function fLocationPadded(x: number, z: number): number {
  let h = fRawHeight(x, z);
  const d = fInland(x, z);
  if (d > 0) {
    const shoreW = smoothstep(0, 4, d);
    for (const p of F_PADS) {
      const dist = Math.hypot(x - p.x, z - p.z);
      if (dist < p.radius * 1.25) {
        const w = (1 - smoothstep(p.radius * 0.75, p.radius * 1.25, dist)) * shoreW;
        h = lerp(h, p.height, w);
      }
    }
  }
  return h;
}
const F_BUILDING_PADS = BUILDINGS.filter((b) => b.enterable).map((b) => {
  const margin = b.pad?.margin ?? 0.9;
  const blend = b.pad?.blend ?? 3.5;
  const rects = [{ cx: 0, cz: 0, hx: b.width / 2 + margin, hz: b.depth / 2 + margin }];
  const f = b.pad?.front;
  if (f) rects.push({ cx: 0, cz: b.depth / 2 + f.depth / 2, hx: f.halfWidth, hz: f.depth / 2 });
  const reach = Math.max(...rects.map((q) => Math.hypot(Math.abs(q.cx) + q.hx, Math.abs(q.cz) + q.hz)));
  return {
    x: b.position.x,
    z: b.position.z,
    c: Math.cos(b.yaw),
    s: Math.sin(b.yaw),
    rects,
    blend,
    r: b.pad ? reach + blend : Math.hypot(b.width / 2, b.depth / 2) + 0.9 + 3.5,
    height: fLocationPadded(b.position.x, b.position.z),
  };
});
function frozenTerrainHeight(x: number, z: number): number {
  let h = fLocationPadded(x, z);
  for (const p of F_BUILDING_PADS) {
    const dx = x - p.x;
    const dz = z - p.z;
    if (dx * dx + dz * dz > p.r * p.r) continue;
    const lx = dx * p.c - dz * p.s;
    const lz = dx * p.s + dz * p.c;
    let w = 0;
    for (const q of p.rects) {
      const ex = Math.max(Math.abs(lx - q.cx) - q.hx, 0);
      const ez = Math.max(Math.abs(lz - q.cz) - q.hz, 0);
      w = Math.max(w, 1 - smoothstep(0, p.blend, Math.hypot(ex, ez)));
    }
    if (w > 0) h = lerp(h, p.height, w);
  }
  const dc = distanceToPolyline({ x, z }, F_CREEK);
  if (dc < 2.8) {
    const t = 1 - smoothstep(1.1, 2.8, dc);
    h = lerp(h, Math.min(h, -0.6), t);
  }
  return h;
}

// ---------------------------------------------------------------------------
// Grid helpers (0.5 m, over WORLD_BOUNDS)
// ---------------------------------------------------------------------------
const G = 0.5;
const I0 = Math.ceil(WORLD_BOUNDS.minX / G);
const J0 = Math.ceil(WORLD_BOUNDS.minZ / G);
const NI = Math.floor(WORLD_BOUNDS.maxX / G) - I0 + 1;
const NJ = Math.floor(WORLD_BOUNDS.maxZ / G) - J0 + 1;
const cellAt = (p: Vec2) => (Math.round(p.z / G) - J0) * NI + (Math.round(p.x / G) - I0);
const cellPos = (k: number): Vec2 => {
  const i = k % NI;
  return { x: (i + I0) * G, z: ((k - i) / NI + J0) * G };
};
const walkCache = new Map<CollisionWorld | undefined, Uint8Array>();
function walkGrid(world?: CollisionWorld): Uint8Array {
  const hit = walkCache.get(world);
  if (hit) return hit;
  const g = new Uint8Array(NI * NJ);
  for (let k = 0; k < NI * NJ; k++) g[k] = isWalkable(cellPos(k), undefined, world) ? 1 : 0;
  walkCache.set(world, g);
  return g;
}
/**
 * Brief MF (cycle 07): the island's collision without Cove Meadow's posts (MEADOW_DECOR_SOLID on adds
 * them after the 424 cycle 05 colliders), to show the cycle 04/05 pins still hold there.
 */
const POST_IDS = new Set(meadowDecorColliders().map((c) => c.id));
const WITHOUT_POSTS = createCollisionWorld(COLLIDERS.filter((c) => !POST_IDS.has(c.id)));
/** 4-connected flood of walkable cells (shared collision: isWalkable) from p. */
function flood(p: Vec2, world?: CollisionWorld): Uint8Array {
  const walk = walkGrid(world);
  const seen = new Uint8Array(NI * NJ);
  const q = [cellAt(p)];
  seen[q[0]!] = 1;
  while (q.length) {
    const k = q.pop()!;
    const i = k % NI;
    const j = (k - i) / NI;
    for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]] as const) {
      if (a < 0 || b < 0 || a >= NI || b >= NJ) continue;
      const n = b * NI + a;
      if (!seen[n] && walk[n]) {
        seen[n] = 1;
        q.push(n);
      }
    }
  }
  return seen;
}
/** Walk one straight segment the way the character does: small resolveMovement steps toward the end. */
function walkSegment(a: Vec2, b: Vec2): Vec2 {
  let p = { ...a };
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.1));
  for (let i = 1; i <= n; i++) p = resolveMovement(p, { x: a.x + ((b.x - a.x) * i) / n, z: a.z + ((b.z - a.z) * i) / n }, R);
  return p;
}

// ---------------------------------------------------------------------------
// AC1 — nothing moves
// ---------------------------------------------------------------------------
describe('AC1: nothing that exists moves', () => {
  it('terrainHeight is bit-identical to the frozen cycle 04 function wherever inlandDistance ≥ 0 (0.25 m grid over WORLD_BOUNDS); it changes only over the old sea at the meadow', () => {
    let land = 0;
    let changedSea = 0;
    let farChange = 0;
    for (let x = WORLD_BOUNDS.minX; x <= WORLD_BOUNDS.maxX; x += 0.25)
      for (let z = WORLD_BOUNDS.minZ; z <= WORLD_BOUNDS.maxZ; z += 0.25) {
        const h = terrainHeight(x, z);
        const f = frozenTerrainHeight(x, z);
        if (inlandDistance(x, z) >= 0) {
          land++;
          if (h !== f) throw new Error(`old-land height changed at (${x}, ${z}): ${f} → ${h}`);
        } else if (h !== f) {
          changedSea++;
          // The meadow and its skirt (0.25 m at the edge, −0.5 m per m down to the −6 m seabed floor).
          if (meadowDistance(x, z) < -12.6) farChange++;
        }
      }
    console.log(`[meadow] terrain: ${land} old-land points bit-identical; ${changedSea} old-sea points changed (all at the meadow)`);
    expect(fShoreRadius(1.234)).toBe(shoreRadius(1.234));
    expect(land).toBeGreaterThan(150_000);
    expect(changedSea).toBeGreaterThan(10_000);
    expect(farChange).toBe(0);
  }, 15_000); // Cycle 13 VT: 1.01 s CPU alone (median of 3, one worker); 10 x that, rounded up to 5 s (min 15 s)

  it('inlandDistance / isOnIsland / islandOutline keep their old meaning', () => {
    for (let k = 0; k < 2000; k++) {
      const x = -80 + ((k * 37) % 160);
      const z = -90 + ((k * 53) % 165);
      expect(inlandDistance(x, z)).toBe(fInland(x, z));
      expect(isOnIsland(x, z, 0.5)).toBe(fInland(x, z) >= 0.5);
    }
    const o = islandOutline(64);
    o.forEach((p, i) => {
      const th = -Math.PI + (i / 64) * Math.PI * 2;
      expect(p.x).toBe(Math.cos(th) * fShoreRadius(th));
      expect(p.z).toBe(Math.sin(th) * fShoreRadius(th));
    });
  });

  it('TREES, ROCKS and BUSHES: ids, kinds, positions, scales, yaws and radii equal the list frozen at the cycle 04 commit', () => {
    expect(TREES.map((t) => [t.id, t.kind, t.position.x, t.position.z, t.scale, t.yaw, t.trunkRadius])).toEqual(FROZEN_TREES);
    expect(ROCKS.map((r) => [r.id, r.position.x, r.position.z, r.scale, r.yaw, r.radius])).toEqual(FROZEN_ROCKS);
    expect(BUSHES.map((b) => [b.id, b.kind, b.position.x, b.position.z, b.scale])).toEqual(FROZEN_BUSHES);
  });

  it('fences and decor unchanged (the trail and the sign keep clear of every garden fence)', () => {
    // Recorded at abb4731: sha256 of JSON.stringify(FENCES) / JSON.stringify(DECOR).
    expect(sha(JSON.stringify(FENCES))).toBe('5fe7db5090b8d4d2');
    expect(sha(JSON.stringify(DECOR))).toBe('3f781eaf67f78c66');
  });

  it('the margins test hashes: 175 trees, the same clearable ids (120 / 18 / 125), the same tree answers', () => {
    const c = [...clearableNature().values()];
    const by: Record<string, number> = {};
    for (const n of c) by[n.kind] = (by[n.kind] ?? 0) + 1;
    expect(TREES.length).toBe(175);
    expect(by).toEqual({ tree: 120, rock: 18, bush: 125 });
    expect(sha(c.map((n) => n.id).sort().join(','))).toBe('80f9123164426e75');
    expect(sha(TREES.map((t) => `${t.id}=${treeKeptFor(natureItem(t.id)!) ?? ''}`).join('\n'))).toBe('c08d62426c1394ff');
  });

  it('the new world entries are appended last and natureNeutral', () => {
    expect(LOCATIONS[LOCATIONS.length - 1]!.id).toBe('cove_meadow');
    expect(getLocation('cove_meadow').flatten).toBe(false);
    expect(PATHS[PATHS.length - 1]).toBe(TRAIL);
    expect(TRAIL.natureNeutral).toBe(true);
    expect(INTERACTABLES[INTERACTABLES.length - 1]).toBe(SIGN);
    expect(SIGN.natureNeutral).toBe(true);
    expect(SIGN.kind).toBe('sign');
    // Cycle 10 SD (R7): the Seed House garden's stations are natureNeutral too (appended to the stations block).
    expect(INTERACTABLES.filter((i) => i.natureNeutral).map((i) => i.id)).toEqual(['station_garden_box', 'garden_plot_1', 'garden_plot_2', 'garden_plot_3', 'garden_plot_4', 'garden_plot_5', 'garden_plot_6', 'sign_cove_meadow']);
    expect(PATHS.filter((p) => p.natureNeutral).map((p) => p.id)).toEqual(['trail_cove_meadow']);
  });
});

// ---------------------------------------------------------------------------
// AC2 — world validity
// ---------------------------------------------------------------------------
describe('AC2: the meadow takes nothing over', () => {
  // Frozen copies of client data (the client files pull in three.js / React): Outdoor.tsx PROJECT_SITES
  // (fire ring stones + posts, window boxes on the Town Hall front, lanterns on the Mossy Bridge) and the
  // water props in Life.tsx (the moored rowboat, the three buoys; the dock itself is DECKS).
  const PROJECT_POINTS: Vec2[] = [
    // the fire ring as moved by cycle 05 FP (shore sand east of the dock, by the east shore bench)
    { x: 19.1, z: 47.35 },
    { x: 20.59, z: 47.55 },
    { x: 17.99, z: 47.81 },
    ...DECKS.filter((d) => d.id === 'deck_mossy_bridge').map((d) => d.center),
    ...BUILDINGS.filter((b) => b.id === 'town_hall').map((b) => b.position),
  ];
  const WATER_PROPS: Vec2[] = [
    { x: 17.4, z: 56.5 },
    { x: 22, z: 60 },
    { x: 6, z: 66 },
    { x: 25, z: 68 },
  ];
  const deckPoints = DECKS.flatMap((d) => {
    const c = Math.cos(d.yaw);
    const s = Math.sin(d.yaw);
    const out: Vec2[] = [];
    for (const u of [-1, 0, 1]) for (const w of [-1, -0.5, 0, 0.5, 1]) {
      const lx = u * d.halfWidth;
      const lz = w * d.halfLength;
      out.push({ x: d.center.x + lx * c + lz * s, z: d.center.z - lx * s + lz * c });
    }
    return out;
  });
  const within3 = (p: Vec2) => meadowDistance(p.x, p.z) > -3;

  it('no interactable (except the new sign), hidden discovery, spawn, deck, creek point, Workshop outcome or water prop within 3 m of the patch', () => {
    const bad: string[] = [];
    for (const i of INTERACTABLES) if (i !== SIGN && within3(i.position)) bad.push(i.id);
    for (const s of SPAWN_POINTS) if (within3(s.position)) bad.push(s.id);
    deckPoints.forEach((p, k) => within3(p) && bad.push(`deck point ${k}`));
    CREEK_POINTS.forEach((p, k) => within3(p) && bad.push(`creek ${k}`));
    PROJECT_POINTS.forEach((p, k) => within3(p) && bad.push(`project site ${k}`));
    WATER_PROPS.forEach((p, k) => within3(p) && bad.push(`water prop ${k}`));
    expect(bad).toEqual([]);
    // The closest existing interactable, for the record.
    const near = INTERACTABLES.filter((i) => i !== SIGN).map((i) => ({ id: i.id, d: -meadowDistance(i.position.x, i.position.z) })).sort((a, b) => a.d - b.d)[0]!;
    console.log(`[meadow] closest existing interactable to the patch: ${near.id} at ${near.d.toFixed(2)} m`);
    expect(INTERACTABLES.filter((i) => i.kind === 'hidden').every((i) => !within3(i.position))).toBe(true);
  });

  it('every spawn\'s flood fill over the old land is the cycle 04 one without the meadow posts (recorded at abb4731; cells by the new signpost aside), loses only cells at the posts with them, and holds the Town Square', () => {
    const sq = getLocation('town_square').center;
    const plaza = { x: sq.x + 8, z: sq.z };
    const posts = meadowDecorColliders();
    // Cycle 13 (Brief VT): whether a cell is left out (old sea, or by the new signpost) is the same for all
    // sixteen fills: decided once per cell (0 not yet, 1 kept, 2 left out).
    const leftOut = new Uint8Array(NI * NJ);
    const keysOf = (s: Uint8Array) => {
      const keys: number[] = [];
      for (let k = 0; k < NI * NJ; k++) {
        if (!s[k]) continue;
        if (!leftOut[k]) {
          const p = cellPos(k);
          leftOut[k] = inlandDistance(p.x, p.z) < 0 || Math.hypot(p.x - SIGN.position.x, p.z - SIGN.position.z) < 1.2 ? 2 : 1;
        }
        if (leftOut[k] === 2) continue;
        keys.push(k);
      }
      return keys;
    };
    for (const sp of SPAWN_POINTS) {
      // The cycle 04 pin (abb4731), on the island without Cove Meadow's posts: unchanged.
      const before = keysOf(flood(sp.position, WITHOUT_POSTS));
      expect(before.length, sp.id).toBe(37857);
      expect(sha(before.join(',')), sp.id).toBe('c906aadacceea640');
      // Brief MF (cycle 07): with the posts solid (MEADOW_DECOR_SOLID on) the fill is 37,834 cells (37,830
      // before the MF rework moved the gateposts 1.9 m apart and thinned them): the 23 old-land cells lost
      // are all at a post (within the player radius + 0.35 m of its collider), nothing is gained, and
      // nothing elsewhere is cut off.
      const s = flood(sp.position);
      const keys = keysOf(s);
      expect(keys.length, sp.id).toBe(37834);
      expect(sha(keys.join(',')), sp.id).toBe('c5b3054063c7854e');
      const after = new Set(keys);
      const had = new Set(before);
      const lost = before.filter((k) => !after.has(k));
      expect(keys.every((k) => had.has(k)), sp.id).toBe(true);
      for (const k of lost) {
        const p = cellPos(k);
        expect(posts.some((c) => Math.hypot(p.x - c.x, p.z - c.z) < R + 0.35), `${sp.id} lost (${p.x}, ${p.z})`).toBe(true);
      }
      expect(s[cellAt(plaza)], sp.id).toBe(1);
    }
  });
});

// ---------------------------------------------------------------------------
// AC3 — reachable and safe
// ---------------------------------------------------------------------------
describe('AC3: reachable and safe', () => {
  it('the patch: ~50 x 26 m, at most 18 m past the old coast, inside WORLD_BOUNDS; the enlarged outline is star-shaped from the origin', () => {
    expect(2 * MEADOW.halfLength).toBe(50);
    expect(MEADOW.seaward + MEADOW.inland).toBe(26);
    let maxPast = 0;
    for (let x = WORLD_BOUNDS.minX; x <= WORLD_BOUNDS.maxX; x += 0.5)
      for (let z = WORLD_BOUNDS.minZ; z <= WORLD_BOUNDS.maxZ; z += 0.5) if (isNewLand(x, z)) maxPast = Math.max(maxPast, -inlandDistance(x, z));
    expect(maxPast).toBeLessThanOrEqual(18 + 1e-9);
    expect(maxPast).toBeGreaterThan(16);
    const outline = landOutline(720);
    for (const p of outline) {
      expect(p.x > WORLD_BOUNDS.minX + 2 && p.x < WORLD_BOUNDS.maxX - 2 && p.z > WORLD_BOUNDS.minZ + 2 && p.z < WORLD_BOUNDS.maxZ - 2).toBe(true);
      // On the outline the land ends; along the ray beyond it there is no land at all (star-shaped).
      const r = Math.hypot(p.x, p.z);
      expect(Math.abs(landDistance(p.x, p.z))).toBeLessThan(1e-6);
      for (let k = 0.25; k < 25; k += 0.25) expect(isOnLand((p.x * (r + k)) / r, (p.z * (r + k)) / r), `${p.x},${p.z} +${k}`).toBe(false);
      for (let k = 0.25; k < r - 1; k += 0.5) expect(isOnLand((p.x * (r - k)) / r, (p.z * (r - k)) / r)).toBe(true);
    }
    // The label lands on the meadow.
    expect(isNewLand(CENTRE.x, CENTRE.z)).toBe(true);
    expect(locationAt(CENTRE)?.id).toBe('cove_meadow');
  });

  it('height profile: continuous at the seam and the outer edge (no step steeper than the old coast\'s own drop-off); a plateau of 1.0–1.4 m with a low roll', () => {
    const step = (h: (x: number, z: number) => number, x: number, z: number) => {
      const a = h(x, z);
      return Math.max(Math.abs(h(x + 0.1, z) - a), Math.abs(h(x, z + 0.1) - a));
    };
    // The old coast's steepest 0.1 m step (frozen function, every old-sea point within 3 m of the old coast).
    let oldCoast = 0;
    for (let x = WORLD_BOUNDS.minX; x <= WORLD_BOUNDS.maxX; x += 0.1)
      for (let z = WORLD_BOUNDS.minZ; z <= WORLD_BOUNDS.maxZ; z += 0.1) {
        const d = fInland(x, z);
        if (d < 0 && d > -3 && distanceToPolyline({ x, z }, F_CREEK) > 4) oldCoast = Math.max(oldCoast, step(frozenTerrainHeight, x, z));
      }
    let maxJump = 0;
    let plateauMin = Infinity;
    let plateauMax = -Infinity;
    // Cycle 13 (Brief VT): the same points and the same calls, each computed once per grid point. The grid's
    // coordinates are accumulated exactly as the loops always did (x += 0.1, z += 0.1), plus one more column
    // and row, so `x + 0.1` is bit for bit the next column's x and `z + 0.1` the next row's z: the neighbour
    // a step reads is the value its neighbour point already computed (measured: 2.1 s → see README Testing).
    const xs: number[] = [];
    for (let x = -75; x <= -20; x += 0.1) xs.push(x);
    xs.push(xs[xs.length - 1]! + 0.1);
    const zs: number[] = [];
    for (let z = 10; z <= 70; z += 0.1) zs.push(z);
    zs.push(zs[zs.length - 1]! + 0.1);
    const NZ = zs.length;
    const inlandMemo = new Float64Array(xs.length * NZ).fill(NaN);
    const heightMemo = new Float64Array(xs.length * NZ).fill(NaN);
    const inl = (i: number, j: number) => {
      const k = i * NZ + j;
      let v = inlandMemo[k]!;
      if (Number.isNaN(v)) inlandMemo[k] = v = inlandDistance(xs[i]!, zs[j]!);
      return v;
    };
    const th = (i: number, j: number) => {
      const k = i * NZ + j;
      let v = heightMemo[k]!;
      if (Number.isNaN(v)) heightMemo[k] = v = terrainHeight(xs[i]!, zs[j]!);
      return v;
    };
    for (let i = 0; i < xs.length - 1; i++)
      for (let j = 0; j < NZ - 1; j++) {
        const x = xs[i]!;
        const z = zs[j]!;
        const d = inl(i, j);
        // Every step that touches the old sea here (the meadow, its seam, its edge, its skirt down to 2 m
        // under water; deeper, the seabed is out of sight and nobody can walk there).
        if ((d < 0 || inl(i + 1, j) < 0 || inl(i, j + 1) < 0) && th(i, j) > -2) {
          // step(terrainHeight, x, z), with the three heights from the memo.
          const a = th(i, j);
          maxJump = Math.max(maxJump, Math.max(Math.abs(th(i + 1, j) - a), Math.abs(th(i, j + 1) - a)));
        }
        // isNewLand(x, z) is inlandDistance(x, z) < 0 && isOnLand(x, z).
        if (d < 0 && isOnLand(x, z) && meadowDistance(x, z) > MEADOW.edgeRise && -d > MEADOW.seamRise) {
          const h = th(i, j);
          plateauMin = Math.min(plateauMin, h);
          plateauMax = Math.max(plateauMax, h);
        }
      }
    console.log(`[meadow] plateau ${plateauMin.toFixed(2)}–${plateauMax.toFixed(2)} m; steepest 0.1 m step at the meadow ${maxJump.toFixed(3)} m (old coast: ${oldCoast.toFixed(3)} m)`);
    expect(maxJump).toBeLessThanOrEqual(oldCoast);
    expect(plateauMin).toBeGreaterThanOrEqual(1.0);
    expect(plateauMax).toBeLessThanOrEqual(1.4);
  }, 20_000); // Cycle 13 VT: 1.55 s CPU alone (median of 3, one worker); 10 x that, rounded up to 5 s (min 15 s)

  it('along the seam the ground is ≥ WALKABLE_MIN_HEIGHT + 0.1, and no 0.5 m step on the new land exceeds the ground-furniture slope limit', () => {
    expect(MEADOW.hollowDepth).toBeLessThanOrEqual(MEADOW_MAX_HOLLOW);
    let seamMin = Infinity;
    let seamPts = 0;
    const r0 = shoreRadius(MEADOW.theta);
    for (let s = -MEADOW.halfLength; s <= MEADOW.halfLength; s += 0.1) {
      const th = MEADOW.theta + s / r0;
      for (let v = -2; v <= 2; v += 0.05) {
        const r = shoreRadius(th) + v;
        const x = Math.cos(th) * r;
        const z = Math.sin(th) * r;
        if (meadowDistance(x, z) < 0.5) continue; // the patch's ends, where it tapers into the old beach
        seamPts++;
        seamMin = Math.min(seamMin, terrainHeight(x, z));
      }
    }
    // A step of 0.5 m may rise at most half the 0.5 m a 1 m ground piece (furniture, fences, lamps…) may have under it.
    const limit = CONFIG.building.maxSlope * 0.5;
    let maxStep = 0;
    for (let x = -75; x <= -20; x += 0.5)
      for (let z = 10; z <= 70; z += 0.5) {
        if (!isNewLand(x, z)) continue;
        const h = terrainHeight(x, z);
        for (const [dx, dz] of [[0.5, 0], [0, 0.5]] as const) if (isNewLand(x + dx, z + dz)) maxStep = Math.max(maxStep, Math.abs(terrainHeight(x + dx, z + dz) - h));
      }
    console.log(`[meadow] seam (${seamPts} points within ±2 m of the old coast): lowest ${seamMin.toFixed(3)} m; steepest 0.5 m step on the new land ${maxStep.toFixed(3)} m (limit ${limit})`);
    expect(seamPts).toBeGreaterThan(10_000);
    expect(seamMin).toBeGreaterThanOrEqual(WALKABLE_MIN_HEIGHT + 0.1 - 1e-9);
    expect(maxStep).toBeLessThanOrEqual(limit);
  });

  it('every walkable meadow cell is reachable on foot from the Town Square spawn (flood fill with shared collision)', () => {
    const reached = flood(SPAWN_POINTS[0]!.position);
    let meadow = 0;
    let groundOnly = 0;
    const underPosts: string[] = [];
    const missed: string[] = [];
    for (let k = 0; k < NI * NJ; k++) {
      const p = cellPos(k);
      if (!isNewLand(p.x, p.z) || !isGroundWalkable(p)) continue;
      if (!isWalkable(p)) {
        // Under the signpost's post, or (Brief MF, cycle 07: MEADOW_DECOR_SOLID on) under a MEADOW_DECOR
        // post: the measured cells are pinned below.
        groundOnly++;
        const atSign = Math.hypot(p.x - SIGN.position.x, p.z - SIGN.position.z) < 0.7;
        const post = MEADOW_DECOR.find((d) => Math.hypot(p.x - d.position.x, p.z - d.position.z) < R + 0.35);
        expect(atSign || !!post, `(${p.x}, ${p.z})`).toBe(true);
        if (!atSign) underPosts.push(`${p.x},${p.z}:${post!.id}`);
        continue;
      }
      meadow++;
      if (!reached[k]) missed.push(`${p.x},${p.z}`);
    }
    console.log(`[meadow] ${meadow} walkable new-land cells (0.5 m), all reached from ${SPAWN_POINTS[0]!.id}; ${groundOnly} not walkable, under the signpost or a post (${underPosts.join(' ')})`);
    // Brief MF (cycle 07): measured with the posts solid — three new-land cells under lantern 5 (cycle 06
    // QA saw the first, 2.26 m from the signpost); the other gateposts / lanterns stand on old land or
    // between grid points.
    expect(underPosts).toEqual(['-58.5,23:meadow_lantern_5', '-58.5,23.5:meadow_lantern_5', '-58,23.5:meadow_lantern_5']);
    expect(meadow).toBeGreaterThan(2500);
    expect(missed).toEqual([]);
  });

  it('click/tap-to-move: a client NavGrid (default options) finds a path from the Residential lane and from every spawn to the meadow centre, each segment walkable by resolveMovement', () => {
    const grid = new NavGrid().build();
    const lane = { x: -41.6, z: 19.5 }; // on the Residential loop, just north of where the trail leaves it // where the trail leaves the Residential loop
    const froms = [{ id: 'residential lane', p: lane }, ...SPAWN_POINTS.map((s) => ({ id: s.id, p: s.position }))];
    for (const { id, p } of froms) {
      const res = findPath(grid, p, CENTRE);
      expect(res, id).not.toBeNull();
      if (!res) continue;
      const end = res.points[res.points.length - 1]!;
      expect(Math.hypot(end.x - CENTRE.x, end.z - CENTRE.z), `${id}: reaches the centre`).toBeLessThan(0.75);
      let at = p;
      for (const w of res.points) {
        const got = walkSegment(at, w);
        expect(Math.hypot(got.x - w.x, got.z - w.z), `${id}: segment to ${w.x.toFixed(1)},${w.z.toFixed(1)}`).toBeLessThan(0.3);
        at = got;
      }
      expect(isNewLand(at.x, at.z), id).toBe(true);
    }
  });

  it('the new coast drops off like the old one: 1 m past it the ground is not walkable; walking at it slides along, never below the water line', () => {
    // Same drop-off: 1 m outside the coast of the enlarged island (landDistance ≤ −1) is never walkable ground.
    let outside = 0;
    for (let x = -80; x <= -15; x += 0.25)
      for (let z = 8; z <= 75; z += 0.25) {
        if (landDistance(x, z) > -1) continue;
        if (meadowDistance(x, z) < -6) continue;
        outside++;
        expect(isGroundWalkable({ x, z }), `${x},${z}`).toBe(false);
      }
    expect(outside).toBeGreaterThan(5000);
    // Walk straight out to sea, and diagonally along the coast, from points 1.5 m inside the coast: the
    // player always ends on walkable ground above the water line, can always walk back inland, and
    // slides along the new coast as often as along the old one.
    const walkOut = (outline: Vec2[], checkBack: boolean) => {
      let tries = 0;
      let slid = 0;
      for (const p of outline) {
        const r = Math.hypot(p.x, p.z);
        const ux = p.x / r;
        const uz = p.z / r;
        const start = { x: p.x - ux * 1.5, z: p.z - uz * 1.5 };
        if (!isWalkable(start)) continue;
        for (const [a, b] of [[1, 0], [0.7, 0.7], [0.7, -0.7]] as const) {
          const dir = { x: ux * a - uz * b, z: uz * a + ux * b };
          let pos = start;
          for (let k = 0; k < 40; k++) pos = resolveMovement(pos, { x: pos.x + dir.x * 0.2, z: pos.z + dir.z * 0.2 }, R);
          const what = `${start.x.toFixed(1)},${start.z.toFixed(1)} dir ${a},${b}`;
          expect(isGroundWalkable(pos), what).toBe(true);
          expect(terrainHeight(pos.x, pos.z), what).toBeGreaterThan(WALKABLE_MIN_HEIGHT);
          if (checkBack) {
            expect(landDistance(pos.x, pos.z), what).toBeGreaterThan(-0.3);
            let back = pos;
            for (let k = 0; k < 10; k++) back = resolveMovement(back, { x: back.x - ux * 0.2, z: back.z - uz * 0.2 }, R);
            expect(Math.hypot(back.x - pos.x, back.z - pos.z), `${what}: walks back`).toBeGreaterThan(1.5);
          }
          if (b !== 0) {
            tries++;
            if (Math.hypot(pos.x - start.x, pos.z - start.z) > 2) slid++;
          }
        }
      }
      return { tries, share: slid / tries };
    };
    const fresh = walkOut(landOutline(720).filter((p) => isNewLand(p.x * 0.99, p.z * 0.99) && -inlandDistance(p.x, p.z) > 2), true);
    const old = walkOut(islandOutline(720).filter((p) => Math.abs(meadowFrame(p.x, p.z).s) > MEADOW.halfLength + 30 && distanceToPolyline(p, F_CREEK) > 6 && !DECKS.some((d) => Math.hypot(p.x - d.center.x, p.z - d.center.z) < 12)), false);
    console.log(`[meadow] diagonal pushes at the coast that slide on (> 2 m): new coast ${(100 * fresh.share).toFixed(0)} % of ${fresh.tries}, old coast ${(100 * old.share).toFixed(0)} % of ${old.tries}`);
    expect(fresh.tries).toBeGreaterThan(80);
    expect(fresh.share).toBeGreaterThanOrEqual(old.share - 0.05);
  });
});

// ---------------------------------------------------------------------------
// AC4 — measurement
// ---------------------------------------------------------------------------
describe('AC4: new land and new buildable area, measured', () => {
  it('0.5 m grid (margins.test sampler), build margins: new land, new buildable land, share before and after; ≥ 400 m² new buildable', () => {
    // Cycle 04 (abb4731), the same sampler: 43,307 island points, 28,643 buildable (66.14 %).
    const BEFORE_LAND = 43_307;
    const BEFORE_OK = 28_643;
    let oldLand = 0;
    let oldOk = 0;
    let newLand = 0;
    let newOk = 0;
    for (let x = Math.ceil(WORLD_BOUNDS.minX / 0.5) * 0.5; x <= WORLD_BOUNDS.maxX; x += 0.5)
      for (let z = Math.ceil(WORLD_BOUNDS.minZ / 0.5) * 0.5; z <= WORLD_BOUNDS.maxZ; z += 0.5) {
        const onOld = isOnIsland(x, z, 0);
        if (!onOld && !isOnLand(x, z, 0)) continue;
        const ok = buildableAt({ x, z }).code === 'ok';
        if (onOld) {
          oldLand++;
          if (ok) oldOk++;
        } else {
          newLand++;
          if (ok) newOk++;
        }
      }
    const m2 = (n: number) => (n * 0.25).toFixed(0);
    const pct = (a: number, b: number) => ((100 * a) / b).toFixed(2);
    const afterLand = oldLand + newLand;
    const afterOk = oldOk + newOk;
    console.log(
      `[meadow] land: ${BEFORE_LAND} → ${afterLand} points (+${newLand} ≈ +${m2(newLand)} m², +${pct(newLand, BEFORE_LAND)} %); ` +
        `buildable: ${BEFORE_OK} (${pct(BEFORE_OK, BEFORE_LAND)} %) → ${afterOk} (${pct(afterOk, afterLand)} %), ` +
        `+${afterOk - BEFORE_OK} points ≈ +${m2(afterOk - BEFORE_OK)} m² (+${pct(afterOk - BEFORE_OK, BEFORE_OK)} % relative); ` +
        `on the new land ${newOk} points ≈ ${m2(newOk)} m² (${pct(newOk, newLand)} % of it); old land ${BEFORE_OK} → ${oldOk} (${oldOk - BEFORE_OK >= 0 ? '+' : ''}${oldOk - BEFORE_OK}: trail and sign margins, seam cells)`,
    );
    expect(oldLand).toBe(BEFORE_LAND);
    expect(newOk * 0.25).toBeGreaterThanOrEqual(400);
    expect(afterOk).toBeGreaterThan(BEFORE_OK);
    // The trail and the sign take a little old land; never more than a fraction of what the meadow adds.
    expect(BEFORE_OK - oldOk).toBeLessThan(newOk / 4);
    expect(TRAIL.points[0]!.x).toBeCloseTo(-42.07, 2);
    void distanceToPolyline;
  });
});

// ---------------------------------------------------------------------------
// Frozen at abb4731 (cycle 04): every tree, rock and bush exactly as generated before Cove Meadow.
const FROZEN_TREES: readonly (readonly [string, string, number, number, number, number, number])[] = [
  ["tree_1","pine",-31.854845655694877,-12.55857672178439,0.9888808647636325,5.143714793053231,0.4164418767243624],
  ["tree_2","pine",-28.7302961777743,-36.88962689794695,1.0814397408626975,0.8168989926077119,0.4460607170760632],
  ["tree_3","pine",-42.09614001507285,-15.837469942314339,1.082210118789226,4.587015893040937,0.44630723801255234],
  ["tree_4","pine",-28.755532343259535,-51.04192612692458,0.9644234274048359,3.8138604931351585,0.40861549676954745],
  ["tree_5","pine",-32.99566469049631,-8.118589152514492,1.158542334008962,3.492860836130982,0.47073354688286784],
  ["tree_6","pine",-47.35148174586009,-17.740721209026304,1.038723965967074,5.499559546569828,0.4323916691094637],
  ["tree_7","pine",-13.112683847887592,-27.85381104742992,0.9634772510733456,1.9639253557283631,0.40831272034347055],
  ["tree_8","pine",-44.521623889545765,-12.532106401767948,1.1756497114896773,4.53851098182812,0.47620790767669674],
  ["tree_9","pine",-27.33638223962074,-22.679000357282128,1.397591973375529,1.6673886631219885,0.5472294314801693],
  ["tree_10","pine",-36.90714884873441,-22.66087358138791,1.3239342499524356,1.3742513634968336,0.5236589599847794],
  ["tree_11","pine",-26.99068643034575,-53.20188971253026,0.8571275835856795,2.053127909132763,0.37428082674741747],
  ["tree_12","pine",-46.31790960653959,-21.771006353436604,0.8867161504924298,5.438626784932871,0.38374916815757754],
  ["tree_13","pine",-9.557786415468453,-35.552937411123644,0.9779522014781833,3.6570266780915315,0.4129447044730187],
  ["tree_14","pine",-14.4762342343578,-48.685231052594716,1.0044526763260364,4.727523198534194,0.4214248564243317],
  ["tree_15","oak",-45.50106163084805,-9.882833428422632,1.013865282991901,5.599924556981082,0.4244368905574083],
  ["tree_16","birch",-31.90648018513216,-24.13269059248818,1.3978782374411822,3.5836400260886228,0.5473210359811783],
  ["tree_17","oak",-13.146784219538002,-19.451393484590625,1.3253110855352133,1.1517550146708257,0.5240995473712683],
  ["tree_18","oak",-10.826095287273784,-46.14577741429711,1.2135911840945481,2.8951201804848283,0.4883491789102554],
  ["tree_19","oak",-7.884513510824107,-40.42095219245928,1.12501913565211,5.298917122356071,0.4600061234086752],
  ["tree_20","birch",-33.75347936061352,-34.779900857636385,0.8060616083908827,5.160377552861203,0.35793971468508246],
  ["tree_21","pine",-28.15606038280869,-30.44323198090277,1.3017028057947755,5.386573179708417,0.5165448978543282],
  ["tree_22","oak",-30.68087961636043,-28.041869753706894,1.0669969776645303,2.7769137927600243,0.44143903285264974],
  ["tree_23","pine",-34.513762966536234,-11.722671296448475,0.8809471683111042,2.7313568136204105,0.38190309385955334],
  ["tree_24","pine",-43.71536138513143,-26.832424003495017,0.8820585859008134,1.9331301079998289,0.3822587474882603],
  ["tree_25","pine",-23.457899431092454,-38.921061735631746,1.1234505239408463,4.120070892461676,0.45950416766107083],
  ["tree_26","pine",-44.652680888341806,-19.81840154409215,1.0194501249585302,4.276929976489286,0.42622403998672964],
  ["tree_27","pine",-40.54793901893795,-7.81241007903434,0.9049016857519746,5.687197274205773,0.38956853944063186],
  ["tree_28","birch",-10.43279608467865,-24.011334198706773,0.8678618435747922,3.6201758243398428,0.3777157899439335],
  ["tree_29","birch",-44.833871719437525,-23.99282543754442,1.142440715059638,3.918726516265944,0.46558102881908414],
  ["tree_30","oak",-39.74735202356062,-35.81302451807177,0.822652333881706,3.4558612006847955,0.3632487468421459],
  ["tree_31","birch",-11.582455861554127,-39.816567019861544,1.0204685414209962,5.467317971715964,0.4265499332547188],
  ["tree_32","pine",-31.950736194077678,-19.58252068477452,0.8950562026817352,0.17442603107575252,0.38641798485815526],
  ["tree_33","pine",-14.352139340428586,-23.302954586779393,0.8850056196097285,4.242075328584726,0.38320179827511314],
  ["tree_34","pine",-28.641875293542572,-15.0147086718267,1.2389715751633048,3.3029081050029925,0.4964709040522576],
  ["tree_35","oak",-13.004253890089608,-42.73770023269503,1.3711716580204665,3.7462645946146615,0.5387749305665492],
  ["tree_36","pine",-48.68291593794933,-15.096771923583184,1.168315114825964,0.317591628417535,0.47386083674430857],
  ["tree_37","pine",-20.293256722870396,-32.13442865154155,1.3653792595956475,5.983862570477578,0.5369213630706072],
  ["tree_38","oak",-15.720640042295326,-41.40348869182531,1.2158460695762188,6.129235389358997,0.48907074226439007],
  ["tree_39","birch",-24.221618452112473,-27.362799243267748,0.8200086168013514,1.9832051560208612,0.36240275737643246],
  ["tree_40","birch",-23.914511907781947,-24.871249568828222,0.872131183417514,1.2330742799789194,0.3790819786936045],
  ["tree_41","pine",-31.782268420222586,-38.571006347505204,1.3138062762096525,2.9910916046398643,0.5204180083870888],
  ["tree_42","oak",-16.40872161004025,-18.56209029016422,0.987400700012222,2.6915039246961925,0.4159682240039111],
  ["tree_43","pine",-9.781259187448537,-18.955910368410475,1.0112748946528882,3.1654653027471675,0.4236079662889243],
  ["tree_44","pine",-37.16667227516135,-8.483959085013215,1.145009539136663,5.42092321303947,0.46640305252373215],
  ["tree_45","pine",-24.65526405100941,-56.0122967076089,1.2845402710605414,2.315870251988823,0.5110528867393732],
  ["tree_46","pine",-10.444258338246392,-42.96895670756508,1.2775720607955008,2.5660508640098008,0.5088230594545603],
  ["tree_47","pine",-41.84749430604164,-29.369487605682536,0.8660112318117172,3.522077007158919,0.3771235941797495],
  ["tree_48","birch",-16.673029485497192,-25.014634942815412,1.3436658005695792,4.557862106691573,0.5299730561822653],
  ["tree_49","oak",-34.77387878441252,-40.77067062812333,1.3756238415371627,1.1233453064924461,0.540199629291892],
  ["tree_50","pine",-41.47138345991495,-33.47712861446731,1.2498530113138258,5.587772832344403,0.4999529636204243],
  ["tree_51","pine",-37.95149272648252,-40.20111510740835,0.8029495299793781,4.909818994491529,0.356943849593401],
  ["tree_52","pine",-19.509110523878675,-20.200229493843995,1.345178951881826,1.9641384824116592,0.5304572646021843],
  ["tree_53","pine",-14.017666037074623,-17.0789370512948,0.8346722554415464,1.6797642522606648,0.3670951217412949],
  ["tree_54","pine",-7.762395446620488,-37.553898017066444,1.076311422046274,2.032992215451727,0.4444196550548076],
  ["tree_55","oak",-19.900065698812625,-29.36494482513956,1.259769204398617,3.8733551989856063,0.5031261454075575],
  ["tree_56","birch",-40.01460065064523,-12.715243067279395,0.9147952423896641,5.4794681251786255,0.3927344775646925],
  ["tree_57","birch",-35.938825468201244,-25.285045553765485,1.1682738848030567,4.331779838440484,0.47384764313697814],
  ["tree_58","pine",-34.414622888711456,-22.91367424326993,1.3840621578507126,2.2108073069183054,0.5428998905122281],
  ["tree_59","pine",-17.944524144531314,-49.79030595953168,1.2154406918212772,6.084254283532532,0.4889410213828087],
  ["tree_60","pine",-37.08805138449733,-13.06734267425265,0.8999119499698282,1.2355413406390412,0.387971823990345],
  ["tree_61","pine",-44.74900853743048,-15.089124916089514,0.8873732722830028,0.8148433132889885,0.38395944713056085],
  ["tree_62","pine",-28.449090370212055,-40.16971213469198,1.21740892669186,2.4553673554945408,0.4895708565413952],
  ["tree_63","birch",-15.259985144022895,-20.86616112697277,0.8682115782052279,5.8031105553963425,0.377827705025673],
  ["tree_64","pine",-37.99949644724184,-33.77597159578821,0.9942738715093583,0.40463722761042,0.4181676388829947],
  ["tree_65","pine",-39.506705279450394,-10.207180072826986,1.1329781448468565,5.973567369343984,0.46255300635099406],
  ["tree_66","pine",-48.414716638937065,-12.34915252283767,1.0998430703766644,4.112002801239006,0.45194978252053264],
  ["tree_67","pine",-13.453377818631324,-45.47257417975845,0.8231440312694759,6.036140619519588,0.36340609000623225],
  ["tree_68","pine",-16.95827648323441,-33.59397963071331,0.8837270554155112,0.24138069749207278,0.38279265773296356],
  ["tree_69","birch",-36.219482574589556,-35.618596848025405,0.8893740306142718,2.373200667093588,0.384599689796567],
  ["tree_70","oak",-26.318410073040653,-37.8210182243496,1.2773352267686278,2.8942652862693383,0.5087472725659609],
  ["tree_71","oak",-24.501549776410016,-32.4258751747218,1.045106422016397,3.038440623316547,0.434434055045247],
  ["tree_72","pine",-34.69297752847996,-14.765526070737305,1.1815645700786264,0.2641002219543178,0.47810066242516047],
  ["tree_73","pine",-11.088526771680868,-21.40170756492211,1.248074928857386,2.034237129478822,0.49938397723436356],
  ["tree_74","pine",-34.91710862890452,-6.2670171666348224,1.350828021578491,0.05152299605959433,0.5322649669051172],
  ["tree_75","pine",-39.487727760576725,-31.3179699415854,1.1558923495002091,4.906406384045463,0.469885551840067],
  ["tree_76","pine",-42.50639968484987,-10.017177630727325,1.2316182016395032,3.832473079898392,0.49411782452464104],
  ["tree_77","pine",-35.399678077611796,-20.454983861321644,1.018092255247757,3.5007326666528913,0.4257895216792822],
  ["tree_78","oak",-25.86363434567274,-29.401290204155337,0.9005123004317284,3.8647834148278184,0.38816393613815314],
  ["tree_79","pine",-14.68120175353253,-14.480847350404318,1.0348446905612945,3.3766718373070947,0.43115030097961426],
  ["tree_80","pine",-12.089512176160188,-15.2942466097618,1.2573730390053242,3.6479050152119448,0.5023593724817037],
  ["tree_81","pine",-17.884298285485713,-47.26255741362499,1.1141002027783542,1.8423224642855462,0.45651206488907337],
  ["tree_82","oak",-22.533539481273564,-33.984775190622415,1.1443071673624217,4.304833896833858,0.46617829355597495],
  ["tree_83","pine",-38.43531660543175,-24.81468736941148,1.2446154106408358,1.5025535536951913,0.49827693140506746],
  ["tree_84","pine",-32.57758362200047,-29.855690494292105,1.2638488030992447,1.5148659330694985,0.5044316169917583],
  ["tree_85","pine",-18.90637236389027,-23.24200832596789,0.8045814190525562,5.938030341838432,0.357466054096818],
  ["tree_86","pine",-19.833613461043296,-34.77471103789004,0.9732059224043041,5.071500729870497,0.41142589516937733],
  ["tree_87","pine",-12.670451427766267,-25.20709018743072,0.9613900471013039,3.924913190971493,0.40764481507241723],
  ["tree_88","birch",-21.708445078247514,-27.385957658648405,1.1611972945742308,0.7177760801062505,0.47158313426375387],
  ["tree_89","oak",-29.513909310297993,-20.836526257988925,1.3051723061595113,3.3542580422425634,0.5176551379710437],
  ["tree_90","oak",22.17028706986457,-42.4695945950225,0.9951512132072822,2.6846426150779634,0.41844838822633035],
  ["tree_91","oak",44.860414758790284,-22.647711230441928,1.1706604216713459,3.0132489955155606,0.47461133493483065],
  ["tree_92","pine",44.83005777467042,6.28908565454185,0.9166915078647435,0.2262360999387957,0.39334128251671796],
  ["tree_93","pine",13.232886292040348,15.426684707403183,1.007181910169311,2.51844619015834,0.42229821125417955],
  ["tree_94","birch",10.401154884602875,-58.27646189648658,1.095864933053963,6.215786661218307,0.4506767785772682],
  ["tree_95","oak",51.47369423229247,-11.430131723172963,1.0616756852949039,1.652309776922996,0.43973621929436923],
  ["tree_96","fruit",-28.36733573442325,40.25158664211631,1.2474116277415306,5.775222977309634,0.4991717208772898],
  ["tree_97","fruit",-9.475790991913527,24.46631370857358,1.2003897232469172,5.371935243351041,0.4841247114390135],
  ["tree_98","oak",-5.430561650544405,-47.469443005509675,0.9066450200742111,0.39900282203481174,0.3901264064237475],
  ["tree_99","oak",58.58802711823955,7.061705148778856,0.8362721828278155,2.2621278643740905,0.3676070985049009],
  ["tree_100","birch",38.48943126061931,-3.6163424206897616,0.9083526881411672,4.64416383544784,0.39067286020517356],
  ["tree_101","oak",17.926343098282814,-29.467507302761078,1.1359116859501228,1.8597723617952484,0.4634917395040393],
  ["tree_102","oak",47.081351086031646,27.63479929510504,1.105858051404357,4.464199945538038,0.4538745764493942],
  ["tree_103","pine",32.70778956869617,-9.253430272452533,1.2678992875851691,3.573359164478042,0.5057277720272542],
  ["tree_104","oak",20.050235824659467,18.296514527872205,1.129074351466261,1.4390812935464985,0.4613037924692035],
  ["tree_105","pine",29.48965823929757,33.231523944064975,1.1857954147970304,5.803612090527293,0.4794545327350498],
  ["tree_106","oak",22.063541341573,27.53665393218398,0.88163723628968,1.8525946507919173,0.38212391561269765],
  ["tree_107","oak",37.38184828404337,29.12183911446482,1.1512223429279402,2.4169127017267154,0.46839114973694085],
  ["tree_108","pine",26.886948623228818,-0.09643765445798635,0.8891153557458893,0.9385432100233501,0.3845169138386846],
  ["tree_109","pine",43.68013897025958,20.263648107647896,1.1685101023875177,0.1438441119132093,0.4739232327640057],
  ["tree_110","pine",27.197071860078722,-41.67965064570308,1.0714079496217892,4.287806276479409,0.4428505438789726],
  ["tree_111","birch",22.08831082517281,-24.559509796090424,0.9800819281488657,0.898628660565009,0.413626217007637],
  ["tree_112","oak",12.150076889432967,-52.8270649863407,1.2780570860020817,4.7473362134486505,0.5089782675206661],
  ["tree_113","oak",26.946964246220887,-35.896882213652134,1.102202754886821,0.1518784916516604,0.45270488156378275],
  ["tree_114","oak",9.620170411653817,19.781384820118546,1.0718591951997951,4.420247920656926,0.44299494246393445],
  ["tree_115","oak",6.307924071792513,-61.85869927145541,1.0394769524689764,4.81698399940421,0.4326326247900725],
  ["tree_116","birch",14.070622160099447,-40.41502514015883,0.8769315771758557,0.8996586426678979,0.3806181046962739],
  ["tree_117","pine",55.34036613861099,-1.3776491796597838,1.1965124152600766,4.902185073948096,0.4828839728832245],
  ["tree_118","pine",-9.043838990852237,33.660660933703184,0.951110056671314,1.0936889595065564,0.40435521813482045],
  ["tree_119","oak",51.67036589374766,20.500313622877,1.2020269265165553,5.756304080370209,0.48464861648529767],
  ["tree_120","pine",36.755837969481945,-26.74735762178898,0.814624954899773,1.0072644772942583,0.36067998556792735],
  ["tree_121","pine",38.34316129330546,23.344405129551888,1.0904223965015263,5.250731373054771,0.4489351668804884],
  ["tree_122","oak",2.7749731088988483,-42.00682283192873,1.2236685698851943,1.2256771546703875,0.49157394236326224],
  ["tree_123","birch",16.237903501372784,-22.728204337880015,1.1996200751280413,5.146740160306207,0.48387842404097325],
  ["tree_124","birch",-50.01897052442655,-6.766328580677509,1.0741530888015405,6.15769208061441,0.443728988416493],
  ["tree_125","birch",30.15678298054263,-25.406925255432725,1.2474582283291966,5.132192469902223,0.49918663306534294],
  ["tree_126","oak",21.074095031712204,2.6264274194836617,1.1575411944184453,3.5309238433222983,0.4704131822139025],
  ["tree_127","oak",56.38714913558215,14.426481905393302,0.8896122800186277,0.5935822290824244,0.38467592960596086],
  ["tree_128","birch",15.537901569157839,21.27010312769562,1.1447823763126508,5.177178409210021,0.4663303604200483],
  ["tree_129","oak",41.11277832090855,-10.50253156479448,1.046257920516655,5.761386730300123,0.4348025345653296],
  ["tree_130","birch",0.3537809061817825,21.7989334911108,0.8311064500128851,2.1738730917057056,0.3659540640041232],
  ["tree_131","oak",9.61262734560296,26.597059255465865,0.9193377157906071,0.42761305970890684,0.3941880690529943],
  ["tree_132","birch",-12.133210823871195,42.04908163752407,0.9248570288298652,4.650025559475031,0.3959542492255569],
  ["tree_133","oak",6.8278900710865855,-49.45550549868494,1.155826603830792,1.5718834299971085,0.46986451322585343],
  ["tree_134","oak",33.28518144786358,38.14566390682012,1.0885675864527002,3.8063635222047987,0.4483416276648641],
  ["tree_135","oak",22.07173077110201,-50.50589490123093,1.0059886183124036,2.4682726365484404,0.42191635785996917],
  ["tree_136","oak",17.425731502473354,-52.41879886481911,1.2745558598078788,3.5074108789072374,0.5078578751385212],
  ["tree_137","pine",-14.48701417306438,25.662387904711068,0.8370831571053714,3.1616622833532877,0.3678666102737188],
  ["tree_138","pine",47.0737935048528,-4.231677924282849,0.9068140199640766,4.792764054957735,0.39018048638850455],
  ["tree_139","fruit",-10.140395242255181,18.431109204888344,1.1494175607338548,5.738768375400568,0.46781361943483357],
  ["tree_140","oak",-34.31512755155563,44.00012971647084,0.851344070583582,4.641235086619409,0.37243010258674625],
  ["tree_141","birch",32.68179084407166,26.79676786158234,1.269532177085057,2.6100094559301716,0.5062502966672182],
  ["tree_142","pine",7.7496961685828865,-42.80951920803636,1.2803323466330767,4.418562368389765,0.5097063509225845],
  ["tree_143","oak",23.055331830400974,-29.75276119913906,1.0286360888974742,4.449878881625385,0.42916354844719173],
  ["tree_144","birch",37.930516542866826,-15.622646233998239,1.2957391200587154,2.3398245553817096,0.514636518418789],
  ["tree_145","birch",-42.57441773824394,-3.1435929341241717,1.0176226049195976,2.3703472921933564,0.42563923357427125],
  ["tree_146","pine",51.04975614417344,2.680306197144091,1.2243573968997226,3.0861431795537735,0.49179436700791124],
  ["tree_147","birch",43.91788466600701,13.42714218236506,1.2885574764339254,0.6489516844253443,0.5123383924588562],
  ["tree_148","pine",-8.546775789931417,45.82114474847913,0.9419954674784095,5.348706537085045,0.401438549593091],
  ["tree_149","oak",48.890269682276994,15.293758633546531,1.2443282895954326,1.7765820505962975,0.4981850526705385],
  ["tree_150","oak",4.691729675512761,-55.67846047040075,0.8752644638996572,4.047220057611988,0.38008462844789026],
  ["tree_151","oak",-2.161586554720998,35.33631027583033,1.158771019265987,2.7667786451047287,0.4708067261651159],
  ["tree_152","birch",39.93846512539312,1.5443215118721128,0.8457756432006136,1.4290945340607373,0.37064820582419633],
  ["tree_153","oak",-1.8599672513082623,27.478386107832193,1.1184084235690535,3.174179797489424,0.45789069554209716],
  ["tree_154","oak",42.545419237576425,32.58653667010367,1.0808640130097047,2.4376382322739674,0.44587648416310555],
  ["tree_155","oak",53.452612019144,-6.330871879123151,1.0809679626952857,2.4849621311843104,0.4459097480624914],
  ["tree_156","oak",-37.76121623907238,37.72944104298949,0.8786945937434212,4.92355890103093,0.38118226999789484],
  ["tree_157","birch",-27.67441775277257,45.648478500545025,1.0181658601621166,0.5592118363204635,0.4258130752518773],
  ["tree_158","oak",-45.71167497849092,39.632636529393494,0.9637596598593519,0.7525055446478495,0.4084030911549926],
  ["tree_159","birch",-23.084034546278417,39.77533490117639,1.289927915041335,4.4906314446875,0.5127769328132272],
  ["tree_160","oak",34.05095960572362,-19.546310480684042,0.8990089178085328,3.500465366650202,0.38768285369873046],
  ["tree_161","pine",47.305157117545605,-17.925300606526434,0.9108188517391682,2.88220218667282,0.3914620325565339],
  ["tree_162","oak",-46.47668221546337,34.0049455864355,1.2521576405968518,4.654525596428204,0.5006904449909926],
  ["tree_163","pine",-17.640479556284845,40.35320765618235,0.8269752313615755,0.8633951549137889,0.3646320740357042],
  ["tree_164","oak",21.9781481618993,-37.264555962756276,0.9205377023434267,0.7727751377577627,0.3945720647498966],
  ["tree_165","pine",1.853598119225353,-50.38472232315689,0.9676058929879219,3.5191704990740478,0.409633885756135],
  ["tree_166","oak",-18.639980731066316,45.71158416941762,1.151193883921951,0.4543527181630119,0.4683820428550244],
  ["tree_167","birch",-47.40201489254832,-0.8604300860315561,0.8127664076862857,3.5820705417418712,0.3600852504596115],
  ["tree_168","oak",32.42356390506029,-14.783428782597184,1.2941932243527845,1.9016342644143793,0.5141418317928911],
  ["tree_169","oak",-4.676664281170815,23.015594373457134,0.8929689235053957,5.658015531491913,0.3857500555217266],
  ["tree_170","pine",2.1926859389059246,-65.75634067133069,1.1372039592359215,2.6623741843312962,0.46390526695549494],
  ["tree_171","pine",32.44090698333457,-3.6884848419576883,0.8644864812493325,5.3981252893344385,0.37663567399978637],
  ["tree_172","birch",50.62930407281965,9.275847984477878,0.9892498719971627,0.6273168669054974,0.41655995903909204],
  ["tree_173","birch",-41.14710282254964,42.91019179113209,1.2599951616255567,3.3108433120619316,0.5031984517201782],
  ["tree_174","pine",16.76522591523826,-35.52552895061672,1.084443132346496,0.09708158879784978,0.44702180235087874],
  ["tree_175","birch",-2.426634751725942,-43.116793691180646,0.9368847524281592,3.612442665285585,0.39980312077701097],
];
const FROZEN_ROCKS: readonly (readonly [string, number, number, number, number, number])[] = [
  ["rock_1",38.20461264485493,39.30633056163788,1.2262706378242,2.992524652857789,0.6744488508033101],
  ["rock_2",41.363598687108606,-22.198636412620544,1.0136370057007298,1.6632859561820623,0.5575003531354015],
  ["rock_3",55.01754107279703,11.450868159532547,1.5043999183457346,5.441300782669895,0.8274199550901541],
  ["rock_4",-17.08869758853689,29.205145120620728,1.4987586417933927,3.7687312405206423,0.824317252986366],
  ["rock_5",21.487678876612335,22.866617262363434,1.3526148991659284,3.5915464604747793,0.7439381945412606],
  ["rock_6",39.59980164235458,26.952338814735413,0.6117782493121922,5.783518152916995,0.3364780371217057],
  ["rock_7",54.39330755965784,-15.5533147752285,1.5443680288735777,0.37369956480686906,0.8494024158804678],
  ["rock_8",61.38889966113493,10.375243455171585,0.9748208111384884,0.9853908486383975,0.5361514461261686],
  ["rock_9",15.616717271506786,28.314204424619675,0.739572016405873,0.9425702987277589,0.4067646090232302],
  ["rock_10",9.462249517906457,-64.76214450597763,0.669616408762522,2.856135640233675,0.36828902481938713],
  ["rock_11",50.6884575500153,-17.84807825088501,1.3423707611393185,5.032378515861821,0.7383039186266253],
  ["rock_12",0.8926352425478399,-56.547016620635986,0.7664262578589842,3.629486313370511,0.4215344418224414],
  ["rock_13",-1.3161888592876494,-66.12897819280624,1.5176479174988344,0.14270371167953355,0.834706354624359],
  ["rock_14",-40.68029070040211,34.696226716041565,1.2169906045077368,3.2285225096300825,0.6693448324792552],
  ["rock_15",33.12423738557845,-37.74263119697571,1.1114524896256626,4.0478362957607805,0.6112988692941145],
  ["rock_16",27.871469667181373,-46.79876488447189,0.7071530633373186,5.55312855352256,0.3889341848355253],
  ["rock_17",38.86910556210205,-12.67369019985199,1.0544305205112323,1.5019721564033746,0.5799367862811778],
  ["rock_18",4.067279375623912,-47.586797803640366,1.2297965731704608,2.0601463215235247,0.6763881152437534],
  ["rock_19",-35.1558040692471,0.023975014686584473,1.0747536833863705,5.333491944753347,0.5911145258625038],
  ["rock_20",45.06851452821866,3.0276699662208557,1.5646458009723574,0.04282319047777165,0.8605551905347967],
  ["rock_21",-33.48081314610317,-2.3010859191417694,0.6394113169284538,1.3467749619429927,0.3516762243106496],
  ["rock_22",37.849885942880064,-8.760479748249054,0.9374390287790448,5.803835969658473,0.5155914658284747],
  ["rock_23",45.48257260303944,-26.337379813194275,1.1098706342978404,2.639539990498326,0.6104288488638122],
  ["rock_24",-15.178596179932356,-52.63944172859192,0.9045380720170215,0.3106671748662505,0.4974959396093619],
  ["rock_25",36.594203271437436,-22.840037673711777,0.7917143824277446,5.002344384911142,0.43544291033525956],
  ["rock_26",-7.6301698964089155,30.160592913627625,1.4764508791500703,3.5537920119647417,0.8120479835325387],
  ["rock_27",-22.623500485904515,-64.46564421057701,0.5010645302245393,2.1370808131939105,0.27558549162349666],
  ["rock_28",18.698336260393262,-47.04026880860329,1.437164106895216,3.5709202094000587,0.7904402587923688],
  ["rock_29",-51.59930311143398,-3.41650727391243,1.4605525236576797,3.351103285737149,0.8033038880117239],
  ["rock_30",2.008766292128712,-61.96739253401756,1.2216693150810898,5.222453750286851,0.6719181232945994],
  ["rock_31",50.789207242429256,-1.063610017299652,1.5099967343267053,3.270843206765561,0.830498203879688],
  ["rock_32",56.53165637655184,18.447313129901886,0.6312749309465289,1.9705279629134547,0.3472012120205909],
  ["rock_33",51.874306382611394,25.481966942548752,1.254574412945658,1.3606698163765953,0.690015927120112],
  ["rock_34",24.111853333190084,18.488393664360046,0.56160826489795,6.049959715277538,0.3088845456938725],
  ["rock_35",42.28248416772112,-17.99509608745575,0.7448692154604941,3.3823971091133607,0.4096780685032718],
  ["rock_36",29.35401546722278,42.023927330970764,0.8649418096523732,0.9947223422468477,0.4757179953088053],
  ["rock_37",-1.348968910984695,-54.62171146273613,1.107347857928835,3.5865582155743567,0.6090413218608592],
  ["rock_38",54.734553567133844,7.328137993812561,1.4456940528238191,0.7786068310026228,0.7951317290531006],
  ["rock_39",41.89881356386468,-4.802765995264053,1.0864029193529858,1.8621200015267234,0.5975216056441423],
  ["rock_40",29.887764713726938,-6.13283371925354,0.7601341533474624,4.635498406977962,0.4180737843411043],
];
const FROZEN_BUSHES: readonly (readonly [string, string, number, number, number])[] = [
  ["bush_1","shrub",12.13090201979503,16.79383271932602,0.6913951807189732],
  ["bush_2","shrub",-14.488031478598714,22.83148854970932,0.6211012907093391],
  ["bush_3","shrub",26.689518180675805,35.791936218738556,0.6461134657263755],
  ["bush_4","fern",-27.526798338629305,-36.3296000957489,1.2683044462697581],
  ["bush_5","shrub",-20.583978049922734,18.862984865903854,0.7782691741827875],
  ["bush_6","shrub",19.275523596908897,-49.917832404375076,0.7493629899574443],
  ["bush_7","shrub",-11.251094612758607,-7.433991879224777,0.6730977752944454],
  ["bush_8","flowers",-6.548350272234529,-32.041527569293976,1.1720350883435458],
  ["bush_9","shrub",32.53694717772305,-11.964527755975723,0.9565813766093925],
  ["bush_10","flowers",4.209535104222596,-43.367578238248825,1.010372935142368],
  ["bush_11","shrub",2.290727337356657,7.834444940090179,0.742860004492104],
  ["bush_12","shrub",-2.839045461267233,-21.45604482293129,1.2395479310071096],
  ["bush_13","shrub",29.29399409610778,-19.108327835798264,1.2862398077966644],
  ["bush_14","flowers",-36.352548801805824,-3.442504346370697,0.8384384260280058],
  ["bush_15","shrub",-35.18058134382591,49.8141995370388,0.6980479705845937],
  ["bush_16","shrub",32.94454696262255,-23.71899139881134,0.7089398409938439],
  ["bush_17","shrub",16.819625137839466,2.8661997318267822,1.0211053285282103],
  ["bush_18","flowers",-3.9532920117489994,-42.903443574905396,1.2642424114979804],
  ["bush_19","flowers",-3.7990480326116085,-67.17488703131676,0.7521295176120475],
  ["bush_20","shrub",-22.298999932594597,28.462476313114166,1.1900133443064989],
  ["bush_21","flowers",20.978814628906548,-37.89182424545288,0.6435196974314749],
  ["bush_22","shrub",33.884156682062894,-23.627946376800537,0.7288497635396197],
  ["bush_23","shrub",38.96195002179593,-15.575858741998672,1.0397155770100652],
  ["bush_24","flowers",9.479705858044326,-64.07583284378052,1.203868258721195],
  ["bush_25","shrub",20.462043241597712,20.98546925187111,0.7532119639683514],
  ["bush_26","flowers",-2.480711347423494,-7.852752149105072,0.8639020932372659],
  ["bush_27","flowers",21.617130912840366,-49.59927278757095,0.9396651411894709],
  ["bush_28","fern",-19.483375393785536,-28.31822755932808,0.7529767421307042],
  ["bush_29","flowers",22.470947943162173,-48.30527323484421,0.8082454996649175],
  ["bush_30","shrub",-27.523456188850105,-4.206624656915665,0.71707744973246],
  ["bush_31","reeds",-18.333582285791636,-48.255425840616226,0.6745321481488644],
  ["bush_32","shrub",43.6187894991599,7.899399101734161,1.084238422825001],
  ["bush_33","shrub",-3.1728826123289764,43.21489116549492,1.111217344389297],
  ["bush_34","flowers",47.44295385107398,-23.367657631635666,0.6252398146316409],
  ["bush_35","flowers",-52.83287133835256,-10.551949560642242,0.6318123853532597],
  ["bush_36","fern",-16.840764107182622,-19.391462177038193,0.7209879365283995],
  ["bush_37","shrub",-16.462554258760065,-2.1118515133857727,1.1957797983428464],
  ["bush_38","shrub",-52.099344563670456,22.907193660736084,1.241460311342962],
  ["bush_39","shrub",40.70623102877289,-5.08674293756485,0.9621957394527271],
  ["bush_40","shrub",56.837768564000726,5.536210834980011,0.7007218295941129],
  ["bush_41","shrub",5.657516215462238,-37.103930085897446,0.8870896060019731],
  ["bush_42","shrub",-0.22390332259237766,-56.1876554787159,0.8096438902895897],
  ["bush_43","fern",-44.712776090949774,-29.751161485910416,1.0908451510360464],
  ["bush_44","shrub",-44.608520784880966,-10.881028145551682,1.103665224346332],
  ["bush_45","fern",-36.75430170213804,-26.826220750808716,0.8446642103604972],
  ["bush_46","flowers",57.46592975733802,11.476972818374634,0.7588243679376319],
  ["bush_47","flowers",-51.218328576069325,-6.475710839033127,0.9693959540221839],
  ["bush_48","shrub",-30.825528979301453,43.85761618614197,1.0787041291827335],
  ["bush_49","flowers",55.158133764751256,-4.376963883638382,0.8407590902177616],
  ["bush_50","shrub",58.308946730569005,-5.0462996661663055,1.1843993589282036],
  ["bush_51","shrub",-5.396550037898123,-14.770032733678818,1.2248958867043256],
  ["bush_52","shrub",21.152425938285887,-22.33942312002182,0.8302708252798765],
  ["bush_53","shrub",-5.296481542754918,-43.71794602274895,1.2737319151870907],
  ["bush_54","flowers",-23.492440359666944,-57.510672360658646,0.6970000394620001],
  ["bush_55","shrub",36.067852466832846,-29.98856547474861,0.9145052813459187],
  ["bush_56","shrub",42.03890627110377,-18.484003335237503,0.6161136802053079],
  ["bush_57","shrub",46.50674334121868,27.717839419841766,0.9605053013889119],
  ["bush_58","shrub",35.26863970514387,-28.849778592586517,1.139646980795078],
  ["bush_59","shrub",-16.152103091124445,19.462052017450333,1.2243264484219254],
  ["bush_60","flowers",-43.56310505280271,40.94040048122406,0.88883439283818],
  ["bush_61","fern",-30.11427876353264,-24.380574762821198,0.9277058016043156],
  ["bush_62","shrub",15.933186884503812,-25.540764153003693,0.6688054989092052],
  ["bush_63","flowers",-13.022008174099028,12.608604550361633,1.0530657484661787],
  ["bush_64","shrub",-9.571809799876064,12.338872581720352,0.9367179091554134],
  ["bush_65","shrub",3.3064073123969138,-37.879079669713974,0.652602345473133],
  ["bush_66","flowers",20.20049928035587,6.058671712875366,0.7150623778812587],
  ["bush_67","fern",-15.46274840971455,-25.9938385784626,0.7540981272002681],
  ["bush_68","fern",-34.6946945078671,-19.282848238945007,0.9102068318752572],
  ["bush_69","flowers",54.729434818495065,14.339635014533997,0.7932089604437351],
  ["bush_70","flowers",40.53362018754706,-11.353549987077713,0.684455348085612],
  ["bush_71","fern",-45.96797514753416,-27.828456789255142,0.6450232578674331],
  ["bush_72","flowers",-10.549615500029176,45.95794457197189,1.0070175064494833],
  ["bush_73","flowers",13.686641234438866,27.18550080060959,1.2499082149239258],
  ["bush_74","shrub",-53.69810270611197,-9.68409177660942,1.294377237581648],
  ["bush_75","flowers",-45.43017576960847,7.696627259254456,0.614950056374073],
  ["bush_76","flowers",34.491863005794585,-0.9486648142337799,1.0154868328012525],
  ["bush_77","flowers",-49.02069957880303,-9.525372445583344,1.0064341083168982],
  ["bush_78","shrub",-34.231018252670765,-5.684453010559082,0.6214279078179971],
  ["bush_79","shrub",-20.18443707516417,20.341474920511246,1.0293394988868385],
  ["bush_80","flowers",50.28364483593032,27.96622261404991,1.2587526745395734],
  ["bush_81","shrub",-11.796653244178742,23.997841387987137,0.9405216431012376],
  ["bush_82","shrub",-10.323838033247739,-20.258468359708786,0.690494681475684],
  ["bush_83","flowers",15.333322954364121,21.8660589158535,1.1991960041224956],
  ["bush_84","shrub",61.71886880276725,0.7757523357868195,0.6497425627661869],
  ["bush_85","shrub",57.252945392392576,9.171734392642975,0.8143401804147288],
  ["bush_86","shrub",37.284266403876245,-27.472220450639725,0.6080092220567167],
  ["bush_87","shrub",32.78676433674991,0.21323519945144653,1.100274812662974],
  ["bush_88","flowers",-4.220809357240796,11.379780620336533,1.1815370940137653],
  ["bush_89","flowers",5.315045783761889,-8.1185804605484,1.0843851178651676],
  ["bush_90","fern",-33.478752069640905,-28.63224485516548,1.0918031729524955],
  ["bush_91","shrub",52.885129790753126,-14.587367951869965,1.044166097952984],
  ["bush_92","shrub",-5.9374515623785555,-6.443030297756195,0.9082085009897127],
  ["bush_93","shrub",32.95241435104981,-30.01224234700203,0.8057997538940981],
  ["bush_94","shrub",-27.25617720372975,45.60019585490227,0.6214439539937302],
  ["bush_95","flowers",24.875164035707712,-37.71244043111801,1.1034495333908125],
  ["bush_96","flowers",34.734817762393504,34.2769296169281,0.6809183618053793],
  ["bush_97","shrub",-0.6155696334317327,-50.71831929683685,0.7292850227793678],
  ["bush_98","flowers",13.403526231646538,-30.448215007781982,1.1797679688315839],
  ["bush_99","fern",-34.44447561260313,-20.26297751069069,0.8617999832611531],
  ["bush_100","shrub",3.0481100981123745,-53.9612792134285,0.7058147971751167],
  ["bush_101","shrub",-12.5599130182527,21.47101381421089,0.8303722342941909],
  ["bush_102","flowers",-23.714166902936995,39.26373514533043,0.6460464733419939],
  ["bush_103","flowers",11.506906192284077,17.499970197677612,1.2885402774438262],
  ["bush_104","flowers",14.365606219973415,39.09807708859444,1.2577118098037317],
  ["bush_105","flowers",0.3968329965136945,-15.785944104194641,1.145831536850892],
  ["bush_106","shrub",9.28287695767358,5.312665104866028,0.9694386924849823],
  ["bush_107","shrub",-5.327643912285566,33.74315044283867,1.0606995962094514],
  ["bush_108","shrub",30.59782826155424,-39.21552389860153,0.7996043897233903],
  ["bush_109","flowers",14.662712521851063,21.544891744852066,0.7359360749367624],
  ["bush_110","flowers",8.736808865796775,-13.270557194948196,0.8601236427668482],
  ["bush_111","flowers",18.674115414265543,-38.12563845515251,0.7868282747920602],
  ["bush_112","flowers",-25.241418283432722,-56.74750471115112,0.6474849974969402],
  ["bush_113","shrub",7.753546253312379,0.5968472063541412,1.1105130510171874],
  ["bush_114","shrub",48.359265773091465,13.574603408575058,1.0245260956697164],
  ["bush_115","flowers",0.3828972023911774,-45.22081756591797,0.8730587685946375],
  ["bush_116","shrub",-29.965232096612453,36.43194752931595,1.0521614010678604],
  ["bush_117","shrub",-37.41195110976696,0.41672027111053467,1.1724781048484147],
  ["bush_118","fern",-10.109118082094938,-35.33131232857704,1.1535840277560054],
  ["bush_119","shrub",-28.025180655997247,22.781841963529587,1.2603008128469808],
  ["bush_120","shrub",8.997898548841476,-44.15115740895271,0.7759732614969834],
  ["bush_121","shrub",23.260248991195112,-35.86185950040817,1.204308903031051],
  ["bush_122","fern",-40.246966037433594,-35.746451050043106,0.6506808487698436],
  ["bush_123","shrub",-14.917203683871776,49.95877322554588,0.6943349330453201],
  ["bush_124","shrub",-18.757693535648286,28.181812644004822,0.7963408780051395],
  ["bush_125","shrub",10.591674328781664,-27.84652090072632,0.7114783334778622],
  ["bush_126","flowers",-7.573536381591111,-34.609127432107925,0.7067682808730751],
  ["bush_127","shrub",31.296212268527597,40.23244699835777,0.8341611731098965],
  ["bush_128","shrub",42.464126182720065,-19.36091110110283,1.1620210715569557],
  ["bush_129","shrub",-10.38361948914826,30.17733284831047,1.1930857385974378],
  ["bush_130","fern",-28.037411022000015,-12.805747956037521,1.107113111927174],
  ["bush_131","shrub",-44.683673976454884,-8.42216831445694,0.6943946271203458],
  ["bush_132","shrub",56.474816536996514,-11.322436958551407,1.2909263216424733],
  ["bush_133","shrub",42.72927168849856,-14.790209352970123,1.2122865461278707],
  ["bush_134","shrub",27.657366548664868,36.23187652230263,0.6998985281446948],
  ["bush_135","reeds",-18.922326154541224,-48.10755902528763,0.6481744199525564],
  ["bush_136","fern",-27.726020934525877,-54.94265481829643,0.7356317403260618],
  ["bush_137","shrub",32.71523360675201,-1.9484426975250244,1.1919980510836465],
  ["bush_138","shrub",28.450722099281847,-37.13218638300896,1.160025896807201],
  ["bush_139","flowers",52.85911207413301,10.438566148281097,0.656076257280074],
  ["bush_140","fern",-14.285152830649167,-15.912107199430466,0.6536464538658038],
];
