# Cycle 09 — Vetting decisions: after the holidays, the thaw, spring rain, safer deploys

Date: 2026-12-04. Base: `5f2c464` on `ccr-f9fce3a0-enahy8` ("Merge branch 'cycle8-pr2'"), with all of cycle 08
merged (QL, FT, JB, RS, MO, PR, GA, AR and the follow-ups ql2, ql3, ft2, jb2, mo2, ip, ip2, pr2). The proposals
(`cycle-09-proposals.md`) were written on `b9debe0`, **before** any of cycle 08 landed; every candidate below was
re-checked against `5f2c464`. This was a read-only pass: nothing was built, tested or launched. The file is written
to be read cold: a builder needs nothing else apart from the code.

**Decision authority.** The owner delegated the decisions to the committees. The four owner questions in the
proposals are settled here as rulings (section 8, R1-R4), each marked *reversible committee call, owner may
overturn*, and each designed so that overturning it is a switch or a small follow-up, not a rewrite.

Checked:
- `docs/ideas/{README,backlog,cycle-08-decisions,cycle-08w-decisions,cycle-09-proposals}.md`, `fly.toml`,
  `Dockerfile`, `.dockerignore`, `docs/DEPLOY.md` (Backups), `package.json`, `scripts/e2e-all.mjs`,
  `scripts/lib/server.mjs` (`weatherDefaults`), `scripts/perf-baseline.mjs`, every `scripts/e2e-*.mjs` port default;
- shared: `weather.ts`, `config.ts` (`weather`, `rateLimits`, `protocolVersion`), `protocol.ts` (`C2S`, `S2C`,
  `WelcomePayload`, `HealthResponse`, `BuildRemovePayload`, `BuildResultPayload`, `PieceView`, `WeatherPayload`),
  `perfReading.ts`, `building/{catalog,helperRules,validate}.ts` (read only);
- server: `env.ts`, `services.ts`, `index.ts` (static serving), `rooms/WorldRoom.ts` (`onAuth`, read only),
  `weather/{index,timeSync}.ts`, `building/index.ts` (`routeMenuOrders`, `remove`, `adminRemove`),
  `http/{api,admin,addressLimits,clientIp,perfReadings}.ts`, `persistence/{db,index,migrations}.ts`,
  `gatherings/index.ts`, `gazette/index.ts`, `memory/today.ts`, `auth/index.ts` (session expiry);
- client: `net/{connection,weather,rateLimit,rest}.ts`, `vite.config.ts`, `ui/{Hud,ErrorScreen,TodayCard,
  promptSlot,localState,perfReport,PerfPrompt}.ts(x)`, `ui/panels/{SettingsPanel,PlayerCard}.tsx`,
  `state/settingsStore.ts`, `build/{BuildUi,actions}.ts(x)`, `world/{Snowfall,snowCover,Terrain,Nature,env}.ts(x)`,
  `audio/ambienceMix.ts`;
- the installed `@electric-sql/pglite` 0.6.0 type declarations (`dumpDataDir`, `loadDataDir`), read from the
  QA worktree's `node_modules` (read only).

Sizes are for one builder: **S ≤ 1.5 builder-days, M 2-4.** Each brief has at most one suite of ≤ 5 checks
(desktop + Pixel 7 touch through `launchBrowser`; DW's suite is server-only). Builders run only typecheck, unit
tests, their own suite (twice in a row) and anything their acceptance names; keep CPU use modest (one browser
suite at a time).

**No migration in the whole cycle** (#8 stays free). Every brief fits `world_kv`, memory, existing tables or the
browser's own storage.

---

## 1. Summary

| Code | Name | Size | Merge slot | Can start | Must wait for |
|---|---|---|---|---|---|
| **VR** | "Elsewhere was updated": reload pill after a deploy, and an honest stop on a protocol change | S (1.5) | 1 | now | — |
| **TD** | Taking down the holiday pieces | S (1.5) | 2 | now | — (should be deployed before 7 January) |
| **DW** | Disk watch, tidy-up and a world backup download | S-M (2) | 3 | now | — |
| **TW** | The thaw: the land follows the seasons (owns the interface commit **SW-0**) | M (3, of which SW-0 ≈ 0.5) | 4 | now | — (ships SW-0 within its first half day) |
| **RA** | Spring showers: rain, stage 1 (plus the phone-readings `precip` field) | M (3.5) | 5 | **on SW-0** | branches from SW-0's hash; merges after TW |

Total ≈ 11.5 builder-days. **VR, TD, DW and TW start in parallel from `5f2c464` now. RA branches from TW's
interface commit SW-0** (section 4.1) as soon as the orchestrator hands out its hash; before that RA may only
prototype in files SW-0 does not touch (`client/src/audio/*`, `shared/src/perfReading.ts`, the shader text in
`Snowfall.tsx`) and must rebase that work onto SW-0. Merge order is the slot order. Every builder merges the
integration branch into theirs before finishing and re-runs typecheck, unit tests and their suite after that merge.

**Rejected / parked from the recommended slate:** **SF** (snowball fights) is **parked** to next winter (R3,
section 9). The held candidates SG, AL, HI, KS stay held (section 9). Currency stays out (R4).

**Changes to the proposals' slate and order, and why:**
- **SF parked**: capacity (the slate is 11.5 days without it, 14.5 with it), a useful window of about six weeks
  after it could ship, and the first player-to-player action arriving before in-game moderation (MO) has been used
  by real players. See R3.
- **DW moves from slot 5 to slot 3**: it touches no client file and nothing TW/RA touch except `server/src/env.ts`
  (own block); merging it early gets the disk numbers in front of the owner sooner.
- **TW and RA share an interface commit SW-0** (TW's first commit): the season phase function, the new optional
  payload fields, the client weather store fields and the generalised ground painter. RA builds on it instead of
  editing the same functions in parallel.
- **VR drops `minClientProtocol`** (the server already refuses any other `protocolVersion`) and instead fixes a real
  defect: a protocol mismatch on an automatic rejoin retries for ever (section 2, VR).
- **TW shrinks**: no extra instances at all (no snowdrop/crocus/blossom meshes). Seasons are shown by recolouring
  existing templates' vertex colours on the CPU, hiding or thinning the existing wildflower meshes, and tinting the
  ground through the existing painter. Zero new triangles, programs or draw calls.
- **RA grows by 0.5 day**: it adds an optional `precip` field to the phone readings, because today's readings
  cannot tell a snowy frame from a clear one, so the committee's "15 %" rain-on-phones rule could never be checked
  (R1).

---

## 2. What changed since the proposals (item by item)

Marks: **needed** = still needed as proposed; **done** = already in the tree (cited); **changed** = still needed
but the brief below differs from the proposal.

### Cycle 08 changes that bear on this slate (all merged at `5f2c464`)
| Area / file | What cycle 08 changed | Affects |
|---|---|---|
| `client/src/ui/Hud.tsx` | `Toasts()` now mounts `<PerfPrompt />`, `<GatheringToast />`, `<KeepPlaceToast />` after `<GfxNotice />` (PR, GA, AR); `ControlsHint` hosts AR's `<TodayCard />` (l.518); `TopBar`/`ConnectionPill` (l.114-150) unchanged | VR (TopBar), TD (Toasts) |
| `client/src/ui/promptSlot.ts` (new, PR) | One custom prompt toast at a time: `PromptId = 'gathering' \| 'keepPlace' \| 'perfReading'`, priorities 0/1/2 | TD (adds `'takeDown'`) |
| `client/src/ui/localState.ts` | `UiPrefs.keepPlaceShown` (AR), persisted, "written when shown" | TD (same pattern) |
| `client/src/ui/panels/SettingsPanel.tsx` | JB jump toggle in `ControlsSection`; MO `ModerationSection`; PR `PerformanceLine` + preview in `DisplaySection` (l.111-156, the "Falling snow" toggle at l.155) | RA (label), SF |
| `client/src/state/settingsStore.ts` | JB `controls.showJumpButton`; `snowfall` (08w) unchanged | RA (none: label only) |
| `client/src/ui/panels/PlayerCard.tsx` | MO moderator actions (+133 lines) | SF (parked) |
| `client/src/player/TouchControls.tsx` | JB jump button, jb2 "a press never also clicks the UI it opens" | SF (HUD crowding), VR/TD placement checks |
| `client/src/build/BuildUi.tsx` | MO's moderator removal button in `SelectedCard` (+25) | TD (remove-mode panel, different component) |
| `server/src/building/index.ts` | RS `resendMenuState` (+38); `routeMenuOrders` (l.738-752) is still the service-hook routing pattern | TD |
| `server/src/weather/index.ts` | RS `onResync` + `timeSyncHandler` (+31); `evaluate`/`weatherChangeKey` unchanged | TW, RA |
| `server/src/env.ts` | MO `parseModeratorProfiles`, GA `gatheringsEnvFrom`, PR `perfReadings` blocks; `version` still `npm_package_version ?? '0.1.0'` (l.210) | VR, TW, RA, DW |
| `server/src/services.ts` | MO + GA created; `hooks: [moderation, chat, collective, interactions, building, homes, activities, letters, weather, moderators, gatherings]` (l.112) | DW |
| `server/src/http/admin.ts` | MO `GET /api/admin/moderators`, PR `GET/DELETE /api/admin/perf` (l.240-262) | DW, TW, RA |
| `server/src/http/{clientIp,addressLimits}.ts` (ip, ip2) | Per-IP keys from `Fly-Client-IP` / the proxy's own `X-Forwarded-For` entry (`TRUST_PROXY=1` in `fly.toml`); per-address `matchmake` bucket (60, 1/s) and the `auth` bucket (10, 0.2/s) shared by guest creation on REST **and** tokenless joins | VR (mass reload after a deploy), DW (admin routes keyed by real IP) |
| `server/src/http/perfReadings.ts`, `shared/src/perfReading.ts` (PR) | Readings in a `world_kv` ring (≤ 2,000, 90 days); `summarize` groups by device × tier × browser only; **no field says whether snow was falling** | RA (adds `precip`), R1 |
| `server/src/gatherings/index.ts` (GA) | Gatherings in `activity_notes` (board `gatherings`) + one `world_kv` RSVP row each, deleted when the gathering ends (l.276-283); the `activity_notes` rows are never deleted | DW (reports sizes) |
| `client/src/world/*`, `client/src/net/connection.ts`, `client/vite.config.ts`, `shared/src/weather.ts` | **Unchanged** by cycle 08 (`git diff b9debe0 5f2c464` empty for them) | TW, RA, VR: the proposals' reading of these files still holds |

### VR
| Item | Mark | Evidence / change |
|---|---|---|
| Build id compiled into the client | **needed, changed** | `client/vite.config.ts` defines only `__SERVER_PORT__`. The Docker build excludes `.git` (`.dockerignore`), so no git commit is available: the id is a **content hash of the client and shared sources**, computed in `vite.config.ts` and also written to `client/dist/build-id.txt` (R5). |
| Server knows the client's build | **needed, changed** | `ENV.version` is the package version `0.1.0` on every deploy (`server/src/env.ts` l.210). The server reads `client/dist/build-id.txt` at boot (env `BUILD_ID` overrides it, for tests). |
| `buildId` in `WelcomePayload` | **changed** | The welcome is built in `server/src/rooms/WorldRoom.ts`, which no brief may edit. `buildId` goes into `HealthResponse` (`shared/src/protocol.ts` l.1102, served by `server/src/http/api.ts` l.117-130) and the client asks `/api/health` once after each fresh rejoin. |
| `minClientProtocol` | **dropped** | `WorldRoom.onAuth` (l.248-250) already refuses any `protocolVersion` other than `CONFIG.protocolVersion` (`shared/src/config.ts` l.16). But **on an automatic rejoin the client retries such a refusal for ever**: `connection.ts` `doConnect(true)` catches every error and calls `scheduleRejoin()` (l.170-173) without the `isTransient` test the first connect uses (l.66-69, 175). VR turns that into an honest "Elsewhere was updated — Reload" stop. |
| Pill next to `ConnectionPill` | **needed** | `Hud.tsx` `TopBar` l.137-155. |
| Reload actually fetches the new page | **checked** | `server/src/index.ts` l.35-40 sends `index.html` with `res.sendFile` (Express default `max-age=0`, revalidated); hashed assets are cached 1 h, which is safe. VR verifies the header in its suite. |

### TD
| Item | Mark | Evidence / change |
|---|---|---|
| Owner-only batch removal on the server | **needed, changed** | `building/index.ts` `remove` (l.1079-1110) uses `removalPlan` (`shared/src/building/helperRules.ts` l.74-82), which also lets a **host** remove a helper's piece and cascades others' pieces resting on it. TD's batch takes only pieces whose `ownerId` is the caller, and **skips** any piece whose plan is more than the piece itself or that someone sits on. Nothing else is ever removed. |
| New message routed without editing `WorldRoom.ts` | **needed** | The pattern exists: `routeMenuOrders` (l.738-752) registers `C2S.menuOrder` on the live room from `onPlayerJoin`. TD adds one more `room.onMessage` there. |
| A count message (`C2S.buildSeasonalCount`) | **dropped** | The client already knows every piece's `ownerId` (`PieceView`, `protocol.ts` l.740-757) and each kind's `seasonal` flag (`catalog.ts` l.443-444): it counts its own holiday pieces locally. |
| Server-side "Keep them" flag in `world_kv` | **dropped** | One quiet note per device is harmless; it saves a message and a store. Stored in `localState.ts` `UiPrefs`, keyed by profile id, written when shown (the AR/PR pattern). |
| Toast through `toasts.ts` | **changed** | It needs buttons: a custom toast in `Hud.tsx` `Toasts()` taking its turn through `promptSlot.ts` (as GA/AR/PR). |
| "After AR's arrival card" | **changed** | AR's `TodayCard` sits inside `ControlsHint` and goes with the first walk (`TodayCard.tsx` `walkedAway`). TD's note waits for 20 s after the join **and** until that hint is gone. |

### TW
| Item | Mark | Evidence / change |
|---|---|---|
| `seasonPhaseAt` in `shared/src/weather.ts` | **needed** | Only `seasonAt`/`festiveAt` exist (l.46-60). Specified exactly in 4.1 (SW-0). |
| Optional `phase` in the weather payload, `SEASON_PHASE_FORCE`, admin field | **needed, changed** | `weatherChangeKey` (`weather/index.ts` l.78-81) must include the new fields or rooms never get the change. A phase force also forces the season (R7). |
| Canopy colours by instance colour | **changed** | Each tree template merges trunk and canopy into one geometry with baked vertex colours (`Nature.tsx` `buildTree` l.89-138); an instance colour would tint the bark too. TW recolours the **template's canopy vertices** on the CPU (one upload per template per look step). |
| Wildflowers hidden by zero-scale instance matrices | **changed** | Flower instance matrices are already written by two other systems (cleared nature `registerNatureSlot`, meadow drifts `registerDriftSlot`, `Nature.tsx` l.246-253); a third writer would fight them. TW uses `mesh.visible` and `mesh.count` on the flower meshes instead. |
| Snowdrops, crocuses, blossom as extra instances | **dropped** | Replaced by recolouring the existing flower templates (white snowdrops, yellow/purple crocus, asters) and the fruit trees' canopy (blossom). Zero new triangles. |
| Grass greening through `snowCover.ts` | **needed, changed** | The painter (`snowCover.ts` `SnowCoverPainter`) only knows a cover step. SW-0 generalises it to a ground look (cover + season tint + wetness) so RA's wet ground uses the same single pass. |
| `MeadowDecor.tsx` | **not needed** | The Cove Meadow drifts live in the same flower meshes (`Nature.tsx` l.411-455); they follow automatically. |
| **Test harness pin** | **new** | `scripts/lib/server.mjs` `weatherDefaults` (l.144-150) switches the weather and the festive period off for existing suites, but the season (and so the phase) still follows the date. Without a pin every existing suite and `perf:baseline` would run in `deep_winter` from the day TW merges (flowers hidden, colours changed, the perf reference broken). TW pins `SEASON_PHASE_FORCE=summer` there (section TW). |

### RA
| Item | Mark | Evidence / change |
|---|---|---|
| Rain in the model | **done** | `CONFIG.weather.seasons` already gives spring 30 %, summer 8 %, autumn 20 % rain fronts; `rainEnabled: false` turns them into `overcast` (`config.ts` 08w block; `weather.ts` l.96). |
| Showers | **needed, changed** | `shared/test/weather.test.ts` l.138-146 expects > 400 rain fronts in 2,000 spring fronts sampled at each **front's first slot**. RA keeps the first slot of every rain front wet; only later slots may be dry. |
| `wetnessAt` | **needed** | Specified in the brief (append-only next to `snowCoverAt`). |
| Rain in the snowfall layer, one program | **needed** | `Snowfall.tsx`: one `Points`, one `ShaderMaterial`, lazy gate (`snowGate`, l.60-70), caps 2,400/600/0. A `uRain` uniform keeps one program. |
| Wet ground on the CPU | **needed, changed** | Through SW-0's painter (no `Terrain.tsx` edit by RA). |
| `RAIN_ENABLED` | **needed** | `weatherEnvFrom` refuses `rain` forces while `CONFIG.weather.rainEnabled` is false (`env.ts` l.66-68); `parseWeatherAdminBody` likewise (`admin.ts` l.276-283). |
| Phone-readings gate | **changed** | PR readings (`shared/src/perfReading.ts`, `perfReadings.ts` `summarize`) have no weather field, so "snow costs a phone more than 15 %" cannot be read from them. RA adds an optional `precip` field and groups the admin summary by it; the default for phones is decided now (R1). |
| Rain sound | **needed** | `audio/ambienceMix.ts` has bed layers with an indoor muffle (`INDOOR_MUFFLE`, `OUTDOOR_LAYERS`); RA appends a `rain` layer. |

### DW
| Item | Mark | Evidence / change |
|---|---|---|
| Nothing prunes old rows | **confirmed** | No `DELETE FROM world_events` or `DELETE FROM sessions` anywhere in `server/src`. `activity_notes` rows (notices, guest books, gatherings) are never deleted either. |
| Prune trivia by `ts` without a migration | **confirmed** | `world_events_ts_idx ON world_events (ts)` exists (`migrations.ts` l.82). Nothing reads old significance-0 events for a count: the fountain counts through `world_sets` (`collective/index.ts` l.161-168), the Gazette reads a period (`gazette/index.ts` l.200), World Memory lists recent events. |
| Expired sessions are dead weight | **confirmed** | `auth/index.ts` l.185 refuses expired or revoked sessions; MO's check reads only unexpired ones (`moderators.ts` l.174). |
| PGlite dump | **changed** | PGlite 0.6.0 has `dumpDataDir(compression?): Promise<File \| Blob>` and `PGlite.create(dir, { loadDataDir })`. The dump is built **in memory**, not streamed; the route must refuse when it would not fit (brief). The PGlite handle is private to `server/src/persistence/db.ts`: DW gets a narrow, ruled exception to add one optional method there (R12). |
| PR / GA self-capping | **confirmed** | PR's ring keeps ≤ 2,000 readings for 90 days (`perfReadings.ts` l.12, 56); GA deletes a gathering's RSVP row when it ends (`gatherings/index.ts` l.276-283). |
| **Gazette reads at most 5,000 events per issue** | **new** | `persistence/index.ts` l.396 `range()` has `LIMIT 5000` (oldest first) and `gazette/index.ts` l.200 compiles from it: a busy week would silently drop its latest events. DW reports the last-7-days event count and warns above 4,000. |

### SF (parked) — what cycle 08 changed for it
`PlayerCard.tsx` gained MO's moderator actions; `TouchControls.tsx` gained JB's jump button (the HUD snowflake would
need a fifth slot near it); MO's chat mute is now the in-game sanction SF would have reused. None of this blocks SF;
the reasons for parking are in R3.

### Re-derived: already done, needs nothing
- Weather resend after a same-session reconnect (RS, `weather/timeSync.ts`), so VR needs nothing for `'resumed'`.
- Per-address limits on joins (ip2), so VR's mass reload after a deploy is already bounded per household.
- The admin weather override (08w) is the test lever for TD, TW and RA.

---

## 3. Binding rules (every brief; restated where they bite)

1. **No secrets in the client.** No API key, database credential, `SESSION_SECRET` or `ADMIN_TOKEN` reaches a
   browser, a client bundle, a client response or a log line a client can read. A backup is the most sensitive file
   the server can produce: admin token only, never linked from the client.
2. **Authentication, validation, access control and rate limiting on everything new.** New C2S message: a joined
   player, a plain-object payload, typed fields, a per-profile rate limit, refusals answered with a typed result.
   New REST route: a session or the admin token, the `rest` per-IP limit (`api.ts` l.113), plus its own limit where
   the brief says so.
3. **Server authority.** The season phase, the rain and the wetness are decided by the server; the client only
   draws them. Ownership of pieces is decided by the server's index, never by the client's count.
4. **No simulated multiplayer.** No randomly generated characters, scripted bots, fake online counts or fabricated
   activity. Nothing in this cycle shows activity.
5. **Player text:** no brief in this cycle adds player-written text.
6. **No paid or external services or infrastructure.** No cloud storage, no CDN, no push, no analytics. Backups go
   to the owner's own computer by a download; extending the volume (money) stays the owner's decision (R2).
7. **No migration.** If a builder finds one unavoidable, they stop and report.
8. **Phones.** On tiers `phone` and `safe`: no new shader program (RA changes the source of the existing snowfall
   program, which compiles lazily under its existing gate, never in the first frame and never on `safe`), no new
   real-time light, nothing new compiled, uploaded or drawn in the world's first frame (season and wet looks are
   applied after the first weather payload, as snow cover is today). Every new on-screen control is checked with
   `elementFromPoint` at 390×844 and 844×390 against the joystick, the action button, the jump button, the camera
   buttons, the toasts, the top bar and the bottom nav.
9. **Commits:** local only, on your own branch/worktree; never push, never open a PR. End each message with the
   attribution lines from your own session instructions.
10. **When blocked:** stop and report (what, where, what you tried). Never work around a refused permission, never
    weaken a test or a rule to make it pass, never edit a file outside your list without an orchestrator ruling.
    Editing another brief's test is allowed only where this file says so.
11. **Never touch (all briefs):** `server/src/rooms/*`, `server/src/persistence/migrations.ts`, `shared/src/collision.ts`,
    `shared/src/levels.ts`, `shared/src/jump.ts`, `shared/src/building/*`, `shared/src/world/*`, every movement
    fixture (`shared/test/fixtures/*`, `server/test/fixtures/*`), `client/src/player/*`. `server/src/persistence/{db,index}.ts`
    only by DW under R12. `client/src/world/*` only by TW and RA, only the files their briefs list. `scripts/lib/*`
    only by TW (the one `weatherDefaults` line).
12. **Visual only.** Season looks, rain and wetness never touch movement, collision, navigation, building rules,
    snowmen or jumping. `worldDataHash` and the movement fixtures stay unchanged.

---

## 4. Shared interface (binding)

Names, types and places below may not change without an orchestrator ruling. A brief may add **optional** fields
to its own types. Append-only everywhere: new members at the end of their object/union, in merge order; on a merge
conflict keep every line.

### 4.1 Interface commit SW-0 (TW's first commit; RA branches from it)

SW-0 is a small first commit on TW's branch containing **exactly** the items below, compiling, with the unit tests
named in 4.1.6 green. The orchestrator hands its hash to RA. Nothing here changes after SW-0 without a ruling.

#### 4.1.1 `shared/src/weather.ts` (append after `parseWeatherForce`; pure; imports unchanged)

```ts
/** Cycle 09 (Brief TW): what the land looks like, by the server's UTC date (northern hemisphere, as seasons). */
export type SeasonPhase = 'deep_winter' | 'late_winter' | 'early_spring' | 'spring' | 'summer' | 'autumn';
export const SEASON_PHASES: readonly SeasonPhase[] = ['deep_winter', 'late_winter', 'early_spring', 'spring', 'summer', 'autumn'];

export interface SeasonPhaseSample {
  phase: SeasonPhase;
  /** 0..1, linear in time from the phase's first instant to its last. */
  progress: number;
}

/**
 * UTC bounds (start inclusive, end exclusive), every year:
 *   deep_winter  1 Dec 00:00 – 15 Feb 00:00 (spans the year boundary)
 *   late_winter  15 Feb 00:00 – 1 Mar 00:00 (leap years included)
 *   early_spring 1 Mar – 1 Apr
 *   spring       1 Apr – 1 Jun
 *   summer       1 Jun – 1 Sep
 *   autumn       1 Sep – 1 Dec
 * Invariant (unit tested over every hour of 2027 and 2028): phaseSeason(seasonPhaseAt(t).phase) === seasonAt(t).
 */
export function seasonPhaseAt(nowMs: number): SeasonPhaseSample;

/** The season a phase belongs to (deep_winter/late_winter → winter, early_spring/spring → spring, …). */
export function phaseSeason(phase: SeasonPhase): Season;

/** The phase a forced season stands for (SEASON_FORCE without SEASON_PHASE_FORCE), at progress 0.5. */
export const SEASON_MID_PHASE: Readonly<Record<Season, SeasonPhase>> = { winter: 'deep_winter', spring: 'spring', summer: 'summer', autumn: 'autumn' };

/** 'deep_winter' … 'autumn' (trimmed, lower-case) → the phase; anything else → null. */
export function parseSeasonPhase(raw: string | undefined | null): SeasonPhase | null;
```

`WeatherOverride` (same file, existing interface) gains one **optional** member, appended:
```ts
  /** Cycle 09 (Brief TW): SEASON_PHASE_FORCE / admin `phase`. Implies the season (phaseSeason). */
  phase?: SeasonPhase | null;
```
(`NO_OVERRIDE` and every existing literal stay valid; code reads it as `o.phase ?? null`.)

#### 4.1.2 `shared/src/protocol.ts` — `WeatherPayload` (existing interface; three optional members appended)
```ts
  /** Cycle 09 (Brief TW): the land's phase (server date, SEASON_PHASE_FORCE or admin). Old clients ignore it. */
  phase?: SeasonPhase;
  /** Cycle 09 (Brief TW): 0..1 inside the phase, rounded to 1/16. */
  phaseProgress?: number;
  /** Cycle 09 (Brief RA): 0..1 how wet the ground is (rounded to CONFIG.weather.wet.quantum); 0 or absent before RA. */
  wetness?: number;
```
TW's server fills `phase`/`phaseProgress`; RA's server fills `wetness`. Until RA merges, the server omits `wetness`.

#### 4.1.3 `client/src/net/weather.ts` — `RenderedWeather` (four members appended) and `renderWeather`
```ts
  /** Brief TW: the payload's phase; null until a payload with a phase arrives (nothing seasonal is applied until then). */
  phase: SeasonPhase | null;
  phaseProgress: number;            // 0 until known
  /** Brief RA: 0..1 rain falling now, fade included (rain intensity blended from→to, as snowfall). */
  rainfall: number;
  /** Brief RA: 0..1 wet ground, eased towards the payload at most 1/60 000 per ms (full range in ~60 s), as snowCover. */
  wetness: number;
```
`blankRendered()` sets them to `null, 0, 0, 0`. `renderWeather` sets `phase = p.phase ?? null`,
`phaseProgress = clamp(p.phaseProgress ?? 0, 0, 1)`, `rainfall` exactly as `snowfall` with `kind === 'rain'`, and
`wetness = clamp(p.wetness ?? 0, 0, 1)`; `weatherNow()` eases `wetness` like `snowCover` (its own eased value). New
React selector `usePhase(): SeasonPhase | null`. `snapshot().weather.rendered` shows them (existing debug section).

#### 4.1.4 `client/src/world/env.ts` — `env` gains (appended next to `snowCover`, set where `env.snowCover` is set, l.390-391)
```ts
  /** Brief TW: the land's phase (null until known) and its progress. */
  phase: null as SeasonPhase | null,
  phaseProgress: 0,
  /** Brief RA: 0..1 rain falling now (the Snowfall layer's rain share) and wet ground (eased). */
  rainfall: 0,
  wetness: 0,
```
SW-0 only copies them from `rw` (dev overrides: none for these). `weatherLook`/`applyWeather` are **not** touched by
SW-0 (RA owns the rain look).

#### 4.1.5 `client/src/world/snowCover.ts` — the ground painter (generalised; snow behaviour byte-identical)
```ts
/** Cycle 09: everything the ground's vertex colours show besides the baked colour. */
export interface GroundLook {
  /** 0..1 snow cover (as today). */
  cover: number;
  /** Brief TW: a colour multiplier blended in by `amount` × the vertex's tint weight. NO_TINT = none. */
  tint: { r: number; g: number; b: number; amount: number };
  /** Brief RA: 0..1 wet ground. */
  wetness: number;
}
export const NO_TINT: GroundLook['tint'] = { r: 1, g: 1, b: 1, amount: 0 };
export const TINT_STEPS = 16;     // tint.amount is applied in 1/16 steps (and r,g,b rounded to 1/64)
export const WET_STEPS = 16;      // wetness is applied in 1/16 steps
export const WET_DARKEN = 0.38;   // a fully wet, fully paved vertex keeps 62 % of its brightness…
export const WET_COOL = 0.04;     // …and moves this far towards blue (b += WET_COOL × wet × weight, r −= half of it)

/** The quantised key of a look; a new pass starts only when it changes (and RECOLOUR_MIN_MS has passed). */
export function groundLookKey(l: GroundLook): string;

/** Pure: one vertex's drawn colour (rgb, linear) from its baked colour, its snow weight, its wet weight and a look. */
export function groundColour(base: readonly [number, number, number], snowWeight: number, wetWeight: number, l: GroundLook, out: [number, number, number]): void;
//   c = base
//   c = c + (c × tint − c) × tint.amount × snowWeight             (tint weight = the snow weight: open, flat, unpaved ground most)
//   c = c × (1 − WET_DARKEN × wet × wetWeight);  c.b += WET_COOL × wet × wetWeight;  c.r −= WET_COOL / 2 × wet × wetWeight
//   c = c + (SNOW_RGB − c) × (coverStep/COVER_STEPS) × MAX_BLEND × snowWeight      (exactly today's snow blend)
// With NO_TINT and wetness 0 the result equals today's paint() bit for bit (unit test over 10 000 random vertices).

class SnowCoverPainter {
  constructor(base, weight, out, upload, clock?, budgetMs?, wetWeight?: Float32Array /* default: all zeros */);
  /** One frame. `look` may be a number (cover only, NO_TINT, wetness 0): the existing tests keep working. */
  frame(now: number, look: GroundLook | number): void;
  repaint(i: number): void;        // repaints at the applied look
  stats(): CoverStats & { tintKey: string; wetStep: number };
}
```
The chunking, `RECOLOUR_MIN_MS`, `CHUNK_BUDGET_MS` and "one upload per completed pass" stay as they are. `coverSnapshot()`
keeps its name (`snapshot().snow.cover`), now also showing `tintKey` and `wetStep`.

`client/src/world/Terrain.tsx` (SW-0 part only): the painter is built with a `wetWeight` array,
`wetWeight[i] = (0.55 + 0.45 × max(aPave.x, aPave.y)) × dry` (the same `dry` factor as the snow weight, so nothing
under water gets wet), and the frame call becomes
`painter.frame(performance.now(), { cover: env.snowCover, tint: groundTint(env.phase, env.phaseProgress), wetness: env.wetness })`,
where SW-0 ships `groundTint` in a new `client/src/world/seasonLook.ts` returning `NO_TINT` for every phase (TW fills
the table later in its own commits; RA never touches `seasonLook.ts`).

#### 4.1.6 SW-0 tests
- `shared/test/seasonPhase.test.ts` (new): every boundary of 4.1.1 at −1 ms / 0 / +1 ms, leap year 2028
  (`late_winter` ends 1 Mar), progress 0 at the start and → 1 at the end, the season invariant over every hour of
  2027-2028, `parseSeasonPhase` accepts the six names (any case, trimmed) and refuses everything else.
- `client/test/groundLook.test.ts` (new): `groundColour` with `NO_TINT`, wetness 0 equals the old paint formula for
  10,000 random inputs; `groundLookKey` changes only on a step change; the painter with a number argument behaves
  exactly as before (the existing `client/test/snow.test.ts` passes **unchanged**).
- `client/test/weatherStore.test.ts`: new cases for `phase`, `phaseProgress`, `rainfall`, `wetness` (existing cases unchanged).

### 4.2 Other protocol additions (append-only, in merge order)

```ts
// shared/src/protocol.ts — C2S (append after `gathering`):
  /** Brief TD: take down all of my own holiday pieces (wreaths, holiday trees) in one go. */
  buildTakeDownSeasonal: 'build_take_down_seasonal',

// New payload (next to BuildRemovePayload):
export interface BuildTakeDownSeasonalPayload { reqId: number }
// C2SPayloads (append): [C2S.buildTakeDownSeasonal]: BuildTakeDownSeasonalPayload;

// BuildResultPayload (existing): `action` gains the member 'takeDown' (appended to the union), and two optional fields:
  /** Brief TD: pieces taken down / pieces left because they hold something up or someone is on them. */
  removed?: number;
  skipped?: number;

// HealthResponse (existing; optional member appended):
  /** Brief VR: the client build this server serves (client/dist/build-id.txt or BUILD_ID); 'dev' when unknown. */
  buildId?: string;

// API (append after adminPerf):
  /** Brief DW: admin GET — disk, database and table sizes, pruning state (?prune=dry: what would be pruned now). */
  adminDisk: '/api/admin/disk',
  /** Brief DW: admin GET — download a compressed copy of the whole world (PGlite only). */
  adminBackup: '/api/admin/backup',
```
No new S2C message in the cycle. `WelcomePayload` is unchanged.

### 4.3 Config (`shared/src/config.ts`, append-only)
- RA, inside the existing `weather` block: `rainEnabled: false` → `true` (the one changed value), and appended at
  the end of the block:
  `showerDryChance: 0.35` and `wet: { lookbackHours: 6, wetPerHour: 2, dryPerHour: 0.67, quantum: 0.05 }`.
- No other brief adds config. TD uses the existing `build` bucket; DW's numbers are env (4.4).

### 4.4 Environment variables (`server/src/env.ts` own block or own lines in `weatherEnvFrom`, `.env.example`, README env table rows)

| Variable | Brief | Default | Meaning |
|---|---|---|---|
| `BUILD_ID` | VR | (unset: read `client/dist/build-id.txt`; `dev` if absent) | Tests only: pretend the served client is this build. |
| `SEASON_PHASE_FORCE` | TW | (unset) | One of the six phases: hold the land's look (and the season it implies). Beats `SEASON_FORCE`. |
| `RAIN_ENABLED` | RA | on | `0`/`false`: no rain anywhere (rain fronts stay `overcast`, rain forces refused with a warning), wetness 0. The operator's off switch. |
| `WEATHER_PHONE_PARTICLES` | (existing, 08w) | on | Now covers rain as well as snow: `0` = phones and safe tier draw no falling snow **or rain** (sky, wet ground and sound stay). R1. |
| `DISK_WARN_PCT` | DW | `70` | Log one warning a day when the volume is fuller than this; a second, louder line above 85 (fixed). |
| `PRUNE_TRIVIA_DAYS` | DW | (unset = off) | Delete significance-0 `world_events` older than this many days (minimum 14), nightly in small batches. |
| `PRUNE_SESSIONS` | DW | on | Delete `sessions` rows that expired or were revoked more than 30 days ago (they can never be used again). `0` = keep them. |
| `BACKUP_MAX_MB` | DW | `300` | The backup route refuses when the PGlite directory is larger than this (the dump is built in memory). |

### 4.5 Client modules

| Module | Owner | Exposes |
|---|---|---|
| `client/src/net/update.ts` (new; one import line in `client/src/net/index.ts`) | VR | `CLIENT_BUILD = __BUILD_ID__`; `useUpdateStore { serverBuild: string \| null; pill: boolean; dismissedFor: string \| null; outdated: boolean }`; pure `updateDecision(...)`; `snapshot().update = { clientBuild, serverBuild, pill, outdated, checks }` |
| `client/src/ui/UpdatePill.tsx`, `client/src/ui/OutdatedCard.tsx` (new) | VR | the pill (in `TopBar`) and the full-screen stop (in `App.tsx`) |
| `client/src/build/takeDown.ts` (new) | TD | `myHolidayPieces(pieces, profileId)`, `takeDownNoteShows(input)` (pure), `takeDownSeasonal()` (sender), `snapshot().takeDown = { mine, noteShown, pending, last }` |
| `client/src/ui/TakeDownToast.tsx` (new) | TD | the note |
| `client/src/world/seasonLook.ts` (new in SW-0) | TW | `groundTint(phase, progress)`, `templateLook(phase, progress)`, `flowerShare(phase)`; `snapshot().seasonLook` |

### 4.6 `client/src/ui/promptSlot.ts` (TD appends one id)
`PromptId` gains `'takeDown'` and `PRIORITY` gains `takeDown: 3` (lowest: gathering 0 > keepPlace 1 > perfReading 2
> takeDown 3). Nothing else in the file changes.

### 4.7 Suites and ports (new suites only; `package.json` + `scripts/e2e-all.mjs` one line each, after `leftovers`, in port order, `ifExists: true`; keep every line on conflict)

Taken at `5f2c464`: 2601, 2604, 2620, 2631, 2633-2636, 2641-2644, 2671-2678, 2691-2715 (2707 perf-festive,
2713 = weather's proxy `WEATHER_PORT + 10`), 2724 (resync proxy). Free and assigned:

| Suite | Brief | Port env, default | Notes |
|---|---|---|---|
| `e2e:update` | VR | `UPDATE_PORT` 2716 | restarts its own server on the same port and data dir |
| `e2e:takedown` | TD | `TAKEDOWN_PORT` 2717 | |
| `e2e:seasons` | TW | `SEASONS_PORT` 2718 | |
| `e2e:rain` | RA | `RAIN_PORT` 2719 | |
| `e2e:disk` | DW | `DISK_PORT` 2720, `DISK_RESTORE_PORT` 2721 | server-only (no browser) |

Existing suites keep running with weather and festive off (`weatherDefaults`), and after TW also with
`SEASON_PHASE_FORCE=summer` unless the suite or `E2E_WEATHER=on` says otherwise.

### 4.8 Server seams

- **VR:** `ENV.buildId: string` (env.ts); `HealthResponse.buildId` in `api.ts` `API.health`.
- **TD:** `BuildingService.takeDownSeasonal(ctx, sid, payload): Promise<void>` (new method), routed in
  `routeMenuOrders` (rename not allowed; add one `room.onMessage(C2S.buildTakeDownSeasonal, …)` with the same
  guards).
- **TW:** `WeatherOptions.override.phase` (via `WeatherOverride.phase`), payload `phase`/`phaseProgress`,
  `weatherChangeKey` gains `p.phase ?? '-'` and `Math.round((p.phaseProgress ?? 0) * 16)` (appended elements).
- **RA:** `WeatherOptions.rain?: boolean` (default `CONFIG.weather.rainEnabled`; filled from `weatherEnvFrom`'s new
  `rain` field through the existing `...ENV.weather` spread in `services.ts`, so `services.ts` is not edited by RA);
  `WeatherService.rainEnabled(): boolean` (new method, for `parseWeatherAdminBody`); payload `wetness`;
  `weatherChangeKey` gains `Math.round((p.wetness ?? 0) / CONFIG.weather.wet.quantum)` (appended).
- **DW:** new `server/src/housekeeping/index.ts`: `createHousekeeping({ persistence, dataDir, databaseUrl, options, now? }): Housekeeping`
  with `disk(): Promise<DiskReport>`, `pruneDryRun(): Promise<PruneCounts>`, `backup(): Promise<{ stream: Readable; bytes: number } | BackupRefusal>`,
  `start()`, `stop()`. `ServerServices.housekeeping`; created in `services.ts` after `gatherings` (not a room hook);
  `start()` there, `stop()` in `server/src/index.ts` `shutdown`. `PersistenceService.backup?(): Promise<Blob | null>` (R12).

---

## 5. Briefs

### Brief VR — "Elsewhere was updated" (S, 1.5)

**What the player gets.**
1. After the owner deploys, my tab reconnects as now. If the new server serves a newer client, a small pill in the
   top bar says **"Elsewhere was updated · Reload"** (with ✕). It never reloads by itself. While I am in build mode
   or typing in a text field it waits, and appears when I finish.
2. If the new server can no longer talk to my old tab at all (a protocol change), I see a calm full-screen card,
   **"Elsewhere was updated. Reload to keep playing."** with one **Reload** button, instead of "Reconnecting… (try
   37)" for ever.

**Rulings (VR).**
- **Build id** (R5): `client/vite.config.ts` computes, at config time, `sha256` over the sorted relative paths and
  contents of `client/src/**`, `client/index.html`, `client/public/**` (if present), `client/package.json`,
  `client/vite.config.ts` and `shared/src/**`; the first 12 hex characters are the id. `vite build` defines
  `__BUILD_ID__` as that id and emits it as the asset `build-id.txt` (a small inline plugin using `emitFile`);
  `vite` dev/serve defines `'dev'`. Declare `__BUILD_ID__` in `client/src/vite-env.d.ts`. The same sources give the
  same id (a redeploy of the same client never shows the pill; a server-only change never does either).
- **Server**: `ENV.buildId` = `BUILD_ID` env if it matches `/^[A-Za-z0-9._-]{1,40}$/`, else the trimmed contents of
  `${ENV.clientDist}/build-id.txt` if it matches, else `'dev'`. Logged once at boot. `HealthResponse.buildId`.
- **When the client checks**: on every lifecycle `'joined'` after the first one in this page (a fresh rejoin after
  the server restarted), the client calls `rest.health()` once (the `rest` limit is 30 per IP burst; one call per
  rejoin). Never on `'resumed'` (same session: same server process). On the first join it records the server's id
  without showing anything.
- **Pill rule** (pure `updateDecision`): show when `clientBuild !== 'dev'`, `serverBuild` is a valid id `!== 'dev'`,
  `serverBuild !== clientBuild`, this is not the first join, and `dismissedFor !== serverBuild`. ✕ sets
  `dismissedFor = serverBuild` (memory only; a later different id shows it again). Hidden while
  `useBuildStore` mode ≠ `off` or `document.activeElement` is an input/textarea; shown again when that ends.
- **Hard stop**: in `connection.ts` `doConnect`'s catch: when the error message matches `protocol_mismatch` (first
  connect **or** rejoin), set `useUpdateStore.outdated = true`, set the connection to `'error'` and **do not**
  schedule another rejoin. On a rejoin, other non-transient errors (`isTransient` false: `unauthorized`,
  `forbidden`, `banned`) also stop rejoining and set `'error'` (the existing `ConnectionPill` then shows "Connection
  lost · Rejoin"). Transient errors keep today's backoff exactly.
- `OutdatedCard` reuses `ErrorScreen.tsx`'s look (its CSS classes; not the diagnostics), mounted in `App.tsx` above
  everything when `outdated`; its button calls `location.reload()`.
- **Placement**: the pill sits in `TopBar` right after `<ConnectionPill />`. At ≤ 480 px wide, while the pill shows,
  `WorldClock` hides (so the bar never wraps). Checked with `elementFromPoint`.
- Reload caching: confirm in the suite that `GET /` answers with `Cache-Control` containing `max-age=0` or
  `no-cache`; if not, set `Cache-Control: no-cache` on the two `sendFile(indexHtml)` calls in `server/src/index.ts`
  (and nothing else there).

**Scope / files owned.** `client/vite.config.ts`, `client/src/vite-env.d.ts`, new `client/src/net/update.ts`,
`client/src/net/index.ts` (one import line), `client/src/net/connection.ts` (the `doConnect` catch only),
new `client/src/ui/{UpdatePill,OutdatedCard}.tsx`, `client/src/ui/Hud.tsx` (`TopBar` only), `client/src/App.tsx`
(one mount line), `client/src/ui/ui.css` (pill rules appended), `server/src/env.ts` (one `buildId` line + its pure
reader `readBuildId(env, distDir)`), `server/src/http/api.ts` (`API.health` body), `server/src/index.ts` (the
cache header only if needed), `shared/src/protocol.ts` (4.2 `HealthResponse.buildId`), new
`client/test/updateDecision.test.ts`, new `server/test/buildId.test.ts`, new `scripts/e2e-update.mjs`,
`package.json` + `scripts/e2e-all.mjs` (one line each), README (a "Deploys and open tabs" paragraph, env table row),
`docs/DEPLOY.md` ("After a deploy" paragraph), `docs/ARCHITECTURE.md` (one paragraph under Networking).

**Must not touch.** `server/src/rooms/*`, `WelcomePayload`, `CONFIG.protocolVersion` (do not bump it), anything
else in `connection.ts`'s reconnection flow.

**Hard constraints (each with a test).**
1. No pill on a first load, on a `'resumed'` reconnect, or when either id is `'dev'`.
2. No automatic reload anywhere.
3. After a `protocol_mismatch`, zero further matchmake requests from that page.
4. Transient failures keep today's rejoin backoff (`REJOIN_BACKOFF`) and health probe unchanged.

**Acceptance.**
1. Unit: `updateDecision.test.ts` (every row of the pill rule; dismissal per id); `buildId.test.ts` (env beats
   file, invalid values ignored, missing file → `'dev'`); a pure test of the error classification used by the new
   catch (`protocol_mismatch` → outdated; `forbidden` on rejoin → stop; network error → backoff).
2. `npm run build` twice on the same tree gives the same `client/dist/build-id.txt`; touching one file in
   `client/src` changes it (reported, not a committed test).
3. `npm run e2e:update` (port 2716), twice in a row, **five checks**:
   1. A (desktop) and B (Pixel 7) join; the server is restarted on the same port and data dir with
      `BUILD_ID=other`: both show the pill within 20 s of rejoining; A presses Reload: the page reloads and shows
      **no** pill (first load), `snapshot().update.serverBuild === 'other'`.
   2. B is in build mode at the restart: no pill while building; the pill appears within 2 s of Done.
   3. Restart again without `BUILD_ID`: after the rejoin no pill on either page, `serverBuild === clientBuild`;
      `GET /` carries a revalidating `Cache-Control`.
   4. A's next rejoin is intercepted (`page.route` on `**/matchmake/**` rewriting `protocolVersion` to 999): the
      outdated card shows with Reload; no further matchmake request in the next 30 s.
   5. At 390×844 and 844×390 (B): the pill and the card are hit by `elementFromPoint` at their centres and cover
      none of the top bar's other items, the joystick or the action/jump buttons; zero console errors other than
      the expected rejoin warning lines (allow-listed by text).

**Non-goals.** A service worker; automatic reloads; telling players what changed; bumping the protocol version.

**Regressions QA must watch.** `e2e:resync`, `e2e:weather` (its proxy drops and resumes), `e2e:arrival`,
`e2e:phone`, `e2e-player`, `smoke-two-clients` (rejoin after restart), the load test (rejoin storm: 0 corrections).

---

### Brief TD — Taking down the holiday pieces (S, 1.5)

**What the player gets.** From 7 January, the first time I join (not in the first 20 s, and not while the first-visit
hint shows) a quiet note says: **"Your wreath and holiday tree are still up. The holidays are over — take them
down?"** with **Take down** and **Keep them**. "Take down" asks once more ("Take down 3 holiday pieces? This can't
be undone." **Yes** / **Cancel**) and removes all my wreaths and holiday trees. "Keep them" closes the note for good
on this device. In build mode's **Remove** tool there is also, all year, a **Take down my holiday pieces (3)**
button (only when I own at least one). Nothing ever comes down without me.

**Rulings (TD).**
- **Server** (`server/src/building/index.ts`, new `takeDownSeasonal(ctx, sid, m)`):
  1. a joined player with a profile; `m` a plain object, `reqId` a finite number else 0;
  2. the `build` limiter **once** per call (`limiter.take(profile.id, 'build')`); refused → `rate_limited`;
  3. candidates = pieces in `index.ownedBy(profile.id)` whose `PIECES[kind].seasonal === 'festive'`
     (wreath, holiday tree), oldest first, at most **40** per call;
  4. each candidate goes only if `removalPlan(index, profile.id, id)` is ok **and** its `ids` is exactly `[id]`
     **and** nobody sits on it (`seatedOn(id).length === 0`); otherwise it counts as `skipped`;
  5. the taken pieces go in **one** batch through the same steps as `remove` (remove from the live index, one
     `repo.remove(ids)` with the same restore-on-failure, one `S2C.buildRemoved {ids, by: 'owner'}` to every room,
     `changed`, `relocateStranded`, `dropPerched`, `dropMenuTallies`); no world memory, no announcement, no cascade
     notices (there is no cascade);
  6. the answer: `S2C.buildResult { reqId, action: 'takeDown', ok: true, removed, skipped }` (ok with `removed: 0`
     when there was nothing). The festive period does not matter: it works all year. Build-banned players may take
     down their own pieces (as `remove` allows today).
- **Routing**: one `room.onMessage(C2S.buildTakeDownSeasonal, …)` added inside `routeMenuOrders` with the same guards
  and error handling as `menuOrder`. `client/src/net/rateLimit.ts` maps it to `'build'`.
- **Client count**: `myHolidayPieces` = pieces in the build store with `ownerId === my profileId` and a `festive`
  kind. The button and the note use it; the server is the authority.
- **Note rule** (pure `takeDownNoteShows`): weather payload known **and** `festive === false` **and** count ≥ 1
  **and** ≥ 20 s since this page's first `'joined'` **and** the controls hint is not showing **and** not in build
  mode **and** `UiPrefs.takeDownShown` does not contain my profile id **and** `slotTurn(wanting, 'takeDown')`
  (4.6) **and** no invite/letter toast shows (as `KeepPlaceToast` checks). The profile id is added to
  `takeDownShown` when the note **first shows** (crash-safe "at most once", R12 of cycle 08). If `ControlsHint`
  does not expose whether it is showing, add a tiny exported boolean store in `Hud.tsx` next to it (one line set
  where it decides) — no other change to `ControlsHint`.
- **Outcome toasts** (existing queue): "Took down 3 holiday pieces." / "Took down 2. 1 holds something up or is in
  use; remove that first." / the refusal text for `rate_limited`.

**Scope / files owned.** `server/src/building/index.ts` (`takeDownSeasonal`, the one `onMessage` line in
`routeMenuOrders`, the interface entry), `shared/src/protocol.ts` (4.2 TD lines), `client/src/net/rateLimit.ts`
(one line), new `client/src/build/takeDown.ts`, `client/src/build/BuildUi.tsx` (the remove-mode button in both
docks, next to `<SelectionCard />` at l.701 and l.813), `client/src/build/sync.ts` (route `action: 'takeDown'`
results to `takeDown.ts`, if that is where `buildResult` is handled), new `client/src/ui/TakeDownToast.tsx`,
`client/src/ui/Hud.tsx` (`Toasts()` one line after `<KeepPlaceToast />`; the hint flag if needed),
`client/src/ui/promptSlot.ts` (4.6), `client/src/ui/localState.ts` (`takeDownShown: string[]`, capped at 20
entries), new `server/test/takeDown.test.ts`, new `client/test/takeDown.test.ts`, new `scripts/e2e-takedown.mjs`,
`package.json` + `scripts/e2e-all.mjs`, README (Lights/holiday pieces section: one paragraph; Controls if needed).

**Must not touch.** `shared/src/building/*` (read `removalPlan`, `PIECES`), `remove`/`adminRemove` bodies (factor out
a private helper only if both keep identical behaviour, proven by the existing building tests unchanged).

**Hard constraints (each with a test).**
1. Only the caller's own festive pieces are ever removed; a helper's festive piece in my home and every non-festive
   piece of mine stay.
2. A piece with dependents or a seated player is skipped, never cascaded.
3. One `build` token per call; one `buildRemoved` broadcast per call.
4. A forged call from another profile removes nothing of anyone else's.

**Acceptance.**
1. Unit (server, with a fake room as `building.test.ts` does): owner-only; helper's festive piece in the caller's
   home left; dependents → skipped; seated → skipped; 45 pieces → 40 removed then 5 on the next call; rate
   limited; a failing `repo.remove` restores every piece; one broadcast. Unit (client): `takeDownNoteShows` rows,
   `myHolidayPieces`.
2. `npm run e2e:takedown` (port 2717), twice in a row, **five checks** (server with the weather on and the admin
   weather override used for `festive`):
   1. A (desktop) places a wreath and a holiday tree and a string of lights with `festive: true`; admin sets
      `festive: false`; A reloads: after 20 s the note shows once.
   2. A presses Take down → Yes: both holiday pieces disappear for A and for B (Pixel 7) within 5 s; A's string
      lights stay; `snapshot().takeDown.last` = `{removed: 2, skipped: 0}`.
   3. B (Pixel 7) owns a holiday tree: the remove-mode button reads "(1)" on B only; B uses it (confirm), the tree
      goes; A's pieces untouched.
   4. A protocol client C sends `build_take_down_seasonal` (and a junk payload, and 10 in a burst): none of A's or
      B's pieces change; C's own festive piece (staged with C's token) goes once, the burst is rate-limited.
   5. B: a new holiday piece placed under a forced `festive: true`, then `festive: false`, then "Keep them" on the
      note: the note does not return after a reload; the note and button never sit over the jump/action buttons
      or the joystick at 390×844 (`elementFromPoint`); zero console errors.

**Non-goals.** Removing pieces automatically; an undo; putting decorations back next December; taking down string
lights or lanterns (they are all-year pieces).

**Regressions QA must watch.** `e2e:festive-build`, `e2e:build`, `e2e:build2`, `e2e:helpers`, `e2e:helpers2`,
`e2e:moderate` (moderator removal), `e2e:arrival` and `e2e:gatherings` (prompt slot), `e2e:readings` (prompt slot).

---

### Brief DW — Disk watch, tidy-up and a world backup download (S-M, 2)

**What the owner gets.**
- `GET /api/admin/disk` answers with one readable line and the numbers behind it: *"Volume 1.0 GB, 212 MB used
  (21 %). Database 168 MB. Largest: world_events 1.2 M rows (oldest 2026-05-02), activity_notes 9 k, sessions
  40 k. Last 7 days: 3,120 events. Pruning: trivia off, sessions on."* Add `?prune=dry` to see what pruning would
  delete now.
- The server log warns once a day when the volume passes `DISK_WARN_PCT` (70 %), louder above 85 %, and when the
  last 7 days hold more than 4,000 events (the Gazette reads at most 5,000 per issue).
- `GET /api/admin/backup` downloads `elsewhere-<date>.tar.gz`, a consistent copy of the whole world, to the owner's
  computer. `scripts/restore-backup.mjs` turns such a file back into a data directory.
- Optional nightly tidy-up: old trivia events (off until the owner sets `PRUNE_TRIVIA_DAYS`) and long-dead sessions
  (on).

**Rulings (DW).**
- **Where**: new `server/src/housekeeping/index.ts` (4.8). It reads through `persistence.sql`; the only change to
  `server/src/persistence/*` is R12: `Db.dumpDataDir?(): Promise<Blob>` (PGlite only, `dumpDataDir('gzip')`) in
  `db.ts`, and `PersistenceService.backup(): Promise<Blob | null>` in `index.ts` (awaits `flush()` first; `null` on
  Postgres). Nothing else in those files changes.
- **Disk report**: `fs.promises.statfs(ENV.dataDir)` (total, free); the PGlite directory size by walking
  `${dataDir}/pglite` (async, capped at 20,000 entries); `pg_database_size(current_database())`; per table
  `pg_total_relation_size` and an exact `COUNT(*)` for `world_events`, `sessions`, `activity_notes`, `world_kv`,
  `world_sets`, `build_pieces`, `mail_notes`, `profiles`; `MIN(ts)` of `world_events`; events with `ts` in the last
  7 days. Works on Postgres too (no statfs line when `DATA_DIR` is not a mount, the database size from Postgres).
  Rate: 1 per 10 s per process (memory), on top of `rest`.
- **Warnings**: checked at boot + 60 s, then every 6 h; each kind of warning at most once per UTC day; plain
  `console.warn` lines starting `[disk]`.
- **Pruning** (02:30-04:30 UTC window, one run per night, batches of 500 rows with a 200 ms pause, a run stops after
  60 s and continues the next night):
  - trivia: `DELETE FROM world_events WHERE id IN (SELECT id FROM world_events WHERE significance = 0 AND ts < $cutoff ORDER BY ts LIMIT 500)`,
    only when `PRUNE_TRIVIA_DAYS` ≥ 14 is set; never touches significance ≥ 1.
  - sessions: `expires_at < now − 30 d` **or** `revoked_at < now − 30 d`, when `PRUNE_SESSIONS` is on.
  - one log line per run with the counts. `?prune=dry` returns the counts the next run would delete (COUNT queries
    only). No other table is pruned (activity notes, gatherings, letters, reports and sanctions keep everything).
- **Backup**: PGlite only (Postgres: `501 not_implemented` "Use pg_dump for a hosted database"). Refused with `409`
  while another backup runs; `429` if one finished less than 10 min ago (process memory); `413`-style refusal
  (`bad_request` with a clear text) when the PGlite directory is larger than `BACKUP_MAX_MB` or when
  `process.memoryUsage().rss + 2 × directory size > 850 MB` (the machine has 1 GB). The Blob is streamed to the
  response with `Content-Disposition: attachment`, then released. Logged: start, size, ms, the requester's
  rate-limit key (no token). The route is never linked from the client.
- **Restore** (`scripts/restore-backup.mjs <file.tar.gz> <newDataDir>`): refuses a non-empty target; creates
  `<newDataDir>/pglite` with `PGlite.create(dir, { loadDataDir })`, runs `SELECT count(*) FROM build_pieces` to
  prove it opens, closes. DEPLOY.md documents the full restore on Fly as an owner procedure and says plainly it has
  not been rehearsed on Fly.
- **No migration.** If the pruning query plan needs an index beyond `world_events_ts_idx`, stop and report.

**Scope / files owned.** New `server/src/housekeeping/index.ts`, `server/src/persistence/db.ts` +
`server/src/persistence/index.ts` (R12 only), `server/src/services.ts` (create + field + `start()`),
`server/src/index.ts` (`stop()` in `shutdown`), `server/src/env.ts` (own `housekeeping` block),
`server/src/http/admin.ts` (two routes appended + the header comment lines), `shared/src/protocol.ts` (4.2 API
lines), new `scripts/restore-backup.mjs`, new `scripts/e2e-disk.mjs`, new `server/test/housekeeping.test.ts`,
`package.json` (the suite line and `"restore-backup": "node scripts/restore-backup.mjs"`) + `scripts/e2e-all.mjs`,
`.env.example`, README (env rows; Moderation and admin: the two routes), `docs/DEPLOY.md` ("Disk and backups":
reading the line, downloading a backup about once a week, restoring, and that `fly volumes extend` costs money and
is the owner's call when the line passes 70 %).

**Hard constraints (each with a test).**
1. Pruning never deletes a significance ≥ 1 event, an unexpired unrevoked session, or anything in another table.
2. Pruning is off for trivia unless `PRUNE_TRIVIA_DAYS` ≥ 14 is set.
3. Both routes: 404 without `ADMIN_TOKEN` configured, 401 with a wrong token (existing `route()` wrapper).
4. A backup restored with the script opens and holds the same rows.

**Acceptance.**
1. Unit (`housekeeping.test.ts`, PGlite in a temp dir): pruning by significance and age at the boundaries, batch
   size, the time window, sessions rule, dry-run counts equal what a run then deletes; disk report shape; the
   backup refusals (running, too soon, too big, memory guard with an injected `rss`); dump → `loadDataDir` →
   identical `build_pieces`, `homes`, `mail_notes`, `activity_notes` rows.
2. `npm run e2e:disk` (ports 2720/2721, no browser), twice in a row, **five checks**:
   1. Both routes: no token / wrong token refused; with the token the disk line and numbers are present.
   2. A seeded world (pieces placed, a home made, a letter sent, a gathering posted — through protocol clients as
      other suites do) is backed up; a second backup within 10 min → 429.
   3. `restore-backup.mjs` into a fresh dir; a server started on it (port 2721) lists the same piece ids
      (`/api/admin/build/pieces`), the home and the letter (`/api/admin/letters?profile=`).
   4. `?prune=dry` answers counts; a server started with `PRUNE_TRIVIA_DAYS=5` refuses it with one boot warning
      (minimum 14) and prunes nothing.
   5. During the backup of the seeded world: report RSS before/peak/after and the longest event-loop stall
      (`perf_hooks.monitorEventLoopDelay`); **stop and report** if the stall exceeds 1 s or the peak RSS grows by
      more than 3 × the dump size.
3. Server log of every run free of errors.

**Non-goals.** Automatic off-machine copies (R2), extending the volume, pruning letters/notes/reports, a UI.

**Regressions QA must watch.** `server-integration`, `e2e:readings` (PR ring), `e2e:gatherings`, `e2e:moderate`
(MO's session check reads `sessions`), the Gazette compile (`POST /api/admin/gazette/compile`).

---

### Brief TW — The thaw: the land follows the seasons (M, 3; SW-0 first)

**What the player gets.** After the lights come down the island changes with the real calendar, the same for
everyone:
- **Deep winter (1 Dec – 14 Feb):** no wildflowers; grass and grass tufts straw-tinted; oaks, birches and fruit
  trees dull and brownish ("bare-ish"); pines unchanged.
- **Late winter (15 Feb – end Feb):** a few white clumps (snowdrops) appear among the grass.
- **Early spring (March):** yellow and purple clumps (daffodils, crocuses); the grass greens week by week; trees
  show a light fresh green.
- **Spring (April – May):** the wildflowers return; fruit trees blossom pink and white in April, then leaf green.
- **Summer:** exactly as today. **Autumn:** oaks turn rust and gold, birches yellow, fruit trees orange, by the week;
  fewer flowers (purple asters).

**Rulings (TW).**
- **SW-0 first** (4.1), within the first half day, hash to the orchestrator.
- **Server** (`server/src/weather/index.ts`): resolve the phase per evaluation: `phaseForced = admin.phase ?? env.phase`
  (both `?? null`); `seasonForced = admin.season ?? env.season`. If `phaseForced`: phase = it, progress 0.5, season =
  `phaseSeason(phase)`. Else if `seasonForced`: phase = `SEASON_MID_PHASE[season]`, progress 0.5. Else
  `seasonPhaseAt(t)`. The weather model's `seasonOf` uses the resolved season (so a forced phase also forces the
  weather's season). Payload `phase`, `phaseProgress` (rounded to 1/16); `forced` includes a phase force;
  `weatherChangeKey` appended (4.8); boot line shows `phase=`. `WEATHER_ENABLED=0` does **not** change the phase
  (as it does not change the season today).
- **Env**: `weatherEnvFrom` parses `SEASON_PHASE_FORCE` with `parseSeasonPhase` (warn and ignore on junk; warn when
  it contradicts `SEASON_FORCE`, phase wins). **Admin**: `parseWeatherAdminBody` accepts `phase` (a phase name or
  `null`), as it accepts `season`.
- **Harness pin** (R8): `scripts/lib/server.mjs` `weatherDefaults` adds, before its `return out`:
  `if (!out.SEASON_PHASE_FORCE && !out.SEASON_FORCE) out.SEASON_PHASE_FORCE = 'summer';` (empty strings count as
  unset; `E2E_WEATHER=on` returns earlier and is unaffected). `scripts/perf-baseline.mjs` sends
  `SEASON_PHASE_FORCE: PHASE || 'summer'` and gains `--phase <name>` (a measure flag: never writes the reference).
- **Client looks** (all CPU, after the first payload with a phase; never in the first frame; zero programs, zero new
  draw calls, zero new triangles; same on every tier):
  - `seasonLook.ts` holds the table. It is quantised: a look **step** = phase + `floor(progress × 8)`; each consumer
    recolours only when the step changes.
  - **Ground**: `groundTint(phase, progress)` → `{ r, g, b, amount }` through the SW-0 painter. Straw multiplier
    about `(1.12, 0.98, 0.66)`: amount 0.45 deep winter, 0.4 late winter, 0.4 → 0 over early spring, 0 in spring
    and summer, 0 → 0.25 over autumn. Summer = `NO_TINT`.
  - **Tree templates** (`Nature.tsx`): keep each deciduous template's baked colour array and a **canopy mask**
    (which vertices belong to canopy blobs and fruit, recorded while `buildTree` adds the parts: trunk/branch parts
    stay unmasked). On a step change, rewrite the template geometry's `color` attribute = baked colour blended by
    the step's canopy look (oak/birch/fruit separately; pines never), mark `needsUpdate` once. Deep/late winter:
    multiply ≈ `(0.72, 0.62, 0.5)` at 0.7 / 0.6; early spring: fresh green ≈ `(1.05, 1.15, 0.85)` × 0.4 × progress;
    spring: fruit canopy and fruit dots → blossom pink/white (≈ `#f2d6dc` / `#f7f1ea`) at 0.75 while progress < 0.5,
    fading to 0 by 0.8; oak/birch normal; summer: the baked colours exactly; autumn: oak → ≈ `#c98a3a`, birch →
    ≈ `#d8b74a`, fruit → orange, amount 0.2 → 0.75 over the phase.
  - **Flowers**: the four `flowers0..3` template meshes: `flowerShare(phase)` = 0 deep winter (all flower meshes
    `visible = false`), 0.25 late winter, 0.6 early spring, 1 spring and summer, 0.5 autumn; a share < 1 sets each
    flower `InstancedMesh.count = ceil(share × instances)` (the prefix; instance order and ids never change; the
    cleared-nature and drift masks keep writing matrices as today), restored to the full count at share 1. The
    flower templates' **petal** vertices are recoloured per phase: white with a green tip (late winter), yellow /
    purple by template (early spring), the baked palettes (spring, summer), purple and rust (autumn).
  - **Grass tufts**: the tuft templates' vertex colours (white-ish multipliers, `bushGeometry` 'tuft') are
    multiplied by the ground's straw tint (same amounts), so tufts and ground agree.
  - Town flower boxes, the flower cart, players' planters and every building piece are **unchanged** (non-goal; SG
    may follow next cycle).
  - `snapshot().seasonLook = { phase, progress, step, flowerShare, flowersVisible, templatesRecoloured, lastMs }`.
  - Budget: a step's recolour work ≤ 6 ms in total on the client (chunked over frames if needed, like the painter);
    reported.
- Review screenshots `docs/screenshots/seasons/` (desktop and Pixel 7, the same Town Square and Cove Meadow view):
  deep winter **without** snow (the "looks dead" risk), deep winter with snow cover 0.6, late winter, early spring,
  spring (blossom), summer (must match today), autumn.

**Scope / files owned.** SW-0 files (4.1: `shared/src/weather.ts`, `shared/src/protocol.ts` `WeatherPayload`,
`client/src/net/weather.ts`, `client/src/world/env.ts` (the four fields only), `client/src/world/snowCover.ts`,
`client/src/world/Terrain.tsx` (painter construction and frame call only), new `client/src/world/seasonLook.ts`);
then `server/src/weather/index.ts` (phase resolution, payload, change key, boot line), `server/src/env.ts`
(`weatherEnvFrom`: `SEASON_PHASE_FORCE` lines), `server/src/http/admin.ts` (`parseWeatherAdminBody`: `phase`),
`client/src/world/Nature.tsx` (template masks, recolour, flower share), `scripts/lib/server.mjs` (one line),
`scripts/perf-baseline.mjs` (`--phase` and the pin), tests: `shared/test/seasonPhase.test.ts`,
`client/test/groundLook.test.ts`, new `client/test/seasonLook.test.ts`, `client/test/weatherStore.test.ts` (new
cases), `server/test/weather.test.ts` (new cases; the change-key test's patch list gains `phase`, `phaseProgress`),
new `scripts/e2e-seasons.mjs`, `package.json` + `scripts/e2e-all.mjs`, `.env.example`, README ("Weather and
seasons": a "The land through the year" paragraph; env row; admin weather body), ARCHITECTURE (one paragraph in
"Weather and seasons").

**Must not touch.** `MeadowDecor.tsx`, `natureMask` / drift slot code paths (call them, never change them),
materials or shaders (`materials.ts`), `Snowfall.tsx`, `applyWeather`/`weatherLook`, anything in
`shared/src/world/*`.

**Hard constraints (each with a test).**
1. At `summer` every recoloured template's colour array equals its baked array and every flower mesh is visible at
   full count (unit + suite).
2. `info().programs` and frame draw calls never increase versus `summer` at any phase (suite; deep winter may
   decrease calls by the hidden flower meshes).
3. `phaseSeason(seasonPhaseAt(t).phase) === seasonAt(t)` for every hour of two years.
4. Existing suites run in `summer` (harness pin) and `perf:baseline` default still matches the committed reference.
5. `worldDataHash`, movement fixtures, nav and collision unchanged.

**Acceptance.**
1. Unit: 4.1.6; `seasonLook.test.ts` (table monotone over progress, summer = identity, pines never in the canopy
   mask, flower shares); server phase resolution (date, season force, phase force, admin beats env, contradicting
   forces warn), change key includes the phase, payload rounding.
2. `npm run perf:baseline` (default) passes against the committed reference; `npm run perf:baseline -- --tier phone --phase deep_winter`
   and `-- --tier phone --phase spring`: programs equal to the default run, calls ≤ default, triangles ≤ default
   (numbers reported).
3. `npm run e2e:seasons` (port 2718), twice in a row, **five checks** (server: weather on, `SEASON_PHASE_FORCE`
   unset at start, the admin override drives the phase):
   1. Desktop, admin `phase: 'deep_winter'`: `snapshot().seasonLook.phase === 'deep_winter'` within 15 s, flower
      meshes hidden, oak template colours ≠ baked, pine template colours = baked.
   2. Admin → `early_spring`: desktop and Pixel 7 both switch within 15 s; `info().programs` and frame calls not
      above the `summer` values measured in the same run.
   3. Pixel 7 (tier phone), `spring`: blossom on the fruit template, flowers at full count, no context loss.
   4. Forced safe tier: colours change at `autumn` exactly as on phone (same arrays), no extra instances anywhere.
   5. A keyboard walk across the Cove Meadow at `spring` ends at the same server position as the same walk at
      `summer`; zero console errors.
4. Screenshots in `docs/screenshots/seasons/` as listed above.

**Non-goals.** Extra plant instances; bare-branch geometry; planters and building pieces; southern-hemisphere or
per-player seasons; leaves falling; any shader change.

**Regressions QA must watch.** `e2e:snow` (painter, cover), `e2e:weather`, `e2e:meadow`, `e2e:meadow2` (drifts),
`e2e:terrain` (cleared nature repaints), `e2e:build` (runs with `SEASON_FORCE=winter` → deep-winter look),
`e2e:phone`, `perf:baseline` (default and `--tier phone|safe`).

---

### Brief RA — Spring showers: rain, stage 1 (M, 3.5; branches from SW-0, merges after TW)

**What the player gets.** From 1 March about a third of the weather fronts bring rain, mostly as showers: rain, a
dry half hour, rain again. Thin streaks of rain fall around wherever I am looking, the sky goes grey, the paths and
the plaza darken and look wet, and a soft rain sound plays (muffled indoors). When it stops, the ground dries over
about an hour and a half. Settings → Display "Falling snow" becomes **"Falling snow and rain"**. Summer and autumn
get rain more rarely, as the model already says. Winter is exactly as today.

**Rulings (RA).**
- **Model** (`shared/src/weather.ts`, `weatherAt`): when the front's kind is `rain` and `p.rain` is true, the slot's
  position in its front `k = slot − front × per`; for `k ≥ 1`, if `draw(seed, 'shower:' + slot) < CONFIG.weather.showerDryChance`
  the slot is `overcast` with intensity from the overcast range (same `u`). Slot `k = 0` always rains. Nothing else
  in `weatherAt` changes. **Winter is byte-identical** (winter's table has no rain), and `snowCoverAt` is identical
  with rain on or off in every season (rain and overcast both melt): both pinned by tests.
- **Wetness** (append): `export function wetnessAt(nowMs: number, p: WeatherParams): number` replays the slots of the
  last `CONFIG.weather.wet.lookbackHours` from 0: in `rain` `+= wetPerHour × intensity × hours`, otherwise
  `−= dryPerHour × hours`, clamped to 0..1 at each step; 0 when `p.rain` is false. Pure, < 1 ms.
- **Server** (`server/src/weather/index.ts`): `params.rain = opts.rain ?? CONFIG.weather.rainEnabled`; the "hard rule"
  line uses that flag instead of the constant; payload `wetness` = under a weather force: `rain` → its intensity,
  else 0; otherwise model on and rain on → `wetnessAt` rounded to `wet.quantum`; else 0. Change key appended (4.8).
  `rainEnabled()` method. Boot line shows `rain=on|off`.
- **Env** (`weatherEnvFrom`): `RAIN_ENABLED` (default on) → `rain: boolean` in `WeatherEnv`; `WEATHER_FORCE=rain…`
  parsed with `CONFIG.weather.rainEnabled && rain` (refused with the existing warning when off). **Admin**:
  `parseWeatherAdminBody` uses `services().weather.rainEnabled()` for `parseWeatherForce` and its error text no
  longer says "rain is not built yet" when rain is on.
- **Rain falls in the snowfall layer** (`client/src/world/Snowfall.tsx`): still **one** `Points`, **one**
  `ShaderMaterial`, created under exactly the same gate. The gate's density input is
  `max(env.snowfall, env.rainfall)` (`SnowGateInput` gains optional `rainfall`; reasons unchanged). A new uniform
  `uRain` (0..1, eased towards `rainfall > snowfall ? 1 : 0` over 2 s) turns flakes into fast thin streaks: vertex
  speed × (1 + 6 × uRain), sway × (1 − uRain), point size × (1 + 1.6 × uRain); fragment: a thin vertical streak
  (`|gl_PointCoord.x − 0.5|` < about 0.06, fading along y) mixed with the round flake by `uRain`; colour towards a
  grey-blue, opacity × 0.6 for rain. Caps and phone rules exactly as snow (2,400 / 600 / 0; phones after 8 s, no GPU
  trouble pending, `particlesOnPhones`). Snow with `uRain = 0` must look identical to today (before/after
  screenshots compared in the report). `snapshot().snow` gains `mode: 'snow' | 'rain' | 'none'` and `rain` (the
  uniform).
- **Sky** (`client/src/world/env.ts` `weatherLook`/`applyWeather`): rain dims like overcast plus a cooler, darker
  sky and slightly denser haze, by `rainfall`, CPU only. The dev `?weather=rain` override maps to the same look.
- **Wet ground**: nothing to add beyond SW-0 (the painter already reads `env.wetness`). RA tunes `WET_DARKEN` /
  `WET_COOL` only with an orchestrator ruling (they are SW-0 constants).
- **Sound** (`client/src/audio/`): append `'rain'` to `AMBIENCE_LAYERS`, `BED_LAYERS` and `OUTDOOR_LAYERS`
  (muffled indoors by the existing `INDOOR_MUFFLE`); `AmbienceInput.rain?: number`; weight `0.8 × rain`; birds ×
  (1 − 0.7 rain), insects × (1 − 0.8 rain); a synthesized bed in `ambiencePlayer.ts` the way `wind` is made
  (filtered noise, slow level wander, sparse soft droplet ticks), on the ambience bus and its volume settings. Add
  a verification scene in `client/src/audio/verify` if the other beds have one.
- **Settings**: `SettingsPanel.tsx` `DisplaySection` toggle label "Falling snow and rain", hint "Snowflakes and rain
  streaks. Snow on the ground and wet paths stay." Same store key `snowfall`; no migration of settings.
- **Phone readings field** (R1): `shared/src/perfReading.ts` `PerfReadingPayload` gains optional
  `precip?: 'none' | 'snow' | 'rain'` (appended to `PERF_READING_KEYS`; `cleanPerfReading` keeps only those three
  values; `PERF_READING_VERSION` stays 1); `client/src/ui/perfReport.ts` fills it from the snowfall layer at build
  time (`'snow'`/`'rain'` when the layer is visible with count > 0, by `mode`; else `'none'`) and `readingRows` adds
  "Snow or rain falling: No / Snow / Rain"; `server/src/http/perfReadings.ts` `summarize` groups by device × tier ×
  browser × precip (a missing field reads `'none'`). Nothing else in PR changes.

**Scope / files owned.** `shared/src/weather.ts` (showers inside `weatherAt`, `wetnessAt` appended),
`shared/src/config.ts` (4.3), `shared/src/perfReading.ts`, `server/src/weather/index.ts` (rain flag, wetness,
change key, `rainEnabled`), `server/src/env.ts` (`weatherEnvFrom`: `RAIN_ENABLED` lines and the rain-aware parse),
`server/src/http/admin.ts` (`parseWeatherAdminBody` rain lines), `server/src/http/perfReadings.ts` (`summarize`),
`client/src/world/Snowfall.tsx`, `client/src/world/env.ts` (`weatherLook`, `applyWeather`), `client/src/audio/*`
(the rain layer only), `client/src/ui/panels/SettingsPanel.tsx` (the one toggle's label/hint),
`client/src/ui/perfReport.ts` (`precip`), tests: `shared/test/weather.test.ts` (new cases; the rain-share test at
l.138-146 must pass **unchanged**), `shared/test/perfReading.test.ts`, `server/test/weather.test.ts`,
`server/test/perfReadings*.test.ts`, `client/test/snow.test.ts` (new gate cases only), new
`client/test/rainLook.test.ts`, the ambience mix test (new cases), new `scripts/e2e-rain.mjs`, `package.json` +
`scripts/e2e-all.mjs`, `.env.example`, README ("Rain" subsection under Weather and seasons; env rows; Settings
line; "Not verified": rain on real phones), ARCHITECTURE (one paragraph).

**Must not touch.** `Terrain.tsx`, `snowCover.ts`, `seasonLook.ts`, `Nature.tsx` (TW's), any material other than
the snowfall `ShaderMaterial`, the snowfall gate's timing rules.

**Hard constraints (each with a test).**
1. Winter weather byte-identical with rain on and off (10,000 winter slots across 50 seeds); `snowCoverAt`
   identical in all seasons.
2. With `RAIN_ENABLED=0` no payload ever has `kind: 'rain'` and `wetness` is 0.
3. Still exactly one snowfall program: switching snow ↔ rain never compiles (programs constant after the first
   precipitation).
4. Phone gate unchanged: nothing before 8 s, never on `safe`, none with `WEATHER_PHONE_PARTICLES=0`.
5. Rain is visual and audible only (movement, building, snowmen, jumping never read it).

**Acceptance.**
1. Unit: the five constraints above where unit-testable; shower share among slots `k ≥ 1` of rain fronts within
   ±2 % of 0.35 over 20,000 fronts, `k = 0` always rain; `wetnessAt` rises in rain and falls to 0 within 90 min ±
   10 min of the last rain slot at intensity 1; env and admin parsing with rain on/off; `cleanPerfReading` with
   `precip` values and junk; `summarize` grouping.
2. `npm run perf:baseline -- --weather rain:1` and `-- --weather snow:1` on `--tier high` and `--tier phone`:
   calls and programs equal between rain and snow, particles ≤ caps (numbers reported).
3. `npm run e2e:rain` (port 2719; server `WEATHER_ENABLED=1 WEATHER_FORCE=rain:0.8 SEASON_FORCE=spring
   FESTIVE_FORCE=off`), twice in a row, **five checks**:
   1. Desktop: `snapshot().snow.mode === 'rain'`, 0 < count ≤ 2,400, frame calls within +1 of a clear frame in
      the same run; admin → `snow:0.8` then back to `rain:0.8`: `info().programs` unchanged after the first
      precipitation.
   2. Pixel 7: no layer before 8 s, then ≤ 600 particles; the ground's applied wet step > 0
      (`snapshot().snow.cover.wetStep`).
   3. Server restarted with `WEATHER_PHONE_PARTICLES=0`: the phone draws no particles while the wet ground and the
      sky still change; desktop still rains.
   4. Admin → `clear`: particles hidden after the ramp; wetness 0 in the payload and the applied wet step back to 0
      within 120 s.
   5. A 12 m keyboard walk in rain ends at the same server position as in clear weather; a reading built on the
      phone page (`buildReading(false)`) has `precip: 'rain'`; zero console errors.
4. Screenshots `docs/screenshots/rain/`: Town Square in rain, day and dusk, desktop and Pixel 7; snow before/after
   (identical).

**Non-goals.** Puddles, splashes, reflections, thunder, lightning; rain hiding names; rain changing movement;
real-world weather; a separate rain switch for phones (R1).

**Regressions QA must watch.** `e2e:snow` (same layer), `e2e:weather`, `e2e:seasons`, `e2e:readings` (PR preview
rows, the `precip` field), `e2e:festive-build` (snowmen still melt with the cover), `e2e:phone`, `perf:baseline`
(default and the two weather runs).

---

## 6. Shared files (re-derived for `5f2c464`)

| File | Briefs (merge order) | Regions / who goes second |
|---|---|---|
| `shared/src/protocol.ts` | VR, TD, DW, TW (SW-0), RA | VR `HealthResponse.buildId`; TD `C2S` line + payload + `C2SPayloads` + `BuildResultPayload` members; DW two `API` lines; SW-0 `WeatherPayload` members (RA fills `wetness`, adds no line). Append-only, keep every line. |
| `shared/src/weather.ts` | TW (SW-0), RA | SW-0 appends the phase block and `WeatherOverride.phase`; RA edits `weatherAt` (showers) and appends `wetnessAt`. RA second (branches from SW-0). |
| `shared/src/config.ts` | RA | `weather` block only. |
| `shared/src/perfReading.ts` | RA | |
| `server/src/env.ts` | VR, DW, TW, RA | VR one line + `readBuildId`; DW own block; **TW and RA both in `weatherEnvFrom`** (TW `SEASON_PHASE_FORCE`, RA `RAIN_ENABLED` + parse): TW first, RA merges main and keeps both. |
| `server/src/weather/index.ts` | TW, RA | **Same functions** (`evaluate`, `weatherChangeKey`, boot line): TW first; RA second, keeps TW's lines; the change key keeps every appended element (TW's two, then RA's one). |
| `server/src/http/admin.ts` | DW, TW, RA | DW appends two routes + header lines; **TW and RA both in `parseWeatherAdminBody`**: TW (`phase`) first, RA (rain flag) second. |
| `server/src/http/api.ts` | VR | `API.health` body only. |
| `server/src/http/perfReadings.ts` | RA | `summarize` only. |
| `server/src/building/index.ts` | TD | `takeDownSeasonal` + one line in `routeMenuOrders`. |
| `server/src/services.ts` | DW | create + field + `start()` after `gatherings`. `hooks` unchanged. |
| `server/src/index.ts` | VR, DW | VR: cache header on `sendFile(indexHtml)` (only if needed); DW: one line in `shutdown`. Different regions. |
| `server/src/persistence/{db,index}.ts` | DW | R12 only. |
| `client/vite.config.ts`, `client/src/vite-env.d.ts`, `client/src/net/connection.ts`, `client/src/App.tsx` | VR | |
| `client/src/net/index.ts` | VR | one import line. |
| `client/src/net/rateLimit.ts` | TD | one line. |
| `client/src/net/weather.ts` | TW (SW-0) | RA reads only. |
| `client/src/ui/Hud.tsx` | VR, TD | VR `TopBar` (pill, clock hiding); TD `Toasts()` one line after `<KeepPlaceToast />` (+ the hint flag next to `ControlsHint` if needed). VR first; different functions. |
| `client/src/ui/promptSlot.ts`, `client/src/ui/localState.ts` | TD | |
| `client/src/ui/ui.css` | VR, TD | appended rules each; keep both. |
| `client/src/ui/panels/SettingsPanel.tsx` | RA | the snowfall toggle's label/hint only. |
| `client/src/ui/perfReport.ts` | RA | `precip` + one preview row. |
| `client/src/build/{BuildUi,sync}.tsx/ts`, new `build/takeDown.ts` | TD | |
| `client/src/world/{snowCover,Terrain,seasonLook,Nature}.ts(x)` | TW (SW-0 + own) | RA never edits them. |
| `client/src/world/env.ts` | TW (SW-0 fields), RA (`weatherLook`/`applyWeather`) | SW-0 first; different regions. |
| `client/src/world/Snowfall.tsx`, `client/src/audio/*` | RA | |
| `scripts/lib/server.mjs` | TW | one line in `weatherDefaults`. |
| `scripts/perf-baseline.mjs` | TW | `--phase` + the pin. RA uses `--weather rain:1` as is. |
| `package.json`, `scripts/e2e-all.mjs` | VR, TD, DW, TW, RA | one line each (DW also `restore-backup`), after `leftovers`, in port order; keep every line. |
| `.env.example`, README env table | VR, DW, TW, RA | own rows. |
| `README.md`, `docs/ARCHITECTURE.md`, `docs/DEPLOY.md` | all | own sections / paragraphs only. |

Only two functions are edited by two briefs: `weatherEnvFrom`/`parseWeatherAdminBody`/`evaluate` (TW then RA, both
in the weather area by design) and `Toasts()`/`TopBar` stay single-owner per function.

---

## 7. QA plan for the combined tree

1. **Gate per merge** (orchestrator): typecheck, `npm test`, the merging brief's suite twice, the suites in its
   "Regressions QA must watch", `perf:baseline` default against the committed reference (TW and RA also their named
   `perf:baseline` runs).
2. **After all five (combined run):**
   - `e2e:all` (weather/festive off, phase pinned to summer by the harness).
   - `e2e:all` once more with `E2E_WEATHER=on SEASON_FORCE=spring WEATHER_FORCE=rain:0.8` (every suite passes in
     the rain, wet ground on, spring look), and once with `E2E_WEATHER=on SEASON_PHASE_FORCE=deep_winter
     WEATHER_FORCE=snow:0.8 WEATHER_FORCE_COVER=0.6` (winter look under snow).
   - `server-integration`, `smoke-two-clients`, `e2e-player`, `e2e-ui` (`--with-ui`), the load test
     (`load-clients`: 0 corrections; a server restart mid-run: every client rejoins once, no rejoin storm beyond
     the per-address `matchmake` bucket).
   - `perf:baseline --tier phone|safe` at `--phase deep_winter`, `--phase spring`, `--weather rain:1`: no new
     program, calls ≤ the summer/snow numbers.
   - Movement fixtures and `worldDataHash` unchanged (`git diff 5f2c464 -- shared/src/world shared/test/fixtures server/test/fixtures` empty).
   - A real deploy rehearsal on the local production build: start, open two pages, rebuild the client with one
     changed file, restart: both pages show the update pill; reload: gone.
3. **Abuse probes (scripted with protocol clients and `curl`; record each result):**
   - **TD:** `build_take_down_seasonal` from a guest with no pieces, from a profile with only non-festive pieces,
     with junk payloads (array, string, huge `reqId`, extra keys), 30 in a burst (rate-limited after the bucket;
     nothing of anyone else's changes), before join (ignored).
   - **VR:** `/api/health` exposes only `buildId` beyond today's fields; a `BUILD_ID` with `../`, spaces or 200
     chars is ignored; no client path reloads automatically (watch a page for 2 min after a mismatching restart).
   - **DW:** both routes without a token, with a wrong token, with the token over `rest` limits; two concurrent
     backups (409); a backup 1 min after the last (429); `BACKUP_MAX_MB=1` (refused, readable text); the backup
     file contains no `ADMIN_TOKEN`/`SESSION_SECRET` (they are env, not in the DB — grep to prove it); pruning
     boundaries with a server clock offset only in unit tests (no system clock changes); `PRUNE_TRIVIA_DAYS=0`,
     `-3`, `abc` (off, one warning).
   - **TW/RA:** admin weather body with `phase: 'monsoon'`, `phase: 7`, `weather: 'rain:2'` (clamped),
     `weather: 'rain'` with `RAIN_ENABLED=0` (refused), `{reset:true}` clears the phase too.
   - **PR field:** readings with `precip: 'hail'`, `precip: 1`, `precip` 10 KB: dropped field, reading kept or
     refused exactly as other junk fields are today.
4. **Phone checks in emulation:** at 390×844 and 844×390 with the update pill, the take-down note, the today card,
   a gathering note and the readings prompt all wanting the screen: one prompt toast at a time, the pill never
   wraps the top bar, nothing over a control. Rain and the season looks on tier `phone` and a forced `safe`.
5. **Screenshots review:** `docs/screenshots/{seasons,rain}/` plus the pill and the outdated card on Pixel 7, the
   take-down note and button.

**Cannot be verified here** (to go into README "Not verified" by the briefs and QA):
- real phones: the cost of rain particles and of a season recolour step on the owner's Pixel; how the rain sound
  feels on phone speakers;
- whether a real Fly deploy serves the new `index.html` at once (Fly's proxy does not cache, but this was never
  observed), and the update pill on the live world;
- a backup and restore on the Fly volume (only local PGlite here); the dump's memory and stall on the real machine
  with players on;
- WebKit / iPhone: the rain streaks (point sprites) and the pill layout;
- a hosted Postgres: DW's disk report on `pg` (the backup route refuses there by design).

---

## 8. Rulings

| # | Decision | Reason |
|---|---|---|
| R1 | **Owner Q1, rain on phones — reversible committee call, owner may overturn.** Phones (tier `phone`) get falling rain **by default**, under exactly the snowfall layer's rules (lazy, ≥ 8 s, no GPU trouble pending, cap 600, never on `safe`). The switch is the existing `WEATHER_PHONE_PARTICLES=0` (`fly secrets set …`, a restart): phones then get the grey sky, the wet ground and the sound but no falling snow or rain. RA adds `precip` to the phone readings so the committee's rule ("off if snowfall costs a median phone > 15 % frame rate or caused any context loss") becomes checkable; the owner reads it before 1 March (section 10). | No phone readings can be seen from here, and today's readings cannot separate snowy frames (`perfReading.ts` has no weather field). Rain is the same program, cap and gate as the snow the owner reports working on the Pixel 10 Pro XL. Rain and snow never fall together, so one switch is enough, and overturning is a one-line secret with no code change. Spring rain starts 1 March, which leaves the snowy weeks of January-February to gather readings with the new field. |
| R2 | **Owner Q2, copies of the world — reversible committee call, owner may overturn.** No new service and nothing that costs money: Fly's daily volume snapshots stay; DW adds a manual backup download to the owner's computer (about once a week, documented); extending the volume is the owner's decision, prompted by DW's 70 % warning. | Product rule (no paid or external services). A download needs no credentials outside the existing admin token. |
| R3 | **Owner Q3, snowball fights (SF) — reversible committee call, owner may overturn: parked to next winter.** Design kept for then: Snow play opt-in by both players, off by default, blocking/muting stop it, no scores, plus a server kill switch `SNOWPLAY_ENABLED` (default on once built). | Capacity (14.5 days with it, beyond the 10-13 target); its useful window after the cycle's QA and deploy is about six weeks of January-February snow, then nine dormant months; it is the first thing one player does to another and MO's in-game moderation has not yet been used by real players (the same reason HI is held); there is no evidence yet that two players are often online at once (AR's visitor numbers and GA's attendance will tell). Re-propose in the November 2027 cycle, or sooner if the owner asks. |
| R4 | **Owner Q4, currency — reversible committee call, owner may overturn: stays out.** Revisit at the cycle 10 vetting with a few weeks of MO and GA in real use. | Nothing in this cycle needs it; the condition the owner set ("after a few weeks of real players") cannot be judged yet. |
| R5 | VR's build id is a content hash of the client and shared sources, compiled in and written to `client/dist/build-id.txt`; `BUILD_ID` env for tests | `.git` is not in the Docker build context; a content hash is stable across rebuilds and ignores server-only deploys. |
| R6 | VR drops `minClientProtocol`; it fixes the endless rejoin on `protocol_mismatch` instead | The server already enforces an exact protocol version (`WorldRoom.onAuth`); the defect is the client's endless retry (`connection.ts` l.170-173). |
| R7 | A forced phase implies its season; `SEASON_FORCE` alone means that season's middle phase; admin beats env | One consistent world: the weather model and the land never disagree about the season. |
| R8 | TW pins `SEASON_PHASE_FORCE=summer` in the test harness and `perf:baseline` | Otherwise every existing suite and the perf reference change with the calendar from the day TW merges (`weatherDefaults` pins weather and festive, not the season). |
| R9 | TW shows the seasons by CPU recolouring of existing templates, flower mesh visibility/count and the ground painter: no new instances, programs, calls or triangles | Instance colours would tint trunks too (merged templates); matrix hiding would fight two existing writers; new instances would add phone triangles for a cosmetic. |
| R10 | One interface commit SW-0 (TW) carries the phase function, the payload fields, the client weather fields and the generalised painter; RA branches from it | Both briefs edit the same weather files; real types beat stubs that conflict at merge (08w R2). |
| R11 | TD removes only the caller's own festive pieces, skips anything with dependents or a sitter, one `build` token and one broadcast per call; the "Keep them" choice is local per device | Implements the owner's 3 December ruling without any path that removes someone else's work; a server flag for a one-time note is not worth a message. |
| R12 | DW may add exactly one optional method to `server/src/persistence/db.ts` (`dumpDataDir`, PGlite only) and one to `PersistenceService` (`backup()`); nothing else in `persistence/*` | The PGlite handle is private to `db.ts`; this is the smallest way to a consistent dump. Migrations stay untouched. |
| R13 | DW: expired-session cleanup on by default (30-day margin), trivia pruning off until the owner sets `PRUNE_TRIVIA_DAYS` ≥ 14 | Expired sessions can never be used again (`auth/index.ts` l.185); trivia is history some may want, so the owner decides. |
| R14 | DW warns when the last 7 days hold > 4,000 events | The Gazette reads at most 5,000 events per issue (`persistence/index.ts` l.396). |
| R15 | RA keeps the first slot of every rain front wet; only later slots may be dry | A front announces itself with rain, and the existing rain-share test (`shared/test/weather.test.ts` l.138-146) stays unchanged. |
| R16 | RA adds `precip` to PR's readings (optional, version stays 1) and groups the admin summary by it | Without it the rain-on-phones rule cannot be measured (R1). |
| R17 | New suites on ports 2716-2721 | 2700-2715 and 2724 are taken; 2713 is `WEATHER_PORT + 10`. |
| R18 | No migration anywhere | `world_kv`, existing tables, memory and browser storage cover every need. |

---

## 9. Not approved this cycle (verdicts)

| Code | Verdict | Reason |
|---|---|---|
| **SF** Snowball fights | **parked** (to the November 2027 cycle) | R3. |
| **SG** Garden pieces for spring | **held** (cycle 10, for April) | Needs TW's phases in the tree first; three catalog appends extend the live kind-order pin (`catalog.ts` l.77) and add ≈ +6 calls per staged garden; the slate is full. Players' planters still bloom in the snow until then (README note by TW). |
| **AL** The island almanac | **held** (after RA has run a spring) | Its spring rows need rain days; the override log it needs (`weather:overrides`) does not exist yet, so its record would start empty anyway. |
| **HI** Hello, newcomer | **held** | Marking newcomers is safer once MO has been used by real players for a few weeks (unchanged from the proposals). |
| **KS** Keepsakes from gatherings | **held** | GA has been live for days, not weeks; keepsakes need real attendance to remember. Re-size against `gatherings/index.ts` (gatherings live in `activity_notes` + one `world_kv` row each). |
| **SH, RP, SD, CU** | **held** as in cycle 08 | Nothing changed for them; CU per R4. |

---

## 10. Needs owner (short list)

1. **Deploy** stays your step (`fly deploy`; a few seconds' disconnect). Deploy **TD before 7 January** if you can,
   and VR as early as possible (it only helps from the deploy after the one that ships it).
2. **Before 1 March, read the phone readings once** (real devices only you have): `GET /api/admin/perf` with your
   admin token. Compare phone rows with `precip: snow` against `precip: none`. If the median frame rate with snow
   is more than 15 % lower, or anyone reported a lost context with snow, run
   `fly secrets set WEATHER_PHONE_PARTICLES=0`; otherwise do nothing (R1).
3. **A real-device look on your Pixel** after deploy: the island in the deep-winter look without snow (does it look
   sad?), and later the first rain. Real devices cannot be checked here.
4. **Download a backup** once after DW ships (`curl -H "Authorization: Bearer $ADMIN_TOKEN" -o elsewhere.tar.gz https://<app>/api/admin/backup`)
   and keep it. Decide on `fly volumes extend` (costs money) only if the disk line passes 70 %.

Reversible committee calls you may change at any time: rain on phones (R1), backups (R2), snowball fights parked
(R3), currency out (R4), trivia pruning off by default (R13), the 35 % shower gaps. Nothing in this cycle costs
money, needs an external service or removes anything you asked for.
