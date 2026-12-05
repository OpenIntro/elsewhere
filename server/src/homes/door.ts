/**
 * Things by your home's door (cycle 04, Brief HD): a letterbox and a guest
 * book just inside each home's doorway (shared `doorSpots`; render-only, no
 * colliders). Created and registered by the homes service (homes/index.ts).
 *
 *  - Ids: "hl:<profileId>" (letterbox, kind `home_letterbox` — never a
 *    `mailbox`, so the old note mailboxes can't serve it) and "hb:<profileId>"
 *    (guest book, kind `home_book`). They resolve through the interactable
 *    resolver CHAIN (added, not the legacy slot building uses) only while that
 *    profile has a home; a cleared home resolves neither.
 *  - Where you must stand: WorldRoom checks range as for anything; this module
 *    then requires the player inside the home's room (+0.3 m), in the doorway
 *    band, or in front of the door when the spots fell back outside
 *    (`atHomeDoor`) — nobody uses them through a wall.
 *  - Letterbox: owner only. Opening it shows the owner's letters through the
 *    letters service's own list path (letters/index.ts asks `atOwnLetterbox`);
 *    reading there marks them read everywhere. Anyone else gets nothing.
 *  - Guest book: entries in `activity_notes` (board "home:<profileId>"),
 *    fetched on open (S2C.homeBook) and pushed to open viewers on every
 *    change; never in `state.activities`, never in World Memory. One
 *    signature per profile per book per world-day; ≤ 120 characters,
 *    sanitizeMultiline + maskProfanity; chat-mute pauses writing; rate limit
 *    `homeBook` per profile; reportable. The owner takes down any entry, the
 *    author their own. A block either way refuses with one neutral text.
 *    Entries belong to the profile's home, not to a door: re-homed, they return.
 */
import { randomUUID } from 'node:crypto';
import {
  CONFIG,
  HOME_BOOK_MAX_LENGTH,
  HOME_BOOK_REFUSED_TEXT,
  S2C,
  addInteractableResolver,
  atHomeDoor,
  dist,
  doorSpots,
  HOME_DOOR_RADIUS,
  homeDoorIdParts,
  homeDoorInteractable,
  homeLetterboxId,
  type DoorSpots,
  type HomeBookEntryWire,
  type HomeBookResultPayload,
  type HomeDoorInteractable,
  type HomeDoorInteractPayload,
  type House,
  type InteractResult,
  type Interactable,
  type PieceLike,
  type PieceIndex,
  type RateLimitRule,
  type Vec2,
} from '@elsewhere/shared';
import { createActivityRepository, type ActivityRepository, type StoredNote } from '../activities/repository.js';
import type { ModerationService } from '../moderation/index.js';
import { RateLimiter } from '../moderation/rateLimit.js';
import { maskProfanity, sanitizeMultiline } from '../moderation/text.js';
import type { PersistenceService } from '../persistence/index.js';
import type { RoomContext } from '../rooms/RoomContext.js';

/** Entries shown (newest kept). */
export const HOME_BOOK_VISIBLE = 40;
/** Open viewers further than this from the book stop getting pushes. */
const VIEWER_REACH = 8;
export const homeBoard = (profileId: string) => `home:${profileId}`;
const signedKey = (owner: string, day: number) => `homebook:${owner}:${day}`;

export type HomeBookRefusal = 'own_book' | 'not_inside' | 'blocked' | 'muted' | 'empty' | 'too_long' | 'rate_limited' | 'signed_today' | 'not_found' | 'not_yours' | 'bad_request';

export function homeBookText(code: HomeBookRefusal): string {
  switch (code) {
    case 'blocked':
      return HOME_BOOK_REFUSED_TEXT;
    case 'own_book':
      return 'This is your own book — visitors sign it.';
    case 'not_inside':
      return 'Step inside to use the book.';
    case 'muted':
      return 'Writing is paused for you right now.';
    case 'empty':
      return 'Write something first.';
    case 'too_long':
      return `Keep it under ${HOME_BOOK_MAX_LENGTH} characters.`;
    case 'rate_limited':
      return 'Slow down a little — try again in a moment.';
    case 'signed_today':
      return 'You have signed this book today already.';
    case 'not_found':
      return 'It is not there any more.';
    case 'not_yours':
      return 'Only the owner of this home or the person who wrote it can take it down.';
    default:
      return 'That request was not understood.';
  }
}

/** What the door module needs of a home (homes/index.ts HomeRecord). */
export interface DoorHome {
  profileId: string;
  ownerName: string;
  doorPieceId: string;
  house: House;
}

export interface HomeDoorDeps {
  persistence: PersistenceService;
  moderation: ModerationService;
  index: PieceIndex<PieceLike>;
  getHome(profileId: string): DoorHome | undefined;
  worldId?: string;
  now?: () => number;
  /** Rules keyed per PROFILE (default CONFIG.rateLimits.homeBook / report). */
  rate?: Partial<Record<'homeBook' | 'report', RateLimitRule>>;
}

export interface HomeDoorService {
  /** The "hl:" / "hb:" interactable of a current home (resolver; undefined otherwise). */
  resolve(id: string): HomeDoorInteractable | undefined;
  /** Where a home's two things stand now (null without a home / door piece). */
  spotsFor(profileId: string): DoorSpots | null;
  /** May this session use the things by this home's door from where it stands (server position)? */
  atDoor(ctx: RoomContext, sessionId: string, owner: string): boolean;
  /** The caller's OWN letterbox is within reach (range + inside / doorway). Used by the letters service. */
  atOwnLetterbox(ctx: RoomContext, sessionId: string): boolean;
  /** An "hl:" / "hb:" interact (WorldRoom already checked existence and range). */
  interact(ctx: RoomContext, sessionId: string, target: Interactable, payload: HomeDoorInteractPayload): Promise<InteractResult>;
  /** The owner's home was cleared: tell open viewers the book is gone. */
  homeGone(profileId: string): void;
  onRoomCreate(ctx: RoomContext): void;
  onRoomDispose(ctx: RoomContext): void;
  onPlayerLeave(ctx: RoomContext, sessionId: string): void;
  /** Stop resolving (tests). */
  dispose(): void;
  readonly repo: ActivityRepository;
}

/** The previous module's resolver (one live homes service per process; a new one replaces it). */
let unregisterPrevious: (() => void) | null = null;

export function createHomeDoor(deps: HomeDoorDeps): HomeDoorService {
  const { persistence, moderation, index, getHome } = deps;
  const now = deps.now ?? Date.now;
  const repo = createActivityRepository(persistence, deps.worldId ?? 'default');
  const ws = persistence.forWorld(deps.worldId ?? 'default');
  const limiter = new RateLimiter({ homeBook: CONFIG.rateLimits.homeBook, report: CONFIG.rateLimits.report, ...deps.rate }, now);
  const rooms = new Set<RoomContext>();
  /** Open guest-book viewers: owner → (ctx, sid). */
  const viewers = new Map<string, { ctx: RoomContext; sid: string }[]>();

  const spotsFor = (owner: string): DoorSpots | null => {
    const h = getHome(owner);
    return h ? doorSpots(h.house, index) : null;
  };

  function resolve(id: string): HomeDoorInteractable | undefined {
    const parts = homeDoorIdParts(id);
    if (!parts) return undefined;
    const h = getHome(parts.profileId);
    const spots = h ? doorSpots(h.house, index) : null;
    return h && spots ? homeDoorInteractable(parts.kind, h, spots) : undefined;
  }
  unregisterPrevious?.();
  const unregister = addInteractableResolver(resolve);
  unregisterPrevious = unregister;

  const profileOf = (ctx: RoomContext, sid: string) => {
    const pr = ctx.getProfile(sid);
    const pl = ctx.getPlayer(sid);
    const id = pr?.id ?? pl?.profileId;
    return id ? { id, name: pr?.displayName ?? pl?.name ?? '' } : null;
  };
  const posOf = (ctx: RoomContext, sid: string): Vec2 | null => {
    const p = ctx.getPlayer(sid);
    return p ? { x: p.x, z: p.z } : null;
  };

  function atDoor(ctx: RoomContext, sid: string, owner: string): boolean {
    const h = getHome(owner);
    const p = posOf(ctx, sid);
    const spots = h ? doorSpots(h.house, index) : null;
    return !!h && !!p && !!spots && atHomeDoor(h.house, spots, p);
  }

  async function blockedEitherWay(a: string, b: string): Promise<boolean> {
    if (moderation.isBlockedBetween(a, b)) return true;
    const [ra, rb] = await Promise.all([persistence.relations.list(a), persistence.relations.list(b)]);
    return ra.blocked.includes(b) || rb.blocked.includes(a);
  }

  const wire = (n: StoredNote): HomeBookEntryWire => ({ id: n.id, authorProfileId: n.profileId, authorName: n.authorName, text: n.text, ts: n.createdAt });

  /** The book as one viewer may see it (nobody in a block relation with them, nobody they muted). */
  async function bookFor(ctx: RoomContext, sid: string, owner: string): Promise<{ entries: HomeBookEntryWire[]; signedToday: boolean }> {
    const me = profileOf(ctx, sid);
    const notes = await repo.visibleNotes(homeBoard(owner), now(), HOME_BOOK_VISIBLE);
    const rel = me ? await persistence.relations.list(me.id) : { blocked: [], muted: [] };
    const hidden = new Set([...rel.blocked, ...rel.muted]);
    const entries = notes.filter((n) => !me || n.profileId === me.id || (!hidden.has(n.profileId) && !moderation.isBlockedBetween(me.id, n.profileId))).map(wire);
    const signedToday = me ? (await ws.setMembers(signedKey(owner, ctx.worldTime().day), 10_000)).includes(me.id) : false;
    return { entries, signedToday };
  }

  async function sendBook(ctx: RoomContext, sid: string, owner: string): Promise<void> {
    const b = await bookFor(ctx, sid, owner);
    ctx.send(sid, S2C.homeBook, { owner, entries: b.entries, signedToday: b.signedToday });
  }

  function addViewer(ctx: RoomContext, sid: string, owner: string): void {
    for (const [o, list] of viewers) {
      const rest = list.filter((v) => !(v.ctx === ctx && v.sid === sid));
      if (rest.length !== list.length) viewers.set(o, rest);
    }
    viewers.set(owner, [...(viewers.get(owner) ?? []), { ctx, sid }]);
  }
  function dropViewer(ctx: RoomContext, sid: string): void {
    for (const [o, list] of viewers) {
      const rest = list.filter((v) => !(v.ctx === ctx && v.sid === sid));
      if (rest.length) viewers.set(o, rest);
      else viewers.delete(o);
    }
  }
  /** Push the book again to everyone who has it open and is still by it. */
  async function pushBook(owner: string): Promise<void> {
    const list = viewers.get(owner) ?? [];
    const book = spotsFor(owner)?.book;
    const keep: { ctx: RoomContext; sid: string }[] = [];
    for (const v of list) {
      const p = posOf(v.ctx, v.sid);
      if (!rooms.has(v.ctx) || !p || !book || dist(p, book) > VIEWER_REACH) continue;
      keep.push(v);
    }
    if (keep.length) viewers.set(owner, keep);
    else viewers.delete(owner);
    for (const v of keep) await sendBook(v.ctx, v.sid, owner).catch((err) => console.error('[homes] book push failed', err));
  }

  const result = (ctx: RoomContext, sid: string, owner: string, action: HomeBookResultPayload['action'], ok: boolean, text: string) => ctx.send(sid, S2C.homeBookResult, { owner, action, ok, text });
  const refuse = (ctx: RoomContext, sid: string, owner: string, action: HomeBookResultPayload['action'], code: HomeBookRefusal) => result(ctx, sid, owner, action, false, homeBookText(code));

  async function sign(ctx: RoomContext, sid: string, owner: string, text: unknown): Promise<void> {
    const me = profileOf(ctx, sid);
    if (!me) return;
    if (me.id === owner) return refuse(ctx, sid, owner, 'sign', 'own_book');
    if (!atDoor(ctx, sid, owner)) return refuse(ctx, sid, owner, 'sign', 'not_inside');
    // A block either way: one neutral text (it never says who blocked whom).
    if (await blockedEitherWay(me.id, owner)) return refuse(ctx, sid, owner, 'sign', 'blocked');
    if (moderation.chatMutedFor(me.id) > 0) return refuse(ctx, sid, owner, 'sign', 'muted');
    const clean = maskProfanity(sanitizeMultiline(typeof text === 'string' ? text : ''));
    if (!clean) return refuse(ctx, sid, owner, 'sign', 'empty');
    if ([...clean].length > HOME_BOOK_MAX_LENGTH) return refuse(ctx, sid, owner, 'sign', 'too_long');
    if (limiter.take(me.id, 'homeBook') > 0) return refuse(ctx, sid, owner, 'sign', 'rate_limited');
    if (!(await ws.addToSet(signedKey(owner, ctx.worldTime().day), me.id))) return refuse(ctx, sid, owner, 'sign', 'signed_today');
    const note: StoredNote = { id: `note_${randomUUID()}`, boardId: homeBoard(owner), profileId: me.id, authorName: me.name, text: clean, createdAt: now(), expiresAt: null, removedAt: null, removedBy: null };
    await repo.addNote(note);
    result(ctx, sid, owner, 'sign', true, 'Signed. Thank you for visiting.');
    await pushBook(owner);
  }

  async function remove(ctx: RoomContext, sid: string, owner: string, entryId: unknown): Promise<void> {
    const me = profileOf(ctx, sid);
    if (!me) return;
    if (typeof entryId !== 'string' || !entryId || entryId.length > 80) return refuse(ctx, sid, owner, 'remove', 'bad_request');
    if (limiter.take(me.id, 'homeBook') > 0) return refuse(ctx, sid, owner, 'remove', 'rate_limited');
    if (!atDoor(ctx, sid, owner)) return refuse(ctx, sid, owner, 'remove', 'not_inside');
    const note = await repo.getNote(entryId);
    if (!note || note.boardId !== homeBoard(owner) || note.removedAt) return refuse(ctx, sid, owner, 'remove', 'not_found');
    const by = me.id === owner ? 'owner' : note.profileId === me.id ? 'author' : null;
    if (!by) return refuse(ctx, sid, owner, 'remove', 'not_yours');
    if (!(await repo.removeNote(entryId, now(), by))) return refuse(ctx, sid, owner, 'remove', 'not_found');
    result(ctx, sid, owner, 'remove', true, 'Taken down.');
    await pushBook(owner);
  }

  async function report(ctx: RoomContext, sid: string, owner: string, entryId: unknown): Promise<void> {
    const me = profileOf(ctx, sid);
    if (!me) return;
    if (typeof entryId !== 'string' || !entryId || entryId.length > 80) return refuse(ctx, sid, owner, 'report', 'bad_request');
    if (limiter.take(me.id, 'report') > 0) return refuse(ctx, sid, owner, 'report', 'rate_limited');
    const note = await repo.getNote(entryId);
    if (!note || note.boardId !== homeBoard(owner) || note.removedAt) return refuse(ctx, sid, owner, 'report', 'not_found');
    if (note.profileId === me.id) return result(ctx, sid, owner, 'report', false, 'That one is yours — you can take it down instead.');
    await persistence.reports.add({
      id: `rep_${randomUUID()}`,
      ts: now(),
      reporterProfileId: me.id,
      targetProfileId: note.profileId,
      reason: 'inappropriate_content',
      details: `${note.boardId} entry ${note.id}`,
      evidence: [`[${new Date(note.createdAt).toISOString()}] (home guest book ${note.boardId}) ${note.authorName} <${note.profileId}>: ${note.text}`],
      status: 'open',
    });
    result(ctx, sid, owner, 'report', true, 'Reported. Thank you — a moderator will read it.');
  }

  const service: HomeDoorService = {
    repo,
    resolve,
    spotsFor,
    atDoor,

    atOwnLetterbox(ctx, sid) {
      const me = profileOf(ctx, sid);
      const p = posOf(ctx, sid);
      const it = me ? resolve(homeLetterboxId(me.id)) : undefined;
      return !!it && !!p && dist(p, it.position) <= HOME_DOOR_RADIUS + CONFIG.interaction.serverSlack && atDoor(ctx, sid, me!.id);
    },

    async interact(ctx, sid, target, m) {
      const parts = homeDoorIdParts(target.id);
      const me = profileOf(ctx, sid);
      if (!parts || !me || !resolve(target.id)) return { id: target.id, ok: false, error: 'not_found' };
      const owner = parts.profileId;
      const action = typeof m?.action === 'string' ? m.action : 'open';
      if (parts.kind === 'letterbox') {
        // Only the owner opens it; anyone else gets nothing at all.
        if (me.id !== owner) return { id: target.id, ok: false, error: 'forbidden' };
        if (!atDoor(ctx, sid, owner)) return { id: target.id, ok: false, error: 'too_far' };
        return { id: target.id, ok: true, ui: { panel: 'activity', station: target.id } };
      }
      switch (action) {
        case 'open':
          if (!atDoor(ctx, sid, owner)) return { id: target.id, ok: false, error: 'too_far' };
          addViewer(ctx, sid, owner);
          await sendBook(ctx, sid, owner);
          return { id: target.id, ok: true, ui: { panel: 'activity', station: target.id } };
        case 'close':
          dropViewer(ctx, sid);
          return { id: target.id, ok: true };
        case 'sign':
          await sign(ctx, sid, owner, m.text);
          return { id: target.id, ok: true };
        case 'remove':
          await remove(ctx, sid, owner, m.entryId);
          return { id: target.id, ok: true };
        case 'report':
          await report(ctx, sid, owner, m.entryId);
          return { id: target.id, ok: true };
        default:
          return { id: target.id, ok: false, error: 'bad_request' };
      }
    },

    homeGone(profileId) {
      const list = viewers.get(profileId) ?? [];
      viewers.delete(profileId);
      for (const v of list) if (rooms.has(v.ctx)) v.ctx.send(v.sid, S2C.homeBook, { owner: profileId, entries: [], signedToday: false, closed: true });
    },

    onRoomCreate(ctx) {
      rooms.add(ctx);
    },
    onRoomDispose(ctx) {
      rooms.delete(ctx);
      for (const [o, list] of viewers) viewers.set(o, list.filter((v) => v.ctx !== ctx));
    },
    onPlayerLeave(ctx, sid) {
      dropViewer(ctx, sid);
    },
    dispose() {
      unregister();
      if (unregisterPrevious === unregister) unregisterPrevious = null;
    },
  };
  return service;
}
