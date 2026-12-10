# Cycle 13 — Vetting decisions: a gate you can trust, an honest almanac, Nature that does not wait, home beds

Date: 2026-12-10 (Thursday). Base: `098b5b8` on `ccr-f9fce3a0-enahy8` ("Merge branch 'cycle13-proposals'"), whose
product tree is `f8b46ec` ("Merge branch 'cycle12-qa'": all of cycle 12 and its combined QA). The proposals
(`cycle-13-proposals.md`) were written on `f8b46ec`. Every claim the briefs below rely on was re-checked against
`098b5b8`. This was a read-only pass: nothing was built, tested or launched. The file is written to be read cold: a
builder needs nothing else apart from the code.

**Decision authority.** As in cycles 10-12: the owner delegated the decisions to the committees and has not answered
the open owner questions. Taste and policy calls are settled here as reversible defaults (section 10), each with the
one switch, constant or step that reverts it.

**Calendar (binding for the schedule).** Today is 10 December. Nothing from cycles 10-12 is deployed (the owner's
step). Spring content must be live before **1 March** (the garden's `early_spring` packets, `seasonPhaseAt`,
`shared/src/weather.ts` l.226). Cycle 13 is planned to merge by about **16 December** and pass its combined QA by
about **19 December**, so a verified cycle 13 commit exists ten weeks before 1 March whatever order the owner deploys
in (section 10).

Checked (line numbers at `098b5b8`):
- docs: `docs/ideas/{README,backlog,cycle-12-decisions,cycle-13-proposals}.md`, `docs/DEPLOY.md` ("Before you start":
  three separate deploys, cycle 10 → 11 → 12), README *Cycle 12, Brief FL*, *Brief TJ*, *Cycle 12 combined QA*,
  *Cycle 12, Brief PV: the tier reference* (l.1687-1720), Not verified (l.2612-2620: the vitest 5 s list);
- client: `world/Nature.tsx` (`makeInstanced` l.324-354, `registerNatureSlot` l.340 before `computeBoundingSphere`
  l.350; `useMemo` l.384-591 also holds `resetSeasonTemplates`, `seasonTemplate`, `registerFlowerMesh` l.586;
  `collidesAt` l.467, l.508; `bushTemplate` l.254 builds new geometry on every call), `world/natureMask.ts`
  (`registerNatureSlot` applies the hidden set at registration; `apply`, `resetNatureHidden`), `world/seasonLook.ts`
  (`resetSeasonTemplates` l.556 clears the flower meshes; flower meshes' `visible` / `count` written at l.648-649),
  `world/MeadowDecor.tsx` (`registerDriftSlot` l.156, `covered` l.163, `syncDrifts` l.171), `main.tsx` (`StrictMode`
  l.12; react-dom 19.3.1 `mountMemo` keeps the **first** call's value and discards the second, whose side effects
  stay), `build/sync.ts` (`applyCleared` l.64, `setExtraInteractables` l.316), `world/Garden.tsx` (`GARDEN_CAPACITY`
  l.32, `computeBoundingSphere` after `fill` l.277), `activities/GardenPanel.tsx` (`Result` l.24-33), `net/garden.ts`
  (`applyGarden` l.43-51 keeps only known fields; `sent()` clears `result`; `GARDEN_ERROR_TEXT: Record<GardenError,
  string>` l.119; `resultText` l.133), `ui/Hud.tsx` (`useToastSide` reads `runtime.localPlayer` l.323; `GFX_NOTICE_MS`
  l.377; `GfxNotice` l.383-394; `holdControlsHint` l.463-466; `ControlsHint` reads `runtime.localPlayer` l.503;
  `cam-rotate-left` l.646), `game/gfxTier.ts` (store l.364-420: no "world drawn" field), `game/perf.ts`
  (`frameReadout()` l.125: frames the world canvas rendered), `ui/TodayCard.tsx` (`todayLines` l.47-60, four lines at
  most; place-name fallback l.53), `ui/panels/GatheringsPanel.tsx` (l.45 `cap(placeLabel(g, g.postedBy))`),
  `ui/GatheringToast.tsx` (l.28, l.58), `net/gatherings.ts` (`placeLabel` l.121-124, `cap` l.126, `liveMarkers`
  l.188-200), `ui/ErrorScreen.tsx` (`RootErrorBoundary` l.108, the only app-level boundary), `ui/panels/AlmanacView.tsx`
  (legend l.180, colophon l.241), `ui/panels/GazettePanel.tsx` (l.47: the source line hidden for empty `eventIds`);
- server: `weather/almanac.ts` (`noteChange` l.354-362 counts `added` only; cache key l.373; `almanac:days` written
  only by `compute`), `services.ts` (gazette l.76, building l.84, almanac l.105-108 with `building.onChange((change)
  => almanac.noteChange(change))` — the whole change, `removed` included; garden l.128), `building/index.ts`
  (`PieceChange` l.195-200; `index` on the service l.203; snowman caps l.1082-1083; `changed({ added })` l.1104,
  removals l.942, 1139, 1183, 1452), `gazette/index.ts` (`compileIssue` l.301-330), `gazette/templates.ts` (`numbers`
  l.235, `garden_bloom` l.229), `http/admin.ts` (compile handler l.150-170), `http/api.ts` (`todayFor` l.33-56),
  `memory/today.ts`, `garden/index.ts` (header l.1-33; `PACKETS_BY_PHASE` l.81-88; `handle` refuses a `plotId`
  outside the six with `bad_request` before anything else; `near` uses the station's position; `payloadFor`),
  `gatherings/index.ts` (stored rows with an unknown place are dropped at load l.145; `inPlace` l.443-444),
  `interactions/index.ts` l.413-419, `activities/index.ts` (`PROJECTS[project.index]`, "Every project on the list is
  finished" l.595; completed ids filtered to known ones l.291);
- shared: `collision.ts` (`createCollisionWorld` l.167, `queryAll` l.182-187, `collidesAt` l.251), `protocol.ts`
  (`PieceView.ownerId` l.770, `hostId` l.776, `GardenPlotView`/`GardenPayload`/`GardenError` l.1421-1450),
  `today.ts` (`TODAY_KEYS` l.22, pinned by `server/test/today.test.ts` l.123), `gatherings.ts`, `activities.ts`
  (`PROJECTS` l.399-424, glazes last), `config.ts` (`protocolVersion: 2` l.20; `rateLimits.garden` l.133;
  `snowmenPerProfile` 3 / `snowmenPerWorld` 60 l.437-438; `garden` l.487), `building/catalog.ts` (`flower_bed`
  l.471: 1 × 2 m, solid, `maxLevel: 0`), `world/locations.ts` (`locationAt` l.147);
- scripts: `e2e-all.mjs` (**53** default `SUITES` entries l.54-110, `ifExists`), `lib/suiteMap.mjs` (`ALWAYS_FULL`
  l.22-39 incl. `client/src/net/**`, `shared/src/protocol.ts`, `server/src/services.ts`, `scripts/lib/**`;
  `MORE_FULL` l.43-62 incl. `client/src/game/**`, `server/src/http/{api,admin,errors}.ts`; `GARDEN` l.97),
  `e2e-acceptance.mjs` (`closeOverlays` l.129-136, `goInteract` l.182, the interior filter l.223-224),
  `lib/phone.mjs` (`hop` l.100-162: after six nudges l.136-141 the point is tapped if it is on the canvas, even when it
  still picks a person or thing; `hopInto` l.165; `answerPerfPrompt` l.248 answers only when the prompt covers a
  given point; 28 scripts import the file), `perf-baseline.mjs` (default run **writes** `docs/perf/baseline.json`
  unless it regressed, header l.35-40; `natureState` l.469; `DYNAMIC_MESHES` l.595; `--write-tiers` needs every view
  in state A, l.937-938), `docs/perf/baseline.json` (2026-11-29, dev client: default 547, town square 687, corner
  150, meadow 212), `docs/perf/baseline-tiers.json` (phone and safe × deep_winter and summer, identical counts:
  phone 48/548, 52/686, 45/472; safe 38/322, 41/400, 34/218), `qa-probes-12.mjs` (AB-5 l.600, GB-5 l.723; `PORT + 1`
  only in `bm0` and `old`), every port default in `scripts/`, `package.json` and the sources (**2780-2799 free**).

Sizes are for one builder: **S ≤ 1.5 builder-days, M 2-4.** Each brief has at most one new browser suite of ≤ 5
checks (desktop + Pixel 7 touch through `launchBrowser`).

**No migration in the whole cycle. No persistence schema change. No protocol version change (stays 2). No new C2S or
S2C message type. No new REST route.** New stored data, `world_kv` only: `almanac:weekLine` (AW), `garden:bed:<pieceId>`
and `garden:beds` (HB). Changed meaning: `almanac:snowmen` (AW: the day's most standing at once).

---

## 1. Summary

| Slot | Code | Name | Size (days) | Wave | Port(s) | Can start | Must wait for |
|---|---|---|---|---|---|---|---|
| 1 | **VT** | Unit tests that hold under load | S (0.5) | 1 | none | now | W-VT window for its burner runs |
| 2 | **AG** | A deploy gate you can trust: acceptance 6 leaves the Town Hall; hop never taps a person | S (1.5) | 1 | 2782 + 2783 | now | W-AG window for its paired runs |
| 3 | **LF** | Little fixes players see — **reshaped** (no `client/src/game/*` edit) | S (1) | 2 | 2786 | when a wave 1 slot frees | merges after AG (shares nothing, but re-runs `blank` on AG's hop) |
| 4 | **AW** | The almanac, honest and weekly (+ AL-2, compile 400, landscape fold) | S (1.5) | 1 | 2781 | now | C13-0 merged before its merge |
| 5 | **TG** | The garden in the Today card — **shrunk**: Seed House gathering place deferred; place-name tolerance added | S (0.75) | 2 | 2787 | when a wave 1 slot frees | — |
| 6 | **NJ** | Nature that does not wait for the join — **resized** 2 → 2.5 | M (2.5) | 2 | 2784 + 2785 | when VT's slot frees | W-NJ window (exclusive, ≤ 4 h) |
| 7 | **HB** | Home beds — **changed** (cap 60, `net/garden.ts`, no per-bed "needs water") | M (3.5) | 1 | 2780 (+ 2788 perf) | now (server and client code) | LF, AW, TG, NJ merged; W-HB window |
| — | **SP** | The Workshop's spring project | — | — | — | — | **parked** (owner default D4) |

**Total 11.25 builder-days.** If capacity runs short, drop in this order: TG, VT (each independent); HB and NJ are
the cycle's point and are not dropped for schedule reasons — a stop rule in their briefs ends them instead.
**One preparatory commit, C13-0** (section 4.1), landed by a dedicated worker before any builder's merge. **No
interface commit**: HB alone appends to `shared/src/protocol.ts` (AW may change one doc comment there, section 6).

### 1.1 Decisions on all eight candidates

| Code | Decision | Reason (one line; details in sections 2, 5 and 9) |
|---|---|---|
| **AG** | **approved**, slot 2 | Both defects are in the code as claimed (`goInteract` has no way out of an interior it did not mean to enter; `hop` taps a point that still picks a person after six nudges). Its paired `--jobs 2` runs use both Chromium slots, so they get a window (W-AG). |
| **AW** | **approved, changed**, slot 4 | AB-5 is a public count anyone can inflate; the peak rule bounds it by the world's own cap (60). Changed: the weekly line also tells rain hours (spring news, not only winter); the day's peak is tracked from the almanac's own standing count (index at boot, ± each change) so no day depends on a timer race; the compile rule also stops a far-future end from parking the scheduler's cursor. |
| **NJ** | **approved, resized 2 → 2.5**, slot 6 | The race and both causes are in the code; state B measured 370 calls instead of 548 at phone. Resized: four tier entries and `baseline.json` re-recorded from three identical runs each, a new nature check in `perf-baseline.mjs` (the A/B test and `--write-tiers`' "all A" gate become meaningless), and an unstated consequence — the dev client's drawn nature has never followed the seasons (StrictMode), so deep-winter and summer references will differ after NJ. |
| **HB** | **approved, changed**, slot 7 (last) | The garden's capacity and a reason to visit homes, with no route, room, fixture, catalog or movement change. Changed: `HOME_BEDS_MAX = 60` (not 200: payload); `client/src/net/garden.ts` must change (typecheck and `applyGarden`); the seed box line counts planted beds only (a per-bed "needs water" flag would leak watering times); `beds` omitted when none are planted. |
| **LF** | **approved, reshaped**, slot 3 | Three seen, reproduced things. Reshaped: no edit under `client/src/game/**` (a MORE_FULL path: every suite at its gate) — the "world is drawing" signal already exists (`frameReadout().n`, `runtime.localPlayer.ready`); a result shows on a sheet only if the last request sent from a garden sheet was for that station (an opened-at time fails for an answer in flight). |
| **TG** | **approved, shrunk** 1.25 → 0.75, slot 5 | The Today garden line ships. **The Seed House gathering place is deferred**: a cycle 12 tab does not show an empty name, it **crashes** into the whole-app error screen when What's on lists such a gathering (`cap(undefined)`). Neither "accept" nor a protocol bump for one label: TG ships the tolerance now (`placeLabel` falls back), so a later cycle can add the place safely. |
| **VT** | **approved, tightened**, slot 1 | Every gate runs `npm test` beside three builders. Tightened: no fewer sample points (that tests less); only shared caches, hoisted setup, and a per-file timeout with the measured CPU time. Burner runs in a window (W-VT). |
| **SP** | **parked** | Projects run in order (`PROJECTS[project.index]`); nobody here can see whether the live world finished the glazes, and nothing in the code can tell. Ready as written; unparks on the owner's answer (D4). |

### 1.2 Build schedule (4 CPUs: at most 4 builders, at most 2 Chromium-driving processes from builders at once)

| Wave | Starts | Workers | Chromium at once | Notes |
|---|---|---|---|---|
| **0** | now | dedicated worker: **C13-0** | — | Lands before any builder's merge; builders do not wait for it to start. |
| **1** | day 0 | **VT** (cheaper fixtures, then W-VT), **AG** (base runs first, then fixes and runs), **AW** (server, unit; suite from about day 1), **HB** (server and client code, unit; browser from about day 2) | 2 (AG plus one of AW / HB) | 4 builders. |
| **2** | as slots free | **NJ** (VT's slot, about day 0.5: code, unit tests, single suites; W-NJ about day 2), **LF** (AG's or AW's slot, about day 1.5), **TG** (the other, about day 1.5) | 2 | Never more than 4 builders. |
| **Windows** | opened and closed by the orchestrator, never overlapping | **W-VT** (≤ 45 min, day 0), **W-AG** (≤ 75 min, about day 1), **W-NJ** (≤ 4 h, about day 2), **W-HB** (≤ 45 min, after NJ's merge) | only the window's builder runs a browser or burner; others edit and typecheck only (no `npm test` during W-VT); no merge gate runs | The orchestrator records the load at open and close. |
| **QA** | after HB merges | combined QA (section 7), nothing else on the machine | 1 (2 in run B) | — |

Calendar: VT merges about day 1, AG day 2, AW day 2, LF day 3, TG day 3, NJ day 3, HB day 4-5 — i.e. **13-16
December**; combined QA **16-19 December**.

### 1.3 Merge order

**C13-0 → VT → AG → LF → AW → TG → NJ → HB.**

- VT first: test files only (smoke gate); every later gate's `npm test` is steadier.
- AG second: its `scripts/lib/phone.mjs` change is always-full, so its gate is the cycle's first full pass; every
  later gate's smoke set (`acceptance` first) then runs on the fixed walk.
- LF before HB (shares `client/src/activities/GardenPanel.tsx`, `client/src/ui/{Hud.tsx,ui.css}`); after AG (LF re-runs
  `e2e:blank` on AG's hop).
- AW, TG before HB (`server/src/services.ts`; `server/src/garden/index.ts`).
- NJ before HB: HB's perf check compares against NJ's re-recorded references.
- HB last: `shared/src/protocol.ts`, `server/src/services.ts`, `client/src/net/garden.ts` — always-full.
- **Batched full gate (R11):** AW and TG are both always-full (`services.ts`, `http/admin.ts`; `http/api.ts`). When
  both are ready together, the orchestrator may merge AW then TG and run **one** `--affected <tip before AW>` gate.
  A red suite there is re-run alone at each of the two merge commits to name its cause.
- A later slot may merge before an earlier one only if the two share no file in section 6 other than README and the
  backlog, and the orchestrator says so (NJ may merge any time after LF; TG before AW is fine).

### 1.4 Where this overrules or resizes the committee, and why

- **TG shrunk; Q6 answered "neither":** the committee's premise ("the old tab shows an empty place name") is wrong —
  `GatheringsPanel.tsx` l.45 calls `cap(placeLabel(g, …))`, `placeLabel` returns `undefined` for an unknown place,
  and `cap` throws, which only `RootErrorBoundary` catches (the whole app's error screen). The place is deferred and
  the client tolerance ships now (R6).
- **LF reshaped:** no `client/src/game/*` edit (MORE_FULL); the signal is read from `game/perf.ts` and
  `runtime.localPlayer`; the result rule keys on the last request's station, not the sheet's opening time.
- **NJ resized and made safe:** 2.5 days; `natureMask` never writes `visible` on flower meshes (seasonLook owns it);
  `perf-baseline.mjs`' state test and `--write-tiers` gate rewritten; every builder perf run writes outside the repo
  (`PERF_OUT_DIR`), because a non-regressing default run overwrites `docs/perf/baseline.json`.
- **HB:** cap 60 not 200; `client/src/net/garden.ts` added to its files; the seed box line counts planted beds only;
  `beds` omitted when empty (today's payload byte-for-byte when no bed is planted).
- **AW:** rain hours in the weekly line; a standing count kept by the almanac itself; `end ≤ now + 1 day`.
- **VT:** no fewer sample points; window for burners.
- **AG:** the paired runs need a window (two Chromium from one builder); base medians measured first.
- **SP parked** (committee: "out unless the owner says"): the same outcome, recorded as parked with D4.
- **Merge order** VT → AG → LF → AW → TG → NJ → HB (committee: VT → LF → AG → AW → TG → NJ → HB): AG before LF so
  LF's `blank` runs see the final hop, and the first full gate comes early.
- **Ports** for every suite a builder runs, not only new ones (section 4.3), and a third quiet window (W-HB).

---

## 2. What changed since the proposals (item by item)

Marks: **confirmed** = as proposed; **changed** = still needed but the brief differs; **deferred / parked**;
**wrong** = a code claim that does not hold at `098b5b8`.

| Claim | Mark | Evidence |
|---|---|---|
| NJ: `registerNatureSlot` zero-scales a cleared id before `computeBoundingSphere` | **confirmed** | `Nature.tsx` l.340 then l.350; `natureMask.ts` `registerNatureSlot` calls `apply` when `hidden.has(id)`; a zero matrix has its translation at the origin, so the cell's sphere is stretched to it (radius 0 when every instance is hidden). |
| NJ: ground cover sees the dynamic layer and the `disabled` set | **confirmed** | `collidesAt` l.467 / l.508 without a world → `defaultCollisionWorld()`; `queryAll` l.182-187 drops `disabled` ids and adds `dynamic`; `build/sync.ts` `refreshNature` adds cleared rocks to `disabled`. |
| NJ: under `StrictMode` the dev client registers the discarded build | **confirmed, and wider** | react-dom 19.3.1 `mountMemo` keeps the first value and discards the second call's. The same `useMemo` also calls `resetSeasonTemplates`, `seasonTemplate` and `registerFlowerMesh` (l.387, l.584, l.586) and `bushTemplate` builds new geometry each call: **in the dev client the drawn nature has never followed the seasons** (consistent with PV's identical deep-winter and summer entries). After NJ the dev references change per phase too. |
| NJ: "a mesh whose every registered instance is hidden is not drawn — `visible = false`" | **changed** | `seasonLook.ts` l.648-649 writes `visible` and `count` on the flower meshes. `natureMask` may set `visible` only on meshes that hold nature-id slots (trees, bushes, rocks: the 71 wholly cleared meshes are these); it never writes `visible` on a mesh seasonLook registered. |
| NJ: re-record with `--write-tiers` | **changed** | `--write-tiers` refuses runs with any view not in state A (l.937-938), and NJ removes the A/B distinction: the gate is replaced by the new nature check (section 5, NJ). |
| NJ: `perf:baseline` default "cannot see the state" | **confirmed, plus a hazard** | The default compare holds the world's share at the reference; and a default run that does not regress **overwrites** `docs/perf/baseline.json` (header l.35-40). Every builder perf run sets `PERF_OUT_DIR` outside the repo, except NJ's deliberate re-record (rule 9). |
| HB: the chip reads `runtime.localPlayer` and the build index "as other HUD pieces do" | **confirmed** | `Hud.tsx` l.323, l.503; `TodayCard.tsx` l.87; `MeadowDecor.tsx` `covered` queries `pieces.index`. |
| HB: old clients ignore `beds` | **confirmed** | `applyGarden` (`net/garden.ts` l.43-51) copies `enabled`, `plots`, `packet`, `canTake` only. A cycle 12 server answers any `plotId` outside the six with `bad_request` before anything else (`garden/index.ts` `handle`). |
| HB: files | **wrong (incomplete)** | `GARDEN_ERROR_TEXT: Readonly<Record<GardenError, string>>` (`net/garden.ts` l.119) fails typecheck when `GardenError` gains values, and the store must keep `beds`: `client/src/net/garden.ts` is HB's (always-full; HB's gate is full anyway). |
| HB: `bedsMax` 200 | **changed** | ~80 bytes per planted-bed entry → ~16 KB in every player's copy of every coalesced push (≤ 1/s). Cap **60** (the snowman world cap's size): ~5 KB. |
| HB: "Beds around the island: N planted, M need water" | **changed** | A per-bed "watered by anyone today" flag tells others when a given bed was watered; the garden header (privacy, R14 of cycle 10) sends no time of watering. The line counts planted beds only. |
| HB: reach "the bed's footprint + the plot radius + `serverSlack`" | **confirmed (needs new code)** | `near()` measures to a station's position; beds use `footprintOf(piece)` with the module's own `rectDistance`. |
| LF: "one field in the gfx tier store … `gfxTier.ts` and `GameCanvas.tsx`" | **wrong (unnecessary and costly)** | `client/src/game/**` is MORE_FULL (`suiteMap.mjs` l.48): LF's merge would run every suite. `frameReadout().n` (`game/perf.ts` l.125) already counts world frames; `runtime.localPlayer.ready` marks the join. Read from `Hud.tsx`; nothing under `game/` edited. |
| LF: a result shows only "if it arrived after this sheet was opened" | **changed** | The answer carries no plot (`GardenResultPayload`: reqId, action, ok, error, text). Plant at plot 6, open plot 2 before the answer: it still shows on plot 2. Rule: the last request **sent from a garden sheet** names its station; a sheet shows a result only for its own station and only if it came after that send. |
| TG: "a cycle 12 tab shows an empty place name for a Seed House gathering" | **wrong** | `GatheringsPanel.tsx` l.45 `cap(placeLabel(g, g.postedBy))`: `GATHERING_PLACE_NAMES['seed_house']` is `undefined`, `cap` calls `.charAt` on it and throws; the only boundary is `RootErrorBoundary` (`main.tsx` l.13): the whole app shows its error screen. `GatheringToast.tsx` l.28 reads "starting at undefined". Only `TodayCard.tsx` l.53 has a fallback. |
| TG: `client/src/net/gatherings.ts` makes TG always-full | **confirmed, and so does `http/api.ts`** | `server/src/http/{api,admin,errors}.ts` is MORE_FULL (l.62): `todayFor` lives there. TG's gate is a full pass in any case (batched with AW, R11). |
| TG: the card keeps four lines | **confirmed** | `todayLines` emits at most people/quiet, gathering, gazette, fountain. |
| AW: `noteChange` counts every `added` snowman, removals never subtract; cache key includes `tallyVersion` | **confirmed** | `almanac.ts` l.354-362, l.373. |
| AW: services.ts must pass `removed` | **wrong (detail)** | `services.ts` l.108 already passes the whole `PieceChange` (`removed` included); only `AlmanacService.noteChange`'s type narrows it. AW still edits `services.ts` (the standing count at boot, the Gazette hand-off): always-full. |
| AW: compile 500 for `periodStart: 1e20` | **confirmed, wider** | An explicit valid but far-future `periodEnd` moves the compile cursor there (`compileIssue` sets `CURSOR_KEY` to `periodEnd`), and the scheduler then compiles nothing until that date. AW's `end ≤ now + 1 day` closes both. |
| AG: `hop` taps after six nudges even on a person | **confirmed** | `lib/phone.mjs` l.136-141 nudge, then `free(x, y)` checks only the canvas and the action zone. |
| AG: `closeOverlays` never answers the readings prompt | **confirmed** | l.129-136 (chat, sheet, hint only); `answerPerfPrompt` l.248 needs a covered point — AG answers "No thanks" whenever the prompt is up. |
| AG: "five more paired at `--jobs 2`" | **changed** | Two Chromium-driving suites from one builder take both builder slots: a window (W-AG). |
| VT: "fewer sample points with the same assertions" | **changed** | Fewer points test less; not allowed (rule 12). |
| SP: "no path to know where the live world's projects stand" | **confirmed** | Project state is `world_kv` `activities:project` (`activities/index.ts` l.145, l.291), no admin route reads it; only the owner can look (the tinkerer's line "Every project on the list is done", or the Gazette's "project completed" stories). |
| Ports 2780-2799 free | **confirmed** | No default in `scripts/`, `package.json` or sources. |
| Committee perf figures (48 / 548, 38 / 322; rain 49 / 549; garden 45 / 472, 34 / 218) | **confirmed** | `baseline-tiers.json`; README cycle 12 QA. |

---

## 3. Binding rules (every brief; restated, they still bind)

1. **No secrets in the client.** Nothing from `SESSION_SECRET`, `ADMIN_TOKEN` or a database credential reaches a
   browser, a bundle, a frame or a log line a client can read.
2. **Server authority.** The server alone decides garden and bed state, who may plant, reach, the almanac's numbers
   and what the Gazette prints. HB's chip and LF's result rule only read the player's own frames and the build index.
3. **Real multiplayer only; no simulated activity.** No seeded plants, snowmen or counts outside tests; no keeper-made
   weather told as weather.
4. **Rate limits with `noteRateLimited`.** No new C2S message. HB's bed requests use the existing `garden_plant` /
   `garden_water` messages and the existing per-profile `garden` bucket, whose refusal already calls
   `moderation.noteRateLimited` — keep that order (bucket before validation). No new REST route; `/api/today` keeps its
   `rest` limit. Any other new message or route: stop and report.
5. **No migration, no persistence schema change.** No edit to `server/src/persistence/*`. New storage only in
   `world_kv` via `getKv` / `setKv`: `almanac:weekLine` (AW), `garden:bed:<pieceId>` and `garden:beds` (HB). Anything
   else: stop and report.
6. **No paid or new external service, no money, no new secret.** One machine, one process. No `fly.toml`.
7. **Privacy.** No profile id, name or address in any public count or any frame to another player. `mine` /
   `wateredByMe` only in the viewer's own copy; no planter or waterer id, no count of waterers, no time of watering
   per plot or bed in any frame; the Today line and the weekly line are aggregate counts only.
8. **Phones and the perf baseline.** On tiers `phone` and `safe`: **no new shader program, no new real-time light,
   nothing new compiled, uploaded or drawn in the first frame.** Until NJ merges the reference is: default view
   programs **48 phone / 38 safe**, calls **548 / 322**; rain on phone **49 / 549**; garden view **45 / 472**, **34 /
   218**. **NJ may lower calls; no brief may raise programs.** After NJ's merge its re-recorded figures are the rule
   (R1). Every moved or new on-screen element is checked with `elementFromPoint` at **390×844 and 844×390** against the
   joystick, action, jump and camera buttons, the toasts, the top bar and the bottom nav.
9. **Never touch (all briefs):** `server/src/rooms/*`, `server/src/persistence/*`, `server/src/moderation/*` (called
   only), `server/src/interactions/*`, `server/src/activities/*`, `server/src/building/*` (listened to only),
   `shared/src/{collision,levels,jump,config}.ts`, `shared/src/world/*`, `shared/src/building/*`, every movement fixture
   (`shared/test/fixtures/*`, `server/test/fixtures/*`; `COLLIDERS` 431 entries, hash `9b4e873505e72d8f`),
   `client/src/player/*` (import only), `client/src/build/*` (import only), `client/src/game/*` (import only),
   `client/src/world/{World,geom,materials,seasonLook}.ts(x)`, `fly.toml`, `Dockerfile`, `docs/DEPLOY.md` (QA only),
   `vitest.config.ts`. `docs/perf/{baseline,baseline-tiers}.json` only by NJ (R1). `scripts/lib/*` only by AG.
   `scripts/e2e-all.mjs`, `scripts/lib/suiteMap.mjs`, `package.json` only by C13-0.
10. **Catalog.** The first **64** kinds of `PIECE_KINDS` keep their order and indices; no brief adds a kind.
11. **Protocol.** `CONFIG.protocolVersion` stays **2**. A cycle 12 client open across the cycle 13 deploy, and a
    rollback to the cycle 12 server on cycle-13-written data, must both work (each brief says what guarantees it;
    section 7 item 9 checks). `shared/src/protocol.ts` is append-only and HB's (AW: one doc comment).
12. **Never skip, disable, loosen or silently retry a test; never change a tolerance or threshold.** A timeout raised
    needs the measured CPU time in a comment; a re-pin (an expected rectangle, a sample point's position) only for pins
    named in the brief, with the measured reason, never deleted or widened.
13. **Commits:** local only, on branch `cycle13-<code>` (lower case) in your own worktree
    `/home/user/elsewhere-wt/cycle13-<code>`, made from the commit the orchestrator names; never push, never open a PR;
    end each message with the attribution lines from your own session instructions. **No model names or identifiers
    in repository files.** Before finishing, merge the integration tip the orchestrator names into your branch and re-run
    your acceptance's suites once after that merge.
14. **When blocked:** stop and report (what, where, what you tried). Never edit a file outside your list without an
    orchestrator ruling.
15. **Desktop and phone.** Every player-visible change is checked on desktop (1440×900) and Pixel 7 touch
    (390×844 portrait and 844×390 landscape).
16. **Ports.** Every suite, probe or perf run a builder starts uses that builder's port (section 4.3) through the
    script's own port variable; one browser suite at a time per builder (AG's paired runs only inside W-AG).
17. **Machine.** Start a browser suite, probe or perf run only when the 1-minute load is **below 8** (`uptime`);
    **rebuild the client** (`npm run build`) after any client change and before browser runs; at most 2
    Chromium-driving processes from all builders together (the orchestrator arbitrates); burners and paired or measured
    perf runs only inside your window.
18. **Logs and restarts.** The container sometimes restarts (processes die; the disk survives). Every browser, probe,
    perf or burner run appends one line to `e2e-results/cycle13-<code>-runs.log` (ignored by git) **before** it starts
    and one when it ends: UTC time, 1-minute load at start / median / max (sampled every 15 s), the exact command, the
    result. After a restart, read the log and continue with the next run; a run cut by a restart is logged `cut` and
    repeated, never counted. Background commands stop after 2 hours: split long sequences into commands under 2 h,
    each appending to the log. Perf runs set `PERF_OUT_DIR` to a directory under `/tmp` (never the repo), except NJ's
    deliberate re-record.

---

## 4. Shared preparation (binding)

### 4.1 Preparatory commit C13-0 (a dedicated worker lands it first, before any builder's merge)

Branch `cycle13-c0` from `098b5b8`. Contents, nothing else:

```js
// scripts/e2e-all.mjs — one SUITES line after 'gardenmap' (l.109)
  { name: 'homebeds', script: 'scripts/e2e-homebeds.mjs', port: ['HOMEBEDS_PORT', 2780], shots: 'HOMEBEDS_SHOTS', ifExists: true },

// scripts/lib/suiteMap.mjs — the GARDEN group gains HB's two client files
const GARDEN = ['server/src/garden/**', 'client/src/world/Garden.tsx', 'client/src/activities/{GardenPanel.tsx,garden.css}', 'client/src/activities/bedMap.ts', 'client/src/activities/{BedChip.tsx,homeBeds.ts}'];
// SUITE_MAP entry after gardenmap
  homebeds: [own('homebeds'), ...GARDEN, ...WEATHER, ...BUILD, ...UI],
```

`package.json`: `"e2e:homebeds": "node scripts/e2e-homebeds.mjs"` directly after `"e2e:gardenmap"`.

No other suite, no other glob: AW, LF, TG, NJ and VT add no new source file a glob does not already cover (LF's and
NJ's pure helpers live inside their existing files; HB's new server file is under `server/src/garden/**`).

**Gate for C13-0:** `node scripts/e2e-all.mjs --list` exits 0 (the self-check: 54 names in both lists, `homebeds`
filtered out until its script exists); with a throw-away working-tree change to
`client/src/activities/BedChip.tsx` alone (not committed), `node scripts/e2e-all.mjs --affected 098b5b8 --list` lists
`gardenlook`, `gardenmap`, `seedhouse` and the smoke set and does **not** list every suite; then the smoke set
(`--only acceptance,phone,update,seats`, `--jobs 1`). No full pass for C13-0 (AG's merge runs every suite). Every
builder merges the integration commit containing C13-0 before finishing.

### 4.2 HB's shared surface (append-only, HB's alone)

```ts
// shared/src/protocol.ts — appended after GardenPayload's fields / the GardenError union (keep every other line)
/** Cycle 13 (Brief HB): one planted home bed as this viewer may see it (only planted beds are listed). */
export interface GardenBedView {
  /** The flower_bed piece's id (as in the build snapshot). The request's plotId is `bed:<id>`. */
  id: string;
  stage: GardenStage;
  kind: GardenFlowerKind;
  /** Only in the copy sent to the planter. */
  mine?: true;
  /** Only in the copy sent to a player who watered it this garden day. */
  wateredByMe?: true;
}
// GardenPayload gains, last:
  /** Cycle 13 (Brief HB): planted home beds (≤ 60); absent when none are planted. Older clients ignore it. */
  beds?: GardenBedView[];
// GardenError gains, last:
  | 'not_yours'
  | 'beds_full'
```

No `CONFIG` change (the cap and the switch are constants in the garden module), no protocol version change.

### 4.3 Ports (fresh block 2780-2789)

| Port | Owner | Used for (always through the script's port variable) |
|---|---|---|
| 2780 | HB | `HOMEBEDS_PORT`; `GARDENMAP_PORT`, `SEEDHOUSE_PORT`, `GARDENLOOK_PORT`, `SPRINGGARDEN_PORT` for its regression runs; `PERF_SERVER_PORT` in W-HB |
| 2781 | AW | `ALMANAC_PORT`, `MEMORY_PORT`, `WEATHER_PORT`; `QA_PROBE_PORT=2781` for `qa-probes-12 --only ab` (the `ab` group uses `PORT` only) |
| 2782 + 2783 | AG | `ACCEPT_PORT=2782`; `LEFTOVERS_PORT=2783`; `GARDENMAP_PORT`, `HOMEDOOR_PORT`, `PHONE_PORT`, `SEEDHOUSE_PORT` = 2782 |
| 2784 + 2785 | NJ | `PERF_SERVER_PORT=2784 PERF_VITE_PORT=2785`; `BUILD_PORT`, `BUILD2_PORT`, `MEADOW_PORT`, `SEASONS_PORT`, `SEASONLOOK_PORT`, `TOWNSEASONS_PORT` = 2784 |
| 2786 | LF | `BLANK_PORT`, `GARDENMAP_PORT`, `OVERLAYS_PORT`, `ARRIVAL_PORT`; `QA_PROBE_PORT=2786` for `qa-probes-12 --only gb`; `QA_PHONE_PORT=2786` |
| 2787 | TG | `ARRIVAL_PORT`, `OVERLAYS_PORT`, `GATHERINGS_PORT`, `SEEDHOUSE_PORT` |
| 2788 | HB | `PERF_VITE_PORT` in W-HB only |
| 2789 | — | spare (SP if unparked) |
| after the builders | combined QA | `qa-probes-13.mjs` `QA_PROBE_PORT` 2788 (+2789), `qa-phone-13.mjs` `QA_PHONE_PORT` 2786, perf 2784 / 2785; suites on their defaults |

The orchestrator's merge gates use the suites' defaults, which no builder uses. VT runs no browser.

### 4.4 Quiet windows (R10)

| Window | Builder | Length | What runs | Others meanwhile |
|---|---|---|---|---|
| W-VT | VT | ≤ 45 min | `npm test` with four CPU burners (`node -e "for(;;){}"` × 4) | edit and typecheck only (no `npm test`, no browser) |
| W-AG | AG | ≤ 75 min | the five paired `--jobs 2` runs | edit, typecheck, unit tests; no browser |
| W-NJ | NJ | ≤ 4 h (may be split in two, each ≤ 2 h) | re-record and burner perf runs | edit, typecheck, unit tests; no browser |
| W-HB | HB | ≤ 45 min, after NJ's merge | its two perf checks | as W-NJ |

No two windows overlap; no merge gate runs inside one. AG's ten single acceptance runs and NJ's single suite runs are
**not** window work (they want the others' natural load).

---

## 5. Briefs

### Brief VT — Unit tests that hold under load (S, 0.5; slot 1, wave 1)

**Goal.** `npm test` stops losing runs to vitest's 5 s default when three builders share the machine, without hiding
slow code and without testing less.

**Rulings.**
- Files in scope: `shared/test/{terrain,meadow,margins,helpers,helpers2,roofOutline}.test.ts`,
  `client/test/mapLabels.test.ts` (README Not verified, l.2617-2619; cycle 11 re-check: meadow AC3).
- First measure each file's CPU time alone (`node --cpu-prof` or vitest's own duration with `--pool=forks
  --poolOptions.forks.singleFork`, three runs, median), and each test above 1 s.
- Then make the slow tests cheaper **only** by sharing work: a module-level cache or `beforeAll` for a fixture several
  tests rebuild, hoisting a pure computation out of a loop. **Never** fewer sample points, a smaller grid or a narrower
  range; every assertion and expected value unchanged.
- A test still above 2.5 s of CPU alone after that gets a **per-file** (or per-`describe`) timeout of 4 × its measured
  CPU time, rounded up to the next second, with the measurement in a comment. No global change (`vitest.config.ts` is
  always-full and forbidden).

**Files the builder may edit.** The seven test files above; README "Testing" (one paragraph: before/after CPU times);
the backlog row. **Forbidden:** product code, `vitest.config.ts`, every other test, every script.

**Hard constraints.** No assertion removed, no expected value changed, no input set reduced (the diff shows only
moved setup, caches and timeouts).

**Acceptance.**
1. Typecheck, `npm test` green alone.
2. In **W-VT**: `npm test` **six times** with four burners, logged (rule 18): zero timeouts; each run's wall time
   recorded; median total time no more than 5 % above the median of **three** burner runs of the base taken in the same
   window before the change is applied (`git stash` of the change, same burners).
3. The before/after CPU table per changed file in the README.

**Stop rules.** A test that is slow because the product code is slow (CPU alone > 2.5 s and no shareable work): give
it the timeout rule above and report it as a backlog row, do not optimise product code. If six runs are not possible
in 45 min, stop at the window's end and report what ran.

**Report.** Commits, `git diff --stat`, the CPU table, the run table (UTC, load, wall time, timeouts).

**Regressions QA must watch.** `npm test` in every gate of the cycle.

---

### Brief AG — A deploy gate you can trust: acceptance 6 leaves the Town Hall; hop never taps a person (S, 1.5; slot 2, wave 1)

**Goal.** `e2e:acceptance` check 6 stops failing for its test-side reason (phone B entering the Town Hall on its way to
The Unknown and staying in it), the readings prompt never stands across the screen during the walk, and the shared
hop never taps a point that picks a person, thing or roof, so the class of stray player cards (QA's `gardenmap` 3,
TJ's `homedoor` 3) ends for every phone suite.

**Rulings (AG; R4).**
- **Base first.** Before any change: three runs each of `e2e:phone` and `e2e:homedoor` on port 2782 (the base medians
  for the 10 % budget) and two `e2e:acceptance` runs, logged.
- `scripts/e2e-acceptance.mjs`:
  - `closeOverlays` (l.129-136): if `[data-testid=perf-prompt]` is present, answer "No thanks"
    (`[data-testid=perf-prompt-no]`, tap on touch, click on desktop), wait for it to detach (≤ 10 s), log one line.
    Implement in the suite (do not change `answerPerfPrompt`'s meaning; you may import it).
  - `goInteract` (l.182): at the top of each try, if `interiorAt(s.local)` is an interior that is **neither** the
    walk's start interior **nor** the target's, leave it first: walk from the walker's position to that interior's
    door `inside` point then `outside` point with `keyboardRoute` (the reverse of `hopInto`, `lib/phone.mjs` l.165),
    logged in `fallbackLog` as `escape` with the interior id, and shot (`fallback-escape-*.jpg`) like FL's fallbacks;
    then continue the try. Do not change check 6's portal window (`portalWindowMs` is a product rule).
- `scripts/lib/phone.mjs` `hop` (l.100-162): after the nudges and the roof handling, **pick the final point again
  immediately before tapping**; if it picks a person or thing, or is on a roof, do not tap: walk with `keyboardRoute`
  toward the target (as for a point off the canvas), one log line `[phone] hop: final point picks <kind>; walking
  with the keys`. Nothing else in the file changes.
- `scripts/e2e-leftovers.mjs` check 4: on failure, log every drafted look's torso read beside the noise reads; choose
  the drafted looks from the look data so no pair is within 2.5 × noise of the saved look on SwiftShader (test data
  only; the 2.5 × rule and the noise measurement unchanged).

**Files the builder may edit.** `scripts/e2e-acceptance.mjs`, `scripts/lib/phone.mjs` (`hop` only),
`scripts/e2e-leftovers.mjs` (check 4 only), README "Testing" (one paragraph), the backlog rows. **Forbidden:** product
code, `scripts/lib/{browser,gfx,server,report}.mjs`, every other script, any timeout or threshold.

**Test pins that may be re-pinned.** None.

**Acceptance.**
1. `ACCEPT_PORT=2782 node scripts/e2e-acceptance.mjs` **ten runs**, **17/17 each**; at least five started at load ≥ 3
   (natural load from the other builders) and at least four started between **08:30 and 11:30 UTC** (QA's failing hour;
   if your working day does not reach that hour, run the others and report — the orchestrator decides); every `escape`
   and prompt answer logged with the run.
2. In **W-AG**: `ACCEPT_PORT=2782 LEFTOVERS_PORT=2783 node scripts/e2e-all.mjs --only acceptance,leftovers --jobs 2`
   **five times**, both green each time.
3. `LEFTOVERS_PORT=2783 node scripts/e2e-leftovers.mjs` five single runs, 6/6 (ten leftovers runs in all with item 2).
4. After the hop change, on port 2782, five runs each of `e2e:gardenmap`, `e2e:homedoor`, `e2e:phone`,
   `e2e:seedhouse`: all green; **zero** stray-sheet lines (`gardenmap`'s `openStation` "a sheet the suite did not
   open", `homedoor`'s closer); the count of `hop: final point picks` lines reported per suite.
5. Median time of `e2e:phone` and `e2e:homedoor` ≤ 1.10 × the base medians from the first ruling.
6. Typecheck, `npm test` green.

**Stop rules.** If the walker is inside the Town Hall because the product routes it there (a nav-grid path through the
hall, a tap the client turns into a door walk), stop and report with the shot. If the prompt appears on a desktop
page, report. If item 5 fails, stop and report the medians (do not tune). If any hop suite fails in a new way, stop.

**Report.** Commits, `git diff --stat`, the run table (UTC, load start / median / max, duration, result, escapes,
prompt answers), the base and after medians, the hop log counts, not-run items.

**Regressions QA must watch.** Every phone suite (always-full path), `e2e:acceptance` in every gate, `e2e:leftovers`.

---

### Brief LF — Little fixes players see (S, 1; slot 3, wave 2) — reshaped

**Goal.** (1) A garden sheet never shows another plot's result (GB-5). (2) On a slow phone the "Running in simpler
graphics" notice is readable for its full 20 s of **drawn** world. (3) In portrait the camera's rotate-left button no
longer covers the notice's right end.

**Rulings (LF).**
- **Result** (`client/src/activities/GardenPanel.tsx` only): a module-level `lastSent: { station: string; at: number }
  | null`, set by the panel's own buttons when they call `gardenTake` / `gardenPlant` / `gardenWater` (station: the seed
  box id or the plot id). `Result` shows the store's `result` only if `lastSent?.station` is this sheet's station and
  `result.at ≥ lastSent.at`. A pure exported `resultFor(station, lastSent, result)` holds the rule (unit-tested).
  `client/src/net/garden.ts` is **not** edited (always-full).
- **Notice** (`client/src/ui/Hud.tsx` `GfxNotice` only): the 20 s timer starts when the world is drawing — a pure
  exported `noticeArmed(ready: boolean, frames: number, shownForMs: number): boolean` = `(ready && frames ≥ 10) ||
  shownForMs ≥ 60_000`, polled every 250 ms from `runtime.localPlayer.ready` and `frameReadout().n` (imported from
  `client/src/game/perf.ts`, **read only**). The notice shows as today; only its timer's start moves. A debug query
  `holdGfxNotice` (keeps the notice until "Settings" or its close) registered beside `holdControlsHint`, and a debug
  section `gfxNotice` `{ shownAt, armedAt, closedBy }`. Nothing under `client/src/game/` is edited.
- **Corner** (`client/src/ui/ui.css`, the portrait toast rule only, ~l.1343): the toast stack's right edge ends left of
  the camera buttons' column (their measured left edge − 8 px) in portrait; landscape unchanged.
- No other component reads the new pieces.

**Files the builder may edit.** `client/src/activities/GardenPanel.tsx`, `client/src/ui/Hud.tsx` (`GfxNotice`, the
debug hooks), `client/src/ui/ui.css` (portrait toast rule), new `client/test/gardenResult.test.ts`, new
`client/test/gfxNotice.test.ts`, `scripts/e2e-blank.mjs` (check 10), `scripts/qa-probes-12.mjs` (the `gb` group's
GB-5 only), README (Not verified; "The Seed House garden" one sentence), the backlog rows. **Forbidden:**
`client/src/game/*`, `client/src/net/*`, `client/src/ui/{promptSlot.ts,TodayCard.tsx}`, `client/src/player/*`, server,
shared, every other script.

**Test pins that may be re-pinned (named).** The portrait toast-stack rectangles in `scripts/e2e-overlays.mjs`,
`scripts/e2e-arrival.mjs` and `scripts/qa-phone-12.mjs` (only if moved by the corner rule), each with the measured
reason in a comment; `e2e-blank.mjs` check 10's rotate-left "nit" becomes an assertion (no point of the notice under a
camera button). GB-5 from `note` to PASS/FAIL. Nothing else.

**Hard constraints (each with a test).**
1. `resultFor`: a plot 6 answer never shows on plot 2's sheet, whether it arrived before or after plot 2's sheet
   opened; the seed box's take answer shows only on the seed box sheet; an answer older than the last send is hidden.
2. `noticeArmed`: not armed before the join or before 10 frames; armed at both; armed at 60 s whatever.
3. The notice's text, buttons and once-per-page rule unchanged.

**Acceptance.**
1. Typecheck, `npm test` green.
2. `BLANK_PORT=2786 npm run e2e:blank` **five runs**, 11/11 each, at least three started at load 5-8; check 10 prints
   the Settings tap's time **from `armedAt`** and the notice's on-screen time from `armedAt` in one load without the
   hold (≥ 19.5 s).
3. `GARDENMAP_PORT=2786 npm run e2e:gardenmap`, `OVERLAYS_PORT=2786 npm run e2e:overlays`, `ARRIVAL_PORT=2786 npm run
   e2e:arrival` twice each, green.
4. `QA_PROBE_PORT=2786 node scripts/qa-probes-12.mjs --only gb`: GB-5 PASS.
5. `elementFromPoint` sweep of the notice at **390×844, 412×915 and 844×390**: no point under a camera button, the
   joystick, action or jump button. Screenshots `docs/screenshots/lf/notice-{390x844,412x915,844x390}.jpg`.

**Stop rules.** If the notice cannot be armed without reading a `game/*` internal other than `frameReadout`, stop
and ask. If the corner rule needs a pin not named above, stop.

**Old client / rollback.** Client-only; nothing stored or sent.

**Report.** Commits, `git diff --stat`, the run table, the margins, screenshot paths, re-pinned rects with reasons.

**Regressions QA must watch.** `e2e:blank`, `e2e:gardenmap`, `e2e:overlays`, `e2e:arrival`, `qa-phone-13`.

---

### Brief AW — The almanac, honest and weekly (S, 1.5; slot 4, wave 1)

**Goal.** The almanac's snowman number becomes **the most snowmen standing at once that day**, which only real
snowmen can raise and the world caps at 60; once a week the Gazette prints one counts-only line about the last week's
snow and rain; an admin compile with a junk period answers 400; the Almanac tab's first day is in view on a landscape
phone.

**Rulings (AW; R2, R3).**
- **Peak** (`server/src/weather/almanac.ts`): `AlmanacService.noteChange(change: { added; removed })`. The almanac keeps
  its own `standing` count: set at boot from an injected `standingSnowmen(): number` (services.ts passes a count of
  `snowman` pieces in `building.index`), then `+` added and `−` removed snowmen in each change (never below 0).
  `rollDay()` — run at boot, at the start of every `noteChange`, in `response()` and on an unref'd 5-minute timer
  (`stop()` for tests) — makes sure today's entry exists, seeded with `standing` **before** the change. After applying
  a change, today's entry = `max(entry, standing)`. `tallyVersion` bumps only when an entry rises. Stored values are
  clamped to `CONFIG.weather.snowmenPerWorld` on read (old placement counts from a cycle 12 boot). The key keeps its
  name `almanac:snowmen` with the new meaning (R2).
- **Weekly line** (cycle 12 section 9 spec, extended): `server/src/gazette/index.ts` gains `setAlmanac(a: {
  response(): Promise<AlmanacResponse> } | null)`; `services.ts` calls it after both exist (no reorder). In
  `compileIssue`, an issue that is being created anyway (≥ `minEventsForIssue` events), compiled after Monday 00:00 UTC
  of an ISO week later than the week stored in `almanac:weekLine`, gains **one** article `templateId: 'weather_week'`,
  section `by_the_numbers`, `eventIds: []`, last in the issue, built by a pure `weekSummary(days)` from the almanac's
  days of the last **finished** ISO week: snow hours, rain hours, the day with the most of each, and the week's highest
  "most at once" snowmen. Forced and off hours are excluded (they are not in `snowHours` / `rainHours`). **No line**
  when any of the seven days is before `since` or missing, or when every day of the week was entirely off. Words for
  zero / one / many in `server/src/gazette/templates.ts` (e.g. "It snowed for 14 hours this week, most on Thursday,
  and rained for 3; at most five snowmen stood at once."). After the issue is stored, `almanac:weekLine` = that ISO week
  (`'2027-W03'`). No issue is ever created for the line alone; the `eventIds` invariant in `server/test/gazette.test.ts`
  allows `[]` only for `weather_week`.
- **Compile 400** (`server/src/http/admin.ts`, the compile handler only): when `periodStart` is present it must be a
  finite number with `0 < start`; `periodEnd` (default now) must be finite with `start < end ≤ now + 86_400_000`;
  otherwise `ApiFailure('bad_request')` → 400 and nothing compiled, the cursor untouched. No period → `compileDue` as
  today.
- **Client** (`AlmanacView.tsx`, `almanac.css`): legend "Snowmen (most at once)" (D3), colophon "snowmen are counted
  at their most at once each day", aria text; at 844×390 the intro shortens so the first day cell starts above the
  sheet's fold. DOM only.

**Files the builder may edit.** `server/src/weather/almanac.ts`, `server/src/services.ts` (the almanac's
`standingSnowmen` and `gazette.setAlmanac` lines only), `server/src/gazette/{index,templates}.ts`,
`server/src/http/admin.ts` (compile handler only), `shared/src/protocol.ts` (the doc comment of `AlmanacDay.snowmen`
only), `client/src/ui/panels/{AlmanacView.tsx,almanac.css}`, `server/test/{almanac,gazette}.test.ts` (new cases; the
invariant's one exception), `client/test/almanacView.test.ts` (new cases), `scripts/e2e-almanac.mjs` (check 3, check
4's landscape read), `scripts/qa-probes-12.mjs` (the `ab` group's AB-2 and AB-5 only), README ("Weather and seasons",
"Moderation and admin", Not verified), the backlog rows. **Forbidden:** `server/src/building/*`,
`server/src/weather/{index,overrideLog}.ts`, `server/src/persistence/*`, every other `shared/` change, `client/src/net/*`.

**Test pins that may be re-pinned (named).** `qa-probes-12.mjs` AB-2 (expects 400) and AB-5 (expects +0 after the
first placement), from `note` to PASS/FAIL. `e2e-almanac.mjs` check 3's expected count (still 1 after place / remove /
place).

**Hard constraints (each with a test).**
1. Five place / remove of one snowman → the day's count 1; three profiles with three snowmen each → 9; a melt never
   lowers a stored entry; a day that starts with 4 standing → 4 with no change that day (seeded by `rollDay`); stored
   80 → read 60.
2. A place / remove flood does not bump `tallyVersion` past the first rise.
3. The weekly line: exactly once per ISO week, only in an issue that exists anyway, none for a partial or all-off week;
   zero / one / many words; forced hours never counted; no id or name in the article.
4. Compile: `periodStart` 1e20, −1, `NaN`, `"x"`, end < start, end > now + 1 day → 400 each, server healthy, cursor
   unchanged; no period → `compileDue`.

**Acceptance.**
1. Typecheck, `npm test` green.
2. `ALMANAC_PORT=2781 npm run e2e:almanac` **twice in a row**, five checks green; check 3 places, removes and places a
   snowman by the real UI: today's count 1 on both pages.
3. `QA_PROBE_PORT=2781 node scripts/qa-probes-12.mjs --only ab`: AB-2 PASS (400), AB-5 PASS.
4. `MEMORY_PORT=2781 npm run e2e:memory` and `WEATHER_PORT=2781 npm run e2e:weather` once each, green.
5. Screenshot `docs/screenshots/almanac/landscape-844x390.jpg` (first day cell in view without scrolling) and an issue
   with the weekly line (desktop and Pixel 7).

**Stop rules.** If the standing count at boot cannot be read without editing `server/src/building/*`, stop. If a test
needs `minEventsForIssue` changed, stop.

**Old client / rollback.** A cycle 12 client reads `snowmen` as a number (type unchanged; its colophon wording is
stale until reload) and hides the source line of an article with `eventIds: []` (GazettePanel l.47). A cycle 12
server ignores `almanac:weekLine`, adds placements onto the stored day entries again (cycle 12's own rule; no
error), and renders stored `weather_week` articles as plain articles.

**Report.** Commits, `git diff --stat`, run table, the four keys' sizes after the suite, an example weekly line.

**Regressions QA must watch.** Every suite (`services.ts`: always-full); `e2e:almanac`, `e2e:memory`, `e2e:snow`,
`qa-probes-13 --only aw`.

---

### Brief TG — The garden in the Today card (S, 0.75; slot 5, wave 2) — shrunk

**Goal.** "On the island today" tells a newcomer there is a garden — "At the Seed House: 2 plants need water today · 1
in flower", or with nothing planted "Free seed packets at the Seed House today" — in true counts. And every client
from cycle 13 on survives a gathering place it does not know, so a later cycle can add the Seed House as a place
without a protocol bump.

**Rulings (TG; R6).**
- `server/src/garden/index.ts`: one read-only method `facts(): { growing: number; thirsty: number; inFlower: number }`
  over the plots in service (`growing` = planted, `thirsty` = planted and not watered by anyone this garden day,
  `inFlower` = stage `flower`). Plots only (HB does not extend it). No other change in the file.
- `server/src/memory/today.ts`: an optional source `garden?(): {…} | null`, inside the 60 s aggregate cache;
  `server/src/http/api.ts` `todayFor`: one line, `garden: () => (s.garden.enabled ? s.garden.facts() : null)`.
- `shared/src/today.ts`: `TodayResponse.garden: { growing; thirsty; inFlower } | null`, appended to `TODAY_KEYS`.
- `client/src/ui/TodayCard.tsx` `todayLines`: a line `key: 'garden'` after the gathering line; the card never exceeds
  four lines — when five would show, the last (fountain, then gazette) drops. Words for 0 / 1 / many; `null` → no line.
- **Tolerance** (`client/src/net/gatherings.ts` `placeLabel` only): an unknown place → `'somewhere on the island'`;
  `liveMarkers` already skips unknown places. No new place, no `shared/src/gatherings.ts` change, no
  `server/src/gatherings/*` change (deferred, section 9).

**Files the builder may edit.** `server/src/garden/index.ts` (`facts()` only), `server/src/memory/today.ts`,
`server/src/http/api.ts` (`todayFor` only), `shared/src/today.ts`, `client/src/ui/TodayCard.tsx`,
`client/src/net/gatherings.ts` (`placeLabel` only), `server/test/today.test.ts` (the key pin follows `TODAY_KEYS`),
`server/test/garden.test.ts` (new `facts` cases), `client/test/arrival.test.ts` (new `todayLines` cases), a new case in
`client/test/` for `placeLabel` with an unknown place, README ("Arriving"), the backlog rows. **Forbidden:**
`client/src/ui/{Hud.tsx,promptSlot.ts}`, `shared/src/gatherings.ts`, `server/src/gatherings/*`, every script.

**Test pins that may be re-pinned.** None (the card's maximum height is unchanged).

**Hard constraints (each with a test).** Exact `TODAY_KEYS`; no id, name or plot id in `/api/today`; `GARDEN_ENABLED=0`
→ `garden: null` and no line; at most four lines for every combination; `placeLabel({ place: 'seed_house' as never })`
returns the fallback and `cap(placeLabel(…))` does not throw.

**Acceptance.**
1. Typecheck, `npm test` green.
2. `ARRIVAL_PORT=2787 npm run e2e:arrival` and `OVERLAYS_PORT=2787 npm run e2e:overlays` twice each, green (layout
   pins unchanged); `GATHERINGS_PORT=2787 npm run e2e:gatherings` and `SEEDHOUSE_PORT=2787 npm run e2e:seedhouse` once.
3. Screenshot `docs/screenshots/arrival/today-garden-390x844.jpg` with a planted plot.

**Old client / rollback.** A cycle 12 client ignores the `garden` key (`todayLines` reads named keys only). Nothing is
stored; a rollback has nothing to read.

**Report.** Commits, `git diff --stat`, run table, the line's words.

**Regressions QA must watch.** Every suite (`http/api.ts`: MORE_FULL); `e2e:arrival`, `e2e:overlays`.

---

### Brief NJ — Nature that does not wait for the join (M, 2.5; slot 6, wave 2)

**Goal.** Nature's layout and culling are the same whichever arrives first, the join snapshot or Nature's build; a
mesh whose every plant is cleared is not drawn; the dev client the perf runs use draws exactly what production draws
(season look included); the perf tools can see a nature difference; the references are re-recorded once, truthfully.

**Rulings (NJ; R1).**
- `client/src/world/Nature.tsx`:
  - Factor the build into a pure exported `buildNature(shadows, density)` that returns the meshes, every nature-id
    slot, drift slot, ground-cover slot, season template and flower mesh **without registering anything**.
  - `makeInstanced`: compute each mesh's bounding sphere from the **true** matrices (no hidden set applied yet).
  - Ground cover (both passes, l.467 and l.508): `collidesAt({x, z}, 0.25, STATIC)` with `const STATIC =
    createCollisionWorld()` created once at module level (static colliders, no dynamic layer, nothing disabled).
    `interiorAt`, `deckAt` and every other filter unchanged. The layout is then one fixed layout on every page (today's
    "built before the join" layout).
  - Every reset and registration (`resetNatureSlots`, `registerNatureSlot`, `resetDriftSlots`, `registerDriftSlot`, the
    new ground-cover slots, `resetSeasonTemplates`, `registerSeasonTemplate`, `registerFlowerMesh`) moves into one
    `useLayoutEffect` keyed on the built value: reset, then register, idempotent, so `StrictMode`'s
    mount/unmount/mount and production register the drawn meshes. The season look's frame counter (`frames.current <
    2`) still keeps it out of the first frame.
- `client/src/world/natureMask.ts`: after `apply`, a mesh **that holds nature-id slots** whose every instance is a
  hidden id gets `visible = false`, and `true` again when one comes back. It never writes `visible` on any other mesh
  (flower and tuft meshes belong to seasonLook, l.648-649). Debug section: meshes, wholly hidden, hidden ids.
- `client/src/world/MeadowDecor.tsx`: the drift cover sweep (`covered`, `syncDrifts`) also covers the ground-cover
  slots (tufts, flowers, ferns of both passes): an instance under a ground-level piece's footprint (+0.12 m) is
  zero-scaled, shown again when the piece goes; same `pieces.version` gate. Measured: a debug field with the last
  sweep's ms; **≤ 4 ms** at tier phone in the 2,000-piece perf world.
- `scripts/perf-baseline.mjs`: `natureState` returns `{ signature, meshes, wholeHiddenDrawn, zeroInstances }` —
  `signature` a hash of every nature mesh's name, instance count and the sum of its instance positions (before any
  hide), `wholeHiddenDrawn` the visible meshes whose every instance is zero-scaled (must be 0). `--write-tiers` writes
  only when the last three runs of one clean commit have the same signature, `wholeHiddenDrawn` 0 and are identical
  on the static share (the "all A" gate, l.937-938, is replaced); `--compare-tiers` fails on a different signature. The
  default compare stores the signature in `baseline.json` and **fails** when a run's signature differs.
- **Re-record (R1), in W-NJ, on NJ's final committed tree** (`npm run build` not needed: the perf harness uses the dev
  client): `--tier phone|safe --phase deep_winter|summer --write-tiers` until each of the four entries is written from
  three identical runs; `docs/perf/baseline.json` from three default runs (`PERF_OUT_DIR` unset only for these) that
  agree on programs, the build share and the signature in all four views, the last written with `--write`. The
  per-mesh diff old → new for every view and tier goes to `docs/perf/nj-mesh-diff.txt`.
- **Limits:** in every view, tier and phase, **programs ≤ the old reference** (48 / 52 / 45 phone, 38 / 41 / 34 safe)
  and **calls ≤ the old reference** (548 / 686 / 472, 322 / 400 / 218; `baseline.json` 547 / 687 / 150 / 212). A rise
  anywhere: stop and report the mesh diff. Expected: deep-winter calls below summer (flowers now hidden in the dev
  client), default phone well below 548.
- Docs: README "Rendering cost" (the new numbers, the reason, the StrictMode finding), and README's quotes of "548 /
  322" as the rule. Earlier decisions files are history and are not edited.

**Files the builder may edit.** `client/src/world/{Nature.tsx,natureMask.ts,MeadowDecor.tsx}`,
`scripts/perf-baseline.mjs`, `docs/perf/{baseline.json,baseline-tiers.json}` (re-record only), new
`docs/perf/nj-mesh-diff.txt`, new `client/test/natureBuild.test.ts`, `client/test/natureMask.test.ts` (new or extended),
new `docs/screenshots/nj/`, README ("Rendering cost", Not verified), the backlog rows. **Forbidden:**
`shared/src/collision.ts` and all of rule 9 (notably `client/src/world/{seasonLook,World,geom,materials}.ts(x)`,
`client/src/build/*`), shaders, materials, every e2e script.

**Test pins that may be re-pinned (named).** Only a ground-colour **sample point's position** in `e2e-seasons.mjs`,
`e2e-seasonlook.mjs` or `e2e-townseasons.mjs` that now lands on moved grass, moved to the nearest point with the same
surface (measured reason in a comment). No colour threshold changes; needing one is a stop.

**Hard constraints (each with a test).**
1. `buildNature` gives identical spheres and identical ground-cover matrices with any hidden set and any piece list
   (built with none, with the 2,000-piece list, with half the plants cleared).
2. Join before / after build (natureMask hidden set applied before vs after registration): identical drawn state.
3. A mesh with every id hidden: `visible === false`; one id back: `true`; a flower mesh's `visible` never written by
   natureMask.
4. Registration idempotent: register twice → same slot counts.

**Acceptance.**
1. Typecheck, `npm test` green.
2. Outside the window, port 2784: `e2e:build`, `e2e:build2` (clearing and restoring a plant hides and shows it),
   `e2e:meadow`, `e2e:seasons`, `e2e:seasonlook`, `e2e:townseasons` twice each, green.
3. In **W-NJ** (logged, resumable; `PERF_SERVER_PORT=2784 PERF_VITE_PORT=2785`): the re-record above; then
   `--tier phone --phase deep_winter --compare-tiers` **ten times**, five of them with four CPU burners: every run the
   same signature, `wholeHiddenDrawn` 0, PASS; `--tier safe --phase summer --compare-tiers` twice; `--tier phone
   --weather rain:1` once (programs = the new default + 1, as today); `npm run perf:baseline` (default) once more: PASS.
4. Screenshots `docs/screenshots/nj/{town-square,meadow,built-street}-{before,after}-{desktop,pixel7}.jpg` at noon (the
   "before" from `098b5b8`), for the combined QA's review.

**Stop rules.** Programs rise anywhere; calls rise anywhere; the signature differs between runs of one commit; a sweep
over 4 ms; a colour threshold would have to change; W-NJ ends before the re-record is complete (report what was
written; the history files in `e2e-results/` keep the runs for the next window).

**Old client / rollback.** Client-only rendering; nothing stored or sent.

**Report.** Commits, `git diff --stat`, the old → new table (programs, calls per view / tier / phase), the mesh diff
path, sweep ms, run table, screenshot paths.

**Regressions QA must watch.** Every perf view at both tiers in all six phases; `e2e:build`, `e2e:build2`,
`e2e:meadow`, `e2e:seasons`, `e2e:seasonlook`, `e2e:townseasons`.

---

### Brief HB — Home beds: plant your packet in your own flower bed; neighbours water it (M, 3.5; slot 7, wave 1)

**Goal.** A player who built a flower bed (or whose home a helper built it in) can plant the day's packet in it; it
grows by the garden's own rules, and flowers only when at least two different people water it — so a neighbour has to
come round. A small chip in the toast stack offers "Plant your crocus here" at your own empty bed while you hold a
packet, and "Water this bed" at any planted bed you have not watered today.

**Rulings (HB; R5).**
- **Server** (`server/src/garden/index.ts`, new `server/src/garden/beds.ts` for pure helpers):
  - `export const HOME_BEDS = true` (owner switch, D2) and `export const HOME_BEDS_MAX = 60`.
  - `createGarden` takes `building: { index; onChange }` (a `Pick` of the building service); `services.ts` passes it.
  - `handle`: a `plotId` `bed:<pieceId>` (pieceId `[A-Za-z0-9_-]{1,64}`) is accepted when `HOME_BEDS`; any other
    non-plot id stays `bad_request`. The bucket is taken first, as today.
  - **Plant:** the piece exists in `building.index`, `kind === 'flower_bed'`, `level === 0` (else `not_found`); the
    planter is the piece's `ownerId` or `hostId` (else `not_yours`); holding a packet (`no_packet`); **one live plant
    per profile across plots and beds** (`already_planted`); the bed empty (`plot_taken`); fewer than 60 planted beds
    (`beds_full`). Reach: the server position within `CONFIG.interaction.radius + serverSlack` of the bed's
    `footprintOf` rectangle, level 0, `sameSpace`.
  - **Water:** anyone within the same reach; once per profile per plant per garden day; the profile-age rule for
    qualifying waterers as for plots.
  - Records `world_kv` `garden:bed:<pieceId>` (the same `PlotRecord`, grown by the same `growPlot`, on the same timer
    and day turn); index `garden:beds` (pieceIds, ≤ 60). A `building.onChange` `removed` flower bed drops its record
    and index entry and pushes. **At load**, records whose piece is missing or not a flower bed are dropped (logged
    once). A profile found with two live plants (a rollback and roll-forward) keeps both; it may plant again only when
    none is live.
  - First bloom: the existing once-per-kind-per-season `garden_bloom` event, `objectId: 'bed'`, `locationId:
    locationAt(piece)?.id` or omitted; no actors.
  - **Payload:** `beds` lists planted beds only, with `mine` / `wateredByMe` only in the viewer's own copy, and is
    **omitted** when no bed is planted.
- **Client:**
  - `client/src/net/garden.ts`: `applyGarden` keeps `beds` (default `[]`); `GARDEN_ERROR_TEXT` gains the two texts.
    Nothing else.
  - `client/src/world/Garden.tsx`: capacity `(6 + HOME_BEDS_MAX) * PLANTS_PER_PLOT`; a planted bed's plant drawn on
    its soil at GT's stage scale and peg; **the same four meshes, the same material**; nothing before the first
    `S2C.garden`.
  - New `client/src/activities/homeBeds.ts` (pure: which nearby bed the chip offers and what) and new
    `client/src/activities/BedChip.tsx` (toast-styled, one chip for the nearest actionable bed within reach of
    `runtime.localPlayer` at level 0, polled 4 × a second from `pieces.index.query`; a tap sends `gardenPlant` /
    `gardenWater` with `bed:<id>` and shows the answer's `resultText`). `client/src/ui/Hud.tsx`: mount `<BedChip />` in
    the toast stack (one line). Phones: the chip respects LF's portrait corner and the landscape `useToastSide`.
  - `client/src/activities/GardenPanel.tsx`: the seed box sheet gains "Beds around the island: N planted" (from the
    viewer's own `beds` length; nothing per bed).
- **Not:** a tap route on the bed (`server/src/interactions/*`, `server/src/activities/*` untouched), a new catalog
  kind, upper-storey beds, giving packets, a whole-island bed map.

**Files the builder may edit.** `server/src/garden/index.ts`, new `server/src/garden/beds.ts`, `server/src/services.ts`
(pass `building` to `createGarden` only), `shared/src/protocol.ts` (section 4.2 only), `client/src/net/garden.ts` (as
above), `client/src/world/Garden.tsx`, new `client/src/activities/{BedChip.tsx,homeBeds.ts}`,
`client/src/activities/GardenPanel.tsx` (the seed box line), `client/src/activities/garden.css`, `client/src/ui/Hud.tsx`
(one mount line), `client/src/ui/ui.css` (a chip rule only if the toast style does not fit), new
`server/test/gardenBeds.test.ts`, new `client/test/homeBeds.test.ts`, new `scripts/e2e-homebeds.mjs` (C13-0 lists it),
new `docs/screenshots/homebeds/`, README ("The Seed House garden"; Not verified), the backlog rows. **Forbidden:** rule
9, `shared/src/config.ts`, `client/src/build/*` (import `pieces` only), every other script.

**Test pins that may be re-pinned.** None.

**Hard constraints (each with a test).**
1. Plant only by owner or host; a forged plant at another's bed → `not_yours`; one live plant across plots and beds.
2. Growth and flowering exactly as plots (the same `growPlot` table; two qualifying waterers to flower).
3. Reach checked on the server against the footprint; level 1 or another space → `too_far`.
4. Bed removed → record and index entry gone, pushed; load drops orphans.
5. The 61st planted bed → `beds_full`; a flood of unknown `bed:` ids → `not_found` then `rate_limited` with
   `noteRateLimited`.
6. Privacy: no planter or waterer id, no per-bed waterer count or watering time in any frame; `mine` / `wateredByMe`
   only in the viewer's copy; a deep scan of every frame in the test for every profile id.
7. No bed planted → the payload equals today's (no `beds` key); 60 planted beds → the payload JSON ≤ 6 KB.

**Acceptance.**
1. Typecheck, `npm test` green.
2. `HOMEBEDS_PORT=2780 npm run e2e:homebeds` **twice in a row**, five checks, desktop A + Pixel 7 B (env as gardenmap:
   `GARDEN_DAY_MS` at the test minimum, `GARDEN_MIN_PROFILE_AGE_MINUTES=0`): (1) A builds a flower bed by the real UI,
   takes a packet, the chip plants it; B sees the seed in the bed within 5 s; (2) B walks to it, waters with the chip;
   B's chip then shows nothing for that bed; A sees the same stage and no name; (3) at A's empty second bed B's chip
   offers nothing; B's forged plant → `not_yours`; (4) A removes the bed: the plant is gone on both pages and A may
   plant again (in a plot); (5) 390×844 and 844×390: the chip uncovered and clear of every control and the toasts
   (`elementFromPoint`), with one bed planted the default view's programs equal and calls ≤ +4 against none planted;
   zero console errors.
3. `GARDENMAP_PORT=2780 npm run e2e:gardenmap`, `SEEDHOUSE_PORT=2780 npm run e2e:seedhouse`, `GARDENLOOK_PORT=2780 npm
   run e2e:gardenlook` once each, green.
4. In **W-HB** (after NJ's merge, merged into the branch): `PERF_SERVER_PORT=2780 PERF_VITE_PORT=2788 node
   scripts/perf-baseline.mjs --tier phone --phase deep_winter --compare-tiers` and the same `--tier safe`: PASS
   against NJ's references (the perf world plants nothing).
5. Screenshots `docs/screenshots/homebeds/` at noon, desktop and Pixel 7: a planted bed (seed, bud, flower) with the
   bed's own seasonal look around it, the chip in portrait and landscape.

**Stop rules.** If plant or water cannot be served without `server/src/rooms/*`, `interactions/*` or `activities/*`;
if any tier gains a program; if the payload budget fails; if the chip cannot clear the controls at 844×390 without
moving another element — stop and report.

**Old client / rollback.** A cycle 12 client ignores `beds` (`applyGarden` l.43-51) and never sends a `bed:` id; the
plots are unchanged for it. A cycle 12 server ignores `garden:bed:*` / `garden:beds`, so bed planters may plant again
in a plot while rolled back; rolled forward, both plants live (ruling above) and orphaned bed records are dropped at
load. Stated in the deploy notes by QA.

**Report.** Commits, `git diff --stat`, run table, payload sizes (0 / 1 / 60 beds), calls with 0 / 1 planted bed,
screenshot paths.

**Regressions QA must watch.** Every suite (always-full); `e2e:homebeds`, `e2e:seedhouse`, `e2e:gardenmap`,
`e2e:gardenlook`, `e2e:springgarden` (the bed's own look), calendar runs, the old-client and rollback checks.

---

## 6. Shared files

| File | Briefs (merge order) | Owner and rule |
|---|---|---|
| `scripts/e2e-all.mjs`, `scripts/lib/suiteMap.mjs`, `package.json` | C13-0 only | No builder edits them; a later need: stop and ask. |
| `scripts/lib/phone.mjs` | AG | Always-full; `hop` only. |
| `scripts/qa-probes-12.mjs` | LF (`gb` GB-5), AW (`ab` AB-2, AB-5) | Each only its own group; on conflict keep both. |
| `server/src/services.ts` | AW, then HB | Always-full; AW: the almanac lines; HB: `building` into `createGarden`. HB rebases. |
| `shared/src/protocol.ts` | AW (one doc comment), then HB (4.2) | Append-only. |
| `server/src/garden/index.ts` | TG (`facts()`), then HB | TG first. |
| `client/src/activities/GardenPanel.tsx`, `client/src/ui/{Hud.tsx,ui.css}` | LF, then HB | LF first; HB adds one mount line and one sheet line. |
| `server/src/weather/almanac.ts`, `server/src/gazette/*`, `server/src/http/admin.ts`, `client/src/ui/panels/{AlmanacView.tsx,almanac.css}`, `scripts/e2e-almanac.mjs` | AW | — |
| `server/src/{memory/today.ts,http/api.ts}`, `shared/src/today.ts`, `client/src/ui/TodayCard.tsx`, `client/src/net/gatherings.ts` | TG | `api.ts` MORE_FULL, `net/**` always-full. |
| `client/src/world/{Nature,MeadowDecor}.tsx`, `natureMask.ts`, `scripts/perf-baseline.mjs`, `docs/perf/*` | NJ | W-NJ. |
| `client/src/world/Garden.tsx`, `client/src/net/garden.ts`, new `client/src/activities/{BedChip.tsx,homeBeds.ts}`, new `server/src/garden/beds.ts`, new `scripts/e2e-homebeds.mjs` | HB | — |
| `scripts/e2e-{acceptance,leftovers}.mjs` | AG | — |
| `scripts/e2e-blank.mjs` | LF | — |
| the seven slow test files | VT | — |
| `README.md`, `docs/ideas/backlog.md`, `docs/ARCHITECTURE.md` | all | Own sections / rows only; on conflict keep both sides. |

**Never touched by the slate:** rule 9's list, plus `shared/src/{gatherings,activities,weather,memory}.ts`,
`server/src/gatherings/*`, `client/src/activities/Outdoor.tsx`, `client/src/ui/promptSlot.ts`, `docs/DEPLOY.md` (QA only).

---

## 7. QA plan for the combined tree (combined-QA brief)

**Who and when.** One QA worker after HB merges, **nothing else on the machine**. Branch `cycle13-qa` in
`/home/user/elsewhere-wt/cycle13-qa` from the merged tip; test-side fixes and docs only (a product defect is reported,
not fixed, unless the orchestrator rules). Never push. Ports: new `scripts/qa-probes-13.mjs` on `QA_PROBE_PORT` **2788**
(+2789), new `scripts/qa-phone-13.mjs` on `QA_PHONE_PORT` **2786**, perf on **2784 / 2785**; suites on their defaults.
Rules 17 and 18 apply (logged, resumable, segmented `--only` calls if the container restarts). Bases: `<C12>` = `f8b46ec`
(the cycle 12 deploy candidate); `<C11>` = the tip of `cycle11-recheck` (the cycle 11 candidate).

1. **Gate per merge** (orchestrator, during the cycle): typecheck, `npm test`, the brief's acceptance, then
   `node scripts/e2e-all.mjs --affected <integration tip before the merge>` (`--jobs 1`; batched for AW + TG, R11),
   and `perf:baseline` default with `PERF_OUT_DIR` outside the repo (from NJ's merge on, against the new reference).
2. **Full passes:**
   - **Run A (the deploy gate, required): `npm run build && node scripts/e2e-all.mjs --jobs 1 --with-player
     --with-ui`** (56 suites with `homebeds`), harness defaults; time and load recorded. Every red suite re-run alone
     once: red alone = a defect or flake to report (the candidate is not ready); green alone = a flake with its repro.
   - **Run B (paired, deep winter):** `E2E_WEATHER=on SEASON_PHASE_FORCE=deep_winter WEATHER_FORCE=snow:0.8
     WEATHER_FORCE_COVER=0.6 node scripts/e2e-all.mjs --jobs 2 --with-player --with-ui`; wall time and load; every red
     suite re-run alone at `--jobs 1`. R9 decides what it may change.
   - `server-integration`, `smoke-two-clients`, the load test (40 bots `--spread-addresses`, a restart mid-run:
     `rejoined 40/40`, 0 corrections).
   - **Calendar** (the constant-offset clock preload): `homebeds`, `seedhouse`, `gardenmap`, `gardenlook`,
     `springgarden`, `townseasons`, `almanac`, `arrival` at **2027-02-15, 2027-03-01 and 2027-04-01 10:00 UTC**
     (snowdrop / crocus, daffodil / crocus, tulip / daffodil packets; the almanac's fortnight and a weekly line on the
     moved clock).
3. **Perf** (after NJ's re-record): `perf:baseline` default (the new `baseline.json`, its signature check);
   `--tier phone|safe` in all six phases and `--weather rain:1`: programs **equal** to NJ's references (≤ 48 / 38
   default), calls equal; `--compare-tiers` both tiers at deep winter and summer; five runs with four burners at tier
   phone: one signature, `wholeHiddenDrawn` 0; one run with `?winterBeds=frost` (equal to the default look).
4. **Probes** (`scripts/qa-probes-13.mjs`, each recorded; abuse on every new server surface):
   - **AW:** the AB-5 repeat (five place / remove, then three profiles × three snowmen, then a melt) → 1, 9, still 9;
     compile with 1e20, −1, `NaN`, `"x"`, end < start, end = now + 2 days → 400 each, scheduler's next compile still
     happens; the weekly line: exactly one per ISO week over a forced four-week clock run, none for an all-off week, no
     name; a cycle-12-style stored `almanac:snowmen` of 500 → shown 60.
   - **HB:** a protocol client floods `garden_plant` with 200 random `bed:` ids → `not_found` then `rate_limited`, one
     auto-mute; forged `bed:` ids with 65 characters, `bed:`, `bed:../x`, numbers, arrays → `bad_request`; another
     player's bed → `not_yours`; a level-1 or other-space player → `too_far`; 61 beds → `beds_full`; a sybil water by a
     fresh guest → counted as water, not as a waterer; a build-banned player → `banned`; a frame deep scan for every
     profile id and name; payload sizes at 0 / 1 / 60 beds.
   - **TG:** `/api/today` keys exact; no id / name / plot id; `GARDEN_ENABLED=0` → `null`; 429 past `rest`; a cycle 13
     page given a gathering list with `place: 'seed_house'` (routed frame) → What's on opens, reads "somewhere on the
     island", no page error.
   - **LF:** GB-5 both orders (answer before / after the second sheet opens).
5. **Phones** (`scripts/qa-phone-13.mjs`, 390×844 and 844×390, Pixel 7): HB's chip (plant, water) against every
   control and the toasts; LF's notice in portrait (412×915 too) against the camera buttons; TG's Today card at its
   maximum (four lines) with the garden line; AW's Almanac tab first cell in view at 844×390; NJ's meadow and square at
   tier phone and safe (one WebGL context, no context loss).
6. **Open findings to re-check:** acceptance 6 (its share across all runs A and B and every gate since AG), leftovers
   4, the stray player cards (zero `openStation` / `homedoor` closer lines in runs A and B), `blank` 10's margin.
7. **Screenshots review:** `docs/screenshots/{nj,homebeds,lf,almanac}/` and the arrival Today shot at noon, against
   cycle 12's — the grass layout (NJ before/after), a planted bed among the bed's own blooms.
8. **Deploy notes:** `docs/DEPLOY.md` "Before you start" names the cycle 13 QA commit as the next verified commit,
   **after** the cycle 10 tree (`9b85599`), the cycle 11 candidate and the cycle 12 candidate, each deployed separately
   (D1), and says cycle 13 may replace the cycle 12 deploy if the owner prefers (item 9 (e) checks it); the HB rollback
   note (bed planters may plant again in a plot while rolled back).
9. **Old-client and rollback (required):** build `<C12>` and `<C11>` in their own worktrees (`npm ci && npm run
   build`). (a) The `<C12>` client (`CLIENT_DIST`) against the cycle 13 server, with a planted bed, a weekly-line issue
   and the Today garden line present: guest join (no `protocol_mismatch`), the plots drawn and tended, the Gazette's
   four tabs, What's on, zero console errors. (b) A `<C12>` page open on the `<C12>` server while it is stopped and the
   cycle 13 server started on the same port and data dir: it rejoins **without** the Reload card, no TypeError.
   (c) Rollback: the `<C12>` server boots the cycle-13-written data dir (planted beds, `almanac:weekLine`, peak entries,
   a `weather_week` issue): same pieces and plots, no error line, the Gazette lists the issue; then cycle 13 again on
   that dir: orphan bed records dropped, a profile with two live plants keeps both. (d) `git diff <C12> --
   shared/src/config.ts` is empty (`protocolVersion` 2). (e) Folding check: (a) and (b) once with the `<C11>` client
   and server, so the owner may deploy cycle 13 directly after cycle 11.
10. **Fixed things:** `git diff <C12> -- shared/test/fixtures server/test/fixtures shared/src/world shared/src/building
    shared/src/collision.ts server/src/rooms server/src/persistence server/src/moderation server/src/interactions
    server/src/activities server/src/building client/src/player client/src/build fly.toml Dockerfile` empty;
    `PIECE_KINDS.slice(0, 64)` unchanged; `COLLIDERS` 431 entries, hash `9b4e873505e72d8f`; `docs/perf/*.json` changed
    only by NJ's commits; `grep -rniE "<the model-name pattern the orchestrator gives>"` over the cycle's diff finds
    nothing.

**Cannot be verified here:** real phones (the bed chip, the notice, the grass), WebKit / iPhone, the live world's
Workshop state (SP), hosted Postgres, a real week of Gazette issues with the weekly line.

---

## 8. Rulings

| # | Question / topic | Ruling | Reason |
|---|---|---|---|
| R1 | Q1 NJ's references | **Yes.** NJ re-records `docs/perf/baseline-tiers.json` (all four entries) and `docs/perf/baseline.json` in W-NJ, each from three identical runs of its final commit, with the per-mesh diff committed (`docs/perf/nj-mesh-diff.txt`). Programs may not rise anywhere; calls may not rise anywhere. From NJ's merge the measured figures replace 48 / 548, 38 / 322 (and the garden and rain figures) as rule 8's numbers in README and future briefs; combined QA confirms them. | The current references are of an unknown one of two states, and of a dev client that never drew the seasons; the compare cannot see the difference. |
| R2 | Q2 AW's count | **Yes:** `almanac:snowmen` holds each UTC day's most snowmen standing at once (seeded with those standing at the day's start), clamped to `snowmenPerWorld` on read, key unchanged; label "Snowmen (most at once)" (D3). | Bounded by the world cap and by what anyone can walk over and see; a placement count is farmable by one player. |
| R3 | Q3 a fifth almanac key | **Allowed:** `almanac:weekLine` (one ISO week string). With R2 the almanac has five `world_kv` keys. | Bounded, no schema change, read only by the Gazette. |
| R4 | Q4 AG and `scripts/lib/phone.mjs` | **Allowed**, `hop` only, under the 10 % median budget; AG merges second so its full gate comes early. No other brief edits `scripts/lib/*`. | One fix for a class of stray taps every phone suite shares. |
| R5 | Q5 HB's surface | **Allowed:** `server/src/services.ts` (pass `building`), the section 4.2 append to `shared/src/protocol.ts`, `client/src/net/garden.ts` (state and texts), a chip mounted in `Hud.tsx`. `HOME_BEDS` and `HOME_BEDS_MAX = 60` are constants **in the garden module**; `shared/src/config.ts` stays closed. | Every piece is needed and append-only; the cap keeps every push small. |
| R6 | Q6 TG's place name on an old tab | **Neither accepted nor bumped: the Seed House place is deferred.** A cycle 12 tab would show the whole-app error screen when What's on lists it (`cap(undefined)`), which is not an "empty name". A protocol bump for one label would give every open tab the Reload card. TG ships `placeLabel`'s fallback now; a later cycle (after cycle 13 is live) may add the place with no bump, since every tab then tolerates it. | Old-tab safety without a bump. |
| R7 | Q7 C13-0 | **Yes**, exactly section 4.1, by a dedicated worker before any builder's merge. | Keeps the three harness files single-owner. |
| R8 | Q8 SP | **Parked** until the owner says the live world has finished the glazes (D4). | Projects run in order; the code cannot tell. |
| R9 | Q9 `--jobs 2` as the deploy gate | **Not for cycle 13's own candidate**: its deploy gate is run A (`--jobs 1 --with-player --with-ui`). If combined QA's run B (made `--with-player --with-ui`) is all green **and** run A is green with no suite red only at `--jobs 1`, README may name `--jobs 2 --with-player --with-ui` as the deploy gate **from cycle 14 on** (R7 of cycle 12 fulfilled: two green `--jobs 2` passes); one red suite in run B keeps `--jobs 1`. | The gate is the last line before strangers; the second measurement is this QA's run B. |
| R10 | Quiet windows | W-VT (≤ 45 min), W-AG (≤ 75 min), W-NJ (≤ 4 h, may be split), W-HB (≤ 45 min), each exclusive and opened by the orchestrator (section 4.4). | Burners and paired or measured runs need a load the builder controls; two Chromium from one builder use both slots. |
| R11 | Batched full gate | The orchestrator may merge AW and TG back to back and run **one** `--affected <tip before AW>` full gate; a red suite is re-run at each merge commit to name its cause. AG and HB each get their own full gate. | Saves one ~4 h full pass; attribution kept. |
| R12 | Ports | **2780 HB, 2781 AW, 2782-2783 AG, 2784-2785 NJ, 2786 LF, 2787 TG, 2788 HB perf**, 2789 spare; QA reuses 2784-2786, 2788-2789 (section 4.3). | Every suite a builder runs on its own port. |
| R13 | Perf output | Every builder and gate perf run sets `PERF_OUT_DIR` outside the repo; only NJ's re-record writes `docs/perf/*`. | A default run that does not regress overwrites `baseline.json`. |
| R14 | Logs and restarts | Rule 18 for every brief and the QA. | The container restarts; background commands stop at 2 h. |
| R15 | Standing rules | **Bind** (section 3): no migration or schema change beyond `world_kv`, server authority, rate limits with `noteRateLimited`, no new programs / lights on phone and safe, no room, movement-fixture or player-code edits, privacy, no `fly.toml`, first 64 kinds pinned, protocol 2, never skip / disable / loosen a test or change a tolerance, browser runs below load 8 after a client rebuild, no model names in repo files. | Unchanged since cycle 12, with NJ's reference change (R1). |

---

## 9. Not approved this cycle (verdicts)

| Item | Verdict | Reason |
|---|---|---|
| **SP** the Workshop's spring project | **parked** | R8; ready as written; unparks on D4. |
| **TG: the Seed House as a gathering place** (`seed_house` in `GATHERING_PLACES`, `inPlace`, map position) | **deferred** | R6. Spec kept: append `'seed_house'` and its name, `inPlace` within the garden's rectangle around `station_garden_box` and the six plots, map position at the seed box, the `gathering_held` event's `locationId` `'residential'`; only after cycle 13's client (with the fallback) is live. |
| **A protocol bump for TG** | **rejected** | One label is not worth reloading every open tab. |
| **HB: `bedsMax` 200; "M need water" per bed** | **changed** | Payload size; watering-time privacy (section 2). |
| **WB-2** a frost tint that reads as frost | **parked to autumn 2027** | Cycle 13 deploys after deep winter is mostly over; D1 of cycle 12 stands (mulch). |
| **SI** House 4's interior | **parked** | Movement-fixture ruling needed; wait for HB's live use and the owner's counts (cycle 12 D5). |
| **"Leave your packet for a neighbour"; kites; a maypole; spring birds** | **parked** | As the committee: no new message for little gain; rooms / fixtures; after NJ as art. |
| **The build layer's empty spheres (state B)** | **proposed** (row kept) | Measure after NJ. |
| **The seed box's stand point (GB-2)** | **rejected** (no change needed) | QA's note: 0.97 m, by design. |
| **A higher `auth` refill; HI; KS; RP; SF** | **held / parked** | Unchanged reasons (cycle 12 R10, real use, persistence ruling, November 2027). |
| **Faster headless renderer** | **proposed** (unchanged) | Needs `libegl` packages from the environment's owner. |

---

## 10. Needs owner

### Reversible defaults adopted for the owner (none blocks a builder)

| # | Default | How to revert |
|---|---|---|
| D1 | **Four separate deploys, in order, cycle 13 last and before 1 March** (cycle 10 `9b85599`; cycle 11 candidate; cycle 12 `cycle12-qa` tip; cycle 13 QA tip). If time is short you may skip the cycle 12 deploy and deploy cycle 13 instead (it contains cycle 12; QA checks a cycle 11 tab against it, section 7 item 9 (e)). | Deploy the previous verified commit; every cycle 13 key is ignored by the cycle 12 server (QA checks the rollback). |
| D2 | **Home beds on** for everyone (`HOME_BEDS = true`, at most 60 planted beds). | `HOME_BEDS = false` in `server/src/garden/index.ts` (one line, a deploy): the chip disappears and bed requests are refused; planted beds stay stored and come back when switched on. `HOME_BEDS_MAX` raises or lowers the cap. |
| D3 | **The almanac's snowman words: "Snowmen (most at once)".** | One string in `client/src/ui/panels/AlmanacView.tsx` (the rule stays the peak, R2). |
| D4 | **SP stays parked.** | Tell the next cycle the glazes are done (the tinkerer says "Every project on the list is done", or the Gazette history has the glazes' "project completed" story); SP is ready as written. |
| D5 | **No Seed House gathering place yet** (R6). | Ask for it in a cycle after cycle 13 is live. |
| D6 | **The deploy gate stays a full `--jobs 1` pass** for cycle 13 (R9). | Nothing to do; R9 may move it from cycle 14. |
| D7 | **Winter beds stay mulch; WB-2 parked to autumn 2027; SI parked.** | Cycle 12 D1 / D5 unchanged. |

### Only the owner can do these (dated)

1. **Deploy the cycle 10 tree (`9b85599`) before 20 December** (the holiday take-down note must be live before 7
   January). Nothing in cycle 13 blocks it.
2. **Deploy cycle 11 separately, ideally by 8 February**, then **cycle 12**, then **cycle 13 before 1 March** (D1). The
   garden's spring packets start 1 March; HB's beds, TG's line and AW's honest count are spring-ready only if cycle 13
   is live by then.
3. **Tell us whether the live world finished the glazes** (D4) — only you can see the live world.
4. **A real-phone look after the cycle 13 deploy**, on your Pixel at noon: the meadow and the square (NJ: grass and
   cleared plants), a home bed with the chip, the Today card's garden line. Default: judged from SwiftShader shots.
5. **By 16 February:** the counts-only summary (cycle 10 R4, unchanged), plus, once cycle 13 is live, how many home
   beds were planted. No ids or names.
6. **Secrets:** none new. **Money:** none. **New external services:** none. **Environment (not money):** `libegl` /
   Mesa EGL packages only if you want the faster headless renderer row.

Nothing in this cycle needs a builder to deploy, adds a secret, an external service or a cost, or removes anything you
asked for.
