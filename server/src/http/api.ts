/**
 * REST API (paths from shared API). Thin: validation + delegation to services.
 */
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { matchMaker } from '@colyseus/core';
import {
  API,
  ROOM_NAME,
  type GazetteIssueResponse,
  type GazetteListResponse,
  type HealthResponse,
  type MemoryListResponse,
  type ProfileResponse,
  type RelationsResponse,
  type SessionResponse,
  type TodayResponse,
  type AlmanacResponse,
  type WorldEventKind,
  type LocationId,
} from '@elsewhere/shared';
import { COLLIDERS, INTERACTABLES, PERF_READING_MAX_BYTES, cleanPerfReading, sanitizeAppearance, validateDisplayName } from '@elsewhere/shared';
import { toProfileSummary } from '../auth/index.js';
import { ENV } from '../env.js';
import { services } from '../services.js';
import { createAdminRouter } from './admin.js';
import { addressKey, addressLimiter } from './addressLimits.js';
import { ApiFailure } from './errors.js';
import { perfReadingsFor } from './perfReadings.js';
import { roomRegistry } from '../rooms/RoomContext.js';
import { createToday, type TodayService } from '../memory/today.js';

/** Brief AR: one today service per services instance (its 60 s cache lives here). */
let today: { svc: ReturnType<typeof services>; today: TodayService } | null = null;
export function todayFor(s: ReturnType<typeof services>): TodayService {
  if (!today || today.svc !== s) {
    today = {
      svc: s,
      today: createToday({
        query: (sql, params) => s.persistence.sql.query(sql, params),
        latestGazette: () => s.persistence.gazette.latest(),
        // Joined players over every world room (what the admin players route lists). The matchmaker's
        // listing that /api/health sums can lag a join by a moment, which showed a newcomer "1 here now"
        // while two were.
        onlineNow: async () => {
          let n = 0;
          for (const ctx of roomRegistry) for (const sid of ctx.sessionIds()) if (ctx.getPlayer(sid)) n++;
          return n;
        },
        fountain: () => ({ stage: s.collective.facts().fountainStage, distinct: s.collective.facts().fountainContributors }),
        fountainStages: () => s.collective.describe().rules.find((r) => r.id === 'fountain')?.stages ?? [],
        nextGathering: (viewer) => s.gatherings?.nextFor(viewer) ?? null,
      }),
    };
  }
  return today.today;
}

const startedAt = Date.now();

type Handler = (req: Request, res: Response) => Promise<unknown>;
const route = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).then((body) => {
    if (!res.headersSent) res.json(body);
  }, next);
};

function bearer(req: Request): string | undefined {
  const h = req.headers.authorization;
  return h?.startsWith('Bearer ') ? h.slice(7) : undefined;
}

async function requireProfile(req: Request) {
  const s = services();
  const identity = await s.auth.verify(bearer(req));
  if (!identity) throw new ApiFailure('unauthorized', 'Missing or invalid session token');
  const profile = await s.persistence.profiles.get(identity.profileId);
  if (!profile) throw new ApiFailure('not_found', 'Profile not found');
  return profile;
}

const limit = (action: 'rest' | 'auth') => (req: Request, res: Response, next: NextFunction) => {
  // Client address rules (TRUST_PROXY, Fly-Client-IP, last X-Forwarded-For hop) live in clientIp.ts.
  // `addressLimiter` is shared with the websocket join (guest creation there takes the same `auth` bucket).
  const wait = addressLimiter.take(addressKey(req, ENV.trustProxy), action);
  if (wait > 0) {
    res.setHeader('Retry-After', String(Math.ceil(wait / 1000)));
    res.status(429).json(new ApiFailure('rate_limited', 'Too many requests').toBody());
    return;
  }
  next();
};

/**
 * Cycle 11 (JR-2): the guest-session POST's per-address `auth` limit. A POST carrying a valid saved session token
 * whose profile exists resumes that profile and creates nothing, so it spends no `auth` token (a class re-opening
 * the game on one address is not held to 10 pages, then one per 5 s). An absent, invalid or expired token, or one
 * whose profile is gone (the handler would make a new guest), spends one exactly as before: creating guests and
 * guessing tokens stay at 10 at once, then one per 5 s. The 429 keeps its status and body shape; its message names
 * the wait in seconds (the Retry-After value) and nothing else.
 */
const guestSessionLimit = (req: Request, res: Response, next: NextFunction) => {
  void (async () => {
    const token = (req.body as { token?: unknown } | undefined)?.token;
    if (typeof token === 'string' && token.length < 4096) {
      const s = services();
      const identity = await s.auth.verify(token);
      if (identity && (await s.persistence.profiles.get(identity.profileId))) return next();
    }
    const wait = addressLimiter.take(addressKey(req, ENV.trustProxy), 'auth');
    if (wait > 0) {
      const retryAfter = Math.ceil(wait / 1000);
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json(new ApiFailure('rate_limited', `too many new guests from this address; try again in ${retryAfter} s`).toBody());
      return;
    }
    next();
  })().catch(next);
};

/**
 * Fingerprint of the shared world layout the server is running (interactable
 * anchors + collider count). Test clients compare it with their own copy of
 * @elsewhere/shared to catch a stale build before blaming the server.
 */
export function worldDataHash(): string {
  const r = (n: number) => Math.round(n * 1000) / 1000;
  const src = JSON.stringify([INTERACTABLES.map((i) => [i.id, r(i.position.x), r(i.position.z), i.radius ?? null]), COLLIDERS.length]);
  let h = 0x811c9dc5;
  for (let i = 0; i < src.length; i++) h = Math.imul(h ^ src.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
}

function intParam(v: unknown, fallback: number): number {
  const n = typeof v === 'string' ? Number.parseInt(v, 10) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

export function createApiRouter(): Router {
  const r = express.Router();
  r.use(express.json({ limit: '16kb' }));
  r.use('/api', limit('rest'));
  r.use([API.register, API.login], limit('auth'));
  r.use(API.guestSession, guestSessionLimit);
  r.use(createAdminRouter());

  r.get(
    API.health,
    route(async (): Promise<HealthResponse> => {
      const rooms = await matchMaker.query({ name: ROOM_NAME });
      return {
        ok: true,
        version: ENV.version,
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        rooms: rooms.length,
        players: rooms.reduce((n, room) => n + room.clients, 0),
        serverTime: Date.now(),
        buildId: ENV.buildId,
      };
    }),
  );

  r.post(API.guestSession, route(async (req): Promise<SessionResponse> => services().auth.createGuestSession(req.body ?? {})));
  r.post(API.register, route(async (req): Promise<SessionResponse> => services().auth.register(req.body ?? {})));
  r.post(API.login, route(async (req): Promise<SessionResponse> => services().auth.login(req.body ?? {})));
  r.post(
    API.logout,
    route(async (req) => {
      const t = bearer(req);
      if (t) await services().auth.logout(t);
      return { ok: true };
    }),
  );

  r.get(API.relations, route(async (req): Promise<RelationsResponse> => services().moderation.listRelations((await requireProfile(req)).id)));
  r.get(API.profile, route(async (req): Promise<ProfileResponse> => ({ profile: toProfileSummary(await requireProfile(req)) })));
  r.put(
    API.profile,
    route(async (req): Promise<ProfileResponse> => {
      const profile = await requireProfile(req);
      const body = (req.body ?? {}) as { name?: unknown; appearance?: unknown };
      if (body.name !== undefined) {
        const v = validateDisplayName(body.name);
        if (!v.ok) throw new ApiFailure('invalid_name', `Name rejected: ${v.reason}`);
        profile.displayName = v.name;
      }
      if (body.appearance !== undefined) profile.appearance = sanitizeAppearance(body.appearance);
      await services().persistence.profiles.save(profile);
      return { profile: toProfileSummary(profile) };
    }),
  );

  r.get(
    API.gazette,
    route(async (req): Promise<GazetteListResponse> => {
      const limit = Math.min(50, Math.max(1, intParam(req.query.limit, 10)));
      const before = typeof req.query.before === 'string' && req.query.before.length <= 80 ? req.query.before : undefined;
      const issues = await services().gazette.list(limit, before);
      return { issues, nextCursor: issues.length === limit ? (issues[issues.length - 1]?.id ?? null) : null };
    }),
  );
  r.get(
    API.gazetteIssue,
    route(async (req): Promise<GazetteIssueResponse> => {
      const issue = await services().gazette.get(String(req.params.id));
      if (!issue) throw new ApiFailure('not_found', 'No such issue');
      return { issue };
    }),
  );

  r.get(
    API.world,
    route(async () => {
      const s = services();
      const f = s.collective.facts();
      return {
        clockEpoch: f.clockEpochMs,
        dayLengthMs: ENV.dayLengthMs,
        serverTime: Date.now(),
        fountainStage: f.fountainStage,
        fountainContributors: f.fountainContributors,
        portalAwakenings: f.portalAwakenings,
        worldDataHash: worldDataHash(),
        ...s.collective.describe(),
      };
    }),
  );

  r.get(
    API.memory,
    route(async (req): Promise<MemoryListResponse> => {
      const limit = Math.min(200, Math.max(1, intParam(req.query.limit, 50)));
      const q = req.query;
      const events = await services().memory.list({
        limit,
        ...(typeof q.before === 'string' ? { before: q.before } : {}),
        ...(typeof q.kind === 'string' && /^[a-z_]{1,40}$/.test(q.kind) ? { kind: q.kind as WorldEventKind } : {}),
        ...(typeof q.locationId === 'string' && /^[a-z_]{1,40}$/.test(q.locationId) ? { locationId: q.locationId as LocationId } : {}),
        ...(typeof q.profileId === 'string' && q.profileId.length <= 80 ? { profileId: q.profileId } : {}),
      });
      return { events, nextCursor: events.length === limit ? (events[events.length - 1]?.id ?? null) : null };
    }),
  );

  // Brief PR: one opt-in performance reading (session required; nothing that identifies the player is stored).
  // GET answers whether readings are switched on (404 when PERF_READINGS_ENABLED is off), POST stores one.
  r.get(
    API.perfReading,
    route(async (req) => {
      if (!ENV.perfReadings.enabled) throw new ApiFailure('not_found', 'Unknown API route');
      await requireProfile(req);
      return { enabled: true };
    }),
  );
  r.post(
    API.perfReading,
    route(async (req, res) => {
      if (!ENV.perfReadings.enabled) throw new ApiFailure('not_found', 'Unknown API route');
      const profile = await requireProfile(req);
      const declared = Number(req.headers['content-length'] ?? 0);
      if (declared > PERF_READING_MAX_BYTES || Buffer.byteLength(JSON.stringify(req.body ?? null)) > PERF_READING_MAX_BYTES) {
        throw new ApiFailure('bad_request', `A reading is at most ${PERF_READING_MAX_BYTES} bytes`, 413);
      }
      const reading = cleanPerfReading(req.body);
      if (!reading) throw new ApiFailure('bad_request', 'Not a valid performance reading');
      const added = await perfReadingsFor(services().persistence.worldState, ENV.version).add(reading, profile.id);
      if (!added.ok) {
        res.setHeader('Retry-After', String(added.retryAfterSec));
        throw new ApiFailure(
          'rate_limited',
          added.reason === 'profile_cap' ? 'You have sent three readings today. Thank you. You can send another tomorrow.' : 'Enough readings have come in today. Thank you. You can send one tomorrow.',
        );
      }
      return { ok: true };
    }),
  );

  // Brief AR: "On the island today" (session required, the `rest` per-IP limit above). Real aggregates only.
  r.get(
    API.today,
    route(async (req): Promise<TodayResponse> => {
      const profile = await requireProfile(req);
      return todayFor(services()).get(profile.id);
    }),
  );

  // Cycle 12 (Brief AL): the island almanac (session required, the `rest` per-address limit above). Counts only.
  r.get(
    API.almanac,
    route(async (req): Promise<AlmanacResponse> => {
      await requireProfile(req);
      return services().almanac.response();
    }),
  );

  r.use('/api', (_req, res) => {
    res.status(404).json(new ApiFailure('not_found', 'Unknown API route').toBody());
  });

  // Error handler (typed ApiError bodies).
  r.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ApiFailure) {
      res.status(err.status).json(err.toBody());
      return;
    }
    if (err && typeof err === 'object' && 'type' in err && (err as { type: unknown }).type === 'entity.parse.failed') {
      res.status(400).json(new ApiFailure('bad_request', 'Malformed JSON').toBody());
      return;
    }
    if (err && typeof err === 'object' && 'type' in err && (err as { type: unknown }).type === 'entity.too.large') {
      res.status(413).json(new ApiFailure('bad_request', 'Request body too large', 413).toBody());
      return;
    }
    console.error('[api] unhandled error', err);
    res.status(500).json(new ApiFailure('internal', 'Internal error').toBody());
  });
  return r;
}
