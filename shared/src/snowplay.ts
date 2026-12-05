/**
 * Brief SF: snowball fights (both players opt in). The wire types and the pure rules the server decides
 * throws with (and the client uses only to pick a target and to hide the button where nothing is possible):
 *
 *  - `snowOutdoors`: not in a town interior (`interiorAt`), not inside a built enclosure (`enclosureAt`),
 *    on the ground storey (`level === 0`).
 *  - `snowballLineClear`: the cheap line of sight. Blocked by a town building's footprint (the
 *    PROTECTED_ZONES of kind 'building'), by a built enclosure (the segment sampled every 1 m) and by the
 *    collider boxes of level-0 solid pieces at least `SNOWBALL_BLOCK_HEIGHT` tall (walls, pillars, lamps…).
 *    Building footprints and tall colliders are tested against the whole segment exactly (a 0.24 m wall can
 *    never fall between two 1 m samples); low pieces (benches, crates, fences, half walls) never block: a
 *    snowball arcs over them.
 *  - `snowballFlightMs`: how long a throw flies (the hit is decided at the throw; this is only for drawing).
 *
 * Nothing here stores anything: snowballs never touch pieces, snowmen, positions or profiles.
 */
import { PIECES, WALL_KINDS, pieceColliders, type PieceIndex, type PieceLike } from './building.js';
import { enclosureAt } from './buildEnclosure.js';
import { CONFIG } from './config.js';
import type { Vec2 } from './math.js';
import { PROTECTED_ZONES, interiorAt, zoneLocal, type RectZone } from './world/interiors.js';

export type SnowballTarget = { kind: 'player'; sessionId: string } | { kind: 'yeti' };
export interface SnowPlayPayload {
  on: boolean;
}
export interface SnowballPayload {
  target: SnowballTarget;
}
export type SnowballRefusal = 'bad_request' | 'no_snow' | 'not_playing' | 'unavailable' | 'indoors' | 'too_far' | 'line' | 'muted' | 'rate_limited' | 'no_target';
export interface SnowballResultPayload {
  action: 'snowPlay' | 'snowball';
  ok: boolean;
  reason?: SnowballRefusal;
  text: string;
  /** snowPlay: the switch as the server now holds it. */
  on?: boolean;
}
export interface SnowPlayersPayload {
  sessionIds: string[];
  /** SNOWPLAY_ENABLED is off on this server: clients hide the pill and the button. Absent = on. */
  paused?: boolean;
}
/** One throw. `from` / `to` are session ids or 'yeti'. Positions are the server's at the throw. */
export interface SnowballEvent {
  id: number;
  from: string;
  to: string;
  fx: number;
  fz: number;
  tx: number;
  tz: number;
  /** Server ms of the throw and of the landing (the hit is decided at the throw). */
  at: number;
  landsAt: number;
  /** true: the yeti's snow flurry back at a thrower (YT), drawn as a spray, never counted. */
  flurry?: boolean;
}

/** The answer texts (one per refusal). A block and "not playing" share one neutral text (rule 5). */
export const SNOWBALL_REFUSAL_TEXT: Readonly<Record<SnowballRefusal, string>> = {
  bad_request: 'That didn’t work.',
  no_snow: 'There isn’t enough snow on the ground for snowballs.',
  not_playing: 'Switch Snow play on to throw snowballs.',
  unavailable: 'You can’t throw a snowball at them right now.',
  indoors: 'Snowballs are for outdoors.',
  too_far: 'They’re too far away to reach.',
  line: 'Something’s in the way.',
  muted: 'You can’t throw snowballs while you’re muted.',
  rate_limited: 'Easy — catch your breath first.',
  no_target: 'There’s nobody there to throw at.',
};

/** Level-0 solid pieces at least this tall block a throw (walls, doorway posts, pillars, lamps). */
export const SNOWBALL_BLOCK_HEIGHT = 1.8;
/** The segment is sampled this often for the enclosure test (m). */
export const SNOWBALL_SAMPLE_M = 1;

/** Pure: is `p` outdoors for snow play (not in a town interior, not in a built enclosure, ground storey)? */
export function snowOutdoors<P extends PieceLike>(index: PieceIndex<P>, p: { x: number; z: number; level?: number }): boolean {
  if ((p.level ?? 0) !== 0) return false;
  if (interiorAt(p)) return false;
  return !enclosureAt(index, { x: p.x, z: p.z });
}

/** Does the segment a→b cross (or touch) the oriented rectangle `z`? (Slab test in the zone's frame.) */
export function segmentHitsZone(z: RectZone, a: Vec2, b: Vec2): boolean {
  const la = zoneLocal(z, a);
  const lb = zoneLocal(z, b);
  let t0 = 0;
  let t1 = 1;
  const axes: [number, number, number][] = [
    [la.x, lb.x - la.x, z.halfWidth],
    [la.z, lb.z - la.z, z.halfDepth],
  ];
  for (const [p, d, h] of axes) {
    if (Math.abs(d) < 1e-9) {
      if (p < -h || p > h) return false;
      continue;
    }
    let u0 = (-h - p) / d;
    let u1 = (h - p) / d;
    if (u0 > u1) [u0, u1] = [u1, u0];
    t0 = Math.max(t0, u0);
    t1 = Math.min(t1, u1);
    if (t0 > t1) return false;
  }
  return true;
}

const TOWN_BUILDINGS: readonly RectZone[] = PROTECTED_ZONES.filter((z) => z.kind === 'building');

/** Pure: the cheap line-of-sight test (section SF, rule 4). */
export function snowballLineClear<P extends PieceLike>(index: PieceIndex<P>, a: Vec2, b: Vec2): boolean {
  for (const z of TOWN_BUILDINGS) if (segmentHitsZone(z, a, b)) return false;
  const box = { minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minZ: Math.min(a.z, b.z), maxZ: Math.max(a.z, b.z) };
  const near = index.query(box, 0.5);
  for (const p of near) {
    if (p.level !== 0) continue;
    const d = PIECES[p.kind];
    if (!d.solid || d.h < SNOWBALL_BLOCK_HEIGHT) continue;
    for (const c of pieceColliders(p)) {
      if (segmentHitsZone({ center: { x: c.x, z: c.z }, halfWidth: c.halfWidth, halfDepth: c.halfDepth, yaw: c.yaw }, a, b)) return false;
    }
  }
  // Built enclosures (a room's open doorway lets a straight line in; a throw still may not cross the room).
  // Only worth sampling when there are walls anywhere near the segment.
  const walls = index.query(box, 12).some((p) => p.level === 0 && WALL_KINDS.includes(p.kind));
  if (walls) {
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.max(1, Math.ceil(len / SNOWBALL_SAMPLE_M));
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (enclosureAt(index, { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })) return false;
    }
  }
  return true;
}

/** Pure: flight time for a distance (CONFIG.snowplay.flightBaseMs + flightPerMetreMs × d). */
export function snowballFlightMs(d: number): number {
  const m = Number.isFinite(d) ? Math.max(0, d) : 0;
  return Math.round(CONFIG.snowplay.flightBaseMs + CONFIG.snowplay.flightPerMetreMs * m);
}

/**
 * The client's mirror of the server's three pace limits (cycle 09 QA rework): the per-profile `snowball`
 * bucket (CONFIG.rateLimits.snowball), `minIntervalMs` between two throws and `perTargetPerMinute` at one
 * target. A real client asks `waitMs(target)` before sending and does not send while it is > 0 (the button,
 * the card and F show a brief "not yet" instead), so it is never refused for pace. Deliberately a little
 * stricter than the server (a margin on the interval and the minute, a slightly slower refill; every SEND
 * counts, while the server counts only what reached each check), so network jitter cannot make the server
 * see two throws closer than allowed. Pure: time comes in.
 */
export interface SnowballPacer {
  /** Ms until a throw at `target` (a session id or 'yeti') may be sent; 0 = now. */
  waitMs(target: string, t: number): number;
  /** Record a throw sent at `t`. */
  note(target: string, t: number): void;
}
/** Safety margins of the client's mirror (ms; the refill factor < 1 is slower than the server's). */
export const SNOWBALL_PACE_MARGIN = { intervalMs: 250, minuteMs: 1500, refillFactor: 0.9 } as const;
export function createSnowballPacer(
  rule: { capacity: number; refillPerSecond: number } = CONFIG.rateLimits.snowball,
  cfg: { minIntervalMs: number; perTargetPerMinute: number } = CONFIG.snowplay,
  margin: { intervalMs: number; minuteMs: number; refillFactor: number } = SNOWBALL_PACE_MARGIN,
): SnowballPacer {
  const refill = rule.refillPerSecond * margin.refillFactor;
  let tokens = rule.capacity;
  let at: number | null = null;
  let last: number | null = null;
  const perTarget = new Map<string, number[]>();
  const tokensAt = (t: number) => (at === null ? tokens : Math.min(rule.capacity, tokens + (Math.max(0, t - at) / 1000) * refill));
  const minute = 60_000 + margin.minuteMs;
  return {
    waitMs(target, t) {
      let wait = 0;
      if (last !== null) wait = Math.max(wait, last + cfg.minIntervalMs + margin.intervalMs - t);
      const tk = tokensAt(t);
      if (tk < 1) wait = Math.max(wait, ((1 - tk) / refill) * 1000);
      const recent = (perTarget.get(target) ?? []).filter((x) => t - x < minute);
      if (recent.length >= cfg.perTargetPerMinute) wait = Math.max(wait, recent[0]! + minute - t);
      return Math.max(0, Math.ceil(wait));
    },
    note(target, t) {
      tokens = tokensAt(t) - 1;
      at = t;
      last = t;
      const recent = (perTarget.get(target) ?? []).filter((x) => t - x < minute);
      recent.push(t);
      perTarget.set(target, recent);
      if (perTarget.size > 64) for (const [k, v] of perTarget) if (!v.some((x) => t - x < minute)) perTarget.delete(k);
    },
  };
}
