/**
 * Composition root for server-side services. Rooms and HTTP routes get
 * services from here; each service lives in its own seam directory.
 */
import { CONFIG } from '@elsewhere/shared';
import { createActivities, type ActivityService } from './activities/index.js';
import { createAuth, type AuthService } from './auth/index.js';
import { createBuilding, type BuildingService } from './building/index.js';
import { createChat, type ChatService } from './chat/index.js';
import { createCollective, type CollectiveService } from './collective/index.js';
import { ENV } from './env.js';
import { createGarden, type GardenService } from './garden/index.js';
import { createGatherings, type GatheringsService } from './gatherings/index.js';
import { createGazette, type GazetteService } from './gazette/index.js';
import { createHomes, linkModeration, type HomesService } from './homes/index.js';
import { createHousekeeping, type Housekeeping } from './housekeeping/index.js';
import { createInteractions, type InteractionService } from './interactions/index.js';
import { createLetters, type LetterLimits, type LettersService } from './letters/index.js';
import { createMemory, type MemoryService } from './memory/index.js';
import { createModeration, type ModerationService } from './moderation/index.js';
import { createModeratorTools, type ModeratorTools } from './moderation/moderators.js';
import { createPersistence, type PersistenceService } from './persistence/index.js';
import type { RoomHooks } from './rooms/RoomContext.js';
import { createAlmanac, type AlmanacService } from './weather/almanac.js';
import { createWeather, weatherModelParams, type WeatherService } from './weather/index.js';
import { OVERRIDE_LOG_MAX, logEnvOverrideAtBoot, readOverrides } from './weather/overrideLog.js';

export interface ServerServices {
  persistence: PersistenceService;
  auth: AuthService;
  moderation: ModerationService;
  chat: ChatService;
  memory: MemoryService;
  collective: CollectiveService;
  interactions: InteractionService;
  gazette: GazetteService;
  building: BuildingService;
  activities: ActivityService;
  homes: HomesService;
  letters: LettersService;
  /** Cycle 08w (Brief WS): season, winter-lights period, weather and snow cover (S2C.weather). */
  weather: WeatherService;
  /** Brief MO: moderating from inside the game (C2S.mod; MODERATOR_PROFILES, checked per action). */
  moderators: ModeratorTools;
  /** Brief GA: gatherings ("I'll come"): C2S.gathering, the start note, attendance, nextFor (Brief AR). */
  gatherings: GatheringsService;
  /** Brief DW: disk report, warnings, nightly tidy-up and the backup download (admin routes only; not a room hook). */
  housekeeping: Housekeeping;
  /** Brief SD: the Seed House garden (C2S.gardenTake / gardenPlant / gardenWater; S2C.garden). */
  garden: GardenService;
  /** Cycle 12 (Brief AL): the island almanac (GET API.almanac; four world_kv keys). */
  almanac: AlmanacService;
  /** Services with room lifecycle hooks, in call order. */
  hooks: RoomHooks[];
}

let current: ServerServices | null = null;

export interface InitOptions {
  /** Override storage (tests): e.g. { dataDir: 'memory://' }. */
  persistence?: PersistenceService;
}

export async function initServices(opts: InitOptions = {}): Promise<ServerServices> {
  const persistence = opts.persistence ?? createPersistence({ databaseUrl: ENV.databaseUrl, dataDir: ENV.dataDir });
  await persistence.init();
  const auth = createAuth(persistence, { secret: ENV.sessionSecret, supabaseJwtSecret: ENV.supabaseJwtSecret, supabaseUrl: ENV.supabaseUrl });
  const moderation = createModeration(persistence);
  let activities: ActivityService | null = null;
  // Stage / lectern: a speaker's chat carries through the whole building (activities decide who).
  const chat = createChat(moderation, { reach: (ctx, sid) => activities?.chatReach(ctx, sid) ?? null });
  const memory = createMemory(persistence);
  const collective = createCollective(persistence, memory, { tunables: ENV.collective, dayLengthMs: ENV.dayLengthMs });
  await collective.load();
  const interactions = createInteractions({ persistence, memory, collective, moderation });
  const gazette = createGazette(persistence, {
    intervalMs: ENV.gazetteIntervalMs,
    memory,
    earlyEvents: ENV.gazetteEarlyEvents,
    earlyDelayMs: ENV.gazetteEarlyDelayMs,
    clock: () => ({ epochMs: collective.facts().clockEpochMs, dayLengthMs: ENV.dayLengthMs, startTimeOfDay: CONFIG.clock.startTimeOfDay }),
  });
  gazette.start();
  const building = createBuilding({ persistence, memory, moderation, worldId: collective.worldId, options: ENV.building, seasonalRequired: true }); // Brief BL: the seasonal gate fails closed
  await building.load();
  // Homes: after building (the rule reads its pieces; it hears every piece change and snapshot).
  const homes = createHomes({ persistence, memory, moderation, building, worldId: collective.worldId });
  await homes.load();
  linkModeration(moderation, homes);
  // Letters: read-only use of homes (pins as each sender sees them); before activities (it routes the Post House stations here).
  const letters = createLetters({ persistence, moderation, homes, worldId: collective.worldId, limits: letterLimitsFromEnv() });
  activities = createActivities({
    persistence,
    memory,
    moderation,
    worldId: collective.worldId,
    clock: () => ({ epochMs: collective.facts().clockEpochMs, dayLengthMs: ENV.dayLengthMs }),
    tunables: ENV.activities,
    minProfileAgeMinutes: ENV.workshopMinProfileAgeMinutes,
    letters,
  });
  // Brief WS: deterministic weather seeded by the persisted world id (or WEATHER_SEED); created before the links below (BL's seasonal gate reads it); its hooks run last.
  const weather = createWeather({ ...ENV.weather, seed: ENV.weather.seed ?? collective.worldId });
  await logEnvOverrideAtBoot(persistence, ENV.weather.override); // Brief MQ: one `source: 'env'` entry in the weather override log when env forces are set
  // Cycle 12 (Brief AL): the almanac's boot marker (`since` once, this boot's entry) and its snowman tally (additions only).
  const almanac = createAlmanac({ persistence, enabled: ENV.weather.enabled, envOverride: ENV.weather.override, params: weatherModelParams({ ...ENV.weather, seed: ENV.weather.seed ?? collective.worldId }), readOverrides: () => readOverrides(persistence, OVERRIDE_LOG_MAX) });
  await almanac.boot();
  building.onChange((change) => almanac.noteChange(change));
  activities.linkBuilding(building); // Brief GZ: finishing the glazes unlocks their styles for every builder
  building.setSeasonal(() => weather.gate()); // Brief BL: holiday pieces in the period, snowmen with snow; snowmen melt when it goes
  // Brief RS: a same-session resume (the client's time-sync resync, at most 1/s per session) gets the pushes it may have missed, to that session only.
  weather.onResync((ctx, sid) => {
    letters.sendWaiting(ctx, sid).catch((err: unknown) => console.error('[resync] letters waiting failed', err));
    try {
      homes.helpers.sendState(ctx, sid);
    } catch (err) {
      console.error('[resync] home helpers failed', err);
    }
    building.resendMenuState(ctx, sid).catch((err: unknown) => console.error('[resync] menu tallies failed', err));
  });
  // Brief MO: moderator actions reuse the admin code paths above; the list is env only (checked per action).
  const moderators = createModeratorTools({ persistence, moderation, building, activities, moderatorIds: ENV.moderatorProfiles });
  await moderators.load();
  // Brief GA: gatherings (activity_notes board 'gatherings' + world kv); reads homes' pins; its hooks run last.
  const gatherings = createGatherings({ persistence, moderation, homes, memory, worldId: collective.worldId, options: ENV.gatherings });
  await gatherings.load();
  // Brief SD: the Seed House garden (world kv / sets only); reads the weather's resolved phase; its hooks run last.
  const garden = createGarden({ persistence, moderation, memory, weather, options: ENV.garden, worldId: collective.worldId });
  await garden.load();
  // Brief DW: disk watch + nightly tidy-up (timers unref'd; stopped in index.ts shutdown).
  const housekeeping = createHousekeeping({ persistence, dataDir: ENV.dataDir, databaseUrl: ENV.databaseUrl, options: ENV.housekeeping });
  housekeeping.start();
  current = { persistence, auth, moderation, chat, memory, collective, interactions, gazette, building, activities, homes, letters, weather, moderators, gatherings, housekeeping, garden, almanac, hooks: [moderation, chat, collective, interactions, building, homes, activities, letters, weather, moderators, gatherings, garden] };
  return current;
}

/** Letter caps (defaults 5 / 1 / 50); LETTERS_PER_DAY, LETTERS_PER_PAIR_PER_DAY, LETTERS_INBOX_MAX override (tests, e2e). */
function letterLimitsFromEnv(): Partial<LetterLimits> {
  const out: Partial<LetterLimits> = {};
  const read = (name: string) => {
    const v = Number.parseInt(process.env[name] ?? '', 10);
    return Number.isFinite(v) && v > 0 ? v : undefined;
  };
  const perDay = read('LETTERS_PER_DAY');
  const perPair = read('LETTERS_PER_PAIR_PER_DAY');
  const inbox = read('LETTERS_INBOX_MAX');
  if (perDay) out.perDay = perDay;
  if (perPair) out.perPairPerDay = perPair;
  if (inbox) out.inboxMax = inbox;
  return out;
}

export function services(): ServerServices {
  if (!current) throw new Error('initServices() has not run');
  return current;
}
