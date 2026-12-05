/**
 * Brief YT: the wild snow yeti, server-authoritative. A creature of the world, never a player:
 *
 *  - One yeti for the whole process (like the weather): stepped from the rooms' ticks at most every
 *    CONFIG.yeti.stepMs process-wide (the first room tick that finds the step due runs it; others skip).
 *    Every room gets the same YetiPayload: each room's tick sends it when that room has not had the current
 *    version yet; a joiner gets it in onPlayerJoin; a resyncing session through weather.onResync (services.ts).
 *  - It is never in `state.players`, never a Colyseus client, never counted, never a Gazette actor and never
 *    a World Memory event: this service has no memory dependency at all. It has no collider and takes part in
 *    no movement, placement or navigation.
 *  - It walks straight legs between YETI_WAYPOINTS along YETI_EDGES (shared/src/yeti.ts). Before every leg
 *    the leg is checked against built pieces too: each sample (CONFIG.yeti.sampleStepM) walkable at its radius
 *    in the collision world (which holds the piece colliders) and no piece within CONFIG.yeti.pieceMargin;
 *    a failing edge is skipped. No clear edge for `strandedMs` → it sinks into the snow and rises at a clear
 *    den. It rests only at `rest` waypoints.
 *  - Presence: yetiShouldBePresent (rule P) with the admin force > YETI_FORCE > the weather. Leaving = it
 *    walks to the nearest reachable den and sinks. Boot: if present, it rests at the rest waypoint picked by
 *    hashString(seed + '|yeti|' + floor(now / 1 h)).
 *  - Interactions, each validated here: it notices players nearby (curious, faces them), answers a wave
 *    (C2S.yeti {action:'wave'}: validation order of rule I2; the once-only `yeti_tuft` keepsake, I3), and,
 *    through Brief SF's seam, is startled by a snowball and may kick a flurry back at that thrower only (I4).
 *    It never moves towards a player and never follows anyone.
 *  - Nothing is stored except the keepsake in the waver's own profile. Admin: GET / POST API.adminYeti.
 */
import { matchMaker } from '@colyseus/core';
import {
  C2S,
  CONFIG,
  S2C,
  YETI_EDGES,
  YETI_RULES,
  YETI_TEXT,
  YETI_WAYPOINTS,
  defaultCollisionWorld,
  hashString,
  isWalkable,
  snowOutdoors,
  yawFromDirection,
  yetiAbsentPayload,
  yetiLegClearStatic,
  yetiLegSamples,
  yetiNeighbours,
  yetiPoseAt,
  yetiShouldBePresent,
  yetiSpotClear,
  yetiWaypoint,
  type CollisionWorld,
  type PieceIndex,
  type PieceLike,
  type RateLimitRule,
  type Vec2,
  type WeatherPayload,
  type YetiMood,
  type YetiPayload,
  type YetiPhase,
  type YetiRefusal,
  type YetiResultPayload,
  type YetiWaypoint,
} from '@elsewhere/shared';
import { toProfileSummary } from '../auth/index.js';
import type { ModerationService } from '../moderation/index.js';
import { RateLimiter } from '../moderation/rateLimit.js';
import type { RoomContext, RoomHooks } from '../rooms/RoomContext.js';
import type { SnowplayService, YetiSnowTarget } from '../snowplay/index.js';

export interface YetiOptions {
  /** YETI_ENABLED (default on). */
  enabled?: boolean;
  /** YETI_FORCE (env): 'on' | 'off' | null. */
  force?: 'on' | 'off' | null;
  /** The weather seed (the world id or WEATHER_SEED): the boot rest waypoint's hash. */
  seed?: string;
  /** Bucket override (tests); default CONFIG.rateLimits.yeti. */
  rate?: RateLimitRule;
}

export interface YetiDeps {
  weather: { current(): Pick<WeatherPayload, 'season' | 'kind' | 'snowCover'> };
  building: { readonly index: PieceIndex<PieceLike> };
  moderation: Pick<ModerationService, 'noteRateLimited'>;
  /** Brief SF: the yeti's flurry back at a thrower (validated there). Absent: no flurry. */
  snowplay?: Pick<SnowplayService, 'flurry'>;
  /** The collision world holding piece colliders (default: the process-wide one). */
  collision?: CollisionWorld;
  options?: YetiOptions;
  now?: () => number;
  random?: () => number;
  log?: (line: string) => void;
}

export interface YetiAdminState {
  payload: YetiPayload;
  force: 'on' | 'off' | null;
  envForce: 'on' | 'off' | null;
  enabled: boolean;
  /** The waypoint it stands at or last left (null while absent). */
  node: string | null;
  /** Walking towards (null while standing). */
  target: string | null;
  /** Server ms since no edge from its node was clear (null: not stranded). */
  stranded: number | null;
  lastWaveAt: number | null;
  /**
   * What the yeti costs the room ticks (memory-only; since boot or the last `resetCost`): every tick hook
   * call (`ticks`, µs average and max) and, inside those, the state-machine steps (`steps`, every stepMs).
   */
  cost: { ticks: number; tickAvgUs: number; tickMaxUs: number; steps: number; stepAvgUs: number; stepMaxUs: number; sinceMs: number };
}

export interface YetiService extends RoomHooks {
  readonly enabled: boolean;
  /** The payload as clients get it now. */
  current(): YetiPayload;
  /** The current payload to one session (join, resync). */
  sendTo(ctx: RoomContext, sid: string): void;
  /** Brief SF's seam: the yeti as a snowball target. */
  snowTarget(): YetiSnowTarget;
  adminState(): YetiAdminState;
  /** Zero the tick-cost counters (admin POST {resetCost: true}, for a measurement window). */
  resetCost(): void;
  /** Admin (memory-only): force presence; `goTo` sinks it where it is and raises it at that waypoint. Throws on an unknown id. */
  setAdmin(o: { force?: 'on' | 'off' | null; goTo?: string }): YetiAdminState;
  /** One C2S.yeti (the room route calls this; tests call it directly). */
  handleAction(ctx: RoomContext, sid: string, raw: unknown): void;
  /** Run one step now (tests). Normally the room ticks do this every stepMs. */
  step(): void;
}

const HOUR = 3_600_000;
const ABSENT_RETRY_MS = 10 * 60_000;
const PAUSE_MS: readonly [number, number] = [2000, 6000];

export function createYeti(deps: YetiDeps): YetiService {
  const { weather, building, moderation } = deps;
  const now = deps.now ?? Date.now;
  const random = deps.random ?? Math.random;
  const log = deps.log ?? ((line: string) => console.log(line));
  const enabled = deps.options?.enabled ?? true;
  const envForce = deps.options?.force ?? null;
  const seed = deps.options?.seed ?? 'elsewhere';
  const cfg = CONFIG.yeti;
  const collision = () => deps.collision ?? defaultCollisionWorld();
  const limiter = new RateLimiter({ yeti: deps.options?.rate ?? CONFIG.rateLimits.yeti }, now);

  const rooms = new Set<RoomContext>();
  const routed = new WeakSet<RoomContext>();
  /** What each room last got (payload version). */
  const roomVersion = new Map<RoomContext, number>();

  // --- state (memory only) ---
  let adminForce: 'on' | 'off' | null = null;
  let present = false;
  let phase: YetiPhase = 'absent';
  let leg = { fromX: 0, fromZ: 0, toX: 0, toZ: 0, startAt: 0, endAt: 0 };
  let yaw = 0;
  let mood: YetiMood = 'rest';
  let moodSeq = 0;
  let moodUntil = 0;
  let sinking = false;
  let node: string | null = null;
  let prevNode: string | null = null;
  let target: string | null = null;
  let standUntil = 0;
  let interruptUntil = 0;
  /** After sinking: rise here (goTo / stranded). */
  let riseAt: string | null = null;
  let strandedSince: number | null = null;
  let retryAt = 0;
  let lastNoDenLog = -Infinity;
  let lastNoticeAt = -Infinity;
  const noticed = new Map<string, number>();
  let lastWaveAt = -Infinity;
  const waveBy = new Map<string, number>();
  let lastFlurryAt = -Infinity;
  let lastStep = -Infinity;
  let version = 0;
  let payload: YetiPayload = yetiAbsentPayload(now());

  const randIn = (lo: number, hi: number) => lo + (hi - lo) * random();
  const force = () => adminForce ?? envForce;
  const wantPresent = (): boolean => {
    let w: Pick<WeatherPayload, 'season' | 'kind' | 'snowCover'>;
    try {
      w = weather.current();
    } catch {
      return false;
    }
    return yetiShouldBePresent(present, w, force(), enabled);
  };

  function emit(t: number): void {
    payload =
      phase === 'absent'
        ? yetiAbsentPayload(t, moodSeq)
        : { phase, ...leg, yaw, mood, moodSeq, moodUntil, serverTime: t, ...(sinking ? { sinking: true } : {}) };
    version++;
  }
  function setMood(m: YetiMood, until: number): void {
    if (m !== mood) moodSeq++;
    mood = m;
    moodUntil = until;
  }
  function poseNow(t: number): Vec2 {
    const p = yetiPoseAt({ ...payload, ...leg }, t);
    return { x: p.x, z: p.z };
  }
  function standAt(p: Vec2, t: number): void {
    leg = { fromX: p.x, fromZ: p.z, toX: p.x, toZ: p.z, startAt: t, endAt: t };
  }

  // --- the world checks ---
  /** No built piece within the margin of p (a square query, conservative). */
  function piecesClear(p: Vec2): boolean {
    const m = cfg.pieceMargin;
    return building.index.query({ minX: p.x - m, maxX: p.x + m, minZ: p.z - m, maxZ: p.z + m }).length === 0;
  }
  /** A spot it may stand on now (static rule + pieces). */
  function spotClearNow(p: Vec2): boolean {
    return yetiSpotClear(p) && isWalkable(p, cfg.radius, collision()) && piecesClear(p);
  }
  const staticEdge = new Map<string, boolean>();
  /** The leg check at its start (rule M3): static (cached per edge) + each sample against the built world. */
  function legClear(a: YetiWaypoint, b: YetiWaypoint): boolean {
    const k = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
    let s = staticEdge.get(k);
    if (s === undefined) staticEdge.set(k, (s = yetiLegClearStatic(a, b)));
    if (!s) return false;
    const w = collision();
    for (const p of yetiLegSamples(a, b)) if (!isWalkable(p, cfg.radius, w) || !piecesClear(p)) return false;
    return true;
  }
  function pickClearDen(): YetiWaypoint | null {
    const dens = YETI_WAYPOINTS.filter((w) => w.kind === 'den' && spotClearNow(w));
    if (!dens.length) return null;
    return dens[Math.min(dens.length - 1, Math.floor(random() * dens.length))]!;
  }

  // --- the state machine ---
  function standAtNode(n: YetiWaypoint, t: number): void {
    const ms = n.kind === 'rest' ? randIn(cfg.restMs[0], cfg.restMs[1]) : randIn(PAUSE_MS[0], PAUSE_MS[1]);
    standUntil = t + Math.round(ms);
    standAt(n, t);
    setMood('rest', standUntil);
  }
  function startLeg(to: YetiWaypoint, from: Vec2, t: number): void {
    target = to.id;
    const d = Math.hypot(to.x - from.x, to.z - from.z);
    leg = { fromX: from.x, fromZ: from.z, toX: to.x, toZ: to.z, startAt: t, endAt: t + Math.round((d / cfg.speed) * 1000) };
    if (d > 1e-6) yaw = yawFromDirection(to.x - from.x, to.z - from.z);
    setMood('walk', leg.endAt);
  }
  function rise(at: YetiWaypoint, t: number): void {
    phase = 'arriving';
    sinking = false;
    node = at.id;
    prevNode = null;
    target = null;
    strandedSince = null;
    interruptUntil = 0;
    riseAt = null;
    leg = { fromX: at.x, fromZ: at.z, toX: at.x, toZ: at.z, startAt: t, endAt: t + cfg.sinkMs };
    standUntil = leg.endAt;
    setMood('rest', leg.endAt);
    log(`[yeti] rises at ${at.id}`);
  }
  function startSink(t: number, then: YetiWaypoint | null): void {
    const p = poseNow(t);
    phase = 'leaving';
    sinking = true;
    target = null;
    interruptUntil = 0;
    riseAt = then?.id ?? null;
    leg = { fromX: p.x, fromZ: p.z, toX: p.x, toZ: p.z, startAt: t, endAt: t + cfg.sinkMs };
    setMood('rest', leg.endAt);
    log(`[yeti] sinks${node ? ` at ${node}` : ''}${then ? `, to rise at ${then.id}` : ''}`);
  }
  /** Roaming: the next leg from its node (rule M3), or stranded handling (M6). */
  function nextRoam(t: number): void {
    const here = node ? yetiWaypoint(node) : undefined;
    if (!here) return startSink(t, pickClearDen());
    let options = yetiNeighbours(here.id);
    if (options.length > 1 && prevNode) options = options.filter((o) => o !== prevNode);
    // Shuffle (injected random), then the first clear edge.
    const order = options.map((id) => ({ id, k: random() })).sort((a, b) => a.k - b.k);
    for (const o of order) {
      const w = yetiWaypoint(o.id);
      if (w && legClear(here, w)) {
        strandedSince = null;
        prevNode = here.id;
        startLeg(w, here, t);
        return;
      }
    }
    // Every edge blocked: try the one it came from too before calling itself stranded.
    if (prevNode && options.indexOf(prevNode) < 0) {
      const back = yetiWaypoint(prevNode);
      if (back && legClear(here, back)) {
        strandedSince = null;
        prevNode = here.id;
        startLeg(back, here, t);
        return;
      }
    }
    strandedSince ??= t;
    if (t - strandedSince >= cfg.strandedMs) {
      strandedSince = null;
      return startSink(t, pickClearDen());
    }
    standUntil = t + Math.round(randIn(PAUSE_MS[0], PAUSE_MS[1]));
    standAt(here, t);
    setMood('rest', standUntil);
  }
  /** Leaving: the first hop of the shortest clear route to a den (Dijkstra on the small graph); none → sink here. */
  function nextLeave(t: number): void {
    const here = node ? yetiWaypoint(node) : undefined;
    if (!here || here.kind === 'den') return startSink(t, null);
    const dist = new Map<string, number>([[here.id, 0]]);
    const first = new Map<string, string>();
    const open = new Set<string>([here.id]);
    while (open.size) {
      let cur = '';
      let best = Infinity;
      for (const id of open) if (dist.get(id)! < best) (best = dist.get(id)!), (cur = id);
      open.delete(cur);
      const cw = yetiWaypoint(cur)!;
      if (cw.kind === 'den') {
        const hop = first.get(cur);
        const w = hop ? yetiWaypoint(hop) : undefined;
        if (w) {
          prevNode = here.id;
          return startLeg(w, here, t);
        }
        break;
      }
      for (const nb of yetiNeighbours(cur)) {
        const nw = yetiWaypoint(nb)!;
        const d = best + Math.hypot(nw.x - cw.x, nw.z - cw.z);
        if (d < (dist.get(nb) ?? Infinity) && legClear(cw, nw)) {
          dist.set(nb, d);
          first.set(nb, cur === here.id ? nb : first.get(cur)!);
          open.add(nb);
        }
      }
    }
    startSink(t, null);
  }
  function arrive(t: number): void {
    const n = target ? yetiWaypoint(target) : undefined;
    target = null;
    if (!n) return startSink(t, null);
    node = n.id;
    if (phase === 'leaving') return nextLeave(t);
    standAtNode(n, t);
  }
  /** Cut the current leg where it is now and look somewhere for a while (notice, wave, startled). */
  function interrupt(t: number, m: YetiMood, face: Vec2, ms: number): void {
    const p = poseNow(t);
    if (phase !== 'arriving') standAt(p, t);
    const d = Math.hypot(face.x - p.x, face.z - p.z);
    if (d > 1e-3) yaw = yawFromDirection(face.x - p.x, face.z - p.z);
    interruptUntil = t + ms;
    if (m === mood) moodSeq++; // a new gesture of the same kind still restarts on clients
    setMood(m, interruptUntil);
    emit(t);
  }
  function resume(t: number): void {
    interruptUntil = 0;
    if (phase === 'arriving') return setMood('rest', leg.endAt);
    const p = poseNow(t);
    if (target) {
      const w = yetiWaypoint(target);
      if (w) return startLeg(w, p, t);
    }
    if (phase === 'leaving') return nextLeave(t);
    if (t >= standUntil) return nextRoam(t);
    setMood('rest', standUntil);
  }
  function startLeaving(t: number): void {
    if (phase === 'arriving') return startSink(t, null);
    phase = 'leaving';
    if (interruptUntil) return;
    if (!target) nextLeave(t);
  }

  /** The nearest player it has not noticed lately (rule I1), across every room. */
  function noticeCandidate(t: number, at: Vec2): { ctx: RoomContext; pos: Vec2; pid: string } | null {
    let best: { ctx: RoomContext; pos: Vec2; pid: string } | null = null;
    let bestD: number = cfg.noticeRange;
    for (const ctx of rooms) {
      const sids = ctx.sessionIds();
      const n = Math.min(sids.length, CONFIG.network.maxClientsPerRoom);
      for (let i = 0; i < n; i++) {
        const p = ctx.getPlayer(sids[i]!);
        if (!p || (p.level ?? 0) !== 0) continue;
        const d = Math.hypot(p.x - at.x, p.z - at.z);
        if (d > bestD) continue;
        const pid = p.profileId || sids[i]!;
        const last = noticed.get(pid);
        if (last !== undefined && t - last < cfg.noticePerPlayerMs) continue;
        if (!snowOutdoors(building.index, { x: p.x, z: p.z, level: 0 })) continue;
        bestD = d;
        best = { ctx, pos: { x: p.x, z: p.z }, pid };
      }
    }
    return best;
  }

  function step(): void {
    const t = now();
    lastStep = t;
    const want = wantPresent();
    present = want;
    if (phase === 'absent') {
      if (!want || t < retryAt) return;
      const at = (riseAt ? yetiWaypoint(riseAt) : null) ?? pickClearDen();
      if (!at) {
        retryAt = t + ABSENT_RETRY_MS;
        if (t - lastNoDenLog >= HOUR) {
          lastNoDenLog = t;
          log('[yeti] no den is clear; it stays away and tries again in 10 minutes');
        }
        return;
      }
      rise(at, t);
      return emit(t);
    }
    const before = version;
    const sentKey = () => `${phase}|${mood}|${moodSeq}|${leg.startAt}|${leg.endAt}|${leg.fromX}|${leg.toX}|${moodUntil}|${sinking}`;
    const k0 = sentKey();
    if (!want && phase !== 'leaving') startLeaving(t);
    if (sinking) {
      if (t >= leg.endAt) {
        const then = riseAt;
        phase = 'absent';
        sinking = false;
        node = null;
        target = null;
        prevNode = null;
        log('[yeti] gone into the snow');
        if (then && wantPresent()) {
          const w = yetiWaypoint(then);
          if (w) rise(w, t);
        } else riseAt = then;
        return emit(t);
      }
    } else if (interruptUntil) {
      if (t >= interruptUntil) resume(t);
    } else if (phase === 'arriving') {
      if (t >= leg.endAt) {
        phase = 'roaming';
        // Up: it rests a while at a rest waypoint (an admin goTo, M3), else pauses before walking out of its den.
        const n = node ? yetiWaypoint(node) : undefined;
        if (n) standAtNode(n, t);
      }
    } else if (target) {
      if (t >= leg.endAt) arrive(t);
    } else if (phase === 'leaving') {
      nextLeave(t);
    } else if (t >= standUntil) {
      nextRoam(t);
    }
    // Rule I1: notice someone near (walking or resting only, roaming only, at most once per noticeGapMs).
    if (phase === 'roaming' && !interruptUntil && !sinking && (mood === 'walk' || mood === 'rest') && t - lastNoticeAt >= cfg.noticeGapMs) {
      const at = poseNow(t);
      const c = noticeCandidate(t, at);
      if (c) {
        lastNoticeAt = t;
        noticed.set(c.pid, t);
        interrupt(t, 'curious', c.pos, cfg.noticeMs);
      }
    }
    if (version === before && sentKey() !== k0) emit(t);
    // Memory-only maps stay small.
    if (noticed.size > 512) for (const [k, v] of noticed) if (t - v >= cfg.noticePerPlayerMs) noticed.delete(k);
    if (waveBy.size > 512) for (const [k, v] of waveBy) if (t - v >= cfg.wavePerProfileMs) waveBy.delete(k);
  }

  // --- boot (rule M7): nothing is stored; if present now, it rests at the hashed rest waypoint ---
  {
    const t = now();
    if (wantPresent()) {
      const rests = YETI_WAYPOINTS.filter((w) => w.kind === 'rest');
      const start = hashString(`${seed}|yeti|${Math.floor(t / HOUR)}`) % rests.length;
      let chosen: YetiWaypoint | null = null;
      for (let i = 0; i < rests.length && !chosen; i++) {
        const w = rests[(start + i) % rests.length]!;
        if (spotClearNow(w)) chosen = w;
      }
      if (chosen) {
        present = true;
        phase = 'roaming';
        node = chosen.id;
        yaw = Math.round(random() * 628) / 100 - Math.PI;
        standAtNode(chosen, t);
        emit(t);
        log(`[yeti] present at boot: resting at ${chosen.id}`);
      } else {
        present = true;
        log('[yeti] present at boot but no rest waypoint is clear; it will rise at a den');
      }
    } else log(`[yeti] absent at boot (enabled=${enabled ? 'on' : 'off'} force=${force() ?? 'none'})`);
  }

  // --- rooms and messages ---
  function route(ctx: RoomContext): void {
    if (routed.has(ctx)) return;
    const room = matchMaker.getLocalRoomById(ctx.roomId);
    if (!room) return;
    routed.add(ctx);
    room.onMessage(C2S.yeti, (client: { sessionId: string }, raw: unknown) => {
      try {
        service.handleAction(ctx, client.sessionId, raw);
      } catch (err) {
        console.error('[yeti] action failed', err);
        ctx.error(client.sessionId, 'internal', 'Something went wrong', C2S.yeti);
      }
    });
  }
  function syncRoom(ctx: RoomContext): void {
    if (roomVersion.get(ctx) === version) return;
    roomVersion.set(ctx, version);
    ctx.broadcast(S2C.yeti, payload);
  }
  function answer(ctx: RoomContext, sid: string, p: YetiResultPayload): void {
    ctx.send(sid, S2C.yetiResult, p);
  }
  function refuse(ctx: RoomContext, sid: string, code: YetiRefusal): void {
    answer(ctx, sid, { action: 'wave', ok: false, reason: code, text: YETI_TEXT.refusals[code] });
  }
  /** Present and visible (not absent, not sinking). */
  const visible = () => phase !== 'absent' && !sinking;

  const target_: YetiSnowTarget = {
    position() {
      if (!visible()) return null;
      return poseNow(now());
    },
    hit(ctx, sid) {
      if (!visible()) return;
      const t = now();
      const me = ctx.getPlayer(sid);
      if (!me) return;
      const at = poseNow(t);
      interrupt(t, 'startled', { x: me.x, z: me.z }, cfg.startledMs);
      if (!YETI_RULES.flurryBack || !deps.snowplay) return;
      if (t - lastFlurryAt < cfg.flurryGapMs) return;
      if (Math.hypot(me.x - at.x, me.z - at.z) > cfg.flurryRange) return;
      if (deps.snowplay.flurry(ctx, sid, at)) lastFlurryAt = t;
    },
  };

  /** Tick-cost counters (µs). */
  const cost = { ticks: 0, tickSumUs: 0, tickPeakUs: 0, steps: 0, stepSumUs: 0, stepPeakUs: 0, since: Date.now() };
  const service: YetiService = {
    enabled,
    current: () => payload,
    sendTo(ctx, sid) {
      if (!ctx.getPlayer(sid)) return;
      ctx.send(sid, S2C.yeti, payload);
    },
    snowTarget: () => target_,
    adminState: () => ({
      payload,
      force: adminForce,
      envForce,
      enabled,
      node,
      target,
      stranded: strandedSince,
      lastWaveAt: Number.isFinite(lastWaveAt) ? lastWaveAt : null,
      cost: {
        ticks: cost.ticks,
        tickAvgUs: cost.ticks ? Math.round((cost.tickSumUs / cost.ticks) * 10) / 10 : 0,
        tickMaxUs: Math.round(cost.tickPeakUs * 10) / 10,
        steps: cost.steps,
        stepAvgUs: cost.steps ? Math.round((cost.stepSumUs / cost.steps) * 10) / 10 : 0,
        stepMaxUs: Math.round(cost.stepPeakUs * 10) / 10,
        sinceMs: cost.since,
      },
    }),
    resetCost() {
      Object.assign(cost, { ticks: 0, tickSumUs: 0, tickPeakUs: 0, steps: 0, stepSumUs: 0, stepPeakUs: 0, since: Date.now() });
    },
    setAdmin(o) {
      if (o.goTo !== undefined && !yetiWaypoint(o.goTo)) throw new Error(`unknown waypoint ${o.goTo}`);
      if (o.force !== undefined) adminForce = o.force;
      const t = now();
      if (o.goTo !== undefined) {
        const w = yetiWaypoint(o.goTo)!;
        if (phase === 'absent') {
          riseAt = w.id;
          retryAt = 0;
        } else startSink(t, w);
        emit(t);
      }
      log(`[yeti] admin: force=${adminForce ?? 'none'}${o.goTo ? ` goTo=${o.goTo}` : ''}`);
      step();
      return service.adminState();
    },
    step,
    handleAction(ctx, sid, raw) {
      const me = ctx.getPlayer(sid);
      const pid = me?.profileId || ctx.getProfile(sid)?.id;
      if (!me || !pid) return;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw) || (raw as { action?: unknown }).action !== 'wave') return refuse(ctx, sid, 'bad_request');
      // Only an empty token bucket is a moderation strike (repeated ones auto-mute chat). Every later refusal
      // (absent, indoors, too_far, and `busy`: the global gap or the per-profile cooldown) answers quietly:
      // the client mirrors these limits (shared `yetiWaveWaitMs`), so a real player never earns a strike.
      const wait = limiter.take(pid, 'yeti');
      if (wait > 0) {
        ctx.send(sid, S2C.rateLimited, { action: C2S.yeti, retryInMs: Math.max(1, Math.ceil(wait)) });
        moderation.noteRateLimited(ctx, sid, C2S.yeti);
        return refuse(ctx, sid, 'rate_limited');
      }
      if (!visible() || phase === 'leaving') return refuse(ctx, sid, 'absent');
      if ((me.level ?? 0) !== 0 || !snowOutdoors(building.index, { x: me.x, z: me.z, level: 0 })) return refuse(ctx, sid, 'indoors');
      const t = now();
      const at = poseNow(t);
      const d = Math.hypot(me.x - at.x, me.z - at.z);
      if (d > cfg.waveRange) return refuse(ctx, sid, 'too_far');
      const mine = waveBy.get(pid);
      if (t - lastWaveAt < cfg.waveGapMs || (mine !== undefined && t - mine < cfg.wavePerProfileMs)) return refuse(ctx, sid, 'busy');
      lastWaveAt = t;
      waveBy.set(pid, t);
      interrupt(t, 'wave', { x: me.x, z: me.z }, cfg.waveMs);
      syncRoom(ctx);
      // Rule I3: the once-only keepsake, in the waver's own profile.
      const prof = ctx.getProfile(sid);
      if (d <= cfg.keepsakeRange && prof && !prof.inventory.includes('yeti_tuft')) {
        prof.inventory.push('yeti_tuft');
        void ctx.saveProfile(sid).catch((err: unknown) => console.error('[yeti] keepsake save failed', err));
        ctx.send(sid, S2C.profile, toProfileSummary(prof));
        return answer(ctx, sid, { action: 'wave', ok: true, text: YETI_TEXT.keepsake, keepsake: true });
      }
      answer(ctx, sid, { action: 'wave', ok: true, text: YETI_TEXT.waved });
    },

    onRoomCreate(ctx) {
      rooms.add(ctx);
      roomVersion.set(ctx, version);
    },
    onRoomDispose(ctx) {
      rooms.delete(ctx);
      roomVersion.delete(ctx);
    },
    onPlayerPreJoin(ctx) {
      route(ctx);
    },
    onPlayerJoin(ctx, sid) {
      route(ctx);
      service.sendTo(ctx, sid);
    },
    tick(ctx) {
      const t0 = performance.now();
      if (!rooms.has(ctx)) {
        rooms.add(ctx);
      }
      const t = now();
      if (t - lastStep >= cfg.stepMs || t < lastStep) {
        const s0 = performance.now();
        step();
        const us = (performance.now() - s0) * 1000;
        cost.steps++;
        cost.stepSumUs += us;
        if (us > cost.stepPeakUs) cost.stepPeakUs = us;
      }
      syncRoom(ctx);
      const us = (performance.now() - t0) * 1000;
      cost.ticks++;
      cost.tickSumUs += us;
      if (us > cost.tickPeakUs) cost.tickPeakUs = us;
    },
  };
  return service;
}
