/** Server environment configuration (read once at boot). See .env.example. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG, DEFAULT_PORT, SEASONS, SEASON_PHASES, parseSeasonPhase, parseWeatherForce, phaseSeason, type Season, type WeatherOverride } from '@elsewhere/shared';

const here = path.dirname(fileURLToPath(import.meta.url));

// Optional repo-root `.env` (see .env.example). Real environment variables always win
// (process.loadEnvFile never overrides them). Skipped under vitest so tests stay hermetic.
const envFile = path.resolve(here, '..', '..', '.env');
if (!process.env.VITEST && fs.existsSync(envFile)) process.loadEnvFile(envFile);

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function numList(name: string, fallback: readonly number[]): readonly number[] {
  const raw = process.env[name];
  if (!raw) return fallback;
  const out = raw
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
  return out.length ? out : fallback;
}

function str(name: string): string | undefined {
  const v = process.env[name];
  return v === undefined || v === '' ? undefined : v;
}

/** Cycle 08w (Brief WS): the weather switches, parsed (pure; unit tested). Parse failures warn and are ignored. */
export interface WeatherEnv {
  /** WEATHER_ENABLED (default on): off = always clear, snow cover 0 (explicit forces still apply). */
  enabled: boolean;
  /** WEATHER_SEED (default: the persisted world id, filled in by services.ts). */
  seed: string | undefined;
  /** WEATHER_SLOT_MINUTES (default CONFIG.weather.slotMinutes; at least 1). */
  slotMs: number;
  /** WEATHER_PHONE_PARTICLES (default on). */
  particlesOnPhones: boolean;
  /** WEATHER_FORCE, WEATHER_FORCE_COVER, SEASON_FORCE, FESTIVE_FORCE. */
  override: WeatherOverride;
  /** Cycle 09 (Brief RA): RAIN_ENABLED (default on; and only while CONFIG.weather.rainEnabled). Off: no rain, no wet ground. */
  rain: boolean;
}

export function weatherEnvFrom(e: Record<string, string | undefined>, warn: (msg: string) => void = (m) => console.warn(m)): WeatherEnv {
  const get = (k: string) => {
    const v = e[k]?.trim();
    return v === undefined || v === '' ? undefined : v;
  };
  const onOff = (k: string, fallback: boolean): boolean => {
    const v = get(k)?.toLowerCase();
    if (v === undefined) return fallback;
    if (v === '0' || v === 'false' || v === 'off' || v === 'no') return false;
    if (v === '1' || v === 'true' || v === 'on' || v === 'yes') return true;
    warn(`[weather] ${k}=${e[k]} is not on/off; using ${fallback ? 'on' : 'off'}`);
    return fallback;
  };
  const override: WeatherOverride = { weather: null, cover: null, season: null, festive: null };
  // Brief RA: the operator's rain switch (read first: a rain force is refused while it is off).
  const rain = CONFIG.weather.rainEnabled && onOff('RAIN_ENABLED', true);
  const force = get('WEATHER_FORCE');
  if (force !== undefined) {
    override.weather = parseWeatherForce(force, rain);
    if (!override.weather) warn(`[weather] WEATHER_FORCE=${force} ignored (${force.toLowerCase().startsWith('rain') ? (CONFIG.weather.rainEnabled ? 'rain is off (RAIN_ENABLED=0)' : 'rain is not built yet') : `expected clear, overcast, snow${rain ? ' or rain' : ''}, optionally with :0..1`})`);
  }
  const cover = get('WEATHER_FORCE_COVER');
  if (cover !== undefined) {
    const n = Number(cover);
    if (Number.isFinite(n)) override.cover = Math.min(1, Math.max(0, n));
    else warn(`[weather] WEATHER_FORCE_COVER=${cover} ignored (expected 0..1)`);
  }
  const season = get('SEASON_FORCE')?.toLowerCase();
  if (season !== undefined) {
    if ((SEASONS as readonly string[]).includes(season)) override.season = season as Season;
    else warn(`[weather] SEASON_FORCE=${e.SEASON_FORCE} ignored (expected ${SEASONS.join(', ')})`);
  }
  // Brief TW: SEASON_PHASE_FORCE holds the land's look (and implies its season; it beats SEASON_FORCE).
  const phase = get('SEASON_PHASE_FORCE');
  if (phase !== undefined) {
    const parsed = parseSeasonPhase(phase);
    // Set only when valid (absent = not forced), so the override stays equal to NO_OVERRIDE without it.
    if (!parsed) warn(`[weather] SEASON_PHASE_FORCE=${phase} ignored (expected ${SEASON_PHASES.join(', ')})`);
    else {
      override.phase = parsed;
      if (override.season && override.season !== phaseSeason(parsed))
        warn(`[weather] SEASON_PHASE_FORCE=${parsed} contradicts SEASON_FORCE=${override.season}; the phase wins (season ${phaseSeason(parsed)})`);
    }
  }
  const festive = get('FESTIVE_FORCE');
  if (festive !== undefined) {
    const v = festive.toLowerCase();
    if (v === 'on' || v === '1' || v === 'true') override.festive = true;
    else if (v === 'off' || v === '0' || v === 'false') override.festive = false;
    else warn(`[weather] FESTIVE_FORCE=${festive} ignored (expected on or off)`);
  }
  let slotMinutes: number = CONFIG.weather.slotMinutes;
  const slot = get('WEATHER_SLOT_MINUTES');
  if (slot !== undefined) {
    const n = Number(slot);
    if (Number.isFinite(n) && n >= 1) slotMinutes = n;
    else warn(`[weather] WEATHER_SLOT_MINUTES=${slot} ignored (expected a number of minutes, at least 1)`);
  }
  return {
    enabled: onOff('WEATHER_ENABLED', true),
    seed: get('WEATHER_SEED'),
    slotMs: slotMinutes * 60_000,
    particlesOnPhones: onOff('WEATHER_PHONE_PARTICLES', true),
    override,
    rain,
  };
}

/**
 * Brief MO: MODERATOR_PROFILES — comma-separated profile ids (pure; unit tested). Items are trimmed; empty
 * items, duplicates and anything that cannot be a profile id (over 80 chars, or characters outside
 * letters, digits, `_`, `-`, `:` and `.`) are dropped. Unset or empty = no moderators. Whether each id is a
 * stored registered profile is checked at boot (warned and ignored if not) and again on every action.
 */
export function parseModeratorProfiles(raw: string | undefined): readonly string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const item of raw.split(',')) {
    const id = item.trim();
    if (!id || id.length > 80 || !/^[A-Za-z0-9_.:-]+$/.test(id) || out.includes(id)) continue;
    out.push(id);
  }
  return out;
}

/** Brief GA: the gatherings switches, parsed (pure; unit tested). */
export interface GatheringsEnv {
  /** GATHERINGS_ENABLED (default on): off = no posting, no list (the panel says gatherings are paused). */
  enabled: boolean;
  /** GATHERING_MIN_PROFILE_AGE_MINUTES (default 30, Owner Q3): a profile this old may post. */
  minProfileAgeMinutes: number;
  /** GATHERING_LEAD_MINUTES (default 15): a gathering starts at least this long after it is posted. */
  leadMinutes: number;
  /** GATHERING_DURATION_MINUTES (default 60). */
  durationMinutes: number;
}

export function gatheringsEnvFrom(e: Record<string, string | undefined>): GatheringsEnv {
  const n = (k: string, fallback: number, min: number): number => {
    const v = e[k]?.trim();
    if (v === undefined || v === '') return fallback;
    const x = Number(v);
    return Number.isFinite(x) && x >= min ? x : fallback;
  };
  const off = (e.GATHERINGS_ENABLED ?? '').trim().toLowerCase();
  return {
    enabled: !(off === '0' || off === 'false' || off === 'off' || off === 'no'),
    minProfileAgeMinutes: n('GATHERING_MIN_PROFILE_AGE_MINUTES', CONFIG.gatherings.minProfileAgeMinutes, 0),
    leadMinutes: n('GATHERING_LEAD_MINUTES', CONFIG.gatherings.leadMinutes, 0),
    durationMinutes: n('GATHERING_DURATION_MINUTES', CONFIG.gatherings.durationMinutes, 1),
  };
}

/** Brief SD: the Seed House garden switches, parsed (pure; unit tested). */
export interface GardenEnv {
  /** GARDEN_ENABLED (default on): off = no packets, planting or watering (`paused`); plots are still shown. */
  enabled: boolean;
  /** GARDEN_DAY_MS (default 86,400,000; minimum 20,000; tests only — a warning in production when set). */
  dayMs: number;
  /** GARDEN_MIN_PROFILE_AGE_MINUTES (default 30): a waterer counts towards a bloom only when older than this. */
  minProfileAgeMinutes: number;
}

export const GARDEN_DAY_MS_DEFAULT = 86_400_000;
/** Cycle 11 (Brief ST, R4): 20 s, so e2e:seedhouse can run its garden days at 20-30 s (was 60,000). Tests only. */
export const GARDEN_DAY_MS_MIN = 20_000;

export function gardenEnvFrom(e: Record<string, string | undefined>, warn: (msg: string) => void = (m) => console.warn(m)): GardenEnv {
  const off = (e.GARDEN_ENABLED ?? '').trim().toLowerCase();
  let dayMs = GARDEN_DAY_MS_DEFAULT;
  const day = e.GARDEN_DAY_MS?.trim();
  if (day) {
    const x = Number(day);
    if (Number.isFinite(x) && x >= GARDEN_DAY_MS_MIN) {
      dayMs = Math.floor(x);
      if (e.NODE_ENV === 'production') warn(`[garden] GARDEN_DAY_MS=${day} is set in production (tests only): a garden day lasts ${Math.round(dayMs / 60_000)} min`);
    } else warn(`[garden] GARDEN_DAY_MS=${day} ignored (expected at least ${GARDEN_DAY_MS_MIN}); using one real day`);
  }
  let minAge = 30;
  const age = e.GARDEN_MIN_PROFILE_AGE_MINUTES?.trim();
  if (age) {
    const x = Number(age);
    if (Number.isFinite(x) && x >= 0) minAge = x;
    else warn(`[garden] GARDEN_MIN_PROFILE_AGE_MINUTES=${age} ignored (expected a number of minutes, 0 or more); using 30`);
  }
  return { enabled: !(off === '0' || off === 'false' || off === 'off' || off === 'no'), dayMs, minProfileAgeMinutes: minAge };
}

/** Brief VR: a build id is 1-40 of letters, digits, `.`, `_`, `-` (anything else is ignored). */
const BUILD_ID_RE = /^[A-Za-z0-9._-]{1,40}$/;

/**
 * Brief VR: the client build this server serves. `BUILD_ID` (tests only) if valid, else the trimmed contents of
 * `${distDir}/build-id.txt` (written by `vite build`) if valid, else `'dev'`. When `log` is given, the result is
 * logged through it once.
 */
export function readBuildId(e: Record<string, string | undefined>, distDir: string, log?: (msg: string) => void): string {
  let id = 'dev';
  let from = 'none';
  const env = e.BUILD_ID;
  if (env && BUILD_ID_RE.test(env)) {
    id = env;
    from = 'BUILD_ID';
  } else {
    let file: string | null = null;
    try {
      file = fs.readFileSync(path.join(distDir, 'build-id.txt'), 'utf8').trim();
    } catch {
      file = null;
    }
    if (file && BUILD_ID_RE.test(file)) {
      id = file;
      from = 'build-id.txt';
    }
  }
  log?.(`[elsewhere] client build: ${id} (${from})`);
  return id;
}

/** Brief DW: disk watch, nightly tidy-up and the backup download, parsed (pure; unit tested). Bad values warn once and fall back. */
export interface HousekeepingEnv {
  /** DISK_WARN_PCT (default 70, 1..99): one `[disk]` warning a day above this; a second, louder one above 85 (fixed). */
  warnPct: number;
  /** PRUNE_TRIVIA_DAYS (unset = off; at least 14): delete significance-0 world events older than this, nightly. */
  pruneTriviaDays: number | null;
  /** PRUNE_SESSIONS (default on): delete sessions that expired or were revoked more than 30 days ago. */
  pruneSessions: boolean;
  /** BACKUP_MAX_MB (default 300): the backup route refuses when the PGlite directory is larger. */
  backupMaxMb: number;
  /** Brief MM: MEMORY_WARN_PCT (default 80, 1..99): one `[memory]` warning a UTC day above this share of the machine. */
  memoryWarnPct: number;
  /** Brief MM: MEMORY_LIMIT_MB (tests only; unset = the cgroup's memory.max, else os.totalmem()). */
  memoryLimitMb: number | null;
  /** Brief MM: MEMORY_PROFILE=1: `[memory] step=…` log lines for scripts/memory-profile.mjs. */
  memoryProfile: boolean;
}

export const PRUNE_TRIVIA_MIN_DAYS = 14;

export function housekeepingEnvFrom(e: Record<string, string | undefined>, warn: (msg: string) => void = (m) => console.warn(m)): HousekeepingEnv {
  const get = (k: string) => {
    const v = e[k]?.trim();
    return v === undefined || v === '' ? undefined : v;
  };
  let warnPct = 70;
  const pct = get('DISK_WARN_PCT');
  if (pct !== undefined) {
    const n = Number(pct);
    if (Number.isFinite(n) && n >= 1 && n <= 99) warnPct = n;
    else warn(`[housekeeping] DISK_WARN_PCT=${pct} ignored (expected 1..99); using 70`);
  }
  let pruneTriviaDays: number | null = null;
  const days = get('PRUNE_TRIVIA_DAYS');
  if (days !== undefined) {
    const n = Number(days);
    if (Number.isInteger(n) && n >= PRUNE_TRIVIA_MIN_DAYS) pruneTriviaDays = n;
    else warn(`[housekeeping] PRUNE_TRIVIA_DAYS=${days} refused (a whole number of days, minimum ${PRUNE_TRIVIA_MIN_DAYS}); trivia pruning stays off`);
  }
  let pruneSessions = true;
  const sess = get('PRUNE_SESSIONS')?.toLowerCase();
  if (sess !== undefined) {
    if (sess === '0' || sess === 'false' || sess === 'off' || sess === 'no') pruneSessions = false;
    else if (!(sess === '1' || sess === 'true' || sess === 'on' || sess === 'yes')) warn(`[housekeeping] PRUNE_SESSIONS=${e.PRUNE_SESSIONS} is not on/off; using on`);
  }
  let backupMaxMb = 300;
  const max = get('BACKUP_MAX_MB');
  if (max !== undefined) {
    const n = Number(max);
    if (Number.isFinite(n) && n > 0) backupMaxMb = n;
    else warn(`[housekeeping] BACKUP_MAX_MB=${max} ignored (expected a positive number of MB); using 300`);
  }
  // Brief MM: memory.
  let memoryWarnPct = 80;
  const mpct = get('MEMORY_WARN_PCT');
  if (mpct !== undefined) {
    const n = Number(mpct);
    if (Number.isFinite(n) && n >= 1 && n <= 99) memoryWarnPct = n;
    else warn(`[housekeeping] MEMORY_WARN_PCT=${mpct} ignored (expected 1..99); using 80`);
  }
  let memoryLimitMb: number | null = null;
  const lim = get('MEMORY_LIMIT_MB');
  if (lim !== undefined) {
    const n = Number(lim);
    if (Number.isFinite(n) && n > 0) memoryLimitMb = n;
    else warn(`[housekeeping] MEMORY_LIMIT_MB=${lim} ignored (expected a positive number of MB); reading the machine's memory`);
  }
  const memoryProfile = get('MEMORY_PROFILE') === '1';
  return { warnPct, pruneTriviaDays, pruneSessions, backupMaxMb, memoryWarnPct, memoryLimitMb, memoryProfile };
}

const isProduction = process.env.NODE_ENV === 'production';
const INSECURE_SECRET = 'dev-insecure-secret-change-me';

export const ENV = {
  port: num('PORT', DEFAULT_PORT),
  isProduction,
  /** Local persistence directory (gitignored). PGlite lives in `${dataDir}/pglite`. */
  dataDir: path.resolve(str('DATA_DIR') ?? path.join(here, '..', 'data')),
  /** Real Postgres / Supabase connection string. When unset, embedded PGlite is used. */
  databaseUrl: str('DATABASE_URL'),
  /** Built client to serve (server/dist -> ../../client/dist, server/src -> same). */
  clientDist: path.resolve(str('CLIENT_DIST') ?? path.join(here, '..', '..', 'client', 'dist')),
  dayLengthMs: Math.max(1, num('DAY_LENGTH_MINUTES', CONFIG.clock.dayLengthMinutes)) * 60_000,
  /** Token signing secret (HMAC over opaque tokens). Required in production. */
  sessionSecret: process.env.SESSION_SECRET || INSECURE_SECRET,
  insecureSecret: !process.env.SESSION_SECRET,
  /** Admin REST tools are disabled unless this is set (>= 16 chars). */
  adminToken: str('ADMIN_TOKEN'),
  /** Optional Supabase auth: HS256 JWT secret and/or project URL (for JWKS asymmetric keys). */
  supabaseJwtSecret: str('SUPABASE_JWT_SECRET'),
  supabaseUrl: str('SUPABASE_URL'),
  /** Behind one trusted reverse proxy: per-IP rate limits read Fly-Client-IP / the last X-Forwarded-For entry (http/clientIp.ts). */
  trustProxy: process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true',
  gazetteIntervalMs: num('GAZETTE_INTERVAL_MINUTES', CONFIG.gazette.issueIntervalMs / 60_000) * 60_000,
  gazetteEarlyEvents: Math.max(1, Math.round(num('GAZETTE_EARLY_EVENTS', CONFIG.gazette.earlyIssueSignificantEvents))),
  gazetteEarlyDelayMs: Math.max(0, num('GAZETTE_EARLY_DELAY_SECONDS', CONFIG.gazette.earlyIssueDelayMs / 1000)) * 1000,
  /** Collective Reality threshold overrides (testing / small communities). */
  collective: {
    fountainStages: numList('FOUNTAIN_STAGES', CONFIG.collective.fountainStages),
    fountainStageDistinct: numList('FOUNTAIN_STAGE_DISTINCT', CONFIG.collective.fountainStageDistinct),
    portalRunesRequired: Math.max(1, Math.round(num('PORTAL_RUNES_REQUIRED', CONFIG.collective.portalRunesRequired))),
    portalWindowMs: num('PORTAL_WINDOW_MS', CONFIG.collective.portalWindowMs),
    portalAwakeMs: num('PORTAL_AWAKE_MS', CONFIG.collective.portalAwakeMs),
    bellChorusPlayers: Math.max(2, Math.round(num('BELL_CHORUS_PLAYERS', CONFIG.collective.bellChorusPlayers))),
    gatheringThreshold: Math.max(2, Math.round(num('GATHERING_THRESHOLD', CONFIG.collective.gatheringThreshold))),
  },
  /** Player building (defaults in CONFIG.building / CONFIG.rateLimits.build). */
  building: {
    enabled: !(process.env.BUILD_ENABLED === '0' || process.env.BUILD_ENABLED === 'false'),
    range: Math.max(1, num('BUILD_RANGE', CONFIG.building.range)),
    maxPerPlayer: Math.max(0, Math.round(num('BUILD_MAX_PER_PLAYER', CONFIG.building.maxPiecesPerPlayer))),
    maxPerWorld: Math.max(0, Math.round(num('BUILD_MAX_PER_WORLD', CONFIG.building.maxPiecesPerWorld))),
    rate: {
      capacity: Math.max(1, num('BUILD_RATE_CAPACITY', CONFIG.rateLimits.build.capacity)),
      refillPerSecond: Math.max(0.01, num('BUILD_RATE_PER_SECOND', CONFIG.rateLimits.build.refillPerSecond)),
    },
    /** Bushes / small rocks one profile may clear per real day. */
    clearDaily: Math.max(0, Math.round(num('BUILD_CLEAR_DAILY', CONFIG.building.clear.dailyPerPlayer))),
    /** Hours until a cleared plant grows back (unless something is built there). */
    regrowMs: Math.max(0.01, num('BUILD_REGROW_HOURS', CONFIG.building.clear.regrowMs / 3_600_000)) * 3_600_000,
  },
  /** Building activities (defaults in CONFIG.activities). */
  activities: {
    drinkDurationMs: Math.max(0.1, num('DRINK_MINUTES', CONFIG.activities.drinkDurationMs / 60_000)) * 60_000,
    storeTakesPerDay: Math.max(1, Math.round(num('STORE_TAKES_PER_DAY', CONFIG.activities.storeTakesPerDay))),
    noticeMaxPerProfile: Math.max(1, Math.round(num('NOTICE_MAX_PER_PLAYER', CONFIG.activities.noticeMaxPerProfile))),
    noticeExpiryMs: Math.max(0.01, num('NOTICE_EXPIRY_HOURS', CONFIG.activities.noticeExpiryMs / 3_600_000)) * 3_600_000,
    pollPeriodDays: Math.max(1, Math.round(num('POLL_PERIOD_DAYS', CONFIG.activities.pollPeriodDays))),
    projectStageContributions: numList('WORKSHOP_STAGE_CONTRIBUTIONS', CONFIG.activities.projectStageContributions),
    projectStageDistinct: numList('WORKSHOP_STAGE_DISTINCT', CONFIG.activities.projectStageDistinct),
    projectDailyPerProfile: Math.max(1, Math.round(num('WORKSHOP_DAILY_CONTRIBUTIONS', CONFIG.activities.projectDailyPerProfile))),
    hearthBurnMs: Math.max(0.1, num('HEARTH_MINUTES', CONFIG.activities.hearthBurnMs / 60_000)) * 60_000,
    netSections: Math.max(1, Math.round(num('NET_SECTIONS', CONFIG.activities.netSections))),
  },
  version: process.env.npm_package_version ?? '0.1.0',
  /** Brief VR: the client build served (BUILD_ID, else client/dist/build-id.txt, else 'dev'); in /api/health. */
  buildId: readBuildId(process.env, path.resolve(str('CLIENT_DIST') ?? path.join(here, '..', '..', 'client', 'dist')), process.env.VITEST ? undefined : (m) => console.log(m)),
  /** Brief SE / ST: stairs you can build and climb. On by default; `0` / `false` turns it off (stairs refused, existing ones not climbable, everyone on the ground). */
  buildUpstairs: process.env.BUILD_UPSTAIRS !== '0' && process.env.BUILD_UPSTAIRS !== 'false',
  /** Brief JP: jumping (Space / a double-tap). On by default; `0` / `false` turns it off (the server refuses jumps, clients do nothing). */
  playerJump: process.env.PLAYER_JUMP !== '0' && process.env.PLAYER_JUMP !== 'false',
  /** Brief GZ: only profiles at least this many minutes old count as distinct Workshop contributors (0 = all count). */
  workshopMinProfileAgeMinutes: Math.max(0, num('WORKSHOP_MIN_PROFILE_AGE_MINUTES', 30)),
  /** Cycle 08w (Brief WS): seasons and weather switches (see weatherEnvFrom and .env.example). */
  weather: weatherEnvFrom(process.env),
  /** Brief MO: profile ids that may moderate from inside the game (each must be a registered profile). */
  moderatorProfiles: parseModeratorProfiles(process.env.MODERATOR_PROFILES),
  /** Cycle 08 (Brief PR): opt-in performance readings. PERF_READINGS_ENABLED (default on); `0` / `false`: the
   *  reading route answers 404, Settings hides "Send this reading" and the phone prompt never shows. */
  perfReadings: {
    enabled: process.env.PERF_READINGS_ENABLED !== '0' && process.env.PERF_READINGS_ENABLED !== 'false',
  },
  /** Brief GA: gatherings ("I'll come"); see gatheringsEnvFrom and .env.example. */
  gatherings: gatheringsEnvFrom(process.env),
  /** Brief DW: disk watch, nightly tidy-up, backup download (see housekeepingEnvFrom and .env.example). */
  housekeeping: housekeepingEnvFrom(process.env),
  /** Brief SD: the Seed House garden; see gardenEnvFrom and .env.example. */
  garden: gardenEnvFrom(process.env),
} as const;

export type ActivityTunables = (typeof ENV)['activities'];

export type BuildingTunables = (typeof ENV)['building'];

export type CollectiveTunables = (typeof ENV)['collective'];

/** Fail fast on unsafe production configuration. */
export function assertProductionSafe(): void {
  if (!ENV.isProduction) return;
  if (ENV.insecureSecret || ENV.sessionSecret.length < 32) {
    throw new Error('SESSION_SECRET must be set (>= 32 chars) in production');
  }
  if (ENV.adminToken && ENV.adminToken.length < 16) throw new Error('ADMIN_TOKEN must be >= 16 chars');
}
