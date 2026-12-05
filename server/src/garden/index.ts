/**
 * Brief SD: the Seed House garden, stage 1 (shared plots in front of House 4; no interior).
 *
 *  - Stations: `station_garden_box` and `garden_plot_1` … `garden_plot_6` (shared/src/activities.ts,
 *    outdoor stations, R7). Interacting with one opens its panel through the activities' default case; the
 *    three requests below are this module's own messages, registered on each Colyseus room from
 *    onPlayerJoin (the GA pattern), so WorldRoom and the activities service are not edited.
 *  - Requests (C2S.gardenTake / gardenPlant / gardenWater): a joined player with a profile (anything else is
 *    ignored), a plain-object payload (`reqId` finite else 0, `plotId` one of the six), the per-PROFILE
 *    `garden` bucket (a refusal calls moderation.noteRateLimited), GARDEN_ENABLED, not banned nor
 *    build-banned, the SERVER position within the station's radius + CONFIG.interaction.serverSlack, on the
 *    ground and in the same space (outdoors). Every refusal is answered with a typed S2C.gardenResult; every
 *    request is followed by this player's own S2C.garden. All mutations run in one queue.
 *  - Garden day = floor(serverNow / GARDEN_DAY_MS), the same for everyone. One packet per profile per garden
 *    day (`world_sets` `garden:packet:<day>`); the packet held (taken, not planted) in `world_kv` `garden:held`
 *    (entries older than yesterday dropped on each write, at most `heldPacketsMax`). Its kind follows the
 *    weather service's resolved phase (admin / env forces drive it), seeded by profile and day.
 *  - One live plant per profile; one plant per plot. Each plot in `world_kv` `garden:plot:<plotId>` (null =
 *    empty). One watering per profile per plant per garden day. Growth (pure `growPlot`, evaluated lazily on
 *    every read / write, on the day turn and on a 60 s unref'd timer): each garden day that had a watering
 *    advances one stage (seed → sprout → bud) when it ends; a bud flowers only when at least `minWaterers`
 *    distinct qualifying waterers (profiles older than GARDEN_MIN_PROFILE_AGE_MINUTES, the planter included)
 *    have watered it; `witherDays` whole days without water empty the plot; a flower goes to seed (the plot
 *    empties) `flowerDays` days after it opened.
 *  - Privacy (R14): no planter or waterer id, no count of waterers and no time of watering ever leaves this
 *    module in a frame. `mine` / `wateredByMe` only in the copy for that player. The first flower of each
 *    kind in each (season, year) appends one `garden_bloom` World Memory event with NO actors (`data: { kind,
 *    waterers: <count>, season }`, significance 1); the seen keys in `world_kv` `garden:first_blooms`.
 *  - Live pieces in the way (R7): at load, a plot whose station lies within 1.0 m of a live piece's footprint
 *    is taken out of service (logged once, never sent); a covered seed box disables the whole garden.
 *  - Real players only: nothing here plants, waters or blooms on its own.
 */
import { randomUUID } from 'node:crypto';
import { matchMaker } from '@colyseus/core';
import {
  C2S,
  CONFIG,
  S2C,
  STATIONS,
  footprintOf,
  getInteractable,
  hashString,
  phaseSeason,
  sameSpace,
  type GardenError,
  type GardenFlowerKind,
  type GardenPayload,
  type GardenPlotView,
  type GardenResultPayload,
  type GardenStage,
  type RateLimitRule,
  type Season,
  type SeasonPhase,
  type Vec2,
} from '@elsewhere/shared';
import { createPieceRepository } from '../building/repository.js';
import type { GardenEnv } from '../env.js';
import type { MemoryService } from '../memory/index.js';
import type { ModerationService } from '../moderation/index.js';
import { RateLimiter } from '../moderation/rateLimit.js';
import type { PersistenceService } from '../persistence/index.js';
import type { RoomContext, RoomHooks } from '../rooms/RoomContext.js';
import type { WeatherService } from '../weather/index.js';

export const GARDEN_BOX_ID = 'station_garden_box';
/** The plot ids (= their station ids), in order. */
export const GARDEN_PLOT_IDS: readonly string[] = STATIONS.filter((s) => s.kind === 'garden_plot').map((s) => s.id);
const PLOT_SET: ReadonlySet<string> = new Set(GARDEN_PLOT_IDS);
/** A plot or the box this close (m) to a live piece's footprint is out of service. */
export const PIECE_CLEARANCE = 1.0;
/** Pushes to everyone are coalesced to at most one per this many ms. */
const PUSH_MIN_MS = 1000;
/** Growth is re-evaluated at least this often (unref'd timer). */
const GROW_TICK_MS = 60_000;
/** The day turn is looked for from the room tick at most this often. */
const DAY_CHECK_MS = 1000;
/** Waterings remembered per plant per day (each one is a different profile). */
const WATERED_TODAY_MAX = 1000;

/** What a packet of each season's phase may hold. */
export const PACKETS_BY_PHASE: Readonly<Record<SeasonPhase, readonly GardenFlowerKind[]>> = {
  deep_winter: ['snowdrop', 'crocus'],
  late_winter: ['snowdrop', 'crocus'],
  early_spring: ['daffodil', 'crocus'],
  spring: ['tulip', 'daffodil'],
  summer: ['sunflower'],
  autumn: ['aster'],
};
const SEASON_MIDDLE_PHASE: Readonly<Record<Season, SeasonPhase>> = { winter: 'deep_winter', spring: 'spring', summer: 'summer', autumn: 'autumn' };
const FLOWER_KINDS: ReadonlySet<string> = new Set<GardenFlowerKind>(['snowdrop', 'crocus', 'daffodil', 'tulip', 'sunflower', 'aster']);
const STAGES: readonly GardenStage[] = ['seed', 'sprout', 'bud', 'flower'];

/** The packet a profile draws on a garden day in a phase (pure; seeded by profile and day). */
export function packetKind(phase: SeasonPhase, profileId: string, day: number): GardenFlowerKind {
  const kinds = PACKETS_BY_PHASE[phase] ?? PACKETS_BY_PHASE.summer;
  // The high bits (FNV-1a's low bit is only the parity of the characters).
  return kinds[(hashString(`${profileId}:${day}`) >>> 16) % kinds.length]!;
}

/** Refusal texts (the panel shows `text`). */
export const GARDEN_TEXT: Readonly<Record<GardenError, string>> = {
  rate_limited: 'Slow down a little — the garden will still be here.',
  too_far: 'Walk up to it first.',
  paused: 'The Seed House garden is resting for now.',
  banned: 'You can’t tend the garden right now.',
  bad_request: 'That does not work here.',
  not_found: 'That plot is not in use.',
  already_taken: 'You’ve had today’s packet. Come back tomorrow for another.',
  no_packet: 'Take a packet from the seed box first.',
  already_planted: 'You already have a plant growing. Let it flower first.',
  plot_taken: 'Something is already growing here. Pick a free plot.',
  plot_empty: 'Nothing is planted here yet.',
  already_watered: 'You’ve watered this one today. Come back tomorrow.',
};

/** One plot as stored (`world_kv` `garden:plot:<plotId>`). Never sent as is. */
export interface PlotRecord {
  plantId: string;
  kind: GardenFlowerKind;
  stage: GardenStage;
  planterId: string;
  plantedDay: number;
  /** The last garden day it was watered (null: never). */
  lastWaterDay: number | null;
  /** Garden days on which it was watered (each counted once). */
  waterDays: number;
  /** Watered days already turned into growth (each at the end of its day). */
  grownDays: number;
  /** Distinct qualifying waterers (≤ maxWaterersKept). */
  waterers: string[];
  /** Who watered it on `day` (one watering per profile per day). */
  wateredToday: { day: number; ids: string[] };
  /** The first garden day it showed as a flower (null: not yet). */
  flowerDay: number | null;
}

export interface GrowRules {
  witherDays: number;
  flowerDays: number;
  minWaterers: number;
}

/**
 * Pure growth step: the plot as it stands on garden day `today`. Returns the new record (null = empty),
 * whether anything changed, and `bloomed` when it opened in this step.
 */
export function growPlot(rec: PlotRecord | null, today: number, rules: GrowRules): { rec: PlotRecord | null; changed: boolean; bloomed: boolean } {
  if (!rec) return { rec: null, changed: false, bloomed: false };
  const r: PlotRecord = { ...rec, waterers: [...rec.waterers], wateredToday: { day: rec.wateredToday.day, ids: [...rec.wateredToday.ids] } };
  let bloomed = false;
  // Watered days that have ended (today's watering only counts once the day is over).
  const endedWaterDays = r.waterDays - (r.lastWaterDay !== null && r.lastWaterDay >= today ? 1 : 0);
  while (r.grownDays < endedWaterDays && r.stage !== 'flower') {
    r.grownDays++;
    if (r.stage === 'seed') r.stage = 'sprout';
    else if (r.stage === 'sprout') r.stage = 'bud';
    else if (r.stage === 'bud' && r.waterers.length >= rules.minWaterers) {
      r.stage = 'flower';
      // It opened when the day it was last watered ended.
      r.flowerDay = r.lastWaterDay !== null && r.lastWaterDay < today ? r.lastWaterDay + 1 : today;
      bloomed = true;
    }
  }
  if (r.stage !== 'flower') r.grownDays = Math.max(r.grownDays, endedWaterDays);
  if (r.stage === 'flower') {
    if (r.flowerDay !== null && today >= r.flowerDay + rules.flowerDays) return { rec: null, changed: true, bloomed };
  } else {
    const since = r.lastWaterDay ?? r.plantedDay;
    if (today - since - 1 >= rules.witherDays) return { rec: null, changed: true, bloomed };
  }
  const changed = JSON.stringify(r) !== JSON.stringify(rec);
  return { rec: r, changed, bloomed };
}

/** A valid stored plot (anything else reads as empty). */
function parsePlot(v: unknown): PlotRecord | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const ids = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : []);
  if (typeof o.plantId !== 'string' || typeof o.planterId !== 'string' || !FLOWER_KINDS.has(String(o.kind)) || !STAGES.includes(o.stage as GardenStage)) return null;
  const plantedDay = num(o.plantedDay);
  if (plantedDay === null) return null;
  const wt = (o.wateredToday ?? {}) as Record<string, unknown>;
  return {
    plantId: o.plantId,
    kind: o.kind as GardenFlowerKind,
    stage: o.stage as GardenStage,
    planterId: o.planterId,
    plantedDay,
    lastWaterDay: num(o.lastWaterDay),
    waterDays: num(o.waterDays) ?? 0,
    grownDays: num(o.grownDays) ?? 0,
    waterers: ids(o.waterers),
    wateredToday: { day: num(wt.day) ?? -1, ids: ids(wt.ids) },
    flowerDay: num(o.flowerDay),
  };
}

/** The part of the weather service the garden reads (its resolved phase). */
export type GardenWeather = Pick<WeatherService, 'current'>;

export interface GardenDeps {
  persistence: PersistenceService;
  moderation: ModerationService;
  memory: MemoryService;
  weather: GardenWeather;
  /** ENV.garden (defaults: enabled, one real day, 30 minutes). */
  options?: Partial<GardenEnv>;
  now?: () => number;
  /** The world the kv rows and pieces belong to (default 'default'). */
  worldId?: string;
  /** The per-profile bucket (default CONFIG.rateLimits.garden; tests). */
  rate?: RateLimitRule;
  /** Start the 60 s growth timer (default true; tests pass false). */
  timers?: boolean;
  /** Decisions (refusal codes as decided), for tests and the server log. Never carries other players' ids. */
  log?: (e: { action: 'take' | 'plant' | 'water'; profileId: string; ok: boolean; error?: GardenError; plotId?: string }) => void;
}

export interface GardenService extends RoomHooks {
  load(): Promise<void>;
  /** One garden request from a session (the room route calls this). */
  handle(ctx: RoomContext, sessionId: string, type: 'garden_take' | 'garden_plant' | 'garden_water', raw: unknown): Promise<void>;
  /** What one viewer is sent (S2C.garden). */
  payloadFor(viewerProfileId: string | undefined): GardenPayload;
  /** The garden day now. */
  day(): number;
  /** Plots in service (ids). */
  inService(): string[];
  /** Re-evaluate growth now (the timer and the day turn call this). */
  grow(): Promise<void>;
  /** Await queued work and send any coalesced push now (tests, shutdown). */
  flush(): Promise<void>;
  /** Stop the timer (shutdown, tests). */
  stop(): void;
  readonly enabled: boolean;
}

const plotKey = (id: string) => `garden:plot:${id}`;
const packetSet = (day: number) => `garden:packet:${day}`;
const HELD_KEY = 'garden:held';
const BLOOMS_KEY = 'garden:first_blooms';

/** Distance from a point to an axis-aligned rectangle (0 inside). */
function rectDistance(p: Vec2, r: { minX: number; maxX: number; minZ: number; maxZ: number }): number {
  const dx = Math.max(r.minX - p.x, 0, p.x - r.maxX);
  const dz = Math.max(r.minZ - p.z, 0, p.z - r.maxZ);
  return Math.hypot(dx, dz);
}

export function createGarden(deps: GardenDeps): GardenService {
  const { persistence, moderation, memory, weather } = deps;
  const now = deps.now ?? Date.now;
  const worldId = deps.worldId ?? 'default';
  const env: GardenEnv = { enabled: true, dayMs: 86_400_000, minProfileAgeMinutes: 30, ...deps.options };
  const cfg = CONFIG.garden;
  const rules: GrowRules = { witherDays: cfg.witherDays, flowerDays: cfg.flowerDays, minWaterers: cfg.minWaterers };
  const ws = persistence.forWorld(worldId);
  const limiter = new RateLimiter({ garden: deps.rate ?? CONFIG.rateLimits.garden }, now);
  const log = deps.log ?? (() => undefined);

  const plots = new Map<string, PlotRecord | null>();
  let service_: string[] = [...GARDEN_PLOT_IDS];
  let enabled = env.enabled;
  let held: Record<string, { kind: GardenFlowerKind; day: number }> = {};
  let blooms: string[] = [];
  let taken: { day: number; ids: Set<string> } = { day: -1, ids: new Set() };
  const rooms = new Set<RoomContext>();
  const routed = new WeakSet<RoomContext>();
  let loaded: Promise<void> | null = null;
  let lastPush = 0;
  let pushTimer: ReturnType<typeof setTimeout> | null = null;
  let growTimer: ReturnType<typeof setInterval> | null = null;
  let lastDayCheck = 0;
  let knownDay = -1;

  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = chain.then(fn, fn);
    chain = p.catch(() => undefined);
    return p;
  };

  const today = () => Math.floor(now() / env.dayMs);
  const profileOf = (ctx: RoomContext, sid: string): string | undefined => ctx.getProfile(sid)?.id ?? ctx.getPlayer(sid)?.profileId;

  function phaseNow(): SeasonPhase {
    const w = weather.current();
    return w.phase ?? SEASON_MIDDLE_PHASE[w.season] ?? 'summer';
  }
  /** The (season, year) a bloom belongs to: a winter's January and February belong to the December before. */
  function seasonKey(kind: GardenFlowerKind): { key: string; season: Season } {
    const phase = phaseNow();
    const season = phaseSeason(phase);
    const d = new Date(now());
    const year = season === 'winter' && d.getUTCMonth() < 6 ? d.getUTCFullYear() - 1 : d.getUTCFullYear();
    return { key: `${kind}:${season}:${year}`, season };
  }

  function heldFor(pid: string): GardenFlowerKind | null {
    const h = held[pid];
    return h && h.day >= today() - 1 ? h.kind : null;
  }
  async function saveHeld(): Promise<void> {
    const keep = today() - 1;
    const entries = Object.entries(held).filter(([, h]) => h.day >= keep);
    entries.sort((a, b) => b[1].day - a[1].day);
    held = Object.fromEntries(entries.slice(0, cfg.heldPacketsMax));
    await ws.setKv(HELD_KEY, held);
  }
  async function takenToday(): Promise<Set<string>> {
    const d = today();
    if (taken.day !== d) taken = { day: d, ids: new Set(await ws.setMembers(packetSet(d), 100_000)) };
    return taken.ids;
  }

  function viewOf(id: string, viewer: string | undefined): GardenPlotView {
    const r = plots.get(id) ?? null;
    if (!r) return { id, stage: null, kind: null };
    const v: GardenPlotView = { id, stage: r.stage, kind: r.kind };
    if (viewer && r.planterId === viewer) v.mine = true;
    if (viewer && r.wateredToday.day === today() && r.wateredToday.ids.includes(viewer)) v.wateredByMe = true;
    return v;
  }
  function payloadFor(viewer: string | undefined): GardenPayload {
    const d = today();
    const canTake = enabled && !!viewer && (taken.day === d ? !taken.ids.has(viewer) : true);
    return { enabled, plots: service_.map((id) => viewOf(id, viewer)), packet: viewer ? heldFor(viewer) : null, canTake };
  }
  function sendTo(ctx: RoomContext, sid: string): void {
    try {
      ctx.send(sid, S2C.garden, payloadFor(profileOf(ctx, sid)));
    } catch (err) {
      console.error('[garden] send failed', err);
    }
  }
  function pushAllNow(): void {
    lastPush = now();
    if (pushTimer) {
      clearTimeout(pushTimer);
      pushTimer = null;
    }
    for (const ctx of rooms) for (const sid of ctx.sessionIds()) sendTo(ctx, sid);
  }
  /** Everyone gets their own copy, at most once a second (coalesced). */
  function schedulePush(): void {
    const wait = PUSH_MIN_MS - (now() - lastPush);
    if (wait <= 0) return pushAllNow();
    if (pushTimer) return;
    pushTimer = setTimeout(pushAllNow, wait);
    pushTimer.unref?.();
  }

  async function savePlot(id: string): Promise<void> {
    await ws.setKv(plotKey(id), plots.get(id) ?? null);
  }

  async function recordBloom(r: PlotRecord, plotId: string): Promise<void> {
    const { key, season } = seasonKey(r.kind);
    if (blooms.includes(key)) return;
    blooms = [...blooms, key];
    await ws.setKv(BLOOMS_KEY, blooms);
    await memory.record({ kind: 'garden_bloom', actors: [], locationId: 'residential', objectId: plotId, data: { kind: r.kind, waterers: r.waterers.length, season }, significance: 1 });
  }

  /** Evaluate every plot for today; persist and announce what changed. */
  async function growNow(): Promise<boolean> {
    const d = today();
    let changed = false;
    for (const id of GARDEN_PLOT_IDS) {
      const res = growPlot(plots.get(id) ?? null, d, rules);
      if (!res.changed) continue;
      const before = plots.get(id) ?? null;
      if (before && !res.rec) console.log(`[garden] ${id} ${before.stage === 'flower' ? 'went to seed' : 'withered'} (day ${d}; planted ${before.plantedDay}, last watered ${before.lastWaterDay ?? 'never'}, ${before.stage})`);
      plots.set(id, res.rec);
      await savePlot(id);
      if (res.bloomed && before) await recordBloom(res.rec ?? before, id);
      changed = true;
    }
    if (knownDay !== d) {
      knownDay = d;
      await takenToday();
      changed = true; // canTake and wateredByMe turn over with the day
    }
    return changed;
  }

  async function doLoad(): Promise<void> {
    for (const id of GARDEN_PLOT_IDS) plots.set(id, parsePlot(await ws.getKv<unknown>(plotKey(id))));
    const h = await ws.getKv<Record<string, { kind?: unknown; day?: unknown }>>(HELD_KEY);
    held = {};
    if (h && typeof h === 'object' && !Array.isArray(h)) {
      for (const [pid, v] of Object.entries(h)) if (v && FLOWER_KINDS.has(String(v.kind)) && typeof v.day === 'number') held[pid] = { kind: v.kind as GardenFlowerKind, day: v.day };
    }
    const b = await ws.getKv<unknown>(BLOOMS_KEY);
    blooms = Array.isArray(b) ? b.filter((x): x is string => typeof x === 'string') : [];
    // Live pieces in the way (R7): out of service, never moved or removed.
    try {
      const pieces = await createPieceRepository(persistence, worldId).loadAll();
      const covered = (id: string): boolean => {
        const it = getInteractable(id);
        return !!it && pieces.some((p) => rectDistance(it.position, footprintOf(p)) < PIECE_CLEARANCE);
      };
      if (covered(GARDEN_BOX_ID)) {
        enabled = false;
        console.warn('[garden] a built piece covers the Seed House box: the garden is off');
      }
      service_ = GARDEN_PLOT_IDS.filter((id) => {
        if (!covered(id)) return true;
        console.warn(`[garden] ${id} is out of service (a built piece lies within ${PIECE_CLEARANCE} m)`);
        return false;
      });
    } catch (err) {
      console.error('[garden] piece check failed', err);
    }
    await growNow();
  }

  // --- requests ---------------------------------------------------------------------------------------------
  type Action = GardenResultPayload['action'];
  function answer(ctx: RoomContext, sid: string, reqId: number, action: Action, pid: string, error?: GardenError, okText?: string, plotId?: string): void {
    log({ action, profileId: pid, ok: !error, ...(error ? { error } : {}), ...(plotId ? { plotId } : {}) });
    const r: GardenResultPayload = error ? { reqId, action, ok: false, error, text: GARDEN_TEXT[error] } : { reqId, action, ok: true, ...(okText ? { text: okText } : {}) };
    ctx.send(sid, S2C.gardenResult, r);
    sendTo(ctx, sid);
  }

  /** Server position, ground level, same space, within the station's radius + slack. */
  function near(ctx: RoomContext, sid: string, stationId: string): boolean {
    const p = ctx.getPlayer(sid);
    const it = getInteractable(stationId);
    if (!p || !it) return false;
    if ((p.level ?? 0) !== 0) return false;
    const d = Math.hypot(p.x - it.position.x, p.z - it.position.z);
    return d <= (it.radius ?? CONFIG.interaction.radius) + CONFIG.interaction.serverSlack && sameSpace({ x: p.x, z: p.z }, it.position);
  }

  async function sanctioned(pid: string): Promise<boolean> {
    const s = await persistence.sanctions.active(now(), pid);
    return s.some((x) => x.kind === 'ban' || x.kind === 'build_ban');
  }

  async function take(ctx: RoomContext, sid: string, pid: string, reqId: number): Promise<void> {
    if (!near(ctx, sid, GARDEN_BOX_ID)) return answer(ctx, sid, reqId, 'take', pid, 'too_far');
    await growNow();
    const d = today();
    const ids = await takenToday();
    if (ids.has(pid) || !(await ws.addToSet(packetSet(d), pid))) {
      ids.add(pid);
      return answer(ctx, sid, reqId, 'take', pid, 'already_taken');
    }
    ids.add(pid);
    const kind = packetKind(phaseNow(), pid, d);
    held[pid] = { kind, day: d };
    await saveHeld();
    answer(ctx, sid, reqId, 'take', pid, undefined, `You took a packet of ${kind} ${kind === 'snowdrop' || kind === 'crocus' || kind === 'daffodil' || kind === 'tulip' ? 'bulbs' : 'seeds'}.`);
  }

  async function plant(ctx: RoomContext, sid: string, pid: string, reqId: number, plotId: string): Promise<void> {
    if (!service_.includes(plotId)) return answer(ctx, sid, reqId, 'plant', pid, 'not_found', undefined, plotId);
    if (!near(ctx, sid, plotId)) return answer(ctx, sid, reqId, 'plant', pid, 'too_far', undefined, plotId);
    if (await growNow()) schedulePush();
    const kind = heldFor(pid);
    if (!kind) return answer(ctx, sid, reqId, 'plant', pid, 'no_packet', undefined, plotId);
    if (GARDEN_PLOT_IDS.some((id) => plots.get(id)?.planterId === pid)) return answer(ctx, sid, reqId, 'plant', pid, 'already_planted', undefined, plotId);
    if (plots.get(plotId)) return answer(ctx, sid, reqId, 'plant', pid, 'plot_taken', undefined, plotId);
    const d = today();
    plots.set(plotId, { plantId: `plant_${randomUUID()}`, kind, stage: 'seed', planterId: pid, plantedDay: d, lastWaterDay: null, waterDays: 0, grownDays: 0, waterers: [], wateredToday: { day: d, ids: [] }, flowerDay: null });
    await savePlot(plotId);
    delete held[pid];
    await saveHeld();
    answer(ctx, sid, reqId, 'plant', pid, undefined, `Planted. Water it each day — it needs two different people to flower.`, plotId);
    schedulePush();
  }

  async function water(ctx: RoomContext, sid: string, pid: string, reqId: number, plotId: string): Promise<void> {
    if (!service_.includes(plotId)) return answer(ctx, sid, reqId, 'water', pid, 'not_found', undefined, plotId);
    if (!near(ctx, sid, plotId)) return answer(ctx, sid, reqId, 'water', pid, 'too_far', undefined, plotId);
    if (await growNow()) schedulePush();
    const r = plots.get(plotId);
    if (!r) return answer(ctx, sid, reqId, 'water', pid, 'plot_empty', undefined, plotId);
    const d = today();
    if (r.wateredToday.day !== d) r.wateredToday = { day: d, ids: [] };
    if (r.wateredToday.ids.includes(pid) || r.wateredToday.ids.length >= WATERED_TODAY_MAX) return answer(ctx, sid, reqId, 'water', pid, 'already_watered', undefined, plotId);
    r.wateredToday.ids.push(pid);
    if (r.lastWaterDay !== d) {
      r.lastWaterDay = d;
      r.waterDays++;
    }
    // Only profiles older than the age rule count towards a bloom (fresh ones still water).
    const profile = ctx.getProfile(sid);
    const old = !!profile && now() - profile.createdAt > env.minProfileAgeMinutes * 60_000;
    if (old && !r.waterers.includes(pid) && r.waterers.length < cfg.maxWaterersKept) r.waterers.push(pid);
    await savePlot(plotId);
    answer(ctx, sid, reqId, 'water', pid, undefined, r.stage === 'flower' ? 'The flowers drink it up.' : 'Watered. Thank you.', plotId);
    schedulePush();
  }

  const TYPES = new Set([C2S.gardenTake, C2S.gardenPlant, C2S.gardenWater]);
  const ACTION_OF: Record<string, Action> = { [C2S.gardenTake]: 'take', [C2S.gardenPlant]: 'plant', [C2S.gardenWater]: 'water' };

  function route(ctx: RoomContext): void {
    if (routed.has(ctx)) return;
    const room = matchMaker.getLocalRoomById(ctx.roomId);
    if (!room) return;
    routed.add(ctx);
    for (const type of TYPES) {
      room.onMessage(type, (client: { sessionId: string }, raw: unknown) => {
        service.handle(ctx, client.sessionId, type, raw).catch((err: unknown) => {
          console.error('[garden] handler failed', err);
          ctx.error(client.sessionId, 'internal', 'Something went wrong', type);
        });
      });
    }
  }

  const service: GardenService = {
    get enabled() {
      return enabled;
    },
    load() {
      loaded ??= serial(doLoad);
      return loaded;
    },
    async handle(ctx, sid, type, raw) {
      // Before join or after leave: ignored.
      const pid = profileOf(ctx, sid);
      if (!ctx.getPlayer(sid) || !pid || !TYPES.has(type)) return;
      const action = ACTION_OF[type]!;
      const m = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
      const reqId = m && typeof m.reqId === 'number' && Number.isFinite(m.reqId) ? m.reqId : 0;
      // Every request draws from the profile's bucket, junk included.
      const wait = limiter.take(pid, 'garden');
      if (wait > 0) {
        moderation.noteRateLimited(ctx, sid, type);
        return answer(ctx, sid, reqId, action, pid, 'rate_limited');
      }
      if (!m) return answer(ctx, sid, 0, action, pid, 'bad_request');
      const plotId = typeof m.plotId === 'string' ? m.plotId : '';
      if (action !== 'take' && !PLOT_SET.has(plotId)) return answer(ctx, sid, reqId, action, pid, 'bad_request');
      await service.load();
      return serial(async () => {
        if (!ctx.getPlayer(sid)) return; // left while queued
        if (!enabled) return answer(ctx, sid, reqId, action, pid, 'paused');
        if (await sanctioned(pid)) return answer(ctx, sid, reqId, action, pid, 'banned');
        if (action === 'take') return take(ctx, sid, pid, reqId);
        if (action === 'plant') return plant(ctx, sid, pid, reqId, plotId);
        return water(ctx, sid, pid, reqId, plotId);
      });
    },
    payloadFor,
    day: today,
    inService: () => [...service_],
    async grow() {
      await service.load();
      const changed = await serial(growNow);
      if (changed) schedulePush();
    },
    async flush() {
      await serial(async () => undefined);
      if (pushTimer) pushAllNow();
    },
    stop() {
      if (growTimer) clearInterval(growTimer);
      growTimer = null;
      if (pushTimer) clearTimeout(pushTimer);
      pushTimer = null;
    },

    async onRoomCreate(ctx) {
      rooms.add(ctx);
      await service.load();
      if (deps.timers !== false && !growTimer) {
        growTimer = setInterval(() => void service.grow().catch((err) => console.error('[garden] grow failed', err)), GROW_TICK_MS);
        growTimer.unref?.();
      }
    },
    onRoomDispose(ctx) {
      rooms.delete(ctx);
    },
    async onPlayerJoin(ctx, sid) {
      route(ctx);
      await service.load();
      await serial(async () => {
        if (await growNow()) schedulePush();
      });
      sendTo(ctx, sid);
    },
    tick() {
      const t = now();
      if (t - lastDayCheck < DAY_CHECK_MS) return;
      lastDayCheck = t;
      if (today() !== knownDay && loaded) void service.grow().catch((err) => console.error('[garden] day turn failed', err));
    },
  };
  return service;
}
