# Cycle 10 — Vetting decisions: seasons you can read, steadier suites, the server's memory, the Seed House garden

Date: 2026-12-05. Base: `cff48e5` on `ccr-f9fce3a0-enahy8` ("Merge branch 'cycle9-qa'"), which holds all of cycle 08,
all of cycle 09 (VR, TD, DW, TW, RA) and the cycle 09 combined QA (fixes, probes, docs). The proposals
(`cycle-10-proposals.md`) were written on `c161de4`, **before** cycle 09 QA reported; every candidate below was
re-checked against `cff48e5` and against the QA results in README "Testing" and "Not verified, Cycle 09 (QA notes)".
This was a read-only pass: nothing was built, tested or launched. The file is written to be read cold: a builder
needs nothing else apart from the code.

**Decision authority.** The owner delegated the decisions to the committees and has not answered the four owner
questions. They are settled here as rulings (section 8, R1-R4), each marked *reversible committee call, owner may
overturn*, and each designed so that overturning it is a switch, a constant or a small follow-up, not a rewrite.

Checked:
- `docs/ideas/{README,backlog,cycle-09-decisions,cycle-10-proposals}.md`, README "Testing" (cycle 09 tree) and
  "Not verified / known limitations" (Cycle 09 QA notes), `docs/DEPLOY.md` ("After it is live": backups, "If the
  machine runs out of memory"), `fly.toml` (`memory = "1gb"`), `package.json`, `scripts/e2e-all.mjs`,
  `scripts/lib/{server,browser,phone,seed}.mjs` (`weatherDefaults` l.144-153, `hopToward` l.81, `keyboardWalk`
  l.364), `scripts/e2e-{ui,build,build2,activities,rain,snow,resync,weather,festive-build,seasons}.mjs`,
  `scripts/load-clients.mts`, every `scripts/*.mjs` port default (2700-2721, 2724, 2730-2732, 2740, 2742 taken);
- shared: `config.ts` (`maxClientsPerRoom` l.42, `rateLimits.report` l.81, `matchmake` l.91, `abuseStrikes` l.195),
  `activities.ts` (`StationKind`, `StationDef`, `STATIONS` l.63), `memory.ts` (`WorldEventKind`), `protocol.ts`
  (piece wire row l.767), `world/interactables.ts` (stations map l.310-326, `natureNeutral` l.78),
  `world/{colliders,nature,decor,buildings,paths}.ts` (every reader of `INTERACTABLES`),
  `building/{catalog,protected,clearing}.ts` (read only), `test/seasonalPieces.test.ts` (kind-order pin l.74-85);
- server: `services.ts` (l.95-119), `rooms/WorldRoom.ts` (read only: interact range and `sameSpace` l.763-790),
  `activities/index.ts` (`interact` default case l.851-856), `gatherings/index.ts` (`report` l.425-428,
  `room.onMessage` from `onPlayerJoin` l.520, l.594), `http/addressLimits.ts` (`guardClientAddresses`),
  `http/admin.ts` (weather routes l.236-260, `parseWeatherAdminBody`), `http/api.ts` (`worldDataHash` l.97-103),
  `housekeeping/index.ts` (`memoryCeilingBytes` l.49, backup guard l.457-464), `persistence/index.ts`
  (`WorldEventRepository` l.106-114, `range()` l.397-398, `WorldStateRepository` kv/sets l.123-136),
  `persistence/migrations.ts` (`world_events` id TEXT, indexes l.82-83; read only), `gazette/index.ts`
  (`buildArticles` l.66, `checkEarly` l.184, `compileIssue` l.199-228), `weather/index.ts` (override is memory only);
- client: `world/{seasonLook,env,Snowfall,Lighting,Nature,World}.ts(x)` (`STRAW` l.47, `DULL`/`FRESH` l.112-113,
  `flowerShare` l.179, `applyWeather` rain block l.372-381, `RAIN_DAY` l.146, Lighting shadow setup l.20-126),
  `world/arch/{decor,kit}.ts` (the flower cart and window boxes are merged town geometry), `activities/Panels.tsx`
  (station panel switch l.725-748), `activities/model.ts`, `player/interaction.ts` (station → activity panel
  l.358-362; read only), `net/{connection,gatherings,rateLimit,index}.ts`;
- the installed three 0.187: `LightShadow.intensity` feeds the `shadowIntensity` uniform
  (`WebGLLights.js` l.301, l.340), so changing it is a uniform value, not a recompile.

Sizes are for one builder: **S ≤ 1.5 builder-days, M 2-4.** Each brief has at most one suite of ≤ 5 checks
(desktop + Pixel 7 touch through `launchBrowser`; TS adds no suite, it steadies existing ones). Builders run only
typecheck, unit tests, their own suite (twice in a row) and anything their acceptance names; keep CPU use modest
(one browser suite at a time per builder; see the wave schedule in 1.2).

**No migration in the whole cycle** (#8 stays free). Every brief fits `world_kv`, `world_sets`, memory, existing
tables or the browser's own storage.

---

## 1. Summary

| Code | Name | Size | Merge slot | Wave | Can start | Must wait for |
|---|---|---|---|---|---|---|
| **TS** | Steady suites: the two red checks, the walk helpers, the phase-force leak, bots that rejoin | S (2) | 1 | 1 | now | — |
| **MQ** | Reports per profile, a seat-burst guard, and a log of weather overrides | S (1.5) | 2 | 1 | now | — |
| **MM** | Know the server's memory; a Gazette that reads the whole week | M (2.5) | 3 | 1 | now | — |
| **SL** | Seasons you can read: a cool winter, a green spring, rain you can see by day | S-M (2) | 4 | 2 | when TS has merged (about day 2) | TS merged (its suite runs on the steadied helpers) |
| **SD** | The Seed House garden, stage 1 (shared plots, no interior) | M (4) | 5 | 1 (code) → 2 (suite) | now | its suite after TS merges; merges after MM |

**Total ≈ 12 builder-days** (target 13; the spare day is contingency for TS's undiagnosed check and SD's outdoor
anchor). **No interface commit this cycle** (R10): SG and its SG-0 export are deferred, and SD draws its own flower
heads. Every dependency between briefs is a merge order on a named shared file (section 6). Every builder merges
the integration branch into theirs before finishing and re-runs typecheck, unit tests and their suite after that
merge. A brief in a later slot may merge before an earlier one **only** if the two share no file in section 6 and
the orchestrator says so; SL and SD never merge before TS.

### 1.1 Decisions on all eight candidates

| Code | Decision | Reason (one line; details in section 2 and 9) |
|---|---|---|
| **SL** | **approved**, slot 4 | Cycle 09 QA's screenshot review confirms every complaint; must be live before 15 February (snowdrops) and 1 March (spring, rain). Client-only, uniform values, zero programs. |
| **MQ** | **approved, resized**, slot 2 | The moderator auto-mute and "one burst = one mute" are **fixed** on `cycle9-qa` (`server/test/moderators.test.ts`): removed. Keeps gathering reports per profile and the seat-burst guard; takes AL's weather override log (0.5 day) so the record is honest from 1 March. |
| **MM** | **approved**, slot 3 | The live machine's biggest unknown (470-680 MB with an empty world against 1 GB); decides whether backups can run there and whether 2 GB is ever needed (R2). Folds the 5,000-event Gazette cliff. |
| **SD** | **approved** (stage 1), slot 5 | The spring headline, together without being online at once. Plots are collider-less outdoor stations (R7); own flower heads (no SG-0); `world_kv` / `world_sets` only. |
| **TS** | **approved, reshaped**, slot 1 | **Against the committee's hold.** Two checks fail in `e2e:all` on most runs (`build2` 12 in 3 of 4, `activities` 9 in half at load 3.5-4) and `e2e-ui` fails 1 of 2: every later merge in this cycle would be judged on red suites. The unit-timeout part is dropped (measured 2.2 s of 5 s). |
| **SG** | **parked** to cycle 11 (first in line) | Capacity: with TS in, SG would make six briefs and 14 days. Its value is April-May, still reachable from cycle 11; the catalog rule it needs is ruled now (R6) so it can start at once then. Planters blooming in snow only matter next December. |
| **PO** | **parked** to cycle 11 | Cosmetic phone overlays; touches nothing in the slate, so it is the first filler if a builder frees up. Folds the new place-name-banner-over-toast finding. |
| **AL** | **parked** to cycle 11, after a spring | Still needs real rain days to show. Its prerequisite, the override log, is built now inside MQ. |

### 1.2 Build schedule (waves; 4 CPUs, at most 2-3 browser-heavy workers at once)

| Wave | Starts | Workers | Browser-heavy at once | Notes |
|---|---|---|---|---|
| **1** | day 0 | **TS** (browser-heavy: repeated suite runs), **MQ** (server; one short browser suite at the end), **MM** (server; the memory profile is CPU-heavy for minutes at a time), **SD** (server service, client panel and meshes; **no browser runs until TS merges**) | 1-2 (TS, plus MQ's suite briefly) | TS's repeat runs want the natural load of three other workers (that is where the checks fail). MM runs its three profile runs while MQ is not running its suite and reports the load average next to each. |
| **2** | when TS merges (about day 2) | **SL** (browser-heavy: suite, noon screenshots), **SD** (its `e2e:seedhouse` and screenshots), MM finishing | 2-3 | MQ and TS are done. SL and SD run their suites one at a time each; never more than three Chromium-driving processes on the machine. |
| QA | after SD merges | combined QA (section 7) | 1 (one suite at a time) | No builder running. |

Calendar: about 2 working days for wave 1's short briefs, 4-5 for SD; the cycle can be merged by mid-December,
far ahead of the dates that matter (SL live before 15 February; SD before 1 March).

### 1.3 Changes to the proposals' slate and order, and why

- **TS enters at slot 1 and merges first; SG leaves.** Cycle 09 QA: `e2e:build2` check 12 fails in 3 of 4 runs
  (diagnosed: the hop helper picks B's own spot when the target is behind House 1's roof from the phone camera),
  `e2e:activities` check 9 in about half the runs at load 3.5-4 (undiagnosed), `e2e-ui`'s mailbox walk 1 of 2, and
  five suites let an outer `SEASON_PHASE_FORCE` leak in. A combined QA that starts from two known-red checks
  cannot tell a new regression from an old flake; TS costs 2 days and pays back in every merge gate of this cycle
  and every later one. SG (3 days) is the committee's own first drop "if capacity is short".
- **TS is reshaped**: the vitest-timeout work is dropped (QA measured the slowest named tests at ≤ 2.2 s of 5 s in
  three full runs at load about 5: 2.3× slack); the walk-tolerance work is dropped (QA already rewrote `rain` check 5
  to assert what rain could change). In: the two red checks, `e2e-ui`'s walk, the hop helper's give-up message,
  the phase-force leak (central harness rule), and bots that rejoin after a restart.
- **MQ drops the moderator item** (fixed on `cycle9-qa`) and takes **AL's override log** (the committee's "if the
  vetter has half a day spare"). Its size stays 1.5.
- **SD loses SG-0** and draws its own flower heads (`client/src/world/Garden.tsx`); when SG comes in cycle 11 it may
  reuse SD's heads, not the other way round.
- **SL keeps its size** but its screenshots are taken **at noon** (the cycle 09 meadow shots were all at 17:00
  golden hour) and its winter look is behind **one constant** (R3).
- **MM does not edit `fly.toml`.** A heap cap, if the numbers call for one, is written up for the owner
  (needs-owner), not deployed by a builder.

---

## 2. What changed since the proposals (item by item)

Marks: **needed** = still needed as proposed; **done** = already in the tree (cited); **changed** = still needed
but the brief below differs from the proposal; **new** = found by cycle 09 QA or by this vetting.

### Cycle 09 QA facts the committee did not have (merged at `cff48e5`)
| Fact | Source | Affects |
|---|---|---|
| Moderator's own `mod` flood is refused but no longer a strike; one burst of refusals = one auto-mute | README Not verified, Cycle 09 (QA notes), "Fixed on `cycle9-qa`"; `server/test/moderators.test.ts` | MQ item 1 **done**, removed |
| `e2e:build2` 12 fails ~3 of 4 runs (hop picks own spot; target behind House 1's roof from B's camera) | backlog row "e2e:build2 check 12" | TS |
| `e2e:activities` 9 fails ~half the runs at load 3.5-4, undiagnosed (`ACT_VERBOSE=1` not yet tried) | backlog row "e2e:activities check 9" | TS |
| `e2e-ui` mailbox walk fails 1 of 2 | backlog row "e2e-ui walk helper and the roof rule" | TS |
| rain, snow, resync, build set only `SEASON_FORCE`, so an outer `SEASON_PHASE_FORCE` leaks in (weather fixed by hand) | backlog row "Suites that set SEASON_FORCE but not SEASON_PHASE_FORCE"; this vetting also finds `e2e-festive-build.mjs` l.58 | TS (central rule) |
| load-clients bots do not rejoin after a restart | backlog row | TS |
| Slowest unit tests 2.2 s vs 5 s | README Not verified, Cycle 09 (QA notes), *Timing* | TS: timeout work dropped |
| Town Square nearly identical in every phase; meadow shots all at golden hour; deep winter without snow reads as hay; snowdrops unreadable on a phone; spring ≈ summer; daytime rain nearly invisible on a phone under hard shadows (dusk fine) | README Not verified, *Seasons and rain screenshots* | SL **confirmed**; noon shots |
| After a rejoin the fading place-name banner draws over a prompt toast | README Not verified, *Phones* | PO (parked) |
| Phone 548 / safe 322 draw calls default view; **programs 48 phone / 38 safe** (first recorded); rain +1 program +1 call on phone | README Testing, Cycle 09 tree | **the perf baseline for this cycle** (section 3 rule 8) |

### TS
| Item | Mark | Evidence / change |
|---|---|---|
| vitest timeouts under load | **dropped** | Measured 2.2 s of 5 s (2.3× slack). Not worth a brief; a test that times out later gets its own row with a measured cost. |
| `goInteract` in `e2e-ui.mjs` (l.96) clicks the ground part-way, roof-blind | **needed** | Fails 1 of 2 runs in cycle 09 QA (mailbox_post_office). Reuse `hopToward` (`scripts/lib/browser.mjs` l.81). |
| Hop helper's silent give-up | **needed, changed** | Diagnosed by QA: when every tap near the target is under a roof, the nudge chooses the "free" spot nearest the target even when it is the walker's own spot. TS makes the nudge require progress and the message name the cause; `build2` 12's last leg walks by keyboard (`keyboardWalk`, l.364). |
| Walk tolerances | **dropped** | `e2e:rain` check 5 already rewritten by QA (asserts what rain could change). |
| `activities` 9 | **new** | Diagnose first (`ACT_VERBOSE=1`, server log of the Workshop contribution); fix if test-side, stop and report if not. |
| Phase-force leak | **new, changed** | One rule in `weatherDefaults` instead of five suite edits (TS ruling). |
| load-clients rejoin | **new** | Bots reconnect with backoff after a close; the report counts rejoins. |

### MQ
| Item | Mark | Evidence / change |
|---|---|---|
| Moderator auto-mute | **done** | `cycle9-qa`; removed from the brief. Do not touch `server/src/moderation/moderators.ts`. |
| Gathering reports per profile | **needed** | `gatherings/index.ts` l.426 `take(sid, 'report')`; becomes `take(\`report:${pid}\`, 'report')` (`RateLimiter.take(key: string, …)` accepts any key). Player reports in `WorldRoom.on()` stay per session (rooms are never touched; recorded limit). |
| Matchmake seat burst | **needed** | `addressLimits.ts` `guardClientAddresses` takes one `matchmake` token (60, 1/s) per POST; 60 > `maxClientsPerRoom` 50; each POST reserves a seat 15 s (Colyseus 0.18). A second short bucket `matchmakeBurst` in the same guard. |
| Weather override log (from AL) | **new here** | Nothing writes `weather:overrides` (`weather/index.ts`: the admin override is memory only). Small module + one call in the admin route + one boot call. |

### MM
| Item | Mark | Evidence / change |
|---|---|---|
| Memory profile script | **needed** | No measurement exists; DEPLOY.md calls the 1 GB "an estimate, not a measurement". |
| Memory block in the disk report, daily line, warning | **needed** | `housekeeping/index.ts` has `rss` only inside the backup guard. |
| Guard ceiling scaled to the machine | **needed** | `memoryCeilingBytes: 850 * MB` (l.49) is fixed. |
| Paged Gazette read | **needed, changed** | `range()` is one implementation for PGlite and `pg` (no "Postgres twin" exists). `world_events.id` is TEXT, ordered `id ASC` today: the pager keys on `id` (same order), within the `ts` window (`world_events_ts_idx`). `checkEarly` (l.184) also reads `range()`: it switches to the pager or a count. |
| Heap cap in `fly.toml` | **changed** | Not edited by MM; written up for the owner if measured (R11). |
| Weekly peak across restarts | **new** | A peak "this week" that resets on every deploy is useless for R2; stored in `world_kv` (R8). |

### SL
| Item | Mark | Evidence / change |
|---|---|---|
| Cool winter ground and canopies | **needed** | `STRAW` (l.47) warm multiplier, `DULL` warm brown (l.112). Behind one constant (R3). |
| Winter light | **needed** | `env.ts` `updateEnvironment` has no season term. |
| Snowdrops you can see | **needed** | `flowerShare('late_winter')` 0.25 (l.179); petals at summer size. |
| Green spring | **needed** | `FRESH` only on early-spring canopies at ≤ 0.4 (l.113, l.150). |
| Rain by day | **needed, checked** | `applyWeather` rain: sun × (1 − 0.3r), sky × (1 − 0.12r) (l.372-381); `RAIN_DAY` pale (`Snowfall.tsx` l.146). `shadow.intensity` is a plain uniform in three 0.187 (checked). |
| Town Square looks the same in every phase | **changed (partly out of scope)** | The flower cart and window boxes are merged into the town's building geometry (`world/arch/decor.ts` l.43-52, `kit.ts` `flowerBox` l.197): recolouring them is not a table change. The square changes through SL's light and rain; its flowers wait for SG (cycle 11). |
| Screenshots at noon | **new** | QA: every meadow shot was at 17:00 golden hour. |

### SD
| Item | Mark | Evidence / change |
|---|---|---|
| Outdoor stations | **changed** | Stations are interior-anchored (`interactables.ts` l.310-326 calls `interiorAnchor` and `getInterior(...)!`); House 4 is a closed cottage with no interior. An optional `outdoor` block on `StationDef` and one branch in the stations map (R7). |
| New interactables change more than `worldDataHash` | **new** | Five readers iterate `INTERACTABLES`: `colliders.ts` l.105 (stations give no collider), `nature.ts` l.56 (skipped when `natureNeutral`), `decor.ts` l.67 (garden fence posts keep 0.75 m clear of every interactable), `clearing.ts` l.74 (trees near an interactable are kept), `protected.ts` l.134 (build and nature margins). R7 pins all of them. |
| Panel route | **checked** | Server `activities.interact` default case answers `{ panel: 'activity', station }` (l.855); client opens it (`interaction.ts` l.361) and `activities/Panels.tsx` picks the panel by `StationKind`. No edit to `client/src/player/*` or `server/src/activities/*`. |
| Messages | **needed** | Registered from `onPlayerJoin` (`gatherings/index.ts` l.520, l.594 pattern); `WorldRoom.ts` untouched. |
| Flower heads from SG-0 | **dropped** | SG parked; SD's own procedural heads in `Garden.tsx`. |
| Gazette names actors | **new** | `buildArticles` names `e.actors` (`namesOf`, l.73): `garden_bloom` events carry **no actors**. |

---

## 3. Binding rules (every brief; restated where they bite)

1. **No secrets in the client.** No API key, database credential, `SESSION_SECRET` or `ADMIN_TOKEN` reaches a
   browser, a bundle, a client response or a log line a client can read. The weather override log and the memory
   line are admin-token only.
2. **Authentication, validation, access control and rate limiting on everything new.** New C2S message: a joined
   player with a profile, a plain-object payload, typed fields, a per-profile rate limit, **every rate-limit
   refusal also calls `moderation.noteRateLimited(ctx, sid, action)`** (the general abuse rule), refusals answered
   with a typed result. New REST field or route: the admin token (existing `route()` wrapper) and the `rest`
   per-IP limit.
3. **Server authority.** Garden stages, packets, waterings and blooms; the season phase; seat admission: decided by
   the server. The client only draws them.
4. **Real multiplayer only.** No simulated players, keepers that water, bots in production, fake counts or
   fabricated events. The Gazette reports only what real profiles did, as counts.
5. **Player text:** no brief in this cycle adds player-written text.
6. **No paid or new external services or infrastructure.** No cloud storage, CDN, push, analytics, device lab.
   Scaling the machine or the volume is the owner's (needs-owner).
7. **No migration.** No edit to `server/src/persistence/migrations.ts`. Storage is `world_kv` / `world_sets`
   through the existing `WorldStateRepository` methods, plus MM's one ruled read method (R8). If a builder finds a
   migration unavoidable, they stop and report.
8. **Phones and the perf baseline.** On tiers `phone` and `safe`: no new shader program, no new real-time light,
   nothing new compiled, uploaded or drawn in the world's first frame. **Baseline from now on** (cycle 09 QA,
   `perf:baseline`, SwiftShader, default view, summer pin): **programs 48 phone / 38 safe; draw calls 548 phone /
   322 safe**; with `--weather rain:1` phone has one more program and one more call (49 / 549), safe none.
   `npm run perf:baseline` (default) must still match the committed reference. Every new on-screen control is
   checked with `elementFromPoint` at 390×844 and 844×390 against the joystick, the action, jump and camera
   buttons, the toasts, the top bar and the bottom nav.
9. **Commits:** local only, on your own branch/worktree; never push, never open a PR. End each message with the
   attribution lines from your own session instructions. No model identifiers in repository files.
10. **When blocked:** stop and report (what, where, what you tried). Never work around a refused permission, never
    weaken a test or a rule to make it pass, never edit a file outside your list without an orchestrator ruling.
11. **Never touch (all briefs):** `server/src/rooms/*`, `server/src/persistence/{migrations,db}.ts`,
    `shared/src/collision.ts`, `shared/src/levels.ts`, `shared/src/jump.ts`, `shared/src/building/*`,
    `shared/src/world/*` **except** SD's R7 lines in `interactables.ts`, every movement fixture
    (`shared/test/fixtures/*`, `server/test/fixtures/*`), `client/src/player/*`, `server/src/moderation/moderators.ts`
    (fixed by QA), `fly.toml`, `Dockerfile`. `server/src/persistence/index.ts` only by MM under R8.
    `client/src/world/*` only by SL (its listed files) and SD (`Garden.tsx` new, one mount line in `World.tsx`).
    `scripts/lib/*` only by TS.
12. **World data.** `worldDataHash` changes only by SD's appended garden interactables (by design). `COLLIDERS`,
    nature positions, clearable nature, garden fences, navigation and the movement fixtures stay identical (R7).
    Season looks and rain never touch movement, collision, building rules, snowmen or jumping.
13. **Desktop and phone.** Every player-visible change is checked on desktop (1440×900) and Pixel 7 touch.

---

## 4. Shared interface (binding)

Names, types and places below may not change without an orchestrator ruling. A brief may add **optional** fields
to its own types. Append-only everywhere: new members at the end of their object/union, in merge order; on a merge
conflict keep every line. **There is no interface commit this cycle (R10)**: the only file two briefs both add
members to is `shared/src/config.ts` (MQ then SD, own keys), and the order is the merge order.

### 4.1 Protocol (`shared/src/protocol.ts`; SD only)

```ts
// C2S (append after buildTakeDownSeasonal):
  /** Brief SD: take today's seed packet at the Seed House box. */
  gardenTake: 'garden_take',
  /** Brief SD: plant my packet in a free plot. */
  gardenPlant: 'garden_plant',
  /** Brief SD: water a planted plot (once per plant per garden day). */
  gardenWater: 'garden_water',

// S2C (append at the end):
  /** Brief SD: the garden as this player may see it (on join, on change, after each of their requests). */
  garden: 'garden',
  /** Brief SD: the answer to this player's own garden request. */
  gardenResult: 'garden_result',

export type GardenFlowerKind = 'snowdrop' | 'crocus' | 'daffodil' | 'tulip' | 'sunflower' | 'aster';
export type GardenStage = 'seed' | 'sprout' | 'bud' | 'flower';
export interface GardenTakePayload { reqId: number }
export interface GardenPlotPayload { reqId: number; plotId: string }
export interface GardenPlotView {
  id: string;                       // 'garden_plot_1' … 'garden_plot_6' (the station ids)
  stage: GardenStage | null;        // null = empty
  kind: GardenFlowerKind | null;
  /** Only in the copy sent to the planter: this one is yours. Never sent to anyone else. */
  mine?: true;
  /** Only in the copy sent to a player who watered it this garden day. */
  wateredByMe?: true;
}
export interface GardenPayload {
  enabled: boolean;                 // GARDEN_ENABLED
  plots: GardenPlotView[];          // only plots that are in service (R7 start-up skip)
  /** The packet this player holds (taken, not yet planted), else null. */
  packet: GardenFlowerKind | null;
  /** May this player take a packet now (server's garden day). */
  canTake: boolean;
}
export type GardenError = 'rate_limited' | 'too_far' | 'paused' | 'banned' | 'bad_request' | 'not_found'
  | 'already_taken' | 'no_packet' | 'already_planted' | 'plot_taken' | 'plot_empty' | 'already_watered';
export interface GardenResultPayload { reqId: number; action: 'take' | 'plant' | 'water'; ok: boolean; error?: GardenError; text?: string }
// C2SPayloads / S2CPayloads: one line each for the five members above.
```
Never in any frame: a planter id, a waterer id, a count of waterers, or a time of watering.

### 4.2 Config (`shared/src/config.ts`, append-only)

- **MQ** (in `rateLimits`, appended after `matchmake`):
  `matchmakeBurst: { capacity: 10, refillPerSecond: 0.5 }` — per address, taken **after** `matchmake` on the same
  POST; at most about 17 seat reservations per address can be outstanding in any 15 s window.
- **SD** (in `rateLimits`, appended at the end): `garden: { capacity: 6, refillPerSecond: 1 / 10 }` (per profile).
  New top-level block appended at the end of `CONFIG`:
  ```ts
  garden: { plots: 6, witherDays: 3, flowerDays: 5, minWaterers: 2, maxWaterersKept: 20, heldPacketsMax: 500 },
  ```

### 4.3 Environment variables (`server/src/env.ts` own block, `.env.example`, README env table rows)

| Variable | Brief | Default | Meaning |
|---|---|---|---|
| `COLYSEUS_SEAT_RESERVATION_TIME` | MQ (documented only) | 15 | Read by Colyseus itself. Documented in `.env.example` and README; **not changed**. |
| `MEMORY_WARN_PCT` | MM | `80` | One `[memory]` warning a day when resident memory passes this share of the machine. |
| `MEMORY_LIMIT_MB` | MM | (unset: `/sys/fs/cgroup/memory.max` if a number, else `os.totalmem()`) | Tests only: pretend the machine has this much memory. |
| `GARDEN_ENABLED` | SD | on | `0`/`false`: no packets, planting or watering (`gardenResult` `paused`); plots still shown. The operator's off switch. |
| `GARDEN_DAY_MS` | SD | `86400000` | Tests only: the garden day's length (minimum 60,000; a warning in production when set). |
| `GARDEN_MIN_PROFILE_AGE_MINUTES` | SD | `30` | A waterer counts towards a bloom only when their profile is older than this (the Workshop rule). |

### 4.4 Server seams

- **MQ:** `addressLimits.ts` `guardClientAddresses` takes `matchmake` then `matchmakeBurst` for the same address key;
  either refusal answers 429 with `Retry-After` (the larger wait). New `server/src/weather/overrideLog.ts`:
  `appendOverride(persistence, entry: OverrideLogEntry): Promise<void>`, `readOverrides(persistence, limit): Promise<OverrideLogEntry[]>`,
  with `OverrideLogEntry = { ts: number; source: 'env' | 'admin'; override: Partial<WeatherOverride> | { reset: true } }`,
  stored in `world_kv` key `weather:overrides` as an array capped at **500** (oldest dropped). Written by the admin
  POST weather route after a successful `setAdminOverride`, and once at boot in `services.ts` when the env override
  is not empty. `GET /api/admin/weather` gains `log` (the last 20). AL (cycle 11) reads it.
- **MM:** `Housekeeping.memory(): MemoryReport` (new) and `DiskReport.memory` (appended):
  `{ machineBytes, rss, heapUsed, heapTotal, external, arrayBuffers, peakSinceBoot, weekPeak, weekStart, warnPct, line }`.
  The backup guard's ceiling = `0.85 × machineBytes`. `WorldEventRepository.rangePage(from, to, afterId: string | null, limit: number): Promise<WorldEvent[]>`
  (R8). Gazette: `compileIssue` folds pages (MM brief).
- **SD:** new `server/src/garden/index.ts`: `createGarden({ persistence, moderation, memory, weather, options, now? }): GardenService`
  (`GardenService extends RoomHooks`); in `services.ts` created after `gatherings`, added to the `hooks` list
  **last**, and to `ServerServices.garden`. Messages registered with `room.onMessage` from its `onPlayerJoin`
  (the GA pattern). `memory.ts` `WorldEventKind` gains `'garden_bloom'` (appended). `gazette/templates.ts` gains
  the `garden_bloom` template; `gazette/index.ts` `buildArticles` gains one line (after MM).

### 4.5 Client modules

| Module | Owner | Exposes |
|---|---|---|
| `client/src/world/seasonLook.ts` (existing) | SL | `WINTER_LOOK` (R3), `FROST`, `seasonLight(phase, progress)`, `petalScale(phase, progress)`; `snapshot().seasonLook` gains `light`, `petalScale`, `winterLook` |
| `client/src/net/garden.ts` (new; one import line in `client/src/net/index.ts`) | SD | `useGardenStore { synced, enabled, plots, packet, canTake, pending, result }`, senders `gardenTake()`, `gardenPlant(plotId)`, `gardenWater(plotId)`; `snapshot().garden = { synced, plots: [{id, stage, kind}], packet, canTake, last }` |
| `client/src/activities/GardenPanel.tsx` (new) | SD | the Seed House box panel and the plot panel |
| `client/src/world/Garden.tsx` (new; one mount line in `World.tsx`) | SD | the seed box, plot soil and plants; mounted only after the first `S2C.garden` |

### 4.6 Suites and ports (new suites only; `package.json` + `scripts/e2e-all.mjs` one line each, after `disk`, in port order, `ifExists: true`; keep every line on conflict)

Taken at `cff48e5`: 2601, 2604, 2620, 2631, 2633-2636, 2641-2644, 2671-2678, 2700-2721 (2713 = `WEATHER_PORT + 10`),
2724 (resync proxy), 2730-2732, 2740 and 2742 (QA scripts). Free and assigned:

| Suite | Brief | Port env, default | Notes |
|---|---|---|---|
| `e2e:seasonlook` | SL | `SEASONLOOK_PORT` 2722 | |
| `e2e:seedhouse` | SD | `SEEDHOUSE_PORT` 2723 | restarts its own server on the same port and data dir |
| `e2e:seats` | MQ | `SEATS_PORT` 2725 | `TRUST_PROXY=1` so protocol clients can stand for other addresses |
| `e2e:memory` | MM | `MEMORY_PORT` 2726 | server-heavy; one two-browser check |
| (none) | TS | — | TS steadies existing suites; its acceptance is repeated runs of them |
| reserved | QA | 2727-2729 for builders' follow-ups; `QA_PROBE_PORT` 2750 (+1), `QA_PHONE_PORT` 2752 for QA's cycle 10 scripts | |

---

## 5. Briefs

### Brief TS — Steady suites (S, 2; slot 1, wave 1)

**What builders and QA get.** `e2e:all` with no known-red check: `build2` 12 and `activities` 9 pass on a loaded
machine, `e2e-ui` reaches the post-office mailbox every time, a hop that cannot make progress says why, a suite
that names a season is immune to an outer phase force, and a load test with a server restart shows every bot back.

**Rulings (TS).**
- **Test side only.** TS edits scripts and test helpers, never product code. If a diagnosis shows a product
  defect (for `activities` 9: the server refusing or losing a Workshop contribution under load, a click-to-move
  that never arrives with prediction ≠ server), **stop and report** with the trace; the orchestrator rules a
  follow-up. Deferring a check with a written diagnosis is acceptable; skipping or loosening it is not.
- **Hop helper** (`scripts/lib/browser.mjs` `hopToward`, and `scripts/lib/phone.mjs` `hop` if it shares the logic):
  a nudge must end measurably closer to the target than the walker's current position (≥ 0.25 m, server
  positions), never on the walker's own spot; when no tap within the search ring makes progress the helper throws
  `hop gave up at (x, z), d m from target: every tap within 3 m hit a roof (<roof ids>) or made no progress` instead of
  `last null`. Callers that rely on the old behaviour keep passing (run every suite that imports it once).
- **`build2` check 12** (`scripts/e2e-build2.mjs` l.510): the final approach to the cleared rock's spot is a
  `keyboardWalk` (or `keyboardRoute`) from wherever the hop stops, with the same 0.3 m acceptance on the server
  position. The check's meaning (B stands where the rock was) does not change.
- **`activities` check 9** (`scripts/e2e-activities.mjs` l.548-556): diagnose with `ACT_VERBOSE=1` and the server
  log at load ≥ 3.5; record where A stops and why (approach anchor inside the Workshop, roof rule, panel never
  opening, contribution refused). Fix test-side if so, else stop and report (above).
- **`e2e-ui` `goInteract`** (`scripts/e2e-ui.mjs` l.96): walks with `hopToward` to the interactable (roof-aware),
  then interacts as today; on failure it reports the hop's message.
- **Phase-force leak, one central rule** in `scripts/lib/server.mjs` `weatherDefaults`, **before** the
  `E2E_WEATHER === 'on'` early return: `if ('SEASON_FORCE' in out && !('SEASON_PHASE_FORCE' in out)) out.SEASON_PHASE_FORCE = '';`
  — a suite that names a season is immune to an outer phase force; a suite that names neither still follows the
  outer forces (so QA's forced-look runs keep their meaning). Remove the now-redundant hand fix only if
  `e2e-weather.mjs` keeps passing (optional). Covers rain, snow, resync, build and festive-build without editing them.
- **load-clients rejoin** (`scripts/load-clients.mts`): a bot whose room closes or errors reconnects with backoff
  (0.5-3 s jitter, at most 5 tries, through the same per-bot address as `--spread-addresses`), stops counting sends
  while disconnected, and the summary reports `rejoined n/N` and the slowest rejoin. Bots never rejoin faster than
  the per-address `matchmake` bucket allows (they are real clients, not simulated players).
- **Not in TS:** vitest timeouts (measured slack), walk tolerances (done by QA), the guest-book-through-a-wall
  browser check and the storey 1 → 2 flight (old rows, left proposed).

**Scope / files owned.** `scripts/lib/browser.mjs`, `scripts/lib/phone.mjs`, `scripts/lib/server.mjs`
(`weatherDefaults` only), `scripts/e2e-build2.mjs` (check 12), `scripts/e2e-activities.mjs` (check 9 and its
helpers), `scripts/e2e-ui.mjs` (`goInteract`), `scripts/e2e-weather.mjs` (optional removal of the hand fix),
`scripts/load-clients.mts`, README "Testing" (one paragraph: the hop rule, the phase-force rule, load-clients
rejoin), `docs/ideas/backlog.md` is **not** edited by builders (QA updates it).

**Must not touch.** Anything under `client/src`, `server/src`, `shared/src`; other suites' checks; vitest config.

**Dependencies.** None. Interface commit: none. Every other brief's suite imports `scripts/lib/*`: SL and SD run
their suites only after TS merges (wave 2), and must merge the integration branch first.

**Hard constraints.**
1. No check removed, skipped, retried silently or loosened (acceptance distances and timeouts unchanged, except a
   timeout raised with a measured reason in a code comment).
2. No product file changed (`git diff --stat` shows only `scripts/` and README).
3. Every suite that imports a changed helper still passes once after the change.

**Acceptance.**
1. `node scripts/e2e-build2.mjs` 5 runs in a row, all 12 checks green, with the load average ≥ 3 during at least
   three of them (natural wave-1 load or two busy-loop burners; load recorded per run).
2. `node scripts/e2e-activities.mjs` 5 runs in a row at load 3.5-4: green, **or** a written diagnosis that names a
   product defect (then the orchestrator rules; the check stays red and is recorded as such in the report).
3. `node scripts/e2e-ui.mjs` (as `e2e:all --with-ui` runs it) 3 of 3; `e2e:phone`, `e2e:meadow`, `e2e:seasons`, `e2e:rain` once each
   (they import the hop helper).
4. With an outer `E2E_WEATHER=on SEASON_PHASE_FORCE=deep_winter WEATHER_FORCE=snow:0.8 WEATHER_FORCE_COVER=0.6`:
   `rain`, `snow`, `resync`, `build`, `festive-build` each pass once and their server boot line shows their own
   season's phase (not `deep_winter`); `seasons` still sees the outer phase (it names neither).
5. `scripts/load-clients.mts` with 40 bots and `--spread-addresses`, a server restart mid-run: `rejoined 40/40` within 30 s,
   0 corrections before and after, no `matchmake` 429 beyond the bucket.
6. A forced failure (target placed under a roof with no reachable doorway) produces the new give-up message.

**Abuse cases.** None (test side). The load-clients rejoin must respect the per-address buckets: verify that
without `--spread-addresses` bot 11+ is refused as before and says why.

**Out of scope.** Faster renderer, suite waits, vitest timeouts, `e2e-player` timing under load (old rows).

**Regressions QA must watch.** Every suite that imports `scripts/lib/browser.mjs` or `phone.mjs` (most of
`e2e:all`), `smoke-two-clients`, the load test.

---

### Brief MQ — Reports per profile, a seat-burst guard, and a log of weather overrides (S, 1.5; slot 2, wave 1)

**What the owner and players get.** Reporting a gathering three times, reconnecting and reporting three more no
longer works. One address can no longer fill a room's 50 seats with reservations, so real arrivals do not land in
an empty second instance. And every time the weather is forced (by `fly secrets` at boot or by the admin route),
the server remembers when and what, so the almanac (cycle 11) never tells a forced snow as weather.

**Rulings (MQ).**
1. **Gathering reports per profile** (`server/src/gatherings/index.ts` l.426): `moderation.rateLimiter.take(\`report:${pid}\`, 'report')`;
   the refusal still calls `moderation.noteRateLimited(ctx, sid, 'report')` (strikes stay per session, as today).
   The module's header comment (l.12-13) updated. Player reports in `WorldRoom.on()` stay per session: recorded
   in README "Not verified / known limitations" (bounded by the `report` bucket and the per-address `auth` bucket
   for new guests).
2. **Seat burst** (`server/src/http/addressLimits.ts`): after `matchmake` is taken, `matchmakeBurst` is taken for
   the same key; a refusal of either answers 429 with `Retry-After` = the larger wait, the same JSON shape and CORS
   headers as today. The 60-per-minute bucket stays (households behind one address, the post-deploy reload wave).
   `COLYSEUS_SEAT_RESERVATION_TIME` is documented (`.env.example`, README) and left at 15.
3. **Weather override log** (new `server/src/weather/overrideLog.ts`, 4.4): append on every successful admin POST
   (`server/src/http/admin.ts` weather route, after `setAdminOverride`), including `{ reset: true }`; append once at
   boot in `server/src/services.ts` right after `createWeather`, when `ENV.weather.override` has any non-null
   field (`source: 'env'`). Never on a weather model change. A write failure is logged and never fails the admin
   request. `GET /api/admin/weather` gains `log` (newest last, at most 20). No player-visible change.

**Scope / files owned.** `server/src/gatherings/index.ts` (the report key and header comment only),
`server/src/http/addressLimits.ts`, `shared/src/config.ts` (`rateLimits.matchmakeBurst`), new
`server/src/weather/overrideLog.ts`, `server/src/http/admin.ts` (the weather POST: one append call; GET: `log`),
`server/src/services.ts` (the boot append, one line after `createWeather`), `server/test/gatherings.test.ts` (new
cases), `server/test/joinLimits.test.ts` (new cases), new `server/test/overrideLog.test.ts`, new
`scripts/e2e-seats.mjs`, `package.json` + `scripts/e2e-all.mjs` (one line each), `.env.example`, README (env row,
Moderation and admin: the weather log; Not verified: player reports per session), `docs/DEPLOY.md` (one sentence in
"After it is live": the weather log in `GET /api/admin/weather`).

**Must not touch.** `server/src/moderation/*` (the auto-mute is fixed; `moderators.ts` is never-touch),
`server/src/rooms/*`, `server/src/weather/index.ts` (the log sits beside it), Colyseus settings.

**Dependencies.** None. Interface commit: none. Shares `config.ts` with SD (own key, MQ first), `services.ts`
with MM and SD (own lines), `admin.ts` with MM if MM needs it (different routes).

**Hard constraints (each with a test).**
1. A reconnect never refills a profile's `report` bucket for gatherings.
2. 70 matchmake POSTs from one address in one second: the 11th is 429; 10 POSTs from each of 6 addresses all pass.
3. The burst guard never refuses the first join of a new address, and a refused request reserves no seat.
4. The override log never holds more than 500 entries, never a token, and is readable only with the admin token.

**Acceptance.**
1. Unit: gatherings: 3 reports → reconnect (new sid, same profile) → 4th `rate_limited` and `noteRateLimited`
   called; another profile unaffected. Join limits: the 11th POST in a second 429 with `Retry-After`; refill after
   2 s gives one; other addresses unaffected; 60/min still enforced over a minute at 0.5/s. Override log: append
   order, cap at 500, `reset` recorded, boot entry only when env forces are set, a failing `setKv` does not fail the
   route.
2. `npm run e2e:seats` (port 2725, `TRUST_PROXY=1`, `ADMIN_TOKEN` set), twice in a row, **five checks**:
   1. A (desktop) joins. A protocol client posing as address X (`X-Forwarded-For`) sends 30 matchmake POSTs in one
      second: exactly 10 get a seat, 20 get 429 with `Retry-After`.
   2. B (Pixel 7, its own address) joins within those 15 s: `snapshot()` shows the same room id as A, and B sees A
      (and A sees B) within 5 s.
   3. A protocol client with a registered profile reports one gathering 3 times, disconnects, rejoins, reports
      again: `rate_limited`; A and B see nothing; the gathering stays.
   4. Admin POST `weather: 'snow:0.6'`, then `{ reset: true }`: `GET /api/admin/weather` `log` ends with the two
      entries (`source: 'admin'`); the server restarted with `WEATHER_FORCE=overcast:0.5` adds one `source: 'env'`
      entry; without the token the route is 401 and the log appears in no client frame or bundle.
   5. After all that, A and B both move with 0 corrections; zero console errors on either page.
3. `node scripts/qa-probes-08.mjs --only ga,ip` and `node scripts/qa-probes-09.mjs --only mo` still hold (re-run as
   acceptance; results in the report).

**Abuse cases to cover.** Matchmake bursts spread over two IPv6 addresses in one /64 (one key: refused alike);
spoofed `Fly-Client-IP` / `X-Forwarded-For` with `TRUST_PROXY` off (ignored as today); report bursts across 3
reconnects; an admin weather body of 10 KB (refused by the existing size limit, nothing logged); 600 admin
overrides (log stays at 500).

**Out of scope.** Changing player reports in rooms; lowering the per-minute matchmake cap; changing the seat
reservation time; the almanac itself.

**Regressions QA must watch.** `e2e:gatherings`, `e2e:moderate`, `e2e:weather`, `e2e:update` (reload wave after a
restart), `smoke-two-clients`, the load test with `--spread-addresses` (no new 429 at 40 bots on 40 addresses).

---

### Brief MM — Know the server's memory; a Gazette that reads the whole week (M, 2.5; slot 3, wave 1)

**What the owner gets.** `GET /api/admin/disk` also says *"Memory: 512 MB of 1.0 GB (51 %); peak this week 640 MB
(since Mon 00:00 UTC); JavaScript heap 180 MB, outside the heap 250 MB."*; the server log says the same once a day
next to the disk line and warns above 80 %; the backup route's memory guard scales with the machine and the disk
report says whether a backup would fit now; DEPLOY.md has a measured table of where the memory goes. The Sunday
Gazette is compiled from every event of the week, not the first 5,000.

**Rulings (MM).**
- **Measure** (new `scripts/memory-profile.mjs`): the production build on a fresh world and on a seeded world
  (12,000 events through the persistence API in a temp data dir, pieces and homes via `scripts/lib/seed.mjs`); log
  `process.memoryUsage()` (rss, heapUsed, heapTotal, external, arrayBuffers) after each boot step (PGlite open,
  migrations, services, first room), with 10 protocol clients joined, after a Gazette compile, a disk report and a
  backup. Three runs, ranges reported, load average next to each. The server exposes the steps to the script only
  through its log (a `[memory] step=… rss=…` line behind `MEMORY_PROFILE=1`), never through a route.
- **Report** (`server/src/housekeeping/index.ts`): `machineBytes` = `MEMORY_LIMIT_MB` if set, else
  `/sys/fs/cgroup/memory.max` when it is a number, else `os.totalmem()`. Sample on the housekeeping timer that
  already runs (at least once a minute; add a 60 s unref'd sampler if none is that frequent): `peakSinceBoot`,
  `weekPeak` (ISO week, UTC, Monday 00:00). The `memory` block in `disk()` and `DiskReport` (4.4), a `memory.line`,
  the daily `[memory]` log line beside `[disk]`, a warning above `MEMORY_WARN_PCT` at most once per UTC day. The
  backup guard uses `0.85 × machineBytes` instead of 850 MB (on today's 1 GB machine: 870 MB) and the report says
  `backupFitsNow: boolean` with the same formula.
- **Persistence ruling (R8).** MM stores only one thing: the weekly peak, in `world_kv` key
  `housekeeping:memory_week` = `{ weekStart, peak }` through the existing `getKv` / `setKv`, rewritten at most once
  an hour and when the week turns (so a deploy does not reset "peak this week"). MM adds exactly **one** method to
  `WorldEventRepository` in `server/src/persistence/index.ts`: `rangePage(from, to, afterId, limit)` =
  `SELECT * FROM world_events WHERE ts >= $1 AND ts < $2 AND ($3::text IS NULL OR id > $3) ORDER BY id ASC LIMIT $4`
  (one implementation serves PGlite and `pg`, as `range()` does). `range()` itself, `db.ts` and `migrations.ts`
  are not changed. No migration: if `EXPLAIN` on the seeded 12,000-event world shows a full table scan per page,
  report it with the plan, do not add an index.
- **The Gazette reads the whole week** (`server/src/gazette/index.ts`): `compileIssue` reads pages of 1,000 with
  `rangePage` and folds them: `eventsRecorded`, `uniqueVisitors` (a Set of profile ids, freed after the compile),
  `secretsFound` counted on the fly; the events passed to `buildArticles` are those whose kind `buildArticles`
  reads (an exported `GAZETTE_KINDS` list next to it, unit-tested to match every `byKind` call). `checkEarly`
  counts significance ≥ 1 events by pages too (stops at `earlyEvents`). DW's 4,000-a-week warning stays as a
  signal. **For any week of ≤ 5,000 events the issue's `articles` and `stats` equal today's output exactly.**
- **No `fly.toml` edit** (R11). If the heap is most of the memory and a `--max-old-space-size` cap looks right,
  MM measures a load test at that cap locally and writes the exact line and the numbers in DEPLOY.md under "If the
  machine runs out of memory" as an **owner** step. The same section gains the measured table and how to read the
  memory line (R2 thresholds).

**Scope / files owned.** `server/src/housekeeping/index.ts`, `server/src/persistence/index.ts` (R8: one method on
the interface and its implementation only), `server/src/gazette/index.ts` (`compileIssue`, `checkEarly`,
`GAZETTE_KINDS`; `buildArticles` body untouched), `server/src/env.ts` (own `MEMORY_*` lines in the housekeeping
block), `server/src/http/admin.ts` only if the disk route needs a field passed (prefer none), new
`scripts/memory-profile.mjs`, new `scripts/e2e-memory.mjs`, `server/test/housekeeping.test.ts` (new cases),
`server/test/gazette.test.ts` (new cases), `package.json` (`"memory-profile"` and the suite line) +
`scripts/e2e-all.mjs`, `.env.example`, README (env rows; Moderation and admin: the memory line), `docs/DEPLOY.md`
("After it is live": reading the memory line; "If the machine runs out of memory": the measured table, R2).

**Must not touch.** `server/src/persistence/{db,migrations}.ts`, `range()`'s body, `buildArticles`' templates and
weights, `fly.toml`, `Dockerfile`, anything a player sees except the Gazette's now-complete counts.

**Dependencies.** None. Interface commit: none. **Merge before SD** (SD adds one line to `buildArticles` and a new
template; SD's acceptance reads MM's memory line).

**Hard constraints (each with a test).**
1. Weeks of ≤ 5,000 events: identical `articles` and `stats` (seeded 3,000-event week compiled both ways).
2. A 12,000-event week: `eventsRecorded` 12,000, the latest event's kind appears where a template would cite it,
   and the compile's peak heap growth is reported (not asserted on a shared machine).
3. The memory block is admin-only (404 without `ADMIN_TOKEN`, 401 wrong token) and holds no player data.
4. The backup guard refuses at `rss + 2 × directory > 0.85 × machineBytes` exactly (injected `rss` and
   `MEMORY_LIMIT_MB`).
5. `weekPeak` survives a restart within the week and resets when the week turns (injected clock).

**Acceptance.**
1. Unit: the five constraints; `rangePage` boundaries (empty window, exactly 1,000, ties at the window edges,
   `afterId` past the end); `GAZETTE_KINDS` covers every `byKind` kind; machine-size reader with a fake cgroup file
   (`max`, a number, missing).
2. `node scripts/memory-profile.mjs` three times: the table (fresh and seeded; ranges) in DEPLOY.md and in the
   report, with the load average of each run.
3. `npm run e2e:memory` (port 2726, `ADMIN_TOKEN`, `MEMORY_LIMIT_MB=1024`), twice in a row, **five checks**:
   1. `GET /api/admin/disk` has the memory block and line; no token 404/401 as the existing routes.
   2. A seeded 12,000-event week, `POST /api/admin/gazette/compile`: the issue's `eventsRecorded` is 12,000 and an
      event stamped in the week's last hour is cited.
   3. Restart on the same data dir: `weekPeak` ≥ the value before the restart.
   4. `MEMORY_LIMIT_MB=400` on a restart: the disk report says `backupFitsNow: false` and `GET /api/admin/backup`
      refuses with the existing 413 text; at 1024 it succeeds.
   5. Two real browsers (A desktop, B Pixel 7) open the Gazette panel: both show the new issue with the full
      count; zero console errors.

**Abuse cases.** The disk route over the `rest` limit (429 as today); a compile requested twice at once (the
existing `compiling` promise is reused); `MEMORY_WARN_PCT=abc`, `-5`, `200` (default 80 with one warning);
`MEMORY_LIMIT_MB=0` (ignored with a warning).

**Out of scope.** Scaling the machine; a heap cap in `fly.toml`; pruning; a UI for the memory line; Postgres
memory (the line reports the Node process only, and says so).

**Regressions QA must watch.** `e2e:disk`, the Gazette compile and panel (`e2e-ui` Gazette checks),
`server-integration`, `e2e:readings`.

---

### Brief SL — Seasons you can read: a cool winter, a green spring, rain you can see by day (S-M, 2; slot 4, wave 2)

**What the player gets.** A January noon without snow looks cold: pale frosted grey-olive grass, oaks and birches
a bare-looking cool grey-brown, pines and bushes dark green, the daylight lower, cooler and a little blue in the
shadows. In late February clumps of snowdrops are big enough to notice, on a phone too. March and April are a
fresh yellow-green, clearly not July. A noon shower looks like rain: the sun goes in, shadows soften almost away,
and the streaks are visible against the ground on the phone. Summer and autumn look exactly as today.

**Rulings (SL).**
- **One switch for the winter look (R3).** `export const WINTER_LOOK: 'cool' | 'warm' = 'cool'` in
  `client/src/world/seasonLook.ts`. `'warm'` reproduces the cycle 09 tables **bit for bit** (ground tint, canopy
  look, tufts, no seasonal light): a unit test compares every table output for every phase step with the cycle 09
  values recorded in the test. Overturning the owner's taste call is one line.
- **Cool winter** (`seasonLook.ts`): with `'cool'`, deep and late winter use a `FROST` ground/tuft multiplier
  (start `{ r: 0.86, g: 0.9, b: 0.92 }`, amount 0.5 deep, 0.45 late, fading to 0 over early spring), and a cool
  grey-brown canopy multiplier for oak, birch and fruit (start ≈ `(0.66, 0.64, 0.62)` at 0.7 / 0.6). Pines and
  bushes never change (they are not in the canopy mask). Values are tuned by screenshots within the painter's
  multiply-only rule.
- **Seasonal light** (`seasonLook.ts` `seasonLight(phase, progress)` → `{ sun, sky, sunTint, skyTint }`, pure;
  applied in `client/src/world/env.ts` `updateEnvironment` right after the time-of-day palette and **before**
  `applyWeather`): deep/late winter sun × ≈ 0.85 and slightly cooler, sky light slightly bluer; fading out across
  `early_spring`; identity in every other phase and whenever `WINTER_LOOK === 'warm'`.
- **Snowdrops you can see**: `flowerShare('late_winter')` 0.25 → 0.5; `petalScale(phase, progress)` ≈ 1.8 in
  late winter, 1 elsewhere, applied by rewriting the petal vertices (`MASK.petalA/petalB`) of the four flower
  templates about each head's centre (centres recorded with the mask in `Nature.tsx`), one upload per template per
  look step (TW's chunked rule, `SEASON_CHUNK_MS`); positions restored exactly at every other phase (position hash
  equals the baked hash). The templates' bounding spheres are recomputed once when the scale changes. No new
  instances (cycle 09 R9).
- **Green spring**: the `FRESH` multiplier on oak and birch canopies over `early_spring` (rising to ≈ 0.55) and
  the first half of `spring` (fading to 0 by progress 0.8), and a fresh ground tint (≈ `{ r: 1.02, g: 1.1, b: 0.86 }`,
  ≤ 0.35) over the same span. Fruit blossom as today.
- **Rain by day** (`env.ts` `applyWeather` rain block): sun × (1 − 0.65 r) instead of (1 − 0.3 r); sky light
  × (1 + 0.1 r) instead of (1 − 0.12 r); a new `env.shadowIntensity` (1 when dry) = 1 − 0.7 r, read once per frame
  in `client/src/world/Lighting.tsx` (`light.shadow.intensity = env.shadowIntensity`; a uniform in three 0.187).
  `Snowfall.tsx`: `RAIN_DAY` darker and bluer (start ≈ `(0.45, 0.52, 0.62)`), rain opacity factor 0.6 → ≈ 0.9, and
  a `RAIN_PHONE_SIZE` point-size factor (≈ 1.4) on tier `phone` only. **Uniform values and constants only: the
  snowfall shader source strings do not change** (a unit test hashes them). Snow looks exactly as today.
- **Town Square**: its flower cart and window boxes are merged town geometry and stay as they are (SG, cycle 11);
  the square changes through the light, the cool lawns and the rain. Recorded in README.
- **Screenshots at noon**: wait until the world clock reads 11:00-13:00 (`DAY_LENGTH_MINUTES=8`) before shooting;
  rain also at dusk.

**Scope / files owned.** `client/src/world/seasonLook.ts`, `client/src/world/env.ts` (the season-light call in
`updateEnvironment`, `env.shadowIntensity`, the rain block of `applyWeather`), `client/src/world/Lighting.tsx` (the
shadow-intensity line), `client/src/world/Snowfall.tsx` (constants and uniform values only),
`client/src/world/Nature.tsx` (petal centres with the mask; the petal-scale hook), tests:
`client/test/seasonLook.test.ts` (new cases), new `client/test/seasonLight.test.ts`, `client/test/rainLook.test.ts`
(new cases), `client/test/snow.test.ts` (shader hash case only), new `scripts/e2e-seasonlook.mjs`, `package.json`
+ `scripts/e2e-all.mjs`, `docs/screenshots/seasonlook/` (new), README ("Weather and seasons": the land through the
year updated; "Rain": daytime look; the `WINTER_LOOK` switch; Not verified: real phones), `docs/ARCHITECTURE.md`
(one sentence in "Weather and seasons").

**Must not touch.** `client/src/world/{snowCover,Terrain,MeadowDecor}.tsx/ts`, `materials.ts`, any shader source,
`server/src/weather/*`, `shared/src/weather.ts`, `client/src/net/weather.ts`, the snowfall gate and caps,
`scripts/lib/*`, `scripts/perf-baseline.mjs`.

**Dependencies.** None in code. Interface commit: none. **Runs its suite after TS merges** (wave 2). Shares no
file with MQ, MM or SD.

**Hard constraints (each with a test).**
1. `summer` and `autumn` (and every phase with `WINTER_LOOK = 'warm'` except the TW tables) are the identity
   versus cycle 09: template colour arrays, positions, ground tint, light (unit + suite).
2. `info().programs` never changes with phase, rain or the switch; draw calls never above the baseline (48 / 38
   programs; 548 / 322 calls; rain on phone 49 / 549).
3. Pines and bushes never recoloured; flower instance counts only change through `flowerShare`.
4. Snowfall shader source hash unchanged; snow uniforms unchanged when `rainfall = 0`.

**Acceptance.**
1. Unit: the four constraints; `seasonLight` monotone over progress and identity outside winter/early spring;
   `petalScale` restored exactly; the `'warm'` table equals the recorded cycle 09 outputs; rain sun/sky/shadow
   numbers at r = 0, 0.5, 1.
2. `npm run perf:baseline` (default) matches the committed reference; `-- --tier phone|safe --phase deep_winter`,
   `--phase late_winter`, `--phase spring`, `--weather rain:1`: programs and calls as constraint 2 (numbers in the
   report).
3. `npm run e2e:seasonlook` (port 2722; weather on, admin override drives phase and weather), twice in a row,
   **five checks**:
   1. Desktop, `deep_winter`, no snow, noon: a ground sample at a fixed open-grass point has b ≥ r;
      `snapshot().seasonLook.light` applied and `winterLook === 'cool'`; pine template colours = baked.
   2. `late_winter`: flower meshes at the late-winter share, `petalScale` > 1; admin → `summer`: positions hash and
      colour hash equal the baked ones.
   3. `spring` at progress 0.2 (admin): an oak canopy sample greener (g − r larger) than at `summer` in the same run.
   4. `WEATHER_FORCE=rain:0.8` at noon on desktop and Pixel 7: sun intensity ≤ 40 % of the clear value,
      `light.shadow.intensity` ≤ 0.5, programs unchanged after the first precipitation, calls within +1 of clear.
   5. Pixel 7 at `deep_winter` and in rain: no context loss, ≤ 600 particles, zero console errors on both pages.
4. Screenshots `docs/screenshots/seasonlook/`, desktop and Pixel 7, at noon: Town Square, Cove Meadow and a woods
   edge in deep winter without snow, deep winter with cover 0.6, late winter (a snowdrop clump at phone zoom),
   early spring, spring (p 0.2), summer; rain at noon and at dusk; and one deep-winter shot with `WINTER_LOOK =
   'warm'` for the owner's comparison. Each next to the matching cycle 09 shot where one exists.

**Abuse cases.** None (no input). The dev `?weather=` override keeps working as before.

**Out of scope.** New plant instances, bare-branch geometry, shader changes, the town's flower cart and window
boxes, planters and building pieces, puddles, splashes.

**Regressions QA must watch.** `e2e:seasons`, `e2e:snow`, `e2e:rain`, `e2e:weather`, `e2e:meadow`, `e2e:meadow2`,
`e2e:terrain`, `e2e:phone`, `perf:baseline` (default and the phase/weather runs).

---

### Brief SD — The Seed House garden, stage 1 (M, 4; slot 5, wave 1 code → wave 2 suite)

**What the player gets.** In front of House 4 there is a low seed box on a post, "The Seed House — take a packet,
plant it, water each other's", and six small plots. Once a day I can take a packet; I plant it in a free plot.
Anyone can water any plant once a day. A plant grows over real days and **only flowers if at least two different
people watered it**. Late winter's packets are snowdrop and crocus bulbs; March brings daffodils and crocuses;
April-May tulips and daffodils; summer sunflowers; autumn asters. When the first flower of a kind opens in a
season, the Gazette says so with counts only ("The first tulip of spring opened in the Seed House garden, watered
by 3 residents."). Nobody's name is ever shown or sent.

**Rulings (SD).**
- **Outdoor stations (R7).** `shared/src/activities.ts`: `StationKind` gains `'garden_box' | 'garden_plot'`
  (appended); `StationDef` gains an optional `outdoor?: { position: Vec2; yaw: number; locationId: string }`;
  outdoor stations use `interiorId: OUTDOOR_STATION` (an exported constant `'outdoors'`) and `anchor: ''`.
  `STATIONS` gains, appended at the end, `station_garden_box` and `garden_plot_1` … `garden_plot_6` (ids as in 4.1;
  plot ids double as station ids). `shared/src/world/interactables.ts`: the stations map takes the outdoor
  position/yaw/location when `outdoor` is set (no `interiorAnchor`, no `getInterior`) and marks them
  `natureNeutral: true`; nothing else in `shared/src/world/*` changes. Every reader of `StationDef.interiorId` /
  `StationInteractable.interiorId` (`client/src/activities/{model,Panels,Indoor}.ts(x)`,
  `server/src/activities/{index,keepers}.ts`, `server/src/chat/index.ts`) is checked: garden stations never reach
  hearth, kettle, keeper or interior-count code (proved by a unit test listing the kinds each path accepts).
- **Positions (R7).** In House 4's front garden (the cottage at (-46.5, 26) facing (-36, 30), beside
  `path_house_4`), within 9 m of its door, ≥ 0.9 m from any path edge and ≥ 1.0 m from any collider. Before
  choosing, the builder pins and then proves **unchanged**: `COLLIDERS` (ids, shapes, positions, order),
  `DECOR` (garden fence posts), the nature list and `natureNeutral` filters, `clearableNature()` and
  `treeKeptFor()` for every nature item, the nav grid's walkable cells, and both level-0 movement fixtures
  (`git diff` on `shared/test/fixtures`, `server/test/fixtures` empty; their tests pass unchanged). `worldDataHash`
  changes (by design; noted in README). If no spot passes all of these, stop and report.
- **Live pieces in the way.** `protected.ts` will refuse new building within the interactable margin of the new
  stations (automatic, by design). Existing pieces are never moved or removed: at boot the service takes out of
  service any plot whose station position lies within 1.0 m of a live piece's footprint (logged once); such plots
  are not sent. The seed box likewise disables the whole garden (logged) if it is covered.
- **Server** (new `server/src/garden/index.ts`, 4.4): `C2S.gardenTake`, `gardenPlant`, `gardenWater`, each:
  joined player with a profile; plain-object payload, `reqId` finite else 0, `plotId` one of the six; not banned,
  not build-banned (`moderation`'s existing checks); `GARDEN_ENABLED`; **server** position within the station's
  radius + `CONFIG.interaction.serverSlack` and `sameSpace` (outdoors); `limiter.take(profileId, 'garden')`, refusal
  → `noteRateLimited` + `gardenResult rate_limited`. All mutations serialized (one queue, the GA `serial` pattern).
  - **Garden day** = `floor(serverNow / GARDEN_DAY_MS)`. One packet per profile per garden day
    (`world_sets` `garden:packet:<day>`, `addToSet` returning false = `already_taken`); the held packet in
    `world_kv` `garden:held` = `{ [profileId]: { kind, day } }`, entries older than yesterday dropped on each write,
    capped at `heldPacketsMax`. A packet's kind is drawn from the **weather service's resolved phase**
    (`weather.current().phase`, so admin/env phase forces drive it): deep/late winter → snowdrop | crocus; early
    spring → daffodil | crocus; spring → tulip | daffodil; summer → sunflower; autumn → aster (seeded by profile
    and day).
  - One planted plant per profile at a time (`already_planted`); a plot holds one plant (`plot_taken`).
  - Each plot in `world_kv` `garden:plot:<plotId>` = `{ plantId, kind, stage, planterId, plantedDay,
    lastWaterDay, waterDays, waterers: string[] (≤ maxWaterersKept, profiles older than
    GARDEN_MIN_PROFILE_AGE_MINUTES, the planter included), wateredToday: { day, ids: string[] }, flowerDay }`; an
    empty plot is `null`. Loaded at boot; written on each change. One watering per profile per plant per garden day
    (`already_watered`).
  - Growth, evaluated lazily on each read/write and on a 60 s unref'd tick: each garden day with ≥ 1 watering
    advances one stage (seed → sprout → bud); bud → flower only when `waterers.length ≥ minWaterers`; otherwise it
    stays a bud. `witherDays` days without water → the plot empties; `flowerDays` days after flowering → the plot
    empties (goes to seed).
  - `S2C.garden` (4.1) sent per session: on join, to every session in every room when any plot changes (at most
    once a second, coalesced), and after each of a player's own requests. `mine` / `wateredByMe` only in the
    copy for that player.
  - **Gazette**: the first flower of each kind in each (season, year) appends a `garden_bloom` world event,
    significance 1, **`actors: []`**, `data: { kind, waterers: count }`; the seen set in `world_kv`
    `garden:first_blooms`. Template `garden_bloom` in `server/src/gazette/templates.ts` (counts only) and one line
    in `buildArticles` (after MM merges).
- **Client.** `client/src/net/garden.ts` (4.5); `client/src/net/rateLimit.ts` maps the three C2S to `'garden'`
  (or `null` with the server answering every refusal, as GA does — choose one and test it);
  `client/src/activities/Panels.tsx` routes `garden_box` and `garden_plot` to `GardenPanel` (Take a packet / Plant
  here / Water, the plot's stage in words, the refusal text); `client/src/world/Garden.tsx`: the seed box and plot
  soil as one merged static mesh, plants as **≤ 3 `InstancedMesh`es** (sprout, bud, flower; heads per kind by
  vertex/instance colour), **≤ 4 draw calls in all**, ≤ 2,000 triangles, **reusing an existing material object
  whose program the scene already compiles** (e.g. the one Nature's instanced flowers use) so `info().programs` is
  unchanged on every tier; mounted only after the first `S2C.garden` (never in the first frame); no light.
- **Real players only.** Keepers never water; no seeded plants; no fake counts. Empty plots are honest.

**Scope / files owned.** `shared/src/activities.ts` (R7 lines), `shared/src/world/interactables.ts` (R7: the
outdoor branch in the stations map only), `shared/src/protocol.ts` (4.1), `shared/src/config.ts` (4.2 SD keys),
`shared/src/memory.ts` (`garden_bloom`), new `server/src/garden/index.ts`, `server/src/services.ts` (create, field,
hooks entry), `server/src/env.ts` (own `garden` block), `server/src/gazette/templates.ts` (one template),
`server/src/gazette/index.ts` (one line in `buildArticles`, after MM), new `client/src/net/garden.ts`,
`client/src/net/index.ts` (one import), `client/src/net/rateLimit.ts` (three lines), new
`client/src/activities/GardenPanel.tsx`, `client/src/activities/Panels.tsx` (two cases), new
`client/src/world/Garden.tsx`, `client/src/world/World.tsx` (one mount line), `client/src/ui/ui.css` or a new
`client/src/activities/garden.css` (own rules), tests: new `shared/test/gardenStations.test.ts` (R7 pins), new
`server/test/garden.test.ts`, `server/test/gazette.test.ts` (one case), new `client/test/garden.test.ts`, new
`scripts/e2e-seedhouse.mjs`, `package.json` + `scripts/e2e-all.mjs`, `.env.example`, README (a "The Seed House
garden" section; env rows; Not verified), `docs/ARCHITECTURE.md` (one paragraph), `docs/DEPLOY.md` (one sentence:
`GARDEN_ENABLED=0` is the off switch), `docs/screenshots/seedhouse/` (new).

**Must not touch.** `server/src/rooms/*`, `server/src/activities/*` (the default interact case already answers),
`client/src/player/*`, `shared/src/building/*`, `shared/src/world/*` other than the R7 lines, `colliders.ts`,
`nature.ts`, `decor.ts`, the movement fixtures, `server/src/persistence/*`, `materials.ts`.

**Dependencies.** No interface commit. Code starts in wave 1; **browser runs only after TS merges**; **merges
after MM** (shares `gazette/index.ts`; its acceptance reads MM's memory line). Shares `config.ts` (after MQ),
`services.ts` (after MQ and MM; own lines), `env.ts` (own block).

**Hard constraints (each with a test).**
1. R7 pins: colliders, fences, nature, clearable nature, nav grid and movement fixtures unchanged.
2. No planter or waterer id, count of waterers, or watering time in any S2C frame or REST answer (frames
   inspected in the suite; `garden_bloom` events have no actors).
3. A flower needs two distinct qualifying waterers; fresh profiles water but do not count.
4. Every refusal is typed; every rate-limit refusal calls `noteRateLimited`.
5. `info().programs` unchanged on every tier; no garden mesh before the first `S2C.garden`; ≤ +4 calls with the
   garden in view; nothing in the default perf views changes unless the garden is in frame (then ≤ +4).
6. State survives a restart (kv), and a garden day boundary is the same for everyone (server time).

**Acceptance.**
1. Unit: `gardenStations.test.ts` (constraint 1 and the outdoor-station mapping); `garden.test.ts` (take once a
   day, held packet, plant rules, one plant per profile, watering once per plant per day, growth, the two-waterer
   rule with age, withering, going to seed, packet kind by forced phase, start-up skip of a covered plot, rate limit
   + `noteRateLimited`, banned refusals, distance refusal with a forged position, junk payloads, restart reload,
   first-bloom event once per kind and season with no actors); gazette template renders counts only; client store
   and panel text.
2. `perf:baseline` default matches the reference; a staged garden view at tiers `phone` and `safe`: programs
   48 / 38, calls ≤ that view without the garden + 4 (numbers in the report). MM's memory line before and after
   the garden service on the seeded world (`scripts/memory-profile.mjs`): the difference reported.
3. `npm run e2e:seedhouse` (port 2723, `GARDEN_DAY_MS=60000`, `GARDEN_MIN_PROFILE_AGE_MINUTES=1`: A and B are
   made at the start and only count as waterers once older than a minute, C is made just before its check;
   `ADMIN_TOKEN` for the phase), twice in a row, **five checks**:
   1. A (desktop) walks to the seed box, takes a packet, plants in plot 1; a second take the same garden day is
      refused with the panel's text; B (Pixel 7) sees the seed within 5 s.
   2. B waters plot 1; B's second water the same day is refused; over the next garden days A and B water → the
      plant flowers on both pages; a plant only A waters stays a bud.
   3. A fresh guest C (younger than the age rule) waters A's second plant: counted as water, not as a waterer (still a
      bud); the Gazette compile after the first flower has a `garden_bloom` line with a count and no name.
   4. A protocol client sends `garden_water` from 30 m away, a forged `plotId`, an array payload, and 20 in a burst:
      `too_far`, `bad_request`, `bad_request`, `rate_limited` (then one auto-mute as the abuse rule says); no frame
      to anyone carries a profile id in a garden payload. Server restarted on the same data dir: plots, stages and
      A's held packet are back.
   5. Pixel 7 at 390×844 and 844×390: no garden mesh before the first `S2C.garden`; the panel's buttons hit by
      `elementFromPoint` and over none of the controls; programs unchanged and ≤ +4 calls with the garden in view;
      zero console errors on all pages.
4. Screenshots `docs/screenshots/seedhouse/` (desktop and Pixel 7, noon): the empty garden, sprouts, a mixed bed in
   flower, the panel.

**Abuse cases to cover.** Squatting (one plant per profile, withering in 3 days); alt farming (age rule, nothing
to win); forged positions and plot ids; packet hoarding across days (held entry expires); bursts; banned and
build-banned players; a garden request before join or after leave (ignored); a restart mid-day (no second packet).

**Out of scope.** House 4's interior (stage 2, needs a fixture ruling); owned plots; names anywhere; trading
packets; SG's garden pieces; keepers tending plants; sounds.

**Regressions QA must watch.** `e2e:activities` (stations), `e2e:meadow` / `e2e:meadow2` (the area near House 4 and
the meadow lane), `e2e:build` / `e2e:build2` (protected margins), `e2e:phone`, the Gazette compile, `perf:baseline`.

---

## 6. Shared files (re-derived for `cff48e5`)

| File | Briefs (merge order) | Regions / who goes second |
|---|---|---|
| `shared/src/config.ts` | MQ, SD | MQ `rateLimits.matchmakeBurst`; SD `rateLimits.garden` + `garden` block. Append-only, keep both. |
| `shared/src/protocol.ts` | SD | 4.1 only. |
| `shared/src/memory.ts` | SD | `garden_bloom` appended. |
| `shared/src/activities.ts`, `shared/src/world/interactables.ts` | SD | R7 lines only. |
| `server/src/services.ts` | MQ, MM?, SD | MQ one boot line after `createWeather`; SD create + field + hooks entry after `gatherings`. Different lines; SD last. (MM needs none unless its sampler wants one: then a line beside `housekeeping.start()`.) |
| `server/src/http/admin.ts` | MQ (MM only if needed) | MQ: weather POST/GET; MM: none preferred. Different routes. |
| `server/src/env.ts` | MM, SD | own blocks (`MEMORY_*` inside housekeeping; `garden` block). |
| `server/src/gazette/index.ts` | MM, SD | MM `compileIssue`, `checkEarly`, `GAZETTE_KINDS`; SD one line in `buildArticles` (and `GAZETTE_KINDS` gains `garden_bloom`). **MM first.** |
| `server/src/gazette/templates.ts` | SD | one template. |
| `server/src/persistence/index.ts` | MM | R8 only. |
| `server/src/housekeeping/index.ts` | MM | — |
| `server/src/gatherings/index.ts`, `server/src/http/addressLimits.ts`, new `server/src/weather/overrideLog.ts` | MQ | — |
| new `server/src/garden/index.ts` | SD | — |
| `client/src/world/{seasonLook,env,Lighting,Snowfall,Nature}.ts(x)` | SL | — |
| `client/src/world/World.tsx`, new `Garden.tsx` | SD | one mount line. |
| `client/src/activities/Panels.tsx`, new `GardenPanel.tsx` | SD | — |
| `client/src/net/{index,rateLimit}.ts`, new `garden.ts` | SD | — |
| `scripts/lib/*`, `scripts/e2e-{build2,activities,ui,weather}.mjs`, `scripts/load-clients.mts` | TS | — |
| `package.json`, `scripts/e2e-all.mjs` | MQ 2725, MM 2726, SL 2722, SD 2723 | one line each after `disk`, in port order (SL 2722, SD 2723, MQ 2725, MM 2726); MM also `memory-profile`. Keep every line. |
| `.env.example`, README env table | MQ, MM, SD | own rows. |
| `README.md`, `docs/ARCHITECTURE.md`, `docs/DEPLOY.md` | all | own sections / paragraphs only. |

**Never touched by the slate:** `server/src/rooms/*`, `server/src/persistence/{migrations,db}.ts`,
`server/src/moderation/*`, `server/src/activities/*`, `shared/src/{collision,levels,jump}.ts`,
`shared/src/building/*`, `shared/src/world/*` except R7, every movement fixture, `client/src/player/*`, `fly.toml`,
`Dockerfile`.

---

## 7. QA plan for the combined tree

1. **Gate per merge** (orchestrator): typecheck, `npm test`, the merging brief's suite twice, the suites in its
   "Regressions QA must watch", `perf:baseline` default against the committed reference (SL and SD also their named
   `perf:baseline` runs). From TS's merge on, a red `build2` 12, `activities` 9 or `e2e-ui` mailbox walk is a
   regression, not a known flake.
2. **After all five (combined run), one suite at a time, nothing else on the machine:**
   - `e2e:all` with harness defaults (summer pin);
   - `e2e:all` with `E2E_WEATHER=on SEASON_PHASE_FORCE=deep_winter WEATHER_FORCE=snow:0.8 WEATHER_FORCE_COVER=0.6`
     — **the full run cycle 09 could not do** (the leak is fixed by TS); every suite green, the five
     season-naming suites in their own season;
   - `e2e:all` with `E2E_WEATHER=on SEASON_FORCE=spring WEATHER_FORCE=rain:0.8` (spring look, rain by day);
   - `server-integration`, `smoke-two-clients`, `e2e-player`, `e2e-ui` (`e2e:all --with-ui`), the load test (`scripts/load-clients.mts`, 40 bots,
     `--spread-addresses`, a restart mid-run: `rejoined 40/40`, 0 corrections);
   - `perf:baseline` default (reference) and `--tier phone|safe` at `--phase deep_winter|late_winter|spring` and
     `--weather rain:1`: programs 48 / 38 (rain on phone 49), calls ≤ 548 / 322 in the default view (rain on phone
     ≤ 549); a staged garden view: ≤ +4 calls, no program;
   - `scripts/memory-profile.mjs` once on the combined tree (garden included): the table compared with MM's;
   - `git diff cff48e5 -- shared/test/fixtures server/test/fixtures` empty; `shared/src/world` diff = SD's R7 lines
     only; `COLLIDERS` unchanged (SD's pin test).
3. **Open findings QA must re-check (from cycle 09):** `build2` 12 (5 runs at load ≥ 3), `activities` 9 (5 runs at
   load 3.5-4), `e2e-ui` mailbox (3 runs), the phase-force leak (the forced full run above), load-clients rejoin,
   the place-name banner over a prompt toast after a rejoin (look; still open, PO), the seasons screenshots
   re-reviewed **at noon** against cycle 09's, daytime rain on the phone tier.
4. **Abuse probes** (`scripts/qa-probes-10.mjs`, QA's own, port 2750/2751; record each result):
   - **MQ:** 70 matchmake POSTs from one address in 1 s (10 seats), from one IPv6 /64 split over two addresses (one
     key), with spoofed headers and `TRUST_PROXY` off (ignored); gathering reports across 3 reconnects; admin weather
     log without a token (401/404), 600 overrides (500 kept), a 10 KB body (refused, not logged).
   - **MM:** memory block without / with a wrong token; `MEMORY_WARN_PCT` and `MEMORY_LIMIT_MB` junk values;
     backup refused at a low `MEMORY_LIMIT_MB` and accepted at 1024; two compiles at once.
   - **SD:** every C2S with junk payloads (array, string, null, huge `reqId`, unknown plot, extra keys), from a
     guest, a banned and a build-banned profile, before join and after leave, from 30 m away, 30 in a burst;
     two packets in a day across a reconnect and a restart; watering twice; a profile younger than the age rule;
     every garden frame and the Gazette scanned for profile ids and names.
5. **Phone checks in emulation** (`scripts/qa-phone-10.mjs`, port 2752): at 390×844 and 844×390 the garden panel,
   the readings prompt, the take-down note and a gathering note all wanting the screen: one prompt toast at a time,
   nothing over a control; the garden at tier `phone` and a forced `safe` (one WebGL context, no context loss);
   SL's deep-winter and rain looks at both tiers.
6. **Deploy rehearsal** on the local production build: start; two pages (desktop, Pixel 7) plant and water with
   `GARDEN_DAY_MS=60000`; rebuild the client with one changed file and restart on the same data dir: the update
   pill on both pages, plots and the held packet back, `weekPeak` kept, the override log kept, the memory line and
   `backupFitsNow` present; download a backup and restore it with `scripts/restore-backup.mjs`: the garden's kv rows
   are in it.
7. **Calendar checks** (Node clock preload as in cycle 09; browsers keep the real date): 2027-02-15 10:00 UTC
   (late winter: snowdrop/crocus packets, petal scale), 2027-03-01 10:00 UTC (early spring: daffodil/crocus, fresh
   green, rain possible), 2027-04-15 (tulips, spring green fading). Not tried: a real clock crossing midnight.
8. **Screenshots review:** `docs/screenshots/{seasonlook,seedhouse}/`, the warm/cool comparison shot.

**Cannot be verified here** (to go into README "Not verified" by the briefs and QA):
- real phones: the cool winter and the noon rain on the owner's Pixel; the garden's draw calls on a real GPU;
- the live machine's memory, the weekly peak over a real week, whether a backup fits on Fly;
- the seat-burst guard behind the real Fly proxy and real carrier NAT;
- WebKit / iPhone; hosted Postgres (the memory line reports Node only);
- whether real players water each other's plants (only real use will tell).

---

## 8. Rulings

| # | Decision | Reason |
|---|---|---|
| R1 | **Owner Q1, currency — reversible committee call, owner may overturn: no currency; the standing revisit is closed.** Prices stay "for show". Reopen only if the owner asks or players start trading in a way a currency would serve. Shop hours (SH) is unblocked from it and may be proposed on its own. | No visible real use of MO or GA (behind the admin token); menus work without money; every currency design so far needs a ledger, guest anti-farming and a migration (L, 6+ days). |
| R2 | **Owner Q2, memory — reversible committee call, owner may overturn: stay at 1 GB.** After MM is deployed, read the disk report's memory line after a week; scale to 2 GB (`fly scale memory 2048`, costs money) **only if** the weekly peak is above 800 MB **or** a backup is refused for memory. Otherwise stay. | Unmeasured today; MM measures and keeps a weekly peak across deploys (R8). Money is the owner's call. |
| R3 | **Owner Q4, the look of winter (taste) — reversible committee call, owner keeps a taste veto: the cool look, with pines and bushes green.** It is one constant, `WINTER_LOOK` in `client/src/world/seasonLook.ts`; `'warm'` restores cycle 09 exactly (unit-tested). The owner glances at it once on the Pixel after deploy. | QA's screenshots: deep winter without snow reads as a hay field. Green pines keep it from reading as dead. A one-line revert makes the veto cheap. |
| R4 | **Owner Q3, numbers only the owner can see — reversible committee call: a counts-only summary from the owner in mid-February** (by 16 February) for the cycle 11 inputs: `GET /api/admin/disk` (with the memory line), `GET /api/admin/perf` phone medians by `precip`, how many gatherings had two or more people, roughly how many moderator actions, and how many garden blooms if SD is live. No ids or names. | HI, KS, adaptive quality, the rain-on-phones rule and R2 all wait on these; nothing in this cycle blocks on them. |
| R5 | **TS enters the slate at slot 1; SG is parked to cycle 11.** | Two checks red on most runs make every later merge gate ambiguous; SG's value window (April-May) is still reachable from cycle 11; slate stays 5 briefs, ≈ 12 days. |
| R6 | **SG catalog append (binding for when SG is built, cycle 11): new piece kinds are appended after `'snowman'` at the end of `PIECE_KINDS` (`shared/src/building/catalog.ts`), never inserted, never reordered; new variants are appended at the end of a kind's `variants`.** `shared/test/seasonalPieces.test.ts` pins the first **62** kinds exactly (the 57 cycle-07 kinds + the 5 cycle-08w kinds) and asserts the new kinds come after them in order and nothing else was added. No migration: saved pieces store the kind's **name** (catalog comment l.70), the wire sends `PIECE_KINDS.indexOf` (l.76-77, `protocol.ts` l.767), and a stale tab skips unknown indices. SG needs an orchestrator ruling for `shared/src/building/*` as 08w had. | Keeps every live piece and every open tab drawing the right thing; the 08w precedent. |
| R7 | **SD outdoor station positions: interactables without colliders, `natureNeutral: true`, appended at the end of `STATIONS` (so at the end of the stations block of `INTERACTABLES`), placed where `COLLIDERS`, the garden fences (`decor.ts`), nature, clearable nature (`clearing.ts`), the nav grid and both level-0 movement fixtures are provably unchanged.** The exception to rule 11 is exactly: the `outdoor` field, `OUTDOOR_STATION`, the new kinds and entries in `shared/src/activities.ts`, and the outdoor branch of the stations map in `shared/src/world/interactables.ts`. `worldDataHash` changes by design. Live pieces near a plot are never touched; that plot is taken out of service. | Five world modules iterate `INTERACTABLES`; only proven equality keeps the movement fixtures (treated as never re-recorded) and every player's clearing allowance as they are. |
| R8 | **MM persistence: existing key-value store only, no migration.** MM stores one `world_kv` row (`housekeeping:memory_week`) through `getKv`/`setKv`, and adds exactly one read method, `WorldEventRepository.rangePage`, in `server/src/persistence/index.ts`. `db.ts`, `migrations.ts` and `range()` unchanged. SD likewise uses only `world_kv` (`garden:plot:*`, `garden:held`, `garden:first_blooms`) and `world_sets` (`garden:packet:<day>`). | The cycle 09 R12 pattern; the `world_events` `ts` and primary-key indexes already serve the pager. |
| R9 | **MQ drops the moderator auto-mute item** and takes AL's weather override log. | Fixed and tested on `cycle9-qa`; the log only helps from the day it ships, and spring rain starts 1 March. |
| R10 | **No interface commit this cycle.** | With SG parked, no two briefs build against each other's unmerged code; the shared files are append-only with a stated merge order. |
| R11 | **MM does not edit `fly.toml`**; a heap cap, if measured useful, is an owner step written in DEPLOY.md. | Deploy configuration changes what the live machine does; the owner deploys. |
| R12 | **TS's phase-force rule is central** (`weatherDefaults`: a suite that names `SEASON_FORCE` gets `SEASON_PHASE_FORCE=''` unless it names that too), before the `E2E_WEATHER` early return. | Fixes rain, snow, resync, build and festive-build (the last found by this vetting) and every future suite at once, without changing what outer forces mean for suites that name nothing. |
| R13 | **TS drops the vitest-timeout and walk-tolerance work.** | Measured 2.3× slack; QA already rewrote the walk comparison. |
| R14 | **Garden privacy:** no planter or waterer id, waterer count, or watering time in any frame or REST answer; `garden_bloom` events have no actors; the Gazette says counts only. | Who was on when is private; nothing to win means nothing to farm. |
| R15 | **New suites on ports 2722, 2723, 2725, 2726**; 2727-2729 reserved for follow-ups; QA's cycle 10 scripts on 2750-2752. | 2700-2721, 2724, 2730-2732, 2740 and 2742 are taken. |
| R16 | **The perf baseline is cycle 09 QA's**: programs 48 phone / 38 safe, calls 548 / 322 default view; rain on phone +1 / +1. | First recorded program counts; every brief measures against them. |
| R17 | **No migration anywhere.** | `world_kv`, `world_sets`, existing tables, memory and browser storage cover every need. |

---

## 9. Not approved this cycle (verdicts)

| Code | Verdict | Reason |
|---|---|---|
| **SG** Garden pieces for spring | **parked** to cycle 11 (first in line) | R5. The catalog rule is settled now (R6), so SG can start at once next cycle; its flower heads may reuse SD's `Garden.tsx` heads. Players' planters keep blooming in the snow until next December at the earliest (README note stands). |
| **PO** Phone overlays that leave you visible | **parked** to cycle 11 | Cosmetic; the slate is full with work that has dates or blocks merges. Folds the cycle 09 QA finding "place-name banner draws over a prompt toast after a rejoin". First filler if a builder frees up mid-cycle (it touches no slate file; it would need the ports 2727). |
| **AL** The island almanac | **parked** to cycle 11, after a few weeks of real spring rain | Needs rain days to show. Its prerequisite, the override log, ships now in MQ (R9), so its record is trustworthy from 1 March. |
| **HI** Hello, newcomer; **KS** Keepsakes | **held** (unchanged) | Wait for R4's counts (moderator actions, gatherings with two or more people). |
| **RP** Repaint a placed piece | **held** | With SG in cycle 11 it would share the building code; re-propose with or after SG. |
| **SF** Snowball fights | **parked** (November 2027, cycle 09 R3) | Nothing changed. |
| **CU** Currency | **rejected** (R1, reversible) | Standing revisit closed. |
| **SD stage 2** (House 4 interior) | **held** | After stage 1 has real use, with an explicit ruling on re-recording the level-0 movement fixtures for the door collider. |

---

## 10. Needs owner (short list)

1. **Deploy** stays your step (`fly deploy`; a few seconds' disconnect). Deploy **SL before 15 February** (snowdrops
   start then; ideally by 8 February so a week of the cool winter is seen), and **SD and MM before 1 March**
   (spring packets, rain, and a week of memory numbers before R4's summary would be even better). MQ and TS can go
   with any of them.
2. **By 16 February: a counts-only summary** pasted into the cycle 11 inputs (R4): `GET /api/admin/disk` (with the
   memory line once MM is live), `GET /api/admin/perf` phone medians by `precip`, gatherings with two or more
   people, roughly how many moderator actions, garden blooms if SD is live. No ids or names.
3. **One week after MM is deployed: read the memory line** (`GET /api/admin/disk`). Run `fly scale memory 2048`
   (**costs money**) only if "peak this week" is above 800 MB or a backup was refused for memory; otherwise do
   nothing (R2). If MM's DEPLOY.md section recommends a heap cap, adding it to `fly.toml` is also your call.
4. **A glance on your Pixel after SL is deployed** (real device; cannot be checked here): a January or February noon
   without snow. If the cool winter looks wrong to you, say so: it is one constant (`WINTER_LOOK = 'warm'`, R3).
   From 1 March, one look at a daytime shower on the phone.
5. **Still standing from cycle 09:** before 1 March, the rain-on-phones check (`GET /api/admin/perf`, phone rows
   with `precip: snow` vs `none`; `fly secrets set WEATHER_PHONE_PARTICLES=0` only if more than 15 % slower or a lost
   context); and a backup download now and then (MM's report now says whether one fits).

Reversible committee calls you may change at any time: currency closed (R1), stay at 1 GB (R2), the cool winter
(R3), the mid-February summary (R4), TS in and SG to cycle 11 (R5), `GARDEN_ENABLED=0` as the garden's off switch.
Nothing in this cycle costs money, needs a deploy by a builder, needs a secret or a new external service, or
removes anything you asked for.
