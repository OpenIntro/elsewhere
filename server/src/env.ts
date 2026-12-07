/** Server environment configuration (read once at boot). See .env.example. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG, DEFAULT_PORT, SEASONS, SEASON_PHASES, parseSeasonPhaseForce, parseWeatherForce, type Season, type WeatherOverride } from '@elsewhere/shared';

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
  /** WEATHER_FORCE, WEATHER_FORCE_COVER, SEASON_FORCE, FESTIVE_FORCE (and Brief TW's SEASON_PHASE_FORCE). */
  override: WeatherOverride;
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
  const force = get('WEATHER_FORCE');
  if (force !== undefined) {
    // Brief RA: `rain` / `rain:0.8` while rain is on (CONFIG and RAIN_ENABLED; see rainEnvFrom).
    const rainOn = rainEnvFrom(e, () => undefined).enabled;
    override.weather = parseWeatherForce(force, rainOn);
    if (!override.weather) warn(`[weather] WEATHER_FORCE=${force} ignored (${force.toLowerCase().startsWith('rain') && !rainOn ? 'rain is switched off (RAIN_ENABLED=0)' : 'expected clear, overcast, snow or rain, optionally with :0..1'})`);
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
  const festive = get('FESTIVE_FORCE');
  if (festive !== undefined) {
    const v = festive.toLowerCase();
    if (v === 'on' || v === '1' || v === 'true') override.festive = true;
    else if (v === 'off' || v === '0' || v === 'false') override.festive = false;
    else warn(`[weather] FESTIVE_FORCE=${festive} ignored (expected on or off)`);
  }
  // Brief TW: SEASON_PHASE_FORCE = deep_winter | late_winter | early_spring | spring | summer | autumn
  // (the middle of it), or `<phase>:0..1` for a point inside it. Beats SEASON_FORCE's phase; the admin wins.
  const phase = get('SEASON_PHASE_FORCE');
  if (phase !== undefined) {
    const p = parseSeasonPhaseForce(phase);
    if (p) override.phase = p;
    else warn(`[weather] SEASON_PHASE_FORCE=${phase} ignored (expected ${SEASON_PHASES.join(', ')}, optionally with :0..1)`);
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
  };
}

/** Cycle 09 (Brief RA): the rain switches, parsed (pure; unit tested). Bad values warn and fall back. */
export interface RainEnv {
  /**
   * RAIN_ENABLED (default on; also needs CONFIG.weather.rainEnabled): off = the operator's off switch — rain
   * fronts are sent as overcast (no wet ground, no streaks, no rain sound) and a forced `rain` is refused.
   */
  enabled: boolean;
  /**
   * RAIN_PHONE_PARTICLES (default OFF, the owner's answer: phones show rain by the grey sky, wet ground, sound
   * and the HUD's weather words; `1` / `on` lets phones draw rain streaks too, as snow). WEATHER_PHONE_PARTICLES=0
   * still stops both snow and rain streaks on phones.
   */
  particlesOnPhones: boolean;
}

export function rainEnvFrom(e: Record<string, string | undefined>, warn: (msg: string) => void = (m) => console.warn(m)): RainEnv {
  const onOff = (k: string, fallback: boolean): boolean => {
    const v = e[k]?.trim().toLowerCase();
    if (v === undefined || v === '') return fallback;
    if (v === '0' || v === 'false' || v === 'off' || v === 'no') return false;
    if (v === '1' || v === 'true' || v === 'on' || v === 'yes') return true;
    warn(`[weather] ${k}=${e[k]} is not on/off; using ${fallback ? 'on' : 'off'}`);
    return fallback;
  };
  return { enabled: CONFIG.weather.rainEnabled && onOff('RAIN_ENABLED', true), particlesOnPhones: onOff('RAIN_PHONE_PARTICLES', false) };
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

/**
 * Brief VR: the client build id = the entry chunk's file name (e.g. `index-B2x9kQ.js`); pure, unit tested.
 * `BUILD_ID` wins when set (tests; at most 128 letters, digits, `_`, `-` or `.`, else ignored with a warning).
 * Otherwise the first module script `src="/assets/index-….js"` in `<clientDist>/index.html`, read once at boot.
 * Otherwise (no built client, as in dev) `undefined`. Only a file name is ever returned, never a path.
 */
export function readBuildId(
  e: Record<string, string | undefined>,
  clientDist: string,
  warn: (msg: string) => void = (m) => console.warn(m),
): string | undefined {
  const override = e.BUILD_ID?.trim();
  if (override) {
    if (override.length <= 128 && /^[\w.-]+$/.test(override)) return override;
    warn('[build] BUILD_ID ignored (expected up to 128 letters, digits, _, - or .)');
  }
  let html: string;
  try {
    html = fs.readFileSync(path.join(clientDist, 'index.html'), 'utf8');
  } catch {
    return undefined;
  }
  return parseEntryChunk(html);
}

/** Brief VR: the entry chunk's file name from a built `index.html` (pure). */
export function parseEntryChunk(html: string): string | undefined {
  for (const tag of html.match(/<script\b[^>]*>/gi) ?? []) {
    if (!/\btype\s*=\s*["']?module["']?/i.test(tag)) continue;
    const m = /\bsrc\s*=\s*["']\/assets\/(index-[\w-]+\.js)["']/i.exec(tag);
    if (m) return m[1];
  }
  return undefined;
}

/** Brief DW: disk watch and housekeeping switches, parsed (pure; unit tested). Anything unreadable falls back to the safe default. */
export interface HousekeepingEnv {
  /** PRUNE_TRIVIA_DAYS (default 0 = off): nightly, delete world_events with significance 0 older than this many whole days. */
  pruneTriviaDays: number;
  /** PRUNE_SESSIONS (default on): nightly, delete sessions expired or revoked more than 30 days ago. */
  pruneSessions: boolean;
  /** DISK_WARN_PCT (default 70): the daily disk line is a warning above this volume use (an error above 85, every 6 h). */
  diskWarnPct: number;
}

export function housekeepingEnvFrom(e: Record<string, string | undefined>, warn: (msg: string) => void = (m) => console.warn(m)): HousekeepingEnv {
  const get = (k: string) => {
    const v = e[k]?.trim();
    return v === undefined || v === '' ? undefined : v;
  };
  let pruneTriviaDays = 0;
  const days = get('PRUNE_TRIVIA_DAYS');
  if (days !== undefined) {
    // Whole days only; anything else leaves trivia pruning OFF (deleting is hard to undo).
    if (/^\d{1,5}$/.test(days)) pruneTriviaDays = Number(days);
    else warn(`[housekeeping] PRUNE_TRIVIA_DAYS=${days} ignored (expected a whole number of days); trivia pruning stays off`);
  }
  let pruneSessions = true;
  const ps = get('PRUNE_SESSIONS')?.toLowerCase();
  if (ps !== undefined) {
    if (ps === '0' || ps === 'false' || ps === 'off' || ps === 'no') pruneSessions = false;
    else if (!(ps === '1' || ps === 'true' || ps === 'on' || ps === 'yes')) warn(`[housekeeping] PRUNE_SESSIONS=${e.PRUNE_SESSIONS} is not on/off; using on`);
  }
  let diskWarnPct: number = 70;
  const pct = get('DISK_WARN_PCT');
  if (pct !== undefined) {
    const n = Number(pct);
    if (Number.isFinite(n) && n > 0 && n < 100) diskWarnPct = n;
    else warn(`[housekeeping] DISK_WARN_PCT=${pct} ignored (expected 1..99); using 70`);
  }
  return { pruneTriviaDays, pruneSessions, diskWarnPct };
}

const isProduction = process.env.NODE_ENV === 'production';
const INSECURE_SECRET = 'dev-insecure-secret-change-me';

/** Brief RA: the rain switches of this process (read once; the weather service gets them through ENV.weather). */
const RAIN = rainEnvFrom(process.env);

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
  /** Brief SE / ST: stairs you can build and climb. On by default; `0` / `false` turns it off (stairs refused, existing ones not climbable, everyone on the ground). */
  buildUpstairs: process.env.BUILD_UPSTAIRS !== '0' && process.env.BUILD_UPSTAIRS !== 'false',
  /** Brief JP: jumping (Space / a double-tap). On by default; `0` / `false` turns it off (the server refuses jumps, clients do nothing). */
  playerJump: process.env.PLAYER_JUMP !== '0' && process.env.PLAYER_JUMP !== 'false',
  /** Brief GZ: only profiles at least this many minutes old count as distinct Workshop contributors (0 = all count). */
  workshopMinProfileAgeMinutes: Math.max(0, num('WORKSHOP_MIN_PROFILE_AGE_MINUTES', 30)),
  /** Cycle 08w (Brief WS): seasons and weather switches (see weatherEnvFrom and .env.example). */
  // Brief RA: the rain switches ride along (createWeather's rainEnabled / rainParticlesOnPhones options).
  weather: { ...weatherEnvFrom(process.env), rainEnabled: RAIN.enabled, rainParticlesOnPhones: RAIN.particlesOnPhones },
  /** Cycle 09 (Brief RA): rain on / off and rain streaks on phones (see rainEnvFrom and .env.example). */
  rain: RAIN,
  /** Brief MO: profile ids that may moderate from inside the game (each must be a registered profile). */
  moderatorProfiles: parseModeratorProfiles(process.env.MODERATOR_PROFILES),
  /** Cycle 08 (Brief PR): opt-in performance readings. PERF_READINGS_ENABLED (default on); `0` / `false`: the
   *  reading route answers 404, Settings hides "Send this reading" and the phone prompt never shows. */
  perfReadings: {
    enabled: process.env.PERF_READINGS_ENABLED !== '0' && process.env.PERF_READINGS_ENABLED !== 'false',
  },
  /** Brief GA: gatherings ("I'll come"); see gatheringsEnvFrom and .env.example. */
  gatherings: gatheringsEnvFrom(process.env),
  /** Brief VR: the client build id (BUILD_ID, else the entry chunk named in client/dist/index.html; see readBuildId). */
  buildId: readBuildId(process.env, path.resolve(str('CLIENT_DIST') ?? path.join(here, '..', '..', 'client', 'dist'))),
  /** Brief DW: disk watch and nightly housekeeping (see housekeepingEnvFrom and .env.example). */
  housekeeping: housekeepingEnvFrom(process.env),
  /** Brief SF: snowball fights. SNOWPLAY_ENABLED (default on); `0` / `false`: every throw refused `no_snow`, the pill and the button hidden. */
  snowplay: {
    enabled: process.env.SNOWPLAY_ENABLED !== '0' && process.env.SNOWPLAY_ENABLED !== 'false',
  },
  /**
   * Brief YT: the wild snow yeti. YETI_ENABLED (default on); `0` / `false`: it never appears and C2S.yeti is
   * refused `absent`. YETI_FORCE `on` / `off`: present / absent whatever the season and the snow (tests);
   * anything else is ignored.
   */
  yeti: {
    enabled: process.env.YETI_ENABLED !== '0' && process.env.YETI_ENABLED !== 'false',
    force: (process.env.YETI_FORCE === 'on' ? 'on' : process.env.YETI_FORCE === 'off' ? 'off' : null) as 'on' | 'off' | null,
  },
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
