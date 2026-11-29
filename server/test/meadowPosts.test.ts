/**
 * Brief MF (cycle 07): Cove Meadow's gateposts and lantern posts are solid on the server
 * (`MEADOW_DECOR_SOLID` on). Drives the REAL `WorldRoom.handleMove` on a stand-in room `this` (as
 * standUp.test.ts does) over the test harness's real services, with `Date.now` pinned:
 *  - a client walking straight at each post (and on through it) ends outside the post's collider and
 *    is told so with a `collision` correction;
 *  - walking the Meadow Trail's centreline from the gateposts to the meadow's north end gets no
 *    correction at all.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONFIG, MEADOW_DECOR, MEADOW_DECOR_SOLID, PATHS, groundHeight, meadowDecorColliders, penetration, type Vec2 } from '@elsewhere/shared';
import type { RoomContext } from '../src/rooms/RoomContext.js';
import { WorldRoom } from '../src/rooms/WorldRoom.js';
import { makeWorld, type World } from './helpers.js';

const R = CONFIG.movement.playerRadius;
const MOVE_BUDGET_CAP = CONFIG.movement.runSpeed * 0.6 + CONFIG.movement.distanceSlack;
const STEP_MS = Math.round(1000 / CONFIG.movement.sendRateHz);
const STEP_M = CONFIG.movement.walkSpeed / CONFIG.movement.sendRateHz;
const TRAIL = PATHS.find((p) => p.id === 'trail_cove_meadow')!;

interface Out {
  to: string;
  type: string;
  payload: { x: number; z: number; reason: string };
}

let now = 1_800_000_000_000;
beforeEach(() => {
  now = 1_800_000_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
});
afterEach(() => vi.restoreAllMocks());

/** A stand-in for the room `this` that handleMove reads, wired like WorldRoom.createContext. */
function room(w: World) {
  const out: Out[] = [];
  const moves = new Map<string, { lastAt: number; budget: number; seq: number }>();
  const sendTo = (to: string, type: string, payload: unknown) => void out.push({ to, type, payload: payload as Out['payload'] });
  const ctx: RoomContext = Object.create(w.ctx, {
    teleport: {
      value: (sid: string, x: number, z: number, reason = 'teleport') => {
        w.ctx.teleport(sid, x, z);
        sendTo(sid, 'correction', { x, z, y: groundHeight(x, z), seq: moves.get(sid)?.seq ?? 0, reason });
      },
    },
  });
  const self = { state: w.state, moves, dirtyPos: new Set<string>(), svc: { interactions: w.interactions, building: w.building }, ctx, sendTo };
  const handleMove = (WorldRoom.prototype as unknown as { handleMove: (sid: string, m: unknown) => void }).handleMove;
  let seq = 0;
  return {
    track: (sid: string) => moves.set(sid, { lastAt: Date.now(), budget: MOVE_BUDGET_CAP, seq: 0 }),
    /** One client move at walking pace to `to`. */
    walkTo: (sid: string, to: Vec2) => {
      now += STEP_MS;
      handleMove.call(self, sid, { x: to.x, z: to.z, rot: 0, anim: 'walk', seq: ++seq });
    },
    corrections: (sid: string) => out.filter((o) => o.to === sid && o.type === 'correction').map((o) => o.payload),
  };
}

/** The nearest point of the trail's centreline to p. */
function nearestOnTrail(p: Vec2): Vec2 {
  let best = TRAIL.points[0]!;
  for (let i = 1; i < TRAIL.points.length; i++) {
    const a = TRAIL.points[i - 1]!;
    const b = TRAIL.points[i]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz)));
    const q = { x: a.x + dx * t, z: a.z + dz * t };
    if (Math.hypot(q.x - p.x, q.z - p.z) < Math.hypot(best.x - p.x, best.z - p.z)) best = q;
  }
  return best;
}

describe('Brief MF: the meadow posts are solid on the server (handleMove)', { timeout: 60_000 }, () => {
  it('MEADOW_DECOR_SOLID is on', () => {
    expect(MEADOW_DECOR_SOLID).toBe(true);
  });

  for (const d of MEADOW_DECOR) {
    it(`walking straight at ${d.id} from the trail ends outside its collider, with a collision correction`, async () => {
      const c = meadowDecorColliders().find((k) => k.id === `col_${d.id}`)!;
      // Start on the trail side, 1.5 m out along the line from the post through the trail's centreline.
      const q = nearestOnTrail(d.position);
      const l = Math.hypot(q.x - d.position.x, q.z - d.position.z);
      const u = { x: (q.x - d.position.x) / l, z: (q.z - d.position.z) / l };
      const start = { x: d.position.x + u.x * 1.5, z: d.position.z + u.z * 1.5 };
      const w = await makeWorld();
      try {
        const r = room(w);
        const sid = await w.join('Walker', start.x, start.z);
        r.track(sid);
        const p = w.state.players.get(sid)!;
        expect(Math.hypot(p.x - start.x, p.z - start.z)).toBeLessThan(0.01);
        // The client walks straight at the post's centre and 1 m on through it, never re-basing.
        const n = Math.ceil(2.5 / STEP_M);
        for (let k = 1; k <= n; k++) r.walkTo(sid, { x: start.x - u.x * STEP_M * k, z: start.z - u.z * STEP_M * k });
        expect(penetration({ x: p.x, z: p.z }, R, c), `${d.id}: ends at (${p.x.toFixed(3)}, ${p.z.toFixed(3)})`).toBeNull();
        // It stopped at the post (not walked round it): within 0.15 m of touching, on the near side.
        const gap = Math.hypot(p.x - d.position.x, p.z - d.position.z);
        expect(gap).toBeLessThan((c.shape === 'circle' ? c.radius : Math.hypot(c.halfWidth, c.halfDepth)) + R + 0.15);
        expect((p.x - d.position.x) * u.x + (p.z - d.position.z) * u.z).toBeGreaterThan(0);
        const corr = r.corrections(sid);
        expect(corr.length).toBeGreaterThan(0);
        expect(corr.every((x) => x.reason === 'collision')).toBe(true);
      } finally {
        await w.close();
      }
    });
  }

  it('walking the trail centreline from the gateposts to the north end gets no correction', async () => {
    const pts = TRAIL.points;
    const w = await makeWorld();
    try {
      const r = room(w);
      const sid = await w.join('Walker', pts[0]!.x, pts[0]!.z);
      r.track(sid);
      const p = w.state.players.get(sid)!;
      let steps = 0;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1]!;
        const b = pts[i]!;
        const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / STEP_M);
        for (let k = 1; k <= n; k++) {
          r.walkTo(sid, { x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
          steps++;
        }
      }
      const end = pts.at(-1)!;
      expect(Math.hypot(p.x - end.x, p.z - end.z)).toBeLessThan(0.05);
      expect(r.corrections(sid)).toEqual([]);
      console.log(`[meadowPosts] trail centreline: ${steps} moves past ${MEADOW_DECOR.length} posts, 0 corrections`);
    } finally {
      await w.close();
    }
  });
});
