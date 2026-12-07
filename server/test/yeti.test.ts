/**
 * Brief YT acceptance 2: the yeti service over a fake room context, a fake clock, a seeded random and a test
 * PieceIndex (plus Brief SF's real snowplay service for the snowball reaction).
 */
import { describe, expect, it, vi } from 'vitest';
import {
  API,
  C2S,
  CONFIG,
  PieceIndex,
  S2C,
  YETI_LABEL,
  YETI_RULES,
  YETI_TEXT,
  YETI_WAYPOINTS,
  hashString,
  interiorAt,
  mulberry32,
  seasonalGate,
  yetiEmergence,
  yetiNeighbours,
  yetiPoseAt,
  yetiSpotClear,
  yetiWaveGateAnswered,
  yetiWaveGateNew,
  yetiWaveGateSent,
  yetiWaveWaitMs,
  yetiWaypoint,
  type ChatMessage,
  type PieceKind,
  type PieceLike,
  type Season,
  type SnowballEvent,
  type Vec2,
  type WeatherKind,
  type YetiPayload,
  type YetiResultPayload,
} from '@elsewhere/shared';
import { createSnowplay, type SnowplayService } from '../src/snowplay/index.js';
import { createYeti, type YetiService } from '../src/yeti/index.js';
import { makeWorld, type World } from './helpers.js';

const C = CONFIG.yeti;
const H = CONFIG.building.storeyHeight;
const SEED = 'yeti-test-seed';

function piece(kind: PieceKind, x: number, z: number, rot = 0, level = 0): PieceLike {
  return { id: `${kind}@${x},${z},${level}${rot % 2 ? 'v' : ''}`, kind, x, z, rot, level, y: level * H, ownerId: 'ivy' };
}
/** A closed 4 × 4 m hut of walls centred at (cx, cz) (an enclosure: indoors for snowOutdoors). */
function hut(cx: number, cz: number): PieceLike[] {
  const out: PieceLike[] = [];
  for (const dx of [-1, 1]) out.push(piece('wall', cx + dx, cz - 2), piece('wall', cx + dx, cz + 2));
  for (const dz of [-1, 1]) out.push(piece('wall', cx - 2, cz + dz, 1), piece('wall', cx + 2, cz + dz, 1));
  return out;
}
const wp = (id: string) => yetiWaypoint(id)!;
const mid = (a: string, b: string): Vec2 => ({ x: (wp(a).x + wp(b).x) / 2, z: (wp(a).z + wp(b).z) / 2 });
const near = (p: Vec2, q: Vec2, eps = 1e-6) => Math.hypot(p.x - q.x, p.z - q.z) <= eps;

interface Setup {
  w: World;
  y: YetiService;
  index: PieceIndex;
  wx: { season: Season; kind: WeatherKind; snowCover: number };
  strikes: string[];
  logs: string[];
  snow?: SnowplayService;
  /** Advance the clock in room ticks of stepMs (each runs the yeti's tick on every room given). */
  run(ms: number, rooms?: World[]): void;
  pose(): { x: number; z: number; yaw: number; moving: boolean };
  payload(): YetiPayload;
  wave(sid: string, raw?: unknown): YetiResultPayload | undefined;
  /** Sink and rise at a waypoint, then stand there (roaming). */
  goTo(id: string): void;
}

async function setup(o: { season?: Season; cover?: number; kind?: WeatherKind; force?: 'on' | 'off' | null; enabled?: boolean; seed?: number; snow?: boolean; world?: World } = {}): Promise<Setup> {
  const w = o.world ?? (await makeWorld());
  const index = new PieceIndex();
  const wx = { season: o.season ?? 'winter', kind: o.kind ?? 'clear', snowCover: o.cover ?? 0.6 };
  const strikes: string[] = [];
  const logs: string[] = [];
  const moderation = {
    noteRateLimited: (ctx: Parameters<World['moderation']['noteRateLimited']>[0], sid: string, action: string) => {
      strikes.push(action);
      w.moderation.noteRateLimited(ctx, sid, action);
    },
  };
  let snow: SnowplayService | undefined;
  if (o.snow) {
    snow = createSnowplay({
      moderation: w.moderation,
      building: { index },
      weather: { gate: () => seasonalGate(wx.snowCover, false) },
      memory: w.memory,
      now: w.clock.now,
    });
    w.hooks.push(snow);
    await snow.onRoomCreate!(w.ctx);
  }
  const y = createYeti({
    weather: { current: () => ({ ...wx }) },
    building: { index },
    moderation,
    ...(snow ? { snowplay: snow } : {}),
    collision: w.collision,
    options: { enabled: o.enabled ?? true, force: o.force ?? null, seed: SEED },
    now: w.clock.now,
    random: mulberry32(o.seed ?? 7),
    log: (l) => void logs.push(l),
  });
  if (snow) snow.setYetiTarget(y.snowTarget());
  w.hooks.push(y);
  y.onRoomCreate!(w.ctx);
  const api: Setup = {
    w,
    y,
    index,
    wx,
    strikes,
    logs,
    ...(snow ? { snow } : {}),
    run(ms, rooms = [w]) {
      const end = w.clock.t + ms;
      while (w.clock.t < end) {
        w.clock.advance(Math.min(C.stepMs, end - w.clock.t));
        for (const r of rooms) y.tick!(r.ctx, C.stepMs);
      }
    },
    pose: () => yetiPoseAt(y.current(), w.clock.t),
    payload: () => y.current(),
    wave(sid, raw = { action: 'wave' }) {
      const n = w.received(sid, 'yeti_result').length;
      y.handleAction(w.ctx, sid, raw);
      const all = w.received(sid, 'yeti_result') as YetiResultPayload[];
      return all.length > n ? all[all.length - 1] : undefined;
    },
    goTo(id) {
      y.setAdmin({ goTo: id });
      api.run(C.sinkMs + C.stepMs);
      api.run(C.sinkMs + C.stepMs);
      expect(y.adminState().node).toBe(id);
      expect(y.current().phase).toBe('roaming');
    },
  };
  return api;
}

describe('presence, boot and restarts (rules P, M7)', { timeout: 60_000 }, () => {
  it('boot while it should be present: resting at the hashed rest waypoint; a restart in the same hour picks the same one', async () => {
    const s = await setup();
    const rests = YETI_WAYPOINTS.filter((x) => x.kind === 'rest');
    const expected = rests[hashString(`${SEED}|yeti|${Math.floor(s.w.clock.t / 3_600_000)}`) % rests.length]!;
    expect(s.y.adminState().node).toBe(expected.id);
    expect(s.payload()).toMatchObject({ phase: 'roaming', mood: 'rest', fromX: expected.x, fromZ: expected.z, toX: expected.x, toZ: expected.z });
    expect(s.payload().moodUntil - s.w.clock.t).toBeGreaterThanOrEqual(C.restMs[0]);
    expect(s.payload().moodUntil - s.w.clock.t).toBeLessThanOrEqual(C.restMs[1]);
    const again = await setup({ world: s.w });
    expect(again.y.adminState().node).toBe(expected.id);
  });

  it('absent at boot outside winter; arrives at a den with the snow; leaves for the nearest den and sinks when it melts', async () => {
    const s = await setup({ season: 'autumn', cover: 0 });
    expect(s.payload().phase).toBe('absent');
    s.run(5000);
    expect(s.payload().phase).toBe('absent');
    // Winter without snow: still absent (rule P).
    s.wx.season = 'winter';
    s.run(2000);
    expect(s.payload().phase).toBe('absent');
    s.wx.snowCover = 0.6;
    s.run(C.stepMs);
    const arriving = s.payload();
    expect(arriving.phase).toBe('arriving');
    const den = YETI_WAYPOINTS.find((x) => x.kind === 'den' && near(x, { x: arriving.fromX, z: arriving.fromZ }));
    expect(den).toBeDefined();
    expect(yetiEmergence(arriving, s.w.clock.t)).toBeLessThan(0.5);
    s.run(C.sinkMs + C.stepMs);
    expect(s.payload().phase).toBe('roaming');
    s.run(5 * 60_000);
    expect(s.payload().phase).not.toBe('absent');
    // The snow goes (cover below meltBelowCover, not snowing): it leaves, walking to a den, and sinks there.
    s.wx.snowCover = 0;
    s.run(C.stepMs);
    expect(s.payload().phase).toBe('leaving');
    let sinkAt: Vec2 | null = null;
    for (let i = 0; i < 600 && s.payload().phase !== 'absent'; i++) {
      s.run(C.stepMs);
      const p = s.payload();
      if (p.sinking && !sinkAt) sinkAt = { x: p.fromX, z: p.fromZ };
    }
    expect(s.payload().phase).toBe('absent');
    expect(sinkAt).not.toBeNull();
    expect(YETI_WAYPOINTS.some((x) => x.kind === 'den' && near(x, sinkAt!))).toBe(true);
    // Between the two covers (hysteresis) it stays away.
    s.wx.snowCover = (CONFIG.weather.snowmanMinCover + CONFIG.weather.meltBelowCover) / 2;
    s.run(5000);
    expect(s.payload().phase).toBe('absent');
  });

  it('YETI_ENABLED off: never present, waves refused absent; YETI_FORCE / admin force win over the weather', async () => {
    const off = await setup({ enabled: false });
    expect(off.payload().phase).toBe('absent');
    off.y.setAdmin({ force: 'on' });
    off.run(5000);
    expect(off.payload().phase).toBe('absent');
    const a = await off.w.join('Ada', -55, 44);
    expect(off.wave(a)).toMatchObject({ ok: false, reason: 'absent', text: YETI_TEXT.refusals.absent });

    const forced = await setup({ season: 'summer', cover: 0, force: 'on' });
    expect(forced.payload().phase).toBe('roaming');
    const adminOff = await setup();
    adminOff.y.setAdmin({ force: 'off' });
    expect(adminOff.payload().phase).toBe('leaving');
    expect(adminOff.y.adminState().force).toBe('off');
    expect(() => adminOff.y.setAdmin({ goTo: 'nowhere' })).toThrow();
  });
});

describe('legs and the built world (rules M3-M6)', { timeout: 120_000 }, () => {
  it('over three hours with huts on its paths: every pose is clear of the static world and ≥ 3 m from every piece; blocked edges are never walked', async () => {
    const s = await setup({ seed: 11 });
    // A hut across the middle of two edges, and pieces next to a rest waypoint and a den.
    for (const p of [...hut(mid('cove_mid', 'cove_east').x, mid('cove_mid', 'cove_east').z), ...hut(mid('woods_deep', 'woods_east').x, mid('woods_deep', 'woods_east').z)]) s.index.add(p);
    s.index.add(piece('crate', wp('cove_south').x + 3.5, wp('cove_south').z));
    s.index.add(piece('crate', wp('woods_glade').x, wp('woods_glade').z - 2));
    const blocked = [
      ['cove_mid', 'cove_east'],
      ['woods_deep', 'woods_east'],
    ];
    const seen = new Set<string>();
    let sends = 0;
    const perMinute: number[] = [];
    let minuteStart = s.w.clock.t;
    let minuteSends = 0;
    // Visit both islands: half the time from each.
    for (const start of ['cove_north', 'woods_heart']) {
      s.goTo(start);
      for (let i = 0; i < (90 * 60_000) / C.stepMs; i++) {
        const before = s.w.sent.length;
        s.run(C.stepMs);
        const n = s.w.sent.slice(before).filter((m) => m.type === 'yeti').length;
        sends += n;
        minuteSends += n;
        if (s.w.clock.t - minuteStart >= 60_000) {
          perMinute.push(minuteSends);
          minuteSends = 0;
          minuteStart = s.w.clock.t;
        }
        const p = s.payload();
        if (p.phase === 'absent') continue;
        const pose = s.pose();
        expect(yetiSpotClear(pose)).toBe(true);
        expect(interiorAt(pose)).toBeNull();
        const m = C.pieceMargin;
        expect(s.index.query({ minX: pose.x - m, maxX: pose.x + m, minZ: pose.z - m, maxZ: pose.z + m })).toEqual([]);
        if (pose.moving) {
          const a = YETI_WAYPOINTS.find((x) => near(x, { x: p.fromX, z: p.fromZ }));
          const b = YETI_WAYPOINTS.find((x) => near(x, { x: p.toX, z: p.toZ }));
          if (a && b) seen.add([a.id, b.id].sort().join('|'));
          for (const [u, v] of blocked) expect([a?.id, b?.id].sort().join('|')).not.toBe([u, v].sort().join('|'));
        }
      }
    }
    // It did roam (many different edges), and no room got more than two payloads a second.
    expect(seen.size).toBeGreaterThanOrEqual(8);
    expect(Math.max(...perMinute)).toBeLessThanOrEqual(120);
    // On average about one payload per leg / rest change: ≤ 12 a minute.
    expect(sends / (180)).toBeLessThanOrEqual(12);
  });

  it('a hut built across an edge removes that edge: from cove_east it always goes to cove_mid', async () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const s = await setup({ seed });
      s.goTo('cove_east');
      for (const p of hut(mid('cove_east', 'den_cove').x, mid('cove_east', 'den_cove').z)) s.index.add(p);
      for (let i = 0; i < 40 && !s.pose().moving; i++) s.run(C.stepMs);
      expect(s.y.adminState().target).toBe('cove_mid');
    }
  });

  it('stranded: no clear edge for strandedMs → it sinks and rises at a clear den; no den clear → it stays away and retries', async () => {
    const s = await setup({ seed: 3 });
    s.goTo('cove_east');
    expect(yetiNeighbours('cove_east').sort()).toEqual(['cove_mid', 'den_cove']);
    for (const p of [...hut(mid('cove_east', 'den_cove').x, mid('cove_east', 'den_cove').z), ...hut(mid('cove_east', 'cove_mid').x, mid('cove_east', 'cove_mid').z)]) s.index.add(p);
    // Block the Cove den itself too: it must rise in the Woods.
    s.index.add(piece('crate', wp('den_cove').x + 1, wp('den_cove').z));
    s.run(C.strandedMs - 30_000);
    expect(s.y.adminState().node).toBe('cove_east');
    expect(s.y.adminState().stranded).not.toBeNull();
    expect(s.payload().phase).toBe('roaming');
    s.run(40_000);
    s.run(C.sinkMs * 2 + 2 * C.stepMs);
    expect(s.y.adminState().node).toBe('den_woods');
    // Every den blocked: after the next sink it stays absent.
    s.index.add(piece('crate', wp('den_woods').x + 1, wp('den_woods').z));
    s.y.setAdmin({ force: 'off' });
    s.run(5 * 60_000);
    expect(s.payload().phase).toBe('absent');
    s.y.setAdmin({ force: null });
    s.run(5000);
    expect(s.payload().phase).toBe('absent');
    expect(s.logs.some((l) => l.includes('no den is clear'))).toBe(true);
    // A den clears: within the 10-minute retry it rises there.
    s.index.clear();
    s.run(10 * 60_000 + 5000);
    expect(s.payload().phase).not.toBe('absent');
  });
});

describe('noticing players (rule I1)', { timeout: 60_000 }, () => {
  it('range, level, indoors, the global gap and the per-player gap; it faces the nearest and never walks towards anyone', async () => {
    const s = await setup({ seed: 5 });
    s.goTo('cove_mid');
    const at = wp('cove_mid');
    // Hold it at cove_mid: huts across every edge (west, north, east), and one to the south for "indoors".
    for (const nb of yetiNeighbours('cove_mid')) for (const p of hut(mid('cove_mid', nb).x, mid('cove_mid', nb).z)) s.index.add(p);
    for (const p of hut(at.x, at.z + 5)) s.index.add(p);
    // Out of range (7.5 m), upstairs (3.2 m), in a hut (5 m): nothing.
    await s.w.join('Far', at.x, at.z - 7.5);
    const up = await s.w.join('Up', at.x + 1, at.z - 3);
    s.w.state.players.get(up)!.level = 1;
    await s.w.join('In', at.x, at.z + 5);
    s.run(3000);
    expect(s.payload().mood).toBe('rest');
    // Someone outdoors at 6 m: curious, facing them, standing where it was (it never walks towards anyone).
    const before = s.pose();
    await s.w.join('Ada', at.x + 3, at.z - 5.2);
    s.run(C.stepMs);
    const t0 = s.w.clock.t;
    const p = s.payload();
    expect(p.mood).toBe('curious');
    expect(p.moodUntil - p.serverTime).toBe(C.noticeMs);
    expect(near(s.pose(), before, 1e-6)).toBe(true);
    expect(p.yaw).toBeCloseTo(Math.atan2(3, -5.2));
    // A second person in range within noticeGapMs: not noticed until the gap is over.
    await s.w.join('Bo', at.x + 3, at.z + 2);
    s.run(C.noticeMs + C.stepMs);
    expect(s.payload().mood).toBe('rest');
    while (s.w.clock.t < t0 + C.noticeGapMs - C.stepMs) {
      s.run(C.stepMs);
      expect(s.payload().mood).toBe('rest');
      expect(near(s.pose(), before, 1e-6)).toBe(true);
    }
    s.run(2 * C.stepMs);
    expect(s.payload().mood).toBe('curious');
    expect(s.payload().yaw).toBeCloseTo(Math.atan2(3, 2));
    const t1 = s.w.clock.t;
    // Both noticed lately: nobody until Ada's per-player gap (60 s) runs out; then Ada again.
    while (s.w.clock.t < t0 + C.noticePerPlayerMs - C.stepMs) {
      s.run(C.stepMs);
      if (s.w.clock.t > t1 + C.noticeMs + C.stepMs) expect(s.payload().mood).toBe('rest');
    }
    s.run(2 * C.stepMs);
    expect(s.payload().mood).toBe('curious');
    expect(s.payload().yaw).toBeCloseTo(Math.atan2(3, -5.2));
    expect(near(s.pose(), before, 1e-6)).toBe(true);
  });
});

describe('waving (rules I2, I3) and never a player (rule N)', { timeout: 60_000 }, () => {
  it('every refusal in order, the gaps, the keepsake once; no memory event, no session, player or profile', async () => {
    const s = await setup({ seed: 9 });
    const record = vi.spyOn(s.w.memory, 'record');
    const announce = vi.spyOn(s.w.memory, 'announce');
    const profilesBefore = Number((await s.w.persistence.sql.query<{ n: unknown }>('SELECT COUNT(*) AS n FROM profiles'))[0]!.n);
    s.goTo('cove_mid');
    // Hold it still for the test: block every edge from cove_mid.
    for (const nb of yetiNeighbours('cove_mid')) for (const p of hut(mid('cove_mid', nb).x, mid('cove_mid', nb).z)) s.index.add(p);
    const at = wp('cove_mid');
    // South of it (the huts stand west, north and east of cove_mid).
    const ada = await s.w.join('Ada', at.x, at.z + 5);
    const bo = await s.w.join('Bo', at.x, at.z + 9);
    const playersAfterJoin = s.w.state.players.size;
    // Not joined: ignored (no answer).
    s.y.handleAction(s.w.ctx, 'nobody', { action: 'wave' });
    expect(s.w.received('nobody', 'yeti_result')).toEqual([]);
    // bad_request (no token taken).
    for (const raw of [null, 'wave', [], [{ action: 'wave' }], {}, { action: 'hug' }, { action: 1 }]) {
      expect(s.wave(ada, raw), JSON.stringify(raw)).toMatchObject({ ok: false, reason: 'bad_request' });
    }
    // indoors: upstairs; in a hut.
    s.w.state.players.get(ada)!.level = 1;
    expect(s.wave(ada)).toMatchObject({ ok: false, reason: 'indoors', text: YETI_TEXT.refusals.indoors });
    s.w.state.players.get(ada)!.level = 0;
    s.run(5000); // a token back
    // too_far: 12.1 m.
    s.w.move(bo, at.x, at.z + C.waveRange + 0.1);
    expect(s.wave(bo)).toMatchObject({ ok: false, reason: 'too_far' });
    s.w.move(bo, at.x, at.z + 9);
    // Success at 5 m: wave mood facing Ada, the keepsake; extra keys are ignored.
    s.run(5000);
    const r1 = s.wave(ada, { action: 'wave', extra: 'x'.repeat(50) });
    expect(r1).toEqual({ action: 'wave', ok: true, text: YETI_TEXT.keepsake, keepsake: true });
    expect(s.payload().mood).toBe('wave');
    expect(s.payload().moodUntil - s.payload().serverTime).toBe(C.waveMs);
    expect(s.payload().yaw).toBeCloseTo(Math.atan2(0, 5));
    expect(s.w.ctx.getProfile(ada)!.inventory.filter((i) => i === 'yeti_tuft')).toHaveLength(1);
    expect((s.w.received(ada, 'profile').at(-1) as { inventory: string[] }).inventory).toContain('yeti_tuft');
    // Both sessions' rooms got the wave payload.
    expect((s.w.received(bo, 'yeti').at(-1) as YetiPayload).mood).toBe('wave');
    // busy: someone else within the global gap; Ada again within her 20 s.
    expect(s.wave(bo)).toMatchObject({ ok: false, reason: 'busy', text: 'The yeti is looking at someone else.' });
    s.run(C.waveGapMs + 500);
    expect(s.wave(ada)).toMatchObject({ ok: false, reason: 'busy' });
    // Bo at 9 m after the global gap: answered, no keepsake (beyond keepsakeRange).
    expect(s.wave(bo)).toEqual({ action: 'wave', ok: true, text: YETI_TEXT.waved });
    expect(s.w.ctx.getProfile(bo)!.inventory).not.toContain('yeti_tuft');
    // Ada 25 s later: answered, no second tuft.
    s.run(25_000);
    expect(s.wave(ada)).toEqual({ action: 'wave', ok: true, text: YETI_TEXT.waved });
    expect(s.w.ctx.getProfile(ada)!.inventory.filter((i) => i === 'yeti_tuft')).toHaveLength(1);
    // rate_limited: a burst (capacity 3) → S2C.rateLimited + noteRateLimited.
    s.run(30_000);
    const results = Array.from({ length: 6 }, () => s.wave(ada)!);
    expect(results.some((r) => r.reason === 'rate_limited')).toBe(true);
    expect(s.w.received(ada, 'rate_limited').length).toBeGreaterThan(0);
    expect(s.strikes).toContain('yeti');
    // absent: forced off → leaving → absent.
    s.y.setAdmin({ force: 'off' });
    s.run(20_000);
    expect(s.wave(bo)).toMatchObject({ ok: false, reason: 'absent' });
    // Rule N: never a memory event; no player, session or profile created.
    expect(record).not.toHaveBeenCalled();
    expect(announce).not.toHaveBeenCalled();
    expect(s.w.state.players.size).toBe(playersAfterJoin);
    expect([...s.w.state.players.values()].map((p) => p.name).sort()).toEqual(['Ada', 'Bo']);
    const profilesAfter = Number((await s.w.persistence.sql.query<{ n: unknown }>('SELECT COUNT(*) AS n FROM profiles'))[0]!.n);
    expect(profilesAfter).toBe(profilesBefore + 2);
  });

  it('chat, whisper, block, mute and report can never target it, whatever id or name is forged; no friend route exists; never in a presence or relations list', async () => {
    const s = await setup({ seed: 5 });
    s.goTo('cove_mid');
    const at = wp('cove_mid');
    const ada = await s.w.join('Ada', at.x, at.z + 5);
    const bo = await s.w.join('Bo', at.x + 1, at.z + 5);
    const adaPid = s.w.state.players.get(ada)!.profileId;
    // Every id or name a client could forge for it.
    const forged = ['yeti', 'Yeti', 'YETI', 'snow_yeti', 'Snow yeti', YETI_LABEL.name, YETI_LABEL.badge, 'creature', 'creature:yeti', 'npc:yeti', 'yeti_0', `${wp('cove_mid').x},${wp('cove_mid').z}`];
    s.w.clearSent();
    for (const id of forged) {
      s.w.chat.handleWhisper(s.w.ctx, ada, { to: id, text: 'hello yeti' });
      await s.w.moderation.block(s.w.ctx, ada, { target: id });
      await s.w.moderation.block(s.w.ctx, ada, { profileId: id });
      await s.w.moderation.mute(s.w.ctx, ada, { target: id });
      await s.w.moderation.mute(s.w.ctx, ada, { profileId: id });
      await s.w.moderation.report(s.w.ctx, ada, { target: id, reason: 'harassment' });
      await s.w.moderation.report(s.w.ctx, ada, { target: '', profileId: id, reason: 'spam' });
    }
    // Each attempt is refused as "no such player" — 7 per forged id — and nothing is delivered or stored.
    const errors = s.w.received(ada, 'error') as { code: string }[];
    expect(errors).toHaveLength(forged.length * 7);
    expect(errors.every((e) => e.code === 'not_found')).toBe(true);
    expect(s.w.received(ada, 'chat')).toEqual([]);
    expect(s.w.received(bo, 'chat')).toEqual([]);
    expect(s.w.received(ada, 'moderation')).toEqual([]);
    const rel = await s.w.persistence.relations.list(adaPid);
    expect(rel.blocked).toEqual([]);
    expect(rel.muted).toEqual([]);
    expect(Number((await s.w.persistence.sql.query<{ n: unknown }>('SELECT COUNT(*) AS n FROM reports'))[0]!.n)).toBe(0);
    // Chat that names it (@mentions are only text tokens each client matches to its own name): delivered to
    // the two players and to no one else; nothing in chat ever comes from it.
    s.w.clearSent();
    s.w.chat.handleChat(s.w.ctx, ada, { channel: 'global', text: '@yeti @Snow hello yeti' });
    expect((s.w.received(bo, 'chat').at(-1) as ChatMessage).text).toBe('@yeti @Snow hello yeti');
    expect([...new Set(s.w.sent.filter((m) => m.type === 'chat').map((m) => m.to))].sort()).toEqual([ada, bo].sort());
    expect(s.w.chat.recent().every((m) => m.fromName !== YETI_LABEL.name && m.from !== 'yeti')).toBe(true);
    // No friend / befriend route exists anywhere in the protocol (so none can target it).
    const routes = [...Object.values(C2S), ...Object.values(S2C), ...Object.values(API)].map(String);
    expect(routes.filter((r) => /friend/i.test(r))).toEqual([]);
    // Presence: only Ada and Bo, in the room state, on the profile lists and by name.
    expect([...s.w.state.players.values()].map((p) => p.name).sort()).toEqual(['Ada', 'Bo']);
    expect(s.w.ctx.getPlayer('yeti')).toBeUndefined();
    expect(s.w.ctx.sessionForProfile('yeti')).toBeUndefined();
    const welcome = s.w.received(ada, 'welcome').at(-1) as { blocked?: string[]; muted?: string[] } | undefined;
    expect([...(welcome?.blocked ?? []), ...(welcome?.muted ?? [])]).toEqual([]);
    const names = (await s.w.persistence.sql.query<{ display_name: string }>('SELECT display_name FROM profiles')).map((r) => r.display_name);
    expect(names.some((n) => /yeti/i.test(n))).toBe(false);
  });

  it('at exactly the client gate\'s cadence for 60 s (two players mashing): zero strikes, no mute, one keepsake each', async () => {
    const s = await setup({ seed: 12 });
    s.goTo('cove_mid');
    for (const nb of yetiNeighbours('cove_mid')) for (const p of hut(mid('cove_mid', nb).x, mid('cove_mid', nb).z)) s.index.add(p);
    const at = wp('cove_mid');
    const ada = await s.w.join('Ada', at.x, at.z + 4);
    const bo = await s.w.join('Bo', at.x + 1.5, at.z + 4.5);
    const gates = new Map([ada, bo].map((sid) => [sid, yetiWaveGateNew(s.w.clock.t)]));
    const reasons: string[] = [];
    // Both press every 100 ms for 60 s; a wave goes out only when the shared gate says 0, as net/yeti.ts does.
    const end = s.w.clock.t + 60_000;
    while (s.w.clock.t < end) {
      for (const sid of [ada, bo]) {
        const g = gates.get(sid)!;
        if (yetiWaveWaitMs(g, s.w.clock.t, s.w.clock.t, s.payload()) > 0) continue;
        gates.set(sid, yetiWaveGateSent(g, s.w.clock.t));
        const r = s.wave(sid)!;
        reasons.push(r.ok ? 'ok' : r.reason!);
        gates.set(sid, yetiWaveGateAnswered(gates.get(sid)!, s.w.clock.t, s.w.clock.t, r));
      }
      s.run(100);
    }
    expect(reasons.filter((r) => r === 'ok').length).toBeGreaterThanOrEqual(4);
    expect(reasons).not.toContain('rate_limited');
    expect(s.strikes).toEqual([]);
    expect(s.w.received(ada, 'rate_limited')).toEqual([]);
    expect(s.w.received(bo, 'rate_limited')).toEqual([]);
    const sanctions = Number((await s.w.persistence.sql.query<{ n: unknown }>('SELECT COUNT(*) AS n FROM sanctions'))[0]!.n);
    expect(sanctions).toBe(0);
    for (const sid of [ada, bo]) expect(s.w.ctx.getProfile(sid)!.inventory.filter((i) => i === 'yeti_tuft'), sid).toHaveLength(1);
  });

  it('busy refusals (global gap, per-profile cooldown) are never strikes; a flood ignoring the gate is still rate limited, and only those strike', async () => {
    const s = await setup({ seed: 13 });
    s.goTo('cove_mid');
    for (const nb of yetiNeighbours('cove_mid')) for (const p of hut(mid('cove_mid', nb).x, mid('cove_mid', nb).z)) s.index.add(p);
    const at = wp('cove_mid');
    const ada = await s.w.join('Ada', at.x, at.z + 4);
    const bo = await s.w.join('Bo', at.x + 1.5, at.z + 4.5);
    expect(s.wave(ada)).toMatchObject({ ok: true });
    s.run(1000);
    expect(s.wave(bo)).toMatchObject({ ok: false, reason: 'busy' }); // the global gap
    s.run(C.waveGapMs);
    expect(s.wave(ada)).toMatchObject({ ok: false, reason: 'busy' }); // Ada's own cooldown
    expect(s.strikes).toEqual([]);
    // A scripted flood (QA's probe: 50 waves in 60 s, one per 1.2 s, ignoring the gate).
    s.run(30_000);
    const by: Record<string, number> = {};
    for (let i = 0; i < 50; i++) {
      const r = s.wave(bo)!;
      const k = r.ok ? 'ok' : r.reason!;
      by[k] = (by[k] ?? 0) + 1;
      s.run(1200);
    }
    expect(by.rate_limited).toBeGreaterThan(0);
    expect(s.strikes).toHaveLength(by.rate_limited!);
    expect(s.w.ctx.getProfile(bo)!.inventory.filter((i) => i === 'yeti_tuft')).toHaveLength(1);
  });

  it('sends the same payload to every room, to a joiner and through sendTo (resync)', async () => {
    const s = await setup({ seed: 4 });
    const room2 = await s.w.openRoom('second');
    s.y.onRoomCreate!(room2.ctx);
    const a = await s.w.join('Ada', -55, 30);
    expect(s.w.received(a, 'yeti')).toEqual([s.payload()]); // on join (the helper's join runs the hooks)
    const b = await room2.join('Bo', -55, 30);
    expect(room2.received(b, 'yeti')).toEqual([s.payload()]);
    s.goTo('cove_west');
    s.run(10_000, [s.w, room2]);
    const lastA = s.w.received(a, 'yeti').at(-1);
    const lastB = room2.received(b, 'yeti').at(-1);
    expect(lastA).toEqual(s.payload());
    expect(lastB).toEqual(lastA);
    s.y.sendTo(s.w.ctx, a);
    expect(s.w.received(a, 'yeti').at(-1)).toEqual(s.payload());
    s.y.sendTo(s.w.ctx, 'nobody');
    expect(s.w.received('nobody', 'yeti')).toEqual([]);
    // Its tick cost is counted (memory-only) and can be zeroed for a measurement window.
    const cost = s.y.adminState().cost;
    expect(cost.ticks).toBeGreaterThan(0);
    expect(cost.steps).toBeGreaterThan(0);
    expect(cost.steps).toBeLessThanOrEqual(cost.ticks);
    expect(cost.tickMaxUs).toBeGreaterThanOrEqual(cost.tickAvgUs);
    s.y.resetCost();
    expect(s.y.adminState().cost).toMatchObject({ ticks: 0, steps: 0, tickAvgUs: 0, stepAvgUs: 0 });
  });
});

describe('snowballs (rule I4, Brief SF seam)', { timeout: 60_000 }, () => {
  it('a hit startles it; the flurry goes to the thrower only, once per 15 s, never to someone not playing; nothing counts', async () => {
    expect(YETI_RULES.flurryBack).toBe(true);
    const s = await setup({ seed: 2, snow: true });
    const record = vi.spyOn(s.w.memory, 'record');
    s.goTo('cove_mid');
    for (const nb of yetiNeighbours('cove_mid')) for (const p of hut(mid('cove_mid', nb).x, mid('cove_mid', nb).z)) s.index.add(p);
    const at = wp('cove_mid');
    const a = await s.w.join('Ada', at.x - 1, at.z + 7);
    const b = await s.w.join('Bo', at.x + 2, at.z + 6);
    const c = await s.w.join('Cy', at.x, at.z + 5);
    s.snow!.handlePlay(s.w.ctx, a, { on: true });
    s.snow!.handlePlay(s.w.ctx, b, { on: true });
    s.w.clearSent();
    s.snow!.handleThrow(s.w.ctx, a, { target: { kind: 'yeti' } });
    expect(s.payload().mood).toBe('startled');
    expect(s.payload().moodUntil - s.payload().serverTime).toBe(C.startledMs);
    const evs = s.w.received(c, 'snowball') as SnowballEvent[];
    expect(evs.map((e) => [e.from, e.to, !!e.flurry])).toEqual([
      [a, 'yeti', false],
      ['yeti', a, true],
    ]);
    // A second hit within 15 s: startled again, no flurry.
    s.run(3500);
    s.w.clearSent();
    s.snow!.handleThrow(s.w.ctx, a, { target: { kind: 'yeti' } });
    expect((s.w.received(c, 'snowball') as SnowballEvent[]).filter((e) => e.flurry)).toEqual([]);
    expect(s.payload().mood).toBe('startled');
    // After the gap: B's hit gets a flurry to B only.
    s.run(C.flurryGapMs);
    s.w.clearSent();
    s.snow!.handleThrow(s.w.ctx, b, { target: { kind: 'yeti' } });
    expect((s.w.received(c, 'snowball') as SnowballEvent[]).filter((e) => e.flurry).map((e) => e.to)).toEqual([b]);
    // C does not play: C cannot throw, and a hit attributed to C (the seam called directly) never sends a flurry to C.
    s.run(C.flurryGapMs + 1000);
    s.w.clearSent();
    s.snow!.handleThrow(s.w.ctx, c, { target: { kind: 'yeti' } });
    expect(s.w.received(c, 'snowball_result').at(-1)).toMatchObject({ ok: false, reason: 'not_playing' });
    s.y.snowTarget().hit(s.w.ctx, c);
    expect(s.payload().mood).toBe('startled');
    expect((s.w.sent.filter((m) => m.type === 'snowball').map((m) => m.payload) as SnowballEvent[]).filter((e) => e.flurry)).toEqual([]);
    // Too far for a flurry (beyond flurryRange, within snowball range): no flurry.
    s.run(C.flurryGapMs + 1000);
    s.w.move(a, at.x, at.z + 11);
    s.w.clearSent();
    s.snow!.handleThrow(s.w.ctx, a, { target: { kind: 'yeti' } });
    expect((s.w.received(a, 'snowball') as SnowballEvent[]).map((e) => !!e.flurry)).toEqual([false]);
    await s.snow!.flush();
    expect(record).not.toHaveBeenCalled();
  });

  it('absent or sinking: not a target', async () => {
    const s = await setup({ season: 'summer', cover: 0, snow: true });
    expect(s.y.snowTarget().position()).toBeNull();
    const a = await s.w.join('Ada', -55, 44);
    s.snow!.handlePlay(s.w.ctx, a, { on: true });
    s.wx.snowCover = 0.6; // snow for the throw rules, but summer: no yeti
    s.snow!.handleThrow(s.w.ctx, a, { target: { kind: 'yeti' } });
    expect(s.w.received(a, 'snowball_result').at(-1)).toMatchObject({ ok: false, reason: 'no_target' });
  });
});
