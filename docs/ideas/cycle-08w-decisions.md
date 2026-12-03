# Cycle 08w — Vetting decisions: winter weather, winter lights, buildable lights, snowmen

Date: 2026-12-01. Ad hoc cycle at the owner's request (verbatim request in the orchestrator's brief):
winter lights on the Town Square from 1 December to 6 January; a weather system with seasons, of which
only winter (snowfall and a light snow build-up) is built now; lights you can build; a snowman you can
build when there is snow. **Rain is not built this cycle**, but the model has a place for it.

Base: `0deacf8` ("Phone GPU: graphics tiers, automatic step-down and GPU diagnostics"). Read-only pass
while QA runs in the checkout; nothing was built, tested or launched. Checked:
- `README.md` (Environment variables, Rendering cost, Future features, Not verified), `docs/ARCHITECTURE.md`
  headings, `docs/ideas/cycle-07-decisions.md` (format), `cycle-08-proposals.md` (WL, and "Rain, stage 1
  waits for PR's readings"), `cycle-03-proposals.md` (Rain stage 1 shape), `backlog.md` (rain/snow parked);
- `shared/src/{clock,config,protocol,index,building}.ts`, `shared/src/building/{catalog,validate,geometry}.ts`,
  `shared/src/world/{locations,interactables,decor,structures}.ts` (Town Square at (0, 2), r 13; five
  streetlights at r 12, angles −170, −100, −10, 95, 135°; fountain basin r 3.0 at the centre; no tree
  in the square);
- `shared/test/{ladderRule,menu,buildingApi,helpers,meadowDecor}.test.ts` (kind-order pins, barrel rule);
- `server/src/{services,env}.ts`, `server/src/rooms/{WorldRoom,RoomContext,schema}.ts`,
  `server/src/building/index.ts` (`place` l.880-948, `adminRemove` l.1226, tick/regrow check),
  `server/src/http/admin.ts`;
- `client/src/world/{World,env,Lamps,Terrain,materials}.tsx/ts` (the existing **weather seam**:
  `WeatherKind`, `setWeather`, `applyWeather`, `env.season`, dev `?weather=`),
  `client/src/game/gfxTier.ts`, `client/src/build/{materials,BuildLayer,sync}.ts(x)`,
  `client/src/net/{connection,menu}.ts`, `client/src/state/{gameStore,settingsStore}.ts`;
- `scripts/{perf-baseline,e2e-all}.mjs`, `scripts/lib/{gfx,server}.mjs` (ports used up to 2702).

Format as in cycles 06-07: sizes are for one builder, **S ≤ 1.5 builder-days, M 2-4**. Each brief has
at most one new browser suite of ≤ 5 checks (desktop + Pixel 7 touch, `launchBrowser`). Builders run
only typecheck, unit tests, their own suite and the perf measurements named in their brief. One
combined QA run uses the QA plan in section 6.

**No migration** (#8 stays free). **No schema change** to the Colyseus `WorldState`. **No change to
`server/src/rooms/WorldRoom.ts`**, to shared world data (`shared/src/world/*`), to collision, heights,
navigation, movement validation, or the recorded movement fixtures (`moves-level0*.json`,
`unseated-moves.json`, `jumps.json`).

---

## 1. Summary of briefs

| Code | Name | Size (builder-days) | Depends on | Area |
|---|---|---|---|---|
| **WS** | Weather and seasons: the server decides, every client hears | M (3) | — (lands first; its interface commit **WS-0** within the first half day) | shared + server + client store + test tooling |
| **SN** | Snow on screen: falling snow and a light build-up | M (2.5) | WS-0 (branch from it); merges after WS | client rendering only |
| **WL** | Winter lights and holiday decorations on the Town Square | S-M (2) | WS-0 (branch from it); merges after WS | client rendering only |
| **BL** | Lights to build, holiday pieces and snowmen | M (3.5) | WS-0 (branch from it); merges after WS (its suite needs WS's admin override) | shared catalog/rules + server building + client build |

Total ≈ 11 builder-days, four builders in parallel after WS-0. Merge order: **WS → SN → WL → BL**
(SN and WL may swap; BL last).

---

## 2. The shared interface (binding; WS ships it as commit WS-0)

WS-0 is a small first commit on WS's branch containing **exactly** the items in this section (types,
constants, config block, protocol additions, the client store with its selectors, and the server
switches' parsing as a pure function). It compiles and its unit tests (2.7) pass. The orchestrator
hands its hash to SN, WL and BL, who branch from it. Nothing in this section may change after WS-0
without an orchestrator ruling; additions are allowed only as new optional fields.

### 2.1 `shared/src/weather.ts` (new; exported from `shared/src/index.ts` by one appended line `export * from './weather.js';`)

Pure, no DOM / Node APIs, imports only `./config.js` and `./math.js` (never `./building*` — no cycles).

```ts
/** One world season, from the server's UTC date (northern-hemisphere meteorological seasons). */
export type Season = 'winter' | 'spring' | 'summer' | 'autumn';
export const SEASONS: readonly Season[] = ['winter', 'spring', 'summer', 'autumn'];

/**
 * What the sky does. `rain` is part of the model but is never produced while
 * CONFIG.weather.rainEnabled is false (it is turned into `overcast`); no client renders it this cycle.
 */
export type WeatherKind = 'clear' | 'overcast' | 'snow' | 'rain';
export const WEATHER_KINDS: readonly WeatherKind[] = ['clear', 'overcast', 'snow', 'rain'];

export interface WeatherSample {
  kind: WeatherKind;
  /** 0..1 strength; 0 for `clear`. */
  intensity: number;
}

/** Everything the deterministic model needs besides the time. */
export interface WeatherParams {
  /** World seed (default: the persisted world id). Same seed + same time = same weather, on every boot. */
  seed: string;
  /** Real ms per weather slot (CONFIG.weather.slotMinutes; env WEATHER_SLOT_MINUTES). */
  slotMs: number;
  /** Slots per front: the kind is fixed for a whole front, the intensity varies per slot. */
  slotsPerFront: number;
  /** CONFIG.weather.rainEnabled (false this cycle). */
  rain: boolean;
  /** Season of a moment (default seasonAt); the server passes a forced season here (SEASON_FORCE). */
  seasonOf?: (ms: number) => Season;
}

/** Season of a UTC moment: Dec–Feb winter, Mar–May spring, Jun–Aug summer, Sep–Nov autumn. */
export function seasonAt(nowMs: number): Season;

/** Winter lights / holiday decorations: 1 December 00:00:00 UTC ≤ t < 7 January 00:00:00 UTC, any year. */
export function festiveAt(nowMs: number): boolean;

/** Index of the slot that contains `nowMs` (floor(nowMs / slotMs)); slot 0 starts at the unix epoch. */
export function weatherSlot(nowMs: number, slotMs: number): number;

/**
 * The weather of the slot containing `nowMs`: the front's kind (drawn with the season's table in
 * CONFIG.weather.seasons from a hash of seed + front index), the slot's intensity (hash of seed + slot
 * index, CONFIG.weather.intensity[kind] range), and the slot's bounds. Pure and deterministic.
 */
export function weatherAt(nowMs: number, p: WeatherParams): WeatherSample & { slotStart: number; slotEnd: number };

/**
 * 0..1 snow lying on the ground at `nowMs`, visual only: replays the slots of the last
 * CONFIG.weather.cover.lookbackHours from 0 (build while it snows: buildPerHour × intensity; melt
 * otherwise: meltPerHourWinter in winter, meltPerHourOther outside it), clamped to 0..1 at every step,
 * the current slot counted up to `nowMs`. Pure, deterministic, < 1 ms.
 */
export function snowCoverAt(nowMs: number, p: WeatherParams): number;

/** What building rules need from the weather (server: authoritative; client: preview and palette only). */
export interface SeasonalGate {
  /** The winter-lights period is on (holiday pieces may be placed). */
  festive: boolean;
  /** snowCover ≥ CONFIG.weather.snowmanMinCover (a snowman may be placed). */
  snowOnGround: boolean;
  /** snowCover < CONFIG.weather.meltBelowCover (snowmen melt). Hysteresis: never true while snowOnGround. */
  snowGone: boolean;
}
export function seasonalGate(snowCover: number, festive: boolean): SeasonalGate;

/** Operator overrides (env and admin), parsed. `null` fields = not forced. */
export interface WeatherOverride {
  weather: WeatherSample | null;
  cover: number | null;
  season: Season | null;
  festive: boolean | null;
}
/**
 * Parse a weather force string: 'clear' | 'overcast' | 'snow' | 'snow:0.8' | 'overcast:0.5'.
 * Intensity clamped to 0..1 (default 1; `clear` always 0). 'rain…' and anything else → null
 * (the caller logs a warning and ignores it) while rain is disabled.
 */
export function parseWeatherForce(raw: string | undefined | null, rainEnabled: boolean): WeatherSample | null;
```

### 2.2 `CONFIG.weather` (appended block in `shared/src/config.ts`, after `helpers`; owned by WS)

```ts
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
    /** Rain is modelled but not built this cycle: drawn kinds `rain` become `overcast`. */
    rainEnabled: false,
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
  },
```

### 2.3 Protocol (appended in `shared/src/protocol.ts`; owned by WS unless stated)

```ts
// In S2C (append after menuTally):
  /** Cycle 08w (Brief WS): the world's season, winter-lights period, weather and snow cover. To each
   *  joining session right after its welcome, and to the room whenever it changes. Clients only render it. */
  weather: 'weather',

// New payload:
export interface WeatherPayload {
  /** The server's season (one world season by the server's UTC date, or SEASON_FORCE). */
  season: Season;
  /** The winter-lights period (1 Dec – 6 Jan UTC, or FESTIVE_FORCE / admin override). */
  festive: boolean;
  /** What is falling now (after the ramp). `rain` is never sent this cycle. */
  kind: WeatherKind;
  /** 0..1 strength of `kind`. */
  intensity: number;
  /** What it was before this change; clients fade from it. Equal to {kind, intensity} on the first send. */
  from: WeatherSample;
  /** Server unix ms when the current state began, and the fade length (CONFIG.weather.rampMs). */
  since: number;
  rampMs: number;
  /** 0..1 snow lying on the ground (visual only; changes slowly). */
  snowCover: number;
  /** Server unix ms of the next slot boundary (information only; the server still decides). */
  nextChangeAt: number;
  /** An operator override (env or admin) is in force. */
  forced: boolean;
  /** WEATHER_PHONE_PARTICLES (default true): phone/safe clients may draw falling snow. */
  particlesOnPhones: boolean;
}

// In S2CPayloads:
  [S2C.weather]: WeatherPayload;

// In API (append after adminLetters):
  /** Cycle 08w: GET the weather state and override; POST {weather?, cover?, season?, festive?} sets a
   *  memory-only override (null clears one field, {} clears none, {"reset":true} clears all). */
  adminWeather: '/api/admin/weather',
```

**BL** owns one more protocol line (a different region): `BuildRemovedPayload.by` becomes
`'owner' | 'admin' | 'melt'` (appended member; comment "Brief BL: a snowman melted").

No C2S message. Nothing in `welcome` changes. No `WorldState` schema field.

### 2.4 Server switches (WS; `server/src/env.ts` block `weather`, `.env.example`, README env table)

| Variable | Default | Meaning |
|---|---|---|
| `WEATHER_ENABLED` | on | `0`/`false`: always `clear`, snow cover 0 (existing snowmen melt within a minute of the first room opening), season and the winter-lights period unchanged. |
| `WEATHER_FORCE` | (unset) | `clear`, `overcast`, `snow`, or with an intensity `snow:0.6`. Holds that weather until unset. `rain` is refused with a warning this cycle. |
| `WEATHER_FORCE_COVER` | (unset) | `0`..`1`: hold the snow cover at this value (screenshots, tests). |
| `SEASON_FORCE` | (unset) | `winter` / `spring` / `summer` / `autumn` instead of the date's season (the weather model uses it too). |
| `FESTIVE_FORCE` | (unset) | `on` / `off` instead of 1 Dec – 6 Jan. |
| `WEATHER_SEED` | the world id | Seed of the deterministic weather (tests: a fixed string). |
| `WEATHER_SLOT_MINUTES` | `30` | Real minutes per weather slot (tests: e.g. `1`). |
| `WEATHER_PHONE_PARTICLES` | on | `0`/`false`: phone and safe clients draw no falling snow (snow cover and lights stay). The operator's lever if a phone struggles. |

Plus the admin override `GET/POST /api/admin/weather` (ADMIN_TOKEN, as every admin route): memory-only,
gone at restart, applies to every room. Env forces beat the date; the admin override beats env.

Client, dev builds only (never sent anywhere): the existing `?weather=clear|haze|fog|snow&weatherIntensity=`,
plus `?snowCover=0..1` and `?festive=0|1` (WS adds both to `client/src/net/weather.ts`). Production
screenshots use the server switches.

### 2.5 Server service API (WS; `server/src/weather/index.ts`)

```ts
export interface WeatherOptions {
  enabled: boolean;
  seed: string;
  slotMs: number;
  particlesOnPhones: boolean;
  /** From env (parsed with parseWeatherForce etc.). */
  override: WeatherOverride;
  now?: () => number;
}
export interface WeatherService extends RoomHooks {
  /** The payload as the server would send it now (cached for CONFIG.weather.evalMs). */
  current(): WeatherPayload;
  /** For building rules (BL): computed from current(). */
  gate(): SeasonalGate;
  /** Admin: replace the runtime override (null fields clear); returns the new payload. */
  setAdminOverride(o: Partial<WeatherOverride> | { reset: true }): WeatherPayload;
  adminState(): { payload: WeatherPayload; env: WeatherOverride; admin: WeatherOverride };
}
export function createWeather(opts: WeatherOptions): WeatherService;
```
Hooks used: `onPlayerJoin` (send `S2C.weather` to that session), `tick` (per room: if the process-wide
cached payload's change key differs from what this room last got, `ctx.broadcast(S2C.weather, …)`).
Change key: season, festive, kind, intensity rounded to 0.01, snowCover rounded to `cover.quantum`,
forced, particlesOnPhones. `since`/`from` change only when kind or intensity change.

### 2.6 Client store API (WS; `client/src/net/weather.ts`, the MN `menu.ts` pattern)

```ts
export interface WeatherStoreState {
  /** The last S2C.weather (null until the first arrives; reset on a fresh join). */
  payload: WeatherPayload | null;
  /** performance.now() when it arrived. */
  receivedAt: number;
  set(p: WeatherPayload | null): void;
}
export const useWeatherStore: UseBoundStore<StoreApi<WeatherStoreState>>;

/** What to draw this frame (non-React; reuses one object; dev overrides applied). */
export interface RenderedWeather {
  known: boolean;          // a payload arrived (false: everything off, as today)
  season: Season;          // 'winter' until known (only used for tinting; nothing seasonal is drawn until known)
  festive: boolean;        // false until known
  kind: WeatherKind;       // the current kind
  intensity: number;       // current kind at full
  /** 0..1 progress of the fade from payload.from (by serverNow() − since over rampMs). */
  mix: number;
  /** 0..1 snow falling now, fade included: snow intensity blended from→to. */
  snowfall: number;
  /** 0..1 overcast-ness now (overcast or snow dims the sky), fade included. */
  overcast: number;
  /** 0..1 snow on the ground (eased towards the payload over ~30 s). */
  snowCover: number;
  particlesOnPhones: boolean;
}
export function weatherNow(): RenderedWeather;
/** Pure core of weatherNow (unit tested): no store, no clock. */
export function renderWeather(p: WeatherPayload | null, serverNowMs: number, out?: RenderedWeather): RenderedWeather;

// React selectors (re-render only when the value changes):
export function useSeason(): Season;
export function useFestive(): boolean;
export function useWeatherKind(): WeatherKind;
/** BL palette: payload.snowCover ≥ CONFIG.weather.snowmanMinCover. */
export function useSnowOnGround(): boolean;
/** BL ghost preview: seasonalGate(payload) or undefined before the first payload (= not enforced). */
export function clientSeasonalGate(): SeasonalGate | undefined;
```
Also `registerDebugSection('weather', () => ({ payload, rendered: renderWeather(payload, serverNow()), received }))`
→ `snapshot().weather`. The store subscribes to `S2C.weather` with `net.on` (all S2C types are
registered automatically from the `S2C` object).

### 2.7 WS-0 contents and its tests

WS-0 = 2.1 (full implementation), 2.2, 2.3 (WS part), `parseWeatherForce`, 2.6 (full), and
`shared/test/weather.test.ts` + `client/test/weatherStore.test.ts` green. The server service, env,
admin route, docs and suite follow on the same branch.

---

## 3. Briefs

Common to every brief:
- **Commits:** local only, on your own branch/worktree; never push. Each message ends with the line
  `Claude-Session: https://claude.ai/code/session_01FyN1vNSEQg5PzZMCp1zjZW`; no Co-Authored-By line,
  no model names.
- **When blocked:** stop and report (what, where, what you tried). Never work around a refused permission,
  never weaken a test or a rule to pass, never touch a file outside your list without an orchestrator
  ruling.
- **Run only:** `npm run typecheck`, `npm test` (or the workspace's), your own suite twice in a row, and the
  perf measurements named in your brief.
- **Never touch (all briefs):** `shared/src/world/*`, `shared/src/collision.ts`, `shared/src/levels.ts`,
  `shared/src/jump.ts`, `shared/src/building/{stairs,walk,support,foundation,roofs}.ts`, every movement
  fixture (`shared/test/fixtures/*`, `server/test/fixtures/*`), `server/src/rooms/*`,
  `server/src/persistence/*` (no migration), `client/src/player/*`, `client/src/game/gfxTier.ts`.
- **Phone rule (all briefs):** nothing new is compiled, uploaded or drawn in the world's first frame on
  tier `phone` or `safe` unless its budget row below says so. No new real-time light, render target or
  shadow caster on any tier (desktop `high` may use the existing lamp point-light pools, never add to
  them). Every new mesh: `castShadow = false`, and `raycast` disabled unless it must be picked.

### Brief WS — Weather and seasons: the server decides, every client hears (M, 3)

**What the player gets.** Nothing visible on its own: the world now has a season, a winter-lights
period and weather that every client in every room sees identically, that a late joiner receives at
once, and that is the same after a server restart. SN, WL and BL draw it.

**Rulings (WS).**
- **Deterministic, not stored.** Weather and snow cover are pure functions of real UTC time and a seed
  (the persisted world id). A restart gives exactly the same weather; no table, no migration, nothing
  to corrupt. Runtime admin overrides are memory-only and say so.
- **Real time, not the 48-minute world day.** A slot is 30 real minutes, a front 90 minutes. Snow
  lasting a real hour or so is what makes "it's snowing!" a shared moment; per-world-day weather would
  flicker every 48 minutes.
- **One world season by the server's UTC date**, northern meteorological seasons. No real-world weather
  (external service). Southern-hemisphere players see the same snow as everyone: one shared world.
- **Snow frequency:** 40 % of winter fronts (≈ 9-10 hours of snow a day), intensities skewed light.
- **Rain is modelled, never produced:** `rainEnabled: false` turns a drawn `rain` into `overcast`. Adding
  rain later = flip the flag + a renderer; no protocol or model change.

**Scope.**
1. WS-0 (section 2.7).
2. `server/src/weather/index.ts`: `createWeather` (2.5). Process-wide cache refreshed every `evalMs`;
   per-room last-sent keys; `onPlayerJoin` sends; `tick` broadcasts on change; logs one line at boot with
   season, festive, kind, cover, overrides.
3. `server/src/env.ts`: a `weather` block reading the switches of 2.4 (parse failures: warn and ignore).
4. `server/src/services.ts`: create the service (seed = `WEATHER_SEED ?? collective.worldId`), add
   `weather: WeatherService` to `ServerServices`, append it to `hooks` **last**. (BL adds one line later.)
5. `server/src/http/admin.ts`: `GET/POST API.adminWeather` (route body validated: strings through
   `parseWeatherForce`, cover clamped, season one of `SEASONS`, festive boolean or null).
6. Test tooling:
   - `scripts/lib/server.mjs`: unless the caller's env sets them or `E2E_WEATHER=on`, every suite's server
     gets `WEATHER_ENABLED=0` and `FESTIVE_FORCE=off`, so existing suites stay deterministic in December.
   - `scripts/perf-baseline.mjs`: its server gets `WEATHER_ENABLED=0 FESTIVE_FORCE=off` (the committed
     reference stays comparable), plus options `--festive on`, `--weather snow:1`, `--cover 0.6`
     (server env forces) and `--tier high|phone|safe` (sets `elsewhere.gfxTier.v1` `{choice}` before
     load). With any of them it measures only (never compares or overwrites the reference) and writes
     `e2e-results/perf-<label>.json`. Each view also records `programs` (from `__ELSEWHERE_WORLD__.info()`).
7. Docs: README env table rows (2.4), a "Weather and seasons" section (what is decided where, the
   switches, the admin override with a curl example, "rain is not built yet"), "Future features" line
   updated; ARCHITECTURE "Weather and seasons" (the model, determinism, the interface, the merge
   order); `.env.example` block.

**Files owned.** New: `shared/src/weather.ts`, `server/src/weather/index.ts`,
`shared/test/weather.test.ts`, `server/test/weather.test.ts`, `client/src/net/weather.ts`,
`client/test/weatherStore.test.ts`, `scripts/e2e-weather.mjs`. Edits: `shared/src/index.ts` (one
appended line), `shared/src/config.ts` (the `weather` block only), `shared/src/protocol.ts` (S2C.weather,
WeatherPayload, S2CPayloads entry, API.adminWeather), `server/src/env.ts` (`weather` block),
`server/src/services.ts` (create + hooks), `server/src/http/admin.ts` (two routes appended),
`client/src/net/index.ts` (one import so the store module loads), `scripts/lib/server.mjs`,
`scripts/perf-baseline.mjs`, `package.json` + `scripts/e2e-all.mjs` (one line each), `.env.example`,
README (env rows, own section, Future features line), ARCHITECTURE (own section).

**Must not touch.** `client/src/world/*` (SN/WL), `client/src/build/*`, `shared/src/building/*` (BL),
`server/src/building/*` (BL).

**Hard constraints (each with a test).**
1. Same payload for every client of every room at the same time; a late joiner gets the current payload
   right after its welcome.
2. Determinism: `weatherAt`/`snowCoverAt` equal for equal inputs; a recreated service (restart) at the
   same time yields an equal payload (excluding nothing).
3. `rain` is never sent while `rainEnabled` is false, whatever the table or the forces say.
4. No client input changes weather (there is no C2S; the admin route needs ADMIN_TOKEN).
5. Overrides precedence: admin > env force > model; `WEATHER_ENABLED=0` beats the model but not an
   explicit force (documented).

**Acceptance criteria.**
1. `shared/test/weather.test.ts`: `seasonAt` at every month edge in UTC (incl. 29 Feb 2028, and
   23:59:59.999 vs 00:00 at 1 Mar/1 Jun/1 Sep/1 Dec); `festiveAt` false at 30 Nov 23:59:59.999, true at
   1 Dec 00:00, true at 6 Jan 23:59:59.999, false at 7 Jan 00:00, for 2026/27 and 2030/31; `weatherAt`
   deterministic, slot bounds exact, a front holds its kind for `slotsPerFront` slots; over 20,000
   simulated winter fronts the kind shares are within ±2 % of the table; no `rain` with rain disabled
   across all seasons; `snowCoverAt` rises during snow, decays after, is 0 after 48 h of summer, never
   leaves 0..1, runs < 1 ms (median of 100); `parseWeatherForce` good and bad inputs; `seasonalGate`
   hysteresis.
2. `server/test/weather.test.ts` (fake ctx, `server/test/helpers.ts` style): join sends exactly one
   `weather` after the welcome; ticks broadcast only on a change-key change; two rooms get equal payloads;
   every switch of 2.4 (incl. bad values); admin route 404 without ADMIN_TOKEN configured, 401 with a wrong
   token, 200 sets/clears; restart equality; all existing server tests still pass (some count messages
   per join: fix only by filtering `weather` in **new** helpers, never by editing assertions of other
   briefs' tests — if one must change, stop and report).
3. `client/test/weatherStore.test.ts`: `renderWeather` fade maths (0 → 1 over rampMs; clock skew via
   serverNow), defaults before a payload (`known: false`, everything off), selectors' values.
4. `npm run e2e:weather` (new, `WEATHER_PORT` **2703**, desktop A + Pixel 7 touch B, `launchBrowser`,
   registered in `e2e-all.mjs` with `ifExists: true`), server with `WEATHER_SEED=e2e`,
   `WEATHER_SLOT_MINUTES=1`, `ADMIN_TOKEN` set; passes twice in a row, **five checks**:
   1. A and B joined: `snapshot().weather.payload` is equal on both and equals the payload computed in
      the test process from the shared functions for the server's time (±1 slot boundary tolerance).
   2. Admin POST `{weather:"snow:0.8", cover:0.6, festive:true}` → both clients have it within 15 s,
      `forced: true`.
   3. A late joiner C (desktop) gets the forced payload with its first `weather` message (no wait for a
      change).
   4. Admin `{reset:true}`, server restart (same DATA_DIR) → A and B reconnect and receive the model's
      payload, equal to the pre-restart model computation for that time.
   5. Restart with `WEATHER_ENABLED=0`: `kind: 'clear'`, `snowCover: 0`; zero console errors throughout.
5. `npm run perf:baseline` (default views, no flags) passes against the committed reference: WS adds no
   draw call, triangle or program.
6. Screenshots: none (no visuals in WS).

**Regressions QA must watch.** `server-integration` (welcome flow), `e2e-player` (join/reconnect),
`smoke-two-clients`, `e2e:blank`, every suite once with `E2E_WEATHER=on`.

---

### Brief SN — Snow on screen: falling snow and a light build-up (M, 2.5)

**What the player gets.** When it snows, soft flakes drift down around wherever you are looking, and
after a while the ground turns white: grass and open ground first, the plaza and paths only lightly
(trodden). On a desktop, roofs, tree tops, benches and players' own builds also gather snow on their
upper faces. The sky goes pale and a little dim while it snows. When it stops, the snow lies for many
hours and slowly melts. Settings → Display has a "Falling snow" switch (on by default). Nothing about
walking, jumping, building or where you can go changes.

**Rulings (SN).**
- **Ground cover without touching any shader on phone/safe:** the terrain's vertex colours are blended
  on the CPU towards snow (per vertex: cover × slope factor (normal.y) × (1 − 0.65 × paved) × a fixed
  noise), quantised to 1/32 steps, re-applied at most every 2 s and only when the quantised value
  changes, chunked to ≤ 3 ms per frame. Zero programs, zero draw calls, one buffer upload per step.
- **Tops cover on `high` only:** one uniform `uSnowCover` (in `uniforms`, env.ts) and ≤ 8 GLSL lines in
  `patch()` (world-normal Y from the vertex stage; mix towards snow white on up-facing faces). The code is
  included only when the tier at module evaluation is `high` (`currentTier()` read once; part of
  `customProgramCacheKey`). On `phone`/`safe` every patched program's source is **byte-identical** to
  today. No `#define` toggling at runtime: snow starting or stopping never recompiles anything.
- **Falling snow is one `Points` draw call** with its own small `ShaderMaterial` (motion in the vertex
  shader from `uTime`/`uWind`, wrapped in a box around `env.focus`; no per-frame CPU buffer writes;
  intensity = `geometry.setDrawRange`). It is the only new program. It is created **lazily**: never in
  the first frame; on `high` once snowfall > 0.01; on `phone` only when snowfall > 0.01 **and** ≥ 8 s
  after the world's first rendered frame **and** the tier store has no `pending` trouble this session
  **and** `particlesOnPhones`; never on `safe`. Once created it stays (hidden when not snowing) so it never
  recompiles.
- `reducedMotion` (existing setting): half the flakes, no sway. "Falling snow" off: no Points at all.
- `overcast` and `snow` map onto the existing `applyWeather` CPU path (fog colour, sun dimming, sky):
  no shader change.

**Per-tier budget (binding; measure with `perf:baseline --views town_square --weather snow:1 --cover 0.6 --tier <t>` and `snapshot().gfx`).**

| Tier | Draw calls | Triangles | Particles (cap, at intensity 1) | New programs | First frame |
|---|---|---|---|---|---|
| high | +1 | +0 (points) | 2,400 | +1 (snowfall, lazy) | nothing added |
| phone | +1 (after the gate) | +0 | 600 | +1 (lazy, ≥ 8 s) | nothing added |
| safe | +0 | +0 | 0 | 0 | nothing added |
Ground cover on every tier: +0 calls, +0 triangles, +0 programs, ≤ 1 colour-buffer upload per 2 s.

**Scope.**
1. New `client/src/world/Snowfall.tsx` (Points layer, gate, caps by tier, `snapshot().snow`:
   `{ mounted, visible, count, drawRange, tier, gateReason }`).
2. New `client/src/world/snowCover.ts`: pure `snowAmountAt(normalY, paved, noise, cover)`,
   quantisation, the chunked recolour scheduler; `Terrain.tsx` keeps a copy of its base colours and calls
   it. `snapshot().snow.cover = { applied, steps, lastMs }`.
3. `client/src/world/env.ts`: `updateEnvironment` reads `weatherNow()` (WS) each frame unless
   `devOverrides.weather` is set (dev override still wins); `env.season` from it; `applyWeather` handles
   `overcast` (as haze at 0.6 × intensity) and `snow` (pale fog, sun × (1 − 0.35 s), hemi + 10 %);
   `uniforms.uSnowCover`.
4. `client/src/world/materials.ts`: the `patch()` tops snippet, `high` only, as ruled.
5. `client/src/world/World.tsx`: one import (after `import { Sky }`) and `<Snowfall />` (right after
   `<Sky … />`).
6. `client/src/state/settingsStore.ts` (`snowfall: boolean`, default true, persisted) and
   `client/src/ui/panels/SettingsPanel.tsx` (one switch under Display, with the existing switch pattern).

**Files owned.** New: `client/src/world/Snowfall.tsx`, `client/src/world/snowCover.ts`,
`client/test/snow.test.ts`, `scripts/e2e-snow.mjs`, `docs/screenshots/weather/`. Edits:
`client/src/world/{env.ts, materials.ts, Terrain.tsx}`, `client/src/world/World.tsx` (the two lines
above only), `client/src/state/settingsStore.ts`, `client/src/ui/panels/SettingsPanel.tsx` (the switch
only), `package.json` + `scripts/e2e-all.mjs` (one line each), README (own subsection "Snow" under WS's
"Weather and seasons", the Settings line), ARCHITECTURE (one paragraph in WS's section).

**Must not touch.** `client/src/net/weather.ts` (WS; ask for additions), `client/src/world/Lamps.tsx`
and everything WL creates, `client/src/build/*`, all `shared/` and `server/`.

**Hard constraints (each with a test).**
1. Visual only: no file in `shared/` or `server/` changes; the movement fixtures and `worldDataHash` are
   untouched (CI proves it by an unchanged `git diff --stat` on those paths in the PR description).
2. On `phone` and `safe`, the generated source of every `patch()` material equals today's (unit test:
   build each exported world material's program source via a pure helper for tiers phone/safe and compare
   with a snapshot taken from the base commit).
3. No runtime recompiles: toggling snow on/off/on in the dev client leaves `info().programs` constant
   after the first snowfall.
4. Budgets of the table above.

**Acceptance criteria.**
1. `client/test/snow.test.ts`: particle count per tier/intensity/reducedMotion/setting; the phone gate
   (time, pending trouble, `particlesOnPhones`, safe never); `snowAmountAt` (flat grass > plaza > steep
   slope; 0 at cover 0; ≤ cover); quantisation and the "no upload unless the step changed" rule; the
   `applyWeather` mapping; constraint 2.
2. `npm run e2e:snow` (new, `SNOW_PORT` **2704**, `launchBrowser`, server `WEATHER_FORCE=snow:1
   WEATHER_FORCE_COVER=0.7 SEASON_FORCE=winter FESTIVE_FORCE=off DAY_LENGTH_MINUTES=4`), twice in a row,
   **five checks**:
   1. Desktop (tier high): `snapshot().snow` mounted and visible, count ≤ 2,400; frame calls − the same
      view with `WEATHER_FORCE=clear` (measured in the same run after an admin override) ≤ +1.
   2. Pixel 7 (tier phone): no Points before 8 s after the first frame; after it, count ≤ 600; programs
      delta ≤ 1; no `webglcontextlost` event, no tier trouble recorded.
   3. Pixel 7 with stored choice `safe`: no Points ever; terrain cover applied (`snow.cover.applied ≥ 0.6`).
   4. Admin `{weather:"clear"}`: Points hidden within ramp + 5 s; programs count unchanged; then
      `{cover:0}`: cover eases to 0 within 60 s.
   5. A keyboard walk of 12 m across snowy grass ends at the same server position (±0.05 m) as the same
      walk with cover 0 earlier in the run, with zero corrections; zero console errors.
3. Perf: `perf:baseline` (default, no flags) passes against the reference; the three `--tier` runs of the
   budget table are attached to the PR (`e2e-results/perf-*.json`) and within budget.
4. Screenshots (`docs/screenshots/weather/`): snowing day and night × desktop (high) and phone; snow
   cover only (clear sky) day × desktop and phone; safe tier day. Review: flakes read as snow, not dust;
   plaza and paths stay readable; nothing glows wrongly at night.

**Regressions QA must watch.** `e2e:blank` (tier step-down untouched), `e2e:terrain`, `e2e:meadow`,
`e2e:phone`, `perf:baseline`, the build cutaway/fade suites on `high` (`e2e:built-interiors`,
`e2e:roofs`) because `patch()` changed there.

---

### Brief WL — Winter lights and holiday decorations on the Town Square (S-M, 2)

**What the player gets.** From 1 December to 6 January, the Town Square is dressed for winter:
- warm strings of bulbs swing between the five streetlights, high above everyone's heads;
- five more strings run from a slim mast in the middle of the fountain up to a little star, a canopy of
  lights over the plaza;
- a ring of bulbs follows the fountain's rim;
- each streetlight wears a wreath with a red bow;
- the flower cart becomes a holiday cart, with two small firs and wrapped parcels.

The bulbs glow from dusk to morning, with the town's lamps, and show as small coloured glass by day.
Everyone sees the same thing on the same days, because the server says when the period is on. Outside
the period nothing is drawn and nothing costs anything.

**Rulings (WL).**
- **No collider, no world data.** Every decoration hangs above head height (strings ≥ 2.8 m above
  `groundHeight` everywhere), sits inside an existing collider's footprint (the fountain basin r 3.0, the
  cart's box 1.05 × 0.75, the streetlight posts) or on a post. `shared/` is not edited; colliders,
  heights, nav and fixtures stay byte-identical. No free-standing tree (it would need a collider).
- **Follows the clock, not the lamp toggles:** brightness = 0.12 + 0.88 × the eased `lightsShouldBeOn`
  level (the Cove Meadow lanterns' rule). Players can toggle a streetlight; nobody can switch off the
  town's decorations.
- **Colours:** warm white strings between the posts, a mix (warm, red, green, gold; no blue-white
  flashing) on the fountain canopy, gold star. Twinkle (slow per-bulb sine) on `high` only.
- **Zero new programs:** bulbs are one `InstancedMesh` with the world's existing `bulbMaterial` and
  `instanceColor` (same program as `Lamps.tsx` bulbs); cords, mast, wreaths and the cart dressing are one
  merged mesh with the existing `solidMaterial`; halos (high only) through the existing
  `makeBillboards(…, 'glow', true)` (same program as the lamp halos).
- Not pickable: `raycast` disabled on every WL mesh, so taps and clicks reach the fountain, benches and
  the ground exactly as today.

**Per-tier budget (binding; `perf:baseline --views town_square --festive on --tier <t>`, plus a night view).**

| Tier | Draw calls | Triangles | Bulbs | Halos | New programs | First frame |
|---|---|---|---|---|---|---|
| high | ≤ +3 | ≤ 10,000 | ≤ 320 | ≤ 40 | 0 | may mount at once |
| phone | ≤ +2 | ≤ 6,000 | ≤ 160 (every other bulb) | 0 | 0 | mounts ≥ 2 s after the first frame |
| safe | ≤ +2 | ≤ 4,000 | ≤ 110 | 0 | 0 | mounts ≥ 2 s after the first frame |
Bulb geometry: an icosahedron (detail 0, 20 triangles). Instance colours updated ≤ 10 Hz on phone/safe,
and only when the level moved by > 0.02.

**Scope.**
1. New `client/src/world/winterLightsLayout.ts` (pure): from `INTERACTABLES` (`light_square_*`),
   `FOUNTAIN`, the `decor_flower_cart` piece and `groundHeight`, build the strand curves (catenaries),
   bulb positions/colours per tier, the mast, wreath and cart dressing placements.
2. New `client/src/world/WinterLights.tsx`: mounts only when `useFestive()` is true (and, on
   phone/safe, after the delay); unmounts and disposes when the period ends; `snapshot().winterLights =
   { mounted, tier, bulbs, drawCalls, triangles, level }`.
3. `client/src/world/World.tsx`: one import (after `import { Lamps }`) and `<WinterLights />` (right after
   `<Lamps … />`).
4. Docs: README "Winter lights" subsection (dates, UTC, what you see, `FESTIVE_FORCE`); ARCHITECTURE one
   paragraph.

**Files owned.** New: `client/src/world/winterLightsLayout.ts`, `client/src/world/WinterLights.tsx`,
`client/test/winterLights.test.ts`, `scripts/e2e-winterlights.mjs`, `docs/screenshots/winterlights/`.
Edits: `client/src/world/World.tsx` (two lines), `package.json` + `scripts/e2e-all.mjs` (one line each),
README (own subsection), ARCHITECTURE (one paragraph).

**Must not touch.** `client/src/world/{Lamps,Fountain,env,materials,Terrain}.tsx/ts` (read only),
`client/src/world/arch/*`, all of `shared/` and `server/`, `client/src/net/weather.ts`.

**Hard constraints (each with a test).**
1. No collision/world change: `COLLIDERS`, `INTERACTABLES`, `DECOR` and the world data hash are unchanged
   (unit test against the values at `0deacf8`).
2. Every strand point ≥ 2.8 m above `groundHeight` at its x, z; every mast/wreath/cart part within its
   host's footprint (+0.05 m).
3. Outside the period: no WL object in the scene and frame calls equal to the festive-off baseline.
4. Budgets of the table above; zero new programs on every tier.

**Acceptance criteria.**
1. `client/test/winterLights.test.ts`: constraints 1-2, bulb counts per tier ≤ caps, every bulb within
   the Town Square radius + 1 m, deterministic layout (same output twice), colour set.
2. `npm run e2e:winterlights` (new, `WINTERLIGHTS_PORT` **2705**, server `FESTIVE_FORCE=on
   WEATHER_ENABLED=0 DAY_LENGTH_MINUTES=4`, `ADMIN_TOKEN` set), twice in a row, **five checks**:
   1. Desktop: `winterLights.mounted`, bulbs ≤ 320, `info().programs` unchanged by the mount; at night
      `level > 0.8`, by day `< 0.2`.
   2. Pixel 7 (phone): not mounted in the first 2 s; then mounted, bulbs ≤ 160, calls delta ≤ 2.
   3. Admin `{festive:false}`: unmounted on both within 15 s; frame calls back to the festive-off value.
   4. With lights on, a tap on the fountain still opens its interaction, and a tap on the plaza under a
      strand walks there (same server destination ±0.3 m as with festive off).
   5. Zero console errors; no context loss on the phone page.
3. Perf: `perf:baseline` default passes; the `--festive on` runs per tier attached and within budget.
4. Screenshots (`docs/screenshots/winterlights/`): the square by day and by night × desktop and phone;
   the fountain canopy close-up at night (desktop); the square with festive off (to show nothing is left).
   Review with fountain stages 0 and 3 (`?fountain=` on the dev client) that the mast does not clash.

**Regressions QA must watch.** `e2e:acceptance` (fountain, benches, streetlight toggles), `e2e:phone`
(Town Square taps), `perf:baseline` (default must still pass in December thanks to WS's pin).

---

### Brief BL — Lights to build, holiday pieces and snowmen (M, 3.5)

**What the player gets.**
- **String lights** (Walls & decor): a 2 m string of bulbs under the eaves of any wall, window or
  doorway. Warm white, festive colours, amber or icy blue. Lit from dusk, small coloured glass by day.
  All year.
- **Wall lantern** (Walls & decor): a small glass lantern on an iron bracket, above a door or beside a
  window. Glows at dusk like the garden lamp. All year.
- **Wreath** (Walls & decor) and **Holiday tree** (Garden): a lit evergreen wreath for a plain wall, and a
  small potted fir wound with lights. You can put them up only from 1 December to 6 January; whatever you
  put up stays until you take it down.
- **Snowman** (Garden): only while snow lies on the ground. Three looks: top hat and red scarf, woolly hat
  and green scarf, bucket hat and blue scarf; always a carrot nose. Up to 3 per person. When the snow
  melts, every snowman melts with it.

**Rulings (BL).**
- **Kinds are appended after `ladder`:** `string_lights`, `wall_lantern`, `wreath`, `holiday_tree`,
  `snowman`. The wire sends kind **indices** (`PIECE_KINDS.indexOf`), cycle 07 is live, and a stale client
  skips unknown indices (`sync.ts fromWire` returns null) but would misdraw shifted ones. Inserting before
  `stairs` (the only place that keeps both existing order pins green) would shift the live indices of
  stairs, both menus and the ladder for every open tab during the deploy. So BL **replaces** the two order
  pins (`shared/test/ladderRule.test.ts` l.23 `at(-1) === 'ladder'`, `shared/test/menu.test.ts`
  l.177-179) with a strictly stronger pin: *the first 57 kinds equal the cycle-07 list exactly, in order*
  (and the menus/ladder/stairs relative order inside it), plus *every cycle-08w kind comes after it*.
  This is the only edit to another brief's test, recorded here. **Fallback if the orchestrator overrules:**
  insert the five kinds immediately before `'stairs'` and leave both tests unchanged, accepting that
  stale tabs misdraw stairs/menus/ladders until they reload.
- **New `PieceDef` field** (appended, optional): `seasonal?: 'festive' | 'snow'`. Categories are never
  `structure` (keeps `helpers.test.ts` l.126 true; helpers may place lights on a home they help with,
  the existing helper rules decide).
- **Mount bands** (2.6 m storey; the existing `mountWall` rules decide door/window walls):
  `string_lights` y 2.40-2.58 (fits under the wall top; allowed on doorways and windows),
  `wall_lantern` y 2.10-2.38 (allowed on doorways and windows; shares a face with string lights),
  `wreath` y 1.40-2.00 (plain walls and half walls only, by the existing door/window rule).
  `holiday_tree`: ground or upstairs floor, 0.8 × 0.8 m, h 1.6, solid, snap 0.5. `snowman`: level 0 only
  (`maxLevel: 0`), 0.7 × 0.7 m, h 1.35, solid with one small collider (hw = hd = 0.3), snap 0.5.
- **The seasonal gate is a `PlacementContext` field** `seasonal?: SeasonalGate` (the GZ `unlocked`
  pattern): absent = not enforced (old tests, tools); the server always passes `weather.gate()`.
  Refusals (appended to `BuildRefusal`, with `refusalText`): `holiday_only` "Holiday pieces come out from
  1 December to 6 January.", `needs_snow` "A snowman needs snow on the ground.", `snowman_cap` "You have
  three snowmen already." (the per-profile and per-world caps are checked in `server/src/building`
  `place`, after the existing caps, since they count owned pieces).
- **Snowman = a build piece, not an activity.** It follows every existing placement rule: buildable land
  only (never the Town Square, paths, door aprons, interactable margins, spawn), the build rate limit,
  bans, block radius, and it counts towards `BUILD_MAX_PER_PLAYER` / `_PER_WORLD`. Solid like a crate or
  a tall plant: the same rules that stop a crate blocking a door stop a snowman; 3 per profile and 60 per
  world limit spam, and melting clears them. No text, so no moderation surface.
- **Melting:** the building service asks `seasonal().snowGone` at `onRoomCreate` and in its existing
  30-second tick check; when true, every `snowman` piece is removed through one new internal path
  (`meltSnowmen()`: `cascadeRemoval`, repo remove, `S2C.buildRemoved {ids, by: 'melt'}` to every room,
  `changed`, `relocateStranded`, `dropPerched`), with no World Memory entry and no notice. A snowman
  placed at cover ≥ 0.25 cannot melt before the cover drops below 0.08 (hysteresis).
- **Holiday pieces outside the period:** hidden from the palette; already placed ones stay and keep
  rendering (no automatic removal of players' work). Snowman: hidden outside winter; in winter without
  snow it is shown disabled with "Needs snow on the ground".
- **Rendering:** string lights, wreath and holiday tree are `light: false` (they never join the existing
  lamp halos or the two existing build point lights); their bulbs are drawn by one new instanced layer
  with the world's `bulbMaterial` (0 new programs). The wall lantern is `light: true` and uses the
  existing glow bucket (`lampGlassMaterial`), halo and point-light pool exactly like the garden lamp.
  Cords, frames, firs, the snowman: the existing `pieceMaterial` solid bucket. Bulbs of a piece hidden or
  cut by the built cutaway are hidden.

**Per-tier budget (binding; `perf:baseline` default (reference must pass) plus a staged scene: 20 string
lights, 4 wreaths, 4 holiday trees, 3 lanterns, 3 snowmen in view, `--festive on --cover 0.6 --tier <t>`).**

| Tier | Draw calls | Triangles (the staged scene) | Bulbs (cap, nearest to the focus first) | New programs | First frame |
|---|---|---|---|---|---|
| high | ≤ +1 (bulb layer; pieces join existing groups) | ≤ +12,000 | 2,048 | 0 | bulb layer created only when ≥ 1 light piece exists |
| phone | ≤ +1 | ≤ +8,000 | 512 | 0 | as high |
| safe | ≤ +1 | ≤ +8,000 | 256 | 0 | as high |
Per-piece mesh caps: string lights ≤ 300 tris + 10 bulbs; wall lantern ≤ 250; wreath ≤ 400 + 8 bulbs;
holiday tree ≤ 700 + 20 bulbs; snowman ≤ 450. Bulb colours update ≤ 10 Hz on phone/safe, no twinkle.

**Scope.**
1. Shared: `catalog.ts` (five kinds appended, variants, `seasonal` field, defs); `validate.ts`
   (`seasonal` in `PlacementContext`, the gate check right after `variantLock`, three refusals + texts);
   the two pin tests replaced as ruled. No new building submodule (the barrel's `SUBMODULES` list in
   `buildingApi.test.ts` stays exactly as is; nothing new is exported through `shared/src/building.ts`).
2. Protocol: `BuildRemovedPayload.by` gains `'melt'`.
3. Server `server/src/building/index.ts`: `setSeasonal(fn: (() => SeasonalGate) | null)`; `place` passes
   `seasonal: seasonalFn?.()` to both `validatePlacement` calls and checks the snowman caps; `meltSnowmen`
   as ruled, run from `onRoomCreate` and the 30 s tick check. `server/src/services.ts`: one line after
   `activities.linkBuilding(building);`: `building.setSeasonal(() => weather.gate());`.
4. Client: meshes for the five kinds in a new `client/src/build/seasonalMeshes.ts` with five `case`
   lines in `meshes2.ts`; `GLOW_AT.wall_lantern`; a new `client/src/build/BuiltBulbs.tsx` (pure layout in
   `client/src/build/bulbLayout.ts`) mounted by one line in `BuildLayer.tsx`, reading the piece index,
   the cutaway `hidden`/`cut` sets and `env.glow`; `snapshot().builtBulbs = { count, cap, tier }`;
   `BuildUi.tsx` palette: hide/disable by `seasonal` using `useFestive()`, `useSeason()`,
   `useSnowOnGround()`; the ghost preview passes `seasonal: clientSeasonalGate()`; `sync.ts` accepts
   `by: 'melt'` (a 0.6 s shrink-and-fade for melted snowmen on `high`, an instant removal elsewhere);
   thumbnails follow from the catalog.
5. Docs: README "Player building" rows for the five pieces, a "Lights, holiday pieces and snowmen"
   subsection (rules above in player words, caps, melting); ARCHITECTURE "Player building" paragraph
   (kind order rule, the seasonal gate, melting).

**Files owned.** New: `client/src/build/{seasonalMeshes.ts, BuiltBulbs.tsx, bulbLayout.ts}`,
`shared/test/seasonalPieces.test.ts`, `server/test/seasonalBuild.test.ts`, `client/test/builtBulbs.test.ts`,
`scripts/e2e-festive-build.mjs`, `docs/screenshots/festive-build/`. Edits:
`shared/src/building/{catalog.ts, validate.ts}`, `shared/src/protocol.ts` (`BuildRemovedPayload.by` only),
`shared/test/ladderRule.test.ts` (l.23 only) and `shared/test/menu.test.ts` (l.177-179 only), as ruled,
`server/src/building/index.ts`, `server/src/services.ts` (one line), `client/src/build/{meshes2.ts,
BuildLayer.tsx (one mount line), BuildUi.tsx (palette function only), sync.ts}`, `package.json` +
`scripts/e2e-all.mjs` (one line each), README (rows + own subsection), ARCHITECTURE (one paragraph).

**Must not touch.** `shared/src/config.ts` (the snowman numbers are in WS's `CONFIG.weather`; ask WS for
changes), `shared/src/building.ts` (barrel), `client/src/world/*`, `client/src/net/weather.ts`,
`server/src/weather/*`, `server/src/http/*`.

**Hard constraints (each with a test).**
1. Cycle-07 worlds load unchanged: no stored piece changes, the first 57 kinds keep their indices, every
   existing test passes (the two replaced pins excepted, as ruled).
2. Server authority: holiday pieces refused outside the period and the snowman refused without snow
   whatever the client sends; caps enforced server-side; melting only by the server.
3. A snowman is never placeable where a crate is not (same `validatePlacement` path, plus the gate).
4. Snowmen melt for everyone at once; nobody is trapped or moved by a melt (snowmen carry nothing).
5. Budgets of the table above; zero new programs on every tier.

**Acceptance criteria.**
1. `shared/test/seasonalPieces.test.ts`: kind order (prefix pin, appended kinds), no `structure`
   category, mount bands vs door/window walls (string lights and lantern OK on a doorway, wreath refused
   there), snowman `maxLevel 0`, `validatePlacement` with gate absent / festive false / snowOnGround
   false (exact refusal codes and texts), and a snowman on the Town Square or a path refused as a crate is.
2. `server/test/seasonalBuild.test.ts`: place each kind through `place`; `holiday_only` and `needs_snow`
   with forged requests; the fourth snowman refused `snowman_cap`; the world cap; counts towards
   `maxPerPlayer`; cover drops below 0.08 → every snowman removed within one tick check, one
   `buildRemoved {by:'melt'}` per room, others' pieces untouched; restart (new service, cover 0) → snowmen
   gone at `onRoomCreate`; a helper may place string lights on the host's wall.
3. `client/test/builtBulbs.test.ts`: bulb layout per kind and rotation (within the footprint/mount),
   caps per tier, nearest-first selection, hidden/cut pieces give no bulbs.
4. `npm run e2e:festive-build` (new, `FESTIVE_BUILD_PORT` **2706**, server `FESTIVE_FORCE=on
   WEATHER_FORCE=clear WEATHER_FORCE_COVER=0 DAY_LENGTH_MINUTES=4`, `ADMIN_TOKEN`, generous BUILD_RANGE as
   other build suites), twice in a row, **five checks**:
   1. A (desktop) builds a wall and places string lights (festive colours) and a wall lantern through the
      real build UI; B (Pixel 7) sees both; at night `builtBulbs.count ≥ 10` on both.
   2. Admin `{festive:false}`: the wreath and holiday tree vanish from A's palette; a forged
      `build_place` of a wreath is refused `holiday_only`; the string lights stay placeable.
   3. Cover 0: B's palette shows the snowman disabled with its hint; a forged place is refused
      `needs_snow`. Admin `{cover:0.6}` → B places a snowman by tap; A sees it.
   4. Admin `{cover:0}` → the snowman is removed on both within 45 s with `by: 'melt'`; A's string lights
      and wall are untouched.
   5. Phone budget: B's calls delta from the bulb layer ≤ 1, `builtBulbs.count ≤ 512`; zero console
      errors on both.
5. Perf: `perf:baseline` default passes (no pieces of the new kinds are in its seed plan); the staged
   per-tier runs attached and within budget.
6. Screenshots (`docs/screenshots/festive-build/`): a cottage with string lights, a lantern and a wreath at
   night × desktop and phone, and by day (desktop); a holiday tree indoors at night; the three snowman looks
   in snow by day; the phone palette with the disabled snowman.

**Regressions QA must watch.** `e2e:build`, `e2e:build2`, `e2e:menu` (kind order), `e2e:ladder`,
`e2e:stairs`, `e2e:helpers`, `e2e:helpers2`, `e2e:glaze`, `e2e:built-interiors` (bulbs under the
cutaway), `e2e:homes`, `perf:baseline`.

---

## 4. Merge order and overlap

**Order.**
1. **WS-0** (interface commit) — within WS's first half day; SN, WL, BL branch from it.
2. **WS** merges first (it also pins the perf reference and the e2e harness against December).
3. **SN** and **WL** next, either order (they share only `World.tsx`, on separate lines). Each rebases on
   WS, re-runs its unit tests, its suite and its perf runs before merging.
4. **BL** last (its suite needs WS's admin route; it adds one line to `services.ts` that needs WS's
   `weather`). Rebase on everything before, re-run.

**Overlap table.**

| File | WS | SN | WL | BL | Rule |
|---|---|---|---|---|---|
| `shared/src/weather.ts` (new) | ✔ | read | read | read | WS-0 |
| `shared/src/index.ts` | one appended line | | | | |
| `shared/src/config.ts` | `weather` block (incl. snowman numbers) | | | read | BL never edits |
| `shared/src/protocol.ts` | S2C.weather, WeatherPayload, S2CPayloads entry, API.adminWeather | | | `BuildRemovedPayload.by` + `'melt'` | different regions; BL second |
| `shared/src/building/{catalog,validate}.ts` | | | | ✔ | |
| `shared/test/{ladderRule,menu}.test.ts` | | | | the two pins (ruled) | |
| `server/src/env.ts` | `weather` block | | | | |
| `server/src/services.ts` | create + hooks | | | one line after `linkBuilding` | WS first |
| `server/src/weather/*` (new) | ✔ | | | | |
| `server/src/building/index.ts` | | | | ✔ | |
| `server/src/http/admin.ts` | two routes | | | | |
| `client/src/net/weather.ts` (new), `client/src/net/index.ts` | ✔ | read | read | read | additions only via WS |
| `client/src/world/env.ts`, `materials.ts`, `Terrain.tsx` | | ✔ | read | | |
| `client/src/world/World.tsx` | | import after `Sky`; `<Snowfall/>` after `<Sky/>` | import after `Lamps`; `<WinterLights/>` after `<Lamps/>` | | separate lines |
| `client/src/world/{Snowfall,snowCover}` (new) | | ✔ | | | |
| `client/src/world/{WinterLights,winterLightsLayout}` (new) | | | ✔ | | |
| `client/src/state/settingsStore.ts`, `ui/panels/SettingsPanel.tsx` | | snowfall switch | | | |
| `client/src/build/{meshes2,BuildLayer,BuildUi,sync}.ts(x)`, new build files | | | | ✔ | |
| `scripts/lib/server.mjs`, `scripts/perf-baseline.mjs` | ✔ | uses flags | uses flags | uses flags | |
| `package.json`, `scripts/e2e-all.mjs` | `e2e:weather` 2703 | `e2e:snow` 2704 | `e2e:winterlights` 2705 | `e2e:festive-build` 2706 | one line each, after the `menu` line, in port order; on a merge conflict keep every line |
| `.env.example`, README env table | all rows | | | | |
| README sections | "Weather and seasons" + Future features line | "Snow" subsection, Settings line | "Winter lights" subsection | building rows + "Lights, holiday pieces and snowmen" | own paragraphs |
| ARCHITECTURE | "Weather and seasons" | one paragraph in it | one paragraph in it | "Player building" paragraph | |

No two briefs edit the same function. `WorldRoom.ts`, the schema and every migration are untouched.

---

## 5. Rulings

| # | Decision | Reason |
|---|---|---|
| R1 | Four briefs: WS (model/server/store), SN (snow rendering), WL (square lights), BL (pieces + snowman) | Splits along files with one tiny interface; three builders work in parallel after half a day. |
| R2 | Interface commit WS-0 first; others branch from it | Lets parallel builders compile against real types instead of stubs that would conflict at merge. |
| R3 | Weather is **deterministic** from UTC time + world seed; snow cover replayed over the last 48 h; nothing stored | Survives restarts exactly, needs no migration or table, identical in every room by construction. |
| R4 | Delivered as an `S2C.weather` message (join + on change), not a schema field, via service hooks | No `WorldRoom.ts` or schema change; late joiners get it with their join; the MN/GZ service pattern. |
| R5 | Real-time 30-minute slots, 90-minute fronts | Shared, noticeable snow spells; world-day weather (48 min) would flicker. |
| R6 | One world season from the server's UTC date, northern meteorological seasons | One shared world; per-player seasons would split what people see. |
| R7 | No real-world weather | External service. |
| R8 | Winter snow on 40 % of fronts, light-skewed intensities; cover builds in ~2 h, melts over ~16 h in winter | "We should see some snow"; snow on the ground most winter days, not a permanent white-out. |
| R9 | Winter-lights period 1 Dec 00:00 – 7 Jan 00:00 **UTC** | The owner's dates; one boundary for everyone. |
| R10 | Rain modelled, never produced (`rainEnabled: false`) | Owner: rain later; spring rain then needs only a renderer and a flag flip. |
| R11 | Env switches `WEATHER_ENABLED`, `WEATHER_FORCE`, `WEATHER_FORCE_COVER`, `SEASON_FORCE`, `FESTIVE_FORCE`, `WEATHER_SEED`, `WEATHER_SLOT_MINUTES`, `WEATHER_PHONE_PARTICLES`, plus a memory-only admin override | Operators, tests and screenshots need each; the admin override avoids restarts for screenshots and e2e. |
| R12 | Existing suites and the perf reference run with weather off and festive off unless asked | Keeps them deterministic in December; one QA run with `E2E_WEATHER=on` covers the combination. |
| R13 | Ground cover by CPU vertex colours on all tiers; shader "tops" cover on `high` only, chosen at load, byte-identical shaders on phone/safe | Adds no shader work to phones' first frame; desktops get roofs and trees under snow. |
| R14 | Falling snow: one `Points` draw call, one lazily compiled program, caps 2,400 / 600 / 0 (high/phone/safe), phone gate ≥ 8 s after the first frame and no recent GPU trouble | The Pixel lost its context while compiling the first frame; nothing new may compile then. |
| R15 | A player "Falling snow" switch; `reducedMotion` halves and calms it | Comfort and a player-side lever on weak phones. |
| R16 | Square decorations: strings between streetlights, a light canopy from a mast in the fountain, a rim ring, wreaths on posts, the flower cart dressed; **no free-standing tree** | No new colliders, so no world-data, fixture or navigation change. |
| R17 | Square lights follow the clock (dusk to morning), not the streetlight toggles | Decoration belongs to the town; nobody can switch it off for others. |
| R18 | All new glowing things reuse `bulbMaterial`, `solidMaterial`/`pieceMaterial`, existing billboards and the glow bucket: zero new programs outside the snowfall | Program count is what the phone fault is about. |
| R19 | Buildable lights: string lights and wall lantern all year; wreath and holiday tree placeable only in the period and kept afterwards | Lights are useful all year; holiday pieces stay seasonal without deleting anyone's work. |
| R20 | Light colours: warm white, festive mix, amber, icy blue; lit from dusk, dim glass by day | Matches the lamps' rule; readable by day without glowing. |
| R21 | New kinds appended after `ladder`; the two order pins replaced by a stronger prefix pin (fallback: insert before `stairs`) | Wire uses kind indices and cycle 07 is live; stale tabs skip unknown indices but misdraw shifted ones. |
| R22 | The seasonal gate is an optional `PlacementContext.seasonal` (GZ pattern); no new building submodule | Old tests and tools unaffected; the barrel test's `SUBMODULES` list stays as is. |
| R23 | Snowman: a Garden build piece, level 0, solid (small collider), placeable only with cover ≥ 0.25 (server-checked), 3 per profile / 60 per world, counts towards piece caps, three looks, melts for everyone when cover < 0.08 | The simplest design reusing every placement and anti-griefing rule; hysteresis stops place-then-melt; melting keeps the world tidy. |
| R24 | Melting removes pieces silently (`by: 'melt'`, no memory, no notice) | It is weather, not a player action; no fabricated activity. |
| R25 | No player-written text anywhere in this cycle | So no new moderation surface; existing sign rules untouched. |
| R26 | No Gazette or World Memory weather lines this cycle | Out of scope; can come later from real data (e.g. "first snow"). |
| R27 | Snow is visual only | Collision, heights, nav, movement validation, jump and fixtures are untouched; SN's e2e check 5 proves it. |

**Needs owner (short list).**
1. **A real-device check on the Pixel 10 Pro XL** after deploy: the Town Square at night with lights on,
   and a snowfall (the operator can force one: `fly secrets set WEATHER_FORCE=snow:0.8` — that restarts
   the server — or the admin override with `curl`). Report whether the world survives and how it feels.
   If it struggles, `WEATHER_PHONE_PARTICLES=0` removes falling snow on phones without a code change.
   (Needs a real device; nothing else in the cycle waits on it.)
2. **Deploying** stays the owner's step (`fly deploy`; a few seconds' disconnect), and should happen soon:
   the period started today.

Nothing in this cycle costs money, needs an external service or removes anything the owner asked for.

---

## 6. QA plan for the cycle

1. **Gate per merge:** typecheck, `npm test`, the merging brief's suite twice, `perf:baseline` default
   against the committed reference (must pass in December: WS pins weather/festive off for it).
2. **After all four are merged (combined run):**
   - `e2e:all` as usual (weather/festive off by the harness).
   - `e2e:all` once more with `E2E_WEATHER=on` and `WEATHER_FORCE=snow:0.8 WEATHER_FORCE_COVER=0.6
     FESTIVE_FORCE=on` in the harness env: every existing suite must still pass with snow falling, cover on
     and the square dressed (taps, building, cutaways, ladders, jumps, menus).
   - `server-integration`, `smoke-two-clients`, `e2e-player`, the load test (`load-clients`: 0 corrections;
     the weather tick must not show in the event-loop p99).
   - Movement fixtures and `worldDataHash` unchanged (`git diff 0deacf8 -- shared/src/world shared/test/fixtures server/test/fixtures` empty).
   - `perf:baseline --tier phone|safe` with `--festive on --weather snow:1 --cover 0.6` and BL's staged
     scene: the sum of the three briefs' budgets holds (phone: ≤ +4 calls in the Town Square at night, ≤ 1
     new program, ≤ 600 particles; safe: ≤ +3 calls, 0 new programs, no particles).
   - Restart test: stop and start the server at a known time; the weather payload before and after is equal
     (model mode), admin overrides are gone, snowmen melt at the first room if the cover is low.
   - Date edges with `FESTIVE_FORCE` unset on a server whose clock is faked through the unit tests only
     (no system clock changes): covered by WS's unit tests; QA reads them.
3. **Screenshots review:** `docs/screenshots/{weather,winterlights,festive-build}/` day and night, desktop
   and phone; safe tier for snow. Look for: flakes reading as snow, the plaza readable under cover, no
   strings through roofs or heads, the mast clear of fountain stages, nothing lit wrongly by day.
4. **Phone readings:** QA cannot measure a real phone. The owner's Pixel check (Needs owner 1) is the only
   real-device evidence; QA records the emulated tier numbers next to it in the cycle notes.
5. **Known limitations to write into README "Not verified":** real-phone cost of snowfall and the lights;
   WebKit/iPhone not seen; rain not built; the season is northern-hemisphere UTC for everyone.

## Orchestrator rulings

- **R21 confirmed.** The five new kinds are appended after `ladder`; the two kind-order pins are replaced by the stronger rule that the first 57 kinds keep their exact order. Reason: the game is live and kind indices go over the wire.

## Owner amendments and orchestrator rulings made during the build

**A1 (owner): Town Square tree.** "A large Christmas tree with lights and a star on top in the town square would be nice." Added to Brief WL: a holiday fir about 7 m tall stands over the fountain basin for the festive period, with a garland of bulbs and a star. The fountain stays usable; its water curtain, jets and stage-3 crown are hidden and its stage-2/3 light dimmed to 25% while the tree stands. Same per-tier caps as the rest of WL.

**BL (owner): buildable holiday tree.** "It would be nice to be able to build a Christmas tree as well." and "Christmas trees should only be buildable during the holiday period." Added to Brief BL: a holiday tree piece sharing the Town Square tree's shape (`client/src/world/festiveTree.ts`). The server refuses holiday tree and wreath placements outside the festive period (`holiday_only`); string lights and the lantern are placeable all year; a snowman needs snow on the ground (`needs_snow`) and melts when the cover goes. Placed holiday pieces stay after the period until their owner removes them (owner decision, 3 December: they stay; taking them down is up to each owner; none can be built or added after 6 January).

**Rulings.**
- `e2e:build`'s test server sets `FESTIVE_FORCE=on` and `SEASON_FORCE=winter`; its checks are unchanged.
- BL's "at most +1 draw call" covers the bulb layer only; new piece kinds get their own build groups as every kind does. Triangle budgets per tier stand as written.
- The five new piece kinds never cast shadows.
- Server-time sync (`time_sync`) was added after SN found that a page busy at join ran its clock up to 10 s behind; see ARCHITECTURE "Server-time sync".
- QA defect 2 (BL staged scene: +15 / +11 / +11 draw calls on high / phone / safe, +1 program): accepted. The calls are one build group per new kind and style plus one bulb layer; the program is the garden lamp's existing glow, compiled when the first lantern appears. Built pieces may appear in a phone's first frame when in view, as any built piece does; the Town Square decorations and snowfall do not.
