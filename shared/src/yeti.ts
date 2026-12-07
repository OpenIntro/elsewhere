/**
 * Brief YT: the wild snow yeti. One creature of the world (never a player), simulated once per process by
 * the server (server/src/yeti) and drawn by every client from the same leg, so everyone sees it in the same
 * place at the same server time.
 *
 * This file holds the wire types and the pure rules both sides use:
 *  - `YETI_WAYPOINTS` / `YETI_EDGES`: where it may stand and walk (the Woods, the wild land towards The
 *    Unknown, the Cove Meadow) and its two dens. Unit-tested against `yetiSpotClear` / `yetiLegClearStatic`.
 *  - `yetiPoseAt`: where it is on its current leg at a server time (linear, clamped).
 *  - `yetiSpotClear` / `yetiLegClearStatic`: the static world only (terrain, static colliders, interiors,
 *    town buildings and their door aprons, town locations). Built pieces are checked by the server at
 *    every leg start (CONFIG.yeti.pieceMargin), not here.
 *  - `yetiShouldBePresent`: the presence rule with hysteresis (rule P).
 *
 * It has no collider, takes part in no movement, placement or navigation, and is never in any count.
 */
import { CONFIG } from './config.js';
import { createCollisionWorld, isWalkable, type CollisionWorld } from './collision.js';
import { yawFromDirection, type Vec2 } from './math.js';
import type { Season, WeatherKind } from './weather.js';
import { isGroundWalkable } from './world/ground.js';
import { interiorAt, protectedZoneAt } from './world/interiors.js';
import { getLocation, type LocationId } from './world/locations.js';

/**
 * Owner switches (one line each; the owner has not confirmed these yet, needs-owner items 4 and 5):
 *  - `winterOnly`: true = it appears only in winter while snow lies or falls (rule P); false = all year.
 *  - `flurryBack`: true = a snowball hit makes it kick a harmless flurry back at the thrower (I4); false = it
 *    is only startled.
 */
export const YETI_RULES = { winterOnly: true, flurryBack: true } as const;

export type YetiMood = 'walk' | 'rest' | 'curious' | 'wave' | 'startled';
export type YetiPhase = 'absent' | 'arriving' | 'roaming' | 'leaving';
export interface YetiWaypoint {
  id: string;
  x: number;
  z: number;
  kind: 'den' | 'roam' | 'rest';
}

/**
 * The yeti's waypoints. Placed in the Woods' wild interior (off the Fern Loop), on the slope between the
 * Woods and The Unknown (outside the stone ring, well away from the arch) and on the Cove Meadow's open
 * grass, plus two dens: the far (north-west) side of the Woods and the Cove Meadow's headland end.
 * A `rest` waypoint (where it lingers 30-90 s) has no usable thing within keepsakeRange + that thing's
 * radius, so a player close enough to wave is never offered a "Use" prompt instead; the Woods' leafy
 * spots are all near something, so they are `roam` (short pauses) and the Woods' rests are on the open
 * slope towards The Unknown.
 */
export const YETI_WAYPOINTS: readonly YetiWaypoint[] = [
  // The Woods (its den on the far, western side).
  { id: 'den_woods', x: -48, z: -24, kind: 'den' },
  { id: 'woods_glen', x: -45, z: -29, kind: 'roam' },
  { id: 'woods_fern', x: -44, z: -22, kind: 'roam' },
  { id: 'woods_deep', x: -36, z: -33, kind: 'roam' },
  { id: 'woods_heart', x: -34, z: -25, kind: 'roam' },
  { id: 'woods_east', x: -24, z: -36, kind: 'roam' },
  { id: 'trail_fork', x: -18, z: -36, kind: 'roam' },
  // The wild land between the Woods and The Unknown (outside the stone ring, away from the arch).
  { id: 'old_trail', x: -11, z: -38, kind: 'roam' },
  { id: 'stones_slope', x: -8, z: -44, kind: 'roam' },
  { id: 'stones_rest', x: -6, z: -51, kind: 'rest' },
  { id: 'stones_north', x: -12, z: -51, kind: 'roam' },
  { id: 'glade_edge', x: -22, z: -52, kind: 'roam' },
  { id: 'stones_west', x: -23, z: -62, kind: 'rest' },
  // A glade at the Woods' southern edge (few trees on the camera's side: it is easy to see there).
  { id: 'woods_glade', x: -29, z: -49, kind: 'roam' },
  // Cove Meadow (its den at the headland end, away from the trail).
  { id: 'den_cove', x: -51, z: 59, kind: 'den' },
  { id: 'cove_south', x: -59, z: 56, kind: 'rest' },
  { id: 'cove_west', x: -65, z: 48, kind: 'roam' },
  { id: 'cove_mid', x: -55, z: 44, kind: 'rest' },
  { id: 'cove_north', x: -62, z: 35, kind: 'rest' },
  { id: 'cove_east', x: -43, z: 48, kind: 'roam' },
];

/** Undirected edges by waypoint id; every edge passes the static clearance test (unit-tested). */
export const YETI_EDGES: readonly (readonly [string, string])[] = [
  ['den_woods', 'woods_glen'],
  ['den_woods', 'woods_fern'],
  ['woods_fern', 'woods_deep'],
  ['woods_deep', 'woods_heart'],
  ['woods_deep', 'woods_east'],
  ['woods_east', 'trail_fork'],
  ['trail_fork', 'old_trail'],
  ['old_trail', 'stones_slope'],
  ['stones_slope', 'stones_rest'],
  ['stones_slope', 'stones_north'],
  ['stones_rest', 'stones_north'],
  ['stones_north', 'glade_edge'],
  ['glade_edge', 'stones_west'],
  ['glade_edge', 'woods_glade'],
  ['den_cove', 'cove_south'],
  ['cove_south', 'cove_west'],
  ['cove_west', 'cove_mid'],
  ['cove_mid', 'cove_north'],
  ['cove_mid', 'cove_east'],
  ['cove_east', 'den_cove'],
  ['cove_north', 'cove_west'],
];

export interface YetiPayload {
  phase: YetiPhase;
  /** The current leg (from == to while standing). Server ms. */
  fromX: number;
  fromZ: number;
  toX: number;
  toZ: number;
  startAt: number;
  endAt: number;
  /** Facing while standing (rad, the world's yaw convention); while walking clients face along the leg. */
  yaw: number;
  mood: YetiMood;
  /** Increments on every mood change (clients restart the gesture). */
  moodSeq: number;
  /** Server ms when the mood ends (the server sends the next payload then). */
  moodUntil: number;
  /** Server ms this payload was made. */
  serverTime: number;
  /**
   * Optional (YT's own addition): true while it sinks into the snow (phase `leaving`, standing, over
   * startAt..endAt). Absent = not sinking. While `arriving` it rises over startAt..endAt.
   */
  sinking?: boolean;
}
export interface YetiActionPayload {
  action: 'wave';
}
export type YetiRefusal = 'bad_request' | 'absent' | 'indoors' | 'too_far' | 'busy' | 'rate_limited';
export interface YetiResultPayload {
  action: 'wave';
  ok: boolean;
  reason?: YetiRefusal;
  text: string;
  keepsake?: boolean;
}

/** The answer texts. */
export const YETI_TEXT = {
  waved: 'The yeti waves back.',
  keepsake: 'The yeti waves back, and a tuft of white fur drifts down to you.',
  refusals: {
    bad_request: 'That didn’t work.',
    absent: 'The yeti isn’t around right now.',
    indoors: 'The yeti can’t see you from in here.',
    too_far: 'The yeti is too far away to see you wave.',
    busy: 'The yeti is looking at someone else.',
    rate_limited: 'Easy — give it a moment.',
  } satisfies Record<YetiRefusal, string>,
} as const;

/** The creature label's words (never a player's name tag). */
export const YETI_LABEL = { name: 'Snow yeti', badge: 'wild' } as const;

/** An absent payload (the initial state; clients draw nothing). */
export function yetiAbsentPayload(serverTime: number, moodSeq = 0): YetiPayload {
  return { phase: 'absent', fromX: 0, fromZ: 0, toX: 0, toZ: 0, startAt: serverTime, endAt: serverTime, yaw: 0, mood: 'rest', moodSeq, moodUntil: serverTime, serverTime };
}

/** Pure: where the yeti stands at `nowMs` on its leg (linear, clamped), and its facing. */
export function yetiPoseAt(p: YetiPayload, nowMs: number): { x: number; z: number; yaw: number; moving: boolean } {
  const dx = p.toX - p.fromX;
  const dz = p.toZ - p.fromZ;
  const len = Math.hypot(dx, dz);
  const span = p.endAt - p.startAt;
  if (len < 1e-6 || !(span > 0)) {
    const done = len < 1e-6 || nowMs >= p.endAt;
    return done ? { x: p.toX, z: p.toZ, yaw: p.yaw, moving: false } : { x: p.fromX, z: p.fromZ, yaw: p.yaw, moving: false };
  }
  const t = Math.min(1, Math.max(0, (nowMs - p.startAt) / span));
  const moving = nowMs >= p.startAt && nowMs < p.endAt;
  return { x: p.fromX + dx * t, z: p.fromZ + dz * t, yaw: moving ? yawFromDirection(dx, dz) : p.yaw, moving };
}

/** Pure: 0..1 how far it has risen out of (arriving) or sunk into (leaving, standing) the snow; 1 = fully up. */
export function yetiEmergence(p: YetiPayload, nowMs: number): number {
  if (p.phase === 'absent') return 0;
  const rising = p.phase === 'arriving';
  const sinking = p.phase === 'leaving' && p.sinking === true;
  if (!rising && !sinking) return 1;
  const span = Math.max(1, p.endAt - p.startAt);
  const t = Math.min(1, Math.max(0, (nowMs - p.startAt) / span));
  return rising ? t : 1 - t;
}

/** Town locations the yeti keeps out of (radius + YETI_TOWN_MARGIN). */
export const YETI_TOWN_LOCATIONS: readonly LocationId[] = ['town_square', 'cafe', 'general_store', 'residential', 'town_hall', 'workshop', 'waterfront'];
export const YETI_TOWN_MARGIN = 4;
/** Clearance from town buildings and door aprons (m). */
export const YETI_BUILDING_MARGIN = 4;
/** `rest` waypoints keep at least this far from the edge of every path (m). */
export const YETI_REST_PATH_MARGIN = 3;

let staticWorld: CollisionWorld | null = null;
/** The static island only (its own empty dynamic layer: built pieces never count here). */
function yetiStaticWorld(): CollisionWorld {
  if (!staticWorld) staticWorld = createCollisionWorld();
  return staticWorld;
}

/** Pure: is a point fine for the yeti (static world only): walkable at CONFIG.yeti.radius, outdoors, clear of town buildings and door aprons. */
export function yetiSpotClear(p: Vec2): boolean {
  if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) return false;
  const r = CONFIG.yeti.radius;
  if (!isWalkable(p, r, yetiStaticWorld())) return false;
  // Its whole footprint on land (not half over the water at a shore).
  for (const [ox, oz] of [[r, 0], [-r, 0], [0, r], [0, -r]] as const) if (!isGroundWalkable({ x: p.x + ox, z: p.z + oz })) return false;
  if (interiorAt(p, 2) !== null) return false;
  if (protectedZoneAt(p, YETI_BUILDING_MARGIN) !== null) return false;
  for (const id of YETI_TOWN_LOCATIONS) {
    const l = getLocation(id);
    if (Math.hypot(p.x - l.center.x, p.z - l.center.z) <= l.radius + YETI_TOWN_MARGIN) return false;
  }
  return true;
}

/** The points a leg is checked at: both ends and every `CONFIG.yeti.sampleStepM` between. */
export function yetiLegSamples(a: Vec2, b: Vec2): Vec2[] {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const n = Math.max(1, Math.ceil(len / CONFIG.yeti.sampleStepM));
  const out: Vec2[] = [];
  for (let i = 0; i <= n; i++) out.push({ x: a.x + ((b.x - a.x) * i) / n, z: a.z + ((b.z - a.z) * i) / n });
  return out;
}

/** Pure: the static part of a leg check (samples every CONFIG.yeti.sampleStepM). */
export function yetiLegClearStatic(a: Vec2, b: Vec2): boolean {
  for (const s of yetiLegSamples(a, b)) if (!yetiSpotClear(s)) return false;
  return true;
}

/** Pure: the presence rule with hysteresis (section YT, rule P). */
export function yetiShouldBePresent(was: boolean, w: { season: Season; kind: WeatherKind; snowCover: number }, force: 'on' | 'off' | null, enabled: boolean): boolean {
  if (!enabled) return false;
  if (force === 'on') return true;
  if (force === 'off') return false;
  if (!YETI_RULES.winterOnly) return true;
  const snowOnGround = w.snowCover >= CONFIG.weather.snowmanMinCover;
  const snowGone = !snowOnGround && w.snowCover < CONFIG.weather.meltBelowCover;
  const snowing = w.kind === 'snow';
  if (w.season !== 'winter') return false;
  if (snowOnGround || snowing) return true;
  if (snowGone) return false;
  return was;
}

const BY_ID = new Map(YETI_WAYPOINTS.map((w) => [w.id, w]));
/** A waypoint by id (undefined for unknown ids). */
export function yetiWaypoint(id: string): YetiWaypoint | undefined {
  return BY_ID.get(id);
}
/** Neighbours of a waypoint (by id). */
export function yetiNeighbours(id: string): string[] {
  const out: string[] = [];
  for (const [a, b] of YETI_EDGES) {
    if (a === id) out.push(b);
    else if (b === id) out.push(a);
  }
  return out;
}

// --- The client's mirror of the server's wave limits (combined QA rework) ---------------------------------

/**
 * A client never sends a wave the server would count against the player: not while its last wave is
 * unanswered, not while the yeti is (as far as this client knows) busy answering someone or inside the
 * global gap, not inside its own per-profile gap, and never faster than the server's `CONFIG.rateLimits.yeti`
 * bucket refills. The client's bucket starts empty and refills at `refillFactor` of the server's rate, so it
 * never holds a token the server's bucket lacks when the wave arrives (network jitter < 10% of the gap).
 * While it waits, the prompt says "Not yet" and E / the action button send nothing. A scripted client that
 * ignores this is still refused `rate_limited` by the server (and only those refusals are moderation strikes).
 */
export const YETI_WAVE_CLIENT = { refillFactor: 0.9, answerTimeoutMs: 5000 } as const;

export interface YetiWaveGate {
  /** Tokens at `at` (client ms). */
  tokens: number;
  at: number;
  /** Client ms the last wave went out while no answer has come back (null: answered). */
  pendingSince: number | null;
  /** Client ms until which this player's own per-profile gap runs (after an answered wave). */
  mineUntil: number;
  /** Server ms until which the yeti is busy (the global gap after the last wave this client knows of). */
  busyUntilServer: number;
  /** Client ms to hold off after a `busy` or `rate_limited` answer. */
  holdUntil: number;
}

/** A fresh gate (page load): an empty bucket, so the first wave waits one refill. */
export function yetiWaveGateNew(t: number): YetiWaveGate {
  return { tokens: 0, at: t, pendingSince: null, mineUntil: 0, busyUntilServer: 0, holdUntil: 0 };
}

const clientRefillPerMs = (): number => (CONFIG.rateLimits.yeti.refillPerSecond * YETI_WAVE_CLIENT.refillFactor) / 1000;
function gateTokens(g: YetiWaveGate, t: number): number {
  return Math.min(CONFIG.rateLimits.yeti.capacity, g.tokens + Math.max(0, t - g.at) * clientRefillPerMs());
}

/** The server ms until which a payload says the yeti is busy with a wave (0 when it says nothing). */
export function yetiBusyUntil(p: YetiPayload | null): number {
  return p && p.phase !== 'absent' && p.mood === 'wave' ? p.moodUntil - CONFIG.yeti.waveMs + CONFIG.yeti.waveGapMs : 0;
}

/** Ms until this client may send a wave (0: now). `t` client ms, `serverMs` the server clock, `p` the latest payload. */
export function yetiWaveWaitMs(g: YetiWaveGate, t: number, serverMs: number, p: YetiPayload | null): number {
  let wait = 0;
  if (g.pendingSince !== null && t - g.pendingSince < YETI_WAVE_CLIENT.answerTimeoutMs) wait = Math.max(wait, g.pendingSince + YETI_WAVE_CLIENT.answerTimeoutMs - t);
  const tokens = gateTokens(g, t);
  if (tokens < 1) wait = Math.max(wait, (1 - tokens) / clientRefillPerMs());
  wait = Math.max(wait, g.mineUntil - t, g.holdUntil - t, Math.max(g.busyUntilServer, yetiBusyUntil(p)) - serverMs);
  return Math.max(0, Math.ceil(wait));
}

/** The gate after sending a wave at `t` (only when `yetiWaveWaitMs` said 0). */
export function yetiWaveGateSent(g: YetiWaveGate, t: number): YetiWaveGate {
  return { ...g, tokens: Math.max(0, gateTokens(g, t) - 1), at: t, pendingSince: t };
}

/** The gate after the server's answer to a wave (`t` client ms, `serverMs` the server clock). */
export function yetiWaveGateAnswered(g: YetiWaveGate, t: number, serverMs: number, r: { ok: boolean; reason?: string }): YetiWaveGate {
  const out: YetiWaveGate = { ...g, pendingSince: null };
  if (r.ok) {
    out.mineUntil = t + CONFIG.yeti.wavePerProfileMs;
    out.busyUntilServer = serverMs + CONFIG.yeti.waveGapMs;
  } else if (r.reason === 'busy') {
    out.holdUntil = t + CONFIG.yeti.waveGapMs;
  } else if (r.reason === 'rate_limited') {
    // The server's bucket is empty: start ours empty too, and wait one full refill.
    out.tokens = 0;
    out.at = t;
    out.holdUntil = t + Math.ceil(1000 / CONFIG.rateLimits.yeti.refillPerSecond);
  }
  return out;
}
