/**
 * Admin REST tools, gated by the ADMIN_TOKEN env (Authorization: Bearer <ADMIN_TOKEN>
 * or X-Admin-Token). When ADMIN_TOKEN is unset every admin route answers 404.
 *
 *   GET    /api/admin/reports?limit=50
 *   GET    /api/admin/sanctions?active=1
 *   POST   /api/admin/sanctions        { profileId, kind: 'chat_mute'|'ban', minutes?, reason }
 *   DELETE /api/admin/sanctions/:id
 *   POST   /api/admin/kick             { profileId? , sessionId?, reason? }
 *   GET    /api/admin/players
 *   POST   /api/admin/gazette/compile  { periodStart?, periodEnd?, replace? }  (a period with an issue: { issue, existing: true })
 *   GET    /api/admin/build/pieces?owner=&limit=   placed pieces, newest first
 *   DELETE /api/admin/build/pieces/:id             remove a piece (+ what rests on it)
 *   DELETE /api/admin/build/profiles/:profileId    remove every piece of a profile
 *   GET    /api/admin/build/stats?bench=1&reset=1  counts, validation/collision timing, event-loop delay (reset: new window)
 *   GET    /api/admin/build/nature?profile=        cleared bushes / rocks (who, when)
 *   DELETE /api/admin/build/nature/:id             restore one cleared bush / rock
 *   DELETE /api/admin/build/nature/profiles/:profileId  restore everything a profile cleared
 *   GET    /api/admin/notes?board=&limit=          notices / guest-book / tide-log entries (removed included)
 *   DELETE /api/admin/notes/:id                    remove one entry (moderation)
 *   GET    /api/admin/letters?profile=             one profile's letters + receive switch (read-only)
 *   GET    /api/admin/weather                      weather payload now + env and admin overrides
 *   POST   /api/admin/weather  { weather?, cover?, season?, festive?, phase? } | { reset: true }  memory-only override
 *   GET    /api/admin/moderators                  MODERATOR_PROFILES with validity + the newest 200 audit entries (Brief MO)
 *   GET    /api/admin/perf?since=<ms>&limit=<n ≤ 2000>   opt-in performance readings (newest first) + medians
 *   DELETE /api/admin/perf                     wipe every stored performance reading
 *   GET    /api/admin/disk?prune=dry            disk, database and table sizes + one readable line; prune=dry: what
 *                                               the next nightly tidy-up would delete (counts only). 1 per 10 s (Brief DW)
 *   GET    /api/admin/backup                    download elsewhere-<date>.tar.gz, the whole world (PGlite only; one at a
 *                                               time, 1 per 10 min; restore with scripts/restore-backup.mjs) (Brief DW)
 * Sanction kinds: chat_mute | ban | build_ban (may play and chat, may not build).
 */
import { timingSafeEqual } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { API, CONFIG, SEASONS, SEASON_PHASES, parseSeasonPhase, parseWeatherForce, type Season, type WeatherOverride } from '@elsewhere/shared';
import { ENV } from '../env.js';
import { isBackupRefusal } from '../housekeeping/index.js';
import { roomRegistry } from '../rooms/RoomContext.js';
import { services } from '../services.js';
import { addressKey } from './addressLimits.js';
import { ApiFailure } from './errors.js';
import { perfReadingsFor } from './perfReadings.js';
import { OVERRIDE_LOG_SHOWN, appendOverride, readOverrides } from '../weather/overrideLog.js';

/** Cycle 12 (Brief AL): explicit-period compiles, one at a time (the compile handler's queue). */
let explicitCompiles: Promise<unknown> = Promise.resolve();

function isAdmin(req: Request): boolean {
  const expected = ENV.adminToken;
  if (!expected) return false;
  const h = req.headers.authorization;
  const given = h?.startsWith('Bearer ') ? h.slice(7) : typeof req.headers['x-admin-token'] === 'string' ? req.headers['x-admin-token'] : '';
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

type Handler = (req: Request, res: Response) => Promise<unknown>;
const route = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => {
  if (!ENV.adminToken) return next(new ApiFailure('not_found', 'Unknown API route'));
  if (!isAdmin(req)) return next(new ApiFailure('unauthorized', 'Admin token required'));
  fn(req, res).then((body) => {
    if (!res.headersSent) res.json(body);
  }, next);
};

/** Brief DW: the disk report is a dozen COUNT(*)s and a directory walk: at most one per 10 s per process. */
const DISK_EVERY_MS = 10_000;
let diskAt = 0;

const str = (v: unknown, max = 200) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : undefined);

export function createAdminRouter(): Router {
  const r = express.Router();

  r.get(
    API.adminReports,
    route(async (req) => {
      const limit = Math.min(500, Math.max(1, Number.parseInt(String(req.query.limit ?? '50'), 10) || 50));
      return { reports: await services().persistence.reports.list(limit) };
    }),
  );

  r.get(
    API.adminSanctions,
    route(async (req) => {
      const p = services().persistence;
      return { sanctions: req.query.active ? await p.sanctions.active(Date.now()) : await p.sanctions.list(200) };
    }),
  );

  r.post(
    API.adminSanctions,
    route(async (req) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const profileId = str(b.profileId, 80);
      const kind = b.kind === 'ban' || b.kind === 'chat_mute' || b.kind === 'build_ban' ? b.kind : undefined;
      if (!profileId || !kind) throw new ApiFailure('bad_request', 'profileId and kind (chat_mute|ban|build_ban) required');
      if (!(await services().persistence.profiles.get(profileId))) throw new ApiFailure('not_found', 'No such profile');
      const minutes = b.minutes === undefined || b.minutes === null ? null : Number(b.minutes);
      if (minutes !== null && (!Number.isFinite(minutes) || minutes <= 0)) throw new ApiFailure('bad_request', 'minutes must be a positive number (omit for permanent)');
      const sanction = await services().moderation.sanction({ profileId, kind, minutes, reason: str(b.reason, 300) ?? 'admin action', createdBy: 'admin' });
      return { sanction };
    }),
  );

  r.delete(
    API.adminSanction,
    route(async (req) => {
      const ok = await services().moderation.revokeSanction(String(req.params.id));
      if (!ok) throw new ApiFailure('not_found', 'No active sanction with that id');
      return { ok: true };
    }),
  );

  r.post(
    API.adminKick,
    route(async (req) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const profileId = str(b.profileId, 80);
      const sessionId = str(b.sessionId, 80);
      if (!profileId && !sessionId) throw new ApiFailure('bad_request', 'profileId or sessionId required');
      let kicked = 0;
      for (const ctx of roomRegistry) {
        const sid = sessionId && ctx.getPlayer(sessionId) ? sessionId : profileId ? ctx.sessionForProfile(profileId) : undefined;
        if (sid) {
          ctx.kick(sid, str(b.reason, 200) ?? 'kicked');
          kicked++;
        }
      }
      return { kicked };
    }),
  );

  r.get(
    API.adminPlayers,
    route(async () => {
      const players: { roomId: string; sessionId: string; profileId: string; name: string; location: string }[] = [];
      for (const ctx of roomRegistry) {
        for (const sid of ctx.sessionIds()) {
          const p = ctx.getPlayer(sid);
          if (p) players.push({ roomId: ctx.roomId, sessionId: sid, profileId: p.profileId, name: p.name, location: p.location });
        }
      }
      return { players };
    }),
  );

  // Cycle 12 (Brief AL): an explicit period that already has an issue answers `{ issue, existing: true }` (cursor
  // untouched) unless the body has `replace: true`, which compiles as before. Explicit compiles run one at a time, so
  // two at once of one period make one issue. The scheduler's path (no period: compileDue) is unchanged.
  r.post(
    API.adminGazetteCompile,
    route(async (req) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const g = services().gazette;
      const start = Number(b.periodStart);
      const end = Number(b.periodEnd);
      if (!(Number.isFinite(start) && start > 0)) return { issue: await g.compileDue() };
      const periodEnd = Number.isFinite(end) && end > start ? end : Date.now();
      const run = explicitCompiles.then(async () => {
        if (b.replace !== true) {
          const found = await g.findIssueForPeriod(start, periodEnd);
          if (found) return { issue: found, existing: true as const };
        }
        return { issue: await g.compileIssue(start, periodEnd) };
      });
      explicitCompiles = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    }),
  );

  r.get(
    API.adminBuildPieces,
    route(async (req) => {
      const b = services().building;
      const owner = str(req.query.owner, 80);
      const limit = Math.min(5000, Math.max(1, Number.parseInt(String(req.query.limit ?? '200'), 10) || 200));
      return { total: b.index.size, pieces: b.list({ ...(owner ? { ownerId: owner } : {}), limit }) };
    }),
  );

  r.delete(
    API.adminBuildPiece,
    route(async (req) => {
      const removed = await services().building.adminRemove([String(req.params.id)]);
      if (!removed.length) throw new ApiFailure('not_found', 'No such piece');
      return { removed };
    }),
  );

  r.delete(
    API.adminBuildProfile,
    route(async (req) => ({ removed: await services().building.adminRemoveProfile(String(req.params.profileId)) })),
  );

  r.get(
    API.adminNotes,
    route(async (req) => {
      const limit = Math.min(500, Math.max(1, Number.parseInt(String(req.query.limit ?? '100'), 10) || 100));
      return { notes: await services().activities.listNotes(str(req.query.board, 60), limit) };
    }),
  );

  r.delete(
    API.adminNote,
    route(async (req) => {
      const ok = await services().activities.adminRemoveNote(String(req.params.id));
      if (!ok) throw new ApiFailure('not_found', 'No such entry (or already removed)');
      return { ok: true };
    }),
  );

  r.get(
    API.adminBuildStats,
    route(async (req) => services().building.stats(req.query.bench === '1', req.query.reset === '1')),
  );

  r.get(
    API.adminBuildNature,
    route(async (req) => {
      const profileId = str(req.query.profile, 80);
      return { cleared: services().building.clearedList(profileId ? { profileId } : {}) };
    }),
  );

  // Restore-all by profile is registered before the single-id route so "profiles" is never read as an id.
  r.delete(
    API.adminBuildNatureProfile,
    route(async (req) => ({ restored: await services().building.adminRestoreNature({ profileId: String(req.params.profileId) }) })),
  );

  r.delete(
    API.adminBuildNatureOne,
    route(async (req) => {
      const restored = await services().building.adminRestoreNature({ ids: [String(req.params.id)] });
      if (!restored.length) throw new ApiFailure('not_found', 'Not cleared (or no such plant)');
      return { restored };
    }),
  );

  r.get(
    API.adminLetters,
    route(async (req) => {
      const profileId = str(req.query.profile, 80);
      if (!profileId) throw new ApiFailure('bad_request', 'profile required');
      return services().letters.adminList(profileId);
    }),
  );

  // Cycle 08w (Brief WS): the weather override (memory-only: gone at restart; applies to every room).
  // Cycle 10 (Brief MQ): `log` = the weather override log (server/src/weather/overrideLog.ts), newest last, at most 20.
  r.get(
    API.adminWeather,
    route(async () => ({ ...services().weather.adminState(), log: await readOverrides(services().persistence, OVERRIDE_LOG_SHOWN) })),
  );

  r.post(
    API.adminWeather,
    route(async (req) => {
      const w = services().weather;
      const override = parseWeatherAdminBody(req.body, w.rainEnabled());
      w.setAdminOverride(override);
      // Brief MQ: logged after a successful override (a refused body logs nothing); a failed write never fails the route.
      await appendOverride(services().persistence, { ts: Date.now(), source: 'admin', override });
      return w.adminState();
    }),
  );

  // Brief MO: who may moderate in-game (env MODERATOR_PROFILES, each checked) and what they did.
  r.get(
    API.adminModerators,
    route(async () => {
      const m = services().moderators;
      return { moderators: await m.list(), audit: m.audit(200) };
    }),
  );
  // Brief PR: the owner's read of the opt-in performance readings (never shown in any client), and a wipe.
  r.get(
    API.adminPerf,
    route(async (req) => {
      const since = Number(req.query.since ?? 0);
      const limit = Math.min(2000, Math.max(1, Number.parseInt(String(req.query.limit ?? '500'), 10) || 500));
      return perfReadingsFor(services().persistence.worldState, ENV.version).list(Number.isFinite(since) ? since : 0, limit);
    }),
  );
  r.delete(
    API.adminPerf,
    route(async () => ({ ok: true, removed: await perfReadingsFor(services().persistence.worldState, ENV.version).wipe() })),
  );

  // Brief DW: disk watch (the owner's one line + the numbers) and what the nightly tidy-up would delete now.
  r.get(
    API.adminDisk,
    route(async (_req, res) => {
      const t = Date.now();
      if (t - diskAt < DISK_EVERY_MS) {
        res.setHeader('Retry-After', String(Math.ceil((DISK_EVERY_MS - (t - diskAt)) / 1000)));
        throw new ApiFailure('rate_limited', 'At most one disk report per 10 seconds');
      }
      diskAt = t;
      const h = services().housekeeping;
      const report = await h.disk();
      return _req.query.prune === 'dry' ? { ...report, prune: await h.pruneDryRun() } : report;
    }),
  );

  // Brief DW: download the whole world (PGlite only). Never linked from the client; the token is never logged.
  r.get(
    API.adminBackup,
    route(async (req, res) => {
      const out = await services().housekeeping.backup(addressKey(req, ENV.trustProxy));
      if (isBackupRefusal(out)) {
        if (out.retryAfterSeconds) res.setHeader('Retry-After', String(out.retryAfterSeconds));
        throw new ApiFailure(out.code, out.message, out.status);
      }
      res.status(200);
      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('Content-Length', String(out.bytes));
      res.setHeader('Content-Disposition', `attachment; filename="elsewhere-${new Date().toISOString().slice(0, 10)}.tar.gz"`);
      res.setHeader('Cache-Control', 'no-store');
      try {
        await pipeline(out.stream, res);
      } catch (err) {
        out.stream.destroy();
        if (!res.headersSent) throw new ApiFailure('internal', 'The backup could not be sent');
        console.warn(`[backup] download interrupted: ${String((err as Error)?.message ?? err)}`);
      }
      return undefined;
    }),
  );

  return r;
}

/**
 * Brief WS: validate a POST API.adminWeather body. Each field: absent = unchanged, null = clear that field.
 * `weather` goes through parseWeatherForce (rain refused while rain is off: Brief RA, `rainEnabled` = the
 * weather service's `rainEnabled()`), `cover` is clamped to 0..1, `season` is one of SEASONS, `festive` a
 * boolean, `phase` (Brief TW) one of SEASON_PHASES. `{ reset: true }` clears every field.
 */
export function parseWeatherAdminBody(body: unknown, rainEnabled?: boolean): Partial<WeatherOverride> | { reset: true } {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new ApiFailure('bad_request', 'JSON object expected');
  const b = body as Record<string, unknown>;
  if (b.reset === true) return { reset: true };
  const out: Partial<WeatherOverride> = {};
  if (b.weather !== undefined) {
    if (b.weather === null) out.weather = null;
    else {
      const rain = rainEnabled ?? services().weather.rainEnabled();
      const w = typeof b.weather === 'string' ? parseWeatherForce(b.weather, rain) : null;
      if (!w) throw new ApiFailure('bad_request', rain ? 'weather must be clear, overcast, snow or rain, optionally with :0..1, or null' : 'weather must be clear, overcast or snow, optionally with :0..1 (rain is off on this server: RAIN_ENABLED=0), or null');
      out.weather = w;
    }
  }
  if (b.cover !== undefined) {
    if (b.cover === null) out.cover = null;
    else if (typeof b.cover === 'number' && Number.isFinite(b.cover)) out.cover = Math.min(1, Math.max(0, b.cover));
    else throw new ApiFailure('bad_request', 'cover must be a number 0..1 or null');
  }
  if (b.season !== undefined) {
    if (b.season === null) out.season = null;
    else if (typeof b.season === 'string' && (SEASONS as readonly string[]).includes(b.season)) out.season = b.season as Season;
    else throw new ApiFailure('bad_request', `season must be one of ${SEASONS.join(', ')} or null`);
  }
  if (b.festive !== undefined) {
    if (b.festive === null || typeof b.festive === 'boolean') out.festive = b.festive;
    else throw new ApiFailure('bad_request', 'festive must be true, false or null');
  }
  // Brief TW: the land's phase (implies its season; beats `season`).
  if (b.phase !== undefined) {
    if (b.phase === null) out.phase = null;
    else {
      const p = typeof b.phase === 'string' ? parseSeasonPhase(b.phase) : null;
      if (!p) throw new ApiFailure('bad_request', `phase must be one of ${SEASON_PHASES.join(', ')} or null`);
      out.phase = p;
    }
  }
  return out;
}
