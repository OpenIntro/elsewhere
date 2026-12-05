/**
 * Cycle 06, Brief M2 — Cove Meadow stage 2: the entrance (gateposts, five lanterns; wildflower drifts are
 * render-only, client side). Nothing moves:
 *  - every MEADOW_DECOR collider (+ the 0.05 m placement margin) lies on ground `buildableAt` already
 *    refused at the cycle 05 commit, inside the Meadow Trail's band or the signpost's margin;
 *  - the buildable-cell count (the meadow.test AC4 sampler) equals cycle 05's measured numbers exactly;
 *  - no placement verdict changes: every ground piece footprint on the build grid that touches a post's
 *    collider is refused the same way with and without the posts' colliders;
 *  - the collision checks below run against the real COLLIDERS, which (Brief MF, cycle 07:
 *    MEADOW_DECOR_SOLID on) carry the posts' colliders;
 *  - the existing collider list is an unchanged prefix (the posts are appended after the 424), DECOR, PATHS and
 *    INTERACTABLES are untouched (TREES / ROCKS / BUSHES and the clearable hashes: meadow.test, margins.test);
 *  - the trail head still floods to the meadow's north tip, nothing walkable is cut off, and the walking
 *    line keeps ≥ 0.9 m free beside every post.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  BUSHES,
  COLLIDERS,
  CONFIG,
  DECOR,
  INTERACTABLES,
  MEADOW_DECOR,
  MEADOW_DECOR_SOLID,
  PATHS,
  PIECES,
  PIECE_KINDS,
  PieceIndex,
  ROCKS,
  TREES,
  WORLD_BOUNDS,
  buildableAt,
  clearableNature,
  collidesAt,
  createCollisionWorld,
  distanceToPolyline,
  footprintOf,
  inlandDistance,
  isOnIsland,
  isOnLand,
  isWalkable,
  meadowDecorColliders,
  resolveMovement,
  staticObstacleAt,
  validatePlacement,
  type Collider,
  type PieceKind,
  type Vec2,
} from '../src/index.js';

const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);
const R = CONFIG.movement.playerRadius;
const TRAIL = PATHS.find((p) => p.id === 'trail_cove_meadow')!;
const SIGN = INTERACTABLES.find((i) => i.id === 'sign_cove_meadow')!;
const NEW_IDS = new Set(MEADOW_DECOR.map((d) => `col_${d.id}`));
/** The posts' colliders (in COLLIDERS since MEADOW_DECOR_SOLID is on, cycle 07). */
const NEW_COLLIDERS = meadowDecorColliders();
const OLD_COLLIDERS = COLLIDERS.filter((c) => !NEW_IDS.has(c.id));
/** The island's collision as it was at the cycle 05 commit (c7fe967), the real one (WITH the posts since cycle 07), and the posts alone. */
const OLD_WORLD = createCollisionWorld(OLD_COLLIDERS);
const SOLID_WORLD = createCollisionWorld(COLLIDERS);
const NEW_ONLY = createCollisionWorld(NEW_COLLIDERS);
const ALL_CLEARED = new Set(clearableNature().keys());

/** Points inside a collider grown by `m` (0.05 m grid). */
function pointsIn(c: Collider, m: number): Vec2[] {
  const out: Vec2[] = [];
  const ext = (c.shape === 'circle' ? c.radius : Math.hypot(c.halfWidth, c.halfDepth)) + m;
  for (let x = -ext; x <= ext + 1e-9; x += 0.05)
    for (let z = -ext; z <= ext + 1e-9; z += 0.05) {
      if (c.shape === 'circle') {
        if (Math.hypot(x, z) <= c.radius + m) out.push({ x: c.x + x, z: c.z + z });
        continue;
      }
      // local → world (rotateOffset: local x → (cos, −sin), local z → (sin, cos))
      const cs = Math.cos(c.yaw);
      const sn = Math.sin(c.yaw);
      if (Math.abs(x) <= c.halfWidth + m && Math.abs(z) <= c.halfDepth + m) out.push({ x: c.x + x * cs + z * sn, z: c.z - x * sn + z * cs });
    }
  return out;
}

describe('M2: the entrance data', () => {
  it('two fieldstone gateposts and five lantern posts, unique ids; the cycle 05 colliders are an unchanged prefix (the posts only ever appended)', () => {
    expect(MEADOW_DECOR.filter((d) => d.kind === 'gatepost').length).toBe(2);
    expect(MEADOW_DECOR.filter((d) => d.kind === 'lantern').length).toBe(5);
    expect(new Set(MEADOW_DECOR.map((d) => d.id)).size).toBe(MEADOW_DECOR.length);
    for (const d of MEADOW_DECOR) expect(d.id.startsWith('meadow_')).toBe(true);
    // Cycle 05 (c7fe967): 424 colliders, sha256 of JSON.stringify(COLLIDERS) c42ce26c44425ec4.
    expect(OLD_COLLIDERS.length).toBe(424);
    expect(sha(JSON.stringify(COLLIDERS.slice(0, 424)))).toBe('c42ce26c44425ec4');
    // Brief MF (cycle 07): the posts are solid — appended after the 424, OLD_COLLIDERS.length stays 424.
    expect(MEADOW_DECOR_SOLID).toBe(true);
    expect(COLLIDERS.slice(424).map((c) => c.id)).toEqual(MEADOW_DECOR.map((d) => `col_${d.id}`));
    expect(COLLIDERS.slice(424)).toEqual(NEW_COLLIDERS);
    expect(NEW_COLLIDERS.map((c) => c.id)).toEqual(MEADOW_DECOR.map((d) => `col_${d.id}`));
    for (const c of NEW_COLLIDERS) expect(c.source).toBe('prop');
  });

  it('DECOR, PATHS, INTERACTABLES and the nature lists are untouched (no natureNeutral entry added)', () => {
    expect(sha(JSON.stringify(DECOR))).toBe('3f781eaf67f78c66');
    expect(PATHS.length).toBe(17);
    expect(INTERACTABLES.length).toBe(147); // 140 + the Seed House garden's 7 stations (cycle 10 SD, R7; natureNeutral, no collider)
    expect(PATHS[PATHS.length - 1]).toBe(TRAIL);
    expect(INTERACTABLES[INTERACTABLES.length - 1]).toBe(SIGN);
    // Whole frozen lists and the clearable hashes: meadow.test.ts / margins.test.ts (unchanged).
    expect(TREES.length).toBe(175);
    expect(ROCKS.every((r) => !r.id.startsWith('meadow_')) && BUSHES.every((b) => !b.id.startsWith('meadow_'))).toBe(true);
    expect(TRAIL.width).toBe(1.4);
    expect(TRAIL.points).toEqual([
      { x: -42.07, z: 20.9 },
      { x: -46, z: 20.75 },
      { x: -51.5, z: 20.3 },
      { x: -55.6, z: 20.6 },
      { x: -58.4, z: 24.8 },
    ]);
  });
});

describe('M2 AC1: nothing moves', () => {
  it('every collider (+ the 0.05 m placement margin) lies where buildableAt already refuses, inside the trail band or the sign margin', () => {
    let n = 0;
    for (const c of NEW_COLLIDERS) {
      for (const p of pointsIn(c, 0.05)) {
        n++;
        const b = buildableAt(p);
        expect(b.code, `${c.id} at (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`).toBe('protected');
        // MF rework (cycle 07, gateposts 1.9 m apart): the north gatepost's outer edge reaches ground that
        // buildableAt reports under House 3's mailbox margin first. It is still protected ground inside the
        // trail band (checked just below); that label is accepted for the north gatepost only.
        const labels = c.id === 'col_meadow_gatepost_n' ? [TRAIL.name, SIGN.name, 'The Post House mailbox'] : [TRAIL.name, SIGN.name];
        expect(labels).toContain(b.label);
        const inBand = distanceToPolyline(p, TRAIL.points) < TRAIL.width / 2 + 0.5;
        const inSign = Math.hypot(p.x - SIGN.position.x, p.z - SIGN.position.z) < 1.6;
        expect(inBand || inSign).toBe(true);
      }
    }
    console.log(`[meadow2] ${NEW_COLLIDERS.length} colliders, ${n} points (0.05 m grid) all already protected`);
  });

  it('buildable cells (meadow.test AC4 sampler, build margins) equal cycle 05: 31,402 on the island, 2,801 on the new land, 28,601 on the old', () => {
    let oldOk = 0;
    let newOk = 0;
    for (let x = Math.ceil(WORLD_BOUNDS.minX / 0.5) * 0.5; x <= WORLD_BOUNDS.maxX; x += 0.5)
      for (let z = Math.ceil(WORLD_BOUNDS.minZ / 0.5) * 0.5; z <= WORLD_BOUNDS.maxZ; z += 0.5) {
        const onOld = isOnIsland(x, z, 0);
        if (!onOld && !isOnLand(x, z, 0)) continue;
        if (buildableAt({ x, z }).code !== 'ok') continue;
        if (onOld) oldOk++;
        else newOk++;
      }
    console.log(`[meadow2] buildable: ${oldOk + newOk} points (cycle 05: 31402); new land ${newOk} (2801, ≈ ${newOk * 0.25} m², 100 % of cycle 05); old land ${oldOk} (28601)`);
    expect(newOk).toBe(2801);
    // Cycle 10 SD (R7): the garden stations' build margin (protected.ts, by design) takes 85 points of old land.
    expect(oldOk).toBe(28516);
  });

  it('MF rework: buildableAt around the moved gate (0.1 m grid, 6 x 6 m) equals the pre-MF base (e0c34b6)', () => {
    // Measured on e0c34b6 (posts not solid, at their cycle 06 spots): 3,721 points, 141 'ok', sha 5f3886c93e547ae1.
    // Verdicts for whole pieces touching the posts, with and without their colliders: the test below.
    const out: string[] = [];
    for (let i = -30; i <= 30; i++)
      for (let j = -30; j <= 30; j++) {
        const b = buildableAt({ x: -44.47 + i * 0.1, z: 20.81 + j * 0.1 });
        out.push(`${b.code}:${b.label ?? ''}`);
      }
    expect(out.length).toBe(3721);
    expect(out.filter((s) => s.startsWith('ok')).length).toBe(141);
    expect(sha(out.join('\n'))).toBe('5f3886c93e547ae1');
  });

  it('no placement verdict changes: every ground footprint on the build grid touching a new collider is refused the same with and without it', () => {
    const kinds = PIECE_KINDS.filter((k) => PIECES[k].minLevel === 0 && !PIECES[k].mount && !PIECES[k].top && !PIECES[k].param) as PieceKind[];
    const g = CONFIG.building.grid;
    const index = new PieceIndex();
    let touching = 0;
    const reasons: Record<string, number> = {};
    for (const c of NEW_COLLIDERS) {
      for (let i = Math.round((c.x - 3) / g); i <= Math.round((c.x + 3) / g); i++)
        for (let j = Math.round((c.z - 3) / g); j <= Math.round((c.z + 3) / g); j++)
          for (const kind of kinds)
            for (let rot = 0; rot < 4; rot++) {
              const x = i * g;
              const z = j * g;
              const fp = footprintOf({ kind, x, z, rot });
              if (!staticObstacleAt(fp, NEW_ONLY)) continue;
              touching++;
              const req = { kind, variant: PIECES[kind].variants[0]!.id, x, z, rot, level: 0 };
              const before = validatePlacement(req, { index, builderId: 'me', builderPos: null, players: [], cleared: ALL_CLEARED, collision: OLD_WORLD });
              const after = validatePlacement(req, { index, builderId: 'me', builderPos: null, players: [], cleared: ALL_CLEARED, collision: SOLID_WORLD });
              expect(after, `${kind} at (${x}, ${z}) rot ${rot}`).toEqual(before);
              expect(before.ok).toBe(false);
              const r = before.ok ? 'ok' : before.reason;
              reasons[r] = (reasons[r] ?? 0) + 1;
            }
    }
    console.log(`[meadow2] ${touching} grid placements touch a new collider; verdicts unchanged: ${JSON.stringify(reasons)}`);
    expect(touching).toBeGreaterThan(100);
  });
});

// Flood over a box around the trail and the meadow's north end (0.25 m cells, shared collision).
const G = 0.25;
const BOX = { minX: -66, maxX: -36, minZ: 12, maxZ: 34 };
const NI = Math.round((BOX.maxX - BOX.minX) / G) + 1;
const NJ = Math.round((BOX.maxZ - BOX.minZ) / G) + 1;
const cell = (p: Vec2) => Math.round((p.z - BOX.minZ) / G) * NI + Math.round((p.x - BOX.minX) / G);
const pos = (k: number): Vec2 => ({ x: BOX.minX + (k % NI) * G, z: BOX.minZ + Math.floor(k / NI) * G });
function flood(from: Vec2, world?: ReturnType<typeof createCollisionWorld>): Uint8Array {
  const walk = new Uint8Array(NI * NJ);
  for (let k = 0; k < NI * NJ; k++) walk[k] = isWalkable(pos(k), R, world) ? 1 : 0;
  const seen = new Uint8Array(NI * NJ);
  const q = [cell(from)];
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

describe('M2 AC1: the walking line', () => {
  it('the trail head floods to the meadow\'s north tip with the new colliders, and no cell walkable before is cut off (only cells at the posts are lost)', () => {
    const head = TRAIL.points[0]!;
    // The north tip: the northernmost walkable new-land cell in the box.
    let tip = -1;
    for (let k = 0; k < NI * NJ; k++) {
      const p = pos(k);
      if (inlandDistance(p.x, p.z) < 0 && isOnLand(p.x, p.z) && isWalkable(p) && (tip < 0 || p.z < pos(tip).z)) tip = k;
    }
    expect(tip).toBeGreaterThan(0);
    const after = flood(head, SOLID_WORLD);
    const before = flood(head, OLD_WORLD);
    expect(after[tip]).toBe(1);
    let lost = 0;
    let lostAway = 0;
    for (let k = 0; k < NI * NJ; k++) {
      if (!before[k] || after[k]) continue;
      lost++;
      const p = pos(k);
      if (!NEW_COLLIDERS.some((c) => Math.hypot(p.x - c.x, p.z - c.z) < R + 0.35)) lostAway++;
    }
    console.log(`[meadow2] flood from the trail head reaches the north tip (${pos(tip).x}, ${pos(tip).z}); ${lost} cells lost, all at the posts (${lostAway} elsewhere)`);
    expect(lostAway).toBe(0);
  });

  it('≥ 0.9 m free width beside every post, across the trail; walking the trail centreline end to end never snags', () => {
    for (const d of MEADOW_DECOR) {
      const c = NEW_COLLIDERS.find((k) => k.id === `col_${d.id}`)!;
      // Across the trail: from the post towards (and past) the centreline, until anything blocks.
      const near = TRAIL.points.reduce((best, _, i, a) => {
        if (i === 0) return best;
        const p0 = a[i - 1]!;
        const p1 = a[i]!;
        const dx = p1.x - p0.x;
        const dz = p1.z - p0.z;
        const t = Math.max(0, Math.min(1, ((c.x - p0.x) * dx + (c.z - p0.z) * dz) / (dx * dx + dz * dz)));
        const q = { x: p0.x + dx * t, z: p0.z + dz * t };
        return Math.hypot(q.x - c.x, q.z - c.z) < Math.hypot(best.x - c.x, best.z - c.z) ? q : best;
      }, TRAIL.points[0]!);
      const l = Math.hypot(near.x - c.x, near.z - c.z);
      const ux = (near.x - c.x) / l;
      const uz = (near.z - c.z) / l;
      const self = createCollisionWorld([...OLD_COLLIDERS, ...NEW_COLLIDERS.filter((k) => k.id !== c.id)]);
      const r0 = c.shape === 'circle' ? c.radius : c.halfWidth;
      let free = 0;
      for (let t = r0; t < r0 + 4; t += 0.01) {
        const q = { x: c.x + ux * t, z: c.z + uz * t };
        if (collidesAt(q, 0.001, self) || !isWalkable(q, 0.001, self)) break;
        free = t - r0;
      }
      console.log(`[meadow2] ${d.id}: ${l.toFixed(2)} m off the centreline, ${free.toFixed(2)} m free across the trail`);
      expect(free, d.id).toBeGreaterThanOrEqual(0.9);
    }
    let p: Vec2 = { ...TRAIL.points[0]! };
    for (let i = 1; i < TRAIL.points.length; i++) {
      const a = TRAIL.points[i - 1]!;
      const b = TRAIL.points[i]!;
      const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.1);
      for (let k = 1; k <= n; k++) p = resolveMovement(p, { x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n }, R, SOLID_WORLD);
      expect(Math.hypot(p.x - b.x, p.z - b.z), `reached trail point ${i}`).toBeLessThan(0.05);
    }
  });
});
