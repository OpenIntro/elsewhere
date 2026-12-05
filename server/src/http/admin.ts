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
 *   POST   /api/admin/gazette/compile  { periodStart?, periodEnd? }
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
 *   GET    /api/admin/disk?dryRun=1            volume, database size, rows per table, housekeeping (+ what a run would prune)
 *   GET    /api/admin/backup                   the whole world as a .tar.gz (PGlite only; 1 per 10 min; holds players' data)
 *   GET    /api/admin/yeti                     the snow yeti: payload, force, node, stranded, lastWaveAt (Brief YT)
 *   POST   /api/admin/yeti  { force?: 'on'|'off'|null, goTo?: <waypoint id>, resetCost?: true }   memory-only (goTo: sink here, rise there; resetCost: zero the tick-cost counters)
 * Sanction kinds: chat_mute | ban | build_ban (may play and chat, may not build).
 */
import { timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { API, CONFIG, SEASONS, yetiWaypoint, SEASON_PHASES, parseSeasonPhaseForce, parseWeatherForce, type Season, type WeatherOverride } from '@elsewhere/shared';
import { ENV } from '../env.js';
import { roomRegistry } from '../rooms/RoomContext.js';
import { services } from '../services.js';
import { ApiFailure } from './errors.js';
import { perfReadingsFor } from './perfReadings.js';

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

  r.post(
    API.adminGazetteCompile,
    route(async (req) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const g = services().gazette;
      const start = Number(b.periodStart);
      const end = Number(b.periodEnd);
      const issue = Number.isFinite(start) && start > 0 ? await g.compileIssue(start, Number.isFinite(end) && end > start ? end : Date.now()) : await g.compileDue();
      return { issue };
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
  r.get(
    API.adminWeather,
    route(async () => services().weather.adminState()),
  );

  r.post(
    API.adminWeather,
    route(async (req) => {
      const w = services().weather;
      w.setAdminOverride(parseWeatherAdminBody(req.body));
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

  // Brief DW: how full the disk is (+ `dryRun=1`: what tonight's tidy-up would delete; nothing is deleted).
  r.get(
    API.adminDisk,
    route(async (req) => {
      const dry = req.query.dryRun;
      if (dry !== undefined && dry !== '1') throw new ApiFailure('bad_request', 'dryRun must be 1 (or left out)');
      return services().housekeeping.disk({ dryRun: dry === '1' });
    }),
  );
  // Brief DW: the world backup download (PGlite only). Streamed out of the compressed dump (held in memory until sent); never linked from the client.
  r.get(
    API.adminBackup,
    route(async (_req, res) => {
      const b = await services().housekeeping.startBackup();
      if (!b.ok) {
        if (b.retryAfterSec !== undefined) res.setHeader('Retry-After', String(b.retryAfterSec));
        const code = b.status === 501 ? 'not_implemented' : b.status === 409 ? 'occupied' : b.status === 429 ? 'rate_limited' : 'internal';
        throw new ApiFailure(code, b.message, b.status);
      }
      res.status(200);
      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('Content-Disposition', `attachment; filename="${b.filename}"`);
      res.setHeader('Content-Length', String(b.blob.size));
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      let sent = 0;
      const src = Readable.fromWeb(b.blob.stream() as unknown as WebReadableStream<Uint8Array>);
      src.on('data', (c: Uint8Array) => {
        sent += c.length;
      });
      try {
        await pipeline(src, res);
        b.finish(true, sent);
      } catch {
        b.finish(false, sent);
        res.destroy();
      }
      return undefined;
    }),
  );

  // Brief YT: the snow yeti's state and the memory-only admin controls (force presence, goTo a waypoint).
  r.get(
    API.adminYeti,
    // Read-only: it changes nothing (the tick-cost reset is a POST).
    route(async () => services().yeti.adminState()),
  );
  r.post(
    API.adminYeti,
    route(async (req) => {
      const { resetCost, ...body } = parseYetiAdminBody(req.body);
      const yeti = services().yeti;
      // The answer carries the cost counters as they were; `resetCost` zeroes them after (a new window).
      const state = body.force !== undefined || body.goTo !== undefined ? yeti.setAdmin(body) : yeti.adminState();
      if (resetCost) yeti.resetCost();
      console.log(`[admin] yeti ${JSON.stringify({ ...body, ...(resetCost ? { resetCost } : {}) })}`);
      return state;
    }),
  );

  return r;
}

/** Brief YT: validate a POST API.adminYeti body (unknown waypoint, bad force, `resetCost` other than true, arrays → 400). */
export function parseYetiAdminBody(raw: unknown): { force?: 'on' | 'off' | null; goTo?: string; resetCost?: true } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ApiFailure('bad_request', 'Body must be an object');
  const b = raw as { force?: unknown; goTo?: unknown; resetCost?: unknown };
  const out: { force?: 'on' | 'off' | null; goTo?: string; resetCost?: true } = {};
  if (b.resetCost !== undefined) {
    if (b.resetCost !== true) throw new ApiFailure('bad_request', 'resetCost must be true');
    out.resetCost = true;
  }
  if (b.force !== undefined) {
    if (b.force !== null && b.force !== 'on' && b.force !== 'off') throw new ApiFailure('bad_request', "force must be 'on', 'off' or null");
    out.force = b.force;
  }
  if (b.goTo !== undefined) {
    if (typeof b.goTo !== 'string' || b.goTo.length > 64 || !yetiWaypoint(b.goTo)) throw new ApiFailure('bad_request', 'goTo must be a yeti waypoint id');
    out.goTo = b.goTo;
  }
  return out;
}

/**
 * Brief WS: validate a POST API.adminWeather body. Each field: absent = unchanged, null = clear that field.
 * `weather` goes through parseWeatherForce (rain refused while it is not built), `cover` is clamped to 0..1,
 * `season` is one of SEASONS, `festive` a boolean. `{ reset: true }` clears every field.
 * Brief TW: `phase` is one of SEASON_PHASES (the middle of it) or `<phase>:0..1`, or null.
 */
export function parseWeatherAdminBody(body: unknown, rainEnabled: boolean = ENV.rain.enabled): Partial<WeatherOverride> | { reset: true } {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new ApiFailure('bad_request', 'JSON object expected');
  const b = body as Record<string, unknown>;
  if (b.reset === true) return { reset: true };
  const out: Partial<WeatherOverride> = {};
  if (b.weather !== undefined) {
    if (b.weather === null) out.weather = null;
    else {
      // Brief RA: `rain` / `rain:0.8` while rain is on; refused with RAIN_ENABLED=0.
      const w = typeof b.weather === 'string' && b.weather.length <= 40 ? parseWeatherForce(b.weather, rainEnabled) : null;
      if (!w) throw new ApiFailure('bad_request', `weather must be clear, overcast, snow${rainEnabled ? ' or rain' : ' (rain is switched off: RAIN_ENABLED=0)'}, optionally with :0..1, or null`);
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
  if (b.phase !== undefined) {
    if (b.phase === null) out.phase = null;
    else {
      const p = typeof b.phase === 'string' && b.phase.length <= 40 ? parseSeasonPhaseForce(b.phase) : null;
      if (!p) throw new ApiFailure('bad_request', `phase must be one of ${SEASON_PHASES.join(', ')}, optionally with :0..1, or null`);
      out.phase = p;
    }
  }
  return out;
}
