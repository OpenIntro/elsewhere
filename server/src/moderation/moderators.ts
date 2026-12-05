/**
 * Brief MO: moderating from inside the game.
 *
 * Who is a moderator is decided HERE, per action, from the acting session's own profile: its id is listed in
 * MODERATOR_PROFILES (env, `ENV.moderatorProfiles`) AND the session's profile is registered (the room's copy and
 * the stored row, re-read every time) AND that account still has a live registered session (a moderator who
 * logged out everywhere is no longer one on a socket left open) — or is an external (Supabase) account. Never a
 * client flag; nothing is cached across actions. S2C.modStatus only shows the UI.
 *
 * C2S.mod reaches this service from its own room hook (the menu-order / time-sync pattern:
 * `matchMaker.getLocalRoomById(ctx.roomId).onMessage`), so WorldRoom's routing is not edited. Order of checks:
 * a joined player → the per-profile `mod` rate limit → moderator → a valid payload → the action's own rules
 * (no self-targeting, no moderator-on-moderator, durations from MOD_DURATIONS, reasons) → the existing admin
 * code path (moderation.sanction / revokeSanction, ctx.kick over roomRegistry, building.adminRemove /
 * adminRemoveProfile, activities.adminRemoveNote). Every action a VALID moderator attempts, refused ones included
 * (self, other_moderator, rate_limited, ...), is audited: one log line and one entry in a `world_kv` ring
 * (`mod:audit:<0..19>`, 50 entries each = the last 1,000; when it wraps, the oldest bucket of 50 is started again, so it
 * holds the newest 951-1,000). A refusal of anyone else (not_moderator, or a rate-limited non-moderator) is a log line
 * only — at most one per profile per 10 s — and never touches the ring or the database, so a guest flood cannot push
 * real moderator actions out of it. Never a world event. Reports and sanctions go only to the asking moderator session (ctx.send) and are not kept here.
 */
import { matchMaker } from '@colyseus/core';
import { C2S, MOD_DURATIONS, MOD_NOTE_MAX, MOD_REASON_MAX, S2C, type ModActionPayload, type ModRefusal, type ModReportWire, type ModResultPayload, type ModSanctionKind, type ModSanctionWire } from '@elsewhere/shared';
import type { ActivityService } from '../activities/index.js';
import type { BuildingService } from '../building/index.js';
import type { PersistenceService, StoredProfile } from '../persistence/index.js';
import { roomRegistry, type RoomContext, type RoomHooks } from '../rooms/RoomContext.js';
import type { ModerationService } from './index.js';
import { sanitizeText } from './text.js';

export type ModAction = ModActionPayload['action'];
export const MOD_ACTIONS: readonly ModAction[] = ['sanction', 'lift', 'kick', 'removePiece', 'removePieces', 'removeNote', 'listReports', 'resolveReport'];

export interface ModAuditEntry {
  at: number;
  moderatorId: string;
  /** The action asked for ('invalid' when the payload named none we know). */
  action: ModAction | 'invalid';
  /** The target id (profile, sanction, piece, note or report), '' when none. */
  target: string;
  ok: boolean;
  reason?: ModRefusal;
  /** A short server-written detail (kind and minutes, count removed); never evidence text. */
  detail?: string;
}

export interface ModeratorListEntry {
  profileId: string;
  name: string;
  kind: 'guest' | 'registered' | 'missing';
  valid: boolean;
}

export interface ModeratorTools extends RoomHooks {
  /** Boot: read the audit ring and check every listed id (one warning per missing / guest id, one info line). */
  load(): Promise<void>;
  /** Listed and registered (as last read: boot, or the last action's per-session check). UI and admin only. */
  isModerator(profileId: string): boolean;
  /** The authoritative per-action check, from the acting session's own profile. */
  sessionIsModerator(ctx: RoomContext, sessionId: string): Promise<boolean>;
  /** Handle one C2S.mod (also sends S2C.modResult, and S2C.modReports for listReports). */
  handle(ctx: RoomContext, sessionId: string, raw: unknown): Promise<ModResultPayload>;
  list(): Promise<ModeratorListEntry[]>;
  /** Newest first. */
  audit(limit: number): ModAuditEntry[];
  /** Resolves when every audit write so far is stored. */
  flushAudit(): Promise<void>;
}

export interface ModeratorToolsOptions {
  persistence: PersistenceService;
  moderation: ModerationService;
  building: BuildingService | undefined;
  activities: ActivityService;
  moderatorIds: readonly string[];
  now?: () => number;
  /** Log sink (tests). */
  log?: (line: string) => void;
  warn?: (line: string) => void;
}

/** Audit ring geometry: 20 buckets × 50 entries = the last 1,000 actions. */
export const AUDIT_BUCKETS = 20;
export const AUDIT_BUCKET_SIZE = 50;
const auditKey = (n: number) => `mod:audit:${n}`;
/** The server refuses `removePieces` for a profile with more pieces than this (the REST route can). */
export const MOD_REMOVE_PIECES_MAX = 2000;
/** Open reports sent per listReports. */
export const MOD_REPORTS_MAX = 50;
/** A moderator's rate-limited flood is audited at most once per profile this often; a non-moderator's refusals are
 * logged (never audited) at most once per profile this often. The rest are dropped silently. */
const RATE_AUDIT_EVERY_MS = 10_000;
/** Profiles remembered for the bounded refusal log before old entries are pruned. */
const QUIET_LOG_KEEP = 5000;
const REASON_MIN = 3;

interface Bucket {
  /** Sequence number of entries[0]. */
  start: number;
  entries: ModAuditEntry[];
}

/** An id-like string from a payload (≤ 80 chars), or undefined. */
const idOf = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 && v.length <= 80 ? v : undefined);
/** A target for the log line and the ring: only id characters, at most 80. */
const safe = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 80).replace(/[^A-Za-z0-9_.:-]/g, '?') : '');
const KIND_LABEL: Record<ModSanctionKind, string> = { chat_mute: 'chat mute', ban: 'ban', build_ban: 'building ban' };
const duration = (m: number | null) => (m === null ? 'for good' : m % 1440 === 0 ? `for ${m / 1440 === 1 ? '24 hours' : `${m / 1440} days`}` : `for ${m / 60 === 1 ? '1 hour' : `${m / 60} hours`}`);

export function createModeratorTools(opts: ModeratorToolsOptions): ModeratorTools {
  const { persistence, moderation, building, activities } = opts;
  const now = opts.now ?? Date.now;
  const log = opts.log ?? ((l: string) => console.log(l));
  const warn = opts.warn ?? ((l: string) => console.warn(l));
  const listed = new Set(opts.moderatorIds);
  /** Listed ids last seen as stored registered profiles (UI / admin only; actions re-check). */
  const known = new Set<string>();
  const ws = persistence.worldState;
  const buckets: Bucket[] = Array.from({ length: AUDIT_BUCKETS }, () => ({ start: 0, entries: [] }));
  let head = 0;
  let writes: Promise<unknown> = Promise.resolve();
  const lastRateAudit = new Map<string, number>();
  /** Last log line per non-moderator profile (refusals that never reach the ring). */
  const lastQuietLog = new Map<string, number>();
  const routed = new WeakSet<RoomContext>();

  const line = (e: ModAuditEntry) => `[mod] ${safe(e.moderatorId) || '-'} ${e.action} ${safe(e.target) || '-'} ${e.ok ? 'ok' : e.reason ?? 'refused'}`;

  /** A refusal of someone who is not a valid moderator: a log line at most once per profile per 10 s; no ring, no DB. */
  function logQuiet(e: ModAuditEntry): void {
    const last = lastQuietLog.get(e.moderatorId);
    if (last !== undefined && e.at - last < RATE_AUDIT_EVERY_MS) return;
    if (lastQuietLog.size >= QUIET_LOG_KEEP) {
      for (const [k, t] of lastQuietLog) if (e.at - t >= RATE_AUDIT_EVERY_MS) lastQuietLog.delete(k);
      if (lastQuietLog.size >= QUIET_LOG_KEEP) lastQuietLog.clear();
    }
    lastQuietLog.set(e.moderatorId, e.at);
    log(line(e));
  }

  /** An action a valid moderator attempted: the log line and the ring. */
  function record(e: ModAuditEntry): void {
    log(line(e));
    const seq = head++;
    const n = Math.floor(seq / AUDIT_BUCKET_SIZE) % AUDIT_BUCKETS;
    const b = buckets[n]!;
    if (seq % AUDIT_BUCKET_SIZE === 0) {
      b.start = seq;
      b.entries = [];
    }
    b.entries.push(e);
    const value = { start: b.start, entries: b.entries.slice() };
    writes = writes.then(() => ws.setKv(auditKey(n), value)).catch((err) => console.error('[mod] audit write failed', err));
  }

  async function storedProfile(id: string): Promise<StoredProfile | null> {
    try {
      return await persistence.profiles.get(id);
    } catch {
      return null;
    }
  }

  async function sessionIsModerator(ctx: RoomContext, sid: string): Promise<boolean> {
    const live = ctx.getProfile(sid);
    if (!live || !listed.has(live.id) || live.kind !== 'registered') return false;
    const stored = await storedProfile(live.id);
    if (!stored || stored.kind !== 'registered') {
      known.delete(live.id);
      return false;
    }
    if (!stored.externalId) {
      // A moderator who logged out (every session revoked or expired) is not one on a socket left open.
      const rows = await persistence.sql.query('SELECT 1 FROM sessions WHERE profile_id = $1 AND kind = $2 AND revoked_at IS NULL AND expires_at > $3 LIMIT 1', [live.id, 'registered', now()]);
      if (!rows.length) return false;
    }
    known.add(live.id);
    return true;
  }

  /** Rate-limited path only: sessionIsModerator, remembered per listed id for RATE_AUDIT_EVERY_MS. */
  const floodCheck = new Map<string, { at: number; ok: boolean }>();
  async function floodVerified(ctx: RoomContext, sid: string, profileId: string, t: number): Promise<boolean> {
    const c = floodCheck.get(profileId);
    if (c && t - c.at < RATE_AUDIT_EVERY_MS) return c.ok;
    const ok = await sessionIsModerator(ctx, sid);
    floodCheck.set(profileId, { at: t, ok });
    return ok;
  }

  /** Online session of a profile in any room. */
  function online(profileId: string): { ctx: RoomContext; sid: string } | null {
    for (const c of roomRegistry) {
      const sid = c.sessionForProfile(profileId);
      if (sid) return { ctx: c, sid };
    }
    return null;
  }
  async function nameOf(profileId: string): Promise<string> {
    const o = online(profileId);
    const live = o ? o.ctx.getPlayer(o.sid)?.name : undefined;
    return live ?? (await storedProfile(profileId))?.displayName ?? '';
  }

  type Outcome = { ok: true; text: string; target?: string; detail?: string; removed?: number } | { ok: false; reason: ModRefusal; text: string; target?: string };
  const refuse = (reason: ModRefusal, text: string, target?: string): Outcome => ({ ok: false, reason, text, ...(target !== undefined ? { target } : {}) });
  /**
   * No self-targeting, no moderator-on-moderator: a listed id whose stored profile is registered (read now).
   * A listed GUEST id is not a moderator (not active until it registers), so it gets no protection either.
   */
  async function guard(meId: string, targetProfileId: string, target: string): Promise<Outcome | null> {
    if (targetProfileId === meId) return refuse('self', 'You can’t do that to yourself.', target);
    if (listed.has(targetProfileId) && (await storedProfile(targetProfileId))?.kind === 'registered') return refuse('other_moderator', 'You can’t do that to another moderator.', target);
    return null;
  }

  async function run(ctx: RoomContext, sid: string, me: StoredProfile, p: Record<string, unknown>, action: ModAction): Promise<Outcome> {
    switch (action) {
      case 'sanction': {
        const profileId = idOf(p.profileId);
        const kind = p.kind === 'chat_mute' || p.kind === 'ban' || p.kind === 'build_ban' ? p.kind : undefined;
        if (!profileId || !kind) return refuse('bad_request', 'That request wasn’t understood.', safe(p.profileId));
        const minutes = p.minutes;
        if (!(minutes === null || typeof minutes === 'number') || !MOD_DURATIONS[kind].includes(minutes)) return refuse('bad_request', 'That duration isn’t one of the choices.', profileId);
        const reason = sanitizeText(p.reason);
        if ([...reason].length > MOD_REASON_MAX) return refuse('reason_required', `Keep the reason to ${MOD_REASON_MAX} characters.`, profileId);
        if (kind !== 'chat_mute' && [...reason].length < REASON_MIN) return refuse('reason_required', 'Give a reason (at least 3 characters).', profileId);
        const g = await guard(me.id, profileId, profileId);
        if (g) return g;
        const target = await storedProfile(profileId);
        if (!target) return refuse('not_found', 'No such player.', profileId);
        await moderation.sanction({ profileId, kind, minutes, reason: reason || 'moderator action', createdBy: `mod:${me.id}` });
        const name = (await nameOf(profileId)) || 'They';
        const text = kind === 'chat_mute' ? `${name} can’t chat ${duration(minutes)}.` : kind === 'ban' ? `${name} is banned ${duration(minutes)}.` : `${name} can’t build ${duration(minutes)}.`;
        return { ok: true, text, target: profileId, detail: `${kind} ${minutes ?? 'permanent'}` };
      }
      case 'lift': {
        const sanctionId = idOf(p.sanctionId);
        if (!sanctionId) return refuse('bad_request', 'That request wasn’t understood.', safe(p.sanctionId));
        const s = (await persistence.sanctions.active(now())).find((x) => x.id === sanctionId);
        if (!s) return refuse('not_found', 'That sanction is no longer active.', sanctionId);
        const g = await guard(me.id, s.profileId, sanctionId);
        if (g) return g;
        if (!(await moderation.revokeSanction(sanctionId))) return refuse('not_found', 'That sanction is no longer active.', sanctionId);
        const name = await nameOf(s.profileId);
        return { ok: true, text: `Lifted ${name ? `${name}’s` : 'the'} ${KIND_LABEL[s.kind as ModSanctionKind] ?? 'sanction'}.`, target: sanctionId, detail: `${s.kind} on ${safe(s.profileId)}` };
      }
      case 'kick': {
        const profileId = idOf(p.profileId);
        if (!profileId) return refuse('bad_request', 'That request wasn’t understood.', safe(p.profileId));
        const g = await guard(me.id, profileId, profileId);
        if (g) return g;
        const reason = sanitizeText(p.reason);
        if ([...reason].length > MOD_REASON_MAX) return refuse('reason_required', `Keep the reason to ${MOD_REASON_MAX} characters.`, profileId);
        let kicked = 0;
        let name = '';
        for (const c of roomRegistry) {
          const s = c.sessionForProfile(profileId);
          if (!s) continue;
          name ||= c.getPlayer(s)?.name ?? '';
          c.kick(s, 'kicked');
          kicked++;
        }
        if (!kicked) return refuse('not_found', 'They aren’t on the island right now.', profileId);
        return { ok: true, text: `${name || 'They'} ${name ? 'was' : 'were'} removed from the island. They can come back.`, target: profileId, ...(reason ? { detail: 'with a reason' } : {}) };
      }
      case 'removePiece': {
        const pieceId = idOf(p.pieceId);
        if (!pieceId) return refuse('bad_request', 'That request wasn’t understood.', safe(p.pieceId));
        const piece = building?.index.get(pieceId);
        if (!building || !piece) return refuse('not_found', 'That piece is already gone.', pieceId);
        const g = await guard(me.id, piece.ownerId, pieceId);
        if (g) return g;
        const removed = await building.adminRemove([pieceId]);
        if (!removed.length) return refuse('not_found', 'That piece is already gone.', pieceId);
        return { ok: true, text: removed.length === 1 ? 'Removed.' : `Removed, with ${removed.length - 1} resting on it.`, target: pieceId, removed: removed.length, detail: `${removed.length} removed (owner ${safe(piece.ownerId)})` };
      }
      case 'removePieces': {
        const profileId = idOf(p.profileId);
        if (!profileId) return refuse('bad_request', 'That request wasn’t understood.', safe(p.profileId));
        const g = await guard(me.id, profileId, profileId);
        if (g) return g;
        if (!building) return refuse('not_found', 'Building is off.', profileId);
        const count = building.index.countFor(profileId);
        if (!count) return refuse('not_found', 'They have no pieces.', profileId);
        if (count > MOD_REMOVE_PIECES_MAX) return refuse('failed', `They have ${count} pieces — too many to remove from here. Use the admin tools.`, profileId);
        const removed = await building.adminRemoveProfile(profileId);
        return { ok: true, text: `Removed ${removed.length} piece${removed.length === 1 ? '' : 's'}.`, target: profileId, removed: removed.length, detail: `${removed.length} removed` };
      }
      case 'removeNote': {
        const noteId = idOf(p.noteId);
        if (!noteId) return refuse('bad_request', 'That request wasn’t understood.', safe(p.noteId));
        const row = (await persistence.sql.query<{ profile_id: string; removed_at: unknown }>('SELECT profile_id, removed_at FROM activity_notes WHERE id = $1', [noteId]))[0];
        if (!row || (row.removed_at !== null && row.removed_at !== undefined)) return refuse('not_found', 'That note is already gone.', noteId);
        const g = await guard(me.id, String(row.profile_id), noteId);
        if (g) return g;
        if (!(await activities.adminRemoveNote(noteId))) return refuse('not_found', 'That note is already gone.', noteId);
        return { ok: true, text: 'Note taken down.', target: noteId, detail: `author ${safe(row.profile_id)}` };
      }
      case 'listReports': {
        const rows = await persistence.sql.query<Record<string, unknown>>("SELECT * FROM reports WHERE status = 'open' OR status IS NULL ORDER BY ts DESC LIMIT $1", [MOD_REPORTS_MAX]);
        const names = new Map<string, string>();
        const nm = async (id: string) => {
          if (!names.has(id)) names.set(id, await nameOf(id));
          return names.get(id) ?? '';
        };
        const reports: ModReportWire[] = [];
        for (const r of rows) {
          const target = String(r.target_profile_id);
          reports.push({
            id: String(r.id),
            ts: Number(r.ts),
            reason: String(r.reason),
            targetProfileId: target,
            targetName: await nm(target),
            reporterName: await nm(String(r.reporter_profile_id)),
            details: r.details ? String(r.details) : '',
            evidence: evidenceOf(r.evidence),
          });
        }
        const sanctions: ModSanctionWire[] = [];
        for (const s of (await persistence.sanctions.active(now())).slice(0, 200)) {
          sanctions.push({ id: s.id, profileId: s.profileId, name: await nm(s.profileId), kind: s.kind as ModSanctionKind, reason: s.reason, createdAt: s.createdAt, expiresAt: s.expiresAt, createdBy: s.createdBy });
        }
        ctx.send(sid, S2C.modReports, { reports, sanctions });
        return { ok: true, text: `${reports.length} open report${reports.length === 1 ? '' : 's'}.`, detail: `${reports.length} reports, ${sanctions.length} sanctions` };
      }
      case 'resolveReport': {
        const reportId = idOf(p.reportId);
        if (!reportId) return refuse('bad_request', 'That request wasn’t understood.', safe(p.reportId));
        const row = (await persistence.sql.query<{ target_profile_id: string; status: string | null }>('SELECT target_profile_id, status FROM reports WHERE id = $1', [reportId]))[0];
        if (!row || row.status === 'closed') return refuse('not_found', 'That report is already closed.', reportId);
        const g = await guard(me.id, String(row.target_profile_id), reportId);
        if (g) return g;
        const note = sanitizeText(p.note).slice(0, MOD_NOTE_MAX);
        const suffix = ` [closed by moderator ${sanitizeText(me.displayName).slice(0, 40)} ${new Date(now()).toISOString()}${note ? `: ${note}` : ''}]`;
        const done = await persistence.sql.write("UPDATE reports SET status = 'closed', details = COALESCE(details, '') || $2 WHERE id = $1 AND (status = 'open' OR status IS NULL) RETURNING id", [reportId, suffix]);
        if (!done.length) return refuse('not_found', 'That report is already closed.', reportId);
        return { ok: true, text: 'Report closed.', target: reportId, ...(note ? { detail: 'with a note' } : {}) };
      }
    }
  }

  async function handle(ctx: RoomContext, sid: string, raw: unknown): Promise<ModResultPayload> {
    const profile = ctx.getProfile(sid);
    const p = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
    const action: ModAction | 'invalid' = typeof p.action === 'string' && (MOD_ACTIONS as readonly string[]).includes(p.action) ? (p.action as ModAction) : 'invalid';
    const wireAction = (action === 'invalid' ? 'listReports' : action) as ModAction;
    const answer = (r: ModResultPayload) => {
      ctx.send(sid, S2C.modResult, r);
      return r;
    };
    const who = profile?.id ?? '';
    const rawTarget = safe(p.profileId ?? p.pieceId ?? p.noteId ?? p.sanctionId ?? p.reportId ?? '');
    if (!profile || !ctx.getPlayer(sid)) return { action: wireAction, ok: false, reason: 'not_moderator', text: 'Not joined.' };

    // The per-profile bucket first, for everyone: a flood is cheap to refuse. Only a valid moderator's flood is
    // sampled into the audit ring (and only a listed id is ever looked up); anyone else's is a bounded log line.
    const wait = moderation.rateLimiter.take(`mod:${profile.id}`, 'mod');
    if (wait > 0) {
      const t = now();
      // Cycle 09 QA: a verified moderator's own `mod` flood is still refused, but it is not a strike towards the
      // general auto-mute (the owner is the only moderator; a quick run of removals must not mute them). Anyone
      // else's flood strikes as before. The live-session check is cached per listed id for RATE_AUDIT_EVERY_MS,
      // so a flood costs at most one lookup per 10 s.
      const verified = listed.has(profile.id) && (await floodVerified(ctx, sid, profile.id, t));
      if (!verified) moderation.noteRateLimited(ctx, sid, C2S.mod);
      const e: ModAuditEntry = { at: t, moderatorId: who, action, target: rawTarget, ok: false, reason: 'rate_limited' };
      if (!listed.has(profile.id)) logQuiet(e);
      else if (t - (lastRateAudit.get(profile.id) ?? -Infinity) >= RATE_AUDIT_EVERY_MS) {
        lastRateAudit.set(profile.id, t);
        if (verified) record(e);
        else logQuiet(e);
      }
      return answer({ action: wireAction, ok: false, reason: 'rate_limited', text: 'Too quick — wait a moment.' });
    }
    if (!(await sessionIsModerator(ctx, sid))) {
      logQuiet({ at: now(), moderatorId: who, action, target: rawTarget, ok: false, reason: 'not_moderator' });
      return answer({ action: wireAction, ok: false, reason: 'not_moderator', text: 'Only moderators can do that.' });
    }
    if (action === 'invalid') {
      record({ at: now(), moderatorId: who, action, target: rawTarget, ok: false, reason: 'bad_request' });
      return answer({ action: wireAction, ok: false, reason: 'bad_request', text: 'That request wasn’t understood.' });
    }
    let out: Outcome;
    try {
      out = await run(ctx, sid, profile, p, action);
    } catch (err) {
      console.error('[mod] action failed', action, err);
      out = refuse('failed', 'Something went wrong. Try again.', rawTarget);
    }
    const target = out.target ?? (action === 'listReports' ? '' : rawTarget);
    if (out.ok) {
      record({ at: now(), moderatorId: who, action, target, ok: true, ...(out.detail ? { detail: out.detail } : {}) });
      return answer({ action, ok: true, text: out.text, ...(out.removed !== undefined ? { removed: out.removed } : {}) });
    }
    record({ at: now(), moderatorId: who, action, target, ok: false, reason: out.reason });
    return answer({ action, ok: false, reason: out.reason, text: out.text });
  }

  function route(ctx: RoomContext): void {
    if (routed.has(ctx)) return;
    const room = matchMaker.getLocalRoomById(ctx.roomId);
    if (!room) return;
    routed.add(ctx);
    room.onMessage(C2S.mod, (client: { sessionId: string }, raw: unknown) => {
      const sid = client.sessionId;
      if (!ctx.getPlayer(sid)) return;
      handle(ctx, sid, raw).catch((err: unknown) => {
        console.error('[mod] handler failed', err);
        ctx.error(sid, 'internal', 'Something went wrong', C2S.mod);
      });
    });
  }

  return {
    async load() {
      for (let n = 0; n < AUDIT_BUCKETS; n++) {
        const b = await ws.getKv<Bucket>(auditKey(n));
        if (b && Array.isArray(b.entries) && Number.isFinite(b.start)) buckets[n] = { start: b.start, entries: b.entries.slice(0, AUDIT_BUCKET_SIZE) };
      }
      head = Math.max(0, ...buckets.map((b) => (b.entries.length ? b.start + b.entries.length : 0)));
      for (const id of listed) {
        const p = await storedProfile(id);
        if (!p) warn(`[mod] MODERATOR_PROFILES: ${id} not active (no such profile yet; it becomes a moderator once that profile exists and is registered)`);
        else if (p.kind !== 'registered') warn(`[mod] MODERATOR_PROFILES: ${id} not active until that profile registers (a guest profile; moderators need a registered account)`);
        else known.add(id);
      }
      log(`[mod] ${known.size} valid moderator${known.size === 1 ? '' : 's'}${listed.size ? ` (${listed.size} listed)` : ''}`);
    },
    isModerator: (profileId) => listed.has(profileId) && known.has(profileId),
    sessionIsModerator,
    handle,
    async list() {
      const out: ModeratorListEntry[] = [];
      for (const id of listed) {
        const p = await storedProfile(id);
        out.push({ profileId: id, name: p?.displayName ?? '', kind: p ? p.kind : 'missing', valid: p?.kind === 'registered' });
      }
      return out;
    },
    audit(limit) {
      const all = buckets.flatMap((b) => b.entries.map((e, i) => ({ seq: b.start + i, e })));
      all.sort((x, y) => y.seq - x.seq);
      return all.slice(0, Math.max(0, limit)).map((x) => x.e);
    },
    async flushAudit() {
      await writes;
    },
    async onPlayerJoin(ctx, sid) {
      route(ctx);
      if (await sessionIsModerator(ctx, sid)) ctx.send(sid, S2C.modStatus, { moderator: true });
    },
    onPlayerLeave(ctx, sid) {
      const p = ctx.getProfile(sid);
      if (p) {
        lastRateAudit.delete(p.id);
        floodCheck.delete(p.id);
      }
      // lastQuietLog is kept across a leave (rejoining must not reset the log bound); it is pruned by size.
    },
  };
}

function evidenceOf(v: unknown): string[] {
  let arr: unknown = v;
  if (typeof v === 'string') {
    try {
      arr = JSON.parse(v);
    } catch {
      arr = [];
    }
  }
  return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string').slice(0, 50) : [];
}
