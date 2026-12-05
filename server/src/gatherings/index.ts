/**
 * Brief GA: gatherings — "I'll come" (shared/src/gatherings.ts), server-authoritative.
 *
 *  - Storage (no migration): a gathering is an `activity_notes` row on board 'gatherings' (`text` = this
 *    module's own JSON re-encoding `{ title, place, homeOwnerId?, startsAt }`, `expires_at` = endsAt,
 *    `profile_id` = poster, `author_name` = poster's display name). "I'll come" answers: one `world_kv` row
 *    `gathering:going:<id>` = `{ ids }`, deleted when the gathering ends or is removed. Attendance: in memory
 *    during the hour; when at least `minAttendance` distinct profiles were there, one `world_kv` row
 *    `gathering:held:<id>` = `{ count }` and one World Memory event `gathering_held` (place and count only).
 *  - Messages: C2S.gathering (post / rsvp / unrsvp / cancel / list / report), registered on each Colyseus
 *    room from onPlayerJoin (the menu-order pattern), so WorldRoom is not edited. Every refusal is answered
 *    with S2C.gatheringResult. Post / rsvp / unrsvp / cancel use the per-PROFILE `gathering` bucket; report
 *    the `report` rule of moderation keyed per PROFILE (`report:<profileId>`, cycle 10 Brief MQ: a reconnect
 *    does not refill it; strikes stay per session); list is answered at most once a second per session.
 *  - Posting rules: GATHERINGS_ENABLED; profile age ≥ GATHERING_MIN_PROFILE_AGE_MINUTES (profile createdAt);
 *    not chat-muted, not banned or build-banned; title sanitized → non-empty → ≤ 48 → filtered (a title that
 *    is only masked words is refused); place in GATHERING_PLACES; 'home' only for the poster's own home while
 *    it is on the map; the time window from validateGathering (server clock, rounded to the step); one
 *    upcoming-or-live gathering per profile; at most `maxUpcomingWorld` in the world.
 *  - Visibility: hidden from anyone in a block relation with the poster (either way; their RSVP / report is
 *    answered `not_found`, so nothing leaks); a 'home' gathering is hidden from a viewer the home's pin is
 *    hidden from, and cancelled (poster told) once the home is gone or off the map. Only the poster sees the
 *    names of those coming.
 *  - Process-wide step (from any room's tick, at most once a second): the start note (once per gathering, to
 *    each online goer not blocked with the poster, all their rooms), attendance every `attendanceTickMs`
 *    during the hour (distinct profile ids of players whose server `location` is the place, or who stand in
 *    the home's room rectangle), the end, the home check, and a re-read of the notes every `refreshMs` so an
 *    admin (or, after Brief MO, moderator) removal reaches everyone within that time.
 *  - Nothing here ever creates a gathering, an answer or an attendee on its own.
 */
import { randomUUID } from 'node:crypto';
import { matchMaker } from '@colyseus/core';
import {
  C2S,
  CONFIG,
  GATHERING_PLACES,
  GATHERING_REFUSAL_TEXT,
  S2C,
  locationAt,
  roundGatheringStart,
  validateGathering,
  type GatheringPayload,
  type GatheringPlace,
  type GatheringRefusal,
  type GatheringResultPayload,
  type GatheringsConfig,
  type GatheringsPayload,
  type GatheringWire,
  type LocationId,
  type RateLimitRule,
  type ReportReason,
} from '@elsewhere/shared';
import { createActivityRepository } from '../activities/repository.js';
import type { GatheringsEnv } from '../env.js';
import type { HomesService } from '../homes/index.js';
import type { MemoryService } from '../memory/index.js';
import type { ModerationService } from '../moderation/index.js';
import { RateLimiter } from '../moderation/rateLimit.js';
import { filterText, sanitizeText } from '../moderation/text.js';
import type { PersistenceService } from '../persistence/index.js';
import type { RoomContext, RoomHooks } from '../rooms/RoomContext.js';

export const GATHERINGS_BOARD = 'gatherings';
const goingKey = (id: string) => `gathering:going:${id}`;
const heldKey = (id: string) => `gathering:held:${id}`;
const REPORT_REASONS: readonly ReportReason[] = ['harassment', 'spam', 'inappropriate_name', 'inappropriate_content', 'cheating', 'other'];
/** The process-wide step runs at most this often (start notes, ends, home checks). */
const STEP_MS = 1000;
/** A session's `list` is answered at most this often. */
const LIST_MIN_INTERVAL_MS = 1000;
const ID_MAX = 80;

/** The part of the homes service gatherings read (its public API only). */
export type GatheringHomes = Pick<HomesService, 'get' | 'wireFor'>;

export interface GatheringsDeps {
  persistence: PersistenceService;
  moderation: ModerationService;
  homes: GatheringHomes;
  memory: MemoryService;
  worldId: string;
  /** ENV.gatherings (defaults: CONFIG.gatherings, enabled). */
  options?: Partial<GatheringsEnv>;
  now?: () => number;
  /** The per-profile bucket (default CONFIG.rateLimits.gathering; tests). */
  rate?: RateLimitRule;
  /** Internal decisions (refusal codes as decided, before any masking), for tests and the server log. */
  log?: (e: { action: string; profileId: string; ok: boolean; code?: string; id?: string }) => void;
}

/** One live or upcoming gathering as the server holds it. */
export interface GatheringRecord {
  id: string;
  profileId: string;
  authorName: string;
  title: string;
  place: GatheringPlace;
  homeOwnerId?: string;
  startsAt: number;
  endsAt: number;
  createdAt: number;
  /** Profile ids that said "I'll come" (oldest first). */
  going: string[];
}

interface Live extends GatheringRecord {
  /** The start note went out (or the gathering had already started when this process loaded it). */
  noted: boolean;
  /** Distinct profile ids seen at the place during the hour. */
  seen: Set<string>;
}

export interface GatheringsService extends RoomHooks {
  load(): Promise<void>;
  /** One C2S.gathering from a joined session (WorldRoom-independent; the room route calls this). */
  handle(ctx: RoomContext, sessionId: string, raw: unknown): Promise<void>;
  /** Brief AR: the next upcoming gathering this viewer may see, or null. */
  nextFor(viewerProfileId: string): { title: string; place: GatheringPlace; startsAt: number } | null;
  /** Every upcoming or live gathering (admin / tests), soonest first. */
  list(): GatheringRecord[];
  /** What one viewer is sent (the S2C.gatherings list). */
  listFor(viewerProfileId: string | undefined): GatheringWire[];
  /** The process-wide step (normally from the room tick, at most once a second; tests call it). */
  step(): Promise<void>;
  /** Re-read the notes (normally every refreshMs from the step). */
  refresh(): Promise<void>;
  /** Await queued work (tests, shutdown). */
  flush(): Promise<void>;
  /** The numbers in force (CONFIG.gatherings with the env overrides). */
  readonly config: GatheringsConfig;
  readonly enabled: boolean;
}

interface StoredText {
  title: string;
  place: GatheringPlace;
  homeOwnerId?: string;
  startsAt: number;
}

function parseText(text: string): StoredText | null {
  try {
    const v = JSON.parse(text) as Record<string, unknown>;
    if (!v || typeof v !== 'object') return null;
    if (typeof v.title !== 'string' || typeof v.startsAt !== 'number' || !GATHERING_PLACES.includes(v.place as GatheringPlace)) return null;
    return { title: v.title, place: v.place as GatheringPlace, startsAt: v.startsAt, ...(typeof v.homeOwnerId === 'string' ? { homeOwnerId: v.homeOwnerId } : {}) };
  } catch {
    return null;
  }
}

/** True when every word of a filtered title was masked (nothing readable is left). */
export function onlyMasks(filtered: string): boolean {
  const left = filtered.replace(/\S\*+/gu, '').replace(/[\s\p{P}\p{S}]/gu, '');
  return left.length === 0 && filtered.includes('*');
}

export function createGatherings(deps: GatheringsDeps): GatheringsService {
  const { persistence, moderation, homes, memory } = deps;
  const now = deps.now ?? Date.now;
  const env: GatheringsEnv = { enabled: true, minProfileAgeMinutes: CONFIG.gatherings.minProfileAgeMinutes, leadMinutes: CONFIG.gatherings.leadMinutes, durationMinutes: CONFIG.gatherings.durationMinutes, ...deps.options };
  const cfg: GatheringsConfig = { ...CONFIG.gatherings, leadMinutes: env.leadMinutes, durationMinutes: env.durationMinutes, minProfileAgeMinutes: env.minProfileAgeMinutes };
  const repo = createActivityRepository(persistence, deps.worldId);
  const ws = persistence.forWorld(deps.worldId);
  const limiter = new RateLimiter({ gathering: deps.rate ?? CONFIG.rateLimits.gathering }, now);
  const log = deps.log ?? (() => undefined);

  const active = new Map<string, Live>();
  /** Display names of goers (only the poster ever sees them). */
  const names = new Map<string, string>();
  /** Block lists of posters and viewers we know of (moderation's live cache covers online players). */
  const blocks = new Map<string, Set<string>>();
  const rooms = new Set<RoomContext>();
  const routed = new WeakSet<RoomContext>();
  const lastList = new Map<string, number>();
  let lastStep = 0;
  let lastAttendance = 0;
  let lastRefresh = 0;
  let stepping = false;
  let loaded: Promise<void> | null = null;

  let chain: Promise<unknown> = Promise.resolve();
  /** Every mutation in order (no double answers, no lost RSVPs). */
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = chain.then(fn, fn);
    chain = p.catch(() => undefined);
    return p;
  };

  /** Online players: moderation's live cache is the truth; offline ones: the list read from storage. */
  const online = (pid: string): boolean => [...rooms].some((c) => !!c.sessionForProfile(pid));
  const listed = (a: string, b: string): boolean => !!blocks.get(a)?.has(b) && !online(a);
  const blocked = (a: string, b: string): boolean => a !== b && (moderation.isBlockedBetween(a, b) || listed(a, b) || listed(b, a));
  async function loadBlocks(profileId: string): Promise<void> {
    try {
      blocks.set(profileId, new Set((await persistence.relations.list(profileId)).blocked));
    } catch (err) {
      console.error('[gatherings] block list', err);
    }
  }
  async function nameOf(profileId: string): Promise<void> {
    if (names.has(profileId)) return;
    const p = await persistence.profiles.get(profileId);
    if (p) names.set(profileId, p.displayName);
  }

  function visibleTo(g: GatheringRecord, viewer: string | undefined): boolean {
    if (!viewer) return false;
    if (viewer === g.profileId) return true;
    if (blocked(g.profileId, viewer)) return false;
    if (g.place === 'home') {
      const h = g.homeOwnerId ? homes.get(g.homeOwnerId) : undefined;
      if (!h || !homes.wireFor(h, viewer).pinned) return false;
    }
    return true;
  }
  const sorted = (): Live[] => [...active.values()].sort((a, b) => a.startsAt - b.startsAt || (a.id < b.id ? -1 : 1));

  function wire(g: Live, viewer: string | undefined): GatheringWire {
    const mine = viewer === g.profileId;
    const w: GatheringWire = {
      id: g.id,
      title: g.title,
      place: g.place,
      startsAt: g.startsAt,
      endsAt: g.endsAt,
      postedBy: g.authorName,
      mine,
      going: g.going.length,
      iAmGoing: !!viewer && g.going.includes(viewer),
    };
    if (g.homeOwnerId) w.homeOwnerId = g.homeOwnerId;
    if (mine) w.goingNames = g.going.map((id) => names.get(id) ?? 'Someone');
    return w;
  }
  function listFor(viewer: string | undefined): GatheringWire[] {
    const t = now();
    return sorted()
      .filter((g) => g.endsAt > t && visibleTo(g, viewer))
      .map((g) => wire(g, viewer));
  }
  const rules = () => ({ leadMinutes: cfg.leadMinutes, horizonDays: cfg.horizonDays, stepMinutes: cfg.stepMinutes, durationMinutes: cfg.durationMinutes, titleMax: cfg.titleMax });
  function payloadFor(viewer: string | undefined): GatheringsPayload {
    if (!env.enabled) return { gatherings: [], paused: true };
    return { gatherings: listFor(viewer), rules: rules() };
  }
  const profileOf = (ctx: RoomContext, sid: string): string | undefined => ctx.getProfile(sid)?.id ?? ctx.getPlayer(sid)?.profileId;

  /** Every session of every room gets its own list. */
  function pushAll(): void {
    for (const ctx of rooms) {
      for (const sid of ctx.sessionIds()) {
        try {
          ctx.send(sid, S2C.gatherings, payloadFor(profileOf(ctx, sid)));
        } catch (err) {
          console.error('[gatherings] send failed', err);
        }
      }
    }
  }
  function sessionsOf(profileId: string): { ctx: RoomContext; sid: string }[] {
    const out: { ctx: RoomContext; sid: string }[] = [];
    for (const ctx of rooms) {
      const sid = ctx.sessionForProfile(profileId);
      if (sid) out.push({ ctx, sid });
    }
    return out;
  }

  const answer = (ctx: RoomContext, sid: string, p: GatheringResultPayload) => ctx.send(sid, S2C.gatheringResult, p);
  function refuse(ctx: RoomContext, sid: string, action: GatheringResultPayload['action'], profileId: string, code: GatheringRefusal, text?: string, id?: string): void {
    log({ action, profileId, ok: false, code, ...(id ? { id } : {}) });
    // A gathering hidden by a block is answered exactly as one that is gone.
    const reason: GatheringRefusal = code === 'blocked' ? 'not_found' : code;
    answer(ctx, sid, { action, ok: false, reason, text: text ?? GATHERING_REFUSAL_TEXT[reason] });
  }

  async function deleteKv(key: string): Promise<void> {
    await persistence.sql.write('DELETE FROM world_kv WHERE world_id = $1 AND key = $2', [deps.worldId, key]);
  }
  /** Forget a gathering (removed or ended): its answers row goes with it. */
  async function drop(g: Live): Promise<void> {
    active.delete(g.id);
    await deleteKv(goingKey(g.id));
  }

  function fromNote(n: { id: string; profileId: string; authorName: string; text: string; createdAt: number; expiresAt: number | null }, going: string[]): Live | null {
    const s = parseText(n.text);
    if (!s) return null;
    const endsAt = n.expiresAt ?? s.startsAt + cfg.durationMinutes * 60_000;
    return { id: n.id, profileId: n.profileId, authorName: n.authorName, title: s.title, place: s.place, ...(s.homeOwnerId ? { homeOwnerId: s.homeOwnerId } : {}), startsAt: s.startsAt, endsAt, createdAt: n.createdAt, going, noted: s.startsAt <= now(), seen: new Set() };
  }
  async function readGoing(id: string): Promise<string[]> {
    const v = await ws.getKv<{ ids?: unknown }>(goingKey(id));
    return Array.isArray(v?.ids) ? v.ids.filter((x): x is string => typeof x === 'string').slice(0, cfg.maxGoing) : [];
  }

  async function doLoad(): Promise<void> {
    const t = now();
    for (const n of await repo.visibleNotes(GATHERINGS_BOARD, t, 500)) {
      const g = fromNote(n, await readGoing(n.id));
      if (!g) continue;
      active.set(g.id, g);
      await loadBlocks(g.profileId);
      for (const id of g.going) await nameOf(id);
    }
    lastRefresh = t;
  }

  async function refreshNow(): Promise<void> {
    const t = now();
    lastRefresh = t;
    const rows = await repo.visibleNotes(GATHERINGS_BOARD, t, 500);
    const ids = new Set(rows.map((r) => r.id));
    let changed = false;
    // Removed elsewhere (admin route, after Brief MO a moderator): gone for everyone. An ended one is left to the step.
    for (const g of [...active.values()]) {
      if (!ids.has(g.id) && t < g.endsAt) {
        await drop(g);
        changed = true;
      }
    }
    for (const n of rows) {
      if (active.has(n.id)) continue;
      const g = fromNote(n, await readGoing(n.id));
      if (!g) continue;
      active.set(g.id, g);
      for (const id of g.going) await nameOf(id);
      changed = true;
    }
    for (const pid of new Set([...active.values()].map((g) => g.profileId))) await loadBlocks(pid);
    if (changed) pushAll();
  }

  // --- actions --------------------------------------------------------------------------------------------
  async function post(ctx: RoomContext, sid: string, pid: string, m: Record<string, unknown>): Promise<void> {
    const profile = ctx.getProfile(sid);
    const player = ctx.getPlayer(sid);
    if (!profile || !player) return refuse(ctx, sid, 'post', pid, 'bad_request');
    const t = now();
    const minAge = cfg.minProfileAgeMinutes * 60_000;
    if (t - profile.createdAt < minAge) {
      const mins = Math.ceil((minAge - (t - profile.createdAt)) / 60_000);
      return refuse(ctx, sid, 'post', pid, 'too_new', `You can post a gathering once your island profile is ${cfg.minProfileAgeMinutes} minutes old (in about ${mins} min).`);
    }
    if (moderation.chatMutedFor(pid) > 0) return refuse(ctx, sid, 'post', pid, 'muted');
    const sanctions = await persistence.sanctions.active(t, pid);
    if (sanctions.some((s) => s.kind === 'ban' || s.kind === 'build_ban')) return refuse(ctx, sid, 'post', pid, 'banned');
    const clean = sanitizeText(m.title);
    const place = typeof m.place === 'string' ? (m.place as GatheringPlace) : ('' as GatheringPlace);
    const startsAt = typeof m.startsAt === 'number' && Number.isFinite(m.startsAt) ? roundGatheringStart(m.startsAt, cfg) : Number.NaN;
    const bad = validateGathering({ title: clean, place, startsAt }, t, cfg);
    if (bad) return refuse(ctx, sid, 'post', pid, bad);
    const title = filterText(clean);
    if (!title || onlyMasks(title)) return refuse(ctx, sid, 'post', pid, 'title');
    if (place === 'home') {
      const h = homes.get(pid);
      if (!h || !h.showOnMap) return refuse(ctx, sid, 'post', pid, 'no_home');
    }
    const mine = [...active.values()].filter((g) => g.profileId === pid && g.endsAt > t).length;
    if (mine >= cfg.maxUpcomingPerProfile) return refuse(ctx, sid, 'post', pid, 'one_each');
    if ([...active.values()].filter((g) => g.endsAt > t).length >= cfg.maxUpcomingWorld) return refuse(ctx, sid, 'post', pid, 'full', 'The island already has as many gatherings planned as it can hold. Try again later.');
    const endsAt = startsAt + cfg.durationMinutes * 60_000;
    const stored: StoredText = { title, place, ...(place === 'home' ? { homeOwnerId: pid } : {}), startsAt };
    const id = `gat_${randomUUID()}`;
    await repo.addNote({ id, boardId: GATHERINGS_BOARD, profileId: pid, authorName: player.name, text: JSON.stringify(stored), createdAt: t, expiresAt: endsAt, removedAt: null, removedBy: null });
    const g: Live = { id, profileId: pid, authorName: player.name, title, place, ...(stored.homeOwnerId ? { homeOwnerId: pid } : {}), startsAt, endsAt, createdAt: t, going: [], noted: false, seen: new Set() };
    active.set(id, g);
    blocks.set(pid, new Set(profile.blocked));
    log({ action: 'post', profileId: pid, ok: true, id });
    answer(ctx, sid, { action: 'post', ok: true, text: 'Posted. It is on the What’s on list now.', id });
    pushAll();
  }

  /** The gathering `id` as this viewer may act on it (else the refusal to send). */
  function findFor(m: Record<string, unknown>, pid: string): { g: Live } | { code: GatheringRefusal } {
    const id = typeof m.id === 'string' && m.id.length <= ID_MAX ? m.id : '';
    if (!id) return { code: 'bad_request' };
    const g = active.get(id);
    if (!g || g.endsAt <= now()) return { code: 'not_found' };
    if (!visibleTo(g, pid)) return { code: 'blocked' };
    return { g };
  }

  async function saveGoing(g: Live): Promise<void> {
    await ws.setKv(goingKey(g.id), { ids: g.going });
  }

  async function rsvp(ctx: RoomContext, sid: string, pid: string, m: Record<string, unknown>, on: boolean): Promise<void> {
    const action = on ? 'rsvp' : 'unrsvp';
    const f = findFor(m, pid);
    if ('code' in f) return refuse(ctx, sid, action, pid, f.code, undefined, typeof m.id === 'string' ? m.id.slice(0, ID_MAX) : undefined);
    const g = f.g;
    if (g.profileId === pid) return refuse(ctx, sid, action, pid, 'bad_request', 'It’s your gathering — you’re hosting it.');
    const has = g.going.includes(pid);
    if (on && !has) {
      if (g.going.length >= cfg.maxGoing) return refuse(ctx, sid, action, pid, 'full', 'That gathering is full.');
      const t = now();
      const mineGoing = [...active.values()].filter((x) => x.endsAt > t && x.going.includes(pid)).length;
      if (mineGoing >= cfg.maxGoingPerProfile) return refuse(ctx, sid, action, pid, 'full', `You’ve said you’ll come to ${cfg.maxGoingPerProfile} gatherings already. Take one back first.`);
      g.going.push(pid);
      const name = ctx.getPlayer(sid)?.name;
      if (name) names.set(pid, name);
      await saveGoing(g);
    } else if (!on && has) {
      g.going = g.going.filter((x) => x !== pid);
      await saveGoing(g);
    }
    log({ action, profileId: pid, ok: true, id: g.id });
    answer(ctx, sid, { action, ok: true, text: on ? 'You said you’ll come.' : 'Taken back.', id: g.id });
    if (on !== has) pushAll();
  }

  async function cancel(ctx: RoomContext, sid: string, pid: string, m: Record<string, unknown>): Promise<void> {
    const f = findFor(m, pid);
    if ('code' in f) return refuse(ctx, sid, 'cancel', pid, f.code);
    const g = f.g;
    if (g.profileId !== pid) return refuse(ctx, sid, 'cancel', pid, 'not_found', 'Only the person who posted it can cancel it.');
    await repo.removeNote(g.id, now(), 'owner');
    await drop(g);
    log({ action: 'cancel', profileId: pid, ok: true, id: g.id });
    answer(ctx, sid, { action: 'cancel', ok: true, text: 'Cancelled.', id: g.id });
    pushAll();
  }

  async function report(ctx: RoomContext, sid: string, pid: string, m: Record<string, unknown>): Promise<void> {
    if (moderation.rateLimiter.take(`report:${pid}`, 'report') > 0) {
      moderation.noteRateLimited(ctx, sid, 'report');
      return refuse(ctx, sid, 'report', pid, 'rate_limited');
    }
    const f = findFor(m, pid);
    if ('code' in f) return refuse(ctx, sid, 'report', pid, f.code);
    const g = f.g;
    if (g.profileId === pid) return refuse(ctx, sid, 'report', pid, 'bad_request', 'That one is yours — you can cancel it instead.');
    const reason: ReportReason = REPORT_REASONS.includes(m.reason as ReportReason) ? (m.reason as ReportReason) : 'other';
    const details = `Gathering ${g.id}: "${g.title}" at ${g.place === 'home' ? `home of ${g.homeOwnerId}` : g.place}, ${new Date(g.startsAt).toISOString()}`;
    await persistence.reports.add({ id: `rep_${randomUUID()}`, ts: now(), reporterProfileId: pid, targetProfileId: g.profileId, reason, details, evidence: [`${g.authorName} <${g.profileId}>: ${g.title}`], status: 'open' });
    log({ action: 'report', profileId: pid, ok: true, id: g.id });
    answer(ctx, sid, { action: 'report', ok: true, text: 'Thanks — a moderator will take a look.', id: g.id });
  }

  // --- the process-wide step --------------------------------------------------------------------------------
  function inPlace(g: Live, p: { x: number; z: number; location: string }): boolean {
    if (g.place !== 'home') return p.location === g.place;
    const h = g.homeOwnerId ? homes.get(g.homeOwnerId) : undefined;
    if (!h) return false;
    const r = h.house.rect;
    return p.x >= r.minX && p.x <= r.maxX && p.z >= r.minZ && p.z <= r.maxZ;
  }
  function attend(list: Live[]): void {
    for (const ctx of rooms) {
      for (const sid of ctx.sessionIds()) {
        const p = ctx.getPlayer(sid);
        if (!p || !p.profileId) continue;
        for (const g of list) if (inPlace(g, p)) g.seen.add(p.profileId);
      }
    }
  }
  function sendStart(g: Live): void {
    for (const pid of g.going) {
      if (blocked(g.profileId, pid)) continue;
      for (const { ctx, sid } of sessionsOf(pid)) {
        ctx.send(sid, S2C.gatheringStarting, { id: g.id, title: g.title, place: g.place, ...(g.homeOwnerId ? { homeOwnerId: g.homeOwnerId } : {}), endsAt: g.endsAt });
      }
    }
  }
  async function finish(g: Live): Promise<void> {
    const count = g.seen.size;
    await drop(g);
    if (count < cfg.minAttendance) return;
    let locationId: LocationId | undefined;
    if (g.place === 'home') {
      const h = g.homeOwnerId ? homes.get(g.homeOwnerId) : undefined;
      if (h) locationId = locationAt({ x: (h.house.rect.minX + h.house.rect.maxX) / 2, z: (h.house.rect.minZ + h.house.rect.maxZ) / 2 })?.id;
    } else locationId = g.place;
    await ws.setKv(heldKey(g.id), { count });
    await memory.record({ kind: 'gathering_held', actors: [], ...(locationId ? { locationId } : {}), data: { count, place: g.place }, significance: 2 });
  }
  async function cancelHome(g: Live): Promise<void> {
    await repo.removeNote(g.id, now(), 'system');
    await drop(g);
    for (const { ctx, sid } of sessionsOf(g.profileId)) ctx.notice(sid, { level: 'info', text: `Your gathering “${g.title}” was cancelled: your home is no longer on the map.` });
  }

  async function stepNow(): Promise<void> {
    const t = now();
    let changed = false;
    const live = sorted().filter((g) => g.startsAt <= t && t < g.endsAt);
    if (live.length && t - lastAttendance >= cfg.attendanceTickMs) {
      lastAttendance = t;
      attend(live);
    }
    for (const g of sorted()) {
      if (g.place === 'home') {
        const h = g.homeOwnerId ? homes.get(g.homeOwnerId) : undefined;
        if (!h || !h.showOnMap) {
          await cancelHome(g);
          changed = true;
          continue;
        }
      }
      if (!g.noted && t >= g.startsAt && t < g.endsAt) {
        g.noted = true;
        sendStart(g);
      }
      if (t >= g.endsAt) {
        g.noted = true;
        await finish(g);
        changed = true;
      }
    }
    if (changed) pushAll();
    if (t - lastRefresh >= cfg.refreshMs) await refreshNow();
  }

  function route(ctx: RoomContext): void {
    if (routed.has(ctx)) return;
    const room = matchMaker.getLocalRoomById(ctx.roomId);
    if (!room) return;
    routed.add(ctx);
    room.onMessage(C2S.gathering, (client: { sessionId: string }, raw: unknown) => {
      service.handle(ctx, client.sessionId, raw).catch((err: unknown) => {
        console.error('[gatherings] handler failed', err);
        ctx.error(client.sessionId, 'internal', 'Something went wrong', C2S.gathering);
      });
    });
  }

  const ACTIONS = new Set<GatheringPayload['action']>(['post', 'rsvp', 'unrsvp', 'cancel', 'list', 'report']);

  const service: GatheringsService = {
    config: cfg,
    enabled: env.enabled,
    load() {
      loaded ??= serial(doLoad);
      return loaded;
    },
    async handle(ctx, sid, raw) {
      const pid = profileOf(ctx, sid);
      if (!ctx.getPlayer(sid) || !pid) return;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return refuse(ctx, sid, 'list', pid, 'bad_request');
      const m = raw as Record<string, unknown>;
      const action = m.action as GatheringPayload['action'];
      if (!ACTIONS.has(action)) return refuse(ctx, sid, 'list', pid, 'bad_request');
      await service.load();
      if (action === 'list') {
        const t = now();
        const prev = lastList.get(sid);
        if (prev !== undefined && t - prev < LIST_MIN_INTERVAL_MS) return;
        lastList.set(sid, t);
        if (lastList.size > 2048) for (const k of lastList.keys()) if (![...rooms].some((c) => c.getPlayer(k))) lastList.delete(k);
        ctx.send(sid, S2C.gatherings, payloadFor(pid));
        return;
      }
      if (!env.enabled) return refuse(ctx, sid, action, pid, 'bad_request', 'Gatherings are paused on the island right now.');
      if (action === 'report') return serial(() => report(ctx, sid, pid, m));
      const wait = limiter.take(pid, 'gathering');
      if (wait > 0) {
        ctx.send(sid, S2C.rateLimited, { action: C2S.gathering, retryInMs: wait });
        moderation.noteRateLimited(ctx, sid, C2S.gathering);
        return refuse(ctx, sid, action, pid, 'rate_limited');
      }
      if (action === 'post') return serial(() => post(ctx, sid, pid, m));
      if (action === 'rsvp' || action === 'unrsvp') return serial(() => rsvp(ctx, sid, pid, m, action === 'rsvp'));
      return serial(() => cancel(ctx, sid, pid, m));
    },
    nextFor(viewer) {
      if (!env.enabled) return null;
      const t = now();
      const g = sorted().find((x) => x.startsAt > t && visibleTo(x, viewer));
      return g ? { title: g.title, place: g.place, startsAt: g.startsAt } : null;
    },
    list() {
      const t = now();
      return sorted()
        .filter((g) => g.endsAt > t)
        .map(({ noted: _n, seen: _s, ...g }) => ({ ...g, going: [...g.going] }));
    },
    listFor,
    async step() {
      lastStep = now();
      await service.load();
      await serial(stepNow);
    },
    refresh: () => serial(refreshNow),
    flush: () => serial(async () => undefined),

    async onRoomCreate(ctx) {
      rooms.add(ctx);
      await service.load();
    },
    onRoomDispose(ctx) {
      rooms.delete(ctx);
    },
    async onPlayerJoin(ctx, sid) {
      route(ctx);
      await service.load();
      const p = ctx.getProfile(sid);
      if (p) blocks.set(p.id, new Set(p.blocked));
      ctx.send(sid, S2C.gatherings, payloadFor(profileOf(ctx, sid)));
    },
    onPlayerLeave(ctx, sid) {
      lastList.delete(sid);
      const p = ctx.getProfile(sid);
      if (p) blocks.set(p.id, new Set(p.blocked));
    },
    tick() {
      const t = now();
      if (stepping || t - lastStep < STEP_MS) return;
      stepping = true;
      lastStep = t;
      service
        .step()
        .catch((err) => console.error('[gatherings] step failed', err))
        .finally(() => {
          stepping = false;
        });
    },
  };
  return service;
}
