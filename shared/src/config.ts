/**
 * Gameplay tunables shared by client and server. Server is authoritative: the
 * client uses these for prediction/UX, the server for validation/enforcement.
 * Change values here, never hard-code duplicates elsewhere.
 */

export interface RateLimitRule {
  /** Max burst (bucket capacity). */
  capacity: number;
  /** Tokens refilled per second. */
  refillPerSecond: number;
}

export const CONFIG = {
  /** Protocol version; bump on breaking wire changes. Sent in join options. */
  protocolVersion: 1,

  movement: {
    walkSpeed: 3.2,
    runSpeed: 6.0,
    /** Collision radius of a player character. */
    playerRadius: 0.4,
    /** Client sends position this many times per second while moving. */
    sendRateHz: 15,
    /** Server tolerance multiplier on max speed (latency jitter). */
    speedTolerance: 1.35,
    /** Extra metres of slack allowed per move message. */
    distanceSlack: 0.6,
    /** If server-resolved position differs from claimed by more than this, a correction is sent. */
    correctionThreshold: 0.35,
    /** Turn-rate for character facing smoothing (rad/s), client-side visual only. */
    turnSpeed: 12,
  },

  network: {
    /** Server simulation tick (Hz). */
    tickRateHz: 20,
    /** Schema patch rate (Hz). */
    patchRateHz: 20,
    /** Remote players are rendered this far in the past for smooth interpolation (ms). */
    interpolationDelayMs: 120,
    maxClientsPerRoom: 50,
    /** Seconds a dropped client may reconnect into its old seat. */
    reconnectGraceSeconds: 20,
  },

  chat: {
    maxMessageLength: 240,
    proximityRadius: 18,
    /** Speech bubbles linger this long client-side. */
    bubbleDurationMs: 6000,
    historyLength: 100,
  },

  interaction: {
    /** Default max distance between player and interactable (server enforced with slack). */
    radius: 2.4,
    serverSlack: 0.75,
    bellCooldownMs: 4000,
    lightToggleCooldownMs: 600,
    doorAutoCloseMs: 12000,
    pickupRespawnMs: 5 * 60 * 1000,
    mailMaxLength: 400,
    maxHeldItems: 1,
  },

  emotes: {
    waveDurationMs: 1800,
    interactDurationMs: 900,
    reactionDurationMs: 2500,
  },

  rateLimits: {
    move: { capacity: 40, refillPerSecond: 25 },
    chat: { capacity: 5, refillPerSecond: 0.5 },
    whisper: { capacity: 5, refillPerSecond: 0.5 },
    emote: { capacity: 4, refillPerSecond: 1 },
    reaction: { capacity: 6, refillPerSecond: 1.5 },
    interact: { capacity: 8, refillPerSecond: 3 },
    appearance: { capacity: 3, refillPerSecond: 0.2 },
    report: { capacity: 3, refillPerSecond: 1 / 60 },
    mail: { capacity: 2, refillPerSecond: 1 / 30 },
    rest: { capacity: 30, refillPerSecond: 5 },
    /** Auth endpoints (register/login/guest session), per IP. */
    auth: { capacity: 10, refillPerSecond: 0.2 },
    /**
     * POST /matchmake/* (joining a room), per address. One per join; a dropped socket reconnects
     * without it. Sized for a household or school behind one address (many tabs, test runs with
     * dozens of clients); new guest profiles from tokenless joins also take an `auth` token.
     */
    matchmake: { capacity: 60, refillPerSecond: 1 },
    /** Reading a mailbox / misc cheap requests. */
    mailRead: { capacity: 6, refillPerSecond: 1 },
    /** Block/mute/unblock/unmute. */
    social: { capacity: 10, refillPerSecond: 0.5 },
    typing: { capacity: 10, refillPerSecond: 2 },
    stand: { capacity: 6, refillPerSecond: 2 },
    /** Build place/remove (server keys it per PROFILE; env BUILD_RATE_CAPACITY / BUILD_RATE_PER_SECOND). */
    build: { capacity: 8, refillPerSecond: 2 },
    /** "Unstuck" teleport to the Town Square. */
    unstuck: { capacity: 1, refillPerSecond: 1 / 30 },
    /** Building: re-request the piece snapshot (after a reconnection). */
    buildSync: { capacity: 2, refillPerSecond: 1 / 15 },
    /** Building activity actions (order, pin, vote, sign, take…). */
    activity: { capacity: 6, refillPerSecond: 1.5 },
    /** Café piano notes (a quick run of notes is fine; a flood is not). */
    piano: { capacity: 16, refillPerSecond: 8 },
    /** Homes: make / stop / pin (server keys it per PROFILE). */
    home: { capacity: 4, refillPerSecond: 0.25 },
    /** Letters: posting from the Post House desk (server keys it per PROFILE; daily caps on top). */
    letter: { capacity: 3, refillPerSecond: 1 / 20 },
    /** Home guest books: signing / taking down / reporting (server keys it per PROFILE; one signature per book per world-day on top). */
    homeBook: { capacity: 4, refillPerSecond: 0.2 },
    /** Help build my home: invite / accept / decline / uninvite / leave / list (server keys it per PROFILE). */
    homeHelper: { capacity: 6, refillPerSecond: 0.25 },
    /** Brief JP: jumping (C2S.jump). */
    jump: { capacity: 2, refillPerSecond: 1.5 },
    /** Brief MO: moderator actions (C2S.mod; server keys it per PROFILE). */
    mod: { capacity: 6, refillPerSecond: 0.2 },
    /** Brief GA: gatherings — post / I'll come / take it back / cancel (server keys it per PROFILE). */
    gathering: { capacity: 4, refillPerSecond: 0.1 },
    /** Brief TD: take down all my holiday pieces (server keys it per PROFILE; one `build` token per call too). */
    buildTakeDown: { capacity: 2, refillPerSecond: 1 / 30 },
    /** Brief SF: the Snow play switch (C2S.snowPlay; server keys it per PROFILE). */
    snowPlay: { capacity: 4, refillPerSecond: 0.2 },
    /** Brief SF: snowball throws (C2S.snowball; server keys it per PROFILE: ≤ 20 a minute sustained). */
    snowball: { capacity: 2, refillPerSecond: 1 / 3 },
    /** Brief YT: actions towards the snow yeti (C2S.yeti; server keys it per PROFILE). */
    yeti: { capacity: 3, refillPerSecond: 0.2 },
  } satisfies Record<string, RateLimitRule>,

  /** Brief JP: the jump (shared/src/jump.ts holds the rule; the server is authoritative). */
  jump: {
    /** Longest hop along the facing (m); the move budget can shorten it. */
    distance: 1.6,
    /** Standable tops are looked for from this far along the facing (m)… */
    topMinDistance: 0.6,
    /** …in steps of this (m). */
    topStep: 0.05,
    /** A top at most this far above where you take off (m). */
    maxRise: 1.0,
    /** The landing point lies inside the top's footprint shrunk by this (m). */
    topInset: 0.05,
    /** The arc rises at least this high above the takeoff (m)… */
    minApex: 0.5,
    /** …and always this far above the landing top (m). */
    apexClearance: 0.25,
    /** Airtime (ms) for the lowest arc… */
    minDurationMs: 500,
    /** …and for the highest. */
    maxDurationMs: 650,
    /** The server's airtime is this much shorter than the arc (moves sent right after landing are kept). */
    airGraceMs: 100,
  },

  clock: {
    /** Real minutes per in-world day (override with DAY_LENGTH_MINUTES on the server). */
    dayLengthMinutes: 48,
    /** Time-of-day (0..1, 0 = midnight) at the world epoch. 0.3 = 07:12. */
    startTimeOfDay: 0.3,
  },

  collective: {
    /**
     * Fountain contributions needed for each transformation stage. A contribution is one
     * touch by one profile per in-world day (repeat touches the same world-day never count).
     * Server override: FOUNTAIN_STAGES="5,15,40".
     */
    fountainStages: [5, 15, 40] as readonly number[],
    /** Minimum DISTINCT profiles that must have contributed for each stage (same length as fountainStages). Server override: FOUNTAIN_STAGE_DISTINCT. */
    fountainStageDistinct: [3, 8, 20] as readonly number[],
    /**
     * Number of distinct players who must each light a different rune stone at the same time
     * (2 so the secret is discoverable by two people; there are 3 stones). Server override: PORTAL_RUNES_REQUIRED.
     */
    portalRunesRequired: 2,
    /** All runes must be activated within this window. */
    portalWindowMs: 20_000,
    /** How long the portal stays awake once woken. */
    portalAwakeMs: 10 * 60 * 1000,
    /** Players simultaneously in one location that counts as a "gathering" event. */
    gatheringThreshold: 6,
    /** A location records at most one gathering per this window. */
    gatheringCooldownMs: 30 * 60 * 1000,
    /** Players dancing together in one location that count as a dance party. */
    danceThreshold: 3,
    /** Distinct players ringing the bell within bellChorusWindowMs → the bell answers differently. Server override: BELL_CHORUS_PLAYERS. */
    bellChorusPlayers: 3,
    bellChorusWindowMs: 8_000,
    bellChorusCooldownMs: 2 * 60 * 1000,
    /** Half-width (fraction of a day) of the world-midnight window for time-based secrets (0.015 ≈ ±22 world minutes). */
    midnightWindow: 0.015,
    /** Distinct residents (profiles that ever joined) at which a milestone is recorded. */
    residentMilestones: [1, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000] as readonly number[],
    /** Daily-unique visits to one location at which a "popular place" milestone is recorded. */
    placeVisitMilestones: [10, 50, 150, 500, 1500] as readonly number[],
    /** Daily-unique night-time visits to the Woods / The Unknown at which a milestone is recorded. */
    nightWanderMilestones: [3, 10, 30, 100] as readonly number[],
  },

  moderation: {
    /** Rate-limit rejections (any chat-ish action) within abuseWindowMs before an automatic chat mute. */
    abuseStrikes: 8,
    abuseWindowMs: 60_000,
    autoMuteMs: 5 * 60 * 1000,
    /** Identical messages from one player within duplicateWindowMs beyond this count are dropped. */
    maxDuplicateMessages: 2,
    duplicateWindowMs: 30_000,
    /** Recent chat lines kept per room for report evidence. */
    evidenceLines: 20,
  },

  auth: {
    usernameMin: 3,
    usernameMax: 24,
    passwordMin: 8,
    passwordMax: 128,
    guestSessionDays: 365,
    accountSessionDays: 90,
  },

  gazette: {
    /** A new issue is compiled this often (real time). */
    issueIntervalMs: 6 * 60 * 60 * 1000,
    maxArticlesPerIssue: 8,
    /** An issue needs at least this many events in its period; otherwise no issue is published. */
    minEventsForIssue: 1,
    /**
     * Young world: until the FIRST issue exists, it is compiled earlyIssueDelayMs after this many
     * significant (significance >= 1) real events have been recorded, instead of waiting a full
     * interval. Server overrides: GAZETTE_EARLY_EVENTS, GAZETTE_EARLY_DELAY_SECONDS.
     */
    earlyIssueSignificantEvents: 3,
    earlyIssueDelayMs: 60_000,
  },

  profile: {
    displayNameMin: 2,
    displayNameMax: 20,
  },

  /**
   * Building activities (shared/src/activities.ts is the rulebook; server/src/activities enforces).
   * Server env overrides are listed in README ("Environment variables").
   */
  activities: {
    /** A café drink lasts this long in hand (env DRINK_MINUTES) … */
    drinkDurationMs: 4 * 60_000,
    /** … or this many sips. */
    drinkSips: 6,
    /** One order per profile per this long. */
    drinkCooldownMs: 20_000,
    sipCooldownMs: 1_500,
    /** Curiosities a profile may take from the store per world-day (env STORE_TAKES_PER_DAY). */
    storeTakesPerDay: 1,
    /** Notice board (env NOTICE_*). */
    noticeMaxLength: 160,
    noticeMaxPerProfile: 2,
    noticeExpiryMs: 72 * 60 * 60_000,
    noticeMaxVisible: 24,
    /** Guest books / tide log: one signature per profile per book per world-day. */
    guestbookMaxLength: 120,
    guestbookMaxVisible: 30,
    /** World-days per town poll (env POLL_PERIOD_DAYS). */
    pollPeriodDays: 1,
    /**
     * Workshop town project: per stage, contributions needed and DISTINCT contributors needed
     * (env WORKSHOP_STAGE_CONTRIBUTIONS / WORKSHOP_STAGE_DISTINCT; one entry per stage).
     */
    projectStageContributions: [6, 10, 14] as readonly number[],
    projectStageDistinct: [2, 3, 4] as readonly number[],
    /** Contributions one profile may make per world-day (env WORKSHOP_DAILY_CONTRIBUTIONS). */
    projectDailyPerProfile: 3,
    /** Seconds between one profile's contributions. */
    projectCooldownMs: 4_000,
    /** A lit hearth burns this long (env HEARTH_MINUTES). */
    hearthBurnMs: 20 * 60_000,
    /** Kettle: time to boil, then it stays "ready" this long. */
    kettleBoilMs: 18_000,
    kettleReadyMs: 90_000,
    /** Boathouse nets: sections per net (env NET_SECTIONS); one mend per profile per world-day. */
    netSections: 5,
    /** Café piano / stage: heard / carried this far outside the café walls. */
    pianoHearingRadius: 22,
    /** World Memory throttle for small repeatable things (piano, hearth). */
    memoryThrottleMs: 10 * 60_000,
  },

  /** Player building (shared/src/building.ts is the rulebook; the server enforces, the client previews). */
  building: {
    /** Positions must be multiples of this (metres). Structural pieces snap to 1 m in the UI. */
    grid: 0.5,
    /** Height of one storey (walls, pillars, doorways). */
    storeyHeight: 2.6,
    /** Highest level index (0 = ground). Walls go up to maxLevel - 1, roofs up to maxLevel. */
    maxLevel: 3,
    /** Max distance from the builder to the piece centre (server override BUILD_RANGE). */
    range: 9,
    /** Pieces one profile may own at once (BUILD_MAX_PER_PLAYER). */
    maxPiecesPerPlayer: 400,
    /** Pieces in one world (BUILD_MAX_PER_WORLD). */
    maxPiecesPerWorld: 6000,
    /** Max terrain height difference under one ground-level piece. */
    maxSlope: 0.5,
    /** Sign text length (after sanitizing). */
    signMaxLength: 40,
    /** Pieces per S2C.buildSnapshot chunk. */
    snapshotChunk: 500,
    /** World milestones (pieces ever placed) recorded in World Memory. */
    milestones: [10, 100, 500, 1000, 2500, 5000, 10000] as readonly number[],
    /** House roofs (one parametric piece): span limits between wall centre lines (metres). */
    roof: { minSpan: 2, maxSpan: 12 },
    /** Clearing bushes / small rocks (env BUILD_CLEAR_DAILY, BUILD_REGROW_HOURS). */
    clear: {
      /** Clears one profile may make per real day. */
      dailyPerPlayer: 20,
      /** A cleared plant/rock comes back after this long… */
      regrowMs: 24 * 3_600_000,
      /** …unless a built piece stands within this radius of it (or a player stands on it). */
      regrowClearance: 1.5,
      /** Rocks up to this radius count as small (bigger ones are never clearable). */
      maxRockRadius: 0.6,
      /** A tree uses this many of the daily clears (a bush or small rock uses one). */
      treeCost: 3,
      /** A cleared tree comes back only if nothing is built within this radius of its trunk (its canopy). */
      treeRegrowClearance: 3,
      /** Trees within this distance of an interactable (a secret, a sign, a bench…) are part of it and stay. */
      treeKeepNearInteractable: 4,
    },
    /** Longest building name on a facade sign. */
    nameMaxLength: 24,
    /**
     * Building on slopes: ground-storey house pieces stand level on a stone foundation. Its base is the
     * level of the house it joins (the touching pieces of yours), else the highest ground within
     * `lookahead` m around it, and it may stand at most `maxProp` m above the lowest ground under it.
     */
    prop: {
      /** Highest foundation (metres above the lowest ground under the piece). */
      maxProp: 1.5,
      /** The ground may rise this far above the house's floor level under a new piece (hidden under the boards). */
      groundTolerance: 0.15,
      /** A first house piece levels to the highest ground this far around it, so the rest of a small house fits… */
      lookahead: 3,
      /** …when the ground under it rises at least this much (a piece on flat ground stays where it is). */
      lookaheadFromRise: 0.1,
      /** Height differences up to this are treated as flat (the old rule's answer stands). */
      flatEpsilon: 0.03,
    },
    /**
     * Brief MN: menu boards (shared/src/building/menu.ts). Orders are free — there is no money in
     * Elsewhere; a price is display text only.
     */
    menu: {
      /** Longest title (characters, after sanitizing). */
      titleMax: 24,
      /** Longest item name. */
      itemMax: 24,
      /** Longest price (free display text: "2", "3 shells", "free"). */
      priceMax: 8,
      minLines: 1,
      maxLines: 8,
      /** Longest menu text a client may send (its compact JSON, before the server re-encodes it). */
      textMax: 1200,
      /** To order you stand within this far of the board (metres), in its room, on its storey. */
      orderRadius: 6,
      /** One order per profile this often. */
      orderCooldownMs: 20_000,
      /** Orders one profile may take from one menu per world-day. */
      perOrdererDaily: 10,
      /** Orders one menu may serve per world-day. */
      perMenuDaily: 300,
      /** The builder's "n orders from your menu" note, at most this often per menu. */
      noteIntervalMs: 60_000,
      /** An order in hand: uses (like a café drink's sips) and how long it lasts. */
      uses: 3,
      durationMs: 240_000,
    },
  },

  /** Help build my home, stage 1 (shared/src/helpers.ts, server/src/homes/helpers.ts). */
  helpers: {
    /** Helpers (invited or accepted) one home may have. */
    maxPerHome: 4,
    /** An invitation nobody answers runs out after this long. */
    inviteTtlMs: 24 * 3_600_000,
  },

  /** Cycle 08w (Brief WS): seasons and weather (shared/src/weather.ts). Visual only; never touches movement. */
  weather: {
    /** Real minutes per weather slot (env WEATHER_SLOT_MINUTES). */
    slotMinutes: 30,
    /** Slots per front (the kind holds for a whole front: 90 min by default). */
    slotsPerFront: 3,
    /** Clients fade between two states over this long (from the server's `since`). */
    rampMs: 90_000,
    /** The server re-evaluates this often (per process, not per room). */
    evalMs: 10_000,
    /**
     * Cycle 09 (Brief RA): rain is built. Drawn kinds `rain` stay rain (showers: some slots of a rain front
     * dry, see showerDryChance); the operator's off switch RAIN_ENABLED=0 turns them into `overcast` again.
     */
    rainEnabled: true,
    /** Chance of each kind per front, by season (each row sums to 1). */
    seasons: {
      winter: { clear: 0.36, overcast: 0.24, snow: 0.4, rain: 0 },
      spring: { clear: 0.45, overcast: 0.25, snow: 0, rain: 0.3 },
      summer: { clear: 0.8, overcast: 0.12, snow: 0, rain: 0.08 },
      autumn: { clear: 0.45, overcast: 0.35, snow: 0, rain: 0.2 },
    },
    /** Intensity range per kind (drawn per slot, skewed towards the low end: min + (max − min) × u²). */
    intensity: {
      clear: { min: 0, max: 0 },
      overcast: { min: 0.3, max: 0.8 },
      snow: { min: 0.25, max: 1 },
      rain: { min: 0.25, max: 1 },
    },
    /** Snow lying on the ground (visual only). */
    cover: {
      lookbackHours: 48,
      /** Cover gained per hour of snow at intensity 1 (≈ 2 h of moderate snow covers the ground). */
      buildPerHour: 0.5,
      /** Cover lost per hour without snow: slow in winter (≈ 16 h from full), fast in other seasons. */
      meltPerHourWinter: 0.06,
      meltPerHourOther: 0.6,
      /** The server re-sends when the cover moved by at least this much. */
      quantum: 0.02,
    },
    /** A snowman may be placed from this cover… */
    snowmanMinCover: 0.25,
    /** …and every snowman melts when the cover falls below this (hysteresis against place-then-melt). */
    meltBelowCover: 0.08,
    /** Snowmen one profile may have at once / in one world (they also count towards the piece caps). */
    snowmenPerProfile: 3,
    snowmenPerWorld: 60,
    /** Brief RA: inside a rain front each slot is dry (sent as `overcast`) with this chance: showers. */
    showerDryChance: 0.35,
    /** Brief RA: wet ground (visual only): + wetPerHour × intensity while it rains, − dryPerHour otherwise; sent on this grid. */
    wetness: { wetPerHour: 2, dryPerHour: 0.67, quantum: 0.05 },
  },
  /**
   * Brief GA: gatherings ("I'll come"). Times are real UTC ms (never the world clock). Env overrides:
   * GATHERING_LEAD_MINUTES, GATHERING_DURATION_MINUTES, GATHERING_MIN_PROFILE_AGE_MINUTES.
   */
  gatherings: {
    titleMax: 48,
    /** A gathering starts at least this long after it is posted… */
    leadMinutes: 15,
    /** …and at most this far ahead. */
    horizonDays: 7,
    durationMinutes: 60,
    /** Start times are whole multiples of this (UTC). */
    stepMinutes: 5,
    /** Upcoming-or-live gatherings one profile may have posted. */
    maxUpcomingPerProfile: 1,
    /** Upcoming-or-live gatherings in one world. */
    maxUpcomingWorld: 30,
    /** "I'll come" answers one gathering may hold. */
    maxGoing: 200,
    /** Upcoming-or-live gatherings one profile may have said "I'll come" to. */
    maxGoingPerProfile: 10,
    /** Distinct real profiles present for "N people gathered" to be recorded (fewer: nothing is said). */
    minAttendance: 2,
    /** Owner Q3: an island profile at least this old may post (guests included). */
    minProfileAgeMinutes: 30,
    /** During the hour, who is at the place is looked at this often (process-wide). */
    attendanceTickMs: 5000,
    /** The list is re-read from storage this often (admin / moderator removals reach everyone). */
    refreshMs: 30000,
  },
  /**
   * Brief SF: snowball fights (both players opt in). Server-validated throws between opted-in players while
   * snow lies; nothing is stored but the Gazette line (`fight`). SNOWPLAY_ENABLED=0 turns it off.
   */
  snowplay: {
    /** Longest throw (m, server positions). */
    range: 12,
    /** At least this long between two throws of one profile. */
    minIntervalMs: 1500,
    /** At most this many throws at one target profile per rolling minute (per thrower). */
    perTargetPerMinute: 6,
    /** Flight time = flightBaseMs + flightPerMetreMs × distance. */
    flightBaseMs: 450,
    flightPerMetreMs: 35,
    /** Most session ids one S2C.snowPlayers carries. */
    rosterMax: 64,
    /** The Gazette's "A snowball fight broke out" rule (per `locationAt` location). */
    fight: { windowMs: 600000, minThrowers: 3, minPairs: 3, perLocationCooldownMs: 3600000 },
  },
  /**
   * Brief YT: the wild snow yeti (shared/src/yeti.ts, server/src/yeti). One process-wide creature, never a
   * player. YETI_ENABLED=0 turns it off; YETI_FORCE=on|off forces its presence.
   */
  yeti: {
    /** Walking speed (m/s). */
    speed: 1.3,
    /** Its footprint for the walkability tests (m); it has no collider. */
    radius: 0.8,
    /** The server steps it at most this often, process-wide. */
    stepMs: 500,
    /** Legs are checked every this many metres. */
    sampleStepM: 1,
    /** No built piece within this of any sample of a leg it starts (m). */
    pieceMargin: 3,
    /** How long it rests at a `rest` waypoint (ms, random in range). */
    restMs: [30000, 90000],
    /** Noticing a player: range (m), how long it looks, the gap between two notices, per player. */
    noticeRange: 7,
    noticeMs: 3000,
    noticeGapMs: 20000,
    noticePerPlayerMs: 60000,
    /** Waving: server range (m), how long it waves back, the gap between two answers, per profile. */
    waveRange: 12,
    waveMs: 2500,
    waveGapMs: 4000,
    wavePerProfileMs: 20000,
    /** An answered wave this close may leave the once-only keepsake (m). */
    keepsakeRange: 6,
    /** A snowball hit startles it this long; its flurry back reaches this far, at most once per gap. */
    startledMs: 1500,
    flurryGapMs: 15000,
    flurryRange: 10,
    /** No clear edge from its node this long → it sinks and rises at a den. */
    strandedMs: 600000,
    /** Sinking into / rising out of the snow takes this long. */
    sinkMs: 1500,
    /** Its creature label shows within this distance (m). */
    labelRange: 18,
  },
} as const;

export type Config = typeof CONFIG;
export type RateLimitAction = keyof typeof CONFIG.rateLimits;

/** Default listening port; override with PORT env. */
export const DEFAULT_PORT = 2567;
