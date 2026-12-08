# Cycle 12 — Vetting decisions: build floods reach the mute, a bed map, phone arrival, the almanac, steadier tests

Date: 2026-12-06. Base: `011a847` on `ccr-f9fce3a0-enahy8` ("Merge branch 'cycle11-qa'"), which holds all of cycle 11
(JR, ST, PO, TQ, GT, SG) and the cycle 11 combined QA. The proposals (`cycle-12-proposals.md`, commit `e3499ea` on
`cycle12-ideas`) were written on the same tree. Every claim the briefs below rely on was re-checked against `011a847`
and against the working tree of the follow-up worker `cycle11-sg2` (not yet committed: it edits
`client/src/build/{BuildLayer.tsx,bloomPieces.ts,meshes.ts,sync.ts}`, `client/test/bloomPieces.test.ts`,
`scripts/{e2e-springgarden,qa-phone-11,qa-probes-11}.mjs`, `shared/src/building/validate.ts`, `shared/src/config.ts`
(`protocolVersion` 1 → **2**), `shared/test/seasonalPieces.test.ts`, new `client/test/buildSyncUnknownKind.test.ts`).
This was a read-only pass: nothing was built, tested or launched. The file is written to be read cold: a builder needs
nothing else apart from the code.

**Decision authority.** As in cycles 10 and 11: the owner delegated the decisions to the committees and has not
answered the open owner questions. Taste and policy calls are settled here as reversible defaults (section 10), each
with the one switch, constant or step that reverts it, each leaving today's behaviour unchanged where it is the
owner's call.

**Order against cycle 11 (binding, R3).** `cycle11-sg2` merges into the integration branch and is re-checked
**before any cycle 12 merge** (C12-0 included). The cycle 11 deploy candidate is that merge, re-checked; cycle 12 is a
**separate deploy** after it. Cycle 12 builders may start before `cycle11-sg2` merges (except WB, R3), but each merges
the integration branch (with `cycle11-sg2` and C12-0) into its own branch before finishing and re-runs its acceptance
after that merge.

Checked:
- `docs/ideas/{backlog,cycle-11-decisions,cycle-12-proposals}.md`, README "Testing" (*The merge gate*, *Cycle 11
  tree*) and "Not verified" (*Cycle 11 (QA notes)*: JB, SG-5, PO-a), `docs/DEPLOY.md` ("Before you start"),
  `package.json`;
- server: `building/index.ts` (the four `rate_limited` sites l.1022 `place`, l.1104 `remove`, l.1239 `clear`, l.1279
  `editText`, none calling `noteRateLimited`; `menuOrder` l.819 and `takeDownSeasonal` l.1137 do; `PieceChange`
  l.194; `onChange` l.977; `changed({ added })` only from `place` l.1095), `moderation/index.ts` (`noteRateLimited`
  l.225: per-profile strike timestamps in an in-memory `Map` l.81, the cycle 09 "one burst, one mute" guard l.233;
  **no route exposes the strike count**), `moderation/moderators.ts` l.367 (verified moderators' `mod` floods exempt),
  `env.ts` l.345-346 (`BUILD_RATE_CAPACITY` / `BUILD_RATE_PER_SECOND`), `services.ts` (gazette created l.73, weather
  l.103-104 with `logEnvOverrideAtBoot`, building l.82, garden l.121), `weather/index.ts` (admin override memory-only,
  gone at restart), `weather/overrideLog.ts` (`readOverrides` l.79, `logEnvOverrideAtBoot` l.98), `gazette/index.ts`
  (`compileIssue` l.294: cursor moved, `minEventsForIssue` 1, every article cites `eventIds`), `http/admin.ts`
  (the compile handler l.147-157), `http/api.ts` (`/api` under `rest` l.140; `register`/`login` under `auth` l.141),
  `rooms/WorldRoom.ts` l.258 (the `auth` bucket on new guests, read only);
- shared: `protocol.ts` (`API` l.1062, `GardenPlotView` l.1419 with `mine` / `wateredByMe`), `memory.ts`
  (`GazetteSection` l.98, `GazetteArticle.eventIds` l.106), `weather.ts` (`WeatherOverride` l.174), `config.ts`
  (`protocolVersion: 1` at `011a847`; `gazette.issueIntervalMs` 6 h l.224; `rateLimits.auth` 10, 0.2/s l.85),
  `building/catalog.ts` (64 kinds; `seasonalPieces.test.ts` pins 62 + `flower_bed`, `window_box`);
- client: `App.tsx` (`Loading` l.64-79 shows "Finding your way back…" only on the `?autojoin=1` and saved-session
  paths; a brand-new visitor goes through onboarding), `ui/Onboarding.tsx` (the `entering` step l.438-443: "Stepping
  into the Town Square…"), `ui/session.ts` (`enter` → `net.connect`), `net/connection.ts` (`busy` set as the
  connection error with state `connecting` l.253 / `reconnecting` l.304; `GUEST_429_BUDGET_MS` 180 s),
  `state/gameStore.ts` (`setConnection(status, error)`), `ui/Hud.tsx` (`useHintShowing` **already exported** l.472),
  `ui/PerfPrompt.tsx` (`promptMaxWidth` l.188, the chat-peek wait l.241, `myTurn` l.247), `ui/today.css` (landscape
  block l.39), `ui/ui.css` (landscape toasts l.1359-1430), `activities/GardenPanel.tsx` (113 lines; two sheets),
  `player/navigation.ts` (`walkToInteract` l.627 returns `'now'` **without** interacting), `player/interaction.ts`
  (`interactWith` l.258: walk-then-interact, the same call a world tap makes), `world/bloomLook.ts` (`bare` palette
  l.53-56), `world/seasonLook.ts` l.872, `build/bloomPieces.ts` l.61, `game/gfxProfile.ts` l.29;
- scripts: `e2e-all.mjs` (**51** default `SUITES` entries + `player` / `ui` / `perf` opt-in; `ifExists` filter l.222;
  the map self-check), `lib/suiteMap.mjs` (always-full includes `client/src/net/**`, `shared/src/protocol.ts`,
  `server/src/services.ts`, `scripts/lib/**`; `MORE_FULL` includes `client/src/App.tsx`, `server/src/http/{api,admin}.ts`;
  GARDEN names only `client/src/activities/{GardenPanel.tsx,garden.css}`), `lib/server.mjs` (server stderr always
  echoed with the suite's prefix; `logs()` keeps the last 400 lines), `e2e-gardenlook.mjs` (**six** checks already),
  `e2e-drag.mjs` / `e2e-roomdrag.mjs` (default build limits), `e2e-helpers2.mjs` (real server at default limits),
  `e2e-acceptance.mjs` (check 6's fan l.245-258), `lib/browser.mjs` (`hopToward` l.160, `screenOf` l.38),
  `lib/phone.mjs` ("not on screen" l.234), `e2e-arrival.mjs` / `e2e-overlays.mjs` (five checks each),
  `qa-probes-11.mjs` (SG-4 / SG-5 l.343-363; JB pages open `?autojoin=1` l.225), `qa-phone-11.mjs` (`--only
  po,town,box`, `QA_PHONE_PORT` 2768), `perf-baseline.mjs` (`breakdown?.(40)` l.470, `DIAG_VIEWS` l.124, `--tier`
  never writes the reference l.111, ports 2672 / 2673), every port default in `scripts/` and `package.json`
  (**2770-2779 free**).

Sizes are for one builder: **S ≤ 1.5 builder-days, M 2-4.** Each brief has at most one new browser suite of ≤ 5
checks (desktop + Pixel 7 touch through `launchBrowser`). Builders run only typecheck, unit tests, their own suite
(twice in a row) and what their acceptance names; **one browser suite at a time per builder**, always on the
builder's own port (section 4.3).

**No migration in the whole cycle.** No persistence schema change. New stored data: four `world_kv` keys (AL only).
**No protocol version change** (it stays at `cycle11-sg2`'s 2). **No new C2S or S2C message.** One new REST route
(AL).

---

## 1. Summary

| Slot | Code | Name | Size (days) | Wave | Port(s) | Can start | Must wait for |
|---|---|---|---|---|---|---|---|
| 1 | **BM** | Build floods reach the automatic mute (never an honest drag) | S (0.75) | 1 | 2772 (+2773) | now | merges after `cycle11-sg2` (shared `qa-probes-11.mjs`) |
| 2 | **FL** | The open flakes: acceptance 6, leftovers 4 and 5 | S (1) | 1 | 2774 | now | — |
| 3 | **GB** | The garden at a glance: a bed map in the garden panels | S (1.5) | 1 | 2771 `e2e:gardenmap` | now | C12-0 before merging |
| 4 | **PL** | Phone arrival, part two (landscape hint, one corner at a time, an honest wait in onboarding) | S (1.25) | 2 | 2775 | when BM's slot frees | merges after `cycle11-sg2` (shared `qa-phone-11.mjs`) |
| 5 | **AL** | The island almanac, winter first (+ the admin compile duplicate) — **shrunk** | M (2.25) | 1 | 2770 `e2e:almanac` | now | C12-0 before merging |
| 6 | **TJ** | Suites that hold under `--jobs 2` (homedoor, blank, rain) | S (1.5) | 3 (quiet window) | 2777; defaults in its quiet window | when a slot frees | its quiet window |
| 7 | **PV** | Perf views that compare at phone tier and explain a second state | S (1.25) | 3 (quiet window) | 2778 + 2779 | when a slot frees | its quiet window |
| 8 | **WB** | Winter beds that read as winter: a frost look behind a switch (default unchanged) | S (1) | 2 | 2776 | **after `cycle11-sg2` is merged** | `cycle11-sg2` |

**Total ≈ 10.5 builder-days.** If capacity runs short, drop in this order: WB, PV, TJ (each is independent of the
rest). **One preparatory commit, C12-0** (section 4.1), landed by the orchestrator after `cycle11-sg2`'s merge and
before any builder's merge. **No interface commit** between builders: no two briefs share a product file.

### 1.1 Decisions on all eight candidates

| Code | Decision | Reason (one line; details in sections 2, 5 and 9) |
|---|---|---|
| **BM** | **approved**, slot 1 | R13's rule has one known exception (QA SG-5); four call sites and a counter. The proof of "never an honest drag" changes: no route exposes strikes, so the build path logs each strike it notes (no id) and the three real-UI suites must log **zero** (R6). |
| **FL** | **approved**, slot 2 | Acceptance is in the smoke set of every merge; a 1-in-4 flake there makes the gate's red meaningless. Diagnosis first; leftovers 4 only if it recurs (R11). |
| **GB** | **approved, changed**, slot 3 | Answers the back-row and roof findings without touching the roof (R7 of cycle 11) or player code. Changed: its own suite `e2e:gardenmap` (gardenlook already has six checks; R4); the pure helper in `client/src/activities/bedMap.ts`, not `client/src/net/garden.ts` (always-full); a cell tap calls `interactWith` (a world tap's own call), not `walkToInteract`. |
| **PL** | **approved, changed**, slot 4 | Three known limits a newcomer meets. Changed: the waiting text goes on onboarding's "entering" step, where a real brand-new visitor waits; `App.tsx`'s `Loading` is not touched (only `?autojoin=1` test pages and returning players see it; it is also on the whole-game list). `Hud.tsx` needs no edit (`useHintShowing` exists). |
| **AL** | **approved, shrunk** (2.5 → 2.25), slot 5 | The deploy condition is lifted (R1): its own boot markers make it honest from its own first boot. **The weekly Gazette line is deferred**: issues compile every 6 h, need a memory event, and every article cites `eventIds` — a weather line fits none of that (section 9). The admin compile duplicate stays in, with the handler in `http/admin.ts` allowed. |
| **TJ** | **approved**, slot 6 | Three suites red only under `--jobs 2` cost a two-hour pass per deploy candidate. Diagnosis first; a product cause stops it. Measured runs in an exclusive quiet window. |
| **PV** | **approved, capped** at 1.25, slot 7 | The spawn view at tier phone has an uncompared second state (54 / 565 vs 52 / 686). Scripts only, plus at most one debug-only field (R8); a real product state stops it with a report. Exclusive quiet window for the burner runs. |
| **WB** | **approved**, slot 8 (last; first to drop) | Colour values only, default unchanged (`WINTER_BEDS = 'mulch'`); the owner can compare on his own phone with `?winterBeds=frost` (R5). After `cycle11-sg2` (shared `bloomPieces.ts`, its test, `qa-phone-11.mjs`). |

### 1.2 Build schedule (waves; 4 CPUs: at most 4 builders, at most 2 Chromium-driving processes from builders at once)

| Wave | Starts | Workers | Browser-heavy at once | Notes |
|---|---|---|---|---|
| **0** | now | orchestrator: `cycle11-sg2` merge + re-check, then **C12-0** | — | No cycle 12 merge before both. Builders of wave 1 do not wait for wave 0 to start. |
| **1** | day 0 | **BM** (server code + unit; its three suites and probe at the end), **FL** (repeated acceptance / leftovers: wants the others' natural load), **AL** (core, markers, route, panel, unit tests; suite from about day 1.5), **GB** (helper, panels, unit; suite from about day 1) | 2 (FL plus one of BM / GB / AL) | 4 builders. BM finishes about day 0.75 and merges first; FL about day 1. |
| **2** | as wave 1 slots free | **PL** (from BM's slot, about day 0.75), **WB** (from FL's slot, **only once `cycle11-sg2` is merged**; otherwise TJ takes that slot first) | 2 | Never more than 4 builders. |
| **3** | as slots free (GB about day 2, PL about day 2) | **TJ**, then **PV**: code, diagnosis and single-suite runs any time; their **measured runs only in an exclusive quiet window** each (TJ about 4 h, PV about 2.5 h) | during a quiet window: only that builder drives Chromium; others edit, typecheck and run unit tests only; the orchestrator runs no merge gate | The orchestrator opens and closes each window and records the load. |
| **QA** | after the last merge | combined QA (section 7) | 1 suite at a time (2 during run B) | No builder running. |

Calendar: BM about day 1, FL day 1-1.5, GB day 2, PL day 2.5, AL day 3, TJ and PV day 3-4, WB day 3 (if
`cycle11-sg2` merged by day 1.5); merges around 11-14 December; combined QA 14-17 December, before the holidays.

### 1.3 Merge order

`cycle11-sg2` (re-checked) → **C12-0** → **BM → FL → GB → PL → AL → TJ → PV → WB**.

- BM first: server-only, smallest; its gate is the BUILD suites.
- FL second: steadies `acceptance` before the other gates rely on the smoke set.
- GB, PL before AL: AL's merge touches always-full paths (`shared/src/protocol.ts`, `server/src/services.ts`,
  `client/src/net/rest.ts`) and so runs **every** suite; placed after the two client briefs, that one full gate covers
  them too.
- TJ, PV: scripts only (their gates: their own suites + the smoke set; PV's is the smoke set).
- WB last: after `cycle11-sg2` by rule; colour values only.
- A later slot may merge before an earlier one **only** if the two share no file in section 6 other than README and
  the backlog, and the orchestrator says so (e.g. TJ before AL is fine; PL before BM is fine).

### 1.4 Where this overrules or resizes the committee, and why

- **AL shrunk 2.5 → 2.25:** the weekly Gazette line is deferred (section 2 and 9); boots entries carry two flags
  (env-forced, weather on) so off and forced hours are never told as weather; the cache is keyed by hour **and** by the
  override log and boots length, so a fresh admin force shows at once.
- **GB:** its own suite (R4); helper out of `client/src/net/` (always-full); `interactWith` instead of
  `walkToInteract` + `withinUseRange`.
- **PL:** onboarding, not `Loading`; no `App.tsx`, no `Hud.tsx`.
- **BM:** the zero-strike proof is a logged count, not an admin route (none exists); `BUILD_REFUSALS_PER_STRIKE = 0`
  switches the counting off (the owner's revert, D3).
- **C12-0 added:** two `SUITES` lines, two map entries, two `package.json` scripts and one GARDEN glob land once, so
  AL and GB never touch `scripts/e2e-all.mjs`, `scripts/lib/suiteMap.mjs` or `package.json`, and GB's merge does not
  run every suite.
- **Ports** from the fresh block 2770-2779, one per builder for **every** suite it runs (the committee assigned only
  the two new suites; two builders running the same existing suite on its default port would collide, and the smoke
  set runs on every orchestrator gate).
- **Merge order** BM → FL → GB → PL → AL → TJ → PV → WB (committee: BM → FL → TJ → PL → GB → PV → AL → WB): the
  one always-full product merge (AL) after the client briefs; TJ and PV after it because their merges are cheap and
  their windows come late.

---

## 2. What changed since the proposals (item by item)

Marks: **needed** = as proposed; **changed** = still needed but the brief differs; **dropped / deferred**; **wrong** =
a code claim that does not hold at `011a847` (or in `cycle11-sg2`'s working tree).

| Claim | Mark | Evidence |
|---|---|---|
| BM: the four build refusal sites never call `noteRateLimited`; `menuOrder` and `takeDownSeasonal` do | **needed** (confirmed) | `building/index.ts` l.1022, 1104, 1239, 1279; l.819, l.1137. |
| BM: "zero strikes … with the server's strike count read through the admin moderation route" | **wrong** | Strikes live in an in-memory `Map` (`moderation/index.ts` l.81); no admin route returns them (`API.admin*`: reports, sanctions, players, …). R6 replaces the measurement: a stderr line per strike the build path notes (no id), counted in the suite's output, plus `GET API.adminSanctions` showing no `auto:` mute. |
| BM: `scripts/qa-probes-11.mjs` "shared with nobody" | **wrong** | `cycle11-sg2` edits it (the `st` group, `join()`'s protocol, the header). BM merges after it (R3); BM edits only the `sg` group's SG-5 and the header's `sg` line. |
| BM: moderators' `mod` floods exempt, build floods not | **needed** (confirmed) | `moderators.ts` l.367 notes only unverified `mod` floods; `noteRateLimited` exempts only `move`. |
| BM: each handler takes the token before validating | **needed** (with a nuance) | `place` / `clear` return silently without a player or profile, and refuse `disabled` before the token; neither is a `rate_limited` refusal, so neither counts. |
| GB: helper `bedMapCells` in `client/src/net/garden.ts` | **changed** | `client/src/net/**` is always-full: one line there runs all 51 suites at GB's gate. New `client/src/activities/bedMap.ts` (C12-0 adds it to the GARDEN glob). |
| GB: a tap calls `walkToInteract` / `withinUseRange` | **changed** | `walkToInteract` returns `'now'` without sending the interact (`navigation.ts` l.627-635); `interactWith(id)` (`interaction.ts` l.258) is the world tap's own walk-then-interact with the "Can't find a way there" notice. GB imports `interactWith` from `client/src/player/index.ts` (exported l.18), edits nothing there. |
| GB: extend `e2e:gardenlook` with a check 7 | **changed** (R4) | gardenlook already has six checks (GT's, QA'd); a seventh with a second walking flow makes failures harder to attribute. New `e2e:gardenmap`, four checks, port 2771. gardenlook untouched. |
| PL: "Finding your way back…" is what a brand-new visitor sees while busy | **wrong** | `Loading` (`App.tsx` l.64) shows only for `?autojoin=1` and a saved-session resume. A real brand-new visitor goes through onboarding; while `enter()` → `net.connect()` waits busy (up to `GUEST_429_BUDGET_MS`, 180 s) the page shows the `entering` step: "Stepping into the Town Square…" (`Onboarding.tsx` l.438-443). QA's JB pages used `?autojoin=1` (`qa-probes-11.mjs` l.225). The text belongs in `Onboarding.tsx`. |
| PL: `Hud.tsx` must expose "hint showing" | **wrong (unnecessary)** | `useHintShowing` is already exported (`Hud.tsx` l.472) and read by `TakeDownToast.tsx` l.54. |
| PL: `connection.ts` already sets `busy` | **needed** (confirmed) | `store.setConnection('connecting', 'busy')` l.253: `busy` is the **connection error** string in `gameStore`, not a separate detail field. |
| AL: "once a week the Gazette prints one line" | **deferred** | Issues compile every 6 h (`CONFIG.gazette.issueIntervalMs`), only with ≥ 1 memory event in the period, and every article lists the `eventIds` it came from ("nothing is invented", `gazette/index.ts` header). A weather article has no events, and "once a week" needs its own scheduling key. Section 9 keeps a spec. |
| AL: the compile duplicate fix in `server/src/gazette/index.ts` only (cycle 11 section 9 spec) | **wrong as specified** | The handler is `server/src/http/admin.ts` l.147-157 and returns `{ issue }`; `existing: true` and `replace` need that handler. Allowed (compile handler only). |
| AL: "computed once per hour and cached" | **changed** | AL's check 2 (an admin force shows as "set by the keeper") would wait up to an hour; the cache key adds the override log length, the boots length and a snowman tally version. |
| AL: `almanac:boots` "timestamps only" | **changed** | Each entry `{ ts, envForced, weatherOn }`: an env force or `WEATHER_ENABLED=0` covers a boot's whole window; matching boot times against MQ's log is avoidable guesswork. |
| AL: `/api/almanac` under the `rest` limit, "with `noteRateLimited`" (standing rule) | **changed (ruled)** | `noteRateLimited` takes a room context; REST routes are limited per address by the `rest` limiter (precedent `API.today`). R2. |
| TJ: `scripts/lib/phone.mjs` "if `screenOf` needs to name the covering sheet" | **wrong (detail)** | `screenOf` is in `scripts/lib/browser.mjs` l.38; the "not on screen" text is `phone.mjs` l.234. Both stay always-full paths (R7). |
| `e2e-all.mjs` has 54 `SUITES` entries | **wrong (detail)** | 51 default entries plus `player`, `ui`, `perf` opt-in (54 lines); run A used 53 with `--with-player --with-ui`. After C12-0: 53 default. |
| PV, WB, FL file and line claims | **needed** (confirmed) | `perf-baseline.mjs` l.111, l.124, l.470; `World.tsx` `breakdown(top = 15)` l.149; `bloomLook.ts` `bare` l.53-56; `seasonLook.ts` l.872; `bloomPieces.ts` l.61; `gfxProfile.ts` l.29; acceptance check 6 fan l.245-258. |
| Ports 2770-2779 free | **needed** (confirmed) | No default in `scripts/`, `package.json` or sources. |

---

## 3. Binding rules (every brief; restated, they still bind)

1. **No secrets in the client.** Nothing from `SESSION_SECRET`, `ADMIN_TOKEN` or a database credential reaches a
   browser, a bundle, a frame or a log line a client can read.
2. **Server authority.** The server alone decides placements, mutes, garden state, weather and what the almanac says.
   GB's map only reads the player's own `S2C.garden`; WB's query only picks between two committed palettes.
3. **Rate limits on anything new, with `noteRateLimited`.** No brief adds a C2S message. Every rate-limit refusal of
   a room message calls `moderation.noteRateLimited(ctx, sid, action)` (BM closes the build exception with its grace,
   R6). REST routes are limited per address by the existing `rest` / `auth` limiters (AL's route: `rest`, R2). Any
   other new message or route: stop and report.
4. **Real multiplayer only; no simulated activity.** No seeded snowmen, no fake counts, no keeper-made weather shown
   as weather.
5. **No migration and no persistence schema change.** No edit to `server/src/persistence/*`. New storage only in
   `world_kv` through `worldState.getKv` / `setKv` (AL's four keys, R2). Anything else: stop and report.
6. **No paid or new external service.** One machine, one process.
7. **Privacy.** No profile id, name, planter, waterer or address in any frame or REST response to another player;
   AL's almanac is counts only; GB's map shows only the viewer's own `mine` / `wateredByMe` flags; BM's log lines
   carry no id.
8. **Phones and the perf baseline.** On tiers `phone` and `safe`: **no new shader program, no new real-time light,
   nothing new compiled, uploaded or drawn in the first frame.** Baseline (cycle 10 R16, re-confirmed by cycle 11 QA in
   every phase): programs **48 phone / 38 safe**, draw calls **548 / 322** in the default view; `--weather rain:1` on
   phone **49 / 549**, on safe unchanged. `npm run perf:baseline` (default) must still match
   `docs/perf/baseline.json`. Every moved or new on-screen element is checked with `elementFromPoint` at 390×844 and
   844×390 against the joystick, action, jump and camera buttons, the toasts, the top bar and the bottom nav.
9. **Never touch (all briefs):** `server/src/rooms/*`, `server/src/persistence/*`, `server/src/moderation/*` (BM
   calls it, never edits it), `server/src/activities/*`, `shared/src/{collision,levels,jump,config}.ts`,
   `shared/src/world/*`, `shared/src/building/*`, every movement fixture (`shared/test/fixtures/*`,
   `server/test/fixtures/*`), `client/src/player/*` (GB **imports** `interactWith`; no edit),
   `client/src/world/{World,geom,materials}.ts(x)`, `fly.toml`, `Dockerfile`, `docs/DEPLOY.md` (QA only),
   `docs/perf/baseline.json`. `scripts/lib/*` only by TJ and FL under R7. `scripts/e2e-all.mjs`,
   `scripts/lib/suiteMap.mjs` and `package.json` only by C12-0.
10. **Catalog.** The first **64** kinds of `PIECE_KINDS` keep their exact order and indices; no brief adds a kind.
11. **Protocol.** `CONFIG.protocolVersion` stays at `cycle11-sg2`'s **2**; a cycle 11 client must keep working against
    the cycle 12 server (section 7, item 9). `shared/src/protocol.ts` is append-only and AL's alone.
12. **Never skip, disable, loosen or silently retry a test to get green.** A timeout raised needs a measured reason in
    a comment; a re-pin only for pins named in the brief, extended or moved, never deleted.
13. **Commits:** local only, on your own branch in your own worktree (`/home/user/elsewhere-wt/cycle12-<code>`,
    branch `cycle12-<code>`, lower-case code); never push, never open a PR; end each message with the attribution lines
    from your own session instructions. **No model names or identifiers in repository files.**
14. **When blocked:** stop and report (what, where, what you tried). Never edit a file outside your list without an
    orchestrator ruling.
15. **Desktop and phone.** Every player-visible change is checked on desktop (1440×900) and Pixel 7 touch.
16. **Ports.** Every browser suite, probe or perf run a builder starts uses that builder's port (section 4.3) through
    the script's own port variable; one at a time per builder.

---

## 4. Shared preparation (binding)

### 4.1 Preparatory commit C12-0 (orchestrator lands it, after `cycle11-sg2`'s merge, before any builder's merge)

Contents, nothing else:

```js
// scripts/e2e-all.mjs — two SUITES lines after 'townseasons', in port order
  { name: 'almanac', script: 'scripts/e2e-almanac.mjs', port: ['ALMANAC_PORT', 2770], ifExists: true },
  { name: 'gardenmap', script: 'scripts/e2e-gardenmap.mjs', port: ['GARDENMAP_PORT', 2771], shots: 'GARDENMAP_SHOTS', ifExists: true },

// scripts/lib/suiteMap.mjs
const GARDEN = [... /* existing */, 'client/src/activities/bedMap.ts'];
const ALMANAC = ['server/src/weather/almanac.ts', 'client/src/ui/panels/{AlmanacView.tsx,almanac.css}'];
// SUITE_MAP entries
  almanac: [own('almanac'), ...WEATHER, ...MEMORY, ...ALMANAC, 'server/src/http/admin.ts'],
  gardenmap: [own('gardenmap'), ...GARDEN, ...WEATHER],
// and ALMANAC added to the `memory` entry (a Gazette panel change reaches it)
```

`package.json`: `"e2e:almanac": "node scripts/e2e-almanac.mjs"`, `"e2e:gardenmap": "node scripts/e2e-gardenmap.mjs"`
(after `e2e:townseasons`).

**Gate for C12-0 (R12):** `node scripts/e2e-all.mjs --list` exits 0 (the self-check: 53 names in both lists, the two
new ones filtered out until their scripts exist); `node scripts/e2e-all.mjs --affected 011a847 --list` on a prepared
working-tree change to `client/src/activities/bedMap.ts` alone lists `gardenmap`, `gardenlook`, `seedhouse` and the
smoke set; then the smoke set (`--only acceptance,phone,update,seats`). No full pass for C12-0 itself: it only adds
entries and globs, and AL's merge runs every suite anyway. AL and GB branch from (or merge) the integration commit
that contains C12-0.

### 4.2 AL's shared surface (append-only, AL's alone)

```ts
// shared/src/protocol.ts — appended to API (keep every other entry)
  /** Cycle 12 (Brief AL): GET — the last 14 days of the island's weather as counts (session required, `rest` limit). */
  almanac: '/api/almanac',

// appended type
export interface AlmanacDay {
  date: string;            // 'YYYY-MM-DD' (UTC)
  snowHours: number;       // hours of model snow, one decimal; forced and off hours excluded
  rainHours: number;
  maxCover: number;        // 0..1, two decimals, over unforced, weather-on samples
  snowmen: number;         // snowman pieces placed that day (a count; melts are not subtracted)
  forcedHours: number;     // hours an operator forced the weather or cover ("set by the keeper")
  offHours: number;        // hours the weather model was switched off
  stored: boolean;         // a finished day as first computed (almanac:days), not recomputed
}
export interface AlmanacResponse {
  enabled: boolean;        // WEATHER_ENABLED now
  since: number;           // ms: the first boot with AL; no day before it is ever shown
  firstSnow: string | null;// date of the first unforced snow sample since `since` in this winter
  days: AlmanacDay[];      // oldest first, at most 14, none before `since`
}
```

No `CONFIG` change, no protocol version change. `client/src/net/rest.ts`: one method `almanac(): Promise<AlmanacResponse>`.

### 4.3 Ports (fresh block 2770-2779)

| Port | Owner | Used for (always through the script's port variable) |
|---|---|---|
| 2770 | AL | `ALMANAC_PORT` (`e2e:almanac`); every other suite AL runs (`MEMORY_PORT=2770`, `WEATHER_PORT=2770`), and `QA_PROBE_PORT=2770` for `qa-probes-10 --only gz` (uses 2771 as well: only while GB is not running a suite, else after GB finishes) |
| 2771 | GB | `GARDENMAP_PORT` (`e2e:gardenmap`); `GARDENLOOK_PORT`, `SEEDHOUSE_PORT` for its regression runs |
| 2772 (+2773) | BM | `QA_PROBE_PORT=2772 node scripts/qa-probes-11.mjs --only sg`; `DRAG_PORT`, `ROOMDRAG_PORT`, `HELPERS2_PORT` = 2772 |
| 2774 | FL | `ACCEPT_PORT=2774`, `LEFTOVERS_PORT=2774` |
| 2775 | PL | `OVERLAYS_PORT`, `ARRIVAL_PORT`, `PHONE_PORT`, `QA_PHONE_PORT` = 2775 |
| 2776 | WB | `TOWNSEASONS_PORT`, `SPRINGGARDEN_PORT`, `QA_PHONE_PORT` = 2776 |
| 2777 | TJ | single-suite runs outside its quiet window (`HOMEDOOR_PORT`, `BLANK_PORT`, `RAIN_PORT` = 2777); **inside** its quiet window the paired `e2e-all --jobs 2` runs use the suites' defaults (nothing else runs then) |
| 2778 + 2779 | PV | `PERF_SERVER_PORT=2778 PERF_VITE_PORT=2779` |
| after the builders | combined QA | `qa-probes-12.mjs` `QA_PROBE_PORT` 2772 (+2773), `qa-phone-12.mjs` `QA_PHONE_PORT` 2775, perf 2778 / 2779; suites on their defaults |

The orchestrator's merge gates use the suites' defaults (the smoke set: 2620, 2642, 2716, 2725), which no builder uses.

---

## 5. Briefs

### Brief BM — Build floods reach the automatic mute (S, 0.75; slot 1, wave 1)

**Goal.** A client that floods `build_place`, `build_remove`, `build_clear` or `build_edit_text` past the `build`
bucket ends the way every other flood ends — one automatic five-minute chat mute with its notice and a moderation
record — while a player using the real UI (drags, room drags, undo, helpers furnishing) never earns a single strike.

**Rulings (BM; R6).**
- New pure module `server/src/building/refusalStrikes.ts`: `export const BUILD_REFUSALS_PER_STRIKE = 4;` (0 = never
  counted: the owner's revert, D3) and `createRefusalCounter(opts: { perStrike: number; windowMs: number; now: () =>
  number })` with `note(profileId: string): boolean` — keeps the profile's `rate_limited` build refusal times within
  `CONFIG.moderation.abuseWindowMs` (60 s, read only), returns `true` on every `perStrike`-th refusal in the window;
  entries pruned when empty, the map bounded (drop the oldest profile past 5,000 entries).
- `server/src/building/index.ts`: at each of the four `rate_limited` returns (l.1022, l.1104, l.1239, l.1279) and
  **nowhere else**, `if (refusals.note(profile.id)) { console.warn(\`[building] build refusals reached a strike
  (${action})\`); moderation.noteRateLimited(ctx, sid, action); }` with `action` = the C2S name
  (`C2S.buildPlace`, …). Order of checks unchanged; no other line in the file changes except the counter's creation
  and import. The stderr line carries **no id**.
- Only `rate_limited` refusals count (not `banned`, `world_cap`, `not_found`, …). The existing burst guard in
  `noteRateLimited` (one burst, one mute) is relied on, not changed. Moderators' build floods count (README says so).
- No `shared/src/config.ts` change; no change to the `build` bucket; no client change.

**Files the builder may edit.** New `server/src/building/refusalStrikes.ts`, `server/src/building/index.ts` (as above
only), new `server/test/buildFlood.test.ts`, `scripts/qa-probes-11.mjs` (**the `sg` group's SG-5 only, and the
header's `sg` line**, after merging `cycle11-sg2`), README ("Moderation and admin": one paragraph; the backlog row).
**Forbidden:** `server/src/moderation/*`, `shared/*`, `client/*`, `server/src/http/*`, every e2e script, every other
server file.

**Test pins that may be re-pinned (named).** `qa-probes-11.mjs` SG-5: from a `'note'` to a PASS/FAIL probe (the
burst of 30 still gives 8 placed / 22 refused at SG-4; SG-5 now expects 22 refusals → 5 strikes → no mute, and a
second burst of 200 → exactly one `chat_muted` notice). Nothing else.

**Hard constraints (each with a test).**
1. 31 `rate_limited` build refusals in 60 s → 7 strikes, no mute; the 32nd → the 8th strike → exactly one
   `chat_mute` sanction (`reason` starts `auto:`) and one notice.
2. Refusals older than 60 s drop out; strikes from chat and build add up per profile (the moderation service's own map).
3. One burst of 400 refusals → exactly one sanction (the existing guard), across two sessions of one profile too.
4. `BUILD_REFUSALS_PER_STRIKE = 0` (injected) → `noteRateLimited` never called from building.
5. A non-`rate_limited` refusal never counts; the order of checks in each handler is unchanged (a junk payload past
   the bucket counts; a junk payload is never validated before the token, as today).

**Acceptance.**
1. Typecheck, `npm test` green; `server/test/buildFlood.test.ts` covers constraints 1-5 with the real
   `createModeration` on in-memory persistence and a fake clock.
2. `QA_PROBE_PORT=2772 node scripts/qa-probes-11.mjs --only sg` twice: SG-1..4 unchanged PASS; SG-5 PASS (first burst
   no mute; 200-message flood → one `chat_muted` notice, one `auto:` sanction in `GET /api/admin/sanctions`).
3. **Zero strikes from the real UI** (default build limits): `DRAG_PORT=2772 npm run e2e:drag`, `ROOMDRAG_PORT=2772
   npm run e2e:roomdrag`, `HELPERS2_PORT=2772 npm run e2e:helpers2`, each with output to a file:
   `grep -c "build refusals reached a strike"` → **0** in each, and each suite green (5/5, 3/3, its count today). If any
   real-UI flow logs a strike: **stop and report** the refusal counts; do not change the constant without a ruling.
4. After merging the integration branch: the same three suites once more, and `e2e:build`, `e2e:helpers` once.

**Report.** The three grep counts, the probe lines, the rate_limited counts the drag queue showed in `e2e:drag`
(its `area` line), load during the runs.

**Out of scope.** A build-ban sanction for floods; changing the `build` bucket; a strike count route.

**Regressions QA must watch.** `e2e:drag`, `e2e:roomdrag`, `e2e:helpers`, `e2e:helpers2`, `e2e:build`, `e2e:moderate`,
`qa-probes-11 --only sg`.

---

### Brief FL — The open flakes: acceptance 6, leftovers 4 and 5 (S, 1; slot 2, wave 1)

**Goal.** `e2e:acceptance` check 6 ("no free ground to walk toward rune_2", 1 failure in 4 runs) stops failing for a
test reason, so a red smoke set means something; the `leftovers` check 4 / 5 recurrences are diagnosed if they recur.

**Rulings (FL; R7, R11).**
- **Diagnose first**, in a code comment: from the failing run's shot and logged position (both already written by
  the check), which of: the cone finds no free screen point (UI covering the ground, the town hall front, the
  camera's turn), a stale `snapshot()`, a slow page. A product cause (a sheet that never closes, a nav grid hole) stops
  the builder: report, do not hide.
- **Fix in `scripts/e2e-acceptance.mjs` check 6 only:** when the planned-route points and the fan find no free ground,
  walk with `hopToward` from `scripts/lib/browser.mjs` (read, not edited) or turn the camera one step and search
  again; log every fallback taken. Median time of check 6 no slower than today's (measured from the ten runs and five
  runs of the base, reported).
- **Leftovers:** check 4 re-diagnosed **only if it fails in FL's ten runs** (then: a drafted look whose hair cannot
  cover the sampled band, chosen from the look's own data, never a wider tolerance); check 5 (House 4 pocket) the same
  rule: wait for the pocket walk's route by its state, not a sleep.
- `scripts/lib/*` only if a helper must change (R7): say which, and why, in the report; that change is always-full.

**Files the builder may edit.** `scripts/e2e-acceptance.mjs` (check 6 and its helpers), `scripts/e2e-leftovers.mjs`
(checks 4 and 5, only on a recurrence), `scripts/lib/{browser,phone}.mjs` (only under R7), README "Testing" (a short
paragraph: runs, loads, times), the backlog rows. **Forbidden:** product code, every other script, the other checks'
meaning.

**Test pins that may be re-pinned.** None.

**Acceptance.**
1. `ACCEPT_PORT=2774 node scripts/e2e-acceptance.mjs` **ten runs**, at least five at load ≥ 3 (recorded), **17/17
   each**; check 6's median time ≤ the base's median (five runs of `011a847`'s script, same port, recorded).
2. `LEFTOVERS_PORT=2774 node scripts/e2e-leftovers.mjs` **ten runs**, at least five at load ≥ 5, all green (or, on a
   recurrence, the diagnosis and fix, then ten more runs green).
3. If `scripts/lib/*` changed: `node scripts/e2e-all.mjs --only acceptance,phone,leftovers,homedoor,blank` once
   (`--jobs 1`) green.
4. Typecheck, `npm test` green.

**Report.** Per run: load, time, which fallback check 6 used; any recurrence of leftovers 4 / 5 with its shots.

**Out of scope.** `e2e-player` timing under load; any wider tolerance without a measurement.

**Regressions QA must watch.** `e2e:acceptance` (smoke, every merge), `e2e:leftovers`.

---

### Brief GB — The garden at a glance: a bed map in the garden panels (S, 1.5; slot 3, wave 1)

**Goal.** The seed box sheet and every plot sheet show a small 2 × 3 map of the six beds, in one fixed order from
the path, each cell saying empty / seed / sprout / bud / flower (with the packet's flower name), marking **your**
plant and the plants **you** watered today; a tap on a cell opens that plot if you can reach it, or walks you there
and opens it, exactly as a tap on the plot in the world does.

**Rulings (GB; R4).**
- New pure `client/src/activities/bedMap.ts`: `bedMapCells(plots: readonly GardenPlotView[], allIds: readonly
  string[]): BedCell[]` — order: the two rows as seen from the path at camera turn 0, front row (nearest the seed box)
  first, left to right, derived from the station positions in `@elsewhere/shared` (`getInteractable`) and pinned in
  the unit test; words from `plotWords` / `plotHint` in `client/src/net/garden.ts` (imported, **not edited**); a plot
  absent from the payload (not in service) → "resting". The caption says "From the path".
- `client/src/activities/GardenPanel.tsx`: a `BedMap` in both sheets (above the actions in the seed box; under the
  plot's own text in a plot sheet, the open plot's cell outlined). A tap: close nothing first; call `interactWith(id)`
  imported from `client/src/player/index.ts` — the server's interact answer then opens that plot's sheet as today.
  Nothing is sent that a world tap does not send; no new message; the server checks reach as today.
- `client/src/activities/garden.css`: the map fits the sheet's peek height at 390×844 and 844×390; the plot's action
  button stays above the fold. DOM only; nothing in the canvas.
- Only the viewer's own flags (`mine`, `wateredByMe`) from the player's own `S2C.garden`; no names, no counts of
  waterers, nothing about other players.

**Files the builder may edit.** New `client/src/activities/bedMap.ts`, `client/src/activities/GardenPanel.tsx`,
`client/src/activities/garden.css`, new `client/test/bedMap.test.ts`, new `scripts/e2e-gardenmap.mjs` (C12-0 already
lists it), new `docs/screenshots/gardenmap/`, README ("The Seed House garden": the map; Not verified), the backlog
row. **Forbidden:** server, shared, `client/src/net/*` (import only), `client/src/player/*` (import only),
`client/src/world/*`, `scripts/e2e-gardenlook.mjs`, `scripts/e2e-seedhouse.mjs`, `scripts/e2e-all.mjs`,
`scripts/lib/*`, `package.json`.

**Test pins that may be re-pinned.** None.

**Hard constraints (each with a test).**
1. Cell order fixed and equal to the station layout (unit, from `getInteractable` positions).
2. A payload with another player's plant shows its stage and no "yours"; `mine` / `wateredByMe` appear only when
   present; a missing plot → "resting".
3. No new C2S; the map renders from the store only (unit: rendering with a fake store sends nothing).

**Acceptance.**
1. Typecheck, `npm test` green; unit cases for constraints 1-3 and every stage word.
2. `GARDENMAP_PORT=2771 npm run e2e:gardenmap` **twice in a row, four checks** (env as gardenlook: `GARDEN_DAY_MS` at
   the test minimum, `GARDEN_MIN_PROFILE_AGE_MINUTES=0`): (1) A (desktop) plants in plot 1; B (Pixel 7) opens the seed
   box: B's map shows plot 1's stage, no "yours"; A's map shows "yours"; (2) B waters plot 1 from the plot sheet: B's
   cell shows "watered today" and A's does not; (3) B, standing at the seed box, taps plot 6's cell (out of reach): B
   walks, the plot 6 sheet opens, the server position within reach; a walker at plot 3 (back row): the open plot
   sheet's map shows plot 3's stage (the case the world hides, backlog); (4) 390×844 and 844×390: map and action
   button uncovered (`elementFromPoint`), the button above the fold; zero console errors; no garden frame or panel
   text carries a profile id or name.
3. `GARDENLOOK_PORT=2771 npm run e2e:gardenlook` and `SEEDHOUSE_PORT=2771 npm run e2e:seedhouse` once each, green.
4. Screenshots `docs/screenshots/gardenmap/` (noon; desktop and Pixel 7 portrait and landscape): seed box sheet with a
   mixed garden, a plot sheet from the back row.

**Report.** Check timings, the four screenshots' paths, the cell order chosen and why.

**Out of scope.** Roof fade or cutaway (R7 of cycle 11 stands); moving the walk end; a map in the world; plot ownership.

**Regressions QA must watch.** `e2e:gardenmap`, `e2e:gardenlook`, `e2e:seedhouse`, `qa-phone` garden shots.

---

### Brief PL — Phone arrival, part two (S, 1.25; slot 4, wave 2)

**Goal.** On a landscape phone the first-visit hint and "On the island today" card stand in the top-left corner
clear of the character (as in portrait); the readings prompt waits its turn while the hint is up; a brand-new visitor
who waits behind a busy shared network reads why, on the screen they actually see.

**Rulings (PL; R10).**
- **Landscape** (`client/src/ui/today.css` landscape block l.39, `client/src/ui/ui.css` only where the toast stack
  must move under the card): hint and card top-left under the brand, ending left of the centre column (the same
  limit `promptMaxWidth` uses: `view.w / 2 − 64 − left`), clear of the camera buttons; toasts below the card as in
  portrait. Portrait unchanged.
- **One corner at a time** (`client/src/ui/PerfPrompt.tsx`): `myTurn` also requires `!hintShowing`, read from the
  existing `useHintShowing` (`Hud.tsx`, imported, not edited). No new `PromptId`; `promptSlot.ts` rules untouched (the
  banner keeps its rule).
- **Honest wait** (`client/src/ui/Onboarding.tsx`, the `entering` step only): while `connection === 'connecting' &&
  connectionError === 'busy'` (from `useGameStore`), the step's line reads "Lots of people are arriving from your
  network — you’ll be in shortly." instead of "Stepping into the Town Square…"; back to the old line otherwise. A pure
  `enteringText(connection, error)` beside the component, unit-tested. **`client/src/App.tsx` is not edited**
  (`Loading` is the test / returning path; R10). `client/src/net/*` not edited.

**Files the builder may edit.** `client/src/ui/today.css`, `client/src/ui/ui.css` (landscape toast block only),
`client/src/ui/TodayCard.tsx` (only if a class must change), `client/src/ui/PerfPrompt.tsx`,
`client/src/ui/Onboarding.tsx` (entering step only), `client/test/*` (new cases; `arrival.test.ts` and a new
`enteringText` case), `scripts/e2e-overlays.mjs` (check 2 extended to 844×390; check 1's order with the hint up),
`scripts/e2e-arrival.mjs` (check 1: the busy text, below; expected rects only otherwise), `scripts/qa-phone-11.mjs`
(the `po` group's expected rects only, after merging `cycle11-sg2`), `docs/screenshots/overlays/` (landscape
after-shots), README ("Arriving"; Not verified), the backlog rows. **Forbidden:** `client/src/App.tsx`,
`client/src/ui/Hud.tsx`, `client/src/ui/promptSlot.ts`, `client/src/net/*`, `client/src/player/*`,
`client/src/world/*`, server, shared, every other script.

**Test pins that may be re-pinned (named).** Expected card / hint / toast rectangles in `scripts/e2e-overlays.mjs`,
`scripts/e2e-arrival.mjs` and `scripts/qa-phone-11.mjs` (`po`), each with the reason in a comment. Nothing else.

**Acceptance.**
1. Typecheck, `npm test` green (`enteringText` for busy / not busy / error; the PerfPrompt turn rule with the hint up).
2. `OVERLAYS_PORT=2775 npm run e2e:overlays` **twice in a row, 5/5**: check 2 also at 844×390 (the character's
   projected centre and name tag uncovered by hint and card); check 1 with the readings prompt forced due while the
   hint shows: the prompt is not visible until the hint is gone, then shows.
3. `ARRIVAL_PORT=2775 npm run e2e:arrival` twice, 5/5: check 1 gains one step — the suite's pages use
   `?autojoin=1`, so a **second, fresh Pixel 7 page goes through the real onboarding as a guest** (as
   `e2e-blank.mjs` l.150-165 does: copy the steps into `e2e-arrival.mjs`, do not import from another suite), with its
   first `POST /api/session/guest` answered 429 with `Retry-After: 2` by a Playwright route (once): after
   `enter-world`, the `entering` step shows the busy line within 3 s, then the guest enters the world and the line is
   gone; zero console errors other than the routed 429.
4. `PHONE_PORT=2775 npm run e2e:phone` once; `QA_PHONE_PORT=2775 node scripts/qa-phone-11.mjs --only po` once:
   landscape centre hit is the ground; the readings prompt forced due at 1.5 s waits until "Got it".
5. Screenshots `docs/screenshots/overlays/` landscape before / after (hint + card; the busy entering step at 390×844).

**Report.** The rect changes with reasons, the screenshots, the busy text timing.

**Out of scope.** The 105 s itself (R10); onboarding flow; desktop layout; `Loading`'s text.

**Regressions QA must watch.** `e2e:overlays`, `e2e:arrival`, `e2e:phone`, `e2e:readings`, `e2e:gatherings`,
`e2e:takedown`, `e2e:blank` (onboarding), `qa-phone-11 --only po`, the JB probe.

---

### Brief AL — The island almanac, winter first (M, 2.25; slot 5, wave 1)

**Goal.** The Gazette gains an **Almanac** tab: the last fourteen days (never before AL's first boot), each with its
hours of snow and rain, its deepest snow cover and how many snowmen went up — counts only; hours an operator forced
are shown as "set by the keeper" and hours with the weather switched off as "weather off", never as weather. The
first snow of the winter is named. And the admin compile no longer duplicates an issue.

**Rulings (AL; R1, R2).**
- **Core** (new `server/src/weather/almanac.ts`): pure `almanacDays(input)` over UTC days, sampled every 15 minutes
  with `weatherAt` / `snowCoverAt` from `@elsewhere/shared` and the weather service's own params and seed (read through
  a small accessor exported from `server/src/weather/index.ts` if it does not exist — one function, nothing else in that
  file). A sample is **forced** if it lies in an env-forced boot window (`almanac:boots` entry with `envForced` and a
  weather or cover force) or in an admin window (from MQ's log, `readOverrides`: from an admin entry that sets
  `weather` or `cover` to the next admin entry that clears them, a `reset`, or the next boot, whichever is first —
  conservative: when in doubt, forced); **off** if its boot window had `weatherOn: false`. `snowHours` / `rainHours` =
  unforced, weather-on samples of that kind ÷ 4, one decimal; `maxCover` over the same samples; `forcedHours`,
  `offHours` likewise. `firstSnow` = the first unforced snow sample since `since` in the current winter (1 Nov-15 Mar).
- **Storage** (`world_kv` only, via `persistence.worldState.getKv` / `setKv`, as `overrideLog.ts` does):
  `almanac:since` (ms, written once), `almanac:boots` (`{ ts, envForced, weatherOn }[]`, last 60), `almanac:snowmen`
  (`{ [date]: count }`, last 30 days), `almanac:days` (finished days as first computed, last 14; shown as stored).
  Writes serialized per key; a failed write logged, never thrown.
- **Service** (`server/src/services.ts`, after `createWeather` and `logEnvOverrideAtBoot`, two or three lines):
  create the almanac, `await almanac.boot()` (writes `since` if absent, appends the boot entry), and
  `building.onChange(({ added }) => …)` counting added `snowman` pieces into today's tally (removals, melts included,
  never subtract). `building/index.ts` is not edited.
- **Route** (`server/src/http/api.ts`): `GET API.almanac`, session required (as `API.today`), under the existing
  `rest` limit (R2); the response cached per process keyed by `(current UTC hour, override log length, boots length,
  snowman tally version)`. `WEATHER_ENABLED=0` now → `{ enabled: false, days: [] , … }`.
- **Client:** `client/src/net/rest.ts` (one method), `client/src/ui/panels/GazettePanel.tsx` (a fourth `Segmented`
  option "Almanac" and its view), new `client/src/ui/panels/AlmanacView.tsx` (the day row: 14 cells, wrapping to two
  rows of 7 below 600 px; each cell: weekday, a small icon from the existing `Icon` set, snow / rain hours, cover,
  snowmen; "set by the keeper" and "weather off" labels; the first-snow line; "The almanac starts on <date>" when fewer
  than 14 days exist). DOM only.
- **Admin compile duplicate** (cycle 11 section 9 spec, corrected): `server/src/gazette/index.ts` gains
  `findIssueForPeriod(start, end)` (scanning the latest 50 issues via `persistence.gazette` list, no persistence
  change); the compile handler in `server/src/http/admin.ts` (that handler only): an explicit period that already has
  an issue returns `{ issue, existing: true }` (200, cursor untouched) unless the body has `replace: true`, which
  compiles as today. `compileDue` unchanged.
- **Not in AL:** the weekly Gazette weather line (deferred, section 9); any new `WorldEventKind`; storing raw weather.

**Files the builder may edit.** New `server/src/weather/almanac.ts`, `server/src/weather/index.ts` (one exported
accessor for the model params, only if needed), `server/src/services.ts` (the almanac lines only),
`server/src/http/api.ts` (the route only), `server/src/http/admin.ts` (the compile handler only),
`server/src/gazette/index.ts` (`findIssueForPeriod` only), `shared/src/protocol.ts` (4.2, append-only),
`client/src/net/rest.ts` (one method), `client/src/ui/panels/GazettePanel.tsx`, new
`client/src/ui/panels/AlmanacView.tsx`, new `client/src/ui/panels/almanac.css` (the name C12-0's glob expects), new `server/test/almanac.test.ts`, `server/test/gazette.test.ts` (new cases), new
`client/test/almanacView.test.ts`, new `scripts/e2e-almanac.mjs`, new `docs/screenshots/almanac/`, README ("Weather and
seasons": the almanac; "Moderation and admin": the compile answer; Not verified), `docs/ARCHITECTURE.md` (one
sentence), the backlog rows. **Forbidden:** `server/src/weather/overrideLog.ts` (read only),
`server/src/building/*`, `server/src/persistence/*`, `server/src/gazette/templates.ts`, `shared/src/{config,weather,
memory}.ts`, `client/src/net/*` other than `rest.ts`, `scripts/e2e-all.mjs`, `scripts/lib/*`, `package.json`.

**Test pins that may be re-pinned.** None.

**Hard constraints (each with a test).**
1. Unforced, weather-on days equal `weatherAt` / `snowCoverAt` sample by sample (injected clock and seed).
2. An admin force 10:00-12:00 → 2.0 `forcedHours`, those samples absent from snow / cover; an env-forced boot is
   forced until the next boot entry; `weatherOn: false` boots → `offHours`, no weather.
3. No day before `almanac:since`; `almanac:days` entries returned as stored even if the model function changes
   (test: swap the sampler after storing).
4. Snowman additions counted per UTC day; removals and melts never subtract; caps (60 boots, 30 days, 14 days) hold.
5. The response holds no id, name or address (a deep scan of the JSON for every profile id and name in the test world).
6. Compile: three explicit compiles of one period → one issue, the second and third `existing: true`; `replace: true`
   → a new issue; `compileDue` unchanged (existing gazette tests pass untouched).

**Acceptance.**
1. Typecheck, `npm test` green; constraints 1-6.
2. `ALMANAC_PORT=2770 npm run e2e:almanac` **twice in a row, five checks** (`WEATHER_ENABLED=1`, a fixed `WEATHER_SEED`,
   `ADMIN_TOKEN`; the suite restarts its server between phases on one data dir): (1) no env force: desktop and Pixel 7
   open the Almanac tab; the days shown equal the test's **own** computation with `@elsewhere/shared` and the seed
   (not merely the route's answer); (2) an admin `snow:0.8` force for 2 minutes: within 5 s both pages show that hour
   as "set by the keeper", and its snow is not counted; (3) after a restart with `WEATHER_FORCE_COVER=0.6`, B places a
   snowman by the real UI: today's count is 1 on both pages; no name or id in any frame or response; the boot is shown
   forced; (4) 390×844 and 844×390: the four tabs and the day row uncovered and readable, no control covered;
   (5) zero console errors; `GET /api/almanac` → 401 without a session, and 429 past the `rest` limit.
3. `QA_PROBE_PORT=2770 node scripts/qa-probes-10.mjs --only gz` (with GB not running a suite): MM-5 now holds (one
   issue per period). `MEMORY_PORT=2770 npm run e2e:memory` and `WEATHER_PORT=2770 npm run e2e:weather` once each.
4. No perf run by the builder (the almanac is DOM only, nothing in the canvas); the orchestrator's merge gate runs
   `perf:baseline` default as for every merge.
5. Screenshots `docs/screenshots/almanac/` (noon; desktop and Pixel 7 portrait): a fortnight with a forced hour and a
   snowman day.

**Report.** The four keys' sizes after the suite; the cache hit rate in check 2; any model drift noticed.

**Out of scope.** The Gazette weather line (deferred); rain statistics beyond hours; per-player anything; an almanac
before `since`.

**Regressions QA must watch.** Every suite (its merge is always-full); `e2e:memory`, `e2e:weather`, `e2e:snow`,
`e2e:seasons`, `qa-probes-10 --only gz`, the old-client check (section 7).

---

### Brief TJ — Suites that hold under `--jobs 2` (S, 1.5; slot 6, wave 3)

**Goal.** `homedoor` check 3, `blank` check 10 and `rain` check 2 wait on conditions instead of time, so a full pass
at `--jobs 2` can be green at load 8-12.

**Rulings (TJ; R7).**
- **Diagnose first**, in a code comment at each fix: what was late, by how much, on which page (measured). A product
  cause (a sheet that never closes, a notice placed wrongly once layout settles, a rain gate that never opens) stops
  the builder: report it, do not hide it.
- `homedoor` 3: close or wait out the player card sheet by its own state (`snapshot().ui.panel`) before looking for
  the target; `blank` 10: measure the notice after layout is stable (two equal rect reads 300 ms apart, at most 5 s),
  the bound unchanged; `rain` 2: start the 8 s clock from B's first rain payload (by state), report the gate's
  reasons over time; the 8 s rule itself unchanged.
- Optional (≤ 0.25 day, only if `homedoor` is open anyway): the backlog's "signing a guest book through a wall" as one
  more assertion inside check 4, not a new check.
- `scripts/lib/*` only under R7.

**Files the builder may edit.** `scripts/e2e-homedoor.mjs`, `scripts/e2e-blank.mjs`, `scripts/e2e-rain.mjs`,
`scripts/lib/{browser,phone}.mjs` (R7 only), README "Testing" (the measurement paragraph), the backlog rows.
**Forbidden:** product code, every other script, any bound or timeout loosened without a measurement.

**Test pins that may be re-pinned.** None.

**Acceptance.**
1. Outside the window, alone: `HOMEDOOR_PORT=2777 npm run e2e:homedoor`, `BLANK_PORT=2777 npm run e2e:blank`,
   `E2E_WEATHER=on SEASON_PHASE_FORCE=deep_winter WEATHER_FORCE=snow:0.8 WEATHER_FORCE_COVER=0.6 RAIN_PORT=2777 npm run
   e2e:rain` once each, green (7/7, 11/11, 5/5).
2. **In its quiet window** (defaults; load recorded every 15 s): five runs each of `node scripts/e2e-all.mjs --only
   homedoor,build2 --jobs 2`, `--only blank,roofs --jobs 2`, and, with the run B env above, `--only
   rain,activities --jobs 2`: **all 15 green**, median load ≥ 6 in each set (else add a third partner and say so).
3. If `scripts/lib/*` changed: `node scripts/e2e-all.mjs --only acceptance,phone,leftovers --jobs 1` green.

**Report.** The three diagnoses, loads, times; whether the optional guest-book assertion went in.

**Out of scope.** Making `--jobs 2` the merge or deploy default (R7); parallel browsers inside a suite.

**Regressions QA must watch.** Run B of the combined QA (`--jobs 2`), `e2e:homedoor`, `e2e:blank`, `e2e:rain`.

---

### Brief PV — Perf views that compare at phone tier (S, capped at 1.25; slot 7, wave 3)

**Goal.** `--tier phone|safe` runs can compare the default, Town Square and garden views against a committed tier
reference, and a run in an unexpected state fails with every mesh's difference, so a phone regression in the spawn
view or the garden cannot hide inside "it does that sometimes".

**Rulings (PV; R8).**
- `scripts/perf-baseline.mjs`: `--compare-tiers` (with `--tier phone|safe`) compares programs and calls **exactly**
  against `docs/perf/baseline-tiers.json` for the views `default`, `town_square`, `garden`; `--write-tiers` writes that
  file **only** after three consecutive identical runs per tier (else it refuses and prints the differences). Before
  sampling, wait until the world reports itself settled through `snapshot()` fields that exist (season look applied,
  build synced, …); if none says "every town chunk built", PV may add **one** debug-only field (R8). Full mesh list
  via `breakdown?.(Infinity)` for the diff (the `World.tsx` default 15 is not edited); on a mismatch, fail with "a
  different state" plus a diff by mesh name, visibility and program.
- Reference recorded at `--phase deep_winter`; verified once at `--phase summer` — if summer differs, key the file by
  phase too and say so.
- If the diagnosis shows the second state is a **real client state** (a chunk never built, a program variant compiled
  late), stop at the diagnosis: write a product backlog row with the repro, do not fix it.
- Never writes `docs/perf/baseline.json`; the default reference comparison unchanged.

**Files the builder may edit.** `scripts/perf-baseline.mjs`, new `docs/perf/baseline-tiers.json`, **one** client file
for one `registerDebugSection` field under R8 (in a `client/src/world/*` file other than `World.tsx`, `geom.ts`,
`materials.ts`, `bloomLook.ts` and `seasonLook.ts`; e.g. `Architecture.tsx`), its unit case, README "Rendering cost"
(the tier reference), the backlog row. **Forbidden:** every other client file, `docs/perf/baseline.json`, server,
shared, other scripts.

**Test pins that may be re-pinned.** None.

**Acceptance.**
1. `PERF_SERVER_PORT=2778 PERF_VITE_PORT=2779 npm run perf:baseline` (default) matches `docs/perf/baseline.json`.
2. `--tier phone --phase deep_winter --compare-tiers` and `--tier safe …` pass on a quiet machine (default view 48 / 548
   and 38 / 322 unchanged).
3. **In its quiet window:** ten `--tier phone --phase deep_winter --compare-tiers` runs, five of them with four
   `yes > /dev/null` burners: each run either matches in all three views or fails with "a different state" and the
   full mesh diff; the cause written in README (measuring fault fixed by the settle wait) or a product backlog row.
4. If a debug field was added: typecheck, `npm test`; `perf:baseline` default unchanged (no render change).

**Report.** The tier reference numbers; the ten runs' outcomes and loads; the cause.

**Out of scope.** Adaptive quality; real-device numbers; changing the default reference.

**Regressions QA must watch.** `perf:baseline` default and `--compare-tiers` in every phase.

---

### Brief WB — Winter beds that read as winter: a frost look behind a switch (S, 1; slot 8, wave 2)

**Goal.** A second deep-winter look the owner can choose — beds of frosted straw and pale bare stems, boxes and cart in
dark holly green with only a few deep-red berries — while **today's look stays the default**; the owner compares on
his own phone with `?winterBeds=frost`.

**Rulings (WB; R5).** Starts from the integration commit that contains `cycle11-sg2`.
- `client/src/world/bloomLook.ts` (append only): `export type WinterBeds = 'mulch' | 'frost'`, `export const
  WINTER_BEDS: WinterBeds = 'mulch'`, a `frost` variant of the `bare` palette (bed petals a pale straw, berry share
  ≤ 0.08 in a deep red, a cooler leaf multiplier), `bloomPalette(stage, winter: WinterBeds = WINTER_BEDS)` (optional
  last parameter: every existing call unchanged), and a pure `winterBedsFrom(search: string): WinterBeds | null`
  (`?winterBeds=frost|mulch`; anything else → null).
- Read once at boot in `client/src/world/seasonLook.ts`; passed at the `bloomPalette` call (l.872) and at
  `client/src/build/bloomPieces.ts` (l.61) so the town and the pieces always agree. Nothing stored, nothing sent.
  `client/src/game/gfxProfile.ts` not edited.
- Colour values only through the existing recolour: zero programs, zero calls; never in the first frame.

**Files the builder may edit.** `client/src/world/bloomLook.ts` (append only), `client/src/world/seasonLook.ts` (the
boot read and the one call), `client/src/build/bloomPieces.ts` (the one call), `client/test/{bloomLook,townBlooms,
bloomPieces}.test.ts` (new cases only), `scripts/qa-phone-11.mjs` (the `town` group: a `?winterBeds=frost` side-by-side;
nothing else), new `docs/screenshots/townseasons/frost-*`, README ("The town through the seasons": the switch and the
query), the backlog row. **Forbidden:** geometry, `client/src/world/{geom,World,materials}.ts(x)`,
`client/src/world/arch/*`, `client/src/build/{meshes,BuildLayer,sync}.ts(x)`, any shader, `TOWN_BLOOMS`, server,
shared.

**Test pins that may be re-pinned.** None: every existing default hash in `townBlooms.test.ts` /
`bloomPieces.test.ts` passes untouched.

**Hard constraints (each with a test).**
1. Default: every palette and every pinned hash unchanged.
2. `frost` changes only the `bare` stage, only tagged ranges; town and pieces read the same table (one test).
3. `winterBedsFrom`: `frost`, `mulch`, junk, absent.

**Acceptance.**
1. Typecheck, `npm test` green.
2. `TOWNSEASONS_PORT=2776 npm run e2e:townseasons` and `SPRINGGARDEN_PORT=2776 npm run e2e:springgarden` twice each,
   unchanged and green.
3. `QA_PHONE_PORT=2776 node scripts/qa-phone-11.mjs --only town` with and without the query: one WebGL context,
   programs and calls equal between the two, shots for the owner.
4. Screenshots `docs/screenshots/townseasons/frost-*` (noon; desktop and Pixel 7; cover 0 and 0.6): both looks side by
   side.

**Report.** The palette values; the shots; programs and calls with and without the query.

**Out of scope.** Changing the default (the owner's, D1); new geometry; snow on the cart; late-winter or spring palettes.

**Regressions QA must watch.** `e2e:townseasons`, `e2e:springgarden`, `perf:baseline` in deep winter at both tiers.

---

## 6. Shared files

| File | Briefs (merge order) | Owner and rule |
|---|---|---|
| `scripts/e2e-all.mjs`, `scripts/lib/suiteMap.mjs`, `package.json` | C12-0 only | Orchestrator, once. No builder edits them. A later need: stop and ask. |
| `scripts/lib/{browser,phone}.mjs` | FL, TJ (only under R7) | Always-full. The second to merge re-runs the first's acceptance runs (one set) after merging. |
| `scripts/qa-probes-11.mjs` | `cycle11-sg2`, then BM | BM after `cycle11-sg2`; BM edits only `sg` / SG-5 and the header's `sg` line; keep sg2's `st` changes. |
| `scripts/qa-phone-11.mjs` | `cycle11-sg2`, then PL (`po` rects), WB (`town`) | Each only its own group; on conflict keep both; both after `cycle11-sg2`. |
| `client/src/build/bloomPieces.ts`, `client/test/bloomPieces.test.ts` | `cycle11-sg2`, then WB | WB starts from the merged sg2; one call changed, new cases only. |
| `client/src/world/{bloomLook,seasonLook}.ts` | WB | Append / one call. |
| `client/src/activities/{GardenPanel.tsx,garden.css}`, new `bedMap.ts`, new `scripts/e2e-gardenmap.mjs` | GB | — |
| `client/src/ui/{today,ui}.css`, `PerfPrompt.tsx`, `Onboarding.tsx`, `TodayCard.tsx`, `scripts/e2e-{overlays,arrival}.mjs` | PL | — |
| `server/src/building/index.ts`, new `refusalStrikes.ts` | BM | AL listens through `onChange`; no edit. |
| `server/src/{services.ts,http/api.ts,http/admin.ts,gazette/index.ts,weather/almanac.ts}`, `shared/src/protocol.ts`, `client/src/net/rest.ts`, `client/src/ui/panels/{GazettePanel,AlmanacView}.tsx` | AL | `protocol.ts` append-only. |
| `scripts/e2e-{homedoor,blank,rain}.mjs` | TJ | — |
| `scripts/e2e-{acceptance,leftovers}.mjs` | FL | — |
| `scripts/perf-baseline.mjs`, new `docs/perf/baseline-tiers.json`, one client debug field | PV | The debug field's file must not be one WB touches. |
| `README.md`, `docs/ARCHITECTURE.md`, `docs/ideas/backlog.md` | all | Own sections / rows only; on conflict keep both sides. |

**Never touched by the slate:** rule 9's list, plus `server/src/garden/*`, `server/src/weather/overrideLog.ts`,
`server/src/gazette/templates.ts`, `shared/src/{weather,memory,activities}.ts`, `client/src/App.tsx`,
`client/src/ui/{Hud.tsx,promptSlot.ts}`, `client/src/net/*` other than `rest.ts`, `docs/DEPLOY.md` (QA only).

---

## 7. QA plan for the combined tree (combined-QA brief)

**Who and when.** One QA worker after WB (or the last brief) merges, **nothing else on the machine**. Branch
`cycle12-qa` in `/home/user/elsewhere-wt/cycle12-qa` from the merged tip; test-side fixes and docs only (a product
defect is reported, not fixed, unless the orchestrator rules). Never push. Ports: new `scripts/qa-probes-12.mjs` on
`QA_PROBE_PORT` **2772** (+2773), new `scripts/qa-phone-12.mjs` on `QA_PHONE_PORT` **2775**, perf on **2778 / 2779**;
suites on their defaults. Base for every diff below: `<C11>` = the integration commit of `cycle11-sg2`'s re-checked
merge (the cycle 11 deploy candidate).

1. **Gate per merge** (orchestrator, during the cycle): typecheck, `npm test`, the brief's acceptance, then
   `node scripts/e2e-all.mjs --affected <integration tip before the merge>` (`--jobs 1`), and `perf:baseline` default.
2. **Full passes (the deploy-candidate gate; the `--affected` gate never replaces them):**
   - **Run A (required): `npm run build && node scripts/e2e-all.mjs --jobs 1 --with-player --with-ui`** (55 suites),
     harness defaults; time and load recorded. Every red suite re-run alone once: red alone = a defect or flake to
     report (the candidate is not ready); green alone = recorded as a flake with its repro.
   - **Run B (measurement):** `E2E_WEATHER=on SEASON_PHASE_FORCE=deep_winter WEATHER_FORCE=snow:0.8
     WEATHER_FORCE_COVER=0.6 node scripts/e2e-all.mjs --jobs 2`; wall time and load. Every red suite re-run alone at
     `--jobs 1`. README's recommendation follows R7.
   - `server-integration`, `smoke-two-clients`, the load test (40 bots `--spread-addresses`, a restart mid-run:
     `rejoined 40/40`, 0 corrections).
   - **Calendar:** `e2e:townseasons`, `e2e:springgarden`, `e2e:seedhouse`, `e2e:almanac`, `e2e:gardenmap` with the Node
     clock at 2027-02-15 10:00 UTC and 2027-03-01 10:00 UTC (the cycle 09 preload).
3. **Perf:** `perf:baseline` default (reference); `--tier phone|safe` in all six phases and `--weather rain:1`: **48 /
   38 programs, 548 / 322 calls** (rain on phone 49 / 549); `--compare-tiers` (PV) at both tiers in deep winter and
   summer; `?winterBeds=frost` at deep winter on phone and safe: programs and calls equal to the default look.
4. **Probes** (`scripts/qa-probes-12.mjs`, record each):
   - **BM:** a 200-message flood of each of `build_place`, `build_remove`, `build_clear`, `build_edit_text` from
     protocol clients → exactly one `chat_mute` per profile per burst; 31 vs 32 refusals in 60 s; a flood split over
     two sessions of one profile → one mute; a listed moderator's build flood → muted; junk payloads past the bucket
     counted; zero "reached a strike" lines in the server log during `e2e:drag`, `e2e:roomdrag`, `e2e:helpers2` of
     runs A and B (grep the run logs).
   - **AL:** `/api/almanac` 401 without a session, 429 past `rest`, no id / name / address in the JSON; an env-forced
     boot then a clean boot (the forced window ends at the clean boot); an admin force then `reset`; `WEATHER_ENABLED=0`
     → `enabled: false`, no days; the four keys' sizes and caps after 70 restarts (60 boots kept); the model swapped for
     a stored day (shown as stored); `QA_PROBE_PORT=2772 node scripts/qa-probes-10.mjs --only gz`: MM-5 holds.
   - **GB:** a cell tap out of reach walks and opens; in reach opens at once; no frame or panel text with another
     player's id or name; a garden paused (`GARDEN_ENABLED=0`) → the map says resting / paused.
   - **PL:** the JB probe (12 brand-new pages) **through the real onboarding** (no `?autojoin`): pages that wait busy
     show the new entering line (screenshot), all get in; a returning page's ordinary reconnect never shows it.
5. **Phones** (`scripts/qa-phone-12.mjs`, 390×844 and 844×390, Pixel 7): PL's landscape hint and card (centre hit:
   ground), the readings prompt forced due with the hint up; GB's map in both sheets; AL's tab and day row; WB's frost
   town at tier phone and a forced safe (one WebGL context, no context loss).
6. **Open findings to re-check:** acceptance 6 (FL; its share across all runs A and B and the gates), leftovers 4 / 5,
   the three `--jobs 2` suites (TJ), the perf second state (PV), the garden back row (GB's map).
7. **Screenshots review:** `docs/screenshots/{gardenmap,almanac,overlays,townseasons/frost-*}/` at noon, against
   cycle 11's.
8. **Deploy notes:** `docs/DEPLOY.md` "Before you start" names the cycle 12 QA commit as the next verified commit,
   **after** the cycle 10 tree (`9b85599`) and the cycle 11 candidate `<C11>`, each deployed separately.
9. **Old-client compatibility (required):** build `<C11>` in its own worktree (`npm ci && npm run build`); then
   (a) its client (`CLIENT_DIST=<C11>/client/dist`) against the cycle 12 server: guest join (no `protocol_mismatch`),
   a drag of 4 walls, a garden take / plant / water, the Gazette's three tabs, zero console errors; (b) a `<C11>` page
   open on the `<C11>` server while that server is stopped and the cycle 12 server started on the same port and data
   dir (the `QA_OLD_ROOT` pattern of `qa-probes-11 st`): the page rejoins **without** the Reload card (protocol
   unchanged), no TypeError (an update pill is allowed); (c) rollback: the `<C11>` server boots the cycle 12 data dir:
   the same pieces and garden, no error, the `almanac:*` keys ignored; (d) `git diff <C11> -- shared/src/config.ts` is
   empty (`protocolVersion` 2).
10. **Fixed things:** `git diff <C11> -- shared/test/fixtures server/test/fixtures shared/src/world server/src/rooms
    server/src/persistence server/src/moderation fly.toml Dockerfile` empty; `PIECE_KINDS.slice(0, 64)` unchanged;
    `grep -rniE "<the model-name pattern the orchestrator gives>"` over the diff finds nothing.

**Cannot be verified here:** real phones (the frost look, the landscape hint, the map); a real shared network; WebKit /
iPhone; hosted Postgres; the almanac over a real fortnight.

---

## 8. Rulings

| # | Question / topic | Ruling | Reason |
|---|---|---|---|
| R1 | Q1 AL's deploy condition | **Lifted.** AL builds now and ships with the first deploy that contains it; its record starts at its own `almanac:since`. | Its own boot markers make it honest from its first boot whatever was deployed before; nothing in it depends on MQ's log having a history. |
| R2 | Q2 AL's storage and route | **Allowed:** four `world_kv` keys (`almanac:since`; `almanac:boots` ≤ 60 entries `{ ts, envForced, weatherOn }`; `almanac:snowmen` ≤ 30 days; `almanac:days` ≤ 14); one session-only `GET /api/almanac` under the existing per-address `rest` limit (REST routes take no `noteRateLimited`, which needs a room context; precedent `API.today`); one append to `shared/src/protocol.ts`, no protocol version change. **The admin compile duplicate is folded in**, with the compile handler in `server/src/http/admin.ts` allowed. **The weekly Gazette line is not** (deferred, section 9). | Bounded storage, no schema change, read-only for players; the compile handler is where the answer is shaped. |
| R3 | Q3 order against `cycle11-sg2` | **Yes.** `cycle11-sg2` merges and is re-checked before any cycle 12 merge (C12-0 included); cycle 11 and cycle 12 are separate deploys. WB starts only from the integration commit containing it; BM and PL merge after it (shared scripts). | One cycle per deploy keeps each verified; sg2 touches files WB, BM and PL also touch. |
| R4 | Q4 GB's suite; calling player code | **A new suite `e2e:gardenmap`** (port 2771, four checks; C12-0 adds it); gardenlook unchanged. GB may **import and call** `interactWith` from `client/src/player/index.ts` (not `walkToInteract`, which does not interact on `'now'`); no edit under `client/src/player/*`. | gardenlook already has six checks and is QA'd; one suite per brief keeps failures attributable; `interactWith` is exactly what a world tap does. |
| R5 | Q5 WB's preview query | **Allowed on production:** `?winterBeds=frost` selects the frost palette for that page only (nothing stored or sent); `WINTER_BEDS` stays `'mulch'`. Revert: `winterBedsFrom` returning `null` always (one line). | The owner's real-device verdict is the point; the default is unchanged. |
| R6 | Q6 BM's thresholds | **Yes:** a chat mute is the one automatic answer to every flood; **one strike per 4 `rate_limited` build refusals in 60 s** (32 before the 8-strike mute), `BUILD_REFUSALS_PER_STRIKE` in `server/src/building/refusalStrikes.ts` (0 = off). Proof of "never an honest drag": zero logged strikes in `e2e:drag`, `e2e:roomdrag`, `e2e:helpers2` at default limits; a non-zero count stops BM. | The real client stops after its second refusal per drag; 32 in a minute is only reached by a client ignoring every refusal. No route exposes strikes, so the build path logs each one it notes. |
| R7 | Q7 `scripts/lib/*`; the `--jobs 2` recommendation | **TJ and FL may edit `scripts/lib/{browser,phone}.mjs` only if a helper must change**, stated in the report; the second to merge re-runs the first's acceptance runs. **The deploy gate stays a full `--jobs 1` pass for cycle 12.** If run B (`--jobs 2`) is all green, README may recommend `--jobs 2` for non-deploy full passes and the `--affected` merge gate; making it the deploy gate needs a second green `--jobs 2` pass in cycle 13 with no `--jobs 1`-only failure. | One green pass after TJ is a single measurement; the deploy gate is the last line before strangers. |
| R8 | Q8 PV's tier reference; a debug field | **Allowed:** new `docs/perf/baseline-tiers.json` (written only from three identical runs), `--compare-tiers`. PV may add **one** debug-only `registerDebugSection` field in one `client/src/world/*` file (not `World.tsx`, `geom.ts`, `materials.ts`, `bloomLook.ts`, `seasonLook.ts`), no render or player-visible change, `perf:baseline` default unchanged; otherwise stop and report. | A readiness signal is cheap and invisible; the files excluded are always-full or WB's. |
| R9 | Q9 SI | **Not cycle 12.** No movement-fixture ruling; ask the owner a few weeks after the cycle 10 deploy has garden use (cycle 11 D1, R11 stand). | Needs a fixture ruling the standing rules keep from workers; stage 1 has had no real player. |
| R10 | Q10 brand-new guests behind one address | **Confirmed parked:** the `auth` bucket (10, 0.2/s) unchanged until a real report. PL changes only the waiting text, **on onboarding's `entering` step** (where a real new visitor waits), not `App.tsx`'s `Loading`. If a report comes: `auth.refillPerSecond` 0.2 → 0.5 is one config line, an owner call. | Anti-sybil limit; the measured case is synthetic; the screen a real newcomer sees is onboarding. |
| R11 | Q11 leftovers check 4 | **Yes, acceptable:** FL re-diagnoses it only if it recurs in FL's ten runs; that is the residual QA recorded as open, not a duplicate of ST's built fix. | QA recorded one recurrence at load 5-9 with a saved afro look. |
| R12 | C12-0 | **The orchestrator lands C12-0** (section 4.1) after `cycle11-sg2`'s merge and before any builder's merge; gated by `--list`, the `--affected --list` example and the smoke set (no full pass of its own: it only adds entries and globs, and AL's merge runs every suite). | Keeps `e2e-all.mjs`, the map and `package.json` single-owner, and GB's gate narrow. |
| R13 | Ports | **2770 AL, 2771 GB, 2772-2773 BM, 2774 FL, 2775 PL, 2776 WB, 2777 TJ, 2778-2779 PV**; every suite a builder runs on its own port (section 4.3); after the builders the combined QA reuses 2772-2773, 2775, 2778-2779. | Two builders (or a builder and the gate) on one default port would collide. |
| R14 | Quiet windows | TJ's paired `--jobs 2` runs and PV's burner runs each get **one exclusive window** opened by the orchestrator (no other Chromium-driving work, no merge gate); others may edit, typecheck and run unit tests. | Their measurements need a load they control; browser suites get flaky above load ~8. |
| R15 | Standing rules | **Bind** (section 3): no migration or schema change beyond `world_kv`, server authority, rate limits with `noteRateLimited` on room messages, no new programs / lights on phone and safe (48 / 548 and 38 / 322), no room, movement-fixture or player-code edits, privacy, no `fly.toml`, first 64 kinds pinned, protocol 2 unchanged, never skip or disable a test, no model names in repo files. | Unchanged since cycle 10, extended by cycle 11's catalog and protocol. |

---

## 9. Not approved this cycle (verdicts)

| Item | Verdict | Reason |
|---|---|---|
| **AL: the weekly Gazette weather line** | **deferred** (spec kept) | Issues compile every 6 h, only with ≥ 1 memory event, and every article cites `eventIds` (the Gazette's "nothing is invented" contract); "once a week" needs its own key and a section choice. Spec for a later brief: once per ISO week, the first issue compiled after Monday 00:00 UTC gains one `by_the_numbers` sentence built from the almanac's finished days (counts only, forced hours excluded), with `eventIds: []` explicitly allowed for that template and the panel's "From N recorded events" line hidden for it; a `world_kv` key `almanac:weekLine` (last week written); `server/src/gazette/{index,templates}.ts`; no issue is created for it alone. |
| **GB: extending `e2e:gardenlook`** | **replaced** by `e2e:gardenmap` | R4. |
| **PL: the `Loading` text in `App.tsx`** | **dropped** | Not the screen a real new visitor sees; `App.tsx` is whole-game for the gate (R10). |
| **SI** House 4's interior | **parked** | R9. |
| **A higher `auth` refill for shared addresses** | **parked** | R10. |
| **A build-ban sanction for floods** | **rejected** | Moderators have it; one automatic answer for every flood (R6). |
| **Roof fade at the garden / moving the back-row walk end** | **not this cycle** | Cycle 11 R7; `client/src/player/*`. GB answers the reading problem. |
| **HI, KS** | **held** | Wait for real use (no deploy yet). |
| **RP** Repaint | **held** | Needs a persistence ruling (no update-variant method in the building store). |
| **SF** Snowball fights | **parked** to November 2027 | Unchanged. |
| **Adaptive quality, the rain-on-phones rule** | **held** | Need live phone readings. |
| **Faster headless renderer** | **proposed (unchanged)** | Needs `libegl` packages from the environment's owner. |

---

## 10. Needs owner

### Reversible defaults adopted for the owner (each leaves today's behaviour where it is your call, and says how to revert)

| # | Default | How to revert |
|---|---|---|
| D1 | **Winter beds stay as today (`WINTER_BEDS = 'mulch'`).** The frost look exists only behind `?winterBeds=frost`, per page, for you to compare on your phone. | To adopt frost: `WINTER_BEDS = 'frost'` in `client/src/world/bloomLook.ts` (one line, a deploy). To remove the query from production: make `winterBedsFrom` return `null`. Combined QA's screenshot review: the committed `frost-*` shots read as white flowers, not frost; the default stays mulch. |
| D2 | **The almanac is on** in the Gazette (counts only, from its own first boot; forced hours shown as "set by the keeper"). | Revert the AL merge commit before a deploy; its four `world_kv` keys are inert to older servers (QA checks the rollback). |
| D3 | **Build floods count towards the automatic chat mute**: one strike per 4 refused build messages in a minute (32 before the five-minute mute). | `BUILD_REFUSALS_PER_STRIKE = 0` in `server/src/building/refusalStrikes.ts` (one line, a deploy) restores today's behaviour. |
| D4 | **New guests behind one address keep the current limit** (10, then one every 5 s); only the waiting text changes. | `CONFIG.rateLimits.auth.refillPerSecond` 0.2 → 0.5 if you hear of a class or café waiting (one line, a deploy). |
| D5 | **SI not this cycle** (cycle 11 D1). | Ask for it after the cycle 10 deploy has a few weeks of garden use; the fixture ruling is made then. |
| D6 | **The deploy gate stays a full `--jobs 1` pass** (R7). | None needed; a cycle 13 ruling may move it after two green `--jobs 2` passes. |

### Only the owner can do these (dated)

1. **Deploy the cycle 10 tree (`9b85599`) before 20 December** (DEPLOY.md, cycle 11 D3): the take-down note must be
   live before 7 January. Nothing in cycle 12 blocks it.
2. **Deploy cycle 11 separately** — the `cycle11-sg2` merge once re-checked (with the protocol bump that gives open
   tabs the Reload card) — ideally by **8 February**, in any case before 1 March.
3. **Deploy cycle 12 separately, after cycle 11**, once its combined QA (run A green) names its commit — ideally
   **by early February**: AL's snow days and WB's comparison are deep-winter material (deep winter ends 15 February),
   GB and BM before the garden's first spring (1 March).
4. **A real-device look on your Pixel** after the cycle 12 deploy, at noon in the Town Square: with and without
   `?winterBeds=frost` (D1: keep or switch); the garden panels' bed map; a landscape first visit (the hint top-left);
   the Gazette's Almanac tab.
5. **By 16 February:** the counts-only summary (cycle 10 R4, unchanged): memory line, phone perf medians by `precip`,
   gatherings with two or more, roughly how many moderator actions (now including automatic build-flood mutes: count
   `auto:` sanctions whose reason names a `build_` action), garden plots that bloomed. No ids or names.
6. **Secrets:** none new. **Money:** none in the slate. **Environment (not money):** `libegl` / Mesa EGL packages only
   if you want the faster headless renderer row.

Nothing in this cycle needs a builder to deploy, adds a secret, an external service or a cost, or removes anything you
asked for.
