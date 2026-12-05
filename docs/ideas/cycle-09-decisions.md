# Cycle 09 — Vetting decisions: after the holidays, the thaw, rain, snowball fights and a snow yeti

Date: 2026-12-05. **The owner's decision (binding, verbatim):** "I like the recommended cycle 9 slate, so
let's go with that, and let's definitely do the snowball fights. As far as questions, I'll go with your
recommendations. Also, let's add a wild snow yeti that randomly roams. And maybe you can even interact
with" — the message was cut off there and is read as "interact with it".

So the slate is the recommended slate of `cycle-09-proposals.md` (VR, TD, TW, RA, DW), **plus** SF
(snowball fights, optional there, now in), **plus** a new item YT (a wild snow yeti that roams at random
and can be interacted with), plus one small LO brief that folds in the cycle 08 leftovers. Every owner
question is answered with the committee's recommendation (section 8, R1-R4). This file turns them into
binding briefs. It is written to be read cold: a builder needs nothing else, apart from the code.

Base: `912145f` on `ccr-7453f353-ir8uso` (cycle 08 merged: QL, FT, JB, RS, MO, PR, GA, AR, the per-address
join limits and their follow-ups). The proposals were written on `b9debe0`, before cycle 08 landed; every
item below was re-checked against `912145f`. This was a read-only pass: nothing was built, tested or
launched.

Checked:
- `README.md` (Environment variables, Testing, Graphics modes, Controls, Arriving, Player building, Lights /
  holiday pieces / snowmen, Gatherings, Weather and seasons, Snow, Moderation and admin, Not verified),
  `docs/ARCHITECTURE.md`, `docs/DEPLOY.md`, `Dockerfile`, `fly.toml`,
  `docs/ideas/{cycle-08-decisions,cycle-08w-decisions,cycle-09-proposals}.md`;
- shared: `protocol.ts` (`C2S`, `S2C`, `S2CPayloads`, `API`, `WelcomePayload`, `WeatherPayload`,
  `HealthResponse`, `KeeperStateView`, `BuildRemovePayload`, `BuildRemovedPayload`), `config.ts`
  (`rateLimits`, `weather`, `gatherings`, `network`), `weather.ts`, `memory.ts`, `perfReading.ts`,
  `index.ts`, `building/{catalog,pieceIndex,geometry}.ts`, `buildEnclosure.ts` (`enclosureAt`),
  `collision.ts` (`isWalkable`, `findNearestWalkable`, the dynamic piece layer), `world/{locations,interiors,
  paths,items,interactables,terrain}.ts`;
- server: `services.ts` (hook order), `env.ts`, `index.ts`, `rooms/{RoomContext,WorldRoom,schema}.ts`
  (read only), `weather/{index,timeSync}.ts`, `building/index.ts` (`remove`, `removalPlan` use, routing of
  `C2S.menuOrder`), `activities/{index,keepers}.ts` (keepers: world characters), `gatherings/index.ts` (the
  `matchMaker.getLocalRoomById(ctx.roomId).onMessage` routing pattern), `moderation/index.ts`
  (`isBlockedBetween`, `chatMutedFor`, `noteRateLimited`, `rateLimiter`), `homes/index.ts`,
  `http/{api,admin,addressLimits,perfReadings}.ts`, `persistence/{index,migrations}.ts` (migrations 1-7;
  `world_events_ts_idx` exists);
- client: `player/{TouchControls,interaction,input,picking,PlayerSystems,followUpClick}.ts(x)`,
  `game/{WorldOverlay,gfxTier}.ts(x)`, `ui/{Hud,PerfPrompt,ErrorScreen,localState,toasts}.ts(x)`,
  `ui/panels/{PlayerCard,SettingsPanel,SimplePanels}.tsx`, `net/{connection,weather,index}.ts`,
  `state/{settingsStore,runtime}.ts`, `world/{Snowfall,snowCover,env,materials,World}.ts(x)`,
  `build/{BuildUi,actions,seasonalMeshes}.ts(x)`, `client/vite.config.ts`;
- tests and tooling: `package.json` scripts, `scripts/e2e-all.mjs` (SUITES), `scripts/e2e-jumpbutton.mjs`
  (the viewport list and the 8 px gap rule), `scripts/lib/server.mjs` (weather and festive off by
  default), `scripts/{load-clients,build-scale}.mts`, `server/test/joinLimits.test.ts`.

Sizes are for one builder: **S ≤ 1.5 builder-days, M 2-4, L 5+.** Each brief has one browser suite (or,
for DW, one scripted restore check) of ≤ 6 checks (desktop + Pixel 7 touch through `launchBrowser`).
Builders run only typecheck, unit tests, their own suite (twice in a row) and anything their acceptance
names. One combined QA run uses section 7.

**No migration in the whole cycle** (#8 stays free). Every brief fits `world_kv`, the profile's existing
`inventory` column, memory, or existing tables. If a builder finds a migration unavoidable they stop and
report (rule 7).

---

## 1. Summary

| Code | Name | Size | Merge slot | Can start | Must wait for |
|---|---|---|---|---|---|
| **VR** | "A new version is ready": reload after a deploy | S (1) | 1 | now | — |
| **TD** | Take down my holiday pieces (owner's own button; **no reminder note**) | S (1) | 2 | now | — |
| **LO** | Cycle 08 leftovers: load scripts, matchmake-guard check, readings prompt over a name, second offer e2e, the second tap on an opening card | S (1.5) | 3 | now | — |
| **TW** | The thaw: the land follows the seasons | S-M (2) | 4 | now | — |
| **RA** | Spring showers: rain, stage 1 | M (3) | 5 | now | **merges after TW** (shares the ground-colour function and the weather payload) |
| **DW** | Disk watch, tidy-up and a world backup download | S-M (2) | 6 | now | — |
| **SF** | Snowball fights (both players opt in) | M (3) | 7 | now | — |
| **YT** | A wild snow yeti (roams, notices you, waves back, reacts to snowballs) | M (4) | 8 | now | **merges after SF** (wires the snowball reaction through SF's seam, section 4.8) |

Total about 17.5 builder-days. **All eight start in parallel from `912145f`.** Merge order is the slot
order. Every builder merges `main` (the integration branch) into their branch before finishing and re-runs
typecheck, unit tests and their suite after that merge.

Why this order:
- **VR first**: it only helps from the deploy after it ships, so it goes into the first deploy of the cycle.
- **TD second**: the one item tied to a date (6 January).
- **LO third**: small, mostly scripts; it touches `WorldOverlay.tsx` and the readings suite before SF and
  YT add to them.
- **TW before RA**: TW owns the seasonal ground-colour input in `snowCover.ts` and the `phase` field that RA
  extends next to.
- **DW** has no dependency; slot 6 keeps `env.ts`/`admin.ts`/README merges after TW and RA.
- **SF before YT**: YT's snowball reaction plugs into SF's seam (`SnowplayService.setYetiTarget`). YT builds
  and tests everything else (roaming, presence, notice, wave, keepsake) without SF, then adds the reaction
  and suite check 6 after merging SF.

---

## 2. What changed since the proposals (item by item)

Marks: **needed** = still needed as proposed; **changed** = needed, but the brief differs from the
proposal; **new** = not in the proposals.

| Item | Mark | Evidence / change |
|---|---|---|
| VR build id | **changed** | `Dockerfile` copies no `.git` (`COPY shared/server/client` only), so a git commit id is not available in the image. The build id is the hashed file name of the entry chunk (`client/dist/assets/index-<hash>.js`), which the client reads from its own module URL and the server reads from `client/dist/index.html` (`ENV.clientDist`). `client/vite.config.ts` is not edited. |
| VR `minClientProtocol` | **changed** | Not needed: `WorldRoom.onAuth` already throws `protocol_mismatch` when `CONFIG.protocolVersion` differs (`WorldRoom.ts` l.248) and `connection.ts` l.67 already treats it as final. VR turns that refusal into a "please reload" screen. No new welcome field for it. |
| TD reminder note "The holidays are over; take them down?" with Take down / Keep them | **changed (removed)** | It nags owners to remove their pieces, which goes against the owner's standing decision ("It could be kind of funny if they end up leaving them"; pieces stay, owners remove them themselves). **Dropped**: no note, no toast, no "Keep them", no `takedown:dismissed:*` flag. What stays is an owner-initiated **Take down my holiday pieces (N)** button in the remove tool, all year, shown only when you own any. See R6. |
| TD count message `C2S.buildSeasonalCount` | **changed (dropped)** | The client already holds every piece with its owner id (`client/src/build/store.ts` `pieces.index`); it counts its own festive pieces locally. |
| TD result | **changed** | Its own `S2C.buildTakeDownResult` (the existing `BuildResultPayload.action` union stays untouched). |
| TW | **needed** | As proposed; nothing of it is in the tree. |
| RA phone gate | **changed** | Owner Q1 adopted. The readings (PR, merged) do not record whether snow was falling, so the snow-on/snow-off comparison cannot be made from them. RA adds an optional `precip` field to the reading and splits the admin summary by it, and adds a rain-only phone switch `RAIN_PHONE_PARTICLES`. |
| DW | **needed** | No code prunes `world_events` or `sessions`. `world_events_ts_idx` exists (migration 1), so pruning by age needs no new index: **no migration**. `PersistenceService` does not expose the PGlite instance; DW adds one optional method. |
| SF | **changed** | Owner Q3 adopted (both opt in). Changes: the HUD snow-play switch is a top-bar pill, not a thumb-zone button; a separate **throw button** joins the touch cluster in its own fixed slot (section SF, phone controls); a block is never revealed by the refusal text; line of sight is checked cheaply; the Gazette line carries no names. |
| SF the "Someone's playing in the snow — join in?" note | **needed** | Kept: it invites, it does not concern holiday pieces. Once per browser. |
| YT | **new** | Section YT. No proposal existed; designed here. |
| LO | **new** | Folds in the cycle 08 leftovers the orchestrator listed. |
| Held | — | SG, AL, HI, KS, SD, RP, SH, CU stay held as the proposals say. Currency stays out (Q4). |

---

## 3. Binding rules (every brief; restated where they bite)

1. **No secrets in the client.** No API key, database credential, `SESSION_SECRET` or `ADMIN_TOKEN` reaches a
   browser, a client bundle, a client response or a log line a client can read. DW's backup is admin-only and
   never linked from the client.
2. **Authentication, validation, access control and rate limiting on everything new.** Every new C2S message:
   a joined player (`ctx.getPlayer(sid)`), a plain-object payload (not an array, not null), typed and
   length-capped fields, a per-profile rate limit through `RateLimiter` (refusals: `S2C.rateLimited` and
   `moderation.noteRateLimited`, so repeated abuse still auto-mutes), refusals answered with a typed result.
   Every new REST route: the admin token (as every `/api/admin/*` route) and the router's per-IP `rest` limit.
3. **Server authority.** Shared world state and every important player action are decided on the server:
   snowball hits, the yeti's position and moods, take-downs. Client flags are conveniences, never permissions.
4. **No simulated multiplayer.** Never represent simulated behaviour as working multiplayer. **No randomly
   generated characters, scripted bots, fake online counts or fabricated activity.** The yeti is a creature of
   the world, presented as such everywhere; it is never a player, never counted, never an actor (YT rules).
   SF's Gazette line comes only from server-counted throws between distinct real profiles.
5. **Standing owner decisions.** Holiday pieces stay after 6 January until their owners remove them; none
   can be placed or added after 6 January (the existing `holiday_only` refusal is unchanged). Nothing in this
   cycle reminds, nags or removes them automatically. **No currency** (no points, prices, scores or rewards
   that could become one). **Moderators** = only the owner's registered account via `MODERATOR_PROFILES`
   (unchanged; no brief adds moderator powers).
6. **No paid or external services or infrastructure.** No push, email, analytics, CDN, hosted database or
   cloud storage. Everything runs in the one server process on the one Fly machine.
7. **No migration.** A builder who finds one unavoidable stops and reports; the orchestrator rules and names
   a single owner for migration #8.
8. **Phones.** No new shader programs and no new real-time lights on tier `phone` or `safe` (RA changes the
   existing snowfall program's source once: still one program, still lazy); nothing new compiled, uploaded or
   drawn in the world's first frame on phones; every new on-screen control checked with `elementFromPoint`
   and the cycle 08 **≥ 8 px gap rule** at 412×839, 863×360, 390×844, 844×390, 360×800, 393×851, 412×915,
   800×360 and 915×412 (the `e2e:jumpbutton` list) against the joystick, action button, jump button, camera
   buttons, toasts, chat preview, bottom nav, the collapsed build strip and peek sheets.
9. **Commits:** local only, on your own branch/worktree; never push. Each message ends with the line
   `Claude-Session: https://claude.ai/code/session_01FyN1vNSEQg5PzZMCp1zjZW`; no model names.
10. **When blocked:** stop and report (what, where, what you tried). Never work around a refused permission,
    never weaken a test or a rule to make it pass, never edit a file outside your list without an
    orchestrator ruling. Editing another brief's test is allowed only where this file says so.
11. **Never touch (all briefs):** `server/src/rooms/*` (VR's one welcome field excepted, R9), `shared/src/collision.ts`, `shared/src/levels.ts`,
    `shared/src/jump.ts`, `shared/src/building/*`, every movement fixture (`shared/test/fixtures/*`,
    `server/test/fixtures/*`), `shared/src/world/*` (YT's one appended `ItemId` in `world/items.ts` excepted,
    section YT). `server/src/persistence/*` only by DW (one additive method). `scripts/lib/*` only where a
    brief's file list names it (LO: a new `guestTokens.mjs`; YT: one default in `server.mjs`).

---

## 4. Shared interface (binding)

Names, types and places below may not change without an orchestrator ruling. A brief may add **optional**
fields to its own types. Payload types of new features live in **new per-brief shared files**;
`shared/src/protocol.ts` gets the message names, the `C2SPayloads`/`S2CPayloads` entries, the API paths, and
optional fields appended to existing payloads.

### 4.1 `shared/src/protocol.ts` additions (append-only, each at the end of its object, in merge order)

```ts
// C2S (append after `gathering`):
  /** Brief TD: take down all of your own holiday pieces (wreath, holiday tree) in one go. */
  buildTakeDown: 'build_take_down',
  /** Brief SF: switch Snow play on / off for this session. */
  snowPlay: 'snow_play',
  /** Brief SF: throw one snowball (the server decides the hit). */
  snowball: 'snowball',
  /** Brief YT: an action towards the snow yeti (wave). */
  yeti: 'yeti',

// C2SPayloads (append):
  [C2S.buildTakeDown]: BuildTakeDownPayload;   // TD, below
  [C2S.snowPlay]: SnowPlayPayload;             // SF, shared/src/snowplay.ts
  [C2S.snowball]: SnowballPayload;             // SF
  [C2S.yeti]: YetiActionPayload;               // YT, shared/src/yeti.ts

// S2C (append after `gatheringStarting`):
  /** Brief TD: the outcome of the requester's C2S.buildTakeDown (the requester only). */
  buildTakeDownResult: 'build_take_down_result',
  /** Brief SF: the sessions in this room that have Snow play on (on join, on change, on resync). */
  snowPlayers: 'snow_players',
  /** Brief SF: a snowball was thrown (everyone in the room): who, at whom, where, when it lands. */
  snowball: 'snowball',
  /** Brief SF: the outcome of the requester's C2S.snowPlay / C2S.snowball. */
  snowballResult: 'snowball_result',
  /** Brief YT: the yeti's presence, current leg and mood (every room, on change; to a joiner; on resync). */
  yeti: 'yeti',
  /** Brief YT: the outcome of the requester's C2S.yeti. */
  yetiResult: 'yeti_result',

// S2CPayloads (append): one entry per S2C name above.

// API (append after `today`):
  /** Brief DW: admin GET — volume, database size, rows and oldest row per table, housekeeping state. */
  adminDisk: '/api/admin/disk',
  /** Brief DW: admin GET — a consistent copy of the whole world (PGlite data directory, gzip). */
  adminBackup: '/api/admin/backup',
  /** Brief YT: admin GET the yeti's state; POST { force?: 'on' | 'off' | null, goTo?: string } (memory-only). */
  adminYeti: '/api/admin/yeti',
```

Types TD adds to `protocol.ts` (next to `BuildRemovePayload`):
```ts
export interface BuildTakeDownPayload { reqId: number }
export type BuildTakeDownRefusal = 'rate_limited' | 'none' | 'internal';
export interface BuildTakeDownResultPayload {
  reqId: number;
  ok: boolean;
  reason?: BuildTakeDownRefusal;
  /** Pieces taken down by this call. */
  removed: number;
  /** Your festive pieces left standing because something rests on them, someone sits on them, or the cap was hit. */
  skipped: number;
  /** One line for the toast ("Took down 3 holiday pieces." / "1 piece holds something up; remove that first."). */
  text: string;
}
```

Optional fields appended to existing payloads (old clients ignore them; new clients treat absence as "off"):

| Type | Field | Brief | Meaning |
|---|---|---|---|
| `WelcomePayload` | `buildId?: string` | VR | The server's client build id (absent in dev, when `client/dist` is missing). |
| `HealthResponse` | `buildId?: string` | VR | Same. |
| `WeatherPayload` | `phase?: SeasonPhase`, `phaseProgress?: number` | TW | `shared/src/weather.ts` `seasonPhaseAt`. |
| `WeatherPayload` | `wetness?: number`, `rainParticlesOnPhones?: boolean` | RA | 0..1 wet ground; the rain-only phone switch. |
| `PerfReadingPayload` (`shared/src/perfReading.ts`) | `precip?: 'none' \| 'snow' \| 'rain'` | RA | What was falling on screen while the reading's frames were measured. |

Merge conflicts in these objects are resolved **keep every line**, in merge order.

### 4.2 New shared files (one owner each; one `export * from './<file>.js';` line appended to `shared/src/index.ts` per file)

**`shared/src/snowplay.ts` (SF)**
```ts
export type SnowballTarget = { kind: 'player'; sessionId: string } | { kind: 'yeti' };
export interface SnowPlayPayload { on: boolean }
export interface SnowballPayload { target: SnowballTarget }
export type SnowballRefusal =
  | 'bad_request' | 'no_snow' | 'not_playing' | 'unavailable' | 'indoors' | 'too_far' | 'line'
  | 'muted' | 'rate_limited' | 'no_target';
export interface SnowballResultPayload { action: 'snowPlay' | 'snowball'; ok: boolean; reason?: SnowballRefusal; text: string; on?: boolean }
export interface SnowPlayersPayload { sessionIds: string[] }
/** One throw. `from` / `to` are session ids or 'yeti'. Positions are the server's at the throw. */
export interface SnowballEvent {
  id: number;
  from: string; to: string;
  fx: number; fz: number; tx: number; tz: number;
  /** Server ms of the throw and of the landing (the hit is decided at the throw). */
  at: number; landsAt: number;
  /** true: the yeti's snow flurry back at a thrower (YT), drawn as a spray, never counted. */
  flurry?: boolean;
}
/** Pure: is `p` outdoors for snow play (not in a town interior, not in a built enclosure, ground storey)? */
export function snowOutdoors<P extends PieceLike>(index: PieceIndex<P>, p: { x: number; z: number; level?: number }): boolean;
/** Pure: the cheap line-of-sight test (section SF, rule 4). */
export function snowballLineClear<P extends PieceLike>(index: PieceIndex<P>, a: Vec2, b: Vec2): boolean;
/** Pure: flight time for a distance (CONFIG.snowplay.flightBaseMs + flightPerMetreMs × d). */
export function snowballFlightMs(d: number): number;
```

**`shared/src/yeti.ts` (YT)**
```ts
export type YetiMood = 'walk' | 'rest' | 'curious' | 'wave' | 'startled';
export type YetiPhase = 'absent' | 'arriving' | 'roaming' | 'leaving';
export interface YetiWaypoint { id: string; x: number; z: number; kind: 'den' | 'roam' | 'rest' }
export const YETI_WAYPOINTS: readonly YetiWaypoint[];
/** Undirected edges by waypoint id; every edge passes the static clearance test (unit-tested). */
export const YETI_EDGES: readonly (readonly [string, string])[];
export interface YetiPayload {
  phase: YetiPhase;
  /** The current leg (from == to while standing). Server ms. */
  fromX: number; fromZ: number; toX: number; toZ: number; startAt: number; endAt: number;
  /** Facing while standing (rad, the world's yaw convention); while walking clients face along the leg. */
  yaw: number;
  mood: YetiMood;
  /** Increments on every mood change (clients restart the gesture). */
  moodSeq: number;
  /** Server ms when the mood ends (the server sends the next payload then). */
  moodUntil: number;
  /** Server ms this payload was made. */
  serverTime: number;
}
export interface YetiActionPayload { action: 'wave' }
export type YetiRefusal = 'bad_request' | 'absent' | 'indoors' | 'too_far' | 'busy' | 'rate_limited';
export interface YetiResultPayload { action: 'wave'; ok: boolean; reason?: YetiRefusal; text: string; keepsake?: boolean }
/** Pure: where the yeti stands at `nowMs` on its leg (linear, clamped), and its facing. */
export function yetiPoseAt(p: YetiPayload, nowMs: number): { x: number; z: number; yaw: number; moving: boolean };
/** Pure: is a point fine for the yeti (static world only): walkable at CONFIG.yeti.radius, outdoors, clear of town buildings and door aprons. */
export function yetiSpotClear(p: Vec2): boolean;
/** Pure: the static part of a leg check (samples every CONFIG.yeti.sampleStepM). */
export function yetiLegClearStatic(a: Vec2, b: Vec2): boolean;
/** Pure: the presence rule with hysteresis (section YT, rule P). */
export function yetiShouldBePresent(was: boolean, w: { season: Season; kind: WeatherKind; snowCover: number }, force: 'on' | 'off' | null, enabled: boolean): boolean;
```

### 4.3 Config (`shared/src/config.ts`; append-only)

- `rateLimits` (append after `gathering`, in merge order):
  `buildTakeDown: { capacity: 2, refillPerSecond: 1 / 30 }` (TD, per profile; the `build` bucket is also
  charged once per call),
  `snowPlay: { capacity: 4, refillPerSecond: 0.2 }` (SF, per profile),
  `snowball: { capacity: 2, refillPerSecond: 1 / 3 }` (SF, per profile: ≤ 20 a minute sustained),
  `yeti: { capacity: 3, refillPerSecond: 0.2 }` (YT, per profile).
- `weather` block: RA changes `rainEnabled: false` → `true` and appends `showerDryChance: 0.35`,
  `wetness: { wetPerHour: 2, dryPerHour: 0.67, quantum: 0.05 }`. TW appends nothing to `weather` (its phase
  dates are constants in `weather.ts`).
- `snowplay` block (SF, after `gatherings`): `{ range: 12, minIntervalMs: 1500, perTargetPerMinute: 6,
  flightBaseMs: 450, flightPerMetreMs: 35, rosterMax: 64, fight: { windowMs: 600000, minThrowers: 3,
  minPairs: 3, perLocationCooldownMs: 3600000 } }`.
- `yeti` block (YT, after `snowplay`): `{ speed: 1.3, radius: 0.8, stepMs: 500, sampleStepM: 1,
  pieceMargin: 3, restMs: [30000, 90000], noticeRange: 7, noticeMs: 3000, noticeGapMs: 20000,
  noticePerPlayerMs: 60000, waveRange: 12, waveMs: 2500, waveGapMs: 4000, wavePerProfileMs: 20000,
  keepsakeRange: 6, startledMs: 1500, flurryGapMs: 15000, flurryRange: 10, strandedMs: 600000,
  sinkMs: 1500, labelRange: 18 }`.

### 4.4 Environment variables (`server/src/env.ts` own block each, `.env.example`, README env table rows)

| Variable | Brief | Default | Meaning |
|---|---|---|---|
| `BUILD_ID` | VR | (unset: read from `client/dist/index.html`) | Override the build id (tests). |
| `SEASON_PHASE_FORCE` | TW | (unset) | `deep_winter` … `autumn`: force the phase (tests, screenshots). |
| `RAIN_ENABLED` | RA | on | `0`/`false`: rain fronts render as overcast (the operator's off switch). |
| `RAIN_PHONE_PARTICLES` | RA | on | `0`/`false`: no rain streaks on phone/safe tiers (sky, wet ground and sound stay). `WEATHER_PHONE_PARTICLES=0` still stops both snow and rain. |
| `PRUNE_TRIVIA_DAYS` | DW | `0` (off) | Delete `world_events` with significance 0 older than N days, nightly. |
| `PRUNE_SESSIONS` | DW | on | Delete `sessions` rows expired or revoked more than 30 days ago, nightly. |
| `DISK_WARN_PCT` | DW | 70 | Log a warning once a day above this volume use (and always above 85). |
| `SNOWPLAY_ENABLED` | SF | on | `0`/`false`: every throw refused `no_snow`, the pill and button hidden. |
| `YETI_ENABLED` | YT | on | `0`/`false`: the yeti never appears; `C2S.yeti` refused `absent`. |
| `YETI_FORCE` | YT | (unset) | `on`/`off`: present / absent whatever the season and snow (tests). |

### 4.5 Client stores and modules

| Module | Owner | Exposes |
|---|---|---|
| `client/src/net/buildInfo.ts` (new; imported by `client/src/main.tsx`) | VR | `pageBuildId(): string \| null` (from the entry module's URL), `useUpdateStore` `{ serverBuildId, protocolStale }`, `snapshot().update`. |
| `client/src/net/snowplay.ts` (new; one import line in `net/index.ts`) | SF | `useSnowStore` `{ on: boolean; roster: Set<string>; result }`, `snowActions.{setOn, throwAt}`, `snowTargets()` (pure selection, section SF), `snapshot().snowplay` (`snapshot().snow` is already the snowfall section of `Snowfall.tsx`). |
| `client/src/net/yeti.ts` (new; one import line in `net/index.ts`) | YT | `useYetiStore` `{ payload: YetiPayload \| null; result }`, `yetiNow(): { present, x, z, yaw, mood, moodSeq, phase } \| null` (from `yetiPoseAt` and `serverNow()`), `yetiActions.wave()`, `snapshot().yeti`. |
| `client/src/world/Snowballs.tsx` (new) | SF | the flight/puff instanced mesh. |
| `client/src/world/Yeti.tsx` (new), `client/src/world/yetiMesh.ts` (new) | YT | the yeti model and footprints. |

### 4.6 Browser suites and ports (new suites; `package.json` + `scripts/e2e-all.mjs` one line each, after `leftovers`, in port order, `ifExists: true`; keep every line on conflict)

Ports in use before this cycle: 2604, 2620, 2631-2636, 2641-2644, 2671-2678, 2691-2715, 2724 (2713 is
the weather suite's proxy). Free and assigned here:

| Suite | Brief | Port env, default |
|---|---|---|
| `e2e:update` | VR | `UPDATE_PORT` 2716 |
| `e2e:takedown` | TD | `TAKEDOWN_PORT` 2717 |
| `e2e:seasons` | TW | `SEASONS_PORT` 2718 |
| `e2e:rain` | RA | `RAIN_PORT` 2719 |
| `e2e:snowplay` | SF | `SNOWPLAY_PORT` 2720 |
| `e2e:yeti` | YT | `YETI_PORT` 2721 |
| `check:restore` (script, not in `e2e:all`) | DW | `RESTORE_PORT` 2722 |
| `e2e:tidy` | LO | `TIDY_PORT` 2723 |

### 4.7 Server service seams and the hook order

- **VR:** no service. `ENV.buildId` (`server/src/env.ts`) feeds `/api/health` (`server/src/http/api.ts`) and the
  welcome. **Ruling (R9):** the welcome gets it through **one** optional field appended to the welcome object
  literal in `server/src/rooms/WorldRoom.ts` (`buildId: ENV.buildId`) — the only `rooms/*` edit of the cycle,
  owned by VR. Nothing else in `rooms/*` changes.
- **TD:** `BuildingService.takeDownSeasonal(ctx, sid, payload): Promise<void>`; the message is registered in
  the same per-room routing function that registers `C2S.menuOrder` in `server/src/building/index.ts`.
- **DW:** `server/src/persistence/housekeeping.ts` (new): `createHousekeeping({ persistence, dataDir, options, now?, log? })
  : { start(): void; stop(): void; disk(): Promise<DiskReport>; runNow(dryRun?: boolean): Promise<PruneReport> }`.
  `PersistenceService` gains `dumpDataDir?(): Promise<Blob>` (PGlite only) and `databaseBytes(): Promise<number>`.
- **SF:** `server/src/snowplay/index.ts` (new): `createSnowplay({ moderation, building, weather, memory, options?, now? })
  : SnowplayService extends RoomHooks` with `isPlaying(ctx, sid): boolean`, `setYetiTarget(t: YetiSnowTarget | null)`,
  `flurry(ctx, toSid, from: Vec2): boolean` (YT's snow flurry back; validates the target and broadcasts
  `S2C.snowball` with `flurry: true`), `sendRoster(ctx, sid)`. `YetiSnowTarget = { position(): Vec2 | null; hit(ctx, sid): void }`.
- **YT:** `server/src/yeti/index.ts` (new): `createYeti({ weather, building, inventory?, options, now?, random? })
  : YetiService extends RoomHooks` with `current(): YetiPayload`, `sendTo(ctx, sid)`, `snowTarget(): YetiSnowTarget`,
  `adminState()`, `setAdmin({ force?, goTo? })`.

`server/src/services.ts` edit regions, in merge order:
1. DW: create housekeeping after `gatherings`, `housekeeping.start()`; `ServerServices.housekeeping`.
2. SF: create `snowplay` after housekeeping; one `weather.onResync((ctx, sid) => snowplay.sendRoster(ctx, sid))`
   statement; `ServerServices.snowplay`; hooks entry.
3. YT: create `yeti` after snowplay; one `weather.onResync((ctx, sid) => yeti.sendTo(ctx, sid))` statement;
   one `snowplay.setYetiTarget(yeti.snowTarget())` statement (after SF merged); `ServerServices.yeti`; hooks entry.

The `hooks: [...]` array: keep every element, order
`moderation, chat, collective, interactions, building, homes, activities, letters, weather, moderators, gatherings, snowplay, yeti`.
(The yeti's hooks run after the weather's, so a room's weather payload goes out before its yeti payload.)

---

## 5. Briefs

### Brief VR — "A new version is ready": reload after a deploy (S, 1)

**Goal.** When the owner deploys while players are on, open tabs reconnect as they do now, and then a small
pill says "Elsewhere was updated · **Reload**". It never reloads by itself and waits while you are busy (a
panel open, typing, building). If the new server can no longer talk to the old tab (a protocol bump), the tab
shows a "please reload" screen instead of failing in odd ways. Every later deploy of this cycle then lands
cleanly in open tabs.

**Rules.**
1. **Build id** = the file name of the entry chunk without directory, e.g. `index-B2x9kQ.js`.
   - Client: `pageBuildId()` = basename of `new URL(import.meta.url).pathname` evaluated in a module that is
     part of the entry chunk (`client/src/net/buildInfo.ts`, imported statically by `client/src/main.tsx`);
     `null` unless it matches `/^index-[\w-]+\.js$/` (dev server, tests).
   - Server: `ENV.buildId` = `BUILD_ID` env if set, else the first `<script type="module" … src="/assets/index-….js">`
     in `path.join(ENV.clientDist, 'index.html')` read once at boot, else `undefined`.
   - `index.html` is served with `Cache-Control: no-cache` (`server/src/index.ts`, both `sendFile` calls).
2. The welcome carries `buildId` (rule R9) and `/api/health` returns it.
3. On **every** welcome, if both ids are known and differ, `useUpdateStore.serverBuildId` is set and the
   `UpdatePill` wants to show. It shows only when: no panel, no player menu, not typing (chat closed), not
   in build mode, connected. It never reloads automatically. **Reload** calls `location.reload()`. A ✕
   hides it for this server build id (in memory; a later different id shows again).
4. A join refused with `protocol_mismatch` (the existing server check) sets `protocolStale`; the client then
   shows an `ErrorScreen`-style screen "Elsewhere was updated. Please reload to keep playing." with one
   **Reload** button, and makes no further join attempts.
5. The pill sits in the top bar's status group (`TopBar` in `Hud.tsx`, before `ConnectionPill`), so it is
   clear of the thumb controls; on 360 px wide screens its label shortens to "Updated · Reload".

**Files.** New: `client/src/net/buildInfo.ts`, `client/src/ui/UpdatePill.tsx`, `client/test/buildInfo.test.ts`,
`server/test/buildId.test.ts`, `scripts/e2e-update.mjs`. Edits: `client/src/main.tsx` (one import),
`client/src/ui/Hud.tsx` (`TopBar`: one `<UpdatePill />`), `client/src/net/connection.ts` (the welcome
comparison; the `protocol_mismatch` branch sets `protocolStale`), `client/src/App.tsx` (render the stale
screen when `protocolStale`), `server/src/env.ts` (`buildId`), `server/src/index.ts` (`Cache-Control` on
`index.html`), `server/src/http/api.ts` (health field), `server/src/rooms/WorldRoom.ts` (the one welcome
field, R9), `shared/src/protocol.ts` (the two optional fields), `package.json` + `scripts/e2e-all.mjs`, README
("Deploying and updates" paragraph, env row), `docs/DEPLOY.md` (what players see after a deploy).

**Protocol.** Optional `WelcomePayload.buildId`, `HealthResponse.buildId`. No new message. Nothing new is
accepted from clients.

**Validation / access.** The build id is not a secret (it is already in the page's script tag).

**Phone tier.** DOM only, in the top bar; checked at the nine viewports for the 8 px rule against the top bar
pills and the camera buttons.

**Acceptance.**
1. Unit: `buildInfo.test.ts` (basename parse; non-matching URLs → null; the show rule for every condition);
   `buildId.test.ts` (index.html parse, `BUILD_ID` override, missing dist → undefined).
2. `npm run e2e:update` (port 2716), twice, **five checks**:
   1. A (desktop) and B (Pixel 7) join; the server restarts with `BUILD_ID=other-build`: both reconnect and
      show the pill within 10 s; `/api/health` reports `other-build`.
   2. With the build panel open on B, the pill waits; it appears when the panel closes.
   3. Reload → the page's id equals the server's again (restart without `BUILD_ID`) and no pill.
   4. Protocol bump, simulated honestly at the wire: B's page routes `POST /matchmake/**` through Playwright's
      `page.route` and rewrites the join body's `protocolVersion` to `CONFIG.protocolVersion + 1`; the real
      server refuses it with `protocol_mismatch`: B shows the reload screen and makes no further join attempt for
      20 s (`net.stats.joins` unchanged; no further matchmake request recorded). The server is not modified.
   5. No pill on a first load or on a reconnect to the same build; the pill passes the 8 px rule at 360×800
      and 915×412; zero console errors.

**Non-goals.** Service workers; automatic reloads; delta updates; a changelog in the pill.

**Regressions QA must watch.** `e2e:resync`, `e2e:weather` (reconnect paths), `e2e:ui`, `e2e:phone` (top bar).

---

### Brief TD — Take down my holiday pieces (S, 1)

**Goal.** Owners who want to take their wreaths and holiday trees down can do it in one go instead of
finding each piece: in the build tool's remove mode, **Take down my holiday pieces (3)** removes all of your
own festive pieces after one confirmation. **Nothing reminds you, nothing asks, nothing comes down on its own**
(the owner's ruling: they stay; "It could be kind of funny if they end up leaving them"). The button is there
all year, only while you own at least one.

**Rules.**
1. Festive = `PIECES[kind].seasonal === 'festive'` (today: `wreath`, `holiday_tree`). String lights, the wall
   lantern and snowmen are not included.
2. The server lists the caller's **own** pieces only (`ownerId === profile.id`), sorted by level descending
   then id, and removes each through the same rules as `remove`: `removalPlan(index, profile.id, id)` must be
   ok and nobody may sit on it (`seatedOn`); a refused piece is skipped and counted. Helpers' and hosts' pieces
   follow the existing ownership rule: you take down what you placed, nothing else.
3. Cap: 40 pieces per call (the rest are `skipped`; the text says "Press again to take down the rest.").
4. One `S2C.buildRemoved { ids, by: 'owner' }` to every room; the usual `changed`, `notifyCascade`,
   `relocateStranded`, `dropPerched` and menu-tally clean-up for the removed set; one `S2C.buildTakeDownResult`
   to the requester. No world event, no announcement, nothing sent to anyone else.
5. Rate limits: `buildTakeDown` per profile, **and** one `build` token per call. Zero pieces →
   `{ ok: false, reason: 'none', text: 'You have no holiday pieces up.' }`.
6. Placement rules are unchanged: holiday pieces still cannot be placed outside the festive period
   (`holiday_only`).
7. Client: the button lives in the remove-mode panel of `client/src/build/BuildUi.tsx`, visible when the
   local count (`pieces.index.ownedBy(myProfileId)` filtered as rule 1) is ≥ 1, with the count. First press
   arms it ("Take down 3? Press again"; the existing two-tap confirmation style), second press sends.
   Result through the existing toast queue.

**Files.** Edits: `server/src/building/index.ts` (`takeDownSeasonal` and its registration next to the
`C2S.menuOrder` routing; no other function), `shared/src/protocol.ts` (4.1 TD lines and types),
`shared/src/config.ts` (`rateLimits.buildTakeDown`), `client/src/build/BuildUi.tsx` (remove panel button
only), `client/src/build/actions.ts` (`takeDown()` send + result handling), new `server/test/takeDown.test.ts`,
new `client/test/takeDownCount.test.ts`, new `scripts/e2e-takedown.mjs`, `package.json` + `scripts/e2e-all.mjs`,
README ("Lights, holiday pieces and snowmen": one paragraph; the owner's ruling quoted).

**Must not touch.** `shared/src/building/*`, the placement gate, `client/src/ui/toasts.ts` (use it), anything
that would show a note about holiday pieces.

**Protocol.** `C2S.buildTakeDown { reqId: number }` → `S2C.buildTakeDownResult` (4.1).

**Validation and access.** Joined player; plain object (else ignored, as `remove` does); `reqId` a finite
number (else 0); the session's stored profile required; owner-only by construction (rule 2). Sanctions: TD
applies exactly the checks `building.remove` applies today for a build-banned or banned profile (the builder
reads `remove` and mirrors it, R7), so taking your own pieces down is never more or less permitted than
removing them one by one.

**Phone tier.** One button in an existing panel; the 8 px rule inside the remove panel at 390×844 and 844×390.

**Acceptance.**
1. `server/test/takeDown.test.ts`: own festive pieces only; others' and non-festive untouched; a holiday tree
   with a crate on it skipped; a seated piece skipped; cap 40; one broadcast; rate limits (both buckets);
   forged calls from another profile remove nothing of the first; zero → `none`.
2. `client/test/takeDownCount.test.ts`: the local count rule.
3. `npm run e2e:takedown` (port 2717; server `FESTIVE_FORCE=on`, `ADMIN_TOKEN`, `BUILD_RANGE=400`), twice,
   **five checks**:
   1. A (desktop) places a wreath and a holiday tree; admin `{festive:false}`; A plays 60 s and rejoins:
      **no toast, note or prompt about holiday pieces appears** (every toast text recorded); the pieces still
      stand for A and B.
   2. Remove mode shows "Take down my holiday pieces (2)"; two presses → both gone for A and B (Pixel 7)
      within 5 s; A's string lights, lantern and walls stay.
   3. B's holiday tree with a crate resting on it → "1 piece holds something up" and nothing of B's changes.
   4. A forged `buildTakeDown` from C removes nothing of A's or B's; a third call within 30 s →
      `rate_limited`; with festive off, placing a new wreath is still refused `holiday_only`.
   5. Pixel 7: the button passes the 8 px rule in the remove panel; zero console errors.

**Non-goals.** Any reminder, nag, date-triggered note or automatic removal; saving decorations for next year;
taking down string lights/lanterns/snowmen in bulk.

**Regressions QA must watch.** `e2e:build`, `e2e:festive-build`, `e2e:helpers` (host/helper removal rules),
`e2e:moderate` (moderator removal), `server/test/seasonalBuild.test.ts`.

---

### Brief LO — Cycle 08 leftovers (S, 1.5)

**Goal.** Close five small items left by cycle 08 so the tools and the phone UI are trustworthy: load scripts
run again through a supported path, the matchmake guard announces itself and is pinned by a test, the readings
prompt never sits over a name, its second offer is checked in a browser, and a quick second tap on an opening
card is understood and fixed (or documented).

**Items and rules.**
1. **Load scripts join with tokens (no production bypass).** `scripts/load-clients.mts` and
   `scripts/build-scale.mts` join without a token, so each bot needs a new guest from the per-address `auth`
   bucket (capacity 10, then 1 per 5 s) and they stall after 10.
   - New `scripts/lib/guestTokens.mjs`: `guestTokens(server, n, { cacheFile })` returns `n` guest tokens:
     reuses valid tokens from `cacheFile` (checked by `POST /api/session/guest { token }`), creates the missing
     ones through `POST /api/session/guest { name }` **paced by the server's own answers** (on 429 it waits
     `Retry-After`, never retries faster), and writes the cache. Default cache:
     `e2e-results/guest-tokens-<host>-<port>.json` (git-ignored directory).
   - Both scripts get `--tokens <file>` (default the cache above) and join with `{ token }`. Their header
     comments and README rows say: "first run against a fresh server creates guests at the server's guest rate
     (about 1 per 5 s after the first 10); later runs reuse them".
   - No server change, no env that loosens a limit. Joins with a valid token already skip guest creation; the
     `matchmake` bucket (60, then 1/s) is the only limit left and the scripts respect its 429 the same way.
2. **Matchmake guard pinned.** `guardClientAddresses` (`server/src/http/addressLimits.ts`) depends on
   Colyseus 0.18 serving matchmake from the HTTP server's `request` listeners.
   - It returns `{ wrapped: number }` (the request listeners it took over); `server/src/index.ts` logs
     `[address] matchmake guard installed (wrapped N)` and, if N is 0, an **error** line
     `[address] matchmake guard found no request listener — matchmaking is NOT rate-limited (check the Colyseus version)`.
   - `addressLimits.ts` exports `MATCHMAKE_GUARD_CHECKED = ['0.18.30'] as const` (the version in
     `package-lock.json`); `server/test/joinLimits.test.ts` gains two assertions: exactly one `request`
     listener after install and it is the guard; the installed `@colyseus/core` version (read from its
     `package.json`) is in `MATCHMAKE_GUARD_CHECKED`. README "Testing": upgrading Colyseus means re-running
     `joinLimits.test.ts` and adding the new version there.
3. **Readings prompt over a name (cosmetic, 863×360).** Elements marked `data-label-shield` hide player and
   creature labels whose rectangle they intersect. `PerfPrompt`'s card gets the attribute.
   `client/src/game/WorldOverlay.tsx` reads shield rectangles at most every 250 ms (not per frame; zero
   shields = zero work) and skips labels that intersect one (speech bubbles are not affected). Other toasts
   are not shields this cycle.
4. **Readings second offer in a browser.** `scripts/e2e-readings.mjs` gains **check 6** (LO may append it):
   Pixel 7 with `?gfx=test&perfPromptMs=20000&perfPromptCloseMs=5000`: the prompt shows, is left unanswered
   and closes by itself; reload and play → it is offered once more; left unanswered again; reload and play
   60 s → never a third time.
5. **A second tap on an opening card.** A second tap within about 0.3 s of the player card opening lands on the
   animating card and does nothing.
   - **Evidence first** (cycle 08 FT rule): in `e2e:tidy` log for each tap its pointer id, down/up times,
     `elementFromPoint` at the tap, whether `swallowFollowUpClick`/`swallowWorldTapClick`
     (`client/src/player/followUpClick.ts`) swallowed its click, and the card's animation state.
   - **Fix rule:** the cycle 08 protection stays — the finger that opened the card never presses anything on
     it. A **different** tap (new `pointerId`, down after the first finger's up) that lands on a card button
     once the card is fully on screen acts; if the card's entry animation is longer than 150 ms it is
     shortened to ≤ 150 ms. If the evidence shows the swallow is keyed so broadly that it eats the new tap,
     narrow it to the opening pointer's id. **Cap 0.5 builder-day**; if no safe fix is found, write the
     reproduction and the cause into README "Not verified" (an acceptable outcome; say which in the report).

**Files.** New: `scripts/lib/guestTokens.mjs`, `scripts/e2e-tidy.mjs`, `client/test/labelShield.test.ts`.
Edits: `scripts/load-clients.mts`, `scripts/build-scale.mts`, `server/src/http/addressLimits.ts`,
`server/src/index.ts` (the log lines), `server/test/joinLimits.test.ts` (two assertions appended),
`client/src/game/WorldOverlay.tsx` (shield check only), `client/src/ui/PerfPrompt.tsx` (one attribute),
`scripts/e2e-readings.mjs` (check 6 appended; existing checks unchanged), `client/src/player/followUpClick.ts`
and/or `client/src/ui/panels/PlayerCard.tsx` and `client/src/ui/ui.css` (item 5 only, if the evidence leads
there), `package.json` + `scripts/e2e-all.mjs`, `.gitignore` (only if `e2e-results/` is not already ignored),
README (Testing rows for the two scripts, "Not verified" lines updated), `docs/ARCHITECTURE.md` (one line on the
guard's self-check).

**Protocol.** None.

**Phone tier.** Nothing new on screen.

**Acceptance.**
1. Unit: `labelShield.test.ts` (rectangle intersection, no shields → no work); `joinLimits.test.ts` green with
   the two new assertions.
2. `npx tsx --conditions=source scripts/load-clients.mts --clients 40 --seconds 30 --server http://localhost:<p>`
   against a fresh production server (`npm run build && PORT=<p> npm start` in a temp `DATA_DIR`): all 40 join
   (first run, paced; record the time), then a second run joins all 40 within 15 s from the cache;
   0 corrections. Same for `build-scale.mts --bots 30`. Report both outputs.
3. `npm run e2e:tidy` (port 2723), twice, **four checks**:
   1. 863×360 (Pixel 7 landscape) with the readings prompt showing and B standing where A's name label would
      sit under it: no label rectangle intersects the prompt's rectangle; when the prompt closes the label is
      back within 1 s.
   2. Item 5 reproduced with the log above; after the fix, a second finger's tap on the card's Wave 200 ms after
      the card finished opening waves (or, if parked, the check asserts the documented behaviour and the README
      line exists).
   3. The finger that opened the card presses nothing on it (cycle 08 JB check 7 behaviour unchanged).
   4. Zero console errors on every page.
4. `npm run e2e:readings` check 6 green, checks 1-5 unchanged and green.

**Non-goals.** Raising any rate limit; a load-test bypass; shields for other toasts; reworking the card.

**Regressions QA must watch.** `e2e:jumpbutton` (checks 6-7), `e2e:readings`, `e2e:phone`, `server/test/joinLimits.test.ts`.

---

### Brief TW — The thaw: the land follows the seasons (S-M, 2)

**Goal.** From the first deep-winter day the island stops showing flowers in the snow, and through the year it
changes with the real calendar: bare-ish deciduous canopies and straw-coloured grass in deep winter, snowdrops
from mid-February, crocuses and daffodils in March, blossom in April-May, summer as today, gold and rust
canopies in autumn. Everyone sees the same thing on the same day, because the phase comes from the server.
Zero new programs or draw calls.

**Rules.**
1. `seasonPhaseAt(ms): { phase: SeasonPhase; progress: number }` appended to `shared/src/weather.ts`, pure,
   by UTC date: `deep_winter` 1 Dec – 14 Feb; `late_winter` 15 Feb – end of Feb; `early_spring` 1-31 Mar;
   `spring` 1 Apr – 31 May; `summer` 1 Jun – 31 Aug; `autumn` 1 Sep – 30 Nov. `progress` 0..1 inside the
   phase. `SeasonPhase` and `SEASON_PHASES` exported.
2. The weather service puts `phase` and `phaseProgress` (2 decimals) into the payload. `SEASON_FORCE` maps to
   the middle of that season's main phase (winter → `deep_winter` 0.5, spring → `spring` 0.5, summer, autumn).
   `SEASON_PHASE_FORCE` env and an admin weather field `phase` (string or null) force it; precedence admin >
   env > model, as for every weather field. `weatherChangeKey` includes the phase and progress at 0.05 steps.
3. Client: `client/src/world/Nature.tsx` recomputes canopy and ground-cover instance colours when the phase or
   the 0.05 progress step changes (never per frame; one instance-colour upload per mesh per change).
   Out-of-season wildflowers get a zero-scale instance matrix (one upload); instance order and ids never
   change. Snowdrops, crocuses/daffodils and blossom are extra instances of the **existing** flower and canopy
   templates (positions seeded from the existing nature seed, render-only, never solid), capped at +3,000
   instances on `high`, +1,500 on `phone`, +0 on `safe`. `MeadowDecor.tsx` follows the same phase.
4. Grass tint: `snowCover.ts`'s colour function takes a second input `seasonTint` (0..1 straw ↔ green, from
   phase+progress) next to snow cover, on the same CPU scheduler (≤ every 2 s, ≤ 3 ms per frame chunk, only
   when the quantised value changes). **TW owns this combined colour function**; RA adds one input to it.
5. Nothing in `shared/src/world/*`, collision, navigation or movement changes; the phase is applied after
   the first weather payload (as snow cover is), never in the first frame.

**Files.** Edits: `shared/src/weather.ts` (append), `shared/src/protocol.ts` (`WeatherPayload.phase?`,
`phaseProgress?`), `server/src/weather/index.ts`, `server/src/env.ts` (`SEASON_PHASE_FORCE`),
`server/src/http/admin.ts` (`parseWeatherAdminBody`: the `phase` field), `client/src/net/weather.ts`
(`renderWeather` carries the phase), `client/src/world/{Nature,MeadowDecor,Terrain}.tsx`,
`client/src/world/snowCover.ts`, new `shared/test/seasonPhase.test.ts`, new `client/test/seasonLook.test.ts`,
new `scripts/e2e-seasons.mjs`, `package.json` + `scripts/e2e-all.mjs`, `.env.example`, README ("Weather and
seasons": a "The land through the year" paragraph; env row), `docs/screenshots/seasons/`.

**Protocol.** Optional payload fields above; admin body field `phase`.

**Phone tier.** Zero new programs and draw calls; instance caps as rule 3; nothing in the first frame.

**Acceptance.**
1. `seasonPhase.test.ts`: every boundary (incl. 29 Feb in a leap year), progress at both ends, the force
   mapping. `server/test/weather.test.ts` extended: the payload carries the phase; the admin field; winter
   weather kinds and cover **unchanged** (existing determinism tests pass unedited). `seasonLook.test.ts`: the
   colour and visibility rules per phase, caps per tier.
2. `npm run e2e:seasons` (port 2718; the suite's server env: `WEATHER_ENABLED=1`, `SEASON_PHASE_FORCE=deep_winter`,
   `ADMIN_TOKEN`), twice, **five checks**:
   1. Desktop at `deep_winter`: wildflower instances hidden; `snapshot().seasonLook.phase` equals the server's.
   2. Admin → `early_spring`: both clients switch within 15 s; `info().programs` and frame calls unchanged.
   3. Pixel 7 (`phone`) at `spring`: extra instances ≤ 1,500; no context loss.
   4. Safe tier (`?gfx=safe`): colours change, no extra instances.
   5. A keyboard walk across the meadow at `spring` ends at the same server position as at `summer`; zero
      console errors.
3. Screenshots `docs/screenshots/seasons/`: a no-snow `deep_winter` day, `late_winter`, `spring`, `autumn`
   (desktop), `spring` on Pixel 7.

**Non-goals.** Southern-hemisphere seasons; leaf fall particles; changes to built planters (SG, held);
weather changes.

**Regressions QA must watch.** `e2e:snow`, `e2e:meadow`, `e2e:meadow2`, `e2e:terrain`, `perf:baseline --tier phone|safe`.

---

### Brief RA — Spring showers: rain, stage 1 (M, 3)

**Goal.** From 1 March about a third of the weather fronts bring rain, usually as showers. Thin streaks fall
around the camera, the sky greys, ground and paths darken and dry over an hour or two after it stops, and a
soft rain sound plays (quieter indoors). The owner asked for it ("in the spring, we should see more rain
showers"). Rain is visual and audible only.

**Rules.**
1. `CONFIG.weather.rainEnabled: true`. **Showers:** inside a rain front, each 30-minute slot is dry (sent as
   `overcast`) when `draw(seed, 'shower:'+slot) < showerDryChance` (0.35). Winter has no rain fronts, so
   **winter weather is byte-identical** (a unit test pins a month of winter slots against the current output).
2. `wetnessAt(ms, params)` appended to `shared/src/weather.ts`: replays recent slots like `snowCoverAt`:
   + `wetPerHour × intensity` while it rains, − `dryPerHour` otherwise, clamped 0..1, quantised to 0.05 in the
   payload (`wetness`).
3. `parseWeatherForce` accepts `rain` / `rain:0.8` when rain is enabled; `RAIN_ENABLED=0` makes the server turn
   rain into overcast (as today's hard rule) and the admin route refuse `rain`.
4. **Rendering:** rain falls in the existing `Snowfall.tsx` layer: same single `Points` draw call, same
   `ShaderMaterial`, a `uRain` uniform turns flakes into fast thin streaks. One program, created lazily under
   the same gate as snow (`snowGate`: never in the first frame; phones after `PHONE_DELAY_MS` and with no GPU
   trouble; never on `safe`). Caps `SNOW_CAPS` (2,400 / 600 / 0). Phones draw rain streaks only when
   `particlesOnPhones && rainParticlesOnPhones !== false`.
5. Wet ground through `snowCover.ts`'s combined colour function (TW): one more input `wetness` (darker,
   slightly bluer; paths and plaza most). Sky and fog: a `rain` case in `applyWeather`
   (`client/src/world/env.ts`), CPU only. Sound: a filtered-noise rain bed in `client/src/audio/` on the
   existing buses and volume settings, muffled indoors by the existing interior logic.
6. Settings → Display "Falling snow" becomes "Falling snow and rain" (same setting key `snowfall`).
7. **Owner Q1 (adopted) — the phone gate:** phones get falling rain by default. `PerfReadingPayload` gains
   optional `precip` (what `Snowfall.tsx` was drawing while the reading's frames were measured, from the same
   state its `snow` debug section reports); `cleanPerfReading` accepts the enum; the admin summary groups by `device × tier × browser × precip`.
   Once about 20 phone readings exist the owner shares the `/api/admin/perf` summary; if the median phone
   frame rate with snow falling is more than 15 % below without, or any context loss was reported with snow
   falling, the owner sets `RAIN_PHONE_PARTICLES=0` (sky, wet ground and sound stay). `WEATHER_PHONE_PARTICLES=0`
   stays the instant off switch for both.
8. Movement, collision, building, snowmen, jumping, snowballs and the yeti never read rain.

**Files.** Edits: `shared/src/weather.ts` (shower rule, `wetnessAt`), `shared/src/config.ts` (`weather`
block lines), `shared/src/protocol.ts` (`wetness?`, `rainParticlesOnPhones?`), `shared/src/perfReading.ts`
(`precip?` + its validation), `server/src/weather/index.ts`, `server/src/env.ts` (`RAIN_ENABLED`,
`RAIN_PHONE_PARTICLES`), `server/src/http/admin.ts` (rain accepted in `parseWeatherAdminBody` per rule 3),
`server/src/http/perfReadings.ts` (summary grouping), `client/src/ui/perfReport.ts` (`precip` in the reading
and in the preview's field list), `client/src/net/weather.ts`, `client/src/world/{Snowfall.tsx,snowCover.ts,env.ts}`,
`client/src/audio/` (a new `rain.ts` plus one mount line where the snow/ambience bed is mounted),
`client/src/ui/panels/SettingsPanel.tsx` (`DisplaySection`: the label only), new `shared/test/showers.test.ts`,
new `scripts/e2e-rain.mjs`, `package.json` + `scripts/e2e-all.mjs`, `.env.example`, README (Weather and seasons:
"Rain"; the "Rain and snow weather are placeholders" line in Not verified removed; Phone readings: the new
field; env rows), `docs/DEPLOY.md` (how to switch phone rain off).

**Must not touch.** `client/src/world/Nature.tsx`, `MeadowDecor.tsx` (TW); the snow look (a before/after
screenshot comparison is acceptance).

**Protocol.** Optional payload fields above; `precip?` in the reading. No new message.

**Phone tier.** Same budget as snowfall: +1 draw call, ≤ 600 particles, no new program (the snowfall program's
source changes once; phones compile it lazily after 8 s). Wet ground: 0 calls, 0 programs, ≤ 1 colour upload
per 2 s.

**Acceptance.**
1. `showers.test.ts`: winter slots byte-identical to the pre-change function for 90 days of slots; showers in
   spring at the configured rate ±5 % over a year; `wetnessAt` wets and dries at the rates. `weather.test.ts`:
   spring/summer/autumn expectations updated on purpose (documented in the commit), winter ones unedited.
   `perfReadings.test.ts` extended (`precip` accepted, unknown values dropped, summary grouping).
2. `npm run e2e:rain` (port 2719; `WEATHER_FORCE=rain:0.8`, `SEASON_FORCE=spring`, `ADMIN_TOKEN`), twice,
   **five checks**:
   1. Desktop: streaks visible, count ≤ 2,400, frame calls within +1 of clear, `programs` equal to a snow run's.
   2. Pixel 7: nothing before 8 s, then ≤ 600; with `RAIN_PHONE_PARTICLES=0` (second start) none, while the wet
      ground and sky still apply; with `WEATHER_PHONE_PARTICLES=0` none.
   3. Admin → `clear`: particles gone after the ramp, `wetness` falls and the ground dries.
   4. Admin → `snow` then `rain`: no recompile (`programs` constant after the first precipitation); a snow
      screenshot matches the pre-change reference within the suite's pixel tolerance.
   5. A 12 m walk in rain ends at the same server position as in clear weather; zero console errors.

**Non-goals.** Puddles, splashes, reflections, thunder, lightning; real-world weather; adaptive quality.

**Regressions QA must watch.** `e2e:weather`, `e2e:snow`, `e2e:readings`, `e2e:winterlights`, `perf:baseline --tier phone|safe`.

---

### Brief DW — Disk watch, tidy-up and a world backup download (S-M, 2)

**Goal.** The owner can see how full the one 1 GB volume is, gets a log warning before it fills, can switch on
pruning of trivia nobody reads, and can download a consistent copy of the whole world to their own computer.
Owner Q2 adopted: no new service; a weekly download to the owner's computer, Fly's snapshots kept, extending
the volume decided only when the disk line passes 70 %.

**Rules.**
1. `GET /api/admin/disk` (admin token): `{ volume: { path, totalBytes, freeBytes, usedPct } | null,
   database: { driver, bytes }, tables: { name, rows, oldestTs: number | null }[], housekeeping: { pruneTriviaDays,
   pruneSessions, lastRunAt, lastPruned: { events, sessions } | null, nextRunAt } }`. Volume from
   `fs.promises.statfs(ENV.dataDir)` (null for `memory://` or the Postgres driver); database bytes from
   `persistence.databaseBytes()` (PGlite: the size of the data directory on disk; Postgres:
   `pg_database_size(current_database())`); rows per table by `COUNT(*)` with `MIN(ts|created_at)` where the
   table has one (table `world_events` column `ts`; `sessions` column `created_at`; `reports` column `ts`;
   `mail_notes` column `ts`; `activity_notes` column `created_at`; `build_pieces`: none).
2. **Warnings:** at boot and every 24 h, one log line `[disk] volume N % used (X MB of Y MB); database Z MB`;
   above `DISK_WARN_PCT` (70) the line is a warning; above 85 % an error line, every 6 h.
3. **Pruning (nightly at 04:00 UTC, batches of 500 rows, 50 ms apart, one at a time):**
   `PRUNE_TRIVIA_DAYS` > 0 → `DELETE FROM world_events WHERE significance = 0 AND ts < now − N days` (uses
   `world_events_ts_idx`; **no migration**); `PRUNE_SESSIONS` on → `DELETE FROM sessions WHERE expires_at <
   now − 30 days OR (revoked_at IS NOT NULL AND revoked_at < now − 30 days)`. Nothing else is ever deleted.
   `GET /api/admin/disk?dryRun=1` adds `{ wouldPrune: { events, sessions } }` without deleting.
4. **Backup:** `GET /api/admin/backup` (admin token; PGlite only): `persistence.dumpDataDir()` (PGlite's
   `dumpDataDir('gzip')`; the builder confirms it exists in the installed `@electric-sql/pglite` 0.6 before
   building, else stops and reports), sent as `application/gzip`,
   `Content-Disposition: attachment; filename="elsewhere-<UTC yyyymmdd-hhmm>.tar.gz"`. Refusals: 501 on the
   Postgres driver ("use pg_dump"); 409 while another backup runs; 503 when `os.freemem()` is below
   `databaseBytes × 2 + 150 MB` ("not enough free memory right now; try when fewer people are on"); 429 more
   than once per 10 minutes. Each attempt logs `[backup] <ok|refused reason> <bytes> <ms>` (no token, no IP).
5. Restore is documented in `docs/DEPLOY.md`: stop the server, unpack into a fresh `DATA_DIR` (or start PGlite
   with `loadDataDir`), start; the scripted check below proves it.
6. Never linked from the client; nothing new reaches any player.

**Files.** New: `server/src/persistence/housekeeping.ts`, `server/test/housekeeping.test.ts`,
`scripts/restore-check.mjs`. Edits: `server/src/persistence/index.ts` (`dumpDataDir?`, `databaseBytes` —
additive only), `server/src/http/admin.ts` (two routes appended), `server/src/env.ts` (`housekeeping` block),
`server/src/services.ts` (4.7 DW region), `shared/src/protocol.ts` (two API lines), `package.json`
(`"check:restore": "node scripts/restore-check.mjs"`; **not** in `e2e:all`), `.env.example`, README
(Moderation and admin: the two routes with curl examples; env rows), `docs/DEPLOY.md` ("After it is live":
reading the disk line, downloading a backup weekly, restoring, `fly volumes extend` as the owner's paid step).

**Protocol.** Two admin API paths. No C2S/S2C.

**Validation / access.** Admin token only (404 when `ADMIN_TOKEN` is unset, 401 when wrong — as every admin
route); the router's `rest` limit plus the backup's own 1 per 10 minutes; `dryRun` parsed strictly (`1` only).

**Phone tier.** None.

**Acceptance.**
1. `housekeeping.test.ts` (PGlite `memory://` and a temp-dir PGlite): significance-0 events older than N days
   pruned, significance ≥ 1 and newer kept; sessions rule; batches; off by default for trivia; dry run deletes
   nothing; the disk report's shape; warning thresholds (fake statfs); backup refusals (409, 503 with a fake
   `freemem`, 429, 501 on a fake Postgres driver); admin auth 404/401/200.
2. `npm run check:restore` (port 2722): start a production server in a temp `DATA_DIR`; seed through the real
   paths (a protocol client places 200 pieces, makes a home, posts a letter; seeded `world_events` to about
   200 MB via SQL in the test's own seeding step); download `/api/admin/backup`; record the server's peak RSS
   during the dump (must stay under 800 MB on the dev machine; report the number); start a **second** server
   on the unpacked copy; the same pieces (ids and positions), home and letter are there. Twice.
3. A `curl` without the token → 404/401; with it → 200 and a non-empty gzip.

**Non-goals.** Off-machine copies, scheduled uploads, any external storage (owner Q2); pruning anything
besides the two rules; a client UI.

**Regressions QA must watch.** `server/test/persistence.test.ts`, `server/test/admin.test.ts`, `server-integration`.

---

### Brief SF — Snowball fights (both players opt in) (M, 3)

**Goal.** While snow lies, players who **both** switched **Snow play** on can throw snowballs at each other:
a soft arc, a white puff, a "pff". No points, no health, no winner, no effect on anyone who has not opted in.
If three or more people really have a snowball fight, the Gazette may say so (place and count, no names).
Owner Q3 adopted: welcome, as proposed.

**Behaviour rules.**
1. **Opt-in (the adopted rule):** Snow play is **off by default** and per player. A throw is possible only
   when **both** thrower and target have it on. Switching it off works at once on the server. The client
   stores the choice (`settingsStore.snowPlay`, default `false`) and re-sends `C2S.snowPlay {on}` after every
   welcome; nothing is stored on the server (the flag lives with the session).
2. **Snow:** throwing needs `weather.gate().snowOnGround` (cover ≥ `CONFIG.weather.snowmanMinCover`) and
   `SNOWPLAY_ENABLED`.
3. **Where:** thrower and target in the same room instance, both `snowOutdoors` (not in a town interior —
   `interiorAt`; not inside a built enclosure — `enclosureAt(building.index, …)`; ground storey `level === 0`),
   distance ≤ `CONFIG.snowplay.range` (12 m) by **server** positions.
4. **Line of sight (cheap):** sample the segment every 1 m; blocked if a sample is inside a town building
   footprint (`protectedZoneAt(p)` with `kind === 'building'`), inside a built enclosure, or inside the
   collider box of any level-0 solid piece with `PIECES[kind].h ≥ 1.8` (walls, tall pieces). Low things
   (benches, crates, fences) do not block; snowballs arc.
5. **Blocks:** no throw when either player blocked the other (`moderation.isBlockedBetween`). The refusal text
   is the same neutral one as for a target who is not playing ("You can't throw a snowball at them right
   now."), reason `unavailable`, so a block is never revealed.
6. **Muted or banned:** a chat-muted thrower (`moderation.chatMutedFor(pid) > 0`) cannot throw (`muted`).
7. **Rate limits:** the `snowball` bucket per profile (≤ 20 a minute), at least `minIntervalMs` (1.5 s)
   between two throws of one profile, at most `perTargetPerMinute` (6) at one target profile per rolling
   minute; `snowPlay` bucket for the switch. Refusals send `S2C.rateLimited` and call `noteRateLimited`.
8. **The hit is decided at the throw:** on success the server broadcasts `S2C.snowball` (positions at the
   throw, `landsAt = at + snowballFlightMs(d)`) to that room. No dodging, no physics. The target gets nothing
   beyond the visual (a puff and a light dusting on their character for 2 s, client-only) and the sound.
9. **No persistence:** snowballs never touch pieces, snowmen, players' positions or anything stored. No
   scores, tallies, counters on profiles or leaderboards (rule 5: no currency).
10. **Who sees what:** everyone in the room sees snowballs fly (they are real throws between real players);
    only opted-in players can be targeted. The snowflake mark next to a name shows only that this person has
    Snow play on.
11. **Gazette:** when, within `fight.windowMs` (10 min) at one `locationAt` location, at least `minThrowers`
    (3) distinct profiles threw and at least `minPairs` (3) distinct thrower→target profile pairs hit, record
    once `memory.record({ kind: 'snowball_fight', actors: [], locationId, data: { count }, significance: 1 })`
    (`count` = distinct profiles who threw or were hit), at most one per location per hour. Throws in no
    location are not counted. Yeti flurries and throws at the yeti never count. Template:
    "A snowball fight broke out at {place}: {count} people." (place name only, never names).
12. **The invitation note:** the first time a snowball lands within 8 m of you while your Snow play is off,
    one toast: "Someone's playing in the snow — join in?" with **Snow play on**; once per browser
    (`client/src/ui/localState.ts`).

**Controls.**
- **Switch:** Settings → Controls & camera → **Snow play** toggle (every device), and, while snow lies, a
  small snowflake pill in the top bar (`TopBar` in `Hud.tsx`, after `OnlineCount`; `data-testid="hud-snowplay"`,
  `aria-pressed`). One tap toggles. It is in the top bar, not the thumb zone.
- **Desktop throw:** **F** (a new `'throw'` `InputAction` in `client/src/player/input.ts`) throws at the best
  target: among eligible targets (opted-in remote players in the roster within 12 m in the same space, and the
  yeti after YT), the nearest in the facing half (`dot > 0`), else the nearest. The player card gets
  **Throw a snowball** (`data-testid="pc-snowball"`) when both are playing and within range.
- **Phone throw button** (`client/src/player/TouchControls.tsx`, `data-testid="touch-snowball"`,
  `aria-label="Throw a snowball"`): 56 px round, same look as the jump button. **Fixed slot**, whether or not
  the jump button or action button is showing: portrait — 12 px to the **left** of the jump button's slot,
  bottoms level (its right edge at `--ew-touch-side + (96 − 56)/2 + 56 + 12` px from the right); landscape
  phones (`LANDSCAPE_PHONE` media query) — 12 px left of the jump slot (which is 12 px left of the action
  button), tops level. Shown only when touch controls show, playing, connected, `snowPlay` on, snow lies,
  not building, not seated, no panel, no player menu, and `snowTargets()` is non-empty. `onPointerDown` →
  `preventDefault`, `stopPropagation`, `swallowFollowUpClick(pointerId)`, throw (same selection as F).
  Visibility as a pure function `snowballButtonVisible(inputs)` next to `jumpButtonVisible`.
- At every viewport of rule 8 (section 3) the button passes `elementFromPoint` at its centre and the ≥ 8 px gap
  rule against the joystick, action button, jump button, camera buttons, toasts, chat preview and bottom nav,
  and is gone with the collapsed build strip and peek sheets.

**Files.** New: `shared/src/snowplay.ts`, `server/src/snowplay/index.ts`, `client/src/net/snowplay.ts`,
`client/src/world/Snowballs.tsx`, `shared/test/snowplay.test.ts`, `server/test/snowplay.test.ts`,
`client/test/snowballButton.test.ts`, `scripts/e2e-snowplay.mjs`. Edits: `shared/src/protocol.ts` (4.1 SF
lines), `shared/src/index.ts` (one line), `shared/src/config.ts` (`rateLimits.snowPlay`, `rateLimits.snowball`,
`snowplay` block), `shared/src/memory.ts` (append `'snowball_fight'`), `server/src/env.ts` (`SNOWPLAY_ENABLED`),
`server/src/services.ts` (4.7 SF region), `server/src/gazette/{templates,index}.ts` (one template, one
selection line, as `gathering_held`), `client/src/net/index.ts` (one import), `client/src/world/World.tsx`
(mount `<Snowballs />`), `client/src/game/WorldOverlay.tsx` (the snowflake mark on player labels only),
`client/src/player/input.ts` (`'throw'` action, KeyF), `client/src/player/TouchControls.tsx` (the button),
`client/src/ui/panels/PlayerCard.tsx` (one action), `client/src/ui/Hud.tsx` (`TopBar`: the pill),
`client/src/ui/panels/SettingsPanel.tsx` (`ControlsSection`: one `Toggle`), `client/src/state/settingsStore.ts`
(`snowPlay`), `client/src/ui/localState.ts` (`snowInviteShown`), `client/src/audio/sfx.ts` (one "pff"),
`client/src/ui/lib/format.ts` (one World Memory case), `package.json` + `scripts/e2e-all.mjs`, `.env.example`,
README ("Snow play" section under Weather and seasons; Controls rows for F and the button; env row),
`docs/ARCHITECTURE.md` (one section; the reconnection inventory row for `snowPlayers`).

**Must not touch.** `server/src/rooms/*` (route through the service hook: register `C2S.snowPlay` and
`C2S.snowball` in `onPlayerJoin` with `matchMaker.getLocalRoomById(ctx.roomId).onMessage`, the GA pattern),
`client/src/player/jumpState.ts`, the jump button's slot.

**Protocol.** `C2S.snowPlay {on}`, `C2S.snowball {target}`; `S2C.snowPlayers`, `S2C.snowball`,
`S2C.snowballResult` (4.1, 4.2). Roster: sent to a joiner on join, to the room on every change (≤ `rosterMax`
ids; a room has at most 50), and to a session on resync (4.7).

**Validation order for `C2S.snowball`** (first failure answers): joined + plain object + `target` well-formed
(`bad_request`) → `SNOWPLAY_ENABLED` and snow (`no_snow`) → thrower playing (`not_playing`) → muted
(`muted`) → rate limits (`rate_limited`) → target exists in this room / yeti present (`no_target`) → target
playing and no block (`unavailable`) → both outdoors (`indoors`) → range (`too_far`) → line (`line`).
`C2S.snowPlay`: joined + plain object + `on` boolean, `snowPlay` bucket.

**Phone tier.** `Snowballs.tsx`: one `InstancedMesh` (≤ 16 snowballs and puffs) with the **existing**
`solidMaterial` (`client/src/world/materials.ts`), created at the first `S2C.snowball`, never in the first
frame: +1 draw call while anything flies, 0 programs. Marks and buttons are DOM.

**Acceptance.**
1. `shared/test/snowplay.test.ts`: `snowOutdoors`, `snowballLineClear` (building footprint, enclosure, tall
   piece blocks; bench and fence do not), flight time.
2. `server/test/snowplay.test.ts` (fake ctx): every refusal in the validation order; blocks both ways with the
   neutral text; per-target and interval limits; switching off refuses the next throw at once; roster pushes;
   the Gazette rule (2 throwers → nothing; 3 throwers but 2 pairs → nothing; 3/3 → one event; a second within
   the hour at the same place → nothing; yeti throws never count); no event ever carries names.
3. `client/test/snowballButton.test.ts`: visibility rule; slot geometry from the CSS constants at the nine
   viewports (pure rectangle math, the jump-button test style).
4. `npm run e2e:snowplay` (port 2720; the suite's server env: `WEATHER_FORCE_COVER=0.6`, `SEASON_FORCE=winter`,
   `ADMIN_TOKEN`), twice, **five checks**:
   1. A (desktop) and B (Pixel 7) both opt in (A by Settings, B by the top-bar pill): A throws at B by the
      player card and by F; B throws with the touch button; both pages see each arc and puff (`snapshot().snowplay`
      events with equal ids).
   2. B switches Snow play off: A's next throw is refused by the server, and a forged `C2S.snowball` from A's
      socket too; no event reaches B.
   3. A blocks C (opted in): C's throws at A refused with the neutral text, A's at C too; the 7th throw at one
      target within a minute refused `rate_limited`; a throw from inside the Café and one from 13 m refused.
   4. Admin cover 0: every throw refused `no_snow`; the pill and the button are gone.
   5. Pixel 7: the button passes the geometry rules at all nine viewports; no snowball mesh before the first
      throw, ≤ +1 draw call while flying, `programs` unchanged; zero console errors.

**Non-goals.** Scores, teams, health, knock-back, dodging, snow piles, snowball inventory, throws at pieces,
throws by non-opted-in players, any effect indoors.

**Regressions QA must watch.** `e2e:jumpbutton` (touch cluster geometry), `e2e:phone`, `e2e:ui` (Settings,
cards), `e2e:acceptance` (Gazette / World Memory), `e2e:snow`.

---

### Brief YT — A wild snow yeti (M, 4)

**Goal.** In winter, while snow lies or falls, one big, shy, white yeti wanders the wild parts of the island:
the Woods, the way out to The Unknown, the Cove Meadow. It is a **creature of the world, never a player**.
Everyone sees the same yeti in the same place, because the server decides where it is and what it does. It
notices people who come near, waves back when you wave, may leave you a tuft of its fur as a keepsake, and
(with snow play) startles and kicks a flurry of snow back at whoever hit it with a snowball. It never blocks
anyone, never goes indoors or into anyone's home, and costs the same small amount whether 2 or 50 people are
on.

**It is never a player (rule set N).**
- N1. Not in `state.players`, not a Colyseus client, not in any player count: `OnlineCount`/`player-count`,
  `/api/health` `players`, AR's `/api/today` `onlineNow`/`visitors24h`, `/api/admin/players`, door presence,
  gathering attendance, the fountain's distinct people.
- N2. Never a Gazette actor or World Memory event: the yeti records **no** world events at all, and actions
  involving it (waves, keepsakes, snowballs at it, its flurries) record none either.
- N3. No map marker, no presence list, no player card, no chat, whisper, friend, block, mute or report as a
  player (the player card cannot open on it; `C2S.report`/`block` take profile ids and the yeti has none).
- N4. Its label is a **creature label**, not a player's: `WorldOverlay` gets an actor kind `'creature'`
  (`data-kind="creature"`): italic text "Snow yeti", no shirt-colour dot, a small "wild" badge (the keeper
  badge's style with its own word), shown only within `labelRange` (18 m) and never through a roof. Kept off
  the player label budget's priority (players' labels win overlaps).
- N5. Everything the UI says about it is true: the prompt "Wave · Snow yeti" shows only while the client's pose
  (from the server's leg) is within range; "The yeti waves back." only when the server set the `wave` mood for
  you; the keepsake text only when the item was added.

**Server authority and movement (rule set M).**
- M1. **One yeti for the whole world**, simulated once per process (like the weather), stepped from the room
  tick at most every `stepMs` (500 ms) process-wide (the first room's tick that finds the step due runs it;
  other rooms skip). Every room gets the same `YetiPayload`.
- M2. **Waypoints:** `YETI_WAYPOINTS` (12-20) and `YETI_EDGES` in `shared/src/yeti.ts`, placed by the builder
  in the Woods (`woods`), on the wild land between the Woods and The Unknown (outside the stone ring, ≥ 4 m
  from the arch), and on the Cove Meadow (`cove_meadow`), plus **two dens** (`kind: 'den'`): one at the far
  side of the Woods, one at the Cove Meadow's headland end. Unit-tested constraints: every waypoint satisfies
  `yetiSpotClear` (walkable at `radius` 0.8 in the default world; `interiorAt(p, 2) === null`;
  `protectedZoneAt(p, 4) === null`, i.e. ≥ 4 m from every town building and door apron; outside the location
  radius + 4 m of `town_square`, `cafe`, `general_store`, `residential`, `town_hall`, `workshop`,
  `waterfront`); `rest` waypoints are also ≥ 3 m from every `PATHS` segment (edge of its width); every edge
  passes `yetiLegClearStatic`; the graph is connected **or** each component has its own den (moving between
  components is a leave + arrive, rule M6).
- M3. **Legs:** from its node the yeti picks a random neighbour (server `Math.random`, injected for tests),
  never the one it just came from unless it is the only one. Before starting a leg the server checks it
  against **built pieces** too: every sample (each `sampleStepM`) must be `isWalkable(p, radius)` in the
  default collision world (which holds piece colliders) and have no piece within `pieceMargin` (3 m) —
  `building.index.query({minX:x-3,…})` non-empty fails it. A failing edge is skipped this time. Speed 1.3 m/s;
  `endAt = startAt + distance / speed`. At a `rest` waypoint it rests `restMs` (30-90 s, random); at a `roam`
  waypoint it pauses 2-6 s. Legs are straight; the payload is sent once per leg/mood change.
- M4. **It never blocks anything:** no collider, not in the collision world, not in placement validation, not
  in navigation grids; players walk through it as through keepers. It rests only at `rest` waypoints (off
  paths, away from doors). It never walks towards a player as a reaction, and never follows anyone.
- M5. **Out of interiors and homes:** guaranteed by M2/M3 (interiors and town buildings by the static test,
  every built piece — and therefore every player home, which is made of pieces — by the 3 m piece margin
  checked at each leg start). If someone builds where it stands, it finishes its current leg (it is not a
  collider, nothing is blocked) and the next leg is checked as usual.
- M6. **Stranded:** if no edge from its node is clear for `strandedMs` (10 min), or a forced move/goTo, it
  **sinks** into the snow over `sinkMs` (phase `leaving`, drawn as sinking, 1.5 s) and **rises** at a den whose
  spot is clear (phase `arriving`). If no den is clear it stays absent and retries every 10 minutes (one log
  line per hour).
- M7. **Restarts:** nothing is stored. At boot, if it should be present (rule P), it starts resting at a
  `rest` waypoint chosen by `hashString(seed + '|yeti|' + floor(now / 1 h))` (the weather seed), mood `rest`,
  phase `roaming`; clients reconnecting after the restart get the new payload with their welcome. Waves'
  cooldowns and "noticed" memory are memory-only and reset; keepsakes are in profiles and survive.

**Presence (rule P, `yetiShouldBePresent`).** `YETI_ENABLED` off → never. `YETI_FORCE=on|off` (or the admin
force) wins. Otherwise it **arrives** (rises at a den, walks out) when the weather service's season is
`winter` **and** (`snowOnGround` or `kind === 'snow'`), and **leaves** (walks to the nearest reachable den and
sinks) when the season is not winter, or when `snowGone` is true and it is not snowing. Between the two it
keeps its state (the gate's hysteresis). This follows how winter content is gated today (snowmen:
`snowOnGround` / `snowGone`). Year-round presence is not built (needs-owner item 4).

**Interactions (rule set I) — fun, harmless, validated, rate-limited.**
- I1. **Notices you:** in each step, for players at `level 0`, outdoors (`snowOutdoors`), within `noticeRange`
  (7 m) of its current pose and not noticed in the last `noticePerPlayerMs` (60 s): if it is walking or
  resting and no notice happened in the last `noticeGapMs` (20 s), it stops where it is (the leg is cut at its
  current pose), turns to face the nearest such player and goes `curious` for `noticeMs` (3 s), then carries
  on. Cost: ≤ 50 distance checks per room per step, bounded by `CONFIG.network.maxClientsPerRoom`.
- I2. **Wave:** `C2S.yeti {action:'wave'}`. Validation in order: joined + plain object + `action === 'wave'`
  (`bad_request`) → `yeti` bucket per profile (`rate_limited`, with `S2C.rateLimited` + `noteRateLimited`) →
  present and not `leaving` (`absent`) → waver at level 0 and outdoors (`indoors`) → server distance ≤
  `waveRange` (12 m) (`too_far`) → the yeti answered anyone in the last `waveGapMs` (4 s) or answered this
  profile in the last `wavePerProfileMs` (20 s) (`busy`, text "The yeti is looking at someone else."). On
  success: mood `wave` for `waveMs` (2.5 s) facing the waver (its leg is cut as in I1), and
  `S2C.yetiResult { ok: true, text: 'The yeti waves back.' }`. The client also plays the waver's own wave
  emote through the existing `actions.emote('wave')` (the existing `emote` limits apply). No chat line, no
  broadcast text.
- I3. **Keepsake:** on an answered wave within `keepsakeRange` (6 m), if the waver's profile does not hold
  `yeti_tuft`, it is added to `profile.inventory` (`ctx.saveProfile`, `S2C.profile`), and the result text
  becomes "The yeti waves back, and a tuft of white fur drifts down to you." with `keepsake: true`. Once per
  profile, ever (guests included; it is in their profile). No world event, no stat, nothing tradeable (rule 5).
  New `ItemId` `'yeti_tuft'` appended to `shared/src/world/items.ts`: name "Tuft of yeti fur", description
  "Soft, white and faintly cold. It never quite melts.", shape `'trinket'`, colour `#f2f4f7`. (Old tabs filter
  unknown ids out of Things: `SimplePanels.tsx` l.15.)
- I4. **Snowballs (after SF merges):** a player with Snow play on may target `{ kind: 'yeti' }` under SF's rules
  (snow, outdoors, 12 m, line, rate limits, mute; "playing" is checked for the thrower only). On a hit
  (`YetiSnowTarget.hit`): mood `startled` for `startledMs` (it shakes the snow off), and if the thrower is
  within `flurryRange` (10 m), still playing and outdoors, and no flurry happened in the last `flurryGapMs`
  (15 s), it kicks **a flurry of snow** back at that thrower only (`snowplay.flurry(ctx, sid, yetiPose)` →
  `S2C.snowball` with `from: 'yeti', flurry: true`, drawn as a spray). It never throws first, never at anyone
  who did not just throw at it, never at someone not playing, and none of this counts towards SF's Gazette
  rule. (This is a creature's reaction, not a "snowball fight against the town", which the proposals rejected
  as a simulated player: R13.)
- I5. **Footprints (client only, high tier):** while `snowCover ≥ snowmanMinCover`, the last 24 footprints
  along the walked part of its legs (every 0.9 m, computed from the payload on the client, render-only),
  shrinking with age by instance scale.
- I6. **No griefing through the yeti:** it has no collider, takes no orders, never moves towards players, can
  be waved at by everyone in turn (per-profile 20 s answer gap), its only directed reaction (the flurry) goes
  to the person who just threw at it and has opted in, and nothing it does is stored except a once-only
  keepsake in the actor's own profile.

**Sync: messages, not room state (and why).** `S2C.yeti` carries the current **leg** (from, to, start, end),
the facing, mood and phase. Clients compute the pose with `yetiPoseAt(payload, serverNow())`, so every client
shows the same position at the same server time. It is sent: to a joiner in `onPlayerJoin`; to every room
whenever the payload changes (new leg, mood, phase; typically once every 5-30 s; at most 2 per second
process-wide by construction: moods last ≥ 1.5 s); and to a session on resync (4.7). Why not a schema entry
like `KeeperState`: (a) it is one process-wide thing like the weather, not per room; (b) a position in the
schema would patch at 20 Hz to every client while it walks, where a leg is one ~250-byte message per change;
(c) it keeps `WorldState` and the full-state encode at join unchanged — the orchestrator's note that the
Colyseus encoder's 32 KB buffer is approached with about 60 players in a room makes any schema growth the
wrong place for it; (d) old tabs simply ignore an unknown message, while a schema change is a wire change.

**Client.**
- `client/src/net/yeti.ts` holds the payload; `yetiNow()` gives the pose.
- `client/src/world/Yeti.tsx` mounts nothing until the first payload with `phase !== 'absent'`, never in the
  first frame, and on `phone` not before `PHONE_DELAY_MS` (8 s, from `Snowfall.tsx`). Model
  (`client/src/world/yetiMesh.ts`): one merged low-poly geometry with vertex colours using the **existing**
  `solidMaterial`; `high`: ≤ 900 triangles, body + arms as two meshes (the arms swing for `wave`) = 2 draw
  calls, `castShadow` on; `phone`/`safe`: ≤ 500 triangles, one mesh (the wave is a whole-body rock), no
  shadow. Footprints (I5): one `InstancedMesh` (≤ 24) with `solidMaterial`, `high` only, +1 call. Gestures are
  transform-only (bob, lean, turn, sink). Zero new programs on every tier.
- Targeting (`client/src/player/interaction.ts`, `updateTargeting`): the yeti is a third candidate after
  interactables and players (score `d × (1 − bias × facing) + 0.8`, so things and people win), within 10 m
  and outdoors: `ui.setPrompt({ interactableId: 'yeti', label: 'Wave', name: 'Snow yeti' })`.
  `interactNow('yeti')` → `yetiActions.wave()` + `actions.emote('wave')`. E on desktop and the existing round
  action button on phones act on it: **no new phone button**.
- Click/tap (`client/src/player/picking.ts` `pickAt`: a `{ kind: 'yeti' }` pick at its render pose, anchors at
  1.0 m and 1.9 m, as keepers'; `PlayerSystems.tsx`: ≤ 10 m → wave; farther → `walkTo` a point 6 m short of it
  on the line towards it, then nothing more (it may have moved; the prompt then offers Wave).
- `WorldOverlay.tsx`: the creature label (N4). `client/src/audio/sfx.ts`: one soft low "hrrm" (existing synth)
  for `wave` and `startled`, positional, muffled indoors.
- Result toasts through the existing toast queue; `S2C.profile` already refreshes Things.

**Admin.** `GET /api/admin/yeti` → `{ payload, force, node, stranded, lastWaveAt }`;
`POST /api/admin/yeti { force?: 'on' | 'off' | null, goTo?: <waypoint id> }` (memory-only; `goTo` = sink at
its spot and rise at that waypoint, M6; unknown id → 400). Logged.

**Files.** New: `shared/src/yeti.ts`, `server/src/yeti/index.ts`, `client/src/net/yeti.ts`,
`client/src/world/Yeti.tsx`, `client/src/world/yetiMesh.ts`, `shared/test/yeti.test.ts`,
`server/test/yeti.test.ts`, `client/test/yetiClient.test.ts`, `scripts/e2e-yeti.mjs`. Edits:
`shared/src/protocol.ts` (4.1 YT lines), `shared/src/index.ts` (one line), `shared/src/config.ts`
(`rateLimits.yeti`, `yeti` block), `shared/src/world/items.ts` (one `ItemId` + its `ITEMS` entry, appended;
nothing else in `shared/src/world/*`), `server/src/env.ts` (`YETI_ENABLED`, `YETI_FORCE`),
`server/src/services.ts` (4.7 YT region), `server/src/http/admin.ts` (two routes appended),
`client/src/net/index.ts` (one import), `client/src/world/World.tsx` (mount `<Yeti />`),
`client/src/game/WorldOverlay.tsx` (the `'creature'` kind), `client/src/player/{interaction,picking}.ts`,
`client/src/player/PlayerSystems.tsx` (the yeti pick branch only), `client/src/audio/sfx.ts` (one sound),
`scripts/lib/server.mjs` (one default: `YETI_ENABLED=0` unless the caller's env sets it or `E2E_YETI=on`,
next to the weather default), `package.json` + `scripts/e2e-all.mjs`, `.env.example`, README ("The snow
yeti" section under Weather and seasons; env rows; Controls: Wave at the yeti), `docs/ARCHITECTURE.md` (one
section; the reconnection inventory row for `S2C.yeti`), `docs/screenshots/yeti/`.

**Must not touch.** `server/src/rooms/*`, `server/src/activities/*` (keepers), `client/src/player/TouchControls.tsx`
(no new button), the movement fixtures, `shared/src/world/*` beyond the one item.

**Protocol.** `C2S.yeti {action:'wave'}`; `S2C.yeti` (`YetiPayload`), `S2C.yetiResult`; `API.adminYeti`.
The message is registered per room in the yeti service's `onPlayerJoin` (`matchMaker.getLocalRoomById`, the
GA pattern).

**Phone tier.** As above: 1 draw call, ≤ 500 triangles, no shadow, no footprints, nothing before 8 s or in the
first frame, zero new programs; no new on-screen control (the existing action button shows "Wave").

**Acceptance.**
1. `shared/test/yeti.test.ts`: every waypoint and edge constraint of M2; graph connectivity or a den per
   component; `yetiPoseAt` (before/at/after the leg, standing); `yetiShouldBePresent` (every season, cover,
   kind, hysteresis, force, enabled).
2. `server/test/yeti.test.ts` (fake ctx, fake clock, seeded random, a test `PieceIndex`): legs never pass
   within 3 m of a piece or through an interior; a hut built across an edge removes that edge; stranded → sink
   and rise at a clear den; arrive/leave with the weather; restart picks the hashed rest waypoint; notice rules
   (range, gaps, level, indoors); every wave refusal in order; the per-profile and global gaps; the keepsake
   once; `S2C.yeti` count per minute bounded; sends go to every room; **no `memory.record` call ever** (spy);
   no session/player/profile is created; after SF: a snowball hit → `startled`, flurry only to the thrower,
   gap 15 s, never to a non-player.
3. `client/test/yetiClient.test.ts`: the targeting score order (thing > player > yeti), the creature label
   kind, tier budgets of the mesh (triangle counts of the built geometry).
4. `npm run e2e:yeti` (port 2721; the suite's server env: `YETI_ENABLED=1`, `YETI_FORCE=on`, `SEASON_FORCE=winter`,
   `WEATHER_FORCE_COVER=0.6`, `ADMIN_TOKEN`), twice, **six checks**:
   1. A (desktop) and B (Pixel 7): both see the yeti; at the same server time their `snapshot().yeti` poses
      agree within 0.3 m and with `GET /api/admin/yeti`'s payload; `player-count` reads 2 on both,
      `/api/health` `players` 2, `/api/today` `onlineNow` 2, admin players lists 2; its label has
      `data-kind="creature"`; no yeti entry on the map, in the Gazette or World Memory (admin compile).
   2. Admin `goTo` a rest waypoint; A walks within 6 m: the yeti goes `curious` facing A within 3 s and B sees
      the same `moodSeq`.
   3. A presses E at the "Wave · Snow yeti" prompt: mood `wave`, "The yeti waves back, and a tuft…", the tuft
      in Things; a second wave 25 s later: waves back, no second tuft; B taps the yeti from 20 m → walks closer,
      then the action button's "Wave" works; forged `C2S.yeti` from 30 m → `too_far`, from inside the Café →
      `indoors`, a burst → `rate_limited`.
   4. A builds a hut on an edge's line (protocol client, A's token): over 90 s every sampled yeti pose
      (admin GET each 2 s) is walkable, outside interiors and ≥ 3 m from every piece; A and B walk through it
      with no correction.
   5. Second server start without `YETI_FORCE` (`SEASON_FORCE=winter`, cover 0.6): present; admin cover 0 +
      weather clear → `leaving`, then `absent` and `C2S.yeti` refused `absent`; admin cover 0.6 → it arrives
      from a den; restart → present again at a rest waypoint, the same for A and B. Pixel 7: no yeti mesh
      before 8 s and the first present payload, +≤ 1 draw call, `programs` unchanged; zero console errors.
   6. (After SF merged.) A and B with Snow play on: A hits the yeti → `startled`, A alone gets a flurry, a
      second hit within 15 s gets none; C without Snow play is never targeted; the Gazette compile has no
      snowball fight from these throws.
5. Screenshots `docs/screenshots/yeti/`: the yeti in the Woods (desktop, day and night), waving (Pixel 7), its
   footprints (desktop), the creature label next to a player label.

**Non-goals.** More than one yeti; feeding, following, riding or taming it; it entering town; combat, health
or damage of any kind; yeti sightings in the Gazette, map or World Memory; a year-round yeti.

**Regressions QA must watch.** `e2e:snow`, `e2e:meadow`, `e2e:meadow2` (Cove Meadow), `e2e:arrival` (counts),
`e2e:gatherings` (attendance), `e2e:acceptance` (Gazette), `e2e:jumpbutton` (action button prompt), the load
test (`load-clients`: the yeti step must not show in the event-loop p99).

---

## 6. Shared files (re-derived for `912145f`)

| File | Briefs (merge order) | Regions / rule |
|---|---|---|
| `shared/src/protocol.ts` | VR, TD, TW, RA, SF, YT (DW: API lines) | 4.1: names appended at the end of `C2S`/`S2C`/`C2SPayloads`/`S2CPayloads`/`API` in merge order; optional fields appended to `WelcomePayload`, `HealthResponse`, `WeatherPayload`. Keep every line. |
| `shared/src/config.ts` | TD, RA, SF, YT | `rateLimits` one line each after `gathering`; RA edits the `weather` block; SF `snowplay` and YT `yeti` blocks after `gatherings`. |
| `shared/src/index.ts` | SF, YT | one `export *` line each, appended. |
| `shared/src/weather.ts` | TW, RA | separate appended functions; TW first; RA keeps winter byte-identical. |
| `shared/src/memory.ts` | SF | one kind. |
| `shared/src/perfReading.ts` | RA | `precip?` only. |
| `shared/src/world/items.ts` | YT | one appended item. |
| `server/src/services.ts` | DW, SF, YT | 4.7 regions; `hooks` keeps every element in the stated order. |
| `server/src/env.ts`, `.env.example`, README env table | VR, TW, RA, DW, SF, YT | own block / rows each. |
| `server/src/http/admin.ts` | TW (`phase` in `parseWeatherAdminBody`), RA (rain in it), DW (two routes), YT (two routes) | TW then RA edit the same parser function (different fields); routes appended at the end of the router in merge order. |
| `server/src/http/api.ts` | VR | health field. |
| `server/src/http/perfReadings.ts` | RA | summary grouping. |
| `server/src/weather/index.ts` | TW, RA | TW first; different fields of `evaluate` and `weatherChangeKey`. |
| `server/src/gazette/{templates,index}.ts` | SF | |
| `server/src/building/index.ts` | TD | `takeDownSeasonal` + its registration only. |
| `server/src/index.ts` | VR (`Cache-Control`), LO (guard log lines) | different statements. |
| `server/src/rooms/WorldRoom.ts` | VR | the one welcome field (R9). |
| `server/src/persistence/index.ts` | DW | additive methods only. |
| `client/src/ui/Hud.tsx` | VR (`UpdatePill` in `TopBar`), SF (snow pill in `TopBar`) | one element each; VR's before `ConnectionPill`, SF's after `OnlineCount`. |
| `client/src/ui/panels/SettingsPanel.tsx` | RA (`DisplaySection` label), SF (`ControlsSection` toggle) | different functions. |
| `client/src/state/settingsStore.ts` | SF | `snowPlay`. |
| `client/src/ui/localState.ts` | SF | `snowInviteShown`. |
| `client/src/ui/panels/PlayerCard.tsx` | LO (item 5, only if the evidence leads there), SF (one action) | LO first; different elements. |
| `client/src/game/WorldOverlay.tsx` | LO (label shields), SF (snowflake mark), YT (`'creature'` kind) | merge order LO, SF, YT; different functions/branches; keep all. |
| `client/src/player/TouchControls.tsx` | SF | the snowball button. |
| `client/src/player/input.ts` | SF | `'throw'` / KeyF. |
| `client/src/player/{interaction,picking}.ts`, `PlayerSystems.tsx` | YT | the yeti candidate, pick and tap branch only. |
| `client/src/net/index.ts` | SF, YT | one import line each. |
| `client/src/net/connection.ts` | VR | welcome comparison, `protocol_mismatch` branch. |
| `client/src/net/weather.ts` | TW, RA | TW first; different fields. |
| `client/src/world/World.tsx` | SF, YT | one mount line each. |
| `client/src/world/snowCover.ts`, `Terrain.tsx` | TW, RA | TW owns the combined colour function; RA adds the `wetness` input. |
| `client/src/world/{Snowfall.tsx,env.ts}` | RA | |
| `client/src/world/{Nature,MeadowDecor}.tsx` | TW | |
| `client/src/audio/sfx.ts` | SF, YT | one sound each, separate functions. RA adds its own file. |
| `client/src/ui/lib/format.ts` | SF | one case. |
| `client/src/ui/PerfPrompt.tsx`, `client/src/ui/perfReport.ts` | LO (one attribute), RA (`precip`) | different places. |
| `client/src/build/{BuildUi.tsx,actions.ts}` | TD | |
| `scripts/e2e-readings.mjs` | LO | check 6 appended. |
| `scripts/lib/server.mjs` | YT | one default line. |
| `scripts/lib/guestTokens.mjs` (new) | LO | |
| `package.json`, `scripts/e2e-all.mjs` | VR, TD, LO, TW, RA, SF, YT (DW: `check:restore` in `package.json` only) | one line each, after `leftovers`, in port order; keep every line. |
| `README.md`, `docs/ARCHITECTURE.md`, `docs/DEPLOY.md` | all | own sections / rows / paragraphs only; the ARCHITECTURE reconnection inventory table gets one row each from SF and YT. |

No two briefs edit the same function, apart from `parseWeatherAdminBody` (TW, then RA: different fields),
the `TopBar` JSX (one element each), the `WorldOverlay` label update (LO, SF, YT: separate branches) and the
`hooks` array in `services.ts` (one element each).

---

## 7. QA plan for the combined tree

1. **Gate per merge** (orchestrator): typecheck, `npm test`, the merging brief's suite twice, the suites in
   its "Regressions QA must watch", `perf:baseline` default against the committed reference.
2. **After all eight (combined runs):**
   - `e2e:all` (weather, festive and yeti off by the harness).
   - `e2e:all` with `E2E_WEATHER=on E2E_YETI=on SEASON_FORCE=winter WEATHER_FORCE=snow:0.8 WEATHER_FORCE_COVER=0.6 FESTIVE_FORCE=on YETI_FORCE=on`:
     every suite still passes with snow, the yeti roaming and the snowball pill showing (Snow play stays off
     by default, so no suite is affected by throws).
   - `e2e:all` once more with `E2E_WEATHER=on SEASON_FORCE=spring WEATHER_FORCE=rain:0.8` (RA): every suite
     passes in the rain.
   - `server-integration`, `smoke-two-clients`, `e2e-player`, `e2e-ui` (with `--with-ui`).
   - Load: `load-clients.mts --clients 40` and `--clients 50` (LO's token path) with the yeti forced on and
     snow lying: 0 corrections; the yeti step, SF's handlers and DW's housekeeping timer do not show in the
     event-loop p99 (`/api/admin/build/stats`); `S2C.yeti` messages per client per minute ≤ 12 (count on one
     bot).
   - `perf:baseline --tier phone|safe`: no new programs; draw calls in the default views unchanged (the yeti is
     not in the default views; the snow pill and buttons are DOM).
   - `npm run check:restore` once on the combined tree.
   - Movement fixtures and `worldDataHash` unchanged: `git diff 912145f -- shared/src/world shared/test/fixtures server/test/fixtures`
     shows only YT's `items.ts` lines.
3. **Abuse probes (scripted with protocol clients and `curl`; record each result):**
   - **`C2S.buildTakeDown` (TD):** junk payloads (array, null, string, `reqId: 'x'`, 10 KB object); from a
     profile with no festive pieces; from C against A's pieces (none removed); 3 calls in 30 s (`rate_limited`);
     41 festive pieces (40 removed, 1 skipped); a piece someone sits on; a festive piece with another
     profile's piece on it; while the session is build-banned (mirrors `remove`, R7).
   - **`C2S.snowPlay` (SF):** non-boolean `on`, arrays, missing; 10 toggles in a second (bucket); before join
     (ignored).
   - **`C2S.snowball` (SF):** every refusal of the validation order from a protocol client; targets: unknown
     session, own session, a session in another room, a non-playing session, a blocked pair both ways
     (identical neutral text, no event to the target), `{kind:'yeti'}` with the yeti absent; positions:
     indoors (Café, a built hut, upstairs), 12.1 m, through the Town Hall; muted thrower; 100 throws in a
     minute (≤ 20 accepted, ≤ 6 at one target); 3 throwers with only 2 pairs (no Gazette); auto-mute on repeated
     rate limiting still triggers.
   - **`C2S.yeti` (YT):** junk payloads, unknown actions, `action: 'wave'` with extra keys (ignored), from 13 m,
     from inside, upstairs, while absent and while leaving; 2 profiles alternating waves (each answered at most
     once per 20 s); 50 waves in a minute (rate limited, keepsake once); a guest gets the tuft, re-joins with
     the same token: still one tuft.
   - **REST:** `GET /api/admin/disk`, `GET /api/admin/backup`, `GET/POST /api/admin/yeti` without a token, with
     a wrong one, with `ADMIN_TOKEN` unset (404); `POST /api/admin/yeti` with `goTo` unknown, `force: 'maybe'`,
     arrays; two backups at once (409); backup twice in 10 min (429); `dryRun=yes` (400 or ignored, as ruled:
     only `1` counts). `/api/health` `buildId` present and no other new field. `ADMIN_TOKEN` grepped across
     `client/dist`, every response body and a session's WebSocket frames: absent.
   - **Never a player (YT N1-N3):** with the yeti present and two players: every count surface reads 2; the
     admin players list, `/api/today`, gathering attendance (a gathering at the Cove Meadow with one real player
     and the yeti next to them records nothing), the Gazette compile and `GET /api/memory` contain nothing about
     the yeti; `C2S.report`/`block` with `'yeti'` as a target id are refused by the existing validation.
4. **Phone checks in emulation:** at the nine viewports of rule 8: the touch cluster with the action button
   ("Wave · Snow yeti" showing), the jump button and the snowball button all present: ≥ 8 px apart, nothing
   over the joystick, camera buttons, toasts, chat preview or bottom nav; the top bar with the update pill and
   the snow pill both showing at 360×800 and 863×360; one prompt toast at a time (the readings prompt with the
   snow invitation note); no label under the readings prompt (LO).
5. **Screenshots review:** `docs/screenshots/{seasons,yeti}/`, a rain view on desktop and Pixel 7, a snowball
   arc on Pixel 7, the take-down button in the remove panel.

**Cannot be verified here** (to go into README "Not verified" by the briefs and QA):
- real phones: the snowball button's reach next to the jump and action buttons; rain streaks' cost on the
  owner's Pixel (the readings rule decides); the yeti's look and frame cost on a real GPU;
- WebKit / iPhone Safari: the entry-module URL VR relies on (expected to behave as in Chromium; not seen), the
  top-bar pills' layout;
- a hosted Postgres: DW's `databaseBytes` and pruning SQL on `pg`, and the backup (refused there by design);
- a backup and restore of the **live** world on the Fly volume (only the scripted local restore is run here);
- real snowball fights among real players and whether the Gazette line ever fires (needs people).

---

## 8. Rulings

Questions put to the owner in `cycle-09-proposals.md`, quoted, with the adopted answer (the owner: "As far as
questions, I'll go with your recommendations"):

| # | Question (verbatim) | Adopted answer (the recommendation, verbatim) |
|---|---|---|
| R1 | "**Rain on phones.** Rain stage 1 uses the same phone rules and budget as falling snow. Once phone readings (PR) arrive, may the builder see a summary of them, and should phones get falling rain if snowfall costs them little?" | "*Recommended: yes. Share the `/api/admin/perf` summary once there are about 20 phone readings. Phones get falling rain by default unless snowfall costs a median phone more than 15 % of its frame rate or caused any context loss; in that case phones get the grey sky, the wet ground and the sound but no streaks. `WEATHER_PHONE_PARTICLES=0` stays your instant off switch.*" — built as RA rule 7. |
| R2 | "**Copies of the world.** Today the only copies are Fly's daily volume snapshots. Do you want copies kept anywhere else, and may the volume be extended if it fills (`fly volumes extend` costs money)?" | "*Recommended: no new service. Use DW's backup download to your own computer about once a week, keep Fly's snapshots, and decide on extending the volume only when DW's disk line passes 70 %.*" — DW as written; `DISK_WARN_PCT` 70. |
| R3 | "**Snowball fights.** It would be the first thing one player can do *to* another, even in fun. Is that welcome in Elsewhere?" | "*Recommended: yes, as proposed: both players must switch Snow play on themselves, it is off by default, blocking and muting stop it, and there are no scores.*" — SF rules 1, 5, 6, 9. The owner also said "let's definitely do the snowball fights". |
| R4 | "**Currency (D4), the promised revisit.** You asked to revisit after a few weeks of real players." | "*Recommended: not yet. Revisit at the next cycle, once in-game moderation (MO) and gatherings (GA) have been used by real players for a few weeks, so we can see whether people are around enough for trade to mean anything.*" — no brief adds anything currency-like. |

Judgment calls made in this vetting (each **mine**, reversible unless a binding rule says otherwise):

| # | Decision | Reason |
|---|---|---|
| R5 | Slate = VR, TD, TW, RA, DW (recommended) + SF (owner) + YT (owner) + LO (leftovers, one brief) | The owner's decision; the leftovers are small and share no product surface with the others. |
| R6 | **TD reshaped:** the "holidays are over; take them down?" note, "Keep them" and its `world_kv` flag are removed. Only an owner-pressed, two-tap **Take down my holiday pieces (N)** button in remove mode remains, all year, when you own any | The owner's standing decision: pieces stay, owners remove them themselves, "it could be kind of funny if they end up leaving them". A reminder nags; a button the owner presses is just a faster way to do what they may already do. Nothing ever comes down by itself. |
| R7 | TD mirrors exactly what `remove` does for build-banned profiles (confirmed by the builder) | Taking down your own pieces must not be more or less permitted than removing them one by one. |
| R8 | TD counts locally on the client; its own result message | The client already holds all pieces with owners; `BuildResultPayload.action` stays untouched for old tabs. |
| R9 | VR: build id = the entry chunk's hashed file name; `buildId` on the welcome via **one** line in `WorldRoom.ts` (the cycle's only `rooms/*` edit); `protocol_mismatch` → reload screen instead of a `minClientProtocol` field | No git in the Docker image; the join already refuses a protocol mismatch; a one-line optional field is less risk than another channel for the welcome. |
| R10 | LO: load scripts use cached, server-paced guest tokens; no server knob | "a supported way to run (not a production bypass)". |
| R11 | LO: the matchmake guard logs how many listeners it wrapped and errors on zero; a test pins the checked Colyseus version | The lockfile pins 0.18.30; the risk is an upgrade, which the test catches. Failing the boot would turn a check into an outage on one machine. |
| R12 | LO: labels hide under elements marked `data-label-shield` (the readings prompt only) | The smallest fix of a cosmetic overlap; nothing per frame. |
| R13 | YT: the yeti reacts to a snowball with a **flurry back at the thrower only**, never first, never counted | The proposals rejected "snowball fights against keepers or the town" as simulated players. A creature startled into kicking snow at the one person who just hit it — who opted in — is a world reaction, not a pretend opponent; it is never counted as play or activity. |
| R14 | YT is winter-only, gated like snowmen (`snowOnGround`/`snowGone`, or snowing) | Matches how winter content is gated today; a yeti in a summer meadow would be odd. Needs-owner item 4. |
| R15 | YT syncs by messages carrying a leg, not by room state | One process-wide creature; one message per change instead of 20 Hz patches; no growth of the full-state encode (the 32 KB encoder note); old tabs ignore it. |
| R16 | YT waypoints in the Woods, towards The Unknown and on the Cove Meadow; two dens; legs re-checked against pieces with a 3 m margin at every leg start | Wild parts only; homes are pieces, so the margin keeps it out of every home and garden without reading the homes service. |
| R17 | YT keepsake: a "Tuft of yeti fur" added once per profile to the existing collection | A harmless, true memento ("drop a harmless keepsake"); no migration (profiles already store `inventory`); no stats, no trade, no event. |
| R18 | YT interactions: notice, wave (with keepsake), snowball reaction (after SF), footprints | Fun and harmless; each server-validated and rate-limited; nothing lets one player act on another through it. |
| R19 | YT label: a `'creature'` kind with a "wild" badge, ≤ 18 m | Visibly not a player and not a keeper. |
| R20 | SF phone throw button in its own fixed slot left of the jump slot; the switch as a top-bar pill, not a thumb-zone button | The thumb cluster keeps one learned position per button; the switch is used rarely. |
| R21 | SF refusal for a blocked pair uses the same neutral text as "not playing" | Never reveal a block. |
| R22 | SF line of sight: town building footprints, built enclosures and tall solid pieces only | Cheap and good enough: a snowball arcs over benches and fences. |
| R23 | SF Gazette: place and count, no names, significance 1 | As GA's `gathering_held`. |
| R24 | DW: pruning of expired sessions on by default; trivia pruning off by default | Expired sessions can never be used again; trivia pruning changes what history holds, so the owner switches it on. |
| R25 | DW backup refuses below `databaseBytes × 2 + 150 MB` free memory | PGlite's dump is built in memory; a 1 GB machine with players on must not be pushed over. |
| R26 | Merge order VR, TD, LO, TW, RA, DW, SF, YT; all start in parallel; RA after TW; YT after SF | Section 1. |
| R27 | New suites on ports 2716-2721 and 2723, restore check on 2722 | All free (section 4.6). |
| R28 | No migration anywhere | `world_kv`, the profile `inventory`, memory and the existing `world_events_ts_idx` cover every need. |

## 9. Needs owner (short list)

Building starts now on the assumptions below; none blocks a builder.

1. **Phone rain after readings (R1, adopted).** When there are about 20 phone readings, share the
   `/api/admin/perf` summary (it will now be split by `precip`). If snow falling costs a median phone more than
   15 % of its frame rate, or any context loss was reported with snow, set `fly secrets set RAIN_PHONE_PARTICLES=0`.
   *If you say nothing:* phones get rain streaks by default; `WEATHER_PHONE_PARTICLES=0` remains your
   instant off switch.
2. **Weekly backup (R2, adopted).** Download `GET /api/admin/backup` to your computer about once a week
   (`docs/DEPLOY.md` will have the one-line `curl`). Extending the volume costs money and stays your call when
   the disk line passes 70 %. *If you say nothing:* nothing leaves the machine; Fly's snapshots stay as they are.
3. **Trivia pruning.** Off by default. My recommendation: leave it off until the disk line shows `world_events`
   is a large share, then set `PRUNE_TRIVIA_DAYS=180`. *If you say nothing:* off.
4. **The yeti's season.** Built as winter-only, appearing while snow lies or falls (R14). *Recommendation:*
   keep it so. *If you say nothing:* winter-only. A year-round yeti would be a later, small change.
5. **The yeti's snowball reaction (R13).** It kicks a flurry back only at someone who just hit it with Snow
   play on. *Recommendation:* keep it. *If you say nothing:* built as described; it can be switched off later
   by removing one wiring line.
6. **Deploying** stays your step (`fly deploy`); VR should be in the first deploy of the cycle. A real-device
   check on your Pixel after deploy: rain (from 1 March, or forced), the snowball button next to the jump
   button, and the yeti.

Reversible calls you may change at any time: the yeti's speed, ranges and gaps (`CONFIG.yeti`), the snowball
limits (`CONFIG.snowplay`), the take-down cap of 40, the 30-day session margin, the shower chance. Nothing in
this cycle costs money, needs an external service, removes anything you asked for, or adds a currency.
Holiday pieces stay until their owners take them down, and nothing reminds anyone to.
