/**
 * Letters, stage 1 (Brief L): private letters written at the Post House desk
 * (`station_post_desk`) and read at the pigeonholes (`station_post_pigeonholes`).
 *
 *  - Who you may write to (cycle 03 ruling, amended): (1) the owner of a home
 *    pinned AS YOU SEE IT (`homes.wireFor(home, you).pinned`, so a block closes
 *    it), (2) anyone whose letter is still in your pigeonhole, (3) someone in
 *    the Post House with you now, in the SAME room instance.
 *  - Send rules, in order: reach of the desk; not chat-muted; text
 *    (sanitizeMultiline + maskProfanity, 1..400); rate limit `letter` (per
 *    profile); daily caps (5 per sender, 1 per sender→recipient, per real UTC
 *    day); the recipient (exists, not banned, letters on, no block either way,
 *    a route); inbox at 50 → evict the oldest read letter or refuse; store.
 *  - Every recipient-side refusal answers the SAME text
 *    (LETTER_UNDELIVERABLE_TEXT); distinct reason codes go only to the
 *    caller of `send` (tests) and the debug log, never to the client.
 *  - No read receipts, no delivery or online signal: the sender only ever
 *    gets S2C.letterResult; S2C.lettersWaiting goes to the recipient's own
 *    sessions. Nothing goes to World Memory or the Gazette; nothing is
 *    stored outside mail_notes and the read / switch keys (repository.ts).
 *    The daily caps are counted in memory, seeded from mail_notes.
 *
 * Cycle 04 (Brief HD, things by your home's door):
 *  - your own home's letterbox (homes/door.ts) lists your letters exactly as
 *    the pigeonholes do (same path, marks them read everywhere);
 *  - `via: 'card'` posts from a player card: no desk, and the only route is
 *    someone in the SAME room instance within chat proximity by server
 *    positions (anything else: the neutral text);
 *  - `via: 'reply'` answers a letter in your pigeonhole (route 2 only) from
 *    the pigeonholes, the desk or your own letterbox.
 */
import { randomUUID } from 'node:crypto';
import {
  CONFIG,
  LETTER_MAX_LENGTH,
  LETTER_POSTED_TEXT,
  LETTER_UNDELIVERABLE_TEXT,
  S2C,
  dist,
  getInteractable,
  sameSpace,
  spaceAt,
  type InteractResult,
  type LetterIdPayload,
  type LetterRecipient,
  type LetterReportPayload,
  type LetterResultPayload,
  type LetterRoute,
  type LetterSendPayload,
  type LetterSendViaPayload,
  type LettersReceivePayload,
  type LetterWire,
  type RateLimitRule,
  type ReportReason,
  type Vec2,
} from '@elsewhere/shared';
import type { HomeDoorService } from '../homes/door.js';
import type { HomesService } from '../homes/index.js';
import type { ModerationService } from '../moderation/index.js';
import { RateLimiter } from '../moderation/rateLimit.js';
import { maskProfanity, sanitizeMultiline, sanitizeText } from '../moderation/text.js';
import type { PersistenceService } from '../persistence/index.js';
import type { RoomContext, RoomHooks } from '../rooms/RoomContext.js';
import { createLetterRepository, type LetterRepository, type LetterRow } from './repository.js';

export const LETTER_DESK_STATION = 'station_post_desk';
export const LETTER_SLOTS_STATION = 'station_post_pigeonholes';
/** The Post House interior (PH ↔ L interface). */
export const POST_HOUSE_INTERIOR = 'house_3';

export type LetterRefusal =
  // Specific (about the sender, or revealing nothing personal):
  | 'too_far'
  | 'muted'
  | 'empty'
  | 'too_long'
  | 'rate_limited'
  | 'daily_cap'
  | 'pair_cap'
  | 'inbox_full'
  | 'internal'
  // Undeliverable (one neutral client text):
  | 'no_route'
  | 'switched_off'
  | 'blocked'
  | 'banned'
  | 'no_profile';

const UNDELIVERABLE: ReadonlySet<LetterRefusal> = new Set(['no_route', 'switched_off', 'blocked', 'banned', 'no_profile']);

export interface LetterLimits {
  perDay: number;
  perPairPerDay: number;
  inboxMax: number;
}
export const DEFAULT_LETTER_LIMITS: LetterLimits = { perDay: 5, perPairPerDay: 1, inboxMax: 50 };

export type LetterVia = 'desk' | 'card' | 'reply';

export function refusalText(code: LetterRefusal, limits: LetterLimits = DEFAULT_LETTER_LIMITS, via: LetterVia = 'desk'): string {
  if (UNDELIVERABLE.has(code)) return LETTER_UNDELIVERABLE_TEXT;
  switch (code) {
    case 'too_far':
      return via === 'reply' ? 'Open your letterbox or your pigeonhole to reply.' : 'Walk up to the writing desk to post a letter.';
    case 'muted':
      return 'Writing is paused for you right now.';
    case 'empty':
      return 'Write something first.';
    case 'too_long':
      return `Letters are limited to ${LETTER_MAX_LENGTH} characters.`;
    case 'rate_limited':
      return 'Slow down a little — try again in a moment.';
    case 'daily_cap':
      return `You’ve posted ${limits.perDay} letters today. You can post more tomorrow.`;
    case 'pair_cap':
      return 'You’ve already written to them today. Try again tomorrow.';
    case 'inbox_full':
      return 'Their pigeonhole is full.';
    default:
      return 'Something went wrong. Try again in a moment.';
  }
}

export type LetterOutcome = { ok: true; id: string } | { ok: false; code: LetterRefusal };

export interface LettersDeps {
  persistence: PersistenceService;
  moderation: ModerationService;
  /** Read-only use: get / list / wireFor, and the door module's letterbox reach. */
  homes: Pick<HomesService, 'get' | 'list' | 'wireFor'> & { door?: Pick<HomeDoorService, 'atOwnLetterbox'> };
  worldId?: string;
  now?: () => number;
  /** Range + same space of a station for this session (default: the interactable's radius + slack, sameSpace). */
  inReach?: (ctx: RoomContext, sessionId: string, stationId: string) => boolean;
  /** Inside the Post House (default: spaceAt(p) === 'house_3'). */
  inPostHouse?: (p: Vec2) => boolean;
  limits?: Partial<LetterLimits>;
  /** Rate rules (default CONFIG.rateLimits: letter, mailRead, report, social), keyed per PROFILE. */
  rate?: Partial<Record<'letter' | 'mailRead' | 'report' | 'social', RateLimitRule>>;
  /** Internal outcome log (codes only, never text). */
  log?: (entry: { action: string; code: LetterRefusal | 'ok'; from: string; to?: string }) => void;
}

export interface LettersService extends RoomHooks {
  /** A post_desk / post_slots station interact (WorldRoom already checked range and space). */
  interact(ctx: RoomContext, sessionId: string, stationId: string): Promise<InteractResult>;
  send(ctx: RoomContext, sessionId: string, payload: LetterSendPayload | LetterSendViaPayload): Promise<LetterOutcome>;
  list(ctx: RoomContext, sessionId: string): Promise<void>;
  remove(ctx: RoomContext, sessionId: string, payload: LetterIdPayload): Promise<void>;
  report(ctx: RoomContext, sessionId: string, payload: LetterReportPayload): Promise<void>;
  recipients(ctx: RoomContext, sessionId: string): Promise<void>;
  receive(ctx: RoomContext, sessionId: string, payload: LettersReceivePayload): Promise<void>;
  /** Admin (read-only): one profile's pigeonhole and switch. */
  adminList(profileId: string): Promise<{ profileId: string; receiving: boolean; letters: (LetterRow & { read: boolean })[] }>;
  /**
   * S2C.lettersWaiting (unread count, receiving switch) to one session: on join, and (Brief RS) again on a
   * resync after an automatic reconnect into the same session. Nothing for a session without a profile.
   */
  sendWaiting(ctx: RoomContext, sessionId: string): Promise<void>;
  readonly repo: LetterRepository;
}

const REPORT_REASONS: readonly ReportReason[] = ['harassment', 'spam', 'inappropriate_name', 'inappropriate_content', 'cheating', 'other'];
const DAY_MS = 86_400_000;
const validId = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 && v.length <= 80 ? v : undefined);

export function createLetters(deps: LettersDeps): LettersService {
  const { persistence, moderation, homes } = deps;
  const worldId = deps.worldId ?? 'default';
  const now = deps.now ?? Date.now;
  const limits: LetterLimits = { ...DEFAULT_LETTER_LIMITS, ...deps.limits };
  const repo = createLetterRepository(persistence, worldId);
  const R = CONFIG.rateLimits;
  const limiter = new RateLimiter({ letter: R.letter, mailRead: R.mailRead, report: R.report, social: R.social, ...deps.rate }, now);
  const rooms = new Set<RoomContext>();
  const log =
    deps.log ??
    ((e) => {
      if (process.env.ELSEWHERE_DEBUG) console.log(`[letters] ${e.action} ${e.code} from=${e.from}${e.to ? ` to=${e.to}` : ''}`);
    });

  const inReach =
    deps.inReach ??
    ((ctx: RoomContext, sid: string, stationId: string) => {
      const p = ctx.getPlayer(sid);
      const it = getInteractable(stationId);
      if (!p || !it || it.kind !== 'station') return false;
      const range = (it.radius ?? CONFIG.interaction.radius) + CONFIG.interaction.serverSlack;
      return dist(p, it.position) <= range && sameSpace(p, it.position);
    });
  const inPostHouse = deps.inPostHouse ?? ((p: Vec2) => spaceAt(p) === POST_HOUSE_INTERIOR);
  const atLetterbox = (ctx: RoomContext, sid: string) => homes.door?.atOwnLetterbox(ctx, sid) ?? false;
  const viaOf = (m: LetterSendViaPayload): LetterVia => (m.via === 'card' || m.via === 'reply' ? m.via : 'desk');
  /** Where a letter may be posted from, per route. */
  const canPostFrom = (ctx: RoomContext, sid: string, via: LetterVia): boolean =>
    via === 'card' ? true : via === 'reply' ? inReach(ctx, sid, LETTER_DESK_STATION) || inReach(ctx, sid, LETTER_SLOTS_STATION) || atLetterbox(ctx, sid) : inReach(ctx, sid, LETTER_DESK_STATION);

  // Sends run one at a time (the inbox cap and daily caps decide on settled counts).
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = chain.then(fn);
    chain = p.catch(() => undefined);
    return p;
  };

  /** Daily caps (real UTC day), in memory; seeded from mail_notes the first time a sender is seen that day. */
  const sentToday = new Map<string, { day: number; total: number; to: Map<string, number> }>();
  async function capsFor(from: string) {
    const day = Math.floor(now() / DAY_MS);
    let c = sentToday.get(from);
    if (!c || c.day !== day) {
      c = { day, total: 0, to: new Map() };
      for (const r of await repo.sentSince(from, day * DAY_MS)) {
        c.total += 1;
        c.to.set(r.recipientId, (c.to.get(r.recipientId) ?? 0) + 1);
      }
      sentToday.set(from, c);
    }
    return c;
  }

  const profileOf = (ctx: RoomContext, sid: string) => {
    const pr = ctx.getProfile(sid);
    const pl = ctx.getPlayer(sid);
    const id = pr?.id ?? pl?.profileId;
    return id ? { id, name: pr?.displayName ?? pl?.name ?? '' } : null;
  };
  const result = (ctx: RoomContext, sid: string, action: LetterResultPayload['action'], ok: boolean, text: string) => ctx.send(sid, S2C.letterResult, { action, ok, text });

  async function blockedEitherWay(a: string, b: string): Promise<boolean> {
    if (moderation.isBlockedBetween(a, b)) return true;
    const [ra, rb] = await Promise.all([persistence.relations.list(a), persistence.relations.list(b)]);
    return ra.blocked.includes(b) || rb.blocked.includes(a);
  }

  /** Letters the owner sees: not from someone they blocked or muted, nor someone in a block with them. */
  async function visibleInbox(owner: string): Promise<{ rows: LetterRow[]; read: Set<string> }> {
    const [rows, read, rel] = await Promise.all([repo.listFor(owner), repo.readIds(owner), persistence.relations.list(owner)]);
    const hidden = new Set([...rel.blocked, ...rel.muted]);
    return { rows: rows.filter((r) => !hidden.has(r.fromProfileId) && !moderation.isBlockedBetween(owner, r.fromProfileId)), read };
  }

  /** Push the unread count + switch to every session of this profile (never anyone else). */
  async function pushWaiting(profileId: string): Promise<void> {
    const targets: { ctx: RoomContext; sid: string }[] = [];
    // Every session of the profile (two tabs / devices can play one profile in one room), not only the first.
    for (const ctx of rooms) for (const sid of ctx.sessionIds()) if (profileOf(ctx, sid)?.id === profileId) targets.push({ ctx, sid });
    if (!targets.length) return;
    const [{ rows, read }, off] = await Promise.all([visibleInbox(profileId), repo.isOff(profileId)]);
    const count = rows.filter((r) => !read.has(r.id)).length;
    for (const { ctx, sid } of targets) ctx.send(sid, S2C.lettersWaiting, { count, receiving: !off });
  }

  /** Same room instance, both inside the Post House. */
  function coPresent(ctx: RoomContext, senderSid: string, recipientId: string): boolean {
    const me = ctx.getPlayer(senderSid);
    const rsid = ctx.sessionForProfile(recipientId);
    const them = rsid ? ctx.getPlayer(rsid) : undefined;
    return !!me && !!them && inPostHouse(me) && inPostHouse(them);
  }

  /** The player-card route: a session of the recipient in THIS room instance within chat proximity (server positions). */
  function nearInRoom(ctx: RoomContext, senderSid: string, recipientId: string): boolean {
    const me = ctx.getPlayer(senderSid);
    if (!me) return false;
    const r2 = CONFIG.chat.proximityRadius * CONFIG.chat.proximityRadius;
    for (const sid of ctx.sessionIds()) {
      if (sid === senderSid || profileOf(ctx, sid)?.id !== recipientId) continue;
      const p = ctx.getPlayer(sid);
      if (p && (p.x - me.x) ** 2 + (p.z - me.z) ** 2 <= r2) return true;
    }
    return false;
  }

  async function routesTo(ctx: RoomContext, sid: string, from: string, to: string, via: LetterVia = 'desk'): Promise<boolean> {
    if (via === 'card') return nearInRoom(ctx, sid, to);
    if (via === 'reply') return repo.hasFrom(from, to);
    const h = homes.get(to);
    if (h && homes.wireFor(h, from).pinned) return true;
    if (await repo.hasFrom(from, to)) return true;
    return coPresent(ctx, sid, to);
  }

  async function checkRecipient(ctx: RoomContext, sid: string, from: string, to: string | undefined, via: LetterVia = 'desk'): Promise<LetterRefusal | null> {
    if (!to || to === from) return 'no_profile';
    if (!(await persistence.profiles.get(to))) return 'no_profile';
    if (await moderation.isBanned(to)) return 'banned';
    if (await repo.isOff(to)) return 'switched_off';
    if (await blockedEitherWay(from, to)) return 'blocked';
    if (!(await routesTo(ctx, sid, from, to, via))) return 'no_route';
    return null;
  }

  async function doSend(ctx: RoomContext, sid: string, m: LetterSendViaPayload): Promise<LetterOutcome> {
    const me = profileOf(ctx, sid);
    if (!me) return { ok: false, code: 'internal' };
    const via = viaOf(m);
    if (!canPostFrom(ctx, sid, via)) return { ok: false, code: 'too_far' };
    if (moderation.chatMutedFor(me.id) > 0) return { ok: false, code: 'muted' };
    const text = maskProfanity(sanitizeMultiline(typeof m.text === 'string' ? m.text : ''));
    if (!text) return { ok: false, code: 'empty' };
    if ([...text].length > LETTER_MAX_LENGTH) return { ok: false, code: 'too_long' };
    if (limiter.take(me.id, 'letter') > 0) return { ok: false, code: 'rate_limited' };
    const to = validId(m.to);
    const caps = await capsFor(me.id);
    if (caps.total >= limits.perDay) return { ok: false, code: 'daily_cap' };
    if (to && (caps.to.get(to) ?? 0) >= limits.perPairPerDay) return { ok: false, code: 'pair_cap' };
    const refusal = await checkRecipient(ctx, sid, me.id, to, via);
    if (refusal) return { ok: false, code: refusal };
    const recipient = to!;
    if ((await repo.count(recipient)) >= limits.inboxMax && !(await repo.evictOldestRead(recipient))) return { ok: false, code: 'inbox_full' };
    const row: LetterRow = { id: `letter_${randomUUID()}`, recipientId: recipient, fromProfileId: me.id, fromName: me.name, text, ts: now() };
    await repo.insert(row);
    caps.total += 1;
    caps.to.set(recipient, (caps.to.get(recipient) ?? 0) + 1);
    return { ok: true, id: row.id };
  }

  const service: LettersService = {
    repo,

    onRoomCreate(ctx) {
      rooms.add(ctx);
    },
    onRoomDispose(ctx) {
      rooms.delete(ctx);
    },
    async onPlayerJoin(ctx, sid) {
      await service.sendWaiting(ctx, sid);
    },

    async sendWaiting(ctx, sid) {
      const me = profileOf(ctx, sid);
      if (!me) return;
      const [{ rows, read }, off] = await Promise.all([visibleInbox(me.id), repo.isOff(me.id)]);
      ctx.send(sid, S2C.lettersWaiting, { count: rows.filter((r) => !read.has(r.id)).length, receiving: !off });
    },

    async interact(_ctx, _sid, stationId) {
      return { id: stationId, ok: true, ui: { panel: 'activity', station: stationId } };
    },

    async send(ctx, sid, m) {
      const me = profileOf(ctx, sid);
      const payload: LetterSendViaPayload = m && typeof m === 'object' ? m : ({} as LetterSendPayload);
      let out: LetterOutcome;
      try {
        out = await serial(() => doSend(ctx, sid, payload));
      } catch (err) {
        console.error('[letters] send failed', err);
        out = { ok: false, code: 'internal' };
      }
      const to = validId(payload.to);
      log({ action: 'send', code: out.ok ? 'ok' : out.code, from: me?.id ?? '', ...(to ? { to } : {}) });
      result(ctx, sid, 'send', out.ok, out.ok ? LETTER_POSTED_TEXT : refusalText(out.code, limits, viaOf(payload)));
      // After the sender's answer is out (it never waits on, or differs by, the recipient being online).
      if (out.ok && to) await pushWaiting(to).catch((err) => console.error('[letters] waiting push failed', err));
      return out;
    },

    async list(ctx, sid) {
      const me = profileOf(ctx, sid);
      if (!me) return;
      if (limiter.take(me.id, 'mailRead') > 0) return ctx.send(sid, S2C.rateLimited, { action: 'letter_list', retryInMs: 1000 });
      // The pigeonholes, or your own home's letterbox (the same letters, marked read the same way).
      if (!inReach(ctx, sid, LETTER_SLOTS_STATION) && !atLetterbox(ctx, sid)) return ctx.error(sid, 'too_far', 'Walk up to the pigeonholes to read your letters.', 'letter_list');
      const { rows, read } = await visibleInbox(me.id);
      const letters: LetterWire[] = rows.map((r) => ({ id: r.id, fromProfileId: r.fromProfileId, fromName: r.fromName, text: r.text, ts: r.ts, read: read.has(r.id) }));
      ctx.send(sid, S2C.letters, { letters });
      const fresh = rows.filter((r) => !read.has(r.id)).map((r) => r.id);
      if (fresh.length) await repo.markRead(me.id, fresh);
      await pushWaiting(me.id);
    },

    async remove(ctx, sid, m) {
      const me = profileOf(ctx, sid);
      if (!me) return;
      if (limiter.take(me.id, 'mailRead') > 0) return result(ctx, sid, 'delete', false, refusalText('rate_limited'));
      const id = validId(m?.id);
      const ok = id ? await repo.remove(me.id, id) : false;
      result(ctx, sid, 'delete', ok, ok ? 'Letter thrown away.' : 'That letter isn’t in your pigeonhole.');
      if (ok) await pushWaiting(me.id);
    },

    async report(ctx, sid, m) {
      const me = profileOf(ctx, sid);
      if (!me) return;
      if (limiter.take(me.id, 'report') > 0) return result(ctx, sid, 'report', false, refusalText('rate_limited'));
      const id = validId(m?.id);
      const letter = id ? (await repo.listFor(me.id)).find((r) => r.id === id) : undefined;
      if (!letter) return result(ctx, sid, 'report', false, 'That letter isn’t in your pigeonhole.');
      const reason: ReportReason = REPORT_REASONS.includes(m.reason as ReportReason) ? (m.reason as ReportReason) : 'other';
      const details = sanitizeText(m.details).slice(0, 500);
      await persistence.reports.add({
        id: `rep_${randomUUID()}`,
        ts: now(),
        reporterProfileId: me.id,
        targetProfileId: letter.fromProfileId,
        reason,
        ...(details ? { details } : {}),
        evidence: [`[${new Date(letter.ts).toISOString()}] (letter ${letter.id}) ${letter.fromName} <${letter.fromProfileId}> → <${me.id}>: ${letter.text}`],
        status: 'open',
      });
      result(ctx, sid, 'report', true, 'Reported. Thank you — a moderator will read it.');
    },

    async recipients(ctx, sid) {
      const me = profileOf(ctx, sid);
      if (!me) return;
      if (limiter.take(me.id, 'mailRead') > 0) return ctx.send(sid, S2C.rateLimited, { action: 'letter_recipients', retryInMs: 1000 });
      const out = new Map<string, LetterRecipient>();
      const add = (profileId: string, name: string, route: LetterRoute) => {
        if (profileId === me.id) return;
        const r = out.get(profileId) ?? { profileId, name, routes: [] };
        if (!r.routes.includes(route)) r.routes.push(route);
        out.set(profileId, r);
      };
      for (const h of homes.list()) if (homes.wireFor(h, me.id).pinned) add(h.profileId, h.ownerName, 'home');
      const { rows } = await visibleInbox(me.id);
      for (const r of [...rows].reverse()) add(r.fromProfileId, r.fromName, 'reply');
      const self = ctx.getPlayer(sid);
      if (self && inPostHouse(self)) {
        for (const other of ctx.sessionIds()) {
          const p = ctx.getPlayer(other);
          if (p && other !== sid && inPostHouse(p)) add(p.profileId, p.name, 'here');
        }
      }
      ctx.send(sid, S2C.letterRecipients, { recipients: [...out.values()].sort((a, b) => a.name.localeCompare(b.name)) });
    },

    async receive(ctx, sid, m) {
      const me = profileOf(ctx, sid);
      if (!me) return;
      if (limiter.take(me.id, 'social') > 0) return result(ctx, sid, 'receive', false, refusalText('rate_limited'));
      if (typeof m?.on !== 'boolean') return result(ctx, sid, 'receive', false, 'Choose on or off.');
      await repo.setOff(me.id, !m.on);
      result(ctx, sid, 'receive', true, m.on ? 'You can receive letters.' : 'Letters to you are switched off.');
      await pushWaiting(me.id);
    },

    async adminList(profileId) {
      const [rows, read, off] = await Promise.all([repo.listFor(profileId), repo.readIds(profileId), repo.isOff(profileId)]);
      return { profileId, receiving: !off, letters: rows.map((r) => ({ ...r, read: read.has(r.id) })) };
    },
  };
  return service;
}
