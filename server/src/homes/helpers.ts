/**
 * Help build my home, stage 1 (Brief HP, migration 7): who helps whom, server-authoritative.
 * The placement and removal rules are shared (shared/src/helpers.ts, validatePlacement,
 * removalPlan); this module keeps the relations and answers C2S.homeHelper.
 *
 *  - A home owner invites a player who is in the SAME room instance and within chat proximity
 *    (CONFIG.chat.proximityRadius, by server positions); the answer to a player who is not nearby,
 *    in a block relation either way, or themselves is one neutral text.
 *  - Up to CONFIG.helpers.maxPerHome helpers (invited or accepted) per home; an invitation runs out
 *    after CONFIG.helpers.inviteTtlMs unanswered; accept / decline (the invitee), uninvite (the
 *    owner), leave (the helper). A block either way ends the relation at once (linkModeration).
 *  - Only an accepted helper of an owner who has a home helps: `helpingOf` gives the building
 *    service those homes (the owner-only room) for every placement, fresh, so revoking a helper, a
 *    block or "Stop calling this home" ends new placements immediately. Pieces already placed stay;
 *    their builder and their host can always remove them (build_pieces.host_profile_id).
 *  - Every message is rate-limited per PROFILE (CONFIG.rateLimits.homeHelper) and answered with
 *    S2C.homeHelperResult; S2C.homeHelpers (your helpers, the homes you help with, invitations
 *    waiting for you) goes only to your own sessions.
 *  - Storage: table `home_helpers` (migration 7), one row per (owner, helper).
 */
import {
  CONFIG,
  S2C,
  type HelperHome,
  type HomeHelperPayload,
  type HomeHelperRefusal,
  type HomeHelperResultPayload,
  type HomeHelpersPayload,
  type RateLimitRule,
} from '@elsewhere/shared';
import type { ModerationService } from '../moderation/index.js';
import { RateLimiter } from '../moderation/rateLimit.js';
import type { PersistenceService } from '../persistence/index.js';
import type { RoomContext } from '../rooms/RoomContext.js';

export interface HelperRelationRecord {
  ownerId: string;
  helperId: string;
  invitedAt: number;
  /** Null while the invitation waits for an answer. */
  acceptedAt: number | null;
}

/** What the module needs of a home (homes/index.ts HomeRecord). */
export interface HelperHomeView {
  profileId: string;
  ownerName: string;
  house: { rect: HelperHome['room'] };
}

export interface HomeHelpersDeps {
  persistence: PersistenceService;
  moderation: ModerationService;
  /** The owner's current home (homes/index.ts), or undefined. */
  getHome(profileId: string): HelperHomeView | undefined;
  worldId?: string;
  now?: () => number;
  rate?: RateLimitRule;
}

export interface HomeHelpersService {
  load(): Promise<void>;
  handle(ctx: RoomContext, sessionId: string, payload: HomeHelperPayload): Promise<void>;
  /** The homes `profileId` helps with right now (accepted, the owner has a home, no block). */
  helpingOf(profileId: string): HelperHome[];
  /** Every live relation (expired invitations left out). */
  list(): HelperRelationRecord[];
  /** Send S2C.homeHelpers to one session. */
  sendState(ctx: RoomContext, sessionId: string): void;
  /** A profile blocked / unblocked someone: end every relation now in a block either way. */
  blocksChanged(profileId: string): Promise<void>;
  onRoomCreate(ctx: RoomContext): void;
  onRoomDispose(ctx: RoomContext): void;
  onPlayerJoin(ctx: RoomContext, sessionId: string): Promise<void>;
  tick(): void;
  /** Await queued database writes (tests, shutdown). */
  flush(): Promise<void>;
}

export const HOME_HELPER_TEXT: Readonly<Record<HomeHelperRefusal, string>> = {
  rate_limited: 'One moment — try that again in a few seconds.',
  bad_request: 'That request was not understood.',
  no_home: 'Make a house your home first — then you can invite helpers.',
  not_nearby: 'They can’t be invited right now — invite someone standing near you.',
  cap: `A home can have up to ${CONFIG.helpers.maxPerHome} helpers — uninvite someone first.`,
  already: 'They are already invited.',
  not_found: 'That invitation is not there any more.',
  expired: 'That invitation ran out — ask for a new one.',
  banned: 'You can’t do that while building is paused for you.',
  self: 'You can’t invite yourself.',
  internal: 'Something went wrong; please try again.',
};

const key = (ownerId: string, helperId: string) => `${ownerId}|${helperId}`;

export function createHomeHelpers(deps: HomeHelpersDeps): HomeHelpersService {
  const { persistence, moderation } = deps;
  const worldId = deps.worldId ?? 'default';
  const now = deps.now ?? Date.now;
  const { query, write } = persistence.sql;
  const limiter = new RateLimiter({ homeHelper: deps.rate ?? CONFIG.rateLimits.homeHelper }, now);
  const rels = new Map<string, HelperRelationRecord>();
  const names = new Map<string, string>();
  const rooms = new Set<RoomContext>();
  let lastPurge = 0;
  let loaded: Promise<void> | null = null;

  let chain: Promise<unknown> = Promise.resolve();
  const queue = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = chain.then(fn);
    chain = p.catch(() => undefined);
    return p;
  };

  const expired = (r: HelperRelationRecord, t = now()) => r.acceptedAt === null && t - r.invitedAt >= CONFIG.helpers.inviteTtlMs;
  const live = () => [...rels.values()].filter((r) => !expired(r));
  const ofOwner = (ownerId: string) => live().filter((r) => r.ownerId === ownerId);

  async function nameOf(profileId: string): Promise<string> {
    const known = names.get(profileId);
    if (known !== undefined) return known;
    const n = (await persistence.profiles.get(profileId))?.displayName ?? '';
    names.set(profileId, n);
    return n;
  }
  async function blockedEither(a: string, b: string): Promise<boolean> {
    if (moderation.isBlockedBetween(a, b)) return true;
    if ((await persistence.relations.list(a)).blocked.includes(b)) return true;
    return (await persistence.relations.list(b)).blocked.includes(a);
  }

  function sessionsOf(profileId: string): { ctx: RoomContext; sid: string }[] {
    const out: { ctx: RoomContext; sid: string }[] = [];
    for (const ctx of rooms) {
      const sid = ctx.sessionForProfile(profileId);
      if (sid) out.push({ ctx, sid });
    }
    return out;
  }
  function stateFor(profileId: string): HomeHelpersPayload {
    const t = now();
    const all = live();
    return {
      helpers: all
        .filter((r) => r.ownerId === profileId)
        .sort((a, b) => a.invitedAt - b.invitedAt)
        .map((r) => ({ profileId: r.helperId, name: names.get(r.helperId) ?? '', status: r.acceptedAt === null ? 'invited' : 'helping', invitedAt: r.invitedAt, ...(r.acceptedAt === null ? { expiresAt: r.invitedAt + CONFIG.helpers.inviteTtlMs } : {}) })),
      helping: all.filter((r) => r.helperId === profileId && r.acceptedAt !== null).map((r) => ({ ownerId: r.ownerId, ownerName: names.get(r.ownerId) ?? '' })),
      invites: all
        .filter((r) => r.helperId === profileId && r.acceptedAt === null && t - r.invitedAt < CONFIG.helpers.inviteTtlMs)
        .map((r) => ({ ownerId: r.ownerId, ownerName: names.get(r.ownerId) ?? '', invitedAt: r.invitedAt, expiresAt: r.invitedAt + CONFIG.helpers.inviteTtlMs })),
      max: CONFIG.helpers.maxPerHome,
    };
  }
  function push(...profileIds: string[]): void {
    for (const pid of new Set(profileIds)) {
      const state = stateFor(pid);
      for (const { ctx, sid } of sessionsOf(pid)) {
        try {
          ctx.send(sid, S2C.homeHelpers, state);
        } catch (err) {
          console.error('[helpers] send failed', err);
        }
      }
    }
  }
  function notify(profileId: string, text: string): void {
    for (const { ctx, sid } of sessionsOf(profileId)) ctx.notice(sid, { level: 'info', code: 'home_helpers', text });
  }

  async function drop(r: HelperRelationRecord): Promise<void> {
    if (rels.get(key(r.ownerId, r.helperId)) === r) rels.delete(key(r.ownerId, r.helperId));
    await queue(() => write('DELETE FROM home_helpers WHERE world_id = $1 AND owner_profile_id = $2 AND helper_profile_id = $3', [worldId, r.ownerId, r.helperId])).catch((err) => console.error('[helpers] delete failed', err));
  }

  const result = (ctx: RoomContext, sid: string, action: HomeHelperPayload['action'], reason: HomeHelperRefusal | null, text = '') => {
    const payload: HomeHelperResultPayload = reason ? { action, ok: false, reason, text: HOME_HELPER_TEXT[reason] } : { action, ok: true, text };
    ctx.send(sid, S2C.homeHelperResult, payload);
  };

  async function isBuildBanned(profileId: string): Promise<boolean> {
    return (await persistence.sanctions.active(now(), profileId)).some((s) => s.kind === 'ban' || s.kind === 'build_ban');
  }

  const ACTIONS: ReadonlySet<string> = new Set(['invite', 'accept', 'decline', 'uninvite', 'leave', 'list']);
  const idOk = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 80;

  const service: HomeHelpersService = {
    async load() {
      loaded ??= (async () => {
        rels.clear();
        const rows = await query('SELECT owner_profile_id, helper_profile_id, invited_at, accepted_at FROM home_helpers WHERE world_id = $1 ORDER BY invited_at ASC', [worldId]);
        for (const r of rows) {
          const rec: HelperRelationRecord = { ownerId: String(r.owner_profile_id), helperId: String(r.helper_profile_id), invitedAt: Number(r.invited_at), acceptedAt: r.accepted_at === null || r.accepted_at === undefined ? null : Number(r.accepted_at) };
          rels.set(key(rec.ownerId, rec.helperId), rec);
          await nameOf(rec.ownerId);
          await nameOf(rec.helperId);
        }
      })();
      return loaded;
    },

    helpingOf(profileId) {
      const out: HelperHome[] = [];
      for (const r of rels.values()) {
        if (r.helperId !== profileId || r.acceptedAt === null) continue;
        if (moderation.isBlockedBetween(r.ownerId, r.helperId)) continue;
        const h = deps.getHome(r.ownerId);
        if (h) out.push({ ownerId: r.ownerId, room: { ...h.house.rect } });
      }
      return out;
    },

    list: () => live().map((r) => ({ ...r })),

    sendState(ctx, sid) {
      const pid = ctx.getProfile(sid)?.id;
      if (pid) ctx.send(sid, S2C.homeHelpers, stateFor(pid));
    },

    async handle(ctx, sid, m) {
      const profile = ctx.getProfile(sid);
      if (!profile) return;
      const action = (m && typeof m === 'object' && ACTIONS.has(String(m.action)) ? m.action : 'list') as HomeHelperPayload['action'];
      if (limiter.take(profile.id, 'homeHelper') > 0) return result(ctx, sid, action, 'rate_limited');
      if (!m || typeof m !== 'object' || !ACTIONS.has(String(m.action))) return result(ctx, sid, action, 'bad_request');
      const me = profile.id;
      names.set(me, profile.displayName);
      await service.load();

      if (action === 'list') {
        service.sendState(ctx, sid);
        return result(ctx, sid, action, null);
      }

      if (action === 'invite') {
        if (!idOk(m.target)) return result(ctx, sid, action, 'bad_request');
        if (!deps.getHome(me)) return result(ctx, sid, action, 'no_home');
        const self = ctx.getPlayer(sid);
        const other = ctx.getPlayer(m.target);
        const target = ctx.getProfile(m.target);
        // Same room instance and within chat proximity, by server positions.
        if (!self || !other || !target) return result(ctx, sid, action, 'not_nearby');
        if (target.id === me) return result(ctx, sid, action, 'self');
        if (Math.hypot(self.x - other.x, self.z - other.z) > CONFIG.chat.proximityRadius) return result(ctx, sid, action, 'not_nearby');
        if (await isBuildBanned(me)) return result(ctx, sid, action, 'banned');
        if (await blockedEither(me, target.id)) return result(ctx, sid, action, 'not_nearby');
        const existing = rels.get(key(me, target.id));
        if (existing && !expired(existing)) return result(ctx, sid, action, 'already');
        if (ofOwner(me).length >= CONFIG.helpers.maxPerHome) return result(ctx, sid, action, 'cap');
        if (!deps.getHome(me)) return result(ctx, sid, action, 'no_home');
        names.set(target.id, target.displayName);
        const rec: HelperRelationRecord = { ownerId: me, helperId: target.id, invitedAt: now(), acceptedAt: null };
        rels.set(key(me, target.id), rec);
        try {
          await queue(() =>
            write(
              `INSERT INTO home_helpers (world_id, owner_profile_id, helper_profile_id, invited_at, accepted_at) VALUES ($1,$2,$3,$4,NULL)
               ON CONFLICT (world_id, owner_profile_id, helper_profile_id) DO UPDATE SET invited_at = EXCLUDED.invited_at, accepted_at = NULL`,
              [worldId, me, target.id, rec.invitedAt],
            ),
          );
        } catch (err) {
          console.error('[helpers] save failed', err);
          if (rels.get(key(me, target.id)) === rec) rels.delete(key(me, target.id));
          return result(ctx, sid, action, 'internal');
        }
        push(me, target.id);
        return result(ctx, sid, action, null, `Invitation sent to ${target.displayName}.`);
      }

      if (!idOk(m.profileId)) return result(ctx, sid, action, 'bad_request');
      const other = m.profileId;

      if (action === 'accept') {
        const r = rels.get(key(other, me));
        if (!r || r.acceptedAt !== null) return result(ctx, sid, action, 'not_found');
        if (expired(r)) {
          await drop(r);
          push(other, me);
          return result(ctx, sid, action, 'expired');
        }
        if (await blockedEither(other, me)) {
          await drop(r);
          push(other, me);
          return result(ctx, sid, action, 'not_found');
        }
        const at = now();
        r.acceptedAt = at;
        try {
          await queue(() => write('UPDATE home_helpers SET accepted_at = $4 WHERE world_id = $1 AND owner_profile_id = $2 AND helper_profile_id = $3', [worldId, other, me, at]));
        } catch (err) {
          console.error('[helpers] accept failed', err);
          r.acceptedAt = null;
          return result(ctx, sid, action, 'internal');
        }
        const ownerName = await nameOf(other);
        push(other, me);
        notify(other, `${profile.displayName} is helping build your home now.`);
        return result(ctx, sid, action, null, `You’re helping ${ownerName || 'them'} build their home now.`);
      }

      if (action === 'decline' || action === 'leave') {
        const r = rels.get(key(other, me));
        if (!r) return result(ctx, sid, action, 'not_found');
        const wasHelping = r.acceptedAt !== null;
        await drop(r);
        push(other, me);
        if (wasHelping) notify(other, `${profile.displayName} stopped helping with your home. What they built stays; you can remove it any time.`);
        return result(ctx, sid, action, null, wasHelping ? 'You stopped helping with that home. What you built stays yours to remove.' : 'Invitation declined.');
      }

      // uninvite (the owner)
      const r = rels.get(key(me, other));
      if (!r) return result(ctx, sid, action, 'not_found');
      const wasHelping = r.acceptedAt !== null;
      await drop(r);
      push(me, other);
      if (wasHelping) notify(other, `${profile.displayName} ended your help with their home. What you built stays yours to remove.`);
      return result(ctx, sid, action, null, wasHelping ? 'They no longer help with your home. What they built stays; you can remove it any time.' : 'Invitation withdrawn.');
    },

    async blocksChanged(profileId) {
      await service.load();
      for (const r of [...rels.values()]) {
        if (r.ownerId !== profileId && r.helperId !== profileId) continue;
        if (await blockedEither(r.ownerId, r.helperId)) {
          await drop(r);
          push(r.ownerId, r.helperId);
        }
      }
    },

    onRoomCreate(ctx) {
      rooms.add(ctx);
    },
    onRoomDispose(ctx) {
      rooms.delete(ctx);
    },
    async onPlayerJoin(ctx, sid) {
      const p = ctx.getProfile(sid);
      if (p) names.set(p.id, p.displayName);
      try {
        await service.load();
        service.sendState(ctx, sid);
      } catch (err) {
        console.error('[helpers] join failed', err);
      }
    },

    tick() {
      // Invitations that ran out: gone from the table (twice a minute).
      const t = now();
      if (t - lastPurge < 30_000) return;
      lastPurge = t;
      const old = [...rels.values()].filter((r) => expired(r, t));
      for (const r of old) {
        void drop(r).then(() => push(r.ownerId, r.helperId));
      }
    },

    flush: () => chain.then(() => undefined),
  };
  return service;
}
