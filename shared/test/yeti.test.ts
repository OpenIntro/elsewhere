/**
 * Brief YT acceptance 1: the yeti's waypoints and edges (rule M2), the pose on a leg, the presence rule.
 */
import { describe, expect, it } from 'vitest';
import {
  CONFIG,
  INTERACTABLES,
  PATHS,
  PORTAL_ARCH,
  STANDING_STONES,
  YETI_EDGES,
  YETI_RULES,
  YETI_TOWN_LOCATIONS,
  YETI_WAYPOINTS,
  getLocation,
  interiorAt,
  isGroundWalkable,
  protectedZoneAt,
  yetiEmergence,
  yetiLegClearStatic,
  yetiLegSamples,
  yetiNeighbours,
  yetiPoseAt,
  yetiShouldBePresent,
  yetiSpotClear,
  yetiBusyUntil,
  yetiWaveGateAnswered,
  yetiWaveGateNew,
  yetiWaveGateSent,
  yetiWaveWaitMs,
  YETI_WAVE_CLIENT,
  type Season,
  type Vec2,
  type WeatherKind,
  type YetiPayload,
} from '../src/index.js';

const byId = new Map(YETI_WAYPOINTS.map((w) => [w.id, w]));
const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);
const UNKNOWN = getLocation('the_unknown');
/** The stone ring's radius (from the stones themselves) + a margin for the stones' size. */
const RING_R = Math.max(...STANDING_STONES.map((s) => dist(s.position, UNKNOWN.center))) + 1.5;

/** Distance from p to the edge of the nearest path ribbon (negative: on it). */
function pathEdgeDistance(p: Vec2): number {
  let best = Infinity;
  for (const w of PATHS) {
    for (let i = 0; i < w.points.length - 1; i++) {
      const a = w.points[i]!;
      const b = w.points[i + 1]!;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz)));
      best = Math.min(best, Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t) - w.width / 2);
    }
  }
  return best;
}

/** The wild parts: the Woods, the Cove Meadow, or the land between the Woods and The Unknown (outside the ring, ≥ 4 m from the arch). */
function inWildPart(p: Vec2): boolean {
  const woods = getLocation('woods');
  const cove = getLocation('cove_meadow');
  if (dist(p, woods.center) <= woods.radius) return true;
  if (dist(p, cove.center) <= cove.radius) return true;
  const between = dist(p, woods.center) <= woods.radius + 15 && dist(p, UNKNOWN.center) <= UNKNOWN.radius + 15;
  return between && dist(p, UNKNOWN.center) >= RING_R && dist(p, PORTAL_ARCH.position) >= 4;
}

describe('yeti waypoints and edges (rule M2)', () => {
  it('12-20 waypoints with unique ids and exactly two dens: the Woods and the Cove Meadow', () => {
    expect(YETI_WAYPOINTS.length).toBeGreaterThanOrEqual(12);
    expect(YETI_WAYPOINTS.length).toBeLessThanOrEqual(20);
    expect(new Set(YETI_WAYPOINTS.map((w) => w.id)).size).toBe(YETI_WAYPOINTS.length);
    const dens = YETI_WAYPOINTS.filter((w) => w.kind === 'den');
    expect(dens).toHaveLength(2);
    expect(dens.some((d) => dist(d, getLocation('woods').center) <= getLocation('woods').radius)).toBe(true);
    expect(dens.some((d) => dist(d, getLocation('cove_meadow').center) <= getLocation('cove_meadow').radius)).toBe(true);
    // The Woods den is on its far side (further from the Town Square than the Woods' centre).
    const woodsDen = dens.find((d) => d.z < 0)!;
    expect(dist(woodsDen, getLocation('town_square').center)).toBeGreaterThan(dist(getLocation('woods').center, getLocation('town_square').center));
    expect(YETI_WAYPOINTS.some((w) => w.kind === 'rest')).toBe(true);
    expect(YETI_WAYPOINTS.some((w) => w.kind === 'roam')).toBe(true);
  });

  it('every waypoint satisfies yetiSpotClear and each of its parts, in a wild part of the island', () => {
    for (const w of YETI_WAYPOINTS) {
      expect(yetiSpotClear(w), w.id).toBe(true);
      expect(interiorAt(w, 2), w.id).toBeNull();
      expect(protectedZoneAt(w, 4), w.id).toBeNull();
      for (const id of YETI_TOWN_LOCATIONS) {
        const l = getLocation(id);
        expect(dist(w, l.center), `${w.id} vs ${id}`).toBeGreaterThan(l.radius + 4);
      }
      expect(inWildPart(w), w.id).toBe(true);
    }
  });

  it('rest waypoints are at least 3 m from the edge of every path', () => {
    for (const w of YETI_WAYPOINTS.filter((x) => x.kind === 'rest')) expect(pathEdgeDistance(w), w.id).toBeGreaterThanOrEqual(3);
  });

  it('no usable thing is within reach of a player standing in wave range of any rest waypoint', () => {
    // A player in wave range stands within keepsakeRange of the yeti; a thing is usable from within its
    // own radius. So every thing must be further than the sum from the rest waypoint, or its "Use" prompt
    // could beat "Wave" while the yeti rests there.
    const rests = YETI_WAYPOINTS.filter((x) => x.kind === 'rest');
    expect(rests.length).toBeGreaterThanOrEqual(2);
    for (const w of rests) {
      for (const it of INTERACTABLES) {
        const reach = CONFIG.yeti.keepsakeRange + (it.radius ?? CONFIG.interaction.radius);
        expect(dist(w, it.position), `${w.id} vs ${it.id}`).toBeGreaterThan(reach);
      }
    }
    // Both halves of the island keep somewhere to rest.
    expect(rests.some((w) => w.z < 0)).toBe(true);
    expect(rests.some((w) => w.z > 0)).toBe(true);
  });

  it('every edge joins two known waypoints, appears once and passes yetiLegClearStatic (never through the ring or near the arch)', () => {
    const seen = new Set<string>();
    for (const [a, b] of YETI_EDGES) {
      const A = byId.get(a);
      const B = byId.get(b);
      expect(A, a).toBeDefined();
      expect(B, b).toBeDefined();
      expect(a).not.toBe(b);
      const k = a < b ? `${a}|${b}` : `${b}|${a}`;
      expect(seen.has(k), k).toBe(false);
      seen.add(k);
      expect(yetiLegClearStatic(A!, B!), k).toBe(true);
      for (const s of yetiLegSamples(A!, B!)) {
        expect(dist(s, UNKNOWN.center), k).toBeGreaterThanOrEqual(RING_R);
        expect(dist(s, PORTAL_ARCH.position), k).toBeGreaterThanOrEqual(4);
      }
    }
    // Samples are at most sampleStepM apart and include both ends.
    const [a, b] = YETI_EDGES[0]!;
    const s = yetiLegSamples(byId.get(a)!, byId.get(b)!);
    expect(s[0]).toEqual({ x: byId.get(a)!.x, z: byId.get(a)!.z });
    expect(s[s.length - 1]).toEqual({ x: byId.get(b)!.x, z: byId.get(b)!.z });
    for (let i = 1; i < s.length; i++) expect(dist(s[i]!, s[i - 1]!)).toBeLessThanOrEqual(CONFIG.yeti.sampleStepM + 1e-9);
  });

  it('every waypoint has an edge, and the graph is connected or each component has its own den', () => {
    for (const w of YETI_WAYPOINTS) expect(yetiNeighbours(w.id).length, w.id).toBeGreaterThan(0);
    const left = new Set(YETI_WAYPOINTS.map((w) => w.id));
    const components: string[][] = [];
    while (left.size) {
      const start = left.values().next().value as string;
      const comp: string[] = [];
      const stack = [start];
      left.delete(start);
      while (stack.length) {
        const cur = stack.pop()!;
        comp.push(cur);
        for (const n of yetiNeighbours(cur))
          if (left.has(n)) {
            left.delete(n);
            stack.push(n);
          }
      }
      components.push(comp);
    }
    if (components.length > 1) for (const c of components) expect(c.filter((id) => byId.get(id)!.kind === 'den').length, c.join(',')).toBeGreaterThanOrEqual(1);
  });

  it('yetiSpotClear refuses water, interiors, town buildings and the town', () => {
    expect(yetiSpotClear({ x: 0, z: 2 })).toBe(false); // the Town Square
    expect(yetiSpotClear({ x: 19, z: -9 })).toBe(false); // the Café
    expect(yetiSpotClear({ x: 0, z: 200 })).toBe(false); // the sea
    expect(isGroundWalkable({ x: 0, z: 200 })).toBe(false);
    expect(yetiSpotClear({ x: Number.NaN, z: 0 })).toBe(false);
  });
});

const leg = (o: Partial<YetiPayload> = {}): YetiPayload => ({
  phase: 'roaming',
  fromX: 0,
  fromZ: 0,
  toX: 10,
  toZ: 0,
  startAt: 1000,
  endAt: 2000,
  yaw: 0.5,
  mood: 'walk',
  moodSeq: 1,
  moodUntil: 2000,
  serverTime: 1000,
  ...o,
});

describe('yetiPoseAt', () => {
  it('before the leg: at its start, standing, facing the payload yaw', () => {
    expect(yetiPoseAt(leg(), 500)).toEqual({ x: 0, z: 0, yaw: 0.5, moving: false });
  });
  it('at the start and half way: on the line, moving, facing along it', () => {
    const a = yetiPoseAt(leg(), 1000);
    expect(a.x).toBeCloseTo(0);
    expect(a.moving).toBe(true);
    expect(a.yaw).toBeCloseTo(Math.PI / 2); // +x is yaw π/2 in the world's convention (atan2(dx, dz))
    const h = yetiPoseAt(leg(), 1500);
    expect(h.x).toBeCloseTo(5);
    expect(h.z).toBeCloseTo(0);
    expect(h.moving).toBe(true);
  });
  it('at and after the end: at the end, standing, facing the payload yaw', () => {
    expect(yetiPoseAt(leg(), 2000)).toEqual({ x: 10, z: 0, yaw: 0.5, moving: false });
    expect(yetiPoseAt(leg(), 99_000)).toEqual({ x: 10, z: 0, yaw: 0.5, moving: false });
  });
  it('standing (from == to): there, whatever the time', () => {
    const p = leg({ toX: 0, toZ: 0, mood: 'rest' });
    for (const t of [0, 1000, 1500, 5000]) expect(yetiPoseAt(p, t)).toEqual({ x: 0, z: 0, yaw: 0.5, moving: false });
  });
  it('emergence: rising while arriving, sinking while leaving with `sinking`, otherwise up', () => {
    expect(yetiEmergence(leg({ phase: 'arriving', toX: 0 }), 1000)).toBe(0);
    expect(yetiEmergence(leg({ phase: 'arriving', toX: 0 }), 1500)).toBeCloseTo(0.5);
    expect(yetiEmergence(leg({ phase: 'arriving', toX: 0 }), 3000)).toBe(1);
    expect(yetiEmergence(leg({ phase: 'leaving', toX: 0, sinking: true }), 1500)).toBeCloseTo(0.5);
    expect(yetiEmergence(leg({ phase: 'leaving', toX: 0, sinking: true }), 3000)).toBe(0);
    expect(yetiEmergence(leg({ phase: 'leaving' }), 1500)).toBe(1);
    expect(yetiEmergence(leg({ phase: 'absent' }), 1500)).toBe(0);
  });
});

describe('yetiShouldBePresent (rule P)', () => {
  const on = CONFIG.weather.snowmanMinCover;
  const between = (CONFIG.weather.snowmanMinCover + CONFIG.weather.meltBelowCover) / 2;
  const gone = CONFIG.weather.meltBelowCover / 2;
  const w = (season: Season, kind: WeatherKind, snowCover: number) => ({ season, kind, snowCover });

  it('the owner switch is winter-only (needs-owner item 4)', () => {
    expect(YETI_RULES.winterOnly).toBe(true);
  });
  it('arrives in winter with snow on the ground or snow falling', () => {
    expect(yetiShouldBePresent(false, w('winter', 'clear', on), null, true)).toBe(true);
    expect(yetiShouldBePresent(false, w('winter', 'snow', 0), null, true)).toBe(true);
    expect(yetiShouldBePresent(false, w('winter', 'overcast', 1), null, true)).toBe(true);
  });
  it('never outside winter, whatever the snow', () => {
    for (const s of ['spring', 'summer', 'autumn'] as Season[]) {
      for (const k of ['clear', 'overcast', 'snow', 'rain'] as WeatherKind[]) {
        expect(yetiShouldBePresent(true, w(s, k, 1), null, true), `${s} ${k}`).toBe(false);
        expect(yetiShouldBePresent(false, w(s, k, 1), null, true), `${s} ${k}`).toBe(false);
      }
    }
  });
  it('leaves in winter when the snow is gone and it is not snowing', () => {
    expect(yetiShouldBePresent(true, w('winter', 'clear', gone), null, true)).toBe(false);
    expect(yetiShouldBePresent(true, w('winter', 'overcast', 0), null, true)).toBe(false);
    expect(yetiShouldBePresent(true, w('winter', 'snow', 0), null, true)).toBe(true);
  });
  it('rain (Brief RA) is not snow: it never brings the yeti, never keeps it, and does not drive it off snow that lies', () => {
    // Rain without snow on the ground: never arrives, and leaves once the snow is gone.
    expect(yetiShouldBePresent(false, w('winter', 'rain', 0), null, true)).toBe(false);
    expect(yetiShouldBePresent(true, w('winter', 'rain', gone), null, true)).toBe(false);
    // Snow still lying in winter: rain falling on it changes nothing (the rule keys on season and snow).
    expect(yetiShouldBePresent(false, w('winter', 'rain', on), null, true)).toBe(true);
    expect(yetiShouldBePresent(true, w('winter', 'rain', between), null, true)).toBe(true);
    // Spring showers: never.
    expect(yetiShouldBePresent(true, w('spring', 'rain', 0), null, true)).toBe(false);
  });
  it('hysteresis: between the two covers it keeps its state', () => {
    expect(yetiShouldBePresent(true, w('winter', 'clear', between), null, true)).toBe(true);
    expect(yetiShouldBePresent(false, w('winter', 'clear', between), null, true)).toBe(false);
  });
  it('force wins over the weather; disabled wins over force', () => {
    expect(yetiShouldBePresent(false, w('summer', 'clear', 0), 'on', true)).toBe(true);
    expect(yetiShouldBePresent(true, w('winter', 'snow', 1), 'off', true)).toBe(false);
    expect(yetiShouldBePresent(true, w('winter', 'snow', 1), 'on', false)).toBe(false);
    expect(yetiShouldBePresent(true, w('winter', 'snow', 1), null, false)).toBe(false);
  });
});

describe('the client wave gate (mirrors the server limits; combined QA rework)', () => {
  const R = CONFIG.rateLimits.yeti;
  const Y = CONFIG.yeti;
  const rest = (serverTime: number): YetiPayload => ({ phase: 'roaming', fromX: 0, fromZ: 0, toX: 0, toZ: 0, startAt: 0, endAt: 0, yaw: 0, mood: 'rest', moodSeq: 1, moodUntil: serverTime + 60_000, serverTime });

  it('starts empty: the first wave waits one (slower) refill', () => {
    const g = yetiWaveGateNew(0);
    const first = yetiWaveWaitMs(g, 0, 0, rest(0));
    expect(first).toBe(Math.ceil(1000 / (R.refillPerSecond * YETI_WAVE_CLIENT.refillFactor)));
    expect(yetiWaveWaitMs(g, first, first, rest(first))).toBe(0);
  });
  it('nothing while the last wave is unanswered (until the answer or the timeout)', () => {
    let g = yetiWaveGateSent({ ...yetiWaveGateNew(0), tokens: 3 }, 0);
    expect(yetiWaveWaitMs(g, 100, 100, rest(100))).toBeGreaterThan(0);
    expect(yetiWaveWaitMs(g, YETI_WAVE_CLIENT.answerTimeoutMs, YETI_WAVE_CLIENT.answerTimeoutMs, rest(0))).toBe(0);
    g = yetiWaveGateAnswered(g, 200, 200, { ok: false, reason: 'too_far' });
    expect(yetiWaveWaitMs(g, 200, 200, rest(200))).toBe(0);
  });
  it('an answered wave: the per-profile gap here, the global gap for everyone (from the payload too)', () => {
    let g = yetiWaveGateSent({ ...yetiWaveGateNew(0), tokens: 3 }, 0);
    g = yetiWaveGateAnswered(g, 100, 100, { ok: true });
    expect(yetiWaveWaitMs(g, 100 + Y.wavePerProfileMs - 1, 0, rest(0))).toBeGreaterThan(0);
    expect(yetiWaveWaitMs(g, 100 + Y.wavePerProfileMs, 100 + Y.wavePerProfileMs, rest(0))).toBe(0);
    // Someone else's wave seen in the payload: busy until its start + waveGapMs (server clock).
    const other: YetiPayload = { ...rest(1000), mood: 'wave', moodUntil: 1000 + Y.waveMs };
    expect(yetiBusyUntil(other)).toBe(1000 + Y.waveGapMs);
    const fresh = { ...yetiWaveGateNew(0), tokens: 3 };
    expect(yetiWaveWaitMs(fresh, 0, 1500, other)).toBe(1000 + Y.waveGapMs - 1500);
    expect(yetiWaveWaitMs(fresh, 0, 1000 + Y.waveGapMs, other)).toBe(0);
  });
  it('busy and rate_limited answers hold it back; it never sends faster than the server bucket allows', () => {
    let g = yetiWaveGateAnswered(yetiWaveGateSent({ ...yetiWaveGateNew(0), tokens: 3 }, 0), 50, 50, { ok: false, reason: 'busy' });
    expect(yetiWaveWaitMs(g, 50 + Y.waveGapMs - 1, 0, rest(0))).toBeGreaterThan(0);
    g = yetiWaveGateAnswered(g, 100, 100, { ok: false, reason: 'rate_limited' });
    expect(g.tokens).toBe(0);
    expect(yetiWaveWaitMs(g, 100 + 1000 / R.refillPerSecond - 1, 0, rest(0))).toBeGreaterThan(0);
    // Ten minutes of pressing every 100 ms (each answered at once, never ok): never more sends than the
    // server's bucket allows by the same instant (capacity + refill × elapsed).
    let h = yetiWaveGateNew(0);
    let sent = 0;
    for (let t = 0; t <= 600_000; t += 100) {
      if (yetiWaveWaitMs(h, t, t, rest(t)) === 0) {
        h = yetiWaveGateAnswered(yetiWaveGateSent(h, t), t, t, { ok: false, reason: 'too_far' });
        sent++;
        expect(sent).toBeLessThanOrEqual(R.capacity + (t / 1000) * R.refillPerSecond);
      }
    }
    expect(sent).toBeGreaterThan(50);
  });
});
